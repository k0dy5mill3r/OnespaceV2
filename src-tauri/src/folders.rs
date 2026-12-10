use crate::{storage::Storage, Result};
use serde::Serialize;
use std::{
    collections::BTreeMap,
    fs,
    path::{Path, PathBuf},
    sync::Mutex,
    time::UNIX_EPOCH,
};
use tauri::{AppHandle, State};
use tauri_plugin_dialog::DialogExt;

/// Folders the person chose, for syncing and backups. Only this file knows where they are: the window
/// refers to them by number, so nothing it runs can reach a folder nobody picked.
pub struct Folders {
    list: PathBuf,
    known: Mutex<BTreeMap<String, PathBuf>>,
}

#[derive(Serialize)]
pub struct FolderRef {
    id: String,
    name: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderEntry {
    name: String,
    size: u64,
    modified_at: u64,
}

impl Folders {
    pub fn new(list: PathBuf) -> Self {
        let known = fs::read(&list)
            .ok()
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
            .unwrap_or_default();
        Self {
            list,
            known: Mutex::new(known),
        }
    }

    fn add(&self, path: PathBuf) -> Result<FolderRef> {
        let mut known = self.known.lock().unwrap();
        let name = path
            .file_name()
            .map_or_else(|| path.to_string_lossy(), |n| n.to_string_lossy())
            .into_owned();
        let same = known
            .iter()
            .find(|(_, p)| **p == path)
            .map(|(id, _)| id.clone());
        let id = same.unwrap_or_else(|| {
            let last = known.keys().filter_map(|k| k.parse::<u32>().ok()).max();
            (last.unwrap_or(0) + 1).to_string()
        });
        known.insert(id.clone(), path);
        if let Some(parent) = self.list.parent() {
            fs::create_dir_all(parent)?;
        }
        fs::write(&self.list, serde_json::to_vec(&*known)?)?;
        Ok(FolderRef { id, name })
    }

    fn open(&self, id: &str) -> Result<Storage> {
        let path = self.known.lock().unwrap().get(id).cloned();
        match path {
            Some(path) if path.is_dir() => Ok(Storage::new(path)),
            Some(path) => Err(format!("{} can't be reached right now.", path.display()).into()),
            None => Err("Choose the folder again.".into()),
        }
    }
}

fn list(dir: &Path) -> Result<Vec<FolderEntry>> {
    if !dir.is_dir() {
        return Ok(vec![]);
    }
    let mut out = vec![];
    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        // A file can disappear while its folder is being read.
        let Ok(info) = entry.metadata() else { continue };
        if info.is_file() {
            let modified = info.modified()?.duration_since(UNIX_EPOCH);
            out.push(FolderEntry {
                name: entry.file_name().to_string_lossy().into_owned(),
                size: info.len(),
                modified_at: modified.map_or(0, |d| d.as_millis() as u64),
            });
        }
    }
    Ok(out)
}

/// Writes next to the target first, so a sync program never picks up half a file.
fn copy_whole(from: &Path, to: &Path) -> Result<()> {
    let name = to.file_name().unwrap_or_default().to_string_lossy();
    let part = to.with_file_name(format!(".{name}.part"));
    let done = fs::copy(from, &part).and_then(|_| fs::rename(&part, to));
    if done.is_err() {
        let _ = fs::remove_file(&part);
    }
    Ok(done?)
}

type Reply<T> = std::result::Result<T, String>;
fn say<T>(result: Result<T>) -> Reply<T> {
    result.map_err(|e| e.to_string())
}

#[tauri::command(async)]
pub fn folder_pick(
    app: AppHandle,
    folders: State<Folders>,
    title: String,
) -> Reply<Option<FolderRef>> {
    let Some(picked) = app.dialog().file().set_title(title).blocking_pick_folder() else {
        return Ok(None);
    };
    let path = picked.into_path().map_err(|e| e.to_string())?;
    say(folders.add(path)).map(Some)
}

#[tauri::command(async)]
pub fn folder_list(folders: State<Folders>, folder: &str, dir: &str) -> Reply<Vec<FolderEntry>> {
    say(folders.open(folder).and_then(|f| {
        list(&if dir.is_empty() {
            f.root
        } else {
            f.resolve(dir)?
        })
    }))
}

#[tauri::command(async)]
pub fn folder_copy_in(
    folders: State<Folders>,
    storage: State<Storage>,
    folder: &str,
    path: &str,
    to: &str,
) -> Reply<()> {
    say((|| {
        copy_whole(
            &folders.open(folder)?.resolve(path)?,
            &storage.resolve_for_write(to)?,
        )
    })())
}

#[tauri::command(async)]
pub fn folder_copy_out(
    folders: State<Folders>,
    storage: State<Storage>,
    from: &str,
    folder: &str,
    path: &str,
) -> Reply<()> {
    say((|| {
        copy_whole(
            &storage.resolve(from)?,
            &folders.open(folder)?.resolve_for_write(path)?,
        )
    })())
}

#[tauri::command(async)]
pub fn folder_remove(folders: State<Folders>, folder: &str, path: &str) -> Reply<()> {
    say((|| {
        let file = folders.open(folder)?.resolve(path)?;
        if file.is_file() {
            fs::remove_file(&file)?;
            // Only removes empty folders, and stops at the first that isn't.
            let above = path.matches('/').count();
            for dir in file.ancestors().skip(1).take(above) {
                if fs::remove_dir(dir).is_err() {
                    break;
                }
            }
        }
        Ok(())
    })())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn remembers_folders_and_stays_inside_them() {
        let dir = tempfile::tempdir().unwrap();
        let (chosen, saved) = (
            dir.path().join("Drive"),
            dir.path().join("config/folders.json"),
        );
        fs::create_dir(&chosen).unwrap();
        let id = Folders::new(saved.clone()).add(chosen.clone()).unwrap().id;
        let folders = Folders::new(saved);
        assert_eq!(folders.add(chosen.clone()).unwrap().id, id);
        let inside = folders.open(&id).unwrap();
        assert!(inside.resolve("../secret").is_err());
        let source = dir.path().join("a");
        fs::write(&source, "hello").unwrap();
        let target = inside.resolve_for_write("sync/a.zip").unwrap();
        copy_whole(&source, &target).unwrap();
        copy_whole(&source, &target).unwrap();
        let found = list(target.parent().unwrap()).unwrap();
        assert_eq!((found.len(), found[0].size), (1, 5));
        assert!(list(&chosen.join("missing")).unwrap().is_empty());
        fs::remove_dir_all(&chosen).unwrap();
        assert!(folders.open(&id).is_err());
        assert!(folders.open("9").is_err());
    }
}
