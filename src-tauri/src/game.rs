//! Finds the files of the game that something is read from, at the first start and after each update of the game.
//!
//! None of their names is in this program. A file is known by a number, the checksum that the game's archives have in
//! place of its name. Which archive has it is looked up, and so is the name where one is needed: the game comes with
//! lists of its own files.

use std::{collections::{BTreeSet, HashMap}, fs, path::{Path, PathBuf}, sync::{LazyLock, Mutex}};

use anyhow::{Context, Result, ensure};
use regex::bytes::Regex;
use serde::Deserialize;

use crate::{catalog::{Reader, all, files}, clothes::joaat};

/// What a print is called and looks like, the tiles of the shops, the garments. A piece is added to these three.
pub const TABLES: [u64; 3] = [0x1B79_70FC_ED1D_FAE8, 0x6AB8_1B1B_19B6_74E2, 0xF06B_207F_E115_DD02];
/// An archive in one of the archives, and the file in there.
pub const ITEMS: [u64; 2] = [0xF2FF_6F6F_5C55_64C9, 0x9DB3_B261_41D4_E80C];
const STOCK: [u64; 2] = [0x382B_C5C7_0EAD_9405, 0x09FF_881E_9929_5558];
/// Texts in general, of the shops, of clothes, and of more clothes.
pub const TEXTS: [[u64; 2]; 4] = [
    [0x8410_E9BB_60B9_8D7E, 0x0691_1816_43BA_CE08], [0x8410_E9BB_60B9_8D7E, 0x5D9E_90B6_D169_5111],
    [0x8410_E9BB_60B9_8D7E, 0x464D_6808_49AB_C702], [0x4C1F_373F_979F_756C, 0x7F26_CF02_2725_C232],
];
const PLACES: u64 = 0xABCA_4118_FFF7_0722;
/// The archives with the shapes. The game does not have all of them.
const MODELS: [u64; 23] = [
    0xFD4F_5FAA_183B_2F0F, 0x9315_9F61_256F_F5AE, 0x64E5_4058_72DA_5F9E, 0x5B34_BFFD_D134_9FFC, 0x6936_CCE3_3A50_317E,
    0x7472_9661_5AA5_BE9D, 0xA769_40D4_128D_2C95, 0xE189_82F3_5826_1309, 0x54C7_64CC_3F91_862F, 0x64FE_9B23_A963_6261,
    0xC419_B81C_2667_30C4, 0x436B_C7C5_DE07_5758, 0x9E76_BF2D_48C3_A0BF, 0x98D7_B2E2_3800_0266, 0xDBF8_8F3C_F879_8BFC,
    0xF91B_309B_B998_27AE, 0x970A_C2A2_169C_7108, 0xA75D_D2CD_F781_554C, 0x5C28_DC11_F0DB_C6B3, 0x345F_68E6_E419_6E62,
    0x57FF_BF51_70C9_EA10, 0xCD7A_054A_02CE_9125, 0x349C_9E73_28F8_7E97,
];
/// The stores with the prints, in their order.
const STORES: [u32; 4] = [0x0475_3D7B, 0x815C_0EE1, 0xF04E_AE66, 0xAC10_E3F6];
/// Archives up to this size are looked through for the lists.
const SMALL: u64 = 16 << 20;

/// Where everything is, as paths in the folder of the game. In archives they go on with the numbers.
pub struct Files {
    pub tables: [String; 3],
    /// The names of the tables.
    pub names: [String; 3],
    pub items: String,
    pub stock: String,
    pub texts: [String; 4],
    pub places: String,
    pub models: Vec<String>,
    /// The smallest archive there is.
    pub small: String,
    /// The files on the disk that all this is in.
    pub used: BTreeSet<String>,
}

/// The number of a name: the first half of MurmurHash3 (x64, 128 bits), without the ending.
pub fn number(name: &str) -> u64 {
    const A: u64 = 0x87C3_7B91_1142_53D5;
    const B: u64 = 0x4CF5_AD43_2745_937F;
    let mix = |mut k: u64| {
        k = (k ^ k >> 33).wrapping_mul(0xFF51_AFD7_ED55_8CCD);
        k = (k ^ k >> 33).wrapping_mul(0xC4CE_B9FE_1A85_EC53);
        k ^ k >> 33
    };
    let name = name.to_ascii_lowercase();
    let stem = match name.rfind('.') { Some(dot) if !name[dot..].contains('/') => &name[..dot], _ => &name[..] };
    let (mut a, mut b) = (0u64, 0u64);
    for part in stem.as_bytes().chunks(16) {
        let mut block = [0; 16];
        block[..part.len()].copy_from_slice(part);
        let half = |at: usize| u64::from_le_bytes(block[at..at + 8].try_into().unwrap());
        a ^= half(0).wrapping_mul(A).rotate_left(31).wrapping_mul(B);
        if part.len() == 16 { a = a.rotate_left(27).wrapping_add(b).wrapping_mul(5).wrapping_add(0x52DC_E729) }
        b ^= half(8).wrapping_mul(B).rotate_left(33).wrapping_mul(A);
        if part.len() == 16 { b = b.rotate_left(31).wrapping_add(a).wrapping_mul(5).wrapping_add(0x3849_5AB5) }
    }
    a ^= stem.len() as u64;
    b ^= stem.len() as u64;
    a = a.wrapping_add(b);
    b = b.wrapping_add(a);
    mix(a).wrapping_add(mix(b))
}

/// The files with this ending in a folder and those in it, up to so many levels down.
pub fn ending(dir: &Path, end: &str, levels: usize, out: &mut Vec<PathBuf>) {
    for entry in fs::read_dir(dir).into_iter().flatten().flatten() {
        let path = entry.path();
        if path.extension().is_some_and(|e| e.eq_ignore_ascii_case(end)) { out.push(path) }
        else if levels > 0 && path.is_dir() { ending(&path, end, levels - 1, out) }
    }
}

fn relative(game: &Path, path: &Path) -> String {
    path.strip_prefix(game).unwrap_or(path).to_string_lossy().replace('\\', "/")
}

/// The folder of the game that has its texture stores, as a path in it: two levels down, and there they are in folders again.
pub fn textures(game: &Path) -> Option<String> {
    let folder = |dir: PathBuf| fs::read_dir(dir).into_iter().flatten().flatten().map(|e| e.path()).filter(|p| p.is_dir());
    folder(game.join("data")).find(|dir| {
        let mut found = vec![];
        ending(dir, "ttpf", 1, &mut found);
        !found.is_empty()
    }).map(|dir| relative(game, &dir))
}

/// The four stores with the prints.
pub fn stores(game: &Path) -> Result<Vec<PathBuf>> {
    let mut found = vec![];
    ending(&game.join("data"), "ttpf", 2, &mut found);
    STORES.iter().map(|n| found.iter().find(|p| p.file_stem().is_some_and(|s| joaat(&s.to_string_lossy()) == *n)).cloned()
        .context("The game’s texture stores are not as expected")).collect()
}

/// All of the files, looked for in all archives. `step` hears of each half.
pub fn find(reader: &Reader, work: &Path, step: &dyn Fn()) -> Result<Files> {
    let game = reader.game;
    let mut archives = vec![];
    ending(game, "rpf", 3, &mut archives);
    archives.sort();
    ensure!(!archives.is_empty(), "The game has no archives");
    let size = |path: &Path| fs::metadata(path).map_or(u64::MAX, |m| m.len());
    let wanted: BTreeSet<u64> = TABLES.into_iter().chain([ITEMS[0], STOCK[0], PLACES]).chain(TEXTS.map(|t| t[0])).chain(MODELS).collect();
    let wanted = &wanted;
    let unread = &Mutex::new(None::<String>);
    let lists = all(archives.iter().map(|archive| Box::new(move || {
        #[derive(Deserialize)]
        struct Entry { hash: String }
        // One that cannot be read has nothing for us, or the search below says what is missing.
        let list = reader.run(&["ls".as_ref(), "--json".as_ref(), archive.as_ref()]).unwrap_or_else(|error| {
            unread.lock().unwrap().get_or_insert_with(|| format!("{}: {error:#}", relative(game, archive)));
            vec![]
        });
        Ok(String::from_utf8_lossy(&list).lines().filter_map(|l| u64::from_str_radix(&serde_json::from_str::<Entry>(l).ok()?.hash, 16).ok())
            .filter(|n| wanted.contains(n)).map(|n| (n, relative(game, archive))).collect::<Vec<_>>())
    }) as Box<dyn FnOnce() -> Result<_> + Send + '_>).collect(), 6)?;
    step();
    // The first one that has it. They are sorted, so it is the same one each time.
    let mut home: HashMap<u64, String> = HashMap::new();
    for (n, archive) in lists.into_iter().flatten() { home.entry(n).or_insert(archive); }
    let at = |n: u64, end: &str| home.get(&n).map(|archive| format!("{archive}/{n:016x}.{end}"));
    let unread = unread.lock().unwrap().clone();
    let need = |n: u64, end: &str| at(n, end).with_context(|| match &unread {
        Some(why) => format!("ViceRPF cannot read all of the game’s files. {why}"),
        None => "This version of the game has its clothes in other files, which this program does not know yet.".to_owned(),
    });
    let inside = |[archive, file]: [u64; 2], end: &str| Ok::<_, anyhow::Error>(format!("{}/{file:016x}.{end}", need(archive, "rpf")?));
    let tables = [need(TABLES[0], "zmt")?, need(TABLES[1], "zmt")?, need(TABLES[2], "zmt")?];
    let top: Vec<&PathBuf> = archives.iter().filter(|a| a.parent() == Some(game)).collect();
    let small = top.iter().min_by_key(|a| size(a)).context("The game has no archives")?;
    let names = names(reader, work, &top.iter().filter(|a| size(a) <= SMALL).map(|a| a.as_path()).collect::<Vec<_>>())?;
    step();
    let mut used: BTreeSet<String> = home.values().cloned().collect();
    used.extend(stores(game)?.iter().map(|s| relative(game, s)));
    Ok(Files {
        tables, names, items: inside(ITEMS, "zmt")?, stock: inside(STOCK, "zmt")?,
        texts: [inside(TEXTS[0], "zldbmt")?, inside(TEXTS[1], "zldbmt")?, inside(TEXTS[2], "zldbmt")?, inside(TEXTS[3], "zldbmt")?],
        places: need(PLACES, "rpf")?, models: MODELS.iter().filter_map(|n| at(*n, "rpf")).collect(), small: relative(game, small), used,
    })
}

/// What the lists in these archives call the tables.
fn names(reader: &Reader, work: &Path, archives: &[&Path]) -> Result<[String; 3]> {
    static NAME: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?-u)\$\([a-z]+\)/([\w/.]+)").unwrap());
    let found: Vec<[Option<String>; 3]> = all(archives.iter().map(|archive| Box::new(move || {
        let out = tempfile::tempdir_in(work)?;
        let mut found: [Option<String>; 3] = Default::default();
        if reader.run(&["extract".as_ref(), archive.as_ref(), "-o".as_ref(), out.path().as_ref()]).is_err() { return Ok(found) }
        for file in files(out.path())? {
            let bytes = fs::read(file)?;
            if !bytes.trim_ascii_start().starts_with(b"<") && !bytes.starts_with(b"\xEF\xBB\xBF<") { continue }
            for name in NAME.captures_iter(&bytes) {
                let name = String::from_utf8_lossy(&name[1]);
                if let Some(which) = TABLES.iter().position(|n| *n == number(&name)) { found[which] = Some(name.to_ascii_lowercase()) }
            }
        }
        Ok(found)
    }) as Box<dyn FnOnce() -> Result<_> + Send + '_>).collect(), 3)?;
    let one = |which: usize| found.iter().find_map(|f| f[which].clone()).map(|n| format!("{}.zmt", n.strip_suffix(".zmt").unwrap_or(&n)))
        .context("The game’s own lists do not name its tables of clothes.");
    Ok([one(0)?, one(1)?, one(2)?])
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn numbers_are_those_of_the_archives() {
        // From ViceRPF: hash name64 <name>
        for (name, n) in [("some/folder/a_file_of_the_game", 0xB6B0_1418_BCEB_782E), ("Some/File.xml", 0x338F_7F01_5CF9_2618), ("abcdefghijklmnop", 0xC4CA_3CA3_224C_B723), ("a", 0x8555_5565_F659_7889)] {
            assert_eq!(number(name), n, "{name}");
        }
    }

    #[test]
    fn the_folder_with_the_textures_is_the_one_that_has_stores() {
        let dir = tempfile::tempdir().unwrap();
        for file in ["data/other/x.txt", "data/some/deep/x.ttpf"] {
            fs::create_dir_all(dir.path().join(file).parent().unwrap()).unwrap();
            fs::write(dir.path().join(file), "").unwrap();
        }
        assert_eq!(textures(dir.path()).as_deref(), Some("data/some"));
        assert!(textures(&dir.path().join("data")).is_none() && stores(dir.path()).is_err());
    }
}
