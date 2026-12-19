use std::collections::HashMap;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde::de::DeserializeOwned;
use serde::Serialize;
use serde_json::{json, Map, Value};

pub(crate) const TTL: Duration = Duration::from_secs(30 * 24 * 3600);
pub(crate) const RENEW_AFTER: Duration = Duration::from_secs(24 * 3600);
pub(crate) const MAX_SESSIONS: usize = 1000;
const VERSION: u64 = 1;
const EARLIEST: u64 = 1_767_225_600;
pub(crate) const MAX_FILE: u64 = 2 * 1024 * 1024;
const TRIES: usize = 3;

pub(crate) struct Clock {
    at: Instant,
    unix: u64,
}

impl Clock {
    pub(crate) fn new() -> Clock {
        Clock { at: Instant::now(), unix: SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0) }
    }

    pub(crate) fn plausible(&self) -> bool {
        let ok = self.unix >= EARLIEST;
        if !ok {
            log::warn!("the clock reads before 2026, so saved sign-ins are not trusted");
        }
        ok
    }

    pub(crate) fn secs(&self, now: Instant) -> u64 {
        match now.checked_duration_since(self.at) {
            Some(d) => self.unix + d.as_secs(),
            None => self.unix.saturating_sub(self.at.duration_since(now).as_secs()),
        }
    }
}

pub(crate) fn hex(raw: &[u8]) -> String {
    raw.iter().map(|b| format!("{b:02x}")).collect()
}

pub(crate) fn unhex(raw: &str) -> Option<Vec<u8>> {
    if raw.len() % 2 != 0 || !raw.bytes().all(|b| b.is_ascii_hexdigit()) {
        return None;
    }
    (0..raw.len()).step_by(2).map(|i| u8::from_str_radix(&raw[i..i + 2], 16).ok()).collect()
}

pub(crate) fn trim<K: Copy + Eq + std::hash::Hash, V, A: Ord>(map: &mut HashMap<K, V>, cap: usize, alive: impl Fn(&V) -> bool, age: impl Fn(&V) -> A) {
    map.retain(|_, v| alive(v));
    if map.len() < cap {
        return;
    }
    let extra = map.len() + 1 - cap;
    let mut ages: Vec<(A, K)> = map.iter().map(|(k, v)| (age(v), *k)).collect();
    ages.sort_unstable_by(|a, b| a.0.cmp(&b.0));
    for (_, k) in ages.into_iter().take(extra) {
        map.remove(&k);
    }
}

pub(crate) struct SessionFile {
    path: PathBuf,
    write: Mutex<()>,
    read: Mutex<&'static str>,
}

impl SessionFile {
    pub(crate) fn new(dir: &Path, name: &str) -> SessionFile {
        SessionFile { path: dir.join(name), write: Mutex::new(()), read: Mutex::new("not read") }
    }

    pub(crate) fn path(&self) -> &Path {
        &self.path
    }

    pub(crate) fn read_as(&self) -> &'static str {
        *self.read.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub(crate) fn exists(&self) -> bool {
        self.path.is_file()
    }

    fn mark(&self, how: &'static str) {
        *self.read.lock().unwrap_or_else(|e| e.into_inner()) = how;
    }

    fn sweep(&self) {
        let (Some(dir), Some(name)) = (self.path.parent(), self.path.file_name().and_then(|n| n.to_str())) else { return };
        let prefix = format!(".{name}.");
        for entry in std::fs::read_dir(dir).into_iter().flatten().flatten() {
            let n = entry.file_name();
            if n.to_str().is_some_and(|n| n.starts_with(&prefix) && n.ends_with(".tmp")) {
                let _ = std::fs::remove_file(entry.path());
            }
        }
    }

    pub(crate) fn load<T: DeserializeOwned>(&self) -> HashMap<[u8; 32], T> {
        self.sweep();
        match std::fs::metadata(&self.path) {
            Ok(m) if m.len() > MAX_FILE => {
                log::warn!("{} is {} bytes, more than {MAX_FILE}, starting with no sessions", self.path.display(), m.len());
                self.mark("too big");
                return HashMap::new();
            }
            _ => {}
        }
        let raw = match std::fs::read(&self.path) {
            Ok(raw) => raw,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                self.mark("none");
                return HashMap::new();
            }
            Err(e) => {
                log::warn!("could not read {}, starting with no sessions: {e}", self.path.display());
                self.mark("unreadable");
                return HashMap::new();
            }
        };
        let Ok(Value::Object(top)) = serde_json::from_slice::<Value>(&raw) else {
            log::warn!("{} is damaged, starting with no sessions", self.path.display());
            self.mark("damaged");
            return HashMap::new();
        };
        if top.get("v").and_then(Value::as_u64) != Some(VERSION) {
            log::warn!("{} is from another version, starting with no sessions", self.path.display());
            self.mark("old");
            return HashMap::new();
        }
        self.mark("loaded");
        let Some(Value::Object(rows)) = top.get("sessions") else { return HashMap::new() };
        let mut out = HashMap::new();
        let mut bad = 0usize;
        for (k, v) in rows.iter().take(MAX_SESSIONS) {
            match (unhex(k).and_then(|k| <[u8; 32]>::try_from(k).ok()), serde_json::from_value::<T>(v.clone())) {
                (Some(key), Ok(row)) => {
                    out.insert(key, row);
                }
                _ => bad += 1,
            }
        }
        if bad > 0 {
            log::warn!("{}: skipped {bad} damaged session(s)", self.path.display());
        }
        out
    }

    pub(crate) fn save<T: Serialize>(&self, snapshot: impl FnOnce() -> HashMap<[u8; 32], T>) -> bool {
        let _held = self.write.lock().unwrap_or_else(|e| e.into_inner());
        let rows: Map<String, Value> = snapshot().into_iter().filter_map(|(k, v)| Some((hex(&k), serde_json::to_value(v).ok()?))).collect();
        let body = serde_json::to_vec(&json!({ "v": VERSION, "sessions": rows })).unwrap_or_default();
        let mut last = None;
        for _ in 0..TRIES {
            match self.write_atomic(&body) {
                Ok(()) => return true,
                Err(e) => last = Some(e),
            }
        }
        if let Some(e) = last {
            log::error!("could not write {} after {TRIES} tries: {e}; a sign-out since the last good write holds only until a restart", self.path.display());
        }
        false
    }

    fn write_atomic(&self, body: &[u8]) -> std::io::Result<()> {
        let dir = self.path.parent().unwrap_or(Path::new("."));
        std::fs::create_dir_all(dir)?;
        let name = self.path.file_name().and_then(|n| n.to_str()).unwrap_or("sessions");
        let tmp = dir.join(format!(".{name}.{}.tmp", rand::random::<u64>()));
        let mut opts = std::fs::OpenOptions::new();
        opts.write(true).create_new(true);
        #[cfg(unix)]
        std::os::unix::fs::OpenOptionsExt::mode(&mut opts, 0o600);
        let written = (|| {
            let mut f = opts.open(&tmp)?;
            f.write_all(body)?;
            f.sync_all()?;
            std::fs::rename(&tmp, &self.path)?;
            if let Ok(d) = std::fs::File::open(dir) {
                let _ = d.sync_all();
            }
            Ok(())
        })();
        if written.is_err() {
            let _ = std::fs::remove_file(&tmp);
        }
        written
    }
}

#[cfg(test)]
pub(crate) fn scratch() -> PathBuf {
    let dir = std::env::temp_dir().join(format!("stats-sessions-{}", crate::github_gate::random_hex()));
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_file_is_written_whole_and_kept_private() {
        let dir = scratch();
        let f = SessionFile::new(&dir, "s.json");
        assert_eq!((f.read_as(), f.exists()), ("not read", false));
        assert!(f.load::<u64>().is_empty(), "no file starts empty");
        assert_eq!(f.read_as(), "none");
        assert!(f.save(|| HashMap::from([([7u8; 32], 5u64)])));
        assert_eq!(f.load::<u64>(), HashMap::from([([7u8; 32], 5u64)]));
        assert_eq!((f.read_as(), f.exists()), ("loaded", true));
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(std::fs::metadata(f.path()).unwrap().permissions().mode() & 0o777, 0o600);
        }
        let left: Vec<_> = std::fs::read_dir(&dir).unwrap().map(|e| e.unwrap().file_name()).collect();
        assert_eq!(left.len(), 1, "no temp file left: {left:?}");
        std::fs::write(dir.join(".s.json.123.tmp"), b"x").unwrap();
        std::fs::write(dir.join(".other.json.1.tmp"), b"x").unwrap();
        f.load::<u64>();
        assert!(!dir.join(".s.json.123.tmp").exists(), "a crash's temp file is swept on start");
        assert!(dir.join(".other.json.1.tmp").exists());
        std::fs::remove_file(dir.join(".other.json.1.tmp")).unwrap();
        for junk in [&b"{not json"[..], b"[]", b"{\"v\":99,\"sessions\":{}}", b"", b"\x00\xff"] {
            std::fs::write(f.path(), junk).unwrap();
            assert!(f.load::<u64>().is_empty());
        }
        std::fs::write(f.path(), format!("{{\"v\":1,\"sessions\":{{\"zz\":1,\"{}\":\"x\",\"{}\":3}}}}", hex(&[1; 32]), hex(&[2; 32]))).unwrap();
        assert_eq!(f.load::<u64>(), HashMap::from([([2u8; 32], 3u64)]), "one bad row does not lose the rest");
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_huge_file_is_not_read_and_trimming_is_one_pass() {
        let dir = scratch();
        let f = SessionFile::new(&dir, "s.json");
        let big = vec![b' '; (MAX_FILE + 1) as usize];
        std::fs::write(f.path(), big).unwrap();
        assert!(f.load::<u64>().is_empty());
        let rows: Map<String, Value> = (0..5000u32).map(|i| (hex(&[(i % 251) as u8; 32]).replacen("00", &format!("{:04x}", i), 1), json!(i))).collect();
        std::fs::write(f.path(), serde_json::to_vec(&json!({ "v": 1, "sessions": rows })).unwrap()).unwrap();
        assert!(f.load::<u64>().len() <= MAX_SESSIONS);
        let mut m: HashMap<u32, u32> = (0..200_000).map(|i| (i, i)).collect();
        let t = Instant::now();
        trim(&mut m, MAX_SESSIONS, |_| true, |v| *v);
        assert!(t.elapsed() < Duration::from_secs(5));
        assert_eq!(m.len(), MAX_SESSIONS - 1);
        assert!(m.contains_key(&199_999) && !m.contains_key(&0), "the oldest go first");
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn the_clock_turns_instants_into_wall_seconds() {
        let c = Clock::new();
        let now = Instant::now();
        assert_eq!(c.secs(now + TTL), c.secs(now) + TTL.as_secs());
        assert!(c.secs(now) >= c.unix);
        assert!(c.plausible());
        assert!(!Clock { at: now, unix: 1_000_000 }.plausible(), "a clock reset to 1970 trusts no saved sign-in");
    }
}
