//! Finds the clothes that other mods add or change in a folder, so that the user's own are made on top of them.
//!
//! Nothing of another mod is changed here. A mod can have its files in these places, and the first one counts:
//! - for one of the three tables: `mods\platform`, a loose file for ViceRPF's loader, or a rebuilt archive of the game,
//! - for a picture: a texture file in `mods\textures`, or a rebuilt store,
//! - or it is an `.asi` with clothes of this program.

use std::{
    collections::{BTreeMap, BTreeSet, HashMap, HashSet},
    fs, path::{Path, PathBuf}, time::UNIX_EPOCH,
};

use anyhow::{Context, Result, ensure};
use serde::{Deserialize, Serialize};

use crate::{
    catalog::{self, Layer, Reader, all, print_name, print_of},
    clothes::{Pair, Place, TEXTURES, pack_pieces, sha, table_text},
    game::{self, ending}, texture::{self, Store},
};

/// Where the table of another mod is kept while ours, which has all of it, is in its place.
pub const ASIDE: &str = "mods/clothes/others";
const PLATFORM: &str = "mods/platform";
/// ViceRPF's loader. Without it, the game does not see what is in its folders.
const LOADER: &str = "vicerpf_mods.dll";
const CACHE: &str = "others.json";
/// Grows when something here finds other things.
const VERSION: u32 = 9;
mod fabric;
mod wardrobe;
/// A mod whose files do not say what it is called.
const UNNAMED: &str = "Another mod";
/// What a plugin calls to add items on its own.
const ADDS: [&[u8]; 2] = [b"_ITEM_INFO_ADD", b"_STORE_ITEM_ADD"];

/// What in this folder is the user's.
#[derive(Default)]
pub struct Mine {
    /// Files made here, with their checksums.
    pub files: BTreeMap<String, String>,
    /// The numbers of the items and prints.
    pub numbers: BTreeSet<u32>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct Found {
    pub mods: Vec<Mod>,
    /// The tables that are not the game's own.
    pub tables: [Option<Table>; 3],
    /// The rebuilt stores, by their number.
    pub(crate) stores: Vec<(usize, PathBuf)>,
    /// The texture files, by their key.
    textures: BTreeMap<u64, PathBuf>,
    /// `catalog::stands`, where a mod has its own list of the game's items.
    #[serde(default)]
    pub(crate) stands: Option<BTreeMap<String, String>>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Table {
    file: PathBuf,
    /// If the file is an archive: what the table is in there.
    entry: Option<String>,
    pub sum: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct Mod {
    pub name: String,
    pub pieces: Vec<Other>,
    /// It is an `.asi` with clothes of this program: the name of the file.
    pub pack: Option<String>,
    /// It adds clothes with a plugin of its own, and only the game knows which.
    pub alone: bool,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct Other {
    pub id: String,
    pub name: String,
    pub color: String,
    pub rgb: String,
    /// The garment of the game that it is, or is like: its place in the catalog, and that of its color.
    pub garment: Option<(usize, usize)>,
    /// What each print shows now. None: what the game has there.
    pub areas: Vec<Pair<String>>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub at: Vec<Vec<Vec<f64>>>,
    #[serde(default)]
    pub automatic: bool,
    pub thumb: Option<String>,
}

impl Found {
    pub fn names(&self) -> String {
        let names: Vec<&str> = self.mods.iter().filter(|m| m.pack.is_none() && !m.alone).map(|m| m.name.as_str()).collect();
        if names.is_empty() { UNNAMED.to_lowercase() } else { names.join(", ") }
    }
}

// ---- where mods have their files ----

/// A file and the mod it is from, as far as its folder says that.
type From = (PathBuf, Option<String>);

#[derive(Default)]
struct Sources {
    wardrobe: Vec<(PathBuf, PathBuf)>,
    items: Option<PathBuf>,
    palette: Option<From>,
    tables: [Vec<From>; 3],
    archives: Vec<From>,
    stores: Vec<(usize, From)>,
    textures: Vec<PathBuf>,
    plugins: Vec<PathBuf>,
    /// What ViceRPF installed: each mod with its folder and files, the one that wins last.
    installed: Vec<(String, PathBuf, Vec<String>)>,
    notes: Vec<PathBuf>,
}

fn folders(dir: &Path) -> Vec<PathBuf> {
    let mut all: Vec<_> = fs::read_dir(dir).into_iter().flatten().flatten().map(|e| e.path()).filter(|p| p.is_dir()).collect();
    all.sort();
    all
}

fn name_of(path: &Path) -> Option<String> {
    Some(path.file_name()?.to_string_lossy().into_owned())
}

/// The folders that ViceRPF's loader reads for this runner.
fn loaders(root: &Path) -> Vec<PathBuf> {
    let mut dirs = vec![root.join("mods")];
    if crate::places::is_nested(root) {
        dirs.extend(root.parent().map(|above| above.join("mods")));
        dirs.extend(std::env::var_os("LOCALAPPDATA").map(|user| PathBuf::from(user).join("larp").join("mods")));
    }
    dirs.retain(|dir| dir.join(LOADER).is_file());
    dirs
}

fn installed(dir: &Path) -> Vec<(String, PathBuf, Vec<String>)> {
    #[derive(Deserialize)]
    struct One { name: String, #[serde(default)] files: Vec<String> }
    #[derive(Deserialize)]
    struct List { mods: Vec<One> }
    let list = fs::read(dir.join("mods.json")).ok().and_then(|b| serde_json::from_slice::<List>(&b).ok());
    list.into_iter().flat_map(|l| l.mods).map(|m| (m.name.clone(), dir.join("packages").join(&m.name), m.files)).collect()
}

fn sources(place: &Place, names: &[String], mine: &Mine) -> Result<Sources> {
    let mut found = Sources::default();
    let mods = place.root.join("mods");
    let palette = place.root.join(PLATFORM).join(fabric::NAME);
    if palette.is_file() { found.palette = Some((palette, None)) }
    for (i, name) in names.iter().enumerate() {
        let (rel, aside) = (format!("{PLATFORM}/{name}"), place.root.join(ASIDE).join(name));
        let there = place.root.join(&rel);
        if there.is_file() {
            // With ours in its place, what was there before is beside it.
            let ours = mine.files.get(&rel).is_some_and(|sum| fs::read(&there).is_ok_and(|bytes| sha(&bytes) == *sum));
            if !ours { found.tables[i].push((there, None)) } else if aside.is_file() { found.tables[i].push((aside, None)) }
        }
    }
    let stores: Vec<String> = game::stores(&place.game)?.iter().map(|s| Ok(s.strip_prefix(&place.game)?.to_string_lossy().replace('\\', "/"))).collect::<Result<_>>()?;
    let mut whole = |dir: &Path, name: Option<String>| {
        let mut archives = vec![];
        ending(dir, "rpf", 3, &mut archives);
        archives.sort();
        found.archives.extend(archives.into_iter().map(|a| (a, name.clone())));
        for (i, rel) in stores.iter().enumerate() {
            let file = dir.join(rel);
            if file.is_file() && found.stores.iter().all(|s| s.0 != i) { found.stores.push((i, (file, name.clone()))) }
        }
    };
    for dir in loaders(&place.root) {
        whole(&dir.join("rpf"), None);
        for one in folders(&dir.join("loose")) {
            whole(&one.join("g"), name_of(&one));
            if let Some(pair) = wardrobe::source(&one, &dir) { found.wardrobe.push(pair) }
            if found.items.is_none() { found.items = wardrobe::items(&one) }
            let palette = one.join("platform").join(fabric::NAME);
            if found.palette.is_none() && palette.is_file() { found.palette = Some((palette, name_of(&one))) }
            for (i, name) in names.iter().enumerate() {
                let file = one.join("platform").join(name);
                if file.is_file() { found.tables[i].push((file, name_of(&one))) }
            }
        }
        found.installed.extend(installed(&dir.join("vicerpf")));
        found.notes.push(dir.join("vicerpf/mods.json"));
    }
    whole(&mods.join("g"), None);
    let mut textures = vec![];
    ending(&place.root.join(TEXTURES), "dgtex", 4, &mut textures);
    textures.retain(|path| path.strip_prefix(&place.root).is_ok_and(|rel| !mine.files.contains_key(&rel.to_string_lossy().replace('\\', "/"))));
    textures.sort();
    found.textures = textures;
    ending(&place.root.join("plugins"), "asi", 0, &mut found.plugins);
    found.plugins.retain(|path| name_of(path).is_some_and(|n| {
        let n = n.to_ascii_lowercase();
        n != "customclothes.asi" && !n.starts_with("vise-")
    }));
    found.plugins.sort();
    Ok(found)
}

/// Another text as soon as any of the files is another one.
fn stamp(place: &Place, sources: &Sources, mine: &Mine) -> String {
    let files = sources.tables.iter().flatten().chain(&sources.archives).chain(sources.stores.iter().map(|s| &s.1)).map(|f| &f.0)
        .chain(sources.palette.iter().map(|p| &p.0)).chain(&sources.textures).chain(&sources.plugins).chain(&sources.notes)
        .chain(sources.wardrobe.iter().flat_map(|(archive, plugin)| [archive, plugin])).chain(&sources.items);
    let catalog = place.tools.join("made-from.json");
    // Only a table in the place of ours can have the user's own pieces in it.
    let numbers = sources.tables.iter().flatten().any(|f| f.0.starts_with(place.root.join(PLATFORM))).then_some(&mine.numbers);
    let list: Vec<String> = files.chain([&catalog]).map(|path| {
        let about = fs::metadata(path).ok();
        let time = about.as_ref().and_then(|a| a.modified().ok()?.duration_since(UNIX_EPOCH).ok()).map_or(0, |t| t.as_nanos());
        format!("{}|{}|{time}", path.display(), about.map_or(0, |a| a.len()))
    }).collect();
    sha(format!("{VERSION} {:?}\n{}", numbers, list.join("\n")).as_bytes())
}

// ---- the catalog, as far as it is needed here ----

#[derive(Deserialize)]
struct Catalog {
    tables: Vec<(String, String)>,
    garments: Vec<Garment>,
}
#[derive(Deserialize)]
struct Garment {
    name: String,
    colors: Vec<Color>,
    #[serde(default)]
    shape: Option<serde::de::IgnoredAny>,
}
#[derive(Deserialize)]
struct Color {
    name: String,
    rgb: String,
    #[serde(default)]
    m: Option<Item>,
    #[serde(default)]
    f: Option<Item>,
}
#[derive(Deserialize)]
struct Item {
    item: String,
    #[serde(default)]
    record: Option<String>,
    section: String,
    preset: String,
    areas: Vec<Area>,
    #[serde(default)]
    near: Option<String>,
}
#[derive(Deserialize)]
struct Area {
    layers: Vec<usize>,
    picture: String,
}

// ---- looking ----

/// What other mods have in this folder. It is read once, until one of their files changes.
pub fn look(place: &Place, mine: &Mine) -> Result<Found> {
    if place.shelf || !place.tools.join("catalog.json").is_file() {
        return Ok(Found::default());
    }
    let catalog: Catalog = serde_json::from_slice(&fs::read(place.tools.join("catalog.json"))?)?;
    let names: Vec<String> = catalog.tables.iter().map(|t| t.0.clone()).collect();
    ensure!(names.len() == 3, "Unexpected catalog");
    let sources = sources(place, &names, mine)?;
    let (cache, root, stamp) = (place.tools.join(CACHE), place.root.to_string_lossy().to_lowercase(), stamp(place, &sources, mine));
    let mut known: BTreeMap<String, (String, Found)> = fs::read(&cache).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
    if let Some((_, found)) = known.get(&root).filter(|k| k.0 == stamp) {
        return Ok(found.clone());
    }
    let found = read(place, &catalog, &names, &sources, mine)?;
    known.retain(|root, _| Path::new(root).is_dir());
    known.insert(root, (stamp, found.clone()));
    // Without it, it only takes longer the next time.
    let _ = (|| -> Result<()> {
        let mut file = tempfile::NamedTempFile::new_in(&place.tools)?;
        std::io::Write::write_all(&mut file, &serde_json::to_vec(&known)?)?;
        file.persist(&cache)?;
        Ok(())
    })();
    Ok(found)
}

fn reader(place: &Place) -> (PathBuf, &Path, PathBuf) {
    (place.tools.join(crate::tools::VICERPF), &place.game, place.exe.clone())
}

/// The bytes of a table.
fn bytes(reader: &Reader, table: &Table) -> Result<Vec<u8>> {
    match &table.entry {
        None => Ok(fs::read(&table.file)?),
        Some(entry) => reader.run(&["cat".as_ref(), table.file.join(entry).as_ref()]),
    }
}

/// An archive like `tables.rpf` with these tables in it, for ViceRPF to read and build on.
pub fn base(place: &Place, names: &[String], tables: &[Option<Table>; 3], work: &Path) -> Result<Option<PathBuf>> {
    if tables.iter().all(Option::is_none) {
        return Ok(None);
    }
    let (program, game, exe) = reader(place);
    let reader = Reader { program: &program, game, exe };
    let (alone, made) = (work.join("theirs"), work.join("theirs.rpf"));
    for (name, table) in names.iter().zip(tables) {
        let Some(table) = table else { continue };
        let bytes = bytes(&reader, table)?;
        ensure!(sha(&bytes) == table.sum, "Another mod is changing its files. Try again.");
        let to = alone.join(name);
        fs::create_dir_all(to.parent().context("Missing folder")?)?;
        fs::write(to, bytes)?;
    }
    reader.run(&["repack".as_ref(), place.tools.join("tables.rpf").as_ref(), alone.as_ref(), "-o".as_ref(), made.as_ref()])?;
    Ok(Some(made))
}

/// The text of a table in such an archive.
pub fn text(program: &Path, exe: &Path, archive: &Path, name: &str, work: &Path) -> Result<String> {
    let reader = Reader { program, game: Path::new(""), exe: exe.to_owned() };
    Ok(String::from_utf8(reader.convert(&archive.join(name).to_string_lossy(), work)?)?)
}

/// Which mod has a file, by the list of what ViceRPF installed. `fits` hears the path of each file.
fn owner(installed: &[(String, PathBuf, Vec<String>)], fits: impl Fn(&str) -> bool, says: Option<&str>) -> Option<String> {
    let some: Vec<_> = installed.iter().filter_map(|(name, dir, files)| Some((name, dir.join(files.iter().find(|f| fits(f))?)))).collect();
    // With more than one, it is the last that has this number in it.
    let named = says.filter(|_| some.len() > 1).and_then(|says| some.iter().rev()
        .find(|(_, file)| fs::read(file).is_ok_and(|b| b.windows(says.len()).any(|w| w.eq_ignore_ascii_case(says.as_bytes())))));
    named.or(some.last()).map(|s| s.0.clone())
}

/// The number of an entry in a mod's folder: its name is that number, or has it.
fn number(name: &str) -> u64 {
    let mut stem = name;
    for end in [".patch.json", ".xml", ".json", ".png", ".dds"] { stem = stem.strip_suffix(end).unwrap_or(stem) }
    let last = stem.rsplit('/').next().unwrap_or(stem);
    let last = last.split('.').next().unwrap_or(last);
    if last.len() == 16 && let Ok(n) = u64::from_str_radix(last, 16) { return n }
    game::number(stem)
}

fn read(place: &Place, catalog: &Catalog, names: &[String], sources: &Sources, mine: &Mine) -> Result<Found> {
    let mut found = Found::default();
    let (program, game, exe) = reader(place);
    let reader = &Reader { program: &program, game, exe };
    let work = tempfile::Builder::new().prefix("clothing-").tempdir()?;

    // Which archives have something of clothes.
    #[derive(Deserialize)]
    struct Entry { hash: String }
    let wanted: HashSet<u64> = game::TABLES.into_iter().chain([game::ITEMS[0], fabric::KEY]).chain(game::TEXTS.map(|t| t[0])).collect();
    let inside: Vec<HashSet<u64>> = all(sources.archives.iter().map(|(archive, _)| {
        let wanted = &wanted;
        Box::new(move || {
            // An archive that is broken is not our matter.
            let list = reader.run(&["ls".as_ref(), "--json".as_ref(), archive.as_ref()]).unwrap_or_default();
            Ok(String::from_utf8_lossy(&list).lines().filter_map(|l| u64::from_str_radix(&serde_json::from_str::<Entry>(l).ok()?.hash, 16).ok()).filter(|n| wanted.contains(n)).collect())
        }) as Box<dyn FnOnce() -> Result<_> + Send + '_>
    }).collect(), 4)?;
    let archive = |n: u64| sources.archives.iter().zip(&inside).find(|(_, has)| has.contains(&n)).map(|(a, _)| a);

    // The tables, and who has them.
    let mut owners: [Option<String>; 3] = Default::default();
    for (i, name) in names.iter().enumerate() {
        let table = match (sources.tables[i].first(), archive(game::TABLES[i])) {
            (Some((file, by)), _) => { owners[i].clone_from(by); Table { file: file.clone(), ..Table::default() } }
            (_, Some((file, by))) => { owners[i].clone_from(by); Table { file: file.clone(), entry: Some(format!("{:016x}.zmt", game::TABLES[i])), ..Table::default() } }
            _ => continue,
        };
        let theirs = bytes(reader, &table)?;
        let games = reader.run(&["cat".as_ref(), place.tools.join("tables.rpf").join(name).as_ref()])?;
        if theirs != games { found.tables[i] = Some(Table { sum: sha(&theirs), ..table }) }
    }
    let mut texts: [Option<String>; 3] = Default::default();
    // Such a file is of no use in the game either, so someone has to know which one it is.
    let broken = |table: &Option<Table>| {
        let file = &table.as_ref().unwrap_or(&Table::default()).file.clone();
        anyhow::anyhow!("{} is broken, or made for another version of the game. Take that mod out, or install it again.", file.strip_prefix(&place.root).unwrap_or(file).display())
    };
    if let Some(archive) = base(place, names, &found.tables, work.path()).map_err(|error| found.tables.iter().find(|t| t.is_some()).map_or(error, broken))? {
        let archive = &archive;
        let read: Vec<String> = all((0..3).map(|i| {
            let (table, work, program, broken) = (&found.tables[i], work.path(), &program, &broken);
            Box::new(move || if table.is_some() { text(program, &reader.exe, archive, &names[i], work).map_err(|_| broken(table)) } else { table_text(&place.tools, &names[i]) }) as Box<dyn FnOnce() -> Result<_> + Send + '_>
        }).collect(), 3)?;
        for (i, text) in read.into_iter().enumerate() {
            // One with the user's pieces is an earlier one of ours that came here without its notes.
            if found.tables[i].is_some() && mine.numbers.iter().any(|n| text.contains(&catalog::hex(*n))) { found.tables[i] = None }
            texts[i] = Some(text);
        }
        for i in 0..3 {
            if found.tables[i].is_none() { texts[i] = Some(table_text(&place.tools, &names[i])?) }
        }
    }

    // The pictures that are other ones now.
    let mut changed: HashMap<u64, Option<String>> = HashMap::new();
    let keys: BTreeSet<u64> = catalog.garments.iter().filter(|g| g.shape.is_none()).flat_map(|g| &g.colors).flat_map(|c| [&c.m, &c.f]).flatten()
        .flat_map(|i| &i.areas).filter_map(|a| Some(print_of(&a.picture)?.0)).collect();
    if !sources.stores.is_empty() {
        let own = catalog::stores(game)?;
        for (i, (file, by)) in &sources.stores {
            // One that is not whole is not read by the game either.
            let Ok(theirs) = Store::open(file) else { continue };
            let rel = own[*i].path.strip_prefix(game)?.to_string_lossy().replace('\\', "/").to_lowercase() + "/";
            let named: HashSet<u64> = sources.installed.iter().flat_map(|m| &m.2).filter(|f| f.to_lowercase().starts_with(&rel)).map(|f| number(&f[rel.len()..])).collect();
            let (own, theirs) = (&own[*i], &theirs);
            // A preset can point to a brand new key, absent from the original
            // catalog. Restrict additions to keys used by this mod's print setups.
            if let Some(xml) = texts[0].as_deref() {
                for layer in catalog::print_blocks(xml).values().filter_map(|block| catalog::layers(block)).flatten() {
                    if layer.key != 0 && own.find(layer.key).is_none() && theirs.find(layer.key).is_some() {
                        changed.insert(layer.key, by.clone().or_else(|| owners[0].clone()));
                    }
                }
            }
            let some: Vec<u64> = keys.iter().copied().filter(|k| own.find(*k).is_some() && theirs.find(*k).is_some()).collect();
            let other = all(some.chunks(64).map(|some| {
                let named = &named;
                Box::new(move || some.iter().map(|key| {
                    let (Some(a), Some(b)) = (own.find(*key), theirs.find(*key)) else { return Ok(None) };
                    let other = named.contains(key) || matches!((own.mark(a)?, theirs.mark(b)?), (Some(a), Some(b)) if a != b);
                    Ok(other.then_some(*key))
                }).collect::<Result<Vec<_>>>()) as Box<dyn FnOnce() -> Result<_> + Send + '_>
            }).collect(), 8)?;
            for key in other.into_iter().flatten().flatten() {
                changed.insert(key, by.clone().or_else(|| owner(&sources.installed, |f| f.to_lowercase().starts_with(&rel) && number(&f[rel.len()..]) == key, None)));
            }
            found.stores.push((*i, file.clone()));
        }
    }
    let home = place.root.join(TEXTURES);
    for path in &sources.textures {
        let Some(head) = head(path) else { continue };
        let key = u64::from_le_bytes(head[16..24].try_into()?);
        if found.textures.contains_key(&key) { continue }
        // In a folder of its own, that has the name.
        let dir = path.strip_prefix(&home).ok().filter(|rel| rel.components().count() > 1).and_then(|rel| rel.components().next()).map(|c| c.as_os_str().to_string_lossy().into_owned());
        changed.insert(key, dir.or_else(|| Some(path.file_stem()?.to_string_lossy().into_owned())));
        found.textures.insert(key, path.clone());
    }

    let mut mods: Vec<Mod> = vec![];
    let mut put = |name: Option<String>, piece: Other| {
        let name = name.unwrap_or_else(|| UNNAMED.to_owned());
        match mods.iter_mut().find(|m| m.name == name) {
            Some(one) => one.pieces.push(piece),
            None => mods.push(Mod { name, pieces: vec![piece], ..Mod::default() }),
        }
    };
    let table_owner = |i: usize, n: u32| owners[i].clone().or_else(|| found.tables[i].as_ref().and_then(|t| t.entry.as_ref())
        .and_then(|_| owner(&sources.installed, |f| f.to_lowercase().find(".rpf/").is_some_and(|at| number(&f[at + 5..]) == game::TABLES[i]), Some(&catalog::hex(n)))));

    // A broken optional palette should not hide prints that were read successfully.
    let palette = sources.palette.clone().or_else(|| {
        let (file, by) = archive(fabric::KEY)?;
        let by = by.clone().or_else(|| owner(&sources.installed, |f| f.to_lowercase().find(".rpf/")
            .is_some_and(|at| number(&f[at + 5..]) == fabric::KEY), None));
        Some((file.join(fabric::NAME), by))
    });
    let mut fabric = fabric::Changes::default();
    if let Some((file, by)) = palette {
        match fabric::read(reader, &file, work.path()) {
            Ok(changes) => {
                fabric = changes;
                fabric.owner = by;
                if !fabric.colors.is_empty() && texts[2].is_none() {
                    texts[2] = Some(table_text(&place.tools, &names[2])?);
                }
            }
            Err(error) => eprintln!("Clothing palette {}: {error:#}", file.display()),
        }
    }
    let items = sources.items.as_ref().and_then(|archive| wardrobe::text(reader, archive, work.path()));
    found.stands = items.as_ref().map(|items| catalog::stands(items, &catalog.garments.iter().flat_map(|g| &g.colors).flat_map(|c| [&c.m, &c.f]).flatten()
        .filter_map(|i| Some((catalog::number(i.record.as_ref().unwrap_or(&i.item))?, i.section.clone()))).collect::<Vec<_>>()));
    let mut labels = HashMap::new();
    if found.tables[0].is_some() || !changed.is_empty() {
        for (archive, plugin) in &sources.wardrobe {
            let text = if sources.items.as_ref() == Some(archive) { items.clone() } else { wardrobe::text(reader, archive, work.path()) };
            if let Some(pack) = text.and_then(|text| wardrobe::read(&text, plugin)) {
                for (id, (name, subtitle)) in pack.entries {
                    labels.entry(id).or_insert_with(|| (pack.name.clone(), name, subtitle, pack.automatic));
                }
            }
        }
    }
    let [prints, tiles, records] = &texts;
    let blocks = prints.as_deref().map(catalog::print_blocks);
    let theirs = records.as_deref().map(catalog::records);
    let setup = |preset: u32| -> Option<Vec<Layer>> { catalog::layers(blocks.as_ref()?.get(&preset)?) };
    /// What each print of a garment shows with this setup.
    fn shown(item: &Item, layers: &[Layer]) -> Vec<Option<String>> {
        item.areas.iter().map(|a| layers.get(*a.layers.first()?).filter(|l| l.key != 0).map(|l| print_name(&(l.key, l.colors)))).collect()
    }

    // The game's garments with other prints or a changed fabric.
    for (g, garment) in catalog.garments.iter().enumerate().filter(|g| g.1.shape.is_none()) {
        for (c, color) in garment.colors.iter().enumerate() {
            let mut areas: Vec<Pair<String>> = vec![];
            let mut by = None;
            let mut cloth = None;
            let mut paired_print = None;
            for (who, item) in [('m', &color.m), ('f', &color.f)] {
                let Some(item) = item.as_ref().filter(|i| i.near.is_none()) else { continue };
                let dye = catalog::number(&item.item).and_then(|n| fabric.for_record(theirs.as_ref()?.get(&n)?));

                let now = catalog::number(&item.item).zip(theirs.as_ref()).and_then(|(n, r)| r.get(&n)?.printed()).or_else(|| catalog::number(&item.preset));
                let layers = now.and_then(setup);
                let now_shown = layers.as_ref().map(|layers| shown(item, layers));
                let mut prints: Vec<Pair<String>> = vec![];
                let mut origin = None;
                for (i, area) in item.areas.iter().enumerate() {
                    let picture = now_shown.as_ref().and_then(|s| s.get(i).cloned().flatten()).unwrap_or_else(|| area.picture.clone());
                    let Some((key, _)) = print_of(&picture) else { continue };
                    let own = changed.get(&key);
                    if picture == area.picture && own.is_none() { continue }
                    if origin.is_none() { origin = Some(own.cloned().unwrap_or_else(|| table_owner(0, now.unwrap_or_default()))) }
                    if prints.len() < item.areas.len() { prints.resize_with(item.areas.len(), Pair::default) }
                    *(if who == 'm' { &mut prints[i].m } else { &mut prints[i].f }) = Some(picture);
                }
                if prints.is_empty() && dye.is_none() { continue }
                if let Some((pack, title, detail, automatic)) = catalog::number(&item.item).and_then(|id| labels.get(&id)) {
                    // The same base can have two different kits. Keep their print and model together.
                    let wearer = if who == 'm' { "Men" } else { "Women" };
                    let color_name = if detail.is_empty() { wearer.into() } else { format!("{detail} · {wearer}") };
                    paired_print = Some(prints.iter().map(|a| a.m.clone().or_else(|| a.f.clone())).collect::<Vec<_>>());
                    // The replacement preset can cover the entire shirt even when
                    // the original graphic only covered the chest.
                    let at = item.areas.iter().map(|area| {
                        let mut positions = Vec::new();
                        for layer in area.layers.iter().filter_map(|&i| layers.as_ref()?.get(i)) {
                            let position = layer.placement();
                            if !positions.contains(&position) { positions.push(position); }
                        }
                        positions
                    }).collect();
                    put(Some(pack.clone()), Other {
                        id: format!("{g}-{c}-{who}"), name: title.clone(), color: color_name,
                        rgb: dye.cloned().unwrap_or_else(|| color.rgb.clone()),
                        garment: Some((g, c)), areas: prints, at, automatic: *automatic, thumb: None,
                    });
                    continue;
                }
                if cloth.is_none() { cloth = dye; }
                if by.is_none() { by = origin; }
                if areas.len() < prints.len() { areas.resize_with(prints.len(), Pair::default) }
                for (to, from) in areas.iter_mut().zip(prints) {
                    if from.m.is_some() { to.m = from.m }
                    if from.f.is_some() { to.f = from.f }
                }
            }
            // Some bases share a preset between both wearers. A named replacement
            // also changes its unnamed twin. Show that identical design just once.
            if let Some(prints) = paired_print && by == Some(None) && cloth.is_none() && prints.len() == areas.len()
                && prints.iter().zip(&areas).all(|(p, a)| p.as_ref() == a.m.as_ref().or(a.f.as_ref())) { continue }
            if let Some(by) = by.or_else(|| cloth.map(|_| fabric.owner.clone())) {
                let rgb = cloth.cloned().unwrap_or_else(|| color.rgb.clone());
                put(by, Other { id: format!("{g}-{c}"), name: garment.name.clone(), color: color.name.clone(), rgb, garment: Some((g, c)), areas, at: vec![], automatic: false, thumb: None });
            }
        }
    }

    // Garments the game does not have.
    if let (Some(theirs), Some(text), Some(blocks), true) = (&theirs, records, &blocks, found.tables[2].is_some()) {
        let games = table_text(&place.tools, &names[2])?;
        let games = catalog::records(&games);
        let tiles = tiles.as_deref().map(catalog::tiles).unwrap_or_default();
        let mut seen = HashSet::new();
        let new: Vec<u32> = text.split("<_0x65121749>").skip(1).filter_map(|t| t.get(..10).and_then(catalog::number))
            .filter(|n| !games.contains_key(n) && !mine.numbers.contains(n) && seen.insert(*n)).collect();
        let said = if new.is_empty() { (HashMap::new(), HashMap::new()) } else { said(reader, &archive, work.path()) };
        // A garment that is much the same is the pattern for it: a copy, or one of the same kind.
        let bare = |text: &str, own: u32, preset: u32| text[..text.rfind("</Item>").unwrap_or(text.len())].replace(&catalog::hex(own), "").replace(&catalog::hex(preset), "");
        let mut like: HashMap<String, (usize, usize, char)> = HashMap::new();
        let mut above: HashMap<u32, (usize, usize, char)> = HashMap::new();
        for (g, garment) in catalog.garments.iter().enumerate().filter(|_| !new.is_empty()).filter(|g| g.1.shape.is_none()) {
            for (c, color) in garment.colors.iter().enumerate() {
                for (who, item) in [('m', &color.m), ('f', &color.f)] {
                    let Some(item) = item.as_ref().filter(|i| i.near.is_none()) else { continue };
                    let (Some(n), Some(preset)) = (catalog::number(&item.item), catalog::number(&item.preset)) else { continue };
                    let Some(record) = games.get(&n) else { continue };
                    like.entry(bare(record.text, n, preset)).or_insert((g, c, who));
                    if let Some(up) = record.above { above.entry(up).or_insert((g, c, who)); }
                }
            }
        }
        let mut made: Vec<(Option<String>, char, Other)> = vec![];
        for n in new {
            let record = &theirs[&n];
            let Some(preset) = record.printed().filter(|p| blocks.contains_key(p)) else { continue };
            let Some(layers) = setup(preset) else { continue };
            let base = like.get(&bare(record.text, n, preset)).or_else(|| above.get(&record.above?)).copied();
            let (who, prints, color) = match base {
                Some((g, c, who)) => {
                    let color = &catalog.garments[g].colors[c];
                    let item = if who == 'm' { &color.m } else { &color.f };
                    (who, item.as_ref().map(|i| shown(i, &layers)).unwrap_or_default(), Some(color))
                }
                None => ('m', layers.iter().find(|l| l.key != 0).map(|l| Some(print_name(&(l.key, l.colors)))).into_iter().collect(), None),
            };
            let word = |what: usize| said.0.get(&n).and_then(|l: &[Option<u32>; 2]| l[what]).and_then(|t| said.1.get(&t)).cloned().filter(|t| !t.is_empty());
            let areas = prints.into_iter().map(|p| if who == 'm' { Pair { m: p, f: None } } else { Pair { m: None, f: p } }).collect();
            let rgb = tiles.get(&n).map(|v| format!("#{:02x}{:02x}{:02x}", v & 255, v >> 8 & 255, v >> 16 & 255));
            let one = Other {
                id: catalog::hex(n), rgb: fabric.for_record(record).cloned().or(rgb).or_else(|| Some(color?.rgb.clone())).unwrap_or_else(|| "#808080".into()),
                name: word(0).or_else(|| base.map(|b| catalog.garments[b.0].name.clone())).unwrap_or_else(|| "New garment".into()),
                color: word(1).unwrap_or_default(), garment: base.map(|b| (b.0, b.1)), areas, at: vec![], automatic: false, thumb: None,
            };
            let by = table_owner(2, n);
            // His and hers of one garment are one piece.
            let pair = made.iter_mut().find(|(b, w, o)| *b == by && *w != who && o.garment.is_some() && (&o.garment, &o.name, &o.color, o.areas.len()) == (&one.garment, &one.name, &one.color, one.areas.len())
                && o.areas.iter().all(|a| a.m.is_none() || a.f.is_none()));
            match pair {
                Some((_, _, first)) => for (to, from) in first.areas.iter_mut().zip(one.areas) {
                    if from.m.is_some() { to.m = from.m }
                    if from.f.is_some() { to.f = from.f }
                },
                None => made.push((by, who, one)),
            }
        }
        for (by, _, one) in made { put(by, one) }
    }

    for path in &sources.plugins {
        let Some(name) = name_of(path) else { continue };
        let stem = path.file_stem().unwrap_or_default().to_string_lossy();
        let stem = stem.strip_prefix("Clothes - ").unwrap_or(&stem).to_owned();
        if let Ok(pieces) = pack_pieces(path) {
            mods.push(Mod { name: stem, pack: Some(name), alone: false, pieces: pieces.into_iter().map(|p| Other { id: p.id, name: p.name, automatic: p.automatic, thumb: p.thumb, rgb: "#808080".into(), ..Other::default() }).collect() });
        } else if fs::metadata(path).is_ok_and(|m| m.len() < 64 << 20) && fs::read(path).is_ok_and(|b| ADDS.iter().any(|a| b.windows(a.len()).any(|w| w == *a))) {
            mods.push(Mod { name: stem, alone: true, ..Mod::default() });
        }
    }
    found.mods = mods;
    Ok(found)
}

/// The names of items in the archives of mods, and the texts for them.
fn said<'a>(reader: &Reader, archive: &dyn Fn(u64) -> Option<&'a From>, work: &Path) -> (HashMap<u32, [Option<u32>; 2]>, catalog::Words) {
    let get = |[outer, inner]: [u64; 2], end: &str| {
        let file = &archive(outer)?.0;
        String::from_utf8(reader.convert(&format!("{}/{outer:016x}.rpf/{inner:016x}.{end}", file.to_string_lossy().replace('\\', "/")), work).ok()?).ok()
    };
    let Some(names) = get(game::ITEMS, "zmt") else { return Default::default() };
    let mut words = HashMap::new();
    for text in game::TEXTS { words.extend(get(text, "zldbmt").and_then(|t| catalog::words(&t).ok()).unwrap_or_default()) }
    (catalog::labels(&names), words)
}

/// The start of a texture file, up to its data.
fn head(path: &Path) -> Option<[u8; 512]> {
    let mut head = [0; 512];
    std::io::Read::read_exact(&mut fs::File::open(path).ok()?, &mut head).ok()?;
    head.starts_with(b"DGTX").then_some(head)
}

/// The pictures as they are with these mods, as PNG. `whole`: in full size, else small ones.
pub fn pictures(place: &Place, mine: &Mine, names: &[String], whole: bool) -> Result<Vec<Option<Vec<u8>>>> {
    let found = &look(place, mine)?;
    let (program, game, exe) = reader(place);
    let reader = &Reader { program: &program, game, exe };
    let mut stores: Vec<Store> = found.stores.iter().filter_map(|s| Store::open(&s.1).ok()).collect();
    stores.extend(catalog::stores(game)?);
    let stores = &stores;
    all(names.iter().map(|name| Box::new(move || {
        let Some((key, colors)) = print_of(name) else { return Ok(None) };
        let image = if let Some(path) = found.textures.get(&key) {
            let file = fs::read(path)?;
            ensure!(file.len() > 512, "Unexpected texture file");
            texture::alone(file[24..40].try_into()?, &file[512..], 0)?.map(|mut image| {
                if colors != [0; 3] { image.fill(colors) }
                image
            })
        } else {
            stores.iter().find_map(|s| Some((s, s.find(key)?))).map(|(s, i)| catalog::picture(reader, s, i, colors, whole)).transpose()?
        };
        let side = if whole { 1024 } else { 320 };
        image.map(|image| image.sized(side, side).png()).transpose()
    }) as Box<dyn FnOnce() -> Result<_> + Send + '_>).collect(), if whole { 3 } else { 8 })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_name_of_a_mods_file_says_which_entry_it_is() {
        for name in ["1b7970fced1dfae8.zmt.patch.json", "sub/1B7970FCED1DFAE8.png", "1b7970fced1dfae8"] { assert_eq!(number(name), 0x1b79_70fc_ed1d_fae8, "{name}") }
        assert_eq!(number("a/b.zmt.xml"), game::number("a/b.zmt"));
    }

    #[test]
    fn the_last_mod_with_the_number_has_the_item() {
        let dir = tempfile::tempdir().unwrap();
        let mods: Vec<_> = [("One", "0xAB12CD34"), ("Two", "nothing"), ("Three", "")].map(|(name, text)| {
            let home = dir.path().join(name);
            fs::create_dir(&home).unwrap();
            if !text.is_empty() { fs::write(home.join("a.xml"), text).unwrap() }
            (name.to_owned(), home, vec!["a.xml".to_owned()])
        }).into();
        let who = |fits: &dyn Fn(&str) -> bool, says| owner(&mods, fits, says);
        assert_eq!(who(&|f| f == "a.xml", Some("0xab12cd34")).unwrap(), "One");
        assert_eq!(who(&|f| f == "a.xml", None).unwrap(), "Three");
        assert_eq!(who(&|_| false, None), None);
    }

    #[test]
    fn a_folder_of_the_loader_counts_only_with_the_loader() {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir_all(dir.path().join("mods/rpf")).unwrap();
        assert!(loaders(dir.path()).is_empty());
        fs::write(dir.path().join("mods").join(LOADER), "").unwrap();
        assert_eq!(loaders(dir.path()), [dir.path().join("mods")]);
        let list = dir.path().join("mods/vicerpf");
        assert!(installed(&list).is_empty());
        fs::create_dir(&list).unwrap();
        fs::write(list.join("mods.json"), r#"{"mods":[{"name":"One","files":["a.rpf/b"],"version":2},{"name":"Two"}]}"#).unwrap();
        assert_eq!(installed(&list).iter().map(|m| (m.0.as_str(), m.2.len())).collect::<Vec<_>>(), [("One", 1), ("Two", 0)]);
    }

    /// `CLOTHES_TOOLS` is a folder with the catalog, `CLOTHES_GAME` the game, `CLOTHES_ROOT` a runner's folder with mods.
    #[test]
    #[ignore = "needs the game and mods"]
    fn real_mods() {
        let var = |n: &str| PathBuf::from(std::env::var(n).unwrap());
        let (root, game, tools) = (var("CLOTHES_ROOT"), var("CLOTHES_GAME"), var("CLOTHES_TOOLS"));
        let place = Place { root, stores: game::textures(&game).unwrap(), exe: crate::places::game_exe(&game).unwrap(), game, tools, shelf: false, library: false, prepare: true, vise: "" };
        for _ in 0..2 {
            let started = std::time::Instant::now();
            let found = look(&place, &Mine::default()).unwrap();
            println!("{:?}\n{:?} {:?}", started.elapsed(), found.tables, found.stores);
            for one in &found.mods {
                println!("{} ({} pieces) {:?} {}", one.name, one.pieces.len(), one.pack, one.alone);
                for piece in one.pieces.iter().take(4) { println!("   {} / {} {:?} {:?} {:?}", piece.name, piece.color, piece.garment, piece.areas, piece.rgb) }
            }
            let names: Vec<String> = found.mods.iter().flat_map(|m| &m.pieces).flat_map(|p| &p.areas).flat_map(|a| [&a.m, &a.f]).flatten().take(6).cloned().collect();
            let started = std::time::Instant::now();
            for (n, p) in names.iter().zip(pictures(&place, &Mine::default(), &names, true).unwrap()) {
                println!("   {n}: {:?}", p.as_ref().map(Vec::len));
                if let (Ok(to), Some(p)) = (std::env::var("CLOTHES_PICTURES"), p) { fs::write(Path::new(&to).join(format!("{n}.png")), p).unwrap() }
            }
            println!("{:?} for the pictures", started.elapsed());
        }
    }
}
