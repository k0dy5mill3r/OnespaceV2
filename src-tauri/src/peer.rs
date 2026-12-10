use crate::Result;
use serde::Serialize;
use std::{
    collections::HashMap,
    io::{BufRead, BufReader, Read, Write},
    net::{IpAddr, SocketAddr, TcpListener, TcpStream, ToSocketAddrs, UdpSocket},
    sync::{
        atomic::{AtomicBool, AtomicU32, AtomicUsize, Ordering},
        mpsc, Arc, Mutex,
    },
    thread,
    time::Duration,
};
use tauri::{
    ipc::{Channel, InvokeBody, Request, Response},
    State,
};

// A very small HTTP server and client, for syncing with another device on the same network. They only carry
// messages: what's in them, and who may send them, is decided in src/data/sync/peer.ts.

const MAX_HEAD: u64 = 16 << 10;
const MAX_BODY: u64 = 64 << 20;
const MAX_CONNECTIONS: usize = 4;
const IDLE: Duration = Duration::from_secs(30);
/// A merge on the other side can take a while.
const ANSWER: Duration = Duration::from_secs(180);

#[derive(Default)]
pub struct Peer {
    waiting: Arc<Waiting>,
    running: Mutex<Option<(Arc<AtomicBool>, SocketAddr)>>,
}

/// What was asked, and where the answer goes.
type Asked = (Vec<u8>, mpsc::Sender<(u16, Vec<u8>)>);

#[derive(Default)]
struct Waiting {
    next: AtomicU32,
    requests: Mutex<HashMap<u32, Asked>>,
}

#[derive(Clone, Serialize)]
pub struct Incoming {
    id: u32,
    method: String,
    path: String,
    auth: String,
}

/// The local network, this computer, or a tailnet. Never the open internet.
fn is_near(ip: IpAddr) -> bool {
    match ip.to_canonical() {
        IpAddr::V4(v4) => {
            let [a, b, ..] = v4.octets();
            v4.is_private()
                || v4.is_loopback()
                || v4.is_link_local()
                || (a == 100 && (64..128).contains(&b))
        }
        IpAddr::V6(v6) => {
            let first = v6.segments()[0];
            v6.is_loopback() || first & 0xfe00 == 0xfc00 || first & 0xffc0 == 0xfe80
        }
    }
}

struct Message {
    first: String,
    auth: String,
    body: Vec<u8>,
}

fn read_message(stream: &TcpStream) -> Result<Message> {
    let mut reader = BufReader::new(stream);
    let mut head = (&mut reader).take(MAX_HEAD);
    let mut line = || -> Result<String> {
        let mut text = String::new();
        head.read_line(&mut text)?;
        if !text.ends_with('\n') {
            return Err("The connection was cut off.".into());
        }
        Ok(text.trim_end().to_owned())
    };
    let first = line()?;
    let (mut auth, mut length) = (String::new(), 0);
    loop {
        let header = line()?;
        if header.is_empty() {
            break;
        }
        let (name, value) = header.split_once(':').unwrap_or_default();
        match name.to_ascii_lowercase().as_str() {
            "x-onespace" => auth = value.trim().to_owned(),
            "content-length" => length = value.trim().parse::<u64>()?,
            "transfer-encoding" => return Err("Chunked messages aren't supported.".into()),
            _ => {}
        }
    }
    if length > MAX_BODY {
        return Err("The message is too large.".into());
    }
    let mut body = vec![];
    reader.take(length).read_to_end(&mut body)?;
    if body.len() as u64 != length {
        return Err("The connection was cut off.".into());
    }
    Ok(Message { first, auth, body })
}

fn answer(mut stream: TcpStream, waiting: &Waiting, notify: &dyn Fn(Incoming)) -> Result<()> {
    stream.set_read_timeout(Some(IDLE))?;
    stream.set_write_timeout(Some(IDLE))?;
    let message = read_message(&stream)?;
    let mut words = message.first.split(' ');
    let (method, path) = (
        words.next().unwrap_or_default(),
        words.next().unwrap_or_default(),
    );
    let (status, body) = if message.auth.is_empty() || !path.starts_with("/sync/") {
        (404, vec![])
    } else {
        let id = waiting.next.fetch_add(1, Ordering::Relaxed);
        let (reply, replied) = mpsc::channel();
        waiting
            .requests
            .lock()
            .unwrap()
            .insert(id, (message.body, reply));
        notify(Incoming {
            id,
            method: method.to_owned(),
            path: path.to_owned(),
            auth: message.auth,
        });
        let result = replied.recv_timeout(ANSWER);
        waiting.requests.lock().unwrap().remove(&id);
        result.unwrap_or((503, vec![]))
    };
    write!(
        stream,
        "HTTP/1.1 {status} Onespace\r\nContent-Type: application/octet-stream\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        body.len()
    )?;
    stream.write_all(&body)?;
    Ok(stream.flush()?)
}

fn listen(
    listener: TcpListener,
    stop: Arc<AtomicBool>,
    waiting: Arc<Waiting>,
    notify: impl Fn(Incoming) + Clone + Send + 'static,
) {
    let open = Arc::new(AtomicUsize::new(0));
    for stream in listener.incoming() {
        if stop.load(Ordering::Relaxed) {
            break;
        }
        let Ok(stream) = stream else { continue };
        let near = stream.peer_addr().is_ok_and(|a| is_near(a.ip()));
        if !near || open.load(Ordering::Relaxed) >= MAX_CONNECTIONS {
            continue;
        }
        open.fetch_add(1, Ordering::Relaxed);
        let (open, waiting, notify) = (open.clone(), waiting.clone(), notify.clone());
        thread::spawn(move || {
            let _ = answer(stream, &waiting, &notify);
            open.fetch_sub(1, Ordering::Relaxed);
        });
    }
}

fn request(
    address: &str,
    method: &str,
    path: &str,
    auth: &str,
    body: &[u8],
) -> Result<(u16, Vec<u8>)> {
    let found: Vec<_> = address
        .to_socket_addrs()?
        .filter(|a| is_near(a.ip()))
        .collect();
    let Some(mut stream) = found
        .iter()
        .find_map(|a| TcpStream::connect_timeout(a, Duration::from_secs(5)).ok())
    else {
        return Err("No answer. Check that it's on and on the same network.".into());
    };
    stream.set_read_timeout(Some(ANSWER))?;
    stream.set_write_timeout(Some(IDLE))?;
    write!(
        stream,
        "{method} {path} HTTP/1.1\r\nHost: {address}\r\nX-Onespace: {auth}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        body.len()
    )?;
    stream.write_all(body)?;
    let reply = read_message(&stream)?;
    let status = reply.first.split(' ').nth(1).unwrap_or_default().parse()?;
    Ok((status, reply.body))
}

/// This computer's addresses: how it would reach the local network, and a tailnet. Nothing is sent.
fn addresses() -> Vec<String> {
    let mut out = vec![];
    for probe in ["192.168.255.254:9", "8.8.8.8:9", "100.100.100.100:9"] {
        let own = UdpSocket::bind("0.0.0.0:0")
            .and_then(|s| s.connect(probe).and_then(|()| s.local_addr()));
        if let Ok(ip) = own.map(|a| a.ip()) {
            if is_near(ip) && !ip.is_loopback() && !out.contains(&ip.to_string()) {
                out.push(ip.to_string());
            }
        }
    }
    out
}

impl Peer {
    fn stop(&self) {
        if let Some((stop, address)) = self.running.lock().unwrap().take() {
            stop.store(true, Ordering::Relaxed);
            // Wakes the listener, which then sees it should end.
            let _ = TcpStream::connect_timeout(&address, Duration::from_secs(1));
        }
    }
}

type Reply<T> = std::result::Result<T, String>;

#[tauri::command(async)]
pub fn peer_serve(peer: State<Peer>, port: u16, requests: Channel<Incoming>) -> Reply<Vec<String>> {
    peer.stop();
    let mut bound = TcpListener::bind(("0.0.0.0", port));
    // The one just stopped needs a moment to let go of the port.
    for _ in 0..10 {
        if bound.is_ok() {
            break;
        }
        thread::sleep(Duration::from_millis(100));
        bound = TcpListener::bind(("0.0.0.0", port));
    }
    let listener = bound.map_err(|e| format!("Port {port} can't be used: {e}"))?;
    let stop = Arc::new(AtomicBool::new(false));
    let local = SocketAddr::from(([127, 0, 0, 1], port));
    *peer.running.lock().unwrap() = Some((stop.clone(), local));
    let waiting = peer.waiting.clone();
    thread::spawn(move || {
        listen(listener, stop, waiting, move |r| {
            let _ = requests.send(r);
        })
    });
    Ok(addresses())
}

#[tauri::command(async)]
pub fn peer_stop(peer: State<Peer>) {
    peer.stop();
}

#[tauri::command(async)]
pub fn peer_body(peer: State<Peer>, id: u32) -> Reply<Response> {
    let mut requests = peer.waiting.requests.lock().unwrap();
    let body = requests.get_mut(&id).map(|r| std::mem::take(&mut r.0));
    body.map(Response::new)
        .ok_or_else(|| "That request is over.".into())
}

fn header<'a>(request: &'a Request, name: &str) -> Reply<&'a str> {
    let value = request.headers().get(name).and_then(|v| v.to_str().ok());
    value.ok_or_else(|| format!("{name} is missing."))
}
fn raw<'a>(request: &'a Request) -> Reply<&'a [u8]> {
    match request.body() {
        InvokeBody::Raw(bytes) => Ok(bytes),
        InvokeBody::Json(_) => Err("Bytes expected.".into()),
    }
}

#[tauri::command(async)]
pub fn peer_reply(peer: State<Peer>, request: Request) -> Reply<()> {
    let id: u32 = header(&request, "x-id")?.parse().map_err(|_| "Bad id.")?;
    let status: u16 = header(&request, "x-status")?
        .parse()
        .map_err(|_| "Bad status.")?;
    let body = raw(&request)?.to_vec();
    if let Some((_, reply)) = peer.waiting.requests.lock().unwrap().remove(&id) {
        let _ = reply.send((status, body));
    }
    Ok(())
}

/// The reply's status as two bytes, then its body.
#[tauri::command(async)]
pub fn peer_request(request: Request) -> Reply<Response> {
    let [address, method, path, auth] =
        ["x-address", "x-method", "x-path", "x-auth"].map(|name| header(&request, name));
    let (status, body) = self::request(address?, method?, path?, auth?, raw(&request)?)
        .map_err(|e| e.to_string())?;
    Ok(Response::new([&status.to_be_bytes()[..], &body].concat()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_near_addresses() {
        for (ip, near) in [
            ("192.168.1.4", true),
            ("10.0.0.2", true),
            ("172.20.1.1", true),
            ("127.0.0.1", true),
            ("100.101.2.3", true),
            ("fd7a:115c:a1e0::1", true),
            ("::ffff:192.168.1.4", true),
            ("100.128.0.1", false),
            ("8.8.8.8", false),
            ("172.32.0.1", false),
            ("2606:4700::1", false),
        ] {
            assert_eq!(is_near(ip.parse().unwrap()), near, "{ip}");
        }
    }

    #[test]
    fn carries_messages_both_ways() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap().to_string();
        let (stop, waiting) = (
            Arc::new(AtomicBool::new(false)),
            Arc::new(Waiting::default()),
        );
        let shared = waiting.clone();
        thread::spawn(move || {
            listen(listener, stop, waiting, move |r| {
                let (body, reply) = shared.requests.lock().unwrap().remove(&r.id).unwrap();
                let text = format!("{} {} {} {}", r.method, r.path, r.auth, body.len());
                reply.send((200, text.into_bytes())).unwrap();
            })
        });
        let big = vec![7; 3 << 20];
        let (status, body) = request(&address, "POST", "/sync/merge", "key", &big).unwrap();
        assert_eq!(
            (status, body),
            (200, b"POST /sync/merge key 3145728".to_vec())
        );
        assert_eq!(
            request(&address, "GET", "/other", "key", &[]).unwrap().0,
            404
        );
        assert_eq!(
            request(&address, "GET", "/sync/manifest", "", &[])
                .unwrap()
                .0,
            404
        );

        // Too large to accept, and nothing at all.
        let mut stream = TcpStream::connect(&address).unwrap();
        write!(
            stream,
            "PUT /sync/x HTTP/1.1\r\nContent-Length: 999999999999\r\n\r\n"
        )
        .unwrap();
        let mut left = vec![];
        let _ = stream.read_to_end(&mut left);
        assert!(left.is_empty());
        assert!(request("8.8.8.8:80", "GET", "/sync/manifest", "key", &[]).is_err());
    }
}
