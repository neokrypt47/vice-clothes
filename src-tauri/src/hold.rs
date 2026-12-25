//! Keeps a folder to one program while its files are changed.

use std::{fs::{self, File, OpenOptions}, io, os::windows::fs::OpenOptionsExt, path::Path};

use anyhow::{Context, Result, bail};

use crate::places::{EXES, FLAT_LOCK, is_nested};

/// Whether Windows refused a file because another program has it open.
fn taken(error: &io::Error) -> bool {
    error.raw_os_error() == Some(32)
}

/// The folder is this program's until the result is dropped.
///
/// Launchers that use a file for this get the same one, so neither changes something under the other. The rest know nothing
/// of it: there it is only between two of these programs, and Windows deletes the file at the end.
pub fn hold(root: &Path) -> Result<File> {
    const READ_WRITE_DELETE: u32 = 0xC001_0000;
    const GONE_WHEN_CLOSED: u32 = 0x0400_0000;
    fs::create_dir_all(root).with_context(|| format!("There is no folder {}", root.display()))?;
    let mut alone = File::options();
    alone.create(true).truncate(false).write(true).read(true).share_mode(0);
    let name = if is_nested(root) {
        alone.access_mode(READ_WRITE_DELETE).custom_flags(GONE_WHEN_CLOSED);
        ".clothes.lock"
    } else {
        FLAT_LOCK
    };
    let mine = match alone.open(root.join(name)) {
        Ok(file) => file,
        Err(error) if taken(&error) => bail!("Another program is using this folder. Close the game and its launcher first."),
        Err(error) => return Err(error).with_context(|| format!("Nothing can be written in {}", root.display())),
    };
    // A game that was started by itself has no such file, but no one can write to its program while it runs.
    if EXES.iter().any(|exe| OpenOptions::new().write(true).open(root.join(exe)).is_err_and(|error| taken(&error))) {
        bail!("The game is running. Close the game first.");
    }
    Ok(mine)
}

#[cfg(test)]
mod tests {
    use std::process::{Command, Stdio};

    use super::*;

    #[test]
    fn two_cannot_have_the_same_folder() {
        for nested in [false, true] {
            let above = tempfile::tempdir().unwrap();
            let root = above.path().join(if nested { "bin" } else { "folder" });
            fs::create_dir(&root).unwrap();
            if nested {
                fs::write(root.join("larp.exe"), "").unwrap();
                fs::write(above.path().join("lmb.toml"), "").unwrap();
            }
            let mine = hold(&root).unwrap();
            assert!(hold(&root).unwrap_err().to_string().contains("using this folder"));
            drop(mine);
            drop(hold(&root).unwrap());
            // Only the file of a launcher stays.
            assert_eq!(root.join(FLAT_LOCK).exists(), !nested);
            assert!(!root.join(".clothes.lock").exists());
        }
    }

    #[test]
    fn not_while_the_game_runs() {
        for exe in EXES {
            let folder = tempfile::tempdir().unwrap();
            let game = folder.path().join(exe);
            fs::copy(std::env::var_os("ComSpec").unwrap(), &game).unwrap();
            // It waits for a key, and ends when there can be none any more.
            let mut runs = Command::new(&game).args(["/d", "/c", "pause"]).stdin(Stdio::piped()).stdout(Stdio::null()).spawn().unwrap();
            let refused = hold(folder.path()).err().map(|error| error.to_string());
            drop(runs.stdin.take());
            runs.wait().unwrap();
            assert!(refused.unwrap().contains("Close the game"));
            let free = (0..50).any(|_| hold(folder.path()).is_ok() || { std::thread::sleep(std::time::Duration::from_millis(40)); false });
            assert!(free, "{exe}");
        }
    }
}
