//! The boot page.
//!
//! The BEAM takes seconds to come up — more on a 32-bit school laptop — and the
//! browser is the only UI, so a click that produces nothing for four seconds
//! reads as "broken" and invites the child to click four more times.
//!
//! `file://` cannot solve this: `location.origin` is `"null"` there, a static
//! file cannot know the saved browser port, and probing
//! `http://127.0.0.1:4000` blind would happily adopt some other local service.
//! So the shell serves one page from its own loopback listener and redirects
//! when the BEAM says it is ready.
//!
//! The same listener doubles as the update beacon: during an update the BEAM is
//! dead, and a tab that was already open needs *something* to poll. Rust calls
//! [`BootServer::clear_ready`] before the swap and [`BootServer::set_ready`]
//! after the new release boots, so an in-page overlay can wait it out and
//! `location.replace` back into the app.
//!
//! Deliberately dependency-free: `std::net`, one thread per request, no parsing
//! beyond the request line. It listens on 127.0.0.1 only, serves two paths, and
//! returns 404 for everything else.

use std::io::{BufRead, BufReader, Write};
use std::net::{SocketAddr, TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

pub struct BootServer {
    addr: SocketAddr,
    state: Arc<State>,
}

pub fn browser_url(local: Option<String>, boot: Option<&BootServer>) -> Option<String> {
    local.or_else(|| boot.map(BootServer::url))
}
struct State {
    port: u16,
    ready_url: Mutex<Option<String>>,
    stop: AtomicBool,
}

impl BootServer {
    pub fn start(port: u16) -> std::io::Result<Self> {
        let listener = TcpListener::bind(("127.0.0.1", 0))?;
        let addr = listener.local_addr()?;
        let state = Arc::new(State {
            port,
            ready_url: Mutex::new(None),
            stop: AtomicBool::new(false),
        });

        let serving = state.clone();
        std::thread::Builder::new()
            .name("dojo-boot-page".into())
            .spawn(move || serve(listener, serving))?;

        Ok(Self { addr, state })
    }

    /// What the shell opens at launch, and what the tray reopens while booting.
    pub fn url(&self) -> String {
        format!("http://{}/", self.addr)
    }

    pub fn set_ready(&self, url: &str) {
        *self.state.ready_url.lock().unwrap() = Some(url.to_string());
    }

    /// Used before an update swap: the page keeps polling instead of following
    /// a URL that is about to stop existing.
    pub fn clear_ready(&self) {
        *self.state.ready_url.lock().unwrap() = None;
    }

    pub fn shutdown(&self) {
        self.state.stop.store(true, Ordering::SeqCst);
    }
}

impl Drop for BootServer {
    fn drop(&mut self) {
        self.shutdown();
    }
}

fn serve(listener: TcpListener, state: Arc<State>) {
    for stream in listener.incoming() {
        if state.stop.load(Ordering::SeqCst) {
            return;
        }

        if let Ok(stream) = stream {
            let state = state.clone();
            let _ = std::thread::Builder::new()
                .name("dojo-boot-page-req".into())
                .spawn(move || respond(stream, &state));
        }
    }
}

fn respond(mut stream: TcpStream, state: &State) {
    let _ = stream.set_read_timeout(Some(Duration::from_millis(500)));
    let _ = stream.set_write_timeout(Some(Duration::from_millis(500)));

    let Ok(copy) = stream.try_clone() else {
        return;
    };
    let mut reader = BufReader::new(copy);

    let mut request_line = String::new();
    if reader.read_line(&mut request_line).is_err() {
        return;
    }

    // Drain headers, bounded: a browser sends a handful of lines, and anything
    // that keeps talking on this socket is not a browser.
    for _ in 0..32 {
        let mut line = String::new();

        match reader.read_line(&mut line) {
            Ok(0) => break,
            Ok(_) if line == "\r\n" || line == "\n" => break,
            Ok(_) => continue,
            Err(_) => break,
        }
    }

    let path = request_line.split_whitespace().nth(1).unwrap_or("/");

    let (status, content_type, body) = match path {
        "/status" => ("200 OK", "application/json", status_json(state)),
        "/" => ("200 OK", "text/html; charset=utf-8", LOADER.to_string()),
        _ => (
            "404 Not Found",
            "text/plain; charset=utf-8",
            "not found".to_string(),
        ),
    };

    let response = format!(
        "HTTP/1.1 {status}\r\n\
         Content-Type: {content_type}\r\n\
         Content-Length: {}\r\n\
         Cache-Control: no-store\r\n\
         Access-Control-Allow-Origin: http://127.0.0.1:{}\r\n\
         Connection: close\r\n\r\n{body}",
        body.len(),
        state.port
    );

    let _ = stream.write_all(response.as_bytes());
    let _ = stream.flush();
}

fn status_json(state: &State) -> String {
    match state.ready_url.lock().unwrap().as_ref() {
        Some(url) => format!("{{\"ready\":true,\"url\":\"{url}\"}}"),
        None => "{\"ready\":false}".to_string(),
    }
}

const LOADER: &str = r#"<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>PaperLand Dojo</title>
<style>
  :root { color-scheme: light dark; }
  html, body { height: 100%; margin: 0; }
  body {
    display: grid; place-items: center;
    font: 16px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif;
    background: Canvas; color: CanvasText;
  }
  main { text-align: center; padding: 2rem; }
  .dot {
    width: 14px; height: 14px; margin: 0 auto 1.25rem;
    border-radius: 50%; background: #f0a23c;
    animation: breathe 1.6s ease-in-out infinite;
  }
  @keyframes breathe { 0%,100% { opacity:.35; transform:scale(.85) } 50% { opacity:1; transform:scale(1) } }
  h1 { font-size: 1.1rem; font-weight: 600; margin: 0 0 .35rem; }
  p { margin: 0; opacity: .7; font-size: .9rem; }
  @media (prefers-reduced-motion: reduce) { .dot { animation: none; opacity: 1 } }
</style>
</head>
<body>
<main>
  <div class="dot" aria-hidden="true"></div>
  <h1>Waking up PaperLand&hellip;</h1>
  <p id="hint">This usually takes a few seconds.</p>
</main>
<script>
  var started = Date.now();
  function poll() {
    fetch('/status', { cache: 'no-store' })
      .then(function (r) { return r.json(); })
      .then(function (s) {
        if (s && s.ready && s.url) { location.replace(s.url); return; }
        if (Date.now() - started > 45000) {
          document.getElementById('hint').textContent =
            "Still starting. If this sits here, close this tab and open PaperLand from the Start menu.";
        }
        setTimeout(poll, 250);
      })
      .catch(function () { setTimeout(poll, 500); });
  }
  poll();
</script>
</body>
</html>
"#;

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Read;

    fn get(addr: SocketAddr, path: &str) -> (String, String) {
        let mut stream = TcpStream::connect(addr).expect("connect");
        stream
            .write_all(format!("GET {path} HTTP/1.1\r\nHost: localhost\r\n\r\n").as_bytes())
            .expect("write");

        let mut response = String::new();
        stream.read_to_string(&mut response).expect("read");

        let (head, body) = response.split_once("\r\n\r\n").expect("split");
        (head.to_string(), body.to_string())
    }

    #[test]
    fn missing_loader_waits_for_the_bound_endpoint() {
        assert_eq!(browser_url(None, None), None);
        let url = "http://127.0.0.1:4001/welcome".to_string();
        assert_eq!(browser_url(Some(url.clone()), None), Some(url));
    }
    #[test]
    fn serves_the_loader_and_flips_status_when_the_beam_is_ready() {
        let server = BootServer::start(4000).expect("boot server");
        let addr = server.addr;
        assert_eq!(browser_url(None, Some(&server)), Some(server.url()));

        let (head, body) = get(addr, "/");
        assert!(head.starts_with("HTTP/1.1 200"), "{head}");
        assert!(head.contains("text/html"), "{head}");
        assert!(body.contains("Waking up PaperLand"), "{body}");

        let (head, body) = get(addr, "/status");
        assert!(head.contains("application/json"), "{head}");
        assert!(
            head.contains("Access-Control-Allow-Origin: http://127.0.0.1:4000"),
            "{head}"
        );
        assert_eq!(body, "{\"ready\":false}");

        server.set_ready("http://127.0.0.1:4000/welcome");

        let (_, body) = get(addr, "/status");
        assert_eq!(body, "{\"ready\":true,\"url\":\"http://127.0.0.1:4000/welcome\"}");

        // During an update swap the page must go back to waiting.
        server.clear_ready();
        let (_, body) = get(addr, "/status");
        assert_eq!(body, "{\"ready\":false}");

        let (head, _) = get(addr, "/nope");
        assert!(head.starts_with("HTTP/1.1 404"), "{head}");
    }
}
