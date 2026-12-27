//! Secrets in the system's own store (Windows Credential Manager, the macOS Keychain) and Windows Hello.

use keyring::Entry;

const SERVICE: &str = "app.onespace.desktop";
/// Credential Manager keeps at most 2560 bytes for one entry, and a Microsoft refresh token can be longer.
const PART: usize = 2000;

fn entry(name: &str) -> keyring::Result<Entry> {
    Entry::new(SERVICE, name)
}

fn read(name: &str) -> keyring::Result<Option<String>> {
    match entry(name)?.get_secret() {
        Ok(bytes) => Ok(Some(String::from_utf8_lossy(&bytes).into_owned())),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(error) => Err(error),
    }
}

fn forget(name: &str) -> keyring::Result<()> {
    match entry(name)?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(error) => Err(error),
    }
}

/// `name` holds how many parts there are; `name.0`, `name.1`, … hold the value.
fn get(name: &str) -> keyring::Result<Option<String>> {
    let Some(count) = read(name)? else {
        return Ok(None);
    };
    let count: usize = count.parse().unwrap_or(0);
    let mut value = String::new();
    for i in 0..count {
        match read(&format!("{name}.{i}"))? {
            Some(part) => value.push_str(&part),
            None => return Ok(None),
        }
    }
    Ok(Some(value))
}

fn set(name: &str, value: Option<&str>) -> keyring::Result<()> {
    let old: usize = read(name)?.and_then(|c| c.parse().ok()).unwrap_or(0);
    let parts: Vec<&str> = match value {
        // Tokens and codes are ASCII, so cutting by bytes never splits a character; others are cut by character.
        Some(v) if v.is_ascii() => v
            .as_bytes()
            .chunks(PART)
            .map(|c| std::str::from_utf8(c).unwrap_or(""))
            .collect(),
        Some(v) => {
            let mut out = Vec::new();
            let mut start = 0;
            for (i, _) in v.char_indices() {
                if i - start >= PART / 4 {
                    out.push(&v[start..i]);
                    start = i;
                }
            }
            out.push(&v[start..]);
            out
        }
        None => Vec::new(),
    };
    if value.is_none() {
        forget(name)?;
    }
    for (i, part) in parts.iter().enumerate() {
        entry(&format!("{name}.{i}"))?.set_secret(part.as_bytes())?;
    }
    if value.is_some() {
        entry(name)?.set_secret(parts.len().to_string().as_bytes())?;
    }
    for i in parts.len()..old {
        forget(&format!("{name}.{i}"))?;
    }
    Ok(())
}

#[tauri::command]
pub async fn secret_get(name: String) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || get(&name).map_err(|e| e.to_string()))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn secret_set(name: String, value: Option<String>) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        set(&name, value.as_deref()).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(windows)]
mod hello {
    use windows::core::{factory, HSTRING};
    use windows::Security::Credentials::UI::{
        UserConsentVerificationResult, UserConsentVerifier, UserConsentVerifierAvailability,
    };
    use windows::Win32::Foundation::HWND;
    use windows::Win32::System::WinRT::IUserConsentVerifierInterop;
    use windows_future::IAsyncOperation;

    pub fn available() -> windows::core::Result<bool> {
        Ok(UserConsentVerifier::CheckAvailabilityAsync()?.join()?
            == UserConsentVerifierAvailability::Available)
    }

    /// Asks over the window, so the prompt doesn't open behind it.
    pub fn verify(window: isize, reason: &str) -> windows::core::Result<bool> {
        let interop = factory::<UserConsentVerifier, IUserConsentVerifierInterop>()?;
        let operation: IAsyncOperation<UserConsentVerificationResult> = unsafe {
            interop.RequestVerificationForWindowAsync(HWND(window as _), &HSTRING::from(reason))?
        };
        Ok(operation.join()? == UserConsentVerificationResult::Verified)
    }
}

/// Whether Windows Hello (face, fingerprint or the Windows PIN) is set up. Always false elsewhere.
#[tauri::command]
pub async fn hello_available() -> bool {
    #[cfg(windows)]
    return tauri::async_runtime::spawn_blocking(|| hello::available().unwrap_or(false))
        .await
        .unwrap_or(false);
    #[cfg(not(windows))]
    false
}

#[tauri::command]
pub async fn hello_verify(window: tauri::WebviewWindow, reason: String) -> Result<bool, String> {
    #[cfg(windows)]
    {
        let handle = window.hwnd().map_err(|e| e.to_string())?.0 as isize;
        tauri::async_runtime::spawn_blocking(move || {
            hello::verify(handle, &reason).map_err(|e| e.message())
        })
        .await
        .map_err(|e| e.to_string())?
    }
    #[cfg(not(windows))]
    {
        let _ = (window, reason);
        Ok(false)
    }
}
