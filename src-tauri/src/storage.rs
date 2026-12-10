use crate::Result;
use std::{fs, path::PathBuf};

/// Onespace's private folder. Paths from the app are relative to it and can't leave it.
pub struct Storage {
    pub root: PathBuf,
}

impl Storage {
    pub fn new(root: PathBuf) -> Self {
        Self { root }
    }

    /// The same rules as `safePath` in src/platform/shared.ts.
    pub fn resolve(&self, path: &str) -> Result<PathBuf> {
        let unsafe_part = |part: &str| matches!(part, "" | "." | "..");
        if path.contains(['\\', ':', '\0']) || path.split('/').any(unsafe_part) {
            return Err(format!("Unsafe path: {path}").into());
        }
        Ok(path
            .split('/')
            .fold(self.root.clone(), |dir, part| dir.join(part)))
    }

    /// Like [`Storage::resolve`], creating the folders above the file.
    pub fn resolve_for_write(&self, path: &str) -> Result<PathBuf> {
        let file = self.resolve(path)?;
        if let Some(parent) = file.parent() {
            fs::create_dir_all(parent)?;
        }
        Ok(file)
    }
}
