//! What the pieces are made with: the folder they go to, the tools, and what is read from the game.

use std::fs;

use anyhow::{Result, ensure};

use crate::{catalog, clothes, places::{Folder, game_exe}};

pub const NO_GAME: &str = "The game was not found. Choose its folder on the left.";
/// Built from plugin/CustomClothes.cpp. It sells the pieces.
const PLUGIN: &[u8] = include_bytes!("../../plugin/CustomClothes.asi.bin");

pub fn place(folder: &Folder) -> Result<clothes::Place> {
    let data = crate::data()?;
    let shelf = folder.library || folder.root.as_os_str().is_empty();
    let root = if folder.library { data.join("library") } else if shelf { data.join("my clothes") } else { folder.root.clone() };
    if shelf {
        fs::create_dir_all(&root)?;
    }
    ensure!(root.is_dir(), "This folder is not there: {}", root.display());
    let tools = data.join("tools");
    let plugin = tools.join("CustomClothes.asi");
    if fs::read(&plugin).ok().as_deref() != Some(PLUGIN) {
        fs::create_dir_all(&tools)?;
        fs::write(&plugin, PLUGIN)?;
    }
    Ok(clothes::Place { root, stores: crate::game::textures(&folder.game).unwrap_or_default(), game: folder.game.clone(), exe: game_exe(&folder.game).unwrap_or_default(), tools, shelf, library: folder.library, prepare: !shelf, vise: "Get it under Tools." })
}

/// What is not there of all that the pieces are made from.
pub fn missing(place: &clothes::Place) -> Option<&'static str> {
    if !place.tools.join(crate::tools::VICERPF).is_file() {
        Some("ViceRPF is not there yet, which makes the files of the pieces. Get it under Tools.")
    } else if !place.exe.is_file() {
        Some(NO_GAME)
    } else {
        (!catalog::current(&place.tools, &place.game)).then_some("The game’s clothes were not read yet. Start this program again.")
    }
}

/// The catalog that is made here has them always.
pub fn tables() -> Vec<(String, String)> {
    vec![]
}

pub fn step(now: &clothes::Step) {
    crate::tools::show(&now.text, Some(now.percent), Some(now.until));
}

pub fn pictures(place: &clothes::Place, names: &[String]) -> Result<Vec<Option<Vec<u8>>>> {
    catalog::pictures(&place.tools.join(crate::tools::VICERPF), &place.game, &place.exe, names)
}

pub fn model(place: &clothes::Place, name: &str) -> Result<Option<String>> {
    catalog::model(&place.tools, &place.tools.join(crate::tools::VICERPF), &place.game, &place.exe, name)
}
