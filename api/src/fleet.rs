use std::collections::{BTreeMap, BTreeSet};
use std::env;
use std::net::SocketAddr;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use axum::body::Bytes;
use axum::extract::{ConnectInfo, State};
use axum::http::{HeaderMap, Method, StatusCode, Uri};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::sync::atomic::{AtomicBool, Ordering};
use tokio::sync::Mutex;

use crate::fleet_sign::{self, Nonces, Signed};

const STATE_FILE: &str = "fleet.json";
const CHECK_EVERY: Duration = Duration::from_secs(2);
const SYNC_EVERY: Duration = Duration::from_secs(5);
const PROBE_TIMEOUT: Duration = Duration::from_millis(1500);
pub(crate) const CTL_TIMEOUT: Duration = Duration::from_secs(45);
pub(crate) const CTL_STOP_TIMEOUT: Duration = Duration::from_secs(75);
const CADDY_TIMEOUT: Duration = Duration::from_secs(5);
const SERVERS: &str = "/config/apps/http/servers";
pub(crate) const DOWN_AFTER: u32 = 3;
pub(crate) const UP_AFTER: u32 = 2;
const MAX_BODY: usize = 16 * 1024;
pub(crate) const REREGISTER_EVERY: Duration = Duration::from_secs(60);
pub(crate) const LEASE_SECS: i64 = 180;
const EVENTS_KEPT: usize = 200;
const ROLL_STALE_SECS: i64 = 600;
const TAKE_BACK_WITHIN: Duration = Duration::from_secs(20);
const DONE_WITHIN: Duration = Duration::from_secs(15);
const STORAGE_ASKS: usize = 3;
pub(crate) const HUB_MACHINE: &str = "hub";
const ROLL_PHASES: &[&str] = &["restarting", "removing", "done", "rolled-back"];

#[derive(Clone, Copy, Debug)]
pub(crate) struct Svc {
    pub(crate) name: &'static str,
    pub(crate) port: u16,
    pub(crate) health: &'static str,
    pub(crate) local: &'static [&'static str],
    pub(crate) trusted: bool,
    pub(crate) realtime: bool,
}

pub(crate) const SERVICES: &[Svc] = &[
    Svc { name: "api", port: 4000, health: "/api/health", local: &["api:4000"], trusted: true, realtime: false },
    Svc { name: "chat", port: 4100, health: "/health", local: &["chat:4100"], trusted: true, realtime: true },
    Svc { name: "events", port: 4101, health: "/health", local: &["events:4100"], trusted: true, realtime: true },
    Svc { name: "agent", port: 4300, health: "/health", local: &[], trusted: false, realtime: false },
];

pub(crate) fn svc(name: &str) -> Option<Svc> {
    SERVICES.iter().copied().find(|s| s.name == name)
}

pub(crate) const MAX_REPLICAS: u8 = 8;
const DIAL_TIMEOUT_NS: u64 = 1_000_000_000;
const REQUEST_BUFFERS: u64 = 1;

pub(crate) fn replicable(service: &str) -> bool {
    matches!(service, "api" | "chat" | "events")
}

pub(crate) fn port_of(service: &str, i: u8) -> Option<u16> {
    let s = svc(service)?;
    let block = match service {
        "api" => 4010,
        "chat" => 4020,
        "events" => 4030,
        _ => return (i == 1).then_some(s.port),
    };
    match i {
        1 => Some(s.port),
        2..=MAX_REPLICAS => Some(block + i as u16),
        _ => None,
    }
}

pub(crate) fn check_key(service: &str, i: u8) -> String {
    if i == 1 {
        service.to_owned()
    } else {
        format!("{service}-{i}")
    }
}

fn hub_host_port(s: &Svc) -> (&'static str, u16) {
    s.local.first().and_then(|l| l.rsplit_once(':')).map(|(h, p)| (h, p.parse().unwrap_or(s.port))).unwrap_or((s.name, s.port))
}

pub(crate) fn hub_dial(s: &Svc, i: u8) -> String {
    let (host, port) = hub_host_port(s);
    if i == 1 {
        format!("{host}:{port}")
    } else {
        format!("{host}-{i}:{port}")
    }
}

pub(crate) fn hub_probe_url(s: &Svc, i: u8, hosts: &BTreeMap<String, String>) -> String {
    let (host, port) = hub_host_port(s);
    let name = if i == 1 { host.to_owned() } else { format!("{host}-{i}") };
    let host = hosts.get(&name).cloned().unwrap_or(name);
    format!("http://{host}:{port}{}", s.health)
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Node {
    pub(crate) name: String,
    pub(crate) ip: String,
    pub(crate) trusted: bool,
    pub(crate) priority: u16,
}

pub(crate) const NODE_PRIORITY: u16 = 200;
pub(crate) const HUB_PRIORITY: u16 = 100;
pub(crate) const MAX_PRIORITY: u16 = 999;
pub(crate) const HUB_UPSTREAM: &str = "@hub";

fn priority(field: Option<&&str>) -> u16 {
    field.and_then(|p| p.trim().parse().ok()).filter(|p| (1..=MAX_PRIORITY).contains(p) && *p != HUB_PRIORITY).unwrap_or(NODE_PRIORITY)
}

pub(crate) fn parse_registry(text: &str) -> Vec<Node> {
    text.lines()
        .filter_map(|l| {
            let f: Vec<&str> = l.split('\t').collect();
            (f.len() >= 4 && !f[0].is_empty()).then(|| Node { name: f[0].to_owned(), ip: f[1].to_owned(), trusted: f[3] == "yes", priority: priority(f.get(6)) })
        })
        .collect()
}

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Debug, Default)]
#[serde(rename_all = "kebab-case")]
pub(crate) enum NodeState {
    #[default]
    Unknown,
    Online,
    OfflineExpected,
    Unreachable,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(default)]
pub(crate) struct Check {
    pub(crate) healthy: bool,
    pub(crate) fails: u32,
    pub(crate) passes: u32,
    pub(crate) last_ok: Option<i64>,
    pub(crate) since: Option<i64>,
    pub(crate) build: Option<String>,
}

pub(crate) struct Probe {
    pub(crate) ok: bool,
    pub(crate) build: Option<String>,
    pub(crate) why: Option<String>,
    pub(crate) storage: Option<bool>,
}

pub(crate) fn read_probe(status: u16, body: &str) -> Probe {
    let v: Option<Value> = serde_json::from_str(body).ok();
    let field = |k: &str| v.as_ref().and_then(|v| v.get(k));
    let not_false = |k: &str| field(k).and_then(Value::as_bool) != Some(false);
    let build = field("build").and_then(Value::as_str).filter(|b| !b.is_empty() && b.len() <= 64).map(str::to_owned);
    let good = (200..300).contains(&status);
    let ok = good && field("ok").and_then(Value::as_bool) == Some(true) && not_false("pages");
    let why = (!ok).then(|| if good { "not ok".to_owned() } else { format!("status {status}") });
    let storage = field("s3").and_then(Value::as_bool).filter(|_| good);
    Probe { ok, build, why, storage }
}

fn no_answer(e: &reqwest::Error) -> Probe {
    let why = if e.is_timeout() {
        "timeout"
    } else if e.is_connect() {
        "couldn't connect"
    } else {
        "broken answer"
    };
    Probe { ok: false, build: None, why: Some(why.to_owned()), storage: None }
}

fn not_run_here() -> Probe {
    Probe { ok: false, build: None, why: Some("not run here".to_owned()), storage: None }
}

pub(crate) fn stale_builds(info: &NodeInfo, hub_build: &str) -> BTreeMap<String, String> {
    if hub_build.is_empty() || hub_build == "dev" {
        return BTreeMap::new();
    }
    std::iter::once(("agent", &info.agent))
        .chain(info.checks.iter().map(|(k, c)| (k.as_str(), c)))
        .filter_map(|(k, c)| c.build.as_deref().filter(|b| *b != hub_build).map(|b| (k.to_owned(), b.to_owned())))
        .collect()
}

impl Check {
    pub(crate) fn observe(&mut self, ok: bool, now: i64) -> bool {
        let was = self.healthy;
        if ok {
            self.passes += 1;
            self.fails = 0;
            self.last_ok = Some(now);
            if !self.healthy && self.passes >= UP_AFTER {
                self.healthy = true;
            }
        } else {
            self.fails += 1;
            self.passes = 0;
            if self.healthy && self.fails >= DOWN_AFTER {
                self.healthy = false;
            }
        }
        if was != self.healthy {
            self.since = Some(now);
        }
        was != self.healthy
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub(crate) struct NodeInfo {
    pub(crate) services: BTreeSet<String>,
    pub(crate) checks: BTreeMap<String, Check>,
    pub(crate) off: bool,
    pub(crate) agent: Check,
    pub(crate) replicas: BTreeMap<String, u8>,
}

impl NodeInfo {
    pub(crate) fn replicas_of(&self, service: &str) -> u8 {
        if !replicable(service) {
            return 1;
        }
        self.replicas.get(service).copied().filter(|n| (1..=MAX_REPLICAS).contains(n)).unwrap_or(1)
    }

    pub(crate) fn check_keys(&self) -> BTreeSet<String> {
        self.services.iter().filter(|s| s.as_str() != "agent").flat_map(|s| (1..=self.replicas_of(s)).map(move |i| check_key(s, i))).collect()
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub(crate) struct DrainLease {
    pub(crate) machine: String,
    pub(crate) service: String,
    pub(crate) i: u8,
    pub(crate) roll: String,
    pub(crate) since: i64,
    pub(crate) until: i64,
    #[serde(flatten)]
    pub(crate) before: StorageBefore,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(default)]
pub(crate) struct StorageBefore {
    pub(crate) had_storage: Option<bool>,
    pub(crate) only_storage: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(default)]
pub(crate) struct Roll {
    pub(crate) id: String,
    pub(crate) machine: String,
    pub(crate) service: String,
    pub(crate) from: Option<String>,
    pub(crate) to: Option<String>,
    pub(crate) n: u8,
    pub(crate) k: u8,
    pub(crate) phase: String,
    pub(crate) instance: u8,
    pub(crate) started: i64,
    pub(crate) updated: i64,
    pub(crate) error: Option<String>,
}

impl Roll {
    pub(crate) fn active(&self, now: i64) -> bool {
        now - self.updated < ROLL_STALE_SECS && (matches!(self.phase.as_str(), "restarting" | "removing") || (self.phase == "done" && self.k < self.n))
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(default)]
pub(crate) struct RollEvent {
    pub(crate) at: i64,
    pub(crate) machine: String,
    pub(crate) service: String,
    pub(crate) i: u8,
    pub(crate) k: u8,
    pub(crate) n: u8,
    pub(crate) phase: String,
    pub(crate) build: Option<String>,
}

pub(crate) fn drain_key(machine: &str, service: &str, i: u8) -> String {
    format!("{machine}/{}", check_key(service, i))
}

#[derive(Serialize, Deserialize, Default)]
#[serde(default)]
pub(crate) struct Fleet {
    pub(crate) nodes: BTreeMap<String, NodeInfo>,
    pub(crate) hub: BTreeMap<String, Check>,
    pub(crate) drains: BTreeMap<String, DrainLease>,
    pub(crate) rolls: BTreeMap<String, Roll>,
    pub(crate) events: std::collections::VecDeque<RollEvent>,
    pub(crate) lost: bool,
    #[serde(skip)]
    pub(crate) hub_replicas: BTreeMap<String, u8>,
}

impl Fleet {
    pub(crate) fn state(&self, name: &str) -> NodeState {
        match self.nodes.get(name) {
            None => NodeState::Unknown,
            Some(n) if n.off => NodeState::OfflineExpected,
            Some(n) if n.agent.healthy => NodeState::Online,
            Some(n) if n.agent.last_ok.is_none() && n.agent.fails < DOWN_AFTER => NodeState::Unknown,
            Some(_) => NodeState::Unreachable,
        }
    }

    pub(crate) fn hub_replicas_of(&self, service: &str) -> u8 {
        if !replicable(service) {
            return 1;
        }
        self.hub_replicas.get(service).copied().filter(|n| (1..=MAX_REPLICAS).contains(n)).unwrap_or(1)
    }

    pub(crate) fn set_hub_replicas(&mut self, service: &str, n: u8) {
        self.hub_replicas.insert(service.to_owned(), n);
        let keep = self.hub_keys();
        self.hub.retain(|k, _| keep.contains(k));
        self.drains.retain(|_, d| d.machine != HUB_MACHINE || keep.contains(&check_key(&d.service, d.i)));
    }

    pub(crate) fn hub_keys(&self) -> BTreeSet<String> {
        SERVICES.iter().filter(|s| !s.local.is_empty()).flat_map(|s| (1..=self.hub_replicas_of(s.name)).map(move |i| check_key(s.name, i))).collect()
    }

    pub(crate) fn hub_healthy(&self, service: &str, i: u8) -> bool {
        match self.hub.get(&check_key(service, i)) {
            Some(c) => c.healthy,
            None => i == 1,
        }
    }

    pub(crate) fn draining(&self, machine: &str, service: &str, i: u8) -> bool {
        self.drains.contains_key(&drain_key(machine, service, i))
    }

    pub(crate) fn healthy_instances(&self, registry: &[Node], scale_realtime: bool, service: &str) -> Vec<String> {
        let Some(s) = svc(service) else { return Vec::new() };
        let mut out = Vec::new();
        if !(s.realtime && !scale_realtime) {
            for node in registry {
                let Some(info) = self.nodes.get(&node.name) else { continue };
                if info.off || !info.services.contains(s.name) || (s.trusted && !node.trusted) {
                    continue;
                }
                for i in 1..=info.replicas_of(s.name) {
                    if info.checks.get(&check_key(s.name, i)).is_some_and(|c| c.healthy) && !self.draining(&node.name, s.name, i) {
                        out.push(drain_key(&node.name, s.name, i));
                    }
                }
            }
        }
        for i in 1..=self.hub_replicas_of(s.name) {
            if self.hub_healthy(s.name, i) && !self.draining(HUB_MACHINE, s.name, i) {
                out.push(drain_key(HUB_MACHINE, s.name, i));
            }
        }
        out
    }

    pub(crate) fn registered(&self, machine: &str, service: &str, i: u8) -> bool {
        if !replicable(service) || i == 0 {
            return false;
        }
        if machine == HUB_MACHINE {
            return i <= self.hub_replicas_of(service);
        }
        self.nodes.get(machine).is_some_and(|n| !n.off && n.services.contains(service) && i <= n.replicas_of(service))
    }

    pub(crate) fn may_drain(&self, registry: &[Node], scale_realtime: bool, machine: &str, service: &str, i: u8) -> Result<bool, String> {
        if !self.registered(machine, service, i) {
            return Err(format!("{} isn't registered on {machine}", check_key(service, i)));
        }
        let key = drain_key(machine, service, i);
        if self.drains.contains_key(&key) {
            return Ok(false);
        }
        if let Some(other) = self.drains.values().find(|d| d.service == service) {
            return Err(format!("{} on {} is already draining: one drain per service", check_key(&other.service, other.i), other.machine));
        }
        if !self.healthy_instances(registry, scale_realtime, service).iter().any(|k| *k != key) {
            return Err(format!("draining {} on {machine} would leave no healthy {service}", check_key(service, i)));
        }
        Ok(true)
    }

    pub(crate) fn expire(&mut self, now: i64) -> Vec<DrainLease> {
        let gone: Vec<String> = self.drains.iter().filter(|(_, d)| d.until <= now).map(|(k, _)| k.clone()).collect();
        gone.into_iter().filter_map(|k| self.drains.remove(&k)).collect()
    }

    pub(crate) fn note(&mut self, ev: RollEvent) {
        log::info!("roll {} {} {}/{} {} (instance {}){}", ev.machine, ev.service, ev.k, ev.n, ev.phase, ev.i, ev.build.as_deref().map(|b| format!(" {b}")).unwrap_or_default());
        self.events.push_back(ev);
        while self.events.len() > EVENTS_KEPT {
            self.events.pop_front();
        }
    }

    pub(crate) fn upstreams(&self, registry: &[Node], scale_realtime: bool) -> BTreeMap<&'static str, Vec<String>> {
        let mut out: BTreeMap<&'static str, Vec<String>> = BTreeMap::new();
        for s in SERVICES.iter().filter(|s| !s.local.is_empty()) {
            let spread = !(s.realtime && !scale_realtime);
            let mut tiers: BTreeMap<u16, Vec<String>> = BTreeMap::new();
            for node in registry.iter().filter(|_| spread) {
                let Some(info) = self.nodes.get(&node.name) else { continue };
                if info.off || !info.services.contains(s.name) || (s.trusted && !node.trusted) {
                    continue;
                }
                for i in 1..=info.replicas_of(s.name) {
                    let Some(port) = port_of(s.name, i) else { continue };
                    if info.checks.get(&check_key(s.name, i)).is_some_and(|c| c.healthy) && !self.draining(&node.name, s.name, i) {
                        tiers.entry(node.priority).or_default().push(format!("{}:{port}", node.ip));
                    }
                }
            }
            for i in (1..=self.hub_replicas_of(s.name)).filter(|i| self.hub_healthy(s.name, *i) && !self.draining(HUB_MACHINE, s.name, *i)) {
                tiers.entry(HUB_PRIORITY).or_default().push(if i == 1 { HUB_UPSTREAM.to_owned() } else { hub_dial(s, i) });
            }
            match tiers.into_values().next() {
                Some(best) if best != [HUB_UPSTREAM] => {
                    out.insert(s.name, best);
                }
                _ => {}
            }
        }
        out
    }
}

pub(crate) fn allowed(node: &Node, services: &[String]) -> Result<BTreeSet<String>, String> {
    let mut out = BTreeSet::new();
    for name in services {
        let s = svc(name).ok_or_else(|| format!("fleet doesn't route '{name}'"))?;
        if s.trusted && !node.trusted {
            return Err(format!("{name} only runs on trusted nodes"));
        }
        out.insert(s.name.to_owned());
    }
    Ok(out)
}

pub(crate) struct Config {
    pub(crate) dir: PathBuf,
    data: PathBuf,
    port: u16,
    caddy: Option<String>,
    scale_realtime: bool,
    hub_replicas: BTreeMap<String, u8>,
    hub_has_services: bool,
    hub_probe_hosts: BTreeMap<String, String>,
    check_source: bool,
    ops_token: Option<String>,
    pub(crate) targets_token: Option<String>,
    pub(crate) pages: PathBuf,
    pub(crate) ctl_port: u16,
    pub(crate) build: String,
    pub(crate) maint_flag: Option<PathBuf>,
}

#[derive(Clone)]
pub(crate) struct App {
    pub(crate) cfg: Arc<Config>,
    pub(crate) fleet: Arc<Mutex<Fleet>>,
    nonces: Arc<Nonces>,
    pub(crate) http: reqwest::Client,
    pub(crate) ctl_http: reqwest::Client,
    kick: Arc<tokio::sync::Notify>,
    pub(crate) gate: Arc<crate::fleet_gate::Gate>,
    pub(crate) db: Option<sqlx::PgPool>,
    pub(crate) admins: Vec<String>,
    ready: Arc<AtomicBool>,
    saving: Arc<AtomicBool>,
    save_lock: Arc<Mutex<()>>,
    caddy_failing: Arc<std::sync::Mutex<Option<CaddyFailing>>>,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
struct CaddyFailing {
    since: i64,
    why: String,
}

fn now() -> i64 {
    chrono::Utc::now().timestamp()
}

static REGISTRY_FAILING: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

pub(crate) fn registry(dir: &Path) -> Result<Vec<Node>, Response> {
    let path = dir.join("registry.tsv");
    match std::fs::read_to_string(&path) {
        Ok(t) => {
            if REGISTRY_FAILING.swap(false, std::sync::atomic::Ordering::Relaxed) {
                log::info!("fleet: {} reads again", path.display());
            }
            Ok(parse_registry(&t))
        }
        Err(e) => {
            if !REGISTRY_FAILING.swap(true, std::sync::atomic::Ordering::Relaxed) {
                log::error!("fleet: can't read {}: {e}. answering 503 and keeping routes as they are", path.display());
            }
            Err(refuse(StatusCode::SERVICE_UNAVAILABLE, "the registry can't be read right now"))
        }
    }
}

pub(crate) fn node_name_ok(name: &str) -> bool {
    (1..=31).contains(&name.len()) && name.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-') && !name.starts_with('-')
}

pub(crate) fn node_file(dir: &Path, name: &str, file: &str) -> Option<String> {
    if !name.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-') || name.is_empty() {
        return None;
    }
    std::fs::read_to_string(dir.join("nodes").join(name).join(file)).ok().map(|s| s.trim().to_owned()).filter(|s| !s.is_empty())
}

pub(crate) fn load(data: &Path) -> Fleet {
    let path = data.join(STATE_FILE);
    let bytes = match std::fs::read(&path) {
        Ok(b) => b,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            log::warn!("fleet: no {} yet, so no node is registered until each one sends its registration again (within {}s)", path.display(), REREGISTER_EVERY.as_secs());
            return Fleet { lost: true, ..Default::default() };
        }
        Err(e) => {
            log::error!("fleet: can't read {}: {e}. starting with no registrations; nodes send theirs again within {}s", path.display(), REREGISTER_EVERY.as_secs());
            return Fleet { lost: true, ..Default::default() };
        }
    };
    match serde_json::from_slice::<Fleet>(&bytes) {
        Ok(f) => {
            log::info!("fleet: {} node(s) back from {}", f.nodes.len(), path.display());
            f
        }
        Err(e) => {
            let bad = data.join(format!("{STATE_FILE}.bad"));
            let kept = match std::fs::write(&bad, &bytes) {
                Ok(()) => format!("kept it as {}", bad.display()),
                Err(w) => format!("couldn't keep a copy ({w})"),
            };
            log::error!("fleet: {} doesn't parse ({e}). {kept}. starting with no registrations; nodes send theirs again within {}s", path.display(), REREGISTER_EVERY.as_secs());
            Fleet { lost: true, ..Default::default() }
        }
    }
}

pub(crate) fn write_state(data: &Path, body: &[u8]) -> std::io::Result<()> {
    use std::io::Write;
    let tmp = data.join(format!("{STATE_FILE}.tmp"));
    let mut f = std::fs::File::create(&tmp)?;
    f.write_all(body)?;
    f.sync_all()?;
    drop(f);
    std::fs::rename(&tmp, data.join(STATE_FILE))
}

async fn save(app: &App) {
    let _held = app.save_lock.lock().await;
    let body = {
        let f = app.fleet.lock().await;
        serde_json::to_vec_pretty(&*f).unwrap_or_default()
    };
    let data = app.cfg.data.clone();
    let res = tokio::task::spawn_blocking(move || write_state(&data, &body)).await.unwrap_or_else(|e| Err(std::io::Error::other(e.to_string())));
    let path = app.cfg.data.join(STATE_FILE);
    match res {
        Ok(()) => {
            if !app.saving.swap(true, Ordering::Relaxed) {
                log::info!("fleet: {} is written again", path.display());
            }
        }
        Err(e) => {
            if app.saving.swap(false, Ordering::Relaxed) {
                log::error!("fleet: can't write {}: {e}. registrations and drains won't survive a fleet restart until this is fixed", path.display());
            }
        }
    }
}

fn refuse(status: StatusCode, msg: &str) -> Response {
    (status, Json(json!({ "error": msg }))).into_response()
}

async fn signed_node(app: &App, method: &Method, uri: &Uri, headers: &HeaderMap, peer: SocketAddr, body: &[u8]) -> Result<Node, Response> {
    let Some((name, ts, nonce, sig)) = fleet_sign::from_headers(headers) else {
        return Err(refuse(StatusCode::UNAUTHORIZED, "unsigned"));
    };
    let reg = registry(&app.cfg.dir)?;
    let node = reg.into_iter().find(|n| n.name == name).ok_or_else(|| refuse(StatusCode::UNAUTHORIZED, "unknown node"))?;
    if app.cfg.check_source && peer.ip().to_string() != node.ip {
        return Err(refuse(StatusCode::FORBIDDEN, "wrong source address for that node"));
    }
    let secret = node_file(&app.cfg.dir, &node.name, "secret").ok_or_else(|| refuse(StatusCode::UNAUTHORIZED, "no secret for that node"))?;
    let path = uri.path_and_query().map(|p| p.as_str()).unwrap_or("/");
    fleet_sign::verify(secret.as_bytes(), &node.name, method.as_str(), path, Signed { ts: &ts, nonce: &nonce, sig: &sig }, body, now(), &app.nonces)
        .map_err(|r| refuse(StatusCode::UNAUTHORIZED, r.text()))?;
    Ok(node)
}

#[derive(Deserialize)]
struct Services {
    #[serde(default)]
    services: Vec<String>,
    #[serde(default)]
    replicas: Option<BTreeMap<String, u64>>,
}

pub(crate) fn replicas_allowed(services: &BTreeSet<String>, asked: Option<&BTreeMap<String, u64>>) -> Result<BTreeMap<String, u8>, String> {
    let mut out = BTreeMap::new();
    for (name, n) in asked.into_iter().flatten() {
        if !replicable(name) {
            return Err(format!("{name} runs one instance per machine"));
        }
        if !services.contains(name) {
            return Err(format!("replicas for {name}, which this registration doesn't name"));
        }
        if !(1..=MAX_REPLICAS as u64).contains(n) {
            return Err(format!("{name}: 1 to {MAX_REPLICAS} instances"));
        }
        out.insert(name.clone(), *n as u8);
    }
    for s in services.iter().filter(|s| replicable(s)) {
        out.entry(s.clone()).or_insert(1);
    }
    Ok(out)
}

async fn register(State(app): State<App>, ConnectInfo(peer): ConnectInfo<SocketAddr>, method: Method, uri: Uri, headers: HeaderMap, body: Bytes) -> Response {
    let node = match signed_node(&app, &method, &uri, &headers, peer, &body).await {
        Ok(n) => n,
        Err(r) => return r,
    };
    let Ok(req) = serde_json::from_slice::<Services>(&body) else { return refuse(StatusCode::BAD_REQUEST, "bad json") };
    let services = match allowed(&node, &req.services) {
        Ok(s) => s,
        Err(e) => return refuse(StatusCode::FORBIDDEN, &e),
    };
    let replicas = match replicas_allowed(&services, req.replicas.as_ref()) {
        Ok(r) => r,
        Err(e) => return refuse(StatusCode::BAD_REQUEST, &e),
    };
    let changed = {
        let mut f = app.fleet.lock().await;
        let info = f.nodes.entry(node.name.clone()).or_default();
        let changed = info.off || info.services != services || info.replicas != replicas;
        info.off = false;
        info.services = services.clone();
        info.replicas = replicas.clone();
        let keep = info.check_keys();
        info.checks.retain(|k, _| keep.contains(k));
        let name = node.name.clone();
        f.drains.retain(|_, d| d.machine != name || keep.contains(&check_key(&d.service, d.i)));
        changed
    };
    if changed {
        save(&app).await;
        app.kick.notify_one();
        log::info!("{} registered {:?} {:?}", node.name, services, replicas);
    }
    Json(json!({ "ok": true, "services": services, "replicas": replicas })).into_response()
}

async fn hello(State(app): State<App>, ConnectInfo(peer): ConnectInfo<SocketAddr>, method: Method, uri: Uri, headers: HeaderMap, body: Bytes) -> Response {
    let node = match signed_node(&app, &method, &uri, &headers, peer, &body).await {
        Ok(n) => n,
        Err(r) => return r,
    };
    let f = app.fleet.lock().await;
    let info = f.nodes.get(&node.name);
    let services = info.map(|i| i.services.clone()).unwrap_or_default();
    let replicas = info.map(|i| i.replicas.clone()).unwrap_or_default();
    Json(json!({ "ok": true, "services": services, "replicas": replicas, "off": info.is_some_and(|i| i.off), "every_secs": REREGISTER_EVERY.as_secs() })).into_response()
}

async fn deregister(State(app): State<App>, ConnectInfo(peer): ConnectInfo<SocketAddr>, method: Method, uri: Uri, headers: HeaderMap, body: Bytes) -> Response {
    let node = match signed_node(&app, &method, &uri, &headers, peer, &body).await {
        Ok(n) => n,
        Err(r) => return r,
    };
    let Ok(req) = serde_json::from_slice::<Services>(&body) else { return refuse(StatusCode::BAD_REQUEST, "bad json") };
    let left = {
        let mut f = app.fleet.lock().await;
        let info = f.nodes.entry(node.name.clone()).or_default();
        for s in &req.services {
            info.services.remove(s);
            info.replicas.remove(s);
        }
        let keep = info.check_keys();
        info.checks.retain(|k, _| keep.contains(k));
        let left = info.services.clone();
        let name = node.name.clone();
        f.drains.retain(|_, d| d.machine != name || keep.contains(&check_key(&d.service, d.i)));
        left
    };
    save(&app).await;
    sync_caddy(&app).await;
    log::info!("{} deregistered {:?}", node.name, req.services);
    Json(json!({ "ok": true, "services": left })).into_response()
}

async fn off(State(app): State<App>, ConnectInfo(peer): ConnectInfo<SocketAddr>, method: Method, uri: Uri, headers: HeaderMap, body: Bytes) -> Response {
    let node = match signed_node(&app, &method, &uri, &headers, peer, &body).await {
        Ok(n) => n,
        Err(r) => return r,
    };
    {
        let mut f = app.fleet.lock().await;
        let info = f.nodes.entry(node.name.clone()).or_default();
        info.off = true;
        info.services.clear();
        info.checks.clear();
        let name = node.name.clone();
        f.drains.retain(|_, d| d.machine != name);
    }
    save(&app).await;
    sync_caddy(&app).await;
    Json(json!({ "ok": true, "state": "offline-expected" })).into_response()
}

pub(crate) fn hub_authorized(app: &App, headers: &HeaderMap) -> bool {
    bearer_is(app.cfg.ops_token.as_deref(), headers)
}

pub(crate) fn targets_authorized(app: &App, headers: &HeaderMap) -> bool {
    match (app.cfg.targets_token.as_deref(), app.cfg.ops_token.as_deref()) {
        (Some(t), Some(o)) if t == o => false,
        (t, _) => bearer_is(t, headers),
    }
}

fn bearer_is(want: Option<&str>, headers: &HeaderMap) -> bool {
    let Some(want) = want else { return false };
    let got = headers.get("authorization").and_then(|v| v.to_str().ok()).and_then(|v| v.strip_prefix("Bearer ")).unwrap_or("");
    crate::fleet_sign::hex(&sha2_digest(got)) == crate::fleet_sign::hex(&sha2_digest(want))
}

fn sha2_digest(s: &str) -> [u8; 32] {
    use sha2::Digest;
    sha2::Sha256::digest(s.as_bytes()).into()
}

async fn routes_view(State(app): State<App>, headers: HeaderMap) -> Response {
    if !hub_authorized(&app, &headers) {
        return refuse(StatusCode::UNAUTHORIZED, "needs the hub's OPS_TOKEN");
    }
    let reg = match registry(&app.cfg.dir) {
        Ok(r) => r,
        Err(r) => return r,
    };
    let f = app.fleet.lock().await;
    let nodes: Vec<Value> = reg
        .iter()
        .map(|n| {
            let info = f.nodes.get(&n.name).cloned().unwrap_or_default();
            let stale = stale_builds(&info, &app.cfg.build);
            json!({ "name": n.name, "ip": n.ip, "trusted": n.trusted, "priority": n.priority, "behind_hub": n.priority > HUB_PRIORITY, "state": f.state(&n.name), "services": info.services, "replicas": info.replicas, "checks": info.checks, "agent_build": info.agent.build, "stale": !stale.is_empty(), "stale_builds": stale })
        })
        .collect();
    let hub = json!({ "priority": HUB_PRIORITY, "replicas": f.hub_replicas, "checks": f.hub });
    Json(json!({ "build": app.cfg.build, "nodes": nodes, "hub": hub, "ready": app.ready.load(Ordering::Relaxed), "saving": app.saving.load(Ordering::Relaxed), "upstreams": f.upstreams(&reg, app.cfg.scale_realtime) })).into_response()
}

async fn probe(http: &reqwest::Client, url: &str, token: Option<&str>) -> Probe {
    let mut req = http.get(url);
    if let Some(t) = token {
        req = req.bearer_auth(t);
    }
    match req.send().await {
        Ok(r) => {
            let status = r.status().as_u16();
            match r.text().await {
                Err(e) if (200..300).contains(&status) => no_answer(&e),
                body => read_probe(status, &body.unwrap_or_default()),
            }
        }
        Err(e) => no_answer(&e),
    }
}

async fn check_once(app: &App) -> bool {
    let Ok(reg) = registry(&app.cfg.dir) else { return false };
    let names: BTreeSet<String> = reg.iter().map(|n| n.name.clone()).collect();
    let jobs: Vec<(Option<String>, String, String, Option<String>)> = {
        let mut f = app.fleet.lock().await;
        f.nodes.retain(|k, _| names.contains(k));
        let mut jobs = Vec::new();
        for n in &reg {
            let info = f.nodes.entry(n.name.clone()).or_default();
            jobs.push((Some(n.name.clone()), "@agent".to_owned(), format!("http://{}:4300/health", n.ip), node_file(&app.cfg.dir, &n.name, "ops_token")));
            if info.off {
                continue;
            }
            for s in info.services.iter().filter_map(|s| svc(s)).filter(|s| s.name != "agent") {
                for i in 1..=info.replicas_of(s.name) {
                    let Some(port) = port_of(s.name, i) else { continue };
                    jobs.push((Some(n.name.clone()), check_key(s.name, i), format!("http://{}:{port}{}", n.ip, s.health), None));
                }
            }
        }
        let keys = f.hub_keys();
        f.hub.retain(|k, _| keys.contains(k));
        for s in SERVICES.iter().filter(|s| !s.local.is_empty()) {
            for i in 1..=f.hub_replicas_of(s.name) {
                f.hub.entry(check_key(s.name, i)).or_insert_with(|| Check { healthy: i == 1, ..Default::default() });
                jobs.push((None, check_key(s.name, i), hub_probe_url(s, i, &app.cfg.hub_probe_hosts), None));
            }
        }
        jobs
    };
    let mut set = tokio::task::JoinSet::new();
    for (node, what, url, token) in jobs {
        let http = app.http.clone();
        let runs_here = node.is_some() || app.cfg.hub_has_services;
        set.spawn(async move {
            let p = if runs_here { probe(&http, &url, token.as_deref()).await } else { not_run_here() };
            (node, what, p)
        });
    }
    let mut changed = false;
    let t = now();
    while let Some(Ok((node, what, p))) = set.join_next().await {
        let ok = p.ok;
        let mut f = app.fleet.lock().await;
        let check = match node.as_deref() {
            None => match f.hub.get_mut(&what) {
                Some(c) => c,
                None => continue,
            },
            Some(name) => {
                let Some(info) = f.nodes.get_mut(name) else { continue };
                if what == "@agent" {
                    &mut info.agent
                } else if info.off || !info.check_keys().contains(&what) {
                    continue;
                } else {
                    info.checks.entry(what.clone()).or_default()
                }
            }
        };
        let node = node.unwrap_or_else(|| "hub".to_owned());
        if p.build.is_some() && p.build != check.build {
            check.build = p.build;
            changed = true;
        }
        let flipped = check.observe(ok, t);
        if flipped {
            changed = true;
            match p.why {
                Some(why) => log::info!("{node} {what} down: {why}"),
                None => log::info!("{node} {what} up"),
            }
        }
    }
    {
        let mut f = app.fleet.lock().await;
        for d in f.expire(t) {
            let roll = f.rolls.entry(format!("{}/{}", d.machine, d.service)).or_default();
            roll.phase = "lease-expired".into();
            roll.updated = t;
            roll.error = Some(format!("the drain of {} passed its {LEASE_SECS}s lease", check_key(&d.service, d.i)));
            let ev = RollEvent { at: t, machine: d.machine.clone(), service: d.service.clone(), i: d.i, k: roll.k, n: roll.n, phase: "lease-expired".into(), build: None };
            f.note(ev);
            changed = true;
        }
    }
    if changed {
        save(app).await;
        app.kick.notify_one();
    }
    true
}

#[derive(Deserialize)]
pub(crate) struct RollReq {
    #[serde(default)]
    roll: String,
    service: String,
    i: u8,
    #[serde(default)]
    k: u8,
    #[serde(default)]
    n: u8,
    phase: String,
    #[serde(default)]
    from: Option<String>,
    #[serde(default)]
    to: Option<String>,
}

pub(crate) fn roll_problem(r: &RollReq) -> Option<String> {
    let word = |w: &str, max: usize| !w.is_empty() && w.len() <= max && w.bytes().all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b));
    if !replicable(&r.service) {
        return Some(format!("fleet doesn't roll '{}'", r.service));
    }
    if !(1..=MAX_REPLICAS).contains(&r.i) {
        return Some(format!("instance 1 to {MAX_REPLICAS}"));
    }
    if !ROLL_PHASES.contains(&r.phase.as_str()) {
        return Some(format!("phase is one of {}", ROLL_PHASES.join(", ")));
    }
    if !r.roll.is_empty() && !word(&r.roll, 64) {
        return Some("bad roll id".into());
    }
    if r.from.as_deref().is_some_and(|b| !word(b, 64)) || r.to.as_deref().is_some_and(|b| !word(b, 64)) {
        return Some("bad build".into());
    }
    None
}

pub(crate) fn count_problem(r: &RollReq) -> Option<String> {
    (r.n > MAX_REPLICAS || r.k > r.n).then(|| "k of n, n at most 8".into())
}

pub(crate) fn roll_refusal(f: &Fleet, machine: &str, r: &RollReq) -> Option<(StatusCode, String)> {
    if let Some(why) = roll_problem(r) {
        return Some((StatusCode::BAD_REQUEST, why));
    }
    if !f.registered(machine, &r.service, r.i) {
        return Some((StatusCode::CONFLICT, format!("{} isn't registered on {machine}", check_key(&r.service, r.i))));
    }
    count_problem(r).map(|why| (StatusCode::BAD_REQUEST, why))
}

pub(crate) fn passed_twice(results: &[bool]) -> bool {
    results.windows(2).any(|w| w[0] && w[1])
}

struct Ready {
    healthy: bool,
    build: Option<String>,
    storage: bool,
}

async fn instance_ready(app: &App, url: &str, others: &[String], before: &StorageBefore) -> Ready {
    let deadline = tokio::time::Instant::now() + DONE_WITHIN;
    let mut seen = Vec::new();
    let mut build = None;
    let mut storage = false;
    loop {
        let p = probe(&app.http, url, None).await;
        if p.build.is_some() {
            build = p.build;
        }
        seen.push(p.ok);
        let had_none = before.had_storage == Some(false);
        storage = storage || (p.ok && (p.storage != Some(false) || had_none || (!before.only_storage && !any_has_storage(app, others).await)));
        let healthy = passed_twice(&seen);
        if (healthy && storage) || tokio::time::Instant::now() >= deadline {
            return Ready { healthy, build, storage };
        }
        tokio::time::sleep(Duration::from_secs(1)).await;
    }
}

async fn any_has_storage(app: &App, urls: &[String]) -> bool {
    let asks = urls.iter().map(|url| probe(&app.http, url, None));
    futures_util::future::join_all(asks).await.iter().any(|p| p.storage == Some(true))
}

fn other_instances(f: &Fleet, reg: &[Node], cfg: &Config, s: &Svc, url: &str) -> Vec<String> {
    let hub = (1..=f.hub_replicas_of(s.name)).filter(|_| cfg.hub_has_services).map(|i| hub_probe_url(s, i, &cfg.hub_probe_hosts));
    let nodes = reg.iter().filter(|n| n.trusted).flat_map(|n| {
        let info = f.nodes.get(&n.name).filter(|i| !i.off && i.services.contains(s.name));
        let count = info.map_or(0, |i| i.replicas_of(s.name));
        (1..=count).filter_map(|i| port_of(s.name, i)).map(|port| format!("http://{}:{port}{}", n.ip, s.health))
    });
    hub.chain(nodes).filter(|u| u != url).collect()
}

async fn storage_before(app: &App, url: &str, others: &[String]) -> StorageBefore {
    let (mut own, mut rest) = (Vec::new(), Vec::new());
    for ask in 0..STORAGE_ASKS {
        if ask > 0 {
            tokio::time::sleep(Duration::from_secs(1)).await;
        }
        let asks = others.iter().map(|url| probe(&app.http, url, None));
        let (mine, theirs) = tokio::join!(probe(&app.http, url, None), futures_util::future::join_all(asks));
        own.push(mine.storage);
        rest.extend(theirs.iter().map(|p| p.storage));
        if own.contains(&Some(true)) && (others.is_empty() || rest.contains(&Some(true))) {
            break;
        }
    }
    let had = own.contains(&Some(true));
    let had_none = !had && own.iter().filter(|s| **s == Some(false)).count() > 1;
    StorageBefore { had_storage: (had || had_none).then_some(had), only_storage: had && rest.contains(&Some(false)) && !rest.contains(&Some(true)) }
}

async fn roll_step(app: &App, machine: &str, ip: Option<&str>, r: RollReq) -> Response {
    let refusal = roll_refusal(&*app.fleet.lock().await, machine, &r);
    if let Some((status, why)) = refusal {
        return refuse(status, &why);
    }
    let reg = match registry(&app.cfg.dir) {
        Ok(r) => r,
        Err(r) => return r,
    };
    let Some(s) = svc(&r.service) else { return refuse(StatusCode::BAD_REQUEST, "unknown service") };
    let key = format!("{machine}/{}", r.service);
    let url = match ip {
        Some(ip) => match port_of(s.name, r.i) {
            Some(port) => format!("http://{ip}:{port}{}", s.health),
            None => return refuse(StatusCode::BAD_REQUEST, "no port for that instance"),
        },
        None => hub_probe_url(&s, r.i, &app.cfg.hub_probe_hosts),
    };
    let to_ask = if r.phase == "restarting" && s.name == "api" {
        let f = app.fleet.lock().await;
        let fresh = !f.lost && f.may_drain(&reg, app.cfg.scale_realtime, machine, &r.service, r.i) == Ok(true);
        fresh.then(|| other_instances(&f, &reg, &app.cfg, &s, &url))
    } else {
        None
    };
    let before = match to_ask {
        Some(others) => storage_before(app, &url, &others).await,
        None => StorageBefore::default(),
    };
    let t = now();
    if matches!(r.phase.as_str(), "restarting" | "removing") {
        let mut f = app.fleet.lock().await;
        if f.lost {
            return (StatusCode::CONFLICT, Json(json!({ "ok": false, "error": "fleet lost its state and is still checking what runs" }))).into_response();
        }
        let fresh = match f.may_drain(&reg, app.cfg.scale_realtime, machine, &r.service, r.i) {
            Ok(fresh) => fresh,
            Err(why) => {
                drop(f);
                return (StatusCode::CONFLICT, Json(json!({ "ok": false, "error": why }))).into_response();
            }
        };
        if fresh {
            f.drains.insert(drain_key(machine, &r.service, r.i), DrainLease { machine: machine.to_owned(), service: r.service.clone(), i: r.i, roll: r.roll.clone(), since: t, until: t + LEASE_SECS, before });
        }
        let roll = f.rolls.entry(key).or_default();
        if roll.id != r.roll || roll.machine.is_empty() {
            *roll = Roll { id: r.roll.clone(), machine: machine.to_owned(), service: r.service.clone(), started: t, ..Default::default() };
        }
        roll.from = r.from.clone().or(roll.from.take());
        roll.to = r.to.clone().or(roll.to.take());
        roll.n = r.n.max(1);
        roll.k = r.k;
        roll.phase = r.phase.clone();
        roll.instance = r.i;
        roll.updated = t;
        roll.error = None;
        let ev = RollEvent { at: t, machine: machine.to_owned(), service: r.service.clone(), i: r.i, k: r.k, n: r.n, phase: r.phase.clone(), build: r.from.clone() };
        if fresh {
            f.note(ev);
        }
        drop(f);
        save(app).await;
        sync_caddy(app).await;
        return Json(json!({ "ok": true, "draining": true, "lease_secs": LEASE_SECS })).into_response();
    }
    let registered = app.fleet.lock().await.registered(machine, &r.service, r.i);
    if !registered {
        return (StatusCode::CONFLICT, Json(json!({ "ok": false, "error": format!("{} isn't registered on {machine}", check_key(&r.service, r.i)) }))).into_response();
    }
    let (others, before) = if r.phase == "done" {
        let f = app.fleet.lock().await;
        let before = f.drains.get(&drain_key(machine, &r.service, r.i)).map(|d| d.before.clone()).unwrap_or_default();
        (other_instances(&f, &reg, &app.cfg, &s, &url), before)
    } else {
        Default::default()
    };
    let Ready { healthy, build, storage } = instance_ready(app, &url, &others, &before).await;
    let mut f = app.fleet.lock().await;
    let roll = f.rolls.entry(key).or_default();
    if roll.machine.is_empty() {
        *roll = Roll { id: r.roll.clone(), machine: machine.to_owned(), service: r.service.clone(), started: t, ..Default::default() };
    }
    roll.updated = now();
    roll.instance = r.i;
    roll.n = r.n.max(roll.n).max(1);
    if !healthy {
        roll.error = Some(format!("{} wasn't healthy twice in {}s", check_key(&r.service, r.i), DONE_WITHIN.as_secs()));
        drop(f);
        save(app).await;
        return (StatusCode::CONFLICT, Json(json!({ "ok": false, "healthy": false, "error": format!("not healthy within {}s: the drain stays until done or its lease", DONE_WITHIN.as_secs()) }))).into_response();
    }
    if !storage {
        let name = check_key(&r.service, r.i);
        let why = if before.only_storage { format!("{name} was the only {} with storage and came back without it", r.service) } else { format!("{name} has no storage while another {} has it", r.service) };
        roll.error = Some(why.clone());
        drop(f);
        save(app).await;
        return (StatusCode::CONFLICT, Json(json!({ "ok": false, "healthy": true, "error": why }))).into_response();
    }
    roll.k = r.k;
    roll.phase = r.phase.clone();
    roll.error = (r.phase == "rolled-back").then(|| format!("{} went back to the image it ran before", check_key(&r.service, r.i)));
    f.drains.remove(&drain_key(machine, &r.service, r.i));
    let ck = check_key(&r.service, r.i);
    let at = now();
    let check = if machine == HUB_MACHINE { Some(f.hub.entry(ck).or_default()) } else { f.nodes.get_mut(machine).map(|n| n.checks.entry(ck).or_default()) };
    if let Some(c) = check {
        if !c.healthy {
            c.since = Some(at);
        }
        c.healthy = true;
        c.fails = 0;
        c.passes = c.passes.max(UP_AFTER);
        c.last_ok = Some(at);
        if build.is_some() {
            c.build = build.clone();
        }
    }
    let ev = RollEvent { at, machine: machine.to_owned(), service: r.service.clone(), i: r.i, k: r.k, n: r.n, phase: r.phase.clone(), build: build.clone().or(r.to.clone()) };
    f.note(ev);
    drop(f);
    save(app).await;
    sync_caddy(app).await;
    Json(json!({ "ok": true, "healthy": true, "build": build })).into_response()
}

async fn node_roll(State(app): State<App>, ConnectInfo(peer): ConnectInfo<SocketAddr>, method: Method, uri: Uri, headers: HeaderMap, body: Bytes) -> Response {
    let node = match signed_node(&app, &method, &uri, &headers, peer, &body).await {
        Ok(n) => n,
        Err(r) => return r,
    };
    if !node.trusted {
        return refuse(StatusCode::FORBIDDEN, "only trusted nodes run what fleet rolls");
    }
    let Ok(r) = serde_json::from_slice::<RollReq>(&body) else { return refuse(StatusCode::BAD_REQUEST, "bad json") };
    roll_step(&app, &node.name, Some(&node.ip), r).await
}

async fn hub_roll(State(app): State<App>, headers: HeaderMap, body: Bytes) -> Response {
    if !hub_authorized(&app, &headers) {
        return refuse(StatusCode::UNAUTHORIZED, "needs the hub's OPS_TOKEN");
    }
    let Ok(r) = serde_json::from_slice::<RollReq>(&body) else { return refuse(StatusCode::BAD_REQUEST, "bad json") };
    roll_step(&app, HUB_MACHINE, None, r).await
}

async fn hub_kick(State(app): State<App>, headers: HeaderMap) -> Response {
    if !hub_authorized(&app, &headers) {
        return refuse(StatusCode::UNAUTHORIZED, "needs the hub's OPS_TOKEN");
    }
    sync_caddy(&app).await;
    Json(json!({ "ok": true, "ready": app.ready.load(Ordering::Relaxed) })).into_response()
}

#[derive(Deserialize)]
struct HubReplicas {
    service: String,
    n: u8,
}

async fn hub_replicas_set(State(app): State<App>, headers: HeaderMap, body: Bytes) -> Response {
    if !hub_authorized(&app, &headers) {
        return refuse(StatusCode::UNAUTHORIZED, "needs the hub's OPS_TOKEN");
    }
    let Ok(r) = serde_json::from_slice::<HubReplicas>(&body) else { return refuse(StatusCode::BAD_REQUEST, "bad json") };
    if !replicable(&r.service) || !(1..=MAX_REPLICAS).contains(&r.n) {
        return refuse(StatusCode::BAD_REQUEST, &format!("api, chat or events, 1 to {MAX_REPLICAS} instances"));
    }
    let replicas = {
        let mut f = app.fleet.lock().await;
        f.set_hub_replicas(&r.service, r.n);
        f.hub_replicas.clone()
    };
    log::info!("hub instances: {} {}", r.service, r.n);
    save(&app).await;
    sync_caddy(&app).await;
    Json(json!({ "ok": true, "replicas": replicas })).into_response()
}

async fn rolls_view(State(app): State<App>, headers: HeaderMap) -> Response {
    if !targets_authorized(&app, &headers) && !hub_authorized(&app, &headers) {
        return refuse(StatusCode::UNAUTHORIZED, "needs the monitor's TARGETS_TOKEN or the hub's OPS_TOKEN");
    }
    let t = now();
    let f = app.fleet.lock().await;
    let active: Vec<&Roll> = f.rolls.values().filter(|r| r.active(t)).collect();
    let recent: Vec<&RollEvent> = f.events.iter().rev().collect();
    let draining: Vec<&DrainLease> = f.drains.values().collect();
    Json(json!({ "active": active, "recent": recent, "draining": draining })).into_response()
}

pub(crate) fn dials(v: &Value, out: &mut BTreeSet<String>) {
    match v {
        Value::Object(map) => {
            if map.get("handler").and_then(Value::as_str) == Some("reverse_proxy") {
                let ups = map.get("upstreams").and_then(Value::as_array);
                out.extend(ups.into_iter().flatten().filter_map(|u| u.get("dial").and_then(Value::as_str)).map(str::to_owned));
            }
            map.iter().filter(|(k, _)| k.as_str() != "errors").for_each(|(_, child)| dials(child, out));
        }
        Value::Array(items) => items.iter().for_each(|child| dials(child, out)),
        _ => {}
    }
}

pub(crate) fn take_back(f: &mut Fleet, registry: &[Node], servers: &Value) -> Vec<String> {
    let mut routed = BTreeSet::new();
    dials(servers, &mut routed);
    let mut back = Vec::new();
    for node in registry.iter().filter(|n| n.trusted) {
        let info = f.nodes.entry(node.name.clone()).or_default();
        if info.off {
            continue;
        }
        let registered = !info.services.is_empty();
        for s in SERVICES.iter().filter(|s| !s.local.is_empty()) {
            let had: Vec<u8> = (1..=MAX_REPLICAS).filter(|i| port_of(s.name, *i).is_some_and(|port| routed.contains(&format!("{}:{port}", node.ip)))).collect();
            let Some(most) = had.last().copied() else { continue };
            f.hub.insert(s.name.to_owned(), Check::default());
            if !registered {
                info.services.insert(s.name.to_owned());
                info.replicas.insert(s.name.to_owned(), most);
            }
            let runs = info.check_keys();
            for key in had.iter().map(|i| check_key(s.name, *i)).filter(|k| runs.contains(k)) {
                info.checks.entry(key.clone()).or_insert_with(|| {
                    back.push(format!("{}/{key}", node.name));
                    Check { healthy: true, ..Default::default() }
                });
            }
        }
    }
    back
}

async fn took_back(app: &App) -> bool {
    let Some(sock) = app.cfg.caddy.as_deref() else { return true };
    let Ok(reg) = registry(&app.cfg.dir) else { return false };
    let servers = match crate::unix_http::request(sock, "GET", SERVERS, None, CADDY_TIMEOUT).await {
        Ok((200, body)) => serde_json::from_slice::<Value>(&body).unwrap_or(Value::Null),
        Ok((code, _)) => {
            log::warn!("fleet: caddy admin answered {code}, so its routes can't be read yet");
            return false;
        }
        Err(e) => {
            log::warn!("fleet: caddy's routes can't be read yet: {e}");
            return false;
        }
    };
    if !servers.is_object() {
        return false;
    }
    let back = take_back(&mut *app.fleet.lock().await, &reg, &servers);
    log::warn!("fleet: the registrations were lost, taken back from caddy's routes: {back:?}");
    true
}

async fn no_node_answers(app: &App) -> bool {
    let Ok(reg) = registry(&app.cfg.dir) else { return false };
    let f = app.fleet.lock().await;
    reg.iter().filter(|n| n.trusted).all(|n| f.nodes.get(&n.name).is_some_and(|i| i.agent.fails >= DOWN_AFTER))
}

pub(crate) fn settled(f: &Fleet) -> bool {
    f.nodes.values().flat_map(|n| n.checks.values()).all(|c| !c.healthy || c.fails == 0)
}

async fn check_loop(app: App) {
    let mut tick = tokio::time::interval(CHECK_EVERY);
    tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
    let mut lost = app.fleet.lock().await.lost;
    let mut read = app.cfg.hub_has_services;
    let give_up = tokio::time::Instant::now() + TAKE_BACK_WITHIN;
    loop {
        tick.tick().await;
        read = read || (lost && (took_back(&app).await || no_node_answers(&app).await));
        let checked = check_once(&app).await;
        if lost && (tokio::time::Instant::now() >= give_up || (read && settled(&*app.fleet.lock().await))) {
            lost = false;
            app.fleet.lock().await.lost = false;
            save(&app).await;
        }
        if checked && !lost && !app.ready.swap(true, Ordering::Relaxed) {
            log::info!("fleet: first check round done, routing caddy from now on");
            app.kick.notify_one();
        }
    }
}

pub(crate) fn health_checks(svc: &Svc) -> Value {
    json!({
        "active": { "uri": svc.health, "interval": 5_000_000_000u64, "timeout": 2_000_000_000u64, "fails": 2 },
        "passive": { "fail_duration": 5_000_000_000u64, "max_fails": 3 }
    })
}

pub(crate) fn load_balancing() -> Value {
    json!({
        "selection_policy": { "policy": "least_conn" },
        "try_duration": 2_000_000_000u64,
        "try_interval": 250_000_000u64,
        "retry_match": [{ "method": ["GET"], "header": { "Content-Length": ["0"] } }]
    })
}

fn transport(current: Option<&Value>) -> Value {
    let mut t = current.filter(|t| t.is_object()).cloned().unwrap_or_else(|| json!({ "protocol": "http" }));
    t["dial_timeout"] = json!(DIAL_TIMEOUT_NS);
    t
}

pub(crate) fn plan_caddy(servers: &Value, want: &BTreeMap<&'static str, Vec<String>>, ips: &[String]) -> Vec<(String, Value)> {
    let mut out = Vec::new();
    walk(servers, String::new(), want, ips, &mut out);
    out
}

pub(crate) fn dial_service(dial: &str, ips: &[String]) -> Option<Svc> {
    let (host, port) = dial.rsplit_once(':')?;
    let port: u16 = port.parse().ok()?;
    let node = ips.iter().any(|ip| ip == host);
    SERVICES.iter().filter(|s| !s.local.is_empty()).copied().find(|s| {
        let hub = (1..=MAX_REPLICAS).any(|i| hub_dial(s, i) == dial);
        hub || (node && (1..=MAX_REPLICAS).any(|i| port_of(s.name, i) == Some(port)))
    })
}

pub(crate) fn route_of(dials: &[&str], ips: &[String]) -> Option<Svc> {
    dials.iter().find_map(|d| dial_service(d, ips))
}

fn walk(v: &Value, path: String, want: &BTreeMap<&'static str, Vec<String>>, ips: &[String], out: &mut Vec<(String, Value)>) {
    match v {
        Value::Object(map) => {
            if map.get("handler").and_then(Value::as_str) == Some("reverse_proxy") {
                if let Some(ups) = map.get("upstreams").and_then(Value::as_array) {
                    let dials: Vec<&str> = ups.iter().filter_map(|u| u.get("dial").and_then(Value::as_str)).collect();
                    if let Some(s) = route_of(&dials, ips) {
                        let hub_owned = hub_dial(&s, 1);
                        let hub = hub_owned.as_str();
                        let next: Vec<Value> = match want.get(s.name) {
                            Some(list) if !list.is_empty() => list.iter().map(|d| json!({ "dial": if d == HUB_UPSTREAM { hub } else { d.as_str() } })).collect(),
                            _ => vec![json!({ "dial": hub })],
                        };
                        if ups != &next {
                            out.push((format!("{path}/upstreams"), Value::Array(next.clone())));
                        }
                        let pushed = next != [json!({ "dial": hub })];
                        let checks = health_checks(&s);
                        if pushed && map.get("health_checks") != Some(&checks) {
                            out.push((format!("{path}/health_checks"), checks));
                        }
                        let lb = load_balancing();
                        if pushed && map.get("load_balancing") != Some(&lb) {
                            out.push((format!("{path}/load_balancing"), lb));
                        }
                        let peek = json!(REQUEST_BUFFERS);
                        if pushed && map.get("request_buffers") != Some(&peek) {
                            out.push((format!("{path}/request_buffers"), peek));
                        }
                        let t = transport(map.get("transport"));
                        if pushed && map.get("transport") != Some(&t) {
                            out.push((format!("{path}/transport"), t));
                        }
                    }
                }
            }
            for (k, child) in map.iter().filter(|(k, _)| k.as_str() != "errors") {
                walk(child, format!("{path}/{}", k.replace('~', "~0").replace('/', "~1")), want, ips, out);
            }
        }
        Value::Array(items) => {
            for (i, child) in items.iter().enumerate() {
                walk(child, format!("{path}/{i}"), want, ips, out);
            }
        }
        _ => {}
    }
}

async fn sync_caddy(app: &App) {
    let Some(took) = push_caddy(app).await else { return };
    let mut failing = app.caddy_failing.lock().unwrap_or_else(|e| e.into_inner());
    let since = failing.as_ref().map_or_else(now, |f| f.since);
    *failing = took.err().map(|why| CaddyFailing { since, why });
}

async fn push_caddy(app: &App) -> Option<Result<(), String>> {
    let sock = app.cfg.caddy.as_deref()?;
    if !app.ready.load(Ordering::Relaxed) {
        return None;
    }
    let reg = registry(&app.cfg.dir).ok()?;
    let down = {
        let f = app.fleet.lock().await;
        site_down(&f.upstreams(&reg, app.cfg.scale_realtime), f.hub_healthy("api", 1))
    };
    if let Some(flag) = app.cfg.maint_flag.as_deref() {
        mark_maintenance(flag, down);
    }
    let (servers, etag) = match crate::unix_http::request_with(sock, "GET", SERVERS, None, &[], CADDY_TIMEOUT).await {
        Ok((200, headers, body)) => (serde_json::from_slice::<Value>(&body).unwrap_or(Value::Null), headers.into_iter().find(|(k, _)| k == "etag").map(|(_, v)| v)),
        Ok((code, _, _)) => {
            log::warn!("caddy admin answered {code}");
            return Some(Err(format!("GET answered {code}")));
        }
        Err(e) => {
            log::warn!("caddy admin: {e}");
            return Some(Err(format!("GET: {e}")));
        }
    };
    if !servers.is_object() {
        return Some(Err("GET answered no servers".into()));
    }
    let ips: Vec<String> = reg.iter().map(|n| n.ip.clone()).collect();
    let want = app.fleet.lock().await.upstreams(&reg, app.cfg.scale_realtime);
    let plan = plan_caddy(&servers, &want, &ips);
    let Some(next) = apply_plan(&servers, &plan) else { return Some(Ok(())) };
    let body = serde_json::to_vec(&next).unwrap_or_default();
    let if_match: Vec<(&str, &str)> = etag.as_deref().map(|e| ("If-Match", e)).into_iter().collect();
    match crate::unix_http::request_with(sock, "PATCH", SERVERS, Some(&body), &if_match, CADDY_TIMEOUT).await {
        Ok((200, _, _)) => {
            for (path, value) in &plan {
                log::info!("caddy {SERVERS}{path} = {value}");
            }
            Some(Ok(()))
        }
        Ok((412, _, _)) => {
            log::info!("caddy's config changed while fleet planned its push, planning again");
            app.kick.notify_one();
            None
        }
        Ok((code, _, b)) => {
            log::warn!("caddy PATCH {SERVERS}: {code} {}", String::from_utf8_lossy(&b).chars().take(200).collect::<String>());
            Some(Err(format!("PATCH answered {code}")))
        }
        Err(e) => {
            log::warn!("caddy PATCH {SERVERS}: {e}");
            Some(Err(format!("PATCH: {e}")))
        }
    }
}

pub(crate) fn site_down(want: &BTreeMap<&'static str, Vec<String>>, hub_api_healthy: bool) -> bool {
    want.get("api").is_none_or(|l| l.is_empty()) && !hub_api_healthy
}

fn mark_maintenance(flag: &Path, down: bool) {
    match (down, flag.exists()) {
        (true, false) => match std::fs::write(flag, format!("{}\n", chrono::Utc::now().to_rfc3339())) {
            Ok(()) => log::warn!("fleet: no healthy api anywhere, maintenance page on ({})", flag.display()),
            Err(e) => log::warn!("fleet: can't write {}: {e}", flag.display()),
        },
        (false, true) => match std::fs::remove_file(flag) {
            Ok(()) => log::info!("fleet: an api is healthy again, maintenance page off"),
            Err(e) => log::warn!("fleet: can't remove {}: {e}", flag.display()),
        },
        _ => {}
    }
}

pub(crate) fn apply_plan(servers: &Value, plan: &[(String, Value)]) -> Option<Value> {
    if plan.is_empty() {
        return None;
    }
    let mut next = servers.clone();
    for (path, value) in plan {
        let (parent, key) = path.rsplit_once('/')?;
        let key = key.replace("~1", "/").replace("~0", "~");
        next.pointer_mut(parent)?.as_object_mut()?.insert(key, value.clone());
    }
    Some(next)
}

async fn sync_loop(app: App) {
    loop {
        sync_caddy(&app).await;
        tokio::select! {
            _ = tokio::time::sleep(SYNC_EVERY) => {}
            _ = app.kick.notified() => {}
        }
    }
}

async fn own_health(State(app): State<App>) -> Response {
    let failing = app.caddy_failing.lock().unwrap_or_else(|e| e.into_inner()).clone();
    Json(json!({ "ok": true, "build": app.cfg.build, "caddy_failing": failing })).into_response()
}

fn config() -> Config {
    let get = |k: &str| env::var(k).ok().map(|v| v.trim().to_owned()).filter(|v| !v.is_empty());
    Config {
        dir: PathBuf::from(get("FLEET_DIR").unwrap_or_else(|| "/fleet".into())),
        data: PathBuf::from(get("DATA_DIR").unwrap_or_else(|| "/data".into())),
        port: get("PORT").and_then(|p| p.parse().ok()).unwrap_or(4400),
        caddy: get("CADDY_ADMIN_SOCKET"),
        scale_realtime: get("FLEET_SCALE_REALTIME").as_deref() == Some("1"),
        hub_replicas: hub_replicas(&get),
        hub_has_services: hub_has_services(&get),
        hub_probe_hosts: list(get("FLEET_HUB_PROBE_HOSTS"), "").iter().filter_map(|p| p.split_once('=')).map(|(k, v)| (k.trim().to_owned(), v.trim().to_owned())).collect(),
        check_source: get("FLEET_CHECK_SOURCE").as_deref() != Some("0"),
        ops_token: get("OPS_TOKEN"),
        targets_token: get("TARGETS_TOKEN"),
        pages: PathBuf::from(get("PAGES_DIR").unwrap_or_else(|| "/pages".into())),
        ctl_port: get("CTL_PORT").and_then(|p| p.parse().ok()).unwrap_or(crate::fleet_ui::CTL_PORT),
        maint_flag: get("MAINT_FLAG").map(PathBuf::from),
        build: get("BUILD").unwrap_or_else(|| "dev".into()),
    }
}

pub(crate) fn hub_replicas(get: &dyn Fn(&str) -> Option<String>) -> BTreeMap<String, u8> {
    let mut out = BTreeMap::new();
    for s in SERVICES.iter().filter(|s| replicable(s.name)) {
        let key = format!("{}_REPLICAS", s.name.to_uppercase());
        let n = match get(&key) {
            None => 1,
            Some(v) => match v.parse::<u8>() {
                Ok(n) if (1..=MAX_REPLICAS).contains(&n) => n,
                _ => {
                    log::warn!("{key}={v} isn't 1 to {MAX_REPLICAS}: fleet routes 1");
                    1
                }
            },
        };
        out.insert(s.name.to_owned(), n);
    }
    out
}

pub(crate) fn hub_has_services(get: &dyn Fn(&str) -> Option<String>) -> bool {
    get("FLEET_HUB_HAS_SERVICES").as_deref() != Some("0")
}

fn list(v: Option<String>, default: &str) -> Vec<String> {
    v.unwrap_or_else(|| default.to_owned()).split(',').map(|s| s.trim().to_owned()).filter(|s| !s.is_empty()).collect()
}

fn gate(data: &Path) -> crate::fleet_gate::Gate {
    let get = |k: &str| env::var(k).ok().map(|v| v.trim().to_owned()).filter(|v| !v.is_empty());
    crate::fleet_gate::Gate::new(
        list(get("FLEET_HOSTS"), "10.66.0.1:4400"),
        list(get("FLEET_ORIGINS"), "http://10.66.0.1:4400"),
        get("FLEET_COOKIE_SECURE").as_deref() == Some("1"),
        data.join("totp"),
    )
}

pub async fn totp_setup(name: &str) -> anyhow::Result<()> {
    let name = name.trim().to_lowercase();
    let data = PathBuf::from(env::var("DATA_DIR").unwrap_or_else(|_| "/data".into()));
    let url = crate::fleet_gate::write_totp(&data.join("totp"), &name)?;
    println!("{name}: add this to an authenticator app (it replaces any older one):");
    println!("{url}");
    println!("this is the only time it is shown.");
    Ok(())
}

fn router(app: App) -> Router {
    Router::new()
        .route("/health", get(own_health))
        .route("/node/register", post(register))
        .route("/node/hello", post(hello))
        .route("/node/deregister", post(deregister))
        .route("/node/off", post(off))
        .route("/node/roll", post(node_roll))
        .route("/hub/roll", post(hub_roll))
        .route("/hub/kick", post(hub_kick))
        .route("/hub/replicas", post(hub_replicas_set))
        .route("/rolls", get(rolls_view))
        .route("/routes", get(routes_view))
        .merge(crate::fleet_ui::routes())
        .layer(axum::extract::DefaultBodyLimit::max(MAX_BODY))
        .with_state(app)
}

pub async fn run() -> anyhow::Result<()> {
    let cfg = Arc::new(config());
    tokio::fs::create_dir_all(&cfg.data).await?;
    if cfg.caddy.is_none() {
        log::warn!("no CADDY_ADMIN_SOCKET: fleet tracks health but doesn't change routing");
    }
    if !cfg.hub_has_services {
        log::info!("FLEET_HUB_HAS_SERVICES=0: this hub runs no api, chat or events, so they count as down here without being checked");
    }
    if !cfg.check_source {
        log::warn!("FLEET_CHECK_SOURCE=0: signed requests are accepted from any address");
    }
    let db = match env::var("DATABASE_URL").ok().filter(|u| !u.trim().is_empty()) {
        Some(url) => crate::db_pool::options().max_connections(2).acquire_timeout(Duration::from_secs(3)).connect_lazy(&url).ok(),
        None => None,
    };
    if db.is_none() {
        log::warn!("no DATABASE_URL: the fleet page can't log anyone in and keeps no audit log");
    }
    let admins: Vec<String> = env::var("ADMIN_NAMES").unwrap_or_default().split(',').map(|n| n.trim().to_lowercase()).filter(|n| crate::valid_name(n)).collect();
    let app = App {
        fleet: Arc::new(Mutex::new(Fleet { hub_replicas: cfg.hub_replicas.clone(), ..load(&cfg.data) })),
        nonces: Arc::new(Nonces::default()),
        http: reqwest::Client::builder().timeout(PROBE_TIMEOUT).redirect(reqwest::redirect::Policy::none()).build()?,
        ctl_http: reqwest::Client::builder().timeout(CTL_TIMEOUT).redirect(reqwest::redirect::Policy::none()).build()?,
        kick: Arc::new(tokio::sync::Notify::new()),
        gate: Arc::new(gate(&cfg.data)),
        db,
        admins,
        ready: Arc::new(AtomicBool::new(false)),
        saving: Arc::new(AtomicBool::new(true)),
        save_lock: Arc::new(Mutex::new(())),
        caddy_failing: Arc::default(),
        cfg: cfg.clone(),
    };
    save(&app).await;
    if let Ok(reg) = registry(&cfg.dir) {
        log::info!("fleet: {} paired node(s) in {}", reg.len(), cfg.dir.display());
    }
    match (cfg.targets_token.as_deref(), cfg.ops_token.as_deref()) {
        (None, _) => log::warn!("no TARGETS_TOKEN: /stats-targets is off, so the monitor won't see paired machines"),
        (Some(t), Some(o)) if t == o => log::error!("TARGETS_TOKEN is the same as OPS_TOKEN: /stats-targets is off until it has its own token"),
        _ => {}
    }
    tokio::spawn(check_loop(app.clone()));
    tokio::spawn(sync_loop(app.clone()));
    let addr = SocketAddr::from(([0, 0, 0, 0], cfg.port));
    let listener = tokio::net::TcpListener::bind(addr).await?;
    log::info!("fleet on {addr}");
    axum::serve(listener, router(app).into_make_service_with_connect_info::<SocketAddr>()).with_graceful_shutdown(crate::wait_for_signal()).await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_site_is_down_only_when_no_api_answers_anywhere() {
        let mut want: BTreeMap<&'static str, Vec<String>> = BTreeMap::new();
        assert!(site_down(&want, false), "no node api and no hub api");
        assert!(!site_down(&want, true), "the hub's own api still answers");
        want.insert("api", vec![]);
        assert!(site_down(&want, false));
        want.insert("api", vec!["10.66.7.3:4000".to_owned()]);
        assert!(!site_down(&want, false), "a node api is routed");
    }

    #[test]
    fn the_maintenance_flag_follows_the_site() {
        let dir = std::env::temp_dir().join(format!("maint-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let flag = dir.join("down");
        mark_maintenance(&flag, true);
        assert!(flag.exists());
        mark_maintenance(&flag, true);
        assert!(flag.exists());
        mark_maintenance(&flag, false);
        assert!(!flag.exists());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    const AHEAD: u16 = 10;

    fn node(name: &str, ip: &str, trusted: bool) -> Node {
        Node { name: name.into(), ip: ip.into(), trusted, priority: AHEAD }
    }

    #[test]
    fn an_unreadable_registry_is_an_error_not_an_empty_fleet() {
        let dir = std::env::temp_dir().join(format!("fleet-reg-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        assert_eq!(registry(&dir).unwrap_err().status(), StatusCode::SERVICE_UNAVAILABLE);
        std::fs::write(dir.join("registry.tsv"), "").unwrap();
        assert_eq!(registry(&dir).unwrap(), vec![]);
        std::fs::write(dir.join("registry.tsv"), "pc1\t10.66.0.2\tKEY=\tyes\t1\n").unwrap();
        assert_eq!(registry(&dir).unwrap().len(), 1);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn registry_lines() {
        let r = parse_registry("pc1\t10.66.0.2\tKEY=\tyes\t1\npc2\t10.66.0.3\tKEY2=\tno\t2\n\nbad\n");
        let behind = |n: Node| Node { priority: NODE_PRIORITY, ..n };
        assert_eq!(r, vec![behind(node("pc1", "10.66.0.2", true)), behind(node("pc2", "10.66.0.3", false))]);
    }

    thread_local! {
        static LOGGED: std::cell::RefCell<Vec<String>> = const { std::cell::RefCell::new(Vec::new()) };
    }

    struct Capture;

    impl log::Log for Capture {
        fn enabled(&self, m: &log::Metadata) -> bool {
            m.target() == "api::fleet"
        }

        fn log(&self, r: &log::Record) {
            if self.enabled(r.metadata()) {
                LOGGED.with_borrow_mut(|l| l.push(r.args().to_string()));
            }
        }

        fn flush(&self) {}
    }

    fn fake_answer(answer: &'static str) -> String {
        use std::io::{Read, Write};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        std::thread::spawn(move || {
            let mut open = Vec::new();
            for mut c in listener.incoming().flatten() {
                let _ = c.read(&mut [0; 4096]);
                let _ = c.write_all(answer.as_bytes());
                open.push(c);
            }
        });
        url
    }

    fn fake_app(dir: &Path, fleet: Fleet, fakes: BTreeMap<&'static str, String>) -> App {
        let to_fake = reqwest::Proxy::custom(move |u| Some(u.host_str().and_then(|h| fakes.get(h)).cloned().unwrap_or_else(|| "http://127.0.0.1:1".to_owned())));
        let http = reqwest::Client::builder().timeout(PROBE_TIMEOUT * 3).redirect(reqwest::redirect::Policy::none()).proxy(to_fake).build().unwrap();
        App {
            cfg: Arc::new(Config {
                dir: dir.to_owned(),
                data: dir.to_owned(),
                port: 0,
                caddy: None,
                scale_realtime: false,
                hub_replicas: BTreeMap::new(),
                hub_has_services: true,
                hub_probe_hosts: BTreeMap::new(),
                check_source: true,
                ops_token: None,
                targets_token: None,
                pages: dir.to_owned(),
                ctl_port: 0,
                build: "dev".into(),
                maint_flag: None,
            }),
            fleet: Arc::new(Mutex::new(fleet)),
            nonces: Arc::new(Nonces::default()),
            ctl_http: http.clone(),
            http,
            kick: Arc::new(tokio::sync::Notify::new()),
            gate: Arc::new(crate::fleet_gate::Gate::new(vec![], vec![], false, dir.join("totp"))),
            db: None,
            admins: vec![],
            ready: Arc::new(AtomicBool::new(false)),
            saving: Arc::new(AtomicBool::new(true)),
            save_lock: Arc::new(Mutex::new(())),
            caddy_failing: Arc::default(),
        }
    }

    #[tokio::test]
    async fn a_check_that_goes_down_logs_why() {
        let _ = log::set_logger(&Capture);
        log::set_max_level(log::LevelFilter::Info);
        let dir = scratch("why");
        std::fs::write(dir.join("registry.tsv"), "cut\t10.66.0.2\tK=\tyes\t1\nsick\t10.66.0.3\tK=\tyes\t1\nstall\t10.66.0.4\tK=\tyes\t1\nwell\t10.66.0.5\tK=\tyes\t1\n").unwrap();
        let fakes = BTreeMap::from([
            ("api", fake_answer("HTTP/1.1 503 Service Unavailable\r\ncontent-length: 11\r\n\r\n{\"ok\":true}")),
            ("chat", "http://127.0.0.1:1".to_owned()),
            ("events", fake_answer("")),
            ("10.66.0.2", fake_answer("nonsense\r\n\r\n")),
            ("10.66.0.3", fake_answer("HTTP/1.1 200 OK\r\ncontent-length: 12\r\n\r\n{\"ok\":false}")),
            ("10.66.0.4", fake_answer("HTTP/1.1 200 OK\r\ncontent-length: 11\r\n\r\n{\"ok\"")),
            ("10.66.0.5", fake_answer("HTTP/1.1 200 OK\r\ncontent-length: 11\r\n\r\n{\"ok\":true}")),
        ]);
        let last_chance = || Check { healthy: true, fails: DOWN_AFTER - 1, ..Default::default() };
        let mut fleet = Fleet::default();
        for s in ["api", "chat", "events"] {
            fleet.hub.insert(s.into(), last_chance());
        }
        for n in ["cut", "sick", "stall"] {
            fleet.nodes.insert(n.into(), NodeInfo { agent: last_chance(), ..Default::default() });
        }
        fleet.nodes.insert("well".into(), NodeInfo { agent: Check { passes: UP_AFTER - 1, ..Default::default() }, ..Default::default() });
        let app = fake_app(&dir, fleet, fakes);
        LOGGED.with_borrow_mut(Vec::clear);
        assert!(check_once(&app).await);
        let mut lines: Vec<String> = LOGGED.with_borrow(|l| l.iter().filter(|l| l.contains(" down") || l.contains(" up")).cloned().collect());
        lines.sort();
        let _ = std::fs::remove_dir_all(&dir);
        assert_eq!(
            lines,
            [
                "cut @agent down: broken answer",
                "hub api down: status 503",
                "hub chat down: couldn't connect",
                "hub events down: timeout",
                "sick @agent down: not ok",
                "stall @agent down: timeout",
                "well @agent up",
            ]
        );
    }

    #[test]
    fn down_after_three_up_after_two() {
        let mut c = Check::default();
        assert!(!c.observe(true, 0));
        assert!(c.observe(true, 2));
        assert!(c.healthy);
        assert!(!c.observe(false, 4));
        assert!(!c.observe(false, 6));
        assert!(c.healthy);
        assert!(c.observe(false, 8));
        assert!(!c.healthy);
        assert!(!c.observe(true, 10));
        assert!(!c.observe(false, 12));
        assert!(!c.observe(true, 14));
        assert!(c.observe(true, 16));
        assert_eq!(c.since, Some(16));
    }

    #[test]
    fn untrusted_nodes_cant_claim_app_services() {
        assert!(allowed(&node("pc", "x", false), &["api".into()]).is_err());
        assert!(allowed(&node("pc", "x", false), &["database".into()]).is_err());
        assert_eq!(allowed(&node("pc", "x", false), &["agent".into()]).unwrap().len(), 1);
        assert_eq!(allowed(&node("pc", "x", true), &["api".into(), "events".into()]).unwrap().len(), 2);
        assert!(allowed(&node("pc", "x", false), &["events".into()]).is_err());
    }

    #[test]
    fn a_trusted_node_goes_before_the_hub_and_is_checked_on_its_own_port() {
        let reg = vec![node("pc", "10.66.0.3", true), node("guest", "10.66.0.4", false)];
        let mut f = Fleet::default();
        for n in ["pc", "guest"] {
            let mut i = NodeInfo { services: ["api"].map(String::from).into(), ..Default::default() };
            i.checks.insert("api".into(), healthy());
            f.nodes.insert(n.into(), i);
        }
        assert_eq!(f.upstreams(&reg, false).get("api"), Some(&vec!["10.66.0.3:4000".to_owned()]), "the promoted node's tier, the hub only behind it");
        assert!(health_checks(&svc("api").unwrap())["active"].get("port").is_none());
        let servers = json!({ "srv0": { "routes": [{ "handle": [{ "handler": "reverse_proxy", "upstreams": [{ "dial": "api:4000" }] }] }] } });
        let ips = vec!["10.66.0.3".to_owned(), "10.66.0.4".to_owned()];
        let plan = plan_caddy(&servers, &f.upstreams(&reg, false), &ips);
        let ups = plan.iter().find(|(p, _)| p.ends_with("/upstreams")).map(|(_, v)| v.clone());
        assert_eq!(ups, Some(json!([{ "dial": "10.66.0.3:4000" }])));
        assert!(plan.iter().any(|(p, v)| p.ends_with("/health_checks") && v["active"]["uri"] == "/api/health"));
        let pinned = json!({ "srv0": { "routes": [{ "handle": [{ "handler": "reverse_proxy", "upstreams": [{ "dial": "10.66.0.3:4000" }] }] }] } });
        assert!(!plan_caddy(&pinned, &f.upstreams(&reg, false), &ips).iter().any(|(p, _)| p.ends_with("/upstreams")), "the node's dial is already there");
        assert_eq!(plan_caddy(&pinned, &BTreeMap::new(), &ips), vec![("/srv0/routes/0/handle/0/upstreams".to_owned(), json!([{ "dial": "api:4000" }]))], "a route holding only a node's dial is still fleet's");
        assert!(plan_caddy(&pinned, &BTreeMap::new(), &[]).is_empty(), "a dial on an address that isn't paired is left alone");
    }

    fn scratch(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("fleet-{tag}-{}-{}", std::process::id(), crate::fleet_gate::random_hex(4)));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn registrations_survive_a_restart_and_a_bad_file_is_kept_not_dropped() {
        let dir = scratch("state");
        assert!(load(&dir).nodes.is_empty());
        let mut f = Fleet::default();
        let mut i = NodeInfo { services: ["api", "chat"].map(String::from).into(), ..Default::default() };
        i.checks.insert("api".into(), healthy());
        f.nodes.insert("eve-thinkpad-t490".into(), i);
        write_state(&dir, &serde_json::to_vec_pretty(&f).unwrap()).unwrap();
        let back = load(&dir);
        assert_eq!(back.nodes["eve-thinkpad-t490"].services, f.nodes["eve-thinkpad-t490"].services);
        assert!(back.nodes["eve-thinkpad-t490"].checks["api"].healthy);
        std::fs::write(dir.join(STATE_FILE), b"{\"nodes\": {\"pc\": {\"services\": 7}}}").unwrap();
        assert!(load(&dir).nodes.is_empty());
        assert_eq!(std::fs::read(dir.join("fleet.json.bad")).unwrap(), b"{\"nodes\": {\"pc\": {\"services\": 7}}}");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn an_old_state_file_from_before_any_new_field_still_loads() {
        let dir = scratch("old");
        std::fs::write(dir.join(STATE_FILE), r#"{"nodes":{"pc":{"services":["api"],"checks":{"api":{"healthy":true,"fails":0,"passes":9,"last_ok":5,"since":1,"build":"a"}},"off":false,"agent":{}}},"later":1}"#).unwrap();
        let f = load(&dir);
        assert!(f.nodes["pc"].checks["api"].healthy);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn fleet_keeps_its_state_where_root_without_capabilities_can_write() {
        let root = Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap();
        let hub = std::fs::read_to_string(root.join("fleet/hub.yml")).unwrap();
        let docker = std::fs::read_to_string(root.join("api/Dockerfile")).unwrap();
        let section = &hub[hub.find("\n  fleet:\n").unwrap()..];
        let section = &section[..section.find("\nvolumes:").unwrap_or(section.len())];
        let data = section.lines().find_map(|l| l.trim().strip_prefix("DATA_DIR:")).map(str::trim).unwrap();
        assert!(section.contains("user: \"0:0\"") && section.contains("cap_drop: [\"ALL\"]"), "{section}");
        assert!(section.lines().any(|l| l.trim().starts_with("- ") && l.trim().ends_with(&format!(":{data}"))), "DATA_DIR {data} is a volume of its own");
        let made: Vec<&str> = docker.lines().filter(|l| l.contains("mkdir")).flat_map(|l| l.split_whitespace()).filter(|w| w.starts_with('/')).collect();
        assert!(!made.contains(&data), "the image makes {data} owned by app, a new volume there copies that owner, and root without CAP_DAC_OVERRIDE can't write it");
    }

    fn healthy() -> Check {
        Check { healthy: true, ..Default::default() }
    }

    #[test]
    fn only_healthy_registered_trusted_services_get_traffic() {
        let reg = vec![node("a", "10.66.0.2", true), node("b", "10.66.0.3", true), node("c", "10.66.0.4", false)];
        let mut f = Fleet::default();
        let mut a = NodeInfo { services: ["api", "chat"].map(String::from).into(), ..Default::default() };
        a.checks.insert("api".into(), healthy());
        a.checks.insert("chat".into(), healthy());
        let mut b = NodeInfo { services: ["api"].map(String::from).into(), ..Default::default() };
        b.checks.insert("api".into(), Check::default());
        let mut c = NodeInfo { services: ["api"].map(String::from).into(), ..Default::default() };
        c.checks.insert("api".into(), healthy());
        f.nodes.insert("a".into(), a);
        f.nodes.insert("b".into(), b);
        f.nodes.insert("c".into(), c);
        let up = f.upstreams(&reg, false);
        assert_eq!(up.get("api"), Some(&vec!["10.66.0.2:4000".to_owned()]));
        assert_eq!(up.get("chat"), None);
        assert_eq!(f.upstreams(&reg, true).get("chat"), Some(&vec!["10.66.0.2:4100".to_owned()]));
        f.nodes.get_mut("a").unwrap().off = true;
        assert!(f.upstreams(&reg, true).is_empty());
        assert_eq!(f.state("a"), NodeState::OfflineExpected);
    }

    #[test]
    fn a_check_cut_off_by_a_reload_never_takes_an_instance_out_by_itself() {
        for s in SERVICES {
            assert!(health_checks(s)["active"]["fails"].as_u64().is_some_and(|n| n >= 2), "{}: caddy takes an instance out after 1 failed check unless told otherwise, and a check cut off by a reload counts as failed", s.name);
        }
    }

    #[test]
    fn a_break_too_short_for_fleet_to_notice_leaves_no_instance_out_for_long() {
        let noticed = CHECK_EVERY.as_nanos() as u64 * u64::from(DOWN_AFTER);
        for s in SERVICES {
            let checks = health_checks(s);
            let left_out = checks["passive"]["fail_duration"].as_u64().unwrap();
            assert!(checks["passive"]["max_fails"].as_u64().is_some_and(|n| n >= 3), "{}: one failed request must not take an instance out", s.name);
            assert!(left_out > 0, "{}: without a time caddy counts no failed connect, and every visitor waits on a dead instance", s.name);
            assert!(left_out < noticed, "{}: fleet sees a break only after {noticed} ns and pushes nothing for a shorter one, so caddy alone keeps every instance out for {left_out} ns after it", s.name);
        }
    }

    #[test]
    fn caddy_plan_touches_only_known_local_upstreams() {
        let servers = json!({ "srv0": { "routes": [
            { "handle": [ { "handler": "subroute", "routes": [
                { "handle": [ { "handler": "reverse_proxy", "upstreams": [ { "dial": "api:4000" } ] } ] },
                { "handle": [ { "handler": "reverse_proxy", "upstreams": [ { "dial": "voice:7881" } ] } ] },
                { "handle": [ { "handler": "reverse_proxy", "upstreams": [ { "dial": "events:4100" }, { "dial": "10.66.0.9:4101" } ] } ] }
            ] } ] }
        ] } });
        let mut want = BTreeMap::new();
        want.insert("api", vec!["10.66.0.2:4000".to_owned(), HUB_UPSTREAM.to_owned()]);
        let plan = plan_caddy(&servers, &want, &["10.66.0.2".to_owned()]);
        let paths: Vec<&str> = plan.iter().map(|(p, _)| p.as_str()).collect();
        assert_eq!(paths, vec![
            "/srv0/routes/0/handle/0/routes/0/handle/0/upstreams",
            "/srv0/routes/0/handle/0/routes/0/handle/0/health_checks",
            "/srv0/routes/0/handle/0/routes/0/handle/0/load_balancing",
            "/srv0/routes/0/handle/0/routes/0/handle/0/request_buffers",
            "/srv0/routes/0/handle/0/routes/0/handle/0/transport",
            "/srv0/routes/0/handle/0/routes/2/handle/0/upstreams",
        ]);
        assert_eq!(plan[0].1, json!([{ "dial": "10.66.0.2:4000" }, { "dial": "api:4000" }]));
        assert_eq!(plan[5].1, json!([{ "dial": "events:4100" }]));
        assert_eq!(plan[1].1["active"]["uri"], "/api/health");
        assert_eq!(plan[2].1["selection_policy"]["policy"], "least_conn");
        assert_eq!(plan[4].1, json!({ "protocol": "http", "dial_timeout": 1_000_000_000u64 }));
    }

    #[test]
    fn the_optional_parts_of_health_leave_room_in_the_probe_limit() {
        assert!(crate::HEALTH_PART + Duration::from_millis(400) <= PROBE_TIMEOUT);
    }

    #[test]
    fn healthy_nodes_go_before_the_hub_by_priority() {
        let mut reg = vec![node("slow", "10.66.0.2", true), node("beefy", "10.66.0.3", true), node("spare", "10.66.0.4", true)];
        reg[0].priority = 20;
        reg[1].priority = 5;
        reg[2].priority = 200;
        let mut f = Fleet::default();
        for n in ["slow", "beefy", "spare"] {
            let mut i = NodeInfo { services: ["api"].map(String::from).into(), ..Default::default() };
            i.checks.insert("api".into(), healthy());
            f.nodes.insert(n.into(), i);
        }
        let order = |f: &Fleet| f.upstreams(&reg, false).get("api").cloned().unwrap_or_default();
        assert_eq!(order(&f), ["10.66.0.3:4000"], "only the best tier is pushed");
        f.nodes.get_mut("beefy").unwrap().checks.insert("api".into(), Check::default());
        assert_eq!(order(&f), ["10.66.0.2:4000"], "the next tier when the best has no healthy instance");
        f.nodes.get_mut("slow").unwrap().checks.insert("api".into(), Check::default());
        assert!(order(&f).is_empty(), "the hub's tier next, which is caddy's own config");
        f.hub.insert("api".into(), Check::default());
        assert_eq!(order(&f), ["10.66.0.4:4000"], "a node behind the hub gets traffic when fleet sees the hub's api down");
        f.nodes.get_mut("spare").unwrap().checks.insert("api".into(), Check::default());
        assert!(order(&f).is_empty(), "nothing healthy anywhere: the hub alone, the last resort");
        let servers = json!({ "s": { "routes": [ { "handle": [ { "handler": "reverse_proxy", "upstreams": [ { "dial": "10.66.0.3:4000" }, { "dial": "api:4000" } ] } ] } ] } });
        let plan = plan_caddy(&servers, &BTreeMap::new(), &[]);
        assert_eq!(plan, vec![("/s/routes/0/handle/0/upstreams".to_owned(), json!([{ "dial": "api:4000" }]))], "the hub is found even when it isn't first");
    }

    #[test]
    fn a_new_node_waits_behind_the_hub_until_promoted() {
        let reg = parse_registry("fresh\t10.66.0.3\tK=\tyes\t1\nold\t10.66.0.4\tK=\tyes\t1\tno\nmade\t10.66.0.5\tK=\tyes\t1\tno\t200\n");
        assert!(reg.iter().all(|n| n.priority > HUB_PRIORITY));
        let mut f = Fleet::default();
        for n in &reg {
            let mut i = NodeInfo { services: ["api"].map(String::from).into(), ..Default::default() };
            i.checks.insert("api".into(), healthy());
            f.nodes.insert(n.name.clone(), i);
        }
        let up = f.upstreams(&reg, false);
        assert_eq!(up.get("api"), None, "a healthy new node must not get traffic ahead of the hub");
        let mut promoted = reg.clone();
        promoted[0].priority = AHEAD;
        assert_eq!(f.upstreams(&promoted, false)["api"], ["10.66.0.3:4000"]);
    }

    #[test]
    fn each_instance_has_its_own_port_and_check() {
        assert_eq!(port_of("api", 1), Some(4000));
        assert_eq!((2..=8).map(|i| port_of("api", i).unwrap()).collect::<Vec<_>>(), [4012, 4013, 4014, 4015, 4016, 4017, 4018]);
        assert_eq!(port_of("chat", 1), Some(4100));
        assert_eq!(port_of("chat", 2), Some(4022));
        assert_eq!(port_of("events", 1), Some(4101));
        assert_eq!(port_of("events", 8), Some(4038));
        assert_eq!(port_of("api", 0), None);
        assert_eq!(port_of("api", 9), None);
        assert_eq!(port_of("agent", 2), None);
        let mut all: Vec<u16> = ["api", "chat", "events"].iter().flat_map(|s| (2..=MAX_REPLICAS).map(move |i| port_of(s, i).unwrap())).collect();
        assert!(all.iter().all(|p| (4012..=4038).contains(p)));
        let n = all.len();
        all.sort();
        all.dedup();
        assert_eq!(all.len(), n, "no two instances share a port");
        for taken in [4000, 4100, 4101, 4300, 4301, 9300] {
            assert!(!all.contains(&taken), "{taken}");
        }
        assert_eq!((check_key("api", 1), check_key("api", 3)), ("api".to_owned(), "api-3".to_owned()));
        let api = svc("api").unwrap();
        assert_eq!((hub_dial(&api, 1), hub_dial(&api, 2)), ("api:4000".to_owned(), "api-2:4000".to_owned()));
        assert_eq!(hub_dial(&svc("events").unwrap(), 3), "events-3:4100");
        let hosts: BTreeMap<String, String> = [("api".to_owned(), "127.0.0.5".to_owned())].into();
        assert_eq!(hub_probe_url(&api, 1, &hosts), "http://127.0.0.5:4000/api/health");
        assert_eq!(hub_probe_url(&api, 2, &hosts), "http://api-2:4000/api/health");
        assert_eq!(hub_probe_url(&svc("events").unwrap(), 1, &BTreeMap::new()), "http://events:4100/health");
    }

    #[test]
    fn a_count_is_one_to_eight_for_a_service_the_node_registers() {
        let svcs: BTreeSet<String> = ["api", "chat", "agent"].map(String::from).into();
        let ask = |pairs: &[(&str, u64)]| -> BTreeMap<String, u64> { pairs.iter().map(|(k, v)| (k.to_string(), *v)).collect() };
        let ok = replicas_allowed(&svcs, Some(&ask(&[("api", 3), ("chat", 2)]))).unwrap();
        assert_eq!(ok, [("api".to_owned(), 3), ("chat".to_owned(), 2)].into());
        assert!(replicas_allowed(&svcs, Some(&ask(&[("api", 0)]))).is_err());
        assert!(replicas_allowed(&svcs, Some(&ask(&[("api", 9)]))).is_err());
        assert!(replicas_allowed(&svcs, Some(&ask(&[("agent", 2)]))).is_err(), "one agent per machine");
        assert!(replicas_allowed(&svcs, Some(&ask(&[("events", 2)]))).is_err(), "events isn't in this registration");
        let old = replicas_allowed(&svcs, None).unwrap();
        assert_eq!(old, [("api".to_owned(), 1), ("chat".to_owned(), 1)].into(), "an old registration with no replicas means 1 of each");
        let guest = node("guest", "10.66.0.9", false);
        let theirs = allowed(&guest, &["agent".into()]).unwrap();
        assert!(replicas_allowed(&theirs, Some(&ask(&[("api", 2)]))).is_err(), "an untrusted node can't name api, so it can't ask for more of it");
        let body: Services = serde_json::from_str(r#"{"services":["api"]}"#).unwrap();
        assert!(body.replicas.is_none());
        let body: Services = serde_json::from_str(r#"{"services":["api"],"replicas":{"api":3},"later":true}"#).unwrap();
        assert_eq!(body.replicas.unwrap()["api"], 3);
    }

    fn with_instances(services: &[&str], replicas: &[(&str, u8)], healthy_keys: &[&str]) -> NodeInfo {
        let mut i = NodeInfo { services: services.iter().map(|s| s.to_string()).collect(), replicas: replicas.iter().map(|(k, v)| (k.to_string(), *v)).collect(), ..Default::default() };
        for k in healthy_keys {
            i.checks.insert(k.to_string(), healthy());
        }
        i
    }

    #[test]
    fn every_healthy_instance_of_the_best_tier_shares_the_traffic() {
        let mut reg = vec![node("thinkpad", "10.66.0.3", true), node("mini", "10.66.0.4", true), node("spare", "10.66.0.5", true)];
        reg[2].priority = 200;
        let mut f = Fleet::default();
        f.nodes.insert("thinkpad".into(), with_instances(&["api"], &[("api", 3)], &["api", "api-2", "api-3"]));
        f.nodes.insert("mini".into(), with_instances(&["api"], &[], &["api"]));
        f.nodes.insert("spare".into(), with_instances(&["api"], &[("api", 2)], &["api", "api-2"]));
        let up = f.upstreams(&reg, false);
        assert_eq!(up["api"], ["10.66.0.3:4000", "10.66.0.3:4012", "10.66.0.3:4013", "10.66.0.4:4000"], "two machines at one priority share one tier");
        f.nodes.get_mut("thinkpad").unwrap().checks.insert("api-2".into(), Check::default());
        assert_eq!(f.upstreams(&reg, false)["api"], ["10.66.0.3:4000", "10.66.0.3:4013", "10.66.0.4:4000"], "one down leaves the others");
        f.nodes.get_mut("thinkpad").unwrap().checks.insert("api-9".into(), healthy());
        assert_eq!(f.upstreams(&reg, false)["api"].len(), 3, "a check past the registered count is never routed");
        for k in ["api", "api-3"] {
            f.nodes.get_mut("thinkpad").unwrap().checks.insert(k.into(), Check::default());
        }
        f.nodes.get_mut("mini").unwrap().checks.insert("api".into(), Check::default());
        assert_eq!(f.upstreams(&reg, false).get("api"), None, "the whole node tier down: the hub's tier, caddy's own config");
        f.hub_replicas.insert("api".into(), 3);
        f.hub.insert("api-2".into(), healthy());
        f.hub.insert("api-3".into(), Check::default());
        assert_eq!(f.upstreams(&reg, false)["api"], [HUB_UPSTREAM, "api-2:4000"], "the hub's own healthy instances");
        f.hub.insert("api".into(), Check::default());
        f.hub.insert("api-2".into(), Check::default());
        assert_eq!(f.upstreams(&reg, false)["api"], ["10.66.0.5:4000", "10.66.0.5:4012"], "the hub's tier down: the backup node's");
    }

    #[test]
    fn realtime_stays_on_the_hub_until_nodes_are_turned_on() {
        let reg = vec![node("thinkpad", "10.66.0.3", true)];
        let mut f = Fleet::default();
        f.nodes.insert("thinkpad".into(), with_instances(&["chat"], &[("chat", 2)], &["chat", "chat-2"]));
        assert_eq!(f.upstreams(&reg, false).get("chat"), None, "FLEET_SCALE_REALTIME off: no node gets chat");
        f.hub_replicas.insert("chat".into(), 2);
        f.hub.insert("chat-2".into(), healthy());
        assert_eq!(f.upstreams(&reg, false)["chat"], [HUB_UPSTREAM, "chat-2:4100"], "the hub's own count is CHAT_REPLICAS, so a roll can surge it");
        assert_eq!(f.upstreams(&reg, true)["chat"], ["10.66.0.3:4100", "10.66.0.3:4022"]);
    }

    #[test]
    fn a_surge_raises_the_hubs_count_and_lowering_it_forgets_the_extra_instance() {
        let reg: Vec<Node> = Vec::new();
        let mut f = Fleet::default();
        assert!(f.may_drain(&reg, false, HUB_MACHINE, "api", 1).unwrap_err().contains("no healthy"), "a lone hub api can't drain");
        f.set_hub_replicas("api", 2);
        assert!(f.registered(HUB_MACHINE, "api", 2));
        assert!(f.may_drain(&reg, false, HUB_MACHINE, "api", 1).is_err(), "the surge instance counts only once fleet saw it healthy");
        f.hub.insert("api-2".into(), healthy());
        assert_eq!(f.may_drain(&reg, false, HUB_MACHINE, "api", 1), Ok(true));
        assert_eq!(f.upstreams(&reg, false)["api"], [HUB_UPSTREAM, "api-2:4000"]);
        lease(&mut f, HUB_MACHINE, "api", 2, 1000);
        f.set_hub_replicas("api", 1);
        assert!(!f.hub.contains_key("api-2") && f.drains.is_empty(), "the removed instance's check and drain go with it");
        assert_eq!(f.upstreams(&reg, false).get("api"), None);
    }

    fn rolling_fleet() -> (Vec<Node>, Fleet) {
        let reg = vec![node("thinkpad", "10.66.0.3", true)];
        let mut f = Fleet::default();
        f.nodes.insert("thinkpad".into(), with_instances(&["api", "events"], &[("api", 3)], &["api", "api-2", "api-3", "events"]));
        (reg, f)
    }

    fn lease(f: &mut Fleet, machine: &str, service: &str, i: u8, until: i64) {
        f.drains.insert(drain_key(machine, service, i), DrainLease { machine: machine.into(), service: service.into(), i, roll: "r1".into(), since: 0, until, before: StorageBefore::default() });
    }

    #[test]
    fn one_drain_per_service_and_a_drained_instance_leaves_caddy() {
        let (reg, mut f) = rolling_fleet();
        assert_eq!(f.may_drain(&reg, false, "thinkpad", "api", 2), Ok(true));
        lease(&mut f, "thinkpad", "api", 2, 1000);
        assert_eq!(f.upstreams(&reg, false)["api"], ["10.66.0.3:4000", "10.66.0.3:4013"], "the drained one is out of caddy's list");
        assert_eq!(f.may_drain(&reg, false, "thinkpad", "api", 2), Ok(false), "asking again for the same one is fine");
        let second = f.may_drain(&reg, false, "thinkpad", "api", 3).unwrap_err();
        assert!(second.contains("already draining"), "{second}");
        assert!(f.may_drain(&reg, false, HUB_MACHINE, "api", 1).is_err(), "one drain per service, fleet-wide, the hub too");
        assert_eq!(f.may_drain(&reg, false, "thinkpad", "events", 1), Ok(true), "another service may drain at the same time");
        assert!(f.may_drain(&reg, false, "thinkpad", "api", 4).unwrap_err().contains("isn't registered"));
        assert!(f.may_drain(&reg, false, "elsewhere", "api", 1).is_err());
        assert!(f.may_drain(&reg, false, "thinkpad", "agent", 1).is_err(), "agent isn't rolled");
    }

    #[test]
    fn the_last_healthy_instance_is_never_drained() {
        let (reg, mut f) = rolling_fleet();
        for k in ["api-2", "api-3"] {
            f.nodes.get_mut("thinkpad").unwrap().checks.insert(k.into(), Check::default());
        }
        assert_eq!(f.may_drain(&reg, false, "thinkpad", "api", 1), Ok(true), "the hub's api still counts while it is healthy");
        f.hub.insert("api".into(), Check::default());
        let why = f.may_drain(&reg, false, "thinkpad", "api", 1).unwrap_err();
        assert!(why.contains("no healthy api"), "{why}");
        assert!(f.may_drain(&reg, false, HUB_MACHINE, "api", 1).is_ok(), "the hub's own api may drain while the node's is healthy");
        f.nodes.get_mut("thinkpad").unwrap().checks.insert("api".into(), Check::default());
        f.hub.insert("api".into(), healthy());
        assert!(f.may_drain(&reg, false, HUB_MACHINE, "api", 1).unwrap_err().contains("no healthy api"), "a single hub instance with nothing else: deploy.sh surges first");
        f.hub_replicas.insert("api".into(), 2);
        f.hub.insert("api-2".into(), healthy());
        assert_eq!(f.may_drain(&reg, false, HUB_MACHINE, "api", 1), Ok(true), "with the surge instance up it may");
        lease(&mut f, HUB_MACHINE, "api", 1, 1000);
        assert_eq!(f.upstreams(&reg, false)["api"], ["api-2:4000"], "the hub's first instance out, its surge in");
    }

    #[test]
    fn a_drain_past_its_lease_is_cleared() {
        let (reg, mut f) = rolling_fleet();
        lease(&mut f, "thinkpad", "api", 2, 500);
        assert!(f.expire(499).is_empty());
        let gone = f.expire(500);
        assert_eq!(gone.len(), 1);
        assert_eq!((gone[0].machine.as_str(), gone[0].i), ("thinkpad", 2));
        assert!(f.drains.is_empty());
        assert_eq!(f.upstreams(&reg, false)["api"].len(), 3, "health decides again");
    }

    #[test]
    fn done_needs_two_passes_in_a_row() {
        assert!(!passed_twice(&[]));
        assert!(!passed_twice(&[true]));
        assert!(!passed_twice(&[true, false, true, false]));
        assert!(passed_twice(&[false, true, true]));
    }

    #[test]
    fn a_fleet_restart_keeps_a_drain_and_the_roll() {
        let (reg, mut f) = rolling_fleet();
        lease(&mut f, "thinkpad", "api", 2, 1000);
        f.rolls.insert("thinkpad/api".into(), Roll { id: "r1".into(), machine: "thinkpad".into(), service: "api".into(), n: 3, k: 2, phase: "restarting".into(), instance: 2, started: 1, updated: 900, ..Default::default() });
        f.note(RollEvent { at: 900, machine: "thinkpad".into(), service: "api".into(), i: 2, k: 2, n: 3, phase: "restarting".into(), build: Some("a3f8c53".into()) });
        let dir = scratch("rolls");
        write_state(&dir, &serde_json::to_vec_pretty(&f).unwrap()).unwrap();
        let back = load(&dir);
        assert!(back.draining("thinkpad", "api", 2));
        assert_eq!(back.upstreams(&reg, false)["api"], ["10.66.0.3:4000", "10.66.0.3:4013"]);
        assert_eq!(back.rolls["thinkpad/api"].phase, "restarting");
        assert!(back.rolls["thinkpad/api"].active(950));
        assert!(!back.rolls["thinkpad/api"].active(900 + ROLL_STALE_SECS), "a roll nobody touched for 10 minutes isn't active");
        assert_eq!(back.events.len(), 1);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn the_event_ring_keeps_the_last_200() {
        let mut f = Fleet::default();
        for at in 0..250 {
            f.note(RollEvent { at, ..Default::default() });
        }
        assert_eq!(f.events.len(), EVENTS_KEPT);
        assert_eq!(f.events.front().map(|e| e.at), Some(50));
    }

    #[test]
    fn a_roll_request_is_checked_before_anything_moves() {
        let ok = |j: &str| roll_problem(&serde_json::from_str::<RollReq>(j).unwrap());
        assert_eq!(ok(r#"{"roll":"r-1","service":"api","i":2,"k":2,"n":3,"phase":"restarting","from":"a3f8c53","to":"9d01e22"}"#), None);
        assert_eq!(ok(r#"{"service":"events","i":1,"phase":"done"}"#), None);
        assert!(ok(r#"{"service":"agent","i":1,"phase":"restarting"}"#).is_some());
        assert!(ok(r#"{"service":"api","i":9,"phase":"restarting"}"#).is_some());
        assert!(ok(r#"{"service":"api","i":1,"phase":"exploding"}"#).is_some());
        assert!(count_problem(&serde_json::from_str::<RollReq>(r#"{"service":"api","i":1,"k":4,"n":3,"phase":"done"}"#).unwrap()).is_some());
        assert!(count_problem(&serde_json::from_str::<RollReq>(r#"{"service":"api","i":1,"k":1,"n":9,"phase":"done"}"#).unwrap()).is_some());
        assert!(ok(r#"{"service":"api","i":1,"phase":"done","to":"$(reboot)"}"#).is_some());
        assert!(ok(r#"{"roll":"a/b","service":"api","i":1,"phase":"done"}"#).is_some());
    }

    #[test]
    fn an_instance_above_the_registered_count_is_a_conflict_and_a_bad_body_is_not() {
        let (_, f) = rolling_fleet();
        let req = |j: &str| serde_json::from_str::<RollReq>(j).unwrap();
        assert_eq!(roll_refusal(&f, "thinkpad", &req(r#"{"roll":"t1","service":"api","i":2,"k":2,"n":3,"phase":"restarting"}"#)), None);
        let (status, why) = roll_refusal(&f, "thinkpad", &req(r#"{"roll":"t1","service":"api","i":4,"k":4,"n":3,"phase":"restarting"}"#)).unwrap();
        assert_eq!(status, StatusCode::CONFLICT, "{why}");
        assert!(why.contains("api-4 isn't registered"), "{why}");
        assert_eq!(roll_refusal(&f, "thinkpad", &req(r#"{"service":"api","i":4,"phase":"done"}"#)).map(|r| r.0), Some(StatusCode::CONFLICT));
        assert_eq!(roll_refusal(&f, "elsewhere", &req(r#"{"service":"api","i":1,"phase":"restarting"}"#)).map(|r| r.0), Some(StatusCode::CONFLICT));
        assert_eq!(roll_refusal(&f, "thinkpad", &req(r#"{"service":"api","i":9,"phase":"restarting"}"#)).map(|r| r.0), Some(StatusCode::BAD_REQUEST));
        assert_eq!(roll_refusal(&f, "thinkpad", &req(r#"{"service":"agent","i":1,"phase":"restarting"}"#)).map(|r| r.0), Some(StatusCode::BAD_REQUEST));
        assert_eq!(roll_refusal(&f, "thinkpad", &req(r#"{"service":"api","i":2,"k":3,"n":2,"phase":"restarting"}"#)).map(|r| r.0), Some(StatusCode::BAD_REQUEST));
    }

    #[test]
    fn a_route_is_found_by_any_dial_fleet_could_have_pushed() {
        let ips = vec!["10.66.0.3".to_owned()];
        assert_eq!(dial_service("10.66.0.3:4013", &ips).map(|s| s.name), Some("api"));
        assert_eq!(dial_service("10.66.0.3:4022", &ips).map(|s| s.name), Some("chat"));
        assert_eq!(dial_service("10.66.0.3:4101", &ips).map(|s| s.name), Some("events"));
        assert_eq!(dial_service("api-3:4000", &ips).map(|s| s.name), Some("api"));
        assert_eq!(dial_service("events-2:4100", &ips).map(|s| s.name), Some("events"));
        assert_eq!(dial_service("10.66.0.9:4013", &ips).map(|s| s.name), None, "not a paired address");
        assert_eq!(dial_service("10.66.0.3:4301", &ips).map(|s| s.name), None, "node-ctl is never an upstream");
        assert_eq!(dial_service("voice:7881", &ips).map(|s| s.name), None);
        assert_eq!(dial_service("api-9:4000", &ips).map(|s| s.name), None);
        let servers = json!({ "srv0": { "routes": [ { "handle": [ { "handler": "reverse_proxy", "upstreams": [ { "dial": "10.66.0.3:4000" }, { "dial": "10.66.0.3:4012" }, { "dial": "10.66.0.3:4013" } ] } ] } ] } });
        let plan = plan_caddy(&servers, &BTreeMap::new(), &ips);
        assert_eq!(plan, vec![("/srv0/routes/0/handle/0/upstreams".to_owned(), json!([{ "dial": "api:4000" }]))], "a route with no hub dial is still fleet's, and goes back to the hub");
    }

    #[test]
    fn handle_errors_is_never_rewritten() {
        let servers = json!({ "srv0": {
            "routes": [ { "handle": [ { "handler": "reverse_proxy", "upstreams": [ { "dial": "api:4000" } ] } ] } ],
            "errors": { "routes": [ { "handle": [ { "handler": "reverse_proxy", "upstreams": [ { "dial": "api:4000" } ] } ] } ] }
        } });
        let mut want = BTreeMap::new();
        want.insert("api", vec!["10.66.0.3:4000".to_owned()]);
        let plan = plan_caddy(&servers, &want, &["10.66.0.3".to_owned()]);
        assert!(!plan.is_empty());
        assert!(plan.iter().all(|(p, _)| p.starts_with("/srv0/routes/")), "{plan:?}");
        let next = apply_plan(&servers, &plan).unwrap();
        assert_eq!(next["srv0"]["errors"], servers["srv0"]["errors"]);
    }

    #[test]
    fn a_tier_is_spread_by_least_conn_with_a_short_dial() {
        assert_eq!(load_balancing()["selection_policy"]["policy"], "least_conn");
        assert_eq!(load_balancing()["try_duration"], 2_000_000_000u64);
        assert_eq!(transport(None), json!({ "protocol": "http", "dial_timeout": 1_000_000_000u64 }));
        let mine = json!({ "protocol": "http", "read_buffer_size": 4096 });
        assert_eq!(transport(Some(&mine)), json!({ "protocol": "http", "read_buffer_size": 4096, "dial_timeout": 1_000_000_000u64 }), "a transport the Caddyfile set keeps its fields");
    }

    #[test]
    fn only_a_get_without_a_body_is_sent_again() {
        let servers = json!({ "s": { "routes": [ { "handle": [ { "handler": "reverse_proxy", "upstreams": [ { "dial": "api:4000" } ], "load_balancing": { "selection_policy": { "policy": "least_conn" }, "try_duration": 2_000_000_000u64, "try_interval": 250_000_000u64 } } ] } ] } });
        let want = BTreeMap::from([("api", vec!["10.66.0.2:4000".to_owned()])]);
        let next = apply_plan(&servers, &plan_caddy(&servers, &want, &["10.66.0.2".to_owned()])).unwrap();
        let api = &next["s"]["routes"][0]["handle"][0];
        assert_eq!(api["load_balancing"]["retry_match"], json!([{ "method": ["GET"], "header": { "Content-Length": ["0"] } }]));
        assert_eq!(api["request_buffers"], 1, "caddy writes Content-Length: 0 on a request without a body only when it buffers");
    }

    #[test]
    fn the_hub_counts_come_from_its_env() {
        let env: BTreeMap<&str, &str> = [("API_REPLICAS", "3"), ("CHAT_REPLICAS", "9"), ("EVENTS_REPLICAS", "x")].into();
        let get = |k: &str| env.get(k).map(|v| v.to_string());
        let r = hub_replicas(&get);
        assert_eq!(r, [("api".to_owned(), 3), ("chat".to_owned(), 1), ("events".to_owned(), 1)].into());
        let f = Fleet { hub_replicas: r, ..Default::default() };
        assert_eq!(f.hub_keys(), ["api", "api-2", "api-3", "chat", "events"].map(String::from).into());
        assert!(f.hub_healthy("api", 1), "the hub's first instance counts before fleet has checked it");
        assert!(!f.hub_healthy("api", 2), "an extra one only once it passed");
    }

    #[test]
    fn a_registration_keeps_only_the_checks_of_its_instances() {
        let mut i = with_instances(&["api", "agent", "events"], &[("api", 2)], &["api", "api-2", "api-3", "events", "chat"]);
        let keep = i.check_keys();
        i.checks.retain(|k, _| keep.contains(k));
        assert_eq!(i.checks.keys().cloned().collect::<Vec<_>>(), ["api", "api-2", "events"]);
    }

    #[test]
    fn an_api_without_published_pages_is_not_ready() {
        assert!(read_probe(200, r#"{"ok":true,"pages":true,"build":"a3f8c53"}"#).ok);
        assert!(!read_probe(200, r#"{"ok":true,"pages":false,"build":"c1223e4"}"#).ok, "pages not published yet");
        assert!(!read_probe(200, r#"{"ok":false,"pages":true}"#).ok);
        assert!(!read_probe(503, "").ok);
        assert!(!read_probe(200, "ok").ok, "a health answer must say ok: true");
        assert!(!read_probe(200, r#"{"pages":true}"#).ok);
        assert_eq!(read_probe(200, r#"{"ok":true,"build":"c1223e4"}"#).build.as_deref(), Some("c1223e4"));
    }

    #[test]
    fn a_failed_outside_check_takes_no_api_out() {
        let checks = crate::outside::Checks::default();
        for _ in 0..50 {
            checks.picture.heard(Some(false));
            checks.human.heard(Some(false));
        }
        let mut answer = json!({ "ok": true, "pages": true, "s3": true, "build": "a3f8c53" });
        let without = read_probe(200, &answer.to_string());
        answer["outside_checks"] = json!(checks.told());
        let with = read_probe(200, &answer.to_string());
        assert!(with.ok && with.why.is_none());
        assert_eq!((with.build, with.storage), (without.build, without.storage));
    }

    #[test]
    fn a_node_on_an_older_image_than_the_hub_is_flagged() {
        let mut info = NodeInfo { agent: Check { build: Some("c1223e4".into()), ..healthy() }, ..Default::default() };
        info.checks.insert("api".into(), Check { build: Some("a3f8c53".into()), ..healthy() });
        info.checks.insert("events".into(), Check { build: Some("c1223e4".into()), ..healthy() });
        let stale = stale_builds(&info, "a3f8c53");
        assert_eq!(stale.keys().map(String::as_str).collect::<Vec<_>>(), ["agent", "events"]);
        assert_eq!(stale["events"], "c1223e4");
        assert!(stale_builds(&info, "dev").is_empty());
        info.agent.build = Some("a3f8c53".into());
        info.checks.get_mut("events").unwrap().build = Some("a3f8c53".into());
        assert!(stale_builds(&info, "a3f8c53").is_empty());
    }

    #[test]
    fn registry_priority_defaults_to_behind_the_hub() {
        let r = parse_registry("a\t10.66.0.2\tK=\tyes\t1\nb\t10.66.0.3\tK=\tyes\t1\tno\t3\nc\t10.66.0.4\tK=\tyes\t1\tno\t100\nd\t10.66.0.5\tK=\tyes\t1\tno\tx\ne\t10.66.0.6\tK=\tyes\t1\tno\t150\n");
        assert_eq!(r.iter().map(|n| n.priority).collect::<Vec<_>>(), [NODE_PRIORITY, 3, NODE_PRIORITY, NODE_PRIORITY, 150]);
    }

    #[test]
    fn every_change_goes_to_caddy_as_one_servers_object() {
        let servers = json!({ "srv0": { "routes": [
            { "handle": [ { "handler": "reverse_proxy", "stream_close_delay": 3_600_000_000_000u64, "upstreams": [ { "dial": "api:4000" } ] } ] },
            { "handle": [ { "handler": "reverse_proxy", "upstreams": [ { "dial": "events:4100" } ] } ] }
        ] }, "a/b~c": { "routes": [ { "handle": [ { "handler": "reverse_proxy", "upstreams": [ { "dial": "chat:4100" } ] } ] } ] } });
        let mut want = BTreeMap::new();
        want.insert("api", vec!["10.66.0.2:4000".to_owned(), HUB_UPSTREAM.to_owned()]);
        want.insert("chat", vec!["10.66.0.2:4100".to_owned(), HUB_UPSTREAM.to_owned()]);
        let plan = plan_caddy(&servers, &want, &["10.66.0.2".to_owned()]);
        assert!(plan.iter().any(|(p, _)| p.starts_with("/a~1b~0c/")), "{plan:?}");
        let next = apply_plan(&servers, &plan).unwrap();
        let api = &next["srv0"]["routes"][0]["handle"][0];
        assert_eq!(api["upstreams"], json!([{ "dial": "10.66.0.2:4000" }, { "dial": "api:4000" }]));
        assert_eq!(api["load_balancing"]["try_duration"], 2_000_000_000u64);
        assert_eq!(api["stream_close_delay"], 3_600_000_000_000u64, "what fleet doesn't own is kept as it was");
        assert_eq!(next["srv0"]["routes"][1], servers["srv0"]["routes"][1]);
        assert_eq!(next["a/b~c"]["routes"][0]["handle"][0]["upstreams"][0]["dial"], "10.66.0.2:4100");
        assert!(plan_caddy(&next, &want, &["10.66.0.2".to_owned()]).is_empty(), "the next round changes nothing");
        assert!(apply_plan(&servers, &[]).is_none(), "nothing to change is no reload");
    }

    #[test]
    fn every_proxy_in_the_caddyfile_keeps_its_sockets_across_a_reload() {
        let root = Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap();
        let text = std::fs::read_to_string(root.join("frontend/Caddyfile")).unwrap();
        let lines: Vec<&str> = text.lines().collect();
        let mut seen = 0;
        for (i, l) in lines.iter().enumerate().filter(|(_, l)| l.trim_start().starts_with("reverse_proxy ")) {
            seen += 1;
            assert!(l.trim_end().ends_with('{'), "line {}: {l}", i + 1);
            let body: Vec<&&str> = lines[i + 1..].iter().take_while(|b| b.trim() != "}").collect();
            assert!(body.iter().any(|b| b.trim() == "stream_close_delay 1h"), "line {}: {l} closes every websocket on each fleet push", i + 1);
        }
        assert!(seen >= 10, "{seen}");
    }

    #[test]
    fn caddy_plan_is_empty_when_nothing_changed() {
        let servers = json!({ "s": { "routes": [ { "handle": [ { "handler": "reverse_proxy", "upstreams": [ { "dial": "api:4000" } ] } ] } ] } });
        assert!(plan_caddy(&servers, &BTreeMap::new(), &[]).is_empty());
    }

    type Asked = Arc<std::sync::Mutex<Vec<String>>>;

    async fn fake_network(up: Arc<AtomicBool>) -> (reqwest::Client, Asked) {
        let asked: Asked = Arc::default();
        let seen = asked.clone();
        let answer = move |uri: Uri| {
            let (seen, up) = (seen.clone(), up.clone());
            async move {
                let host = uri.host().unwrap_or_default().to_owned();
                seen.lock().unwrap().push(format!("{host}:{}", uri.port_u16().unwrap_or(80)));
                let ok = host == "node.fake" && up.load(Ordering::Relaxed);
                (if ok { StatusCode::OK } else { StatusCode::BAD_GATEWAY }, Json(json!({ "ok": ok, "build": "v1" })))
            }
        };
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let proxy = format!("http://{}", listener.local_addr().unwrap());
        tokio::spawn(async move { axum::serve(listener, Router::new().fallback(answer)).await.unwrap() });
        (reqwest::Client::builder().timeout(PROBE_TIMEOUT).proxy(reqwest::Proxy::http(proxy).unwrap()).build().unwrap(), asked)
    }

    fn edge_app(dir: &Path, setting: Option<&str>, http: reqwest::Client) -> App {
        std::fs::create_dir_all(dir).unwrap();
        std::fs::write(dir.join("registry.tsv"), "pc1\tnode.fake\tKEY=\tyes\t1\tno\t10\n").unwrap();
        let get = |k: &str| (k == "FLEET_HUB_HAS_SERVICES").then(|| setting.map(str::to_owned)).flatten();
        let cfg = Config { dir: dir.into(), data: dir.into(), scale_realtime: true, caddy: None, hub_replicas: hub_replicas(&get), hub_has_services: hub_has_services(&get), hub_probe_hosts: BTreeMap::new(), ..config() };
        let mut fleet = Fleet { hub_replicas: cfg.hub_replicas.clone(), ..Default::default() };
        fleet.nodes.insert("pc1".into(), NodeInfo { services: ["api", "chat", "events"].map(String::from).into(), ..Default::default() });
        App {
            fleet: Arc::new(Mutex::new(fleet)),
            nonces: Arc::new(Nonces::default()),
            http: http.clone(),
            ctl_http: http,
            kick: Arc::new(tokio::sync::Notify::new()),
            gate: Arc::new(gate(dir)),
            db: None,
            admins: Vec::new(),
            ready: Arc::new(AtomicBool::new(true)),
            saving: Arc::new(AtomicBool::new(true)),
            save_lock: Arc::new(Mutex::new(())),
            caddy_failing: Arc::default(),
            cfg: Arc::new(cfg),
        }
    }

    async fn what_the_edge_does(name: &str, setting: Option<&str>) -> (Vec<Value>, BTreeSet<String>) {
        let dir = std::env::temp_dir().join(format!("fleet-edge-{name}-{}", std::process::id()));
        let up = Arc::new(AtomicBool::new(true));
        let (http, asked) = fake_network(up.clone()).await;
        let app = edge_app(&dir, setting, http);
        let mut rounds = Vec::new();
        for round in 0..15 {
            up.store(!(5..10).contains(&round), Ordering::Relaxed);
            assert!(check_once(&app).await);
            let reg = registry(&dir).unwrap();
            let f = app.fleet.lock().await;
            let want = f.upstreams(&reg, true);
            let checks: Vec<Value> = f.hub.iter().chain(&f.nodes["pc1"].checks).map(|(k, c)| json!([k, c.healthy, c.fails, c.passes])).collect();
            rounds.push(json!({ "down": site_down(&want, f.hub_healthy("api", 1)), "upstreams": want, "checks": checks }));
        }
        std::fs::remove_dir_all(&dir).unwrap();
        let hosts = asked.lock().unwrap().iter().cloned().collect();
        (rounds, hosts)
    }

    #[tokio::test]
    async fn an_edge_without_services_asks_only_its_nodes_and_routes_the_same() {
        let (as_before, asked_before) = what_the_edge_does("unset", None).await;
        let (rounds, asked) = what_the_edge_does("none", Some("0")).await;
        let own = |hosts: &BTreeSet<String>| hosts.iter().filter(|h| !h.starts_with("node.fake:")).cloned().collect::<Vec<_>>();
        assert_eq!(own(&asked_before), ["api:4000", "chat:4100", "events:4100"], "unset, a hub is still asked for its own services");
        assert_eq!(own(&asked), Vec::<String>::new(), "the edge looks up services it doesn't run");
        assert_eq!(asked.len(), 4, "the node's agent, api, chat and events are still asked: {asked:?}");
        assert_eq!(rounds, as_before, "every round has the same routes, checks and maintenance flag as before");
        let down: Vec<bool> = rounds.iter().map(|r| r["down"] == json!(true)).collect();
        assert_eq!(down.iter().enumerate().filter(|(_, d)| **d).map(|(i, _)| i).collect::<Vec<_>>(), [7, 8, 9, 10], "the maintenance page is on while no node answers");
    }

    #[tokio::test]
    async fn a_service_that_leaves_while_it_is_checked_stays_gone() {
        let dir = scratch("left-while-checked");
        let fleet: Arc<std::sync::Mutex<Option<Arc<Mutex<Fleet>>>>> = Arc::default();
        let seen = fleet.clone();
        let answer = move || {
            let fleet = seen.lock().unwrap().clone().unwrap();
            async move {
                let mut f = fleet.lock().await;
                let info = f.nodes.get_mut("pc1").unwrap();
                info.services.remove("chat");
                info.checks.remove("chat");
                Json(json!({ "ok": true, "build": "v1" }))
            }
        };
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let proxy = format!("http://{}", listener.local_addr().unwrap());
        tokio::spawn(async move { axum::serve(listener, Router::new().fallback(answer)).await.unwrap() });
        let http = reqwest::Client::builder().timeout(PROBE_TIMEOUT).proxy(reqwest::Proxy::http(proxy).unwrap()).build().unwrap();
        let app = edge_app(&dir, Some("0"), http);
        *fleet.lock().unwrap() = Some(app.fleet.clone());
        assert!(check_once(&app).await);
        let checks: Vec<String> = app.fleet.lock().await.nodes["pc1"].checks.keys().cloned().collect();
        let _ = std::fs::remove_dir_all(&dir);
        assert_eq!(checks, ["api", "events"]);
    }

    type Shared = Arc<std::sync::Mutex<Value>>;

    fn edge_routes(api: &[&str], chat: &[&str], events: &[&str]) -> Value {
        let proxy = |dials: &[&str]| json!({ "handle": [{ "handler": "reverse_proxy", "upstreams": dials.iter().map(|d| json!({ "dial": d })).collect::<Vec<_>>() }] });
        json!({ "srv0": { "routes": [proxy(api), proxy(chat), proxy(events), proxy(&["voice:7881"])] } })
    }

    fn pushed_by_fleet() -> Value {
        edge_routes(&["node.fake:4000", "node.fake:4012", "node.fake:4013"], &["node.fake:4100"], &["node.fake:4101"])
    }

    fn fresh_from_the_caddyfile() -> Value {
        edge_routes(&["node.fake:4000", "node.fake:4012", "node.fake:4013", "api:4000"], &["node.fake:4100", "chat:4100"], &["node.fake:4101", "events:4100"])
    }

    fn dialed(servers: &Value) -> Vec<String> {
        servers["srv0"]["routes"].as_array().unwrap().iter().flat_map(|r| r["handle"][0]["upstreams"].as_array().unwrap()).map(|u| u["dial"].as_str().unwrap().to_owned()).collect()
    }

    fn fake_caddy(sock: &Path, servers: Value) -> (Shared, Arc<std::sync::Mutex<Vec<String>>>) {
        let now: Shared = Arc::new(std::sync::Mutex::new(servers));
        let pushed: Arc<std::sync::Mutex<Vec<String>>> = Arc::default();
        let (read, write, log) = (now.clone(), now.clone(), pushed.clone());
        let admin = Router::new().route(
            SERVERS,
            get(move || async move { Json(read.lock().unwrap().clone()) }).patch(move |Json(next): Json<Value>| async move {
                log.lock().unwrap().extend(dialed(&next));
                *write.lock().unwrap() = next;
            }),
        );
        let listener = tokio::net::UnixListener::bind(sock).unwrap();
        tokio::spawn(async move { axum::serve(listener, admin).await.unwrap() });
        (now, pushed)
    }

    async fn moody_caddy(sock: &Path, servers: Value) -> (Arc<std::sync::Mutex<(u16, u16)>>, Shared) {
        let mood = Arc::new(std::sync::Mutex::new((200, 200)));
        let held: Shared = Arc::new(std::sync::Mutex::new(servers));
        let (reads, writes, read, write) = (mood.clone(), mood.clone(), held.clone(), held.clone());
        let say = |code: u16, body: Value| (StatusCode::from_u16(code).unwrap(), Json(body)).into_response();
        let admin = Router::new().route(
            SERVERS,
            get(move || async move {
                let code = reads.lock().unwrap().0;
                say(code, if code == 200 { read.lock().unwrap().clone() } else { json!({ "error": "sekret words" }) })
            })
            .patch(move |Json(next): Json<Value>| async move {
                let code = writes.lock().unwrap().1;
                if code == 200 {
                    *write.lock().unwrap() = next;
                }
                say(code, json!({ "error": "sekret words" }))
            }),
        );
        let listener = tokio::net::UnixListener::bind(sock).unwrap();
        tokio::spawn(async move { axum::serve(listener, admin).await.unwrap() });
        (mood, held)
    }

    async fn asked_health(app: &App) -> Value {
        let r = own_health(State(app.clone())).await;
        assert_eq!(r.status(), StatusCode::OK, "docker and deploy.sh read only this code");
        let v: Value = serde_json::from_slice(&axum::body::to_bytes(r.into_body(), MAX_BODY).await.unwrap()).unwrap();
        assert_eq!((&v["ok"], v["build"].is_string()), (&json!(true), true), "what was there stays as it was: {v}");
        v
    }

    fn step(i: u8, phase: &str) -> RollReq {
        serde_json::from_value(json!({ "roll": "r1", "service": "api", "i": i, "k": 1, "n": 3, "phase": phase })).unwrap()
    }

    type Says = &'static [Option<bool>];
    type Answers = Arc<std::sync::Mutex<BTreeMap<u16, (Says, usize)>>>;

    const HAS: Says = &[Some(true)];
    const NONE: Says = &[Some(false)];
    const SILENT: Says = &[None];

    fn say(answers: &Answers, by_instance: [Says; 3]) {
        *answers.lock().unwrap() = [4000, 4012, 4013].into_iter().zip(by_instance.map(|says| (says, 0))).collect();
    }

    async fn storage_by_port(answers: Answers) -> reqwest::Client {
        let answer = move |uri: Uri| {
            let s3 = answers.lock().unwrap().get_mut(&uri.port_u16().unwrap_or(80)).and_then(|(says, asked)| {
                *asked += 1;
                says[(*asked - 1).min(says.len() - 1)]
            });
            async move { Json(json!({ "ok": true, "s3": s3, "build": "v1" })) }
        };
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let proxy = format!("http://{}", listener.local_addr().unwrap());
        tokio::spawn(async move { axum::serve(listener, Router::new().fallback(answer)).await.unwrap() });
        reqwest::Client::builder().timeout(PROBE_TIMEOUT).proxy(reqwest::Proxy::http(proxy).unwrap()).build().unwrap()
    }

    async fn three_apis(name: &str, by_instance: [Says; 3]) -> (std::path::PathBuf, App, Answers) {
        let dir = scratch(&format!("storage-{name}"));
        let answers = Answers::default();
        say(&answers, by_instance);
        let app = edge_app(&dir, Some("0"), storage_by_port(answers.clone()).await);
        app.fleet.lock().await.nodes.insert("pc1".into(), with_instances(&["api"], &[("api", 3)], &["api", "api-2", "api-3"]));
        (dir, app, answers)
    }

    async fn asked(app: &App, i: u8, phase: &str) -> (StatusCode, Value) {
        let r = roll_step(app, "pc1", Some("node.fake"), step(i, phase)).await;
        (r.status(), serde_json::from_slice(&axum::body::to_bytes(r.into_body(), MAX_BODY).await.unwrap()).unwrap())
    }

    #[tokio::test]
    async fn a_rolled_api_without_storage_is_refused_only_while_another_has_it() {
        let cases = [
            ("broken", [HAS, NONE, HAS], "done", StatusCode::CONFLICT),
            ("last-old", [NONE, NONE, HAS], "done", StatusCode::CONFLICT),
            ("outage", [NONE, NONE, NONE], "done", StatusCode::OK),
            ("fine", [HAS, HAS, HAS], "done", StatusCode::OK),
            ("others-lost-it", [NONE, HAS, NONE], "done", StatusCode::OK),
            ("says-nothing", [HAS, SILENT, HAS], "done", StatusCode::OK),
            ("back-to-old", [HAS, NONE, HAS], "rolled-back", StatusCode::OK),
            ("last-with-it", [NONE, HAS, NONE], "restarting", StatusCode::OK),
            ("one-more-has-it", [NONE, HAS, HAS], "restarting", StatusCode::OK),
            ("none-has-it", [NONE, NONE, NONE], "restarting", StatusCode::OK),
            ("others-silent", [SILENT, HAS, SILENT], "restarting", StatusCode::OK),
        ];
        let runs = cases.map(|(name, by_instance, phase, want)| async move {
            let (dir, app, _) = three_apis(name, by_instance).await;
            let (status, said) = asked(&app, 2, phase).await;
            assert_eq!(status, want, "{name}");
            if want == StatusCode::CONFLICT {
                assert_eq!(said["error"], json!("api-2 has no storage while another api has it"), "{name}");
            }
            let _ = std::fs::remove_dir_all(&dir);
        });
        futures_util::future::join_all(runs).await;
    }

    #[tokio::test]
    async fn a_roll_stops_only_at_the_api_that_lost_storage() {
        const OK: StatusCode = StatusCode::OK;
        const NO: StatusCode = StatusCode::CONFLICT;
        const BLINKS: Says = &[Some(false), Some(false), Some(false), Some(true), Some(false)];
        const ONE_SLOW: Says = &[Some(false), Some(true)];
        let cases = [
            ("only-holder-kept-it", 1, [HAS, NONE, NONE], [HAS, NONE, NONE], OK),
            ("only-holder-lost-it", 1, [HAS, NONE, NONE], [NONE, NONE, NONE], NO),
            ("repaired", 2, [HAS, NONE, NONE], [HAS, HAS, NONE], OK),
            ("not-repaired", 2, [HAS, NONE, HAS], [HAS, NONE, HAS], OK),
            ("broken-build", 2, [HAS, HAS, HAS], [HAS, NONE, HAS], NO),
            ("one-slow-answer-is-not-none", 2, [HAS, ONE_SLOW, HAS], [HAS, NONE, HAS], NO),
            ("others-slow-once", 2, [ONE_SLOW, HAS, ONE_SLOW], [NONE, NONE, NONE], OK),
            ("died-in-the-middle", 2, [HAS, HAS, HAS], [NONE, NONE, NONE], OK),
            ("outage", 2, [NONE, NONE, NONE], [NONE, NONE, NONE], OK),
            ("flapping", 2, [HAS, HAS, HAS], [HAS, BLINKS, HAS], OK),
            ("only-holder-flapping", 2, [NONE, HAS, NONE], [NONE, BLINKS, NONE], OK),
            ("said-nothing-before", 2, [HAS, SILENT, HAS], [HAS, NONE, HAS], NO),
        ];
        let runs = cases.map(|(name, i, before, after, want)| async move {
            let (dir, app, answers) = three_apis(name, before).await;
            let began = std::time::Instant::now();
            let (drained, why) = asked(&app, i, "restarting").await;
            assert!(began.elapsed() < Duration::from_secs(10), "{name}: the callers wait 30 s");
            say(&answers, after);
            let (done, said) = asked(&app, i, "done").await;
            if done == NO {
                let back = asked(&app, i, "rolled-back").await;
                assert_eq!(back.0, OK, "{name}: {}", back.1);
            }
            let _ = std::fs::remove_dir_all(&dir);
            let wrong = ((drained, done) != (OK, want)).then(|| format!("{name}: restarting {drained} {why}, done {done} {said}"));
            (said, wrong)
        });
        let (said, wrong): (Vec<Value>, Vec<Option<String>>) = futures_util::future::join_all(runs).await.into_iter().unzip();
        assert_eq!(wrong.into_iter().flatten().collect::<Vec<_>>(), Vec::<String>::new());
        assert_eq!(said[1]["error"], json!("api was the only api with storage and came back without it"));
        assert_eq!(said[4]["error"], json!("api-2 has no storage while another api has it"));
    }

    #[tokio::test]
    async fn a_drain_keeps_what_was_true_when_it_began() {
        let (dir, app, answers) = three_apis("asked-again", [NONE, HAS, NONE]).await;
        let noted = || async { load(&dir).drains["pc1/api-2"].before.clone() };
        let only = StorageBefore { had_storage: Some(true), only_storage: true };
        assert_eq!(asked(&app, 2, "restarting").await.0, StatusCode::OK);
        assert_eq!(noted().await, only);
        say(&answers, [HAS, NONE, HAS]);
        assert_eq!(asked(&app, 2, "restarting").await.0, StatusCode::OK);
        assert_eq!(noted().await, only, "asked again after the restart");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn an_older_and_a_newer_fleet_read_each_others_drains() {
        #[derive(Serialize, Deserialize)]
        struct OlderLease {
            machine: String,
            service: String,
            i: u8,
            roll: String,
            since: i64,
            until: i64,
        }
        #[derive(Serialize, Deserialize)]
        struct OlderFleet {
            drains: BTreeMap<String, OlderLease>,
        }
        let dir = scratch("older-lease");
        let mut f = Fleet::default();
        lease(&mut f, "pc1", "api", 2, 1000);
        f.drains.get_mut("pc1/api-2").unwrap().before = StorageBefore { had_storage: Some(true), only_storage: true };
        write_state(&dir, &serde_json::to_vec(&f).unwrap()).unwrap();
        assert_eq!(load(&dir).drains, f.drains);
        let older: OlderFleet = serde_json::from_slice(&std::fs::read(dir.join(STATE_FILE)).unwrap()).unwrap();
        assert_eq!(older.drains["pc1/api-2"].until, 1000);
        write_state(&dir, &serde_json::to_vec(&older).unwrap()).unwrap();
        let back = load(&dir);
        assert!(!back.lost && back.draining("pc1", "api", 2));
        assert_eq!(back.drains["pc1/api-2"].before, StorageBefore::default(), "no note, so done asks the others");
        let _ = std::fs::remove_dir_all(&dir);
    }

    async fn edge_with_caddy(dir: &Path) -> App {
        let (http, _) = fake_network(Arc::new(AtomicBool::new(true))).await;
        let app = edge_app(dir, Some("0"), http);
        let cfg = Config { dir: dir.into(), data: dir.into(), scale_realtime: true, hub_replicas: BTreeMap::new(), hub_has_services: false, hub_probe_hosts: BTreeMap::new(), caddy: Some(dir.join("a.sock").display().to_string()), maint_flag: None, ..config() };
        let mut fleet = Fleet::default();
        fleet.nodes.insert("pc1".into(), with_instances(&["api", "chat", "events"], &[("api", 3)], &["api", "api-2", "api-3", "chat", "events"]));
        App { cfg: Arc::new(cfg), fleet: Arc::new(Mutex::new(fleet)), ..app }
    }

    #[tokio::test]
    async fn a_drain_that_starts_while_caddy_answers_is_in_the_plan() {
        let dir = scratch("drain-while-asked");
        let app = edge_with_caddy(&dir).await;
        let held: Shared = Arc::new(std::sync::Mutex::new(pushed_by_fleet()));
        let (fleet, read, write) = (app.fleet.clone(), held.clone(), held.clone());
        let admin = Router::new().route(
            SERVERS,
            get(move || async move {
                lease(&mut *fleet.lock().await, "pc1", "api", 2, now() + LEASE_SECS);
                Json(read.lock().unwrap().clone())
            })
            .patch(move |Json(next): Json<Value>| async move { *write.lock().unwrap() = next }),
        );
        let listener = tokio::net::UnixListener::bind(dir.join("a.sock")).unwrap();
        tokio::spawn(async move { axum::serve(listener, admin).await.unwrap() });
        assert!(matches!(push_caddy(&app).await, Some(Ok(()))));
        let routed = dialed(&held.lock().unwrap());
        assert!(routed.contains(&"node.fake:4000".to_owned()) && !routed.contains(&"node.fake:4012".to_owned()), "{routed:?}");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn fleets_health_says_when_caddy_refuses_its_changes_and_since_when() {
        let dir = scratch("refused");
        let (mood, held) = moody_caddy(&dir.join("a.sock"), pushed_by_fleet()).await;
        let app = edge_with_caddy(&dir).await;
        sync_caddy(&app).await;
        assert_eq!(asked_health(&app).await["caddy_failing"], Value::Null, "caddy takes everything");
        let before = now();
        for (answers, why) in [((200, 403), "PATCH answered 403"), ((500, 200), "GET answered 500")] {
            *mood.lock().unwrap() = answers;
            let routed = dialed(&held.lock().unwrap());
            let r = roll_step(&app, "pc1", None, step(2, "restarting")).await;
            assert_eq!(r.status(), StatusCode::OK, "what a roll step answers is as before");
            let failing = asked_health(&app).await["caddy_failing"].clone();
            assert_eq!(dialed(&held.lock().unwrap()), routed, "caddy still sends visitors to api-2");
            assert_eq!(failing["why"], json!(why), "fleet says all is well while caddy refuses its changes: {failing}");
            assert!(failing["since"].as_i64().is_some_and(|s| (before..=now()).contains(&s)), "{failing}");
        }
        let since = asked_health(&app).await["caddy_failing"]["since"].clone();
        tokio::time::sleep(Duration::from_millis(1100)).await;
        *mood.lock().unwrap() = (200, 412);
        sync_caddy(&app).await;
        assert_eq!(asked_health(&app).await["caddy_failing"], json!({ "since": since, "why": "GET answered 500" }), "a push that has to be planned again settles nothing");
        *mood.lock().unwrap() = (200, 403);
        sync_caddy(&app).await;
        assert_eq!(asked_health(&app).await["caddy_failing"], json!({ "since": since, "why": "PATCH answered 403" }), "since is when it began");
        *mood.lock().unwrap() = (200, 200);
        sync_caddy(&app).await;
        assert!(!dialed(&held.lock().unwrap()).contains(&"node.fake:4012".to_owned()));
        assert_eq!(asked_health(&app).await["caddy_failing"], Value::Null, "the next good push clears it");
        *held.lock().unwrap() = Value::Null;
        sync_caddy(&app).await;
        assert_eq!(asked_health(&app).await["caddy_failing"]["why"], json!("GET answered no servers"));
        *held.lock().unwrap() = pushed_by_fleet();
        *mood.lock().unwrap() = (200, 403);
        sync_caddy(&app).await;
        assert_eq!(asked_health(&app).await["caddy_failing"]["why"], json!("PATCH answered 403"));
        app.fleet.lock().await.drains.clear();
        *held.lock().unwrap() = {
            let fresh = pushed_by_fleet();
            let want = app.fleet.lock().await.upstreams(&registry(&dir).unwrap(), true);
            apply_plan(&fresh, &plan_caddy(&fresh, &want, &["node.fake".to_owned()])).unwrap()
        };
        sync_caddy(&app).await;
        assert_eq!(asked_health(&app).await["caddy_failing"], Value::Null, "caddy already has what fleet wants, so nothing is being refused");
        std::fs::remove_file(dir.join("a.sock")).unwrap();
        sync_caddy(&app).await;
        assert!(asked_health(&app).await["caddy_failing"]["why"].as_str().is_some_and(|w| w.starts_with("GET: ")), "a caddy that doesn't answer at all");
        let _ = std::fs::remove_dir_all(&dir);
    }

    async fn edge_after_a_restart(dir: &Path, up: Arc<AtomicBool>, priority: u16) -> App {
        let (http, _) = fake_network(up).await;
        let app = edge_app(dir, Some("0"), http);
        std::fs::write(dir.join("registry.tsv"), format!("pc1\tnode.fake\tKEY=\tyes\t1\tno\t{priority}\n")).unwrap();
        let cfg = Config { dir: dir.into(), data: dir.into(), scale_realtime: true, hub_replicas: BTreeMap::new(), hub_has_services: false, hub_probe_hosts: BTreeMap::new(), caddy: Some(dir.join("a.sock").display().to_string()), maint_flag: Some(dir.join("down")), ..config() };
        let app = App { cfg: Arc::new(cfg), fleet: Arc::new(Mutex::new(load(dir))), ready: Arc::new(AtomicBool::new(false)), ..app };
        save(&app).await;
        tokio::spawn(check_loop(app.clone()));
        tokio::spawn(sync_loop(app.clone()));
        app
    }

    async fn until(what: &str, done: impl Fn() -> bool) {
        for _ in 0..200 {
            if done() {
                return;
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
        panic!("never happened: {what}");
    }

    const HUB_DIALS: [&str; 3] = ["api:4000", "chat:4100", "events:4100"];

    async fn keeps_the_node_routed(name: &str, state: Option<&str>, routes: Value, priority: u16) {
        let dir = scratch(name);
        if let Some(text) = state {
            std::fs::write(dir.join(STATE_FILE), text).unwrap();
        }
        let up = Arc::new(AtomicBool::new(true));
        let (now, pushed) = fake_caddy(&dir.join("a.sock"), routes);
        let app = edge_after_a_restart(&dir, up.clone(), priority).await;
        let hub_pushed = || pushed.lock().unwrap().iter().filter(|d| HUB_DIALS.contains(&d.as_str())).cloned().collect::<BTreeSet<_>>();
        tokio::time::sleep(CHECK_EVERY * 3).await;
        assert_eq!(hub_pushed(), BTreeSet::new(), "{name}: the site was sent to services the edge doesn't run");
        assert!(!dir.join("down").exists(), "{name}: the maintenance page is on while the node is healthy");
        assert!(app.ready.load(Ordering::Relaxed), "{name}");
        assert_eq!(dialed(&now.lock().unwrap()), dialed(&pushed_by_fleet()), "{name}");
        up.store(false, Ordering::Relaxed);
        until("the maintenance page comes on when the node is really down", || dir.join("down").exists() && hub_pushed().len() == 3).await;
        up.store(true, Ordering::Relaxed);
        until("the node is routed again and the maintenance page goes", || !dir.join("down").exists() && dialed(&now.lock().unwrap()) == dialed(&pushed_by_fleet())).await;
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn an_edge_that_lost_its_state_keeps_the_site_on_the_node() {
        tokio::join!(
            keeps_the_node_routed("gone", None, pushed_by_fleet(), AHEAD),
            keeps_the_node_routed("cut", Some("{\"nodes\": {\"pc1\": {\"serv"), pushed_by_fleet(), AHEAD),
            keeps_the_node_routed("empty", Some(""), pushed_by_fleet(), AHEAD),
            keeps_the_node_routed("reload", None, fresh_from_the_caddyfile(), AHEAD),
            keeps_the_node_routed("behind", None, pushed_by_fleet(), NODE_PRIORITY),
        );
    }

    #[tokio::test]
    async fn an_edge_that_lost_its_state_still_shows_the_maintenance_page_while_the_node_is_down() {
        let on_already = async {
            let dir = scratch("dead");
            std::fs::write(dir.join("down"), "x").unwrap();
            let _caddy = fake_caddy(&dir.join("a.sock"), fresh_from_the_caddyfile());
            let app = edge_after_a_restart(&dir, Arc::new(AtomicBool::new(false)), AHEAD).await;
            for _ in 0..80 {
                assert!(dir.join("down").exists(), "the maintenance page went away while the node is down");
                tokio::time::sleep(Duration::from_millis(100)).await;
            }
            assert!(app.ready.load(Ordering::Relaxed));
            let _ = std::fs::remove_dir_all(&dir);
        };
        let without_caddys_answer = async {
            let dir = scratch("mute");
            edge_after_a_restart(&dir, Arc::new(AtomicBool::new(false)), AHEAD).await;
            until("the maintenance page comes on though caddy's admin never answers", || dir.join("down").exists()).await;
            let _ = std::fs::remove_dir_all(&dir);
        };
        let healthy_without_caddys_answer = async {
            let dir = scratch("quiet");
            let app = edge_after_a_restart(&dir, Arc::new(AtomicBool::new(true)), AHEAD).await;
            tokio::time::sleep(CHECK_EVERY * 4).await;
            assert!(!dir.join("down").exists() && !app.ready.load(Ordering::Relaxed), "a node that answers is given time to register");
            let r: RollReq = serde_json::from_value(json!({ "service": "api", "i": 1, "k": 1, "n": 1, "phase": "restarting" })).unwrap();
            app.fleet.lock().await.nodes.get_mut("pc1").unwrap().services.insert("api".into());
            assert_eq!(roll_step(&app, "pc1", None, r).await.status(), StatusCode::CONFLICT, "nothing is drained before fleet knows what runs");
            until("fleet goes on without caddy's answer", || app.ready.load(Ordering::Relaxed)).await;
            let _ = std::fs::remove_dir_all(&dir);
        };
        tokio::join!(on_already, without_caddys_answer, healthy_without_caddys_answer);
    }

    #[test]
    fn only_what_a_trusted_node_still_runs_is_taken_back() {
        let reg = vec![node("pc", "10.66.0.3", true), node("guest", "10.66.0.4", false), node("resting", "10.66.0.5", true), node("told", "10.66.0.6", true)];
        let mut f = Fleet::default();
        f.nodes.insert("resting".into(), NodeInfo { off: true, ..Default::default() });
        let mut told = NodeInfo { services: ["api", "events"].map(String::from).into(), ..Default::default() };
        told.checks.insert("events".into(), Check { fails: 1, ..Default::default() });
        f.nodes.insert("told".into(), told);
        let mut servers = edge_routes(
            &["10.66.0.3:4000", "10.66.0.3:4013", "10.66.0.4:4000", "10.66.0.5:4000", "10.66.0.6:4000", "10.66.0.6:4012", "10.66.0.9:4000", "api:4000"],
            &["10.66.0.6:4100", "chat:4100"],
            &["10.66.0.6:4101", "events:4100"],
        );
        servers["srv0"]["errors"] = edge_routes(&["10.66.0.3:4100"], &[], &[]);
        assert_eq!(take_back(&mut f, &reg, &servers), ["pc/api", "pc/api-3", "told/api"]);
        assert_eq!(f.nodes["pc"].services, ["api"].map(String::from).into());
        assert_eq!(f.nodes["pc"].replicas_of("api"), 3);
        assert!(f.nodes["resting"].services.is_empty(), "a node that said it is off stays off");
        assert!(!f.nodes.contains_key("guest"), "an untrusted node runs nothing here");
        assert_eq!(f.nodes["told"].services, ["api", "events"].map(String::from).into(), "a registration that already came in wins");
        assert!(!f.nodes["told"].checks["events"].healthy, "and so does a check that already ran");
        assert_eq!(f.upstreams(&reg, true).get("api"), Some(&["10.66.0.3:4000", "10.66.0.3:4013", "10.66.0.6:4000"].map(String::from).to_vec()));
        assert_eq!(take_back(&mut Fleet::default(), &reg, &Value::Null), Vec::<String>::new());
    }

    #[test]
    fn a_state_file_says_when_the_registrations_were_lost() {
        let dir = scratch("lost");
        assert!(load(&dir).lost);
        write_state(&dir, &serde_json::to_vec(&load(&dir)).unwrap()).unwrap();
        assert!(load(&dir).lost, "a restart before they are back still knows");
        std::fs::write(dir.join(STATE_FILE), r#"{"nodes":{}}"#).unwrap();
        assert!(!load(&dir).lost, "a file from before this field is a good one");
        std::fs::write(dir.join(STATE_FILE), "{").unwrap();
        assert!(load(&dir).lost);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn an_edge_that_lost_its_state_waits_for_caddy_even_across_another_restart() {
        let dir = scratch("late");
        let up = Arc::new(AtomicBool::new(true));
        edge_after_a_restart(&dir, up.clone(), AHEAD).await;
        tokio::time::sleep(CHECK_EVERY + CHECK_EVERY / 2).await;
        let again = scratch("again");
        std::fs::copy(dir.join(STATE_FILE), again.join(STATE_FILE)).unwrap();
        let (now, pushed) = fake_caddy(&again.join("a.sock"), pushed_by_fleet());
        let app = edge_after_a_restart(&again, up, AHEAD).await;
        tokio::time::sleep(CHECK_EVERY * 3).await;
        assert!(app.ready.load(Ordering::Relaxed));
        assert!(!pushed.lock().unwrap().iter().any(|d| HUB_DIALS.contains(&d.as_str())), "{:?}", pushed.lock().unwrap());
        assert_eq!(dialed(&now.lock().unwrap()), dialed(&pushed_by_fleet()));
        assert!(!again.join("down").exists());
        for d in [dir, again] {
            let _ = std::fs::remove_dir_all(d);
        }
    }

    #[test]
    fn only_the_edge_says_it_has_no_services() {
        let root = Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap();
        let read = |f: &str| std::fs::read_to_string(root.join(f)).unwrap();
        assert!(read("fleet/edge.yml").contains("FLEET_HUB_HAS_SERVICES: ${FLEET_HUB_HAS_SERVICES:-0}\n"));
        assert!(!read("fleet/hub.yml").contains("FLEET_HUB_HAS_SERVICES"));
        let with = |v: Option<&str>| hub_has_services(&|_| v.map(str::to_owned));
        assert!(!with(Some("0")));
        assert!(with(None) && with(Some("1")) && with(Some("false")), "anything but 0 checks the hub as always");
    }
}
