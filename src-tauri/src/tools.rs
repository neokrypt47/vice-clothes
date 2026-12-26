//! Installs and updates what the pieces need, from where it is published: VISE in the folder of the runner,
//! and ViceRPF in this program's own folder. The program itself is one of them, see `own.rs`.
//!
//! Only the newest release of these pages on GitHub is taken, and only if it has the checksum GitHub
//! gives for it. Every change of a tool can be taken back as long as nothing else changed the files since.

use std::{
    collections::BTreeMap, fs, io::{Cursor, Read, Write}, path::Path, sync::{LazyLock, Mutex, OnceLock},
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use anyhow::{Context, Result, anyhow, bail, ensure};
use reqwest::{StatusCode, blocking::{Client, Response}, redirect::Policy};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};
use tauri::{AppHandle, Emitter, State};

use crate::{Answer, Changes, aside, bench, catalog, clothes::{self, commit, sha}, data, files::{is_name, read}, hold::hold, own, places::{EXES, Folder, is_nested}};

type Files = BTreeMap<String, Vec<u8>>;

const LIMIT: u64 = 256 * 1024 * 1024;
const LMB_RECORD: &str = "vise-install-state.json";
const VISE_RECORD: &str = ".vise-install-manifest.json";
const SCHEMA: &str = "vise.installer_manifest.v1";
const PROXY: &str = "xinput1_4.dll";
const LOADER: &str = "mods/ViseLoader.dll";
/// Built from starter/ViseLoader.c. It starts VISE in a flat folder, where xinput1_4.dll usually is ViceHook's.
const LOADER_DLL: &[u8] = include_bytes!("../../starter/ViseLoader.dll.bin");
pub const VICERPF: &str = "vicerpf.exe";

#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Id { App, Vise, Vicerpf }

impl Id {
    const ALL: [Id; 3] = [Id::App, Id::Vise, Id::Vicerpf];
    fn name(self) -> &'static str {
        match self { Id::App => own::NAME, Id::Vise => "VISE", Id::Vicerpf => "ViceRPF" }
    }
    fn repo(self) -> &'static str {
        match self { Id::App => own::REPO, Id::Vise => "letilav0/VISE", Id::Vicerpf => "0x000NULL/vicerpf" }
    }
    /// The package, without ".zip". That of a tool has a folder of this name in it.
    fn package(self, version: &str) -> String {
        match self {
            Id::App => format!("Vice-Clothes-{version}-windows-x64"),
            Id::Vise => format!("VISE-Runner-Bundle-{version}-windows-x64"),
            Id::Vicerpf => format!("vicerpf-v{version}-windows-x64"),
        }
    }
}

// ---- GitHub ----

#[derive(Clone, Debug)]
struct Release { tag: String, version: String, sha256: String, size: u64 }

#[derive(Deserialize)]
struct Published { tag_name: String, assets: Vec<Asset> }

#[derive(Deserialize)]
struct Asset { name: String, size: u64, digest: Option<String> }

/// What GitHub said last. It does not answer more than 60 questions an hour.
static LATEST: LazyLock<Mutex<BTreeMap<&'static str, Release>>> = LazyLock::new(Mutex::default);

fn numbers(version: &str) -> Option<Vec<u32>> {
    let parts: Vec<u32> = version.split('.').map(|n| n.parse().ok()).collect::<Option<_>>()?;
    (2..=4).contains(&parts.len()).then_some(parts)
}

fn newer(version: &str, than: Option<&str>) -> bool {
    // A version of its own kind, or none: the published one is the one to have.
    than.and_then(numbers).is_none_or(|than| numbers(version).is_some_and(|v| v > than))
}

const OFFLINE: &str = "GitHub cannot be reached. Check your internet connection.";

fn client() -> Result<Client> {
    Ok(Client::builder().https_only(own::TRIAL.is_none()).referer(false).connect_timeout(Duration::from_secs(10)).timeout(Duration::from_secs(600))
        .user_agent(concat!("Vice-Clothes/", env!("CARGO_PKG_VERSION")))
        .redirect(Policy::custom(|to| {
            let known = to.url().host_str().is_some_and(|host| ["github.com", "api.github.com"].contains(&host) || host.ends_with(".githubusercontent.com"));
            if known && to.previous().len() < 5 { to.follow() } else { to.stop() }
        })).build()?)
}

fn get(url: &str) -> Result<Response> {
    let trial = own::TRIAL.filter(|_| url.contains(own::REPO)).map(|(from, _)| format!("{from}{}", &url[url.find(own::REPO).unwrap_or(0)..]));
    let answer = client()?.get(trial.as_deref().unwrap_or(url)).send().map_err(|e| anyhow!(if e.is_timeout() { "GitHub did not answer in time. Try again." }
        else { OFFLINE }))?;
    match answer.status() {
        StatusCode::OK => Ok(answer),
        StatusCode::FORBIDDEN | StatusCode::TOO_MANY_REQUESTS => bail!("GitHub was asked too often from this connection. Try again in an hour."),
        other => bail!("GitHub answered with error {}.", other.as_u16()),
    }
}

fn select(id: Id, published: &Published) -> Result<Release> {
    let version = published.tag_name.strip_prefix('v').unwrap_or(&published.tag_name).to_owned();
    ensure!(numbers(&version).is_some(), "The newest release of {} has an unexpected version.", id.name());
    let file = format!("{}.zip", id.package(&version));
    let asset = published.assets.iter().find(|a| a.name == file).with_context(|| format!("{} {version} has no package for Windows yet.", id.name()))?;
    let sha256 = asset.digest.as_deref().and_then(|d| d.strip_prefix("sha256:")).filter(|d| d.len() == 64 && d.bytes().all(|b| b.is_ascii_hexdigit()))
        .with_context(|| format!("GitHub gives no checksum for {} {version}.", id.name()))?.to_ascii_lowercase();
    ensure!((1..=LIMIT).contains(&asset.size), "The package of {} {version} has an unexpected size.", id.name());
    Ok(Release { tag: published.tag_name.clone(), version, sha256, size: asset.size })
}

fn latest(id: Id) -> Result<Release> {
    let mut text = vec![];
    get(&format!("https://api.github.com/repos/{}/releases/latest", id.repo()))?.take(8 * 1024 * 1024).read_to_end(&mut text)?;
    let release = select(id, &serde_json::from_slice(&text).context("GitHub gave an unexpected answer.")?)?;
    LATEST.lock().unwrap().insert(id.name(), release.clone());
    Ok(release)
}

fn address(id: Id, release: &Release) -> String {
    format!("https://github.com/{}/releases/download/{}/{}.zip", id.repo(), release.tag, id.package(&release.version))
}

fn download(id: Id, release: &Release, step: &dyn Fn(u64)) -> Result<Vec<u8>> {
    let url = address(id, release);
    let mut answer = get(&url)?;
    let (mut bytes, mut part, mut shown) = (Vec::with_capacity(release.size as usize), vec![0; 256 * 1024], 101);
    loop {
        let n = answer.read(&mut part).map_err(|_| anyhow!("The download stopped. Try again."))?;
        if n == 0 { break }
        bytes.extend_from_slice(&part[..n]);
        ensure!(bytes.len() as u64 <= release.size, "The download is larger than GitHub says. Nothing was changed.");
        let percent = bytes.len() as u64 * 100 / release.size;
        if percent != shown {
            shown = percent;
            step(percent);
        }
    }
    ensure!(sha(&bytes) == release.sha256, "The download is not the file GitHub has. Nothing was changed. Try again.");
    Ok(bytes)
}

/// The newest package that someone put in this folder, for a PC without internet: its version, and where it is.
fn beside(dir: &Path, id: Id, than: Option<&str>) -> Option<(String, std::path::PathBuf)> {
    let name = format!("{}.zip", id.package("?"));
    let (start, end) = name.split_once('?')?;
    fs::read_dir(dir).ok()?.flatten().filter_map(|e| {
        let version = e.file_name().to_str()?.strip_prefix(start)?.strip_suffix(end)?.to_owned();
        (e.path().is_file() && numbers(&version).is_some() && newer(&version, than)).then(|| (numbers(&version), version, e.path()))
    }).max().map(|(_, version, path)| (version, path))
}

/// The newest package from GitHub, else one beside this program that is newer than what is there.
fn package(id: Id, have: Option<&str>, share: u64) -> Result<(String, Files)> {
    let name = id.name();
    show(&format!("Checking for {name}…"), None, None);
    let online = || {
        let release = latest(id)?;
        let text = format!("Downloading {name} {}…", release.version);
        let bytes = download(id, &release, &|percent| show(&text, Some(percent * share / 100), None))?;
        Ok((release.version, bytes))
    };
    let (version, bytes) = online().or_else(|error: anyhow::Error| {
        let here = std::env::current_exe().ok().and_then(|exe| beside(exe.parent()?, id, have));
        let Some((version, path)) = here else {
            let offline = error.to_string() == OFFLINE;
            return Err(if offline { anyhow!("{error} Without internet, put {}.zip beside this program and start it again.", id.package("…")) } else { error });
        };
        ensure!(fs::metadata(&path)?.len() <= LIMIT, "This file is too large: {}", path.display());
        show(&format!("Reading {name} {version}…"), Some(share), None);
        Ok((version, fs::read(path)?))
    })?;
    let files = unpack(&bytes, &id.package(&version))?;
    Ok((version, files))
}

/// The files of a package by their paths in its folder.
fn unpack(package: &[u8], folder: &str) -> Result<Files> {
    let mut zip = zip::ZipArchive::new(Cursor::new(package)).context("The package cannot be read.")?;
    ensure!(zip.len() <= 5000, "The package has too many files.");
    let (mut files, mut total) = (Files::new(), 0);
    for i in 0..zip.len() {
        let entry = zip.by_index(i)?;
        if entry.is_dir() { continue }
        let name = entry.name().replace('\\', "/");
        let path = name.strip_prefix(folder).and_then(|rest| rest.strip_prefix('/')).with_context(|| format!("Unexpected file in the package: {name}"))?.to_owned();
        ensure!(path.split('/').all(is_name), "Unexpected file in the package: {name}");
        let mut bytes = vec![];
        entry.take(LIMIT + 1).read_to_end(&mut bytes)?;
        total += bytes.len() as u64;
        ensure!(total <= LIMIT, "The package is too large.");
        if [".dll", ".asi", ".exe"].iter().any(|end| path.to_ascii_lowercase().ends_with(end)) {
            ensure!(x64(&bytes), "{path} in the package is not a program for this PC.");
        }
        ensure!(files.insert(path, bytes).is_none(), "The package has a file twice: {name}");
    }
    Ok(files)
}

fn x64(bytes: &[u8]) -> bool {
    let at = bytes.get(60..64).map_or(usize::MAX, |b| u32::from_le_bytes(b.try_into().unwrap()) as usize);
    bytes.starts_with(b"MZ") && at < bytes.len() && bytes[at..].starts_with(b"PE\0\0\x64\x86")
}

// ---- VISE ----

fn vise_version(root: &Path) -> Option<String> {
    let bundle: Value = serde_json::from_slice(&fs::read(root.join("vise-bundle.json")).ok()?).ok()?;
    bundle["version"].as_str().map(str::to_owned)
}

/// Where a file of the package is, or was put when someone switched it off.
fn placed(root: &Path, path: &str) -> Option<String> {
    let mut spots = vec![path.to_owned(), format!("{path}.off"), format!("{path}.disabled")];
    if let Some(plugin) = path.strip_prefix("plugins/").filter(|p| p.ends_with(".asi")) {
        let plugin = plugin.strip_prefix(".disabled/").unwrap_or(plugin);
        spots.extend([format!("plugins/{plugin}"), format!("plugins/.disabled/{plugin}")]);
    }
    spots.into_iter().find(|spot| root.join(spot).is_file())
}

/// Whether this is VISE's own xinput1_4.dll. ViceHook and others have files of the same name.
fn starts_vise(bytes: &[u8]) -> bool {
    let has = |what: &[u8]| bytes.windows(what.len()).any(|w| w == what);
    let flag: Vec<u8> = "VISE_XINPUT_NO_BOOTSTRAP".encode_utf16().flat_map(u16::to_le_bytes).collect();
    has(b"vise_core_bootstrap\0") && has(&flag)
}

/// The checksums of VISE's files as they were installed, by their paths in small letters.
fn recorded(root: &Path, lmb: bool) -> Result<(Map<String, Value>, BTreeMap<String, String>)> {
    let (file, key) = if lmb { (LMB_RECORD, "files") } else { (VISE_RECORD, "file_hashes") };
    let Some(bytes) = read(&root.join(file), 4 * 1024 * 1024)? else { return Ok(Default::default()) };
    let record: Map<String, Value> = serde_json::from_slice(&bytes).with_context(|| format!("Reading {file}"))?;
    ensure!(lmb || record.get("schema").is_some_and(|s| s == SCHEMA), "Unexpected format of {file}");
    let hashes = record.get(key).and_then(Value::as_object).into_iter().flatten()
        .filter_map(|(path, hash)| Some((path.to_ascii_lowercase(), hash.as_str()?.to_ascii_lowercase()))).collect();
    Ok((record, hashes))
}

/// What VISE itself needs. The rest are examples, manuals and tools.
fn needed(path: &str) -> bool {
    let plugin = path.strip_prefix("plugins/").is_some_and(|p| !p.contains('/') && p.ends_with(".asi"));
    plugin || matches!(path, "vise_core.dll" | "vise-bundle.json" | "vise.ini")
        || ["plugins/locales/", "profiles/", "scripts/lib/"].iter().any(|start| path.starts_with(start))
}

/// Files that people change: settings, translations and scripts.
fn personal(path: &str) -> bool {
    path.ends_with(".ini") || path.ends_with(".luau") || path.starts_with("plugins/locales/") || path.starts_with("mods/")
}

/// The files to write for this version of VISE.
///
/// With LarpMoreBetter it is the whole package, as its launcher does it. In a flat folder it is what VISE needs, and
/// what is there already from an earlier package.
fn plan(root: &Path, package: Files, version: &str, now: SystemTime) -> Result<Files> {
    let lmb = is_nested(root);
    let bundle: Value = serde_json::from_slice(package.get("vise-bundle.json").context("The package is incomplete.")?)?;
    ensure!(bundle["version"] == version && package.contains_key("vise_core.dll") && package.contains_key(PROXY)
        && ["vise-textures.asi", "vise-vfs.asi"].iter().all(|p| package.contains_key(&format!("plugins/{p}"))), "The package is incomplete.");
    let (mut record, before) = recorded(root, lmb)?;
    let own = match placed(root, PROXY) {
        Some(at) => starts_vise(&read(&root.join(at), 64 * 1024 * 1024)?.unwrap_or_default()),
        None => lmb,
    };
    ensure!(own || !lmb, "Another mod has its own xinput1_4.dll here. Both cannot start the game, so nothing was changed.");
    let mut hashes = before.clone();
    let mut names: BTreeMap<String, String> = BTreeMap::new();
    let mut new = Files::new();
    for (path, bytes) in package {
        let low = path.to_ascii_lowercase();
        if !own && matches!(low.as_str(), PROXY | "vicehook.dll" | "vicehook.ini") { continue }
        let at = placed(root, &path);
        let current = match &at {
            Some(at) => Some(sha(&read(&root.join(at), 64 * 1024 * 1024)?.unwrap_or_default())),
            None => None,
        };
        let was = before.get(&low);
        if !lmb && !needed(&path) && !(own && matches!(low.as_str(), PROXY | "vicehook.dll")) && (current.is_none() || current.as_ref() != was) {
            continue;
        }
        let fresh = sha(&bytes);
        names.insert(low.clone(), path.clone());
        if current.is_some() && (low == "vise.ini" || (personal(&path) && was.is_some() && current.as_ref() != was)) {
            hashes.entry(low).or_insert(fresh);
            continue;
        }
        hashes.insert(low, fresh.clone());
        if current.as_ref() != Some(&fresh) {
            // LarpMoreBetter has its own mouse and keyboard, and switches VISE's off.
            let first = if lmb && path == "plugins/vise-mnk.asi" { "plugins/.disabled/vise-mnk.asi".to_owned() } else { path };
            new.insert(at.unwrap_or(first), bytes);
        }
    }
    if own && !root.join("ViceHook.ini").is_file() {
        // VISE's installer writes this too, because the key would otherwise also open the menu.
        new.insert("ViceHook.ini".into(), b"[keys]\r\nreload_key=145\r\n".to_vec());
    }
    if !own && placed(root, LOADER).is_none() {
        new.insert(LOADER.into(), LOADER_DLL.to_vec());
    }
    // The paths as this record has them, else as the package does.
    let key = if lmb { "files" } else { "file_hashes" };
    if let Some(Value::Object(old)) = record.get(key) {
        names.extend(old.keys().map(|path| (path.to_ascii_lowercase(), path.clone())));
    }
    let files: Map<String, Value> = hashes.into_iter().map(|(low, hash)| (names.get(&low).cloned().unwrap_or(low), json!(hash))).collect();
    if new.is_empty() {
        return Ok(new);
    }
    let seconds = now.duration_since(UNIX_EPOCH).unwrap_or_default().as_secs();
    if lmb {
        record.insert("version".into(), json!(version));
        record.insert("installed_utc".into(), match record.get("installed_utc") { Some(Value::String(_)) => json!(seconds.to_string()), _ => json!(seconds) });
    } else {
        record.entry("schema").or_insert(json!(SCHEMA));
        record.entry("trainer_menu").or_insert(json!("vise"));
        record.entry("runner_exes").or_insert(json!([EXES[0]]));
        record.insert("installed_at_utc".into(), json!(utc(seconds)));
        record.insert("bundle_name".into(), json!(Id::Vise.package(version)));
        record.insert("installed_files".into(), files.keys().map(|path| json!(path)).collect());
    }
    record.insert(key.into(), Value::Object(files));
    new.insert(if lmb { LMB_RECORD } else { VISE_RECORD }.into(), serde_json::to_vec_pretty(&record)?);
    Ok(new)
}

/// `2026-12-23T11:16:23Z`
fn utc(seconds: u64) -> String {
    let (days, rest) = (seconds / 86_400, seconds % 86_400);
    // Years that start in March have the leap day at their end.
    let shifted = days + 719_468;
    let (era, day) = (shifted / 146_097, shifted % 146_097);
    let year = (day - day / 1460 + day / 36_524 - day / 146_096) / 365;
    let day = day - (365 * year + year / 4 - year / 100);
    let month = (5 * day + 2) / 153;
    let (day, month) = (day - (153 * month + 2) / 5 + 1, if month < 10 { month + 3 } else { month - 9 });
    let year = year + era * 400 + u64::from(month <= 2);
    format!("{year:04}-{month:02}-{day:02}T{:02}:{:02}:{:02}Z", rest / 3600, rest / 60 % 60, rest % 60)
}

// ---- changes, and the way back ----

#[derive(Serialize, Deserialize)]
struct Before {
    root: String,
    /// The version before. None: it was not there.
    version: Option<String>,
    /// Path, checksum after the change, and whether the file was there before.
    files: Vec<(String, String, bool)>,
}

fn before_file(data: &Path, id: Id, root: &Path) -> std::path::PathBuf {
    let place = sha(root.to_string_lossy().replace('/', "\\").to_lowercase().as_bytes());
    data.join("before").join(format!("{}-{}.zip", id.name().to_lowercase(), &place[..12]))
}

/// Puts the files in place, or none of them, and keeps those that were there.
fn change(data: &Path, id: Id, root: &Path, version: Option<String>, new: Files) -> Result<()> {
    let mut before = Before { root: root.to_string_lossy().into_owned(), version, files: vec![] };
    let mut zip = zip::ZipWriter::new(Cursor::new(vec![]));
    let options = zip::write::SimpleFileOptions::default();
    for (path, bytes) in &new {
        let old = read(&root.join(path), LIMIT)?;
        before.files.push((path.clone(), sha(bytes), old.is_some()));
        if let Some(old) = old {
            zip.start_file(format!("files/{path}"), options)?;
            zip.write_all(&old)?;
        }
    }
    zip.start_file("before.json", options)?;
    zip.write_all(&serde_json::to_vec(&before)?)?;
    let kept = zip.finish()?.into_inner();
    let place = before_file(data, id, root);
    let dir = place.parent().context("Missing folder")?;
    fs::create_dir_all(dir)?;
    let mut file = tempfile::NamedTempFile::new_in(dir)?;
    file.write_all(&kept)?;
    file.as_file().sync_all()?;
    commit(root, new, vec![])?;
    file.persist(place)?;
    Ok(())
}

type Kept = zip::ZipArchive<fs::File>;

/// What the last change replaced, if everything is still as that change left it.
fn before(data: &Path, id: Id, root: &Path) -> Option<(Before, Kept)> {
    let mut zip = zip::ZipArchive::new(fs::File::open(before_file(data, id, root)).ok()?).ok()?;
    let mut before: Before = serde_json::from_reader(zip.by_name("before.json").ok()?).ok()?;
    let same = |path: &str, hash: &str| fs::read(root.join(path)).is_ok_and(|bytes| sha(&bytes) == hash);
    before.files.iter().all(|(path, hash, _)| same(path, hash) || personal(path)).then_some(())?;
    // Settings someone changed since stay as they are.
    before.files.retain(|(path, hash, _)| same(path, hash));
    Some((before, zip))
}

fn back(data: &Path, id: Id, root: &Path) -> Result<()> {
    let (before, mut zip) = before(data, id, root).with_context(|| format!("{} was changed again since then, so it stays as it is.", id.name()))?;
    let (mut old, mut gone) = (Files::new(), vec![]);
    for (path, _, there) in before.files {
        if there {
            let mut bytes = vec![];
            zip.by_name(&format!("files/{path}"))?.read_to_end(&mut bytes)?;
            old.insert(path, bytes);
        } else {
            gone.push(path);
        }
    }
    drop(zip);
    commit(root, old, gone)?;
    let _ = fs::remove_file(before_file(data, id, root));
    Ok(())
}

// ---- the page ----

#[derive(Serialize)]
pub struct Tool {
    id: Id,
    name: &'static str,
    page: String,
    /// Empty: it is there, but does not say its version.
    have: Option<String>,
    latest: Option<String>,
    /// What the button does, if there is something to do.
    action: Option<&'static str>,
    /// The pieces do not work without this.
    needed: bool,
    /// Whether the last change can be taken back, and to which version (empty: to none).
    back: Option<String>,
}

fn vicerpf_version(tools: &Path) -> Option<String> {
    use std::os::windows::process::CommandExt;
    let exe = tools.join(VICERPF);
    exe.is_file().then(|| {
        let out = std::process::Command::new(exe).arg("--version").creation_flags(0x0800_0000).output();
        out.ok().and_then(|o| Some(String::from_utf8_lossy(&o.stdout).split_whitespace().nth(1)?.to_owned())).unwrap_or_default()
    })
}

fn tool(data: &Path, id: Id, root: &Path) -> Tool {
    let (have, broken) = match id {
        Id::Vise => {
            let missing = ["plugins/vise-textures.asi", "plugins/vise-vfs.asi"].iter().any(|p| placed(root, p).is_none());
            (root.join("vise_core.dll").is_file().then(|| vise_version(root).unwrap_or_default()), missing)
        }
        Id::Vicerpf => (vicerpf_version(root), false),
        Id::App => (Some(own::HAVE.to_owned()), false),
    };
    let latest = LATEST.lock().unwrap().get(id.name()).map(|r| r.version.clone());
    let old = id == Id::Vise && clothes::old_vise(root).is_some();
    let action = if have.is_none() { Some("Install") }
        else if latest.as_deref().is_some_and(|l| newer(l, have.as_deref())) || (old && latest.is_none()) { Some("Update") }
        else if broken { Some("Repair") } else { None };
    Tool {
        id, name: id.name(), page: format!("github.com/{}", id.repo()),
        needed: have.is_none() || old || broken, have, latest, action,
        back: before(data, id, root).map(|(b, _)| b.version.unwrap_or_default()),
    }
}

/// The folder a tool is in. None: the pieces are only in this program, which needs no VISE.
fn home(data: &Path, id: Id, config: &Folder) -> Option<std::path::PathBuf> {
    match id {
        Id::Vise => (!config.root.as_os_str().is_empty()).then(|| config.root.clone()),
        Id::Vicerpf => Some(data.join("tools")),
        Id::App => Some(data.to_owned()),
    }
}

#[derive(Serialize)]
pub struct Tools {
    tools: Vec<Tool>,
    /// Why GitHub could not be asked.
    failure: Option<String>,
}

fn state(config: &Folder, failure: Option<String>) -> Result<Tools> {
    let data = data()?;
    let tools = Id::ALL.into_iter().filter_map(|id| Some(tool(&data, id, &home(&data, id, config)?))).collect();
    Ok(Tools { tools, failure })
}

/// What is there. `look`: also asks GitHub for the newest versions.
#[tauri::command]
pub async fn tools(config: Folder, look: bool) -> Answer<Tools> {
    aside(move || {
        let failure = look.then(|| std::thread::scope(|s| {
            let asked: Vec<_> = Id::ALL.map(|id| s.spawn(move || latest(id))).into_iter().collect();
            asked.into_iter().filter_map(|a| a.join().ok()?.err()).map(|e| format!("{e:#}")).next()
        })).flatten();
        state(&config, failure)
    }).await
}

static WINDOW: OnceLock<AppHandle> = OnceLock::new();

/// The page shows how far a change is.
pub fn connect(app: &AppHandle) {
    let _ = WINDOW.set(app.clone());
}

/// `percent` None: nobody knows how long this takes. `until`: how far it can get before the next step.
pub fn show(text: &str, percent: Option<u64>, until: Option<u64>) {
    if let Some(app) = WINDOW.get() {
        let _ = app.emit("step", json!({"text": text, "percent": percent, "until": until}));
    }
}

/// Reads the game's clothes, if this was not done yet for this game. `from`, `to`: its share of the whole change.
fn read_game(place: &clothes::Place, program: &Path, from: u64, to: u64) -> Result<bool> {
    if catalog::current(&place.tools, &place.game) { return Ok(false) }
    catalog::make(&place.tools, program, &place.game, &place.exe, &|step| {
        let part = |p: u64| from + p * (to - from) / 100;
        show(&step.text, step.percent.map(part), step.percent.map(|p| part((p + 5).min(100))));
    }).context("The game’s clothes could not be read")?;
    Ok(true)
}

/// Makes what the pieces are built from, if it is missing or the game is another one now. True: there is a new catalog.
/// The first time it gets ViceRPF for this, too.
#[tauri::command]
pub async fn prepare(changes: State<'_, Changes>, config: Folder) -> Answer<bool> {
    changes.make(move || {
        let place = bench::place(&config)?;
        let program = place.tools.join(VICERPF);
        if !place.exe.is_file() { return Ok(false) }
        if !program.is_file() {
            update(&data()?, Id::Vicerpf, &config).context("ViceRPF could not be installed")?;
            return Ok(true);
        }
        read_game(&place, &program, 0, 100)
    }).await
}

/// `from`: how much of the change was the download.
fn use_vicerpf(data: &Path, place: &clothes::Place, exe: Vec<u8>, version: &str, from: u64) -> Result<()> {
    // The first one also makes what it is tried out with.
    let work = tempfile::Builder::new().prefix("clothing-").tempdir()?;
    fs::write(work.path().join(VICERPF), &exe)?;
    let from = if read_game(place, &work.path().join(VICERPF), from, 80)? { 80 } else { from };
    let text = format!("Testing ViceRPF {version}…");
    show(&text, Some(from), None);
    clothes::try_out(place, &exe, &|step| {
        let part = |p: u64| from + p * (100 - from) / 100;
        show(&format!("{text} {}", step.text), Some(part(step.percent)), Some(part(step.until)));
    }).with_context(|| format!("ViceRPF {version} does not work with this program yet, so nothing was changed"))?;
    change(data, Id::Vicerpf, &place.tools, vicerpf_version(&place.tools), Files::from([(VICERPF.to_owned(), exe)]))
}

/// A new version of this program. It is there at the next start.
fn update_app() -> Result<()> {
    let id = Id::App;
    show(&format!("Checking for {}…", id.name()), None, None);
    let release = latest(id)?;
    let version = &release.version;
    ensure!(newer(version, Some(own::HAVE)), "{} {} is the newest version.", id.name(), own::HAVE);
    let signature = get(&format!("{}.sig", address(id, &release))).with_context(|| format!("There is no signature for version {version}, so nothing was changed"))?;
    own::signed(version, &release.sha256, signature)?;
    let bytes = download(id, &release, &|percent| show(&format!("Downloading {version}…"), Some(percent * 90 / 100), None))?;
    show(&format!("Installing {version}…"), Some(90), Some(99));
    own::install(version, unpack(&bytes, id.name())?)
}

fn update(data: &Path, id: Id, config: &Folder) -> Result<()> {
    if id == Id::App { return update_app() }
    let root = home(data, id, config).context("Choose a folder with a game first.")?;
    let place = bench::place(config)?;
    ensure!(root.is_dir(), "This folder is not there: {}", root.display());
    if id == Id::Vicerpf {
        ensure!(place.exe.is_file(), "Choose the game’s folder first. ViceRPF is tested with it.");
    } else {
        drop(hold(&root)?); // Before the download, not after it.
    }
    let share = if id == Id::Vise { 90 } else { 30 };
    let have = if id == Id::Vise { vise_version(&root) } else { vicerpf_version(&place.tools) };
    let (version, mut package) = package(id, have.as_deref(), share)?;
    match id {
        Id::Vise => {
            show(&format!("Installing VISE {version}…"), Some(share), Some(99));
            let _lock = hold(&root)?;
            let new = plan(&root, package, &version, SystemTime::now())?;
            if new.is_empty() { return Ok(()) }
            let had = root.join("vise_core.dll").is_file().then(|| vise_version(&root).unwrap_or_default());
            change(data, id, &root, had, new)
        }
        Id::Vicerpf => {
            let exe = package.remove(VICERPF).context("The package is incomplete.")?;
            use_vicerpf(data, &place, exe, &version, share)
        }
        Id::App => Ok(()),
    }
}

#[tauri::command]
pub async fn tool_update(app: AppHandle, changes: State<'_, Changes>, config: Folder, id: Id) -> Answer<Tools> {
    let now = changes.make(move || {
        update(&data()?, id, &config)?;
        if id == Id::App { own::start_new()? }
        state(&config, None)
    }).await?;
    if id == Id::App { app.exit(0) }
    Ok(now)
}

/// Takes the last change back.
#[tauri::command]
pub async fn tool_back(changes: State<'_, Changes>, config: Folder, id: Id) -> Answer<Tools> {
    changes.make(move || {
        let data = data()?;
        let root = home(&data, id, &config).context("Choose a folder with a game first.")?;
        let _lock = if id == Id::Vise { Some(hold(&root)?) } else { None };
        back(&data, id, &root)?;
        state(&config, None)
    }).await
}

#[cfg(test)]
mod tests {
    use super::*;

    const THEN: SystemTime = UNIX_EPOCH;

    fn proxy() -> Vec<u8> {
        let mut bytes = b"MZ vise_core_bootstrap\0".to_vec();
        bytes.extend("VISE_XINPUT_NO_BOOTSTRAP".encode_utf16().flat_map(u16::to_le_bytes));
        bytes
    }

    fn package(version: &str) -> Files {
        let mut files: Files = ["vise_core.dll", "ViceHook.dll", "vise.ini", "plugins/vise-textures.asi", "plugins/vise-vfs.asi", "plugins/vise-mnk.asi",
            "plugins/.disabled/vise-console.asi", "plugins/locales/de.json", "profiles/1.json", "scripts/lib/ui.luau", "scripts/examples/a.luau",
            "scripts/examples/b.luau", "README.md"].iter().map(|f| (f.to_string(), format!("{f} {version}").into_bytes())).collect();
        files.insert(PROXY.into(), [proxy(), version.as_bytes().to_vec()].concat());
        files.insert("vise-bundle.json".into(), json!({"version": version}).to_string().into_bytes());
        files
    }

    struct Test { _dir: tempfile::TempDir, data: std::path::PathBuf, root: std::path::PathBuf }

    impl Test {
        fn new(lmb: bool) -> Self {
            let dir = tempfile::tempdir().unwrap();
            let root = dir.path().join(if lmb { "bin" } else { "app" });
            fs::create_dir(&root).unwrap();
            fs::write(root.join(if lmb { "larp.exe" } else { EXES[0] }), "").unwrap();
            fs::write(dir.path().join("lmb.toml"), "").unwrap();
            Self { data: dir.path().join("data"), root, _dir: dir }
        }
        fn put(&self, path: &str, bytes: impl AsRef<[u8]>) {
            let path = self.root.join(path);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, bytes).unwrap();
        }
        fn text(&self, path: &str) -> String {
            fs::read(self.root.join(path)).map_or("missing".into(), |b| String::from_utf8_lossy(&b).into_owned())
        }
        fn install(&self, version: &str) -> Vec<String> {
            let new = plan(&self.root, package(version), version, THEN).unwrap();
            let names = new.keys().cloned().collect();
            let had = vise_version(&self.root);
            if !new.is_empty() { change(&self.data, Id::Vise, &self.root, had, new).unwrap(); }
            names
        }
        fn all(&self) -> BTreeMap<String, Vec<u8>> {
            fn walk(dir: &Path, top: &Path, out: &mut BTreeMap<String, Vec<u8>>) {
                for entry in fs::read_dir(dir).unwrap().flatten() {
                    if entry.path().is_dir() { walk(&entry.path(), top, out) }
                    else { out.insert(entry.path().strip_prefix(top).unwrap().to_string_lossy().replace('\\', "/"), fs::read(entry.path()).unwrap()); }
                }
            }
            let mut out = BTreeMap::new();
            walk(&self.root, &self.root, &mut out);
            out
        }
    }

    #[test]
    fn a_flat_folder_gets_what_vise_needs_and_its_starter() {
        let t = Test::new(false);
        let empty = t.all();
        t.install("0.9.10");
        assert_eq!(fs::read(t.root.join(LOADER)).unwrap(), LOADER_DLL);
        for there in ["vise_core.dll", "vise.ini", "plugins/vise-vfs.asi", "plugins/vise-mnk.asi", "scripts/lib/ui.luau", VISE_RECORD] {
            assert_ne!(t.text(there), "missing", "{there}");
        }
        for not in [PROXY, "ViceHook.dll", "ViceHook.ini", "README.md", "scripts/examples/a.luau", "plugins/.disabled/vise-console.asi"] {
            assert_eq!(t.text(not), "missing", "{not}");
        }
        assert!(t.install("0.9.10").is_empty());
        let now = tool(&t.data, Id::Vise, &t.root);
        assert_eq!((now.have.as_deref(), now.needed, now.back.as_deref()), (Some("0.9.10"), false, Some("")));
        back(&t.data, Id::Vise, &t.root).unwrap();
        assert_eq!(t.all(), empty);
        assert!(back(&t.data, Id::Vise, &t.root).is_err());
    }

    #[test]
    fn vicehooks_files_in_a_flat_folder_stay() {
        let t = Test::new(false);
        t.put(PROXY, "MZ of ViceHook");
        t.put("mods/ViceHook.dll", "newer");
        t.put("ViceHook.ini", "mine");
        t.put("mods/ViseLoader.dll.off", "off");
        t.put("scripts/examples/a.luau", "old a");
        t.put("scripts/examples/b.luau", "my b");
        t.put("vise_core.dll", "old");
        t.put("vise.ini", "my settings");
        t.put("plugins/locales/de.json", "my german");
        t.put(VISE_RECORD, json!({"schema": SCHEMA, "backed_up_existing_xinput": true, "file_hashes": {
            "vise_core.dll": sha(b"old"), "scripts/examples/A.luau": sha(b"old a"), "scripts/examples/b.luau": sha(b"b"),
            "plugins/locales/de.json": sha(b"german"), "ViceHook.dll": sha(b"theirs")}}).to_string());
        let old = t.all();
        t.install("0.9.10");
        assert_eq!((t.text(PROXY), t.text("mods/ViceHook.dll"), t.text("ViceHook.ini")), ("MZ of ViceHook".into(), "newer".into(), "mine".into()));
        assert_eq!((t.text(LOADER), t.text("mods/ViseLoader.dll.off")), ("missing".into(), "off".into()));
        assert_eq!((t.text("vise.ini"), t.text("plugins/locales/de.json"), t.text("scripts/examples/b.luau")), ("my settings".into(), "my german".into(), "my b".into()));
        assert_eq!((t.text("vise_core.dll"), t.text("scripts/examples/a.luau")), ("vise_core.dll 0.9.10".into(), "scripts/examples/a.luau 0.9.10".into()));
        let (record, hashes) = recorded(&t.root, false).unwrap();
        assert_eq!((record["bundle_name"].as_str(), record["backed_up_existing_xinput"].as_bool()), (Some("VISE-Runner-Bundle-0.9.10-windows-x64"), Some(true)));
        // What someone changed is still known as changed at the next update.
        assert_eq!((&hashes["plugins/locales/de.json"], &hashes["vicehook.dll"]), (&sha(b"german"), &sha(b"theirs")));
        assert!(record["file_hashes"].get("scripts/examples/A.luau").is_some());
        back(&t.data, Id::Vise, &t.root).unwrap();
        assert_eq!(t.all(), old);
    }

    #[test]
    fn larpmorebetter_gets_the_whole_package_and_stays_paused() {
        let t = Test::new(true);
        t.install("0.9.5");
        assert_eq!(t.text("plugins/vise-mnk.asi"), "missing");
        assert_ne!(t.text("plugins/.disabled/vise-mnk.asi"), "missing");
        for there in [PROXY, "ViceHook.dll", "ViceHook.ini", "README.md", "scripts/examples/b.luau", "plugins/.disabled/vise-console.asi"] {
            assert_ne!(t.text(there), "missing", "{there}");
        }
        assert_eq!(t.text(LOADER), "missing");
        assert!(clothes::old_vise(&t.root).is_some());
        fs::rename(t.root.join(PROXY), t.root.join("xinput1_4.dll.off")).unwrap();
        fs::rename(t.root.join("plugins/.disabled/vise-console.asi"), t.root.join("plugins/vise-console.asi")).unwrap();
        t.put("scripts/lib/ui.luau", "mine");
        let old = t.all();
        t.install("0.9.10");
        assert_eq!((t.text(PROXY), t.text("plugins/.disabled/vise-console.asi")), ("missing".into(), "missing".into()));
        assert!(t.text("xinput1_4.dll.off").ends_with("0.9.10") && t.text("plugins/vise-console.asi").ends_with("0.9.10"));
        assert_eq!(t.text("scripts/lib/ui.luau"), "mine");
        let (record, hashes) = recorded(&t.root, true).unwrap();
        assert_eq!((record["version"].as_str(), record["installed_utc"].as_u64()), (Some("0.9.10"), Some(0)));
        assert_eq!(hashes["plugins/vise-mnk.asi"], sha(b"plugins/vise-mnk.asi 0.9.10"));
        assert_eq!(tool(&t.data, Id::Vise, &t.root).back.as_deref(), Some("0.9.5"));
        back(&t.data, Id::Vise, &t.root).unwrap();
        assert_eq!(t.all(), old);
    }

    #[test]
    fn a_foreign_starter_with_larpmorebetter_stops_the_install() {
        let t = Test::new(true);
        t.put(PROXY, "MZ other");
        let old = t.all();
        assert!(plan(&t.root, package("0.9.10"), "0.9.10", THEN).unwrap_err().to_string().contains("Another mod"));
        assert_eq!(t.all(), old);
    }

    #[test]
    fn what_changed_since_is_not_taken_back_but_settings_stay() {
        let t = Test::new(false);
        t.install("0.9.5");
        t.put("vise.ini", "changed in the game");
        t.install("0.9.10");
        t.put("plugins/locales/de.json", "my german");
        assert!(before(&t.data, Id::Vise, &t.root).is_some());
        t.put("vise_core.dll", "other");
        assert!(back(&t.data, Id::Vise, &t.root).is_err());
        assert_eq!(t.text("vise_core.dll"), "other");
        t.put("vise_core.dll", "vise_core.dll 0.9.10");
        back(&t.data, Id::Vise, &t.root).unwrap();
        assert_eq!((t.text("vise_core.dll"), t.text("vise.ini"), t.text("plugins/locales/de.json")),
            ("vise_core.dll 0.9.5".into(), "changed in the game".into(), "my german".into()));
    }

    #[test]
    fn incomplete_or_other_packages_are_refused() {
        let t = Test::new(false);
        for file in ["vise_core.dll", PROXY, "vise-bundle.json", "plugins/vise-vfs.asi"] {
            let mut less = package("0.9.10");
            less.remove(file);
            assert!(plan(&t.root, less, "0.9.10", THEN).is_err(), "{file}");
        }
        assert!(plan(&t.root, package("0.9.9"), "0.9.10", THEN).is_err());
        let zipped = |names: &[&str]| {
            let mut zip = zip::ZipWriter::new(Cursor::new(vec![]));
            for name in names {
                zip.start_file(*name, zip::write::SimpleFileOptions::default()).unwrap();
                zip.write_all(b"x").unwrap();
            }
            zip.finish().unwrap().into_inner()
        };
        assert_eq!(unpack(&zipped(&["p/a.txt", "p/b/c.txt"]), "p").unwrap().len(), 2);
        for bad in ["a.txt", "p/../a.txt", "p/..\\a.txt", "p//a.txt", "p/C:/a.txt", "q/a.txt", "p/con", "p/a.dll", "p/a.txt."] {
            assert!(unpack(&zipped(&[bad]), "p").is_err(), "{bad}");
        }
    }

    #[test]
    fn only_a_whole_release_is_taken() {
        let release = |tag: &str, name: &str, digest: Option<&str>| Published {
            tag_name: tag.into(), assets: vec![Asset { name: name.into(), size: 5, digest: digest.map(str::to_owned) }],
        };
        let hash = format!("sha256:{}", "A".repeat(64));
        let name = "VISE-Runner-Bundle-0.9.11-windows-x64.zip";
        let good = select(Id::Vise, &release("v0.9.11", name, Some(&hash))).unwrap();
        let own = select(Id::App, &release("v1.4.0", "Vice-Clothes-1.4.0-windows-x64.zip", Some(&hash))).unwrap();
        assert_eq!(address(Id::App, &own), "https://github.com/neokrypt47/vice-clothes/releases/download/v1.4.0/Vice-Clothes-1.4.0-windows-x64.zip");
        assert_eq!((good.version.as_str(), good.sha256), ("0.9.11", "a".repeat(64)));
        assert!(select(Id::Vise, &release("v0.9.11", name, None)).is_err());
        assert!(select(Id::Vise, &release("v0.9.11", name, Some("sha256:12"))).is_err());
        assert!(select(Id::Vise, &release("v0.9.12", name, Some(&hash))).is_err());
        assert!(select(Id::Vise, &release("../../x", name, Some(&hash))).is_err());
        assert!(newer("0.9.10", Some("0.9.9")) && newer("1.0", Some("")) && newer("0.12.0", None));
        assert!(!newer("0.9.10", Some("0.9.10")) && !newer("0.9.10", Some("0.10.0")));
    }

    #[test]
    fn a_package_beside_the_program_serves_without_internet() {
        let dir = tempfile::tempdir().unwrap();
        for version in ["0.9.1", "0.13.0", "0.2.0", "new"] {
            fs::write(dir.path().join(format!("{}.zip", Id::Vicerpf.package(version))), version).unwrap();
        }
        fs::write(dir.path().join("vicerpf-v9.0.0-linux-x64.zip"), "").unwrap();
        let (version, path) = beside(dir.path(), Id::Vicerpf, None).unwrap();
        assert_eq!((version.as_str(), fs::read_to_string(path).unwrap().as_str()), ("0.13.0", "0.13.0"));
        assert!(beside(dir.path(), Id::Vicerpf, Some("0.13.0")).is_none() && beside(dir.path(), Id::Vise, None).is_none());
    }

    #[test]
    fn times_are_written_like_vise_writes_them() {
        assert_eq!((utc(951_782_400), utc(1_798_024_583)), ("2000-02-29T00:00:00Z".into(), "2026-12-23T11:16:23Z".into()));
    }

    /// The first install as after a download: CLOTHES_TOOLS=<folder with vicerpf.exe> CLOTHES_GAME=<the game>
    #[test]
    #[ignore = "needs the game and ViceRPF"]
    fn real_install() {
        let var = |n: &str| std::path::PathBuf::from(std::env::var(n).unwrap());
        let (data, game) = (tempfile::tempdir().unwrap(), var("CLOTHES_GAME"));
        let tools = data.path().join("tools");
        fs::create_dir_all(&tools).unwrap();
        let place = clothes::Place { root: data.path().to_owned(), exe: crate::places::game_exe(&game).unwrap(), stores: crate::game::textures(&game).unwrap(), game, tools: tools.clone(), shelf: true, library: false, prepare: false, vise: "" };
        let exe = fs::read(var("CLOTHES_TOOLS").join(VICERPF)).unwrap();
        use_vicerpf(data.path(), &place, exe.clone(), "1", 30).unwrap();
        assert!(catalog::current(&tools, &place.game) && fs::read(tools.join(VICERPF)).unwrap() == exe);
        assert!(!read_game(&place, &tools.join(VICERPF), 0, 100).unwrap());
        back(data.path(), Id::Vicerpf, &tools).unwrap();
        assert!(!tools.join(VICERPF).exists());
    }
}
