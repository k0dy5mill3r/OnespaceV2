use crate::{storage::Storage, Result};
use serde::Deserialize;
use std::{
    fs::File,
    io::{self, BufReader, BufWriter, Read, Write},
};
use tauri::State;
use zip::{result::ZipError, write::SimpleFileOptions, ZipArchive, ZipWriter};

#[derive(Deserialize)]
#[serde(untagged)]
pub enum Source {
    Text { path: String, text: String },
    File { path: String, file: String },
}

fn open(storage: &Storage, archive: &str) -> Result<ZipArchive<BufReader<File>>> {
    Ok(ZipArchive::new(BufReader::new(File::open(
        storage.resolve(archive)?,
    )?))?)
}

fn create(storage: &Storage, to: &str, entries: Vec<Source>) -> Result<()> {
    let mut zip = ZipWriter::new(BufWriter::new(File::create(
        storage.resolve_for_write(to)?,
    )?));
    let options = SimpleFileOptions::default();
    for entry in entries {
        match entry {
            Source::Text { path, text } => {
                storage.resolve(&path)?;
                zip.start_file(path, options)?;
                zip.write_all(text.as_bytes())?;
            }
            Source::File { path, file } => {
                storage.resolve(&path)?;
                let mut source = File::open(storage.resolve(&file)?)?;
                zip.start_file(path, options)?;
                io::copy(&mut source, &mut zip)?;
            }
        }
    }
    zip.finish()?.flush()?;
    Ok(())
}

fn list(storage: &Storage, archive: &str) -> Result<Vec<String>> {
    let mut zip = open(storage, archive)?;
    let mut names = Vec::new();
    for i in 0..zip.len() {
        let entry = zip.by_index_raw(i)?;
        if !entry.is_dir() {
            names.push(entry.name().to_owned());
        }
    }
    Ok(names)
}

fn read_text(storage: &Storage, archive: &str, entry: &str) -> Result<Option<String>> {
    let mut zip = open(storage, archive)?;
    let mut file = match zip.by_name(entry) {
        Ok(file) => file,
        Err(ZipError::FileNotFound) => return Ok(None),
        Err(error) => return Err(error.into()),
    };
    let mut bytes = Vec::new();
    file.read_to_end(&mut bytes)?;
    // Like the other systems, show odd characters rather than refuse an old note.
    Ok(Some(String::from_utf8_lossy(&bytes).into_owned()))
}

fn extract_file(storage: &Storage, archive: &str, entry: &str, to: &str) -> Result<()> {
    let mut zip = open(storage, archive)?;
    let mut out = File::create(storage.resolve_for_write(to)?)?;
    io::copy(&mut zip.by_name(entry)?, &mut out)?;
    Ok(())
}

pub fn extract(storage: &Storage, archive: &str, to_dir: &str) -> Result<()> {
    // Check every path before writing anything.
    let names = list(storage, archive)?;
    for name in &names {
        storage.resolve(name)?;
    }
    let mut zip = open(storage, archive)?;
    for name in names {
        let mut out = File::create(storage.resolve_for_write(&format!("{to_dir}/{name}"))?)?;
        io::copy(&mut zip.by_name(&name)?, &mut out)?;
    }
    Ok(())
}

#[tauri::command(async)]
pub fn archive_create(
    storage: State<'_, Storage>,
    to: String,
    entries: Vec<Source>,
) -> std::result::Result<(), String> {
    create(&storage, &to, entries).map_err(|e| e.to_string())
}

#[tauri::command(async)]
pub fn archive_list(
    storage: State<'_, Storage>,
    archive: String,
) -> std::result::Result<Vec<String>, String> {
    list(&storage, &archive).map_err(|e| e.to_string())
}

#[tauri::command(async)]
pub fn archive_read_text(
    storage: State<'_, Storage>,
    archive: String,
    entry: String,
) -> std::result::Result<Option<String>, String> {
    read_text(&storage, &archive, &entry).map_err(|e| e.to_string())
}

#[tauri::command(async)]
pub fn archive_extract_file(
    storage: State<'_, Storage>,
    archive: String,
    entry: String,
    to: String,
) -> std::result::Result<(), String> {
    extract_file(&storage, &archive, &entry, &to).map_err(|e| e.to_string())
}

#[tauri::command(async)]
pub fn archive_extract(
    storage: State<'_, Storage>,
    archive: String,
    to_dir: String,
) -> std::result::Result<(), String> {
    extract(&storage, &archive, &to_dir).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn round_trips_and_stays_inside_storage() {
        let dir = tempfile::tempdir().unwrap();
        let storage = Storage::new(dir.path().into());
        std::fs::write(dir.path().join("photo.jpg"), [9u8; 5000]).unwrap();
        let entries = vec![
            Source::Text {
                path: "manifest.json".into(),
                text: "{}".into(),
            },
            Source::File {
                path: "files/note_images/photo.jpg".into(),
                file: "photo.jpg".into(),
            },
        ];
        create(&storage, "out/backup.zip", entries).unwrap();
        assert_eq!(
            list(&storage, "out/backup.zip").unwrap(),
            ["manifest.json", "files/note_images/photo.jpg"]
        );
        assert_eq!(
            read_text(&storage, "out/backup.zip", "manifest.json")
                .unwrap()
                .as_deref(),
            Some("{}")
        );
        assert_eq!(
            read_text(&storage, "out/backup.zip", "missing").unwrap(),
            None
        );
        extract(&storage, "out/backup.zip", "restored").unwrap();
        assert_eq!(
            std::fs::read(dir.path().join("restored/files/note_images/photo.jpg")).unwrap(),
            [9u8; 5000]
        );

        let mut zip = ZipWriter::new(File::create(dir.path().join("evil.zip")).unwrap());
        zip.start_file("../evil.txt", SimpleFileOptions::default())
            .unwrap();
        zip.finish().unwrap();
        assert!(extract(&storage, "evil.zip", "restored").is_err());
        // One entry goes where it's told, whatever it's called.
        extract_file(&storage, "evil.zip", "../evil.txt", "import/a.txt").unwrap();
        assert!(dir.path().join("import/a.txt").exists());
        assert!(extract_file(&storage, "evil.zip", "../evil.txt", "../a.txt").is_err());
        assert!(extract_file(&storage, "evil.zip", "missing", "import/b.txt").is_err());
        assert!(
            storage.resolve("../x").is_err()
                && storage.resolve("C:/x").is_err()
                && storage.resolve("/x").is_err()
        );
    }
}
