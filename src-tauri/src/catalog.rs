//! Makes what the pieces are built from, out of the game on this PC: the list of its garments, stores and
//! categories, and the three tables that a piece is added to. The program itself comes without any of it.
//!
//! ViceRPF reads the game's files, which stay as they are. Everything made here goes to one folder of this
//! program, once for each version of the game. The numbers are the names that the tables have for things.

use std::{
    collections::{BTreeMap, BTreeSet, HashMap, HashSet},
    fs, path::{Path, PathBuf}, process::Command,
    sync::{Mutex, atomic::{AtomicUsize, Ordering}},
    time::UNIX_EPOCH,
};

use anyhow::{Context, Result, ensure};
use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::{blanks, game, clothes::joaat, shape, texture::{self, Image, Store}};

/// Grows when something here makes other data.
const VERSION: u32 = 6;
const STAMP: &str = "made-from.json";
/// All that `make` leaves, the stamp last.
const FILES: [&str; 5] = ["catalog.json", "models.json", "tables.zip", "tables.rpf", STAMP];
const SHAPES: &str = "shapes";

/// For him, for her: everything the shops can sell, and everything the wardrobe can hold.
const SHOP: [u32; 2] = [0x39C5_D33F, 0x9D28_EA9C];
const WARDROBE: [u32; 2] = [0x5843_69CB, 0xD1F7_F979];
const NAME: u32 = 0x00DC_A6E6;
const COLOR: u32 = 0x7318_6832;
/// A plain shirt for prints that go all over it, for him and for her, and the print setup it takes.
const PLAIN: [(&str, [u32; 2]); 2] = [("White", [0x1A40_3DA7, 0x0868_019C]), ("Black", [0x759F_7468, 0x8155_11F1])];
const PLAIN_SHAPES: [u64; 2] = [0x5BED_689E_931C_A007, 0xC5E2_54B9_D567_111E];
pub const ALL_OVER: u32 = 0x8BCC_A7ED;
pub const WHOLE: &str = "whole-shirt";

/// How far it is, and what is done now.
#[derive(Clone, Serialize)]
pub struct Step {
    pub text: String,
    /// From 0 to 100. None: nobody knows.
    pub percent: Option<u64>,
}

/// The files it was made from, as they were then.
#[derive(PartialEq, Serialize, Deserialize)]
struct Stamp {
    version: u32,
    files: Vec<(String, u64, u64)>,
}

fn stamp<'a>(game: &Path, names: impl Iterator<Item = &'a String>) -> Result<Stamp> {
    let files = names.map(|name| {
        let meta = fs::metadata(game.join(name)).with_context(|| format!("The game has no {name}"))?;
        Ok((name.clone(), meta.len(), meta.modified()?.duration_since(UNIX_EPOCH).unwrap_or_default().as_secs()))
    }).collect::<Result<_>>()?;
    Ok(Stamp { version: VERSION, files })
}

/// Whether the data here is that of this game.
pub fn current(tools: &Path, game: &Path) -> bool {
    let made = fs::read(tools.join(STAMP)).ok().and_then(|b| serde_json::from_slice::<Stamp>(&b).ok());
    made.is_some_and(|made| FILES.iter().all(|f| tools.join(f).is_file()) && !made.files.is_empty()
        && stamp(game, made.files.iter().map(|f| &f.0)).is_ok_and(|now| now == made))
}

// ---- ViceRPF ----

pub struct Reader<'a> {
    pub program: &'a Path,
    pub game: &'a Path,
    pub exe: PathBuf,
}

impl Reader<'_> {
    pub fn run(&self, args: &[&std::ffi::OsStr]) -> Result<Vec<u8>> {
        use std::os::windows::process::CommandExt;
        let out = Command::new(self.program).arg("--exe").arg(&self.exe).args(args)
            // With a list of names on this PC it would write names where numbers are looked for.
            .env("VICERPF_NAMES", self.program.with_file_name("no-names.txt"))
            .creation_flags(0x0800_0000 | 0x4000) // no console window, below normal priority
            .output().context("ViceRPF did not start")?;
        ensure!(out.status.success(), "ViceRPF stopped. {}", String::from_utf8_lossy(&out.stderr).lines().rfind(|l| !l.is_empty()).unwrap_or("It gave no reason."));
        Ok(out.stdout)
    }

    /// One file of the game in a form that can be read.
    pub fn convert(&self, file: &str, work: &Path) -> Result<Vec<u8>> {
        let out = tempfile::tempdir_in(work)?;
        self.run(&["convert".as_ref(), self.game.join(file).as_ref(), "-o".as_ref(), out.path().as_ref()])?;
        let made = files(out.path())?;
        ensure!(made.len() == 1, "ViceRPF made nothing of {file}");
        Ok(fs::read(&made[0])?)
    }

    fn text(&self, file: &str, work: &Path) -> Result<String> {
        String::from_utf8(self.convert(file, work)?).with_context(|| format!("ViceRPF made something else of {file}"))
    }
}

/// All files in a folder and those in it.
pub fn files(dir: &Path) -> Result<Vec<PathBuf>> {
    let mut all = vec![];
    for entry in fs::read_dir(dir)? {
        let path = entry?.path();
        if path.is_dir() { all.extend(files(&path)?) } else { all.push(path) }
    }
    all.sort();
    Ok(all)
}

/// Does all of these, a few at a time. The first that fails is the result.
pub fn all<T: Send>(jobs: Vec<Box<dyn FnOnce() -> Result<T> + Send + '_>>, at_once: usize) -> Result<Vec<T>> {
    let count = jobs.len();
    let jobs = Mutex::new(jobs.into_iter().enumerate());
    let done = Mutex::new(Vec::with_capacity(count));
    std::thread::scope(|s| {
        for _ in 0..at_once.min(count) {
            s.spawn(|| loop {
                let Some((i, job)) = jobs.lock().unwrap().next() else { break };
                let one = job();
                let failed = one.is_err();
                done.lock().unwrap().push((i, one));
                if failed { jobs.lock().unwrap().by_ref().for_each(drop) }
            });
        }
    });
    let mut done = done.into_inner().unwrap();
    done.sort_by_key(|d| (d.1.is_ok(), d.0));
    done.into_iter().map(|(_, one)| one).collect()
}

// ---- reading the tables ----

/// What is between the end of `open` and `close`, from the first `open` on.
fn between<'a>(text: &'a str, open: &str, close: &str) -> Option<&'a str> {
    let from = text.find(open)? + open.len();
    Some(&text[from..from + text[from..].find(close)?])
}

/// The contents of the first element of this name.
pub fn value<'a>(text: &'a str, name: &str) -> Option<&'a str> {
    let at = text.find(&format!("<{name}"))?;
    let from = at + text[at..].find('>')? + 1;
    Some(&text[from..from + text[from..].find('<')?])
}

pub fn number(text: &str) -> Option<u32> {
    u32::from_str_radix(text.strip_prefix("0x")?, 16).ok()
}

pub fn hex(n: u32) -> String {
    format!("0x{n:08X}")
}

/// A number of eight bytes as the tables have it.
fn key(text: &str) -> Option<u64> {
    Some(u64::from_str_radix(text.get(..16)?, 16).ok()?.swap_bytes())
}

fn items(list: &str) -> impl Iterator<Item = &str> {
    list.split("<Item>").skip(1).filter_map(|i| i.split('<').next())
}

type Matrix = [[f64; 3]; 3];

fn matrix(text: &str) -> Option<Matrix> {
    let v: Vec<f64> = text.split(',').map(|n| n.trim().parse().ok()).collect::<Option<_>>()?;
    (v.len() == 12).then(|| [[v[0], v[1], 0.0], [v[4], v[5], 0.0], [v[8], v[9], 1.0]])
}

fn times(a: &Matrix, b: &Matrix) -> Matrix {
    std::array::from_fn(|i| std::array::from_fn(|j| (0..3).map(|k| a[i][k] * b[k][j]).sum()))
}

/// A layer of a print setup.
pub struct Layer {
    pub key: u64,
    flags: u8,
    pub colors: [u32; 3],
    /// From the garment to the picture.
    place: Matrix,
    /// 0: all over the garment, 1: the chest and back seen straight on.
    set: u32,
}

impl Layer {
    pub fn placement(&self) -> Vec<f64> {
        let mut at: Vec<f64> = [(0, 0), (1, 0), (2, 0), (0, 1), (1, 1), (2, 1)].iter()
            .map(|&(i, k)| (self.place[i][k] * 10000.0).round_ties_even() / 10000.0 + 0.0).collect();
        if self.set == 1 { at.push(1.0); }
        at
    }
}

const LAYER: &str = "<Item type=\"_0x77F0121D\">";

pub fn layers(block: &str) -> Option<Vec<Layer>> {
    let whole = matrix(value(block, "_0x6E8249BF")?)?;
    block.split(LAYER).skip(1).map(|l| Some(Layer {
        key: key(value(l, "_0x5ADAFF50")?)?,
        flags: u8::from_str_radix(value(l, "_0x4B621302")?.get(..2)?, 16).ok()?,
        colors: items(between(l, "<_0x0D23EE2D", "</_0x0D23EE2D")?).map(|n| n.parse().ok()).collect::<Option<Vec<u32>>>()?.try_into().ok()?,
        place: times(&whole, &matrix(value(l, "_0x8B424621")?)?),
        set: value(l, "_0x87652EFD")?.parse().ok()?,
    })).collect()
}

/// A clothing record: the text, and the one it takes what it does not have from.
pub struct Record<'a> {
    pub text: &'a str,
    pub above: Option<u32>,
}

/// The numbers in pairs: an item and its section.
fn pairs(text: &str) -> Vec<(u32, u32)> {
    text.split("<_0xD3B360C4>").skip(1).filter_map(|p| Some((number(p.split('<').next()?)?, number(value(p, "_0xC4FE8AF4")?)?))).collect()
}

/// What can be sold, and what each stock list has.
struct Stock {
    sets: HashMap<u32, Vec<(u32, u32)>>,
    /// In the order of the file: number, set, items.
    lists: Vec<(u32, u32, Vec<(u32, u32)>)>,
}

fn stock(text: &str) -> Result<Stock> {
    const ODD: &str = "The game's list of what shops have is not as expected";
    let first = text.find("\n  <_0xE85AA04F ").context(ODD)?;
    let second = first + text[first..].find("\n  <_0x1C51E604 ").context(ODD)?;
    let sets = text[first..second].split("\n    <Item type=\"_0xBE8EEB8D\">").skip(1)
        .filter_map(|i| Some((number(value(i, "kEY")?)?, pairs(i)))).collect();
    let lists: Vec<_> = text[second..].split("\n    <Item type=\"_0x792235FD\">").skip(1)
        .filter_map(|i| Some((number(value(i, "kEY")?)?, number(value(i, "type")?)?, pairs(i.split("<_0xF7CA4011").next()?)))).collect();
    ensure!(!lists.is_empty(), ODD);
    Ok(Stock { sets, lists })
}

pub type Words = HashMap<u32, String>;

pub fn words(text: &str) -> Result<Words> {
    let list: HashMap<String, Value> = serde_json::from_str(text)?;
    Ok(list.into_iter().filter_map(|(k, v)| Some((number(&k).unwrap_or_else(|| joaat(&k)), v.as_str()?.to_owned()))).collect())
}

/// The numbers of the texts for the name and the color of each item.
pub fn labels(names: &str) -> HashMap<u32, [Option<u32>; 2]> {
    let label = |text: &str, kind: u32| text.split("<type>").skip(1).find_map(|t| {
        (number(t.split('<').next()?)? == kind).then(|| t.split("<_0x33429E55 n=\"1\">").nth(1).and_then(|t| items(t).next()).and_then(number)).flatten()
    });
    names.split("type=\"_0xBE8D71A3\">").skip(1).filter_map(|t| {
        let t = t.split("</_0x063FA3F2>").next()?;
        Some((number(value(t, "kEY")?)?, [label(t, NAME), label(t, COLOR)]))
    }).collect()
}

/// The wardrobe shows an item's own picture where it has one, and else its tile. VISE copies that picture to an added item. So each of
/// these items (with its section) that has one gets another to copy from, without a picture. That one is the same to the game, or lacks some of
/// the marks that only a few special garments have. Best is one with the same marks, then one of the same section.
pub fn stands(names: &str, items: &[(u32, String)]) -> BTreeMap<String, String> {
    let wanted: HashSet<u32> = items.iter().map(|i| i.0).collect();
    let mut pictured: HashMap<u32, bool> = HashMap::new();
    for text in names.split("type=\"_0xBE8D71A3\">").skip(1) {
        let text = text.split("</_0x063FA3F2>").next().unwrap_or_default();
        let Some(n) = value(text, "kEY").and_then(number).filter(|n| wanted.contains(n)) else { continue };
        *pictured.entry(n).or_default() |= text.contains("<_0xC583E822") || text.contains("type=\"_0xC583E822\"");
    }
    // What the game knows of an item, without its number and that of its name, and its marks: for whom it is, and others.
    let mut about: HashMap<u32, (String, BTreeSet<&str>)> = HashMap::new();
    for text in names.split("type=\"_0x78A842AD\">").skip(1) {
        let text = text.split("</_0x063FA3F2>").next().unwrap_or_default();
        let Some(n) = value(text, "kEY").and_then(number).filter(|n| pictured.contains_key(n)) else { continue };
        let Some(marks) = between(text, "<_0xF964BFB7 ", "</_0xF964BFB7>") else { continue };
        let mut rest = text.replace(marks, "").replace(&hex(n), "");
        if let Some(own) = value(text, "_0xA56A5DFC") { rest = rest.replace(own, "") }
        about.insert(n, (rest, marks.split("<kEY>").skip(1).filter_map(|m| m.split('<').next()).collect()));
    }
    let mut free: HashMap<&str, Vec<&(u32, String)>> = HashMap::new();
    for item in items.iter().filter(|i| pictured.get(&i.0) == Some(&false)) {
        if let Some((text, _)) = about.get(&item.0) { free.entry(text).or_default().push(item) }
    }
    items.iter().filter(|i| pictured.get(&i.0) == Some(&true)).filter_map(|(n, section)| {
        let (text, marks) = about.get(n)?;
        let fits = free.get(text.as_str())?.iter().rev().filter(|f| !about[&f.0].1.is_empty() && about[&f.0].1.is_subset(marks));
        Some((hex(*n), hex(fits.max_by_key(|f| (about[&f.0].1.len(), f.1 == *section))?.0)))
    }).collect()
}

/// The print setups by their numbers.
pub fn print_blocks(prints: &str) -> HashMap<u32, &str> {
    prints.split("\n    <Item type=\"_0x40E79F52\">").skip(1).filter_map(|b| Some((number(value(b, "_0xACEC22BE")?)?, b))).collect()
}

/// The clothing records by the numbers of their items.
pub fn records(text: &str) -> HashMap<u32, Record<'_>> {
    text.split("<_0x65121749>").skip(1).filter_map(|text| {
        Some((text.get(..10).and_then(number)?, Record { text, above: between(text, "<_0x080EEC39>", "<").and_then(number) }))
    }).collect()
}

/// The colors of the shop's tiles, by item.
pub fn tiles(text: &str) -> HashMap<u32, u32> {
    text.split("\n    <Item key=\"").skip(1)
        .filter_map(|t| Some((number(t.get(..10)?)?, value(t.split("\n    </Item>").next()?, "_0xFBA9FC9E")?.parse().ok()?))).collect()
}

impl Record<'_> {
    /// The number of the print setup, for a garment that has one.
    pub fn printed(&self) -> Option<u32> {
        const TAG: &str = "0xD9F1087B</_0x6098A50E>";
        let after = self.text[self.text.find(TAG)? + TAG.len()..].trim_start().strip_prefix("<_0x063FA3F2 n=\"1\">")?.trim_start().strip_prefix("<Item>")?;
        after.get(..10).and_then(number)
    }
}

// ---- the catalog ----

#[derive(Clone, Serialize)]
pub struct Area {
    pub layers: Vec<usize>,
    pub picture: String,
    #[serde(rename = "box")]
    pub bounds: [f64; 4],
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub wide: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    /// The number of its part.
    pub part: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub place: Option<[f64; 6]>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub at: Option<Vec<Vec<f64>>>,
}

#[derive(Clone, Serialize)]
pub struct Item {
    pub item: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub record: Option<String>,
    pub preset: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub copy: Option<String>,
    pub section: String,
    pub areas: Vec<Area>,
    /// Another garment that is much the same, where the game has this one only for the other person.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub near: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
}

#[derive(Serialize)]
pub struct Color {
    pub name: String,
    pub rgb: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub m: Option<Item>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub f: Option<Item>,
}

impl Color {
    pub fn who(&mut self, who: usize) -> &mut Option<Item> {
        if who == 0 { &mut self.m } else { &mut self.f }
    }
    pub fn get(&self, who: usize) -> Option<&Item> {
        if who == 0 { self.m.as_ref() } else { self.f.as_ref() }
    }
}

#[derive(Serialize)]
pub struct Garment {
    pub name: String,
    #[serde(rename = "type")]
    pub kind: &'static str,
    pub colors: Vec<Color>,
    /// Of a blank only: its cut pieces.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub shape: Option<Value>,
}

/// What kind of garment something is, by the words in its name. The first that fits.
struct Kinds(Vec<(&'static str, Regex)>, Regex, Regex);

impl Kinds {
    fn new() -> Result<Self> {
        let of = |words: &str| Regex::new(&format!("(?i){words}"));
        Ok(Self([
            ("Jerseys", r"jersey|baseball top"), ("Hoodies & sweatshirts", r"hoodie|sweatshirt"), ("Jackets", r"jacket|gilet|coat|shrug"),
            ("Bras & bikini tops", r"bra(s|lette|lettes)?\b|bikini|corset"), ("Swimwear", r"swim|sarong"),
            ("Dresses & bodysuits", r"dress(es)?$|bodysuit|jumpsuit|romper"), ("Tank tops", r"tank|sleeveless|vest"),
            ("Shirts", r"(cuban|casual|dress|plaid|polo|tactical|denim|patterned|flannel|western|track) shirt|^shirts"), ("T-shirts", r"t-shirt|tee"),
            ("Shirts", r"shirt"), ("Tops", r"top|layer|sweater|crew"), ("Caps & hats", r"cap|hat|beanie|headwear|visor|headscarf|bandana"),
            ("Masks", r"mask|balaclava"), ("Shoes", r"stiletto|sneaker|shoe|runner|slide|boot|sandal|flop|slip|low|high|heel|trainer|skate"),
            ("Glasses & jewelry", r"shades|glasses|eyewear|jewel|necklace|wristband|chain"), ("Pants & shorts", r"jean|pant|short|legging|skirt|denim|jogger|chino"),
        ].into_iter().map(|(name, words)| Ok((name, of(words)?))).collect::<Result<_>>()?, of("low top|high top|slip-on")?, of("shoe|sneaker")?))
    }

    fn of(&self, section: &str, name: &str) -> &'static str {
        for text in [section, name] {
            if self.1.is_match(text) {
                return "Shoes";
            }
            if let Some((kind, _)) = self.0.iter().find(|(kind, words)| !(*kind == "Tops" && self.2.is_match(text)) && words.is_match(text)) {
                return kind;
            }
        }
        "Other"
    }
}

/// The picture a print shows, and the colors it is filled with.
pub type Print = (u64, [u32; 3]);

pub fn print_name((key, colors): &Print) -> String {
    if *colors == [0; 3] { format!("{key:016x}") } else { format!("{key:016x}-{:08x}-{:08x}-{:08x}", colors[0], colors[1], colors[2]) }
}

pub fn print_of(name: &str) -> Option<Print> {
    let mut parts = name.split('-');
    let key = parts.next().filter(|p| p.len() == 16).and_then(|p| u64::from_str_radix(p, 16).ok())?;
    let colors: Vec<u32> = parts.map(|p| u32::from_str_radix(p, 16).ok()).collect::<Option<_>>()?;
    Some((key, if colors.is_empty() { [0; 3] } else { colors.try_into().ok()? }))
}

pub fn stores(game: &Path) -> Result<Vec<Store>> {
    game::stores(game)?.iter().map(|path| Store::open(path)).collect()
}

/// A print as it is on the garment. Large ones in half their size, if it is not to be `whole`.
pub fn picture(reader: &Reader, store: &Store, index: usize, colors: [u32; 3], whole: bool) -> Result<Image> {
    let info = texture::info(&store.records[index]);
    let level = usize::from(info.width >= 1024 && !whole);
    let mut image = match store.image(index, level)? {
        Some(image) => image,
        None => {
            let work = tempfile::tempdir()?;
            // A store can also be one of a mod, in another folder.
            let name = format!("{}/{:016x}", store.path.to_string_lossy().replace('\\', "/"), store.keys[index]);
            Image::from_png(&reader.convert(&name, work.path())?)?.sized(info.width >> level, info.height >> level)
        }
    };
    if colors != [0; 3] {
        image.fill(colors);
    }
    Ok(image)
}

fn clean(name: &str) -> String {
    let mut out = String::new();
    let mut rest = name;
    while let Some(at) = rest.find("~case_") {
        let Some(end) = rest[at + 6..].find('~') else { break };
        out.push_str(&rest[..at]);
        rest = &rest[at + 6 + end + 1..];
    }
    out + rest
}

struct Shop {
    names: Vec<String>,
    lists: [Option<u32>; 2],
}

/// The `joaat` of a name without this end, from that of the whole name.
fn without(whole: u32, end: &str) -> u32 {
    let unshift = |h: u32, n: u32| (1..=32 / n).fold(h, |r, _| h ^ (r >> n));
    // What 1 + 2^n is multiplied with to be 1 again.
    let undo = |n: u32| (0..5).fold(1u32, |x, _| x.wrapping_mul(2u32.wrapping_sub(x.wrapping_mul(1 + (1 << n)))));
    let mut h = unshift(whole.wrapping_mul(undo(15)), 11).wrapping_mul(undo(3));
    for c in end.bytes().rev() {
        h = unshift(h, 6).wrapping_mul(undo(10)).wrapping_sub(u32::from(c));
    }
    h = h.wrapping_add(h << 3);
    h ^= h >> 11;
    h.wrapping_add(h << 15)
}

/// The shops, by their pair of stock lists: the files of the shops name both. Each file is with the `joaat` of its name.
fn shops(files: &[(u32, Vec<u8>)], lists: &HashMap<u32, (u32, Vec<(u32, u32)>)>, words: &Words) -> Vec<Shop> {
    let mut shops: Vec<Shop> = vec![];
    for (stem, bytes) in files {
        let numbers: Vec<u32> = bytes.as_chunks::<4>().0.iter().map(|b| u32::from_le_bytes(*b)).collect();
        let own = SHOP.map(|set| numbers.iter().copied().find(|n| lists.get(n).is_some_and(|(s, items)| *s == set && !items.is_empty())));
        if own == [None; 2] {
            continue;
        }
        let ends = ["_motclo", "_mtlcont", "_clubstealcar"];
        // The text for the file's own name says where the shop is, too. Else there is the name of the company in the file.
        let name = words.get(stem).or_else(|| ends.iter().find_map(|end| words.get(&without(*stem, end))))
            .or_else(|| numbers.iter().filter_map(|n| words.get(n)).find(|t| (2..=40).contains(&t.chars().count()) && !t.contains(['~', '%'])));
        if name.is_none() && own.contains(&None) {
            continue; // Every real shop has something for both.
        }
        let name = name.cloned().unwrap_or_else(|| "Another store".to_owned());
        match shops.iter_mut().find(|s| s.lists == own) {
            Some(shop) if shop.names.contains(&name) => {}
            Some(shop) => shop.names.push(name),
            None => shops.push(Shop { names: vec![name], lists: own }),
        }
    }
    shops.iter_mut().for_each(|shop| shop.names.sort()); // The order of the files is another one on each PC.
    shops
}

/// Makes the data for this game. `tools` has ViceRPF in it already.
pub fn make(tools: &Path, program: &Path, game: &Path, exe: &Path, say: &(dyn Fn(Step) + Sync)) -> Result<()> {
    let work = tempfile::Builder::new().prefix("clothing-").tempdir()?;
    let reader = Reader { program, game, exe: exe.to_owned() };
    let (work_dir, reader) = (work.path(), &reader);
    // How long each part takes is much the same everywhere, so it says how far this is.
    let (done, now) = (AtomicUsize::new(0), Mutex::new(String::new()));
    let step = |weight: usize, text: &str| {
        let percent = (done.fetch_add(weight, Ordering::Relaxed) + weight).min(99) as u64;
        let mut now = now.lock().unwrap();
        if !text.is_empty() { *now = text.to_owned() }
        say(Step { text: now.clone(), percent: Some(percent) });
    };
    step(0, "Finding the game’s clothes…");
    let source = &game::find(reader, work_dir, &|| step(2, ""))?;
    let from = stamp(game, source.used.iter())?;
    step(0, "Reading the game’s clothes…");

    enum Read { Text(String), Files(Vec<(u32, Vec<u8>)>), Models(HashMap<u64, String>) }
    // The three tables alone in a small archive, so that ViceRPF can make them anew without the game's large ones.
    let made = work_dir.join("tables.rpf");
    let mut jobs: Vec<Box<dyn FnOnce() -> Result<Read> + Send + '_>> = vec![];
    for (file, weight) in source.tables.iter().chain([&source.items, &source.stock]).map(|f| (f, 6)).chain(source.texts.iter().map(|f| (f, 2))) {
        jobs.push(Box::new(move || {
            let text = reader.text(file, work_dir)?;
            step(weight, "");
            Ok(Read::Text(text))
        }));
    }
    jobs.push(Box::new(move || {
        let out = work_dir.join("shops");
        reader.run(&["extract".as_ref(), reader.game.join(&source.places).as_ref(), "-o".as_ref(), out.as_ref()])?;
        #[derive(Deserialize)]
        struct Entry { path: String, joaat: String }
        let list = reader.run(&["ls".as_ref(), "--json".as_ref(), reader.game.join(&source.places).as_ref()])?;
        let numbers: HashMap<String, u32> = String::from_utf8_lossy(&list).lines().filter_map(|l| serde_json::from_str::<Entry>(l).ok())
            .filter_map(|e| Some((e.path.rsplit('/').next()?.to_owned(), u32::from_str_radix(&e.joaat, 16).ok()?))).collect();
        let all = files(&out)?.into_iter().filter_map(|f| Some((*numbers.get(&*f.file_name()?.to_string_lossy())?, f)))
            .map(|(n, f)| Ok((n, fs::read(f)?))).collect::<Result<Vec<_>>>()?;
        ensure!(!all.is_empty(), "ViceRPF found no stores in the game.");
        step(2, "");
        Ok(Read::Files(all))
    }));
    jobs.push(Box::new(|| {
        let alone = work_dir.join("tables");
        for (name, file) in source.names.iter().zip(&source.tables) {
            let to = alone.join(name);
            fs::create_dir_all(to.parent().context("Missing folder")?)?;
            fs::write(to, reader.run(&["cat".as_ref(), reader.game.join(file).as_ref()])?)?;
        }
        reader.run(&["repack".as_ref(), reader.game.join(&source.small).as_ref(), alone.as_ref(), "-o".as_ref(), made.as_ref()])?;
        step(8, "");
        Ok(Read::Files(vec![]))
    }));
    for archive in &source.models {
        jobs.push(Box::new(move || {
            #[derive(Deserialize)]
            struct Entry { hash: String, path: String }
            let list = reader.run(&["ls".as_ref(), "--json".as_ref(), reader.game.join(archive).as_ref()])?;
            step(1, "");
            Ok(Read::Models(String::from_utf8_lossy(&list).lines().filter_map(|l| serde_json::from_str::<Entry>(l).ok())
                .filter(|e| e.path.ends_with(".zdd")).filter_map(|e| Some((u64::from_str_radix(&e.hash, 16).ok()?, e.path))).collect()))
        }));
    }
    let (mut texts, mut places, mut models) = (vec![], vec![], HashMap::new());
    for one in all(jobs, 6)? {
        match one {
            Read::Text(text) => texts.push(text),
            Read::Files(files) => places.extend(files),
            Read::Models(some) => models.extend(some),
        }
    }
    let [prints, tiles, records, names, shop, general, menu, clothes, more]: [String; 9] = texts.try_into().map_err(|_| anyhow::anyhow!("Missing tables"))?;
    step(0, "Sorting the garments…");

    let print_blocks = print_blocks(&prints);
    let record = self::records(&records);
    let tile = self::tiles(&tiles);
    let labels = labels(&names);
    let (general, menu) = (words(&general)?, words(&menu)?);
    let mut own = words(&clothes)?;
    own.extend(words(&more)?);
    let said = |item: u32, what: usize| labels.get(&item)?[what].and_then(|n| own.get(&n)).cloned();
    let section_name = |n: u32| menu.get(&n).filter(|t| !t.is_empty()).map(|t| clean(t));
    let stock = stock(&shop)?;
    let lists: HashMap<u32, (u32, Vec<(u32, u32)>)> = stock.lists.iter().map(|(n, set, items)| (*n, (*set, items.clone()))).collect();
    step(2, "");

    // The stores.
    let mut chains = shops(&places, &lists, &general);
    let count = |n: Option<u32>| n.map_or(0, |n| lists[&n].1.len());
    let mut shown: Vec<(Value, Shop)> = chains.drain(..).map(|chain| {
        let parts: Vec<(&str, Option<&str>)> = chain.names.iter().map(|n| n.split_once(" - ").map_or((n.as_str(), None), |(a, b)| (a, b.split(" - ").next()))).collect();
        let mut first: Vec<&str> = vec![];
        parts.iter().for_each(|p| if !first.contains(&p.0) { first.push(p.0) });
        let name = if first.len() < 3 { first[0].to_owned() } else { format!("{} and {} more", first[0], first.len() - 1) };
        let at: Vec<&str> = if first.len() == 1 { parts.iter().filter_map(|p| p.1).collect::<BTreeSet<_>>().into_iter().collect() } else { first };
        (json!({"name": name, "places": at, "keys": {"m": chain.lists[0].map(hex), "f": chain.lists[1].map(hex)},
            "sells": {"m": count(chain.lists[0]), "f": count(chain.lists[1])}}), chain)
    }).collect();
    shown.sort_by_cached_key(|(s, chain)| (std::cmp::Reverse(count(chain.lists[0]) + count(chain.lists[1])), s["name"].as_str().unwrap_or_default().to_owned()));

    // What is for him and for her, with its sections.
    let shelves: [HashMap<u32, BTreeSet<u32>>; 2] = std::array::from_fn(|who| {
        let mut all: HashMap<u32, BTreeSet<u32>> = HashMap::new();
        for (x, n) in stock.sets.get(&SHOP[who]).into_iter().flatten().chain(lists.values().filter(|l| l.0 == SHOP[who]).flat_map(|l| &l.1)) {
            all.entry(*x).or_default().insert(*n);
        }
        all
    });
    let wardrobe: [HashSet<u32>; 2] = WARDROBE.map(|set| stock.sets.get(&set).into_iter().flatten().map(|p| p.0).collect());

    // The garments with a print, in the order of the lists.
    let printed = |n: u32| record.get(&n)?.printed();
    let (mut seen, mut by_print): (HashSet<u32>, Vec<(u32, Vec<u32>)>) = Default::default();
    let mut at_print: HashMap<u32, usize> = HashMap::new();
    for (_, set, items) in &stock.lists {
        for (x, _) in items.iter().filter(|_| SHOP.contains(set)) {
            if seen.insert(*x) && let Some(print) = printed(*x).filter(|p| print_blocks.contains_key(p)) {
                let at = *at_print.entry(print).or_insert_with(|| { by_print.push((print, vec![])); by_print.len() - 1 });
                by_print[at].1.push(*x);
            }
        }
    }
    let setups: HashMap<u32, Vec<Layer>> = by_print.iter().map(|(p, _)| *p).chain([ALL_OVER])
        .filter_map(|p| Some((p, layers(print_blocks.get(&p)?)?))).collect();

    // Their prints, and where each is on its picture.
    let pools = stores(game)?;
    let find = |key: u64| pools.iter().enumerate().find_map(|(n, pool)| Some((n, pool.find(key)?)));
    let wide = |m: &Matrix| {
        let d = m[0][0] * m[1][1] - m[0][1] * m[1][0];
        let sides = [(m[1][1].abs() + m[1][0].abs()) / d.abs(), (m[0][1].abs() + m[0][0].abs()) / d.abs()];
        sides[0].min(sides[1]) > 0.6
    };
    type Shown = Vec<(Print, Vec<usize>)>;
    let mut wanted: BTreeMap<Print, (usize, usize)> = BTreeMap::new();
    let spots: HashMap<u32, Shown> = by_print.iter().filter_map(|(preset, _)| {
        let mut spots: Shown = vec![];
        for (i, layer) in setups.get(preset)?.iter().enumerate() {
            if let Some(spot) = spots.iter_mut().find(|s| s.0.0 == layer.key) {
                if layer.flags & 0x1C == 0 { spot.1.push(i) }
                continue;
            }
            let Some((pool, index)) = find(layer.key).filter(|_| layer.key != 0 && layer.flags & 0x1C == 0) else { continue };
            if [98, 99, 78].contains(&texture::info(&pools[pool].records[index]).format) {
                wanted.insert((layer.key, layer.colors), (pool, index));
                spots.push(((layer.key, layer.colors), vec![i]));
            }
        }
        Some((*preset, spots))
    }).collect();
    let threads = std::thread::available_parallelism().map_or(4, |n| n.get()).clamp(2, 12);
    let total = wanted.len().max(1);
    step(0, "Looking at the prints…");
    let looked = AtomicUsize::new(0);
    let (pools, look) = (&pools, &|print: Print, (pool, index): (usize, usize)| -> Result<_> {
        let bounds = picture(reader, &pools[pool], index, [0; 3], false)?.bounds();
        let n = looked.fetch_add(1, Ordering::Relaxed);
        let part = |n: usize| n * 20 / total;
        if part(n + 1) > part(n) { step(part(n + 1) - part(n), "") }
        Ok((print, bounds.map(|b| b.map(|n| (n * 1000.0).round_ties_even() / 1000.0))))
    });
    let bounds: HashMap<Print, Option<[f64; 4]>> = all(wanted.iter().map(|(&print, &spot)| {
        Box::new(move || look(print, spot)) as Box<dyn FnOnce() -> Result<_> + Send + '_>
    }).collect(), threads)?.into_iter().collect();

    // Which model each of them wears.
    let mut models_used: BTreeMap<String, (String, bool)> = BTreeMap::new();
    let model = |mut n: u32| -> Option<u64> {
        let mut seen = HashSet::new();
        while let Some(r) = record.get(&n).filter(|_| seen.insert(n)) {
            let first = r.text.split("<_0x41ACF8EB hex=\"1\">").skip(1).filter_map(key).find(|k| *k != 0);
            match first { Some(k) => return Some(k), None => n = r.above? }
        }
        None
    };
    let mut wear = |item: u32, preset: u32, areas: &mut [Area]| -> Option<String> {
        let hash = model(item)?;
        let name = format!("{hash:016x}");
        let used = models_used.entry(name.clone()).or_insert((models.get(&hash)?.clone(), false));
        for area in areas {
            let mut at: Vec<Vec<f64>> = vec![];
            for &l in &area.layers {
                let layer = &setups[&preset][l];
                let p = layer.placement();
                if layer.set == 1 { used.1 = true; }
                if !at.contains(&p) { at.push(p) }
            }
            area.at = Some(at);
        }
        Some(name)
    };

    let item = |x: u32, preset: u32, who: usize| -> Option<Item> {
        let section = *shelves[who].get(&x)?.iter().find(|n| menu.get(n).is_some_and(|t| !t.is_empty()))?;
        if !wardrobe[who].contains(&x) || !tile.contains_key(&x) || record.get(&x)?.text.matches(&hex(preset)).count() != 1 {
            return None;
        }
        let mut areas: Vec<Area> = spots.get(&preset)?.iter().filter_map(|(print, layers)| Some(Area {
            layers: layers.clone(), picture: print_name(print), bounds: bounds.get(print).copied().flatten()?, wide: wide(&setups[&preset][layers[0]].place),
            name: None, part: None, place: None, at: None,
        })).collect();
        // The decal someone would change comes first, and a sheet in the garment's own colors last.
        let size = |a: &Area| (a.bounds[2] - a.bounds[0]) * (a.bounds[3] - a.bounds[1]) * if a.wide { 4.0 } else { 1.0 };
        areas.sort_by(|a, b| (a.wide && a.picture.contains('-')).cmp(&(b.wide && b.picture.contains('-'))).then(size(b).total_cmp(&size(a))));
        (1..=4).contains(&areas.len()).then(|| Item { item: hex(x), record: None, preset: hex(preset), copy: None, section: hex(section), areas, near: None, model: None })
    };
    let kinds = Kinds::new()?;
    let mut garments: Vec<(String, u32, Garment)> = vec![];
    let mut found: HashMap<(String, String), usize> = HashMap::new();
    let shade = |x: u32| { let v = tile[&x]; [v & 255, v >> 8 & 255, v >> 16 & 255] };
    for (preset, items) in &by_print {
        for &x in items {
            let who = usize::from(!shelves[0].contains_key(&x));
            let Some(mut it) = item(x, *preset, who) else { continue };
            let (Some(name), Some(section)) = (said(x, 0), number(&it.section)) else { continue };
            let shelf = section_name(section).unwrap_or_default();
            let at = *found.entry((name.clone(), shelf.clone())).or_insert_with(|| {
                garments.push((shelf.clone(), section, Garment { kind: kinds.of(&shelf, &name), name, colors: vec![], shape: None }));
                garments.len() - 1
            });
            let name = said(x, 1).unwrap_or_default();
            let colors = &mut garments[at].2.colors;
            let at = colors.iter().position(|c| c.name == name).unwrap_or_else(|| {
                let [r, g, b] = shade(x);
                colors.push(Color { name, rgb: format!("#{r:02x}{g:02x}{b:02x}"), m: None, f: None });
                colors.len() - 1
            });
            if colors[at].get(who).is_none() {
                it.model = wear(x, *preset, &mut it.areas);
                *colors[at].who(who) = Some(it);
            }
        }
    }
    ensure!(garments.len() > 50, "Too few of the game's garments were understood. This version of the game may be too new for this program.");

    // The other person gets the nearest garment there is.
    let shade = |c: &Color| -> [f64; 3] { std::array::from_fn(|i| f64::from(u8::from_str_radix(&c.rgb[i * 2 + 1..i * 2 + 3], 16).unwrap_or(0))) };
    let mut nearest = vec![];
    for (g, (_, _, garment)) in garments.iter().enumerate() {
        for (c, color) in garment.colors.iter().enumerate() {
            for who in [0, 1] {
                let (None, Some(mine)) = (color.get(who), color.get(1 - who)) else { continue };
                let (own, mut best): (_, Option<(f64, Item)>) = (shade(color), None);
                for (_, _, other) in garments.iter().filter(|o| o.2.kind == garment.kind) {
                    for theirs in &other.colors {
                        let Some(it) = theirs.get(who).filter(|t| t.areas.len() == mine.areas.len()) else { continue };
                        let colors: f64 = shade(theirs).iter().zip(own).map(|(a, b)| (a - b).abs()).sum();
                        let sections = [it, mine].map(|i| number(&i.section).and_then(section_name));
                        let spots: f64 = it.areas.iter().zip(&mine.areas).flat_map(|(a, b)| a.bounds.iter().zip(b.bounds)).map(|(a, b)| (a - b).abs()).sum();
                        let far = colors / 8.0 + if sections[0] == sections[1] { 0.0 } else { 25.0 } + 40.0 * spots;
                        if best.as_ref().is_none_or(|b| far < b.0) {
                            let name = if theirs.name.is_empty() { other.name.clone() } else { format!("{} ({})", other.name, theirs.name) };
                            best = Some((far, Item { near: Some(name), ..it.clone() }));
                        }
                    }
                }
                nearest.extend(best.filter(|b| b.0 < 120.0).map(|b| (g, c, who, b.1)));
            }
        }
    }
    for (g, c, who, it) in nearest {
        *garments[g].2.colors[c].who(who) = Some(it);
    }

    // The sections a piece can go to: for each person an item that is only there, and the stores that have it.
    let used: HashSet<u32> = garments.iter().flat_map(|g| &g.2.colors).flat_map(|c| [&c.m, &c.f]).flatten().filter_map(|i| number(&i.section)).collect();
    struct Section { id: u32, name: String, like: [Option<u32>; 2], stores: [Vec<usize>; 2] }
    let mut sections: Vec<Section> = vec![];
    for who in [0, 1] {
        for (x, all) in shelves[who].iter().collect::<BTreeMap<_, _>>() {
            for &n in all.iter().filter(|n| used.contains(n)) {
                let at = sections.iter().position(|s| s.id == n).unwrap_or_else(|| {
                    let stores = std::array::from_fn(|w| shown.iter().enumerate().filter(|(_, (_, chain))|
                        chain.lists[w].is_some_and(|k| lists[&k].1.iter().any(|p| p.1 == n))).map(|(i, _)| i).collect());
                    sections.push(Section { id: n, name: section_name(n).unwrap_or_default().trim().to_owned(), like: [None; 2], stores });
                    sections.len() - 1
                });
                if all.len() == 1 && wardrobe[who].contains(x) && sections[at].like[who].is_none() {
                    sections[at].like[who] = Some(*x);
                }
            }
        }
    }
    let twice: HashMap<String, usize> = sections.iter().fold(HashMap::new(), |mut all, s| { *all.entry(s.name.clone()).or_default() += 1; all });
    for section in sections.iter_mut().filter(|s| twice[&s.name] > 1) {
        let at: BTreeSet<&str> = section.stores.iter().flatten().filter_map(|&i| shown[i].0["name"].as_str()).collect();
        if !at.is_empty() {
            section.name += &format!(" ({})", at.into_iter().take(2).collect::<Vec<_>>().join(", "));
        }
    }
    sections.retain(|s| s.like != [None; 2]);
    sections.sort_by_key(|s| s.name.to_lowercase());

    let mut garments: Vec<Garment> = garments.into_iter().map(|g| g.2).collect();
    step(0, "Laying out the blanks…");
    if setups.contains_key(&ALL_OVER) {
        let (garments_now, models) = (&garments, &models);
        let (shirt, others) = std::thread::scope(|scope| {
            let shirt = scope.spawn(|| plain_shirt(reader, work_dir, garments_now, models));
            let others = blanks::make(reader, work_dir, garments_now, models, threads);
            (shirt.join().expect("shirt"), others)
        });
        garments.extend(shirt?.into_iter().chain(others?));
    }
    step(3, "");
    // Each type begins with its blanks, in their own order.
    garments.sort_by_key(|g| (g.kind, g.shape.is_none(), if g.shape.is_none() { g.name.clone() } else { String::new() }));

    // Room for new pictures: where each store ends, and a texture in it that is like ours.
    let room = pools.iter().enumerate().map(|(n, pool)| {
        let like = pool.records.iter().position(|r| { let i = texture::info(r); (i.format, i.width, i.height, i.levels) == (99, 1024, 1024, 9) })
            .context("The game's texture stores are not as expected")?;
        Ok(json!({"path": pool.path.strip_prefix(game)?.to_string_lossy().replace('/', "\\"), "shard": n, "last": format!("{:016x}", pool.keys.last().unwrap_or(&0)),
            "template": format!("{:016x}", pool.keys[like]), "record": pool.records[like].iter().map(|b| format!("{b:02x}")).collect::<String>()}))
    }).collect::<Result<Vec<_>>>()?;
    let own: Vec<(u32, String)> = garments.iter().flat_map(|g| &g.colors).flat_map(|c| [&c.m, &c.f]).flatten()
        .filter_map(|i| Some((number(i.record.as_ref().unwrap_or(&i.item))?, i.section.clone()))).collect();
    let catalog = json!({
        "version": 1, "stands": stands(&names, &own), "pools": room, "tables": source.names.iter().map(|n| [n.clone(), format!("mods/platform/{n}")]).collect::<Vec<_>>(), "stores": shown.iter().map(|s| &s.0).collect::<Vec<_>>(), "garments": garments,
        "sections": sections.iter().map(|s| {
            let like: serde_json::Map<_, _> = ["m", "f"].into_iter().zip(s.like).filter_map(|(w, n)| Some((w.to_owned(), json!(hex(n?))))).collect();
            json!({"id": hex(s.id), "name": s.name, "like": like, "stores": {"m": s.stores[0], "f": s.stores[1]}})
        }).collect::<Vec<_>>(),
    });

    step(0, "Saving…");
    fs::create_dir_all(tools)?;
    let _ = fs::remove_file(tools.join(STAMP)); // Half of the new and half of the old is nothing.
    let _ = fs::remove_dir_all(tools.join(SHAPES));
    let put = |name: &str, bytes: &[u8]| -> Result<()> {
        let mut file = tempfile::NamedTempFile::new_in(tools)?;
        std::io::Write::write_all(&mut file, bytes)?;
        file.persist(tools.join(name))?;
        Ok(())
    };
    let mut zip = zip::ZipWriter::new(std::io::Cursor::new(vec![]));
    let options = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated).compression_level(Some(1));
    for (name, text) in source.names.iter().zip([&prints, &tiles, &records]) {
        zip.start_file(format!("{name}.xml"), options)?;
        std::io::Write::write_all(&mut zip, text.as_bytes())?;
        step(2, "");
    }
    put("tables.zip", &zip.finish()?.into_inner())?;
    put("tables.rpf", &fs::read(&made)?)?;
    put("catalog.json", &serde_json::to_vec(&catalog)?)?;
    put("models.json", &serde_json::to_vec(&models_used)?)?;
    put(STAMP, &serde_json::to_vec(&from)?)?;
    say(Step { text: "Ready".into(), percent: Some(100) });
    Ok(())
}

/// The plain T-shirt with a print setup that covers all of it. Its prints are ours, one on each part.
fn plain_shirt(reader: &Reader, work: &Path, garments: &[Garment], models: &HashMap<u64, String>) -> Result<Option<Garment>> {
    /// Part, name, meters across, and how far below the part's edge it starts. None: at the end of the sleeve.
    const SPOTS: [(&str, &str, f64, Option<f64>); 4] = [("front", "Front", 0.73, Some(-0.09)), ("back", "Back", 0.73, Some(-0.03)),
        ("right", "Right sleeve", 0.24, None), ("left", "Left sleeve", 0.24, None)];
    // Her shirt is narrower at the shoulders.
    const NARROW: f64 = 0.93;
    let paths: Option<Vec<&String>> = PLAIN_SHAPES.iter().map(|k| models.get(k)).collect();
    let Some(paths) = paths else { return Ok(None) };
    let mut shapes = vec![];
    let mut spots = vec![];
    for (who, path) in paths.iter().enumerate() {
        let (mut shape, parts) = shape::shirt(&reader.convert(path, work)?)?;
        if who == 1 { shape["size"] = json!(NARROW) }
        shapes.push(shape);
        let mut areas = vec![Area { layers: vec![0], picture: WHOLE.into(), bounds: [0.0, 0.0, 1.0, 1.0], wide: true, name: None, part: None, place: None, at: None }];
        for (i, (part, label, mut width, top)) in SPOTS.into_iter().enumerate() {
            let number = parts.iter().position(|p| p.name == part).context("The game's shirt is not as expected")?;
            let own = &parts[number];
            let [a, b, c, d, e, f] = own.flat;
            let mut top = top.unwrap_or(d * own.area[2] + f - width + 0.01);
            if who == 1 && !part.ends_with("t") { (width, top) = (width * NARROW, top * NARROW) }
            if who == 1 && part == "front" { (width, top) = (width * NARROW, top * NARROW) }
            let place = shape::rounded([a / width, b / width, c / width + 0.5, d / width, e / width, (f - top) / width]);
            areas.push(Area { layers: vec![i + 1], picture: String::new(), bounds: [0.3, 0.3, 0.7, 0.7], wide: false, name: Some(label), part: Some(number), place: Some(place), at: None });
        }
        spots.push(areas);
    }
    let mut colors = vec![];
    for (name, items) in PLAIN {
        let mut color = Color { name: name.into(), rgb: String::new(), m: None, f: None };
        for (who, number) in items.into_iter().enumerate() {
            let own = garments.iter().flat_map(|g| &g.colors).find_map(|c| Some((c, c.get(who).filter(|i| i.near.is_none() && i.item == hex(number))?)));
            let Some((theirs, own)) = own else { return Ok(None) };
            if who == 0 { color.rgb.clone_from(&theirs.rgb) }
            *color.who(who) = Some(Item {
                item: format!("whole-{}-{}", name.to_lowercase(), ["m", "f"][who]), record: Some(hex(number)), preset: own.preset.clone(), copy: Some(hex(ALL_OVER)),
                section: own.section.clone(), areas: spots[who].clone(), near: None, model: None,
            });
        }
        colors.push(color);
    }
    let shape = json!({"m": shapes[0], "f": shapes[1]});
    Ok(Some(Garment { name: "Blank T-shirt".into(), kind: "T-shirts", colors, shape: Some(shape) }))
}

// ---- for the page ----

/// Small PNG pictures of the game's prints. None: there is no such picture.
pub fn pictures(program: &Path, game: &Path, exe: &Path, names: &[String]) -> Result<Vec<Option<Vec<u8>>>> {
    let reader = &Reader { program, game, exe: exe.to_owned() };
    let pools = &stores(game)?;
    all(names.iter().map(|name| Box::new(move || {
        let Some((key, colors)) = print_of(name) else { return Ok(None) };
        let Some((pool, index)) = pools.iter().find_map(|p| Some((p, p.find(key)?))) else { return Ok(None) };
        Ok(Some(picture(reader, pool, index, colors, false)?.sized(320, 320).png()?))
    }) as Box<dyn FnOnce() -> Result<_> + Send + '_>).collect(), 8)
}

/// The shape of a garment. It is made when it is first seen, and kept.
pub fn model(tools: &Path, program: &Path, game: &Path, exe: &Path, name: &str) -> Result<Option<String>> {
    let list: HashMap<String, (String, bool)> = serde_json::from_slice(&fs::read(tools.join("models.json"))?)?;
    let Some((path, chest)) = list.get(name) else { return Ok(None) };
    let file = tools.join(SHAPES).join(format!("{name}.json"));
    if let Ok(text) = fs::read_to_string(&file) {
        return Ok(Some(text));
    }
    let work = tempfile::Builder::new().prefix("clothing-").tempdir()?;
    let reader = Reader { program, game, exe: exe.to_owned() };
    let text = shape::worn(&reader.convert(path, work.path())?, *chest)?.to_string();
    fs::create_dir_all(tools.join(SHAPES))?;
    let mut new = tempfile::NamedTempFile::new_in(tools.join(SHAPES))?;
    std::io::Write::write_all(&mut new, text.as_bytes())?;
    new.persist(file)?;
    Ok(Some(text))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_name_without_its_end_is_found_from_the_number() {
        for end in ["_a", "_motclo", "_mtlcont", "_clubstealcar"] {
            assert_eq!(without(joaat(&format!("shop_01b_sg12345{end}")), end), joaat("shop_01b_sg12345"));
        }
        assert_eq!(without(joaat("shop"), ""), joaat("shop"));
    }

    #[test]
    fn kinds_go_by_the_first_words_that_fit() {
        let kinds = Kinds::new().unwrap();
        for (section, name, kind) in [("Basketball Jerseys", "", "Jerseys"), ("Low Top Sneakers", "", "Shoes"), ("Crew Neck T-Shirts", "", "T-shirts"),
            ("Casual Shirts", "", "Shirts"), ("Things", "Trucker Cap", "Caps & hats"), ("Things", "Thing", "Other")] {
            assert_eq!(kinds.of(section, name), kind, "{section} {name}");
        }
    }

    #[test]
    fn a_garment_with_a_picture_gets_one_without_that_is_the_same_to_the_game() {
        let about = |n: u32, tag: &str| {
            let (kind, marks) = tag.split_once(' ').unwrap_or((tag, "men"));
            let marks: String = marks.split(' ').map(|m| format!("<Item> <kEY>{m}</kEY> </Item>")).collect();
            format!("<_0x063FA3F2 type=\"_0x78A842AD\"> <kEY>{}</kEY> <_0xA56A5DFC hex=\"1\">{n:016x}</_0xA56A5DFC> <type>{kind}</type> <_0xF964BFB7 n=\"1\"> {marks} </_0xF964BFB7> </_0x063FA3F2>", hex(n))
        };
        let shown = |n: u32, picture: bool| format!("<_0x063FA3F2 type=\"_0xBE8D71A3\"> <kEY>{}</kEY> {} </_0x063FA3F2>", hex(n), if picture { "<Item type=\"_0xC583E822\">" } else { "" });
        let text = [(1, "shirt", true), (2, "shirt", false), (3, "shirt", false), (4, "cap", true), (5, "hat", false), (6, "shirt", false)].map(|(n, tag, p)| about(n, tag) + &shown(n, p)).concat();
        let on = |shelves: &[(u32, &str)]| stands(&text, &shelves.iter().map(|(n, s)| (*n, (*s).to_owned())).collect::<Vec<_>>());
        let one = |n: u32| BTreeMap::from([(hex(1), hex(n))]);
        assert_eq!(on(&[(1, "b"), (2, "a"), (3, "b"), (4, "b"), (5, "b")]), one(3), "one of the same section, and none for the cap");
        assert_eq!(on(&[(1, "c"), (2, "a"), (3, "b")]), one(2));
        assert!(on(&[(1, "b"), (4, "b"), (5, "b")]).is_empty());
        // Special ones have more marks. One for the other person never fits.
        let text = [(1, "shirt men rare", true), (2, "shirt men", false), (3, "shirt women", false), (4, "shirt men old", false), (5, "shirt rare men", false)].map(|(n, tag, p)| about(n, tag) + &shown(n, p)).concat();
        let on = |some: &[u32]| stands(&text, &some.iter().map(|n| (*n, "a".to_owned())).collect::<Vec<_>>());
        assert_eq!(on(&[1, 2, 3, 4, 5]), one(5));
        assert_eq!(on(&[1, 2, 3, 4]), one(2));
        assert!(on(&[1, 3, 4]).is_empty());
    }

    #[test]
    fn names_of_prints_go_there_and_back() {
        for print in [(0x0102_0304_0506_0708, [0; 3]), (5, [1, 0, 0xFFFF_FFFF])] {
            assert_eq!(print_of(&print_name(&print)), Some(print));
        }
        assert_eq!((print_of("whole-shirt"), print_of("1"), print_of("0102030405060708-1")), (None, None, None));
        assert_eq!(clean("~case_upper~Hats~case_none~ & more"), "Hats & more");
    }

    #[test]
    fn the_first_failure_ends_the_work() {
        let jobs = |bad: usize| (0..20).map(|i| Box::new(move || { ensure!(i != bad, "bad"); Ok(i) }) as Box<dyn FnOnce() -> Result<usize> + Send>).collect::<Vec<_>>();
        assert_eq!(all(jobs(99), 3).unwrap(), (0..20).collect::<Vec<_>>());
        assert!(all(jobs(7), 3).is_err());
    }

    /// `CLOTHES_TOOLS` is a folder with ViceRPF and gets the data, `CLOTHES_GAME` is the game.
    #[test]
    #[ignore = "needs the game"]
    fn real_catalog() {
        let var = |n: &str| PathBuf::from(std::env::var(n).unwrap());
        let (tools, game) = (var("CLOTHES_TOOLS"), var("CLOTHES_GAME"));
        let (program, exe) = (tools.join("vicerpf.exe"), crate::places::game_exe(&game).unwrap());
        let started = std::time::Instant::now();
        make(&tools, &program, &game, &exe, &|s| println!("{:6.1} s {:3}% {}", started.elapsed().as_secs_f64(), s.percent.unwrap(), s.text)).unwrap();
        assert!(current(&tools, &game));
        let catalog: Value = serde_json::from_slice(&fs::read(tools.join("catalog.json")).unwrap()).unwrap();
        let mut first = BTreeMap::new();
        for g in catalog["garments"].as_array().unwrap() {
            first.entry(g["type"].as_str().unwrap()).or_insert_with(|| g["shape"].is_object());
        }
        assert!(first.iter().all(|(kind, blank)| *blank || *kind == "Other"), "{first:?}");
        // Each blank has a picture and items of its own.
        let blanks: Vec<&Value> = catalog["garments"].as_array().unwrap().iter().filter(|g| g["shape"].is_object()).collect();
        let shown: BTreeSet<&str> = blanks.iter().map(|g| ["m", "f"].iter().find_map(|w| g["colors"][0][w]["areas"][0]["picture"].as_str()).unwrap()).collect();
        assert_eq!(shown.len(), blanks.len());
        let items: Vec<&str> = blanks.iter().flat_map(|g| g["colors"].as_array().unwrap()).flat_map(|c| ["m", "f"].map(|w| c[w]["item"].as_str())).flatten().collect();
        assert_eq!(items.iter().collect::<BTreeSet<_>>().len(), items.len());
        let mut names = BTreeSet::new();
        for area in catalog["garments"].as_array().unwrap().iter().flat_map(|g| g["colors"].as_array().unwrap()).flat_map(|c| [&c["m"], &c["f"]])
            .filter_map(|i| i["areas"].as_array()).flatten() {
            names.insert(area["picture"].as_str().unwrap().to_owned());
        }
        let names: Vec<_> = names.into_iter().filter(|n| print_of(n).is_some()).collect();
        let started = std::time::Instant::now();
        let some = pictures(&program, &game, &exe, &names[..24]).unwrap();
        println!("{} of 24 pictures in {:?}, {} in all", some.iter().flatten().count(), started.elapsed(), names.len());
        assert!(some.iter().all(Option::is_some));
        if let Ok(to) = std::env::var("CLOTHES_PICTURES") {
            for (some, all) in names.chunks(64).zip(names.chunks(64).map(|n| pictures(&program, &game, &exe, n).unwrap())) {
                some.iter().zip(all).for_each(|(n, p)| fs::write(Path::new(&to).join(format!("{n}.png")), p.unwrap()).unwrap());
            }
        }
        let models: BTreeMap<String, Value> = serde_json::from_slice(&fs::read(tools.join("models.json")).unwrap()).unwrap();
        for name in models.keys().take(std::env::var("CLOTHES_MODELS").map_or(3, |n| n.parse().unwrap())) {
            let started = std::time::Instant::now();
            println!("{name}: {} bytes in {:?}", model(&tools, &program, &game, &exe, name).unwrap().unwrap().len(), started.elapsed());
        }
    }
}
