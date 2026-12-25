//! Files of folders that other programs use, too: nothing is followed out of the folder, and nothing is taken as it comes.

use std::{fs, io::ErrorKind, path::Path, sync::LazyLock};

use anyhow::{Context, Result, bail};
use regex::Regex;

/// Whether something is there. A link leads somewhere else, and is refused.
pub fn there(path: &Path) -> Result<bool> {
    use std::os::windows::fs::MetadataExt;
    let found = match path.symlink_metadata() {
        Err(error) if error.kind() == ErrorKind::NotFound => return Ok(false),
        other => other.with_context(|| format!("Windows does not show {}", path.display()))?,
    };
    // Every kind of link has this attribute, junctions as well.
    if found.file_attributes() & 0x400 != 0 {
        bail!("{} is a link. It has to be the file or folder itself.", path.display());
    }
    Ok(true)
}

/// All of a file that can be `most` bytes long. None: there is no such file.
pub fn read(path: &Path, most: u64) -> Result<Option<Vec<u8>>> {
    if !there(path)? {
        return Ok(None);
    }
    let bytes = fs::read(path).with_context(|| format!("{} cannot be read", path.display()))?;
    if bytes.len() as u64 > most {
        bail!("{} is larger than such a file can be.", path.display());
    }
    Ok(Some(bytes))
}

/// Whether this is the name of one file or folder, and means the same to Windows as it says: no path, no name that Windows would
/// shorten, and none of a device, which some names are with any ending.
pub fn is_name(name: &str) -> bool {
    static PLAIN: LazyLock<Regex> = LazyLock::new(|| Regex::new(r#"^[^\x00-\x1f\x7f/\\:*?"<>|]*[^\x00-\x1f\x7f/\\:*?"<>|. ]$"#).unwrap());
    static DEVICE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)^(con|prn|aux|nul|com\d|lpt\d) *(\.|$)").unwrap());
    PLAIN.is_match(name) && !DEVICE.is_match(name)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn paths_and_devices_are_no_names() {
        for name in ["", "con", "NUL", "Com1", "lpt9.txt", "aux.a.b", "nul .txt", ".", "..", "a.", "a ", "a/b", "a\\b", "c:", "a\nb", "what?", "a\n"] { assert!(!is_name(name), "{name}"); }
        for name in ["console", "com", "com10", "null", "a.con", "shirt", ".hidden", "Clothes - é 1.asi", "a b"] { assert!(is_name(name), "{name}"); }
    }

    #[test]
    fn a_file_is_read_up_to_its_size_and_a_link_not_at_all() {
        let dir = tempfile::tempdir().unwrap();
        let [file, inside, link] = ["a", "folder", "link"].map(|name| dir.path().join(name));
        fs::write(&file, "four").unwrap();
        fs::create_dir(&inside).unwrap();
        assert_eq!((read(&file, 4).unwrap(), read(&dir.path().join("none"), 4).unwrap()), (Some(b"four".to_vec()), None));
        assert!(read(&file, 3).is_err() && there(&inside).unwrap());
        assert!(std::process::Command::new("cmd").args(["/d", "/c", "mklink", "/J"]).args([&link, &inside]).output().unwrap().status.success());
        assert!(there(&link).unwrap_err().to_string().contains("link"));
    }
}
