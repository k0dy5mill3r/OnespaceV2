mod archive;
mod cloud;
mod db;
mod folders;
mod peer;
mod security;
mod storage;

use std::{
    error::Error,
    fs::{self, File, TryLockError},
    path::Path,
};
use tauri::{
    AppHandle, Manager, PhysicalPosition, PhysicalSize, WebviewWindow, WebviewWindowBuilder,
    WindowEvent,
};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_window_state::{AppHandleExt, StateFlags};

type Result<T> = std::result::Result<T, Box<dyn Error>>;

/// Held while Onespace runs. A second copy would undo a restore the first is still working on.
struct RunningLock(#[allow(dead_code)] File);

/// None when another copy of Onespace has this folder open.
fn lock_folder(root: &Path) -> Result<Option<RunningLock>> {
    let file = File::create(root.join("running.lock"))?;
    match file.try_lock() {
        Ok(()) => Ok(Some(RunningLock(file))),
        Err(TryLockError::WouldBlock) => Ok(None),
        Err(TryLockError::Error(error)) => Err(error.into()),
    }
}

/// Size, position and maximized, but not whether it was hidden: Onespace always opens visibly.
fn remembered() -> StateFlags {
    StateFlags::all() & !StateFlags::VISIBLE
}

/// Brings the window back from the tray.
fn show_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

/// Where something starts and how long it is, once it's inside the space there is.
fn fit(start: i32, length: u32, space_start: i32, space: u32) -> (i32, u32) {
    let length = length.min(space);
    let last = space_start + (space - length) as i32;
    (start.clamp(space_start, last), length)
}

/// On a small or enlarged screen the usual or remembered size can reach behind the taskbar, which hides Settings.
fn fit_to_screen(window: &WebviewWindow) -> tauri::Result<()> {
    if window.is_maximized()? || window.is_fullscreen()? {
        return Ok(());
    }
    let Some(screen) = window.current_monitor()?.or(window.primary_monitor()?) else {
        return Ok(());
    };
    let space = screen.work_area();
    let (at, outer, inner) = (
        window.outer_position()?,
        window.outer_size()?,
        window.inner_size()?,
    );
    let (y, height) = fit(at.y, outer.height, space.position.y, space.size.height);
    // With several screens it may be spread over two on purpose.
    let (x, width) = if window.available_monitors()?.len() > 1 {
        (at.x, outer.width)
    } else {
        fit(at.x, outer.width, space.position.x, space.size.width)
    };
    if (width, height) != (outer.width, outer.height) {
        // The size that can be set is without the frame.
        window.set_size(PhysicalSize::new(
            inner.width.saturating_sub(outer.width - width),
            inner.height.saturating_sub(outer.height - height),
        ))?;
    }
    if (x, y) != (at.x, at.y) {
        window.set_position(PhysicalPosition::new(x, y))?;
    }
    Ok(())
}

pub fn run() {
    tauri::Builder::default()
        // First, so that a second launch ends here and shows the running copy instead.
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            show_window(app)
        }))
        .plugin(
            tauri_plugin_window_state::Builder::new()
                .with_state_flags(remembered())
                .build(),
        )
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_notification::init())
        .setup(|app| {
            let root = app.path().app_local_data_dir()?;
            fs::create_dir_all(&root)?;
            let Some(lock) = lock_folder(&root)? else {
                let handle = app.handle().clone();
                app.dialog()
                    .message("Onespace is already open.")
                    .title("Onespace")
                    .show(move |_| handle.exit(0));
                return Ok(());
            };
            app.manage(lock);
            app.manage(db::Db::new(storage::Storage::new(root.clone())));
            app.manage(storage::Storage::new(root));
            app.manage(folders::Folders::new(
                app.path().app_config_dir()?.join("folders.json"),
            ));
            app.manage(peer::Peer::default());
            app.manage(cloud::Cloud::new()?);
            app.manage(cloud::SignIn::default());
            // "create": false in tauri.conf.json, so that a second copy never loads the app.
            let window =
                WebviewWindowBuilder::from_config(app.handle(), &app.config().app.windows[0])?
                    .build()?;
            // Not worth failing to start over.
            let _ = fit_to_screen(&window);
            Ok(())
        })
        .on_window_event(|window, event| {
            // Quitting from the tray destroys a hidden window, so save while it's still on screen.
            if matches!(
                event,
                WindowEvent::CloseRequested { .. } | WindowEvent::Focused(false)
            ) {
                let _ = window.app_handle().save_window_state(remembered());
            }
        })
        .invoke_handler(tauri::generate_handler![
            db::db_open,
            db::db_close,
            db::db_query,
            db::db_write,
            db::db_snapshot,
            db::db_replace,
            archive::archive_create,
            archive::archive_list,
            archive::archive_read_text,
            archive::archive_extract,
            archive::archive_extract_file,
            folders::folder_pick,
            folders::folder_list,
            folders::folder_copy_in,
            folders::folder_copy_out,
            folders::folder_remove,
            peer::peer_serve,
            peer::peer_stop,
            peer::peer_body,
            peer::peer_reply,
            peer::peer_request,
            cloud::cloud_request,
            cloud::web_page,
            cloud::sign_in_listen,
            cloud::sign_in_wait,
            cloud::sign_in_cancel,
            security::secret_get,
            security::secret_set,
            security::hello_available,
            security::hello_verify,
        ])
        .build(tauri::generate_context!())
        .expect("Onespace could not start")
        .run(|_app, _event| {
            // Clicking the Dock icon brings a hidden window back.
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Reopen { .. } = _event {
                show_window(_app);
            }
        });
}

#[cfg(test)]
mod tests {
    use super::{fit, lock_folder};

    #[test]
    fn windows_fit_the_screen() {
        // Too tall, with the bottom behind the taskbar.
        assert_eq!(fit(0, 1106, 0, 1008), (0, 1008));
        assert_eq!(fit(135, 994, 0, 1008), (14, 994));
        // Already fits, also on a screen left of the main one.
        assert_eq!(fit(50, 800, 0, 1008), (50, 800));
        assert_eq!(fit(-1800, 900, -1920, 1920), (-1800, 900));
        // Remembered from a screen that's gone.
        assert_eq!(fit(-3000, 900, 0, 1920), (0, 900));
    }

    #[test]
    fn only_one_copy_holds_the_folder() {
        let dir = tempfile::tempdir().unwrap();
        let first = lock_folder(dir.path()).unwrap();
        assert!(first.is_some());
        assert!(lock_folder(dir.path()).unwrap().is_none());
        drop(first);
        assert!(lock_folder(dir.path()).unwrap().is_some());
    }
}
