use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use axum::extract::{Query, State};
use axum::http::{header, HeaderMap, StatusCode};
use axum::response::IntoResponse;
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::github_gate::{Editor, GitHubGate};
use crate::live_follow::newer;
use crate::script_run;
use crate::slots::{self, Ask, Deny, Flag, Plan, Who};

const WINDOW: i64 = 600;
const MAX_HITS: usize = 60;
const MAX_ALL: usize = 240;
const AUDIT_KEEP: usize = 500;
const TOO_MANY: &str = "too many tries";
const BODY: usize = 4096;
pub(crate) const FOLLOWER: &str = "beta";
const FOLLOW_BACKOFF: i64 = 6 * 3600;
const PULL_AGAIN: [i64; 4] = [60, 120, 300, 600];
const PULL_QUIET: chrono::TimeDelta = chrono::TimeDelta::minutes(25);
const PULL_LATEST: chrono::TimeDelta = chrono::TimeDelta::hours(1);

pub(crate) fn pull_due(at: &str, pulls: u32) -> Option<chrono::DateTime<chrono::Utc>> {
    let secs = PULL_AGAIN.get(pulls.checked_sub(1)? as usize)?;
    Some(time_of(at)? + chrono::TimeDelta::seconds(*secs))
}

pub(crate) fn pull_now(due: Option<chrono::DateTime<chrono::Utc>>) -> bool {
    let now = chrono::Utc::now();
    due.is_some_and(|due| due <= now && now < due + PULL_LATEST)
}

pub(crate) fn pull_quiet(since: &str, now: chrono::DateTime<chrono::Utc>) -> bool {
    time_of(since).is_some_and(|since| since <= now && now < since + PULL_QUIET)
}
const AUTO: &str = "auto";
const MOVE_SEEN_SECS: i64 = 60;
const DEPLOY_LOCKED: i32 = 75;
const LIVE_RECHECKS: u32 = 3;
const OWED_TRIES: u32 = 4;
const SIDES: [&str; 2] = ["admin", "blog"];
const LEFT_OUT_WAIT: Duration = Duration::from_secs(10);
const OWED_AGAIN: chrono::TimeDelta = chrono::TimeDelta::days(1);
const CHECKOUT: &str = include_str!("checkout-release.sh");

pub(crate) struct Seen {
    pub(crate) released: Result<(), &'static str>,
    pub(crate) main_on: Option<String>,
}

pub(crate) type Released = Arc<dyn Fn(String) -> std::pin::Pin<Box<dyn std::future::Future<Output = Seen> + Send>> + Send + Sync>;

pub(crate) type Landed = Arc<dyn Fn(String, String) -> std::pin::Pin<Box<dyn std::future::Future<Output = Result<(), String>> + Send>> + Send + Sync>;

pub(crate) type Changed = Arc<dyn Fn(Vec<String>, String) -> std::pin::Pin<Box<dyn std::future::Future<Output = Option<Vec<&'static str>>> + Send>> + Send + Sync>;

type Hits = Arc<Mutex<HashMap<String, Vec<i64>>>>;

#[derive(Clone)]
pub(crate) struct Ctl {
    dir: PathBuf,
    token: String,
    runner_url: String,
    runner_token: String,
    github: Option<Arc<GitHubGate>>,
    http: reqwest::Client,
    released: Arc<std::sync::OnceLock<Released>>,
    landed: Arc<std::sync::OnceLock<Landed>>,
    changed: Arc<std::sync::OnceLock<Changed>>,
    views: Hits,
    tries: Hits,
    failed: Hits,
    disk: Arc<Mutex<()>>,
    runs: Arc<tokio::sync::Mutex<()>>,
    marks: Arc<Mutex<Marks>>,
    follow: Arc<Mutex<FollowLive>>,
}

#[derive(Default)]
struct FollowLive {
    on: bool,
    waiting: String,
    live_on: bool,
    trains: Option<crate::live_train::Cfg>,
    stats_on: bool,
    runner_seen: Option<(Instant, Value)>,
}

#[derive(Clone, Default, Serialize, Deserialize, PartialEq, Eq, Debug)]
pub(crate) struct Live {
    #[serde(default)]
    pub(crate) action: String,
    #[serde(default)]
    pub(crate) version: String,
    #[serde(default)]
    pub(crate) from: String,
    #[serde(default)]
    pub(crate) at: String,
    #[serde(default)]
    pub(crate) error: String,
    #[serde(default)]
    pub(crate) services: Vec<String>,
    #[serde(default)]
    pub(crate) held_version: String,
    #[serde(default)]
    pub(crate) held_reason: String,
    #[serde(default)]
    pub(crate) rechecks: u32,
    #[serde(default)]
    pub(crate) unchecked: bool,
    #[serde(default)]
    pub(crate) kind: String,
}

#[derive(Clone, Default, Serialize, Deserialize, PartialEq, Eq, Debug)]
struct LiveCheck {
    #[serde(default)]
    status: String,
    #[serde(default)]
    version: String,
    #[serde(default)]
    from: String,
    #[serde(default)]
    at: String,
}

type Owed = std::collections::BTreeMap<String, Debt>;

#[derive(Clone, Default, Serialize, Deserialize, PartialEq, Eq, Debug)]
struct Debt {
    #[serde(default)]
    version: String,
    #[serde(default)]
    tries: u32,
    #[serde(default)]
    sent: String,
    #[serde(default)]
    at: String,
    #[serde(default)]
    done: bool,
    #[serde(default)]
    carried: bool,
    #[serde(default)]
    kept_unsure: bool,
}

impl Debt {
    fn tried(&mut self, side: &str) {
        self.sent.clear();
        self.at = chrono::Utc::now().to_rfc3339();
        self.tries = self.tries.saturating_add(1);
        if self.tries == OWED_TRIES {
            log::error!("live follows beta: {side} is still owed since {} after {} tries, now sent once a day", self.version, self.tries);
        }
    }
}

fn or_default<'de, D: serde::Deserializer<'de>, T: serde::de::DeserializeOwned + Default>(from: D) -> Result<T, D::Error> {
    Ok(serde_json::from_value(Value::deserialize(from)?).unwrap_or_default())
}

fn owed_or_none<'de, D: serde::Deserializer<'de>>(from: D) -> Result<Owed, D::Error> {
    Ok(serde_json::from_value(Value::deserialize(from)?).unwrap_or_default())
}

fn sides_of(services: &[String]) -> Vec<&'static str> {
    let named = |names: &[&str]| services.iter().any(|s| names.contains(&s.as_str()));
    [("admin", named(&["admin-web", "admin-api"])), ("blog", named(&["blog"]))].into_iter().filter(|(_, sent)| *sent).map(|(side, _)| side).collect()
}

#[derive(Clone, Default)]
struct Extra {
    from: String,
    rollback: bool,
    by_auto: bool,
    pages: Option<String>,
}

#[derive(Clone, Default, Serialize, Deserialize, PartialEq, Eq, Debug)]
pub(crate) struct Follow {
    #[serde(default)]
    version: String,
    #[serde(default)]
    at: String,
    #[serde(default)]
    status: String,
    #[serde(default)]
    error: String,
    #[serde(default)]
    pulls: u32,
    #[serde(default)]
    again: String,
    #[serde(default)]
    since: String,
}

impl Follow {
    fn pull_again(&self, cur: Option<&Current>) -> Option<chrono::DateTime<chrono::Utc>> {
        let left_as_it_failed = cur.is_some_and(|c| c.failed && !c.timed_out && !c.pending && c.by == AUTO);
        time_of(&self.again).filter(|_| self.status == "error" && left_as_it_failed)
    }
}

#[derive(Default)]
struct Marks {
    count: u64,
    promoted: HashMap<String, (String, Vec<(Vec<String>, u64)>)>,
    running: Option<String>,
    replacing: Option<(chrono::DateTime<chrono::Utc>, Option<chrono::DateTime<chrono::Utc>>)>,
    runner_swap: Option<Instant>,
    checking_live: bool,
    runner_away: bool,
}

pub(crate) struct CheckingLive(Arc<Ctl>);

impl Drop for CheckingLive {
    fn drop(&mut self) {
        self.0.marks.lock().unwrap_or_else(|e| e.into_inner()).checking_live = false;
    }
}

struct Running(Arc<Ctl>);

impl Drop for Running {
    fn drop(&mut self) {
        let mut marks = self.0.marks.lock().unwrap_or_else(|e| e.into_inner());
        if marks.running.take().as_deref() == Some(FOLLOWER) {
            if let Some((_, end)) = marks.replacing.as_mut() {
                *end = Some(chrono::Utc::now());
            }
        }
    }
}

#[derive(Clone, Default, Serialize, Deserialize)]
struct Current {
    version: String,
    by: String,
    at: String,
    #[serde(default)]
    failed: bool,
    #[serde(default)]
    timed_out: bool,
    #[serde(default)]
    services: Vec<String>,
    #[serde(default)]
    pending: bool,
    #[serde(default)]
    asked: String,
    #[serde(default)]
    came_from: String,
}

impl Current {
    fn settled(&self) -> bool {
        !self.failed && !self.timed_out && !self.pending
    }

    fn just_landed(&self, now: chrono::DateTime<chrono::Utc>) -> bool {
        self.settled() && chrono::DateTime::parse_from_rfc3339(&self.at).is_ok_and(|at| (0..MOVE_SEEN_SECS).contains(&(now - at.with_timezone(&chrono::Utc)).num_seconds()))
    }
}

#[derive(Default, Serialize, Deserialize)]
struct Disk {
    #[serde(default)]
    flags: std::collections::BTreeMap<String, Flag>,
    #[serde(default)]
    current: std::collections::BTreeMap<String, Current>,
    #[serde(default)]
    follow: Follow,
    #[serde(default)]
    check: Check,
    #[serde(default)]
    live: Live,
    #[serde(default)]
    live_check: LiveCheck,
    #[serde(default)]
    live_top: String,
    #[serde(default)]
    stats: crate::stats_follow::Run,
    #[serde(default)]
    stats_check: Check,
    #[serde(default, deserialize_with = "owed_or_none")]
    owed: Owed,
    #[serde(default, deserialize_with = "or_default")]
    train: crate::live_train::State,
    #[serde(default, deserialize_with = "or_default")]
    watch: crate::live_follow::Watch,
}

impl Disk {
    fn owe(&mut self, plan: &Plan, rollback: bool, by_hand: bool) {
        let sides = sides_of(&plan.services);
        if rollback {
            for side in sides {
                if let Some(debt) = self.owed.get_mut(side) {
                    debt.done = false;
                }
            }
            return;
        }
        self.owed.retain(|side, debt| !debt.done || (by_hand && !sides.contains(&side.as_str())));
        for side in sides {
            let debt = self.owed.entry(side.to_owned()).and_modify(|debt| debt.kept_unsure = true).or_insert_with(|| Debt { version: plan.version.clone(), ..Debt::default() });
            debt.sent = plan.version.clone();
            if newer(&debt.version, &plan.version) {
                debt.version = plan.version.clone();
            }
        }
    }

    fn owe_left_out(&mut self, plan: &Plan) -> Vec<(&'static str, Option<Debt>)> {
        let sent = sides_of(&plan.services);
        let mut before = vec![];
        for side in SIDES.into_iter().filter(|side| !sent.contains(side)) {
            let was = self.owed.get(side).cloned();
            let mut debt = was.clone().unwrap_or_default();
            if was.is_none() || debt.done || newer(&plan.version, &debt.version) {
                debt.version = plan.version.clone();
            }
            if debt.done {
                debt.sent.clear();
            }
            debt.done = false;
            debt.tries = 0;
            self.owed.insert(side.to_owned(), debt);
            before.push((side, was));
        }
        before
    }

    fn left_out_checked(&mut self, before: &[(&'static str, Option<Debt>)], changed: &[&str]) {
        for (side, was) in before.iter().filter(|(side, _)| !changed.contains(side)) {
            match was {
                Some(debt) => self.owed.insert((*side).to_owned(), debt.clone()),
                None => self.owed.remove(*side),
            };
        }
    }

    fn settle_owed(&mut self, plan: &Plan, missed: &[&str]) {
        for side in sides_of(&plan.services) {
            let Some(debt) = self.owed.get_mut(side) else { continue };
            if missed.contains(&side) {
                debt.tried(side);
            } else if plan.op == "promote" || debt.version == plan.version || newer(&plan.version, &debt.version) {
                debt.tries = 0;
                debt.done = true;
            }
        }
    }

    fn rolled_back(&mut self, plan: &Plan, missed: &[&str]) {
        for side in sides_of(&plan.services) {
            let Some(debt) = self.owed.get_mut(side).filter(|_| !missed.contains(&side)) else { continue };
            if !debt.kept_unsure {
                self.owed.remove(side);
            } else if newer(&debt.version, &plan.version) {
                debt.version = plan.version.clone();
            }
        }
    }

    fn run_ended(&mut self, plan: &Plan, rollback: bool, error: &str) {
        let missed = if error.is_empty() { Some(vec![]) } else { steps_missed(error) };
        match missed {
            Some(missed) if rollback => self.rolled_back(plan, &missed),
            Some(missed) => self.settle_owed(plan, &missed),
            None if error == REFUSED && !rollback => {
                for side in sides_of(&plan.services) {
                    if let Some(debt) = self.owed.get_mut(side) {
                        debt.sent.clear();
                    }
                }
            }
            None => {}
        }
    }

    fn carried(&self, side: &str) -> bool {
        self.owed.get(side).is_some_and(|debt| debt.carried)
    }

    fn raise_live_top(&mut self, version: &str) -> bool {
        let higher = vnum(version).is_some_and(|v| vnum(&self.live_top).is_none_or(|top| v > top));
        if higher {
            self.live_top = version.to_owned();
        }
        higher
    }

    fn check_was_cut_off(&self) -> bool {
        let (run, Some(main)) = (&self.live, self.current.get("main")) else { return false };
        let (Some(started), Some(ended)) = (time_of(&run.at), time_of(&main.at)) else { return false };
        let unjudged = match run.action.as_str() {
            "started" => main.settled() && main.version == run.version && ended >= started,
            "failed" => run.unchecked && main.failed && ended <= started,
            _ => false,
        };
        unjudged
            && vnum(&run.version).is_some()
            && vnum(&run.from).is_some()
            && main.by == AUTO
            && chrono::Utc::now() - ended < chrono::TimeDelta::days(1)
            && time_of(&self.live_check.at).is_none_or(|checked| checked <= started)
    }
}

fn time_of(at: &str) -> Option<chrono::DateTime<chrono::Utc>> {
    chrono::DateTime::parse_from_rfc3339(at).ok().map(|t| t.with_timezone(&chrono::Utc))
}

#[derive(Clone, Default, Serialize, Deserialize, PartialEq, Eq, Debug)]
struct Check {
    #[serde(default)]
    status: String,
    #[serde(default)]
    version: String,
    #[serde(default)]
    at: String,
}

#[derive(Clone, Serialize, Deserialize)]
struct Event {
    id: u64,
    at: String,
    op: String,
    slot: String,
    version: String,
    services: Vec<String>,
    by: String,
    ip: String,
    status: String,
    error: String,
    duration_ms: u64,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    kind: String,
}

#[derive(Deserialize)]
struct DeployBody {
    slot: String,
    version: String,
    #[serde(default)]
    services: Vec<String>,
    #[serde(default)]
    redeploy: bool,
}

#[derive(Deserialize)]
struct PromoteBody {
    version: String,
    #[serde(default)]
    voice: bool,
}

#[derive(Clone, Deserialize)]
struct FlagBody {
    service: String,
    ai: bool,
    promote: bool,
}

#[derive(Deserialize)]
struct FlagsBody {
    services: Vec<FlagBody>,
}

#[derive(Serialize, Deserialize)]
struct Wire {
    op: String,
    slot: String,
    version: String,
    services: Vec<String>,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    from: String,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    rollback: bool,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    by: String,
}

enum Caller {
    Owner(String),
    Token,
}

impl Ctl {
    fn hold(&self) -> std::sync::MutexGuard<'_, ()> {
        self.disk.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn load(&self) -> Disk {
        let _held = self.hold();
        self.read_disk()
    }

    fn read_disk(&self) -> Disk {
        let path = self.dir.join("slot-state.json");
        let Ok(raw) = std::fs::read(&path) else { return Disk::default() };
        serde_json::from_slice(&raw).unwrap_or_else(|e| {
            let bad = self.dir.join("slot-state.json.bad");
            if std::fs::read(&bad).ok().as_ref() != Some(&raw) {
                log::warn!("{} is not readable ({e}); starting over, the old one is at {}", path.display(), bad.display());
                let _ = std::fs::write(&bad, &raw);
            }
            Disk::default()
        })
    }

    fn write_disk(&self, disk: &Disk) {
        let _ = std::fs::create_dir_all(&self.dir);
        let path = self.dir.join("slot-state.json");
        let tmp = self.dir.join("slot-state.json.tmp");
        if let Ok(raw) = serde_json::to_vec(disk) {
            if std::fs::write(&tmp, raw).is_ok() {
                let _ = std::fs::rename(tmp, path);
            }
        }
    }

    fn audit(&self, event: &Event) {
        let _held = self.hold();
        self.append(event);
    }

    fn mark_now(&self) -> u64 {
        self.marks.lock().unwrap_or_else(|e| e.into_inner()).count
    }

    fn promoted(&self, plan: &Plan) {
        let mut marks = self.marks.lock().unwrap_or_else(|e| e.into_inner());
        marks.count += 1;
        let at = marks.count;
        let entry = marks.promoted.entry(plan.slot.clone()).or_insert_with(|| (plan.version.clone(), vec![]));
        if entry.0 != plan.version {
            *entry = (plan.version.clone(), vec![]);
        }
        entry.1.push((plan.services.clone(), at));
    }

    fn forget_promotes(&self, slot: &str) {
        let mut marks = self.marks.lock().unwrap_or_else(|e| e.into_inner());
        marks.count += 1;
        marks.promoted.remove(slot);
    }

    fn promoted_since(&self, plan: &Plan, arrived: u64) -> bool {
        let marks = self.marks.lock().unwrap_or_else(|e| e.into_inner());
        marks.promoted.get(&plan.slot).is_some_and(|(version, runs)| *version == plan.version && runs.iter().any(|(services, at)| *services == plan.services && *at > arrived))
    }

    pub(crate) fn running(&self) -> Option<String> {
        self.marks.lock().unwrap_or_else(|e| e.into_inner()).running.clone()
    }

    fn save(&self, event: &Event, change: impl FnOnce(&mut Disk)) {
        let _held = self.hold();
        let mut disk = self.read_disk();
        change(&mut disk);
        self.write_disk(&disk);
        self.append(event);
    }

    fn append(&self, event: &Event) {
        let _ = std::fs::create_dir_all(&self.dir);
        let path = self.dir.join("slot-audit.jsonl");
        let mut lines: Vec<String> = std::fs::read_to_string(&path).unwrap_or_default().lines().map(str::to_owned).collect();
        let mut event = event.clone();
        event.id = lines.iter().filter_map(|l| serde_json::from_str::<Event>(l).ok()).map(|e| e.id).max().unwrap_or(0).saturating_add(1);
        if let Ok(line) = serde_json::to_string(&event) {
            lines.push(line);
        }
        if lines.len() > AUDIT_KEEP {
            lines = lines.split_off(lines.len() - AUDIT_KEEP);
        }
        let _ = std::fs::write(path, lines.join("\n") + "\n");
    }

    fn events(&self) -> Vec<Event> {
        let _held = self.hold();
        let path = self.dir.join("slot-audit.jsonl");
        let Ok(raw) = std::fs::read_to_string(path) else { return Vec::new() };
        raw.lines().filter_map(|l| serde_json::from_str(l).ok()).collect()
    }

    fn charge(hits: &Hits, keys: &[(&str, usize)]) -> bool {
        let now = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0);
        let mut map = hits.lock().unwrap_or_else(|e| e.into_inner());
        map.retain(|_, hits| {
            hits.retain(|t| now.saturating_sub(*t) < WINDOW);
            !hits.is_empty()
        });
        if keys.iter().any(|(ip, _)| !map.contains_key(*ip)) && map.len() >= 10000 {
            return false;
        }
        if keys.iter().any(|(ip, budget)| map.get(*ip).map(|h| h.len()).unwrap_or(0) >= *budget) {
            return false;
        }
        for (ip, _) in keys {
            map.entry((*ip).to_owned()).or_default().push(now);
        }
        true
    }

    fn allow_view(&self, ip: &str) -> bool {
        Self::charge(&self.views, &[(ip, 600)])
    }

    fn allow_change(&self, ip: &str) -> bool {
        Self::charge(&self.tries, &[(ip, MAX_HITS), ("*", MAX_ALL)])
    }

    fn allow_failed(&self, ip: &str) -> bool {
        Self::charge(&self.failed, &[(ip, MAX_HITS), ("*", MAX_ALL)])
    }
}

fn bearer(headers: &HeaderMap) -> Option<String> {
    let raw = headers.get(header::AUTHORIZATION)?.to_str().ok()?;
    let token = raw.strip_prefix("Bearer ")?.trim();
    if token.is_empty() || token.len() > 256 {
        return None;
    }
    Some(token.to_owned())
}

fn caller(ctl: &Ctl, headers: &HeaderMap) -> Option<Caller> {
    if let Some(gh) = &ctl.github {
        if let Ok(Editor::GitHub { login, .. }) = gh.check(headers, Instant::now()) {
            return Some(Caller::Owner(format!("gh:{login}")));
        }
    }
    if let Some(token) = bearer(headers) {
        if slots::tokens_match(&token, &ctl.token) {
            return Some(Caller::Token);
        }
    }
    None
}

fn who_of(caller: &Caller) -> Who<'_> {
    match caller {
        Caller::Owner(name) => Who::Owner(name),
        Caller::Token => Who::Token,
    }
}

fn refuse(deny: Deny) -> (StatusCode, Json<Value>) {
    (deny.status(), Json(json!({ "error": deny.message() })))
}

fn too_many() -> (StatusCode, Json<Value>) {
    (StatusCode::TOO_MANY_REQUESTS, Json(json!({ "error": TOO_MANY })))
}

fn refuse_stranger(ctl: &Ctl, ip: &str) -> (StatusCode, Json<Value>) {
    if !ctl.allow_failed(ip) {
        return too_many();
    }
    log::warn!("slots refused a change without a sign-in from {ip:.64}");
    refuse(Deny::Auth)
}

fn event_from(id: u64, plan: &Plan, by: &str, ip: &str, status: &str, error: &str, duration_ms: u64) -> Event {
    Event {
        id,
        at: chrono::Utc::now().to_rfc3339(),
        op: plan.op.into(),
        slot: plan.slot.clone(),
        version: plan.version.clone(),
        services: plan.services.clone(),
        by: by.into(),
        ip: ip.into(),
        status: status.into(),
        error: error.into(),
        duration_ms,
        kind: String::new(),
    }
}

pub(crate) fn can_view(ctl: &Ctl, headers: &HeaderMap) -> bool {
    if ctl.github.as_ref().is_some_and(|g| g.reader(headers, Instant::now())) {
        return true;
    }
    bearer(headers).is_some_and(|token| slots::tokens_match(&token, &ctl.token))
}

fn service_rows(flags: &std::collections::BTreeMap<String, Flag>) -> Vec<Value> {
    let defaults = slots::defaults();
    flags
        .iter()
        .map(|(name, flag)| {
            let def = defaults.get(name);
            json!({ "service": name, "ai": flag.ai, "promote": flag.promote, "default_ai": def.is_some_and(|d| d.ai), "default_promote": def.is_some_and(|d| d.promote) })
        })
        .collect()
}

async fn view(State(ctl): State<Arc<Ctl>>, headers: HeaderMap) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    if !can_view(&ctl, &headers) {
        return Err(if ctl.allow_view(&crate::auth::client_ip(&headers)) { refuse(Deny::Auth) } else { too_many() });
    }
    let running = ctl.running();
    let disk = ctl.load();
    let services = service_rows(&slots::merge_flags(&disk.flags));
    let mut slots = Vec::new();
    for slot in slots::SLOTS {
        let cur = disk.current.get(slot);
        slots.push(json!({
            "slot": slot,
            "host": slots::slot_host(slot).unwrap_or(""),
            "version": cur.map(|c| c.version.clone()).unwrap_or_default(),
            "by": cur.map(|c| c.by.clone()).unwrap_or_default(),
            "at": cur.map(|c| c.at.clone()).unwrap_or_default(),
            "failed": cur.is_some_and(|c| c.failed),
            "timed_out": cur.is_some_and(|c| c.timed_out),
            "asked": cur.map(|c| c.asked.clone()).unwrap_or_default(),
            "running": cur.is_some_and(|c| c.pending) && running.as_deref() == Some(slot),
            "lost_track": cur.is_some_and(|c| c.pending) && running.as_deref() != Some(slot),
            "follows_main": slot == FOLLOWER && ctl.follow_on(),
            "follows_beta": slot == "main" && ctl.live_on(),
        }));
    }
    let mut events = ctl.events();
    events.reverse();
    Ok(Json(json!({ "slots": slots, "services": services, "events": events, "follow": ctl.follow_status(), "live": ctl.live_status() })))
}

async fn deploy(State(ctl): State<Arc<Ctl>>, headers: HeaderMap, body: Result<Json<DeployBody>, axum::extract::rejection::JsonRejection>) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let body = body.map(|j| j.0).map_err(|_| Deny::Version);
    let redeploy = body.as_ref().is_ok_and(|b| b.redeploy);
    act(&ctl, &headers, body, redeploy, |b| {
        if b.slot == "main" {
            Ask::Main { version: &b.version, services: &b.services }
        } else {
            Ask::Slot { slot: &b.slot, version: &b.version }
        }
    })
    .await
}

async fn promote(State(ctl): State<Arc<Ctl>>, headers: HeaderMap, body: Result<Json<PromoteBody>, axum::extract::rejection::JsonRejection>) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    act(&ctl, &headers, body.map(|j| j.0).map_err(|_| Deny::Version), false, |b| Ask::Promote { version: &b.version, voice: b.voice }).await
}

async fn flags(State(ctl): State<Arc<Ctl>>, headers: HeaderMap, body: Result<Json<FlagsBody>, axum::extract::rejection::JsonRejection>) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let ip = crate::auth::client_ip(&headers);
    let Some(who) = caller(&ctl, &headers) else {
        return Err(refuse_stranger(&ctl, &ip));
    };
    let by = match &who { Caller::Owner(n) => n.clone(), Caller::Token => "token".into() };
    if !ctl.allow_change(&ip) {
        ctl.audit(&event_from(0, &Plan { op: "flags", slot: "main".into(), version: String::new(), services: vec![] }, &by, &ip, "denied", TOO_MANY, 0));
        return Err(too_many());
    }
    let body = match body.map_err(|_| Deny::Service) {
        Ok(Json(body)) => body,
        Err(deny) => {
            ctl.audit(&event_from(0, &Plan { op: "flags", slot: "main".into(), version: String::new(), services: vec![] }, &by, &ip, "denied", deny.message(), 0));
            return Err(refuse(deny));
        }
    };
    let pairs: Vec<(&str, bool, bool)> = body.services.iter().map(|s| (s.service.as_str(), s.ai, s.promote)).collect();
    let plan = match slots::decide(Some(who_of(&who)), Ask::Flags { changes: &pairs }, &ctl.load().flags) {
        Ok(plan) => plan,
        Err(deny) => {
            ctl.audit(&event_from(0, &Plan { op: "flags", slot: "main".into(), version: String::new(), services: vec![] }, &by, &ip, "denied", deny.message(), 0));
            return Err(refuse(deny));
        }
    };
    let saved = body.services.clone();
    ctl.save(&event_from(0, &plan, &by, &ip, "ok", "", 0), |disk| {
        let mut merged = slots::merge_flags(&disk.flags);
        for change in &saved {
            if let Some(flag) = merged.get_mut(&change.service) {
                flag.ai = change.ai;
                flag.promote = change.promote;
            }
        }
        disk.flags = merged;
    });
    Ok(Json(json!({ "ok": true })))
}

async fn act<B>(ctl: &Arc<Ctl>, headers: &HeaderMap, body: Result<B, Deny>, redeploy: bool, ask: impl for<'a> FnOnce(&'a B) -> Ask<'a>) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let arrived = ctl.mark_now();
    let ip = crate::auth::client_ip(headers);
    let Some(who) = caller(ctl, headers) else {
        return Err(refuse_stranger(ctl, &ip));
    };
    let by = match &who { Caller::Owner(n) => n.clone(), Caller::Token => "token".into() };
    if !ctl.allow_change(&ip) {
        ctl.audit(&event_from(0, &Plan { op: "deny", slot: String::new(), version: String::new(), services: vec![] }, &by, &ip, "denied", TOO_MANY, 0));
        return Err(too_many());
    }
    let body = match body {
        Ok(body) => body,
        Err(deny) => {
            ctl.audit(&event_from(0, &Plan { op: "deny", slot: String::new(), version: String::new(), services: vec![] }, &by, &ip, "denied", deny.message(), 0));
            return Err(refuse(deny));
        }
    };
    let flags = slots::merge_flags(&ctl.load().flags);
    let plan = match slots::decide(Some(who_of(&who)), ask(&body), &flags) {
        Ok(plan) => plan,
        Err(deny) => {
            ctl.audit(&event_from(0, &Plan { op: "deny", slot: String::new(), version: String::new(), services: vec![] }, &by, &ip, "denied", deny.message(), 0));
            return Err(refuse(deny));
        }
    };
    if !slots::validate_exec(&plan) {
        ctl.audit(&event_from(0, &plan, &by, &ip, "denied", Deny::Version.message(), 0));
        return Err(refuse(Deny::Version));
    }
    let mut pages = None;
    if let (Some(released), "slot" | "promote") = (ctl.released.get(), plan.op) {
        let seen = released(plan.version.clone()).await;
        if let Err(why) = seen.released {
            ctl.audit(&event_from(0, &plan, &by, &ip, "denied", why, 0));
            return Err((StatusCode::BAD_REQUEST, Json(json!({ "error": why }))));
        }
        if plan.op == "promote" && main_repeat(ctl.load().current.get("main"), seen.main_on.as_deref(), &plan, chrono::Utc::now()) {
            let why = format!("main is already on {}", plan.version);
            ctl.audit(&event_from(0, &plan, &by, &ip, "denied", &why, 0));
            return Err((StatusCode::CONFLICT, Json(json!({ "error": why }))));
        }
        pages = seen.main_on;
    }
    let turn = ctl.runs.clone().lock_owned().await;
    let run = tokio::spawn(run_and_save(ctl.clone(), turn, plan, by, ip, redeploy, arrived, Extra { pages, ..Extra::default() }));
    run.await.unwrap_or_else(|_| Err((StatusCode::SERVICE_UNAVAILABLE, Json(json!({ "error": "the run stopped" })))))
}

fn main_repeat(last: Option<&Current>, pages: Option<&str>, plan: &Plan, now: chrono::DateTime<chrono::Utc>) -> bool {
    let pages_agree = pages == Some(plan.version.as_str());
    let pages_lag = |c: &Current| c.just_landed(now) && pages.is_none_or(|on| on == c.came_from);
    match last {
        Some(c) if !c.settled() => false,
        Some(c) if vnum(&c.version).is_some() => c.version == plan.version && (pages_agree || (pages_lag(c) && plan.services.iter().all(|s| c.services.contains(s)))),
        _ => pages_agree,
    }
}

fn already_on(cur: Option<&Current>, plan: &Plan, redeploy: bool, finished_since: bool) -> bool {
    match plan.op {
        "slot" => !redeploy && cur.is_some_and(|c| !c.failed && !c.timed_out && !c.pending && c.version == plan.version),
        "promote" => finished_since,
        _ => false,
    }
}

enum RunError {
    Busy,
    NotSent,
    TimedOut,
    Failed(String),
    Landed(String),
    NotPulled,
}

pub(crate) const BUSY: &str = "runner is busy with an earlier run";
pub(crate) const UNREACHABLE: &str = "runner is unreachable";
const REFUSED: &str = "runner refused";
const TIMED_OUT: &str = "timed out, may still finish";

fn left_from(main: Option<&Current>, pages: Option<&str>) -> Option<Vec<String>> {
    if main.is_some_and(|c| !c.settled()) {
        return None;
    }
    let pages = pages.filter(|v| vnum(v).is_some())?;
    let mut on = vec![pages.to_owned()];
    on.extend(main.map(|c| c.version.clone()).filter(|v| vnum(v).is_some() && v != pages));
    Some(on)
}

fn ask_changed(ctl: &Ctl, main: Option<&Current>, pages: Option<&str>, version: &str) -> Option<tokio::task::JoinHandle<Option<Vec<&'static str>>>> {
    let changed = ctl.changed.get()?;
    let from = left_from(main, pages)?.into_iter().filter(|on| on != version).collect();
    Some(tokio::spawn(changed(from, version.to_owned())))
}

async fn changed_by(asked: Option<tokio::task::JoinHandle<Option<Vec<&'static str>>>>, wait: Duration) -> Option<Vec<&'static str>> {
    tokio::time::timeout(wait, asked?).await.ok()?.ok()?
}

#[allow(clippy::too_many_arguments)]
async fn run_and_save(ctl: Arc<Ctl>, turn: tokio::sync::OwnedMutexGuard<()>, plan: Plan, by: String, ip: String, redeploy: bool, arrived: u64, extra: Extra) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let _turn = turn;
    let kind = match (plan.op, extra.by_auto) {
        ("promote", false) => crate::live_train::HAND.to_owned(),
        ("promote", true) if extra.rollback => crate::live_train::ROLLBACK.to_owned(),
        ("promote", true) => ctl.live_state().kind,
        _ => String::new(),
    };
    let note = |status: &str, error: &str, ms: u64| Event { kind: kind.clone(), ..event_from(0, &plan, &by, &ip, status, error, ms) };
    if already_on(ctl.load().current.get(&plan.slot), &plan, redeploy, ctl.promoted_since(&plan, arrived)) {
        let why = format!("{} is already on {}", plan.slot, plan.version);
        ctl.audit(&note("denied", &why, 0));
        return Err((StatusCode::CONFLICT, Json(json!({ "error": why }))));
    }
    let kept = plan.op == "slot" || plan.op == "promote";
    let disk = ctl.load();
    let (before, top_before, owed_before) = (disk.current.get(&plan.slot).cloned(), disk.live_top, disk.owed);
    let near_try = plan.slot == FOLLOWER && by == AUTO && disk.follow.version == plan.version && disk.follow.pulls > 0;
    let mut replaced_before = None;
    let _running = kept.then(|| {
        let mut marks = ctl.marks.lock().unwrap_or_else(|e| e.into_inner());
        replaced_before = marks.replacing;
        marks.running = Some(plan.slot.clone());
        if plan.slot == FOLLOWER {
            marks.replacing = Some((chrono::Utc::now(), None));
        }
        drop(marks);
        Running(ctl.clone())
    });
    let start = note("started", "", 0);
    let by_hand = plan.op == "promote" && !extra.by_auto;
    let mut left_out = vec![];
    if kept {
        let slot = plan.slot.clone();
        let who = by.clone();
        let asked = plan.version.clone();
        ctl.save(&start, |disk| {
            if plan.op == "promote" {
                disk.raise_live_top(&asked);
                disk.owe(&plan, extra.rollback, by_hand);
            }
            if by_hand {
                left_out = disk.owe_left_out(&plan);
            }
            disk.current.insert(slot, Current { version: String::new(), by: who, at: chrono::Utc::now().to_rfc3339(), pending: true, asked, ..Current::default() });
        });
    } else {
        ctl.audit(&start);
    }
    let started = Instant::now();
    let asked = if by_hand { ask_changed(&ctl, before.as_ref(), extra.pages.as_deref(), &plan.version) } else { None };
    let ran = match call_runner(&ctl, &plan, &extra).await {
        Ok(()) => check_landed(&ctl, &plan, &extra).await,
        other => other,
    };
    let wait = if ran.is_ok() { LEFT_OUT_WAIT.saturating_sub(started.elapsed()) } else { Duration::ZERO };
    let changed = changed_by(asked, wait).await;
    if by_hand && changed.is_none() && !matches!(ran, Err(RunError::Busy)) {
        log::warn!("main {} by hand: no answer on whether admin or blog changed, the next version sends both", plan.version);
    }
    let train = plan.op == "promote" && extra.by_auto && !extra.rollback;
    match ran {
        Ok(()) => {
            let ms = started.elapsed().as_millis() as u64;
            let event = note("ok", "", ms);
            if plan.op == "slot" || plan.op == "promote" {
                let slot = plan.slot.clone();
                let version = plan.version.clone();
                let services = plan.services.clone();
                let who = by.clone();
                ctl.save(&event, |disk| {
                    if plan.op == "promote" {
                        disk.run_ended(&plan, extra.rollback, "");
                    }
                    if by_hand {
                        let left = extra.pages.clone().or_else(|| before.as_ref().map(|c| c.version.clone())).filter(|v| vnum(v).is_some()).unwrap_or_default();
                        disk.train.moved(crate::live_train::HAND, &version, &left, "", chrono::Utc::now());
                    }
                    if let Some(changed) = &changed {
                        disk.left_out_checked(&left_out, changed);
                    }
                    if slot == FOLLOWER {
                        disk.follow.since.clear();
                    }
                    disk.current.insert(slot, Current { version, by: who, at: chrono::Utc::now().to_rfc3339(), services, came_from: before.map(|c| c.version).unwrap_or_default(), ..Current::default() });
                });
            } else {
                ctl.save(&event, |disk| disk.settle_owed(&plan, &[]));
            }
            if plan.op == "promote" {
                ctl.promoted(&plan);
            } else {
                ctl.forget_promotes(&plan.slot);
            }
            Ok(Json(json!({ "ok": true, "slot": plan.slot, "version": plan.version, "services": plan.services, "duration_ms": ms })))
        }
        Err(fault) if matches!(fault, RunError::Busy) || (train && matches!(fault, RunError::NotSent)) => {
            let (status, error, code) = if matches!(fault, RunError::Busy) { ("busy", BUSY, StatusCode::LOCKED) } else { ("error", UNREACHABLE, StatusCode::BAD_GATEWAY) };
            let event = note(status, error, 0);
            if kept {
                let slot = plan.slot.clone();
                ctl.save(&event, |disk| {
                    if plan.op == "promote" && disk.live_top == plan.version {
                        disk.live_top = top_before;
                    }
                    if plan.op == "promote" {
                        disk.owed = owed_before;
                    }
                    match before {
                        Some(cur) => {
                            disk.current.insert(slot, cur);
                        }
                        None => {
                            disk.current.remove(&slot);
                        }
                    }
                });
            } else {
                ctl.audit(&event);
            }
            Err((code, Json(json!({ "error": error }))))
        }
        Err(fault) => {
            let ms = started.elapsed().as_millis() as u64;
            let timed_out = matches!(fault, RunError::TimedOut);
            let landed = matches!(fault, RunError::Landed(_));
            let not_pulled = matches!(fault, RunError::NotPulled);
            let not_sent = matches!(fault, RunError::NotSent);
            let (status, error) = match fault {
                RunError::Failed(error) | RunError::Landed(error) => ("error", error),
                RunError::NotPulled => ("error", REFUSED.to_owned()),
                RunError::NotSent => ("error", UNREACHABLE.to_owned()),
                _ => ("timed out", TIMED_OUT.to_owned()),
            };
            if landed && plan.op == "promote" && !extra.by_auto {
                let mut live = ctl.live_state();
                live.action = "failed".into();
                live.version = plan.version.clone();
                live.from = before.as_ref().map(|c| c.version.clone()).filter(|v| vnum(v).is_some()).unwrap_or_default();
                live.at = chrono::Utc::now().to_rfc3339();
                live.error = error.clone();
                live.services = plan.services.clone();
                live.unchecked = false;
                live.kind = kind.clone();
                ctl.write_live(live);
            }
            let event = note(status, &error, ms);
            if plan.op == "slot" || plan.op == "promote" {
                let slot = plan.slot.clone();
                let who = by.clone();
                let asked = if timed_out { plan.version.clone() } else { String::new() };
                let version = if timed_out {
                    String::new()
                } else {
                    before.map(|c| c.version).filter(|v| vnum(v).is_some()).unwrap_or_default()
                };
                ctl.save(&event, |disk| {
                    if not_sent && by_hand && disk.live_top == plan.version {
                        disk.live_top = top_before;
                    }
                    if plan.op == "promote" {
                        disk.run_ended(&plan, extra.rollback, &error);
                    }
                    if let Some(changed) = &changed {
                        disk.left_out_checked(&left_out, changed);
                    }
                    disk.current.insert(slot, Current { version, by: who, at: chrono::Utc::now().to_rfc3339(), failed: !timed_out, timed_out, asked, ..Current::default() });
                });
            } else {
                ctl.audit(&event);
            }
            if not_pulled && near_try {
                let mut marks = ctl.marks.lock().unwrap_or_else(|e| e.into_inner());
                marks.running = None;
                marks.replacing = replaced_before;
            }
            ctl.forget_promotes(&plan.slot);
            let code = if timed_out { StatusCode::GATEWAY_TIMEOUT } else { StatusCode::SERVICE_UNAVAILABLE };
            let mut body = json!({ "error": error });
            if not_pulled {
                body["not_pulled"] = json!(plan.version);
            }
            Err((code, Json(body)))
        }
    }
}

async fn check_landed(ctl: &Ctl, plan: &Plan, extra: &Extra) -> Result<(), RunError> {
    if !matches!((plan.op, plan.slot.as_str()), ("promote", "main") | ("slot", FOLLOWER)) {
        return Ok(());
    }
    let Some(landed) = ctl.landed.get().cloned() else { return Ok(()) };
    let Err(first) = landed(plan.slot.clone(), plan.version.clone()).await else { return Ok(()) };
    log::warn!("{} {}: {first}, rolling again", plan.slot, plan.version);
    match call_runner(ctl, plan, extra).await {
        Ok(()) => {}
        Err(RunError::Failed(e)) => return Err(RunError::Landed(format!("{first}; the second roll failed: {e}"))),
        Err(RunError::NotPulled) => return Err(RunError::Landed(format!("{first}; the second roll failed: {REFUSED}"))),
        Err(RunError::NotSent) => return Err(RunError::Landed(format!("{first}; the second roll failed: {UNREACHABLE}"))),
        Err(RunError::Busy) => return Err(RunError::Landed(format!("{first}; the runner was busy for a second roll"))),
        Err(e) => return Err(e),
    }
    landed(plan.slot.clone(), plan.version.clone()).await.map_err(|e| RunError::Landed(format!("{e}, after a second roll")))
}

async fn call_runner(ctl: &Ctl, plan: &Plan, extra: &Extra) -> Result<(), RunError> {
    if ctl.runner_url.is_empty() || ctl.runner_token.len() < 32 {
        return Err(RunError::Failed("runner is not configured".into()));
    }
    ctl.wait_runner_swap().await;
    let wire = Wire {
        op: plan.op.into(),
        slot: plan.slot.clone(),
        version: plan.version.clone(),
        services: plan.services.clone(),
        from: extra.from.clone(),
        rollback: extra.rollback,
        by: if extra.by_auto { AUTO.into() } else { String::new() },
    };
    let res = ctl
        .http
        .post(ctl.runner_url.trim_end_matches('/'))
        .bearer_auth(&ctl.runner_token)
        .json(&wire)
        .send()
        .await
        .map_err(|e| match (e.is_connect(), e.is_timeout()) {
            (true, _) => RunError::NotSent,
            (_, true) => RunError::TimedOut,
            _ => RunError::Failed(UNREACHABLE.into()),
        })?;
    if res.status() == reqwest::StatusCode::LOCKED {
        return Err(RunError::Busy);
    }
    if !res.status().is_success() {
        let body = res.json::<Value>().await.unwrap_or_default();
        if plan.op == "slot" && body["error"] == REFUSED && body["not_pulled"] == plan.version.as_str() {
            return Err(RunError::NotPulled);
        }
        let error = body["error"].as_str().map(str::to_owned).filter(|e| !e.is_empty() && e.len() <= 200).unwrap_or_else(|| REFUSED.into());
        return Err(RunError::Failed(error));
    }
    let body = res.json::<Value>().await.unwrap_or_default();
    if let Some(next) = body["runner_follows"].as_str() {
        log::info!("runner follows main: the runner replaces itself with {next}, the next run waits for it");
        ctl.marks.lock().unwrap_or_else(|e| e.into_inner()).runner_swap = Some(Instant::now() + RUNNER_SWAP_WAIT);
        ctl.follow.lock().unwrap_or_else(|e| e.into_inner()).runner_seen = None;
    }
    Ok(())
}

pub(crate) const RUNNER_SWAP_WAIT: Duration = Duration::from_secs(150);
const RUNNER_SEEN_FOR: Duration = Duration::from_secs(15);
const RUNNER_SWAP_EVERY: Duration = Duration::from_millis(500);
const RUNNER_AWAY_ASK: Duration = Duration::from_secs(15);

impl Ctl {
    pub(crate) fn runner_swapping(&self) -> bool {
        self.marks.lock().unwrap_or_else(|e| e.into_inner()).runner_swap.is_some_and(|until| Instant::now() < until)
    }

    async fn wait_runner_swap(&self) {
        while self.runner_swapping() {
            if let Some(seen) = self.ask_runner_follow().await {
                if seen["last"]["action"] != "started" {
                    break;
                }
            }
            tokio::time::sleep(RUNNER_SWAP_EVERY).await;
        }
        self.marks.lock().unwrap_or_else(|e| e.into_inner()).runner_swap = None;
    }

    pub(crate) async fn runner_still_away(&self) -> bool {
        if !self.marks.lock().unwrap_or_else(|e| e.into_inner()).runner_away {
            return false;
        }
        let url = format!("{}/follow", self.runner_url.trim_end_matches('/'));
        let asked = self.http.get(url).bearer_auth(&self.runner_token).timeout(RUNNER_AWAY_ASK).send().await;
        let away = asked.is_err_and(|e| e.is_connect());
        self.marks.lock().unwrap_or_else(|e| e.into_inner()).runner_away = away;
        away
    }

    async fn ask_runner_follow(&self) -> Option<Value> {
        let url = format!("{}/follow", self.runner_url.trim_end_matches('/'));
        let res = self.http.get(url).bearer_auth(&self.runner_token).timeout(Duration::from_secs(3)).send().await.ok()?;
        match res.status().as_u16() {
            200 => res.json::<Value>().await.ok(),
            404 | 405 => Some(json!({ "on": false, "status": "the runner is older than runner follows main", "version": "", "last": {} })),
            _ => None,
        }
    }

    pub(crate) async fn runner_follow_status(&self) -> Value {
        if !self.runner_ready() {
            return json!({ "on": false, "status": "runner is not configured", "version": "", "last": {} });
        }
        let cached = self.follow.lock().unwrap_or_else(|e| e.into_inner()).runner_seen.clone();
        if let Some((at, seen)) = &cached {
            if at.elapsed() < RUNNER_SEEN_FOR {
                return seen.clone();
            }
        }
        let seen = match self.ask_runner_follow().await {
            Some(mut seen) => {
                if let Some(o) = seen.as_object_mut() {
                    o.insert("at".into(), json!(chrono::Utc::now().to_rfc3339()));
                }
                seen
            }
            None => {
                let mut kept = cached.map(|(_, v)| v).unwrap_or_else(|| json!({ "on": null, "version": "", "last": {} }));
                kept["status"] = json!("the runner did not answer");
                let gone = kept["at"].as_str().and_then(time_of).is_none_or(|at| chrono::Utc::now() - at > crate::runner_follow::CUT_OFF_AFTER);
                let last = &mut kept["last"];
                if gone && last["action"] == "started" && last["since"].as_str().is_some_and(|since| !pull_quiet(since, chrono::Utc::now())) {
                    last["action"] = json!("failed");
                    last["error"] = json!("the runner did not answer");
                }
                kept
            }
        };
        let mut seen = seen;
        if let Some(last) = seen["last"].as_object_mut() {
            let quiet = last.get("since").and_then(Value::as_str).is_some_and(|since| pull_quiet(since, chrono::Utc::now()));
            let again = last.get("again").cloned().filter(|_| quiet);
            last.insert("retry_at".into(), json!(again));
        }
        self.follow.lock().unwrap_or_else(|e| e.into_inner()).runner_seen = Some((Instant::now(), seen.clone()));
        seen
    }
}

pub(crate) fn runner_client() -> reqwest::Result<reqwest::Client> {
    reqwest::Client::builder().connect_timeout(Duration::from_secs(10)).timeout(crate::script_run::ANSWER_WAIT).redirect(reqwest::redirect::Policy::none()).build()
}

pub(crate) fn ctl(dir: PathBuf, token: String, runner_url: String, runner_token: String, github: Option<Arc<GitHubGate>>, http: reqwest::Client) -> Arc<Ctl> {
    Arc::new(Ctl { dir, token, runner_url, runner_token, github, http, released: Arc::default(), landed: Arc::default(), changed: Arc::default(), views: Arc::default(), tries: Arc::default(), failed: Arc::default(), disk: Arc::default(), runs: Arc::default(), marks: Arc::default(), follow: Arc::default() })
}

#[cfg(test)]
pub(crate) fn router(dir: PathBuf, token: String, runner_url: String, runner_token: String, github: Option<Arc<GitHubGate>>, http: reqwest::Client, released: Option<Released>) -> Router {
    let ctl = ctl(dir, token, runner_url, runner_token, github, http);
    if let Some(released) = released {
        ctl.set_released(released);
    }
    routes(ctl)
}

fn vnum(v: &str) -> Option<u64> {
    if !slots::version_ok(v) {
        return None;
    }
    v.strip_prefix('v')?.parse().ok()
}

fn follow_pick(latest: &str, cur: Option<&Current>, last: &Follow, now: chrono::DateTime<chrono::Utc>) -> Option<String> {
    let n = vnum(latest)?;
    let on = cur.filter(|c| !c.failed && !c.timed_out && !c.pending).and_then(|c| vnum(&c.version)).unwrap_or(0);
    if on >= n {
        return None;
    }
    match vnum(&last.version) {
        Some(tried) if tried > n => None,
        Some(tried) if tried == n => {
            if last.status == "ok" {
                return None;
            }
            let waited = time_of(&last.at).is_none_or(|t| (now - t).num_seconds() >= FOLLOW_BACKOFF);
            (waited || last.pull_again(cur).is_some_and(|t| now >= t)).then(|| latest.to_owned())
        }
        _ => Some(latest.to_owned()),
    }
}

fn clock(at: chrono::DateTime<chrono::Utc>) -> String {
    at.format("%H:%M utc").to_string()
}

fn follow_why(latest: &str, cur: Option<&Current>, last: &Follow) -> String {
    let Some(n) = vnum(latest) else { return format!("not a v tag {latest}") };
    let beta = cur.filter(|c| !c.failed && !c.timed_out && !c.pending).map(|c| c.version.as_str()).filter(|v| vnum(v).is_some());
    match beta.and_then(vnum) {
        Some(on) if on >= n => return format!("current {}", beta.unwrap_or(latest)),
        _ => {}
    }
    match vnum(&last.version) {
        Some(tried) if tried > n => format!("already tried {}", last.version),
        Some(_) if last.status == "ok" => format!("held at {} by hand", beta.unwrap_or("unknown")),
        Some(_) => {
            let at = last.pull_again(cur).or_else(|| Some(time_of(&last.at)? + chrono::TimeDelta::seconds(FOLLOW_BACKOFF))).map(clock).unwrap_or_default();
            format!("{} {latest}, retry after {at}", if last.status == "started" { "cut off" } else { last.status.as_str() })
        }
        None => format!("waiting {latest}"),
    }
}

pub(crate) enum Followed {
    Idle,
    Busy,
    Unreleased(String, String),
    Deployed(String),
    TimedOut(String),
    NotPulled(String, String),
    Failed(String, String),
}

impl Ctl {
    pub(crate) fn set_released(&self, released: Released) {
        let _ = self.released.set(released);
    }

    pub(crate) fn set_landed(&self, landed: Landed) {
        let _ = self.landed.set(landed);
    }

    pub(crate) fn set_changed(&self, changed: Changed) {
        let _ = self.changed.set(changed);
    }

    pub(crate) async fn main_landed(&self, version: &str) -> bool {
        match self.landed.get().cloned() {
            Some(landed) => landed("main".into(), version.to_owned()).await.is_ok(),
            None => true,
        }
    }

    pub(crate) fn runner_ready(&self) -> bool {
        !self.runner_url.is_empty() && self.runner_token.len() >= 32
    }

    pub(crate) fn set_follow(&self, on: bool) {
        self.follow.lock().unwrap_or_else(|e| e.into_inner()).on = on;
    }

    pub(crate) fn follow_on(&self) -> bool {
        self.follow.lock().unwrap_or_else(|e| e.into_inner()).on
    }

    pub(crate) fn set_waiting(&self, version: &str) {
        self.follow.lock().unwrap_or_else(|e| e.into_inner()).waiting = version.to_owned();
    }

    pub(crate) fn follow_status(&self) -> Value {
        let (on, waiting) = {
            let live = self.follow.lock().unwrap_or_else(|e| e.into_inner());
            (live.on, live.waiting.clone())
        };
        let disk = self.load();
        let retry_at = self.pull_retry(&disk, chrono::Utc::now());
        let last = disk.follow;
        let failed = matches!(last.status.as_str(), "error" | "timed out");
        json!({
            "slot": FOLLOWER,
            "on": on,
            "status": disk.check.status,
            "version": disk.check.version,
            "at": disk.check.at,
            "failed": failed,
            "error": last.error,
            "deploy": { "version": last.version, "status": last.status, "error": last.error, "at": last.at, "retry_at": retry_at },
            "waiting_for_images": waiting,
        })
    }

    fn pull_retry(&self, disk: &Disk, now: chrono::DateTime<chrono::Utc>) -> Option<String> {
        let last = &disk.follow;
        let cur = disk.current.get(FOLLOWER);
        let again = time_of(&last.again).filter(|_| last.status == "error")?;
        let early = last.pull_again(cur).is_some() && pull_quiet(&last.since, now);
        let there = cur.filter(|c| c.settled()).and_then(|c| vnum(&c.version)).is_some_and(|on| vnum(&last.version).is_some_and(|n| on >= n));
        (early || there || self.runs.try_lock().is_err()).then(|| again.to_rfc3339())
    }

    pub(crate) fn follow_wanted(&self, latest: &str) -> Result<String, String> {
        let disk = self.load();
        let cur = disk.current.get(FOLLOWER);
        follow_pick(latest, cur, &disk.follow, chrono::Utc::now()).ok_or_else(|| follow_why(latest, cur, &disk.follow))
    }

    pub(crate) fn record_check(&self, status: &str, version: &str) {
        let _held = self.hold();
        let mut disk = self.read_disk();
        disk.check = Check { status: status.to_owned(), version: version.to_owned(), at: chrono::Utc::now().to_rfc3339() };
        self.write_disk(&disk);
    }

    fn write_follow(&self, follow: Follow) {
        let _held = self.hold();
        let mut disk = self.read_disk();
        disk.follow = follow;
        self.write_disk(&disk);
    }
}

pub(crate) async fn follow_main(ctl: &Arc<Ctl>, latest: &str) -> Followed {
    if !ctl.follow_on() || !ctl.runner_ready() {
        return Followed::Idle;
    }
    let Ok(turn) = ctl.runs.clone().try_lock_owned() else { return Followed::Busy };
    if ctl.running().is_some() || !ctl.live_checked() {
        return Followed::Busy;
    }
    let disk = ctl.load();
    let Some(version) = follow_pick(latest, disk.current.get(FOLLOWER), &disk.follow, chrono::Utc::now()) else { return Followed::Idle };
    let Ok(plan) = slots::decide(Some(Who::Token), Ask::Slot { slot: FOLLOWER, version: &version }, &slots::merge_flags(&disk.flags)) else { return Followed::Idle };
    if plan.slot != FOLLOWER || !slots::validate_exec(&plan) {
        return Followed::Idle;
    }
    if let Some(released) = ctl.released.get() {
        if let Err(why) = released(plan.version.clone()).await.released {
            return Followed::Unreleased(plan.version, why.to_owned());
        }
    }
    let before = disk.follow.clone();
    let at = chrono::Utc::now().to_rfc3339();
    let mut pulls = if before.version == version { before.pulls } else { 0 };
    let mut again = String::new();
    let mut since = if disk.current.get(FOLLOWER).is_some_and(|c| !c.settled()) { before.since.clone() } else { String::new() };
    let started = Follow { version: version.clone(), at: at.clone(), status: "started".into(), pulls, since: since.clone(), ..Follow::default() };
    ctl.write_follow(started.clone());
    if pulls > 0 && ctl.load().follow != started {
        return Followed::Idle;
    }
    let arrived = ctl.mark_now();
    let done = run_and_save(ctl.clone(), turn, plan, AUTO.into(), "stats".into(), false, arrived, Extra { by_auto: true, ..Extra::default() }).await;
    let (status, error, out) = match done {
        Ok(_) => ("ok", String::new(), Followed::Deployed(version.clone())),
        Err((code, _)) if code == StatusCode::LOCKED => {
            ctl.write_follow(before);
            return Followed::Busy;
        }
        Err((code, _)) if code == StatusCode::CONFLICT => ("ok", String::new(), Followed::Deployed(version.clone())),
        Err((code, _)) if code == StatusCode::GATEWAY_TIMEOUT => ("timed out", TIMED_OUT.to_owned(), Followed::TimedOut(version.clone())),
        Err((_, Json(body))) => {
            let error = body["error"].as_str().unwrap_or(REFUSED).to_owned();
            let refused = body["not_pulled"] == version.as_str();
            if !refused {
                since.clear();
            } else if since.is_empty() {
                since = at.clone();
            }
            let wait = PULL_AGAIN.get(pulls as usize).filter(|_| refused);
            let out = match wait {
                Some(secs) => {
                    let due = chrono::Utc::now() + chrono::TimeDelta::seconds(*secs);
                    pulls += 1;
                    again = due.to_rfc3339();
                    Followed::NotPulled(version.clone(), clock(due))
                }
                None => Followed::Failed(version.clone(), error.clone()),
            };
            ("error", error, out)
        }
    };
    if status != "error" {
        since.clear();
    }
    ctl.write_follow(Follow { version, at, status: status.into(), error, pulls, again, since });
    out
}

pub(crate) enum Promoted {
    Busy,
    Away,
    Done,
    TimedOut,
    Refused(String),
    Replaced(String),
    Failed(String),
}

pub(crate) const LIVE_SKIPPED: [&str; 4] = ["voice", "admin-web", "admin-api", "blog"];

pub(crate) fn live_services(flags: &std::collections::BTreeMap<String, Flag>, admin: bool, blog: bool) -> Vec<String> {
    let mut out: Vec<String> = slots::SERVICES.iter().map(|(n, _, _)| *n).filter(|n| !LIVE_SKIPPED.contains(n) && flags.get(*n).is_some_and(|f| f.promote)).map(str::to_owned).collect();
    if admin {
        out.extend(["admin-web".to_owned(), "admin-api".to_owned()]);
    }
    if blog {
        out.push("blog".into());
    }
    out
}

impl Ctl {
    pub(crate) fn set_live_on(&self, on: bool) {
        self.follow.lock().unwrap_or_else(|e| e.into_inner()).live_on = on;
    }

    pub(crate) fn live_on(&self) -> bool {
        self.follow.lock().unwrap_or_else(|e| e.into_inner()).live_on
    }

    pub(crate) fn live_plan(&self, admin: bool, blog: bool) -> Vec<String> {
        live_services(&slots::merge_flags(&self.load().flags), admin, blog)
    }

    pub(crate) fn with_owed(&self, admin: bool, blog: bool, live: &str, now: chrono::DateTime<chrono::Utc>) -> (bool, bool) {
        let _held = self.hold();
        let mut disk = self.read_disk();
        let before = disk.owed.clone();
        let [admin, blog] = [("admin", admin), ("blog", blog)].map(|(side, changed)| {
            let Some(debt) = disk.owed.get_mut(side).filter(|debt| !debt.done) else { return changed };
            if debt.sent == live {
                debt.tried(side);
            }
            if changed {
                debt.tries = 0;
            }
            debt.carried = !changed;
            changed || debt.tries < OWED_TRIES || time_of(&debt.at).is_none_or(|at| now - at >= OWED_AGAIN)
        });
        if disk.owed != before {
            self.write_disk(&disk);
        }
        (admin, blog)
    }

    pub(crate) fn beta_replacing(&self, now: chrono::DateTime<chrono::Utc>, grace_secs: i64) -> bool {
        match self.marks.lock().unwrap_or_else(|e| e.into_inner()).replacing {
            Some((_, None)) => true,
            Some((_, Some(end))) => (now - end).num_seconds() <= grace_secs,
            None => false,
        }
    }

    pub(crate) fn slot_on(&self, slot: &str) -> Option<String> {
        self.load().current.get(slot).filter(|c| !c.timed_out && !c.pending).map(|c| c.version.clone()).filter(|v| vnum(v).is_some())
    }

    #[cfg(test)]
    pub(crate) fn put_on_for_test(&self, slot: &str, version: &str) {
        let _held = self.hold();
        let mut disk = self.read_disk();
        disk.current.insert(slot.to_owned(), Current { version: version.to_owned(), by: AUTO.into(), at: chrono::Utc::now().to_rfc3339(), ..Current::default() });
        self.write_disk(&disk);
    }

    #[cfg(test)]
    pub(crate) fn replacing_for_test(&self, from: chrono::DateTime<chrono::Utc>, to: chrono::DateTime<chrono::Utc>) {
        self.marks.lock().unwrap().replacing = Some((from, Some(to)));
    }

    #[cfg(test)]
    pub(crate) fn put_failed_for_test(&self, slot: &str, version: &str) {
        let _held = self.hold();
        let mut disk = self.read_disk();
        disk.current.insert(slot.to_owned(), Current { version: version.to_owned(), by: AUTO.into(), at: chrono::Utc::now().to_rfc3339(), failed: true, ..Current::default() });
        self.write_disk(&disk);
    }

    #[cfg(test)]
    pub(crate) fn owed_a_day_ago_for_test(&self, side: &str) {
        let _held = self.hold();
        let mut disk = self.read_disk();
        disk.owed.get_mut(side).unwrap().at = (chrono::Utc::now() - OWED_AGAIN).to_rfc3339();
        self.write_disk(&disk);
    }

    pub(crate) fn live_state(&self) -> Live {
        self.load().live
    }

    pub(crate) fn write_live(&self, live: Live) {
        let _held = self.hold();
        let mut disk = self.read_disk();
        disk.live = live;
        self.write_disk(&disk);
    }

    pub(crate) fn main_just_moved(&self, on: &str, now: chrono::DateTime<chrono::Utc>) -> bool {
        self.load().current.get("main").is_some_and(|c| c.version != on && c.just_landed(now))
    }

    pub(crate) fn live_top(&self, on: &str) -> String {
        let _held = self.hold();
        let mut disk = self.read_disk();
        let promoted = if disk.live.action == "promoted" { disk.live.version.clone() } else { String::new() };
        let raised = [on, &promoted].map(|v| disk.raise_live_top(v));
        if raised.contains(&true) {
            self.write_disk(&disk);
        }
        disk.live_top
    }

    pub(crate) fn record_live_check(&self, status: &str, version: &str, from: &str) {
        let _held = self.hold();
        let mut disk = self.read_disk();
        disk.live_check = LiveCheck { status: status.to_owned(), version: version.to_owned(), from: from.to_owned(), at: chrono::Utc::now().to_rfc3339() };
        self.write_disk(&disk);
    }

    pub(crate) fn audit_live(&self, op: &'static str, version: &str, status: &str, error: &str) {
        let plan = Plan { op, slot: "main".into(), version: version.to_owned(), services: vec![] };
        self.audit(&event_from(0, &plan, AUTO, "stats", status, error, 0));
    }

    pub(crate) fn live_status(&self) -> Value {
        let on = self.live_on();
        let disk = self.load();
        let last = disk.live;
        let failed = matches!(last.action.as_str(), "failed" | "timed out" | "rolled back" | "rollback failed");
        let owed: std::collections::BTreeMap<&str, &str> = disk.owed.iter().filter(|(_, debt)| !debt.done).map(|(side, debt)| (side.as_str(), debt.version.as_str())).collect();
        json!({
            "slot": "main",
            "owed": owed,
            "on": on,
            "status": disk.live_check.status,
            "version": disk.live_check.version,
            "from": disk.live_check.from,
            "at": disk.live_check.at,
            "error": if failed { last.error.clone() } else { String::new() },
            "failed": failed,
            "checking": last.unchecked && !self.live_checked(),
            "held_version": last.held_version,
            "held_reason": last.held_reason,
            "last": { "action": last.action, "version": last.version, "from": last.from, "at": last.at, "error": last.error, "services": last.services, "kind": last.kind },
        })
    }

    pub(crate) fn set_trains(&self, trains: Option<crate::live_train::Cfg>) {
        self.follow.lock().unwrap_or_else(|e| e.into_inner()).trains = trains;
    }

    pub(crate) fn trains(&self) -> Option<crate::live_train::Cfg> {
        let follow = self.follow.lock().unwrap_or_else(|e| e.into_inner());
        follow.trains.filter(|_| follow.live_on)
    }

    pub(crate) fn train(&self) -> crate::live_train::State {
        self.load().train
    }

    pub(crate) fn train_status(&self, full: bool) -> Value {
        self.load().train.view(self.trains(), chrono::Utc::now(), full)
    }

    pub(crate) fn change_train(&self, change: impl FnOnce(&mut crate::live_train::State)) -> crate::live_train::State {
        let _held = self.hold();
        let mut disk = self.read_disk();
        let before = disk.train.clone();
        change(&mut disk.train);
        if disk.train != before {
            self.write_disk(&disk);
        }
        disk.train
    }

    pub(crate) fn train_leaves(&self, live: Live) -> String {
        let _held = self.hold();
        let mut disk = self.read_disk();
        let due = std::mem::take(&mut disk.train.due);
        disk.train.board.waiting = format!("{} is going live", live.version);
        disk.live = live;
        self.write_disk(&disk);
        due
    }

    pub(crate) fn train_stays(&self, live: Live, due: String) {
        let _held = self.hold();
        let mut disk = self.read_disk();
        if disk.train.due.is_empty() {
            disk.train.due = due;
        }
        disk.live = live;
        self.write_disk(&disk);
    }

    pub(crate) fn kept_watch(&self) -> crate::live_follow::Watch {
        self.load().watch
    }

    pub(crate) fn keep_watch(&self, watch: &crate::live_follow::Watch) {
        let _held = self.hold();
        let mut disk = self.read_disk();
        disk.watch = watch.clone();
        self.write_disk(&disk);
    }
}

pub(crate) enum StatsAsked {
    Busy,
    Started,
    Refused(String),
}

impl Ctl {
    pub(crate) fn set_stats_on(&self, on: bool) {
        self.follow.lock().unwrap_or_else(|e| e.into_inner()).stats_on = on;
    }

    pub(crate) fn stats_on(&self) -> bool {
        self.follow.lock().unwrap_or_else(|e| e.into_inner()).stats_on
    }

    pub(crate) fn stats_run(&self) -> crate::stats_follow::Run {
        self.load().stats
    }

    pub(crate) fn write_stats_run(&self, run: crate::stats_follow::Run) {
        let _held = self.hold();
        let mut disk = self.read_disk();
        disk.stats = run;
        self.write_disk(&disk);
    }

    pub(crate) fn record_stats_check(&self, status: &str, version: &str) {
        let _held = self.hold();
        let mut disk = self.read_disk();
        disk.stats_check = Check { status: status.to_owned(), version: version.to_owned(), at: chrono::Utc::now().to_rfc3339() };
        self.write_disk(&disk);
    }

    pub(crate) fn stats_status(&self) -> Value {
        let disk = self.load();
        let last = disk.stats;
        let retry_at = last.again().filter(|_| pull_quiet(&last.since, chrono::Utc::now())).map(|due| due.to_rfc3339());
        json!({
            "on": self.stats_on(),
            "status": disk.stats_check.status,
            "version": disk.stats_check.version,
            "at": disk.stats_check.at,
            "failed": matches!(last.status.as_str(), "failed" | "rolled back" | "rollback failed" | "cut off"),
            "last": { "action": last.status, "version": last.version, "from": last.from, "at": last.at, "error": last.error, "retry_at": retry_at },
        })
    }

    pub(crate) fn checking_live(self: &Arc<Self>) -> CheckingLive {
        self.marks.lock().unwrap_or_else(|e| e.into_inner()).checking_live = true;
        CheckingLive(self.clone())
    }

    pub(crate) fn pick_up_check(self: &Arc<Self>) -> Option<(Live, CheckingLive)> {
        let run = {
            let _held = self.hold();
            let mut disk = self.read_disk();
            if !disk.check_was_cut_off() || disk.live.rechecks >= LIVE_RECHECKS {
                return None;
            }
            disk.live.rechecks += 1;
            self.write_disk(&disk);
            if self.read_disk().live != disk.live {
                return None;
            }
            disk.live
        };
        self.marks.lock().unwrap_or_else(|e| e.into_inner()).runner_swap = Some(Instant::now() + RUNNER_SWAP_WAIT);
        Some((run, self.checking_live()))
    }

    pub(crate) fn promoted_by_hand(&self) -> Option<String> {
        self.load().current.get("main").filter(|c| (c.settled() || c.timed_out) && c.by != AUTO).map(|c| if c.timed_out { c.asked.clone() } else { c.version.clone() })
    }

    fn live_checked(&self) -> bool {
        !self.marks.lock().unwrap_or_else(|e| e.into_inner()).checking_live
    }

    pub(crate) fn deploys_idle(&self) -> bool {
        let Ok(_turn) = self.runs.clone().try_lock_owned() else { return false };
        self.running().is_none() && self.live_checked() && !self.runner_swapping() && !self.beta_replacing(chrono::Utc::now(), crate::live_follow::REPLACE_GRACE_SECS)
    }

    fn stats_url(&self) -> String {
        format!("{}/stats", self.runner_url.trim_end_matches('/'))
    }

    pub(crate) async fn runner_stats(&self) -> Option<crate::stats_follow::Run> {
        if !self.runner_ready() {
            return None;
        }
        let res = self.http.get(self.stats_url()).bearer_auth(&self.runner_token).timeout(Duration::from_secs(10)).send().await.ok()?;
        if !res.status().is_success() {
            return None;
        }
        res.json().await.ok()
    }
}

pub(crate) async fn ask_stats(ctl: &Arc<Ctl>, version: &str, from: &str, sign_ins: Vec<&str>) -> StatsAsked {
    if !ctl.runner_ready() {
        return StatsAsked::Refused("runner is not configured".into());
    }
    let Ok(_turn) = ctl.runs.clone().try_lock_owned() else { return StatsAsked::Busy };
    if ctl.running().is_some() || !ctl.live_checked() {
        return StatsAsked::Busy;
    }
    let body = json!({ "version": version, "from": from, "sign_ins": sign_ins });
    let res = match ctl.http.post(ctl.stats_url()).bearer_auth(&ctl.runner_token).json(&body).timeout(Duration::from_secs(30)).send().await {
        Ok(res) => res,
        Err(_) => return StatsAsked::Refused("runner is unreachable".into()),
    };
    match res.status().as_u16() {
        200 | 202 => StatsAsked::Started,
        423 => StatsAsked::Busy,
        404 | 405 => StatsAsked::Refused("the runner is older than stats follows main".into()),
        _ => StatsAsked::Refused("runner refused".into()),
    }
}

pub(crate) async fn runner_again(ctl: &Arc<Ctl>, seen: &Value) {
    let last = &seen["last"];
    let due = pull_now(last["again"].as_str().and_then(time_of));
    let Some(version) = last["version"].as_str().filter(|_| due && seen["on"] == true && last["action"] == "failed") else { return };
    if !ctl.runner_ready() || !ctl.deploys_idle() {
        return;
    }
    let Ok(_turn) = ctl.runs.clone().try_lock_owned() else { return };
    let swapping_stats = ctl.stats_on() && ctl.stats_run().status == "started";
    if ctl.running().is_some() || !ctl.live_checked() || ctl.runner_swapping() || swapping_stats {
        return;
    }
    let mark = |until: Option<Instant>| ctl.marks.lock().unwrap_or_else(|e| e.into_inner()).runner_swap = until;
    mark(Some(Instant::now() + RUNNER_SWAP_WAIT));
    let url = format!("{}/follow", ctl.runner_url.trim_end_matches('/'));
    match ctl.http.post(url).bearer_auth(&ctl.runner_token).json(&json!({ "version": version })).timeout(Duration::from_secs(30)).send().await {
        Ok(res) if res.status().is_success() => {
            log::info!("runner follows main: the runner tries {version} again, the next run waits for it");
            mark(Some(Instant::now() + RUNNER_SWAP_WAIT));
        }
        Ok(res) => {
            log::warn!("runner follows main: the runner did not try {version} again ({})", res.status().as_u16());
            mark(None);
        }
        Err(e) if e.is_connect() => mark(None),
        Err(_) => log::warn!("runner follows main: no answer on trying {version} again, the next run waits for the runner"),
    }
}

#[cfg(test)]
impl Ctl {
    pub(crate) fn forget_when_for_test(&self, secs: i64) {
        let mut follow = self.follow.lock().unwrap_or_else(|e| e.into_inner());
        if let Some((at, seen)) = follow.runner_seen.as_mut() {
            *at = Instant::now().checked_sub(RUNNER_SEEN_FOR).unwrap_or(*at);
            let earlier = |t: &Value| t.as_str().and_then(time_of).map(|t| json!((t - chrono::TimeDelta::seconds(secs)).to_rfc3339()));
            if let Some(answered) = earlier(&seen["at"]) {
                seen["at"] = answered;
            }
            if let Some(since) = earlier(&seen["last"]["since"]) {
                seen["last"]["since"] = since;
            }
        }
    }

    pub(crate) async fn hold_runs_for_test(&self) -> tokio::sync::OwnedMutexGuard<()> {
        self.runs.clone().lock_owned().await
    }
}

pub(crate) async fn run_live(ctl: &Arc<Ctl>, version: &str, from: &str, admin: bool, blog: bool, rollback: bool) -> Promoted {
    if !ctl.runner_ready() {
        return Promoted::Refused("runner is not configured".into());
    }
    if rollback {
        return roll_back_unless(ctl, version, from, admin, blog, std::future::ready(None)).await;
    }
    let Ok(turn) = ctl.runs.clone().try_lock_owned() else { return Promoted::Busy };
    run_live_turn(ctl, turn, version, from, admin, blog, false).await
}

pub(crate) async fn roll_back_unless(ctl: &Arc<Ctl>, version: &str, from: &str, admin: bool, blog: bool, moved: impl std::future::Future<Output = Option<String>>) -> Promoted {
    if !ctl.runner_ready() {
        return Promoted::Refused("runner is not configured".into());
    }
    let turn = ctl.runs.clone().lock_owned().await;
    ctl.wait_runner_swap().await;
    if let Some(on) = moved.await {
        return Promoted::Replaced(on);
    }
    run_live_turn(ctl, turn, version, from, admin, blog, true).await
}

async fn run_live_turn(ctl: &Arc<Ctl>, turn: tokio::sync::OwnedMutexGuard<()>, version: &str, from: &str, admin: bool, blog: bool, rollback: bool) -> Promoted {
    if ctl.running().is_some() {
        return Promoted::Busy;
    }
    if rollback {
        let own_failed = ctl.load().current.get("main").is_some_and(|c| c.failed && c.by == AUTO);
        if let Some(on) = ctl.slot_on("main").filter(|on| on != version && on != from && !own_failed) {
            return Promoted::Replaced(on);
        }
    }
    let disk = ctl.load();
    let (admin, blog) = (admin && !(rollback && disk.carried("admin")), blog && !(rollback && disk.carried("blog")));
    let plan = Plan { op: "promote", slot: "main".into(), version: version.to_owned(), services: live_services(&slots::merge_flags(&disk.flags), admin, blog) };
    if !slots::validate_exec(&plan) {
        return Promoted::Refused(format!("{version} is not a version the runner takes"));
    }
    if !rollback {
        if let Some(released) = ctl.released.get() {
            if let Err(why) = released(plan.version.clone()).await.released {
                return Promoted::Refused(why.to_owned());
            }
        }
    }
    let arrived = ctl.mark_now();
    let extra = Extra { from: if slots::version_ok(from) { from.to_owned() } else { String::new() }, rollback, by_auto: true, pages: None };
    match run_and_save(ctl.clone(), turn, plan, AUTO.into(), "stats".into(), false, arrived, extra).await {
        Ok(_) => Promoted::Done,
        Err((code, _)) if code == StatusCode::LOCKED => Promoted::Busy,
        Err((code, _)) if code == StatusCode::BAD_GATEWAY => {
            ctl.marks.lock().unwrap_or_else(|e| e.into_inner()).runner_away = true;
            Promoted::Away
        }
        Err((code, _)) if code == StatusCode::CONFLICT => Promoted::Done,
        Err((code, _)) if code == StatusCode::GATEWAY_TIMEOUT => Promoted::TimedOut,
        Err((_, Json(body))) => Promoted::Failed(body["error"].as_str().unwrap_or("runner refused").to_owned()),
    }
}

pub(crate) fn routes(ctl: Arc<Ctl>) -> Router {
    Router::new()
        .route("/api/monitor/slots", get(view))
        .route("/api/monitor/slots/deploy", post(deploy))
        .route("/api/monitor/slots/promote", post(promote))
        .route("/api/monitor/slots/flags", post(flags))
        .layer(axum::extract::DefaultBodyLimit::max(BODY))
        .with_state(ctl)
}

pub(crate) async fn serve_runner() -> anyhow::Result<()> {
    let token = std::env::var("SLOTS_RUNNER_TOKEN").unwrap_or_default();
    if token.len() < 32 {
        anyhow::bail!("SLOTS_RUNNER_TOKEN must be 32 characters or more");
    }
    let bind = std::env::var("SLOTS_RUNNER_BIND").unwrap_or_else(|_| "127.0.0.1:3099".into());
    let root = PathBuf::from(std::env::var("SLOTS_ROOT").unwrap_or_else(|_| ".".into()));
    let addr: std::net::SocketAddr = bind.parse().map_err(|_| anyhow::anyhow!("bad SLOTS_RUNNER_BIND"))?;
    if !addr.ip().is_loopback() {
        log::warn!("slots runner is not bound to loopback");
    }
    let health = std::env::var("STATS_HEALTH_URL").ok().map(|u| u.trim().to_owned()).filter(|u| u.starts_with("http://") || u.starts_with("https://")).unwrap_or_else(|| crate::stats_follow::HEALTH_URL.into());
    let follow = crate::runner_follow::Follow::from_env(&bind);
    match (follow.on, follow.env_file.is_empty()) {
        (false, _) => log::info!("SLOTS_RUNNER_FOLLOWS_MAIN is off: the runner is recreated by hand"),
        (true, true) => log::warn!("the runner does not follow main: SLOTS_RUNNER_ENV_FILE is not set"),
        (true, false) => log::info!("runner follows main: a beta deploy or promote of a newer tag that changes the runner replaces {} from {}", crate::runner_follow::NAME, follow.own),
    }
    follow.close_tries(&root);
    let app = runner_app(token, root, health, crate::stats_follow::SWAP_WAIT, crate::stats_follow::HEALTH_EVERY, follow, None);
    let listener = tokio::net::TcpListener::bind(addr).await?;
    log::info!("slots runner on {addr}");
    axum::serve(listener, app).with_graceful_shutdown(crate::wait_for_signal()).await?;
    Ok(())
}

#[cfg(test)]
fn runner_router(token: String, root: PathBuf) -> Router {
    runner_router_with(token, root, crate::stats_follow::HEALTH_URL.into(), crate::stats_follow::SWAP_WAIT, crate::stats_follow::HEALTH_EVERY)
}

#[cfg(test)]
pub(crate) fn runner_router_with(token: String, root: PathBuf, health_url: String, wait: Duration, every: Duration) -> Router {
    runner_app(token, root, health_url, wait, every, crate::runner_follow::Follow::off(), None)
}

#[cfg(test)]
fn runner_router_within(token: String, root: PathBuf, limit: Duration) -> Router {
    stats_router_within(token, root, crate::stats_follow::HEALTH_URL.into(), crate::stats_follow::SWAP_WAIT, limit)
}

#[cfg(test)]
pub(crate) fn stats_router_within(token: String, root: PathBuf, health_url: String, wait: Duration, limit: Duration) -> Router {
    runner_app(token, root, health_url, wait, Duration::from_millis(50), crate::runner_follow::Follow::off(), Some(limit))
}

fn runner_app(token: String, root: PathBuf, health_url: String, wait: Duration, every: Duration, follow: crate::runner_follow::Follow, limit: Option<Duration>) -> Router {
    let http = reqwest::Client::builder().redirect(reqwest::redirect::Policy::none()).build().unwrap_or_default();
    runner_routes(Arc::new(Runner { token, root, busy: Arc::default(), stats: Arc::default(), health_url, wait, every, http, follow: Arc::new(follow), limit }))
}

#[cfg(test)]
pub(crate) fn runner_that_follows(token: String, root: PathBuf, follow: crate::runner_follow::Follow) -> (Arc<Runner>, Router) {
    let runner = Arc::new(Runner { token, root, busy: Arc::default(), stats: Arc::default(), health_url: String::new(), wait: Duration::from_millis(100), every: Duration::from_millis(50), http: reqwest::Client::new(), follow: Arc::new(follow), limit: None });
    (runner.clone(), runner_routes(runner))
}

fn runner_routes(state: Arc<Runner>) -> Router {
    Router::new()
        .route("/", post(run_plan).get(runner_health))
        .route("/stats", post(crate::stats_follow::ask).get(crate::stats_follow::last))
        .route("/follow", get(crate::runner_follow::last).post(crate::runner_follow::again))
        .layer(axum::extract::DefaultBodyLimit::max(BODY))
        .with_state(state)
}

async fn runner_health(State(runner): State<Arc<Runner>>) -> Json<Value> {
    let build = std::env::var("BUILD").ok().filter(|b| !b.trim().is_empty()).unwrap_or_else(|| "dev".into());
    let version = std::env::var("BUILD_VERSION").ok().map(|v| v.trim().to_owned()).unwrap_or_default();
    Json(json!({ "ok": true, "build": build, "version": version, "when_busy": "answers 423", "follows_main": runner.follow.view(&runner.root, false) }))
}

pub(crate) struct Runner {
    token: String,
    pub(crate) root: PathBuf,
    pub(crate) busy: Arc<tokio::sync::Mutex<()>>,
    pub(crate) stats: Arc<Mutex<crate::stats_follow::Run>>,
    pub(crate) health_url: String,
    pub(crate) wait: Duration,
    pub(crate) every: Duration,
    pub(crate) http: reqwest::Client,
    pub(crate) follow: Arc<crate::runner_follow::Follow>,
    pub(crate) limit: Option<Duration>,
}

impl Runner {
    pub(crate) fn signed_in(&self, headers: &HeaderMap) -> Result<(), (StatusCode, Json<Value>)> {
        match bearer(headers) {
            Some(token) if slots::tokens_match(&token, &self.token) => Ok(()),
            _ => Err((StatusCode::UNAUTHORIZED, Json(json!({ "error": "sign in first" })))),
        }
    }
}

async fn run_plan(State(runner): State<Arc<Runner>>, headers: HeaderMap, Json(wire): Json<Wire>) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    runner.signed_in(&headers)?;
    let op = match wire.op.as_str() {
        "slot" => "slot",
        "main" => "main",
        "promote" => "promote",
        _ => return Err((StatusCode::BAD_REQUEST, Json(json!({ "error": "bad slot" })))),
    };
    let plan = Plan { op, slot: wire.slot, version: wire.version, services: wire.services };
    if !slots::validate_exec(&plan) {
        return Err((StatusCode::BAD_REQUEST, Json(json!({ "error": "bad version" }))));
    }
    let Ok(held) = runner.busy.clone().try_lock_owned() else {
        return Err((StatusCode::LOCKED, Json(json!({ "error": BUSY }))));
    };
    let lock = match deploy_lock(&runner.root) {
        Ok(Some(lock)) => lock,
        Ok(None) => {
            log::warn!("slot-apply {} {} waits: another deploy holds .deploy.lock", plan.op, plan.version);
            return Err((StatusCode::LOCKED, Json(json!({ "error": BUSY }))));
        }
        Err(e) => {
            log::warn!("slot-apply {} {}: could not open .deploy.lock: {e}", plan.op, plan.version);
            return Err((StatusCode::SERVICE_UNAVAILABLE, Json(json!({ "error": "runner refused" }))));
        }
    };
    let from = Some(wire.from).filter(|f| slots::version_ok(f));
    let rollback = wire.rollback && from.is_some();
    let auto = wire.by == AUTO;
    let script = runner.root.join("scripts").join("slot-apply.sh");
    let started = Instant::now();
    let root = runner.root.clone();
    let op = plan.op.to_owned();
    let slot = plan.slot.clone();
    let version = plan.version.clone();
    let services = plan.services.clone();
    let label = format!("{} {} {} {}", op, slot, version, services.join(","));
    let follow = runner.follow.clone();
    let limit = runner.limit.unwrap_or_else(|| script_run::limit_for(&plan.services));
    let name = label.clone();
    let ((status, stderr), next, held, lock) = tokio::task::spawn_blocking(move || {
        checkout_release(&root, &version)?;
        let mut cmd = std::process::Command::new(&script);
        cmd.arg(&op).arg(&slot).arg(&version);
        for service in &services {
            cmd.arg(service);
        }
        let safe = std::fs::canonicalize(&root).unwrap_or_else(|_| root.clone());
        cmd.env_remove("SLOT_FROM").env_remove("SLOT_ROLLBACK");
        if let Some(from) = &from {
            cmd.env("SLOT_FROM", from);
        }
        if rollback {
            cmd.env("SLOT_ROLLBACK", "1");
        }
        if auto {
            cmd.env("SLOP_DEPLOYER", AUTO);
        }
        let stop_at = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default() + limit;
        cmd.env("DEPLOY_LOCK_HELD", "1")
            .env("SLOT_STOP_AT", stop_at.as_secs().to_string())
            .env_remove("SLOTS_RUNNER_TOKEN")
            .env_remove("SLOTS_DEPLOY_TOKEN")
            .env("GIT_CONFIG_COUNT", "1")
            .env("GIT_CONFIG_KEY_0", "safe.directory")
            .env("GIT_CONFIG_VALUE_0", &safe);
        let out = script_run::run(cmd.current_dir(&root), limit, script_run::GRACE).map_err(|_| "runner refused".to_owned());
        give_back(&root);
        let out = out?;
        let Some(status) = out.status.filter(|_| !out.stopped) else {
            let why = script_run::stopped_after(limit);
            log::error!("slot-apply {name} {why}: {}", tail(&out.stderr));
            return Err(why);
        };
        let next = if status.success() { follow.consider(&root, &op, &slot, &version, rollback) } else { None };
        Ok(((status, out.stderr), next, held, lock))
    })
    .await
    .map_err(|_| "runner refused".to_owned())
    .and_then(|r| r)
    .map_err(|e| (StatusCode::SERVICE_UNAVAILABLE, Json(json!({ "error": e }))))?;
    if status.code() == Some(DEPLOY_LOCKED) {
        log::warn!("slot-apply {} found another deploy running", label);
        return Err((StatusCode::LOCKED, Json(json!({ "error": BUSY }))));
    }
    if !status.success() {
        log::warn!("slot-apply {} failed ({}): {}", label, status, tail(&stderr));
        let error = String::from_utf8_lossy(&stderr).lines().rev().find_map(steps_missed).map_or_else(|| REFUSED.into(), |steps| format!("{MAIN_DONE}{}{MISSED}", steps.join(" ")));
        let mut body = json!({ "error": error });
        if plan.op == "slot" && status.code() == Some(1) && not_pulled(&String::from_utf8_lossy(&stderr), &plan.version) {
            body["not_pulled"] = json!(plan.version);
        }
        return Err((StatusCode::SERVICE_UNAVAILABLE, Json(body)));
    }
    log::info!("slot-apply {} ok in {} ms", label, started.elapsed().as_millis());
    let mut body = json!({ "ok": true, "duration_ms": started.elapsed().as_millis() as u64 });
    match next {
        Some(next) => {
            body["runner_follows"] = json!(next);
            tokio::spawn(crate::runner_follow::replace(runner.clone(), next, held, lock));
        }
        None => {
            drop(lock);
            drop(held);
        }
    }
    Ok(Json(body))
}

const MAIN_DONE: &str = "the main deploy is done but ";
const MISSED: &str = " did not deploy";
const NOT_PULLED: &str = "could not pull ";
const UNCHANGED: &str = ", nothing changed";

fn not_pulled(said: &str, version: &str) -> bool {
    let names = ["pages", "api"].map(|name| format!("nodentity-{name}:{version}"));
    said.lines().filter_map(|line| line.trim_end().strip_prefix(NOT_PULLED)?.strip_suffix(UNCHANGED)).any(|image| image.rsplit('/').next().is_some_and(|last| names.iter().any(|name| name == last)))
}

pub(crate) fn steps_missed(said: &str) -> Option<Vec<&str>> {
    let steps: Vec<&str> = said.trim().strip_prefix(MAIN_DONE)?.strip_suffix(MISSED)?.split(' ').collect();
    steps.iter().all(|step| ["cache", "admin", "blog"].contains(step)).then_some(steps)
}

pub(crate) fn sides_ran(said: &str) -> bool {
    steps_missed(said).is_some() || said.contains(" second roll")
}

pub(crate) struct DeployLock(pub(crate) std::fs::File);

impl Drop for DeployLock {
    fn drop(&mut self) {
        let _ = self.0.unlock();
    }
}

pub(crate) fn deploy_lock(root: &Path) -> Result<Option<DeployLock>, std::io::Error> {
    let file = std::fs::OpenOptions::new().create(true).write(true).truncate(false).open(root.join(".deploy.lock"))?;
    match file.try_lock() {
        Ok(()) => Ok(Some(DeployLock(file))),
        Err(std::fs::TryLockError::WouldBlock) => Ok(None),
        Err(std::fs::TryLockError::Error(e)) => Err(e),
    }
}

fn checkout_script(root: &Path, arg: &str) -> std::io::Result<std::process::Output> {
    let safe = std::fs::canonicalize(root).unwrap_or_else(|_| root.to_owned());
    std::process::Command::new("bash")
        .arg("-c")
        .arg(CHECKOUT)
        .arg("checkout-release")
        .arg(arg)
        .env_remove("SLOTS_RUNNER_TOKEN")
        .env_remove("SLOTS_DEPLOY_TOKEN")
        .env("GIT_CONFIG_COUNT", "1")
        .env("GIT_CONFIG_KEY_0", "safe.directory")
        .env("GIT_CONFIG_VALUE_0", &safe)
        .current_dir(root)
        .stdin(std::process::Stdio::null())
        .output()
}

pub(crate) fn give_back(root: &Path) {
    if let Err(e) = checkout_script(root, "--give-back") {
        log::warn!("could not give .git back to the owner of the checkout: {e}");
    }
}

pub(crate) fn checkout_release(root: &Path, version: &str) -> Result<(), String> {
    let out = checkout_script(root, version).map_err(|_| format!("the edge checkout could not move to {version}, nothing ran"))?;
    let said = tail(&out.stderr);
    if out.status.success() {
        if !said.is_empty() {
            log::info!("checkout {version}: {said}");
        }
        return Ok(());
    }
    log::warn!("checkout {version} failed ({}): {said}", out.status);
    Err(match out.status.code() {
        Some(3) => format!("the edge could not fetch {version}, nothing ran"),
        Some(4) => format!("{version} is not in origin, nothing ran"),
        Some(5) => "the edge checkout has local changes, nothing ran".to_owned(),
        _ => format!("the edge checkout could not move to {version}, nothing ran"),
    })
}

pub(crate) fn tail(bytes: &[u8]) -> String {
    let text = String::from_utf8_lossy(bytes);
    let text = text.trim();
    let start = text.char_indices().rev().nth(3999).map(|(i, _)| i).unwrap_or(0);
    redact(&text[start..]).replace('\n', " | ")
}

const SECRET_KEYS: [&str; 7] = ["password", "passwd", "token", "secret", "api_key", "apikey", "bearer"];

fn redact(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut hide_next = false;
    for piece in text.split_inclusive(char::is_whitespace) {
        let word = piece.trim_end();
        let gap = &piece[word.len()..];
        if word.is_empty() {
            out.push_str(piece);
            continue;
        }
        if hide_next {
            out.push_str("***");
            out.push_str(gap);
            hide_next = false;
            continue;
        }
        let lower = word.to_ascii_lowercase();
        let bare = lower.trim_end_matches([':', '=']);
        let has_sep = bare.len() != lower.len();
        let bare = bare.trim_matches(['-', '"', '\'']);
        let key_only = SECRET_KEYS.iter().any(|k| bare == *k || (has_sep && bare.ends_with(k)));
        if key_only {
            out.push_str(word);
            out.push_str(gap);
            hide_next = true;
            continue;
        }
        out.push_str(&redact_word(word, &lower));
        out.push_str(gap);
    }
    out
}

fn redact_word(word: &str, lower: &str) -> String {
    if let Some(scheme) = word.find("://") {
        let rest = &word[scheme + 3..];
        let end = rest.find(['/', '?', '#']).unwrap_or(rest.len());
        if let Some(at) = rest[..end].rfind('@') {
            if rest[..at].contains(':') {
                return format!("{}://***@{}", &word[..scheme], &rest[at + 1..]);
            }
        }
    }
    let mut out = String::with_capacity(word.len());
    let mut i = 0;
    while i < word.len() {
        match secret_value(lower, i) {
            Some((from, till)) => {
                out.push_str(&word[i..from]);
                out.push_str("***");
                i = till;
            }
            None => {
                let c = word[i..].chars().next().unwrap_or_default();
                out.push(c);
                i += c.len_utf8().max(1);
            }
        }
    }
    out
}

fn secret_value(lower: &str, at: usize) -> Option<(usize, usize)> {
    let key = SECRET_KEYS.iter().find(|k| lower[at..].starts_with(*k))?;
    let bytes = lower.as_bytes();
    let mut j = at + key.len();
    if matches!(bytes.get(j), Some(b'"' | b'\'')) {
        j += 1;
    }
    if !matches!(bytes.get(j), Some(b'=' | b':')) {
        return None;
    }
    j += 1;
    let quote = match bytes.get(j) {
        Some(q @ (b'"' | b'\'')) => {
            j += 1;
            Some(*q)
        }
        _ => None,
    };
    let rest = &bytes[j..];
    let len = match quote {
        Some(q) => rest.iter().position(|b| *b == q),
        None => rest.iter().position(|b| matches!(b, b'&' | b'"' | b'\'' | b',' | b';')),
    }
    .unwrap_or(rest.len());
    Some((j, j + len))
}

#[derive(Clone)]
pub(crate) struct Gate {
    allow: Vec<u64>,
    ready: bool,
    store: GateStore,
}

#[derive(Clone)]
enum GateStore {
    Redis(redis::aio::ConnectionManager),
    Mem(Arc<Mutex<HashMap<String, (String, Instant)>>>),
}

impl GateStore {
    async fn put(&self, key: &str, value: &str, secs: u64) -> Result<(), ()> {
        match self {
            GateStore::Redis(r) => redis::cmd("SET").arg(key).arg(value).arg("EX").arg(secs).query_async::<()>(&mut r.clone()).await.map_err(|_| ()),
            GateStore::Mem(m) => {
                m.lock().unwrap_or_else(|e| e.into_inner()).insert(key.into(), (value.into(), Instant::now() + Duration::from_secs(secs)));
                Ok(())
            }
        }
    }

    async fn take(&self, key: &str) -> Result<Option<String>, ()> {
        match self {
            GateStore::Redis(r) => redis::cmd("GETDEL").arg(key).query_async(&mut r.clone()).await.map_err(|_| ()),
            GateStore::Mem(m) => {
                let mut map = m.lock().unwrap_or_else(|e| e.into_inner());
                let now = Instant::now();
                map.retain(|_, (_, until)| *until > now);
                Ok(map.remove(key).map(|(v, _)| v))
            }
        }
    }

    async fn get(&self, key: &str) -> Result<Option<String>, ()> {
        match self {
            GateStore::Redis(r) => redis::cmd("GET").arg(key).query_async(&mut r.clone()).await.map_err(|_| ()),
            GateStore::Mem(m) => {
                let mut map = m.lock().unwrap_or_else(|e| e.into_inner());
                let now = Instant::now();
                map.retain(|_, (_, until)| *until > now);
                Ok(map.get(key).map(|(v, _)| v.clone()))
            }
        }
    }
}

#[derive(Serialize, Deserialize)]
struct Handoff {
    slot: String,
    id: u64,
}

impl Gate {
    pub(crate) fn from_env(store: GateStore) -> Gate {
        let allow = slots::allowlist(&std::env::var("ADMIN_GITHUB_ALLOWED_IDS").unwrap_or_default());
        let client = std::env::var("ADMIN_GITHUB_CLIENT_ID").unwrap_or_default();
        let ready = !allow.is_empty() && !client.trim().is_empty();
        Gate { allow, ready, store }
    }

    fn closed(&self) -> bool {
        !self.ready || self.allow.is_empty()
    }
}

fn cookie_token(headers: &HeaderMap) -> Option<String> {
    headers.get_all(header::COOKIE).iter().filter_map(|v| v.to_str().ok()).flat_map(|line| line.split(';')).filter_map(|kv| kv.trim().strip_prefix("__Host-slot=")).find(|t| t.len() == 64 && t.bytes().all(|b| b.is_ascii_hexdigit())).map(str::to_owned)
}

fn header_host(headers: &HeaderMap, name: &str) -> String {
    headers.get(name).and_then(|v| v.to_str().ok()).unwrap_or("").split(',').next().unwrap_or("").trim().to_owned()
}

fn host_is_proxy(host: &str) -> bool {
    let name = host.split(':').next().unwrap_or("").trim();
    name.is_empty() || name.parse::<std::net::IpAddr>().is_ok() || !name.contains('.')
}

fn host_of(headers: &HeaderMap) -> String {
    let host = header_host(headers, "host");
    if slots::host_slot(&host).is_some() {
        return host;
    }
    let forwarded = header_host(headers, "x-forwarded-host");
    if host_is_proxy(&host) && slots::host_slot(&forwarded).is_some() {
        return forwarded;
    }
    host
}

async fn gate_auth(State(gate): State<Arc<Gate>>, headers: HeaderMap) -> axum::response::Response {
    if gate.closed() {
        return (StatusCode::FORBIDDEN, Json(json!({ "error": "closed" }))).into_response();
    }
    let Some(slot) = slots::host_slot(&host_of(&headers)) else {
        return (StatusCode::FORBIDDEN, Json(json!({ "error": "closed" }))).into_response();
    };
    if let Some(token) = cookie_token(&headers) {
        match gate.store.get(&slots::session_key(&token)).await {
            Ok(Some(raw)) => {
                if let Ok(row) = serde_json::from_str::<Handoff>(&raw) {
                    if row.slot == slot && gate.allow.contains(&row.id) {
                        return StatusCode::NO_CONTENT.into_response();
                    }
                }
            }
            Ok(None) => {}
            Err(()) => return (StatusCode::FORBIDDEN, Json(json!({ "error": "closed" }))).into_response(),
        }
    }
    let to = format!("https://admin.nodentity.xyz/api/github/slot-start?slot={slot}");
    let mut res = StatusCode::FOUND.into_response();
    if let Ok(v) = header::HeaderValue::from_str(&to) {
        res.headers_mut().insert(header::LOCATION, v);
    }
    res.headers_mut().insert(header::CACHE_CONTROL, header::HeaderValue::from_static("no-store"));
    res
}

#[derive(Deserialize)]
struct FinishQuery {
    code: Option<String>,
}

async fn gate_finish(State(gate): State<Arc<Gate>>, headers: HeaderMap, Query(q): Query<FinishQuery>) -> axum::response::Response {
    if gate.closed() {
        return (StatusCode::FORBIDDEN, Json(json!({ "error": "closed" }))).into_response();
    }
    let Some(slot) = slots::host_slot(&host_of(&headers)) else {
        return (StatusCode::FORBIDDEN, Json(json!({ "error": "closed" }))).into_response();
    };
    let Some(code) = q.code.filter(|c| c.len() == 64 && c.bytes().all(|b| b.is_ascii_hexdigit())) else {
        return (StatusCode::BAD_REQUEST, Json(json!({ "error": "sign-in expired, try again" }))).into_response();
    };
    let raw = match gate.store.take(&slots::handoff_key(&code)).await {
        Ok(Some(raw)) => raw,
        Ok(None) => return (StatusCode::BAD_REQUEST, Json(json!({ "error": "sign-in expired, try again" }))).into_response(),
        Err(()) => return (StatusCode::FORBIDDEN, Json(json!({ "error": "closed" }))).into_response(),
    };
    let Ok(row) = serde_json::from_str::<Handoff>(&raw) else {
        return (StatusCode::BAD_REQUEST, Json(json!({ "error": "sign-in expired, try again" }))).into_response();
    };
    if row.slot != slot || !gate.allow.contains(&row.id) {
        return (StatusCode::FORBIDDEN, Json(json!({ "error": "closed" }))).into_response();
    }
    let token = crate::github_gate::random_hex();
    let kept = Handoff { slot: slot.into(), id: row.id };
    if gate.store.put(&slots::session_key(&token), &serde_json::to_string(&kept).unwrap_or_default(), 8 * 3600).await.is_err() {
        return (StatusCode::FORBIDDEN, Json(json!({ "error": "closed" }))).into_response();
    }
    let mut res = StatusCode::FOUND.into_response();
    let _ = res.headers_mut().insert(header::LOCATION, header::HeaderValue::from_static("/"));
    if let Ok(cookie) = header::HeaderValue::from_str(&slots::slot_cookie(Some(&token))) {
        res.headers_mut().insert(header::SET_COOKIE, cookie);
    }
    res.headers_mut().insert(header::CACHE_CONTROL, header::HeaderValue::from_static("no-store"));
    res.headers_mut().insert(header::REFERRER_POLICY, header::HeaderValue::from_static("no-referrer"));
    res
}

pub(crate) fn gate_router(gate: Arc<Gate>) -> Router {
    Router::new().route("/_slot/auth", get(gate_auth)).route("/_slot/finish", get(gate_finish)).with_state(gate)
}

pub(crate) async fn serve_gate() -> anyhow::Result<()> {
    let url = std::env::var("REDIS_URL").unwrap_or_else(|_| "redis://redis:6379/0".into());
    let client = redis::Client::open(url).map_err(|e| anyhow::anyhow!("redis: {e}"))?;
    let store = GateStore::Redis(redis::aio::ConnectionManager::new(client).await.map_err(|e| anyhow::anyhow!("redis: {e}"))?);
    let gate = Arc::new(Gate::from_env(store));
    if gate.closed() {
        log::error!("slot gate is closed: ADMIN_GITHUB_CLIENT_ID and ADMIN_GITHUB_ALLOWED_IDS are required");
    }
    let port = std::env::var("PORT").ok().and_then(|p| p.parse().ok()).unwrap_or(8090);
    let app = gate_router(gate);
    let addr = crate::listen_on(port);
    let listener = tokio::net::TcpListener::bind(addr).await?;
    log::info!("slot gate on {addr}");
    axum::serve(listener, app).with_graceful_shutdown(crate::wait_for_signal()).await?;
    Ok(())
}

pub(crate) fn mem_gate(allow: &str, client_id: &str) -> Arc<Gate> {
    let allow = slots::allowlist(allow);
    let ready = !allow.is_empty() && !client_id.is_empty();
    Arc::new(Gate { allow, ready, store: GateStore::Mem(Arc::default()) })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn app(dir: PathBuf, runner: &str) -> Router {
        router(dir, "0123456789abcdef".into(), runner.into(), "runner-token-0123456789abcdef0123".into(), None, reqwest::Client::new(), None)
    }

    #[test]
    fn a_damaged_state_file_is_set_aside_before_it_is_written_over() {
        let dir = std::env::temp_dir().join(format!("slot-state-bad-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let cut = br#"{"live_top":"v902","current":{"main":{"ver"#;
        std::fs::write(dir.join("slot-state.json"), cut).unwrap();
        let c = ctl(dir.clone(), String::new(), String::new(), String::new(), None, reqwest::Client::new());
        assert_eq!(c.load().live_top, "");
        let mut disk = c.load();
        disk.live_top = "v903".into();
        c.write_disk(&disk);
        assert_eq!(c.load().live_top, "v903");
        let kept = std::fs::read(dir.join("slot-state.json.bad"));
        let _ = std::fs::remove_dir_all(&dir);
        assert_eq!(kept.unwrap(), cut);
    }

    #[test]
    fn tail_keeps_the_end_on_one_line() {
        assert_eq!(tail(b"  ssh: bad\nexit 255\n"), "ssh: bad | exit 255");
        let long = format!("{}end", "x".repeat(5000));
        let got = tail(long.as_bytes());
        assert_eq!(got.chars().count(), 4000);
        assert!(got.ends_with("end"));
    }

    #[test]
    fn only_the_scripts_own_words_name_the_steps_that_did_not_deploy() {
        assert_eq!(steps_missed("the main deploy is done but cache admin did not deploy\n"), Some(vec!["cache", "admin"]));
        for other in ["runner refused", "", "the main deploy is done but  did not deploy", "the main deploy is done but token=abc did not deploy", "x; the main deploy is done but cache did not deploy"] {
            assert_eq!(steps_missed(other), None, "{other}");
        }
        let script = include_str!("../../scripts/slot-apply.sh");
        assert!(script.contains(&format!("echo \"{MAIN_DONE}${{side_failed[*]}}{MISSED}\" >&2")));
        for step in ["cache", "admin", "blog"] {
            assert!(script.contains(&format!("side_failed+=({step})")), "{step}");
        }
    }

    #[test]
    fn admin_and_blog_ran_only_when_the_run_got_past_the_roll() {
        for ran in ["the main deploy is done but blog did not deploy", "1 of 3 instances not on v2: x; the second roll failed: runner refused", "x; the runner was busy for a second roll", "x, after a second roll"] {
            assert!(sides_ran(ran), "{ran}");
        }
        for not in [REFUSED, UNREACHABLE, "stopped after 40 minutes without finishing", ""] {
            assert!(!sides_ran(not), "{not}");
        }
    }

    #[tokio::test]
    async fn the_runner_names_the_steps_that_did_not_deploy_and_nothing_else() {
        let root = sleepy_root("missed", "0");
        let base = listen(runner_router("runner-token-0123456789abcdef0123".into(), root.clone())).await;
        for (said, want) in [("the main deploy is done but cache admin did not deploy", "the main deploy is done but cache admin did not deploy"), ("ssh: password=hunter2", "runner refused")] {
            script_run::write_script(&root.join("scripts").join("slot-apply.sh"), &format!("#!/bin/sh\necho 'building' >&2\necho '{said}' >&2\nexit 1\n"));
            let (status, body) = post_json(&base, "/", Some("runner-token-0123456789abcdef0123"), json!({ "op": "promote", "slot": "main", "version": "v902", "services": ["cache"] })).await;
            assert_eq!((status, body["error"].as_str()), (StatusCode::SERVICE_UNAVAILABLE, Some(want)));
        }
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn tail_hides_secrets() {
        let got = tail(b"SLOTS_RUNNER_TOKEN=abc123 postgres://app:hunter2@database:5432/nodentity ok\npassword: hunter2 ?token=zz&x=1 Bearer qqq");
        assert!(!got.contains("abc123"));
        assert!(!got.contains("hunter2"));
        assert!(!got.contains("zz"));
        assert!(!got.contains("qqq"));
        assert!(got.contains("postgres://***@database:5432/nodentity"));
        assert!(got.contains("x=1"));
        let got = tail(br#"password="p1 a" {"password":"p2","token":'t3'} pw=1&password=p4&token=t5 --password p6 --token=p7 "secret": "p8""#);
        for leak in ["p1", "p2", "t3", "p4", "t5", "p6", "p7", "p8"] {
            assert!(!got.contains(leak), "{leak} in {got}");
        }
        assert!(got.contains(r#"{"password":"***","token":'***'}"#));
        assert!(got.contains("pw=1&password=***&token=***"));
    }

    fn http() -> reqwest::Client {
        reqwest::Client::builder().redirect(reqwest::redirect::Policy::none()).build().unwrap()
    }

    async fn listen(app: Router) -> String {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap(); });
        format!("http://{addr}")
    }

    async fn post_json(base: &str, path: &str, token: Option<&str>, body: Value) -> (StatusCode, Value) {
        let mut req = http().post(format!("{base}{path}")).json(&body);
        if let Some(token) = token {
            req = req.bearer_auth(token);
        }
        let res = req.send().await.unwrap();
        let status = StatusCode::from_u16(res.status().as_u16()).unwrap();
        let json = res.json().await.unwrap_or(json!({}));
        (status, json)
    }

    #[test]
    fn service_rows_carry_the_defaults_next_to_the_saved_flags() {
        let mut saved = std::collections::BTreeMap::new();
        saved.insert("api".to_owned(), Flag { ai: true, promote: false });
        let rows = service_rows(&slots::merge_flags(&saved));
        assert_eq!(rows.len(), slots::SERVICES.len());
        let api = rows.iter().find(|r| r["service"] == "api").unwrap();
        assert_eq!(api["ai"], true);
        assert_eq!(api["promote"], false);
        assert_eq!(api["default_ai"], false);
        assert_eq!(api["default_promote"], true);
        let stats = rows.iter().find(|r| r["service"] == "stats").unwrap();
        assert_eq!((stats["default_ai"].as_bool(), stats["default_promote"].as_bool()), (Some(true), Some(false)));
        let voice = rows.iter().find(|r| r["service"] == "voice").unwrap();
        assert_eq!((voice["default_ai"].as_bool(), voice["default_promote"].as_bool()), (Some(false), Some(false)));
    }

    #[tokio::test]
    async fn deploy_requires_the_token_and_the_flags() {
        let dir = std::env::temp_dir().join(format!("slots-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let _ = std::fs::create_dir_all(&dir);
        let hit = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let seen = hit.clone();
        let runner = Router::new().route("/", post(move |Json(v): Json<Value>| {
            let seen = seen.clone();
            async move {
                seen.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                if v["version"].as_str().unwrap_or("").contains(';') || v["slot"].as_str() == Some("main") && v["services"].as_array().is_some_and(|s| s.iter().any(|x| x == "api")) {
                    panic!("runner saw a plan the api should have refused");
                }
                Json(json!({ "ok": true }))
            }
        }));
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move { axum::serve(listener, runner).await.unwrap() });
        let base = listen(app(dir.clone(), &format!("http://{addr}"))).await;
        let (status, _) = post_json(&base, "/api/monitor/slots/deploy", None, json!({ "slot": "beta", "version": "v12" })).await;
        assert_eq!(status, StatusCode::UNAUTHORIZED);
        let (status, _) = post_json(&base, "/api/monitor/slots/deploy", Some("nope-nope-nope-nope"), json!({ "slot": "beta", "version": "v12" })).await;
        assert_eq!(status, StatusCode::UNAUTHORIZED);
        let (status, body) = post_json(&base, "/api/monitor/slots/deploy", Some("0123456789abcdef"), json!({ "slot": "beta", "version": "v12;rm" })).await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        assert_eq!(body["error"], "bad version");
        let (status, _) = post_json(&base, "/api/monitor/slots/deploy", Some("0123456789abcdef"), json!({ "slot": "main", "version": "v12", "services": ["api"] })).await;
        assert_eq!(status, StatusCode::FORBIDDEN);
        let (status, _) = post_json(&base, "/api/monitor/slots/deploy", Some("0123456789abcdef"), json!({ "slot": "main", "version": "v12", "services": ["voice"] })).await;
        assert_eq!(status, StatusCode::FORBIDDEN);
        let (status, _) = post_json(&base, "/api/monitor/slots/promote", Some("0123456789abcdef"), json!({ "version": "v12", "voice": true })).await;
        assert_eq!(status, StatusCode::FORBIDDEN);
        let (status, _) = post_json(&base, "/api/monitor/slots/flags", Some("0123456789abcdef"), json!({ "services": [{ "service": "api", "ai": true, "promote": true }] })).await;
        assert_eq!(status, StatusCode::FORBIDDEN);
        let (status, body) = post_json(&base, "/api/monitor/slots/deploy", Some("0123456789abcdef"), json!({ "slot": "beta", "version": "v12" })).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let (status, _) = post_json(&base, "/api/monitor/slots/deploy", Some("0123456789abcdef"), json!({ "slot": "main", "version": "v3", "services": ["stats", "blog"] })).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(hit.load(std::sync::atomic::Ordering::SeqCst), 2);
        let saved = std::fs::read_to_string(dir.join("slot-audit.jsonl")).unwrap();
        assert!(saved.contains("\"status\":\"ok\""));
        assert!(saved.contains("\"status\":\"denied\"") || saved.contains("bad version"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    async fn counting_runner(wait: Duration) -> (String, Arc<std::sync::atomic::AtomicUsize>) {
        let hit = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let seen = hit.clone();
        let runner = Router::new().route("/", post(move || {
            let seen = seen.clone();
            async move {
                tokio::time::sleep(wait).await;
                seen.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                Json(json!({ "ok": true }))
            }
        }));
        (listen(runner).await, hit)
    }

    async fn switch_runner(fail: Arc<std::sync::atomic::AtomicBool>) -> (String, Arc<std::sync::atomic::AtomicUsize>) {
        let hit = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let seen = hit.clone();
        let runner = Router::new().route("/", post(move || {
            let seen = seen.clone();
            let fail = fail.clone();
            async move {
                seen.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                if fail.load(std::sync::atomic::Ordering::SeqCst) {
                    (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": "boom" })))
                } else {
                    (StatusCode::OK, Json(json!({ "ok": true })))
                }
            }
        }));
        (listen(runner).await, hit)
    }

    async fn owner_app(dir: PathBuf, runner: &str) -> (String, String) {
        owner_app_with(dir, runner, None).await
    }

    async fn owner_app_with(dir: PathBuf, runner: &str, released: Option<Released>) -> (String, String) {
        let gh = Arc::new(GitHubGate::new(crate::github_gate::Config::from_vars(Some("Iv-fake-client".into()), Some("pl-secret-slots".into()), Some("19499098".into()), None)));
        let grant = crate::github_gate::open_for_test(&gh, None, 19499098, "ZeroNerodaHero");
        let app = router(dir, "0123456789abcdef".into(), runner.into(), "runner-token-0123456789abcdef0123".into(), Some(gh), reqwest::Client::new(), released);
        (listen(app).await, format!("{}={grant}", crate::github_gate::COOKIE))
    }

    async fn promote_as(base: &str, cookie: &str, version: &str) -> (StatusCode, Value) {
        let res = http().post(format!("{base}/api/monitor/slots/promote")).header(header::COOKIE, cookie).json(&json!({ "version": version, "voice": false })).send().await.unwrap();
        let status = StatusCode::from_u16(res.status().as_u16()).unwrap();
        (status, res.json().await.unwrap_or(json!({})))
    }

    fn state_of(dir: &std::path::Path) -> Value {
        serde_json::from_str(&std::fs::read_to_string(dir.join("slot-state.json")).unwrap_or_default()).unwrap_or(json!({}))
    }

    #[tokio::test]
    async fn a_promote_back_to_the_recorded_version_runs_when_main_has_moved_since() {
        let dir = test_dir("rollback");
        std::fs::write(dir.join("slot-state.json"), json!({ "current": { "main": { "version": "v12", "by": "gh:ZeroNerodaHero", "at": "2026-12-01T00:00:00+00:00" } } }).to_string()).unwrap();
        let (runner, hit) = counting_runner(Duration::ZERO).await;
        let (base, cookie) = owner_app(dir.clone(), &runner).await;
        let (status, body) = promote_as(&base, &cookie, "v12").await;
        assert_eq!(status, StatusCode::OK, "a rollback to what the record says must run: {body}");
        assert_eq!(hit.load(std::sync::atomic::Ordering::SeqCst), 1);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn a_promote_by_hand_is_the_last_move_of_live_and_keeps_the_next_train() {
        let dir = test_dir("hand-kind");
        let train = json!({ "next": "2027-01-01T20:00:00Z", "due": "" });
        std::fs::write(dir.join("slot-state.json"), json!({ "current": { "main": { "version": "v902", "by": "auto", "at": "2026-12-01T00:00:00+00:00" } }, "train": train }).to_string()).unwrap();
        let (runner, _) = counting_runner(Duration::ZERO).await;
        let (base, cookie) = owner_app(dir.clone(), &runner).await;
        for (to, from) in [("v903", "v902"), ("v901", "v903")] {
            assert_eq!(promote_as(&base, &cookie, to).await.0, StatusCode::OK);
            let kept = state_of(&dir)["train"].clone();
            assert_eq!((kept["last"]["kind"].as_str(), kept["last"]["version"].as_str(), kept["last"]["from"].as_str()), (Some("hand"), Some(to), Some(from)));
            assert_eq!(kept["next"], "2027-01-01T20:00:00Z");
        }
        assert!(std::fs::read_to_string(dir.join("slot-audit.jsonl")).unwrap().contains("\"kind\":\"hand\""));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn anonymous_views_never_reach_the_audit_so_they_cannot_push_deploys_out() {
        let dir = test_dir("anonview");
        let base = listen(app(dir.clone(), "http://127.0.0.1:9")).await;
        for _ in 0..5 {
            let res = http().get(format!("{base}/api/monitor/slots")).send().await.unwrap();
            assert_eq!(res.status().as_u16(), 401);
        }
        assert_eq!(std::fs::read_to_string(dir.join("slot-audit.jsonl")).unwrap_or_default(), "");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn a_version_that_is_not_released_is_refused_before_the_runner() {
        let dir = test_dir("unreleased");
        let (runner, hit) = counting_runner(Duration::ZERO).await;
        let only: Released = Arc::new(|v: String| Box::pin(async move { Seen { released: if v == "v812" { Ok(()) } else { Err(slots::NOT_RELEASED) }, main_on: None } }));
        let (base, cookie) = owner_app_with(dir.clone(), &runner, Some(only)).await;
        let (status, body) = promote_as(&base, &cookie, "v805").await;
        assert_eq!((status, body["error"].as_str()), (StatusCode::BAD_REQUEST, Some(slots::NOT_RELEASED)));
        let res = http().post(format!("{base}/api/monitor/slots/deploy")).header(header::COOKIE, &cookie).json(&json!({ "slot": "alpha", "version": "v813" })).send().await.unwrap();
        assert_eq!(res.status().as_u16(), 400);
        assert_eq!(hit.load(std::sync::atomic::Ordering::SeqCst), 0);
        assert!(std::fs::read_to_string(dir.join("slot-audit.jsonl")).unwrap_or_default().contains(slots::NOT_RELEASED));
        let (status, _) = promote_as(&base, &cookie, "v812").await;
        assert_eq!((status, hit.load(std::sync::atomic::Ordering::SeqCst)), (StatusCode::OK, 1));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn a_promote_of_what_main_runs_is_refused_unless_the_last_run_failed() {
        let dir = test_dir("same-main");
        let (runner, hit) = counting_runner(Duration::ZERO).await;
        let on: Released = Arc::new(|_: String| Box::pin(async { Seen { released: Ok(()), main_on: Some("v812".into()) } }));
        let (base, cookie) = owner_app_with(dir.clone(), &runner, Some(on)).await;
        let (status, body) = promote_as(&base, &cookie, "v812").await;
        assert_eq!((status, body["error"].as_str()), (StatusCode::CONFLICT, Some("main is already on v812")));
        assert_eq!(hit.load(std::sync::atomic::Ordering::SeqCst), 0);
        let (status, _) = promote_as(&base, &cookie, "v813").await;
        assert_eq!((status, hit.load(std::sync::atomic::Ordering::SeqCst)), (StatusCode::OK, 1));
        std::fs::write(dir.join("slot-state.json"), json!({ "current": { "main": { "version": "", "by": "gh:ZeroNerodaHero", "at": "2026-12-01T00:00:00+00:00", "failed": true } } }).to_string()).unwrap();
        let (status, _) = promote_as(&base, &cookie, "v812").await;
        assert_eq!((status, hit.load(std::sync::atomic::Ordering::SeqCst)), (StatusCode::OK, 2), "after a failed run the same version can be sent again");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn the_last_deploy_decides_what_is_a_repeat_not_the_pages() {
        let sent: Vec<String> = slots::decide(Some(Who::Owner("gh:billy")), Ask::Promote { version: "v901", voice: false }, &slots::merge_flags(&Default::default())).unwrap().services;
        let main = |version: &str, ago: i64| json!({ "version": version, "by": "auto", "at": at_ago(ago), "services": sent, "came_from": "v902" });
        let with = |mut record: Value, key: &str| {
            record[key] = json!(true);
            record
        };
        for (name, record, pages, voice, runs) in [
            ("pages lag after v902", main("v902", 5), Some("v901"), false, true),
            ("pages stay behind for an hour", main("v902", 3600), Some("v901"), false, true),
            ("a repeat", main("v901", 3600), Some("v901"), false, false),
            ("a repeat while pages lag", main("v901", 5), Some("v902"), false, false),
            ("a repeat with no pages yet", main("v901", 5), None, false, false),
            ("voice added right after", main("v901", 5), Some("v902"), true, true),
            ("something else moved main within the minute", main("v901", 5), Some("v903"), false, true),
            ("main moved outside stats since", main("v901", 3600), Some("v902"), false, true),
            ("no record, pages say so", Value::Null, Some("v901"), false, false),
            ("no record, pages on another", Value::Null, Some("v902"), false, true),
            ("the last run failed", with(main("v901", 5), "failed"), Some("v901"), false, true),
            ("the last run timed out", with(main("", 5), "timed_out"), Some("v901"), false, true),
            ("the last run was cut off", with(main("", 900), "pending"), Some("v901"), false, true),
        ] {
            let dir = test_dir(&format!("repeat-{}", name.replace(' ', "-")));
            let state = if record.is_null() { json!({}) } else { json!({ "current": { "main": record } }) };
            std::fs::write(dir.join("slot-state.json"), state.to_string()).unwrap();
            let (runner, hit) = counting_runner(Duration::ZERO).await;
            let on: Released = Arc::new(move |_: String| Box::pin(async move { Seen { released: Ok(()), main_on: pages.map(str::to_owned) } }));
            let (base, cookie) = owner_app_with(dir.clone(), &runner, Some(on)).await;
            let (status, body) = promote_voice(&base, &cookie, "v901", voice).await;
            let want = if runs { (StatusCode::OK, None, 1) } else { (StatusCode::CONFLICT, Some("main is already on v901"), 0) };
            assert_eq!((status, body["error"].as_str(), hit.load(std::sync::atomic::Ordering::SeqCst)), want, "{name}");
            let _ = std::fs::remove_dir_all(&dir);
        }
    }

    #[tokio::test]
    async fn of_two_identical_promotes_queued_together_the_second_is_refused() {
        let dir = test_dir("twin");
        let (runner, hit) = counting_runner(Duration::from_millis(600)).await;
        let (base, cookie) = owner_app(dir.clone(), &runner).await;
        let first = tokio::spawn({
            let (base, cookie) = (base.clone(), cookie.clone());
            async move { promote_as(&base, &cookie, "v14").await }
        });
        tokio::time::sleep(Duration::from_millis(150)).await;
        let (second, body) = promote_as(&base, &cookie, "v14").await;
        let (first, _) = first.await.unwrap();
        assert_eq!(first, StatusCode::OK);
        assert_eq!((second, body["error"].as_str()), (StatusCode::CONFLICT, Some("main is already on v14")));
        assert_eq!(hit.load(std::sync::atomic::Ordering::SeqCst), 1);
        let (again, _) = promote_as(&base, &cookie, "v14").await;
        assert_eq!(again, StatusCode::OK, "a later promote of the same version is not a queued duplicate");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn a_failed_slot_run_clears_the_record_so_the_same_version_can_be_sent_again() {
        let dir = test_dir("failed");
        let fail = Arc::new(std::sync::atomic::AtomicBool::new(false));
        let (runner, hit) = switch_runner(fail.clone()).await;
        let base = listen(app(dir.clone(), &runner)).await;
        let token = Some("0123456789abcdef");
        let (status, _) = post_json(&base, "/api/monitor/slots/deploy", token, json!({ "slot": "alpha", "version": "v12" })).await;
        assert_eq!(status, StatusCode::OK);
        fail.store(true, std::sync::atomic::Ordering::SeqCst);
        let (status, _) = post_json(&base, "/api/monitor/slots/deploy", token, json!({ "slot": "alpha", "version": "v13" })).await;
        assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);
        let state = state_of(&dir);
        assert_eq!((state["current"]["alpha"]["version"].as_str(), state["current"]["alpha"]["failed"].as_bool()), (Some("v12"), Some(true)));
        let audit = std::fs::read_to_string(dir.join("slot-audit.jsonl")).unwrap();
        assert!(audit.lines().any(|l| l.contains("\"status\":\"error\"") && l.contains("\"version\":\"v13\"")));
        fail.store(false, std::sync::atomic::Ordering::SeqCst);
        let (status, body) = post_json(&base, "/api/monitor/slots/deploy", token, json!({ "slot": "alpha", "version": "v12" })).await;
        assert_eq!(status, StatusCode::OK, "failed keeps already_on false, so the old version goes through: {body}");
        assert_eq!(hit.load(std::sync::atomic::Ordering::SeqCst), 3);
        assert_eq!(state_of(&dir)["current"]["alpha"]["version"], "v12");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn a_failed_slot_run_with_no_previous_v_tag_stores_empty_version() {
        let dir = test_dir("failed-no-prev");
        let fail = Arc::new(std::sync::atomic::AtomicBool::new(true));
        let (runner, _) = switch_runner(fail).await;
        let base = listen(app(dir.clone(), &runner)).await;
        let token = Some("0123456789abcdef");
        let (status, _) = post_json(&base, "/api/monitor/slots/deploy", token, json!({ "slot": "alpha", "version": "v13" })).await;
        assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);
        let state = state_of(&dir);
        assert_eq!((state["current"]["alpha"]["version"].as_str(), state["current"]["alpha"]["failed"].as_bool()), (Some(""), Some(true)));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn a_caller_who_leaves_while_queued_never_runs() {
        let dir = test_dir("queued");
        let (runner, hit) = counting_runner(Duration::from_millis(800)).await;
        let base = listen(app(dir.clone(), &runner)).await;
        let first = tokio::spawn({
            let base = base.clone();
            async move { post_json(&base, "/api/monitor/slots/deploy", Some("0123456789abcdef"), json!({ "slot": "beta", "version": "v30" })).await }
        });
        tokio::time::sleep(Duration::from_millis(150)).await;
        let gone = http().post(format!("{base}/api/monitor/slots/deploy")).bearer_auth("0123456789abcdef").timeout(Duration::from_millis(200)).json(&json!({ "slot": "charlie", "version": "v31" })).send().await;
        assert!(gone.is_err());
        assert_eq!(first.await.unwrap().0, StatusCode::OK);
        tokio::time::sleep(Duration::from_millis(1500)).await;
        assert_eq!(hit.load(std::sync::atomic::Ordering::SeqCst), 1, "the queued caller left, so its run never started");
        assert!(state_of(&dir)["current"]["charlie"].is_null());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn a_caller_who_leaves_mid_run_does_not_stop_it() {
        let dir = test_dir("left-mid-run");
        let (runner, hit) = counting_runner(Duration::from_millis(800)).await;
        let base = listen(app(dir.clone(), &runner)).await;
        let gone = http().post(format!("{base}/api/monitor/slots/deploy")).bearer_auth("0123456789abcdef").timeout(Duration::from_millis(300)).json(&json!({ "slot": "alpha", "version": "v32" })).send().await;
        assert!(gone.is_err());
        assert_eq!(slot_view(&view_of(&base).await, "alpha")["running"].as_bool(), Some(true), "the run goes on after its caller hung up");
        tokio::time::sleep(Duration::from_millis(1500)).await;
        let view = view_of(&base).await;
        let alpha = slot_view(&view, "alpha");
        assert_eq!((alpha["version"].as_str(), alpha["running"].as_bool(), hit.load(std::sync::atomic::Ordering::SeqCst)), (Some("v32"), Some(false), 1));
        assert_eq!((view["events"][0]["status"].as_str(), view["events"][0]["version"].as_str()), (Some("ok"), Some("v32")), "the end is in the audit for the page to find");
        let _ = std::fs::remove_dir_all(&dir);
    }

    fn sleepy_root(name: &str, secs: &str) -> PathBuf {
        let root = test_dir(name);
        std::fs::create_dir_all(root.join("scripts")).unwrap();
        let script = root.join("scripts").join("slot-apply.sh");
        script_run::write_script(&script, &format!("#!/bin/sh\necho \"$1 $2 $3\" >> \"$(dirname \"$0\")/../ran\"\nsleep {secs}\n"));
        root
    }

    #[tokio::test]
    async fn a_held_runner_answers_busy_at_once_and_never_queues_the_plan() {
        let root = sleepy_root("busy", "1");
        let base = listen(runner_router("runner-token-0123456789abcdef0123".into(), root.clone())).await;
        let send = |version: &'static str| {
            let base = base.clone();
            async move {
                let res = http().post(&base).bearer_auth("runner-token-0123456789abcdef0123").json(&json!({ "op": "slot", "slot": "alpha", "version": version, "services": ["frontend", "backend"] })).send().await.unwrap();
                (res.status().as_u16(), res.json::<Value>().await.unwrap_or(json!({})))
            }
        };
        let first = tokio::spawn(send("v12"));
        tokio::time::sleep(Duration::from_millis(250)).await;
        let asked = Instant::now();
        let (status, body) = send("v13").await;
        assert!(asked.elapsed() < Duration::from_millis(500), "the busy answer came at once");
        assert_eq!((status, body["error"].as_str()), (423, Some(BUSY)));
        assert_eq!(first.await.unwrap().0, 200);
        tokio::time::sleep(Duration::from_millis(300)).await;
        assert_eq!(std::fs::read_to_string(root.join("ran")).unwrap(), "slot alpha v12\n", "the second plan never ran");
        let _ = std::fs::remove_dir_all(&root);
    }

    fn alive(pid: &str) -> bool {
        let out = std::process::Command::new("ps").args(["-o", "stat=", "-p", pid]).output().unwrap();
        let stat = String::from_utf8_lossy(&out.stdout).trim().to_owned();
        !stat.is_empty() && !stat.starts_with('Z')
    }

    #[tokio::test]
    async fn a_hung_script_is_stopped_with_its_children_and_the_next_plan_runs() {
        let root = sleepy_root("hung", "0");
        let hung = "#!/bin/bash\necho \"$1 $2 $3\" >> ran\n[ \"$3\" = v12 ] || exit 0\necho $$ >> pids\nbash -c 'set -m; sleep 25 & echo $! >> pids; echo $$ >> pids; wait'\necho \"$3 went on\" >> ran\n";
        script_run::write_script(&root.join("scripts").join("slot-apply.sh"), hung);
        let base = listen(runner_router_within("runner-token-0123456789abcdef0123".into(), root.clone(), Duration::from_secs(3))).await;
        let send = |version: &'static str| {
            let base = base.clone();
            async move {
                let res = http().post(&base).bearer_auth("runner-token-0123456789abcdef0123").timeout(Duration::from_secs(12)).json(&json!({ "op": "slot", "slot": "alpha", "version": version, "services": ["frontend", "backend"] })).send().await;
                let Ok(res) = res else { return (0, "no answer in 12 s".to_owned()) };
                (res.status().as_u16(), res.json::<Value>().await.unwrap_or_default()["error"].as_str().unwrap_or_default().to_owned())
            }
        };
        let first = send("v12").await;
        let next = send("v13").await;
        assert_eq!((first.0, first.1.as_str(), next.0), (503, "stopped after 3 seconds without finishing", 200), "{first:?} {next:?}");
        let pids = std::fs::read_to_string(root.join("pids")).unwrap();
        assert_eq!(pids.lines().count(), 3);
        assert!(pids.lines().all(|p| !alive(p)), "nothing of the stopped script is left");
        assert_eq!(std::fs::read_to_string(root.join("ran")).unwrap(), "slot alpha v12\nslot alpha v13\n");
        assert!(deploy_lock(&root).unwrap().is_some(), ".deploy.lock is free again");
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn the_deploy_lock_is_free_even_while_a_forked_child_still_has_it_open() {
        let root = test_dir("lock-copy");
        let held = deploy_lock(&root).unwrap().unwrap();
        let copy = held.0.try_clone().unwrap();
        assert!(deploy_lock(&root).unwrap().is_none());
        drop(held);
        assert!(deploy_lock(&root).unwrap().is_some());
        drop(copy);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[tokio::test]
    async fn a_busy_runner_is_reported_and_the_slot_record_is_left_alone() {
        let dir = test_dir("busymon");
        let busy = Arc::new(std::sync::atomic::AtomicBool::new(false));
        let flag = busy.clone();
        let runner = Router::new().route("/", post(move || {
            let flag = flag.clone();
            async move {
                if flag.load(std::sync::atomic::Ordering::SeqCst) {
                    (StatusCode::LOCKED, Json(json!({ "error": BUSY })))
                } else {
                    (StatusCode::OK, Json(json!({ "ok": true })))
                }
            }
        }));
        let base = listen(app(dir.clone(), &listen(runner).await)).await;
        let token = Some("0123456789abcdef");
        assert_eq!(post_json(&base, "/api/monitor/slots/deploy", token, json!({ "slot": "alpha", "version": "v12" })).await.0, StatusCode::OK);
        busy.store(true, std::sync::atomic::Ordering::SeqCst);
        let (status, body) = post_json(&base, "/api/monitor/slots/deploy", token, json!({ "slot": "alpha", "version": "v13" })).await;
        assert_eq!((status, body["error"].as_str()), (StatusCode::LOCKED, Some(BUSY)));
        let state = state_of(&dir);
        assert_eq!((state["current"]["alpha"]["version"].as_str(), state["current"]["alpha"]["failed"].as_bool()), (Some("v12"), Some(false)));
        let audit = std::fs::read_to_string(dir.join("slot-audit.jsonl")).unwrap();
        assert!(audit.lines().any(|l| l.contains("\"status\":\"busy\"") && l.contains("\"version\":\"v13\"")));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn a_wait_that_times_out_is_recorded_as_unknown_not_failed() {
        let dir = test_dir("timeout");
        let (runner, _) = counting_runner(Duration::from_millis(1500)).await;
        let quick = reqwest::Client::builder().timeout(Duration::from_millis(300)).build().unwrap();
        let base = listen(router(dir.clone(), "0123456789abcdef".into(), runner, "runner-token-0123456789abcdef0123".into(), None, quick, None)).await;
        let (status, body) = post_json(&base, "/api/monitor/slots/deploy", Some("0123456789abcdef"), json!({ "slot": "beta", "version": "v40" })).await;
        assert_eq!((status, body["error"].as_str()), (StatusCode::GATEWAY_TIMEOUT, Some(TIMED_OUT)));
        let state = state_of(&dir);
        let beta = &state["current"]["beta"];
        assert_eq!((beta["version"].as_str(), beta["failed"].as_bool(), beta["timed_out"].as_bool()), (Some(""), Some(false), Some(true)));
        let audit = std::fs::read_to_string(dir.join("slot-audit.jsonl")).unwrap();
        assert!(audit.lines().any(|l| l.contains("\"status\":\"timed out\"") && l.contains("\"version\":\"v40\"")));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn a_connect_that_never_finishes_is_unreachable_not_timed_out() {
        let dir = test_dir("connect");
        let hang = reqwest::Client::builder().connect_timeout(Duration::from_millis(300)).timeout(Duration::from_secs(5)).build().unwrap();
        let base = listen(router(dir.clone(), "0123456789abcdef".into(), "http://192.0.2.1:9".into(), "runner-token-0123456789abcdef0123".into(), None, hang, None)).await;
        let (status, body) = post_json(&base, "/api/monitor/slots/deploy", Some("0123456789abcdef"), json!({ "slot": "beta", "version": "v41" })).await;
        assert_eq!((status, body["error"].as_str()), (StatusCode::SERVICE_UNAVAILABLE, Some("runner is unreachable")), "no script started, so this is not a run that may still finish");
        let beta = state_of(&dir)["current"]["beta"].clone();
        assert_eq!((beta["failed"].as_bool(), beta["timed_out"].as_bool()), (Some(true), Some(false)));
        let audit = std::fs::read_to_string(dir.join("slot-audit.jsonl")).unwrap();
        assert!(audit.lines().any(|l| l.contains("\"status\":\"error\"") && l.contains("runner is unreachable")));
        assert!(!audit.contains("timed out"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    async fn view_of(base: &str) -> Value {
        http().get(format!("{base}/api/monitor/slots")).bearer_auth("0123456789abcdef").send().await.unwrap().json().await.unwrap()
    }

    fn slot_view<'a>(view: &'a Value, slot: &str) -> &'a Value {
        view["slots"].as_array().unwrap().iter().find(|s| s["slot"] == slot).unwrap()
    }

    #[tokio::test]
    async fn a_run_cut_off_by_a_restart_reads_lost_track_and_refuses_nothing() {
        let dir = test_dir("restart");
        std::fs::write(dir.join("slot-state.json"), json!({ "current": { "alpha": { "version": "", "by": "token", "at": "2026-12-18T10:00:00+00:00", "pending": true } } }).to_string()).unwrap();
        let (runner, hit) = counting_runner(Duration::from_millis(600)).await;
        let base = listen(app(dir.clone(), &runner)).await;
        let alpha = slot_view(&view_of(&base).await, "alpha").clone();
        assert_eq!((alpha["version"].as_str(), alpha["lost_track"].as_bool(), alpha["running"].as_bool()), (Some(""), Some(true), Some(false)));
        let run = tokio::spawn({
            let base = base.clone();
            async move { post_json(&base, "/api/monitor/slots/deploy", Some("0123456789abcdef"), json!({ "slot": "alpha", "version": "v12" })).await }
        });
        tokio::time::sleep(Duration::from_millis(200)).await;
        let during = slot_view(&view_of(&base).await, "alpha").clone();
        assert_eq!((during["running"].as_bool(), during["lost_track"].as_bool()), (Some(true), Some(false)), "a run in flight is running, not lost track of");
        assert_eq!(run.await.unwrap().0, StatusCode::OK, "a pending record refuses nothing");
        assert_eq!(hit.load(std::sync::atomic::Ordering::SeqCst), 1);
        let after = slot_view(&view_of(&base).await, "alpha").clone();
        assert_eq!((after["version"].as_str(), after["lost_track"].as_bool(), after["running"].as_bool()), (Some("v12"), Some(false), Some(false)));
        let audit = std::fs::read_to_string(dir.join("slot-audit.jsonl")).unwrap();
        assert!(audit.lines().any(|l| l.contains("\"status\":\"started\"") && l.contains("\"version\":\"v12\"")), "the start of a run is audited before the wait");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn a_busy_answer_puts_the_previous_record_back_exactly() {
        let dir = test_dir("restore");
        let busy = Arc::new(std::sync::atomic::AtomicBool::new(false));
        let flag = busy.clone();
        let runner = Router::new().route("/", post(move || {
            let flag = flag.clone();
            async move {
                if flag.load(std::sync::atomic::Ordering::SeqCst) {
                    (StatusCode::LOCKED, Json(json!({ "error": BUSY })))
                } else {
                    (StatusCode::OK, Json(json!({ "ok": true })))
                }
            }
        }));
        let base = listen(app(dir.clone(), &listen(runner).await)).await;
        let token = Some("0123456789abcdef");
        assert_eq!(post_json(&base, "/api/monitor/slots/deploy", token, json!({ "slot": "alpha", "version": "v12" })).await.0, StatusCode::OK);
        let before = state_of(&dir)["current"].clone();
        busy.store(true, std::sync::atomic::Ordering::SeqCst);
        assert_eq!(post_json(&base, "/api/monitor/slots/deploy", token, json!({ "slot": "alpha", "version": "v13" })).await.0, StatusCode::LOCKED);
        assert_eq!(post_json(&base, "/api/monitor/slots/deploy", token, json!({ "slot": "charlie", "version": "v13" })).await.0, StatusCode::LOCKED);
        assert_eq!(state_of(&dir)["current"], before, "nothing ran, so the records are exactly as they were, a slot with none included");
        let audit = std::fs::read_to_string(dir.join("slot-audit.jsonl")).unwrap();
        assert!(audit.lines().any(|l| l.contains("\"status\":\"started\"") && l.contains("\"version\":\"v13\"")));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn three_queued_promotes_with_the_first_and_last_identical_run_twice() {
        let dir = test_dir("three");
        let (runner, hit) = counting_runner(Duration::from_millis(500)).await;
        let (base, cookie) = owner_app(dir.clone(), &runner).await;
        let send = |voice: bool| {
            let (base, cookie) = (base.clone(), cookie.clone());
            tokio::spawn(async move { promote_voice(&base, &cookie, "v20", voice).await })
        };
        let a = send(true);
        tokio::time::sleep(Duration::from_millis(100)).await;
        let b = send(false);
        tokio::time::sleep(Duration::from_millis(100)).await;
        let c = send(true);
        let (a, b, (c, body)) = (a.await.unwrap().0, b.await.unwrap().0, c.await.unwrap());
        assert_eq!((a, b), (StatusCode::OK, StatusCode::OK));
        assert_eq!((c, body["error"].as_str()), (StatusCode::CONFLICT, Some("main is already on v20")), "C is identical to A, which finished after C arrived");
        assert_eq!(hit.load(std::sync::atomic::Ordering::SeqCst), 2);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn the_version_asked_for_stays_on_the_running_timed_out_and_lost_track_records() {
        let dir = test_dir("asked");
        std::fs::write(dir.join("slot-state.json"), json!({ "current": { "main": { "version": "", "by": "gh:ZeroNerodaHero", "at": "2026-12-18T10:00:00+00:00", "pending": true, "asked": "v30" } } }).to_string()).unwrap();
        let (runner, _) = counting_runner(Duration::from_millis(900)).await;
        let quick = reqwest::Client::builder().timeout(Duration::from_millis(600)).build().unwrap();
        let base = listen(router(dir.clone(), "0123456789abcdef".into(), runner, "runner-token-0123456789abcdef0123".into(), None, quick, None)).await;
        let main = slot_view(&view_of(&base).await, "main").clone();
        assert_eq!((main["version"].as_str(), main["lost_track"].as_bool(), main["asked"].as_str()), (Some(""), Some(true), Some("v30")));
        let run = tokio::spawn({
            let base = base.clone();
            async move { post_json(&base, "/api/monitor/slots/deploy", Some("0123456789abcdef"), json!({ "slot": "beta", "version": "v40" })).await }
        });
        tokio::time::sleep(Duration::from_millis(200)).await;
        let during = slot_view(&view_of(&base).await, "beta").clone();
        assert_eq!((during["version"].as_str(), during["running"].as_bool(), during["asked"].as_str()), (Some(""), Some(true), Some("v40")));
        assert_eq!(run.await.unwrap().0, StatusCode::GATEWAY_TIMEOUT);
        let after = slot_view(&view_of(&base).await, "beta").clone();
        assert_eq!((after["version"].as_str(), after["timed_out"].as_bool(), after["asked"].as_str()), (Some(""), Some(true), Some("v40")));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn a_token_deploy_to_main_writes_a_started_line() {
        let dir = test_dir("tokenmain");
        let (runner, _) = counting_runner(Duration::ZERO).await;
        let base = listen(app(dir.clone(), &runner)).await;
        let (status, _) = post_json(&base, "/api/monitor/slots/deploy", Some("0123456789abcdef"), json!({ "slot": "main", "version": "v50", "services": ["stats"] })).await;
        assert_eq!(status, StatusCode::OK);
        let audit = std::fs::read_to_string(dir.join("slot-audit.jsonl")).unwrap();
        let started = audit.lines().position(|l| l.contains("\"status\":\"started\"") && l.contains("\"op\":\"main\"") && l.contains("\"version\":\"v50\""));
        let ok = audit.lines().position(|l| l.contains("\"status\":\"ok\"") && l.contains("\"op\":\"main\""));
        assert!(started.is_some() && started < ok, "the start is audited before the run");
        assert!(state_of(&dir)["current"]["main"].is_null(), "the token's main op still keeps no record");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn what_live_was_on_is_known_only_after_a_settled_run_and_a_late_answer_is_no_answer() {
        let failed = Current { failed: true, ..on("v902") };
        let known = |list: &[&str]| Some(list.iter().map(|v| (*v).to_owned()).collect::<Vec<_>>());
        for (main, pages, want) in [
            (Some(on("v902")), None, None),
            (Some(on("v902")), Some("dev"), None),
            (Some(on("v902")), Some("v902"), known(&["v902"])),
            (Some(on("v902")), Some("v901"), known(&["v901", "v902"])),
            (None, Some("v901"), known(&["v901"])),
            (Some(on("")), Some("v901"), known(&["v901"])),
            (None, None, None),
            (None, Some("dev"), None),
            (Some(failed), Some("v902"), None),
            (Some(Current { timed_out: true, ..on("") }), Some("v902"), None),
            (Some(Current { pending: true, ..on("") }), Some("v902"), None),
        ] {
            assert_eq!(left_from(main.as_ref(), pages), want, "{pages:?}");
        }
        assert_eq!(changed_by(Some(tokio::spawn(std::future::pending())), Duration::from_millis(20)).await, None);
        assert_eq!(changed_by(Some(tokio::spawn(async { panic!("the check broke") })), Duration::from_secs(5)).await, None);
        assert_eq!(changed_by(None, Duration::from_secs(5)).await, None);
        assert_eq!(changed_by(Some(tokio::spawn(async { Some(vec!["admin"]) })), Duration::from_secs(5)).await, Some(vec!["admin"]));
    }

    #[test]
    fn a_debt_from_before_a_promote_by_hand_comes_back_as_it_was_unless_the_side_changed() {
        let plan = |version: &str, services: &[&str]| Plan { op: "promote", slot: "main".into(), version: version.into(), services: services.iter().map(|s| (*s).to_owned()).collect() };
        let open = Debt { version: "v902".into(), tries: 4, sent: "v902".into(), at: "2026-12-22T00:00:00+00:00".into(), kept_unsure: true, ..Debt::default() };
        let paid = Debt { version: "v902".into(), done: true, carried: true, kept_unsure: true, ..Debt::default() };
        for old in [open, paid] {
            for (version, since) in [("v905", "v905"), ("v901", if old.done { "v901" } else { "v902" })] {
                let start = || Disk { owed: [("admin".to_owned(), old.clone())].into(), ..Disk::default() };
                let mut d = start();
                let plan = plan(version, &["api"]);
                d.owe(&plan, false, true);
                let before = d.owe_left_out(&plan);
                let debt = d.owed["admin"].clone();
                assert_eq!((debt.version.as_str(), debt.tries, debt.done, debt.carried, debt.kept_unsure), (since, 0, false, old.carried, true), "{version}");
                assert_eq!(d.owed["blog"].version, version);
                d.left_out_checked(&before, &["admin"]);
                assert_eq!((d.owed.get("admin"), d.owed.get("blog")), (Some(&debt), None), "{version}");
                let mut d = start();
                d.owe(&plan, false, true);
                let before = d.owe_left_out(&plan);
                d.left_out_checked(&before, &[]);
                assert_eq!(d.owed, start().owed, "{version}");
            }
        }
        let mut d = Disk::default();
        let sent = plan("v905", &["api", "admin-web"]);
        d.owe(&sent, false, true);
        assert_eq!(d.owe_left_out(&sent).iter().map(|(side, _)| *side).collect::<Vec<_>>(), ["blog"], "admin went, so it is not left out");
    }

    #[tokio::test]
    async fn a_token_deploy_of_admin_pays_what_is_owed_unless_it_is_an_older_version() {
        let dir = test_dir("tokenowed");
        let debts = json!({ "admin": { "version": "v902", "tries": 4 }, "blog": { "version": "v902", "tries": 1, "at": at_ago(60) } });
        std::fs::write(dir.join("slot-state.json"), json!({ "owed": debts }).to_string()).unwrap();
        let (runner, _) = counting_runner(Duration::ZERO).await;
        let base = listen(app(dir.clone(), &runner)).await;
        let ctl = ctl(dir.clone(), String::new(), String::new(), String::new(), None, http());
        for (version, services, want) in [("v901", json!(["admin-web", "admin-api"]), json!({ "admin": "v902", "blog": "v902" })), ("v903", json!(["stats"]), json!({ "admin": "v902", "blog": "v902" })), ("v903", json!(["admin-api"]), json!({ "blog": "v902" }))] {
            let (status, _) = post_json(&base, "/api/monitor/slots/deploy", Some("0123456789abcdef"), json!({ "slot": "main", "version": version, "services": services })).await;
            assert_eq!(status, StatusCode::OK);
            assert_eq!(ctl.live_status()["owed"], want, "{version} {services}");
        }
        assert_eq!(ctl.with_owed(false, false, "v954", chrono::Utc::now()), (false, true));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_state_file_from_an_older_or_a_newer_stats_is_read_and_owes_nothing_by_itself() {
        let dir = test_dir("owedfile");
        let ctl = ctl(dir.clone(), String::new(), String::new(), String::new(), None, http());
        let failed = json!({ "action": "failed", "version": "v954", "from": "v953", "services": ["frontend", "admin-web", "admin-api", "blog"] });
        for owed in [None, Some(json!(null)), Some(json!(["admin"])), Some(json!({ "admin": 3 })), Some(json!({}))] {
            let mut file = json!({ "live": failed, "live_top": "v954", "current": { "main": { "version": "v954", "by": "auto", "at": "" } } });
            if let Some(owed) = &owed {
                file["owed"] = owed.clone();
            }
            std::fs::write(dir.join("slot-state.json"), file.to_string()).unwrap();
            assert_eq!(ctl.with_owed(false, false, "v954", chrono::Utc::now()), (false, false), "{owed:?}");
            assert_eq!((ctl.live_state().version.as_str(), ctl.slot_on("main").as_deref()), ("v954", Some("v954")), "{owed:?}");
        }
        std::fs::write(dir.join("slot-state.json"), json!({ "live_top": "v954", "from_later": [1], "owed": { "admin": { "version": "v960", "tries": 1, "from_later": true } } }).to_string()).unwrap();
        assert_eq!((ctl.with_owed(false, false, "v954", chrono::Utc::now()), ctl.load().live_top.as_str()), ((true, false), "v954"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn a_token_deploy_to_main_between_two_identical_promotes_lets_the_second_run() {
        let dir = test_dir("between");
        let (runner, hit) = counting_runner(Duration::from_millis(400)).await;
        let (base, cookie) = owner_app(dir.clone(), &runner).await;
        let a = tokio::spawn({
            let (base, cookie) = (base.clone(), cookie.clone());
            async move { promote_voice(&base, &cookie, "v60", false).await }
        });
        tokio::time::sleep(Duration::from_millis(100)).await;
        let t = tokio::spawn({
            let base = base.clone();
            async move { post_json(&base, "/api/monitor/slots/deploy", Some("0123456789abcdef"), json!({ "slot": "main", "version": "v61", "services": ["stats"] })).await }
        });
        tokio::time::sleep(Duration::from_millis(100)).await;
        let (c, body) = promote_voice(&base, &cookie, "v60", false).await;
        assert_eq!((a.await.unwrap().0, t.await.unwrap().0), (StatusCode::OK, StatusCode::OK));
        assert_eq!(c, StatusCode::OK, "the token moved main after A, so C is not a duplicate: {body}");
        assert_eq!(hit.load(std::sync::atomic::Ordering::SeqCst), 3);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn a_token_deploy_to_main_leaves_a_lost_track_record_reading_lost_track() {
        let dir = test_dir("tokenlost");
        std::fs::write(dir.join("slot-state.json"), json!({ "current": { "main": { "version": "", "by": "gh:ZeroNerodaHero", "at": "2026-12-18T10:00:00+00:00", "pending": true, "asked": "v807" } } }).to_string()).unwrap();
        let (runner, _) = counting_runner(Duration::from_millis(700)).await;
        let base = listen(app(dir.clone(), &runner)).await;
        let run = tokio::spawn({
            let base = base.clone();
            async move { post_json(&base, "/api/monitor/slots/deploy", Some("0123456789abcdef"), json!({ "slot": "main", "version": "v808", "services": ["stats"] })).await }
        });
        tokio::time::sleep(Duration::from_millis(200)).await;
        let during = slot_view(&view_of(&base).await, "main").clone();
        assert_eq!((during["lost_track"].as_bool(), during["running"].as_bool(), during["asked"].as_str()), (Some(true), Some(false), Some("v807")), "the token run keeps no record, so the leftover one is still lost track");
        assert_eq!(run.await.unwrap().0, StatusCode::OK);
        let _ = std::fs::remove_dir_all(&dir);
    }

    async fn promote_voice(base: &str, cookie: &str, version: &str, voice: bool) -> (StatusCode, Value) {
        let res = http().post(format!("{base}/api/monitor/slots/promote")).header(header::COOKIE, cookie).json(&json!({ "version": version, "voice": voice })).send().await.unwrap();
        let status = StatusCode::from_u16(res.status().as_u16()).unwrap();
        (status, res.json().await.unwrap_or(json!({})))
    }

    #[tokio::test]
    async fn a_promote_with_voice_queued_behind_one_without_runs() {
        let dir = test_dir("voice");
        let (runner, hit) = counting_runner(Duration::from_millis(600)).await;
        let (base, cookie) = owner_app(dir.clone(), &runner).await;
        let first = tokio::spawn({
            let (base, cookie) = (base.clone(), cookie.clone());
            async move { promote_voice(&base, &cookie, "v14", false).await }
        });
        tokio::time::sleep(Duration::from_millis(150)).await;
        let (second, body) = promote_voice(&base, &cookie, "v14", true).await;
        assert_eq!(first.await.unwrap().0, StatusCode::OK);
        assert_eq!(second, StatusCode::OK, "voice differs, so it is not a duplicate: {body}");
        assert_eq!(hit.load(std::sync::atomic::Ordering::SeqCst), 2);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn a_record_stamped_ahead_of_the_clock_does_not_refuse_a_later_promote() {
        let dir = test_dir("clock");
        let services: Vec<String> = slots::SERVICES.iter().filter(|(n, _, promote)| *promote && *n != "voice").map(|(n, _, _)| (*n).to_owned()).collect();
        std::fs::write(dir.join("slot-state.json"), json!({ "current": { "main": { "version": "v12", "by": "gh:ZeroNerodaHero", "at": "2099-01-01T00:00:00+00:00", "services": services } } }).to_string()).unwrap();
        let (runner, hit) = counting_runner(Duration::ZERO).await;
        let (base, cookie) = owner_app(dir.clone(), &runner).await;
        let (status, body) = promote_as(&base, &cookie, "v12").await;
        assert_eq!(status, StatusCode::OK, "a clock step must not make this look like a queued duplicate: {body}");
        assert_eq!(hit.load(std::sync::atomic::Ordering::SeqCst), 1);
        let _ = std::fs::remove_dir_all(&dir);
    }

    fn test_dir(name: &str) -> PathBuf {
        static TAKEN: std::sync::Mutex<Vec<String>> = std::sync::Mutex::new(Vec::new());
        let mut taken = TAKEN.lock().unwrap_or_else(|e| e.into_inner());
        assert!(!taken.iter().any(|t| t == name), "two tests share the dir {name}");
        taken.push(name.to_owned());
        drop(taken);
        let dir = std::env::temp_dir().join(format!("slots-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let _ = std::fs::create_dir_all(&dir);
        dir
    }

    #[tokio::test]
    async fn a_slot_already_on_that_version_is_refused_unless_the_caller_asks_to_redeploy() {
        let dir = test_dir("same-slot");
        let (runner, hit) = counting_runner(Duration::ZERO).await;
        let base = listen(app(dir.clone(), &runner)).await;
        let token = Some("0123456789abcdef");
        let (status, body) = post_json(&base, "/api/monitor/slots/deploy", token, json!({ "slot": "alpha", "version": "v12" })).await;
        assert_eq!(status, StatusCode::OK, "a slot with no record is not refused: {body}");
        let (status, body) = post_json(&base, "/api/monitor/slots/deploy", token, json!({ "slot": "alpha", "version": "v12" })).await;
        assert_eq!(status, StatusCode::CONFLICT);
        assert_eq!(body["error"], "alpha is already on v12");
        assert_eq!(hit.load(std::sync::atomic::Ordering::SeqCst), 1, "the refused one never reached the runner");
        let (status, _) = post_json(&base, "/api/monitor/slots/deploy", token, json!({ "slot": "alpha", "version": "v13" })).await;
        assert_eq!(status, StatusCode::OK);
        let (status, body) = post_json(&base, "/api/monitor/slots/deploy", token, json!({ "slot": "alpha", "version": "v13", "redeploy": true })).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(hit.load(std::sync::atomic::Ordering::SeqCst), 3);
        let audit = std::fs::read_to_string(dir.join("slot-audit.jsonl")).unwrap();
        assert!(audit.contains("alpha is already on v12"));
        assert_eq!(audit.lines().filter(|l| l.contains("\"status\":\"ok\"") && l.contains("\"version\":\"v13\"")).count(), 2, "the redeploy is audited too");
        let state: Value = serde_json::from_str(&std::fs::read_to_string(dir.join("slot-state.json")).unwrap()).unwrap();
        assert_eq!(state["current"]["alpha"]["version"], "v13");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn the_record_is_written_when_the_caller_hangs_up_mid_run() {
        let dir = test_dir("drop");
        let (runner, hit) = counting_runner(Duration::from_millis(800)).await;
        let base = listen(app(dir.clone(), &runner)).await;
        let gone = http().post(format!("{base}/api/monitor/slots/deploy")).bearer_auth("0123456789abcdef").timeout(Duration::from_millis(200)).json(&json!({ "slot": "beta", "version": "v21" })).send().await;
        assert!(gone.is_err(), "the client gave up before the runner answered");
        tokio::time::sleep(Duration::from_millis(1500)).await;
        assert_eq!(hit.load(std::sync::atomic::Ordering::SeqCst), 1);
        let state: Value = serde_json::from_str(&std::fs::read_to_string(dir.join("slot-state.json")).unwrap()).unwrap();
        assert_eq!(state["current"]["beta"]["version"], "v21");
        let audit = std::fs::read_to_string(dir.join("slot-audit.jsonl")).unwrap();
        assert!(audit.lines().any(|l| l.contains("\"status\":\"ok\"") && l.contains("\"version\":\"v21\"")));
        let (status, body) = post_json(&base, "/api/monitor/slots/deploy", Some("0123456789abcdef"), json!({ "slot": "beta", "version": "v21" })).await;
        assert_eq!((status, body["error"].as_str()), (StatusCode::CONFLICT, Some("beta is already on v21")));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn the_gate_fails_closed_and_the_cookie_stays_on_one_host() {
        let closed = listen(gate_router(mem_gate("", ""))).await;
        let res = http().get(format!("{closed}/_slot/auth")).header("x-forwarded-host", "alpha.nodentity.xyz").send().await.unwrap();
        assert_eq!(res.status(), reqwest::StatusCode::FORBIDDEN);
        let open = mem_gate("19499098", "client");
        open.store.put(&slots::handoff_key(&"ab".repeat(32)), &json!({ "slot": "alpha", "id": 19499098 }).to_string(), 60).await.unwrap();
        let base = listen(gate_router(open.clone())).await;
        let res = http().get(format!("{base}/_slot/auth")).header("x-forwarded-host", "alpha.nodentity.xyz").send().await.unwrap();
        assert_eq!(res.status(), reqwest::StatusCode::FOUND);
        assert_eq!(res.headers().get("location").unwrap().to_str().unwrap(), "https://admin.nodentity.xyz/api/github/slot-start?slot=alpha");
        let res = http().get(format!("{base}/_slot/finish?code={}", "ab".repeat(32))).header("x-forwarded-host", "beta.nodentity.xyz").send().await.unwrap();
        assert_eq!(res.status(), reqwest::StatusCode::FORBIDDEN);
        open.store.put(&slots::handoff_key(&"cd".repeat(32)), &json!({ "slot": "alpha", "id": 19499098 }).to_string(), 60).await.unwrap();
        let res = http().get(format!("{base}/_slot/finish?code={}", "cd".repeat(32))).header("x-forwarded-host", "alpha.nodentity.xyz").send().await.unwrap();
        assert_eq!(res.status(), reqwest::StatusCode::FOUND);
        let cookie = res.headers().get("set-cookie").unwrap().to_str().unwrap().to_owned();
        assert!(slots::cookie_is_host_only(&cookie));
        assert!(cookie.starts_with("__Host-slot="));
        assert!(!cookie.to_ascii_lowercase().contains("domain="));
        let token = cookie.split(';').next().unwrap().trim_start_matches("__Host-slot=").to_owned();
        let res = http().get(format!("{base}/_slot/auth")).header("x-forwarded-host", "beta.nodentity.xyz").header("cookie", format!("__Host-slot={token}")).send().await.unwrap();
        assert_eq!(res.status(), reqwest::StatusCode::FOUND);
        let other = listen(gate_router(mem_gate("19499098", "client"))).await;
        let res = http().get(format!("{other}/_slot/auth")).header("x-forwarded-host", "evil.nodentity.xyz").send().await.unwrap();
        assert_eq!(res.status(), reqwest::StatusCode::FORBIDDEN);
    }

    #[tokio::test]
    async fn a_rotated_forwarded_for_still_hits_the_cap() {
        let dir = std::env::temp_dir().join(format!("slots-cap-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let _ = std::fs::create_dir_all(&dir);
        let base = listen(app(dir.clone(), "http://127.0.0.1:9")).await;
        let mut last = StatusCode::UNAUTHORIZED;
        for n in 0..241 {
            let (status, _) = {
                let res = http()
                    .post(format!("{base}/api/monitor/slots/deploy"))
                    .header("x-forwarded-for", format!("198.51.100.{n}"))
                    .json(&json!({ "slot": "beta", "version": "v12" }))
                    .send()
                    .await
                    .unwrap();
                (StatusCode::from_u16(res.status().as_u16()).unwrap(), ())
            };
            last = status;
            if n < 240 {
                assert_eq!(status, StatusCode::UNAUTHORIZED, "{n}");
            }
        }
        assert_eq!(last, StatusCode::TOO_MANY_REQUESTS);
        let _ = std::fs::remove_dir_all(&dir);
    }

    async fn try_from(base: &str, path: &str, ip: &str, auth: Option<(&str, &str)>, body: Value) -> (StatusCode, Value) {
        let mut req = http().post(format!("{base}{path}")).header("x-forwarded-for", ip).json(&body);
        if let Some((name, value)) = auth {
            req = req.header(name, value);
        }
        let res = req.send().await.unwrap();
        let status = StatusCode::from_u16(res.status().as_u16()).unwrap();
        (status, res.json().await.unwrap_or(Value::Null))
    }

    fn owner_gate() -> (Arc<GitHubGate>, String) {
        let gate = GitHubGate::new(crate::github_gate::Config::from_vars(Some("id".into()), Some("secret".into()), Some("7".into()), None));
        let token = crate::github_gate::open_for_test(&gate, None, 7, "owner");
        (Arc::new(gate), format!("{}={token}", crate::github_gate::COOKIE))
    }

    #[tokio::test]
    async fn tries_without_a_sign_in_never_reach_the_deploy_audit() {
        let dir = test_dir("anon-audit");
        let (runner, hits) = counting_runner(Duration::ZERO).await;
        let base = listen(app(dir.clone(), &runner)).await;
        let good = Some(("authorization", "Bearer 0123456789abcdef"));
        let (status, body) = try_from(&base, "/api/monitor/slots/deploy", "203.0.113.9", good, json!({ "slot": "beta", "version": "v12" })).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let before = std::fs::read_to_string(dir.join("slot-audit.jsonl")).unwrap();
        let mut seen = [0, 0];
        for n in 0..90 {
            let (path, body) = match n % 3 {
                0 => ("deploy", json!({ "slot": "beta", "version": "v13" })),
                1 => ("promote", json!({ "version": "v13" })),
                _ => ("flags", json!({ "services": [] })),
            };
            let wrong = (n % 2 == 0).then_some(("authorization", "Bearer 0123456789abcdee"));
            let (status, _) = try_from(&base, &format!("/api/monitor/slots/{path}"), "198.51.100.1", wrong, body).await;
            match status {
                StatusCode::UNAUTHORIZED => seen[0] += 1,
                StatusCode::TOO_MANY_REQUESTS => seen[1] += 1,
                other => panic!("{n} {path}: {other}"),
            }
        }
        assert_eq!(seen, [60, 30]);
        assert!(std::fs::read_to_string(dir.join("slot-audit.jsonl")).unwrap() == before, "a try without a sign-in changed the audit");
        assert_eq!(hits.load(std::sync::atomic::Ordering::SeqCst), 1);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn strangers_never_use_up_the_tries_of_the_owner_or_the_token() {
        let dir = test_dir("anon-cap");
        let (runner, _) = counting_runner(Duration::ZERO).await;
        let (gate, cookie) = owner_gate();
        let ctl = ctl(dir.clone(), "0123456789abcdef".into(), runner, "runner-token-0123456789abcdef0123".into(), Some(gate), reqwest::Client::new());
        let base = listen(routes(ctl.clone())).await;
        for n in 0..260 {
            let (status, _) = try_from(&base, "/api/monitor/slots/deploy", &format!("198.51.100.{}", n % 5), None, json!({ "slot": "beta", "version": "v12" })).await;
            assert_eq!(status, if n < 240 { StatusCode::UNAUTHORIZED } else { StatusCode::TOO_MANY_REQUESTS }, "{n}");
        }
        let now = chrono::Utc::now().timestamp();
        ctl.views.lock().unwrap().extend((0..10_000).map(|n| (format!("view-{n}"), vec![now])));
        let owner = Some(("cookie", cookie.as_str()));
        let token = Some(("authorization", "Bearer 0123456789abcdef"));
        for ip in ["203.0.113.9", "198.51.100.1"] {
            let (status, body) = try_from(&base, "/api/monitor/slots/promote", ip, owner, json!({ "version": "v12" })).await;
            assert_eq!(status, StatusCode::OK, "{ip} {body}");
            let (status, body) = try_from(&base, "/api/monitor/slots/flags", ip, owner, json!({ "services": [{ "service": "blog", "ai": true, "promote": false }] })).await;
            assert_eq!(status, StatusCode::OK, "{ip} {body}");
            let (status, body) = try_from(&base, "/api/monitor/slots/deploy", ip, token, json!({ "slot": "beta", "version": "v12", "redeploy": true })).await;
            assert_eq!(status, StatusCode::OK, "{ip} {body}");
            for (name, value) in [owner.unwrap(), token.unwrap()] {
                let res = http().get(format!("{base}/api/monitor/slots")).header("x-forwarded-for", ip).header(name, value).send().await.unwrap();
                assert_eq!(res.status(), reqwest::StatusCode::OK, "{ip} reads with {name}");
            }
        }
        let res = http().get(format!("{base}/api/monitor/slots")).header("x-forwarded-for", "198.51.100.77").send().await.unwrap();
        assert_eq!(res.status(), reqwest::StatusCode::TOO_MANY_REQUESTS);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn a_malformed_change_is_signed_in_and_counted_like_any_other() {
        let dir = test_dir("malformed");
        let base = listen(app(dir.clone(), "http://127.0.0.1:9")).await;
        for path in ["deploy", "promote", "flags"] {
            let (status, _) = try_from(&base, &format!("/api/monitor/slots/{path}"), "198.51.100.1", None, json!({ "nope": 1 })).await;
            assert_eq!(status, StatusCode::UNAUTHORIZED, "{path}");
        }
        assert!(!dir.join("slot-audit.jsonl").exists());
        let good = Some(("authorization", "Bearer 0123456789abcdef"));
        for n in 0..61 {
            let (status, _) = try_from(&base, "/api/monitor/slots/flags", "203.0.113.9", good, json!({ "nope": 1 })).await;
            assert_eq!(status, if n < 60 { StatusCode::BAD_REQUEST } else { StatusCode::TOO_MANY_REQUESTS }, "{n}");
        }
        assert_eq!(std::fs::read_to_string(dir.join("slot-audit.jsonl")).unwrap().lines().count(), 61);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn signed_in_tries_keep_their_own_cap_and_their_audit_line() {
        let dir = test_dir("signed-cap");
        let base = listen(app(dir.clone(), "http://127.0.0.1:9")).await;
        let good = Some(("authorization", "Bearer 0123456789abcdef"));
        for n in 0..61 {
            let (status, body) = try_from(&base, "/api/monitor/slots/deploy", "203.0.113.9", good, json!({ "slot": "beta", "version": "bad" })).await;
            assert_eq!(status, if n < 60 { StatusCode::BAD_REQUEST } else { StatusCode::TOO_MANY_REQUESTS }, "{n} {body}");
        }
        let (status, _) = try_from(&base, "/api/monitor/slots/deploy", "203.0.113.10", None, json!({ "slot": "beta", "version": "v12" })).await;
        assert_eq!(status, StatusCode::UNAUTHORIZED);
        let audit = std::fs::read_to_string(dir.join("slot-audit.jsonl")).unwrap();
        assert_eq!(audit.lines().count(), 61);
        let last: Value = serde_json::from_str(audit.lines().last().unwrap()).unwrap();
        assert_eq!((last["by"].as_str(), last["error"].as_str()), (Some("token"), Some("too many tries")));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_spoofed_forwarded_host_loses_to_the_real_host() {
        let mut headers = HeaderMap::new();
        headers.insert(header::HOST, "alpha.nodentity.xyz".parse().unwrap());
        headers.insert("x-forwarded-host", "beta.nodentity.xyz".parse().unwrap());
        assert_eq!(slots::host_slot(&host_of(&headers)), Some("alpha"));
        let mut headers = HeaderMap::new();
        headers.insert(header::HOST, "127.0.0.1:8090".parse().unwrap());
        headers.insert("x-forwarded-host", "evil.example".parse().unwrap());
        assert_eq!(slots::host_slot(&host_of(&headers)), None);
        let mut headers = HeaderMap::new();
        headers.insert(header::HOST, "10.66.7.1".parse().unwrap());
        headers.insert("x-forwarded-host", "charlie.nodentity.xyz".parse().unwrap());
        assert_eq!(slots::host_slot(&host_of(&headers)), Some("charlie"));
    }

    #[test]
    fn the_runner_plan_rejects_a_shell_fragment() {
        let plan = Plan { op: "slot", slot: "beta".into(), version: "v12$(id)".into(), services: vec!["frontend".into()] };
        assert!(!slots::validate_exec(&plan));
    }

    fn at_ago(secs: i64) -> String {
        (chrono::Utc::now() - chrono::TimeDelta::seconds(secs)).to_rfc3339()
    }

    fn on(version: &str) -> Current {
        Current { version: version.into(), by: "token".into(), at: at_ago(60), ..Current::default() }
    }

    fn tried(version: &str, status: &str, ago: i64) -> Follow {
        Follow { version: version.into(), at: at_ago(ago), status: status.into(), ..Follow::default() }
    }

    #[test]
    fn only_beta_follows_main() {
        assert_eq!(FOLLOWER, "beta");
        assert!(slots::PREVIEW.contains(&FOLLOWER));
        for other in ["main", "alpha", "charlie"] {
            assert_ne!(FOLLOWER, other);
        }
    }

    #[test]
    fn beta_takes_a_newer_tag_once_and_a_failed_one_again_only_after_the_backoff() {
        let now = chrono::Utc::now();
        let none = Follow::default();
        assert_eq!(follow_pick("v12", Some(&on("v11")), &none, now).as_deref(), Some("v12"));
        assert_eq!(follow_pick("v12", None, &none, now).as_deref(), Some("v12"), "an empty beta takes the newest tag");
        assert_eq!(follow_pick("v12", Some(&on("v12")), &none, now), None);
        assert_eq!(follow_pick("v12", Some(&on("v13")), &none, now), None, "never back to an older tag");
        assert_eq!(follow_pick("v12", Some(&on("abc1234")), &none, now).as_deref(), Some("v12"));
        assert_eq!(follow_pick("abc1234", Some(&on("v11")), &none, now), None, "only v<n> tags");
        assert_eq!(follow_pick("v12;id", Some(&on("v11")), &none, now), None);
        let failed = Current { failed: true, ..Current::default() };
        assert_eq!(follow_pick("v12", Some(&failed), &tried("v12", "error", 60), now), None, "a failed tag is not tried again soon");
        assert_eq!(follow_pick("v12", Some(&failed), &tried("v12", "timed out", 60), now), None);
        assert_eq!(follow_pick("v12", Some(&failed), &tried("v12", "started", 60), now), None, "a run cut off by a restart is not run again at once");
        assert_eq!(follow_pick("v12", Some(&failed), &tried("v12", "error", FOLLOW_BACKOFF + 1), now).as_deref(), Some("v12"), "after the long backoff it is tried once more");
        assert_eq!(follow_pick("v13", Some(&failed), &tried("v12", "error", 60), now).as_deref(), Some("v13"), "a newer tag goes at once");
        assert_eq!(follow_pick("v12", Some(&on("v10")), &tried("v12", "ok", 60), now), None, "beta moved back by hand stays until a newer tag");
        assert_eq!(follow_pick("v12", Some(&on("v10")), &tried("v13", "error", 60), now), None);
        let running = Current { pending: true, asked: "v12".into(), ..Current::default() };
        assert_eq!(follow_pick("v12", Some(&running), &tried("v12", "started", 5), now), None);
    }

    #[test]
    fn a_check_with_nothing_to_do_says_why() {
        let none = Follow::default();
        assert_eq!(follow_why("v848", Some(&on("v848")), &none), "current v848");
        assert_eq!(follow_why("v848", Some(&on("v849")), &none), "current v849");
        assert_eq!(follow_why("v848", Some(&on("v840")), &tried("v848", "ok", 60)), "held at v840 by hand");
        let failed = Current { failed: true, ..Current::default() };
        let why = follow_why("v848", Some(&failed), &Follow { version: "v848".into(), at: "2026-12-18T23:00:00+00:00".into(), status: "error".into(), ..Follow::default() });
        assert_eq!(why, "error v848, retry after 05:00 utc");
        assert_eq!(follow_why("v848", Some(&failed), &tried("v849", "error", 60)), "already tried v849");
        assert_eq!(follow_why("abc1234", None, &none), "not a v tag abc1234");
    }

    async fn recording_runner(code: Arc<std::sync::atomic::AtomicU16>, wait: Duration) -> (String, Arc<Mutex<Vec<Value>>>) {
        let seen: Arc<Mutex<Vec<Value>>> = Arc::default();
        let log = seen.clone();
        let runner = Router::new().route("/", post(move |headers: HeaderMap, Json(body): Json<Value>| {
            let log = log.clone();
            let code = code.clone();
            async move {
                assert_eq!(bearer(&headers).as_deref(), Some("runner-token-0123456789abcdef0123"));
                log.lock().unwrap().push(body);
                tokio::time::sleep(wait).await;
                let code = StatusCode::from_u16(code.load(std::sync::atomic::Ordering::SeqCst)).unwrap();
                (code, Json(json!({ "ok": code.is_success() })))
            }
        }));
        (listen(runner).await, seen)
    }

    #[tokio::test]
    async fn a_runner_replacing_itself_holds_the_next_run_until_it_says_how_it_ended() {
        let dir = test_dir("runner-swap");
        let posts = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let asks = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let (p, a) = (posts.clone(), asks.clone());
        let runner = Router::new()
            .route("/", post(move || {
                let p = p.clone();
                async move {
                    p.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                    Json(json!({ "ok": true, "runner_follows": "v906" }))
                }
            }))
            .route("/follow", get(move || {
                let a = a.clone();
                async move {
                    let n = a.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                    let action = if n < 3 { "started" } else { "ok" };
                    Json(json!({ "on": true, "status": "x", "version": "v906", "last": { "action": action, "version": "v906", "from": "v903", "at": "", "error": "" } }))
                }
            }));
        let c = follower(dir.clone(), &listen(runner).await);
        assert!(matches!(follow_main(&c, "v906").await, Followed::Deployed(_)));
        assert!(c.runner_swapping() && !c.deploys_idle(), "nothing else goes while the runner replaces itself");
        assert_eq!(asks.load(std::sync::atomic::Ordering::SeqCst), 0);
        let plan = Plan { op: "slot", slot: "alpha".into(), version: "v906".into(), services: vec![] };
        assert!(call_runner(&c, &plan, &Extra::default()).await.is_ok());
        assert!(asks.load(std::sync::atomic::Ordering::SeqCst) >= 4, "the second run waited for the runner to say ok");
        assert_eq!(posts.load(std::sync::atomic::Ordering::SeqCst), 2);
        let seen = c.runner_follow_status().await;
        assert_eq!((seen["on"].as_bool(), seen["last"]["action"].as_str()), (Some(true), Some("ok")));
        let old = follower(dir.clone(), &listen(Router::new().route("/", post(|| async { Json(json!({ "ok": true })) }))).await);
        assert_eq!(old.runner_follow_status().await["status"], "the runner is older than runner follows main");
        let _ = std::fs::remove_dir_all(&dir);
    }

    fn follower(dir: PathBuf, runner: &str) -> Arc<Ctl> {
        let c = ctl(dir, "0123456789abcdef".into(), runner.into(), "runner-token-0123456789abcdef0123".into(), None, reqwest::Client::new());
        c.set_follow(true);
        c
    }

    #[tokio::test]
    async fn a_new_tag_goes_to_beta_alone_as_auto_and_shows_in_the_audit() {
        let dir = test_dir("follow-ok");
        let before = json!({ "current": { "main": { "version": "v9", "by": "gh:billy", "at": at_ago(900) }, "alpha": { "version": "v10", "by": "token", "at": at_ago(900) }, "beta": { "version": "v10", "by": "token", "at": at_ago(900) }, "charlie": { "version": "v8", "by": "token", "at": at_ago(900) } } });
        std::fs::write(dir.join("slot-state.json"), before.to_string()).unwrap();
        let code = Arc::new(std::sync::atomic::AtomicU16::new(200));
        let (runner, seen) = recording_runner(code, Duration::ZERO).await;
        let c = follower(dir.clone(), &runner);
        assert!(matches!(follow_main(&c, "v12").await, Followed::Deployed(v) if v == "v12"));
        let sent = seen.lock().unwrap().clone();
        assert_eq!(sent.len(), 1);
        assert_eq!((sent[0]["op"].as_str(), sent[0]["slot"].as_str(), sent[0]["version"].as_str()), (Some("slot"), Some("beta"), Some("v12")));
        let state = state_of(&dir);
        assert_eq!((state["current"]["beta"]["version"].as_str(), state["current"]["beta"]["by"].as_str()), (Some("v12"), Some("auto")));
        for (slot, version) in [("main", "v9"), ("alpha", "v10"), ("charlie", "v8")] {
            assert_eq!(state["current"][slot]["version"].as_str(), Some(version), "{slot} is never touched");
        }
        let audit = std::fs::read_to_string(dir.join("slot-audit.jsonl")).unwrap();
        assert!(audit.lines().any(|l| l.contains("\"status\":\"ok\"") && l.contains("\"by\":\"auto\"") && l.contains("\"slot\":\"beta\"") && l.contains("\"version\":\"v12\"")));
        assert!(matches!(follow_main(&c, "v12").await, Followed::Idle));
        assert_eq!(seen.lock().unwrap().len(), 1, "the same tag is not deployed twice");
        let base = listen(routes(c.clone())).await;
        let view = view_of(&base).await;
        assert_eq!((view["follow"]["on"].as_bool(), view["follow"]["slot"].as_str(), view["follow"]["deploy"]["status"].as_str(), view["follow"]["failed"].as_bool()), (Some(true), Some("beta"), Some("ok"), Some(false)));
        assert_eq!(slot_view(&view, "beta")["follows_main"].as_bool(), Some(true));
        for other in ["main", "alpha", "charlie"] {
            assert_eq!(slot_view(&view, other)["follows_main"].as_bool(), Some(false));
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn a_failed_auto_deploy_is_recorded_shown_and_not_tried_again_until_a_newer_tag() {
        let dir = test_dir("follow-fail");
        std::fs::write(dir.join("slot-state.json"), json!({ "current": { "beta": { "version": "v10", "by": "token", "at": at_ago(900) } } }).to_string()).unwrap();
        let code = Arc::new(std::sync::atomic::AtomicU16::new(503));
        let (runner, seen) = recording_runner(code.clone(), Duration::ZERO).await;
        let c = follower(dir.clone(), &runner);
        assert!(matches!(follow_main(&c, "v12").await, Followed::Failed(v, e) if v == "v12" && e == "runner refused"));
        let status = c.follow_status();
        assert_eq!((status["deploy"]["version"].as_str(), status["deploy"]["status"].as_str(), status["failed"].as_bool(), status["error"].as_str()), (Some("v12"), Some("error"), Some(true), Some("runner refused")));
        let audit = std::fs::read_to_string(dir.join("slot-audit.jsonl")).unwrap();
        assert!(audit.lines().any(|l| l.contains("\"status\":\"error\"") && l.contains("\"by\":\"auto\"") && l.contains("\"version\":\"v12\"")));
        code.store(200, std::sync::atomic::Ordering::SeqCst);
        for _ in 0..3 {
            assert!(matches!(follow_main(&c, "v12").await, Followed::Idle));
        }
        assert_eq!(seen.lock().unwrap().len(), 1, "a failed tag is not redeployed in a loop");
        assert!(matches!(follow_main(&c, "v13").await, Followed::Deployed(v) if v == "v13"));
        assert_eq!(seen.lock().unwrap().len(), 2);
        assert_eq!(c.follow_status()["failed"].as_bool(), Some(false));
        let _ = std::fs::remove_dir_all(&dir);
    }

    const PULL_REFUSED: &str = "Error response from daemon: unauthorized\ncould not pull ghcr.io/zeronerodahero/nodentity-api:v1714, nothing changed";

    fn saying(root: &std::path::Path, said: &str, code: i32) {
        script_run::write_script(&root.join("scripts").join("slot-apply.sh"), &format!("#!/bin/sh\necho \"$1 $2 $3\" >> \"$(dirname \"$0\")/../ran\"\ncat >&2 <<'EOF'\n{said}\nEOF\nexit {code}\n"));
    }

    fn tries(root: &std::path::Path) -> usize {
        std::fs::read_to_string(root.join("ran")).unwrap_or_default().lines().count()
    }

    fn older(dir: &std::path::Path, secs: i64) {
        let mut state = state_of(dir);
        for (of, key) in [("follow", "at"), ("follow", "again"), ("follow", "since")] {
            if let Some(at) = state[of][key].as_str().and_then(time_of) {
                state[of][key] = json!((at - chrono::TimeDelta::seconds(secs)).to_rfc3339());
            }
        }
        std::fs::write(dir.join("slot-state.json"), state.to_string()).unwrap();
    }

    fn alerts(c: &Ctl) -> bool {
        let status = c.follow_status();
        status["failed"] == true && !status["deploy"]["retry_at"].is_string()
    }

    async fn on_v1713(name: &str, said: &str, code: i32) -> (PathBuf, PathBuf, String) {
        let (dir, root) = (test_dir(&format!("{name}-stats")), sleepy_root(&format!("{name}-runner"), "0"));
        std::fs::write(dir.join("slot-state.json"), json!({ "current": { "beta": { "version": "v1713", "by": "auto", "at": at_ago(900) } } }).to_string()).unwrap();
        saying(&root, said, code);
        let runner = listen(runner_router("runner-token-0123456789abcdef0123".into(), root.clone())).await;
        (dir, root, runner)
    }

    #[tokio::test]
    async fn a_refused_image_pull_is_tried_again_soon_and_after_a_few_tries_waits_long() {
        let (dir, root, runner) = on_v1713("pull-again", PULL_REFUSED, 1).await;
        assert!(!matches!(follow_main(&follower(dir.clone(), &runner), "v1714").await, Followed::Deployed(_)));
        for (n, wait) in [60, 120, 300, 600].into_iter().enumerate() {
            let c = follower(dir.clone(), &runner);
            assert_eq!(tries(&root), n + 1);
            let told = alerts(&c);
            older(&dir, wait - 30);
            assert!(matches!(follow_main(&c, "v1714").await, Followed::Idle), "not before {wait} seconds");
            older(&dir, 30);
            assert!(!matches!(follow_main(&c, "v1714").await, Followed::Idle), "try {} comes after {wait} seconds", n + 2);
            assert!(!told, "no alert while the next try is near");
        }
        let c = follower(dir.clone(), &runner);
        assert_eq!(tries(&root), 5);
        assert!(alerts(&c), "the last near try failed too");
        older(&dir, 5 * 3600);
        assert!(matches!(follow_main(&c, "v1714").await, Followed::Idle));
        older(&dir, 3600);
        assert!(matches!(follow_main(&c, "v1714").await, Followed::Failed(v, e) if v == "v1714" && e == "runner refused"));
        older(&dir, 5 * 3600);
        assert!(matches!(follow_main(&c, "v1714").await, Followed::Idle), "the near tries are used up for this version");
        assert_eq!(tries(&root), 6);
        for gone in [dir, root] {
            let _ = std::fs::remove_dir_all(&gone);
        }
    }

    #[tokio::test]
    async fn a_pull_that_works_the_second_time_deploys_without_an_alert() {
        let (dir, root, runner) = on_v1713("pull-repaired", PULL_REFUSED, 1).await;
        let c = follower(dir.clone(), &runner);
        assert!(matches!(follow_main(&c, "v1714").await, Followed::NotPulled(v, _) if v == "v1714"));
        let status = c.follow_status();
        assert_eq!((status["failed"].as_bool(), status["error"].as_str(), status["deploy"]["status"].as_str()), (Some(true), Some("runner refused"), Some("error")), "the page reads what it read before");
        assert!(c.follow_wanted("v1714").unwrap_err().starts_with("error v1714, retry after "));
        assert!(!alerts(&c));
        saying(&root, "up", 0);
        older(&dir, 60);
        assert!(matches!(follow_main(&c, "v1714").await, Followed::Deployed(v) if v == "v1714"));
        assert_eq!((c.slot_on("beta").as_deref(), c.follow_status()["failed"].as_bool()), (Some("v1714"), Some(false)));
        assert!(!alerts(&c));
        for gone in [dir, root] {
            let _ = std::fs::remove_dir_all(&gone);
        }
    }

    #[tokio::test]
    async fn any_other_failure_still_waits_six_hours_and_alerts() {
        let other = [
            ("container slot-beta-backend is unhealthy", 1),
            ("live migrations for v1714 not applied, nothing changed", 1),
            ("the node could not pull v1714, nothing changed", 1),
            ("could not pull ghcr.io/o/nodentity-api:v1713, nothing changed", 1),
            ("could not pull ghcr.io/o/nodentity-api:v1714", 1),
            ("x could not pull ghcr.io/o/nodentity-api:v1714, nothing changed", 1),
            (PULL_REFUSED, 255),
            ("", 1),
        ];
        for (i, (said, code)) in other.into_iter().enumerate() {
            let (dir, root, runner) = on_v1713(&format!("pull-other-{i}"), said, code).await;
            let c = follower(dir.clone(), &runner);
            assert!(matches!(follow_main(&c, "v1714").await, Followed::Failed(..)), "{said} {code}");
            assert!(alerts(&c), "{said} {code}");
            older(&dir, 5 * 3600);
            assert!(matches!(follow_main(&c, "v1714").await, Followed::Idle), "{said} {code}");
            older(&dir, 3600);
            assert!(matches!(follow_main(&c, "v1714").await, Followed::Failed(..)), "{said} {code}");
            assert_eq!(tries(&root), 2);
            for gone in [dir, root] {
                let _ = std::fs::remove_dir_all(&gone);
            }
        }
    }

    #[tokio::test]
    async fn only_a_whole_answer_about_this_version_counts_as_not_pulled() {
        for (i, (body, near)) in [
            (json!({ "error": "runner refused", "not_pulled": "v1714" }), true),
            (json!({ "error": "runner refused" }), false),
            (json!({ "error": "runner refused", "not_pulled": true }), false),
            (json!({ "error": "runner refused", "not_pulled": "v1713" }), false),
            (json!({ "error": "stopped after 20 minutes without finishing", "not_pulled": "v1714" }), false),
            (json!({ "not_pulled": "v1714" }), false),
            (json!("v1714"), false),
        ].into_iter().enumerate() {
            let dir = test_dir(&format!("pull-answer-{i}"));
            let said = body.clone();
            let runner = listen(Router::new().route("/", post(move || { let said = said.clone(); async move { (StatusCode::SERVICE_UNAVAILABLE, Json(said)) } }))).await;
            let c = follower(dir.clone(), &runner);
            assert_eq!(matches!(follow_main(&c, "v1714").await, Followed::NotPulled(..)), near, "{body}");
            assert_eq!(state_of(&dir)["follow"]["again"] != "", near, "{body}");
            assert_eq!(alerts(&c), !near, "{body}");
            let _ = std::fs::remove_dir_all(&dir);
        }
    }

    #[tokio::test]
    async fn a_pull_refused_on_the_second_roll_is_a_real_failure() {
        let dir = test_dir("pull-second-roll");
        let asked = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let n = asked.clone();
        let runner = listen(Router::new().route("/", post(move || {
            let first = n.fetch_add(1, std::sync::atomic::Ordering::SeqCst) == 0;
            async move { if first { (StatusCode::OK, Json(json!({ "ok": true }))) } else { (StatusCode::SERVICE_UNAVAILABLE, Json(json!({ "error": "runner refused", "not_pulled": "v1714" }))) } }
        }))).await;
        let c = follower(dir.clone(), &runner);
        landing(&c, 1);
        assert!(matches!(follow_main(&c, "v1714").await, Followed::Failed(_, e) if e == "beta on v897, not v1714; the second roll failed: runner refused"));
        assert_eq!(asked.load(std::sync::atomic::Ordering::SeqCst), 2);
        assert!(alerts(&c));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_near_try_gives_way_to_a_newer_version_and_to_a_person() {
        let now = chrono::Utc::now();
        let last = Follow { again: at_ago(1), pulls: 1, ..tried("v12", "error", 61) };
        let ours = Current { failed: true, by: AUTO.into(), version: "v11".into(), ..Current::default() };
        assert_eq!(follow_pick("v12", Some(&ours), &last, now).as_deref(), Some("v12"));
        assert_eq!(follow_pick("v13", Some(&ours), &Follow { again: at_ago(-600), ..last.clone() }, now).as_deref(), Some("v13"));
        for person in [on("v11"), Current { failed: true, by: "gh:x".into(), ..ours.clone() }, Current { pending: true, ..ours.clone() }, Current { timed_out: true, ..ours.clone() }] {
            assert_eq!(follow_pick("v12", Some(&person), &last, now), None);
        }
        assert_eq!(follow_pick("v12", None, &last, now), None);
        for status in ["started", "timed out", "ok"] {
            assert_eq!(follow_pick("v12", Some(&ours), &Follow { status: status.into(), ..last.clone() }, now), None, "{status}");
        }
        assert_eq!(follow_pick("v12", Some(&ours), &Follow { again: "soon".into(), ..last.clone() }, now), None);
    }

    #[tokio::test]
    async fn an_alert_waits_only_for_a_try_that_really_comes() {
        let dir = test_dir("pull-overdue");
        let c = follower(dir.clone(), "http://127.0.0.1:9");
        let state = |since: i64, beta: Value| {
            std::fs::write(dir.join("slot-state.json"), json!({ "current": { "beta": beta }, "follow": { "version": "v12", "at": at_ago(60), "status": "error", "error": REFUSED, "pulls": 1, "again": at_ago(0), "since": at_ago(since) } }).to_string()).unwrap();
            !alerts(&c)
        };
        let ours = json!({ "version": "v11", "by": "auto", "at": at_ago(60), "failed": true });
        assert!(state(60, ours.clone()) && state(24 * 60, ours.clone()));
        assert!(!state(26 * 60, ours.clone()), "the pulls fail for too long");
        assert!(!state(-3600, ours.clone()), "the clock was set back");
        assert!(!state(60, json!({ "version": "v11", "by": "gh:x", "at": at_ago(5) })), "a person put the older one on, so no near try comes");
        assert!(state(26 * 60, json!({ "version": "v12", "by": "gh:x", "at": at_ago(5) })), "a person got it there");
        let turn = c.runs.clone().lock_owned().await;
        assert!(state(26 * 60, ours), "another run holds it up");
        drop(turn);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn pulls_that_fail_for_every_new_version_alert_within_half_an_hour() {
        let dir = test_dir("pull-every-version");
        std::fs::write(dir.join("slot-state.json"), json!({ "current": { "beta": { "version": "v1713", "by": "auto", "at": at_ago(900) } } }).to_string()).unwrap();
        let ok = Arc::new(std::sync::atomic::AtomicBool::new(false));
        let answer = ok.clone();
        let runner = listen(Router::new().route("/", post(move |Json(wire): Json<Value>| {
            let ok = answer.load(std::sync::atomic::Ordering::SeqCst);
            async move { if ok { (StatusCode::OK, Json(json!({ "ok": true }))) } else { (StatusCode::SERVICE_UNAVAILABLE, Json(json!({ "error": "runner refused", "not_pulled": wire["version"] }))) } }
        }))).await;
        let mut first = None;
        for minute in 0..60 {
            let c = follower(dir.clone(), &runner);
            follow_main(&c, &format!("v{}", 1714 + minute / 4)).await;
            if alerts(&c) {
                first = first.or(Some(minute));
            }
            older(&dir, 60);
        }
        assert_eq!(first, Some(25));
        let c = follower(dir.clone(), &runner);
        ok.store(true, std::sync::atomic::Ordering::SeqCst);
        assert!(matches!(follow_main(&c, "v1800").await, Followed::Deployed(_)));
        ok.store(false, std::sync::atomic::Ordering::SeqCst);
        assert!(matches!(follow_main(&c, "v1801").await, Followed::NotPulled(..)));
        assert!(!alerts(&c), "a version that landed starts the count anew");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn a_landing_by_hand_ends_the_count_of_refused_pulls() {
        let (dir, root, runner) = on_v1713("pull-by-hand", PULL_REFUSED, 1).await;
        let c = follower(dir.clone(), &runner);
        let by_hand = |version: &str| {
            let plan = Plan { op: "slot", slot: "beta".into(), version: version.into(), services: vec!["frontend".into(), "backend".into()] };
            let (c, mark) = (c.clone(), c.mark_now());
            async move {
                let turn = c.runs.clone().lock_owned().await;
                run_and_save(c, turn, plan, "gh:x".into(), "1.2.3.4".into(), false, mark, Extra::default()).await.is_ok()
            }
        };
        assert!(matches!(follow_main(&c, "v1714").await, Followed::NotPulled(..)));
        saying(&root, "up", 0);
        assert!(by_hand("v1714").await);
        saying(&root, "unhealthy", 1);
        assert!(!by_hand("v1712").await);
        older(&dir, 3 * 3600);
        saying(&root, &PULL_REFUSED.replace("v1714", "v1715"), 1);
        assert!(matches!(follow_main(&c, "v1715").await, Followed::NotPulled(..)));
        assert!(!alerts(&c));
        for gone in [dir, root] {
            let _ = std::fs::remove_dir_all(&gone);
        }
    }

    #[tokio::test]
    async fn a_near_try_that_cannot_be_written_down_is_not_sent() {
        let (dir, root, runner) = on_v1713("pull-unwritten", PULL_REFUSED, 1).await;
        let c = follower(dir.clone(), &runner);
        assert!(matches!(follow_main(&c, "v1714").await, Followed::NotPulled(..)));
        older(&dir, 60);
        std::fs::create_dir(dir.join("slot-state.json.tmp")).unwrap();
        for _ in 0..3 {
            assert!(matches!(follow_main(&c, "v1714").await, Followed::Idle));
        }
        assert_eq!(tries(&root), 1);
        std::fs::remove_dir(dir.join("slot-state.json.tmp")).unwrap();
        assert!(matches!(follow_main(&c, "v1714").await, Followed::NotPulled(..)));
        for gone in [dir, root] {
            let _ = std::fs::remove_dir_all(&gone);
        }
    }

    #[tokio::test]
    async fn a_near_try_that_changes_nothing_does_not_hide_beta_for_longer() {
        let (dir, root, runner) = on_v1713("pull-replacing", PULL_REFUSED, 1).await;
        let c = follower(dir.clone(), &runner);
        follow_main(&c, "v1714").await;
        assert!(c.beta_replacing(chrono::Utc::now(), 120), "the first try counts as before");
        let long_ago = chrono::Utc::now() - chrono::TimeDelta::seconds(300);
        c.marks.lock().unwrap().replacing = Some((long_ago, Some(long_ago)));
        older(&dir, 60);
        assert!(matches!(follow_main(&c, "v1714").await, Followed::NotPulled(..)));
        assert!(!c.beta_replacing(chrono::Utc::now(), 120) && c.running().is_none());
        saying(&root, "up", 0);
        older(&dir, 120);
        assert!(matches!(follow_main(&c, "v1714").await, Followed::Deployed(_)));
        assert!(c.beta_replacing(chrono::Utc::now(), 120), "one that did change beta counts");
        for gone in [dir, root] {
            let _ = std::fs::remove_dir_all(&gone);
        }
    }

    #[tokio::test]
    async fn a_promote_never_carries_the_pull_answer() {
        let root = sleepy_root("pull-promote", "0");
        saying(&root, PULL_REFUSED, 1);
        let base = listen(runner_router("runner-token-0123456789abcdef0123".into(), root.clone())).await;
        for (op, slot, want) in [("promote", "main", json!({ "error": "runner refused" })), ("slot", "beta", json!({ "error": "runner refused", "not_pulled": "v1714" }))] {
            let services = if op == "slot" { json!(["frontend", "backend"]) } else { json!(["api"]) };
            let (status, body) = post_json(&base, "/", Some("runner-token-0123456789abcdef0123"), json!({ "op": op, "slot": slot, "version": "v1714", "services": services })).await;
            assert_eq!((status, body), (StatusCode::SERVICE_UNAVAILABLE, want));
        }
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn the_pull_words_are_the_ones_slot_up_says_before_it_touches_anything() {
        let script = include_str!("../../scripts/slot-up.sh");
        let words = [format!("echo \"{NOT_PULLED}$ref{UNCHANGED}\" >&2\n    exit 1"), format!("echo \"{NOT_PULLED}${{p#*=}}{UNCHANGED}\" >&2\n    exit 1")];
        let last = words.iter().map(|w| script.find(w.as_str()).unwrap_or_else(|| panic!("{w}"))).max().unwrap();
        for change in ["migrate-additive;", ": > \"$envfile\"", "docker compose -p"] {
            assert!(script.find(change).unwrap() > last, "{change}");
        }
        assert_eq!(script.matches(NOT_PULLED).count(), 2);
    }

    #[tokio::test]
    async fn a_busy_runner_or_a_run_in_flight_means_try_later_never_queue() {
        let dir = test_dir("follow-busy");
        let code = Arc::new(std::sync::atomic::AtomicU16::new(423));
        let (runner, seen) = recording_runner(code.clone(), Duration::ZERO).await;
        let c = follower(dir.clone(), &runner);
        assert!(matches!(follow_main(&c, "v12").await, Followed::Busy));
        assert_eq!(c.follow_status()["deploy"]["version"].as_str(), Some(""), "a busy answer leaves nothing to back off from");
        let held = c.runs.clone().lock_owned().await;
        assert!(matches!(follow_main(&c, "v12").await, Followed::Busy));
        assert_eq!(seen.lock().unwrap().len(), 1, "a deploy in flight is not waited on");
        drop(held);
        code.store(200, std::sync::atomic::Ordering::SeqCst);
        assert!(matches!(follow_main(&c, "v12").await, Followed::Deployed(_)));
        let _ = std::fs::remove_dir_all(&dir);
    }

    fn landing(c: &Arc<Ctl>, wrong_for: usize) -> Arc<std::sync::atomic::AtomicUsize> {
        let asked = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let n = asked.clone();
        c.set_landed(Arc::new(move |slot: String, version: String| {
            let k = n.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
            Box::pin(async move { if k < wrong_for { Err(format!("{slot} on v897, not {version}")) } else { Ok(()) } })
        }));
        asked
    }

    #[tokio::test]
    async fn beta_left_on_the_old_build_is_rolled_once_more_then_the_deploy_fails() {
        for (wrong_for, runs, ok) in [(0, 1, true), (1, 2, true), (2, 2, false)] {
            let dir = test_dir(&format!("follow-landed-{wrong_for}"));
            std::fs::write(dir.join("slot-state.json"), json!({ "current": { "beta": { "version": "v10", "by": "token", "at": at_ago(900) } } }).to_string()).unwrap();
            let (runner, seen) = recording_runner(Arc::new(std::sync::atomic::AtomicU16::new(200)), Duration::ZERO).await;
            let c = follower(dir.clone(), &runner);
            let asked = landing(&c, wrong_for);
            let got = follow_main(&c, "v12").await;
            assert_eq!(seen.lock().unwrap().len(), runs);
            assert_eq!(asked.load(std::sync::atomic::Ordering::SeqCst), runs);
            if ok {
                assert!(matches!(got, Followed::Deployed(v) if v == "v12"));
            } else {
                assert!(matches!(&got, Followed::Failed(v, e) if v == "v12" && e == "beta on v897, not v12, after a second roll"));
                let status = c.follow_status();
                assert_eq!((status["failed"].as_bool(), status["error"].as_str()), (Some(true), Some("beta on v897, not v12, after a second roll")));
            }
            let _ = std::fs::remove_dir_all(&dir);
        }
    }

    #[tokio::test]
    async fn a_promote_by_hand_that_leaves_the_node_behind_fails_live_follows_beta() {
        let dir = test_dir("promote-landed");
        std::fs::write(dir.join("slot-state.json"), json!({ "current": { "main": { "version": "v897", "by": "auto", "at": at_ago(900) } } }).to_string()).unwrap();
        let (runner, seen) = recording_runner(Arc::new(std::sync::atomic::AtomicU16::new(200)), Duration::ZERO).await;
        let c = follower(dir.clone(), &runner);
        landing(&c, 2);
        let plan = Plan { op: "promote", slot: "main".into(), version: "v900".into(), services: vec!["api".into(), "chat".into()] };
        let turn = c.runs.clone().lock_owned().await;
        let got = run_and_save(c.clone(), turn, plan, "gh:billy".into(), "1.2.3.4".into(), false, c.mark_now(), Extra::default()).await;
        assert!(got.is_err());
        assert_eq!(seen.lock().unwrap().len(), 2);
        let live = c.live_status();
        assert_eq!((live["failed"].as_bool(), live["last"]["action"].as_str(), live["last"]["version"].as_str(), live["last"]["from"].as_str()), (Some(true), Some("failed"), Some("v900"), Some("v897")));
        assert_eq!(live["error"].as_str(), Some("main on v897, not v900, after a second roll"));
        assert_eq!(state_of(&dir)["current"]["main"]["version"].as_str(), Some("v897"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn switched_off_it_deploys_nothing() {
        let dir = test_dir("follow-off");
        let code = Arc::new(std::sync::atomic::AtomicU16::new(200));
        let (runner, seen) = recording_runner(code, Duration::ZERO).await;
        let c = follower(dir.clone(), &runner);
        c.set_follow(false);
        assert!(matches!(follow_main(&c, "v12").await, Followed::Idle));
        assert!(seen.lock().unwrap().is_empty());
        assert_eq!(c.follow_status()["on"].as_bool(), Some(false));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn live_never_takes_voice_and_takes_admin_and_blog_only_when_they_changed() {
        let mut flags = slots::merge_flags(&std::collections::BTreeMap::new());
        for name in ["voice", "admin-web", "admin-api", "blog"] {
            flags.get_mut(name).unwrap().promote = true;
        }
        let plain = live_services(&flags, false, false);
        assert!(plain.contains(&"api".to_owned()) && plain.contains(&"frontend".to_owned()));
        for never in ["voice", "admin-web", "admin-api", "blog"] {
            assert!(!plain.iter().any(|s| s == never), "{never} without a change");
        }
        let admin = live_services(&flags, true, false);
        assert!(admin.contains(&"admin-web".to_owned()) && admin.contains(&"admin-api".to_owned()) && !admin.contains(&"blog".to_owned()));
        let both = live_services(&flags, true, true);
        assert!(both.contains(&"blog".to_owned()) && !both.contains(&"voice".to_owned()));
        assert!(slots::validate_exec(&Plan { op: "promote", slot: "main".into(), version: "v900".into(), services: both }));
    }

    #[tokio::test]
    async fn an_auto_promote_sends_the_live_version_and_who_and_never_voice() {
        let dir = test_dir("live-run");
        std::fs::write(dir.join("slot-state.json"), json!({ "flags": { "voice": { "ai": true, "promote": true } } }).to_string()).unwrap();
        let code = Arc::new(std::sync::atomic::AtomicU16::new(200));
        let (runner, seen) = recording_runner(code.clone(), Duration::ZERO).await;
        let c = follower(dir.clone(), &runner);
        assert!(matches!(run_live(&c, "v902", "v901", true, false, false).await, Promoted::Done));
        let sent = seen.lock().unwrap().clone();
        assert_eq!((sent[0]["op"].as_str(), sent[0]["slot"].as_str(), sent[0]["version"].as_str(), sent[0]["from"].as_str(), sent[0]["by"].as_str()), (Some("promote"), Some("main"), Some("v902"), Some("v901"), Some("auto")));
        assert_eq!(sent[0].get("rollback"), None);
        let services: Vec<&str> = sent[0]["services"].as_array().unwrap().iter().filter_map(Value::as_str).collect();
        assert!(services.contains(&"admin-web") && !services.contains(&"blog") && !services.contains(&"voice"), "{services:?}");
        let state = state_of(&dir);
        assert_eq!((state["current"]["main"]["version"].as_str(), state["current"]["main"]["by"].as_str()), (Some("v902"), Some("auto")));
        assert!(matches!(run_live(&c, "v901", "v902", true, false, true).await, Promoted::Done));
        assert_eq!(seen.lock().unwrap()[1]["rollback"].as_bool(), Some(true));
        code.store(423, std::sync::atomic::Ordering::SeqCst);
        assert!(matches!(run_live(&c, "v903", "v901", false, false, false).await, Promoted::Busy));
        let held = c.runs.clone().lock_owned().await;
        assert!(matches!(run_live(&c, "v903", "v901", false, false, false).await, Promoted::Busy), "a beta deploy in flight means wait, never queue");
        drop(held);
        assert_eq!(seen.lock().unwrap().len(), 3);
        code.store(503, std::sync::atomic::Ordering::SeqCst);
        assert!(matches!(run_live(&c, "v903", "v901", false, false, false).await, Promoted::Failed(e) if e == "runner refused"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn the_runner_hands_the_script_the_live_version_and_a_held_lock_is_busy() {
        let root = test_dir("live-runner");
        std::fs::create_dir_all(root.join("scripts")).unwrap();
        let script = root.join("scripts").join("slot-apply.sh");
        script_run::write_script(&script, "#!/bin/sh\necho \"$1 $2 $3 from=$SLOT_FROM rollback=$SLOT_ROLLBACK by=$SLOP_DEPLOYER\" >> \"$(dirname \"$0\")/../ran\"\n[ -e \"$(dirname \"$0\")/../locked\" ] && exit 75\nexit 0\n");
        let base = listen(runner_router("runner-token-0123456789abcdef0123".into(), root.clone())).await;
        let send = |body: Value| {
            let base = base.clone();
            async move { http().post(&base).bearer_auth("runner-token-0123456789abcdef0123").json(&body).send().await.unwrap().status().as_u16() }
        };
        assert_eq!(send(json!({ "op": "promote", "slot": "main", "version": "v902", "services": ["api"], "from": "v901", "by": "auto" })).await, 200);
        assert_eq!(send(json!({ "op": "promote", "slot": "main", "version": "v901", "services": ["api"], "from": "v902", "rollback": true, "by": "auto" })).await, 200);
        assert_eq!(send(json!({ "op": "promote", "slot": "main", "version": "v903", "services": ["api"], "from": "v1;rm -rf /", "rollback": true, "by": "someone" })).await, 200);
        std::fs::write(root.join("locked"), "").unwrap();
        assert_eq!(send(json!({ "op": "promote", "slot": "main", "version": "v904", "services": ["api"] })).await, 423);
        let ran = std::fs::read_to_string(root.join("ran")).unwrap();
        let lines: Vec<&str> = ran.lines().collect();
        assert_eq!(lines[0], "promote main v902 from=v901 rollback= by=auto");
        assert_eq!(lines[1], "promote main v901 from=v902 rollback=1 by=auto");
        assert!(lines[2].starts_with("promote main v903 from= rollback= by="), "a bad from is dropped and so is the rollback: {}", lines[2]);
        assert!(!lines[2].contains("someone"));
        let _ = std::fs::remove_dir_all(&root);
    }

    fn git(dir: &std::path::Path, args: &[&str]) -> String {
        let out = std::process::Command::new("git").args(["-c", "user.email=t@example.com", "-c", "user.name=t", "-c", "init.defaultBranch=main"]).args(args).current_dir(dir).output().unwrap();
        assert!(out.status.success(), "git {args:?}: {}", String::from_utf8_lossy(&out.stderr));
        String::from_utf8_lossy(&out.stdout).trim().to_owned()
    }

    fn tag_with_script(work: &std::path::Path, tag: &str) {
        let script = work.join("scripts").join("slot-apply.sh");
        script_run::write_script(&script, &format!("#!/bin/sh\necho \"{tag} $3 lock=$DEPLOY_LOCK_HELD\" >> \"$(dirname \"$0\")/../ran\"\n"));
        git(work, &["add", "-A"]);
        git(work, &["commit", "-q", "-m", tag]);
        git(work, &["tag", tag]);
        git(work, &["push", "-q", "origin", "main", tag]);
    }

    #[tokio::test]
    async fn the_runner_checks_out_the_tag_it_deploys_before_any_script() {
        let base_dir = test_dir("checkout-runner");
        let origin = base_dir.join("origin.git");
        let work = base_dir.join("work");
        let root = base_dir.join("edge");
        std::fs::create_dir_all(&origin).unwrap();
        std::fs::create_dir_all(work.join("scripts")).unwrap();
        git(&origin, &["init", "-q", "--bare"]);
        git(&work, &["init", "-q"]);
        git(&work, &["remote", "add", "origin", origin.to_str().unwrap()]);
        tag_with_script(&work, "v901");
        git(&base_dir, &["clone", "-q", origin.to_str().unwrap(), root.to_str().unwrap()]);
        tag_with_script(&work, "v902");
        std::fs::write(work.join("main-only"), "x").unwrap();
        git(&work, &["add", "-A"]);
        git(&work, &["commit", "-q", "-m", "after v902"]);
        git(&work, &["push", "-q", "origin", "main"]);
        let base = listen(runner_router("runner-token-0123456789abcdef0123".into(), root.clone())).await;
        let send = |body: Value| {
            let base = base.clone();
            async move {
                let res = http().post(&base).bearer_auth("runner-token-0123456789abcdef0123").json(&body).send().await.unwrap();
                let code = res.status().as_u16();
                (code, res.json::<Value>().await.unwrap_or(Value::Null)["error"].as_str().unwrap_or_default().to_owned())
            }
        };
        assert_eq!(send(json!({ "op": "promote", "slot": "main", "version": "v902", "services": ["api"], "from": "v901" })).await.0, 200);
        assert_eq!(git(&root, &["rev-parse", "HEAD"]), git(&work, &["rev-parse", "v902^{commit}"]), "the tag, not main");
        assert_eq!(send(json!({ "op": "promote", "slot": "main", "version": "v901", "services": ["api"], "from": "v902", "rollback": true })).await.0, 200);
        assert_eq!(git(&root, &["rev-parse", "HEAD"]), git(&work, &["rev-parse", "v901^{commit}"]), "a rollback checks out the older tag");
        assert_eq!(send(json!({ "op": "slot", "slot": "beta", "version": "v902", "services": ["api"] })).await.0, 200);
        std::fs::write(root.join("scripts").join("slot-apply.sh"), "#!/bin/sh\necho edited >> \"$(dirname \"$0\")/../ran\"\n").unwrap();
        let (code, error) = send(json!({ "op": "promote", "slot": "main", "version": "v901", "services": ["api"] })).await;
        assert_eq!((code, error.as_str()), (503, "the edge checkout has local changes, nothing ran"));
        assert_eq!(git(&root, &["rev-parse", "HEAD"]), git(&work, &["rev-parse", "v902^{commit}"]), "a dirty checkout stays where it is");
        git(&root, &["checkout", "-q", "--", "."]);
        let (code, error) = send(json!({ "op": "promote", "slot": "main", "version": "v999", "services": ["api"] })).await;
        assert_eq!((code, error.as_str()), (503, "v999 is not in origin, nothing ran"));
        let held = deploy_lock(&root).unwrap().expect("the test takes the lock");
        assert_eq!(send(json!({ "op": "slot", "slot": "beta", "version": "v901", "services": ["api"] })).await.0, 423);
        drop(held);
        let ran = std::fs::read_to_string(root.join("ran")).unwrap();
        assert_eq!(ran, "v902 v902 lock=1\nv901 v901 lock=1\nv902 v902 lock=1\n");
        let _ = std::fs::remove_dir_all(&base_dir);
    }

    #[tokio::test]
    async fn the_live_status_says_what_happened_and_the_view_carries_it() {
        let dir = test_dir("live-view");
        let c = follower(dir.clone(), "http://127.0.0.1:9");
        c.set_live_on(true);
        c.record_live_check("held v902 (api/migrations/0004-x.sql: alter table a drop column) until someone promotes it", "v902", "v901");
        c.write_live(Live { action: "held".into(), version: "v902".into(), from: "v901".into(), held_version: "v902".into(), held_reason: "0004-x.sql not additive".into(), ..Live::default() });
        c.audit_live("hold", "v902", "held", "api/migrations/0004-x.sql: alter table a drop column");
        let s = c.live_status();
        assert_eq!((s["on"].as_bool(), s["version"].as_str(), s["from"].as_str(), s["held_reason"].as_str(), s["failed"].as_bool()), (Some(true), Some("v902"), Some("v901"), Some("0004-x.sql not additive"), Some(false)));
        let base = listen(routes(c.clone())).await;
        let view = view_of(&base).await;
        assert_eq!(view["live"]["held_version"].as_str(), Some("v902"));
        assert_eq!(slot_view(&view, "main")["follows_beta"].as_bool(), Some(true));
        assert_eq!(slot_view(&view, "beta")["follows_beta"].as_bool(), Some(false));
        let audit = std::fs::read_to_string(dir.join("slot-audit.jsonl")).unwrap();
        assert!(audit.lines().any(|l| l.contains("\"op\":\"hold\"") && l.contains("\"by\":\"auto\"") && l.contains("\"version\":\"v902\"")));
        c.write_live(Live { action: "rolled back".into(), version: "v902".into(), from: "v901".into(), error: "live health says v901".into(), ..Live::default() });
        let s = c.live_status();
        assert_eq!((s["failed"].as_bool(), s["error"].as_str(), s["last"]["action"].as_str()), (Some(true), Some("live health says v901"), Some("rolled back")));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
