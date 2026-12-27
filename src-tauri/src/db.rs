use crate::{storage::Storage, Result};
use rusqlite::{params_from_iter, types::ValueRef, Connection};
use serde::Deserialize;
use serde_json::{Map, Value};
use std::{
    ffi::OsString,
    fs,
    path::{Path, PathBuf},
    sync::{Mutex, MutexGuard},
};
use tauri::State;

const DB_PATH: &str = "database/onespace.db";
/// Where the database waits while another takes its place.
const ASIDE: &str = ".previous";

#[derive(Deserialize)]
pub struct Statement {
    sql: String,
    params: Vec<Value>,
}

/// The one connection to onespace.db. The lock keeps a transaction's statements together.
pub struct Db {
    storage: Storage,
    connection: Mutex<Option<Connection>>,
}

impl Db {
    pub fn new(storage: Storage) -> Self {
        Self {
            storage,
            connection: Mutex::new(None),
        }
    }

    fn lock(&self) -> MutexGuard<'_, Option<Connection>> {
        self.connection
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    fn connect(&self) -> Result<Connection> {
        let live = self.storage.resolve_for_write(DB_PATH)?;
        let aside = with_suffix(&live, ASIDE);
        // Onespace stopped halfway through replacing it. A new, empty one must not take its place.
        if !live.exists() && aside.exists() {
            fs::rename(aside, &live)?;
        }
        let connection = Connection::open(live)?;
        connection.pragma_update(None, "foreign_keys", true)?;
        // Deleted notes are overwritten, not left readable in free pages; temporary tables never touch the disk.
        connection.pragma_update(None, "secure_delete", true)?;
        connection.pragma_update(None, "temp_store", "MEMORY")?;
        Ok(connection)
    }

    fn open(&self) -> Result<()> {
        let mut slot = self.lock();
        if slot.is_none() {
            *slot = Some(self.connect()?);
        }
        Ok(())
    }

    fn query(&self, sql: &str, params: Vec<Value>) -> Result<Vec<Map<String, Value>>> {
        let slot = self.lock();
        let mut statement = opened(&slot)?.prepare_cached(sql)?;
        let names: Vec<String> = statement
            .column_names()
            .into_iter()
            .map(String::from)
            .collect();
        let mut rows = statement.query(params_from_iter(bindable(params)?))?;
        let mut out = Vec::new();
        while let Some(row) = rows.next()? {
            let mut object = Map::new();
            for (i, name) in names.iter().enumerate() {
                let value = match row.get_ref(i)? {
                    ValueRef::Null => Value::Null,
                    ValueRef::Integer(n) => n.into(),
                    ValueRef::Real(n) => n.into(),
                    ValueRef::Text(text) => std::str::from_utf8(text)?.into(),
                    ValueRef::Blob(_) => {
                        return Err(format!("{name} is binary; Onespace stores none.").into())
                    }
                };
                object.insert(name.clone(), value);
            }
            out.push(object);
        }
        Ok(out)
    }

    fn write(&self, statements: Vec<Statement>) -> Result<()> {
        let mut slot = self.lock();
        let transaction = slot
            .as_mut()
            .ok_or("The database is not open.")?
            .transaction()?;
        for Statement { sql, params } in statements {
            let mut statement = transaction.prepare(&sql)?;
            // Stepping through rows also allows statements that return some, such as PRAGMAs.
            let mut rows = statement.query(params_from_iter(bindable(params)?))?;
            while rows.next()?.is_some() {}
        }
        Ok(transaction.commit()?)
    }

    fn snapshot(&self, to: &str) -> Result<()> {
        let slot = self.lock();
        checkpoint(opened(&slot)?)?;
        fs::copy(
            self.storage.resolve(DB_PATH)?,
            self.storage.resolve_for_write(to)?,
        )?;
        Ok(())
    }

    fn replace(&self, from: &str) -> Result<()> {
        let source = self.storage.resolve(from)?;
        if !source.is_file() {
            return Err(format!("No such file: {from}").into());
        }
        let mut slot = self.lock();
        let current = match slot.take() {
            Some(connection) => connection,
            None => self.connect()?,
        };
        if let Err(error) = checkpoint(&current) {
            *slot = Some(current);
            return Err(error);
        }
        current.close().map_err(|(_, error)| error)?;

        let live = self.storage.resolve(DB_PATH)?;
        let aside = with_suffix(&live, ASIDE);
        fs::rename(&live, &aside)?;
        let swapped = (|| {
            remove_database(&live)?;
            fs::rename(&source, &live)?;
            let log = with_suffix(&source, "-wal");
            if log.exists() {
                fs::rename(log, with_suffix(&live, "-wal"))?;
            }
            let connection = self.connect()?;
            let check: String = connection.query_row("PRAGMA quick_check", [], |row| row.get(0))?;
            if check != "ok" {
                return Err("The database is damaged.".into());
            }
            Ok(connection)
        })();
        match swapped {
            Ok(connection) => {
                *slot = Some(connection);
                fs::remove_file(aside)?;
                Ok(())
            }
            Err(error) => {
                remove_database(&live)?;
                fs::rename(&aside, &live)?;
                *slot = Some(self.connect()?);
                Err(error)
            }
        }
    }
}

fn opened(slot: &Option<Connection>) -> Result<&Connection> {
    slot.as_ref()
        .ok_or_else(|| "The database is not open.".into())
}

/// Folds the write-ahead log into the main file, so that file alone is complete.
fn checkpoint(connection: &Connection) -> Result<()> {
    connection.query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |_| Ok(()))?;
    Ok(())
}

fn with_suffix(path: &Path, suffix: &str) -> PathBuf {
    let mut name = OsString::from(path);
    name.push(suffix);
    name.into()
}

fn remove_database(path: &Path) -> Result<()> {
    for suffix in ["", "-wal", "-shm"] {
        let file = with_suffix(path, suffix);
        if file.exists() {
            fs::remove_file(file)?;
        }
    }
    Ok(())
}

fn bindable(params: Vec<Value>) -> Result<Vec<rusqlite::types::Value>> {
    use rusqlite::types::Value as Sql;
    params
        .into_iter()
        .map(|value| match value {
            Value::Null => Ok(Sql::Null),
            Value::Bool(b) => Ok(Sql::Integer(b.into())),
            Value::String(text) => Ok(Sql::Text(text)),
            Value::Number(n) => match (n.as_i64(), n.as_f64()) {
                (Some(whole), _) => Ok(Sql::Integer(whole)),
                (None, Some(real)) => Ok(Sql::Real(real)),
                (None, None) => Err(format!("Number out of range: {n}").into()),
            },
            Value::Array(_) | Value::Object(_) => {
                Err("Only text, numbers and null can be stored.".into())
            }
        })
        .collect()
}

fn text(error: Box<dyn std::error::Error>) -> String {
    error.to_string()
}

// "async" runs these off the main thread, so a slow query never freezes the window.

#[tauri::command(async)]
pub fn db_open(db: State<'_, Db>) -> std::result::Result<(), String> {
    db.open().map_err(text)
}

#[tauri::command(async)]
pub fn db_close(db: State<'_, Db>) {
    db.lock().take();
}

#[tauri::command(async)]
pub fn db_query(
    db: State<'_, Db>,
    sql: String,
    params: Vec<Value>,
) -> std::result::Result<Vec<Map<String, Value>>, String> {
    db.query(&sql, params).map_err(text)
}

#[tauri::command(async)]
pub fn db_write(db: State<'_, Db>, statements: Vec<Statement>) -> std::result::Result<(), String> {
    db.write(statements).map_err(text)
}

#[tauri::command(async)]
pub fn db_snapshot(db: State<'_, Db>, to: String) -> std::result::Result<(), String> {
    db.snapshot(&to).map_err(text)
}

#[tauri::command(async)]
pub fn db_replace(db: State<'_, Db>, from: String) -> std::result::Result<(), String> {
    db.replace(&from).map_err(text)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn statement(sql: &str, params: Value) -> Statement {
        Statement {
            sql: sql.into(),
            params: params.as_array().unwrap().clone(),
        }
    }

    #[test]
    fn writes_roll_back_and_bad_databases_are_refused() {
        let dir = tempfile::tempdir().unwrap();
        let db = Db::new(Storage::new(dir.path().into()));
        db.open().unwrap();
        db.write(vec![
            statement("PRAGMA user_version = 12", json!([])),
            statement("CREATE TABLE t (a TEXT, b REAL)", json!([])),
            statement("INSERT INTO t VALUES (?, ?)", json!(["📓", 1])),
        ])
        .unwrap();
        assert!(db
            .write(vec![
                statement("DELETE FROM t", json!([])),
                statement("INSERT INTO nope VALUES (1)", json!([]))
            ])
            .is_err());
        db.snapshot("copy.db").unwrap();
        db.write(vec![statement("DELETE FROM t", json!([]))])
            .unwrap();
        db.replace("copy.db").unwrap();

        fs::write(dir.path().join("bad.db"), [7u8; 8192]).unwrap();
        assert!(db.replace("bad.db").is_err());
        assert_eq!(
            json!(db.query("SELECT * FROM t", vec![]).unwrap()),
            json!([{ "a": "📓", "b": 1.0 }])
        );
        assert_eq!(
            json!(db.query("PRAGMA user_version", vec![]).unwrap()),
            json!([{ "user_version": 12 }])
        );
    }

    #[test]
    fn finds_the_database_again_after_stopping_while_it_was_replaced() {
        let dir = tempfile::tempdir().unwrap();
        let db = Db::new(Storage::new(dir.path().into()));
        db.open().unwrap();
        db.write(vec![statement("CREATE TABLE kept (a TEXT)", json!([]))])
            .unwrap();
        db.lock().take();
        let live = dir.path().join(DB_PATH);
        fs::rename(&live, with_suffix(&live, ASIDE)).unwrap();
        db.open().unwrap();
        assert!(db.query("SELECT * FROM kept", vec![]).is_ok());
        assert!(!with_suffix(&live, ASIDE).exists());
    }

    /// ONESPACE_BACKUPS is a folder of backups from the Kotlin app. They are only read.
    #[test]
    fn opens_real_backups() {
        let Ok(folder) = std::env::var("ONESPACE_BACKUPS") else {
            return;
        };
        let mut found = 0;
        for entry in fs::read_dir(folder).unwrap() {
            let path = entry.unwrap().path();
            if path.extension().is_none_or(|e| e != "zip") {
                continue;
            }
            found += 1;
            let dir = tempfile::tempdir().unwrap();
            let storage = || Storage::new(dir.path().into());
            fs::copy(&path, dir.path().join("in.zip")).unwrap();
            crate::archive::extract(&storage(), "in.zip", "in").unwrap();
            let manifest: Value =
                serde_json::from_slice(&fs::read(dir.path().join("in/manifest.json")).unwrap())
                    .unwrap();
            let db = Db::new(storage());
            db.open().unwrap();
            db.replace("in/database/onespace.db").unwrap();
            let pages = db
                .query(
                    "SELECT count(*) AS n FROM pages WHERE trashedAt IS NULL",
                    vec![],
                )
                .unwrap();
            assert_eq!(pages[0]["n"], manifest["pages"]);
            assert!(db
                .query("PRAGMA foreign_key_check", vec![])
                .unwrap()
                .is_empty());
            // Every value can be read, the megabytes of handwriting included.
            db.query("SELECT * FROM pages", vec![]).unwrap();
            db.query("SELECT * FROM blocks", vec![]).unwrap();
        }
        assert!(found > 0);
    }
}
