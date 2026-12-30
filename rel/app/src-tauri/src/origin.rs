use std::fs;
use std::io::{self, ErrorKind};
use std::net::{Ipv4Addr, TcpListener};
use std::path::Path;

const PORTS: std::ops::RangeInclusive<u16> = 4000..=4031;

pub fn desktop_port(dir: &Path) -> io::Result<u16> {
    fs::create_dir_all(dir)?;
    let file = dir.join(if cfg!(debug_assertions) {
        "dev-port"
    } else {
        "http-port"
    });
    select(&file, |port| {
        TcpListener::bind((Ipv4Addr::UNSPECIFIED, port)).is_ok()
    })
}

fn select(file: &Path, available: impl Fn(u16) -> bool) -> io::Result<u16> {
    match fs::read_to_string(file) {
        Ok(saved) => {
            let port = saved
                .trim()
                .parse()
                .ok()
                .filter(|p| PORTS.contains(p))
                .ok_or_else(|| io::Error::new(ErrorKind::InvalidData, "Invalid saved PaperLand port"))?;
            if !available(port) {
                return Err(io::Error::new(ErrorKind::AddrInUse, format!(
                    "Port {port} is unavailable. Close the other app using it and reopen PaperLand. Your work stays at the same address."
                )));
            }
            Ok(port)
        }
        Err(e) if e.kind() == ErrorKind::NotFound => {
            let port = PORTS
                .into_iter()
                .find(|&port| available(port))
                .ok_or_else(|| io::Error::new(ErrorKind::AddrInUse, "No free PaperLand port (4000–4031)"))?;
            let tmp = file.with_extension("tmp");
            fs::write(&tmp, port.to_string())?;
            fs::rename(tmp, file)?;
            Ok(port)
        }
        Err(e) => Err(e),
    }
}

#[derive(Debug, PartialEq)]
pub enum Event {
    Ready(String, Option<String>),
    Network(Option<String>),
}

pub fn parse_event(message: &[u8], port: u16) -> Option<Event> {
    let value: serde_json::Value = serde_json::from_slice(message).ok()?;
    let local = format!("http://127.0.0.1:{port}/welcome");
    if value.get("local_url")?.as_str()? != local {
        return None;
    }
    let lan = match value.get("lan_url")? {
        serde_json::Value::Null => None,
        serde_json::Value::String(url) => {
            let host = url
                .strip_prefix("http://")?
                .strip_suffix(&format!(":{port}/welcome"))?;
            let ip = host.parse::<Ipv4Addr>().ok()?;
            if ip.is_loopback() || ip.is_unspecified() || ip.is_multicast() {
                return None;
            }
            Some(url.clone())
        }
        _ => return None,
    };
    match value.get("event")?.as_str()? {
        "ready" => Some(Event::Ready(local, lan)),
        "network" => Some(Event::Network(lan)),
        _ => None,
    }
}
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn network_changes_are_not_another_launch() {
        let local = "http://127.0.0.1:4002/welcome";
        let lan = "http://192.168.1.2:4002/welcome".to_owned();
        let event = |kind: &str, url: Option<String>| {
            let value = serde_json::json!({"event":kind, "local_url":local, "lan_url":url});
            parse_event(value.to_string().as_bytes(), 4002)
        };
        assert_eq!(event("ready", None), Some(Event::Ready(local.into(), None)));
        assert_eq!(
            event("network", Some(lan.clone())),
            Some(Event::Network(Some(lan)))
        );
        assert_eq!(event("network", None), Some(Event::Network(None)));
        assert_eq!(event("other", None), None);
        for bad in [
            "https://192.168.1.2:4002/welcome",
            "http://192.168.1.2:4000/welcome",
            local,
        ] {
            assert_eq!(event("network", Some(bad.to_owned())), None);
        }
        assert!(parse_event(
            br#"{"event":"ready","local_url":"https://127.0.0.1:4002/welcome","lan_url":null}"#,
            4002
        )
        .is_none());
    }
    #[test]
    fn fallback_is_an_origin_not_a_per_launch_preference() {
        let dir = std::env::temp_dir().join(format!("dojo-port-{}", std::process::id()));
        fs::create_dir(&dir).unwrap();
        let path = dir.join("port");
        assert!(select(&path, |_| false).is_err());
        assert!(!path.exists());
        assert_eq!(select(&path, |p| p > 4001).unwrap(), 4002);
        assert_eq!(select(&path, |_| true).unwrap(), 4002);
        assert_eq!(
            select(&path, |p| p != 4002).unwrap_err().kind(),
            ErrorKind::AddrInUse
        );
        assert_eq!(select(&path, |_| true).unwrap(), 4002);
        fs::write(&path, "0").unwrap();
        assert_eq!(
            select(&path, |_| true).unwrap_err().kind(),
            ErrorKind::InvalidData
        );
        fs::remove_file(&path).unwrap();
        assert_eq!(select(&path, |_| true).unwrap(), 4000);
        fs::remove_dir_all(dir).unwrap();
    }
}
