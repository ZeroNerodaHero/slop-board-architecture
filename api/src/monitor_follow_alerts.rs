use std::collections::HashMap;
use std::path::Path;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use chrono::{DateTime, TimeDelta, Utc};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

pub(crate) const FILE: &str = "follow-alerts.json";
pub(crate) const EVERY: Duration = Duration::from_secs(30);
const STOPPED_AFTER: Duration = Duration::from_secs(20 * 60);
const FRESH: TimeDelta = TimeDelta::hours(24);
const KEEP_SEEN: usize = 100;
const KEEP_WAITING: usize = 20;
const TRIES: u32 = 8;
const RETRY: TimeDelta = TimeDelta::seconds(30);
const TEXT_MAX: usize = 500;
const CONNECT_TIMEOUT: Duration = Duration::from_secs(4);
const POST_TIMEOUT: Duration = Duration::from_secs(12);

#[derive(Clone, Default, Serialize, Deserialize, PartialEq, Eq, Debug)]
#[serde(default)]
struct Waiting {
    text: String,
    tries: u32,
    noticed: Option<DateTime<Utc>>,
    due: Option<DateTime<Utc>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    repeat: Option<String>,
}

#[derive(Clone, Default, Serialize, Deserialize, PartialEq, Eq, Debug)]
#[serde(default)]
struct Ledger {
    seen: Vec<String>,
    waiting: Vec<Waiting>,
}

impl Ledger {
    fn forget(&mut self, w: &Waiting) {
        if let Some(key) = &w.repeat {
            self.seen.retain(|k| k != key);
        }
    }
}

struct Pace {
    at: String,
    looked: Instant,
    quiet: Duration,
}

#[derive(Default)]
struct Kept {
    ledger: Option<Ledger>,
    unsaved: bool,
    paces: HashMap<String, Pace>,
}

pub(crate) struct Alerts {
    kept: Mutex<Kept>,
    sending: tokio::sync::Mutex<()>,
    http: reqwest::Client,
}

impl Default for Alerts {
    fn default() -> Alerts {
        Alerts::new(CONNECT_TIMEOUT, POST_TIMEOUT)
    }
}

fn load(dir: &Path) -> Ledger {
    let raw = match std::fs::read(dir.join(FILE)) {
        Ok(raw) => raw,
        Err(e) => {
            if e.kind() != std::io::ErrorKind::NotFound {
                log::warn!("could not read {FILE}: {e}");
            }
            return Ledger::default();
        }
    };
    serde_json::from_slice(&raw).unwrap_or_else(|e| {
        log::warn!("{FILE} is damaged, starting a new one: {e}");
        Ledger::default()
    })
}

fn save(dir: &Path, ledger: &Ledger) -> bool {
    let tmp = dir.join(format!("{FILE}.tmp"));
    let body = serde_json::to_vec(ledger).unwrap_or_default();
    if let Err(e) = std::fs::write(&tmp, body).and_then(|_| std::fs::rename(&tmp, dir.join(FILE))) {
        log::warn!("could not write {FILE}: {e}");
        return false;
    }
    true
}

fn time(v: &Value) -> Option<DateTime<Utc>> {
    DateTime::parse_from_rfc3339(v.as_str()?).ok().map(|t| t.with_timezone(&Utc))
}

fn clock(at: Option<DateTime<Utc>>) -> String {
    at.map(|t| t.format(" at %H:%MZ").to_string()).unwrap_or_default()
}

fn failure(who: &str, v: &Value, now: DateTime<Utc>) -> Option<(String, String)> {
    let (run, action) = if v["deploy"].is_object() { (&v["deploy"], &v["deploy"]["status"]) } else { (&v["last"], &v["last"]["action"]) };
    if v["checking"] == true || run["retry_at"].is_string() {
        return None;
    }
    let at = time(&run["at"]);
    let what = match action.as_str()? {
        "error" | "failed" => "FAILED",
        "timed out" => "TIMED OUT",
        "rolled back" => "ROLLED BACK",
        "rollback failed" => "ROLLBACK FAILED",
        "cut off" => "CUT OFF",
        "started" if matches!(who, "beta" | "live") && at.is_some() && time(&v["at"]) > at => "CUT OFF",
        _ => return None,
    };
    let version = run["version"].as_str().filter(|v| !v.is_empty())?;
    if at.is_some_and(|t| now - t > FRESH) {
        return None;
    }
    let back = run["from"].as_str().filter(|f| what == "ROLLED BACK" && !f.is_empty()).map(|f| format!(" to {f}")).unwrap_or_default();
    let why = run["error"].as_str().filter(|e| !e.is_empty()).map(|e| format!(" ({e})")).unwrap_or_default();
    let text: String = format!("{who} deploy {what}{}: {version}{back}{why}", clock(at)).chars().take(TEXT_MAX).collect();
    Some((format!("{who}|{version}|{what}"), text))
}

impl Kept {
    fn add(&mut self, dir: &Path, found: Vec<(String, String)>, repeats: bool, now: DateTime<Utc>) -> bool {
        let Kept { ledger, unsaved, .. } = self;
        let ledger = ledger.get_or_insert_with(|| load(dir));
        let before = ledger.seen.len();
        for (key, text) in found {
            if ledger.seen.contains(&key) {
                continue;
            }
            log::error!("alert: {text}");
            let repeat = repeats.then(|| key.clone());
            ledger.seen.push(key);
            ledger.waiting.push(Waiting { text, noticed: Some(now), repeat, ..Waiting::default() });
        }
        if ledger.seen.len() != before || *unsaved {
            ledger.seen.drain(..ledger.seen.len().saturating_sub(KEEP_SEEN));
            ledger.waiting.drain(..ledger.waiting.len().saturating_sub(KEEP_WAITING));
            *unsaved = !save(dir, ledger);
        }
        ledger.waiting.iter().any(|w| w.due.is_none_or(|t| t <= now))
    }
}

impl Alerts {
    pub(crate) fn new(connect: Duration, total: Duration) -> Alerts {
        Alerts { kept: Mutex::default(), sending: tokio::sync::Mutex::default(), http: reqwest::Client::builder().connect_timeout(connect).timeout(total).redirect(reqwest::redirect::Policy::none()).build().unwrap_or_default() }
    }

    fn stopped(paces: &mut HashMap<String, Pace>, who: &str, v: &Value, busy: bool, tick: Instant) -> Option<(String, String)> {
        let at = v["at"].as_str().unwrap_or_default();
        let pace = paces.entry(who.to_owned()).or_insert_with(|| Pace { at: at.to_owned(), looked: tick, quiet: Duration::ZERO });
        if pace.at != at {
            *pace = Pace { at: at.to_owned(), looked: tick, quiet: Duration::ZERO };
            return None;
        }
        if !busy {
            pace.quiet += tick.saturating_duration_since(pace.looked);
        }
        pace.looked = tick;
        (pace.quiet >= STOPPED_AFTER).then(|| (format!("{who}|stopped|{at}"), format!("{who} deploys STOPPED: no check for {}m, last{}", pace.quiet.as_secs() / 60, clock(time(&v["at"])))))
    }

    pub(crate) fn notice(&self, dir: &Path, followers: &[(&str, Value)], busy: bool, now: DateTime<Utc>, tick: Instant) -> bool {
        let mut kept = self.kept.lock().unwrap_or_else(|e| e.into_inner());
        let paces = &mut kept.paces;
        let mut found = vec![];
        for (who, v) in followers.iter().filter(|(_, v)| v["on"] == true) {
            found.extend(failure(who, v, now));
            if *who != "runner" {
                found.extend(Alerts::stopped(paces, who, v, busy, tick));
            }
        }
        kept.add(dir, found, false, now)
    }

    pub(crate) fn add_until_posted(&self, dir: &Path, key: String, text: String, now: DateTime<Utc>) -> bool {
        self.kept.lock().unwrap_or_else(|e| e.into_inner()).add(dir, vec![(key, text)], true, now)
    }

    fn take(&self, dir: &Path, now: DateTime<Utc>) -> Option<Waiting> {
        let mut kept = self.kept.lock().unwrap_or_else(|e| e.into_inner());
        let Kept { ledger, unsaved, .. } = &mut *kept;
        let ledger = ledger.get_or_insert_with(|| load(dir));
        let (fresh, stale): (Vec<Waiting>, Vec<Waiting>) = std::mem::take(&mut ledger.waiting).into_iter().partition(|w| w.noticed.is_none_or(|t| now - t <= FRESH));
        ledger.waiting = fresh;
        stale.iter().for_each(|w| ledger.forget(w));
        let i = ledger.waiting.iter().position(|w| w.due.is_none_or(|t| t <= now))?;
        let next = ledger.waiting.remove(i);
        *unsaved = !save(dir, ledger);
        Some(next)
    }

    fn put_back(&self, dir: &Path, mut w: Waiting, now: DateTime<Utc>) {
        w.tries = w.tries.saturating_add(1);
        let mut kept = self.kept.lock().unwrap_or_else(|e| e.into_inner());
        let Kept { ledger, unsaved, .. } = &mut *kept;
        let ledger = ledger.get_or_insert_with(|| load(dir));
        if w.tries >= TRIES {
            log::error!("the webhook never took this alert, given up after {TRIES} tries: {}", w.text);
            ledger.forget(&w);
        } else {
            w.due = Some(now + RETRY * (1 << (w.tries - 1)));
            ledger.waiting.push(w);
        }
        *unsaved = !save(dir, ledger);
    }

    async fn post(&self, url: &str, text: &str) -> Result<(), String> {
        match self.http.post(url).json(&json!({ "content": text, "text": text })).send().await {
            Ok(res) if res.status().is_success() => Ok(()),
            Ok(res) => Err(format!("answered {}", res.status().as_u16())),
            Err(e) if e.is_connect() || e.is_builder() => Err("could not be reached".into()),
            Err(_) => {
                log::warn!("the webhook took a follow alert but gave no answer, not posted again: {text}");
                Ok(())
            }
        }
    }

    pub(crate) async fn deliver(&self, dir: &Path, url: &str) {
        let _one = self.sending.lock().await;
        while let Some(w) = self.take(dir, Utc::now()) {
            if let Err(why) = self.post(url, &w.text).await {
                log::warn!("the webhook {why}, tries this alert again: {}", w.text);
                self.put_back(dir, w, Utc::now());
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::http::StatusCode;
    use axum::routing::post;
    use axum::Router;
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Arc;

    fn folder(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("follow-alerts-{name}-{}", crate::github_gate::random_hex()));
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    fn ago(mins: i64) -> String {
        (Utc::now() - TimeDelta::minutes(mins)).to_rfc3339()
    }

    fn live(action: &str, version: &str, at: &str, check: &str) -> Value {
        json!({ "on": true, "at": check, "last": { "action": action, "version": version, "from": "v900", "at": at, "error": "/news answered 502" } })
    }

    fn waiting(a: &Alerts) -> Vec<String> {
        a.kept.lock().unwrap().ledger.as_ref().map(|l| l.waiting.iter().map(|w| w.text.clone()).collect()).unwrap_or_default()
    }

    async fn hook(answers: Vec<StatusCode>) -> (String, Arc<AtomicUsize>) {
        let hits = Arc::new(AtomicUsize::new(0));
        let seen = hits.clone();
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let app = Router::new().route("/", post(move || {
            let n = seen.fetch_add(1, Ordering::SeqCst);
            let code = answers.get(n).copied().unwrap_or(StatusCode::NO_CONTENT);
            async move { code }
        }));
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        (format!("http://{addr}/"), hits)
    }

    fn retry_now(a: &Alerts) {
        for w in &mut a.kept.lock().unwrap().ledger.as_mut().unwrap().waiting {
            w.due = None;
        }
    }

    #[test]
    fn only_a_failed_run_of_a_follower_that_is_on_makes_an_alert() {
        let now = Utc::now();
        for (action, says) in [("failed", "FAILED"), ("timed out", "TIMED OUT"), ("rolled back", "ROLLED BACK"), ("rollback failed", "ROLLBACK FAILED"), ("cut off", "CUT OFF")] {
            let (_, text) = failure("live", &live(action, "v901", &ago(1), &ago(0)), now).unwrap();
            assert!(text.starts_with(&format!("live deploy {says} at ")) && text.contains("v901") && text.ends_with("(/news answered 502)"), "{text}");
        }
        for action in ["promoted", "ok", "held", "started", ""] {
            assert_eq!(failure("live", &live(action, "v901", &ago(1), &ago(2)), now), None, "{action}");
        }
        assert!(failure("live", &live("started", "v901", &ago(2), &ago(1)), now).unwrap().1.contains("CUT OFF"), "a check after the start means the run was cut off");
        assert_eq!(failure("stats", &live("started", "v901", &ago(2), &ago(1)), now), None, "a stats swap stays started across checks");
        assert_eq!(failure("live", &live("rolled back", "v901", &ago(60 * 25), &ago(0)), now), None, "a day old failure is not news");
        let beta = json!({ "on": true, "at": ago(0), "deploy": { "status": "error", "version": "v901", "error": "x".repeat(900), "at": ago(1) } });
        assert_eq!(failure("beta", &beta, now).unwrap().1.chars().count(), TEXT_MAX);
        let dir = folder("off");
        let mut off = live("failed", "v901", &ago(1), &ago(0));
        off["on"] = json!(false);
        let a = Alerts::default();
        assert!(!a.notice(&dir, &[("live", off), ("runner", json!({ "on": null, "last": {} }))], false, now, Instant::now()));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_pull_that_is_tried_again_soon_makes_no_alert_until_the_last_near_try() {
        let dir = folder("pull");
        let slots = crate::slot_ctl::ctl(dir.clone(), String::new(), String::new(), String::new(), None, reqwest::Client::new());
        slots.set_follow(true);
        let a = Alerts::default();
        let told = |again: String| {
            let state = json!({
                "current": { "beta": { "version": "v900", "by": "auto", "at": ago(1), "failed": true } },
                "follow": { "version": "v901", "at": ago(2), "status": "error", "error": "runner refused", "pulls": 1, "again": again, "since": ago(4) },
                "check": { "status": "x", "version": "v901", "at": ago(0) },
            });
            std::fs::write(dir.join("slot-state.json"), state.to_string()).unwrap();
            a.notice(&dir, &[("beta", slots.follow_status())], false, Utc::now(), Instant::now())
        };
        assert!(!told(ago(-1)) && !told(ago(3)));
        assert!(told(String::new()) && told(String::new()));
        let got = waiting(&a);
        assert!(got.len() == 1 && got[0].starts_with("beta deploy FAILED at ") && got[0].ends_with(": v901 (runner refused)"), "{got:?}");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn one_failure_is_noticed_once_and_the_next_one_again() {
        let dir = folder("once");
        let t = Instant::now();
        let bad = |v: &str| [("live", live("rolled back", v, &ago(1), &ago(0)))];
        let a = Alerts::default();
        for _ in 0..3 {
            a.notice(&dir, &bad("v901"), false, Utc::now(), t);
        }
        assert_eq!(waiting(&a).len(), 1);
        a.notice(&dir, &[("live", live("promoted", "v902", &ago(0), &ago(0)))], false, Utc::now(), t);
        let b = Alerts::default();
        b.notice(&dir, &bad("v901"), false, Utc::now(), t);
        assert_eq!(waiting(&b).len(), 1, "a restart keeps what was noticed and what still waits");
        b.notice(&dir, &bad("v903"), false, Utc::now(), t);
        assert_eq!(waiting(&b).len(), 2);
        std::fs::write(dir.join(FILE), "{ cut").unwrap();
        let c = Alerts::default();
        assert!(c.notice(&dir, &bad("v903"), false, Utc::now(), t), "a damaged file never stops alerts");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn an_alert_that_still_holds_is_told_again_when_the_webhook_never_took_it() {
        let dir = folder("until");
        let (url, hits) = hook(vec![StatusCode::BAD_GATEWAY; TRIES as usize]).await;
        let a = Alerts::default();
        let old = |a: &Alerts, now| a.add_until_posted(&dir, "backup|old|x".into(), "backup OLD".into(), now);
        for _ in 0..TRIES {
            assert!(old(&a, Utc::now()));
            a.deliver(&dir, &url).await;
            retry_now(&a);
        }
        assert!(waiting(&a).is_empty(), "given up");
        assert!(old(&a, Utc::now()), "but it is still true, so it is told again");
        assert!(old(&a, Utc::now()));
        assert_eq!(waiting(&a).len(), 1);
        a.deliver(&dir, &url).await;
        assert_eq!(hits.load(Ordering::SeqCst), TRIES as usize + 1);
        assert!(!old(&a, Utc::now()) && !old(&Alerts::default(), Utc::now()), "once it is posted it stays posted");
        let b = Alerts::default();
        b.add_until_posted(&dir, "backup|old|y".into(), "backup OLD".into(), Utc::now() - TimeDelta::hours(25));
        assert_eq!(b.take(&dir, Utc::now()), None, "a day old post is dropped");
        assert!(!old(&b, Utc::now()) && b.add_until_posted(&dir, "backup|old|y".into(), "backup OLD".into(), Utc::now()), "and told anew");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_folder_that_cannot_be_written_still_alerts_once() {
        let a = Alerts::default();
        let gone = Path::new("/nonexistent/follow-alerts");
        for _ in 0..3 {
            a.notice(gone, &[("live", live("failed", "v901", &ago(1), &ago(0)))], false, Utc::now(), Instant::now());
        }
        assert_eq!(waiting(&a).len(), 1);
    }

    #[test]
    fn a_follower_that_stops_checking_is_noticed_once_and_a_long_deploy_is_not() {
        let dir = folder("stopped");
        let (start, now) = (Instant::now(), Utc::now());
        let at = |m: u64| start + Duration::from_secs(m * 60);
        let v = |check: &str| [("beta", json!({ "on": true, "at": check, "deploy": {} }))];
        let a = Alerts::default();
        let check = ago(600);
        a.notice(&dir, &v(&check), false, now, at(0));
        a.notice(&dir, &v(&check), true, now, at(50));
        assert!(waiting(&a).is_empty(), "a run in flight is not a stop, nor is an old time right after a restart");
        a.notice(&dir, &v(&check), false, now, at(69));
        assert!(waiting(&a).is_empty());
        for m in 70..90 {
            a.notice(&dir, &v(&check), false, now, at(m));
        }
        let got = waiting(&a);
        assert_eq!(got.len(), 1, "{got:?}");
        assert!(got[0].starts_with("beta deploys STOPPED: no check for 20m, last at "), "{got:?}");
        a.notice(&dir, &v(&ago(0)), false, now, at(91));
        a.notice(&dir, &v(&ago(0)), false, now, at(92));
        assert_eq!(waiting(&a).len(), 1);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn a_refused_post_is_tried_again_and_a_taken_one_never() {
        let dir = folder("retry");
        let a = Alerts::default();
        let (url, hits) = hook(vec![StatusCode::BAD_GATEWAY, StatusCode::TOO_MANY_REQUESTS]).await;
        a.notice(&dir, &[("live", live("failed", "v901", &ago(1), &ago(0)))], false, Utc::now(), Instant::now());
        a.deliver(&dir, &url).await;
        a.deliver(&dir, &url).await;
        assert_eq!(hits.load(Ordering::SeqCst), 1, "it waits before the next try");
        for _ in 0..4 {
            retry_now(&a);
            a.deliver(&dir, &url).await;
        }
        assert_eq!(hits.load(Ordering::SeqCst), 3);
        assert!(waiting(&a).is_empty());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn an_alert_that_waited_a_day_is_dropped_and_a_redirect_is_not_a_post() {
        let dir = folder("stale");
        let a = Alerts::default();
        let (url, hits) = hook(vec![StatusCode::MOVED_PERMANENTLY]).await;
        a.notice(&dir, &[("live", live("failed", "v901", &ago(1), &ago(0)))], false, Utc::now(), Instant::now());
        a.deliver(&dir, &url).await;
        assert_eq!((hits.load(Ordering::SeqCst), waiting(&a).len()), (1, 1), "a redirect is tried again");
        retry_now(&a);
        assert_eq!(a.take(&dir, Utc::now() + TimeDelta::hours(25)), None);
        assert!(waiting(&a).is_empty());
        std::fs::write(dir.join(FILE), json!({ "waiting": [{ "text": "x", "tries": u32::MAX }] }).to_string()).unwrap();
        Alerts::default().deliver(&dir, "http://127.0.0.1:9/").await;
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn what_was_posted_on_a_full_disk_is_saved_once_there_is_room() {
        let dir = folder("full");
        let blocked = dir.join(format!("{FILE}.tmp"));
        std::fs::create_dir(&blocked).unwrap();
        let (url, hits) = hook(vec![]).await;
        let bad = [("live", live("failed", "v901", &ago(1), &ago(0)))];
        let a = Alerts::default();
        a.notice(&dir, &bad, false, Utc::now(), Instant::now());
        a.deliver(&dir, &url).await;
        std::fs::remove_dir(&blocked).unwrap();
        a.notice(&dir, &bad, false, Utc::now(), Instant::now());
        let b = Alerts::default();
        assert!(!b.notice(&dir, &bad, false, Utc::now(), Instant::now()));
        b.deliver(&dir, &url).await;
        assert_eq!(hits.load(Ordering::SeqCst), 1);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn a_webhook_that_is_gone_is_given_up_on() {
        let dir = folder("gone");
        let a = Alerts::default();
        a.notice(&dir, &[("live", live("failed", "v901", &ago(1), &ago(0)))], false, Utc::now(), Instant::now());
        for n in 1..=TRIES {
            assert_eq!(waiting(&a).len(), 1, "try {n}");
            retry_now(&a);
            a.deliver(&dir, "http://127.0.0.1:9/").await;
        }
        assert!(waiting(&a).is_empty());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn a_webhook_that_took_the_post_but_never_answers_is_not_asked_twice() {
        let dir = folder("hung");
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}/", listener.local_addr().unwrap());
        let hits = Arc::new(AtomicUsize::new(0));
        let seen = hits.clone();
        tokio::spawn(async move {
            let mut open = vec![];
            while let Ok((s, _)) = listener.accept().await {
                seen.fetch_add(1, Ordering::SeqCst);
                open.push(s);
            }
        });
        let a = Alerts::new(Duration::from_secs(1), Duration::from_millis(300));
        a.notice(&dir, &[("live", live("failed", "v901", &ago(1), &ago(0)))], false, Utc::now(), Instant::now());
        a.deliver(&dir, &url).await;
        a.deliver(&dir, &url).await;
        assert_eq!(hits.load(Ordering::SeqCst), 1);
        assert!(waiting(&a).is_empty());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
