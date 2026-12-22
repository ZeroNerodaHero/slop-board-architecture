use std::path::Path;
use std::time::Duration;

use chrono::{DateTime, SecondsFormat, TimeDelta, Utc};
use serde_json::{json, Value};

pub(crate) const DIR: &str = "/backup-status";
pub(crate) const EVERY: Duration = Duration::from_secs(60);
const FILE: &str = "last-ok";
const KNOWN_FILE: &str = "backup-last-ok";
const OLD_AFTER: TimeDelta = TimeDelta::hours(26);
const CLOCK_SLACK: TimeDelta = TimeDelta::minutes(5);
const MAX_BYTES: u64 = 64;

async fn read_time(path: &Path, now: DateTime<Utc>) -> Option<DateTime<Utc>> {
    let meta = tokio::fs::metadata(path).await.ok()?;
    if !meta.is_file() || meta.len() > MAX_BYTES {
        return None;
    }
    let raw = tokio::fs::read_to_string(path).await.ok()?;
    let at = DateTime::parse_from_rfc3339(raw.trim()).ok()?.with_timezone(&Utc);
    (at <= now + CLOCK_SLACK).then_some(at)
}

fn stamp(at: DateTime<Utc>) -> String {
    at.to_rfc3339_opts(SecondsFormat::Secs, true)
}

fn is_old(at: DateTime<Utc>, now: DateTime<Utc>) -> bool {
    now - at > OLD_AFTER
}

pub(crate) async fn health(dir: &Path, now: DateTime<Utc>) -> Value {
    match read_time(&dir.join(FILE), now).await {
        Some(at) => json!({ "status": if is_old(at, now) { "old" } else { "ok" }, "last_ok": stamp(at) }),
        None => json!({ "status": "unknown", "last_ok": null }),
    }
}

async fn last_known(dir: &Path, data_dir: &Path, now: DateTime<Utc>) -> Option<DateTime<Utc>> {
    let kept = data_dir.join(KNOWN_FILE);
    let known = read_time(&kept, now).await;
    let Some(at) = read_time(&dir.join(FILE), now).await else { return known };
    if known != Some(at) {
        let tmp = data_dir.join(format!("{KNOWN_FILE}.tmp"));
        let written = match tokio::fs::write(&tmp, stamp(at)).await {
            Ok(()) => tokio::fs::rename(&tmp, &kept).await,
            Err(e) => Err(e),
        };
        if let Err(e) = written {
            log::warn!("could not write {KNOWN_FILE}: {e}");
        }
    }
    Some(at)
}

pub(crate) async fn alert(dir: &Path, data_dir: &Path, now: DateTime<Utc>) -> Option<(String, String)> {
    let at = last_known(dir, data_dir, now).await.filter(|at| is_old(*at, now))?;
    Some((format!("backup|old|{}", stamp(at)), format!("nightly backup OLD: the last whole one known is from {}, over {}h ago", at.format("%Y-%m-%d %H:%MZ"), OLD_AFTER.num_hours())))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    fn folder(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("monitor-backup-{name}-{}", crate::github_gate::random_hex()));
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    fn at(s: &str) -> DateTime<Utc> {
        s.parse().unwrap()
    }

    #[tokio::test]
    async fn a_backup_is_old_only_past_26_hours() {
        let dir = folder("age");
        std::fs::write(dir.join(FILE), "2026-12-20T09:21:07Z\n").unwrap();
        assert_eq!(health(&dir, at("2026-12-20T09:22:00Z")).await, json!({ "status": "ok", "last_ok": "2026-12-20T09:21:07Z" }));
        assert_eq!(health(&dir, at("2026-12-21T11:21:07Z")).await["status"], "ok");
        assert_eq!(health(&dir, at("2026-12-21T11:21:08Z")).await, json!({ "status": "old", "last_ok": "2026-12-20T09:21:07Z" }));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn anything_that_is_not_a_past_time_reads_unknown_and_never_alerts() {
        let (dir, data) = (folder("odd"), folder("odd-data"));
        let now = at("2026-12-22T09:00:00Z");
        let unknown = json!({ "status": "unknown", "last_ok": null });
        assert_eq!(health(Path::new("/nonexistent/backup-status"), now).await, unknown, "no folder");
        assert_eq!(health(&dir, now).await, unknown, "no file");
        for raw in ["", "\n", "yesterday", "2026-12-2", "1766394067", "2126-12-22T09:00:00Z", &"2026-12-20T09:21:07Z ".repeat(9)] {
            std::fs::write(dir.join(FILE), raw).unwrap();
            assert_eq!(health(&dir, now).await, unknown, "{raw}");
            assert_eq!(alert(&dir, &data, now).await, None, "{raw}");
        }
        std::fs::write(dir.join(FILE), [0xff, 0xfe, 0x00]).unwrap();
        assert_eq!(health(&dir, now).await, unknown, "not text");
        std::fs::remove_file(dir.join(FILE)).unwrap();
        std::fs::create_dir(dir.join(FILE)).unwrap();
        assert_eq!(health(&dir, now).await, unknown, "a folder in its place");
        let _ = std::fs::remove_dir_all(&dir);
        let _ = std::fs::remove_dir_all(&data);
    }

    #[tokio::test]
    async fn a_file_that_goes_missing_still_ends_in_an_alert() {
        let (dir, data) = (folder("gone"), folder("gone-data"));
        std::fs::write(dir.join(FILE), "2026-12-20T09:21:07Z\n").unwrap();
        assert_eq!(alert(&dir, &data, at("2026-12-20T10:00:00Z")).await, None);
        std::fs::remove_dir_all(&dir).unwrap();
        assert_eq!(health(&dir, at("2026-12-20T10:01:00Z")).await["status"], "unknown");
        assert_eq!(alert(&dir, &data, at("2026-12-21T09:00:00Z")).await, None);
        let (key, text) = alert(&dir, &data, at("2026-12-21T12:00:00Z")).await.unwrap();
        assert_eq!((key.as_str(), text.as_str()), ("backup|old|2026-12-20T09:21:07Z", "nightly backup OLD: the last whole one known is from 2026-12-20 09:21Z, over 26h ago"));
        let _ = std::fs::remove_dir_all(&data);
    }
}
