//! Updates of this program itself: a newer release from its page on GitHub takes the place of the running file.
//!
//! A release has to be signed. The key for that is not on GitHub, so whoever gets into the page there still cannot
//! make an update that this program takes.

use std::{collections::BTreeMap, env, fs, io::{Read, Write}, os::windows::process::CommandExt, path::{Path, PathBuf}, process::{Command, Stdio},
    sync::LazyLock, thread::sleep, time::{Duration, Instant}};

use anyhow::{Context, Result, anyhow, bail, ensure};
use base64::{Engine, engine::general_purpose::STANDARD};
use ring::signature::{ED25519, UnparsedPublicKey};

pub const NAME: &str = "Vice Clothes";
pub const HAVE: &str = env!("CARGO_PKG_VERSION");
pub const REPO: &str = "neokrypt47/vice-clothes";
const PROGRAM: &str = "Vice Clothes.exe";
/// The other files of the package. They are renewed where all of them are, and not put among the files of a folder with anything in it.
const TEXTS: [&str; 3] = ["README.txt", "LICENSE.txt", "THIRD-PARTY-LICENSES.txt"];
/// The public half of the key.
const KEY: &str = "1y77kbBACTxOyw1n3F2kh7eFHfVsLa79FtdmtPs9l+c=";
/// Says that this start comes right after an update.
const AFTER: &str = "--updated";
const NO_WINDOW: u32 = 0x0800_0000;

/// Where to look for updates, and the public key for them. Set only while building, to try an update without GitHub. No release has it.
pub const TRIAL: Option<(&str, &str)> = match (option_env!("VICE_CLOTHES_TRIAL"), option_env!("VICE_CLOTHES_TRIAL_KEY")) {
    (Some(from), Some(key)) => Some((from, key)),
    _ => None,
};

/// Where this program is. Windows goes on naming the file it was started from, but only this says so for sure.
static HERE: LazyLock<Option<PathBuf>> = LazyLock::new(|| env::current_exe().ok());

/// The signature is for the version too, so an old release cannot be passed off as a new one.
fn check(key: &str, version: &str, sha256: &str, signature: &str) -> Result<()> {
    let bad = || anyhow!("This update is not signed with the key of {NAME}, so nothing was changed.");
    let [key, signature] = [key, signature.trim()].map(|text| STANDARD.decode(text));
    let text = format!("{NAME} {version}\n{sha256}\n");
    UnparsedPublicKey::new(&ED25519, key.map_err(|_| bad())?).verify(text.as_bytes(), &signature.map_err(|_| bad())?).map_err(|_| bad())
}

pub fn signed(version: &str, sha256: &str, signature: impl Read) -> Result<()> {
    let mut text = String::new();
    signature.take(1024).read_to_string(&mut text).context("The signature of the update cannot be read.")?;
    check(TRIAL.map_or(KEY, |(_, key)| key), version, sha256, &text)
}

/// `Vice Clothes.exe.old`: a program that runs cannot be deleted, but it can get another name.
fn aside(exe: &Path) -> PathBuf {
    let mut name = exe.file_name().unwrap_or_default().to_owned();
    name.push(".old");
    exe.with_file_name(name)
}

/// Whether a program starts on this PC and is the version it should be.
fn starts(exe: &Path, version: &str) -> Result<()> {
    let mut runs = Command::new(exe).arg("--version").stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null()).creation_flags(NO_WINDOW).spawn()
        .context("Windows did not start the new version, so nothing was changed.")?;
    let end = Instant::now() + Duration::from_secs(30);
    while runs.try_wait()?.is_none() {
        if Instant::now() > end {
            runs.kill().ok();
            bail!("The new version does not start here, so nothing was changed.");
        }
        sleep(Duration::from_millis(30));
    }
    let mut said = String::new();
    runs.stdout.take().context("No answer")?.take(1024).read_to_string(&mut said)?;
    ensure!(said.trim() == format!("{NAME} {version}"), "The update is not {NAME} {version}, so nothing was changed.");
    Ok(())
}

/// Puts the files of a release where this program is.
fn replace(exe: &Path, version: &str, mut files: BTreeMap<String, Vec<u8>>) -> Result<()> {
    let dir = exe.parent().context("This program is in no folder")?;
    let new = files.remove(PROGRAM).context("The package is incomplete.")?;
    let closed = |_| anyhow!("{NAME} cannot write in its own folder. Move it to another folder, then update.");
    let mut file = tempfile::Builder::new().prefix("Vice Clothes ").suffix(".exe").tempfile_in(dir).map_err(closed)?;
    file.write_all(&new)?;
    file.as_file().sync_all()?;
    // It cannot be started while it is open here.
    let file = file.into_temp_path();
    starts(&file, version)?;
    let old = aside(exe);
    if old.exists() {
        fs::remove_file(&old).with_context(|| format!("This file is in the way: {}", old.display()))?;
    }
    fs::rename(exe, &old).map_err(closed)?;
    if let Err(error) = file.persist(exe) {
        fs::rename(&old, exe)?;
        return Err(closed(error.error));
    }
    if TEXTS.iter().all(|name| dir.join(name).is_file()) {
        for name in TEXTS {
            // The program is the new one by now. A text that someone has open stays the old one.
            if let Some(text) = files.get(name) { fs::write(dir.join(name), text).ok(); }
        }
    }
    Ok(())
}

pub fn install(version: &str, files: BTreeMap<String, Vec<u8>>) -> Result<()> {
    replace(HERE.as_deref().context("Windows does not say where this program is")?, version, files)
}

/// Starts the new version. It waits until this one has ended.
pub fn start_new() -> Result<()> {
    let exe = HERE.as_deref().context("Windows does not say where this program is")?;
    Command::new(exe).arg(AFTER).spawn().map(drop).context("The update is there. Start the program again.")
}

/// The first thing at each start. False: there was only a question, and it is answered.
pub fn begin() -> bool {
    let asked = env::args().nth(1);
    if asked.as_deref() == Some("--version") {
        println!("{NAME} {HAVE}");
        return false;
    }
    let Some(old) = HERE.as_deref().map(aside) else { return true };
    let end = Instant::now() + Duration::from_secs(if asked.as_deref() == Some(AFTER) { 15 } else { 0 });
    // It can be deleted as soon as it does not run any more.
    while old.is_file() && fs::remove_file(&old).is_err() && Instant::now() < end {
        sleep(Duration::from_millis(50));
    }
    true
}

#[cfg(test)]
mod tests {
    use ring::{rand::SystemRandom, signature::{Ed25519KeyPair, KeyPair}};

    use super::*;

    #[test]
    fn only_the_key_can_sign_and_only_for_this_version_and_file() {
        let pair = || Ed25519KeyPair::from_pkcs8(Ed25519KeyPair::generate_pkcs8(&SystemRandom::new()).unwrap().as_ref()).unwrap();
        let (mine, other) = (pair(), pair());
        let key = STANDARD.encode(mine.public_key().as_ref());
        let sign = |pair: &Ed25519KeyPair, text: &str| STANDARD.encode(pair.sign(text.as_bytes()).as_ref());
        let (one, two) = ("1".repeat(64), "2".repeat(64));
        let text = format!("Vice Clothes 1.4.0\n{one}\n");
        let good = sign(&mine, &text) + "\n";
        check(&key, "1.4.0", &one, &good).unwrap();
        assert!(check(&key, "1.5.0", &one, &good).is_err(), "an old release as a new one");
        assert!(check(&key, "1.4.0", &two, &good).is_err(), "another file");
        assert!(check(&key, "1.4.0", &one, &sign(&other, &text)).is_err(), "another key");
        assert!(check(KEY, "1.4.0", &one, &good).is_err());
        for bad in ["", "?", "AAAA"] { assert!(check(&key, "1.4.0", &one, bad).is_err()) }
        assert_eq!(STANDARD.decode(KEY).unwrap().len(), 32);
        assert!(TRIAL.is_none());
    }

    #[test]
    fn what_does_not_start_or_is_another_version_changes_nothing() {
        let dir = tempfile::tempdir().unwrap();
        let exe = dir.path().join("My clothes.exe");
        fs::write(&exe, "the old one").unwrap();
        let there = || fs::read_dir(dir.path()).unwrap().count();
        assert!(replace(&exe, "9.0.0", BTreeMap::new()).is_err());
        let files = |program: Vec<u8>| BTreeMap::from([(PROGRAM.to_owned(), program)]);
        assert!(replace(&exe, "9.0.0", files(b"MZ no program".to_vec())).unwrap_err().to_string().contains("did not start"));
        // It starts, and says something else.
        let hostname = Path::new(&env::var_os("SystemRoot").unwrap()).join("System32/hostname.exe");
        assert!(replace(&exe, "9.0.0", files(fs::read(hostname).unwrap())).unwrap_err().to_string().contains("is not Vice Clothes 9.0.0"));
        assert_eq!((fs::read_to_string(&exe).unwrap().as_str(), there()), ("the old one", 1));
    }
}
