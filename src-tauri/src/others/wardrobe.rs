//! Some wardrobe packs supply loose shop archives and register display strings
//! at runtime. Read only their static localized text, without loading a plugin.
use super::{catalog, game, fs, HashMap, Path, PathBuf, Reader};

pub(super) struct Labels {
    pub name: String,
    pub automatic: bool,
    pub entries: HashMap<u32, (String, String)>,
}

fn compact(s: &str) -> String {
    s.chars().filter(char::is_ascii_alphanumeric).map(|c| c.to_ascii_lowercase()).collect()
}

/// The game's list of all items, as this folder has it.
pub(super) fn items(folder: &Path) -> Option<PathBuf> {
    Some(folder.join("story000/data/itemdatabase/catalog_sp.rpf")).filter(|archive| archive.is_file())
}

pub(super) fn text(reader: &Reader, archive: &Path, work: &Path) -> Option<String> {
    let file = archive.join(format!("{:016x}.zmt", game::ITEMS[1]));
    String::from_utf8(reader.convert(&file.to_string_lossy(), work).ok()?).ok()
}

/// A loose story archive lives outside the usual g/ and platform/ trees.
/// Only associate it with the companion whose file stem matches the folder.
pub(super) fn source(folder: &Path, mods: &Path) -> Option<(PathBuf, PathBuf)> {
    let archive = items(folder)?;
    let stem = compact(folder.file_name()?.to_str()?);
    if stem.is_empty() { return None }
    let plugin = fs::read_dir(mods).ok()?.flatten().map(|e| e.path()).find(|p| {
        p.extension().is_some_and(|s| s.eq_ignore_ascii_case("asi"))
            && p.file_stem().and_then(|s| s.to_str()).is_some_and(|s| compact(s) == stem)
    })?;
    Some((archive, plugin))
}

pub(super) fn read(xml: &str, plugin: &Path) -> Option<Labels> {
    let name = plugin.file_stem()?.to_str()?.to_owned();
    let bytes = crate::files::read(plugin, 8 << 20).ok()??;
    if !bytes.windows(12).any(|s| s == b"textLabelSet") { return None }
    let keys = catalog::labels(xml);
    let words = words(&bytes, &keys);
    let entries = keys.into_iter().filter_map(|(item, [title, color])| {
        Some((item, (words.get(&title?)?.clone(), color.and_then(|k| words.get(&k)).cloned().unwrap_or_default())))
    }).collect();
    // A pack whose own plugin unlocks them, confirmed on save load. Labels alone do not imply ownership.
    Some(Labels { name, entries, automatic: crate::clothes::sha(&bytes) == "9320f69345a33df8feff9014d5c0fe1d622687a315849f231840bf6c94ac7bf1" })
}

// A localized row consists of a label hash, padding, and two string addresses.
// Only accept hashes referenced by the clothing catalog. All offsets are
// validated against the read-only data section. Never follow a process address.
fn words(data: &[u8], keys: &HashMap<u32, [Option<u32>; 2]>) -> catalog::Words {
    let mut words = HashMap::new();
    let Ok((start, section)) = header(data) else { return words };
    let wanted: super::HashSet<_> = keys.values().flatten().flatten().copied().collect();
    for row in section.windows(24).step_by(8) {
        let key = u32::from_le_bytes(row[..4].try_into().unwrap());
        if !wanted.contains(&key) || row[4..8] != [0; 4] { continue }
        let word = |at: usize| -> Option<&str> {
            let pos = u64::from_le_bytes(row[at..at+8].try_into().ok()?).checked_sub(start)?;
            let tail = section.get(usize::try_from(pos).ok()?..)?;
            let len = tail.iter().take(160).position(|&b| b == 0)?;
            let s = std::str::from_utf8(&tail[..len]).ok()?.trim();
            (!s.is_empty() && !s.chars().any(char::is_control)).then_some(s)
        };
        if let (Some(_), Some(english)) = (word(8), word(16)) {
            words.insert(key, english.to_owned());
        }
    }
    words
}

fn header(file: &[u8]) -> Result<(u64, &[u8]), ()> {
    let int = |at: usize| -> Result<usize, ()> { Ok(u32::from_le_bytes(file.get(at..at + 4).ok_or(())?.try_into().map_err(|_| ())?) as usize) };
    let pe = int(60)?;
    if !file.starts_with(b"MZ") || file.get(pe..pe+4) != Some(b"PE\0\0") { return Err(()) }
    let short = |at: usize| int(at).map(|n| n & 0xffff);
    let opt = pe + 24;
    if short(opt)? != 0x20b { return Err(()) }
    let base = u64::from_le_bytes(file.get(opt+24..opt+32).ok_or(())?.try_into().map_err(|_| ())?);
    let first = opt + short(pe+20)?;
    for n in 0..short(pe+6)?.min(96) {
        let section = first + n * 40;
        if file.get(section..section+8) != Some(b".rdata\0\0") { continue }
        let start = int(section+20)?;
        let size = int(section+16)?;
        return Ok((base.checked_add(int(section+12)? as u64).ok_or(())?, file.get(start..start+size).ok_or(())?))
    }
    Err(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_invalid_companion_is_ignored() {
        for size in [0, 1, 59, 61, 64, 512] {
            assert!(header(&vec![0xff; size]).is_err());
        }
        let mut file = [0; 512];
        file[..2].copy_from_slice(b"MZ");
        file[60..64].copy_from_slice(&64u32.to_le_bytes());
        file[64..68].copy_from_slice(b"PE\0\0");
        file[70] = 1;
        file[84] = 128;
        file[88..90].copy_from_slice(&0x20bu16.to_le_bytes());
        file[216..224].copy_from_slice(b".rdata\0\0");
        file[232..236].copy_from_slice(&64u32.to_le_bytes());
        file[236..240].copy_from_slice(&480u32.to_le_bytes());
        assert!(header(&file).is_err(), "truncated section");
        file[236..240].copy_from_slice(&320u32.to_le_bytes());
        let keys = HashMap::from([(1, [Some(77), None])]);
        file[320..324].copy_from_slice(&77u32.to_le_bytes());
        file[328..336].copy_from_slice(&24u64.to_le_bytes());
        file[336..344].copy_from_slice(&32u64.to_le_bytes());
        file[344..349].copy_from_slice(b"Rojo\0");
        file[352..356].copy_from_slice(b"Red\0");
        assert_eq!(words(&file, &keys)[&77], "Red");
        assert!(words(&file, &HashMap::new()).is_empty());
        file[336..344].copy_from_slice(&u64::MAX.to_le_bytes());
        assert!(words(&file, &keys).is_empty());
    }
}
