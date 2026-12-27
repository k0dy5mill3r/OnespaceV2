use crate::{show_window, storage::Storage, Result};
use reqwest::{header, Client, Method, Url};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    fs::{self, File},
    io::{BufRead, BufReader, Read, Write},
    net::{Ipv4Addr, SocketAddr, TcpListener, TcpStream},
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc, Arc, Mutex,
    },
    thread,
    time::Duration,
};
use tauri::{AppHandle, State};

// HTTPS to Google and Microsoft, and the address their sign-in pages send the browser back to. What's asked of them
// is decided in src/data/sync/auth.ts and stores.ts.

type Reply<T> = std::result::Result<T, String>;

// ---------- Requests

const HOSTS: [&str; 4] = [
    "graph.microsoft.com",
    "login.microsoftonline.com",
    "oauth2.googleapis.com",
    "www.googleapis.com",
];

/// The same rule as `cloudAddress` in src/platform/shared.ts.
fn cloud_address(url: &str) -> Result<Url> {
    let url = Url::parse(url)?;
    let known = url.host_str().is_some_and(|h| HOSTS.contains(&h)) && url.port().is_none();
    if url.scheme() != "https" || !known || !url.username().is_empty() || url.password().is_some() {
        return Err("That isn't a cloud service Onespace uses.".into());
    }
    Ok(url)
}

#[derive(Deserialize)]
pub struct CloudRequest {
    method: String,
    url: String,
    headers: HashMap<String, String>,
    text: Option<String>,
    file: Option<String>,
    to: Option<String>,
}

#[derive(Serialize)]
pub struct CloudReply {
    status: u16,
    location: String,
    text: String,
}

/// Follows redirects, without sending the token on to another server.
pub struct Cloud(Client);

impl Cloud {
    pub fn new() -> Result<Self> {
        Ok(Self(
            Client::builder()
                .https_only(true)
                .connect_timeout(Duration::from_secs(15))
                .read_timeout(Duration::from_secs(60))
                .build()?,
        ))
    }
}

async fn send(client: &Client, storage: &Storage, request: CloudRequest) -> Result<CloudReply> {
    let method = Method::from_bytes(request.method.as_bytes())?;
    let mut ready = client.request(method, cloud_address(&request.url)?);
    for (name, value) in request.headers {
        ready = ready.header(name, value);
    }
    if let Some(file) = request.file {
        ready = ready.body(fs::read(storage.resolve(&file)?)?);
    } else if let Some(text) = request.text {
        ready = ready.body(text);
    }
    let mut reply = ready.send().await?;
    let status = reply.status();
    let location = reply.headers().get(header::LOCATION);
    let location = location.and_then(|v| v.to_str().ok()).unwrap_or_default();
    let location = location.to_owned();
    let text = match request.to {
        Some(to) if status.is_success() => {
            let mut file = File::create(storage.resolve_for_write(&to)?)?;
            while let Some(chunk) = reply.chunk().await? {
                file.write_all(&chunk)?;
            }
            String::new()
        }
        _ => reply.text().await?,
    };
    Ok(CloudReply {
        status: status.as_u16(),
        location,
        text,
    })
}

#[tauri::command]
pub async fn cloud_request(
    cloud: State<'_, Cloud>,
    storage: State<'_, Storage>,
    request: CloudRequest,
) -> Reply<CloudReply> {
    send(&cloud.0, &storage, request).await.map_err(|error| {
        // Its own words have the whole address in them.
        match error.downcast_ref::<reqwest::Error>() {
            Some(_) => "The cloud can't be reached. Check the internet connection.".into(),
            None => error.to_string(),
        }
    })
}

// ---------- A page's title

/// The same rule as `pageAddress` in src/platform/shared.ts: on the internet, not this device or the local network.
fn page_address(url: &Url) -> bool {
    let host = url.host_str().unwrap_or_default();
    let local = match host.parse::<Ipv4Addr>() {
        Ok(ip) => {
            let [a, b, ..] = ip.octets();
            ip.is_unspecified()
                || ip.is_loopback()
                || ip.is_private()
                || ip.is_link_local()
                || (a == 100 && (64..=127).contains(&b))
        }
        // IPv6 addresses come in brackets.
        Err(_) => {
            host.is_empty()
                || host.starts_with('[')
                || host == "localhost"
                || host.ends_with(".localhost")
                || host.ends_with(".local")
                || !host.contains('.')
        }
    };
    matches!(url.scheme(), "http" | "https")
        && !local
        && url.username().is_empty()
        && url.password().is_none()
}

const PAGE_HEAD: usize = 512 << 10;

async fn read_page(url: &str) -> Result<Option<String>> {
    let url = Url::parse(url)?;
    if !page_address(&url) {
        return Ok(None);
    }
    let client = Client::builder()
        // Shops send a page without its title to clients that don't look like a browser.
        .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36")
        .redirect(reqwest::redirect::Policy::custom(|attempt| {
            if attempt.previous().len() >= 5 || !page_address(attempt.url()) {
                attempt.stop()
            } else {
                attempt.follow()
            }
        }))
        .connect_timeout(Duration::from_secs(8))
        .timeout(Duration::from_secs(12))
        .build()?;
    let mut reply = client
        .get(url)
        .header(header::ACCEPT, "text/html")
        .send()
        .await?;
    let html = reply
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .is_none_or(|v| v.contains("html"));
    if !reply.status().is_success() || !html {
        return Ok(None);
    }
    let mut head = Vec::new();
    while let Some(chunk) = reply.chunk().await? {
        head.extend_from_slice(&chunk);
        if head.len() >= PAGE_HEAD || head.windows(7).any(|w| w.eq_ignore_ascii_case(b"</head>")) {
            break;
        }
    }
    head.truncate(PAGE_HEAD);
    Ok(Some(String::from_utf8_lossy(&head).into_owned()))
}

/// The start of a web page, for its title; None when it can't be had.
#[tauri::command]
pub async fn web_page(url: String) -> Option<String> {
    read_page(&url).await.ok().flatten()
}

// ---------- Signing in

const PAGE: &str = "<!doctype html><meta charset=utf-8><title>Onespace</title><body style='font:18px system-ui;text-align:center;margin-top:20vh'>You can close this page and go back to Onespace.";

struct Waiting {
    stop: Arc<AtomicBool>,
    address: SocketAddr,
    back: Option<mpsc::Receiver<String>>,
}

impl Drop for Waiting {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Relaxed);
        // Wakes the listener, which then sees it should end.
        let _ = TcpStream::connect_timeout(&self.address, Duration::from_secs(1));
    }
}

#[derive(Default)]
pub struct SignIn(Mutex<Option<Waiting>>);

/// The path the browser asks for, if it's the answer to a sign-in. Browsers also ask for an icon.
fn answer(mut stream: TcpStream) -> Result<Option<String>> {
    stream.set_read_timeout(Some(Duration::from_secs(10)))?;
    stream.set_write_timeout(Some(Duration::from_secs(10)))?;
    let mut lines = BufReader::new(&stream).take(32 << 10).lines();
    let first = lines.next().ok_or("Nothing was asked.")??;
    for line in lines {
        if line?.is_empty() {
            break;
        }
    }
    let path = first
        .strip_prefix("GET ")
        .and_then(|rest| rest.split(' ').next())
        .filter(|path| path.starts_with("/?") && path.contains("state="));
    let (status, page) = match path {
        Some(_) => ("200 OK", PAGE),
        None => ("404 Not Found", ""),
    };
    let sent = write!(
        stream,
        "HTTP/1.1 {status}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{page}",
        page.len()
    );
    // The sign-in worked, even if the browser didn't wait for the page.
    drop(sent);
    Ok(path.map(str::to_owned))
}

fn listen() -> Result<Waiting> {
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0))?;
    let address = listener.local_addr()?;
    let stop = Arc::new(AtomicBool::new(false));
    let (found, back) = mpsc::channel();
    let stopped = stop.clone();
    thread::spawn(move || {
        for stream in listener.incoming() {
            if stopped.load(Ordering::Relaxed) {
                break;
            }
            let Ok(stream) = stream else { continue };
            let found = found.clone();
            // Browsers also open connections they don't use, which mustn't hold up the one that counts.
            thread::spawn(move || {
                if let Ok(Some(path)) = answer(stream) {
                    let _ = found.send(path);
                }
            });
        }
    });
    Ok(Waiting {
        stop,
        address,
        back: Some(back),
    })
}

/// Starts waiting for the browser, and returns the port.
#[tauri::command(async)]
pub fn sign_in_listen(sign_in: State<SignIn>) -> Reply<u16> {
    let waiting = listen().map_err(|e| e.to_string())?;
    let port = waiting.address.port();
    *sign_in.0.lock().unwrap() = Some(waiting);
    Ok(port)
}

/// None when it was cancelled.
#[tauri::command]
pub async fn sign_in_wait(app: AppHandle, sign_in: State<'_, SignIn>) -> Reply<Option<String>> {
    let back = sign_in
        .0
        .lock()
        .unwrap()
        .as_mut()
        .and_then(|w| w.back.take());
    let Some(back) = back else { return Ok(None) };
    let path = tauri::async_runtime::spawn_blocking(move || back.recv().ok())
        .await
        .map_err(|e| e.to_string())?;
    if path.is_some() {
        show_window(&app);
    }
    Ok(path)
}

#[tauri::command(async)]
pub fn sign_in_cancel(sign_in: State<SignIn>) {
    sign_in.0.lock().unwrap().take();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_known_services() {
        for (url, ok) in [
            ("https://graph.microsoft.com/v1.0/me", true),
            ("https://www.googleapis.com/drive/v3/files?q=a", true),
            ("http://www.googleapis.com/", false),
            ("https://www.googleapis.com:8443/", false),
            ("https://www.googleapis.com.example.com/", false),
            ("https://graph.microsoft.com@example.com/", false),
            ("https://me@graph.microsoft.com/", false),
            ("https://127.0.0.1/", false),
        ] {
            assert_eq!(cloud_address(url).is_ok(), ok, "{url}");
        }
    }

    fn visit(address: SocketAddr, path: &str) -> String {
        let mut stream = TcpStream::connect(address).unwrap();
        write!(stream, "GET {path} HTTP/1.1\r\nHost: localhost\r\n\r\n").unwrap();
        let mut reply = String::new();
        stream.read_to_string(&mut reply).unwrap();
        reply
    }

    #[test]
    fn hears_the_browser_come_back() {
        let mut waiting = listen().unwrap();
        let back = waiting.back.take().unwrap();
        // One that's never used, as browsers do.
        let _idle = TcpStream::connect(waiting.address).unwrap();
        assert!(visit(waiting.address, "/favicon.ico").starts_with("HTTP/1.1 404"));
        assert!(visit(waiting.address, "/?code=a&state=b").contains("go back to Onespace"));
        assert_eq!(back.recv().unwrap(), "/?code=a&state=b");
    }

    #[test]
    fn stops_waiting_when_cancelled() {
        let mut waiting = listen().unwrap();
        let back = waiting.back.take().unwrap();
        drop(waiting);
        assert!(back.recv_timeout(Duration::from_secs(5)).is_err());
    }
}
