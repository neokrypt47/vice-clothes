//! Finds the folders on this PC that the game runs from, and the game itself, and remembers the one in use.
//!
//! There are two kinds of them. In a flat one everything is in one folder. LarpMoreBetter has its programs in `bin`, and its
//! settings above that.

use std::{fs, path::{Path, PathBuf}};

use anyhow::{Context, Result, bail};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

use crate::{Answer, aside, data};

/// A folder the game runs from, and the folder of the game. No `root`: the pieces are only in this program.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct Folder {
    pub root: PathBuf,
    pub game: PathBuf,
    /// Not the pieces of this folder, but those of the library.
    #[serde(default, skip_serializing)]
    pub library: bool,
}

// Files of the flat kind. Other programs gave them these names, and it is known by nothing else.
const FLAT_EXE: &str = "vodka.exe";
const FLAT_LAUNCHER: &str = "vodka-launcher.exe";
/// Its launcher has this open while it plays or changes the folder.
pub const FLAT_LOCK: &str = ".vodka-install.lock";
const FLAT_SETTINGS: &str = "launcher-config.json";
/// The programs that can be the running game. All but the first are LarpMoreBetter's, one for each kind of processor.
pub const EXES: [&str; 4] = [FLAT_EXE, "larp.exe", "larp-znver5.exe", "larp-alderlake.exe"];

#[derive(Default, Serialize, Deserialize)]
#[serde(default)]
struct Settings {
    /// None: nothing was chosen yet.
    root: Option<PathBuf>,
    /// For folders that do not say where the game is.
    game: PathBuf,
    /// Folders someone pointed out.
    folders: Vec<PathBuf>,
}

#[derive(Debug, Serialize)]
pub struct Places {
    places: Vec<Folder>,
    root: PathBuf,
    /// For pieces that are only in this program: they are made from it, too.
    game: PathBuf,
}

fn settings(data: &Path) -> Settings {
    fs::read(data.join("settings.json")).ok().and_then(|bytes| serde_json::from_slice(&bytes).ok()).unwrap_or_default()
}

fn is_flat(dir: &Path) -> bool {
    dir.join(FLAT_EXE).is_file() && [FLAT_SETTINGS, FLAT_LAUNCHER, "vise_core.dll"].iter().any(|f| dir.join(f).is_file())
}

/// LarpMoreBetter's folder `bin`, where VISE is. Its launcher and settings are above it.
pub fn is_nested(dir: &Path) -> bool {
    dir.file_name().is_some_and(|name| name.eq_ignore_ascii_case("bin")) && EXES[1..].iter().any(|exe| dir.join(exe).is_file())
        && dir.parent().is_some_and(|above| ["lmb.toml", "larp-launcher.exe"].iter().any(|f| above.join(f).is_file()))
}

/// The folder for the pieces, if this is one of a runner, or the one around it.
fn runner(dir: &Path) -> Option<PathBuf> {
    if is_flat(dir) || is_nested(dir) {
        return Some(dir.to_owned());
    }
    let inside = [dir.join("bin"), dir.join("app")];
    if is_nested(&inside[0]) { Some(inside[0].clone()) } else { is_flat(&inside[1]).then(|| inside[1].clone()) }
}

/// The runner someone means with this folder: it is one, or there is one somewhere in it.
fn meant(dir: &Path) -> Result<PathBuf> {
    let mut inside: Vec<PathBuf> = vec![];
    match runner(dir) {
        Some(root) => inside.push(root),
        None => for root in within(&[dir.to_owned()]).iter().filter_map(|d| runner(d)) {
            if !inside.iter().any(|r| same(r, &root)) { inside.push(root) }
        }
    }
    match inside.as_slice() {
        [root] => Ok(root.clone()),
        [] => {
            let what = if is_game(dir) { "This is the folder of the game, not of a runner." } else { "There is no runner in this folder that this program knows." };
            bail!("{what} Choose the folder with {FLAT_EXE} in it, or that of LarpMoreBetter with lmb.toml and the folder bin.")
        }
        some => bail!("There are {} runners in this folder. Choose the folder of one of them:\n{}", some.len(), some.iter().map(|r| r.display().to_string()).collect::<Vec<_>>().join("\n")),
    }
}

/// The game's folder from LarpMoreBetter's settings.
fn lmb_game(root: &Path) -> Option<PathBuf> {
    let text = fs::read_to_string(root.parent()?.join("lmb.toml")).ok()?;
    let value = text.lines().find_map(|line| line.trim().strip_prefix("game_dir")?.trim_start().strip_prefix('='))?.trim();
    if let Some(plain) = value.strip_prefix('\'') {
        return Some(plain.split('\'').next()?.into());
    }
    // Written like a string in JSON. Something can follow it.
    let text: String = serde_json::Deserializer::from_str(value).into_iter().next()?.ok()?;
    Some(text.into())
}

/// The game's own program, if this is the folder of the game: the largest one beside its archives.
pub fn game_exe(dir: &Path) -> Option<PathBuf> {
    let (mut archives, mut largest) = (0, None);
    for entry in fs::read_dir(dir).ok()?.flatten() {
        let name = entry.file_name().to_string_lossy().to_ascii_lowercase();
        if name.ends_with(".rpf") {
            archives += 1;
        } else if name.ends_with(".exe") {
            largest = largest.max(entry.metadata().ok().map(|about| (about.len(), entry.path())));
        }
    }
    // Someone can have a few archives anywhere. Only the game has many, and its pictures.
    if archives < 5 || crate::game::textures(dir).is_none() { return None }
    largest.map(|(_, exe)| exe)
}

fn is_game(dir: &Path) -> bool {
    game_exe(dir).is_some()
}

/// The two folders in the settings of a flat one.
fn flat_settings(file: &Path) -> Option<Folder> {
    let value: serde_json::Value = serde_json::from_slice(&fs::read(file).ok()?).ok()?;
    let path = |name: &str| value["paths"][name].as_str().map(PathBuf::from);
    Some(Folder { root: path("larpExe")?.parent()?.to_owned(), game: path("gameDir").unwrap_or_default(), library: false })
}

/// Also if one is written with other slashes or letters.
fn same(a: &Path, b: &Path) -> bool {
    a.components().map(|c| c.as_os_str().to_ascii_lowercase()).eq(b.components().map(|c| c.as_os_str().to_ascii_lowercase()))
}

/// The folders in these, and up to two levels deeper: a package has it in a folder of its own.
fn within(near: &[PathBuf]) -> Vec<PathBuf> {
    let (mut all, mut level) = (vec![], near.to_vec());
    for _ in 0..3 {
        // Enough for any desktop, and it never takes long.
        level = level.iter().filter(|dir| runner(dir).is_none()).filter_map(|dir| fs::read_dir(dir).ok()).flatten().flatten()
            .filter(|e| e.file_type().is_ok_and(|t| t.is_dir())).map(|e| e.path()).take(4000).collect();
        all.extend(level.iter().cloned());
    }
    all
}

/// `near` are folders to look in, `configs` those where launchers keep their settings.
fn find(settings: &Settings, near: &[PathBuf], configs: &[PathBuf]) -> Vec<Folder> {
    let children = |dir: &PathBuf| fs::read_dir(dir).into_iter().flatten().flatten().map(|e| e.path()).collect::<Vec<_>>();
    let known: Vec<Folder> = configs.iter().flat_map(children).filter_map(|dir| flat_settings(&dir.join(FLAT_SETTINGS))).collect();
    let mut roots = settings.folders.clone();
    roots.extend(settings.root.clone());
    roots.extend(known.iter().map(|k| k.root.clone()));
    // Someone with one of them often has others beside it.
    let beside: Vec<_> = roots.iter().filter_map(|r| if is_nested(r) { r.parent()?.parent() } else { r.parent() }).map(Path::to_owned).collect();
    roots.extend(beside.iter().flat_map(children));
    roots.extend(within(near));
    let mut places: Vec<Folder> = vec![];
    for root in roots.iter().filter(|r| !r.as_os_str().is_empty()).filter_map(|r| runner(r)) {
        if places.iter().any(|p| same(&p.root, &root)) {
            continue;
        }
        let own = if is_nested(&root) { lmb_game(&root) } else { flat_settings(&root.join(FLAT_SETTINGS)).map(|c| c.game) };
        let game = own.into_iter().chain(known.iter().filter(|k| same(&k.root, &root)).map(|k| k.game.clone()))
            .chain([settings.game.clone(), root.join("game")]).find(|game| is_game(game)).unwrap_or_default();
        places.push(Folder { root, game, library: false });
    }
    // One game is enough for all of them.
    if let Some(game) = places.iter().map(|p| p.game.clone()).find(|g| !g.as_os_str().is_empty()) {
        for place in places.iter_mut().filter(|p| p.game.as_os_str().is_empty()) {
            place.game.clone_from(&game);
        }
    }
    places
}

fn found(app: &AppHandle) -> Result<Places> {
    let mut settings = settings(&data()?);
    let paths = app.path();
    let mut near: Vec<PathBuf> = [paths.desktop_dir(), paths.download_dir(), paths.document_dir()].into_iter().flatten().collect();
    // XSEmu has its runners there, each in folders of its own.
    near.extend(paths.local_data_dir().map(|dir| dir.join("XSEmu").join("runners")));
    near.extend(std::env::current_exe()?.parent().and_then(Path::parent).map(Path::to_owned));
    let configs: Vec<PathBuf> = [paths.config_dir(), paths.local_data_dir()].into_iter().flatten().collect();
    let places = find(&settings, &near, &configs);
    let root = match settings.root.take() {
        Some(root) if root.as_os_str().is_empty() => root,
        Some(root) if places.iter().any(|p| same(&p.root, &root)) => places.iter().find(|p| same(&p.root, &root)).map(|p| p.root.clone()).unwrap_or(root),
        // At first the one that has pieces already, else one that can have them.
        _ => ["mods/clothes/made.json", "plugins/CustomClothes.asi", "plugins/vise-vfs.asi"].iter()
            .find_map(|file| places.iter().find(|p| p.root.join(file).is_file())).map(|p| p.root.clone()).unwrap_or_default(),
    };
    // Without a runner the game can still be where someone said, or beside this program.
    let game = places.iter().map(|p| p.game.clone()).chain([settings.game.clone()]).find(|g| is_game(g)).unwrap_or_default();
    Ok(Places { places, root, game })
}

#[tauri::command]
pub async fn places(app: AppHandle) -> Answer<Places> {
    aside(move || found(&app)).await
}

/// Another folder for the pieces (empty: only this program), or where the game is.
#[tauri::command]
pub async fn set_place(app: AppHandle, root: Option<PathBuf>, game: Option<PathBuf>) -> Answer<Places> {
    aside(move || {
        let data = data()?;
        let mut settings = settings(&data);
        if let Some(mut root) = root {
            if !root.as_os_str().is_empty() {
                root = meant(&root)?;
                if !settings.folders.iter().any(|f| same(f, &root)) {
                    settings.folders.push(root.clone());
                }
            }
            settings.root = Some(root);
        }
        if let Some(game) = game {
            // The folder above it is as good.
            settings.game = [game.clone(), game.join("game")].into_iter().find(|g| is_game(g))
                .context("This is not the folder of the game. It has to be the one with its program and many .rpf files.")?;
        }
        fs::create_dir_all(&data)?;
        let mut file = tempfile::NamedTempFile::new_in(&data)?;
        serde_json::to_writer_pretty(&mut file, &settings)?;
        file.persist(data.join("settings.json"))?;
        found(&app)
    }).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn folders_are_found_with_their_game() {
        let dir = tempfile::tempdir().unwrap();
        let at = |name: &str| dir.path().join(name);
        let make = |name: &str| {
            fs::create_dir_all(at(name).parent().unwrap()).unwrap();
            fs::write(at(name), "").unwrap();
        };
        let config = |to: &str, root: &str, game: &str| {
            fs::create_dir_all(at(to)).unwrap();
            let paths = serde_json::json!({"paths": {"larpExe": at(root).join(FLAT_EXE), "gameDir": at(game)}});
            fs::write(at(to).join(FLAT_SETTINGS), paths.to_string()).unwrap();
        };
        make("game/own.exe");
        for n in 1..6 { make(&format!("game/{n}.rpf")); }
        make("game/data/pictures/x.ttpf");
        make(&format!("near/one/{FLAT_EXE}"));
        config("near/one", "near/one", "game");
        make(&format!("near/two/{FLAT_EXE}"));
        make("near/two/vise_core.dll");
        make("near/none/readme.txt");
        make(&format!("near/tool/{FLAT_EXE}")); // Only its name is the same.
        make(&format!("far/three/{FLAT_EXE}"));
        make(&format!("far/three/{FLAT_LAUNCHER}"));
        make(&format!("far/four/{FLAT_EXE}"));
        make("far/four/vise_core.dll");
        make(&format!("near/package/five/app/{FLAT_EXE}"));
        config("near/package/five/app", "near/package/five/app", "");
        config("settings/app", "far/three", "moved");
        make("near/runners/lmb/app/Lmb-1/bin/larp-znver5.exe");
        fs::write(at("near/runners/lmb/app/Lmb-1/lmb.toml"), format!("[meta]\nsetup_done = true\ngame_dir = {:?} # here\n", at("game"))).unwrap();
        make("near/runners/other/bin/larp.exe"); // Another runner.
        let places = find(&Settings::default(), &[at("near"), at("near/runners"), at("missing")], &[at("settings")]);
        let mut names: Vec<_> = places.iter().map(|p| p.root.file_name().unwrap().to_str().unwrap()).collect();
        names.sort_unstable();
        assert_eq!(names, ["app", "bin", "four", "one", "three", "two"]);
        assert!(places.iter().all(|p| p.game == at("game")), "{places:?}");
        assert!(find(&Settings::default(), &[at("missing")], &[]).is_empty());
        let bin = at("near/runners/lmb/app/Lmb-1/bin");
        assert_eq!(lmb_game(&bin), Some(at("game")));
        assert_eq!((runner(&bin), runner(bin.parent().unwrap()), runner(&at("near/runners/other"))), (Some(bin.clone()), Some(bin.clone()), None));
        assert_eq!(runner(&at("near/package/five")), Some(at("near/package/five/app")));
        // Someone can also choose a folder around it.
        assert_eq!(meant(&at("near/runners")).unwrap(), bin);
        assert_eq!(meant(&at("near/package")).unwrap(), at("near/package/five/app"));
        assert_eq!(meant(&bin).unwrap(), bin);
        let wrong = |name: &str| meant(&at(name)).unwrap_err().to_string();
        assert!(wrong("far").starts_with("There are 2 runners") && wrong("far").contains("three") && wrong("far").contains("four"));
        assert!(wrong("game").starts_with("This is the folder of the game") && wrong("near/none").starts_with("There is no runner"));
        fs::write(at("near/runners/lmb/app/Lmb-1/lmb.toml"), "game_dir='X:\\The game'\n").unwrap();
        assert_eq!(lmb_game(&bin), Some(PathBuf::from("X:\\The game")));
    }
}
