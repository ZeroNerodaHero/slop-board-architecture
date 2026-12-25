use std::path::Path;
use std::time::Duration;

use chrono::{DateTime, SecondsFormat, TimeDelta, Utc};
use serde_json::{json, Value};

pub(crate) const DIR: &str = "/backup-status";
pub(crate) const EVERY: Duration = Duration::from_secs(60);
const FILE: &str = "last-ok";
const TROUBLE_FILE: &str = "trouble";
const KNOWN_FILE: &str = "backup-last-ok";
const OLD_AFTER: TimeDelta = TimeDelta::hours(26);
const CLOCK_SLACK: TimeDelta = TimeDelta::minutes(5);
const MAX_BYTES: u64 = 64;

async fn read_line(path: &Path) -> Option<String> {
    let meta = tokio::fs::metadata(path).await.ok()?;
    if !meta.is_file() || meta.len() > MAX_BYTES {
        return None;
    }
    tokio::fs::read_to_string(path).await.ok()
}

fn past(raw: &str, now: DateTime<Utc>) -> Option<DateTime<Utc>> {
    let at = DateTime::parse_from_rfc3339(raw.trim()).ok()?.with_timezone(&Utc);
    (at <= now + CLOCK_SLACK).then_some(at)
}

async fn read_time(path: &Path, now: DateTime<Utc>) -> Option<DateTime<Utc>> {
    past(&read_line(path).await?, now)
}

async fn trouble(dir: &Path, now: DateTime<Utc>) -> Option<(DateTime<Utc>, &'static str, String, &'static str)> {
    let raw = read_line(&dir.join(TROUBLE_FILE)).await?;
    let (at, said) = raw.trim().split_once(' ')?;
    let at = past(at, now).filter(|at| !is_old(*at, now))?;
    let (word, last_fresh) = said.split_once(' ').map_or((said, None), |(word, rest)| (word, Some(rest)));
    match (word, last_fresh) {
        ("damaged", None) => Some((at, "damaged", stamp(at), "DAMAGED: a piece is broken or gone in the backup before it, and in the older ones that share it. This one is whole")),
        ("no-room", _) if last_fresh.is_none_or(|s| s.parse::<u64>().is_ok()) => Some((at, "no-room", last_fresh.map_or_else(|| stamp(at), str::to_owned), "NO ROOM for the weekly fresh copy. This one is whole, but shares pieces with older ones")),
        _ => None,
    }
}

fn stamp(at: DateTime<Utc>) -> String {
    at.to_rfc3339_opts(SecondsFormat::Secs, true)
}

fn is_old(at: DateTime<Utc>, now: DateTime<Utc>) -> bool {
    now - at > OLD_AFTER
}

pub(crate) async fn health(dir: &Path, now: DateTime<Utc>) -> Value {
    match read_time(&dir.join(FILE), now).await {
        Some(at) if is_old(at, now) => json!({ "status": "old", "last_ok": stamp(at) }),
        Some(at) => json!({ "status": trouble(dir, now).await.map_or("ok", |t| t.1), "last_ok": stamp(at) }),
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

pub(crate) async fn alerts(dir: &Path, data_dir: &Path, now: DateTime<Utc>) -> Vec<(String, String)> {
    let old = last_known(dir, data_dir, now).await.filter(|at| is_old(*at, now)).map(|at| (format!("backup|old|{}", stamp(at)), format!("nightly backup OLD: the last whole one known is from {}, over {}h ago", at.format("%Y-%m-%d %H:%MZ"), OLD_AFTER.num_hours())));
    let trouble = trouble(dir, now).await.map(|(at, word, spell, text)| (format!("backup|{word}|{spell}"), format!("nightly backup of {} {text}", at.format("%Y-%m-%d %H:%MZ"))));
    old.into_iter().chain(trouble).collect()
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
            assert_eq!(alerts(&dir, &data, now).await, vec![], "{raw}");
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
    async fn trouble_in_the_last_backup_shows_for_26_hours_and_is_told() {
        let (dir, data) = (folder("trouble"), folder("trouble-data"));
        std::fs::write(dir.join(FILE), "2026-12-20T09:21:07Z\n").unwrap();
        let now = at("2026-12-20T10:00:00Z");
        for (word, says) in [("damaged", "nightly backup of 2026-12-20 09:21Z DAMAGED: "), ("no-room", "nightly backup of 2026-12-20 09:21Z NO ROOM for ")] {
            std::fs::write(dir.join(TROUBLE_FILE), format!("2026-12-20T09:21:05Z {word}\n")).unwrap();
            assert_eq!(health(&dir, now).await, json!({ "status": word, "last_ok": "2026-12-20T09:21:07Z" }));
            let told = alerts(&dir, &data, now).await;
            assert_eq!((told.len(), told[0].0.as_str(), told[0].1.starts_with(says)), (1, format!("backup|{word}|2026-12-20T09:21:05Z").as_str(), true), "{told:?}");
        }
        let later = at("2026-12-21T11:21:08Z");
        std::fs::write(dir.join(FILE), "2026-12-21T09:21:07Z\n").unwrap();
        assert_eq!((health(&dir, later).await["status"].as_str(), alerts(&dir, &data, later).await), (Some("ok"), vec![]), "a day later it is no news");
        std::fs::write(dir.join(FILE), "2026-12-18T09:21:07Z\n").unwrap();
        assert_eq!(health(&dir, now).await["status"], "old", "an old backup says more");
        assert_eq!(alerts(&dir, &data, now).await.len(), 2, "both are told");
        std::fs::write(dir.join(FILE), "2026-12-20T09:21:07Z\n").unwrap();
        for raw in ["", "damaged", "2026-12-20T09:21:05Z", "2026-12-20T09:21:05Z <b>", "2126-12-20T09:21:05Z damaged", &"2026-12-20T09:21:05Z damaged ".repeat(9)] {
            std::fs::write(dir.join(TROUBLE_FILE), raw).unwrap();
            assert_eq!((health(&dir, now).await["status"].as_str(), alerts(&dir, &data, now).await), (Some("ok"), vec![]), "{raw}");
        }
        let _ = std::fs::remove_dir_all(&dir);
        let _ = std::fs::remove_dir_all(&data);
    }

    #[tokio::test]
    async fn no_room_for_many_nights_is_told_once_until_a_fresh_night() {
        let (dir, data) = (folder("spell"), folder("spell-data"));
        let night = |day: u32, rest: &str| {
            std::fs::write(dir.join(FILE), format!("2026-12-{day}T09:21:07Z\n")).unwrap();
            std::fs::write(dir.join(TROUBLE_FILE), format!("2026-12-{day}T09:21:05Z {rest}\n")).unwrap();
            at(&format!("2026-12-{day}T10:00:00Z"))
        };
        let mut keys = vec![];
        for (day, rest) in [(20, "no-room 1765617665"), (21, "no-room 1765617665"), (22, "no-room 1766395265"), (23, "no-room 0"), (24, "no-room")] {
            let now = night(day, rest);
            assert_eq!(health(&dir, now).await["status"], "no-room", "{rest}");
            let told = alerts(&dir, &data, now).await;
            assert!(told.len() == 1 && told[0].1.starts_with(&format!("nightly backup of 2026-12-{day} 09:21Z NO ROOM for ")), "{told:?}");
            keys.push(told[0].0.clone());
        }
        assert_eq!(keys, ["backup|no-room|1765617665", "backup|no-room|1765617665", "backup|no-room|1766395265", "backup|no-room|0", "backup|no-room|2026-12-24T09:21:05Z"]);
        for rest in ["no-room soon", "no-room -1", "no-room 1 2", "no-room  1", "damaged 1765617665"] {
            let now = night(20, rest);
            assert_eq!((health(&dir, now).await["status"].as_str(), alerts(&dir, &data, now).await), (Some("ok"), vec![]), "{rest}");
        }
        night(20, "no-room 1765617665");
        let later = at("2026-12-21T11:21:08Z");
        std::fs::write(dir.join(FILE), "2026-12-21T09:21:07Z\n").unwrap();
        assert_eq!((health(&dir, later).await["status"].as_str(), alerts(&dir, &data, later).await), (Some("ok"), vec![]), "26 hours without a new word");
        let _ = std::fs::remove_dir_all(&dir);
        let _ = std::fs::remove_dir_all(&data);
    }

    #[tokio::test]
    async fn a_file_that_goes_missing_still_ends_in_an_alert() {
        let (dir, data) = (folder("gone"), folder("gone-data"));
        std::fs::write(dir.join(FILE), "2026-12-20T09:21:07Z\n").unwrap();
        assert_eq!(alerts(&dir, &data, at("2026-12-20T10:00:00Z")).await, vec![]);
        std::fs::remove_dir_all(&dir).unwrap();
        assert_eq!(health(&dir, at("2026-12-20T10:01:00Z")).await["status"], "unknown");
        assert_eq!(alerts(&dir, &data, at("2026-12-21T09:00:00Z")).await, vec![]);
        let (key, text) = alerts(&dir, &data, at("2026-12-21T12:00:00Z")).await.remove(0);
        assert_eq!((key.as_str(), text.as_str()), ("backup|old|2026-12-20T09:21:07Z", "nightly backup OLD: the last whole one known is from 2026-12-20 09:21Z, over 26h ago"));
        let _ = std::fs::remove_dir_all(&data);
    }
}
