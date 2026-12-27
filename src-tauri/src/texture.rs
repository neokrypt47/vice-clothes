//! Reads single pictures out of the texture stores on this PC, for the previews and to see where a print is.
//!
//! Only what the pictures of clothes need: BC3 and BC7, and the ways of packing that nearly all of them have. What
//! is packed another way comes from ViceRPF, one at a time.

use std::{fs::File, io::{Read, Seek, SeekFrom}, path::{Path, PathBuf}};

use anyhow::{Context, Result, bail, ensure};

/// A picture with four bytes for each pixel.
pub struct Image {
    pub width: usize,
    pub height: usize,
    pub px: Vec<u8>,
}

/// A store's list of what is in it.
pub struct Store {
    pub path: PathBuf,
    pub keys: Vec<u64>,
    pub records: Vec<[u8; 16]>,
    pieces: Vec<Packed>,
}

/// A piece of the store's contents: where it is in the file, and where when unpacked.
struct Packed {
    from: u64,
    to: u64,
    at: u64,
    size: u64,
    kind: u64,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Info {
    pub width: usize,
    pub height: usize,
    pub levels: usize,
    pub format: u32,
    mode: u32,
    at: u64,
}

pub fn info(record: &[u8; 16]) -> Info {
    let n = |i: usize| u32::from_le_bytes(record[i..i + 4].try_into().unwrap());
    let (a, b, c) = (n(0), n(4), n(8));
    Info {
        width: (a & 0x3FFF) as usize + 1,
        height: (a >> 14 & 0x3FFF) as usize + 1,
        levels: (a >> 28) as usize + (b & 7) as usize,
        format: b >> 3 & 0x7F,
        mode: b >> 23,
        at: u64::from(c & 0x1F_FFFF) * 4096,
    }
}

const BC3: [u32; 2] = [77, 78];
const BC7: [u32; 2] = [98, 99];

impl Info {
    /// Whether this can be read here.
    pub fn known(&self) -> bool {
        (BC3.contains(&self.format) || BC7.contains(&self.format)) && self.levels > 0 && self.width >= 4 && self.height >= 4
    }
    fn tile(&self) -> usize {
        if self.mode >> 1 & 15 == 0 { 65536 } else { 4096 }
    }
}

impl Store {
    pub fn open(path: &Path) -> Result<Self> {
        let mut file = File::open(path).with_context(|| format!("Opening {}", path.display()))?;
        let mut head = [0; 16];
        file.read_exact(&mut head)?;
        ensure!(&head[..4] == b"RDS5", "Unexpected texture store: {}", path.display());
        let count = u64::from(u32::from_le_bytes(head[4..8].try_into()?));
        ensure!((3..=4_000_000).contains(&count), "Unexpected texture store: {}", path.display());
        let words = |bytes: &[u8]| bytes.chunks_exact(8).map(|b| u64::from_le_bytes(b.try_into().unwrap())).collect::<Vec<_>>();
        let mut rows = vec![0; count as usize * 8];
        file.read_exact(&mut rows)?;
        let pieces = words(&rows).windows(2).map(|w| {
            let (file, at) = (|n: u64| (n & 0x3FF_FFFF) * 256, |n: u64| (n >> 30 & 0x3F_FFFF) * 4096);
            Packed { from: file(w[0]), to: file(w[1]), at: at(w[0]), size: at(w[1]).saturating_sub(at(w[0])), kind: w[0] >> 26 & 15 }
        }).collect();
        file.seek(SeekFrom::Start((24 + (count - 1) * 8).next_multiple_of(256)))?;
        file.read_exact(&mut head)?;
        let count = u32::from_le_bytes(head[8..12].try_into()?) as usize;
        ensure!(&head[..4] == b"ETPF" && (1..=1_000_000).contains(&count), "Unexpected texture store: {}", path.display());
        let mut list = vec![0; count * 24];
        file.read_exact(&mut list)?;
        let (records, keys) = list.split_at(count * 16);
        let keys = words(keys);
        ensure!(keys.is_sorted(), "Unexpected texture store: {}", path.display());
        Ok(Self { path: path.to_owned(), keys, records: records.as_chunks().0.to_vec(), pieces })
    }

    pub fn find(&self, key: u64) -> Option<usize> {
        self.keys.binary_search(&key).ok()
    }

    /// One size of a picture, 0 is the full one. None: it is packed in a way that is not known here.
    pub fn image(&self, index: usize, level: usize) -> Result<Option<Image>> {
        let info = info(&self.records[index]);
        read(&info, level, |at, size| self.unpacked(info.at + at as u64, size))
    }

    /// What tells a picture from another one: how large it is, and all of its small sizes. None: it is packed in a way that is not known here.
    pub fn mark(&self, index: usize) -> Result<Option<(Info, Vec<u8>)>> {
        let mut info = info(&self.records[index]);
        if !info.known() {
            return Ok(None);
        }
        let last = Place::of(&info, info.levels - 1);
        let data = self.unpacked(info.at + last.at as u64, last.size)?;
        info.at = 0; // It can be anywhere in its store.
        Ok(data.map(|data| (info, data)))
    }

    fn unpacked(&self, at: u64, size: usize) -> Result<Option<Vec<u8>>> {
        let mut out = vec![0; size];
        let end = at + size as u64;
        let mut file = File::open(&self.path)?;
        let first = self.pieces.partition_point(|p| p.at + p.size <= at);
        for piece in self.pieces[first..].iter().take_while(|p| p.at < end) {
            ensure!(piece.to >= piece.from && piece.to - piece.from <= 1 << 26 && piece.size <= 1 << 26, "Unexpected texture store");
            let mut stored = vec![0; (piece.to - piece.from) as usize];
            file.seek(SeekFrom::Start(piece.from))?;
            file.read_exact(&mut stored)?;
            let whole = piece.size as usize;
            let data = match piece.kind {
                0 => stored,
                8 => {
                    let mut data = vec![];
                    if flate2::read::DeflateDecoder::new(&stored[..]).take(whole as u64).read_to_end(&mut data).is_err() || data.len() < whole {
                        data.clear();
                        flate2::read::ZlibDecoder::new(&stored[..]).take(whole as u64).read_to_end(&mut data)?;
                    }
                    data
                }
                _ => return Ok(None),
            };
            ensure!(data.len() >= whole, "Unexpected texture store");
            let (from, to) = (piece.at.max(at), (piece.at + piece.size).min(end));
            out[(from - at) as usize..(to - at) as usize].copy_from_slice(&data[(from - piece.at) as usize..(to - piece.at) as usize]);
        }
        Ok(Some(out))
    }
}

/// A picture in a file of its own: what a store would have about it, and its data. None: it is packed in a way that is not known here.
pub fn alone(record: &[u8; 16], data: &[u8], level: usize) -> Result<Option<Image>> {
    read(&info(record), level, |at, size| Ok(data.get(at..at + size).map(<[u8]>::to_vec)))
}

/// One size of a picture. `data` gives a part of it, counted from its start.
fn read(info: &Info, level: usize, data: impl Fn(usize, usize) -> Result<Option<Vec<u8>>>) -> Result<Option<Image>> {
    if !info.known() || level >= info.levels {
        return Ok(None);
    }
    let place = Place::of(info, level);
    let Some(data) = data(place.at, place.size)? else { return Ok(None) };
    let (across, down) = (place.across, place.down);
    let mut image = Image { width: across * 4, height: down * 4, px: vec![0; across * down * 64] };
    let xs: Vec<usize> = (0..across).map(|x| place.spread(x, true)).collect();
    for y in 0..down {
        let (row, own) = (y / place.tile_down * place.tiles, place.spread(y, false));
        for (x, x_own) in xs.iter().enumerate() {
            let at = (row + x / place.tile_across) * place.tile + (x_own | own);
            let block: &[u8; 16] = data[at..at + 16].try_into()?;
            let colors = if BC7.contains(&info.format) { bc7(u128::from_le_bytes(*block)) } else { bc3(block) };
            for (i, line) in colors.as_flattened().as_chunks::<16>().0.iter().enumerate() {
                let to = ((y * 4 + i) * image.width + x * 4) * 4;
                image.px[to..to + 16].copy_from_slice(line);
            }
        }
    }
    Ok(Some(image))
}

/// Where a size of a picture is in its data, which is in square tiles with their blocks in a woven order.
struct Place {
    at: usize,
    size: usize,
    across: usize,
    down: usize,
    tile: usize,
    tile_across: usize,
    tile_down: usize,
    /// Tiles beside each other.
    tiles: usize,
    /// Several small sizes share one tile. This one starts here.
    corner: (usize, usize),
    weave: &'static [i8],
}

impl Place {
    fn of(info: &Info, level: usize) -> Self {
        // For each bit of a place in a tile: the bit of x (positive) or y (negative) it is, counted from 1.
        const SMALL: &[i8] = &[0, 0, 0, 0, -1, -2, 1, 2, -3, 3, -4, 4];
        const LARGE: &[i8] = &[0, 0, 0, 0, 1, -1, 2, -2, -3, 3, -4, 4, -5, 5, -6, 6];
        let tile = info.tile();
        let (side, most, weave) = if tile == 4096 { (16, 8, SMALL) } else { (64, 12, LARGE) };
        let of = |level: usize| {
            let blocks = |n: usize| (n.div_ceil(4) + (1 << level) - 1 >> level).max(1);
            (blocks(info.width), blocks(info.height))
        };
        let shared = |level: usize| {
            let (w, h) = of(level);
            info.levels > 1 && w <= side / 2 && h <= side && info.levels - level <= most
        };
        let first_shared = (0..info.levels).find(|&l| shared(l)).unwrap_or(info.levels);
        let region = |level: usize| {
            let (w, h) = of(level);
            w.next_multiple_of(side) * h.next_multiple_of(side) * 16
        };
        let (across, down) = of(level);
        let mut place = Self { at: 0, size: tile, across, down, tile, tile_across: side, tile_down: side, tiles: 1, corner: (0, 0), weave };
        if level >= first_shared {
            let entry = most - 1 - (level - first_shared);
            let spot = if entry > 6 { 16 << entry } else { entry << 8 };
            let bits = |first: usize| (0..6).map(|b| (spot >> (first + 2 * b) & 1) << b).sum::<usize>();
            place.corner = (bits(9) * 4, bits(8) * 4);
        } else {
            place.at = if first_shared < info.levels { tile } else { 0 } + (level + 1..first_shared).map(region).sum::<usize>();
            place.size = region(level);
            place.tiles = across.div_ceil(side);
        }
        place
    }

    fn spread(&self, n: usize, x: bool) -> usize {
        let n = n + if x { self.corner.0 } else { self.corner.1 };
        self.weave.iter().enumerate().map(|(bit, &from)| {
            let from = if x { from } else { -from };
            if from > 0 { (n >> (from - 1) & 1) << bit } else { 0 }
        }).sum()
    }
}

// ---- blocks of 4 by 4 pixels ----

type Block = [[u8; 4]; 16];

fn bc3(block: &[u8; 16]) -> Block {
    let mut out = [[0; 4]; 16];
    let (a0, a1) = (u32::from(block[0]), u32::from(block[1]));
    let bits = u64::from_le_bytes(block[..8].try_into().unwrap()) >> 16;
    let c = [8, 10].map(|i| u32::from(u16::from_le_bytes([block[i], block[i + 1]])));
    let full = |c: u32| {
        let (r, g, b) = (c >> 11, c >> 5 & 63, c & 31);
        [r << 3 | r >> 2, g << 2 | g >> 4, b << 3 | b >> 2]
    };
    let ends = c.map(full);
    let picks = u32::from_le_bytes(block[12..].try_into().unwrap());
    for (i, px) in out.iter_mut().enumerate() {
        let weights = [(3, 0), (0, 3), (2, 1), (1, 2)][(picks >> (2 * i) & 3) as usize];
        for k in 0..3 {
            px[k] = ((ends[0][k] * weights.0 + ends[1][k] * weights.1) / 3) as u8;
        }
        let pick = (bits >> (3 * i) & 7) as u32;
        px[3] = match pick {
            0 => a0,
            1 => a1,
            _ if a0 > a1 => ((8 - pick) * a0 + (pick - 1) * a1) / 7,
            6 => 0,
            7 => 255,
            _ => ((6 - pick) * a0 + (pick - 1) * a1) / 5,
        } as u8;
    }
    out
}

/// Which of two groups a pixel is in, a bit for each.
const TWO: [u16; 64] = [
    0xcccc, 0x8888, 0xeeee, 0xecc8, 0xc880, 0xfeec, 0xfec8, 0xec80, 0xc800, 0xffec, 0xfe80, 0xe800, 0xffe8, 0xff00, 0xfff0, 0xf000,
    0xf710, 0x008e, 0x7100, 0x08ce, 0x008c, 0x7310, 0x3100, 0x8cce, 0x088c, 0x3110, 0x6666, 0x366c, 0x17e8, 0x0ff0, 0x718e, 0x399c,
    0xaaaa, 0xf0f0, 0x5a5a, 0x33cc, 0x3c3c, 0x55aa, 0x9696, 0xa55a, 0x73ce, 0x13c8, 0x324c, 0x3bdc, 0x6996, 0xc33c, 0x9966, 0x0660,
    0x0272, 0x04e4, 0x4e40, 0x2720, 0xc936, 0x936c, 0x39c6, 0x639c, 0x9336, 0x9cc6, 0x817e, 0xe718, 0xccf0, 0x0fcc, 0x7744, 0xee22,
];
/// Which of three groups, two bits for each.
const THREE: [u32; 64] = [
    0xaa685050, 0x6a5a5040, 0x5a5a4200, 0x5450a0a8, 0xa5a50000, 0xa0a05050, 0x5555a0a0, 0x5a5a5050,
    0xaa550000, 0xaa555500, 0xaaaa5500, 0x90909090, 0x94949494, 0xa4a4a4a4, 0xa9a59450, 0x2a0a4250,
    0xa5945040, 0x0a425054, 0xa5a5a500, 0x55a0a0a0, 0xa8a85454, 0x6a6a4040, 0xa4a45000, 0x1a1a0500,
    0x0050a4a4, 0xaaa59090, 0x14696914, 0x69691400, 0xa08585a0, 0xaa821414, 0x50a4a450, 0x6a5a0200,
    0xa9a58000, 0x5090a0a8, 0xa8a09050, 0x24242424, 0x00aa5500, 0x24924924, 0x24499224, 0x50a50a50,
    0x500aa550, 0xaaaa4444, 0x66660000, 0xa5a0a5a0, 0x50a050a0, 0x69286928, 0x44aaaa44, 0x66666600,
    0xaa444444, 0x54a854a8, 0x95809580, 0x96969600, 0xa85454a8, 0x80959580, 0xaa141414, 0x96960000,
    0xaaaa1414, 0xa05050a0, 0xa0a5a5a0, 0x96000000, 0x40804080, 0xa9a8a9a8, 0xaaaaaa44, 0x2a4a5254,
];
/// The pixel whose number has one bit less, in the second of two groups, and in the second and third of three.
const FIRST: [[u8; 64]; 3] = [
    [15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 2, 8, 2, 2, 8, 8, 15, 2, 8, 2, 2, 8, 8, 2, 2,
     15, 15, 6, 8, 2, 8, 15, 15, 2, 8, 2, 2, 2, 15, 15, 6, 6, 2, 6, 8, 15, 15, 2, 2, 15, 15, 15, 15, 15, 2, 2, 15],
    [3, 3, 15, 15, 8, 3, 15, 15, 8, 8, 6, 6, 6, 5, 3, 3, 3, 3, 8, 15, 3, 3, 6, 10, 5, 8, 8, 6, 8, 5, 15, 15,
     8, 15, 3, 5, 6, 10, 8, 15, 15, 3, 15, 5, 15, 15, 15, 15, 3, 15, 5, 5, 5, 8, 5, 10, 5, 10, 8, 13, 15, 12, 3, 3],
    [15, 8, 8, 3, 15, 15, 3, 8, 15, 15, 15, 15, 15, 15, 15, 8, 15, 8, 15, 3, 15, 8, 15, 8, 3, 15, 6, 10, 15, 15, 10, 8,
     15, 3, 15, 10, 10, 8, 9, 10, 6, 15, 8, 15, 3, 6, 6, 8, 15, 3, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 3, 15, 15, 8],
];

/// How a kind of block is laid out, in bits.
struct Kind {
    groups: usize,
    partition: u32,
    rotation: u32,
    choice: u32,
    color: u32,
    alpha: u32,
    /// One more bit for each end, or for both ends of a group.
    own_bit: bool,
    shared_bit: bool,
    index: u32,
    second: u32,
}

const fn kind(groups: usize, bits: [u32; 5], own_bit: bool, shared_bit: bool, index: u32, second: u32) -> Kind {
    let [partition, rotation, choice, color, alpha] = bits;
    Kind { groups, partition, rotation, choice, color, alpha, own_bit, shared_bit, index, second }
}

const KINDS: [Kind; 8] = [
    kind(3, [4, 0, 0, 4, 0], true, false, 3, 0),
    kind(2, [6, 0, 0, 6, 0], false, true, 3, 0),
    kind(3, [6, 0, 0, 5, 0], false, false, 2, 0),
    kind(2, [6, 0, 0, 7, 0], true, false, 2, 0),
    kind(1, [0, 2, 1, 5, 6], false, false, 2, 3),
    kind(1, [0, 2, 0, 7, 8], false, false, 2, 2),
    kind(1, [0, 0, 0, 7, 7], true, false, 4, 0),
    kind(2, [6, 0, 0, 5, 5], true, false, 2, 0),
];

fn weight(index: u32, bits: u32) -> u32 {
    match bits {
        2 => [0, 21, 43, 64][index as usize],
        3 => [0, 9, 18, 27, 37, 46, 55, 64][index as usize],
        _ => [0, 4, 9, 13, 17, 21, 26, 30, 34, 38, 43, 47, 51, 55, 60, 64][index as usize],
    }
}

fn bc7(block: u128) -> Block {
    let mut out = [[0; 4]; 16];
    let number = block.trailing_zeros() as usize;
    let Some(kind) = KINDS.get(number) else { return out };
    let mut rest = block >> (number + 1);
    let mut take = |bits: u32| {
        let n = (rest & ((1 << bits) - 1)) as u32;
        rest >>= bits;
        n
    };
    let partition = take(kind.partition) as usize;
    let (rotation, choice) = (take(kind.rotation), take(kind.choice));
    let mut ends = [[0u32; 4]; 6];
    let count = kind.groups * 2;
    for channel in 0..4 {
        let bits = if channel < 3 { kind.color } else { kind.alpha };
        for end in &mut ends[..count] {
            end[channel] = take(bits);
        }
    }
    let extra = u32::from(kind.own_bit || kind.shared_bit);
    let mut last = [0; 6];
    if kind.own_bit {
        last[..count].iter_mut().for_each(|b| *b = take(1));
    } else if kind.shared_bit {
        for group in 0..kind.groups {
            let bit = take(1);
            (last[group * 2], last[group * 2 + 1]) = (bit, bit);
        }
    }
    for (end, last) in ends[..count].iter_mut().zip(last) {
        for (channel, value) in end.iter_mut().enumerate() {
            let bits = if channel < 3 { kind.color } else { kind.alpha };
            *value = if bits == 0 { 255 } else {
                let (n, bits) = if extra == 1 { (*value << 1 | last, bits + 1) } else { (*value, bits) };
                let n = n << (8 - bits);
                n | n >> bits
            };
        }
    }
    let group = |i: usize| match kind.groups {
        1 => 0,
        2 => (TWO[partition] >> i & 1) as usize,
        _ => (THREE[partition] >> (2 * i) & 3) as usize,
    };
    let short = |i: usize| i == 0 || match kind.groups {
        1 => false,
        2 => i == FIRST[0][partition] as usize,
        _ => i == FIRST[1][partition] as usize || i == FIRST[2][partition] as usize,
    };
    let first: [u32; 16] = std::array::from_fn(|i| take(kind.index - u32::from(short(i))));
    let second: [u32; 16] = std::array::from_fn(|i| if kind.second == 0 { 0 } else { take(kind.second - u32::from(i == 0)) });
    for (i, px) in out.iter_mut().enumerate() {
        let (low, high) = (ends[group(i) * 2], ends[group(i) * 2 + 1]);
        let one = weight(first[i], kind.index);
        let (color, alpha) = if kind.second == 0 { (one, one) } else {
            let other = weight(second[i], kind.second);
            if choice == 0 { (one, other) } else { (other, one) }
        };
        for channel in 0..4 {
            let w = if channel < 3 { color } else { alpha };
            px[channel] = ((low[channel] * (64 - w) + high[channel] * w + 32) >> 6) as u8;
        }
        if rotation > 0 {
            px.swap(3, rotation as usize - 1);
        }
    }
    out
}

impl Image {
    pub fn from_png(bytes: &[u8]) -> Result<Self> {
        let mut decoder = png::Decoder::new(std::io::Cursor::new(bytes));
        decoder.set_transformations(png::Transformations::normalize_to_color8() | png::Transformations::ALPHA);
        let mut reader = decoder.read_info()?;
        let mut data = vec![0; reader.output_buffer_size().context("Unexpected picture")?];
        let frame = reader.next_frame(&mut data)?;
        let px = match frame.color_type {
            png::ColorType::Rgba => data,
            png::ColorType::GrayscaleAlpha => data.as_chunks::<2>().0.iter().flat_map(|&[g, a]| [g, g, g, a]).collect(),
            _ => bail!("Unexpected picture"),
        };
        Ok(Self { width: frame.width as usize, height: frame.height as usize, px })
    }

    pub fn png(&self) -> Result<Vec<u8>> {
        let mut out = vec![];
        let mut writer = png::Encoder::new(&mut out, self.width as u32, self.height as u32);
        writer.set_color(png::ColorType::Rgba);
        writer.set_depth(png::BitDepth::Eight);
        writer.set_compression(png::Compression::Fast);
        writer.write_header()?.write_image_data(&self.px)?;
        Ok(out)
    }

    /// Smaller or stretched, each pixel the mean of those it covers.
    pub fn sized(&self, width: usize, height: usize) -> Self {
        let mut px = Vec::with_capacity(width * height * 4);
        // A pixel's part of the old ones, each with its share.
        let shares = |i: usize, new: usize, old: usize| {
            let scale = old as f64 / new as f64;
            let (from, to) = (i as f64 * scale, (i + 1) as f64 * scale);
            (from as usize..(to.ceil() as usize).min(old)).map(move |n| (n, to.min(n as f64 + 1.0) - from.max(n as f64)))
        };
        for y in 0..height {
            for x in 0..width {
                let (mut sum, mut all) = ([0.0; 4], 0.0);
                for (v, down) in shares(y, height, self.height) {
                    for (u, across) in shares(x, width, self.width) {
                        let (p, share) = (&self.px[(v * self.width + u) * 4..][..4], down * across);
                        let alpha = share * f64::from(p[3]);
                        (0..3).for_each(|k| sum[k] += alpha * f64::from(p[k]));
                        sum[3] += alpha;
                        all += share;
                    }
                }
                let alpha = sum[3];
                px.extend((0..3).map(|k| if alpha > 0.0 { (sum[k] / alpha).round() as u8 } else { 0 }));
                px.push((alpha / all).round() as u8);
            }
        }
        Self { width, height, px }
    }

    /// Fills a print that is a mask with its three colors, each hue, saturation and value in one number.
    pub fn fill(&mut self, colors: [u32; 3]) {
        let colors = colors.map(|c| rgb([c & 255, c >> 8 & 255, c >> 16 & 255].map(|n| f64::from(n) / 255.0)));
        for p in self.px.as_chunks_mut::<4>().0 {
            let (red, blue) = (f64::from(p[0]) / 255.0, f64::from(p[2]) / 255.0);
            let all = (red + blue).max(1.0);
            let (red, blue) = (red / all, blue / all);
            for k in 0..3 {
                p[k] = (colors[0][k] * (1.0 - red - blue) + colors[1][k] * red + colors[2][k] * blue).clamp(0.0, 255.0) as u8;
            }
        }
    }

    /// The part that can be seen, as shares of the width and height.
    pub fn bounds(&self) -> Option<[f64; 4]> {
        let (mut left, mut top, mut right, mut bottom) = (usize::MAX, usize::MAX, 0, 0);
        for (i, p) in self.px.as_chunks::<4>().0.iter().enumerate().filter(|(_, p)| p[3] > 24) {
            let _ = p;
            let (x, y) = (i % self.width, i / self.width);
            (left, top, right, bottom) = (left.min(x), top.min(y), right.max(x + 1), bottom.max(y + 1));
        }
        let share = |n: usize, of: usize| n as f64 / of as f64;
        (right > 0).then(|| [share(left, self.width), share(top, self.height), share(right, self.width), share(bottom, self.height)])
    }
}

fn rgb([h, s, v]: [f64; 3]) -> [f64; 3] {
    let part = |n: f64| {
        let k = (n + h * 6.0) % 6.0;
        255.0 * (v - v * s * k.min(4.0 - k).clamp(0.0, 1.0))
    };
    [part(5.0), part(3.0), part(1.0)]
}
