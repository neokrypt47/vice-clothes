//! Makes clothes for the game, and puts them in the folder of the program that runs it.
//!
//! What makes a piece is in `clothes.rs`, the page in `src/`. Here is the window, and how work gets away from it.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::{path::PathBuf, sync::{Arc, Mutex, TryLockError}};

use anyhow::{Context, bail};
use tauri::{Manager, WebviewWindowBuilder, WindowEvent, async_runtime, generate_context, generate_handler};

mod bench;
mod blanks;
mod catalog;
mod clothes;
mod files;
mod game;
mod hold;
mod others;
mod own;
mod places;
mod shape;
mod texture;
mod tools;

/// What a command gives the page: its result, or a sentence about what went wrong.
type Answer<T> = Result<T, String>;

/// Runs work beside the window, which stays usable.
async fn aside<T: Send + 'static>(work: impl FnOnce() -> anyhow::Result<T> + Send + 'static) -> Answer<T> {
    match async_runtime::spawn_blocking(work).await {
        Ok(Ok(result)) => Ok(result),
        Ok(Err(error)) => Err(format!("{error:#}")),
        Err(stopped) => Err(stopped.to_string()),
    }
}

/// Held by whatever changes files. There is only one such work at a time.
#[derive(Clone, Default)]
struct Changes(Arc<Mutex<()>>);

impl Changes {
    async fn make<T: Send + 'static>(&self, work: impl FnOnce() -> anyhow::Result<T> + Send + 'static) -> Answer<T> {
        let Self(turn) = self.clone();
        aside(move || {
            let _mine = match turn.try_lock() {
                Err(TryLockError::WouldBlock) => bail!("Something else is still running."),
                // One that broke off holds nothing any more.
                Err(TryLockError::Poisoned(left)) => left.into_inner(),
                Ok(mine) => mine,
            };
            work()
        }).await
    }

    fn running(&self) -> bool {
        matches!(self.0.try_lock(), Err(TryLockError::WouldBlock))
    }
}

/// Everything besides the program itself: what makes the pieces, the settings, the pieces that are only here.
/// It belongs to this PC and its user, so the program's own folder can be given to anyone.
fn data() -> anyhow::Result<PathBuf> {
    if let Some(dir) = std::env::var_os("VICE_CLOTHES_DATA") {
        return Ok(dir.into());
    }
    let user = std::env::var_os("LOCALAPPDATA").context("Windows names no folder for the data of programs")?;
    Ok(PathBuf::from(user).join("Vice Clothes"))
}

fn main() {
    if !own::begin() { return }
    // A second start only shows the window of the first.
    let first = tauri_plugin_single_instance::init(|app, _, _| {
        for window in app.webview_windows().values() {
            window.unminimize().and_then(|()| window.set_focus()).ok();
        }
    });
    tauri::Builder::default()
        .plugin(first)
        .plugin(tauri_plugin_dialog::init())
        .manage(Changes::default())
        .invoke_handler(generate_handler![
            places::places, places::set_place,
            tools::tools, tools::tool_update, tools::tool_back, tools::prepare,
            clothes::clothes_list, clothes::clothes_pictures, clothes::clothes_model, clothes::clothes_design, clothes::clothes_save, clothes::clothes_remove, clothes::clothes_move,
            clothes::clothes_export, clothes::clothes_look, clothes::clothes_import, clothes::clothes_others, clothes::clothes_others_pictures, clothes::clothes_take, clothes::clothes_template, clothes::clothes_dropped,
        ])
        .setup(|app| {
            tools::connect(app.handle());
            for window in &app.config().app.windows {
                WebviewWindowBuilder::from_config(app, window)?.data_directory(data()?.join("webview")).enable_clipboard_access().build()?;
            }
            Ok(())
        })
        .on_window_event(|window, event| match event {
            WindowEvent::CloseRequested { api, .. } if window.state::<Changes>().running() => api.prevent_close(),
            _ => {}
        })
        .run(generate_context!())
        .expect("the window");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn one_change_at_a_time_also_after_one_that_broke_off() {
        let changes = Changes::default();
        let (other, seen) = (changes.clone(), changes.clone());
        async_runtime::block_on(async move {
            let inner = changes.make(move || Ok((seen.running(), async_runtime::block_on(other.make(|| Ok(())))))).await.unwrap();
            assert!(inner.0 && inner.1.unwrap_err().contains("still running") && !changes.running());
            assert!(changes.make(|| -> anyhow::Result<()> { panic!("on purpose") }).await.is_err());
            assert_eq!(changes.make(|| Ok(7)).await, Ok(7));
            assert_eq!(changes.make(|| -> anyhow::Result<()> { Err(anyhow::anyhow!("inner").context("outer")) }).await, Err("outer: inner".into()));
        });
    }
}
