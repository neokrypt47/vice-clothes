//! The user's own pieces, each a copy of one of the game's garments with other prints.
//!
//! The game's files stay as they are. A piece is
//! - its pictures, as textures added beside the game's (`mods\textures\*.dgtex`, read by vise-textures),
//! - a clothing record, a print preset and a shop tile, one set for men and one for women, in the three
//!   tables that vise-vfs serves from `mods\platform`,
//! - a line in `mods\clothes\clothes.txt`, from which `CustomClothes.asi` makes the shop items.
//!
//! The tables are always made anew from the game's own, or those of another mod, and every piece there is, so
//! removing one leaves nothing behind. `tools\clothes` has what that needs: the catalog, the tables and ViceRPF.

use std::{
    collections::{BTreeMap, BTreeSet},
    fs,
    io::{Cursor, Read, Write},
    os::windows::process::CommandExt, path::{Path, PathBuf},
    process::Command,
    sync::{Mutex, atomic::{AtomicUsize, Ordering}},
};

use anyhow::{Context, Result, ensure};
use base64::{Engine, engine::general_purpose::STANDARD};
use serde::{Deserialize, Serialize};
use serde_json::value::RawValue;
use sha2::{Digest, Sha256};
use tauri::State;

use crate::{Answer, Changes, aside, bench, files::{self, is_name, there}, hold::hold, others::{self, Mine}, places::Folder};

const HOME: &str = "mods/clothes";
pub const TEXTURES: &str = "mods/textures";
const LIST: &str = "mods/clothes/clothes.txt";
/// Items VISE makes again at each start, "number garment" in hex. The plugin has VISE put ours there.
const KEPT: &str = "vise_item_preload.txt";
const OWNED: &str = "mods/clothes/made.json";
/// The files that a clothes pack (`export`) put into this folder.
const PACK: &str = "mods/clothes/pack.txt";
/// Every picture is a full color texture of this size, as most of the game's prints are.
const SIDE: usize = 1024;
/// VISE keeps 64 added items for the next start, and most pieces are two.
const MAX_ITEMS: usize = 60;
/// Pieces in one file. The archive has no limit, so a file from it can have more than one game takes.
const MAX_PACKED: usize = 5000;
/// Makes the shop items from `LIST`.
const PLUGIN: &str = "CustomClothes.asi";
/// The start of the names of folders for work, among Windows' other temporary ones.
const WORK: &str = "clothing-";
const PRINT_TAG: &str = "<_0x6098A50E>0xD9F1087B</_0x6098A50E>";
/// The type of garment that a print setup is for. The game shows a print only on a garment of its own type.
const FITS: &str = "<_0xB53667BE>";
/// Goes up when folders with blanks need their tables made again. 1: the prints of blanks fit their type of garment.
const MADE: u32 = 2;

/// Where the pieces are, and what makes them.
pub struct Place {
    /// The folder the game runs from, or one with nothing but pieces.
    pub root: PathBuf,
    pub game: PathBuf,
    /// Its folder with the texture stores, as a path in it. vise-textures looks for it below `game` in a flat folder.
    pub stores: String,
    /// The game's own program, which ViceRPF asks for.
    pub exe: PathBuf,
    /// The catalog, the tables and ViceRPF.
    pub tools: PathBuf,
    /// The pieces are only kept here, and no game reads them.
    pub shelf: bool,
    /// It is the library: a shelf that also knows which file each piece came with.
    pub library: bool,
    /// The plugin and the link to the game's textures may be added if they are missing.
    pub prepare: bool,
    /// Where someone gets a newer VISE.
    pub vise: &'static str,
}

// ---- what the page sends and gets ----

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct Pair<T> {
    pub m: Option<T>,
    pub f: Option<T>,
}

impl<T> Pair<T> {
    fn each(&self) -> impl Iterator<Item = (char, &T)> {
        [('m', self.m.as_ref()), ('f', self.f.as_ref())].into_iter().filter_map(|(who, v)| Some((who, v?)))
    }
    fn get(&self, who: char) -> Option<&T> {
        if who == 'm' { self.m.as_ref() } else { self.f.as_ref() }
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum Mode {
    /// The game's print stays.
    Keep,
    /// No print.
    None,
    Picture,
}

/// One print of the garment. In a draft the pictures are PNG data, in a piece the names of texture files.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Area {
    pub mode: Mode,
    /// Of the whole print on the garment, 1 as the game has it.
    #[serde(default = "one")]
    pub size: f64,
    #[serde(default)]
    pub m: Option<String>,
    /// Only if the women's differs.
    #[serde(default)]
    pub f: Option<String>,
}

fn one() -> f64 {
    1.0
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Piece {
    /// Its item numbers come from this, and saves know items by number. So it never changes.
    #[serde(default)]
    pub id: String,
    pub name: String,
    pub price: u32,
    #[serde(default)]
    pub automatic: bool,
    /// The game's garments it is made from, by item number.
    pub base: Pair<String>,
    pub section: String,
    /// The stores by their stock list. None: every store that has the section.
    #[serde(default)]
    pub stores: Option<Vec<String>>,
    pub areas: Vec<Area>,
    /// The picture in the shop.
    pub tile: Option<String>,
    /// The tile's picture is a mask in the garment's own shop colors.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub tinted_tile: bool,
    /// A small picture for the list of pieces.
    #[serde(default)]
    pub thumb: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Clothes {
    /// The parts this needs are here.
    pub ready: bool,
    /// The pieces are fine, but the game's files for them have to be made again. Removing none of them does that.
    pub outdated: bool,
    pub problem: Option<String>,
    /// What else the first piece brings into this folder.
    pub note: Option<String>,
    /// The pieces are only kept here.
    pub shelf: bool,
    pub pieces: Vec<Piece>,
    /// How many items one game can have.
    pub limit: usize,
    /// How many of them other mods have added.
    pub taken: usize,
    /// For the library: the file each piece came with, by the piece's id.
    pub from: BTreeMap<String, String>,
    pub catalog: Option<Box<RawValue>>,
}

// ---- the catalog, made once from the game's tables ----

#[derive(Deserialize)]
struct Catalog {
    /// What the three tables are called: in the tables archive, and where vise-vfs looks for them.
    #[serde(default = "bench::tables")]
    tables: Vec<(String, String)>,
    pools: Vec<Pool>,
    /// `catalog::stands`: what VISE copies for a piece on these.
    #[serde(default)]
    stands: BTreeMap<String, String>,
    stores: Vec<Store>,
    sections: Vec<Section>,
    garments: Vec<Garment>,
}

#[derive(Deserialize)]
struct Pool {
    path: String,
    shard: u64,
    last: String,
    template: String,
    record: String,
}

#[derive(Deserialize)]
struct Store {
    keys: Pair<String>,
}

#[derive(Deserialize)]
struct Section {
    id: String,
    like: Pair<String>,
    stores: Pair<Vec<usize>>,
}

#[derive(Deserialize)]
struct Garment {
    colors: Vec<Pair<BaseItem>>,
}

#[derive(Deserialize)]
struct BaseItem {
    item: String,
    /// The number of its clothing record, if `item` is only its name in the catalog.
    #[serde(default)]
    record: Option<String>,
    preset: String,
    /// Another garment's print setup to use in place of its own. The prints are then layers of their own.
    #[serde(default)]
    copy: Option<String>,
    section: String,
    areas: Vec<BaseArea>,
}

impl BaseItem {
    fn record(&self) -> &str {
        self.record.as_ref().unwrap_or(&self.item)
    }
}

#[derive(Deserialize)]
struct BaseArea {
    layers: Vec<usize>,
    /// From a place on the garment's sheet to one in the picture: x = 0 * u + 1 * v + 2, y = 3 * u + 4 * v + 5.
    /// None is the whole sheet.
    #[serde(default)]
    place: Option<[f64; 6]>,
}

impl Catalog {
    fn item(&self, who: char, number: &str) -> Option<&BaseItem> {
        self.garments.iter().flat_map(|g| &g.colors).filter_map(|c| c.get(who)).find(|i| i.item == number)
    }
}

// ---- numbers ----

pub(crate) fn joaat(text: &str) -> u32 {
    let mut h = 0u32;
    for c in text.bytes() {
        h = h.wrapping_add(u32::from(c.to_ascii_lowercase()));
        h = h.wrapping_add(h << 10);
        h ^= h >> 6;
    }
    h = h.wrapping_add(h << 3);
    h ^= h >> 11;
    h.wrapping_add(h << 15)
}

/// Programs in the background show no console.
const NO_WINDOW: u32 = 0x0800_0000;

fn hex(n: u32) -> String {
    format!("0x{n:08X}")
}

/// A texture key as the tables hold it.
fn key_text(key: u64) -> String {
    key.to_le_bytes().iter().map(|b| format!("{b:02x}")).collect()
}

pub fn sha(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

// ---- text of the tables ----

/// One of the game's tables as ViceRPF writes it. Copies go right behind the original.
struct Table<'a> {
    text: &'a str,
    /// Where the copies go, in the order they were made.
    added: Vec<(usize, String)>,
    /// The counts of the lists that grew.
    grown: BTreeMap<usize, usize>,
}

impl<'a> Table<'a> {
    fn new(text: &'a str) -> Self {
        Self { text, added: vec![], grown: BTreeMap::new() }
    }

    /// The item with `find` in it, which is in there once.
    fn block(&self, find: &str) -> Result<(usize, usize)> {
        let text = self.text;
        let at = text.find(find).with_context(|| format!("The game's tables do not have {find}"))?;
        ensure!(text[at + find.len()..].find(find).is_none(), "The game's tables have {find} twice");
        let mut start = text[..at].rfind('\n').map_or(0, |n| n + 1);
        while !text[start..].trim_start_matches(' ').starts_with("<Item") {
            ensure!(start > 0, "Unexpected table");
            start = text[..start - 1].rfind('\n').map_or(0, |n| n + 1);
        }
        let indent = text[start..].len() - text[start..].trim_start_matches(' ').len();
        let close = format!("\n{}</Item>", " ".repeat(indent));
        let end = start + text[start..].find(&close).context("Unexpected table")? + close.len();
        ensure!(at < end, "Unexpected table");
        Ok((start, end))
    }

    fn add(&mut self, (start, end): (usize, usize), block: String) -> Result<()> {
        let text = self.text;
        // The list is the nearest line above that is indented by one step less.
        let indent = text[start..].len() - text[start..].trim_start_matches(' ').len();
        ensure!(indent >= 2, "Unexpected table");
        let head = format!("\n{}<_", " ".repeat(indent - 2));
        let list = text[..start].rfind(&head).context("Unexpected table")? + 1;
        *self.grown.entry(list).or_default() += 1;
        self.added.push((end, block.replacen("<Item ", "<Item new=\"1\" ", 1)));
        Ok(())
    }

    fn finish(self) -> Result<String> {
        let mut edits: Vec<(usize, usize, String)> = vec![];
        for (at, more) in self.grown {
            let line = &self.text[at..at + self.text[at..].find('\n').unwrap_or(0)];
            let Some(from) = line.find(" n=\"").map(|n| n + 4) else { continue }; // The tiles are a map without a count.
            let to = from + line[from..].find('"').context("Unexpected list")?;
            let count: usize = line[from..to].parse()?;
            edits.push((at + from, at + to, (count + more).to_string()));
        }
        edits.extend(self.added.into_iter().map(|(at, block)| (at, at, format!("\n{block}"))));
        edits.sort_by_key(|e| e.0); // Stable: copies of the same original stay in order.
        let mut out = String::with_capacity(self.text.len() + edits.iter().map(|e| e.2.len()).sum::<usize>());
        let mut done = 0;
        for (from, to, text) in edits {
            out.push_str(&self.text[done..from]);
            out.push_str(&text);
            done = to;
        }
        out.push_str(&self.text[done..]);
        Ok(out)
    }
}

/// Replaces `old`, which has to be in there once.
fn swap(block: &mut String, old: &str, new: &str) -> Result<()> {
    ensure!(block.matches(old).count() == 1, "Unexpected entry: {old}");
    *block = block.replacen(old, new, 1);
    Ok(())
}

/// The contents of the element that `open` starts, as a range.
fn inside(text: &str, open: &str) -> Result<std::ops::Range<usize>> {
    let at = text.find(open).with_context(|| format!("Unexpected entry: {open}"))?;
    let from = at + text[at..].find('>').context("Unexpected entry")? + 1;
    let name = open.trim_start_matches('<').split([' ', '>']).next().unwrap_or_default();
    let to = from + text[from..].find(&format!("</{name}>")).context("Unexpected entry")?;
    Ok(from..to)
}

/// Sets every number in the list between `open` and its end from `first` on to 0.
fn clear_list(text: &mut String, open: &str, first: usize) -> Result<()> {
    let range = inside(text, open)?;
    let list = text[range.clone()].to_owned();
    let mut out = String::new();
    for (i, part) in list.split("<Item>").enumerate() {
        if i == 0 {
            out.push_str(part);
            continue;
        }
        out.push_str("<Item>");
        let end = part.find("</Item>").context("Unexpected list")?;
        out.push_str(if i > first { "0" } else { &part[..end] });
        out.push_str(&part[end..]);
    }
    text.replace_range(range, &out);
    Ok(())
}

/// What one print layer shows instead.
struct Print {
    key: u64,
    size: f64,
    place: Option<[f64; 6]>,
}

const LAYER: &str = "<Item type=\"_0x77F0121D\">";

fn change_layer(layer: &str, print: &Print) -> Result<String> {
    let mut text = layer.to_owned();
    let range = inside(&text, "<_0x5ADAFF50 ")?;
    let keys = text[range.clone()].to_owned();
    ensure!(keys.len() == 80 && keys.is_ascii(), "Unexpected print");
    let stitched = keys[16..32] != "0".repeat(16);
    // Its picture. The stitching and gloss belong to the game's print, so they go.
    text.replace_range(range, &format!("{}{}{}", key_text(print.key), "0".repeat(32), &keys[48..]));
    // Without colors to fill in, the game shows the picture's own.
    clear_list(&mut text, "<_0x0D23EE2D ", 0)?;
    if stitched {
        let range = inside(&text, "<_0x4B621302 ")?;
        let mut flags = u32::from_str_radix(&text[range.clone()], 16)?.swap_bytes();
        flags &= !0x8200;
        text.replace_range(range, &format!("{:08x}", flags.swap_bytes()));
    }
    if (print.size - 1.0).abs() > 0.001 {
        // From a place on the garment to one in the picture, so a larger print has smaller numbers.
        let range = inside(&text, "<_0x8B424621>")?;
        let mut m: Vec<f64> = text[range.clone()].split(',').map(|n| n.trim().parse()).collect::<Result<_, _>>()?;
        ensure!(m.len() == 12, "Unexpected print");
        for i in [0, 1, 4, 5] {
            m[i] /= print.size;
        }
        for i in [8, 9] {
            m[i] = (m[i] - 0.5) / print.size + 0.5;
        }
        let numbers: Vec<_> = m.iter().map(|n| ((n * 1e6).round() / 1e6).to_string()).collect();
        text.replace_range(range, &numbers.join(", "));
    }
    Ok(text)
}

/// A print setup with a layer for each of the prints, all like the first layer of `block`, which covers the garment.
fn stack_layers(block: &str, prints: &BTreeMap<usize, Print>) -> Result<String> {
    let first = block.find(LAYER).context("Unexpected print")?;
    let end = first + block[first..].find("\n      </_0xEF888D7E>").context("Unexpected print")?;
    let layer = &block[first..end];
    ensure!(layer.matches(LAYER).count() == 1 && !prints.is_empty(), "Unexpected print");
    let mut head = block[..first].to_owned();
    swap(&mut head, "<_0xEF888D7E n=\"1\">", &format!("<_0xEF888D7E n=\"{}\">", prints.len()))?;
    // Letters are sharper on a larger sheet. The first of the five is the color.
    let sizes = inside(&head, "<_0xE35ABB1B ")?;
    let sharper = head[sizes.clone()].replacen("<Item>1024</Item>", "<Item>2048</Item>", 1);
    head.replace_range(sizes, &sharper);
    let layers = prints.values().map(|print| {
        let mut text = change_layer(layer, print)?;
        let [a, b, c, d, e, f] = print.place.unwrap_or([1.0, 0.0, 0.0, 0.0, 1.0, 0.0]);
        let numbers = [a, d, 0.0, 0.0, b, e, 0.0, 0.0, c, f, 1.0, 0.0].map(|n| (((n * 1e6).round() + 0.0) / 1e6).to_string());
        // The last two are how much of the print shows and how bright it is. This one is a little faded.
        for (open, value) in [("<_0x8B424621>", numbers.join(", ")), ("<_0xC88B9E6D>", "1".to_owned()), ("<_0x0D4DD331>", "1".to_owned())] {
            let range = inside(&text, open)?;
            text.replace_range(range, &value);
        }
        Ok(text)
    }).collect::<Result<Vec<_>>>()?;
    // Behind them is a list with an entry for each layer, by its number.
    let mut tail = block[end..].to_owned();
    swap(&mut tail, "<_0x10556F9F n=\"1\">", &format!("<_0x10556F9F n=\"{}\">", prints.len()))?;
    let from = tail.find("<Item type=\"_0xA646EDA0\">").context("Unexpected print")?;
    let to = from + tail[from..].find("\n      </_0x10556F9F>").context("Unexpected print")?;
    let slots = (0..prints.len()).map(|i| {
        let mut slot = tail[from..to].to_owned();
        swap(&mut slot, "<_0x38CCF160>0<", &format!("<_0x38CCF160>{i}<"))?;
        Ok(slot)
    }).collect::<Result<Vec<_>>>()?;
    tail.replace_range(from..to, &slots.join("\n        "));
    Ok(format!("{head}{}{tail}", layers.join("\n        ")))
}

/// A piece for one of the two, ready for the tables.
struct Entry<'a> {
    item: u32,
    preset: u32,
    base: &'a BaseItem,
    /// By layer.
    prints: BTreeMap<usize, Print>,
    tile: Option<u64>,
    tinted_tile: bool,
}

fn edit_prints(table: &mut Table, entry: &Entry) -> Result<()> {
    let source = entry.base.copy.as_ref().unwrap_or(&entry.base.preset);
    let at = table.block(&format!("<_0xACEC22BE>{source}<"))?;
    let block = &table.text[at.0..at.1];
    ensure!(!table.text.contains(&hex(entry.preset)), "This number is taken: {}", hex(entry.preset));
    let mut block = if entry.base.copy.is_some() {
        // The setup comes from a T-shirt. The garment's own says what type this one is.
        let own = table.block(&format!("<_0xACEC22BE>{}<", entry.base.preset))?;
        let own = &table.text[own.0..own.1];
        let mut block = stack_layers(block, &entry.prints)?;
        let at = inside(&block, FITS)?;
        block.replace_range(at, &own[inside(own, FITS)?]);
        block
    } else {
        let mut parts: Vec<String> = block.split(LAYER).map(str::to_owned).collect();
        for (&layer, print) in &entry.prints {
            let part = parts.get_mut(layer + 1).context("Unexpected print")?;
            *part = change_layer(part, print)?;
        }
        parts.join(LAYER)
    };
    swap(&mut block, &format!("<_0xACEC22BE>{source}<"), &format!("<_0xACEC22BE>{}<", hex(entry.preset)))?;
    table.add(at, block)
}

fn edit_record(table: &mut Table, entry: &Entry) -> Result<()> {
    let find = format!("<_0x65121749>{}<", entry.base.record());
    let at = table.block(&find)?;
    let mut block = table.text[at.0..at.1].to_owned();
    ensure!(!table.text.contains(&hex(entry.item)), "This number is taken: {}", hex(entry.item));
    swap(&mut block, &find, &format!("<_0x65121749>{}<", hex(entry.item)))?;
    let tag = block.find(PRINT_TAG).context("This garment has no print")? + PRINT_TAG.len();
    let print = format!("<Item>{}</Item>", entry.base.preset);
    let from = tag + block[tag..].find(&print).context("This garment has no print")?;
    block.replace_range(from..from + print.len(), &format!("<Item>{}</Item>", hex(entry.preset)));
    ensure!(!block.contains(&entry.base.preset), "This garment names its print twice");
    table.add(at, block)
}

fn edit_tile(table: &mut Table, entry: &Entry) -> Result<()> {
    let find = format!("key=\"{}\"", entry.base.record());
    let at = table.block(&find)?;
    let mut block = table.text[at.0..at.1].to_owned();
    ensure!(!table.text.contains(&hex(entry.item)), "This number is taken: {}", hex(entry.item));
    swap(&mut block, &find, &format!("key=\"{}\"", hex(entry.item)))?;
    if let Some(key) = entry.tile {
        // The last of the five textures is the picture on the cloth.
        let range = inside(&block, "<_0x13E0DF5E ")?;
        ensure!(range.len() == 80, "Unexpected shop picture");
        block.replace_range(range.start + 64..range.end, &key_text(key));
        if !entry.tinted_tile {
            clear_list(&mut block, "<_0x6F32EE3D ", 4)?;
            // There is a picture, and it has its own colors.
            let range = inside(&block, "<_0xFB8C84AF ")?;
            let flags = u8::from_str_radix(&block[range.start..range.start + 2], 16)? | 0xC0;
            block.replace_range(range.start..range.start + 2, &format!("{flags:02x}"));
        }
    }
    table.add(at, block)
}

// ---- pictures ----

struct Texture {
    key: u64,
    bytes: Vec<u8>,
}

/// Murmur3's 64 bit half with seed 0, the game's hash of a texture name.
fn name64(name: &str) -> u64 {
    let (c1, c2) = (0x87c3_7b91_1142_53d5u64, 0x4cf5_ad43_2745_937fu64);
    let lower = name.to_ascii_lowercase();
    let data = lower.as_bytes();
    let mix = |mut k: u64| {
        k ^= k >> 33;
        k = k.wrapping_mul(0xff51_afd7_ed55_8ccd);
        k ^= k >> 33;
        k = k.wrapping_mul(0xc4ce_b9fe_1a85_ec53);
        k ^ (k >> 33)
    };
    let read = |b: &[u8]| b.iter().rev().fold(0u64, |v, &x| v << 8 | u64::from(x));
    let (mut h1, mut h2) = (0u64, 0u64);
    let blocks = data.chunks_exact(16);
    let tail = blocks.remainder();
    for b in blocks {
        h1 ^= read(&b[..8]).wrapping_mul(c1).rotate_left(31).wrapping_mul(c2);
        h1 = h1.rotate_left(27).wrapping_add(h2).wrapping_mul(5).wrapping_add(0x52dc_e729);
        h2 ^= read(&b[8..]).wrapping_mul(c2).rotate_left(33).wrapping_mul(c1);
        h2 = h2.rotate_left(31).wrapping_add(h1).wrapping_mul(5).wrapping_add(0x3849_5ab5);
    }
    if tail.len() > 8 {
        h2 ^= read(&tail[8..]).wrapping_mul(c2).rotate_left(33).wrapping_mul(c1);
    }
    if !tail.is_empty() {
        h1 ^= read(&tail[..tail.len().min(8)]).wrapping_mul(c1).rotate_left(31).wrapping_mul(c2);
    }
    h1 ^= data.len() as u64;
    h2 ^= data.len() as u64;
    h1 = h1.wrapping_add(h2);
    h2 = h2.wrapping_add(h1);
    h1 = mix(h1);
    h2 = mix(h2);
    h1.wrapping_add(h2)
}

/// A new texture has to sort behind all of the pool's, and belong to that pool.
fn free_key(name: &str, pool: &Pool, taken: &BTreeSet<u64>) -> Result<u64> {
    let last = u64::from_str_radix(&pool.last, 16)?;
    (0..1_000_000)
        .map(|n| if n == 0 { name64(name) } else { name64(&format!("{name}_{n}")) })
        .find(|k| *k > last && k & 3 == pool.shard && !taken.contains(k))
        .context("No free name for the picture")
}

fn png(bytes: &[u8]) -> Result<Vec<u8>> {
    let mut reader = png::Decoder::new(Cursor::new(bytes)).read_info().context("The picture is not a PNG")?;
    let info = reader.info();
    ensure!(
        info.width as usize == SIDE && info.height as usize == SIDE
            && info.color_type == png::ColorType::Rgba && info.bit_depth == png::BitDepth::Eight,
        "Unexpected picture"
    );
    let mut out = vec![0; SIDE * SIDE * 4];
    reader.next_frame(&mut out).context("The picture is damaged")?;
    Ok(out)
}

/// Clear pixels take the color of what is near. Else smaller sizes get dark edges.
///
/// It comes in squares of 2, 4, 8 and so on, so what is clear has one color within each block that is packed.
/// With more than one, the packed block is a little less than clear, and that shows as lines on the garment.
fn bleed(px: &mut [u8]) {
    const FAINT: u8 = 32;
    let mut level: Vec<[u32; 4]> = px.chunks_exact(4).map(|p| {
        let a = u32::from(p[3]);
        // The color of a pixel that is hardly there is not exact.
        if p[3] < FAINT { [0; 4] } else { [u32::from(p[0]) * a, u32::from(p[1]) * a, u32::from(p[2]) * a, a] }
    }).collect();
    if level.iter().all(|c| c[3] == 0) {
        return;
    }
    let mut open: Vec<usize> = (0..SIDE * SIDE).filter(|i| px[i * 4 + 3] < FAINT).collect();
    let (mut side, mut step) = (SIDE, 1);
    while side > 1 && !open.is_empty() {
        let half = side / 2;
        // The average color of each square. Its weight is small, so sums do not grow.
        level = (0..half * half).map(|i| {
            let at = i / half * 2 * side + i % half * 2;
            let four = [at, at + 1, at + side, at + side + 1].map(|n| level[n]);
            let all: u32 = four.iter().map(|c| c[3]).sum();
            let mean = (all + 3) / 4;
            std::array::from_fn(|k| if k == 3 { mean } else if all == 0 { 0 } else {
                (four.iter().map(|c| u64::from(c[k])).sum::<u64>() * u64::from(mean) / u64::from(all)) as u32
            })
        }).collect();
        (side, step) = (half, step * 2);
        open.retain(|&i| {
            let c = level[i / SIDE / step * side + i % SIDE / step];
            if c[3] > 0 {
                for k in 0..3 {
                    px[i * 4 + k] = ((c[k] / c[3]) as u8) & !1;
                }
            }
            c[3] == 0
        });
    }
}

/// A DGTX v2 file that adds a texture to a pool, as VISE's own script writes them.
fn dgtex(pool: &Pool, key: u64, pieces: &[usize], data: &[u8]) -> Result<Vec<u8>> {
    let record: Vec<u8> = (0..32).step_by(2).map(|i| u8::from_str_radix(pool.record.get(i..i + 2).unwrap_or(""), 16))
        .collect::<Result<_, _>>()?;
    ensure!(pieces.iter().sum::<usize>() == data.len() && pieces.len() <= 32, "Unexpected picture data");
    let mut head = vec![0u8; 512];
    let mut put = |at: usize, bytes: &[u8]| head[at..at + bytes.len()].copy_from_slice(bytes);
    put(0, b"DGTX");
    put(4, &2u32.to_le_bytes());
    put(8, &2u32.to_le_bytes()); // add
    put(12, &65536u32.to_le_bytes());
    put(16, &key.to_le_bytes());
    put(24, &record);
    let address = u32::from_le_bytes(record[8..12].try_into()?) & !0x1F_FFFF;
    put(32, &address.to_le_bytes());
    put(40, &u32::try_from(data.len())?.to_le_bytes());
    put(44, &u32::try_from(pieces.len())?.to_le_bytes());
    for (i, piece) in pieces.iter().enumerate() {
        put(48 + i * 4, &u32::try_from(*piece)?.to_le_bytes());
    }
    put(176, &u16::try_from(pool.path.len())?.to_le_bytes());
    put(178, pool.path.as_bytes());
    head.extend_from_slice(data);
    Ok(head)
}

/// The key and pool of a texture file.
fn read_key(bytes: &[u8]) -> Result<u64> {
    ensure!(bytes.len() > 512 && &bytes[..4] == b"DGTX", "Unexpected texture file");
    Ok(u64::from_le_bytes(bytes[16..24].try_into()?))
}

#[derive(Deserialize)]
struct Chunks {
    chunks: Vec<Chunk>,
}

#[derive(Deserialize)]
struct Chunk {
    file: String,
    start: usize,
    size: usize,
}

/// What is done now, and how far it all is.
pub struct Step {
    pub text: String,
    pub percent: u64,
    /// How far it can get before the next part is done.
    pub until: u64,
}

#[derive(Default)]
struct Done {
    pictures: usize,
    lists: usize,
    share: usize,
}

struct Tools<'a> {
    dir: PathBuf,
    game: &'a Path,
    exe: &'a Path,
    done: Mutex<Done>,
    /// How many pictures there are to make.
    pictures: AtomicUsize,
    /// An archive like `tables.rpf` with the tables of other mods, and which of the three those are.
    theirs: Option<(PathBuf, [bool; 3])>,
    say: &'a (dyn Fn(&Step) + Sync),
}

/// The shares of the three tables in the work, by how long they take, where one picture is 2.
const TABLE_SHARES: [usize; 3] = [5, 2, 6];

impl<'a> Tools<'a> {
    fn of(place: &'a Place) -> Self {
        Self { dir: place.tools.clone(), game: &place.game, exe: &place.exe, done: Mutex::default(), pictures: AtomicUsize::new(0), theirs: None, say: &bench::step }
    }

    /// The next part begins, or `more` was done. The pictures and the tables are made at the same time.
    fn step(&self, more: impl FnOnce(&mut Done)) {
        let mut done = self.done.lock().unwrap_or_else(|left| left.into_inner());
        more(&mut done);
        let (pictures, lists) = (self.pictures.load(Ordering::Relaxed), TABLE_SHARES.len());
        let mut text = vec![];
        if done.pictures < pictures {
            text.push(format!("Pictures {} of {pictures}", done.pictures));
        }
        if done.lists < lists {
            text.push(format!("Game lists {} of {lists}", done.lists));
        }
        let all = pictures * 2 + TABLE_SHARES.iter().sum::<usize>();
        // The last bit is for putting the files in place.
        let percent = |share: usize| (share * 97 / all).min(97) as u64;
        (self.say)(&Step { text: if text.is_empty() { "Checking…".into() } else { text.join(" · ") }, percent: percent(done.share), until: percent(done.share + 5) });
    }

    /// One of the parts at the end.
    fn last(&self, text: &str) {
        (self.say)(&Step { text: text.into(), percent: 97, until: 99 });
    }

    fn run(&self, work: &Path, args: &[&std::ffi::OsStr]) -> Result<Vec<u8>> {
        let mut command = Command::new(self.dir.join("vicerpf.exe"));
        command.arg("--exe").arg(self.exe).args(args).current_dir(work);
        command.creation_flags(NO_WINDOW | 0x4000); // below normal priority
        let out = command.output().context("ViceRPF did not start")?;
        ensure!(out.status.success(), "ViceRPF stopped. {}",
            String::from_utf8_lossy(&out.stderr).lines().rfind(|l| !l.is_empty()).unwrap_or("It gave no reason."));
        Ok(out.stdout)
    }

    fn encode(&self, work: &Path, name: &str, picture: &[u8], pool: &Pool, key: u64) -> Result<Vec<u8>> {
        let mut px = png(picture)?;
        bleed(&mut px);
        let source = work.join(format!("{name}.png"));
        let mut writer = png::Encoder::new(fs::File::create(&source)?, SIDE as u32, SIDE as u32);
        writer.set_color(png::ColorType::Rgba);
        writer.set_depth(png::BitDepth::Eight);
        writer.write_header()?.write_image_data(&px)?;
        let store = self.game.join(pool.path.replace('\\', "/"));
        let out = work.join(name);
        self.run(work, &["texture".as_ref(), "encode".as_ref(), "--store".as_ref(), store.as_ref(), "--key".as_ref(),
            pool.template.as_ref(), source.as_ref(), "-o".as_ref(), out.as_ref()])?;
        let Chunks { mut chunks } = serde_json::from_slice(&fs::read(out.join("chunks.json"))?)?;
        chunks.sort_by_key(|c| c.start);
        let mut data = vec![];
        for chunk in &chunks {
            let part = fs::read(out.join(&chunk.file))?;
            ensure!(chunk.start == data.len() && chunk.size == part.len(), "Unexpected picture data");
            data.extend_from_slice(&part);
        }
        self.step(|done| { done.pictures += 1; done.share += 2 });
        dgtex(pool, key, &chunks.iter().map(|c| c.size).collect::<Vec<_>>(), &data)
    }

    /// The three tables with these entries added, in the order of `names`. Each is made in a folder of its own below
    /// `work`, all at the same time.
    fn tables(&self, work: &Path, names: &[(String, String)], entries: &[Entry]) -> Result<Vec<Vec<u8>>> {
        ensure!(names.len() == TABLE_SHARES.len(), "Unexpected catalog");
        self.step(|_| ());
        let edits = [edit_prints, edit_tile, edit_record];
        std::thread::scope(|scope| {
            let running: Vec<_> = names.iter().zip(edits).zip(TABLE_SHARES).enumerate().map(|(i, (((name, _), edit), share))| scope.spawn(move || {
                let table = self.one_table(&work.join(i.to_string()), i, name, |table| entries.iter().try_for_each(|entry| edit(table, entry)))
                    .with_context(|| format!("The list {name} could not be made"))?;
                self.step(|done| { done.lists += 1; done.share += share });
                Ok(table)
            })).collect();
            running.into_iter().map(|one| one.join().expect("table")).collect()
        })
    }

    fn one_table(&self, work: &Path, i: usize, name: &str, edit: impl FnOnce(&mut Table) -> Result<()>) -> Result<Vec<u8>> {
        let theirs = self.theirs.as_ref().filter(|t| t.1[i]).map(|t| &t.0);
        let text = match theirs {
            Some(archive) => {
                fs::create_dir_all(work)?;
                others::text(&self.dir.join("vicerpf.exe"), self.exe, archive, name, work)?
            }
            None => table_text(&self.dir, name)?,
        };
        let mut table = Table::new(&text);
        edit(&mut table)?;
        let path = work.join("mod/own.rpf").join(format!("{name}.xml"));
        fs::create_dir_all(path.parent().context("Missing folder")?)?;
        fs::write(path, table.finish()?)?;
        // An archive with only the three tables stands in for the game's, which have gigabytes of other files.
        fs::create_dir_all(work.join("game"))?;
        fs::copy(theirs.unwrap_or(&self.dir.join("tables.rpf")), work.join("game/own.rpf"))?;
        self.run(work, &["mod".as_ref(), "pack".as_ref(), "game".as_ref(), "mod".as_ref(), "-o".as_ref(), "out".as_ref()])?;
        let table = self.run(work, &["cat".as_ref(), format!("out/own.rpf/{name}").as_ref()])?;
        ensure!(table.len() > 1_000_000, "ViceRPF made an incomplete table");
        Ok(table)
    }
}

/// The text of one of the game's own tables.
pub fn table_text(tools: &Path, name: &str) -> Result<String> {
    let mut text = String::new();
    zip::ZipArchive::new(fs::File::open(tools.join("tables.zip"))?)?.by_name(&format!("{name}.xml"))?.read_to_string(&mut text)?;
    Ok(text)
}

/// Whether this ViceRPF makes what the pieces need: the three tables of the game again from their text, bit by
/// bit, and a texture. Nothing outside a folder of its own is changed. Vice Clothes updates ViceRPF with it.
#[allow(dead_code)]
pub fn try_out(place: &Place, program: &[u8], say: &(dyn Fn(&Step) + Sync)) -> Result<()> {
    let tools = place.tools.as_path();
    let work = tempfile::Builder::new().prefix(WORK).tempdir()?;
    let dir = work.path().join("tools");
    fs::create_dir(&dir)?;
    fs::write(dir.join("vicerpf.exe"), program)?;
    for file in ["tables.zip", "tables.rpf"] {
        fs::copy(tools.join(file), dir.join(file))?;
    }
    let catalog: Catalog = serde_json::from_slice(&fs::read(tools.join("catalog.json"))?)?;
    let new = Tools { dir, pictures: AtomicUsize::new(1), say, ..Tools::of(place) };
    for ((name, _), made) in catalog.tables.iter().zip(new.tables(work.path(), &catalog.tables, &[])?) {
        ensure!(made == new.run(&work.path().join("0"), &["cat".as_ref(), format!("game/own.rpf/{name}").as_ref()])?, "It makes another {name}.");
    }
    let picture = clear_png()?;
    let pool = catalog.pools.first().context("Unexpected catalog")?;
    ensure!(read_key(&new.encode(work.path(), "try", &picture, pool, 1)?)? == 1, "It makes another texture.");
    Ok(())
}

// ---- the pieces ----

fn read_pieces(root: &Path) -> Result<Vec<Piece>> {
    let dir = root.join(HOME);
    if !there(&dir)? {
        return Ok(vec![]);
    }
    let mut pieces = vec![];
    for entry in fs::read_dir(&dir)? {
        let path = entry?.path().join("piece.json");
        if !path.is_file() {
            continue;
        }
        let piece: Piece = serde_json::from_slice(&fs::read(&path)?)
            .with_context(|| format!("Reading {}", path.display()))?;
        check_id(&piece.id)?;
        ensure!(path.parent().and_then(|p| p.file_name()).is_some_and(|n| n == piece.id.as_str()), "{} is not in its own folder", piece.name);
        pieces.push(piece);
    }
    pieces.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()).then(a.id.cmp(&b.id)));
    Ok(pieces)
}

fn check_id(id: &str) -> Result<()> {
    ensure!(
        (1..=60).contains(&id.len()) && id.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_') && is_name(id),
        "Unexpected name for a piece of clothing"
    );
    Ok(())
}

fn new_id(name: &str, taken: &[Piece]) -> String {
    let mut slug = String::new();
    for c in name.to_lowercase().chars() {
        if c.is_ascii_alphanumeric() {
            slug.push(c);
        } else if !slug.is_empty() && !slug.ends_with('_') {
            slug.push('_');
        }
    }
    let slug: String = slug.chars().take(40).collect();
    let slug = if slug.trim_matches('_').is_empty() { "piece" } else { slug.trim_matches('_') };
    // Its own letters at the end, so a later piece with the name of a removed one is another item.
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_nanos());
    (0..).map(|n| format!("{slug}_{}", &sha(format!("{slug}{now}{n}").as_bytes())[..6]))
        .find(|id| taken.iter().all(|p| &p.id != id)).unwrap_or_default()
}

fn check(piece: &Piece, catalog: &Catalog) -> Result<()> {
    let name = piece.name.trim();
    ensure!(!name.is_empty(), "Give it a name.");
    ensure!(name.chars().count() <= 60 && !name.chars().any(char::is_control), "The name can have up to 60 letters.");
    ensure!(!name.contains('~'), "The game does not show the sign ~ in names.");
    ensure!((1..=1_000_000).contains(&piece.price), "The price can be from $1 to $1,000,000.");
    ensure!(piece.base.m.is_some() || piece.base.f.is_some(), "Choose a garment.");
    let section = catalog.sections.iter().find(|s| s.id == piece.section).context("Choose a category.")?;
    for (who, base) in piece.base.each() {
        let base = catalog.item(who, base).context("This garment is not in the game.")?;
        ensure!(base.areas.len() == piece.areas.len(), "Choose the garment again.");
        ensure!(base.copy.is_none() || piece.areas.iter().any(|a| a.mode == Mode::Picture), "Add a picture.");
        ensure!(section.like.get(who).is_some(), "This category has nothing for {}.",
            people(who));
        ensure!(!lists(piece, catalog, section, who).is_empty(), "None of these stores sells clothes for {}.",
            people(who));
    }
    ensure!(piece.thumb.as_ref().is_none_or(|t| t.len() < 200_000 && t.starts_with("data:image/")), "Unexpected picture");
    for area in &piece.areas {
        ensure!((0.25..=3.0).contains(&area.size), "Unexpected size");
        ensure!(area.mode != Mode::Picture || area.m.is_some() || area.f.is_some(), "Add a picture.");
    }
    ensure!(piece.areas.iter().any(|a| a.mode != Mode::Keep), "Change at least one print.");
    Ok(())
}

fn people(who: char) -> &'static str {
    if who == 'm' { "men" } else { "women" }
}

/// The stock lists that have the piece for one of the two.
fn lists(piece: &Piece, catalog: &Catalog, section: &Section, who: char) -> Vec<String> {
    let stores: Vec<&Store> = match &piece.stores {
        None => section.stores.get(who).into_iter().flatten().filter_map(|&i| catalog.stores.get(i)).collect(),
        Some(ids) => catalog.stores.iter()
            .filter(|s| ids.iter().any(|id| Some(id) == s.keys.m.as_ref() || Some(id) == s.keys.f.as_ref())).collect(),
    };
    stores.into_iter().filter_map(|s| s.keys.get(who).cloned()).collect()
}

/// The lines for the plugin.
fn item_lines(piece: &Piece, catalog: &Catalog) -> Result<Vec<String>> {
    let section = catalog.sections.iter().find(|s| s.id == piece.section).context("Choose a category.")?;
    piece.base.each().map(|(who, base)| {
        let garment = catalog.item(who, base).context("This garment is not in the game.")?;
        // On its own shelf the garment itself is the pattern, on another one something from there.
        let base = garment.record();
        let stand = catalog.stands.get(base);
        let like = if garment.section == section.id { stand.and(section.like.get(who)).map_or(base, |l| l) } else { section.like.get(who).context("Choose a category.")? };
        // Here it is only what VISE copies: the picture, among others.
        let base = stand.map_or(base, |s| s);
        let digits = |n: &str| n.trim_start_matches("0x").to_owned();
        let stores: Vec<_> = lists(piece, catalog, section, who).iter().map(|s| digits(s)).collect();
        let flag = if piece.automatic { '+' } else { ' ' };
        Ok(format!("{who}{flag}{:08X} {} {} {} {} {} {}", number(piece, who), digits(base), digits(like), piece.price,
            digits(&section.id), stores.join(","), piece.name.trim()))
    }).collect()
}

fn number(piece: &Piece, who: char) -> u32 {
    joaat(&format!("{}_{who}", piece.id))
}

#[derive(Default, Serialize, Deserialize)]
struct Owned {
    /// Files this made, by their path below that folder, with their checksum.
    files: BTreeMap<String, String>,
    /// `MADE` of the program that made them.
    #[serde(default)]
    made: u32,
    /// The checksums of the tables of other mods that they were made on. Empty: the game's own.
    #[serde(default)]
    on: Vec<String>,
}

impl Owned {
    fn of(root: &Path) -> Result<Self> {
        fs::read(root.join(OWNED)).map_or_else(|_| Ok(Self::default()), |bytes| Ok(serde_json::from_slice(&bytes)?))
    }
}

/// What in this folder is the user's, or was put there by a clothes pack.
fn mine(root: &Path) -> Result<Mine> {
    let mut files = Owned::of(root)?.files;
    files.extend(pack_here(root)?.into_iter().flat_map(|pack| pack.files));
    Ok(Mine { files, numbers: read_pieces(root)?.iter().flat_map(|p| p.base.each().map(|(who, _)| number(p, who)).collect::<Vec<_>>()).collect() })
}

/// Whether the user's pieces were made on other tables than there are now, or another mod has put its own over ours.
fn stale(root: &Path, found: &others::Found) -> Result<bool> {
    if read_pieces(root)?.is_empty() { return Ok(false) }
    let owned = Owned::of(root)?;
    Ok(owned.on != sums(found) || owned.files.iter().filter(|f| f.0.starts_with("mods/platform/"))
        .any(|(rel, sum)| !fs::read(root.join(rel)).is_ok_and(|bytes| sha(&bytes) == *sum)))
}

fn sums(found: &others::Found) -> Vec<String> {
    let mut sums: Vec<_> = if found.tables.iter().all(Option::is_none) { vec![] } else {
        found.tables.iter().map(|t| t.as_ref().map(|t| t.sum.clone()).unwrap_or_default()).collect()
    };
    if let Some(stands) = &found.stands { sums.push(format!("items:{}", sha(format!("{stands:?}").as_bytes()))) }
    // A texture-only replacement also requires rebuilding our existing references.
    for (index, _) in &found.stores {
        sums.push(format!("store:{index}"));
    }
    sums
}

/// VISE cannot reliably swap a store when ViceRPF serves a replacement.
/// Keep the original shard numbers when excluding a store in the middle.
fn available_pools(catalog: &mut Catalog, found: &others::Found) {
    catalog.pools.retain(|pool| !found.stores.iter().any(|(i, _)| *i as u64 == pool.shard));
}

fn texture_store(head: &[u8]) -> Result<String> {
    ensure!(head.len() >= 512 && &head[..4] == b"DGTX", "Unexpected texture header");
    let len = usize::from(u16::from_le_bytes(head[176..178].try_into()?));
    ensure!((1..=334).contains(&len), "Unexpected texture path");
    Ok(std::str::from_utf8(&head[178..178 + len])?.replace('/', "\\"))
}

/// The numbers of items, from a file with one in each line. In our list, a piece that is unlocked has a `+` in place of the first space.
fn numbers_in(text: &[u8], at: usize) -> BTreeSet<u32> {
    String::from_utf8_lossy(text).lines().filter(|l| !l.starts_with('#'))
        .filter_map(|l| u32::from_str_radix(l.split(|c: char| c.is_whitespace() || c == '+').filter(|s| !s.is_empty()).nth(at)?, 16).ok()).collect()
}

/// How many items other mods have VISE add. It has one list for all of them.
fn taken(root: &Path, ours: &BTreeSet<u32>) -> Result<usize> {
    let read = |name: &str| Ok::<_, anyhow::Error>(files::read(&root.join(name), 1 << 20)?.unwrap_or_default());
    let before = numbers_in(&read(LIST)?, 1);
    Ok(numbers_in(&read(KEPT)?, 0).iter().filter(|n| !ours.contains(n) && !before.contains(n)).count())
}

/// A picture of a piece that is not in this folder yet.
#[derive(Debug, Clone, PartialEq)]
enum Picture {
    Png(Vec<u8>),
    /// The data of a texture file, without its head.
    Packed(Vec<u8>),
}

/// The sizes of each picture's data, from small to large, as ViceRPF packs them.
const PACKED: [usize; 4] = [1 << 16, 1 << 16, 1 << 18, 1 << 20];

impl Picture {
    /// From a texture file. Its head is only right for the folder it was made in.
    fn packed(file: &[u8]) -> Result<Self> {
        read_key(file)?;
        ensure!(file.len() == 512 + PACKED.iter().sum::<usize>(), "Unexpected texture file");
        Ok(Self::Packed(file[512..].to_vec()))
    }

    fn bytes(&self) -> &[u8] {
        match self {
            Self::Png(bytes) | Self::Packed(bytes) => bytes,
        }
    }
}

/// Everything the pieces need. Nothing in the folder changes yet.
fn make(root: &Path, tools: &Tools, catalog: &Catalog, pieces: &[Piece], pictures: &BTreeMap<String, Picture>, work: &Path) -> Result<BTreeMap<String, Vec<u8>>> {
    let mut files = BTreeMap::new();
    let lines = pieces.iter().map(|p| item_lines(p, catalog)).collect::<Result<Vec<_>>>()?.concat();
    if lines.is_empty() {
        return Ok(files);
    }
    let numbers: BTreeSet<_> = pieces.iter().flat_map(|p| p.base.each().map(|(who, _)| number(p, who)).collect::<Vec<_>>()).collect();
    let taken = taken(root, &numbers)?;
    // Another mod can come later, and then there may be too many. Fewer than now is always right.
    let now = numbers_in(&files::read(&root.join(LIST), 1 << 20)?.unwrap_or_default(), 1).len();
    ensure!(lines.len() <= MAX_ITEMS.saturating_sub(taken).max(now), "The limit is {MAX_ITEMS} items{}, and a piece for men and women counts as two. Take one out first.",
        if taken > 0 { format!(", {taken} of them from other mods") } else { String::new() });
    ensure!(numbers.len() == lines.len(), "Two pieces have the same number.");

    // Which textures are here, which are new.
    let blank = pieces.iter().any(|p| p.areas.iter().any(|a| a.mode == Mode::None));
    let mut names: BTreeSet<&str> = pieces.iter().flat_map(names).map(String::as_str).collect();
    if blank {
        names.insert(BLANK);
    }
    ensure!(names.is_empty() || !catalog.pools.is_empty(),
        "Other mods replace every clothing texture store. Disable one of those replacements before applying clothes.");
    let mut textures = BTreeMap::new();
    let mut moved = BTreeMap::new();
    let owned = Owned::of(root)?;
    let mut taken = BTreeSet::new();
    for entry in fs::read_dir(root.join(TEXTURES)).into_iter().flatten().flatten() {
        let path = entry.path();
        if path.extension().is_some_and(|e| e.eq_ignore_ascii_case("dgtex")) {
            let mut head = [0; 512];
            fs::File::open(&path)?.read_exact(&mut head)?;
            let key = u64::from_le_bytes(head[16..24].try_into()?);
            taken.insert(key);
            if let Some(name) = path.file_stem().and_then(|s| s.to_str()) && let Some(name) = names.get(name) {
                let store = texture_store(&head)?;
                if catalog.pools.iter().any(|p| p.path.replace('/', "\\").eq_ignore_ascii_case(&store)) {
                    textures.insert(*name, key);
                } else {
                    // Reuse packed mipmaps and rebuild only the header and references.
                    let rel = format!("{TEXTURES}/{name}.dgtex");
                    let bytes = fs::read(&path)?;
                    ensure!(owned.files.get(&rel) == Some(&sha(&bytes)),
                        "Another mod controls {rel}. Its picture was left alone.");
                    moved.insert(*name, Picture::packed(&bytes)?);
                }
            }
        }
    }
    let clear = Picture::Png(clear_png()?);
    let mut jobs = vec![];
    let new: Vec<&str> = names.iter().copied().filter(|n| !textures.contains_key(n)).collect();
    for (i, name) in new.iter().enumerate() {
        let picture = if *name == BLANK { &clear } else {
            moved.get(*name).or_else(|| pictures.get(*name)).with_context(|| format!("A picture is missing: {name}"))?
        };
        let pool = &catalog.pools[(taken.len() + i) % catalog.pools.len()];
        let key = free_key(name, pool, &taken)?;
        taken.insert(key);
        textures.insert(*name, key);
        match picture {
            Picture::Png(picture) => jobs.push((*name, picture.as_slice(), pool, key)),
            Picture::Packed(data) => {
                files.insert(format!("{TEXTURES}/{name}.dgtex"), dgtex(pool, key, &PACKED, data)?);
            }
        }
    }

    let mut entries = vec![];
    for piece in pieces {
        for (who, base) in piece.base.each() {
            let base = catalog.item(who, base).context("This garment is not in the game.")?;
            let mut prints = BTreeMap::new();
            for (area, spot) in piece.areas.iter().zip(&base.areas) {
                let name = match area.mode {
                    Mode::Keep => continue,
                    Mode::None if base.copy.is_some() => continue, // It has no print of the game to take away.
                    Mode::None => BLANK,
                    Mode::Picture => (if who == 'f' { area.f.as_ref().or(area.m.as_ref()) } else { area.m.as_ref().or(area.f.as_ref()) })
                        .context("A picture is missing")?,
                };
                for layer in &spot.layers {
                    prints.insert(*layer, Print { key: textures[name], size: area.size, place: spot.place });
                }
            }
            entries.push(Entry {
                item: number(piece, who),
                preset: joaat(&format!("{}_print_{who}", piece.id)),
                base,
                prints,
                tile: piece.tile.as_deref().map(|name| textures[name]),
                tinted_tile: piece.tinted_tile,
            });
        }
    }

    tools.pictures.fetch_add(jobs.len(), Ordering::Relaxed);
    let (made, tables) = std::thread::scope(|scope| {
        let tables = scope.spawn(|| tools.tables(work, &catalog.tables, &entries));
        let mut made = vec![];
        for some in jobs.chunks(4) {
            let running: Vec<_> = some.iter()
                .map(|&(name, picture, pool, key)| scope.spawn(move || Ok::<_, anyhow::Error>((name, Texture { key, bytes: tools.encode(work, name, picture, pool, key)? }))))
                .collect();
            for one in running {
                made.push(one.join().expect("encoder"));
            }
        }
        (made, tables.join().expect("tables"))
    });
    for texture in made {
        let (name, texture) = texture?;
        ensure!(read_key(&texture.bytes)? == texture.key, "Unexpected texture file");
        files.insert(format!("{TEXTURES}/{name}.dgtex"), texture.bytes);
    }
    for ((_, place), table) in catalog.tables.iter().zip(tables?) {
        files.insert(place.clone(), table);
    }
    let head = "# Made by Vice Clothes. For CustomClothes.asi: who, item, garment, shelf pattern, price, section, stock lists, name";
    // The tables are those of this version of the game, so the plugin stays off with another one.
    let game = version(tools.exe).map(|v| format!("\n# game {v}")).unwrap_or_default();
    files.insert(LIST.to_owned(), format!("{head}{game}\n{}\n", lines.join("\n")).into_bytes());
    Ok(files)
}

/// Which game this is, as `plugin/find.h` reads it in memory: when its program was made, and how large it is.
fn version(exe: &Path) -> Option<String> {
    let mut head = vec![];
    fs::File::open(exe).ok()?.take(8192).read_to_end(&mut head).ok()?;
    let number = |at: usize| Some(u32::from_le_bytes(head.get(at..at + 4)?.try_into().ok()?));
    let at = number(0x3C)? as usize;
    (head.starts_with(b"MZ") && at < 4096 && head.get(at..)?.starts_with(b"PE\0\0")).then_some(())?;
    Some(format!("{:08x}-{:08x}", number(at + 8)?, number(at + 0x50)?))
}

const BLANK: &str = "clothes-blank";

fn clear_png() -> Result<Vec<u8>> {
    let mut out = vec![];
    let mut writer = png::Encoder::new(&mut out, SIDE as u32, SIDE as u32);
    writer.set_color(png::ColorType::Rgba);
    writer.set_depth(png::BitDepth::Eight);
    writer.write_header()?.write_image_data(&vec![0; SIDE * SIDE * 4])?;
    Ok(out)
}

/// The pictures of the pieces as files, for a place without a game.
fn keep(root: &Path, pieces: &[Piece], pictures: &BTreeMap<String, Picture>) -> Result<BTreeMap<String, Vec<u8>>> {
    let mut files = BTreeMap::new();
    for name in pieces.iter().flat_map(names) {
        if picture_file(root, name).is_some() {
            continue;
        }
        let (end, bytes) = match pictures.get(name).with_context(|| format!("A picture is missing: {name}"))? {
            Picture::Png(bytes) => ("png", bytes.clone()),
            Picture::Packed(data) => ("dgtex", loose(data)?),
        };
        files.insert(format!("{TEXTURES}/{name}.{end}"), bytes);
    }
    Ok(files)
}

/// A texture file that belongs to no pool of the game yet.
fn loose(data: &[u8]) -> Result<Vec<u8>> {
    let pool = Pool { path: String::new(), shard: 0, last: String::new(), template: String::new(), record: "0".repeat(32) };
    dgtex(&pool, 0, &PACKED, data)
}

fn picture_file(root: &Path, name: &str) -> Option<PathBuf> {
    ["dgtex", "png"].iter().map(|end| root.join(format!("{TEXTURES}/{name}.{end}"))).find(|path| path.is_file())
}

/// The names of a piece's pictures.
fn names(piece: &Piece) -> impl Iterator<Item = &String> {
    piece.areas.iter().filter(|a| a.mode == Mode::Picture).flat_map(|a| [&a.m, &a.f]).chain([&piece.tile]).flatten()
}

/// The textures the pieces use.
fn used(pieces: &[Piece]) -> BTreeSet<String> {
    let mut names: BTreeSet<_> = pieces.iter().flat_map(names)
        .flat_map(|n| ["dgtex", "png"].map(|end| format!("{TEXTURES}/{n}.{end}"))).collect();
    if pieces.iter().any(|p| p.areas.iter().any(|a| a.mode == Mode::None)) {
        names.insert(format!("{TEXTURES}/{BLANK}.dgtex"));
    }
    names
}

/// Puts all of the new files in place, or none.
pub fn commit(root: &Path, new: BTreeMap<String, Vec<u8>>, gone: Vec<String>) -> Result<()> {
    let side = |rel: &str, end: &str| root.join(format!("{rel}.{end}"));
    for (rel, bytes) in &new {
        let path = root.join(rel);
        fs::create_dir_all(path.parent().context("Missing folder")?)?;
        let mut file = fs::File::create(side(rel, "clothes-new"))?;
        file.write_all(bytes)?;
        file.sync_all()?;
    }
    let mut parked = vec![];
    let mut placed = vec![];
    let result = (|| {
        for rel in new.keys().chain(&gone) {
            let path = root.join(rel);
            if there(&path)? {
                let old = side(rel, "clothes-old");
                let _ = fs::remove_file(&old);
                fs::rename(&path, &old).with_context(|| format!("{} is in use. Close the game and try again.", path.display()))?;
                parked.push(rel.clone());
            }
        }
        for rel in new.keys() {
            fs::rename(side(rel, "clothes-new"), root.join(rel))?;
            placed.push(rel.clone());
        }
        Ok(())
    })();
    if result.is_err() {
        for rel in placed {
            let _ = fs::remove_file(root.join(rel));
        }
        for rel in &parked {
            let _ = fs::rename(side(rel, "clothes-old"), root.join(rel));
        }
        for rel in new.keys() {
            let _ = fs::remove_file(side(rel, "clothes-new"));
        }
        return result;
    }
    for rel in parked {
        let _ = fs::remove_file(side(&rel, "clothes-old"));
    }
    Ok(())
}

/// Makes these the pieces of this folder. `folder` are files of the pieces themselves.
fn apply(place: &Place, pieces: &[Piece], pictures: &BTreeMap<String, Picture>, mut folder: BTreeMap<String, Vec<u8>>, mut gone: Vec<String>) -> Result<()> {
    let root = place.root.as_path();
    let mut tools = Tools::of(place);
    let mut catalog: Catalog = serde_json::from_slice(&fs::read(tools.dir.join("catalog.json"))?)?;
    for piece in pieces {
        check(piece, &catalog).with_context(|| piece.name.clone())?;
    }
    let mut owned = Owned::of(root)?;
    let others = others::look(place, &mine(root)?).context("The clothes of other mods could not be read")?;
    available_pools(&mut catalog, &others);
    if let Some(stands) = &others.stands { catalog.stands.clone_from(stands) }
    if let Some(pack) = pack_here(root)? {
        ensure!(!pack.active, "{}", pack.in_the_way());
        // Its .asi is gone, so what it left can go or be replaced.
        for (rel, hash) in pack.files {
            if files::read(&root.join(&rel), 1 << 28)?.is_some_and(|bytes| sha(&bytes) == hash) {
                owned.files.insert(rel, hash);
            }
        }
        gone.push(PACK.to_owned());
    }
    let work = tempfile::Builder::new().prefix(WORK).tempdir()?;
    let names: Vec<String> = catalog.tables.iter().map(|t| t.0.clone()).collect();
    if !pieces.is_empty() && let Some(archive) = others::base(place, &names, &others.tables, work.path())? {
        tools.theirs = Some((archive, others.tables.each_ref().map(Option::is_some)));
    }
    let made = if place.shelf { keep(root, pieces, pictures)? } else {
        make(root, &tools, &catalog, pieces, pictures, work.path()).map_err(|error| if tools.theirs.is_none() { error } else {
            error.context(format!("Your clothes do not go together with {}", others.names()))
        })?
    };
    set_aside(root, &catalog, &owned, &made, &mut folder, &mut gone)?;
    if place.prepare && !pieces.is_empty() {
        prepare(place, &mut folder)?;
    }
    let keep = used(pieces);
    owned.files.retain(|rel, _| {
        let stays = keep.contains(rel) || made.contains_key(rel) || folder.contains_key(rel);
        if !stays && root.join(rel).is_file() {
            gone.push(rel.clone());
        }
        stays
    });
    // A table that another mod gets back is not ours any more.
    owned.files.retain(|rel, _| !(folder.contains_key(rel) && catalog.tables.iter().any(|t| &t.1 == rel)));
    owned.files.extend(made.iter().map(|(rel, bytes)| (rel.clone(), sha(bytes))));
    if let Some(kept) = kept_list(root, made.get(LIST).map_or(&[][..], Vec::as_slice))? {
        folder.insert(KEPT.to_owned(), kept);
    }
    folder.extend(made);
    owned.made = MADE;
    owned.on = if pieces.is_empty() { vec![] } else { sums(&others) };
    folder.insert(OWNED.to_owned(), serde_json::to_vec_pretty(&owned)?);
    tools.last("Putting the files in place…");
    commit(root, folder, gone)
}

/// Another mod can have a table where ours goes. Ours has all of it, so it is kept beside ours, and comes back when ours goes.
fn set_aside(root: &Path, catalog: &Catalog, owned: &Owned, made: &BTreeMap<String, Vec<u8>>, folder: &mut BTreeMap<String, Vec<u8>>, gone: &mut Vec<String>) -> Result<()> {
    for (name, table) in &catalog.tables {
        let aside = format!("{}/{name}", others::ASIDE);
        let now = files::read(&root.join(table), 1 << 28)?;
        let theirs = now.as_ref().is_some_and(|bytes| owned.files.get(table) != Some(&sha(bytes)));
        let kept = files::read(&root.join(&aside), 1 << 28)?;
        match (now, kept) {
            // It is theirs, and maybe a newer one than what was kept.
            (Some(bytes), _) if theirs && made.contains_key(table) => { folder.insert(aside, bytes); }
            (Some(_), Some(bytes)) if !theirs && !made.contains_key(table) => {
                folder.insert(table.clone(), bytes);
                gone.push(aside);
            }
            // Someone took out the file that has both, and with it the other mod.
            (Some(_) | None, Some(_)) if theirs || !root.join(table).is_file() => gone.push(aside),
            _ => {}
        }
    }
    Ok(())
}

/// A clothes pack that has been started in this folder.
struct Pack {
    name: String,
    /// It is still in `plugins`.
    active: bool,
    files: Vec<(String, String)>,
}

impl Pack {
    fn in_the_way(&self) -> String {
        format!("“{}” has its own clothes, and both cannot work together. Choose Import below to have all of them here.", self.name)
    }
}

/// From the note that the pack left, see `plugin/pack.h`.
fn pack_here(root: &Path) -> Result<Option<Pack>> {
    let Some(note) = files::read(&root.join(PACK), 1 << 20)? else { return Ok(None) };
    let note = String::from_utf8_lossy(&note);
    let name = note.lines().find_map(|l| l.strip_prefix("from ")).unwrap_or_default().to_owned();
    let ours = |rel: &str| [TEXTURES, "mods/platform"].iter().any(|dir| rel.strip_prefix(dir).is_some_and(|rest| rest.starts_with('/')))
        && rel.split('/').all(|part| !part.starts_with('.') && is_name(part));
    let files = note.lines().filter_map(|l| l.split_once(' ')).filter(|(hash, rel)| hash.len() == 64 && ours(rel))
        .map(|(hash, rel)| (rel.to_owned(), hash.to_owned())).collect();
    let active = is_name(&name) && root.join("plugins").join(&name).is_file();
    Ok(Some(Pack { name, active, files }))
}

/// Adds what a folder with VISE still needs for the pieces.
fn prepare(place: &Place, folder: &mut BTreeMap<String, Vec<u8>>) -> Result<()> {
    // An older one would miss what this program learned since, such as finding its places after an update of the game.
    let plugin = fs::read(place.tools.join(PLUGIN))?;
    if files::read(&place.root.join("plugins").join(PLUGIN), 16 << 20)?.is_none_or(|here| here != plugin) {
        folder.insert(format!("plugins/{PLUGIN}"), plugin);
    }
    ensure!(!place.stores.is_empty(), bench::NO_GAME);
    let link = place.root.join("game").join(&place.stores);
    if !link.is_dir() {
        fs::create_dir_all(link.parent().context("Missing folder")?)?;
        link_folder(&link, &place.game.join(&place.stores))?;
    }
    Ok(())
}

/// A junction, which needs no rights of an administrator.
fn link_folder(link: &Path, to: &Path) -> Result<()> {
    ensure!(to.is_dir(), "The game has no folder {}", to.display());
    let [from, to] = [link, to].map(|path| format!("\"{}\"", path.to_string_lossy().replace('/', "\\")));
    Command::new("cmd").raw_arg(format!("/d /c mklink /J {from} {to}")).creation_flags(NO_WINDOW).output()?;
    ensure!(link.is_dir(), "The link to the game's textures could not be made: {}", link.display());
    Ok(())
}

/// VISE's list as it goes with our new one: without the items that are only in our list so far, and with what the others copy now.
fn kept_list(root: &Path, new: &[u8]) -> Result<Option<Vec<u8>>> {
    let read = |name: &str| files::read(&root.join(name), 1 << 20);
    let old = read(LIST)?.unwrap_or_default();
    let gone: BTreeSet<_> = numbers_in(&old, 1).difference(&numbers_in(new, 1)).copied().collect();
    let Some(kept) = read(KEPT)? else { return Ok(None) };
    let kept = String::from_utf8_lossy(&kept);
    fn two(line: &str) -> Option<[u32; 2]> {
        let mut numbers = line.split(|c: char| c.is_whitespace() || c == '+').filter(|s| !s.is_empty()).map(|n| u32::from_str_radix(n, 16).ok());
        Some([numbers.next()??, numbers.next()??])
    }
    let now: BTreeMap<u32, u32> = String::from_utf8_lossy(new).lines().filter(|l| !l.starts_with('#')).filter_map(|l| two(l.get(1..)?)).map(|[n, copy]| (n, copy)).collect();
    let left: String = kept.split_inclusive('\n').filter_map(|line| match two(line) {
        Some([n, _]) if gone.contains(&n) => None,
        Some([n, copy]) if now.get(&n).is_some_and(|c| *c != copy) => Some(format!("{n:08X} {:08X}{}", now[&n], &line[line.trim_end().len()..]).into()),
        _ => Some(std::borrow::Cow::Borrowed(line)),
    }).collect();
    Ok((left != kept).then(|| left.into_bytes()))
}

/// Turns the draft's PNG data into texture names, with the pictures beside.
fn take_pictures(piece: &mut Piece, old: Option<&Piece>) -> Result<BTreeMap<String, Picture>> {
    let known: BTreeSet<String> = old.into_iter()
        .flat_map(|p| p.areas.iter().flat_map(|a| [a.m.clone(), a.f.clone()]).chain([p.tile.clone()])).flatten().collect();
    let mut pictures = BTreeMap::new();
    let mut name = |slot: &mut Option<String>| -> Result<()> {
        let Some(text) = slot else { return Ok(()) };
        if known.contains(text.as_str()) {
            return Ok(());
        }
        let bytes = STANDARD.decode(text.strip_prefix("data:image/png;base64,").context("Unexpected picture")?)?;
        let name = format!("clothes-{}", &sha(&png(&bytes)?)[..12]);
        pictures.insert(name.clone(), Picture::Png(bytes));
        *slot = Some(name);
        Ok(())
    };
    for area in &mut piece.areas {
        if area.mode != Mode::Picture {
            (area.m, area.f) = (None, None);
        }
        name(&mut area.m)?;
        name(&mut area.f)?;
    }
    name(&mut piece.tile)?;
    Ok(pictures)
}

fn save(place: &Place, mut piece: Piece, design: String) -> Result<Piece> {
    let root = place.root.as_path();
    let _lock = hold(root)?;
    let mut pieces = read_pieces(root)?;
    let old = pieces.iter().position(|p| p.id == piece.id);
    if old.is_none() {
        ensure!(piece.id.is_empty(), "This piece is not here any more.");
        piece.id = new_id(&piece.name, &pieces);
    }
    check_id(&piece.id)?;
    piece.name = piece.name.trim().to_owned();
    ensure!(design.len() <= 64 << 20, "These pictures are too large together. Use smaller ones.");
    serde_json::from_str::<serde_json::Value>(&design).context("Unexpected design")?;
    let pictures = take_pictures(&mut piece, old.map(|i| &pieces[i]))?;
    piece.tinted_tile = piece.tinted_tile && old.is_some_and(|i| pieces[i].tile == piece.tile);
    match old {
        Some(i) => pieces[i] = piece.clone(),
        None => pieces.push(piece.clone()),
    }
    let folder = BTreeMap::from([
        (format!("{HOME}/{}/piece.json", piece.id), serde_json::to_vec_pretty(&piece)?),
        (format!("{HOME}/{}/design.json", piece.id), design.into_bytes()),
    ]);
    apply(place, &pieces, &pictures, folder, vec![])?;
    Ok(piece)
}

fn remove(place: &Place, ids: &[String]) -> Result<()> {
    let root = place.root.as_path();
    let _lock = hold(root)?;
    let mut pieces = read_pieces(root)?;
    for id in ids {
        check_id(id)?;
        ensure!(pieces.iter().any(|p| &p.id == id), "This piece is not here any more.");
    }
    pieces.retain(|p| !ids.contains(&p.id));
    let gone = ids.iter().flat_map(|id| ["piece.json", "design.json"].map(|f| format!("{HOME}/{id}/{f}"))).collect();
    apply(place, &pieces, &BTreeMap::new(), BTreeMap::new(), gone)?;
    for id in ids {
        let _ = fs::remove_dir(root.join(HOME).join(id)); // Only if nothing else is in it.
    }
    Ok(())
}

/// Remove the archived originals only after installation succeeds.
fn enable(library: &Place, place: &Place, ids: &[String]) -> Result<Vec<Piece>> {
    let installed = bring(place, packets(&library.root, ids)?, false)?;
    remove(library, ids)?;
    Ok(installed)
}

/// Takes pieces out of the folder. The library has them as they were there.
fn put_away(library: &Place, place: &Place, ids: &[String]) -> Result<()> {
    // First there, then gone here. If the second fails, they are in both, and nothing is lost.
    bring(library, packets(&place.root, ids)?, true)?;
    remove(place, ids)
}

/// The first version that keeps added items for the next start.
const VISE: [u32; 3] = [0, 9, 10];

/// The version of VISE here, if it is too old.
pub fn old_vise(root: &Path) -> Option<String> {
    let text = fs::read(root.join("vise-bundle.json")).ok()?;
    let version = serde_json::from_slice::<serde_json::Value>(&text).ok()?.get("version")?.as_str()?.to_owned();
    let parts: Vec<u32> = version.split(['.', '-']).take(3).map_while(|n| n.parse().ok()).collect();
    (parts.len() == 3 && parts.as_slice() < &VISE[..]).then_some(version)
}

/// Switched off, by another program or by hand.
fn parked(plugins: &Path, name: &str) -> bool {
    [format!(".disabled/{name}"), format!("{name}.off"), format!("{name}.disabled")].iter().any(|file| plugins.join(file).is_file())
}

/// An earlier version made this. The plugin there may not know what this one does, its blanks show no print in the game, or
/// the wardrobe has another picture.
fn outdated(root: &Path, tools: &Path, pieces: &[Piece]) -> bool {
    let plugin = |dir: &Path| fs::read(dir.join(PLUGIN)).ok();
    // Without one in the folder, someone took it out.
    if !pieces.is_empty() && plugin(&root.join("plugins")).is_some_and(|there| plugin(tools).is_some_and(|ours| ours != there)) {
        return true;
    }
    let made = || fs::read(root.join(OWNED)).ok().and_then(|b| serde_json::from_slice::<Owned>(&b).ok()).map(|o| o.made);
    !pieces.is_empty() && made().is_some_and(|made| made < MADE)
}

fn list(place: &Place, with_catalog: bool) -> Result<Clothes> {
    let (root, tools) = (place.root.as_path(), place.tools.as_path());
    let mut problem = None;
    let mut adds = vec![];
    let plugins = root.join("plugins");
    if let Some(missing) = bench::missing(place) {
        problem = Some(missing.to_owned());
    } else if place.shelf {
        // Nothing else is needed.
    } else if !place.exe.is_file() {
        problem = Some(bench::NO_GAME.to_owned());
    } else {
        let link = format!("game\\{}", place.stores.replace('/', "\\"));
        if !root.join(&link).is_dir() {
            if place.prepare {
                adds.push(format!("a link to the game’s textures ({link})"));
            } else {
                problem = Some(format!("The link {link} in this folder is missing. It has to lead to that folder of the game."));
            }
        }
        for (plugin, what) in [(PLUGIN, "sells the pieces"), ("vise-textures.asi", "loads their pictures"), ("vise-vfs.asi", "loads their tables")] {
            if plugins.join(plugin).is_file() {
                continue;
            }
            if place.prepare && plugin == PLUGIN && !parked(&plugins, plugin) {
                adds.push(format!("plugins\\{plugin}"));
            } else {
                problem = Some(format!("plugins\\{plugin} is off or missing. It {what}."));
            }
        }
    }
    if !place.shelf && let Some(old) = old_vise(root) {
        problem = Some(format!("VISE {old} is too old. {}.{}.{} or newer is needed. {}", VISE[0], VISE[1], VISE[2], place.vise));
    } else if place.prepare && !root.join("vise_core.dll").is_file() {
        problem = Some(format!("VISE is missing. {}.{}.{} or newer is needed. {}", VISE[0], VISE[1], VISE[2], place.vise));
    }
    if problem.is_none() && let Some(pack) = pack_here(root)?.filter(|p| p.active) {
        problem = Some(pack.in_the_way());
    }
    let mut notes = vec![];
    if !adds.is_empty() {
        notes.push(format!("The first piece also adds {}.", adds.join(" and ")));
    }
    // LarpMoreBetter pauses VISE this way.
    if place.prepare && !root.join("xinput1_4.dll").is_file() && root.join("xinput1_4.dll.off").is_file() {
        notes.push("VISE is off. Turn it on to see your clothes.".to_owned());
    }
    let note = (problem.is_none() && !notes.is_empty()).then(|| notes.join(" "));
    let ready = tools.join("catalog.json").is_file();
    let pieces = read_pieces(root)?;
    Ok(Clothes {
        ready,
        outdated: ready && problem.is_none() && !place.shelf && outdated(root, tools, &pieces),
        problem,
        note,
        shelf: place.shelf,
        from: sources(place)?,
        pieces,
        limit: MAX_ITEMS,
        taken: if place.shelf { 0 } else { taken(root, &BTreeSet::new())? },
        catalog: if with_catalog && ready { Some(serde_json::from_slice(&fs::read(tools.join("catalog.json"))?)?) } else { None },
    })
}

/// Small pictures of the game's prints, as data for an address.
fn pictures(place: &Place, names: &[String]) -> Result<Vec<Option<String>>> {
    ensure!(names.len() <= 64, "Too many pictures");
    let all = bench::pictures(place, names)?;
    Ok(all.into_iter().map(|bytes| bytes.map(|bytes| {
        let kind = if bytes.starts_with(b"\x89PNG") { "png" } else { "webp" };
        format!("data:image/{kind};base64,{}", STANDARD.encode(bytes))
    })).collect())
}

// ---- pieces as files ----

/// A piece out of a file or folder, with its design and the pictures that are in there.
struct Packet {
    /// The name of the file.
    from: Option<String>,
    piece: Piece,
    design: Option<String>,
    pictures: BTreeMap<String, Picture>,
}

#[derive(Serialize, Deserialize)]
struct Contents {
    format: String,
    version: u32,
    pieces: Vec<String>,
}

const FORMAT: &str = "custom-clothing";
const DESIGN: u64 = 64 << 20;

#[derive(Debug, Serialize)]
pub struct Found {
    pub id: String,
    pub name: String,
    /// There is a piece with this number already.
    pub here: bool,
}

/// `CustomClothes.asi`, one that looks for clothes in its own file.
fn pack_program(place: &Place) -> Result<Vec<u8>> {
    const MARK: &[u8] = b"pack/clothes.txt";
    for file in [place.tools.join(PLUGIN), place.root.join("plugins").join(PLUGIN)] {
        if let Some(bytes) = files::read(&file, 16 << 20)? && bytes.windows(MARK.len()).any(|w| w == MARK) {
            return Ok(bytes);
        }
    }
    anyhow::bail!("{PLUGIN} is missing or too old to make an .asi.")
}

/// The files of these pieces as a folder with nothing else in it would have them.
fn finished(place: &Place, pieces: &[Piece]) -> Result<BTreeMap<String, Vec<u8>>> {
    ensure!(place.exe.is_file(), bench::NO_GAME);
    let mut catalog: Catalog = serde_json::from_slice(&fs::read(place.tools.join("catalog.json"))?)?;
    // A standalone pack uses clean tables, but should also run on its creator's setup.
    if !place.shelf {
        available_pools(&mut catalog, &others::look(place, &mine(&place.root)?)?);
    }
    let mut pictures = BTreeMap::new();
    for piece in pieces {
        check(piece, &catalog).with_context(|| piece.name.clone())?;
        for name in names(piece) {
            pictures.insert(name.clone(), picture(&place.root, piece, name)?);
        }
    }
    let work = tempfile::Builder::new().prefix(WORK).tempdir()?;
    make(&work.path().join("empty"), &Tools::of(place), &catalog, pieces, &pictures, work.path())
}

/// Writes pieces to one file, with all that another folder needs to have the same ones.
///
/// An `.asi` is a clothes pack: the plugin with the same file behind it and the finished textures and tables besides.
/// In the `plugins` folder it needs nothing but VISE. How it works is in `plugin/pack.h`.
fn export(place: &Place, ids: &[String], to: &Path) -> Result<()> {
    let root = place.root.as_path();
    let all = read_pieces(root)?;
    let pieces = ids.iter().map(|id| all.iter().find(|p| &p.id == id).cloned().context("This piece is not here any more."))
        .collect::<Result<Vec<_>>>()?;
    ensure!(!pieces.is_empty(), "There is nothing to export.");
    let pack = if to.extension().is_some_and(|e| e.eq_ignore_ascii_case("asi")) {
        ensure!(!to.file_name().is_some_and(|n| n.eq_ignore_ascii_case(PLUGIN)), "{PLUGIN} is the name of the plugin itself. Choose another one.");
        let program = pack_program(place)?;
        let made = finished(place, &pieces)?;
        bench::step(&Step { text: "Writing the file…".into(), percent: 97, until: 99 });
        Some((program, made))
    } else {
        None
    };
    // Beside the file, so an export that stops halfway leaves the one that is there alone.
    let mut out = tempfile::NamedTempFile::new_in(to.parent().context("Missing folder")?)
        .map_err(|e| anyhow::anyhow!("{} could not be written ({})", to.display(), e.kind()))?;
    if let Some((program, _)) = &pack {
        out.write_all(program)?;
    }
    let mut zip = zip::ZipWriter::new(out.as_file_mut());
    let options = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
    let mut put = |name: String, bytes: &[u8]| -> Result<()> {
        zip.start_file(name, options)?;
        Ok(zip.write_all(bytes)?)
    };
    let contents = Contents { format: FORMAT.into(), version: 1, pieces: pieces.iter().map(|p| p.id.clone()).collect() };
    put("clothing.json".into(), &serde_json::to_vec_pretty(&contents)?)?;
    let mut done = BTreeSet::new();
    if let Some((_, files)) = &pack {
        let mut sums = String::new();
        for (rel, bytes) in files {
            if rel == LIST {
                put("pack/clothes.txt".into(), bytes)?;
                continue;
            }
            put(format!("pack/{rel}"), bytes)?;
            sums += &format!("{} {rel}\n", sha(bytes));
            // `unpack` finds the pictures there, too.
            done.extend(rel.strip_prefix(TEXTURES).and_then(|n| n.strip_prefix('/')?.strip_suffix(".dgtex")).map(str::to_owned));
        }
        put("pack/files.txt".into(), sums.as_bytes())?;
    }
    for piece in &pieces {
        put(format!("{}/piece.json", piece.id), &serde_json::to_vec_pretty(piece)?)?;
        if let Some(design) = files::read(&root.join(HOME).join(&piece.id).join("design.json"), DESIGN)? {
            put(format!("{}/design.json", piece.id), &design)?;
        }
        for name in names(piece).filter(|name| done.insert((*name).clone())) {
            let file = picture_file(root, name).with_context(|| format!("A picture of {} is missing: {name}", piece.name))?;
            let end = file.extension().and_then(|e| e.to_str()).unwrap_or_default();
            put(format!("pictures/{name}.{end}"), &fs::read(&file)?)?;
        }
    }
    zip.finish()?;
    out.as_file().sync_all()?;
    out.persist(to).map_err(|e| e.error).with_context(|| format!("{} could not be written", to.display()))?;
    Ok(())
}

/// Reads such a file. It may come from anyone, so nothing in it is taken as it is.
fn unpack(from: &Path) -> Result<Vec<Packet>> {
    const NOT_OURS: &str = "This file has no clothing in it.";
    let mut zip = zip::ZipArchive::new(std::io::BufReader::new(fs::File::open(from)?)).map_err(|_| anyhow::anyhow!(NOT_OURS))?;
    let mut total = 0;
    let mut read = |name: &str, limit: u64| -> Result<Option<Vec<u8>>> {
        let Ok(file) = zip.by_name(name) else { return Ok(None) };
        let mut bytes = vec![];
        file.take(limit + 1).read_to_end(&mut bytes)?;
        total += bytes.len();
        ensure!(bytes.len() as u64 <= limit && total <= 1 << 30, "This file is too large.");
        Ok(Some(bytes))
    };
    let contents: Contents = serde_json::from_slice(&read("clothing.json", 1 << 20)?.context(NOT_OURS)?).context(NOT_OURS)?;
    ensure!(contents.format == FORMAT, NOT_OURS);
    ensure!(contents.version == 1, "This file is from a newer version of Vice Clothes.");
    ensure!((1..=MAX_PACKED).contains(&contents.pieces.len()), NOT_OURS);
    let source = from.file_stem().unwrap_or_default().to_string_lossy();
    let source = source.strip_prefix("Clothes - ").unwrap_or(&source).to_owned();
    contents.pieces.iter().map(|id| {
        check_id(id)?;
        let piece = read(&format!("{id}/piece.json"), 1 << 20)?.context("This file is not complete.")?;
        let piece: Piece = serde_json::from_slice(&piece).context("This file is damaged.")?;
        ensure!(&piece.id == id, "This file is damaged.");
        let design = read(&format!("{id}/design.json"), DESIGN)?.map(String::from_utf8).transpose()?;
        if let Some(design) = &design {
            check_design(design, &piece)?;
        }
        let mut pictures = BTreeMap::new();
        for name in names(&piece) {
            ensure!((1..=80).contains(&name.len()) && name.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_') && is_name(name),
                "This file is damaged.");
            let file = read(&format!("pictures/{name}.dgtex"), 4 << 20)?;
            let picture = if let Some(file) = if file.is_some() { file } else { read(&format!("pack/{TEXTURES}/{name}.dgtex"), 4 << 20)? } {
                Picture::packed(&file)?
            } else {
                let file = read(&format!("pictures/{name}.png"), 16 << 20)?.context("This file is not complete.")?;
                png(&file)?;
                Picture::Png(file)
            };
            pictures.insert(name.clone(), picture);
        }
        Ok(Packet { from: Some(source.clone()), piece, design, pictures })
    }).collect()
}

/// Only what an `.asi` with clothes says about its pieces.
pub fn pack_pieces(from: &Path) -> Result<Vec<Piece>> {
    let mut zip = zip::ZipArchive::new(std::io::BufReader::new(fs::File::open(from)?))?;
    let mut read = |name: &str| -> Result<Vec<u8>> {
        let mut bytes = vec![];
        zip.by_name(name)?.take(1 << 20).read_to_end(&mut bytes)?;
        Ok(bytes)
    };
    let contents: Contents = serde_json::from_slice(&read("clothing.json")?)?;
    ensure!(contents.format == FORMAT && contents.pieces.len() <= MAX_PACKED, "Not a clothes pack");
    contents.pieces.iter().map(|id| Ok(serde_json::from_slice(&read(&format!("{id}/piece.json"))?)?)).collect()
}

/// Puts the pieces of an `.asi` in the plugins folder here, and the file out of the way: both would have the same tables.
fn take(place: &Place, name: &str) -> Result<Vec<Piece>> {
    ensure!(!place.shelf && is_name(name) && name.to_ascii_lowercase().ends_with(".asi") && !name.eq_ignore_ascii_case(PLUGIN), "Unexpected file");
    let plugins = place.root.join("plugins");
    let (from, off) = (plugins.join(name), plugins.join(".disabled"));
    let mut packets = unpack(&from)?;
    // One that is here already stays as it is.
    let here = read_pieces(&place.root)?;
    packets.retain(|p| here.iter().all(|h| h.id != p.piece.id));
    fs::create_dir_all(&off)?;
    let to = (1..).map(|n| off.join(if n == 1 { name.to_owned() } else { format!("{name}.{n}") })).find(|to| !to.exists()).context("Missing folder")?;
    fs::rename(&from, &to).with_context(|| format!("{name} is in use. Close the game and try again."))?;
    let done = bring(place, packets, true);
    if done.is_err() {
        fs::rename(&to, &from)?;
    }
    done
}

/// These pieces of a folder, as if they came out of a file.
fn packets(root: &Path, ids: &[String]) -> Result<Vec<Packet>> {
    let all = read_pieces(root)?;
    ids.iter().map(|id| {
        let piece = all.iter().find(|p| &p.id == id).cloned().context("This piece is not here any more.")?;
        let design = files::read(&root.join(HOME).join(id).join("design.json"), DESIGN)?.map(String::from_utf8).transpose()?;
        let pictures = names(&piece).map(|name| Ok((name.clone(), picture(root, &piece, name)?))).collect::<Result<_>>()?;
        Ok(Packet { from: None, piece, design, pictures })
    }).collect()
}

fn picture(root: &Path, piece: &Piece, name: &str) -> Result<Picture> {
    let file = picture_file(root, name).with_context(|| format!("A picture of {} is missing: {name}", piece.name))?;
    let bytes = fs::read(&file)?;
    if file.extension().is_some_and(|e| e == "dgtex") { Picture::packed(&bytes) } else { Ok(Picture::Png(bytes)) }
}

/// The library's note of the file that each piece came with.
const FROM: &str = "from.json";

fn sources(place: &Place) -> Result<BTreeMap<String, String>> {
    let note = if place.library { files::read(&place.root.join(FROM), 1 << 20)? } else { None };
    // Without it the pieces are only not in groups.
    Ok(note.and_then(|note| serde_json::from_slice(&note).ok()).unwrap_or_default())
}

/// The page draws what is in a design, so its pictures have to be pictures.
fn check_design(design: &str, piece: &Piece) -> Result<()> {
    fn pictures(value: &serde_json::Value) -> bool {
        match value {
            serde_json::Value::Object(map) => map.iter().all(|(key, value)| match (key.as_str(), value) {
                ("src" | "whole", serde_json::Value::String(text)) => text.is_empty() || text.starts_with("data:image/"),
                _ => pictures(value),
            }),
            serde_json::Value::Array(all) => all.iter().all(pictures),
            _ => true,
        }
    }
    let value: serde_json::Value = serde_json::from_str(design).context("This file is damaged.")?;
    let areas = value.get("areas").and_then(|a| a.as_array()).context("This file is damaged.")?;
    let whole = areas.len() == piece.areas.len() && areas.iter().all(|a| a.get("items").is_some_and(|i| i.is_array()));
    ensure!(whole && pictures(&value), "This file is damaged.");
    Ok(())
}

fn template(to: &Path, picture: &str) -> Result<()> {
    let bytes = STANDARD.decode(picture).context("Unexpected picture data")?;
    ensure!(bytes.starts_with(b"\x89PNG\r\n\x1a\n") && to.extension().is_some_and(|e| e.eq_ignore_ascii_case("png")), "Unexpected picture data");
    fs::write(to, bytes).with_context(|| format!("{} could not be written", to.display()))
}

fn dropped(from: &Path) -> Result<String> {
    let bytes = files::read(from, 64 << 20)?.context("This picture is gone")?;
    let kind = match bytes.as_slice() {
        [0x89, b'P', b'N', b'G', ..] => "png",
        [0xff, 0xd8, 0xff, ..] => "jpeg",
        [b'G', b'I', b'F', b'8', ..] => "gif",
        [b'B', b'M', ..] => "bmp",
        [b'R', b'I', b'F', b'F', _, _, _, _, b'W', b'E', b'B', b'P', ..] => "webp",
        [_, _, _, _, b'f', b't', b'y', b'p', b'a', b'v', b'i', ..] => "avif",
        _ => anyhow::bail!("Can’t read this picture. Use PNG, JPG or WebP."),
    };
    Ok(format!("data:image/{kind};base64,{}", STANDARD.encode(bytes)))
}

fn look(place: &Place, from: &[PathBuf]) -> Result<Vec<Found>> {
    let here = read_pieces(&place.root)?;
    let mut found = vec![];
    for from in from {
        let some = unpack(from).with_context(|| from.file_name().unwrap_or_default().to_string_lossy().into_owned())?;
        found.extend(some.into_iter().map(|p| Found { here: here.iter().any(|h| h.id == p.piece.id), id: p.piece.id, name: p.piece.name }));
    }
    Ok(found)
}

/// Puts the pieces of these files in the folder. One that is here already is replaced, or gets a number of its own.
///
/// A piece keeps its number where it can, so someone who wears it in a save still wears it.
fn import(place: &Place, from: &[PathBuf], replace: bool) -> Result<Vec<Piece>> {
    let mut packets = vec![];
    for from in from {
        packets.extend(unpack(from).with_context(|| from.file_name().unwrap_or_default().to_string_lossy().into_owned())?);
    }
    bring(place, packets, replace)
}

fn bring(place: &Place, packets: Vec<Packet>, replace: bool) -> Result<Vec<Piece>> {
    let root = place.root.as_path();
    let _lock = hold(root)?;
    let mut pieces = read_pieces(root)?;
    let mut sources = sources(place)?;
    let mut pictures: BTreeMap<String, Picture> = BTreeMap::new();
    let mut folder = BTreeMap::new();
    let mut gone = vec![];
    let mut came: Vec<Piece> = vec![];
    for Packet { from, mut piece, design, pictures: own } in packets {
        // Two pieces may have different pictures of one name.
        let mut other = BTreeMap::new();
        for (name, picture) in own {
            let same = match (picture_file(root, &name), pictures.get(&name)) {
                (_, Some(there)) => there == &picture,
                (Some(file), None) => {
                    let there = fs::read(&file)?;
                    let packed = file.extension().is_some_and(|e| e == "dgtex");
                    match &picture {
                        Picture::Packed(data) if packed => there.get(512..) == Some(data),
                        Picture::Png(data) if !packed => &there == data,
                        // The names say what is in them.
                        _ => name.starts_with("clothes-"),
                    }
                }
                (None, None) => {
                    pictures.insert(name, picture);
                    continue;
                }
            };
            if !same {
                let new = format!("clothes-{}", &sha(picture.bytes())[..12]);
                pictures.insert(new.clone(), picture);
                other.insert(name, new);
            }
        }
        let renamed = piece.areas.iter_mut().flat_map(|a| [&mut a.m, &mut a.f]).chain([&mut piece.tile]).flatten();
        for name in renamed {
            if let Some(new) = other.get(name) {
                name.clone_from(new);
            }
        }
        let at = pieces.iter().position(|p| p.id == piece.id);
        if at.is_some() && !replace {
            piece.id = new_id(&piece.name, &pieces);
            let base: String = piece.name.trim().chars().take(55).collect();
            piece.name = (2..).map(|n| format!("{base} ({n})")).find(|name| pieces.iter().all(|p| &p.name != name)).unwrap_or(base);
        }
        let home = format!("{HOME}/{}", piece.id);
        folder.insert(format!("{home}/piece.json"), serde_json::to_vec_pretty(&piece)?);
        match design {
            Some(design) => {
                folder.insert(format!("{home}/design.json"), design.into_bytes());
            }
            None => gone.push(format!("{home}/design.json")),
        }
        match at.filter(|_| replace) {
            Some(at) => pieces[at] = piece.clone(),
            None => pieces.push(piece.clone()),
        }
        if let Some(from) = from {
            sources.insert(piece.id.clone(), from);
        }
        came.retain(|p| p.id != piece.id);
        came.push(piece);
    }
    gone.retain(|file| !folder.contains_key(file));
    if place.library {
        sources.retain(|id, _| pieces.iter().any(|p| &p.id == id));
        folder.insert(FROM.to_owned(), serde_json::to_vec_pretty(&sources)?);
    }
    apply(place, &pieces, &pictures, folder, gone)?;
    Ok(came)
}

// ---- commands ----

/// The catalog is large and never changes, so the page asks for it once.
#[tauri::command]
pub async fn clothes_list(config: Folder, catalog: bool) -> Answer<Clothes> {
    aside(move || list(&bench::place(&config)?, catalog)).await
}

#[tauri::command]
pub async fn clothes_pictures(config: Folder, names: Vec<String>) -> Answer<Vec<Option<String>>> {
    aside(move || pictures(&bench::place(&config)?, &names)).await
}

/// The shape of a garment for the turning preview. None: there is none, and the page shows the flat picture.
#[tauri::command]
pub async fn clothes_model(config: Folder, name: String) -> Answer<Option<String>> {
    aside(move || bench::model(&bench::place(&config)?, &name)).await
}

#[tauri::command]
pub async fn clothes_design(config: Folder, id: String) -> Answer<String> {
    aside(move || {
        check_id(&id)?;
        fs::read_to_string(bench::place(&config)?.root.join(HOME).join(id).join("design.json")).context("The design of this piece is missing")
    }).await
}

#[tauri::command]
pub async fn clothes_save(changes: State<'_, Changes>, config: Folder, piece: Piece, design: String) -> Answer<Piece> {
    changes.make(move || {
        save(&bench::place(&config)?, piece, design)
    }).await
}

#[tauri::command]
pub async fn clothes_remove(changes: State<'_, Changes>, config: Folder, ids: Vec<String>) -> Answer<()> {
    changes.make(move || {
        remove(&bench::place(&config)?, &ids)
    }).await
}

/// From the library to the folder, or `back`.
#[tauri::command]
pub async fn clothes_move(changes: State<'_, Changes>, config: Folder, ids: Vec<String>, back: bool) -> Answer<()> {
    changes.make(move || {
        let (library, place) = (bench::place(&Folder { library: true, ..config.clone() })?, bench::place(&Folder { library: false, ..config })?);
        if back { put_away(&library, &place, &ids) } else { enable(&library, &place, &ids).map(drop) }
    }).await
}

#[tauri::command]
pub async fn clothes_export(config: Folder, ids: Vec<String>, to: PathBuf) -> Answer<()> {
    aside(move || export(&bench::place(&config)?, &ids, &to)).await
}

/// A garment laid flat, as a picture for other programs. The user chose the file.
#[tauri::command]
pub async fn clothes_template(to: PathBuf, picture: String) -> Answer<()> {
    aside(move || template(&to, &picture)).await
}

/// A picture that was dropped on the window.
#[tauri::command]
pub async fn clothes_dropped(from: PathBuf) -> Answer<String> {
    aside(move || dropped(&from)).await
}

/// What is in these files.
#[tauri::command]
pub async fn clothes_look(config: Folder, from: Vec<PathBuf>) -> Answer<Vec<Found>> {
    aside(move || look(&bench::place(&config)?, &from)).await
}

#[tauri::command]
pub async fn clothes_import(changes: State<'_, Changes>, config: Folder, from: Vec<PathBuf>, replace: bool) -> Answer<Vec<Piece>> {
    changes.make(move || {
        import(&bench::place(&config)?, &from, replace)
    }).await
}

#[derive(Default, Serialize)]
pub struct Others {
    mods: Vec<others::Mod>,
    /// The user's pieces were made on other tables than there are now.
    stale: bool,
}

/// What other mods have in the folder.
#[tauri::command]
pub async fn clothes_others(config: Folder) -> Answer<Others> {
    aside(move || {
        let place = bench::place(&config)?;
        if place.shelf || bench::missing(&place).is_some() {
            return Ok(Others::default());
        }
        let found = others::look(&place, &mine(&place.root)?)?;
        Ok(Others { stale: stale(&place.root, &found)?, mods: found.mods })
    }).await
}

/// The game's prints as they are with those mods.
#[tauri::command]
pub async fn clothes_others_pictures(config: Folder, names: Vec<String>, whole: bool) -> Answer<Vec<Option<String>>> {
    aside(move || {
        ensure!(names.len() <= 64, "Too many pictures");
        let place = bench::place(&config)?;
        Ok(others::pictures(&place, &mine(&place.root)?, &names, whole)?.into_iter()
            .map(|p| p.map(|bytes| format!("data:image/png;base64,{}", STANDARD.encode(bytes)))).collect())
    }).await
}

/// The pieces of an `.asi` in the plugins folder become pieces here.
#[tauri::command]
pub async fn clothes_take(changes: State<'_, Changes>, config: Folder, name: String) -> Answer<Vec<Piece>> {
    changes.make(move || take(&bench::place(&config)?, &name)).await
}

#[cfg(test)]
mod tests;
