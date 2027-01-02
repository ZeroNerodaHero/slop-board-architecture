use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet, VecDeque};
use std::env;
use std::net::SocketAddr;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, Instant};

use axum::extract::{Query, State};
use axum::http::StatusCode;
use axum::response::{Html, IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use chrono::{DateTime, DurationRound, SecondsFormat, TimeDelta, Utc};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tokio::sync::Mutex;
use tokio::task::JoinSet;

use crate::agent::{round, ApiHealth, ApiRun, Container, Link, Sample};
use crate::github_gate::GitHubGate;
use crate::monitor_events::{Event, Restart, Step};
use crate::monitor_gate::Gate;
use crate::monitor_starts::{clock_step, Starts};
use crate::timings;

const PAGE: &str = include_str!("monitor.html");
const LOGIN: &str = include_str!("monitor-login.html");
const ICON_32: &[u8] = include_bytes!("stats-icon-32.png");
const ICON_180: &[u8] = include_bytes!("stats-icon-180.png");
const STORE_FILE: &str = "monitor.json";
const PROBE_TIMEOUT: Duration = Duration::from_secs(5);
const KEEP_HOURS: usize = 24 * 7;
const KEEP_POLLS: usize = 10;
const POLL_PATH: &str = "/api/health";
const AGENT_PATH: &str = "/health";
const KEEP_ERRORS: usize = 100;
const ERRORS_PULL: usize = 50;
const DEPLOYS_KEEP: usize = 1000;
const DEPLOYS_FRESH: Duration = Duration::from_secs(30);
const DEPLOYS_FULL_EVERY: Duration = Duration::from_secs(600);
const VERSIONS_FRESH: Duration = Duration::from_secs(600);
const FOLLOW_EVERY: Duration = Duration::from_secs(10);
const NEXT_TAG_TRIES: u32 = 4;
const MAIN_COMMITS: usize = 100;
const VERSIONS_KEEP: usize = 300;
const VERSIONS_RECHECK: Duration = Duration::from_secs(30);
const VERSIONS_RETRY: Duration = Duration::from_secs(60);
const VERSIONS_TIMEOUT: Duration = Duration::from_secs(8);
const VERSIONS_REPO: &str = "ZeroNerodaHero/slop-board-architecture";
const REGISTRY: &str = "https://ghcr.io";
const FOLLOW_IMAGES: [&str; 2] = ["nodentity-api", "nodentity-pages"];
const RELEASE_IMAGES: [&str; 4] = ["nodentity-api", "nodentity-pages", "nodentity-voice", "nodentity-slots-runner"];
const BETA_URL: &str = "http://10.66.7.2:14012";
const LIVE_URL: &str = "https://nodentity.xyz";
const LIVE_EVERY: Duration = Duration::from_secs(10);
const LIVE_PAGE_TRIES: u32 = 3;
const LIVE_BACK_ROUNDS: u32 = 5;
const STATS_EVERY: Duration = Duration::from_secs(30);
const NUDGE_EVERY: Duration = Duration::from_secs(10);
pub(crate) const MAX_FLEET_TARGETS: usize = 20;
const METRICS_FILE: &str = "metrics.json";
const METRICS_SAVE_EVERY: Duration = Duration::from_secs(300);
const TIERS: [(&str, i64, usize); 3] = [("1h", 15, 240), ("24h", 120, 720), ("7d", 900, 672)];
const HOST_SERIES: [&str; 20] = ["cpu_pct", "steal_pct", "iowait_pct", "load1", "mem_used", "swap_used", "disk_used", "rx_bps", "tx_bps", "psi_cpu", "psi_memory", "psi_io", "net_ms", "rtt_ms", "server_ms", "lag_ms", "cpu_temp", "core_temp", "cpu_mhz", "throttled"];
const HOT_C: f64 = 90.0;
const COOL_C: f64 = 85.0;
const HOT_FOR: TimeDelta = TimeDelta::seconds(120);
const PUSH_MAX_BYTES: usize = 8 << 20;
const PUSH_KEEP: usize = 240;
const SEEN_KEEP: usize = 2 * PUSH_KEEP;
const CLOCK_AHEAD_MAX: TimeDelta = TimeDelta::minutes(5);
const LIST_LAG: TimeDelta = TimeDelta::seconds(30);
const CONTAINER_SERIES: [&str; 7] = ["cpu_pct", "mem_bytes", "rx_bps", "tx_bps", "read_bps", "write_bps", "pids"];

#[derive(Clone, Serialize, Deserialize, PartialEq)]
struct Target {
    name: String,
    url: String,
    token: Option<String>,
    #[serde(default)]
    off: bool,
    #[serde(default)]
    fleet: bool,
}

impl std::fmt::Debug for Target {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Target")
            .field("name", &self.name)
            .field("url", &self.url)
            .field("token", &self.token.as_ref().map(|_| "<set>"))
            .field("off", &self.off)
            .field("fleet", &self.fleet)
            .finish()
    }
}

const FLEET_EVERY: Duration = Duration::from_secs(30);
const FLEET_FILE: &str = "fleet-targets.json";
const FLEET_NET: &str = "10.66.0.0/16";
const FLEET_AGENT_PORT: u16 = 4300;
const FLEET_API_PORT: u16 = 4000;
const OVERVIEW: [&str; 9] = ["version", "deployed_at", "build", "env", "postgres", "redis", "debug_db", "errors_dropped", "up_secs"];
const FLEET_DROP_AFTER: u32 = 3;

#[derive(Clone, Copy, Debug, PartialEq)]
struct Net {
    base: u32,
    mask: u32,
}

impl Net {
    fn parse(s: &str) -> Option<Net> {
        let (addr, bits) = s.trim().split_once('/')?;
        let ip: std::net::Ipv4Addr = addr.parse().ok()?;
        let bits: u32 = bits.parse().ok().filter(|b| *b <= 32)?;
        let mask = if bits == 0 { 0 } else { u32::MAX << (32 - bits) };
        Some(Net { base: u32::from(ip) & mask, mask })
    }

    fn contains(&self, ip: std::net::Ipv4Addr) -> bool {
        u32::from(ip) & self.mask == self.base
    }
}

struct Config {
    targets: Vec<Target>,
    targets_url: Option<String>,
    targets_token: Option<String>,
    fleet_net: Net,
    probes: Vec<Target>,
    webhook: Option<String>,
    check_every: Duration,
    errors_every: Duration,
    metrics_every: Duration,
    down_after: u32,
    data_dir: PathBuf,
    backup_dir: PathBuf,
    port: u16,
    push_port: Option<u16>,
    build: String,
    version: String,
    hub_ip: Option<String>,
    api_source: Vec<String>,
    versions_from: Option<String>,
    follow: bool,
    stats_follow: bool,
    registry: String,
    live: LiveCfg,
}

#[derive(Clone)]
struct LiveCfg {
    on: bool,
    beta_url: String,
    live_url: String,
    every: Duration,
    settle: Duration,
    tries: u32,
    trains: Option<crate::live_train::Cfg>,
}

impl Default for LiveCfg {
    fn default() -> LiveCfg {
        LiveCfg { on: false, beta_url: BETA_URL.into(), live_url: LIVE_URL.into(), every: LIVE_EVERY, settle: Duration::from_secs(5), tries: 24, trains: None }
    }
}

#[derive(Clone)]
struct App {
    cfg: Arc<Config>,
    targets: Arc<std::sync::RwLock<Arc<Vec<Target>>>>,
    machines: Arc<std::sync::RwLock<HashMap<String, Machine>>>,
    rolls: Arc<std::sync::RwLock<Value>>,
    store: Arc<Mutex<Store>>,
    round: Arc<Mutex<()>>,
    metrics: Arc<Mutex<HashMap<String, History>>>,
    faults: Arc<Mutex<crate::fault_log::Log>>,
    started: Instant,
    boxes: reqwest::Client,
    fleet_http: reqwest::Client,
    reach: reqwest::Client,
    hooks: reqwest::Client,
    gate: Arc<Gate>,
    github: Arc<GitHubGate>,
    tickets: Arc<crate::monitor_mod::Tickets>,
    deploy_log: Arc<Mutex<DeployCache>>,
    versions: Arc<Mutex<VersionCache>>,
    repo: Arc<Mutex<crate::monitor_git::Repo>>,
    slots: Arc<crate::slot_ctl::Ctl>,
    follow_alerts: Arc<crate::monitor_follow_alerts::Alerts>,
    wake: Arc<Wake>,
}

#[derive(Default)]
struct Wake {
    follow: tokio::sync::Notify,
    live: tokio::sync::Notify,
    nudged: std::sync::Mutex<Option<Instant>>,
}

#[derive(Serialize, Deserialize, Default)]
#[serde(default)]
struct Store {
    targets: Vec<TargetState>,
    probes: Vec<TargetState>,
}

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Debug, Default)]
#[serde(rename_all = "lowercase")]
enum Status {
    #[default]
    Unknown,
    Up,
    Down,
    Off,
}

#[derive(Serialize, Deserialize, Clone, Default)]
#[serde(default)]
struct TargetState {
    name: String,
    url: String,
    status: Status,
    since: Option<DateTime<Utc>>,
    failures: u32,
    failing_since: Option<DateTime<Utc>>,
    checked_at: Option<DateTime<Utc>>,
    last_ok: Option<DateTime<Utc>>,
    latency_ms: Option<u64>,
    http_status: Option<u16>,
    reason: Option<String>,
    health: Option<Value>,
    health_path: Option<String>,
    hours: VecDeque<Hour>,
    recent: VecDeque<ApiRun>,
    events: VecDeque<Event>,
    errors: Vec<Value>,
    errors_status: Option<String>,
    errors_at: Option<DateTime<Utc>>,
    errors_from: Option<String>,
    storage: crate::monitor_checks::Watch,
    outside: BTreeMap<String, crate::monitor_checks::OutsideWatch>,
    disk: crate::monitor_checks::Watch,
    services: BTreeMap<String, crate::monitor_checks::Watch>,
    api_starts: Starts,
    agent_starts: Starts,
}

#[derive(Serialize, Deserialize, Clone)]
struct Hour {
    start: DateTime<Utc>,
    checks: u32,
    failed: u32,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
struct Point {
    t: i64,
    n: u32,
    h: Vec<Option<f64>>,
    c: BTreeMap<String, Vec<Option<f64>>>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    z: BTreeMap<String, Vec<Option<f64>>>,
}

#[derive(Serialize, Deserialize, Default)]
#[serde(default)]
struct History {
    latest: Option<Sample>,
    tiers: Vec<VecDeque<Point>>,
    status: Option<String>,
    checked_at: Option<DateTime<Utc>>,
    agent: Option<Value>,
    timings: timings::History,
    agent_failures: u32,
    agent_down: bool,
    pushed_at: Option<DateTime<Utc>>,
    hot_since: Option<DateTime<Utc>>,
    hot: bool,
    #[serde(skip)]
    clock_ahead: bool,
    #[serde(skip)]
    heard: Option<Heard>,
    #[serde(skip)]
    list_lag: Option<TimeDelta>,
    #[serde(skip)]
    beta_list: Option<DateTime<Utc>>,
    #[serde(skip)]
    seen: VecDeque<DateTime<Utc>>,
}

struct Heard {
    at: DateTime<Utc>,
    received: DateTime<Utc>,
    containers: Vec<Container>,
}

struct Answer {
    taken: Vec<DateTime<Utc>>,
    newest: Heard,
}

fn answer_of(samples: &[Sample]) -> Option<Answer> {
    let last = samples.last()?;
    Some(Answer { taken: samples.iter().map(|s| s.at).collect(), newest: Heard { at: last.at, received: Utc::now(), containers: last.containers.clone() } })
}

fn refuse_ahead(samples: &mut Vec<Sample>, received: DateTime<Utc>) -> Option<TimeDelta> {
    let most = samples.iter().map(|s| s.at).max()? - received;
    samples.retain(|s| s.at - received <= CLOCK_AHEAD_MAX);
    (most > CLOCK_AHEAD_MAX).then_some(most)
}

fn only_ahead(samples: &[Sample], ahead: Option<TimeDelta>) -> Option<String> {
    ahead.filter(|_| samples.is_empty()).map(|by| format!("its clock is {} ahead of the monitor's", human(by.num_seconds().max(0) as u64)))
}

fn resend_from(h: &History, received: DateTime<Utc>) -> DateTime<Utc> {
    h.latest.as_ref().map(|l| l.at).filter(|at| *at - received <= CLOCK_AHEAD_MAX).unwrap_or(DateTime::UNIX_EPOCH)
}

fn note_ahead(h: &mut History, name: &str, ahead: Option<TimeDelta>) {
    if let Some(by) = ahead.filter(|_| !h.clock_ahead) {
        log::warn!("{name} sent samples from {} ahead of this clock; those are refused", human(by.num_seconds().max(0) as u64));
    }
    h.clock_ahead = ahead.is_some();
}

fn heat_check(h: &mut History, name: &str) -> Option<(&'static str, String)> {
    let latest = h.latest.as_ref()?;
    let temp = latest.host.sensors.as_ref().and_then(|s| s.cpu_temp).map(|c| format!("{c:.0}°C")).unwrap_or_else(|| "?".into());
    match h.hot_since {
        Some(since) if !h.hot && latest.at - since >= HOT_FOR => {
            h.hot = true;
            Some(("cpu-hot", format!("{name} CPU HOT: {temp} for {}", human((latest.at - since).num_seconds().max(0) as u64))))
        }
        None if h.hot => {
            h.hot = false;
            Some(("cpu-cool", format!("{name} CPU cooled to {temp}")))
        }
        _ => None,
    }
}

fn agent_check(h: &mut History, name: &str, result: Result<(), &str>, down_after: u32) -> Option<(&'static str, String)> {
    match result {
        Ok(()) => {
            h.agent_failures = 0;
            if !h.agent_down {
                return None;
            }
            h.agent_down = false;
            Some(("agent-up", format!("{name} agent UP")))
        }
        Err(why) => {
            h.agent_failures += 1;
            if h.agent_down || h.agent_failures < down_after {
                return None;
            }
            h.agent_down = true;
            Some(("agent-down", format!("{name} agent DOWN: {why}")))
        }
    }
}

fn host_values(s: &Sample) -> Vec<Option<f64>> {
    let h = &s.host;
    let b = |v: Option<u64>| v.map(|x| x as f64);
    let net = h.net.as_ref();
    let link = s.link.as_ref();
    let sensors = h.sensors.as_ref();
    vec![
        h.cpu_pct,
        h.steal_pct,
        h.iowait_pct,
        h.load1,
        b(h.mem_used),
        b(h.swap_used),
        h.disk.first().map(|d| d.used as f64),
        net.and_then(|n| n.rx_bps),
        net.and_then(|n| n.tx_bps),
        h.pressure.cpu,
        h.pressure.memory,
        h.pressure.io,
        link.and_then(|l| l.rtt_ms).map(|r| r / 2.0),
        link.and_then(|l| l.rtt_ms),
        link.and_then(|l| l.server_ms),
        link.and_then(|l| l.lag_ms),
        sensors.and_then(|x| x.cpu_temp),
        sensors.and_then(|x| x.core_temp),
        sensors.and_then(|x| x.cpu_mhz),
        sensors.and_then(|x| x.throttled).map(|n| n as f64),
    ]
}

fn zone_values(s: &Sample) -> Columns {
    s.host.sensors.iter().flat_map(|x| x.zones.iter()).map(|z| (z.name.clone(), vec![Some(z.value)])).collect()
}

fn container_values(c: &Container) -> Vec<Option<f64>> {
    let b = |v: Option<u64>| v.map(|x| x as f64);
    vec![c.cpu_pct, b(c.mem_bytes), c.rx_bps, c.tx_bps, c.read_bps, c.write_bps, b(c.pids)]
}

fn compact(v: f64) -> f64 {
    round(v, if v.abs() >= 1000.0 { 0 } else { 2 })
}

fn mix(into: &mut [Option<f64>], new: &[Option<f64>], n: u32) {
    for (a, b) in into.iter_mut().zip(new) {
        *a = match (*a, *b) {
            (Some(x), Some(y)) => Some(compact((x * n as f64 + y) / (n as f64 + 1.0))),
            (None, y) => y,
            (x, None) => x,
        };
    }
}

type Columns = BTreeMap<String, Vec<Option<f64>>>;

fn mix_map(into: &mut Columns, new: &Columns, n: u32) {
    for (name, vals) in new {
        match into.get_mut(name) {
            Some(old) => mix(old, vals, n),
            None => {
                into.insert(name.clone(), vals.clone());
            }
        }
    }
}

fn fold(tier: &mut VecDeque<Point>, width: i64, keep: usize, t: i64, h: &[Option<f64>], c: &Columns, z: &Columns) {
    let start = t - t.rem_euclid(width);
    match tier.back_mut() {
        Some(p) if p.t == start => {
            if p.h.len() < h.len() {
                p.h.resize(h.len(), None);
            }
            mix(&mut p.h, h, p.n);
            mix_map(&mut p.c, c, p.n);
            mix_map(&mut p.z, z, p.n);
            p.n += 1;
        }
        Some(p) if p.t > start => {}
        _ => tier.push_back(Point { t: start, n: 1, h: h.to_vec(), c: c.clone(), z: z.clone() }),
    }
    let oldest = start - width * keep as i64;
    while tier.len() > keep || tier.front().is_some_and(|p| p.t <= oldest) {
        tier.pop_front();
    }
}

impl History {
    fn hear(&mut self, answer: Option<Answer>) {
        let Some(Answer { taken, newest }) = answer else { return };
        let resent = self.seen.contains(&newest.at);
        let late = self.heard.as_ref().is_some_and(|h| h.at > newest.at && h.at - newest.at <= CLOCK_AHEAD_MAX && !taken.contains(&h.at));
        let again: HashSet<DateTime<Utc>> = taken.iter().copied().collect();
        self.seen.retain(|at| !again.contains(at));
        self.seen.extend(taken);
        let extra = self.seen.len().saturating_sub(SEEN_KEEP);
        self.seen.drain(..extra);
        if !resent && !late {
            self.beta_list = self.beta_told(&newest);
            self.heard = Some(newest);
        }
    }

    fn beta_told(&mut self, list: &Heard) -> Option<DateTime<Utc>> {
        let lag = list.received - list.at;
        let least = self.list_lag.replace(lag).unwrap_or(LIST_LAG).min(lag);
        let taken = list.at + (least - least.clamp(TimeDelta::zero(), LIST_LAG));
        let mut beta = beta_of(&list.containers).peekable();
        if beta.peek().is_none() && !list.containers.is_empty() {
            return None;
        }
        let shown = beta.peek().is_some();
        if shown && beta.all(|c| c.restarts.is_some()) {
            return Some(taken);
        }
        self.beta_listed().or(shown.then_some(DateTime::UNIX_EPOCH))
    }

    fn beta_listed(&self) -> Option<DateTime<Utc>> {
        if self.heard.is_some() {
            return self.beta_list;
        }
        beta_of(self.containers_now()).next().map(|_| DateTime::UNIX_EPOCH)
    }

    fn containers_now(&self) -> &[Container] {
        self.heard.as_ref().map(|h| &h.containers).or_else(|| self.latest.as_ref().map(|s| &s.containers)).map_or(&[], Vec::as_slice)
    }

    fn add(&mut self, mut s: Sample) {
        if self.latest.as_ref().is_some_and(|l| l.at >= s.at) {
            return;
        }
        let rows = std::mem::take(&mut s.timings);
        self.timings.add(s.at.timestamp(), &rows);
        self.tiers.resize_with(TIERS.len(), VecDeque::new);
        let h: Vec<Option<f64>> = host_values(&s).into_iter().map(|v| v.map(compact)).collect();
        let c: BTreeMap<String, Vec<Option<f64>>> = s
            .containers
            .iter()
            .filter(|c| c.state == "running")
            .map(|c| (c.name.clone(), container_values(c).into_iter().map(|v| v.map(compact)).collect()))
            .collect();
        let z = zone_values(&s);
        for (tier, (_, width, keep)) in self.tiers.iter_mut().zip(TIERS) {
            fold(tier, width, keep, s.at.timestamp(), &h, &c, &z);
        }
        match s.host.sensors.as_ref().and_then(|x| x.cpu_temp) {
            Some(temp) if temp >= HOT_C => {
                self.hot_since.get_or_insert(s.at);
            }
            Some(temp) if self.hot && temp >= COOL_C => {}
            None if self.hot => {}
            _ => self.hot_since = None,
        }
        self.latest = Some(s);
    }

    fn series(&self, tier: usize) -> Value {
        let empty = VecDeque::new();
        let pts = self.tiers.get(tier).unwrap_or(&empty);
        let host: serde_json::Map<String, Value> =
            HOST_SERIES.iter().enumerate().map(|(i, name)| (name.to_string(), json!(pts.iter().map(|p| p.h.get(i).copied().flatten()).collect::<Vec<_>>()))).collect();
        let names: BTreeSet<&String> = pts.iter().flat_map(|p| p.c.keys()).collect();
        let containers: serde_json::Map<String, Value> = names
            .into_iter()
            .map(|name| {
                let per: serde_json::Map<String, Value> = CONTAINER_SERIES
                    .iter()
                    .enumerate()
                    .map(|(i, s)| (s.to_string(), json!(pts.iter().map(|p| p.c.get(name).and_then(|v| v.get(i).copied().flatten())).collect::<Vec<_>>())))
                    .collect();
                (name.clone(), Value::Object(per))
            })
            .collect();
        let zone_names: BTreeSet<&String> = pts.iter().flat_map(|p| p.z.keys()).collect();
        let zones: serde_json::Map<String, Value> =
            zone_names.into_iter().map(|name| (name.clone(), json!(pts.iter().map(|p| p.z.get(name).and_then(|v| v.first().copied().flatten())).collect::<Vec<_>>()))).collect();
        json!({
            "t": pts.iter().map(|p| p.t).collect::<Vec<_>>(),
            "host": host,
            "containers": containers,
            "zones": zones,
        })
    }

    fn summary(&self) -> Value {
        let latest = self.latest.as_ref();
        json!({
            "status": self.status,
            "checked_at": self.checked_at,
            "at": latest.map(|s| s.at),
            "host": latest.map(|s| &s.host),
            "containers": latest.map(|s| s.containers.iter().filter(|c| c.state == "running").count()),
            "problems": latest.map(|s| &s.problems),
            "site": latest.and_then(|s| s.site.as_ref()),
        })
    }
}

struct Probe {
    ok: bool,
    status: Option<u16>,
    latency_ms: u64,
    body: Option<Value>,
    reason: Option<String>,
}

async fn health_at(client: &reqwest::Client, url: &str, path: &str) -> Probe {
    let t0 = Instant::now();
    let res = client.get(format!("{url}{path}")).send().await;
    let latency_ms = t0.elapsed().as_millis() as u64;
    match res {
        Err(e) => Probe { ok: false, status: None, latency_ms, body: None, reason: Some(error_text(&e)) },
        Ok(res) => {
            let status = res.status().as_u16();
            let body: Option<Value> = res.json().await.ok();
            if path == AGENT_PATH {
                let agent = body.as_ref().filter(|b| b.get("ok").and_then(Value::as_bool) == Some(true) && b.get("samples").is_some());
                let ok = status == 200 && agent.is_some();
                let body = agent.map(|b| json!({ "ok": true, "agent_up_secs": b.get("up_secs"), "agent_build": b.get("build") }));
                let reason = (!ok).then(|| if status == 200 { format!("{status}, but not an agent's {AGENT_PATH}") } else { describe_failure(status, None) });
                return Probe { ok, status: Some(status), latency_ms, body, reason };
            }
            let ok = status == 200;
            let reason = (!ok).then(|| describe_failure(status, body.as_ref()));
            Probe { ok, status: Some(status), latency_ms, body, reason }
        }
    }
}

async fn probe(client: &reqwest::Client, url: &str, first: &str) -> (Probe, &'static str) {
    let (first, other) = if first == AGENT_PATH { (AGENT_PATH, POLL_PATH) } else { (POLL_PATH, AGENT_PATH) };
    let p = health_at(client, url, first).await;
    if p.status != Some(404) {
        return (p, first);
    }
    let q = health_at(client, url, other).await;
    if q.ok {
        (q, other)
    } else {
        (p, first)
    }
}

async fn reach(client: &reqwest::Client, url: &str) -> Probe {
    let t0 = Instant::now();
    let res = client.get(url).send().await;
    let latency_ms = t0.elapsed().as_millis() as u64;
    match res {
        Ok(res) => {
            let status = res.status().as_u16();
            let ok = status < 500;
            Probe { ok, status: Some(status), latency_ms, body: None, reason: (!ok).then(|| format!("{status}: the server answers with an error")) }
        }
        Err(e) => Probe { ok: false, status: None, latency_ms, body: None, reason: Some(error_text(&e)) },
    }
}

fn probe_timing(url: &str, p: &Probe) -> timings::Timing {
    let us = p.latency_ms * 1000;
    timings::Timing {
        kind: "probe".into(),
        method: "GET".into(),
        name: url.to_owned(),
        src: "monitor".into(),
        n: 1,
        err: (!p.ok) as u64,
        sum_us: us,
        max_us: us,
        b: vec![(timings::bucket(us) as u16, 1)],
        ..Default::default()
    }
}

pub(crate) fn error_text(e: &reqwest::Error) -> String {
    if e.is_timeout() {
        return format!("no answer in {}s", PROBE_TIMEOUT.as_secs());
    }
    let mut parts: Vec<String> = vec![];
    let mut cur: Option<&(dyn std::error::Error + 'static)> = Some(e);
    while let Some(err) = cur {
        let s = err.to_string();
        let wrapper = s.starts_with("error sending request") || s.starts_with("client error") || s.starts_with("error trying to connect");
        let repeat = parts.last().is_some_and(|p| p.contains(&s));
        if !wrapper && !repeat {
            parts.push(s);
        }
        cur = err.source();
    }
    if parts.is_empty() {
        parts.push(e.to_string());
    }
    let text = parts.join(": ");
    let text = match e.url() {
        Some(u) => text.replace(&format!(" for url ({u})"), ""),
        None => text,
    };
    text.chars().take(200).collect()
}

fn describe_failure(status: u16, body: Option<&Value>) -> String {
    if let Some(err) = body.and_then(|b| b.get("error")).and_then(Value::as_str) {
        return format!("{status}: {err}");
    }
    let down: Vec<&str> = ["postgres", "redis"]
        .into_iter()
        .filter(|k| body.and_then(|b| b.get(*k)).and_then(Value::as_bool) == Some(false))
        .collect();
    match (status, down.is_empty()) {
        (_, false) => format!("{status}: {} down", down.join(" and ")),
        (502 | 503 | 504, true) if body.is_none() => format!("{status}: caddy answers, the api behind it does not"),
        _ => format!("{status}"),
    }
}

fn fleet_api_url(agent: &str) -> Option<String> {
    url_ip(agent).map(|ip| format!("http://{ip}:{FLEET_API_PORT}"))
}

fn with_api(p: &mut Probe, api: Probe) {
    let Some(Value::Object(body)) = p.body.as_mut() else { return };
    if let Some(Value::Object(a)) = &api.body {
        for k in OVERVIEW {
            if let Some(v) = a.get(k) {
                body.insert(k.into(), v.clone());
            }
        }
    }
    if !api.ok {
        body.insert("api_reason".into(), json!(api.reason.unwrap_or_else(|| "no answer".into())));
    }
}

fn storage_answer(p: &Probe) -> Option<bool> {
    p.body.as_ref().filter(|_| p.ok)?.get("s3")?.as_bool()
}

fn outside_answer(p: &Probe) -> Option<crate::outside::Told> {
    serde_json::from_value(p.body.as_ref().filter(|_| p.ok)?.get("outside_checks")?.clone()).ok()
}

fn site_answers(p: &Probe) -> (Option<bool>, Option<crate::outside::Told>) {
    (storage_answer(p), outside_answer(p))
}

fn storage_owner(cfg: &Config, t: &Target) -> String {
    cfg.targets.first().filter(|_| t.fleet).unwrap_or(t).name.clone()
}

fn site_of(cfg: &Config, t: &Target, health_path: Option<&str>) -> String {
    cfg.targets.first().filter(|_| t.fleet || agent_only(t, health_path)).unwrap_or(t).name.clone()
}

fn clock_moved(states: &mut [TargetState], by: TimeDelta) {
    for t in states {
        t.api_starts.clock_moved(by);
        t.agent_starts.clock_moved(by);
    }
}

fn api_steps(store: &Store, cfg: &Config, t: &Target) -> Vec<Step> {
    let of = |s: &TargetState| crate::monitor_events::steps(&s.events, "api");
    if t.fleet {
        return store.targets.iter().filter(|s| s.name == t.name).flat_map(of).filter(|s| s.first_instance).collect();
    }
    if cfg.targets.first().is_none_or(|first| first.name != t.name) {
        return vec![];
    }
    let mut all: Vec<Step> = store.targets.iter().flat_map(of).collect();
    all.sort_by_key(|s| s.span);
    all
}

type Roll = (String, DateTime<Utc>, String);

fn last_rolls(store: &Store) -> Vec<Roll> {
    let all: Vec<Roll> = store.targets.iter().flat_map(|t| t.events.iter().filter(|e| e.kind == "roll").map(|e| (t.name.clone(), e.at, e.text.clone()))).collect();
    let newest = all.iter().map(|(_, at, _)| *at).max();
    all.into_iter().filter(|(_, at, _)| Some(*at) == newest).collect()
}

fn new_rolls(rolls: &Value, seen: &mut Option<i64>, told: &mut Vec<Roll>, cfg: &Config, targets: &[Target]) -> Vec<Roll> {
    let first_read = seen.is_none();
    let newest = roll_events(rolls, *seen).1;
    let since = seen.or(newest).map(|at| at - 1);
    let named = roll_events(rolls, since).0.into_iter().filter_map(|(machine, at, text)| Some((target_of_machine(cfg, targets, &machine)?, at, text)));
    let events: Vec<Roll> = named.filter(|roll| !told.contains(roll)).collect();
    told.extend(events.iter().cloned());
    told.retain(|(_, at, _)| Some(at.timestamp()) == newest);
    *seen = newest;
    if first_read { vec![] } else { events }
}

fn note_rolls(store: &mut Store, cfg: &Config, targets: &[Target], events: Vec<Roll>) {
    let Some(since) = events.iter().map(|(_, at, _)| *at).min() else { return };
    for (name, at, text) in events {
        if let Some(t) = store.targets.iter_mut().find(|t| t.name == name) {
            push_event(t, at, "roll", text);
        }
    }
    for t in targets {
        let steps = api_steps(store, cfg, t);
        if let Some(s) = store.targets.iter_mut().find(|s| s.name == t.name) {
            crate::monitor_events::rolled(&mut s.events, since, &steps);
        }
    }
}

fn apply_answer(t: &mut TargetState, p: Probe, now: DateTime<Utc>, lag: TimeDelta, down_after: u32, api_steps: &[Step]) -> Vec<String> {
    let mut restarts = vec![];
    let mut builds = vec![];
    if let Some(body) = p.body.as_ref() {
        for (starts, up, build, what) in [(&mut t.api_starts, "up_secs", "build", "api"), (&mut t.agent_starts, "agent_up_secs", "agent_build", "agent")] {
            let Some(up) = body.get(up).and_then(Value::as_u64) else { continue };
            let news = starts.hear(up, body.get(build).and_then(Value::as_str), now, lag);
            restarts.extend(news.restarted_after.zip(news.began).map(|(up, began)| Restart { service: what, began, text: format!("{what} restarted (had been up {})", human(up)) }));
            builds.extend(news.build.map(|(a, b)| format!("{what} build {a} → {b}")));
        }
    }
    crate::monitor_events::polled(&mut t.events, now, restarts, builds, api_steps);
    let who = t.name.clone();
    apply_as(t, &who, p, now, down_after)
}

fn apply_as(t: &mut TargetState, who: &str, p: Probe, now: DateTime<Utc>, down_after: u32) -> Vec<String> {
    let hour = now.duration_trunc(TimeDelta::hours(1)).unwrap_or(now);
    match t.hours.back_mut() {
        Some(h) if h.start == hour => {
            h.checks += 1;
            h.failed += (!p.ok) as u32;
        }
        _ => t.hours.push_back(Hour { start: hour, checks: 1, failed: (!p.ok) as u32 }),
    }
    while t.hours.len() > KEEP_HOURS {
        t.hours.pop_front();
    }

    let version = |v: Option<&Value>| v.and_then(|v| v.get("version")).and_then(Value::as_str).map(str::to_owned);
    if let Some((a, b)) = version(t.health.as_ref()).zip(version(p.body.as_ref())).filter(|(a, b)| a != b) {
        push_event(t, now, "build", format!("release {a} → {b}"));
    }

    let mut alerts = vec![];
    if p.ok {
        t.last_ok = Some(now);
        let was = t.status;
        t.failures = 0;
        t.failing_since = None;
        if was != Status::Up {
            let text = match (was, t.since) {
                (Status::Down, Some(since)) => format!("{who} UP after {}", human((now - since).num_seconds().max(0) as u64)),
                _ => format!("{who} UP"),
            };
            push_event(t, now, "up", text.clone());
            if was == Status::Down {
                alerts.push(text);
            }
            t.status = Status::Up;
            t.since = Some(now);
        }
    } else {
        t.failures += 1;
        if t.failing_since.is_none() {
            t.failing_since = Some(now);
        }
        if t.status != Status::Down && t.failures >= down_after {
            let text = format!("{who} DOWN: {}", p.reason.clone().unwrap_or_else(|| "no answer".into()));
            push_event(t, now, "down", text.clone());
            alerts.push(text);
            t.status = Status::Down;
            t.since = t.failing_since;
        }
    }

    t.recent.push_front(ApiRun { at: Some(now), ok: p.ok, status: p.status, ms: p.latency_ms, error: p.reason.as_deref().map(crate::agent::api_error) });
    t.recent.truncate(KEEP_POLLS);
    t.checked_at = Some(now);
    t.latency_ms = Some(p.latency_ms);
    t.http_status = p.status;
    t.reason = p.reason;
    if p.body.is_some() {
        t.health = p.body;
    }
    alerts
}

fn push_event(t: &mut TargetState, at: DateTime<Utc>, kind: &str, text: String) {
    crate::monitor_events::push(&mut t.events, at, kind, text);
}

pub(crate) fn human(secs: u64) -> String {
    let (d, h, m, s) = (secs / 86400, secs % 86400 / 3600, secs % 3600 / 60, secs % 60);
    match (d, h, m) {
        (0, 0, 0) => format!("{s}s"),
        (0, 0, _) => format!("{m}m {s:02}s"),
        (0, _, _) => format!("{h}h {m:02}m"),
        _ => format!("{d}d {h}h"),
    }
}

fn uptime(hours: &VecDeque<Hour>, last: usize) -> Option<f64> {
    let (checks, failed) = hours.iter().rev().take(last).fold((0u64, 0u64), |(c, f), h| (c + h.checks as u64, f + h.failed as u64));
    (checks > 0).then(|| 100.0 * (checks - failed) as f64 / checks as f64)
}

async fn pull_errors(client: &reqwest::Client, s: &ApiSource) -> Result<Vec<Value>, String> {
    let res = client
        .get(format!("{}/api/errors?limit={ERRORS_PULL}", s.url))
        .bearer_auth(&s.token)
        .send()
        .await
        .map_err(|e| error_text(&e))?;
    match res.status().as_u16() {
        200 => res.json::<Vec<Value>>().await.map_err(|e| format!("bad json: {e}")),
        401 if s.fleet => Err(NODE_TOKEN_REFUSED.into()),
        401 => Err("401: token refused. OPS_TOKENS here and OPS_TOKEN in that box's .env must match".into()),
        404 => Err("404: that box has no ADMIN_NAMES and no OPS_TOKEN, so the route is off".into()),
        503 => Err("503: that api has no debug database".into()),
        code => Err(format!("{code}")),
    }
}

#[derive(Deserialize)]
struct MetricsAnswer {
    #[serde(default)]
    agent: Option<Value>,
    #[serde(default)]
    samples: Vec<Sample>,
}

async fn pull_metrics(client: &reqwest::Client, t: &Target, since: Option<DateTime<Utc>>) -> Result<MetricsAnswer, String> {
    let Some(token) = &t.token else { return Err("no OPS_TOKEN for this box".into()) };
    let since = since.unwrap_or(DateTime::UNIX_EPOCH).to_rfc3339_opts(SecondsFormat::Micros, true);
    let res = client.get(format!("{}/api/metrics", t.url)).query(&[("since", since)]).bearer_auth(token).send().await.map_err(|e| error_text(&e))?;
    match res.status().as_u16() {
        200 => res.json::<MetricsAnswer>().await.map_err(|e| format!("bad json: {e}")),
        401 => Err("401: token refused. OPS_TOKENS here and OPS_TOKEN in that box's .env must match".into()),
        404 => Err("404: that box has no OPS_TOKEN for its agent, or its Caddyfile predates /api/metrics".into()),
        code @ (502 | 503 | 504) => Err(format!("{code}: caddy answers, the agent behind it does not")),
        code => Err(format!("{code}")),
    }
}

fn newest_error(rows: &[Value]) -> Option<(i64, DateTime<Utc>)> {
    let ids = rows.iter().filter_map(|r| r.get("id").and_then(Value::as_i64));
    let ats = rows.iter().filter_map(|r| DateTime::parse_from_rfc3339(r.get("at")?.as_str()?).ok());
    Some((ids.max()?, ats.max()?.to_utc()))
}

fn merge_errors(t: &mut TargetState, rows: Vec<Value>) {
    if let (Some(kept), Some(new)) = (newest_error(&t.errors), newest_error(&rows)) {
        if new.0 < kept.0 && new.1 > kept.1 {
            log::info!("{}: error report numbers started over, the kept ones go", t.name);
            t.errors.clear();
        }
    }
    let known: HashSet<i64> = t.errors.iter().filter_map(|r| r.get("id").and_then(Value::as_i64)).collect();
    t.errors.extend(rows.into_iter().filter(|r| r.get("id").and_then(Value::as_i64).is_some_and(|id| !known.contains(&id))));
    t.errors.sort_by_key(|r| std::cmp::Reverse(r.get("id").and_then(Value::as_i64).unwrap_or(0)));
    t.errors.truncate(KEEP_ERRORS);
}

async fn load(dir: &Path) -> Store {
    let path = dir.join(STORE_FILE);
    match tokio::fs::read(&path).await {
        Ok(bytes) => match serde_json::from_slice(&bytes) {
            Ok(store) => store,
            Err(e) => {
                let bad = dir.join(format!("{STORE_FILE}.bad"));
                log::warn!("{} is not readable ({e}); starting over, the old one is at {}", path.display(), bad.display());
                let _ = tokio::fs::rename(&path, &bad).await;
                Store::default()
            }
        },
        Err(_) => Store::default(),
    }
}

async fn save(store: &Store, dir: &Path) -> anyhow::Result<()> {
    let tmp = dir.join(format!("{STORE_FILE}.tmp"));
    tokio::fs::write(&tmp, serde_json::to_vec(store)?).await?;
    tokio::fs::rename(&tmp, dir.join(STORE_FILE)).await?;
    Ok(())
}

async fn load_metrics(dir: &Path, names: &[String]) -> HashMap<String, History> {
    let path = dir.join(METRICS_FILE);
    let mut stored: HashMap<String, History> = match tokio::fs::read(&path).await {
        Ok(bytes) => serde_json::from_slice(&bytes).unwrap_or_else(|e| {
            log::warn!("{} is not readable ({e}); metrics history starts over", path.display());
            HashMap::new()
        }),
        Err(_) => HashMap::new(),
    };
    names.iter().map(|n| (n.clone(), stored.remove(n).unwrap_or_default())).collect()
}

async fn save_metrics(app: &App) {
    let bytes = {
        let m = app.metrics.lock().await;
        serde_json::to_vec(&*m)
    };
    let dir = &app.cfg.data_dir;
    let tmp = dir.join(format!("{METRICS_FILE}.tmp"));
    let result = match bytes {
        Ok(b) => match tokio::fs::write(&tmp, b).await {
            Ok(()) => tokio::fs::rename(&tmp, dir.join(METRICS_FILE)).await.map_err(anyhow::Error::from),
            Err(e) => Err(e.into()),
        },
        Err(e) => Err(e.into()),
    };
    if let Err(e) = result {
        log::error!("could not write {}: {e}", dir.join(METRICS_FILE).display());
    }
}

fn line_up(what: &str, mut stored: Vec<TargetState>, want: &[Target]) -> Vec<TargetState> {
    let mut out = Vec::with_capacity(want.len());
    for t in want {
        let mut s = match stored.iter().position(|s| s.name == t.name) {
            Some(i) => stored.swap_remove(i),
            None => TargetState { name: t.name.clone(), ..Default::default() },
        };
        if s.url != t.url {
            s.health_path = None;
        }
        s.url = t.url.clone();
        out.push(s);
    }
    for gone in &stored {
        log::info!("{}: not in {what} any more, its history goes", gone.name);
    }
    out
}

fn reconcile(stored: Store, targets: &[Target], probes: &[Target]) -> Store {
    let mut out = line_up("TARGETS", stored.targets, targets);
    for (s, t) in out.iter_mut().zip(targets) {
        if t.fleet {
            s.errors.clear();
            s.errors_status = None;
        } else if t.token.is_none() {
            s.errors_status = Some("no OPS_TOKEN for this box".into());
        }
    }
    Store { targets: out, probes: line_up("PROBES", stored.probes, probes) }
}

impl App {
    fn client(&self, t: &Target) -> reqwest::Client {
        if t.fleet { self.fleet_http.clone() } else { self.boxes.clone() }
    }

    fn targets(&self) -> Arc<Vec<Target>> {
        self.targets.read().unwrap_or_else(|e| e.into_inner()).clone()
    }
}

fn mark_off(states: &mut [TargetState], targets: &[Target], now: DateTime<Utc>) {
    for s in states.iter_mut() {
        let off = targets.iter().any(|t| t.name == s.name && t.off);
        if off && s.status != Status::Off {
            s.status = Status::Off;
            s.since = Some(now);
            s.failures = 0;
            s.failing_since = None;
            push_event(s, now, "off", format!("{} switched off on purpose", s.name));
        } else if !off && s.status == Status::Off {
            s.status = Status::Unknown;
            s.since = Some(now);
            push_event(s, now, "on", format!("{} switched back on", s.name));
        }
    }
}

fn fleet_url(raw: &str, net: &Net) -> Result<String, &'static str> {
    let u = url::Url::parse(raw).map_err(|_| "not a url")?;
    if u.scheme() != "http" {
        return Err("not http");
    }
    if !u.username().is_empty() || u.password().is_some() {
        return Err("has a login in it");
    }
    if u.query().is_some() || u.fragment().is_some() {
        return Err("has a query");
    }
    if !matches!(u.path(), "" | "/") {
        return Err("has a path");
    }
    let Some(url::Host::Ipv4(ip)) = u.host() else { return Err("not an ipv4 address") };
    if !net.contains(ip) {
        return Err("outside STATS_FLEET_NET");
    }
    if u.port() != Some(FLEET_AGENT_PORT) {
        return Err("not the agent port 4300");
    }
    Ok(format!("http://{ip}:{FLEET_AGENT_PORT}"))
}

fn fleet_name_ok(name: &str) -> bool {
    !name.is_empty() && name.len() <= 32 && name.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

#[derive(Debug, PartialEq)]
struct FleetRow {
    target: Target,
    state: String,
    machine: Machine,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize)]
struct Machine {
    ip: Option<String>,
    priority: Option<u16>,
    trusted: Option<bool>,
    state: Option<String>,
}

fn url_ip(raw: &str) -> Option<String> {
    match url::Url::parse(raw).ok()?.host() {
        Some(url::Host::Ipv4(ip)) => Some(ip.to_string()),
        _ => None,
    }
}

fn net_ip(raw: &str, net: &Net) -> Option<String> {
    raw.trim().parse::<std::net::Ipv4Addr>().ok().filter(|ip| net.contains(*ip)).map(|ip| ip.to_string())
}

#[derive(Default)]
struct FleetTracker {
    current: Vec<Target>,
    machines: HashMap<String, Machine>,
    missing: HashMap<String, u32>,
    seen_online: HashSet<String>,
    warned: HashSet<String>,
}

impl FleetTracker {
    fn warn_once(&mut self, key: String, msg: impl FnOnce() -> String) {
        if self.warned.insert(key) {
            log::warn!("{}", msg());
        }
    }

    fn rows(&mut self, body: &[u8], net: &Net) -> Result<Vec<FleetRow>, String> {
        #[derive(Deserialize)]
        struct Row {
            name: String,
            url: String,
            token: Option<String>,
            #[serde(default)]
            state: String,
            #[serde(default)]
            ip: Option<Value>,
            #[serde(default)]
            priority: Option<Value>,
            #[serde(default)]
            trusted: Option<Value>,
        }
        let rows: Vec<Row> = serde_json::from_slice(body).map_err(|e| format!("bad json: {e}"))?;
        let mut out: Vec<FleetRow> = Vec::new();
        for r in rows {
            if !fleet_name_ok(&r.name) {
                self.warn_once(format!("name\u{1f}{}", r.name), || format!("STATS_TARGETS_URL: skipping a machine with a bad name {:?}", r.name));
                continue;
            }
            let url = match fleet_url(&r.url, net) {
                Ok(u) => u,
                Err(why) => {
                    self.warn_once(format!("url\u{1f}{}", r.name), || format!("STATS_TARGETS_URL: skipping {}: its url {why}", r.name));
                    continue;
                }
            };
            if out.iter().any(|o| o.target.name == r.name) {
                continue;
            }
            if out.len() >= MAX_FLEET_TARGETS {
                self.warn_once(format!("cap\u{1f}{}", r.name), || format!("STATS_TARGETS_URL: skipping {}: past the {MAX_FLEET_TARGETS}-machine cap", r.name));
                continue;
            }
            let machine = Machine {
                ip: r.ip.as_ref().and_then(Value::as_str).and_then(|ip| net_ip(ip, net)).or_else(|| url_ip(&url)),
                priority: r.priority.as_ref().and_then(Value::as_u64).and_then(|p| u16::try_from(p).ok()),
                trusted: r.trusted.as_ref().and_then(Value::as_bool),
                state: Some(r.state.clone()).filter(|s| !s.is_empty()),
            };
            out.push(FleetRow { target: Target { name: r.name, url, token: r.token.filter(|t| !t.is_empty()), off: false, fleet: true }, state: r.state, machine });
        }
        Ok(out)
    }

    fn seed(&mut self, saved: Vec<Target>, net: &Net) {
        self.current = saved
            .into_iter()
            .filter(|t| fleet_name_ok(&t.name) && fleet_url(&t.url, net).is_ok())
            .take(MAX_FLEET_TARGETS)
            .map(|t| Target { fleet: true, ..t })
            .collect();
    }

    fn update(&mut self, rows: Vec<FleetRow>) -> Vec<Target> {
        let known: HashSet<String> = self.current.iter().map(|t| t.name.clone()).collect();
        let mut kept = Vec::new();
        for old in std::mem::take(&mut self.current) {
            if rows.iter().any(|r| r.target.name == old.name) {
                continue;
            }
            let n = self.missing.entry(old.name.clone()).or_insert(0);
            *n += 1;
            if *n < FLEET_DROP_AFTER {
                kept.push(old);
            } else {
                log::info!("{}: missing from STATS_TARGETS_URL {FLEET_DROP_AFTER} times in a row, its history goes", old.name);
                self.missing.remove(&old.name);
                self.seen_online.remove(&old.name);
            }
        }
        let mut room = MAX_FLEET_TARGETS.saturating_sub(kept.len());
        let mut new_room = room.saturating_sub(rows.iter().filter(|r| known.contains(&r.target.name)).count());
        let mut out = Vec::with_capacity(MAX_FLEET_TARGETS);
        for r in rows {
            let is_new = !known.contains(&r.target.name);
            if room == 0 || (is_new && new_room == 0) {
                self.warn_once(format!("cap\u{1f}{}", r.target.name), || format!("STATS_TARGETS_URL: {} waits, {MAX_FLEET_TARGETS} machines are already watched", r.target.name));
                continue;
            }
            room -= 1;
            if is_new {
                new_room -= 1;
            }
            let mut t = r.target;
            if r.state == "online" {
                self.seen_online.insert(t.name.clone());
            }
            t.off = r.state == "offline-expected" || (r.state == "unknown" && !self.seen_online.contains(&t.name));
            self.missing.remove(&t.name);
            self.machines.insert(t.name.clone(), r.machine);
            out.push(t);
        }
        out.extend(kept);
        self.machines.retain(|name, _| out.iter().any(|t| &t.name == name));
        self.current = out.clone();
        out
    }

    fn machines(&self) -> HashMap<String, Machine> {
        self.current
            .iter()
            .map(|t| (t.name.clone(), self.machines.get(&t.name).cloned().unwrap_or_else(|| Machine { ip: url_ip(&t.url), ..Default::default() })))
            .collect()
    }

    fn with_static(&mut self, fixed: &[Target], fleet: &[Target]) -> Vec<Target> {
        let mut out = fixed.to_vec();
        for t in fleet {
            if out.iter().any(|o| o.name == t.name) {
                self.warn_once(format!("clash\u{1f}{}", t.name), || format!("STATS_TARGETS_URL: {} is also in STATS_TARGETS, the static one wins", t.name));
            } else {
                out.push(t.clone());
            }
        }
        out
    }
}

fn fleet_client() -> reqwest::Result<reqwest::Client> {
    reqwest::Client::builder().timeout(PROBE_TIMEOUT).redirect(reqwest::redirect::Policy::none()).build()
}

async fn fetch_fleet(client: &reqwest::Client, url: &str, token: &str) -> Result<Vec<u8>, String> {
    let r = client.get(url).bearer_auth(token).send().await.map_err(|e| error_text(&e))?;
    if !r.status().is_success() {
        return Err(format!("{} answered {}", url, r.status().as_u16()));
    }
    Ok(r.bytes().await.map_err(|e| e.to_string())?.to_vec())
}

async fn write_private(path: &Path, bytes: Vec<u8>) -> std::io::Result<()> {
    let path = path.to_owned();
    tokio::task::spawn_blocking(move || {
        use std::io::Write;
        use std::os::unix::fs::OpenOptionsExt;
        let mut tmp = path.clone().into_os_string();
        tmp.push(".tmp");
        let tmp = PathBuf::from(tmp);
        let _ = std::fs::remove_file(&tmp);
        let mut f = std::fs::OpenOptions::new().write(true).create_new(true).mode(0o600).open(&tmp)?;
        f.write_all(&bytes)?;
        f.sync_all()?;
        std::fs::rename(&tmp, &path)
    })
    .await
    .map_err(std::io::Error::other)?
}

async fn save_fleet(dir: &Path, fleet: &[Target]) {
    let path = dir.join(FLEET_FILE);
    if let Err(e) = write_private(&path, serde_json::to_vec(fleet).unwrap_or_default()).await {
        log::error!("could not write {}: {e}", path.display());
    }
}

async fn first_fleet(cfg: &Config, client: &reqwest::Client, tracker: &mut FleetTracker) -> Vec<Target> {
    let (Some(url), Some(token)) = (&cfg.targets_url, &cfg.targets_token) else { return vec![] };
    let saved: Vec<Target> = tokio::fs::read(cfg.data_dir.join(FLEET_FILE)).await.ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
    tracker.seed(saved, &cfg.fleet_net);
    let rows = match fetch_fleet(client, url, token).await {
        Ok(body) => tracker.rows(&body, &cfg.fleet_net),
        Err(e) => Err(e),
    };
    match rows {
        Ok(rows) => {
            let fleet = tracker.update(rows);
            save_fleet(&cfg.data_dir, &fleet).await;
            fleet
        }
        Err(e) => {
            log::warn!("STATS_TARGETS_URL: {e}. using the last list it gave");
            tracker.current.clone()
        }
    }
}

fn fleet_source(url: Option<String>, token: Option<String>, ops: Option<&str>) -> (Option<String>, Option<String>) {
    let Some(url) = url else { return (None, None) };
    match token {
        None => {
            log::error!("STATS_TARGETS_URL is set but STATS_TARGETS_TOKEN (TARGETS_TOKEN here) is empty: not watching paired machines");
            (None, None)
        }
        Some(t) if Some(t.as_str()) == ops => {
            log::error!("STATS_TARGETS_TOKEN is the same as OPS_TOKEN: give it its own token. not watching paired machines until then");
            (None, None)
        }
        Some(t) => (Some(url), Some(t)),
    }
}

fn keep_metrics(m: &mut HashMap<String, History>, names: &[String]) {
    m.retain(|name, _| names.contains(name));
    for name in names {
        m.entry(name.clone()).or_default();
    }
}

const ROLLS_EVERY: Duration = Duration::from_secs(30);
const ROLLS_BUSY_EVERY: Duration = Duration::from_secs(5);

fn rolls_url(targets_url: &str) -> Option<String> {
    let mut u = url::Url::parse(targets_url).ok()?;
    u.set_path("/rolls");
    u.set_query(None);
    Some(u.into())
}

fn roll_for(rolls: &Value, machine: &str) -> Option<Value> {
    let r = rolls.get("active")?.as_array()?.iter().filter(|r| r.get("machine").and_then(Value::as_str) == Some(machine)).max_by_key(|r| r.get("updated").and_then(Value::as_i64).unwrap_or(0))?;
    let since = r.get("updated").and_then(Value::as_i64).and_then(|t| DateTime::<Utc>::from_timestamp(t, 0));
    Some(json!({
        "service": r.get("service").and_then(Value::as_str)?,
        "k": r.get("k").and_then(Value::as_u64).unwrap_or(0),
        "n": r.get("n").and_then(Value::as_u64).unwrap_or(0),
        "phase": r.get("phase").and_then(Value::as_str).unwrap_or(""),
        "instance": r.get("instance").and_then(Value::as_u64),
        "since": since,
    }))
}

fn roll_events(rolls: &Value, seen: Option<i64>) -> (Vec<(String, DateTime<Utc>, String)>, Option<i64>) {
    let list = rolls.get("recent").and_then(Value::as_array).cloned().unwrap_or_default();
    let newest = list.iter().filter_map(|e| e.get("at").and_then(Value::as_i64)).max().or(seen);
    let Some(seen) = seen else { return (vec![], newest) };
    let mut out: Vec<(String, DateTime<Utc>, String)> = list
        .iter()
        .filter_map(|e| {
            let at = e.get("at").and_then(Value::as_i64).filter(|at| *at > seen)?;
            let machine = e.get("machine").and_then(Value::as_str)?.to_owned();
            let service = e.get("service").and_then(Value::as_str)?;
            let text = format!(
                "roll {service} {}/{} {} (instance {}){}",
                e.get("k").and_then(Value::as_u64).unwrap_or(0),
                e.get("n").and_then(Value::as_u64).unwrap_or(0),
                e.get("phase").and_then(Value::as_str).unwrap_or(""),
                e.get("i").and_then(Value::as_u64).unwrap_or(1),
                e.get("build").and_then(Value::as_str).map(|b| format!(" {b}")).unwrap_or_default()
            );
            Some((machine, DateTime::<Utc>::from_timestamp(at, 0)?, text))
        })
        .collect();
    out.sort_by_key(|(_, at, _)| *at);
    (out, newest)
}

fn target_of_machine(cfg: &Config, targets: &[Target], machine: &str) -> Option<String> {
    if machine == crate::fleet::HUB_MACHINE {
        return cfg.targets.first().filter(|t| !t.fleet).map(|t| t.name.clone());
    }
    targets.iter().find(|t| t.fleet && t.name == machine).map(|t| t.name.clone())
}

async fn rolls_loop(app: App) {
    let (Some(url), Some(token)) = (app.cfg.targets_url.as_deref().and_then(rolls_url), app.cfg.targets_token.clone()) else { return };
    let mut told = last_rolls(&*app.store.lock().await);
    let mut seen = told.first().map(|(_, at, _)| at.timestamp());
    let mut failing = false;
    loop {
        let got = fetch_fleet(&app.fleet_http, &url, &token).await.and_then(|b| serde_json::from_slice::<Value>(&b).map_err(|e| e.to_string()));
        let wait = match got {
            Ok(v) => {
                if failing {
                    log::info!("{url} answers again, roll progress is back on the machine cards");
                }
                failing = false;
                let events = new_rolls(&v, &mut seen, &mut told, &app.cfg, &app.targets());
                if !events.is_empty() {
                    let _round = app.round.lock().await;
                    let targets = app.targets();
                    note_rolls(&mut *app.store.lock().await, &app.cfg, &targets, events);
                }
                let busy = v.get("active").and_then(Value::as_array).is_some_and(|a| !a.is_empty());
                *app.rolls.write().unwrap_or_else(|e| e.into_inner()) = v;
                if busy { ROLLS_BUSY_EVERY } else { ROLLS_EVERY }
            }
            Err(e) => {
                if !failing {
                    log::info!("{url}: {e}. the machine cards show no roll progress until it answers");
                }
                failing = true;
                *app.rolls.write().unwrap_or_else(|e| e.into_inner()) = Value::Null;
                ROLLS_EVERY
            }
        };
        tokio::time::sleep(wait).await;
    }
}

async fn fleet_loop(app: App, mut tracker: FleetTracker) {
    let (Some(url), Some(token)) = (app.cfg.targets_url.clone(), app.cfg.targets_token.clone()) else { return };
    let mut failing = false;
    let mut tick = tokio::time::interval(FLEET_EVERY);
    tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    loop {
        tick.tick().await;
        let rows = match fetch_fleet(&app.fleet_http, &url, &token).await {
            Ok(body) => tracker.rows(&body, &app.cfg.fleet_net),
            Err(e) => Err(e),
        };
        let rows = match rows {
            Ok(r) => {
                if failing {
                    log::info!("STATS_TARGETS_URL answers again");
                }
                failing = false;
                r
            }
            Err(e) => {
                if !failing {
                    log::warn!("STATS_TARGETS_URL: {e}. keeping the last list");
                }
                failing = true;
                continue;
            }
        };
        let fleet = tracker.update(rows);
        *app.machines.write().unwrap_or_else(|e| e.into_inner()) = tracker.machines();
        let want = tracker.with_static(&app.cfg.targets, &fleet);
        if *app.targets() == want {
            continue;
        }
        save_fleet(&app.cfg.data_dir, &fleet).await;
        let now = Utc::now();
        let names = box_names(&want, &app.cfg);
        {
            let _round = app.round.lock().await;
            let mut store = app.store.lock().await;
            let stored = std::mem::take(&mut *store);
            *store = reconcile(stored, &want, &app.cfg.probes);
            mark_off(&mut store.targets, &want, now);
            *app.targets.write().unwrap_or_else(|e| e.into_inner()) = Arc::new(want);
            if let Err(e) = save(&store, &app.cfg.data_dir).await {
                log::error!("could not write {}: {e}", app.cfg.data_dir.join(STORE_FILE).display());
            }
        }
        keep_metrics(&mut *app.metrics.lock().await, &names);
        app.faults.lock().await.keep_boxes(&names, now.timestamp_millis());
    }
}

fn box_names(targets: &[Target], cfg: &Config) -> Vec<String> {
    let mut names: Vec<String> = targets.iter().map(|t| t.name.clone()).collect();
    for p in &cfg.probes {
        if !names.contains(&p.name) {
            names.push(p.name.clone());
        }
    }
    names
}

async fn check_loop(app: App) {
    let mut tick = tokio::time::interval(app.cfg.check_every);
    tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    let mut last: Option<(Instant, DateTime<Utc>)> = None;
    loop {
        tick.tick().await;
        let (asked, now) = (Instant::now(), Utc::now());
        let moved = last.replace((asked, now)).map_or(TimeDelta::zero(), |last| clock_step(last, (asked, now)));
        let round = app.round.lock().await;
        let targets = app.targets();
        let paths: HashMap<String, Option<String>> = app.store.lock().await.targets.iter().map(|t| (t.name.clone(), t.health_path.clone())).collect();
        let mut set = JoinSet::new();
        for (i, t) in targets.iter().enumerate().filter(|(_, t)| !t.off) {
            let (client, url, first) = (app.client(t), t.url.clone(), paths.get(&t.name).cloned().flatten().unwrap_or_else(|| POLL_PATH.into()));
            let api = if t.fleet { fleet_api_url(&t.url) } else { None };
            set.spawn(async move {
                let (mut p, path) = probe(&client, &url, &first).await;
                let mut said = site_answers(&p);
                if let Some(api) = api.filter(|_| p.ok) {
                    let answer = health_at(&client, &api, POLL_PATH).await;
                    said = site_answers(&answer);
                    with_api(&mut p, answer);
                }
                (i, p, Some(path), said, asked.elapsed())
            });
        }
        let probes = targets.len();
        for (i, t) in app.cfg.probes.iter().enumerate() {
            let (client, url) = (app.reach.clone(), t.url.clone());
            set.spawn(async move { (probes + i, reach(&client, &url).await, None, (None, None), Duration::ZERO) });
        }
        let mut answers = vec![];
        while let Some(Ok(answer)) = set.join_next().await {
            answers.push(answer);
        }
        let mut alerts = vec![];
        let mut reached = vec![];
        let mut stored: HashMap<String, bool> = HashMap::new();
        let mut outside: HashMap<String, Vec<crate::outside::Told>> = HashMap::new();
        {
            let mut store = app.store.lock().await;
            clock_moved(&mut store.targets, moved);
            for (i, p, path, (storage, told), lag) in answers {
                if i >= probes {
                    let t = &app.cfg.probes[i - probes];
                    reached.push((t.name.clone(), probe_timing(&t.url, &p), p.reason.clone(), p.latency_ms));
                    alerts.extend(apply_as(&mut store.probes[i - probes], &format!("{} probe", t.name), p, now, app.cfg.down_after));
                    continue;
                }
                let steps = api_steps(&store, &app.cfg, &targets[i]);
                let Some(t) = store.targets.iter_mut().find(|s| s.name == targets[i].name) else { continue };
                if t.status == Status::Off {
                    continue;
                }
                if let Some(up) = storage {
                    *stored.entry(storage_owner(&app.cfg, &targets[i])).or_insert(true) &= up;
                }
                outside.entry(storage_owner(&app.cfg, &targets[i])).or_default().extend(told);
                if p.ok {
                    t.health_path = path.map(str::to_owned);
                }
                alerts.extend(apply_answer(t, p, now, TimeDelta::from_std(lag).unwrap_or_default(), app.cfg.down_after, &steps));
            }
            for t in store.targets.iter_mut() {
                let answer = stored.get(&t.name).copied();
                if let Some((kind, text)) = crate::monitor_checks::storage(&mut t.storage, &t.name, answer, now, app.cfg.down_after) {
                    push_event(t, now, kind, text.clone());
                    alerts.push(text);
                }
                let told = outside.remove(&t.name).unwrap_or_default();
                alerts.extend(crate::monitor_checks::outside(&mut t.outside, &t.name, &told, now, app.cfg.down_after));
            }
            if let Err(e) = save(&store, &app.cfg.data_dir).await {
                log::error!("could not write {}: {e}", app.cfg.data_dir.join(STORE_FILE).display());
            }
        }
        drop(round);
        if !reached.is_empty() {
            let mut m = app.metrics.lock().await;
            let mut log = app.faults.lock().await;
            let now_ms = now.timestamp_millis();
            for (name, row, why, ms) in reached {
                let Some(h) = m.get_mut(&name) else { continue };
                if let Some(why) = why {
                    log.merge(&name, &row.key(), &[timings::Fault { at: now_ms, code: "down".into(), msg: why, ms: ms as f64 }], now_ms);
                }
                h.timings.add(now.timestamp(), &[row]);
            }
        }
        for text in alerts {
            log::warn!("{text}");
            alert(&app, &text).await;
        }
    }
}

async fn errors_loop(app: App) {
    let mut tick = tokio::time::interval(app.cfg.errors_every);
    tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    loop {
        tick.tick().await;
        let plan = errors_plan(&app).await;
        collect_errors(&app, plan).await;
    }
}

async fn errors_plan(app: &App) -> Vec<(String, Vec<ApiSource>)> {
    let _round = app.round.lock().await;
    let targets = app.targets();
    let seen: HashMap<String, (Option<String>, Option<String>)> = app.store.lock().await.targets.iter().map(|t| (t.name.clone(), (t.health_path.clone(), t.errors_from.clone()))).collect();
    targets
        .iter()
        .filter(|t| !t.off && !t.fleet)
        .filter_map(|t| {
            let (path, last) = seen.get(&t.name).cloned().unwrap_or_default();
            let sources = errors_sources(&targets, t, &app.cfg.api_source, last.as_deref(), agent_only(t, path.as_deref()));
            (!sources.is_empty()).then(|| (t.name.clone(), sources))
        })
        .collect()
}

async fn collect_errors(app: &App, plan: Vec<(String, Vec<ApiSource>)>) {
    let mut set = JoinSet::new();
    for (name, sources) in plan {
        let (fleet, boxes) = (app.fleet_http.clone(), app.boxes.clone());
        set.spawn(async move { (name, pull_errors_from(&sources, &fleet, &boxes).await) });
    }
    let now = Utc::now();
    let mut results = vec![];
    while let Some(Ok(r)) = set.join_next().await {
        results.push(r);
    }
    let mut store = app.store.lock().await;
    for (name, result) in results {
        let Some(t) = store.targets.iter_mut().find(|s| s.name == name) else { continue };
        t.errors_at = Some(now);
        match result {
            Ok((from, rows)) => {
                merge_errors(t, rows);
                t.errors_status = None;
                t.errors_from = Some(from);
            }
            Err(why) => t.errors_status = Some(why),
        }
    }
}

async fn metrics_loop(app: App) {
    let mut tick = tokio::time::interval(app.cfg.metrics_every);
    tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    let mut saved = Instant::now();
    loop {
        tick.tick().await;
        let targets = app.targets();
        let pull_from = Utc::now();
        let (since, pushing): (Vec<Option<DateTime<Utc>>>, Vec<bool>) = {
            let m = app.metrics.lock().await;
            targets.iter().map(|t| m.get(&t.name)).map(|h| (h.and_then(|h| h.latest.as_ref()).map(|s| s.at), h.is_some_and(|h| push_is_fresh(h.pushed_at, pull_from, app.cfg.metrics_every)))).unzip()
        };
        let mut set = JoinSet::new();
        for (i, t) in targets.iter().enumerate().filter(|(i, t)| !t.off && !pushing[*i]) {
            let (client, t, since) = (app.client(t), t.clone(), since[i]);
            set.spawn(async move { (t.name.clone(), pull_metrics(&client, &t, since).await) });
        }
        let mut results = vec![];
        while let Some(Ok(r)) = set.join_next().await {
            results.push(r);
        }
        let now = Utc::now();
        let mut changes = vec![];
        let mut wanted = vec![];
        let mut looks = vec![];
        {
            let mut m = app.metrics.lock().await;
            for (name, mut result) in results {
                let has_token = targets.iter().any(|t| t.name == name && t.token.is_some());
                let Some(h) = m.get_mut(&name) else { continue };
                h.checked_at = Some(now);
                let mut unusable = None;
                if let Ok(answer) = result.as_mut() {
                    h.hear(answer_of(&answer.samples));
                    let ahead = refuse_ahead(&mut answer.samples, now);
                    note_ahead(h, &name, ahead);
                    unusable = only_ahead(&answer.samples, ahead);
                }
                if has_token {
                    if let Some(change) = agent_check(h, &name, result.as_ref().map_err(String::as_str).and_then(|_| unusable.as_deref().map_or(Ok(()), Err)), app.cfg.down_after) {
                        changes.push((name.clone(), change));
                    }
                }
                match result {
                    Ok(answer) => {
                        let mut samples = answer.samples;
                        samples.sort_by_key(|s| s.at);
                        looks.push((name.clone(), crate::monitor_checks::looks(&samples)));
                        let lines = erroring_lines(&samples);
                        if !lines.is_empty() {
                            wanted.push((name.clone(), lines));
                        }
                        for s in samples {
                            h.add(s);
                        }
                        if let Some(change) = heat_check(h, &name) {
                            changes.push((name.clone(), change));
                        }
                        h.agent = answer.agent;
                        h.status = None;
                    }
                    Err(why) => h.status = Some(why),
                }
            }
        }
        let mut alerts = vec![];
        if !changes.is_empty() {
            let _round = app.round.lock().await;
            let mut store = app.store.lock().await;
            for (name, (kind, text)) in changes {
                let Some(t) = store.targets.iter_mut().find(|t| t.name == name) else { continue };
                if t.status != Status::Up {
                    continue;
                }
                push_event(t, now, kind, text.clone());
                alerts.push(text);
            }
        }
        for (name, looks) in looks {
            alerts.extend(service_alerts(&app, &name, &looks).await);
        }
        for text in alerts {
            log::warn!("{text}");
            alert(&app, &text).await;
        }
        capture_faults(&app, wanted).await;
        if saved.elapsed() >= METRICS_SAVE_EVERY {
            save_metrics(&app).await;
            save_faults(&app).await;
            saved = Instant::now();
        }
    }
}

async fn service_alerts(app: &App, name: &str, looks: &[crate::monitor_checks::Look]) -> Vec<String> {
    let _round = app.round.lock().await;
    let mut store = app.store.lock().await;
    let going_down = |t: &TargetState| t.failures > 0 && t.failures + 1 >= app.cfg.down_after;
    let health_path = store.targets.iter().find(|t| t.name == name).and_then(|t| t.health_path.clone());
    let site = app.targets().iter().find(|t| t.name == name).map(|t| site_of(&app.cfg, t, health_path.as_deref()));
    let started = Utc::now() - TimeDelta::from_std(app.started.elapsed()).unwrap_or_default();
    let told_until = store
        .targets
        .iter()
        .filter(|t| t.name == name || Some(&t.name) == site.as_ref())
        .map(|t| if t.status == Status::Down || going_down(t) { DateTime::<Utc>::MAX_UTC } else { t.since.unwrap_or(started) })
        .fold(started, DateTime::max);
    let Some(t) = store.targets.iter_mut().find(|t| t.name == name) else { return vec![] };
    let mut said = vec![];
    if t.status != Status::Off {
        said.extend(crate::monitor_checks::disk(&mut t.disk, name, looks, Utc::now(), app.cfg.down_after));
    }
    if t.status != Status::Up {
        crate::monitor_checks::box_away(&mut t.services, looks);
    } else {
        let looks = &crate::monitor_checks::without_unwell(looks, told_until);
        said.extend(if going_down(t) {
            crate::monitor_checks::services(&mut t.services, name, &crate::monitor_checks::without_apis(looks), app.cfg.down_after)
        } else {
            crate::monitor_checks::services(&mut t.services, name, looks, app.cfg.down_after)
        });
    }
    let mut alerts = vec![];
    for (kind, text) in said {
        push_event(t, Utc::now(), kind, text.clone());
        alerts.push(text);
    }
    if !alerts.is_empty() {
        if let Err(e) = save(&store, &app.cfg.data_dir).await {
            log::error!("could not write {}: {e}", app.cfg.data_dir.join(STORE_FILE).display());
        }
    }
    alerts
}

fn push_is_fresh(pushed_at: Option<DateTime<Utc>>, now: DateTime<Utc>, every: Duration) -> bool {
    let window = TimeDelta::from_std(every * 3).unwrap_or(TimeDelta::seconds(45));
    pushed_at.is_some_and(|p| now - p < window)
}

fn pusher(targets: &[Target], headers: &axum::http::HeaderMap, claimed: Option<&str>) -> Option<String> {
    use sha2::{Digest, Sha256};
    let given = headers.get(axum::http::header::AUTHORIZATION)?.to_str().ok()?.strip_prefix("Bearer ")?.trim();
    if given.is_empty() {
        return None;
    }
    let given = Sha256::digest(given);
    let matched: Vec<&Target> = targets.iter().filter(|t| t.token.as_deref().is_some_and(|tok| Sha256::digest(tok) == given)).collect();
    let named = claimed.and_then(|c| matched.iter().find(|t| t.name == c));
    named.or_else(|| matched.iter().find(|t| t.fleet)).or_else(|| matched.first()).map(|t| t.name.clone())
}

#[derive(Deserialize)]
struct PushBody {
    #[serde(default)]
    r#box: Option<String>,
    #[serde(default)]
    link: Option<Link>,
    #[serde(default)]
    agent: Option<Value>,
    #[serde(default)]
    samples: Vec<Sample>,
}

fn stamp_link(samples: &mut [Sample], link: Option<Link>, received: DateTime<Utc>) {
    let Some(last) = samples.last_mut() else { return };
    let mut link = link.unwrap_or_default();
    let age = (received - last.at).num_microseconds().unwrap_or(0) as f64 / 1000.0;
    link.lag_ms = Some(round((age - link.offset_ms.unwrap_or(0.0)).max(0.0), 2));
    last.link = Some(link);
}

async fn push(State(app): State<App>, headers: axum::http::HeaderMap, body: axum::body::Bytes) -> Response {
    let received = Utc::now();
    if pusher(&app.targets(), &headers, None).is_none() {
        return (StatusCode::UNAUTHORIZED, Json(json!({ "error": "token refused" }))).into_response();
    }
    let body: PushBody = match serde_json::from_slice(&body) {
        Ok(b) => b,
        Err(e) => return (StatusCode::BAD_REQUEST, Json(json!({ "error": format!("bad push: {e}") }))).into_response(),
    };
    let Some(name) = pusher(&app.targets(), &headers, body.r#box.as_deref()) else {
        return (StatusCode::UNAUTHORIZED, Json(json!({ "error": "token refused" }))).into_response();
    };
    let mut samples = body.samples;
    let answer = answer_of(&samples);
    let ahead = refuse_ahead(&mut samples, received);
    samples.sort_by_key(|s| s.at);
    let extra = samples.len().saturating_sub(PUSH_KEEP);
    samples.drain(..extra);
    stamp_link(&mut samples, body.link, received);
    let unusable = only_ahead(&samples, ahead);
    let mut acked = samples.last().map(|s| s.at);
    let lines = erroring_lines(&samples);
    let looks = crate::monitor_checks::looks(&samples);
    let (change, heat) = {
        let mut m = app.metrics.lock().await;
        let h = m.entry(name.clone()).or_default();
        h.checked_at = Some(received);
        h.pushed_at = Some(received);
        h.hear(answer);
        note_ahead(h, &name, ahead);
        if unusable.is_some() {
            acked = Some(resend_from(h, received));
        }
        for s in samples {
            h.add(s);
        }
        if body.agent.is_some() {
            h.agent = body.agent;
        }
        h.status = None;
        (agent_check(h, &name, unusable.as_deref().map_or(Ok(()), Err), app.cfg.down_after), heat_check(h, &name))
    };
    let mut agent_said = None;
    if change.is_some() || heat.is_some() {
        let _round = app.round.lock().await;
        let mut store = app.store.lock().await;
        if let Some(t) = store.targets.iter_mut().find(|t| t.name == name && t.status == Status::Up) {
            for (kind, text) in change.iter().chain(heat.iter()) {
                push_event(t, received, kind, text.clone());
                log::info!("{text}");
            }
            agent_said = change.map(|(_, text)| text);
        }
    }
    for text in agent_said.into_iter().chain(heat.map(|(_, text)| text)) {
        let app = app.clone();
        tokio::spawn(async move { alert(&app, &text).await });
    }
    {
        let (app, name) = (app.clone(), name.clone());
        tokio::spawn(async move {
            for text in service_alerts(&app, &name, &looks).await {
                log::warn!("{text}");
                alert(&app, &text).await;
            }
        });
    }
    if !lines.is_empty() {
        let app = app.clone();
        tokio::spawn(async move { capture_faults(&app, vec![(name, lines)]).await });
    }
    Json(json!({ "received_at": received, "replied_at": Utc::now(), "acked": acked })).into_response()
}

async fn github_ids(State(app): State<App>, headers: axum::http::HeaderMap) -> Response {
    if pusher(&app.targets(), &headers, None).is_none() {
        return (StatusCode::UNAUTHORIZED, Json(json!({ "error": "token refused" }))).into_response();
    }
    let cfg = &app.github.cfg;
    let ids: Vec<u64> = if cfg.ready() { cfg.allowed.clone() } else { Vec::new() };
    Json(json!({ "ids": ids })).into_response()
}

async fn github_ticket(State(app): State<App>, req: axum::extract::Request) -> Response {
    if pusher(&app.targets(), req.headers(), None).is_none() {
        return (StatusCode::UNAUTHORIZED, Json(json!({ "error": "token refused" }))).into_response();
    }
    let body = axum::body::to_bytes(req.into_body(), 1024).await.unwrap_or_default();
    let v: Value = serde_json::from_slice(&body).unwrap_or(Value::Null);
    let ticket = v.get("ticket").and_then(Value::as_str).unwrap_or("");
    let cfg = &app.github.cfg;
    match app.tickets.redeem(ticket, Instant::now()) {
        Some(b) if cfg.ready() && cfg.allows(b.id) => Json(json!({ "id": b.id, "login": b.login, "call": b.call, "level": "edit" })).into_response(),
        _ => (StatusCode::UNAUTHORIZED, Json(json!({ "error": "signed out" }))).into_response(),
    }
}

fn push_router(app: App) -> Router {
    Router::new()
        .route("/push", post(push))
        .route("/github-ids", get(github_ids))
        .route("/github-ticket", post(github_ticket))
        .layer(axum::extract::DefaultBodyLimit::max(PUSH_MAX_BYTES))
        .with_state(app)
        .layer(axum::middleware::map_response(crate::agent::no_store))
}

fn erroring_lines(samples: &[Sample]) -> Vec<(String, u64)> {
    let mut by: HashMap<String, u64> = HashMap::new();
    for t in samples.iter().flat_map(|s| s.timings.iter()).filter(|t| t.err > 0 || t.e4 > 0) {
        *by.entry(t.key()).or_default() += t.err + t.e4;
    }
    let mut out: Vec<(String, u64)> = by.into_iter().collect();
    out.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
    out.truncate(crate::fault_log::PULL_PER_ROUND);
    out
}

fn fault_rows(v: &Value) -> Vec<timings::Fault> {
    v.get("rows").and_then(Value::as_array).into_iter().flatten().filter_map(|r| serde_json::from_value(r.clone()).ok()).collect()
}

async fn capture_faults(app: &App, wanted: Vec<(String, Vec<(String, u64)>)>) {
    let mut set = JoinSet::new();
    for (name, lines) in wanted {
        let Some(t) = app.targets().iter().find(|t| t.name == name && t.token.is_some()).cloned() else { continue };
        for (key, _) in lines {
            let (client, t, name) = (app.client(&t), t.clone(), name.clone());
            set.spawn(async move {
                let got = pull_faults(&client, &t, &key).await;
                (name, key, got)
            });
        }
    }
    let mut got = vec![];
    while let Some(Ok(r)) = set.join_next().await {
        got.push(r);
    }
    let now = Utc::now().timestamp_millis();
    let mut log = app.faults.lock().await;
    for (name, key, res) in got {
        match res {
            Ok(v) => {
                log.merge(&name, &key, &fault_rows(&v), now);
            }
            Err(e) => log::debug!("{name}: errors of {}: {e}", key.replace('\u{1f}', " ")),
        }
    }
    log.prune(now);
}

async fn save_faults(app: &App) {
    let log = app.faults.lock().await;
    if let Err(e) = crate::fault_log::save(&log, &app.cfg.data_dir).await {
        log::error!("could not write {}: {e}", app.cfg.data_dir.join(crate::fault_log::FILE).display());
    }
}

async fn alert(app: &App, text: &str) {
    let Some(url) = &app.cfg.webhook else { return };
    match app.hooks.post(url).json(&json!({ "content": text, "text": text })).send().await {
        Ok(res) if res.status().is_success() => {}
        Ok(res) => log::warn!("the webhook answered {}", res.status()),
        Err(e) => log::warn!("the webhook: {}", error_text(&e)),
    }
}

fn follow_alerts(app: &App, runner: Option<Value>) {
    let mut followers = vec![("beta", app.slots.follow_status()), ("live", app.slots.live_status()), ("stats", app.slots.stats_status())];
    followers.extend(runner.map(|r| ("runner", r)));
    send_follow_alerts(app, followers);
}

fn alert_cut_off(app: &App, who: &'static str, mut status: Value) {
    status["at"] = json!(Utc::now().to_rfc3339());
    send_follow_alerts(app, vec![(who, status)]);
}

fn send_follow_alerts(app: &App, followers: Vec<(&'static str, Value)>) {
    let Some(url) = app.cfg.webhook.clone() else { return };
    let (alerts, cfg, busy) = (app.follow_alerts.clone(), app.cfg.clone(), app.slots.running().is_some());
    tokio::spawn(async move {
        if alerts.notice(&cfg.data_dir, &followers, busy, Utc::now(), Instant::now()) {
            alerts.deliver(&cfg.data_dir, &url).await;
        }
    });
}

async fn follow_alerts_loop(app: App) {
    loop {
        tokio::time::sleep(crate::monitor_follow_alerts::EVERY).await;
        let runner = app.slots.runner_follow_status().await;
        follow_alerts(&app, Some(runner));
    }
}

async fn runner_again_loop(app: App) {
    loop {
        tokio::time::sleep(crate::monitor_follow_alerts::EVERY).await;
        let runner = app.slots.runner_follow_status().await;
        crate::slot_ctl::runner_again(&app.slots, &runner).await;
    }
}

async fn backup_check(app: &App, url: &str, now: DateTime<Utc>) {
    let mut due = false;
    for (key, text) in crate::monitor_backup::alerts(&app.cfg.backup_dir, &app.cfg.data_dir, now).await {
        due |= app.follow_alerts.add_until_posted(&app.cfg.data_dir, key, text, now);
    }
    if due {
        app.follow_alerts.deliver(&app.cfg.data_dir, url).await;
    }
}

async fn backup_loop(app: App, url: String) {
    loop {
        backup_check(&app, &url, Utc::now()).await;
        tokio::time::sleep(crate::monitor_backup::EVERY).await;
    }
}

async fn page(State(app): State<App>, headers: axum::http::HeaderMap) -> Response {
    let html = if app.github.reader(&headers, Instant::now()) {
        PAGE.to_owned()
    } else {
        login_page(app.github.cfg.ready())
    };
    ([(axum::http::header::VARY, "Cookie")], Html(html)).into_response()
}

fn login_page(github: bool) -> String {
    if github {
        LOGIN.replacen(r#"<body data-github="off">"#, r#"<body data-github="on">"#, 1)
    } else {
        LOGIN.to_owned()
    }
}

async fn me(State(app): State<App>, headers: axum::http::HeaderMap) -> Json<Value> {
    Json(app.github.status(&headers))
}

async fn icon_small() -> impl IntoResponse {
    ([(axum::http::header::CONTENT_TYPE, "image/png")], ICON_32)
}

async fn icon_large() -> impl IntoResponse {
    ([(axum::http::header::CONTENT_TYPE, "image/png")], ICON_180)
}

async fn monitor_health(State(app): State<App>, headers: axum::http::HeaderMap) -> Json<Value> {
    let (beta, live, stats) = (app.slots.follow_status(), app.slots.live_status(), app.slots.stats_status());
    let runner = app.slots.runner_follow_status().await;
    let sign_ins = json!({ "github": app.github.sign_in_file().0 });
    let backup = crate::monitor_backup::health(&app.cfg.backup_dir, Utc::now()).await;
    if crate::slot_ctl::can_view(&app.slots, &headers) {
        return Json(json!({ "ok": true, "up_secs": app.started.elapsed().as_secs(), "targets": app.targets().len(), "probes": app.cfg.probes.len(), "build": app.cfg.build, "version": app.cfg.version, "sign_ins": sign_ins, "beta_follows_main": beta, "live_follows_beta": live, "live_train": app.slots.train_status(true), "stats_follows_main": stats, "runner_follows_main": runner, "backup": backup }));
    }
    let deploy = &beta["deploy"];
    let beta_last = json!({ "action": deploy["status"], "at": deploy["at"], "version": deploy["version"], "from": "" });
    Json(json!({ "ok": true, "build": app.cfg.build, "version": app.cfg.version, "sign_ins": sign_ins, "beta_follows_main": public_follow(&beta, &beta_last), "live_follows_beta": public_follow(&live, &live["last"]), "live_train": app.slots.train_status(false), "stats_follows_main": public_follow(&stats, &stats["last"]), "runner_follows_main": public_follow(&runner, &runner["last"]), "backup": backup }))
}

fn public_follow(full: &Value, last: &Value) -> Value {
    json!({
        "on": full["on"],
        "status": full["status"],
        "version": full["version"],
        "at": full["at"],
        "last": { "action": last["action"], "at": last["at"], "version": last["version"], "from": last["from"] },
    })
}

fn hub_errors(v: &mut Value, name: &str, hubs: &[&TargetState]) {
    let mut rows: Vec<Value> = hubs.iter().flat_map(|h| h.errors.iter().map(|r| with_machine(r, &h.name))).filter(|r| r["machine"] == name).collect();
    rows.sort_by_key(|r| std::cmp::Reverse(r.get("id").and_then(Value::as_i64).unwrap_or(0)));
    rows.dedup_by(|a, b| a.get("id").and_then(Value::as_i64).is_some_and(|id| b.get("id").and_then(Value::as_i64) == Some(id)));
    rows.truncate(ERRORS_PULL);
    let read: Vec<&&TargetState> = hubs.iter().filter(|h| h.errors_status.is_none() && h.errors_at.is_some()).collect();
    v["fleet"] = json!(true);
    v["errors"] = json!(rows);
    v["errors_at"] = json!(read.iter().filter_map(|h| h.errors_at).max());
    v["errors_status"] = match (read.is_empty(), hubs.iter().find_map(|h| h.errors_status.as_deref())) {
        (false, _) => Value::Null,
        (true, Some(why)) => json!(format!("this machine's reports are kept with the hub's, and those can't be read: {why}")),
        (true, None) => json!("this machine's reports are kept with the hub's, not read yet"),
    };
}

async fn state(State(app): State<App>) -> Json<Value> {
    let store = app.store.lock().await;
    let metrics = app.metrics.lock().await;
    let fleet: HashSet<String> = app.targets().iter().filter(|t| t.fleet).map(|t| t.name.clone()).collect();
    let hubs: Vec<&TargetState> = store.targets.iter().filter(|t| !fleet.contains(&t.name)).collect();
    let targets: Vec<Value> = store
        .targets
        .iter()
        .map(|t| {
            let mut v = view(t);
            if fleet.contains(&t.name) {
                hub_errors(&mut v, &t.name, &hubs);
            }
            v["metrics"] = metrics.get(&t.name).map(History::summary).unwrap_or(Value::Null);
            v
        })
        .collect();
    Json(json!({
        "now": Utc::now(),
        "monitor": {
            "build": app.cfg.build,
            "up_secs": app.started.elapsed().as_secs(),
            "check_every_secs": app.cfg.check_every.as_secs(),
            "errors_every_secs": app.cfg.errors_every.as_secs(),
            "metrics_every_secs": app.cfg.metrics_every.as_secs(),
            "down_after": app.cfg.down_after,
            "webhook": app.cfg.webhook.is_some(),
        },
        "targets": targets,
        "probes": store.probes.iter().map(probe_view).collect::<Vec<_>>(),
    }))
}

#[derive(Deserialize)]
struct SeriesQuery {
    target: String,
    range: Option<String>,
}

fn polled(app: &App, store: &Store, target: &str) -> Option<ApiHealth> {
    let t = store.targets.iter().find(|t| t.name == target).filter(|t| !t.recent.is_empty())?;
    Some(ApiHealth { from: "monitor".into(), path: t.health_path.clone().unwrap_or_else(|| POLL_PATH.into()), every_secs: app.cfg.check_every.as_secs(), runs: t.recent.iter().cloned().collect() })
}

fn with_poll(s: &Sample, poll: Option<ApiHealth>) -> Sample {
    let mut s = s.clone();
    if let Some(poll) = poll {
        let who = if poll.path == AGENT_PATH { "agent" } else { "api" };
        let i = s.containers.iter().position(|c| c.first_of(who)).or_else(|| s.containers.iter().position(|c| c.name == who)).or_else(|| s.containers.iter().position(|c| c.service.as_deref() == Some(who)));
        if let Some(c) = i.map(|i| &mut s.containers[i]) {
            c.api = Some(poll);
        }
    }
    s
}

async fn series(State(app): State<App>, Query(q): Query<SeriesQuery>) -> Response {
    let range = q.range.unwrap_or_else(|| "1h".into());
    let Some(tier) = TIERS.iter().position(|(name, _, _)| *name == range) else {
        return (StatusCode::BAD_REQUEST, Json(json!({ "error": "range: 1h, 24h or 7d" }))).into_response();
    };
    let poll = polled(&app, &*app.store.lock().await, &q.target);
    let m = app.metrics.lock().await;
    let Some(h) = m.get(&q.target) else {
        return (StatusCode::NOT_FOUND, Json(json!({ "error": "no such box" }))).into_response();
    };
    let mut out = h.series(tier);
    out["target"] = json!(q.target);
    out["range"] = json!(range);
    out["bucket_secs"] = json!(TIERS[tier].1);
    out["now"] = json!(Utc::now());
    out["latest"] = json!(h.latest.as_ref().map(|l| with_poll(l, poll)));
    out["status"] = json!(h.status);
    out["checked_at"] = json!(h.checked_at);
    out["agent"] = json!(h.agent);
    Json(out).into_response()
}

fn image_tag(image: &str) -> Option<String> {
    let image = image.trim();
    let short = |d: &str| d.trim_start_matches("sha256:").chars().take(12).collect::<String>();
    if image.starts_with("sha256:") {
        return Some(short(image)).filter(|s| !s.is_empty());
    }
    let (base, digest) = match image.split_once('@') {
        Some((b, d)) => (b, Some(d)),
        None => (image, None),
    };
    let last = base.rsplit('/').next().unwrap_or(base);
    match last.split_once(':') {
        Some((_, tag)) if !tag.is_empty() => Some(tag.to_owned()),
        _ => digest.map(short).filter(|s| !s.is_empty()),
    }
}

fn machine_view(t: &Target, hub: bool, meta: Option<&Machine>, hub_ip: Option<&str>, s: Option<&TargetState>, h: Option<&History>) -> Value {
    let latest = h.and_then(|h| h.latest.as_ref());
    let containers: Vec<Value> = latest
        .map(|l| {
            l.containers
                .iter()
                .map(|c| {
                    json!({
                        "name": c.name,
                        "service": c.service,
                        "project": c.project,
                        "tag": image_tag(&c.image),
                        "state": c.state,
                        "health": c.health,
                        "up_since": c.up_since,
                        "restarts": c.restarts,
                        "cpu_pct": c.cpu_pct,
                        "mem_bytes": c.mem_bytes,
                        "mem_limit": c.mem_limit,
                        "exit_code": c.exit_code,
                        "check": c.check,
                    })
                })
                .collect()
        })
        .unwrap_or_default();
    let (role, ip, priority, trusted) = if hub {
        ("hub", hub_ip.map(str::to_owned), Some(crate::fleet::HUB_PRIORITY), Some(true))
    } else if t.fleet {
        ("node", meta.and_then(|m| m.ip.clone()), meta.and_then(|m| m.priority), meta.and_then(|m| m.trusted))
    } else {
        ("box", None, None, None)
    };
    json!({
        "name": t.name,
        "role": role,
        "ip": ip,
        "priority": priority,
        "trusted": trusted,
        "fleet_state": if t.fleet { meta.and_then(|m| m.state.clone()) } else { None },
        "status": s.map(|s| s.status).unwrap_or_default(),
        "since": s.and_then(|s| s.since),
        "last_ok": s.and_then(|s| s.last_ok),
        "checked_at": s.and_then(|s| s.checked_at),
        "reason": s.and_then(|s| s.reason.clone()),
        "seen": latest.map(|l| l.at),
        "agent_build": h.and_then(|h| h.agent.as_ref()).and_then(|a| a.get("build")).and_then(Value::as_str),
        "metrics_status": h.and_then(|h| h.status.clone()),
        "containers": containers,
    })
}

async fn machines(State(app): State<App>) -> Json<Value> {
    let targets = app.targets();
    let meta = app.machines.read().unwrap_or_else(|e| e.into_inner()).clone();
    let hub = app.cfg.targets.first().map(|t| t.name.clone());
    let rolls = app.rolls.read().unwrap_or_else(|e| e.into_inner()).clone();
    let store = app.store.lock().await;
    let m = app.metrics.lock().await;
    let out: Vec<Value> = targets
        .iter()
        .map(|t| {
            let is_hub = !t.fleet && hub.as_deref() == Some(t.name.as_str());
            let mut v = machine_view(t, is_hub, meta.get(&t.name), app.cfg.hub_ip.as_deref(), store.targets.iter().find(|s| s.name == t.name), m.get(&t.name));
            let machine = if is_hub { Some(crate::fleet::HUB_MACHINE) } else if t.fleet { Some(t.name.as_str()) } else { None };
            if let Some(r) = machine.and_then(|name| roll_for(&rolls, name)) {
                v["roll"] = r;
            }
            v
        })
        .collect();
    Json(json!({ "now": Utc::now(), "machines": out }))
}

#[derive(Clone, Debug, PartialEq)]
struct ApiSource {
    name: String,
    url: String,
    token: String,
    fleet: bool,
}

fn api_sources(targets: &[Target], wanted: &[String], last: Option<&str>) -> Vec<ApiSource> {
    let api = |t: &Target| {
        let token = t.token.clone().filter(|_| !t.off)?;
        let url = if t.fleet { fleet_api_url(&t.url)? } else { t.url.clone() };
        Some(ApiSource { name: t.name.clone(), url, token, fleet: t.fleet })
    };
    let mut out: Vec<ApiSource> = targets.iter().filter(|t| t.fleet).chain(targets.iter().filter(|t| !t.fleet)).filter_map(api).collect();
    out.sort_by_key(|s| (wanted.iter().position(|w| *w == s.name).unwrap_or(usize::MAX), last != Some(s.name.as_str())));
    out
}

const NODE_TOKEN_REFUSED: &str = "401: token refused. the node's token from fleet and its api's OPS_TOKEN must match";

fn agent_only(t: &Target, health_path: Option<&str>) -> bool {
    health_path == Some("/health") || reqwest::Url::parse(&t.url).ok().and_then(|u| u.port()) == Some(FLEET_AGENT_PORT)
}

fn errors_sources(targets: &[Target], t: &Target, wanted: &[String], last: Option<&str>, agent_only: bool) -> Vec<ApiSource> {
    let mine: Vec<Target> = targets.iter().filter(|o| o.name == t.name || (o.fleet && !agent_only)).cloned().collect();
    api_sources(&mine, wanted, last)
}

async fn pull_errors_from(sources: &[ApiSource], fleet: &reqwest::Client, boxes: &reqwest::Client) -> Result<(String, Vec<Value>), String> {
    let mut tried = vec![];
    for s in sources {
        match pull_errors(if s.fleet { fleet } else { boxes }, s).await {
            Ok(rows) => return Ok((s.name.clone(), rows)),
            Err(why) => tried.push((s.name.as_str(), why)),
        }
    }
    Err(match tried.as_slice() {
        [] => "no OPS_TOKEN for this box".into(),
        [(_, why)] => why.clone(),
        all => all.iter().map(|(n, why)| format!("{n}: {why}")).collect::<Vec<_>>().join("; "),
    })
}

async fn pull_deploys(client: &reqwest::Client, s: &ApiSource, after: i64) -> Result<Value, String> {
    let token = &s.token;
    let res = client
        .get(format!("{}/api/deploys", s.url))
        .query(&[("limit", DEPLOYS_KEEP as i64), ("after", after)])
        .bearer_auth(token)
        .send()
        .await
        .map_err(|e| error_text(&e))?;
    match res.status().as_u16() {
        200 => res.json::<Value>().await.map_err(|e| format!("bad json: {e}")).and_then(|v| if v.get("deploys").is_some_and(Value::is_array) { Ok(v) } else { Err("no deploys in the answer".into()) }),
        401 if s.fleet => Err(NODE_TOKEN_REFUSED.into()),
        401 => Err("401: token refused. OPS_TOKENS here and OPS_TOKEN in that box's .env must match".into()),
        404 => Err("404: that api predates /api/deploys, or has no ADMIN_NAMES and no OPS_TOKEN".into()),
        code => Err(format!("{code}")),
    }
}

#[derive(Default)]
struct DeployCache {
    checked: Option<Instant>,
    full_at: Option<Instant>,
    from: Option<String>,
    deploys: Vec<Value>,
    events: Value,
    event_days: Value,
    tried: Vec<Value>,
    version: u64,
    any: bool,
}

fn deploy_id(v: &Value) -> i64 {
    v.get("id").and_then(Value::as_i64).unwrap_or(0)
}

fn merge_deploys(old: &[Value], got: Vec<Value>, full: bool) -> Vec<Value> {
    let mut out: Vec<Value> = got.into_iter().filter(|v| deploy_id(v) > 0).collect();
    if !full {
        let seen: HashSet<i64> = out.iter().map(deploy_id).collect();
        out.extend(old.iter().filter(|v| !seen.contains(&deploy_id(v))).cloned());
    }
    out.sort_by_key(|v| std::cmp::Reverse(deploy_id(v)));
    out.dedup_by_key(|v| deploy_id(v));
    out.truncate(DEPLOYS_KEEP);
    out
}

async fn refresh_deploys(app: &App, c: &mut DeployCache) {
    if c.checked.is_some_and(|at| at.elapsed() < DEPLOYS_FRESH) {
        return;
    }
    let sources = api_sources(&app.targets(), &app.cfg.api_source, c.from.as_deref());
    pull_into(c, &sources, &app.fleet_http, &app.boxes).await;
}

async fn pull_into(c: &mut DeployCache, sources: &[ApiSource], fleet: &reqwest::Client, boxes: &reqwest::Client) {
    let full = !c.any || c.full_at.map_or(true, |at| at.elapsed() >= DEPLOYS_FULL_EVERY);
    let after = if full { 0 } else { c.deploys.first().map(deploy_id).unwrap_or(0) };
    let mut tried = vec![];
    for t in sources {
        match pull_deploys(if t.fleet { fleet } else { boxes }, t, after).await {
            Ok(mut v) => {
                let got = v.get_mut("deploys").map(Value::take).and_then(|d| serde_json::from_value::<Vec<Value>>(d).ok()).unwrap_or_default();
                let next = merge_deploys(&c.deploys, got, full);
                if next != c.deploys || !c.any {
                    c.version += 1;
                    c.deploys = next;
                }
                c.events = v.get_mut("events").map(Value::take).unwrap_or(Value::Null);
                c.event_days = v.get_mut("event_days").map(Value::take).unwrap_or(Value::Null);
                c.from = Some(t.name.clone());
                c.any = true;
                if full {
                    c.full_at = Some(Instant::now());
                }
                break;
            }
            Err(e) => tried.push(json!({ "target": t.name, "error": e })),
        }
    }
    c.tried = tried;
    c.checked = Some(Instant::now());
}

#[derive(Deserialize, Default)]
struct DeploysQuery {
    have: Option<u64>,
}

fn deploy_answer(c: &DeployCache, have: Option<u64>) -> Value {
    if !c.any {
        return json!({ "from": null, "log": null, "tried": c.tried });
    }
    let mut log = json!({ "events": c.events, "event_days": c.event_days, "version": c.version, "count": c.deploys.len(), "keep": DEPLOYS_KEEP });
    if have == Some(c.version) {
        log["same"] = json!(true);
    } else {
        log["deploys"] = json!(c.deploys);
    }
    json!({ "from": c.from, "log": log, "tried": c.tried })
}

async fn deploys(State(app): State<App>, q: Result<Query<DeploysQuery>, axum::extract::rejection::QueryRejection>) -> Json<Value> {
    let have = q.ok().and_then(|Query(q)| q.have);
    let mut out = {
        let mut c = app.deploy_log.lock().await;
        refresh_deploys(&app, &mut c).await;
        deploy_answer(&c, have)
    };
    let hub = app.cfg.targets.first().map(|t| t.name.clone());
    let m = app.metrics.lock().await;
    let machines: Vec<Value> = app
        .targets()
        .iter()
        .map(|t| {
            let agent = m.get(&t.name).and_then(|h| h.agent.as_ref());
            json!({
                "name": t.name,
                "hub": !t.fleet && hub.as_deref() == Some(t.name.as_str()),
                "agent_build": agent.and_then(|a| a.get("build")),
                "pages": agent.and_then(|a| a.get("pages")).filter(|p| !p.is_null()),
                "reported": agent.is_some(),
            })
        })
        .collect();
    out["machines"] = json!(machines);
    drop(m);
    let (list, at, error) = {
        let c = app.versions.lock().await;
        (c.list.clone(), c.at, c.error.clone())
    };
    out["versions"] = json!(list);
    out["versions_at"] = json!(at);
    out["versions_error"] = json!(error);
    out["live_train"] = app.slots.train_status(true);
    out["now"] = json!(Utc::now());
    Json(out)
}

#[derive(Default)]
struct VersionCache {
    labels: crate::live_train::Labels,
    forced: Option<Instant>,
    next_tries: Option<(String, u32)>,
    list: Vec<Value>,
    at: Option<DateTime<Utc>>,
    error: String,
    merged: (Option<DateTime<Utc>>, Vec<crate::monitor_git::Merge>),
}

#[derive(Deserialize)]
struct BuiltQuery {
    #[serde(default)]
    have: String,
}

async fn built(State(app): State<App>, Query(q): Query<BuiltQuery>) -> Json<Value> {
    let c = app.versions.lock().await;
    Json(crate::monitor_built::answer(&c.merged.1, c.merged.0, Utc::now(), q.have != crate::monitor_built::mark()))
}

async fn versions(app: &App) -> Vec<Value> {
    app.versions.lock().await.list.clone()
}

async fn refresh_versions(app: &App) -> bool {
    let Some(base) = app.cfg.versions_from.as_deref() else { return false };
    let mut repo = app.repo.lock().await;
    let got = pull_versions(&mut repo, &app.hooks, base).await;
    repo.failed = got.is_err().then(Instant::now);
    let merged = repo.merged();
    let mut c = app.versions.lock().await;
    if !merged.1.is_empty() {
        c.merged = merged;
    }
    match got {
        Ok(list) => {
            c.list = list;
            c.at = Some(Utc::now());
            c.error.clear();
            true
        }
        Err(e) => {
            log::warn!("versions from {base}: {e}");
            c.error = crate::release::clean(&e, 120);
            false
        }
    }
}

async fn first_versions(app: &App) {
    let loaded = app.versions.lock().await.at.is_some();
    if loaded {
        return;
    }
    let rested = rested(app).await;
    let loaded = app.versions.lock().await.at.is_some();
    if !loaded && rested {
        refresh_versions(app).await;
    }
}

async fn rested(app: &App) -> bool {
    let failed = app.repo.lock().await.failed;
    failed.is_none_or(|at| at.elapsed() >= VERSIONS_RETRY)
}

async fn github_limit(app: &App) -> Option<String> {
    Some(app.versions.lock().await.error.clone()).filter(|e| e.starts_with(crate::monitor_git::LIMIT))
}

fn no_compare(from: &str, to: &str, e: &str, then: &str) -> String {
    if e.contains(crate::monitor_git::LIMIT) {
        return format!("{to} waits, {}", &e[e.find(crate::monitor_git::LIMIT).unwrap_or(0)..]);
    }
    format!("could not compare {from} to {to} ({e}){then}")
}

async fn versions_loop(app: App) {
    if app.cfg.versions_from.is_none() {
        return;
    }
    loop {
        let wait = if refresh_versions(&app).await { VERSIONS_FRESH } else { VERSIONS_RETRY };
        tokio::time::sleep(wait).await;
    }
}

fn newest_version(list: &[Value]) -> Option<&str> {
    list.iter().find(|v| v["older"] != true)?["release"].as_str()
}

fn listed(list: &[Value], version: &str) -> bool {
    list.iter().any(|v| v["release"].as_str() == Some(version))
}

async fn released(app: &App, version: &str) -> Result<(), &'static str> {
    if !crate::slots::above_floor(version) {
        return Err(crate::slots::NOT_RELEASED);
    }
    if app.cfg.versions_from.is_none() {
        return Ok(());
    }
    let ask = {
        let mut c = app.versions.lock().await;
        if listed(&c.list, version) {
            return Ok(());
        }
        let ask = c.forced.is_none_or(|at| at.elapsed() >= VERSIONS_RECHECK);
        if ask {
            c.forced = Some(Instant::now());
        }
        ask
    };
    if ask {
        refresh_versions(app).await;
    }
    if listed(&versions(app).await, version) { Ok(()) } else { Err(crate::slots::NOT_RELEASED) }
}

fn released_gate(app: App) -> crate::slot_ctl::Released {
    Arc::new(move |version: String| {
        let app = app.clone();
        Box::pin(async move {
            let released = released(&app, &version).await;
            let main_on = main_on(&app).await;
            crate::slot_ctl::Seen { released, main_on }
        })
    })
}

fn landed_gate(app: App) -> crate::slot_ctl::Landed {
    Arc::new(move |slot: String, version: String| {
        let app = app.clone();
        Box::pin(async move { instances_on(&app, &slot, &version).await })
    })
}

const CHANGED_WAIT: Duration = Duration::from_secs(20);

fn changed_gate(hooks: reqwest::Client, repo: Arc<Mutex<crate::monitor_git::Repo>>, versions_from: Option<String>) -> crate::slot_ctl::Changed {
    Arc::new(move |from: Vec<String>, version: String| {
        let (hooks, repo, versions_from) = (hooks.clone(), repo.clone(), versions_from.clone());
        Box::pin(async move {
            let base = versions_from.as_deref()?;
            let (mut admin, mut blog) = (false, false);
            for on in &from {
                let (old, new) = if crate::live_follow::newer(on, &version) { (&version, on) } else { (on, &version) };
                let compared = async { repo.lock().await.compare(&hooks, &git_of(base), base, old, new).await };
                let diff = match tokio::time::timeout(CHANGED_WAIT, compared).await.unwrap_or_else(|_| Err("no answer in time".into())) {
                    Ok(compared) => crate::live_follow::diff_of(&compared),
                    Err(e) => {
                        log::warn!("{}", no_compare(old, new, &e, ""));
                        return None;
                    }
                };
                if diff.unchecked.is_some() {
                    return None;
                }
                admin |= diff.admin;
                blog |= diff.blog;
            }
            Some([admin.then_some("admin"), blog.then_some("blog")].into_iter().flatten().collect())
        })
    })
}

fn instance_port(service: &str) -> Option<(u16, &'static str)> {
    let (base, i) = match service.rsplit_once('-') {
        Some((base, n)) if !n.is_empty() && n.bytes().all(|c| c.is_ascii_digit()) => (base, n.parse::<u16>().ok()?),
        _ => (service, 1),
    };
    let (first, block, path) = match base {
        "api" => (4000, 4010, "/api/health"),
        "chat" => (4100, 4020, "/health"),
        "events" => (4101, 4030, "/health"),
        _ => return None,
    };
    match i {
        1 => Some((first, path)),
        2..=8 => Some((block + i, path)),
        _ => None,
    }
}

struct Instance {
    name: String,
    client: reqwest::Client,
    url: String,
    image_tag: Option<String>,
}

async fn node_instances(app: &App) -> Vec<Instance> {
    let m = app.metrics.lock().await;
    let mut out = vec![];
    for t in app.targets().iter().filter(|t| t.fleet && !t.off) {
        let (Some(ip), Some(h)) = (url_ip(&t.url), m.get(&t.name)) else { continue };
        for c in h.containers_now().iter().filter(|c| c.state == "running" && c.project.as_deref().is_none_or(|p| p == "nodentity")) {
            let Some(service) = c.service.as_deref() else { continue };
            let Some((port, path)) = instance_port(service) else { continue };
            let image_tag = c.image.rsplit_once(':').map(|(_, tag)| tag.to_owned()).filter(|tag| crate::live_follow::vnum(tag).is_some());
            out.push(Instance { name: format!("{} {service}", t.name), client: app.client(t), url: format!("http://{ip}:{port}{path}"), image_tag });
        }
    }
    out
}

async fn instance_version(i: &Instance) -> String {
    let Ok(res) = i.client.get(&i.url).send().await else { return "no answer".into() };
    let body = res.json::<Value>().await.unwrap_or(Value::Null);
    match body["build_version"].as_str().filter(|v| crate::live_follow::vnum(v).is_some()) {
        Some(v) => v.to_owned(),
        None => i.image_tag.clone().unwrap_or_else(|| "no build_version".into()),
    }
}

const LIST_TRIES: u32 = 8;

async fn instances_on(app: &App, slot: &str, version: &str) -> Result<(), String> {
    let mut why = String::new();
    let mut unknown = 0;
    for i in 0..app.cfg.live.tries.max(1) {
        if i > 0 {
            tokio::time::sleep(app.cfg.live.settle).await;
        }
        let found = if slot == crate::slot_ctl::FOLLOWER {
            vec![Instance { name: "beta".into(), client: app.hooks.clone(), url: format!("{}/api/health", app.cfg.live.beta_url.trim_end_matches('/')), image_tag: None }]
        } else {
            node_instances(app).await
        };
        unknown = if found.is_empty() { unknown + 1 } else { 0 };
        if unknown >= LIST_TRIES || (unknown == 1 && live_smoke(&app.hooks, &app.cfg.live).await.is_err()) {
            break;
        }
        match all_on(&found, version).await {
            Ok(()) => return Ok(()),
            Err(e) => why = e,
        }
    }
    if unknown > 0 {
        log::warn!("{slot} {version}: no instances known, none was asked for its version");
        return Ok(());
    }
    Err(why)
}

async fn all_on(found: &[Instance], version: &str) -> Result<(), String> {
    if found.is_empty() {
        return Err("no instances known".into());
    }
    let mut wrong = vec![];
    for i in found {
        let on = instance_version(i).await;
        if on != version {
            wrong.push(format!("{} on {on}", i.name));
        }
    }
    if wrong.is_empty() {
        return Ok(());
    }
    Err(format!("{} of {} instances not on {version}: {}", wrong.len(), found.len(), wrong.join(", ")))
}

async fn main_pages(app: &App) -> Option<Value> {
    let hub = app.cfg.targets.first().map(|t| t.name.clone());
    let pages: Vec<(bool, Value)> = {
        let m = app.metrics.lock().await;
        app.targets()
            .iter()
            .filter_map(|t| {
                let p = m.get(&t.name)?.agent.as_ref()?.get("pages")?.clone();
                Some((!t.fleet && hub.as_deref() == Some(t.name.as_str()), p))
            })
            .collect()
    };
    let live = |p: &Value| p["current"].as_str().is_some_and(|c| !c.is_empty());
    let (_, p) = pages.iter().find(|(h, p)| *h && live(p)).or_else(|| pages.iter().find(|(_, p)| live(p)))?;
    Some(p.clone())
}

async fn main_on(app: &App) -> Option<String> {
    let p = main_pages(app).await?;
    pages_on(app, &p).await
}

async fn pages_on(app: &App, p: &Value) -> Option<String> {
    if let Some(v) = p["version"].as_str().filter(|v| crate::release::tag_ok(v)) {
        return Some(v.to_owned());
    }
    let build = p["current"].as_str().filter(|b| b.len() >= 7 && b.bytes().all(|c| c.is_ascii_hexdigit()))?.to_ascii_lowercase();
    versions(app).await.iter().find(|v| v["commit"].as_str().is_some_and(|c| c.starts_with(&build))).and_then(|v| v["release"].as_str()).map(str::to_owned)
}

async fn pull_versions(repo: &mut crate::monitor_git::Repo, client: &reqwest::Client, base: &str) -> Result<Vec<Value>, String> {
    match repo.versions(client, &git_of(base)).await {
        Ok((tags, commits)) => return Ok(versions_of(&tags, &commits)),
        Err(why) => log::warn!("versions over git: {why}, asking the api"),
    }
    let asked = async {
        let tags = repo.api_json(client, &format!("{base}/git/matching-refs/tags/v")).await?;
        let mut commits = repo.api_json(client, &format!("{base}/commits?sha=main&per_page={MAIN_COMMITS}")).await?;
        let known = repo.known_commits(&commits.as_array().into_iter().flatten().filter_map(|c| c["sha"].as_str()).collect::<Vec<_>>());
        if let (Some(newest), Value::Array(known)) = (commits.as_array_mut(), known) {
            newest.extend(known);
        }
        repo.learn_tags(&tags);
        Ok(versions_of(&tags, &commits))
    };
    tokio::time::timeout(VERSIONS_TIMEOUT, asked).await.unwrap_or_else(|_| Err("no answer in time".into()))
}

fn versions_of(tags: &Value, commits: &Value) -> Vec<Value> {
    let mut seen: HashMap<&str, (&str, &str, bool)> = HashMap::new();
    for (i, c) in commits.as_array().into_iter().flatten().enumerate() {
        let (Some(sha), Some(msg)) = (c["sha"].as_str(), c["commit"]["message"].as_str()) else { continue };
        seen.entry(sha).or_insert((msg.lines().next().unwrap_or(""), c["commit"]["committer"]["date"].as_str().unwrap_or(""), i >= MAIN_COMMITS));
    }
    let mut out: Vec<(u64, Value)> = tags
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|t| {
            let name = t["ref"].as_str()?.strip_prefix("refs/tags/")?;
            let n: u64 = name.strip_prefix('v').filter(|d| !d.starts_with('0') && d.len() <= 7 && d.bytes().all(|b| b.is_ascii_digit()))?.parse().ok()?;
            if n < crate::slots::VERSION_FLOOR {
                return None;
            }
            let sha = t["object"]["sha"].as_str().filter(|s| s.len() == 40 && s.bytes().all(|b| b.is_ascii_hexdigit()))?;
            let (subject, at, older) = seen.get(sha).copied()?;
            let subject = crate::release::clean(subject, 200);
            let mut v = json!({ "release": name, "commit": sha.to_ascii_lowercase(), "subject": subject, "pr": crate::release::pr_of(&subject), "deployed_at": at });
            if older {
                v["older"] = json!(true);
            }
            Some((n, v))
        })
        .collect();
    out.sort_by_key(|(n, _)| std::cmp::Reverse(*n));
    out.dedup_by_key(|(n, _)| *n);
    out.truncate(VERSIONS_KEEP);
    out.into_iter().map(|(_, v)| v).collect()
}

fn images_owner(versions_from: &str) -> Option<String> {
    let owner = versions_from.strip_prefix("https://api.github.com/repos/")?.split('/').next()?;
    (!owner.is_empty()).then(|| owner.to_ascii_lowercase())
}

async fn image_there(client: &reqwest::Client, registry: &str, owner: &str, image: &str, tag: &str) -> Result<bool, String> {
    let token = client.get(format!("{registry}/token?scope=repository:{owner}/{image}:pull")).send().await.map_err(|e| error_text(&e))?;
    if !token.status().is_success() {
        return Err(format!("token {}", token.status().as_u16()));
    }
    let token = token.json::<Value>().await.map_err(|e| format!("bad json: {e}"))?;
    let token = token["token"].as_str().filter(|t| !t.is_empty()).ok_or("no token")?.to_owned();
    let res = client
        .head(format!("{registry}/v2/{owner}/{image}/manifests/{tag}"))
        .bearer_auth(token)
        .header(reqwest::header::ACCEPT, "application/vnd.oci.image.index.v1+json, application/vnd.docker.distribution.manifest.list.v2+json, application/vnd.oci.image.manifest.v1+json, application/vnd.docker.distribution.manifest.v2+json")
        .send()
        .await
        .map_err(|e| error_text(&e))?;
    match res.status().as_u16() {
        200 => Ok(true),
        404 => Ok(false),
        code => Err(code.to_string()),
    }
}

async fn missing_images(client: &reqwest::Client, registry: &str, owner: &str, tag: &str) -> Result<Vec<&'static str>, String> {
    let mut missing = vec![];
    for image in FOLLOW_IMAGES {
        if !image_there(client, registry, owner, image, tag).await.map_err(|e| format!("{image}: {e}"))? {
            missing.push(image);
        }
    }
    Ok(missing)
}

async fn follow_tick(app: &App, owner: &str) {
    let (status, version, failed) = follow_check(app, owner).await;
    app.slots.record_check(&status, &version);
    if failed {
        log::error!("beta follows main: {status}");
    } else {
        log::info!("beta follows main: {status}");
    }
    follow_alerts(app, None);
}

async fn release_images_there(client: &reqwest::Client, registry: &str, owner: &str, tag: &str) -> bool {
    for image in RELEASE_IMAGES {
        if image_there(client, registry, owner, image, tag).await != Ok(true) {
            return false;
        }
    }
    true
}

async fn follow_check(app: &App, owner: &str) -> (String, String, bool) {
    first_versions(app).await;
    if let Some(next) = next_tag(&versions(app).await) {
        let wanted = next_tag_wanted(app, &next).await && rested(app).await;
        if wanted && release_images_there(&app.hooks, &app.cfg.registry, owner, &next).await && tag_there(app, &next).await && refresh_versions(app).await {
            next_tag_tried(app, &next).await;
        }
    }
    let list = versions(app).await;
    let Some(latest) = newest_version(&list).map(str::to_owned) else {
        let why = app.versions.lock().await.error.clone();
        return (if why.is_empty() { "no version tags yet".into() } else { format!("no version tags ({why})") }, String::new(), false);
    };
    let want = match app.slots.follow_wanted(&latest) {
        Ok(want) => want,
        Err(why) => {
            app.slots.set_waiting("");
            return (with_limit(app, why).await, latest, false);
        }
    };
    match missing_images(&app.hooks, &app.cfg.registry, owner, &want).await {
        Ok(missing) if missing.is_empty() => app.slots.set_waiting(""),
        Ok(missing) => {
            app.slots.set_waiting(&want);
            return (format!("waiting for images {want} ({} not in the registry)", missing.join(", ")), want, false);
        }
        Err(e) => {
            app.slots.set_waiting(&want);
            return (format!("registry did not answer for {want} ({e})"), want, false);
        }
    }
    let migrations = match follow_migrations(app, &want).await {
        Ok(m) => m,
        Err(why) => return (why, want, false),
    };
    use crate::slot_ctl::Followed;
    let followed = crate::slot_ctl::follow_main(&app.slots, &want).await;
    if matches!(followed, Followed::Deployed(_)) {
        app.wake.live.notify_one();
    }
    match followed {
        Followed::Idle => (format!("nothing sent for {want}"), want, false),
        Followed::Busy => (format!("runner busy, {want} waits"), want, false),
        Followed::Unreleased(v, why) => (format!("refused {v} ({why})"), v, false),
        Followed::Deployed(v) if migrations.is_empty() => (format!("deployed {v}"), v, false),
        Followed::Deployed(v) => (format!("deployed {v} after live got {}", migrations.join(", ")), v, false),
        Followed::TimedOut(v) => (format!("timed out {v}, may still finish, not tried again for 6 hours"), v, false),
        Followed::NotPulled(v, at) => (format!("could not pull {v}, nothing changed, tried again after {at}"), v, false),
        Followed::Failed(v, e) => (format!("failed {v} ({e}), beta left as it is, retried after 6 hours or at a newer tag"), v, true),
    }
}

fn git_of(versions_from: &str) -> String {
    match versions_from.strip_prefix("https://api.github.com/repos/") {
        Some(repo) => format!("https://github.com/{repo}.git"),
        None => format!("{}.git", versions_from.replacen("/repos/", "/", 1)),
    }
}

async fn tag_there(app: &App, tag: &str) -> bool {
    let Some(base) = app.cfg.versions_from.as_deref() else { return false };
    crate::monitor_git::tag_there(&app.hooks, &git_of(base), tag).await
}

async fn with_limit(app: &App, status: String) -> String {
    match github_limit(app).await {
        Some(limit) if status.starts_with("current ") => format!("{status}, {limit}"),
        _ => status,
    }
}

fn next_tag(list: &[Value]) -> Option<String> {
    let n = crate::live_follow::vnum(newest_version(list)?)?;
    Some(format!("v{}", n + 1))
}

async fn next_tag_wanted(app: &App, next: &str) -> bool {
    !matches!(&app.versions.lock().await.next_tries, Some((v, n)) if v == next && *n >= NEXT_TAG_TRIES)
}

async fn next_tag_tried(app: &App, next: &str) {
    let mut c = app.versions.lock().await;
    let tries = match &c.next_tries {
        Some((v, n)) if v == next => *n,
        _ => 0,
    };
    c.next_tries = Some((next.to_owned(), tries + 1));
}

async fn follow_migrations(app: &App, want: &str) -> Result<Vec<String>, String> {
    let Some(live) = live_version(app).await else {
        return Err(format!("{want} waits, live version unknown"));
    };
    if !crate::live_follow::newer(want, &live) {
        return Ok(vec![]);
    }
    follow_compare(app, &live, want).await
}

async fn follow_compare(app: &App, live: &str, want: &str) -> Result<Vec<String>, String> {
    use crate::live_follow::short_name;
    match migration_diff(app, live, want, api_migration).await {
        Err(e) if e.contains(crate::monitor_git::LIMIT) => Err(no_compare(live, want, &e, "")),
        Err(e) => Err(format!("{want} waits, {}", no_compare(live, want, &e, ""))),
        Ok((_, Some((_, detail)))) => {
            let on = app.slots.slot_on(crate::slot_ctl::FOLLOWER).unwrap_or_else(|| "its build".into());
            Err(format!("held {want} ({detail}), beta stays on {on}"))
        }
        Ok((diff, None)) => Ok(diff.migrations.iter().filter(|(p, _)| api_migration(p)).map(|(p, _)| short_name(p).to_owned()).collect()),
    }
}

async fn new_build(State(app): State<App>) -> StatusCode {
    {
        let mut last = app.wake.nudged.lock().unwrap_or_else(|e| e.into_inner());
        if last.is_some_and(|t| t.elapsed() < NUDGE_EVERY) {
            return StatusCode::TOO_MANY_REQUESTS;
        }
        *last = Some(Instant::now());
    }
    app.wake.follow.notify_one();
    StatusCode::ACCEPTED
}

async fn follow_loop(app: App, owner: String) {
    alert_cut_off(&app, "beta", app.slots.follow_status());
    loop {
        follow_tick(&app, &owner).await;
        tokio::select! {
            _ = tokio::time::sleep(FOLLOW_EVERY) => {}
            _ = app.wake.follow.notified() => {}
        }
    }
}

fn follow_switch(set: Option<&str>) -> bool {
    match set.map(|v| v.trim().to_ascii_lowercase()).as_deref() {
        None | Some("") | Some("on") | Some("true") | Some("1") | Some("yes") => true,
        Some("off") | Some("false") | Some("0") | Some("no") => false,
        Some(v) => {
            log::warn!("STATS_BETA_FOLLOWS_MAIN={v} is not on or off; beta does not follow main");
            false
        }
    }
}

fn running_version(build_version: Option<&str>, build: Option<&str>) -> String {
    [build_version, build].into_iter().flatten().map(str::trim).find(|v| crate::live_follow::vnum(v).is_some()).or(build.map(str::trim).filter(|b| !b.is_empty())).unwrap_or("dev").to_owned()
}

fn stats_switch(set: Option<&str>) -> bool {
    match set.map(|v| v.trim().to_ascii_lowercase()).as_deref() {
        None | Some("") | Some("on") | Some("true") | Some("1") | Some("yes") => true,
        Some("off") | Some("false") | Some("0") | Some("no") => false,
        Some(v) => {
            log::warn!("STATS_FOLLOWS_MAIN={v} is not on or off; stats does not follow main");
            false
        }
    }
}

fn live_switch(set: Option<&str>) -> bool {
    match set.map(|v| v.trim().to_ascii_lowercase()).as_deref() {
        None | Some("") | Some("on") | Some("true") | Some("1") | Some("yes") => true,
        Some("off") | Some("false") | Some("0") | Some("no") => false,
        Some(v) => {
            log::warn!("STATS_LIVE_FOLLOWS_BETA={v} is not on or off; live does not follow beta");
            false
        }
    }
}

fn base_url(key: &str, set: Option<&str>, default: &str) -> String {
    match set.map(str::trim).filter(|v| !v.is_empty()) {
        None => default.into(),
        Some(v) if (v.starts_with("http://") || v.starts_with("https://")) && !v.contains(['?', '#', '@', ' ']) => v.trim_end_matches('/').into(),
        Some(_) => {
            log::warn!("{key} is not an http(s) address; using {default}");
            default.into()
        }
    }
}

async fn api_health(client: &reqwest::Client, base: &str) -> Result<Value, String> {
    let res = client.get(format!("{base}/api/health")).send().await.map_err(|e| error_text(&e))?;
    let code = res.status().as_u16();
    let body = res.json::<Value>().await.unwrap_or(Value::Null);
    if code != 200 {
        return Err(format!("answered {code}"));
    }
    if body["ok"].as_bool() != Some(true) {
        return Err("says not ok".into());
    }
    Ok(body)
}

fn health_version(h: &Value) -> Option<String> {
    ["build_version", "pages_version", "version"].iter().find_map(|k| h[*k].as_str().filter(|v| crate::live_follow::vnum(v).is_some()).map(str::to_owned))
}

fn beta_of(containers: &[Container]) -> impl Iterator<Item = &Container> {
    containers.iter().filter(|c| c.name.starts_with("slot-beta-") && !(c.state == "exited" && c.exit_code == Some(0)))
}

async fn beta_containers(app: &App) -> (Option<String>, Option<u64>, Option<DateTime<Utc>>, Option<DateTime<Utc>>) {
    let m = app.metrics.lock().await;
    let listed = m.values().filter_map(History::beta_listed).min();
    let mut trouble = None;
    let mut restarts = None;
    let mut started = None;
    for c in m.values().flat_map(|h| beta_of(h.containers_now())) {
        *restarts.get_or_insert(0) += c.restarts.unwrap_or(0);
        started = started.max(c.up_since);
        if trouble.is_none() && c.state != "running" {
            trouble = Some(format!("{} is {}", c.name, c.state));
        }
        if trouble.is_none() && c.health.as_deref() == Some("unhealthy") {
            trouble = Some(format!("{} is unhealthy", c.name));
        }
    }
    (trouble, restarts, started, listed)
}

async fn live_version(app: &App) -> Option<String> {
    if let Some(v) = main_on(app).await.filter(|v| crate::live_follow::vnum(v).is_some()) {
        return Some(v);
    }
    api_health(&app.hooks, &app.cfg.live.live_url).await.ok().as_ref().and_then(health_version)
}

async fn compare(app: &App, from: &str, to: &str) -> Result<Value, String> {
    let base = app.cfg.versions_from.as_deref().ok_or("VERSIONS_REPO is off")?;
    app.repo.lock().await.compare(&app.hooks, &git_of(base), base, from, to).await
}

async fn live_diff(app: &App, from: &str, to: &str) -> Result<(crate::live_follow::Diff, Option<(String, String)>), String> {
    migration_diff(app, from, to, |_| true).await
}

fn api_migration(path: &str) -> bool {
    path.starts_with("api/migrations/")
}

async fn migration_diff(app: &App, from: &str, to: &str, counts: fn(&str) -> bool) -> Result<(crate::live_follow::Diff, Option<(String, String)>), String> {
    use crate::live_follow::{not_additive, path_ok, short_name};
    let base = app.cfg.versions_from.as_deref().ok_or("VERSIONS_REPO is off")?;
    let compared = compare(app, from, to).await?;
    let diff = crate::live_follow::diff_of(&compared);
    if let Some(why) = &diff.unchecked {
        return Ok((crate::live_follow::Diff { unchecked: diff.unchecked.clone(), ..Default::default() }, Some((why.clone(), why.clone()))));
    }
    for (path, status) in diff.migrations.clone().into_iter().filter(|(p, _)| counts(p)) {
        let name = short_name(&path).to_owned();
        if status != "added" || !path_ok(&path) {
            return Ok((diff, Some((format!("{name} was {status}"), format!("{path} was {status}, only new migration files are additive")))));
        }
        let sql = app.repo.lock().await.file(&app.hooks, &git_of(base), base, &compared, &path, to).await.map_err(|e| format!("{path}: {e}"))?;
        if let Some(what) = not_additive(&sql) {
            return Ok((diff, Some((format!("{name} not additive"), format!("{path}: {what}")))));
        }
    }
    Ok((diff, None))
}

async fn live_verify(app: &App, version: &str) -> Result<(), String> {
    let c = &app.cfg.live;
    let mut why = String::new();
    for i in 0..c.tries.max(1) {
        if i > 0 {
            tokio::time::sleep(c.settle).await;
        }
        match api_health(&app.hooks, &c.live_url).await {
            Ok(h) if health_version(&h).as_deref() == Some(version) => {
                why.clear();
                break;
            }
            Ok(h) => why = format!("live health says {}", health_version(&h).unwrap_or_else(|| "no version".into())),
            Err(e) => why = format!("live health {e}"),
        }
    }
    if !why.is_empty() {
        return Err(why);
    }
    live_smoke(&app.hooks, c).await
}

async fn live_get(client: &reqwest::Client, base: &str, path: &str) -> Result<reqwest::Response, String> {
    let res = client.get(format!("{base}{path}?fresh={:032x}", rand::random::<u128>())).send().await.map_err(|e| format!("{path} {}", error_text(&e)))?;
    if res.status().as_u16() != 200 {
        return Err(format!("{path} answered {}", res.status().as_u16()));
    }
    if res.headers().get("x-edge-cache").is_some_and(|v| v.as_bytes().eq_ignore_ascii_case(b"STALE")) {
        return Err(format!("{path} answered an old copy"));
    }
    Ok(res)
}

async fn live_page<T, F: std::future::Future<Output = Result<T, String>>>(settle: Duration, spare: &mut u32, ask: impl Fn() -> F) -> Result<T, String> {
    loop {
        match ask().await {
            Err(why) if *spare > 0 => log::warn!("live check: {why}, asked again, {spare} spare"),
            done => return done,
        }
        *spare -= 1;
        tokio::time::sleep(settle).await;
    }
}

async fn first_board(client: &reqwest::Client, base: &str) -> Result<String, String> {
    let boards: Value = live_get(client, base, "/api/boards").await?.json().await.map_err(|_| "/api/boards is not json".to_owned())?;
    let slug = boards["boards"].as_array().and_then(|b| b.first()).and_then(|b| b["slug"].as_str()).filter(|s| !s.is_empty() && s.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_')).ok_or("/api/boards lists no board")?;
    Ok(slug.to_owned())
}

async fn live_smoke(client: &reqwest::Client, c: &LiveCfg) -> Result<(), String> {
    let base = c.live_url.as_str();
    let mut spare = c.tries.clamp(1, LIVE_PAGE_TRIES) - 1;
    for path in ["/", "/news", "/api/news"] {
        live_page(c.settle, &mut spare, || live_get(client, base, path)).await?;
    }
    let slug = live_page(c.settle, &mut spare, || first_board(client, base)).await?;
    for path in [format!("/board/{slug}"), format!("/api/boards/{slug}/threads")] {
        live_page(c.settle, &mut spare, || live_get(client, base, &path)).await?;
    }
    Ok(())
}

async fn beta_pages(client: &reqwest::Client, base: &str) -> Result<(), String> {
    for path in ["/api/boards", "/api/board-threads", "/api/feed"] {
        live_get(client, base, path).await?;
    }
    Ok(())
}

async fn lost_storage(app: &App, beta: &Value) -> bool {
    let c = &app.cfg.live;
    if beta["s3"].as_bool() != Some(false) {
        return false;
    }
    tokio::time::sleep(c.settle).await;
    let (beta, live) = tokio::join!(api_health(&app.hooks, &c.beta_url), api_health(&app.hooks, &c.live_url));
    let storage = |health: Result<Value, String>| health.ok().and_then(|h| h["s3"].as_bool());
    storage(beta) == Some(false) && storage(live) == Some(true)
}

async fn live_tick(app: &App, watch: &mut crate::live_follow::Watch) {
    let checked = live_check(app, watch, Utc::now()).await;
    if app.cfg.live.trains.is_some() {
        app.slots.keep_watch(watch);
    }
    live_checked(app, checked);
}

fn live_checked(app: &App, (status, version, from, failed): (String, String, String, bool)) {
    app.slots.record_live_check(&status, &version, &from);
    if failed {
        log::error!("live follows beta: {status}");
    } else {
        log::info!("live follows beta: {status}");
    }
    follow_alerts(app, None);
}

fn live_record(action: &str, version: &str, from: &str, error: &str, services: Vec<String>, held: (&str, &str)) -> crate::slot_ctl::Live {
    crate::slot_ctl::Live {
        action: action.into(),
        version: version.into(),
        from: from.into(),
        at: Utc::now().to_rfc3339(),
        error: error.into(),
        services,
        held_version: held.0.into(),
        held_reason: held.1.into(),
        rechecks: 0,
        unchecked: false,
        kind: String::new(),
    }
}

async fn hotfixes(app: &App, after: &[(u32, String)], now: DateTime<Utc>) -> Vec<u32> {
    let known = |c: &VersionCache| c.labels.prs.clone();
    let Some(base) = app.cfg.versions_from.as_deref() else { return vec![] };
    {
        let c = app.versions.lock().await;
        if !c.labels.ask(after, now) {
            return known(&c);
        }
    }
    let url = format!("{base}/issues?labels={}&state=closed&sort=updated&direction=desc&per_page=100", crate::live_train::LABEL);
    let got = app.repo.lock().await.api_json(&app.hooks, &url).await;
    if let Err(e) = &got {
        log::warn!("live train: could not read the hotfix label: {e}");
    }
    let mut c = app.versions.lock().await;
    c.labels.answered(after, got.as_ref().ok(), now);
    known(&c)
}

fn known_before(prs: Vec<crate::live_train::Waits>, kept: &[crate::live_train::Waits], live: &str) -> (Vec<crate::live_train::Waits>, Option<String>) {
    use crate::live_follow::newer;
    let prs = if prs.is_empty() { kept.iter().filter(|p| p.version.is_empty() || newer(&p.version, live)).cloned().collect() } else { prs };
    let newest = prs.iter().map(|p| &p.version).filter(|v| !v.is_empty()).fold(None, |best: Option<&String>, v| if best.is_none_or(|b| newer(v, b)) { Some(v) } else { best }).cloned();
    (prs, newest)
}

#[allow(clippy::too_many_arguments)]
async fn train_check(app: &App, watch: &crate::live_follow::Watch, step: &crate::live_follow::Step, state: &crate::slot_ctl::Live, from: &str, floor: &str, now: DateTime<Utc>, cfg: crate::live_train::Cfg) -> Result<(String, &'static str), (String, String)> {
    use crate::live_follow::newer;
    use crate::live_train::{after_live, changes, slot_after, Board, Look, Next, Waits};
    let landed = state.action == "started" && !state.kind.is_empty() && state.version == from;
    let train = app.slots.change_train(|t| {
        t.tick(now, cfg.every_hours);
        if landed && t.last.version != from {
            t.moved(&state.kind, from, &state.from, "", now);
        }
    });
    let (merged, released, read) = {
        let c = app.versions.lock().await;
        (c.merged.1.clone(), newest_version(&c.list).map(str::to_owned), c.at.is_some() || app.cfg.versions_from.is_none())
    };
    let after = after_live(&merged, from);
    let labelled = hotfixes(app, &after, now).await;
    let hot = |pr: u32, version: &str| labelled.contains(&pr) && (version.is_empty() || newer(version, floor));
    let prs: Vec<Waits> = after.iter().map(|(pr, version)| Waits { pr: *pr, version: version.clone(), waits: !hot(*pr, version), hotfix: labelled.contains(pr) }).collect();
    let hotfix = prs.iter().filter(|p| !p.waits && !p.version.is_empty()).map(|p| p.version.clone()).next_back();
    let (prs, released) = if read { (prs, released) } else { known_before(prs, &train.board.prs, from) };
    let secs = cfg.min_beta_secs();
    let on_beta = watch.newest().filter(|v| newer(v, floor));
    let long = watch.passed(now, secs).filter(|v| newer(v, floor));
    let mut held = None;
    for v in on_beta.iter().chain(long.iter()) {
        if held.is_none() {
            held = live_diff(app, from, v).await.ok().and_then(|(_, held)| held).map(|(short, _)| (v.clone(), short));
        }
    }
    let look = Look {
        now,
        next: slot_after(now, cfg.every_hours),
        due: !train.due.is_empty(),
        healthy: !matches!(step, crate::live_follow::Step::Unhealthy(_)),
        floor,
        trial: watch.on_trial(now, secs, floor),
        short: watch.passed(now, crate::live_follow::WINDOW_SECS),
        long,
        released,
        hotfix,
        on_beta,
        held: held.clone(),
    };
    let top = app.slots.live_top(from);
    let failed = newer(&state.version, from) && matches!(state.action.as_str(), "failed" | "timed out" | "rolled back" | "rollback failed");
    let undone = match (failed, newer(&top, from)) {
        (true, _) => Some((state.version.clone(), state.action.clone(), format!(" ({})", state.error))),
        (false, true) => Some((top, "rolled back".to_owned(), String::new())),
        _ => None,
    };
    let decided = look.decide();
    let board = match &decided {
        Next::Leave { version, .. } => {
            let stuck = held.iter().find(|(v, _)| v == version).map(|(v, why)| format!("held {v}, {why}"));
            let next_version = if stuck.is_some() { String::new() } else { version.clone() };
            Board { waiting: stuck.unwrap_or_else(|| format!("leaves now with {version}")), next_version, ..Board::default() }
        }
        Next::Wait { version, waiting, leaves } => Board { next_version: version.clone(), waiting: waiting.clone(), leaves: leaves.clone(), ..Board::default() },
        Next::Nothing => Board { waiting: undone.as_ref().map_or_else(|| "nothing new".to_owned(), |(v, what, _)| format!("{v} {what}, waits for a newer build")), ..Board::default() },
    };
    let board = Board { changes: changes(&prs, &board.next_version), prs, ..board };
    let (waiting, next_version) = (board.waiting.clone(), board.next_version.clone());
    if matches!(decided, Next::Nothing) && !train.due.is_empty() {
        log::info!("live train: nothing newer than {from}, no train");
    }
    app.slots.change_train(|t| {
        t.board = board;
        if matches!(decided, Next::Nothing) {
            t.due.clear();
        }
    });
    if let Next::Leave { version, kind } = decided {
        return Ok((version, kind));
    }
    let status = match undone {
        Some((v, what, why)) if matches!(decided, Next::Nothing) => format!("{v} {what}{why}, waits for a newer build"),
        Some((v, what, why)) => format!("{v} {what}{why}, {waiting}"),
        None if waiting == "nothing new" => format!("current {from}, nothing new"),
        None => waiting,
    };
    Err((status, next_version))
}

async fn live_check(app: &App, watch: &mut crate::live_follow::Watch, now: DateTime<Utc>) -> (String, String, String, bool) {
    use crate::live_follow::{newer, Beta, Step};
    use crate::slot_ctl::Promoted;
    let still_away = app.slots.runner_still_away().await;
    let mut beta = match api_health(&app.hooks, &app.cfg.live.beta_url).await {
        Ok(health) => match (beta_pages(&app.hooks, &app.cfg.live.beta_url).await, app.slots.slot_on(crate::slot_ctl::FOLLOWER)) {
            (Err(e), _) => Beta { trouble: Some(format!("beta {e}")), ..Beta::default() },
            (Ok(()), _) if lost_storage(app, &health).await => Beta { trouble: Some("beta has no storage, live has it".into()), ..Beta::default() },
            (Ok(()), Some(v)) => Beta { version: Some(v), ..Beta::default() },
            (Ok(()), None) => Beta { trouble: Some("no beta deploy on record".into()), ..Beta::default() },
        },
        Err(e) => Beta { trouble: Some(format!("beta health {e}")), ..Beta::default() },
    };
    let (trouble, restarts, started, listed) = beta_containers(app).await;
    beta.started = started;
    beta.listed = listed;
    beta.restarts = restarts.unwrap_or(watch.restarts);
    watch.keep_secs = app.cfg.live.trains.map_or(0, |t| t.min_beta_secs());
    beta.replacing = app.slots.beta_replacing(now, crate::live_follow::REPLACE_GRACE_SECS);
    if beta.trouble.is_none() {
        beta.trouble = trouble;
    }
    let step = watch.step(&beta, now);
    let seen = beta.version.clone().unwrap_or_default();
    let Some(from) = live_version(app).await else {
        return ("live version unknown, nothing promoted".into(), seen, String::new(), false);
    };
    let top = app.slots.live_top(&from);
    if app.slots.main_just_moved(&from, now) {
        return ("live version unknown, nothing promoted".into(), seen, from, false);
    }
    let floor = if newer(&top, &from) { top.clone() } else { from.clone() };
    let undone = format!("{top} rolled back, waits for a newer beta or a promote");
    let mut state = app.slots.live_state();
    if !state.held_version.is_empty() && !newer(&state.held_version, &from) {
        state.held_version.clear();
        state.held_reason.clear();
        app.slots.write_live(state.clone());
    }
    let leaving = match app.cfg.live.trains {
        Some(cfg) => match train_check(app, watch, &step, &state, &from, &floor, now, cfg).await {
            Ok(leaving) => Some(leaving),
            Err((status, version)) => return (status, if version.is_empty() { seen } else { version }, from, false),
        },
        None => None,
    };
    let kind = leaving.as_ref().map_or("", |(_, kind)| *kind);
    let version = match step {
        _ if leaving.is_some() => leaving.map(|(v, _)| v).unwrap_or_default(),
        Step::Unhealthy(why) => return (format!("beta unhealthy ({why}), its {}m start again", crate::live_follow::WINDOW_SECS / 60), seen, from, false),
        Step::Healthy { ready: Some(v), pending, .. } | Step::Replacing { ready: Some(v), pending, .. } if newer(&v, &floor) || (newer(&v, &from) && !pending.iter().any(|(p, _)| newer(p, &floor))) => v,
        Step::Healthy { pending, .. } | Step::Replacing { pending, .. } if pending.iter().any(|(v, _)| newer(v, &from)) => {
            let window = crate::live_follow::WINDOW_SECS;
            let Some((v, secs)) = pending.into_iter().find(|(v, _)| newer(v, &floor)) else { return (undone, seen, from, false) };
            let at = (now + TimeDelta::seconds(window - secs + 59)).format("%H:%MZ");
            return (format!("promotes {v} at {at}, healthy {}m of {}m", secs / 60, window / 60), v, from, false);
        }
        Step::Healthy { on, .. } => return (format!("current {from}, beta {on} is not newer"), on, from, false),
        Step::Replacing { why, .. } => return (format!("beta deploying ({why}), current {from}"), seen, from, false),
    };
    if state.held_version == version {
        return (format!("held {version} ({}) until someone promotes it", state.held_reason), version, from, false);
    }
    if state.version == version && matches!(state.action.as_str(), "started" | "failed" | "timed out" | "rolled back" | "rollback failed") {
        let what = if state.action == "started" { "cut off" } else { state.action.as_str() };
        return (format!("{version} {what}, waits for a newer beta or a promote"), version, from, false);
    }
    if !newer(&version, &floor) {
        return (undone, version, from, false);
    }
    let known = watch.compared.as_ref().filter(|(f, t, _)| *f == from && *t == version).map(|(_, _, d)| d.clone());
    let (diff, held) = match known {
        Some(d) => (d, None),
        None => match live_diff(app, &from, &version).await {
            Ok(d) => d,
            Err(e) => return (no_compare(&from, &version, &e, ", tries again"), version, from, false),
        },
    };
    if held.is_none() {
        watch.compared = Some((from.clone(), version.clone(), diff.clone()));
    }
    if let Some((short, detail)) = held {
        app.slots.write_live(live_record("held", &version, &from, &detail, vec![], (&version, &short)));
        app.slots.audit_live("hold", &version, "held", &detail);
        return (format!("held {version} ({detail}) until someone promotes it"), version, from, false);
    }
    let away = |version: String, from: String| {
        let status = format!("runner is away, {version} waits");
        app.slots.change_train(|t| t.board.waiting.clone_from(&status));
        (status, version, from, false)
    };
    if still_away {
        return away(version, from);
    }
    let (admin, blog) = app.slots.with_owed(diff.admin, diff.blog, &from, now);
    let services = app.slots.live_plan(admin, blog);
    let started = crate::slot_ctl::Live { kind: kind.into(), ..live_record("started", &version, &from, "", services.clone(), ("", "")) };
    let due = if kind.is_empty() {
        app.slots.write_live(started);
        String::new()
    } else {
        log::info!("live train: {kind} {version} leaves, live is on {from}");
        app.slots.train_leaves(started)
    };
    let _checking = app.slots.checking_live();
    match crate::slot_ctl::run_live(&app.slots, &version, &from, admin, blog, false).await {
        Promoted::Busy => {
            app.slots.train_stays(state, due);
            return (format!("runner busy, {version} waits"), version, from, false);
        }
        Promoted::Away => {
            app.slots.train_stays(state, due);
            return away(version, from);
        }
        Promoted::Refused(why) | Promoted::Replaced(why) => {
            app.slots.train_stays(state, due);
            return (format!("refused {version} ({why})"), version, from, false);
        }
        Promoted::TimedOut => {
            app.slots.write_live(live_record("timed out", &version, &from, "timed out, may still finish", services, ("", "")));
            return (format!("timed out {version}, may still finish, not tried again"), version, from, true);
        }
        Promoted::Failed(e) if e.contains(crate::slot_ctl::UNREACHABLE) => {
            app.slots.write_live(live_record("failed", &version, &from, &e, services, ("", "")));
            return (format!("failed {version} ({e}), live left as the runner left it"), version, from, true);
        }
        Promoted::Failed(e) => {
            app.slots.write_live(crate::slot_ctl::Live { unchecked: true, ..live_record("failed", &version, &from, &e, services.clone(), ("", "")) });
            return live_finish(app, version, from, services, Some(e), false).await;
        }
        Promoted::Done => {}
    }
    live_finish(app, version, from, services, None, false).await
}

async fn live_pick_up(app: &App, run: crate::slot_ctl::Live) -> (String, String, String, bool) {
    log::warn!("live follows beta: stats stopped while it checked {}, checking it again ({})", run.version, run.rechecks);
    let c = &app.cfg.live;
    let until = Instant::now() + c.settle * c.tries * LIVE_BACK_ROUNDS;
    while api_health(&app.hooks, &c.live_url).await.is_err() && Instant::now() < until {
        tokio::time::sleep(c.settle).await;
    }
    let until = Instant::now() + c.settle * c.tries;
    while live_smoke(&app.hooks, c).await.is_err() && Instant::now() < until {
        tokio::time::sleep(c.settle).await;
    }
    live_finish(app, run.version, run.from, run.services, run.unchecked.then_some(run.error), true).await
}

async fn live_moved(app: &App, version: &str, from: &str) -> Option<String> {
    if let Some(on) = app.slots.promoted_by_hand() {
        return Some(on);
    }
    if let Some(on) = main_on(app).await.filter(|on| crate::live_follow::newer(on, version)) {
        return Some(on);
    }
    let c = &app.cfg.live;
    let mut health = api_health(&app.hooks, &c.live_url).await;
    for _ in 1..LIVE_PAGE_TRIES {
        if health.is_ok() {
            break;
        }
        tokio::time::sleep(c.settle).await;
        health = api_health(&app.hooks, &c.live_url).await;
    }
    health.ok().as_ref().and_then(health_version).filter(|on| on != version && on != from)
}

async fn live_names(app: &App, version: &str, tries: u32) -> bool {
    let c = &app.cfg.live;
    let mut named = false;
    for i in 0..tries.max(1) {
        if i > 0 {
            tokio::time::sleep(c.settle).await;
        }
        let Some((on, ok)) = live_says(app).await else { continue };
        named = on == version;
        if named && ok {
            break;
        }
    }
    named
}

async fn live_says(app: &App) -> Option<(String, bool)> {
    let res = app.hooks.get(format!("{}/api/health", app.cfg.live.live_url)).send().await.ok()?;
    let up = res.status().as_u16() == 200;
    let body = res.json::<Value>().await.unwrap_or(Value::Null);
    Some((health_version(&body)?, up && body["ok"].as_bool() == Some(true)))
}

const LOOK_LAG: TimeDelta = TimeDelta::seconds(60);
const ROLL_STEP_MAX: TimeDelta = TimeDelta::minutes(5);

#[derive(Debug, PartialEq, Eq)]
enum Look {
    Whole,
    Unsure,
    Half(String),
}

async fn half_out(app: &App, version: &str, from: &str, rounds: u32) -> Option<String> {
    let c = &app.cfg.live;
    let asked = Utc::now();
    let round = c.settle * c.tries;
    let started = Instant::now();
    let (mut seen, mut times) = (String::new(), 0);
    loop {
        match half_look(app, version, from, asked).await {
            Look::Whole => return None,
            Look::Unsure => times = 0,
            Look::Half(why) => {
                times = if why == seen { times + 1 } else { 1 };
                seen = why;
                if times >= LIVE_PAGE_TRIES {
                    return Some(seen);
                }
            }
        }
        if started.elapsed() >= round * rounds || (started.elapsed() >= round && newer_released(app, version).await) {
            return None;
        }
        tokio::time::sleep(c.settle).await;
    }
}

async fn newer_released(app: &App, version: &str) -> bool {
    newest_version(&app.versions.lock().await.list).is_some_and(|v| crate::live_follow::newer(v, version))
}

async fn half_look(app: &App, version: &str, from: &str, asked: DateTime<Utc>) -> Look {
    let Some(pages) = main_pages(app).await else { return Look::Unsure };
    if !serde_json::from_value::<DateTime<Utc>>(pages["scanned_at"].clone()).is_ok_and(|at| at >= asked) {
        return Look::Unsure;
    }
    match pages_on(app, &pages).await {
        None => return Look::Unsure,
        Some(on) if on != version => return Look::Whole,
        Some(_) => {}
    }
    let says = live_says(app).await.map(|(on, _)| on);
    if says.as_deref().is_some_and(|on| on != from) {
        return Look::Whole;
    }
    let Some(apis) = node_apis(app, asked).await.filter(|apis| !apis.is_empty()) else { return Look::Unsure };
    if node_rolling(app) || apis.iter().any(|(i, down)| !down && i.image_tag.as_deref() == Some(version)) {
        return Look::Unsure;
    }
    if says.is_some() {
        return Look::Half(format!("the pages are on {version}, the api is still on {from}"));
    }
    if apis_dead(app, version, apis).await { Look::Half(format!("the pages are on {version}, no api answers")) } else { Look::Unsure }
}

fn node_rolling(app: &App) -> bool {
    let rolls = app.rolls.read().unwrap_or_else(|e| e.into_inner());
    let moving = |r: Value| serde_json::from_value::<DateTime<Utc>>(r["since"].clone()).is_ok_and(|at| Utc::now() - at < ROLL_STEP_MAX);
    app.targets().iter().filter(|t| t.fleet && !t.off).filter_map(|t| roll_for(&rolls, &t.name)).any(moving)
}

async fn apis_dead(app: &App, version: &str, apis: Vec<(Instance, bool)>) -> bool {
    if !apis.iter().all(|(i, down)| *down && i.image_tag.as_deref() == Some(version)) {
        return false;
    }
    if !api_health(&app.hooks, &app.cfg.live.beta_url).await.is_ok_and(|h| h["s3"].as_bool() != Some(false)) {
        return false;
    }
    silent(apis.into_iter().map(|(i, _)| i).collect()).await
}

fn api_port(c: &Container) -> Option<(u16, &'static str)> {
    if c.project.as_deref().is_some_and(|p| p != "nodentity") {
        return None;
    }
    instance_port(c.service.as_deref()?).filter(|(_, path)| *path == POLL_PATH)
}

async fn node_apis(app: &App, asked: DateTime<Utc>) -> Option<Vec<(Instance, bool)>> {
    let m = app.metrics.lock().await;
    let mut apis = vec![];
    for t in app.targets().iter().filter(|t| t.fleet && !t.off) {
        let h = m.get(&t.name)?;
        let known = h.containers_now();
        if !known.is_empty() && !known.iter().any(|c| api_port(c).is_some()) {
            continue;
        }
        let heard = h.heard.as_ref()?;
        if heard.received < asked || (heard.received - heard.at).abs() > LOOK_LAG {
            return None;
        }
        let ip = url_ip(&t.url)?;
        for c in heard.containers.iter().filter(|c| !matches!(c.state.as_str(), "exited" | "dead")) {
            let Some((port, path)) = api_port(c) else { continue };
            let looping = c.health.as_deref() == Some("starting") && c.restarts.unwrap_or(0) > 0;
            let down = c.state == "restarting" || (c.state == "running" && (looping || c.health.as_deref() == Some("unhealthy")));
            let image_tag = c.image.rsplit_once(':').map(|(_, tag)| tag.to_owned());
            apis.push((Instance { name: format!("{} {}", t.name, c.name), client: app.client(t), url: format!("http://{ip}:{port}{path}"), image_tag }, down));
        }
    }
    Some(apis)
}

async fn silent(apis: Vec<Instance>) -> bool {
    let mut asked = JoinSet::new();
    for i in apis {
        asked.spawn(async move { i.client.get(&i.url).send().await.is_err() });
    }
    while let Some(quiet) = asked.join_next().await {
        if !quiet.unwrap_or(false) {
            return false;
        }
    }
    true
}

async fn live_finish(app: &App, version: String, from: String, services: Vec<String>, failed: Option<String>, picked_up: bool) -> (String, String, String, bool) {
    use crate::slot_ctl::Promoted;
    let kind = app.slots.live_state().kind;
    let live_record = |action: &str, error: &str, services: Vec<String>| crate::slot_ctl::Live { kind: kind.clone(), ..live_record(action, &version, &from, error, services, ("", "")) };
    let left = |kind: &str, on: &str, was: &str, why: &str| {
        app.slots.change_train(|t| t.moved(kind, on, was, why, Utc::now()));
    };
    let (admin, blog) = (services.iter().any(|s| s == "admin-web"), services.iter().any(|s| s == "blog"));
    let extra = [admin.then_some("admin"), blog.then_some("blog")].into_iter().flatten().collect::<Vec<_>>();
    let with = if extra.is_empty() { String::new() } else { format!(" with {}", extra.join(" and ")) };
    let as_hotfix = if kind == crate::live_train::HOTFIX { " as a hotfix" } else { "" };
    let mut half = false;
    let mut named = failed.is_none();
    let checked = match &failed {
        None => live_verify(app, &version).await,
        Some(_) if live_names(app, &version, app.cfg.live.tries).await => {
            named = true;
            live_smoke(&app.hooks, &app.cfg.live).await
        }
        Some(_) => match half_out(app, &version, &from, if picked_up { 1 } else { LIVE_BACK_ROUNDS }).await {
            Some(why) => {
                half = true;
                Err(why)
            }
            None => Ok(()),
        },
    };
    let sides_ran = !half || failed.as_deref().is_some_and(crate::slot_ctl::sides_ran);
    let (admin, blog) = (admin && sides_ran, blog && sides_ran);
    let mut why = match (checked, &failed) {
        (Err(why), None) => why,
        (Err(why), Some(e)) => format!("{e}; {why}"),
        (Ok(()), Some(e)) => {
            if named && !kind.is_empty() {
                left(&kind, &version, &from, "");
            }
            app.slots.write_live(live_record("failed", e, services));
            return (format!("failed {version} ({e}), live left as the runner left it"), version, from, true);
        }
        (Ok(()), None) => {
            if !kind.is_empty() {
                left(&kind, &version, &from, "");
            }
            app.slots.write_live(live_record("promoted", "", services));
            return (format!("promoted {version} from {from}{with}{as_hotfix}"), version, from, false);
        }
    };
    let mut back = Promoted::Busy;
    for i in 0..app.cfg.live.tries.max(1) {
        if i > 0 {
            tokio::time::sleep(app.cfg.live.settle).await;
        }
        let moved = async {
            if !picked_up && failed.is_none() {
                return None;
            }
            let on = live_moved(app, &version, &from).await;
            if on.is_none() && half && half_out(app, &version, &from, 1).await.is_none() {
                return Some(String::new());
            }
            on
        };
        back = crate::slot_ctl::roll_back_unless(&app.slots, &from, &version, admin, blog, moved).await;
        if !matches!(back, Promoted::Busy) {
            break;
        }
    }
    let missed = match &back {
        Promoted::Failed(e) => crate::slot_ctl::steps_missed(e).map(|steps| (steps.join(" and "), format!("{why}; rollback to {from} failed: {e}"))),
        _ => None,
    };
    if let Some((steps, error)) = missed {
        app.slots.write_live(crate::slot_ctl::Live { unchecked: true, ..live_record("rollback failed", &error, services.clone()) });
        if live_names(app, &from, LIVE_PAGE_TRIES).await && app.slots.main_landed(&from).await {
            why = format!("{why}; main is back, but not {steps}");
            back = Promoted::Done;
        }
    }
    match back {
        Promoted::Done => {
            app.slots.write_live(live_record("rolled back", &why, services));
            left(crate::live_train::ROLLBACK, &from, &version, &why);
            app.slots.audit_live("rollback", &from, "ok", &format!("{version}: {why}"));
            (format!("rolled back {version} to {from} ({why})"), version, from, true)
        }
        Promoted::Replaced(on) => {
            let kept = match on.as_str() {
                "" => "the proof was gone by then".to_owned(),
                on if on == version => "promoted again by hand".to_owned(),
                on => format!("main is on {on} by now"),
            };
            let error = format!("{why}, not rolled back, {kept}");
            app.slots.write_live(live_record("failed", &error, services));
            (format!("{version} failed its check ({why}), not rolled back, {kept}"), version, from, true)
        }
        other => {
            let e = match other {
                Promoted::Busy => "runner busy".to_owned(),
                Promoted::Away => crate::slot_ctl::UNREACHABLE.to_owned(),
                Promoted::TimedOut => "timed out".to_owned(),
                Promoted::Refused(e) | Promoted::Failed(e) => e,
                Promoted::Done | Promoted::Replaced(_) => String::new(),
            };
            let error = format!("{why}; rollback to {from} failed: {e}");
            app.slots.write_live(live_record("rollback failed", &error, services));
            app.slots.audit_live("rollback", &from, "error", &format!("{version}: {error}"));
            (format!("{version} failed its check ({why}) and the rollback to {from} failed ({e})"), version, from, true)
        }
    }
}

async fn stats_tick(app: &App) {
    let (status, version, failed) = stats_check(app).await;
    app.slots.record_stats_check(&status, &version);
    if failed {
        log::error!("stats follows main: {status}");
    } else {
        log::info!("stats follows main: {status}");
    }
    follow_alerts(app, None);
}

fn stats_waits_for(app: &App, latest: &str) -> Option<&'static str> {
    if !app.slots.deploys_idle() {
        return Some("a deploy in flight");
    }
    if app.slots.follow_on() && app.slots.follow_wanted(latest).is_ok() {
        return Some("beta follows main");
    }
    if app.slots.trains().is_some() {
        return app.slots.train().soon(Utc::now()).then_some("the next live train");
    }
    let live = app.slots.live_status();
    let counting = live["status"].as_str().is_some_and(|s| s.starts_with("promotes ") || s.starts_with("beta deploying"));
    (app.slots.live_on() && counting).then_some("live follows beta")
}

async fn stats_check(app: &App) -> (String, String, bool) {
    use crate::slot_ctl::StatsAsked;
    use crate::stats_follow::Run;
    let build = app.cfg.version.clone();
    let mut last = app.slots.stats_run();
    if last.status == "started" {
        let runner = app.slots.runner_stats().await;
        if let Some(done) = crate::stats_follow::settle(&last, &build, runner.as_ref()) {
            app.slots.write_stats_run(done.clone());
            follow_alerts(app, None);
            last = done;
        }
    }
    if last.again().is_some() && last.from != build {
        last = if last.version == build { Run { status: "ok".into(), error: String::new(), ..last.closed() } } else { last.closed() };
        app.slots.write_stats_run(last.clone());
    }
    let ended = match last.status.as_str() {
        "rolled back" | "rollback failed" | "failed" | "cut off" if last.from == build => Some(format!("{} {} ({})", last.status, last.version, last.error)),
        "held" if last.from == build => Some(format!("held {} ({}), needs a hand deploy", last.version, last.error)),
        _ => None,
    };
    first_versions(app).await;
    let Some(latest) = newest_version(&versions(app).await).map(str::to_owned) else {
        let why = app.versions.lock().await.error.clone();
        return (if why.is_empty() { "no version tags yet".into() } else { format!("no version tags ({why})") }, String::new(), false);
    };
    let again = last.due(&build, &latest);
    let want = match crate::stats_follow::pick(&build, &latest, &last) {
        Ok(want) => want,
        Err(_) if again => latest.clone(),
        Err(why) => return (with_limit(app, ended.unwrap_or(why)).await, latest, false),
    };
    let change = match compare(app, &build, &want).await {
        Ok(c) => crate::stats_follow::change_of(&c),
        Err(e) => return (no_compare(&build, &want, &e, ", tries again"), want, false),
    };
    let agents = if change.agents { ", agents need a hand deploy" } else { "" };
    if let Some(why) = &change.unchecked {
        return (format!("held {want} ({why}), needs a hand deploy{agents}"), want, false);
    }
    if !change.monitor {
        return (format!("current {build}, {want} has no stats change{agents}"), want, false);
    }
    if change.compose {
        return (format!("held {want} (monitor compose changed), needs a hand deploy{agents}"), want, false);
    }
    if let Some(what) = stats_waits_for(app, &latest) {
        return (format!("{want} waits for {what}{agents}"), want, false);
    }
    let kept: Vec<&str> = [("github", app.github.sign_in_file().1)].into_iter().filter(|(_, there)| *there).map(|(n, _)| n).collect();
    if again {
        let Some(seen) = app.slots.runner_stats().await else { return (format!("{want} waits for the runner{agents}"), want, false) };
        if seen.status == "started" {
            if last.same(&seen) {
                app.slots.write_stats_run(Run { at: seen.at.clone(), ..last.start(&want, &build) });
            }
            return (format!("runner busy, {want} waits{agents}"), want, false);
        }
        if !last.is_of(&seen) {
            app.slots.write_stats_run(last.closed());
            return (format!("failed {want}, waits for a newer tag{agents}"), want, false);
        }
    }
    let started = last.start(&want, &build);
    app.slots.write_stats_run(started.clone());
    if again && app.slots.stats_run() != started {
        return (format!("{want} waits, slot-state.json cannot be written{agents}"), want, false);
    }
    match crate::slot_ctl::ask_stats(&app.slots, &want, &build, kept).await {
        StatsAsked::Started => (format!("swapping to {want} from {build}{agents}"), want, false),
        StatsAsked::Busy => {
            app.slots.write_stats_run(last);
            (format!("runner busy, {want} waits{agents}"), want, false)
        }
        StatsAsked::Refused(why) => {
            app.slots.write_stats_run(last);
            (format!("refused {want} ({why}), tries again"), want, false)
        }
    }
}

async fn stats_loop(app: App) {
    loop {
        stats_tick(&app).await;
        tokio::time::sleep(STATS_EVERY).await;
    }
}

fn live_loop(app: App) -> impl std::future::Future<Output = ()> + Send {
    let cut_off = app.slots.pick_up_check();
    async move {
        match cut_off {
            Some((run, _checking)) => {
                let checked = live_pick_up(&app, run).await;
                live_checked(&app, checked);
            }
            None => alert_cut_off(&app, "live", app.slots.live_status()),
        }
        let mut watch = if app.cfg.live.trains.is_some() { app.slots.kept_watch() } else { crate::live_follow::Watch::default() };
        loop {
            live_tick(&app, &mut watch).await;
            tokio::select! {
                _ = tokio::time::sleep(app.cfg.live.every) => {}
                _ = app.wake.live.notified() => {}
            }
        }
    }
}

#[derive(Deserialize)]
struct TargetQuery {
    target: String,
}

fn probed(store: &Store) -> Vec<crate::architecture::Probed> {
    store
        .probes
        .iter()
        .map(|p| crate::architecture::Probed {
            name: p.name.clone(),
            url: p.url.clone(),
            view: probe_view(p),
            host: store.targets.iter().find(|t| t.name == p.name).map(|t| json!({ "name": t.name, "status": t.status, "since": t.since, "reason": t.reason, "last_ok": t.last_ok, "checked_at": t.checked_at })),
        })
        .collect()
}

#[derive(Deserialize)]
struct ArchQuery {
    target: Option<String>,
}

async fn architecture(State(app): State<App>, Query(q): Query<ArchQuery>) -> Response {
    let Some(target) = q.target else { return every_architecture(&app).await };
    let q = TargetQuery { target };
    let (poll, probes) = {
        let store = app.store.lock().await;
        (polled(&app, &store, &q.target), probed(&store))
    };
    let m = app.metrics.lock().await;
    let role = app.targets().iter().find(|t| t.name == q.target).map(|t| if t.fleet { "node" } else { "box" });
    let (Some(h), Some(role)) = (m.get(&q.target), role) else {
        return (StatusCode::NOT_FOUND, Json(json!({ "error": "no such box" }))).into_response();
    };
    let mut out = match &h.latest {
        Some(s) => crate::architecture::graph(&with_poll(s, poll), role),
        None => json!({ "at": null, "nodes": [], "edges": [], "networks": [] }),
    };
    crate::architecture::add_probes(&mut out, &probes);
    out["target"] = json!(q.target);
    out["status"] = json!(h.status);
    out["now"] = json!(Utc::now());
    Json(out).into_response()
}

async fn architecture_map() -> Response {
    ([(axum::http::header::CONTENT_TYPE, "application/json")], crate::architecture::map_file()).into_response()
}

async fn every_architecture(app: &App) -> Response {
    let targets = app.targets();
    let hub = app.cfg.targets.first().map(|t| t.name.clone());
    let (machines, probes) = {
        let store = app.store.lock().await;
        let m = app.metrics.lock().await;
        let mut machines: Vec<crate::architecture::Machine> = targets
            .iter()
            .map(|t| {
                let is_hub = !t.fleet && hub.as_deref() == Some(t.name.as_str());
                let s = store.targets.iter().find(|s| s.name == t.name);
                crate::architecture::Machine {
                    name: t.name.clone(),
                    role: if is_hub { "hub" } else if t.fleet { "node" } else { "box" },
                    status: json!({ "status": s.map(|s| s.status).unwrap_or_default(), "reason": s.and_then(|s| s.reason.clone()), "last_ok": s.and_then(|s| s.last_ok), "metrics": m.get(&t.name).and_then(|h| h.status.clone()) }),
                    sample: m.get(&t.name).and_then(|h| h.latest.as_ref()).map(|l| with_poll(l, polled(app, &store, &t.name))),
                }
            })
            .collect();
        machines.sort_by_key(|m| m.role != "hub");
        (machines, probed(&store))
    };
    let mut out = crate::architecture::merged(&machines, &probes);
    out["now"] = json!(Utc::now());
    Json(out).into_response()
}

#[derive(Deserialize)]
struct TimingQuery {
    target: Option<String>,
    key: Option<String>,
    range: Option<String>,
}

fn timing_tier(range: &Option<String>) -> Result<(usize, &'static str), Response> {
    let range = range.as_deref().unwrap_or("1h");
    timings::TIERS
        .iter()
        .position(|(name, _, _)| *name == range)
        .map(|i| (i, timings::TIERS[i].0))
        .ok_or_else(|| (StatusCode::BAD_REQUEST, Json(json!({ "error": "range: 1h, 24h or 7d" }))).into_response())
}

async fn timing_table(State(app): State<App>, Query(q): Query<TimingQuery>) -> Response {
    let (tier, range) = match timing_tier(&q.range) {
        Ok(t) => t,
        Err(res) => return res,
    };
    let now = Utc::now().timestamp();
    let m = app.metrics.lock().await;
    let mut rows = vec![];
    let mut totals = vec![];
    let mut all = timings::Totals::default();
    let mut dropped = serde_json::Map::new();
    for name in box_names(&app.targets(), &app.cfg).iter().filter(|n| q.target.as_ref().is_none_or(|want| want == *n)) {
        if let Some(h) = m.get(name) {
            let (r, kinds) = h.timings.table(tier, now, name);
            rows.extend(r);
            totals.extend(kinds.rows(Some(name)));
            all.merge(&kinds);
            if h.timings.dropped() > 0 {
                dropped.insert(name.clone(), json!(h.timings.dropped()));
            }
        }
    }
    totals.extend(all.rows(None));
    Json(json!({
        "range": range,
        "bucket_secs": timings::TIERS[tier].1,
        "now": Utc::now(),
        "targets": app.targets().iter().map(|t| t.name.clone()).collect::<Vec<_>>(),
        "dropped": dropped,
        "line_cap": timings::MAX_LINES,
        "rows": rows,
        "totals": totals,
    }))
    .into_response()
}

async fn timing_series(State(app): State<App>, Query(q): Query<TimingQuery>) -> Response {
    let (tier, range) = match timing_tier(&q.range) {
        Ok(t) => t,
        Err(res) => return res,
    };
    let now = Utc::now().timestamp();
    let m = app.metrics.lock().await;
    let found = q.target.as_ref().and_then(|t| m.get(t)).zip(q.key.as_ref()).and_then(|(h, key)| h.timings.detail(key, tier, now));
    match found {
        Some(mut v) => {
            let key = q.key.as_deref().unwrap_or_default();
            let machines: Vec<Value> = box_names(&app.targets(), &app.cfg)
                .iter()
                .filter_map(|name| {
                    let mut row = m.get(name)?.timings.split(key, tier, now)?;
                    row.insert("target".into(), json!(name));
                    Some(Value::Object(row))
                })
                .collect();
            v["machines"] = json!(machines);
            v["target"] = json!(q.target);
            v["range"] = json!(range);
            v["now"] = json!(Utc::now());
            Json(v).into_response()
        }
        None => (StatusCode::NOT_FOUND, Json(json!({ "error": "no such box or line" }))).into_response(),
    }
}

async fn pull_faults(client: &reqwest::Client, t: &Target, key: &str) -> Result<Value, String> {
    let Some(token) = &t.token else { return Err("no OPS_TOKEN for this box".into()) };
    let res = client.get(format!("{}/api/metrics", t.url)).query(&[("errors", key)]).bearer_auth(token).send().await.map_err(|e| error_text(&e))?;
    let code = res.status().as_u16();
    let body: Value = res.json().await.unwrap_or(Value::Null);
    match code {
        200 if body.get("rows").is_some_and(Value::is_array) => Ok(body),
        200 => Err("that box's agent keeps no error history yet: its build predates it, redeploy it".into()),
        401 => Err("401: token refused. OPS_TOKENS here and OPS_TOKEN in that box's .env must match".into()),
        404 => Err("404: that box has no OPS_TOKEN for its agent".into()),
        _ => Err(body.get("error").and_then(Value::as_str).map_or_else(|| format!("{code}"), str::to_owned)),
    }
}

async fn timing_faults(State(app): State<App>, Query(q): Query<TimingQuery>) -> Response {
    let (Some(name), Some(key)) = (q.target.as_ref(), q.key.as_ref()) else {
        return (StatusCode::BAD_REQUEST, Json(json!({ "error": "target and key" }))).into_response();
    };
    let target = app.targets().iter().find(|t| t.name == *name).cloned();
    if target.is_none() && !app.cfg.probes.iter().any(|p| p.name == *name) {
        return (StatusCode::NOT_FOUND, Json(json!({ "error": "no such box" }))).into_response();
    }
    let (tier, range) = match timing_tier(&q.range) {
        Ok(t) => t,
        Err(res) => return res,
    };
    let (_, width, count) = timings::TIERS[tier];
    let live = match target {
        Some(t) if !key.starts_with("monitor\u{1f}") => pull_faults(&app.client(&t), &t, key).await,
        _ => Ok(json!({ "rows": [] })),
    };
    let now = Utc::now().timestamp_millis();
    let mut log = app.faults.lock().await;
    if let Ok(v) = &live {
        log.merge(name, key, &fault_rows(v), now);
    }
    let mut out = log.answer(name, key, now - width * count as i64 * 1000);
    drop(log);
    let machine = live.as_ref().ok().and_then(|v| v.get("machine")).and_then(Value::as_str).map(|m| crate::machine::clean(Some(m))).unwrap_or_else(|| name.clone());
    tag_machine(&mut out, &machine);
    match live {
        Ok(v) => out["started"] = v.get("started").cloned().unwrap_or(Value::Null),
        Err(e) if out["kept"].as_u64().unwrap_or(0) > 0 || out["since"].is_number() => out["live_error"] = json!(e),
        Err(e) => return (StatusCode::BAD_GATEWAY, Json(json!({ "error": e }))).into_response(),
    }
    out["target"] = json!(name);
    out["key"] = json!(key);
    out["range"] = json!(range);
    Json(out).into_response()
}

fn with_machine(row: &Value, fallback: &str) -> Value {
    let mut r = row.clone();
    if r.is_object() && r.get("machine").and_then(Value::as_str).is_none_or(str::is_empty) {
        let from = r.get("env").and_then(Value::as_str).filter(|e| !e.is_empty()).unwrap_or(fallback).to_owned();
        r["machine"] = json!(from);
    }
    r
}

fn tag_machine(out: &mut Value, machine: &str) {
    out["machine"] = json!(machine);
    if let Some(rows) = out.get_mut("rows").and_then(Value::as_array_mut) {
        for r in rows.iter_mut().filter(|r| r.is_object()) {
            if r.get("machine").and_then(Value::as_str).is_none_or(str::is_empty) {
                r["machine"] = json!(machine);
            }
        }
    }
}

fn view(t: &TargetState) -> Value {
    json!({
        "name": t.name,
        "url": t.url,
        "status": t.status,
        "since": t.since,
        "failures": t.failures,
        "checked_at": t.checked_at,
        "last_ok": t.last_ok,
        "health_path": t.health_path.as_deref().unwrap_or(POLL_PATH),
        "latency_ms": t.latency_ms,
        "http_status": t.http_status,
        "reason": t.reason,
        "health": t.health,
        "uptime_24h": uptime(&t.hours, 24),
        "uptime_7d": uptime(&t.hours, KEEP_HOURS),
        "hours": t.hours.iter().rev().take(24).collect::<Vec<_>>(),
        "events": crate::monitor_events::shown(&t.events).into_iter().map(|e| json!({ "at": e.at, "kind": e.kind, "text": e.text, "machine": t.name })).collect::<Vec<_>>(),
        "errors": t.errors.iter().take(ERRORS_PULL).map(|r| with_machine(r, &t.name)).collect::<Vec<_>>(),
        "errors_status": t.errors_status,
        "errors_at": t.errors_at,
        "errors_from": t.errors_from,
    })
}

fn probe_view(t: &TargetState) -> Value {
    json!({
        "name": t.name,
        "url": t.url,
        "status": t.status,
        "since": t.since,
        "failures": t.failures,
        "checked_at": t.checked_at,
        "last_ok": t.last_ok,
        "latency_ms": t.latency_ms,
        "http_status": t.http_status,
        "reason": t.reason,
        "uptime_24h": uptime(&t.hours, 24),
        "uptime_7d": uptime(&t.hours, KEEP_HOURS),
        "hours": t.hours.iter().rev().take(24).collect::<Vec<_>>(),
        "recent": t.recent,
        "events": t.events.iter().rev().take(10).collect::<Vec<_>>(),
    })
}

fn parse_pairs(what: &str, s: &str) -> Vec<(String, String)> {
    s.split(',')
        .map(str::trim)
        .filter(|e| !e.is_empty())
        .filter_map(|e| match e.split_once('=') {
            Some((k, v)) if !k.trim().is_empty() && !v.trim().is_empty() => Some((k.trim().to_owned(), v.trim().to_owned())),
            _ => {
                log::warn!("{what}: cannot read {e:?}, want name=value");
                None
            }
        })
        .collect()
}

fn env_secs(key: &str, default: u64) -> Duration {
    Duration::from_secs(env::var(key).ok().and_then(|v| v.parse().ok()).filter(|s| *s > 0).unwrap_or(default))
}

fn urls(what: &str, raw: &str) -> Vec<(String, String)> {
    let mut seen: Vec<String> = vec![];
    parse_pairs(what, raw)
        .into_iter()
        .filter_map(|(name, url)| {
            let url = url.trim_end_matches('/').to_owned();
            if !(url.starts_with("https://") || url.starts_with("http://")) {
                log::warn!("{what}: {name}={url} is not a url, skipped");
                return None;
            }
            if seen.contains(&name) {
                log::warn!("{what}: {name} is listed twice, the first one counts");
                return None;
            }
            seen.push(name.clone());
            Some((name, url))
        })
        .collect()
}

fn config() -> Config {
    let one_token = env::var("OPS_TOKEN").ok().map(|t| t.trim().to_owned()).filter(|t| !t.is_empty());
    let tokens = parse_pairs("OPS_TOKENS", &env::var("OPS_TOKENS").unwrap_or_default());
    let targets = urls("TARGETS", &env::var("TARGETS").unwrap_or_default())
        .into_iter()
        .map(|(name, url)| {
            let token = tokens.iter().find(|(n, _)| *n == name).map(|(_, t)| t.clone()).or_else(|| one_token.clone());
            Target { name, url, token, off: false, fleet: false }
        })
        .collect();
    let probes = urls("PROBES", &env::var("PROBES").unwrap_or_default()).into_iter().map(|(name, url)| Target { name, url, token: None, off: false, fleet: false }).collect();
    let targets_url = env::var("TARGETS_URL").ok().map(|u| u.trim().to_owned()).filter(|u| u.starts_with("http://") || u.starts_with("https://"));
    let targets_token = env::var("TARGETS_TOKEN").ok().map(|t| t.trim().to_owned()).filter(|t| !t.is_empty());
    let (targets_url, targets_token) = fleet_source(targets_url, targets_token, one_token.as_deref());
    let fleet_net = match env::var("STATS_FLEET_NET").ok().filter(|v| !v.trim().is_empty()) {
        None => Net::parse(FLEET_NET).unwrap_or(Net { base: 0x0a42_0000, mask: 0xffff_0000 }),
        Some(v) => Net::parse(&v).unwrap_or_else(|| {
            log::error!("STATS_FLEET_NET={v} is not an ipv4 a.b.c.d/n; using {FLEET_NET}");
            Net::parse(FLEET_NET).unwrap_or(Net { base: 0x0a42_0000, mask: 0xffff_0000 })
        }),
    };
    let hub_ip = hub_ip(env::var("STATS_HUB_WG_IP").ok().as_deref(), targets_url.as_deref(), &fleet_net);
    Config {
        targets,
        targets_url,
        targets_token,
        fleet_net,
        probes,
        webhook: env::var("ALERT_WEBHOOK").ok().map(|w| w.trim().to_owned()).filter(|w| !w.is_empty()),
        check_every: env_secs("CHECK_EVERY_SECS", 15),
        errors_every: env_secs("ERRORS_EVERY_SECS", 60),
        metrics_every: env_secs("METRICS_EVERY_SECS", 15),
        down_after: env::var("DOWN_AFTER").ok().and_then(|v| v.parse().ok()).filter(|n| *n > 0).unwrap_or(3),
        data_dir: PathBuf::from(env::var("DATA_DIR").unwrap_or_else(|_| "/data".into())),
        backup_dir: PathBuf::from(env::var("BACKUP_STATUS_DIR").unwrap_or_else(|_| crate::monitor_backup::DIR.into())),
        port: env::var("PORT").ok().and_then(|p| p.parse().ok()).unwrap_or(3002),
        push_port: env::var("PUSH_PORT").ok().and_then(|p| p.trim().parse().ok()).filter(|p| *p > 0),
        build: env::var("BUILD").ok().filter(|b| !b.trim().is_empty()).unwrap_or_else(|| "dev".into()),
        version: running_version(env::var("BUILD_VERSION").ok().as_deref(), env::var("BUILD").ok().as_deref()),
        hub_ip,
        api_source: api_source(env::var("API_SOURCE").ok().as_deref(), env::var("DEPLOYS_SOURCE").ok().as_deref()),
        versions_from: versions_from(env::var("VERSIONS_REPO").ok().as_deref()),
        follow: follow_switch(env::var("STATS_BETA_FOLLOWS_MAIN").ok().as_deref()),
        stats_follow: stats_switch(env::var("STATS_FOLLOWS_MAIN").ok().as_deref()),
        registry: REGISTRY.into(),
        live: LiveCfg {
            on: live_switch(env::var("STATS_LIVE_FOLLOWS_BETA").ok().as_deref()),
            beta_url: base_url("STATS_BETA_URL", env::var("STATS_BETA_URL").ok().as_deref(), BETA_URL),
            live_url: base_url("STATS_LIVE_URL", env::var("STATS_LIVE_URL").ok().as_deref(), LIVE_URL),
            trains: crate::live_train::cfg(env::var("STATS_LIVE_TRAINS").ok().as_deref(), env::var("STATS_TRAIN_EVERY_HOURS").ok().as_deref(), env::var("STATS_TRAIN_MIN_BETA_MINUTES").ok().as_deref()),
            ..LiveCfg::default()
        },
    }
}

fn versions_from(set: Option<&str>) -> Option<String> {
    let repo = set.map(str::trim).filter(|r| !r.is_empty()).unwrap_or(VERSIONS_REPO);
    match repo {
        "off" => None,
        r if r.split('/').count() == 2 && r.chars().all(|c| c.is_ascii_alphanumeric() || "-_./".contains(c)) && !r.contains("..") => Some(format!("https://api.github.com/repos/{r}")),
        r => {
            log::warn!("VERSIONS_REPO={r} is not owner/name; using {VERSIONS_REPO}");
            Some(format!("https://api.github.com/repos/{VERSIONS_REPO}"))
        }
    }
}

fn api_source(set: Option<&str>, old: Option<&str>) -> Vec<String> {
    let names = |v: &str| v.split(',').map(str::trim).filter(|n| !n.is_empty()).map(str::to_owned).collect::<Vec<_>>();
    let set = set.map(names).unwrap_or_default();
    if set.is_empty() { old.map(names).unwrap_or_default() } else { set }
}

fn hub_ip(set: Option<&str>, targets_url: Option<&str>, net: &Net) -> Option<String> {
    if let Some(v) = set.map(str::trim).filter(|v| !v.is_empty()) {
        return v.parse::<std::net::Ipv4Addr>().ok().map(|ip| ip.to_string()).or_else(|| {
            log::warn!("STATS_HUB_WG_IP={v} is not an ipv4 address, ignored");
            None
        });
    }
    targets_url.and_then(url_ip).filter(|ip| net_ip(ip, net).is_some())
}

pub async fn run() -> anyhow::Result<()> {
    let cfg = Arc::new(config());
    match cfg.targets.len() {
        0 => log::warn!("TARGETS is empty: nothing to watch. prod=https://1.2.3.4,dev=https://… in .env, then docker compose up -d"),
        n => log::info!("watching {n} box(es) every {}s: {}", cfg.check_every.as_secs(), cfg.targets.iter().map(|t| format!("{}={}", t.name, t.url)).collect::<Vec<_>>().join(", ")),
    }
    for t in cfg.targets.iter().filter(|t| t.token.is_none()) {
        log::info!("{}: no OPS_TOKEN, so its error reports come only from fleet node apis", t.name);
    }
    if !cfg.probes.is_empty() {
        log::info!("probing every {}s, an http answer under 500 counts as up: {}", cfg.check_every.as_secs(), cfg.probes.iter().map(|t| format!("{}={}", t.name, t.url)).collect::<Vec<_>>().join(", "));
    }
    let gate = Arc::new(Gate::from_env());
    if let Some(a) = gate.accounts() {
        log::info!("the mod tab relays to the shared accounts at {}", a.base());
    }
    crate::monitor_gate::drop_password_sessions(&cfg.data_dir);
    let github = Arc::new(GitHubGate::new(crate::github_gate::Config::from_env()).with_store(&cfg.data_dir));
    if !github.cfg.ready() {
        log::warn!("nobody can sign in until STATS_GITHUB_CLIENT_ID, STATS_GITHUB_CLIENT_SECRET and STATS_GITHUB_ALLOWED_IDS are set");
    }
    if !cfg.api_source.is_empty() {
        log::info!("deploy log and error reports from {} first, then any fleet node's api, then the boxes", cfg.api_source.join(", "));
    }
    if cfg.webhook.is_none() {
        log::info!("no ALERT_WEBHOOK: down and up are logged here and shown on the page, nothing is posted");
    }

    tokio::fs::create_dir_all(&cfg.data_dir).await?;
    let boxes = reqwest::Client::builder().timeout(PROBE_TIMEOUT).danger_accept_invalid_certs(true).build()?;
    if let Some(url) = &cfg.targets_url {
        log::info!("also watching the paired machines {url} lists, re-read every {}s", FLEET_EVERY.as_secs());
    }
    let fleet_http = fleet_client()?;
    let mut tracker = FleetTracker::default();
    let fleet = first_fleet(&cfg, &fleet_http, &mut tracker).await;
    let targets = tracker.with_static(&cfg.targets, &fleet);
    let mut store = reconcile(load(&cfg.data_dir).await, &targets, &cfg.probes);
    mark_off(&mut store.targets, &targets, Utc::now());
    save(&store, &cfg.data_dir).await?;
    let names = box_names(&targets, &cfg);
    let metrics = load_metrics(&cfg.data_dir, &names).await;
    let mut faults = crate::fault_log::load(&cfg.data_dir).await;
    let now_ms = Utc::now().timestamp_millis();
    faults.keep_boxes(&names, now_ms);
    faults.prune(now_ms);

    let github_for_slots = github.clone();
    let app = App {
        cfg: cfg.clone(),
        targets: Arc::new(std::sync::RwLock::new(Arc::new(targets))),
        machines: Arc::new(std::sync::RwLock::new(tracker.machines())),
        rolls: Arc::default(),
        store: Arc::new(Mutex::new(store)),
        round: Arc::default(),
        metrics: Arc::new(Mutex::new(metrics)),
        faults: Arc::new(Mutex::new(faults)),
        started: Instant::now(),
        boxes,
        fleet_http,
        reach: reqwest::Client::builder().timeout(PROBE_TIMEOUT).redirect(reqwest::redirect::Policy::none()).build()?,
        hooks: reqwest::Client::builder().timeout(PROBE_TIMEOUT).build()?,
        gate,
        tickets: Arc::default(),
        github,
        deploy_log: Arc::default(),
        versions: Arc::default(),
        repo: Arc::default(),
        slots: crate::slot_ctl::ctl(
            cfg.data_dir.clone(),
            std::env::var("SLOTS_DEPLOY_TOKEN").unwrap_or_default(),
            std::env::var("SLOTS_RUNNER_URL").unwrap_or_default(),
            std::env::var("SLOTS_RUNNER_TOKEN").unwrap_or_default(),
            Some(github_for_slots),
            crate::slot_ctl::runner_client()?,
        ),
        follow_alerts: Arc::default(),
        wake: Arc::default(),
    };
    app.slots.set_released(released_gate(app.clone()));
    app.slots.set_landed(landed_gate(app.clone()));
    app.slots.set_changed(changed_gate(app.hooks.clone(), app.repo.clone(), app.cfg.versions_from.clone()));
    tokio::spawn(check_loop(app.clone()));
    tokio::spawn(errors_loop(app.clone()));
    tokio::spawn(metrics_loop(app.clone()));
    tokio::spawn(fleet_loop(app.clone(), tracker));
    tokio::spawn(rolls_loop(app.clone()));
    app.slots.set_trains(cfg.live.trains);
    if !cfg.live.on || cfg.live.trains.is_none() {
        app.slots.change_train(|t| {
            t.next.clear();
            t.due.clear();
        });
    }
    match (cfg.live.on, app.slots.runner_ready()) {
        (false, _) => log::info!("STATS_LIVE_FOLLOWS_BETA is off: live moves only when someone promotes"),
        (true, false) => log::warn!("live does not follow beta: SLOTS_RUNNER_URL or SLOTS_RUNNER_TOKEN is not set"),
        (true, true) => {
            app.slots.set_live_on(true);
            if cfg.versions_from.is_none() {
                log::warn!("live follows beta, but VERSIONS_REPO is off, so no migration can be checked and every version is held");
            }
            match cfg.live.trains {
                Some(t) => log::info!("live trains: every {}h on the hour in Chicago the newest version healthy for {}m at {} goes to {}, a hotfix after {}s", t.every_hours, t.min_beta_minutes, cfg.live.beta_url, cfg.live.live_url, crate::live_follow::WINDOW_SECS),
                None => log::info!("live follows beta: a beta version newer than live, healthy for {}s at {}, is promoted to {}, checked every {}s", crate::live_follow::WINDOW_SECS, cfg.live.beta_url, cfg.live.live_url, cfg.live.every.as_secs()),
            }
            tokio::spawn(live_loop(app.clone()));
        }
    }
    match (cfg.follow, cfg.versions_from.as_deref().and_then(images_owner), app.slots.runner_ready()) {
        (false, _, _) => log::info!("STATS_BETA_FOLLOWS_MAIN is off: beta stays where it is put"),
        (true, None, _) => log::warn!("beta does not follow main: VERSIONS_REPO is off"),
        (true, _, false) => log::warn!("beta does not follow main: SLOTS_RUNNER_URL or SLOTS_RUNNER_TOKEN is not set"),
        (true, Some(owner), true) => {
            app.slots.set_follow(true);
            log::info!("beta follows main: every new v<n> tag whose images are in {}/{owner} goes to beta, checked every {}s", cfg.registry, FOLLOW_EVERY.as_secs());
            tokio::spawn(follow_loop(app.clone(), owner));
        }
    }
    match (cfg.stats_follow, cfg.versions_from.is_some(), app.slots.runner_ready()) {
        (false, _, _) => log::info!("STATS_FOLLOWS_MAIN is off: stats is redeployed by hand"),
        (true, false, _) => log::warn!("stats does not follow main: VERSIONS_REPO is off"),
        (true, _, false) => log::warn!("stats does not follow main: SLOTS_RUNNER_URL or SLOTS_RUNNER_TOKEN is not set"),
        (true, true, true) => {
            app.slots.set_stats_on(true);
            log::info!("stats follows main: a newer v<n> tag that changes the monitor replaces this container when beta and live are idle, checked every {}s", STATS_EVERY.as_secs());
            tokio::spawn(stats_loop(app.clone()));
        }
    }
    tokio::spawn(versions_loop(app.clone()));
    if app.slots.runner_ready() {
        tokio::spawn(runner_again_loop(app.clone()));
    }
    if let Some(url) = cfg.webhook.clone() {
        tokio::spawn(follow_alerts_loop(app.clone()));
        tokio::spawn(backup_loop(app.clone(), url));
    }

    if let Some(port) = cfg.push_port {
        let addr = SocketAddr::from(([0, 0, 0, 0], port));
        let listener = tokio::net::TcpListener::bind(addr).await?;
        log::info!("monitor takes agent pushes on {addr}/push");
        let push_app = push_router(app.clone());
        tokio::spawn(async move {
            if let Err(e) = axum::serve(listener, push_app).with_graceful_shutdown(crate::wait_for_signal()).await {
                log::error!("push listener: {e}");
            }
        });
    }
    let router = router(app.clone());
    let addr = SocketAddr::from(([0, 0, 0, 0], cfg.port));
    log::info!("monitor on {addr}, store {}", cfg.data_dir.join(STORE_FILE).display());
    let listener = tokio::net::TcpListener::bind(addr).await?;
    axum::serve(listener, router.into_make_service_with_connect_info::<SocketAddr>()).with_graceful_shutdown(crate::wait_for_signal()).await?;
    save_metrics(&app).await;
    save_faults(&app).await;
    Ok(())
}

fn router(app: App) -> Router {
    let data = Router::new()
        .route("/api/monitor", get(state))
        .route("/api/monitor/metrics", get(series))
        .route("/api/monitor/timings", get(timing_table))
        .route("/api/monitor/timings/series", get(timing_series))
        .route("/api/monitor/timings/errors", get(timing_faults))
        .route("/api/monitor/architecture", get(architecture))
        .route("/api/monitor/architecture/map", get(architecture_map))
        .route("/api/monitor/machines", get(machines))
        .route("/api/monitor/deploys", get(deploys))
        .route("/api/monitor/built", get(built))
        .route("/api/monitor/me", get(me))
        .route_layer(axum::middleware::from_fn_with_state(app.github.clone(), crate::github_gate::require_reader));
    let moderation = Router::new()
        .route("/api/monitor/mod", get(crate::monitor_mod::summary))
        .route("/api/monitor/mod/allow", get(crate::monitor_mod::allow_list).post(crate::monitor_mod::allow_add))
        .route("/api/monitor/mod/allow/me", post(crate::monitor_mod::allow_me))
        .route("/api/monitor/mod/allow/{id}/remove", post(crate::monitor_mod::allow_remove))
        .route("/api/monitor/mod/ip-bans", get(crate::monitor_mod::ip_bans))
        .route("/api/monitor/mod/ip-bans/{id}/lift", post(crate::monitor_mod::ip_ban_lift))
        .route("/api/monitor/mod/blocks", get(crate::monitor_mod::blocks))
        .route_layer(axum::middleware::from_fn_with_state(app.github.clone(), crate::github_gate::require_reader))
        .with_state(Arc::new(crate::monitor_mod::Moderation { gate: app.gate.clone(), github: app.github.clone(), tickets: app.tickets.clone() }));
    let github = Router::new()
        .route("/api/monitor/logout", post(crate::github_gate::sign_out))
        .route("/api/monitor/github/start", get(crate::github_gate::start))
        .route("/api/monitor/github/callback", get(crate::github_gate::callback))
        .route("/api/monitor/github/finish", get(crate::github_gate::finish))
        .route("/api/monitor/github/logout", post(crate::github_gate::logout))
        .with_state(app.github.clone());
    let slots = crate::slot_ctl::routes(app.slots.clone());
    let renew = app.github.clone();
    Router::new()
        .route("/", get(page))
        .route("/favicon.ico", get(icon_small))
        .route("/icon-32.png", get(icon_small))
        .route("/icon.png", get(icon_large))
        .route("/health", get(monitor_health))
        .route("/hooks/new-build", post(new_build))
        .merge(data)
        .with_state(app)
        .merge(moderation)
        .merge(github)
        .merge(slots)
        .route_layer(axum::middleware::from_fn_with_state(crate::ratelimit::Local::default(), crate::ratelimit::local))
        .layer(axum::middleware::from_fn_with_state(renew, crate::github_gate::keep_signed_in))
        .layer(axum::middleware::from_fn(crate::monitor_gate::same_origin))
        .layer(axum::middleware::map_response(crate::agent::no_store))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_shared_token_push_goes_to_the_box_that_sent_it() {
        let t = |name: &str, fleet: bool| Target { name: name.into(), url: format!("http://{name}"), token: Some("shared-token".into()), off: false, fleet };
        let targets = vec![t("ovh-edge", false), t("eve", true)];
        let mut h = axum::http::HeaderMap::new();
        h.insert(axum::http::header::AUTHORIZATION, "Bearer shared-token".parse().unwrap());
        assert_eq!(pusher(&targets, &h, None).as_deref(), Some("eve"), "a pusher is a fleet node, not the box the monitor pulls");
        assert_eq!(pusher(&targets, &h, Some("ovh-edge")).as_deref(), Some("ovh-edge"));
        assert_eq!(pusher(&targets, &h, Some("nobody")).as_deref(), Some("eve"));
        h.insert(axum::http::header::AUTHORIZATION, "Bearer other".parse().unwrap());
        assert_eq!(pusher(&targets, &h, Some("eve")), None);
    }

    fn tgt(name: &str, url: &str) -> Target {
        Target { name: name.into(), url: url.into(), token: None, off: false, fleet: false }
    }

    fn net() -> Net {
        Net::parse(FLEET_NET).unwrap()
    }

    fn rows(t: &mut FleetTracker, body: Value) -> Vec<FleetRow> {
        t.rows(&serde_json::to_vec(&body).unwrap(), &net()).unwrap()
    }

    fn feed(t: &mut FleetTracker, body: Value) -> Vec<Target> {
        let r = rows(t, body);
        t.update(r)
    }

    fn row(name: &str, ip: &str, state: &str) -> Value {
        json!({ "name": name, "url": format!("http://{ip}:4300"), "token": "t", "state": state })
    }

    fn names(t: &[Target]) -> Vec<&str> {
        t.iter().map(|t| t.name.as_str()).collect()
    }

    #[test]
    fn fleet_urls_must_be_plain_agents_on_the_tunnel() {
        let n = net();
        assert_eq!(fleet_url("http://10.66.0.2:4300", &n), Ok("http://10.66.0.2:4300".into()));
        assert_eq!(fleet_url("http://10.66.3.9:4300/", &n), Ok("http://10.66.3.9:4300".into()));
        for (bad, why) in [
            ("https://10.66.0.2:4300", "not http"),
            ("file:///etc/passwd", "not http"),
            ("gopher://10.66.0.2:4300", "not http"),
            ("http://user:pw@10.66.0.2:4300", "has a login in it"),
            ("http://user@10.66.0.2:4300", "has a login in it"),
            ("http://10.66.0.2:4300/?x=1", "has a query"),
            ("http://10.66.0.2:4300/#x", "has a query"),
            ("http://10.66.0.2:4300/api/errors", "has a path"),
            ("http://169.254.169.254:4300", "outside STATS_FLEET_NET"),
            ("http://127.0.0.1:4300", "outside STATS_FLEET_NET"),
            ("http://10.67.0.2:4300", "outside STATS_FLEET_NET"),
            ("http://metadata.google.internal:4300", "not an ipv4 address"),
            ("http://[::1]:4300", "not an ipv4 address"),
            ("http://10.66.0.2", "not the agent port 4300"),
            ("http://10.66.0.2:80", "not the agent port 4300"),
            ("http://10.66.0.2:2375", "not the agent port 4300"),
            ("not a url", "not a url"),
        ] {
            assert_eq!(fleet_url(bad, &n), Err(why), "{bad}");
        }
        let wide = Net::parse("127.0.0.0/8").unwrap();
        assert!(fleet_url("http://127.0.0.1:4300", &wide).is_ok());
        assert!(Net::parse("10.66.0.0/33").is_none() && Net::parse("10.66.0.0").is_none() && Net::parse("x/8").is_none());
    }

    #[test]
    fn old_fleet_rows_without_the_machine_fields_still_parse() {
        let mut t = FleetTracker::default();
        let got = feed(&mut t, json!([row("pc1", "10.66.0.3", "online"), {"name":"pc2","url":"http://10.66.0.4:4300","token":"t"}]));
        assert_eq!(names(&got), ["pc1", "pc2"]);
        let m = t.machines();
        assert_eq!(m["pc1"], Machine { ip: Some("10.66.0.3".into()), priority: None, trusted: None, state: Some("online".into()) });
        assert_eq!(m["pc2"], Machine { ip: Some("10.66.0.4".into()), ..Default::default() });
    }

    #[test]
    fn new_fleet_fields_are_carried_and_bad_ones_drop_alone() {
        let mut t = FleetTracker::default();
        let got = feed(&mut t, json!([
            {"name":"eve","url":"http://10.66.0.3:4300","token":"t","state":"unreachable","ip":"10.66.0.3","priority":1,"trusted":true},
            {"name":"odd","url":"http://10.66.0.5:4300","token":"t","state":"online","ip":"169.254.169.254","priority":"x","trusted":"yes"},
            {"name":"big","url":"http://10.66.0.6:4300","token":"t","state":"online","priority":70000}
        ]));
        assert_eq!(names(&got), ["eve", "odd", "big"]);
        let m = t.machines();
        assert_eq!(m["eve"], Machine { ip: Some("10.66.0.3".into()), priority: Some(1), trusted: Some(true), state: Some("unreachable".into()) });
        assert_eq!(m["odd"], Machine { ip: Some("10.66.0.5".into()), priority: None, trusted: None, state: Some("online".into()) });
        assert_eq!(m["big"].priority, None);
    }

    #[test]
    fn a_fleet_state_change_keeps_the_target_and_only_moves_the_machine() {
        let mut t = FleetTracker::default();
        let a = feed(&mut t, json!([{"name":"eve","url":"http://10.66.0.3:4300","token":"t","state":"online","priority":1}]));
        let b = feed(&mut t, json!([{"name":"eve","url":"http://10.66.0.3:4300","token":"t","state":"unreachable","priority":1}]));
        assert_eq!(a, b, "the watched target is the same, so nothing reconciles");
        assert_eq!(t.machines()["eve"].state.as_deref(), Some("unreachable"));
        feed(&mut t, json!([]));
        assert_eq!(t.machines()["eve"].state.as_deref(), Some("unreachable"), "a missing machine keeps its last facts while it waits");
        feed(&mut t, json!([]));
        feed(&mut t, json!([]));
        assert!(t.machines().is_empty() && t.machines.is_empty());
    }

    #[test]
    fn saved_fleet_targets_still_load_and_get_their_ip_from_the_url() {
        let saved: Vec<Target> = serde_json::from_value(json!([{"name":"eve","url":"http://10.66.0.3:4300","token":"t","off":false,"fleet":true}])).unwrap();
        let mut t = FleetTracker::default();
        t.seed(saved, &net());
        assert_eq!(t.machines()["eve"], Machine { ip: Some("10.66.0.3".into()), ..Default::default() });
    }

    #[test]
    fn the_hub_ip_comes_from_the_env_or_the_fleet_url() {
        let n = net();
        assert_eq!(hub_ip(Some("10.66.0.9"), Some("http://10.66.0.1:4400/stats-targets"), &n).as_deref(), Some("10.66.0.9"));
        assert_eq!(hub_ip(Some(" "), Some("http://10.66.0.1:4400/stats-targets"), &n).as_deref(), Some("10.66.0.1"));
        assert_eq!(hub_ip(Some("nope"), Some("http://10.66.0.1:4400/stats-targets"), &n), None);
        assert_eq!(hub_ip(None, Some("http://fleet:4400/stats-targets"), &n), None);
        assert_eq!(hub_ip(None, Some("http://127.0.0.1:4400/stats-targets"), &n), None);
        assert_eq!(hub_ip(None, None, &n), None);
    }

    #[test]
    fn image_tags_are_the_tag_alone() {
        for (image, want) in [
            ("ghcr.io/owner/nodentity-api:30b022d", Some("30b022d")),
            ("localhost:5000/nodentity-api:abc", Some("abc")),
            ("redis:7-alpine", Some("7-alpine")),
            ("localhost:5000/nodentity-api", None),
            ("caddy", None),
            ("postgres@sha256:0123456789abcdef0123", Some("0123456789ab")),
            ("postgres:17@sha256:0123456789abcdef0123", Some("17")),
            ("sha256:fedcba9876543210", Some("fedcba987654")),
            ("", None),
        ] {
            assert_eq!(image_tag(image).as_deref(), want, "{image}");
        }
    }

    #[test]
    fn the_machine_view_has_no_token_url_or_registry_path() {
        let t = Target { name: "eve".into(), url: "http://10.66.0.3:4300".into(), token: Some("sekret-token".into()), off: false, fleet: true };
        let meta = Machine { ip: Some("10.66.0.3".into()), priority: Some(1), trusted: Some(false), state: Some("unreachable".into()) };
        let s = TargetState { name: "eve".into(), url: t.url.clone(), status: Status::Down, reason: Some("no answer in 5s".into()), ..Default::default() };
        let mut h = History::default();
        h.latest = Some(Sample { at: at(60), containers: vec![Container { name: "api".into(), image: "ghcr.io/owner/nodentity-api:30b022d".into(), state: "running".into(), health: Some("unhealthy".into()), restarts: Some(2), ..Default::default() }], ..Default::default() });
        h.agent = Some(json!({ "build": "30b022d", "up_secs": 5 }));
        let v = machine_view(&t, false, Some(&meta), Some("10.66.0.1"), Some(&s), Some(&h));
        assert_eq!((v["role"].as_str(), v["ip"].as_str(), v["priority"].as_u64(), v["trusted"].as_bool(), v["fleet_state"].as_str()), (Some("node"), Some("10.66.0.3"), Some(1), Some(false), Some("unreachable")));
        assert_eq!((v["status"].as_str(), v["agent_build"].as_str(), v["seen"].as_str()), (Some("down"), Some("30b022d"), Some(at(60).to_rfc3339_opts(SecondsFormat::AutoSi, true).as_str())));
        assert_eq!((v["containers"][0]["tag"].as_str(), v["containers"][0]["health"].as_str(), v["containers"][0]["restarts"].as_u64()), (Some("30b022d"), Some("unhealthy"), Some(2)));
        let text = v.to_string();
        for leak in ["sekret-token", "token", "ghcr.io", ":4300", "\"url\""] {
            assert!(!text.contains(leak), "the machine view has {leak} in it: {text}");
        }
        let hub = machine_view(&Target { fleet: false, ..t.clone() }, true, None, Some("10.66.0.1"), None, None);
        assert_eq!((hub["role"].as_str(), hub["ip"].as_str(), hub["priority"].as_u64(), hub["trusted"].as_bool(), hub["fleet_state"].as_str()), (Some("hub"), Some("10.66.0.1"), Some(100), Some(true), None));
        assert_eq!(hub["containers"], json!([]));
        let other = machine_view(&Target { fleet: false, ..t }, false, Some(&meta), Some("10.66.0.1"), None, None);
        assert_eq!((other["role"].as_str(), other["ip"].as_str(), other["priority"].as_u64()), (Some("box"), None, None));
    }

    #[test]
    fn fleet_lists_machines_and_their_state() {
        let mut t = FleetTracker::default();
        let body = json!([
            {"name":"pc1","url":"http://10.66.0.2:4300/","token":"t1","state":"online"},
            {"name":"pc2","url":"http://10.66.0.3:4300","token":null,"state":"offline-expected"},
            {"name":"pc3","url":"http://10.66.0.4:4300","token":"","state":"unknown"},
            {"name":"","url":"http://10.66.0.5:4300","token":"x","state":"online"},
            {"name":"Bad Name","url":"http://10.66.0.5:4300","token":"x","state":"online"},
            {"name":"bad","url":"file:///etc/passwd","token":"x","state":"online"},
            {"name":"meta","url":"http://169.254.169.254:4300","token":"x","state":"online"}
        ]);
        let got = feed(&mut t, body.clone());
        assert_eq!(got, vec![
            Target { name: "pc1".into(), url: "http://10.66.0.2:4300".into(), token: Some("t1".into()), off: false, fleet: true },
            Target { name: "pc2".into(), url: "http://10.66.0.3:4300".into(), token: None, off: true, fleet: true },
            Target { name: "pc3".into(), url: "http://10.66.0.4:4300".into(), token: None, off: true, fleet: true },
        ]);
        assert_eq!(t.warned.len(), 4);
        rows(&mut t, body);
        assert_eq!(t.warned.len(), 4, "each drop warns once per name");
        assert!(t.rows(b"{}", &net()).is_err());
    }

    #[test]
    fn a_new_machine_is_off_until_its_first_online_then_unknown_is_on() {
        let mut t = FleetTracker::default();
        assert!(feed(&mut t, json!([row("pc1", "10.66.0.2", "unknown")]))[0].off);
        assert!(!feed(&mut t, json!([row("pc1", "10.66.0.2", "online")]))[0].off);
        assert!(!feed(&mut t, json!([row("pc1", "10.66.0.2", "unknown")]))[0].off);
        assert!(!feed(&mut t, json!([row("pc1", "10.66.0.2", "unreachable")]))[0].off);
        assert!(feed(&mut t, json!([row("pc1", "10.66.0.2", "offline-expected")]))[0].off);
    }

    #[test]
    fn the_fleet_cap_is_twenty_and_warns_once_per_name() {
        let mut t = FleetTracker::default();
        let many: Vec<Value> = (0..25).map(|i| row(&format!("n{i}"), &format!("10.66.0.{}", i + 2), "online")).collect();
        let got = feed(&mut t, json!(many));
        assert_eq!(got.len(), MAX_FLEET_TARGETS);
        assert_eq!(t.warned.iter().filter(|w| w.starts_with("cap")).count(), 5);
    }

    #[test]
    fn at_the_cap_a_missing_machine_still_gets_three_strikes() {
        let mut t = FleetTracker::default();
        let list = |r: std::ops::Range<usize>| json!(r.map(|i| row(&format!("n{i}"), &format!("10.66.0.{}", i + 2), "online")).collect::<Vec<_>>());
        assert_eq!(feed(&mut t, list(0..20)).len(), MAX_FLEET_TARGETS);
        for strike in 1..FLEET_DROP_AFTER {
            let got = feed(&mut t, list(1..21));
            assert_eq!(got.len(), MAX_FLEET_TARGETS);
            assert!(names(&got).contains(&"n0"), "strike {strike}: n0 is kept");
            assert!(!names(&got).contains(&"n20"), "strike {strike}: the new machine waits for room");
        }
        let got = feed(&mut t, list(1..21));
        assert_eq!(got.len(), MAX_FLEET_TARGETS);
        assert!(!names(&got).contains(&"n0"), "third strike: n0 goes");
        assert!(names(&got).contains(&"n20"), "and the new machine takes its place");
        assert_eq!(t.warned.iter().filter(|w| w.starts_with("cap")).count(), 1);
    }

    #[test]
    fn an_empty_or_short_list_drops_nobody_until_three_in_a_row() {
        let mut t = FleetTracker::default();
        let both = json!([row("pc1", "10.66.0.2", "online"), row("pc2", "10.66.0.3", "online")]);
        assert_eq!(names(&feed(&mut t, both.clone())), ["pc1", "pc2"]);
        assert_eq!(names(&t.update(vec![])), ["pc1", "pc2"], "one empty list right after a full one changes nothing");
        assert_eq!(names(&t.update(vec![])), ["pc1", "pc2"], "nor does a second");
        assert_eq!(names(&feed(&mut t, both.clone())), ["pc1", "pc2"], "coming back resets the count");
        let one = json!([row("pc1", "10.66.0.2", "online")]);
        assert_eq!(names(&feed(&mut t, one.clone())), ["pc1", "pc2"]);
        assert_eq!(names(&feed(&mut t, one.clone())), ["pc1", "pc2"]);
        assert_eq!(names(&feed(&mut t, one)), ["pc1"], "gone from three lists in a row: dropped");
        assert_eq!(names(&t.update(vec![])), ["pc1"]);
        assert_eq!(names(&t.update(vec![])), ["pc1"]);
        assert!(t.update(vec![]).is_empty());
    }

    #[test]
    fn a_saved_list_is_checked_again_before_it_is_used() {
        let mut t = FleetTracker::default();
        t.seed(vec![tgt("pc1", "http://10.66.0.2:4300"), tgt("evil", "http://169.254.169.254:4300"), tgt("x y", "http://10.66.0.3:4300")], &net());
        assert_eq!(names(&t.current), ["pc1"]);
        assert!(t.current[0].fleet);
        assert_eq!(names(&t.update(vec![])), ["pc1"]);
    }

    #[test]
    fn static_targets_win_over_a_fleet_name() {
        let mut t = FleetTracker::default();
        let fixed = vec![tgt("test-machine", "https://frontend"), tgt("cloud", "http://10.128.0.3:4300")];
        let fleet = vec![tgt("cloud", "http://10.66.0.9:4300"), tgt("pc1", "http://10.66.0.2:4300")];
        let all = t.with_static(&fixed, &fleet);
        assert_eq!(all.iter().map(|t| (t.name.as_str(), t.url.as_str())).collect::<Vec<_>>(), vec![
            ("test-machine", "https://frontend"),
            ("cloud", "http://10.128.0.3:4300"),
            ("pc1", "http://10.66.0.2:4300"),
        ]);
        t.with_static(&fixed, &fleet);
        assert_eq!(t.warned.len(), 1);
        assert_eq!(t.with_static(&fixed, &[]), fixed);
    }

    #[test]
    fn the_fleet_token_must_be_its_own() {
        let url = Some("http://10.66.0.1:4400/stats-targets".to_owned());
        assert_eq!(fleet_source(url.clone(), Some("fleet-only".into()), Some("ops")), (url.clone(), Some("fleet-only".into())));
        assert_eq!(fleet_source(url.clone(), None, Some("ops")), (None, None));
        assert_eq!(fleet_source(url, Some("ops".into()), Some("ops")), (None, None));
        assert_eq!(fleet_source(None, Some("t".into()), None), (None, None));
    }

    #[test]
    fn every_error_fault_and_event_names_its_machine() {
        assert_eq!(with_machine(&json!({ "machine": "pc1", "env": "x" }), "prod")["machine"], "pc1");
        assert_eq!(with_machine(&json!({ "machine": "", "env": "pc2" }), "prod")["machine"], "pc2");
        assert_eq!(with_machine(&json!({ "message": "boom" }), "prod")["machine"], "prod");
        let mut out = json!({ "rows": [{ "code": "500" }, { "code": "502", "machine": "pc9" }] });
        tag_machine(&mut out, "pc1");
        assert_eq!(out["machine"], "pc1");
        assert_eq!(out["rows"][0]["machine"], "pc1");
        assert_eq!(out["rows"][1]["machine"], "pc9");
        let mut t = TargetState { name: "pc1".into(), ..Default::default() };
        push_event(&mut t, at(100), "down", "pc1 is down".into());
        t.errors.push(json!({ "id": 1, "env": "hubbox", "machine": "hub", "message": "x" }));
        let v = view(&t);
        assert_eq!(v["events"][0]["machine"], "pc1");
        assert_eq!(v["errors"][0]["machine"], "hub");
    }

    #[test]
    fn debug_never_prints_a_token() {
        let t = Target { name: "pc1".into(), url: "http://10.66.0.2:4300".into(), token: Some("s3cret-token".into()), off: false, fleet: true };
        let shown = format!("{t:?} {:?}", vec![t.clone()]);
        assert!(!shown.contains("s3cret-token") && shown.contains("<set>"), "{shown}");
        assert!(format!("{:?}", tgt("a", "b")).contains("token: None"));
    }

    #[tokio::test]
    async fn the_fleet_file_is_private_and_replaced_whole() {
        use std::os::unix::fs::PermissionsExt;
        let dir = std::env::temp_dir().join(format!("monitor-fleet-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join(FLEET_FILE), "old").unwrap();
        std::fs::set_permissions(dir.join(FLEET_FILE), std::fs::Permissions::from_mode(0o644)).unwrap();
        let t = Target { name: "pc1".into(), url: "http://10.66.0.2:4300".into(), token: Some("tok".into()), off: false, fleet: true };
        save_fleet(&dir, std::slice::from_ref(&t)).await;
        let meta = std::fs::metadata(dir.join(FLEET_FILE)).unwrap();
        assert_eq!(meta.permissions().mode() & 0o777, 0o600);
        let back: Vec<Target> = serde_json::from_slice(&std::fs::read(dir.join(FLEET_FILE)).unwrap()).unwrap();
        assert_eq!(back, vec![t]);
        assert!(!dir.join(format!("{FLEET_FILE}.tmp")).exists());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn metrics_follow_the_target_list() {
        let mut m: HashMap<String, History> = HashMap::new();
        m.insert("pc1".into(), History::default());
        m.insert("gone".into(), History::default());
        keep_metrics(&mut m, &["pc1".to_owned(), "pc2".to_owned()]);
        let mut keys: Vec<&String> = m.keys().collect();
        keys.sort();
        assert_eq!(keys, ["pc1", "pc2"]);
    }

    #[tokio::test]
    async fn fleet_targets_are_polled_without_following_redirects() {
        let base = serve(Router::new().route("/health", get(|| async { (StatusCode::FOUND, [(axum::http::header::LOCATION, "http://169.254.169.254/")], "") }))).await;
        let r = fleet_client().unwrap().get(format!("{base}/health")).send().await.unwrap();
        assert_eq!(r.status(), StatusCode::FOUND);
        let app = gated(Gate::new());
        let fleet = Target { fleet: true, ..tgt("pc1", "http://10.66.0.2:4300") };
        let r = app.client(&fleet).get(format!("{base}/health")).send().await.unwrap();
        assert_eq!(r.status(), StatusCode::FOUND);
    }

    #[test]
    fn a_machine_switched_off_on_purpose_is_off_not_down_and_comes_back_unknown() {
        let mut targets = vec![tgt("pc1", "http://10.66.0.2:4300")];
        let mut store = reconcile(Store::default(), &targets, &[]);
        store.targets[0].status = Status::Down;
        targets[0].off = true;
        mark_off(&mut store.targets, &targets, at(100));
        assert_eq!(store.targets[0].status, Status::Off);
        assert_eq!(store.targets[0].events.back().map(|e| e.kind.as_str()), Some("off"));
        mark_off(&mut store.targets, &targets, at(200));
        assert_eq!(store.targets[0].since, Some(at(100)));
        targets[0].off = false;
        mark_off(&mut store.targets, &targets, at(300));
        assert_eq!(store.targets[0].status, Status::Unknown);
        assert_eq!(serde_json::to_value(Status::Off).unwrap(), json!("off"));
    }

    #[test]
    fn a_fleet_change_keeps_the_history_of_machines_that_stay() {
        let a = vec![tgt("test-machine", "https://frontend"), tgt("pc1", "http://10.66.0.2:4300")];
        let mut store = reconcile(Store::default(), &a, &[]);
        store.targets[1].last_ok = Some(at(5));
        let b = vec![tgt("test-machine", "https://frontend"), tgt("pc2", "http://10.66.0.3:4300"), tgt("pc1", "http://10.66.0.2:4300")];
        let store = reconcile(store, &b, &[]);
        assert_eq!(store.targets.iter().map(|t| t.name.as_str()).collect::<Vec<_>>(), vec!["test-machine", "pc2", "pc1"]);
        assert_eq!(store.targets[2].last_ok, Some(at(5)));
        let store = reconcile(store, &a[..1], &[]);
        assert_eq!(store.targets.len(), 1);
    }

    #[test]
    fn the_icons_are_pngs_the_page_links() {
        for (icon, side) in [(ICON_32, 32u32), (ICON_180, 180)] {
            assert_eq!(&icon[..8], b"\x89PNG\r\n\x1a\n");
            assert_eq!(u32::from_be_bytes(icon[16..20].try_into().unwrap()), side);
            assert_eq!(u32::from_be_bytes(icon[20..24].try_into().unwrap()), side);
        }
        for href in ["href=\"/icon-32.png\"", "href=\"/icon.png\"", "src=\"/icon.png\""] {
            assert!(PAGE.contains(href), "the page has no {href}");
        }
    }

    fn ok(up_secs: u64, build: &str) -> Probe {
        let body = json!({ "ok": true, "up_secs": up_secs, "build": build });
        Probe { ok: true, status: Some(200), latency_ms: 10, body: Some(body), reason: None }
    }
    fn dead() -> Probe {
        Probe { ok: false, status: None, latency_ms: 5000, body: None, reason: Some("no answer in 5s".into()) }
    }
    fn at(secs: i64) -> DateTime<Utc> {
        DateTime::from_timestamp(1_800_000_000 + secs, 0).unwrap()
    }
    fn apply(t: &mut TargetState, p: Probe, now: DateTime<Utc>, down_after: u32) -> Vec<String> {
        let lag = TimeDelta::milliseconds(p.latency_ms as i64);
        apply_answer(t, p, now, lag, down_after, &[])
    }

    #[test]
    fn pairs() {
        assert_eq!(parse_pairs("x", " prod = https://a , dev=https://b/,,"), vec![("prod".to_owned(), "https://a".to_owned()), ("dev".to_owned(), "https://b/".to_owned())]);
        assert!(parse_pairs("x", "nonsense").is_empty());
        assert!(parse_pairs("x", "").is_empty());
    }

    #[test]
    fn up_down_up() {
        let mut t = TargetState { name: "prod".into(), ..Default::default() };
        assert!(apply(&mut t, ok(100, "aaa"), at(0), 3).is_empty());
        assert_eq!(t.status, Status::Up);
        assert_eq!(t.events.back().unwrap().kind, "up");
        assert!(apply(&mut t, dead(), at(15), 3).is_empty());
        assert!(apply(&mut t, dead(), at(30), 3).is_empty());
        assert_eq!((t.status, t.failures), (Status::Up, 2));
        let alerts = apply(&mut t, dead(), at(45), 3);
        assert_eq!(alerts, vec!["prod DOWN: no answer in 5s"]);
        assert_eq!((t.status, t.since), (Status::Down, Some(at(15))));
        let alerts = apply(&mut t, ok(5, "aaa"), at(300), 3);
        assert_eq!(alerts, vec!["prod UP after 4m 45s"]);
        assert_eq!((t.status, t.since, t.failures), (Status::Up, Some(at(300)), 0));
        assert!(t.events.iter().any(|e| e.kind == "restart" && e.text.starts_with("api restarted")));
        let (c, f) = t.hours.iter().fold((0, 0), |(c, f), h| (c + h.checks, f + h.failed));
        assert_eq!((c, f), (5, 3));
        assert_eq!(uptime(&t.hours, 24), Some(40.0));
    }

    #[test]
    fn the_poll_keeps_its_last_ten_newest_first_and_lands_on_the_api_container() {
        let mut t = TargetState::default();
        for i in 0..12 {
            apply(&mut t, if i == 11 { dead() } else { ok(10 + i, "aaa") }, at(i as i64 * 15), 3);
        }
        assert_eq!(t.recent.len(), KEEP_POLLS);
        assert!(!t.recent[0].ok && t.recent[0].error.as_deref() == Some("no answer in 5s"));
        assert!(t.recent[1].ok && t.recent[1].ms == 10 && t.recent[1].at == Some(at(150)));
        let poll = ApiHealth { from: "monitor".into(), path: POLL_PATH.into(), every_secs: 15, runs: t.recent.iter().cloned().collect() };
        let s = Sample { containers: vec![Container { name: "nodentity-api-1".into(), service: Some("api".into()), ..Default::default() }, Container { name: "chat".into(), ..Default::default() }], ..Default::default() };
        let out = with_poll(&s, Some(poll));
        assert_eq!(out.containers[0].api.as_ref().map(|a| a.runs.len()), Some(KEEP_POLLS));
        assert!(out.containers[1].api.is_none());
        assert!(with_poll(&s, None).containers.iter().all(|c| c.api.is_none()));
    }

    #[test]
    fn the_poll_lands_on_the_first_api_instance_by_its_labels() {
        let poll = ApiHealth { from: "monitor".into(), path: POLL_PATH.into(), every_secs: 15, runs: vec![] };
        let api = |name: &str, i: u8| Container { name: name.into(), service: Some(if i == 1 { "api".into() } else { format!("api-{i}") }), role: Some("api".into()), instance: Some(i), ..Default::default() };
        let s = Sample { containers: vec![api("api-pc1-2", 2), api("api-pc1-3", 3), api("api-pc1", 1)], ..Default::default() };
        let out = with_poll(&s, Some(poll.clone()));
        assert!(out.containers[2].api.is_some() && out.containers[0].api.is_none() && out.containers[1].api.is_none());
        let old = Sample { containers: vec![Container { name: "api".into(), ..Default::default() }], ..Default::default() };
        assert!(with_poll(&old, Some(poll)).containers[0].api.is_some(), "a container from before the labels still gets it by name");
    }

    #[test]
    fn roll_progress_comes_from_fleets_rolls_next_to_its_targets() {
        assert_eq!(rolls_url("http://10.66.0.1:4400/stats-targets").as_deref(), Some("http://10.66.0.1:4400/rolls"));
        assert_eq!(rolls_url("http://fleet:4400/stats-targets?x=1").as_deref(), Some("http://fleet:4400/rolls"));
        assert_eq!(rolls_url("not a url"), None);
        let rolls = json!({
            "active": [
                { "machine": "pc1", "service": "chat", "k": 1, "n": 2, "phase": "done", "instance": 1, "updated": 1_000 },
                { "machine": "pc1", "service": "api", "k": 2, "n": 3, "phase": "restarting", "instance": 2, "updated": 1_010 },
                { "machine": "hub", "service": "events", "k": 1, "n": 1, "phase": "restarting", "instance": 1, "updated": 990 }
            ],
            "recent": [
                { "at": 1_010, "machine": "pc1", "service": "api", "i": 2, "k": 2, "n": 3, "phase": "restarting", "build": "a3f8c53" },
                { "at": 1_000, "machine": "pc1", "service": "chat", "i": 1, "k": 1, "n": 2, "phase": "done" }
            ]
        });
        let r = roll_for(&rolls, "pc1").unwrap();
        assert_eq!((r["service"].as_str(), r["k"].as_u64(), r["n"].as_u64(), r["phase"].as_str()), (Some("api"), Some(2), Some(3), Some("restarting")), "the newest active roll of that machine");
        assert_eq!(r["since"], json!(DateTime::<Utc>::from_timestamp(1_010, 0)));
        assert_eq!(roll_for(&rolls, "hub").unwrap()["service"], "events");
        assert!(roll_for(&rolls, "pc2").is_none() && roll_for(&Value::Null, "pc1").is_none());
        let (first, seen) = roll_events(&rolls, None);
        assert!(first.is_empty() && seen == Some(1_010), "the first read only learns where the ring is");
        let (again, seen) = roll_events(&rolls, seen);
        assert!(again.is_empty() && seen == Some(1_010), "nothing is told twice");
        let mut more = rolls.clone();
        more["recent"].as_array_mut().unwrap().insert(0, json!({ "at": 1_020, "machine": "pc1", "service": "api", "i": 2, "k": 2, "n": 3, "phase": "done", "build": "9d01e22" }));
        let (new, seen) = roll_events(&more, seen);
        assert_eq!(seen, Some(1_020));
        assert_eq!(new.len(), 1);
        assert_eq!((new[0].0.as_str(), new[0].2.as_str()), ("pc1", "roll api 2/3 done (instance 2) 9d01e22"));
    }

    #[test]
    fn a_new_build_is_an_event() {
        let mut t = TargetState::default();
        apply(&mut t, ok(10, "aaa"), at(0), 3);
        apply(&mut t, ok(20, "bbb"), at(15), 3);
        let builds: Vec<&str> = t.events.iter().filter(|e| e.kind == "build").map(|e| e.text.as_str()).collect();
        assert_eq!(builds, vec!["api build aaa → bbb"]);
    }

    fn texts<'a>(t: &'a TargetState, kind: &str) -> Vec<&'a str> {
        t.events.iter().filter(|e| e.kind == kind).map(|e| e.text.as_str()).collect()
    }

    fn picks(mut seed: u64) -> impl FnMut() -> usize {
        move || {
            seed = seed.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
            (seed >> 33) as usize % 3
        }
    }

    #[test]
    fn three_instances_behind_one_address_are_not_restarts() {
        let mut t = TargetState { name: "prod".into(), ..Default::default() };
        let mut pick = picks(7);
        for i in 0..5760i64 {
            let up = 1000 + i * 15 - [0, 15, 29][pick()];
            apply(&mut t, if (100..103).contains(&i) { dead() } else { ok(up as u64, "aaa") }, at(i * 15), 3);
        }
        assert_eq!((texts(&t, "restart").len(), texts(&t, "down").len(), t.events.len()), (0, 1, 3), "a day of polls, nothing restarted, one real outage");
    }

    #[test]
    fn one_instance_of_three_that_restarts_is_one_event() {
        for seed in 1..200 {
            let mut t = TargetState::default();
            let mut pick = picks(seed);
            let mut starts = [-3600i64, -3585, -3571];
            for i in 0..400i64 {
                if i == 200 {
                    starts[1] = 2996;
                }
                let up = i * 15 - starts[pick()];
                apply(&mut t, ok(up as u64, "aaa"), at(i * 15), 3);
            }
            let restarts = texts(&t, "restart");
            assert_eq!(restarts.len(), 1, "seed {seed}: {restarts:?}");
            assert!(restarts[0].starts_with("api restarted (had been up 1h ") && t.events.len() == 2, "seed {seed}: {restarts:?}");
        }
    }

    #[test]
    fn a_roll_of_three_is_one_build_event_and_at_most_three_restarts() {
        for seed in 1..200 {
            let mut t = TargetState::default();
            let mut pick = picks(seed);
            let mut run = [(-9000i64, "aaa"), (-8985, "aaa"), (-8971, "aaa")];
            for i in 0..400i64 {
                for (k, first) in [(0, 200i64), (1, 201), (2, 202)] {
                    if i == first {
                        run[k] = (first * 15 - 3, "bbb");
                    }
                }
                let (start, build) = run[pick()];
                apply(&mut t, ok((i * 15 - start) as u64, build), at(i * 15), 3);
            }
            let restarts = texts(&t, "restart");
            assert_eq!(texts(&t, "build"), vec!["api build aaa → bbb"], "seed {seed}");
            assert!((1..=3).contains(&restarts.len()) && restarts.iter().all(|r| r.starts_with("api restarted (had been up 3h ")), "seed {seed}: {restarts:?}");
        }
    }

    #[test]
    fn a_restart_hidden_by_answers_without_an_uptime_is_still_an_event() {
        let mut t = TargetState::default();
        let agent_only = |up: u64| Probe { ok: true, status: Some(200), latency_ms: 10, body: Some(json!({ "ok": true, "agent_up_secs": up, "agent_build": "a1", "api_reason": "502" })), reason: None };
        let both = |up: u64, agent: u64, build: &str| {
            let mut p = agent_only(agent);
            p.body = Some(json!({ "ok": true, "agent_up_secs": agent, "agent_build": "a1", "up_secs": up, "build": build }));
            p
        };
        apply(&mut t, both(500, 9000, "aaa"), at(0), 3);
        apply(&mut t, agent_only(9015), at(15), 3);
        apply(&mut t, both(8, 9030, "bbb"), at(30), 3);
        apply(&mut t, both(23, 9045, "bbb"), at(45), 3);
        assert_eq!((texts(&t, "restart"), texts(&t, "build")), (vec!["api restarted (had been up 8m 20s)"], vec!["api build aaa → bbb"]));
        apply(&mut t, both(38, 4, "bbb"), at(60), 3);
        assert_eq!(texts(&t, "restart").last(), Some(&"agent restarted (had been up 2h 30m)"));
    }

    #[test]
    fn starts_outlive_a_stats_restart_and_an_older_store_still_loads() {
        let mut t = TargetState { name: "prod".into(), ..Default::default() };
        for (i, up) in [(0, 1000), (1, 1000), (2, 1001)] {
            apply(&mut t, ok(up, "aaa"), at(i * 15), 3);
        }
        let saved = serde_json::to_value(&t).unwrap();
        let mut back: TargetState = serde_json::from_value(saved.clone()).unwrap();
        apply(&mut back, ok(1100, "aaa"), at(115), 3);
        assert!(texts(&back, "restart").is_empty());
        apply(&mut back, ok(20, "aaa"), at(130), 3);
        assert_eq!(texts(&back, "restart").len(), 1);
        let mut old = saved;
        for k in ["api_starts", "agent_starts"] {
            assert!(old.as_object_mut().unwrap().remove(k).is_some());
        }
        let mut old: TargetState = serde_json::from_value(old).unwrap();
        for (i, up) in [(0, 1100), (1, 1100), (2, 1101)] {
            apply(&mut old, ok(up, "aaa"), at(115 + i * 15), 3);
        }
        assert!(texts(&old, "restart").is_empty(), "the first answers after the update only teach it who runs");
        apply(&mut old, ok(2, "aaa"), at(300), 3);
        assert_eq!(texts(&old, "restart").len(), 1);
    }

    #[test]
    fn a_clock_that_jumps_is_not_a_restart() {
        for jump in [-7200i64, -40, 40, 7200] {
            let mut t = [TargetState::default()];
            let mut pick = picks(3);
            for i in 0..200i64 {
                let moved = if i >= 100 { jump } else { 0 };
                if i == 100 {
                    clock_moved(&mut t, TimeDelta::seconds(jump));
                }
                let up = if i == 150 { 5 } else { 9000 + i * 15 - [0, 15, 29][pick()] };
                apply(&mut t[0], ok(up as u64, "aaa"), at(i * 15 + moved), 3);
                assert_eq!(texts(&t[0], "restart").len(), (i >= 150) as usize, "jump {jump}, round {i}");
            }
        }
    }

    #[test]
    fn an_outage_stays_on_the_page_and_in_the_file_through_days_of_promotes() {
        let mut t = TargetState { name: "pc1".into(), ..Default::default() };
        let mut start = -9000i64;
        let mut poll = |t: &mut TargetState, now: i64, promotes: i64, up: bool| {
            if promotes > 0 && now % 480 == 15 {
                start = now - 5;
            }
            let mut p = if up { ok((now - start) as u64, &format!("b{promotes}")) } else { dead() };
            if let Some(b) = p.body.as_mut() {
                b["version"] = json!(format!("v{promotes}"));
            }
            apply(t, p, at(now), 3);
        };
        for i in 0..40 {
            poll(&mut t, i * 15, 0, !(10..30).contains(&i));
        }
        let days = 3;
        for i in 40..days * 5760i64 {
            let now = i * 15;
            for (k, off) in [0, 30, 60, 90, 120].into_iter().enumerate() {
                for (phase, off) in [("restarting", off), ("done", off + 15)] {
                    if now % 480 == off {
                        push_event(&mut t, at(now), "roll", format!("roll api {k}/5 {phase} (instance {k}) abc1234"));
                    }
                }
            }
            poll(&mut t, now, now / 480, true);
        }
        let file: TargetState = serde_json::from_value(serde_json::to_value(&t).unwrap()).unwrap();
        assert_eq!((texts(&file, "down"), file.events.len()), (vec!["pc1 DOWN: no answer in 5s"], 200));
        let page = view(&file)["events"].as_array().unwrap().clone();
        let of = |kind: &str| page.iter().filter(|e| e["kind"] == kind).count();
        assert_eq!((page.len(), of("down"), of("up")), (30, 1, 2));
        assert!(page.windows(2).all(|w| w[0]["at"].as_str() >= w[1]["at"].as_str()));
    }

    struct Site {
        app: App,
        store: Store,
        targets: Vec<Target>,
        seen: Option<i64>,
        told: Vec<Roll>,
        rolls: Vec<Value>,
        starts: [(i64, &'static str); 3],
        crashes: Vec<i64>,
    }

    impl Site {
        fn new() -> Site {
            let app = gated(Gate::new());
            let node = Target { name: "pc1".into(), url: "http://127.0.0.1:9".into(), token: None, off: false, fleet: true };
            let targets = vec![app.cfg.targets[0].clone(), node];
            let rolls = vec![json!({ "at": at(-5000).timestamp(), "machine": "pc1", "service": "api", "i": 3, "k": 3, "n": 3, "phase": "done" })];
            let mut site = Site { store: reconcile(Store::default(), &targets, &[]), app, targets, seen: Some(at(-6000).timestamp()), told: vec![], rolls, starts: [(-9000, "a"), (-8980, "a"), (-8960, "a")], crashes: vec![] };
            site.read_rolls();
            site
        }

        fn stats_restarts(&mut self) {
            self.store = serde_json::from_value(serde_json::to_value(&self.store).unwrap()).unwrap();
            self.told = last_rolls(&self.store);
            self.seen = self.told.first().map(|(_, at, _)| at.timestamp());
        }

        fn read_rolls(&mut self) {
            let events = new_rolls(&json!({ "recent": self.rolls }), &mut self.seen, &mut self.told, &self.app.cfg, &self.targets);
            note_rolls(&mut self.store, &self.app.cfg, &self.targets, events);
        }

        fn poll(&mut self, now: i64, reached: usize) {
            for (t, i) in [(0, reached), (1, 0)] {
                let (start, build) = self.starts[i];
                if start > now {
                    continue;
                }
                let steps = api_steps(&self.store, &self.app.cfg, &self.targets[t]);
                apply_answer(&mut self.store.targets[t], ok((now - start) as u64, build), at(now), TimeDelta::milliseconds(10), 3, &steps);
            }
        }

        fn run(&mut self, seed: u64, promotes: &[(i64, &'static str)], crashes: &[(i64, usize)], stats_restarts: &[i64]) {
            let mut pick = picks(seed);
            for now in 0..1500i64 {
                for (start, build) in promotes {
                    for i in 0..3 {
                        let step = start + i as i64 * 20;
                        let phase = [(0, "restarting"), (14, "done")].into_iter().find(|(after, _)| step + after == now);
                        if let Some((_, phase)) = phase {
                            self.rolls.push(json!({ "at": at(now).timestamp(), "machine": "pc1", "service": "api", "i": i + 1, "k": i + 1, "n": 3, "phase": phase }));
                        }
                        if step + 7 == now {
                            self.starts[i] = (now, build);
                        }
                    }
                }
                for (_, i) in crashes.iter().filter(|(t, _)| *t == now) {
                    self.starts[*i].0 = now;
                    self.crashes.push(now);
                }
                if stats_restarts.contains(&now) {
                    self.stats_restarts();
                }
                let busy = promotes.iter().any(|(start, _)| (*start..start + 60).contains(&now));
                if now % 30 == 3 || (busy && now % 5 == 3 && self.seen >= Some(at(now - 25).timestamp())) {
                    self.read_rolls();
                }
                if now % 15 == 0 {
                    self.poll(now, pick());
                }
            }
        }

        fn told(&self, t: usize) -> Vec<(bool, bool)> {
            let events = serde_json::to_value(&self.store.targets[t].events).unwrap();
            let time = |v: &Value| v.as_str().unwrap().parse::<DateTime<Utc>>().unwrap();
            let crashed = |e: &Value| self.crashes.iter().any(|c| time(&e["began"][0]) <= at(*c) && at(*c) <= time(&e["began"][1]));
            events.as_array().unwrap().iter().filter(|e| e["kind"] == "restart").map(|e| (crashed(e), e["unplanned"] == true)).collect()
        }
    }

    #[test]
    fn promotes_close_together_hide_no_crash_and_are_no_crash() {
        let mut heard = [0; 2];
        for seed in 1..4 {
            for apart in [75i64, 113, 290, 330] {
                for builds in [["a", "a"], ["b", "b"], ["a", "b"], ["b", "c"]] {
                    let promotes = [(100, builds[0]), (100 + apart, builds[1])];
                    let end = 100 + apart + 60;
                    for crash in [None, Some(end - 23), Some(end - 4), Some(end + 1), Some(end + 90), Some(end + 270), Some(162), Some(98)] {
                        for stats in [vec![], vec![112, 100 + apart + 26]] {
                            let mut site = Site::new();
                            let crashes: Vec<(i64, usize)> = crash.map(|t| (t, 0)).into_iter().collect();
                            site.run(seed, &promotes, &crashes, &stats);
                            for t in [0, 1] {
                                let told = site.told(t);
                                assert!(told.iter().all(|(crashed, unplanned)| crashed == unplanned), "seed {seed}, {apart} s apart, builds {builds:?}, crash {crash:?}, stats {stats:?}, target {t}: {told:?}");
                                heard[t] += told.iter().filter(|(crashed, _)| *crashed).count();
                                assert!(t == 0 || told.len() >= 2, "{told:?}");
                            }
                        }
                    }
                }
            }
        }
        assert!(heard.iter().all(|n| *n > 200), "{heard:?}");
    }

    #[test]
    fn a_roll_step_of_the_second_already_read_is_told_once() {
        let mut site = Site::new();
        let step = |service: &str| json!({ "at": at(100).timestamp(), "machine": "pc1", "service": service, "i": 1, "k": 1, "n": 3, "phase": "restarting" });
        for (service, lines) in [("chat", 1), ("events", 2), ("api", 3)] {
            site.rolls.push(step(service));
            for _ in 0..3 {
                site.read_rolls();
                site.stats_restarts();
            }
            assert_eq!(texts(&site.store.targets[1], "roll").iter().filter(|text| text.contains(" restarting ")).count(), lines, "{service}");
        }
        site.store.targets[1].events.retain(|e| e.kind != "roll");
        site.read_rolls();
        assert!(texts(&site.store.targets[1], "roll").is_empty(), "a line the list dropped does not come back");
        site.seen = None;
        site.told = vec![];
        site.read_rolls();
        site.read_rolls();
        assert!(texts(&site.store.targets[1], "roll").is_empty(), "the first read only learns");
    }

    #[test]
    fn a_crash_is_told_also_without_roll_steps_of_that_machine() {
        let mut site = Site::new();
        site.run(3, &[], &[(400, 0), (700, 0), (1000, 0)], &[]);
        assert_eq!(site.told(1), vec![(true, true); 3]);
        assert!(site.told(0).iter().all(|told| *told == (true, true)));
    }

    #[test]
    fn a_new_release_is_an_event() {
        let mut t = TargetState::default();
        let (mut a, mut b) = (ok(10, "aaa"), ok(20, "aaa"));
        a.body.as_mut().unwrap()["version"] = json!("v12");
        b.body.as_mut().unwrap()["version"] = json!("v13");
        apply(&mut t, a, at(0), 3);
        apply(&mut t, b, at(15), 3);
        let builds: Vec<&str> = t.events.iter().filter(|e| e.kind == "build").map(|e| e.text.as_str()).collect();
        assert_eq!(builds, vec!["release v12 → v13"]);
    }

    #[test]
    fn errors_merge_newest_first_without_repeats() {
        let mut t = TargetState::default();
        merge_errors(&mut t, vec![json!({ "id": 2 }), json!({ "id": 1 })]);
        merge_errors(&mut t, vec![json!({ "id": 3 }), json!({ "id": 2 })]);
        let ids: Vec<i64> = t.errors.iter().map(|r| r["id"].as_i64().unwrap()).collect();
        assert_eq!(ids, vec![3, 2, 1]);
    }

    #[test]
    fn errors_after_a_wiped_debug_database_are_kept() {
        let row = |id: i64, at: i64| json!({ "id": id, "at": DateTime::from_timestamp(1_797_000_000 + at, 0).unwrap() });
        let ids = |t: &TargetState| t.errors.iter().map(|r| r["id"].as_i64().unwrap()).collect::<Vec<_>>();
        let mut t = TargetState::default();
        merge_errors(&mut t, (901..=1000).map(|id| row(id, id)).collect());
        merge_errors(&mut t, vec![]);
        assert_eq!(ids(&t).len(), KEEP_ERRORS);
        merge_errors(&mut t, vec![row(2, 2002), row(1, 2001)]);
        assert_eq!(ids(&t), [2, 1]);
        merge_errors(&mut t, vec![row(3, 2003), row(2, 2002)]);
        assert_eq!(ids(&t), [3, 2, 1]);
        merge_errors(&mut t, vec![row(2, 2002)]);
        assert_eq!(ids(&t), [3, 2, 1]);
    }

    fn dep(id: i64, release: &str) -> Value {
        json!({ "id": id, "release": release })
    }

    #[test]
    fn the_deploy_log_grows_by_id_and_keeps_the_newest_thousand() {
        let old: Vec<Value> = (1..=1000).rev().map(|i| dep(i, &format!("v{i}"))).collect();
        let next = merge_deploys(&old, vec![dep(1002, "v1002"), dep(1001, "v1001"), dep(1000, "v1000-again"), json!({ "release": "no id" })], false);
        assert_eq!(next.len(), DEPLOYS_KEEP);
        assert_eq!(next.iter().take(3).map(deploy_id).collect::<Vec<_>>(), vec![1002, 1001, 1000]);
        assert_eq!(next[2]["release"], "v1000-again");
        assert_eq!(deploy_id(next.last().unwrap()), 3);
        let full = merge_deploys(&next, vec![dep(5, "v5"), dep(7, "v7")], true);
        assert_eq!(full.iter().map(deploy_id).collect::<Vec<_>>(), vec![7, 5]);
        assert_eq!(merge_deploys(&full, vec![], false), full);
    }

    fn tag(name: &str, sha: &str) -> Value {
        json!({ "ref": format!("refs/tags/{name}"), "object": { "sha": sha, "type": "commit" } })
    }

    fn on_main(sha: &str, subject: &str) -> Value {
        json!({ "sha": sha, "commit": { "message": format!("{subject}\n\nbody"), "committer": { "date": "2026-12-18T15:10:57Z" } } })
    }

    #[test]
    fn versions_are_the_v_tags_on_main_from_the_floor_newest_by_number() {
        let a = "a".repeat(40);
        let b = "B".repeat(40);
        let off = "e".repeat(40);
        let tags = json!([tag("v899", &a), tag("v925", &b), tag("v900", &a), tag("v926", &off), tag("v805", &a), tag("v0", &a), tag("v0806", &a), tag("vx", &a), tag("v807", "short"), json!({ "ref": "refs/heads/v905" })]);
        let commits = json!([on_main(&b, "slots: x (#957)"), on_main(&a, "older")]);
        let v = versions_of(&tags, &commits);
        assert_eq!(v.iter().map(|x| x["release"].as_str().unwrap()).collect::<Vec<_>>(), vec!["v925", "v900", "v899"], "a tag off main and one below the floor never list");
        assert_eq!((v[0]["commit"].as_str().unwrap(), v[0]["subject"].as_str().unwrap(), v[0]["pr"].as_u64(), v[0]["deployed_at"].as_str().unwrap()), ("b".repeat(40).as_str(), "slots: x (#957)", Some(957), "2026-12-18T15:10:57Z"));
        assert!(versions_of(&tags, &Value::Null).is_empty());
        let many: Vec<Value> = (1..=VERSIONS_KEEP as u64 + 5).map(|n| tag(&format!("v{}", n + 805), &a)).collect();
        let kept = versions_of(&json!(many), &commits);
        assert_eq!((kept.len(), kept[0]["release"].as_str().unwrap()), (VERSIONS_KEEP, format!("v{}", VERSIONS_KEEP + 810).as_str()));
    }

    #[test]
    fn beta_follows_main_unless_the_switch_says_off() {
        for on in [None, Some(""), Some("on"), Some("TRUE"), Some("1"), Some(" yes ")] {
            assert!(follow_switch(on), "{on:?}");
        }
        for off in [Some("off"), Some("false"), Some("0"), Some("no"), Some("maybe")] {
            assert!(!follow_switch(off), "{off:?}");
        }
        assert_eq!(images_owner("https://api.github.com/repos/ZeroNerodaHero/slop-board-architecture").as_deref(), Some("zeronerodahero"));
        assert_eq!(images_owner("http://127.0.0.1:9/repos/o/r"), None);
    }

    #[tokio::test]
    async fn beta_waits_for_every_image_then_deploys_the_newest_tag() {
        let gh = serve(
            Router::new()
                .route("/repos/o/r/git/matching-refs/tags/v", get(|| async { Json(json!([{ "ref": "refs/tags/v900", "object": { "sha": "a".repeat(40) } }, { "ref": "refs/tags/v901", "object": { "sha": "b".repeat(40) } }])) }))
                .route("/repos/o/r/commits", get(|| async { Json(json!([{ "sha": "a".repeat(40), "commit": { "message": "x (#1)", "committer": { "date": "2026-12-18T15:00:00Z" } } }, { "sha": "b".repeat(40), "commit": { "message": "y (#2)", "committer": { "date": "2026-12-18T16:00:00Z" } } }])) }))
                .route("/repos/o/r/compare/{spec}", get(|| async { Json(json!({ "status": "ahead", "files": [file("api/src/main.rs", "modified")] })) }))
                .route("/api/health", get(|| async { Json(json!({ "ok": true, "build_version": "v900" })) })),
        )
        .await;
        let pushed = Arc::new(std::sync::Mutex::new(vec!["nodentity-api".to_owned()]));
        let asked = Arc::new(std::sync::Mutex::new(Vec::<String>::new()));
        let registry = serve(
            Router::new()
                .route("/token", get(|| async { Json(json!({ "token": "anon" })) }))
                .route("/v2/{owner}/{image}/manifests/{tag}", get({
                    let pushed = pushed.clone();
                    let asked = asked.clone();
                    move |axum::extract::Path((owner, image, tag)): axum::extract::Path<(String, String, String)>| {
                        let pushed = pushed.clone();
                        let asked = asked.clone();
                        async move {
                            asked.lock().unwrap().push(format!("{owner}/{image}:{tag}"));
                            if tag == "v901" && pushed.lock().unwrap().contains(&image) { StatusCode::OK } else { StatusCode::NOT_FOUND }
                        }
                    }
                })),
        )
        .await;
        let runs = Arc::new(std::sync::Mutex::new(Vec::<Value>::new()));
        let runner = serve(Router::new().route("/", post({
            let runs = runs.clone();
            move |Json(body): Json<Value>| {
                let runs = runs.clone();
                async move {
                    runs.lock().unwrap().push(body);
                    Json(json!({ "ok": true }))
                }
            }
        })))
        .await;
        let dir = std::env::temp_dir().join(format!("monitor-follow-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let mut app = gated(Gate::new());
        {
            let cfg = Arc::get_mut(&mut app.cfg).unwrap();
            cfg.versions_from = Some(format!("{gh}/repos/o/r"));
            cfg.registry = registry.clone();
            cfg.follow = true;
            cfg.live.live_url = gh.clone();
        }
        app.slots = crate::slot_ctl::ctl(dir.clone(), DEPLOY_TOKEN.into(), runner, "runner-token-0123456789abcdef0123".into(), None, quick(false));
        app.slots.set_follow(true);
        assert!(app.versions.lock().await.at.is_none());
        follow_tick(&app, "o").await;
        assert!(runs.lock().unwrap().is_empty(), "pages is not pushed yet, so nothing is deployed");
        assert!(app.slots.follow_status()["status"].as_str().unwrap().starts_with("waiting for images v901"), "the first check loads the tags itself");
        assert_eq!(app.slots.follow_status()["waiting_for_images"].as_str(), Some("v901"));
        assert!(asked.lock().unwrap().iter().all(|a| a.starts_with("o/") && (a.ends_with(":v901") || a == "o/nodentity-api:v902")), "{:?}", asked.lock().unwrap());
        pushed.lock().unwrap().push("nodentity-pages".into());
        follow_tick(&app, "o").await;
        let sent = runs.lock().unwrap().clone();
        assert_eq!(sent.len(), 1);
        assert_eq!((sent[0]["slot"].as_str(), sent[0]["version"].as_str()), (Some("beta"), Some("v901")));
        assert_eq!(app.slots.follow_status()["waiting_for_images"].as_str(), Some(""));
        let base = serve(router(app.clone())).await;
        let health: Value = reqwest::get(format!("{base}/health")).await.unwrap().json().await.unwrap();
        assert_eq!((health["beta_follows_main"]["on"].as_bool(), health["beta_follows_main"]["version"].as_str(), health["beta_follows_main"]["status"].as_str()), (Some(true), Some("v901"), Some("deployed v901")));
        assert_eq!((health["beta_follows_main"]["last"]["action"].as_str(), health["beta_follows_main"]["last"]["version"].as_str()), (Some("ok"), Some("v901")));
        for gone in ["deploy", "error", "waiting_for_images"] {
            assert!(health["beta_follows_main"].get(gone).is_none(), "{gone} is for signed in callers");
        }
        assert!(health.get("up_secs").is_none() && health.get("targets").is_none());
        let full: Value = reqwest::Client::new().get(format!("{base}/health")).bearer_auth(DEPLOY_TOKEN).send().await.unwrap().json().await.unwrap();
        assert_eq!(full["beta_follows_main"]["deploy"]["status"].as_str(), Some("ok"));
        assert!(full["up_secs"].is_u64());
        follow_tick(&app, "o").await;
        assert_eq!(runs.lock().unwrap().len(), 1);
        assert_eq!(app.slots.follow_status()["status"].as_str(), Some("current v901"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn a_check_with_nothing_to_do_still_records_its_status() {
        let gh = serve(
            Router::new()
                .route("/repos/o/r/git/matching-refs/tags/v", get(|| async { Json(json!([{ "ref": "refs/tags/v848", "object": { "sha": "c".repeat(40) } }])) }))
                .route("/repos/o/r/commits", get(|| async { Json(json!([{ "sha": "c".repeat(40), "commit": { "message": "z (#3)", "committer": { "date": "2026-12-18T23:00:00Z" } } }])) })),
        )
        .await;
        let hits = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let elsewhere = serve(Router::new().fallback({
            let hits = hits.clone();
            move || {
                let hits = hits.clone();
                async move {
                    hits.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                    StatusCode::OK
                }
            }
        }))
        .await;
        let asked = Arc::new(std::sync::Mutex::new(Vec::<String>::new()));
        let registry = serve(Router::new().fallback({
            let asked = asked.clone();
            move |uri: axum::http::Uri| {
                let asked = asked.clone();
                async move {
                    asked.lock().unwrap().push(uri.path().to_owned());
                    StatusCode::NOT_FOUND
                }
            }
        }))
        .await;
        let dir = std::env::temp_dir().join(format!("monitor-follow-noop-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("slot-state.json"), json!({ "current": { "beta": { "version": "v848", "by": "token", "at": "2026-12-18T23:20:00+00:00" } } }).to_string()).unwrap();
        let mut app = gated(Gate::new());
        {
            let cfg = Arc::get_mut(&mut app.cfg).unwrap();
            cfg.versions_from = Some(format!("{gh}/repos/o/r"));
            cfg.registry = registry.clone();
            cfg.follow = true;
        }
        app.slots = crate::slot_ctl::ctl(dir.clone(), String::new(), elsewhere, "runner-token-0123456789abcdef0123".into(), None, quick(false));
        app.slots.set_follow(true);
        assert_eq!(app.slots.follow_status()["status"].as_str(), Some(""));
        follow_tick(&app, "o").await;
        let s = app.slots.follow_status();
        assert_eq!((s["status"].as_str(), s["version"].as_str(), s["on"].as_bool()), (Some("current v848"), Some("v848"), Some(true)));
        let first = s["at"].as_str().unwrap().to_owned();
        assert!(chrono::DateTime::parse_from_rfc3339(&first).is_ok(), "at is {first}");
        assert_eq!(hits.load(std::sync::atomic::Ordering::SeqCst), 0, "nothing to do never asks the runner");
        assert_eq!(asked.lock().unwrap().clone(), vec!["/token".to_owned()], "only the next tag's image is looked for");
        tokio::time::sleep(Duration::from_millis(5)).await;
        follow_tick(&app, "o").await;
        assert_ne!(app.slots.follow_status()["at"].as_str(), Some(first.as_str()), "every check stamps its time");
        let _ = std::fs::remove_dir_all(&dir);
    }

    fn ls_refs(tags: Arc<std::sync::Mutex<Vec<u64>>>, calls: Arc<std::sync::atomic::AtomicUsize>) -> axum::routing::MethodRouter {
        post(move |body: String| {
            let tags = tags.clone();
            let calls = calls.clone();
            async move {
                calls.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                let out: String = tags.lock().unwrap().iter().map(|n| format!("refs/tags/v{n}")).filter(|r| body.contains(&format!("ref-prefix {r}\n"))).map(|r| crate::monitor_git::pkt_line(&format!("{:040x} {r}", 1))).collect();
                format!("{out}0000")
            }
        })
    }

    const DEPLOY_TOKEN: &str = "deploy-token-0123456789abcdef";

    #[tokio::test]
    async fn a_new_tag_is_picked_up_at_the_next_check_or_at_once_on_a_nudge() {
        assert!(FOLLOW_EVERY <= Duration::from_secs(10));
        let tags = Arc::new(std::sync::Mutex::new(vec![900u64]));
        let tag_calls = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let git_calls = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let gh = serve(
            Router::new()
                .route("/repos/o/r/git/matching-refs/tags/v", get({
                    let tags = tags.clone();
                    let tag_calls = tag_calls.clone();
                    move || {
                        let tags = tags.clone();
                        let tag_calls = tag_calls.clone();
                        async move {
                            tag_calls.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                            let list: Vec<Value> = tags.lock().unwrap().iter().map(|n| json!({ "ref": format!("refs/tags/v{n}"), "object": { "sha": format!("{:040x}", n) } })).collect();
                            Json(json!(list))
                        }
                    }
                }))
                .route("/repos/o/r/commits", get(|| async { Json(json!((900u64..=903).map(|n| json!({ "sha": format!("{:040x}", n), "commit": { "message": format!("v{n} (#{n})"), "committer": { "date": "2026-12-18T15:00:00Z" } } })).collect::<Vec<_>>())) }))
                .route("/repos/o/r/compare/{spec}", get(|| async { Json(json!({ "status": "ahead", "files": [file("api/src/main.rs", "modified")] })) }))
                .route("/api/health", get(|| async { Json(json!({ "ok": true, "build_version": "v900" })) }))
                .route("/o/r.git/git-upload-pack", ls_refs(tags.clone(), git_calls.clone()))
                .route("/token", get(|| async { Json(json!({ "token": "anon" })) }))
                .route("/v2/{owner}/{image}/manifests/{tag}", get({
                    let tags = tags.clone();
                    move |axum::extract::Path((_, _, tag)): axum::extract::Path<(String, String, String)>| {
                        let tags = tags.clone();
                        async move {
                            let pushed = tags.lock().unwrap().iter().any(|n| format!("v{n}") == tag) || tag == "v902" || tag == "v903";
                            if pushed { StatusCode::OK } else { StatusCode::NOT_FOUND }
                        }
                    }
                })),
        )
        .await;
        let runs = Arc::new(std::sync::Mutex::new(Vec::<Value>::new()));
        let runner = serve(Router::new().route("/", post({
            let runs = runs.clone();
            move |Json(body): Json<Value>| {
                let runs = runs.clone();
                async move {
                    runs.lock().unwrap().push(body);
                    Json(json!({ "ok": true }))
                }
            }
        })))
        .await;
        let dir = std::env::temp_dir().join(format!("monitor-follow-pickup-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("slot-state.json"), json!({ "current": { "beta": { "version": "v900", "by": "auto", "at": "2026-12-18T14:00:00+00:00" } } }).to_string()).unwrap();
        let mut app = gated(Gate::new());
        {
            let cfg = Arc::get_mut(&mut app.cfg).unwrap();
            cfg.versions_from = Some(format!("{gh}/repos/o/r"));
            cfg.registry = gh.clone();
            cfg.follow = true;
            cfg.live.live_url = gh.clone();
        }
        app.slots = crate::slot_ctl::ctl(dir.clone(), String::new(), runner, "runner-token-0123456789abcdef0123".into(), None, quick(false));
        app.slots.set_follow(true);
        let calls = || tag_calls.load(std::sync::atomic::Ordering::SeqCst);
        follow_tick(&app, "o").await;
        follow_tick(&app, "o").await;
        assert_eq!(app.slots.follow_status()["status"].as_str(), Some("current v900"));
        assert_eq!(calls(), 1, "no new image, no new tag list");
        tags.lock().unwrap().push(901);
        follow_tick(&app, "o").await;
        assert_eq!(calls(), 2, "images for v901 bring the tag list now, not in 10 minutes");
        let sent = runs.lock().unwrap().clone();
        assert_eq!(sent.len(), 1, "{:?}", app.slots.follow_status());
        assert_eq!((sent[0]["slot"].as_str(), sent[0]["version"].as_str()), (Some("beta"), Some("v901")));
        assert_eq!(app.slots.follow_status()["status"].as_str(), Some("deployed v901"));
        let git_before = git_calls.load(std::sync::atomic::Ordering::SeqCst);
        for _ in 0..10 {
            follow_tick(&app, "o").await;
        }
        assert_eq!(calls(), 2, "images whose tag is not pushed yet never ask the github api");
        assert_eq!(git_calls.load(std::sync::atomic::Ordering::SeqCst), git_before + 10, "each check asks git for the tag alone");
        assert_eq!(runs.lock().unwrap().len(), 1);
        tags.lock().unwrap().push(902);
        follow_tick(&app, "o").await;
        assert_eq!(calls(), 3, "the tag brings the tag list at the next check");
        let sent = runs.lock().unwrap().clone();
        assert_eq!(sent.last().and_then(|r| r["version"].as_str()), Some("v902"));
        assert!(tokio::time::timeout(Duration::from_millis(100), app.wake.live.notified()).await.is_ok(), "a beta deploy starts the live check at once");
        let looping = tokio::spawn(follow_loop(app.clone(), "o".into()));
        let polled = git_calls.load(std::sync::atomic::Ordering::SeqCst);
        while git_calls.load(std::sync::atomic::Ordering::SeqCst) == polled {
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
        tags.lock().unwrap().push(903);
        let base = serve(router(app.clone())).await;
        let nudge = |q: &'static str| {
            let url = format!("{base}/hooks/new-build{q}");
            async move { reqwest::Client::new().post(url).json(&json!({ "tag": "v999", "version": "v999" })).send().await.unwrap().status().as_u16() }
        };
        assert_eq!(nudge("?tag=v999&version=v999").await, 202);
        assert_eq!(nudge("").await, 429, "one wake per 10s");
        let waited = Instant::now();
        while runs.lock().unwrap().len() < 3 && waited.elapsed() < Duration::from_secs(3) {
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        assert!(waited.elapsed() < FOLLOW_EVERY / 2, "the nudge, not the poll, ran the check");
        let sent = runs.lock().unwrap().clone();
        assert_eq!(sent.iter().filter_map(|r| r["version"].as_str()).collect::<Vec<_>>(), vec!["v901", "v902", "v903"], "a nudge names no tag, the monitor reads its own");
        looping.abort();
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn a_new_tag_waits_for_all_release_images_before_reloading_tags() {
        let tags = Arc::new(std::sync::Mutex::new(vec![900u64]));
        let pushed = Arc::new(std::sync::Mutex::new(Vec::<String>::new()));
        let tag_calls = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let gh = serve(
            Router::new()
                .route("/repos/o/r/git/matching-refs/tags/v", get({
                    let tags = tags.clone();
                    let tag_calls = tag_calls.clone();
                    move || {
                        let tags = tags.clone();
                        let tag_calls = tag_calls.clone();
                        async move {
                            tag_calls.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                            let list: Vec<Value> = tags.lock().unwrap().iter().map(|n| json!({ "ref": format!("refs/tags/v{n}"), "object": { "sha": format!("{:040x}", n) } })).collect();
                            Json(json!(list))
                        }
                    }
                }))
                .route("/repos/o/r/commits", get(|| async { Json(json!((900u64..=901).map(|n| json!({ "sha": format!("{:040x}", n), "commit": { "message": format!("v{n} (#{n})"), "committer": { "date": "2026-12-18T15:00:00Z" } } })).collect::<Vec<_>>())) }))
                .route("/repos/o/r/compare/{spec}", get(|| async { Json(json!({ "status": "ahead", "files": [file("api/src/main.rs", "modified")] })) }))
                .route("/api/health", get(|| async { Json(json!({ "ok": true, "build_version": "v900" })) }))
                .route("/o/r.git/git-upload-pack", ls_refs(tags.clone(), Arc::default()))
                .route("/token", get(|| async { Json(json!({ "token": "anon" })) }))
                .route("/v2/{owner}/{image}/manifests/{tag}", get({
                    let pushed = pushed.clone();
                    move |axum::extract::Path((_, image, tag)): axum::extract::Path<(String, String, String)>| {
                        let pushed = pushed.clone();
                        async move {
                            let ok = tag == "v900" || (tag == "v901" && pushed.lock().unwrap().iter().any(|i| i == &image));
                            if ok { StatusCode::OK } else { StatusCode::NOT_FOUND }
                        }
                    }
                })),
        )
        .await;
        let runs = Arc::new(std::sync::Mutex::new(Vec::<Value>::new()));
        let runner = serve(Router::new().route("/", post({
            let runs = runs.clone();
            move |Json(body): Json<Value>| {
                let runs = runs.clone();
                async move {
                    runs.lock().unwrap().push(body);
                    Json(json!({ "ok": true }))
                }
            }
        })))
        .await;
        let dir = std::env::temp_dir().join(format!("monitor-follow-all-images-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("slot-state.json"), json!({ "current": { "beta": { "version": "v900", "by": "auto", "at": "2026-12-18T14:00:00+00:00" } } }).to_string()).unwrap();
        let mut app = gated(Gate::new());
        {
            let cfg = Arc::get_mut(&mut app.cfg).unwrap();
            cfg.versions_from = Some(format!("{gh}/repos/o/r"));
            cfg.registry = gh.clone();
            cfg.follow = true;
            cfg.live.live_url = gh.clone();
        }
        app.slots = crate::slot_ctl::ctl(dir.clone(), String::new(), runner, "runner-token-0123456789abcdef0123".into(), None, quick(false));
        app.slots.set_follow(true);
        let calls = || tag_calls.load(std::sync::atomic::Ordering::SeqCst);
        follow_tick(&app, "o").await;
        assert_eq!(calls(), 1);
        pushed.lock().unwrap().push("nodentity-api".into());
        for _ in 0..NEXT_TAG_TRIES + 2 {
            follow_tick(&app, "o").await;
        }
        assert_eq!(calls(), 1, "api alone does not reload tags or spend next_tries");
        pushed.lock().unwrap().extend(["nodentity-pages".into(), "nodentity-voice".into()]);
        follow_tick(&app, "o").await;
        assert_eq!(calls(), 1, "missing slots runner image still does not reload tags");
        pushed.lock().unwrap().push("nodentity-slots-runner".into());
        tags.lock().unwrap().push(901);
        follow_tick(&app, "o").await;
        assert_eq!(calls(), 2, "all four images present reloads the tag list");
        assert_eq!(app.slots.follow_status()["status"].as_str(), Some("deployed v901"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    async fn follow_env(name: &str, files: Vec<Value>, sql: &'static str) -> (App, Arc<std::sync::Mutex<Vec<Value>>>, PathBuf) {
        let gh = serve(
            Router::new()
                .route("/repos/o/r/git/matching-refs/tags/v", get(|| async { Json(json!([{ "ref": "refs/tags/v883", "object": { "sha": "d".repeat(40) } }])) }))
                .route("/repos/o/r/commits", get(|| async { Json(json!([{ "sha": "d".repeat(40), "commit": { "message": "boards: categories (#9)", "committer": { "date": "2026-12-18T15:00:00Z" } } }])) }))
                .route("/repos/o/r/compare/{spec}", get(move |axum::extract::Path(spec): axum::extract::Path<String>| {
                    let files = files.clone();
                    async move {
                        assert_eq!(spec, "v882...v883");
                        Json(json!({ "status": "ahead", "files": files }))
                    }
                }))
                .route("/repos/o/r/contents/{*path}", get(move || async move { sql }))
                .route("/token", get(|| async { Json(json!({ "token": "anon" })) }))
                .route("/v2/{owner}/{image}/manifests/{tag}", get(|| async { StatusCode::OK }))
                .route("/live/api/health", get(|| async { Json(json!({ "ok": true, "build_version": "v882" })) })),
        )
        .await;
        let runs = Arc::new(std::sync::Mutex::new(Vec::<Value>::new()));
        let runner = serve(Router::new().route("/", post({
            let runs = runs.clone();
            move |Json(body): Json<Value>| {
                let runs = runs.clone();
                async move {
                    runs.lock().unwrap().push(body);
                    Json(json!({ "ok": true }))
                }
            }
        })))
        .await;
        let dir = std::env::temp_dir().join(format!("monitor-follow-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("slot-state.json"), json!({ "current": { "beta": { "version": "v882", "by": "auto", "at": "2026-12-18T14:00:00+00:00" } } }).to_string()).unwrap();
        let mut app = gated(Gate::new());
        {
            let cfg = Arc::get_mut(&mut app.cfg).unwrap();
            cfg.versions_from = Some(format!("{gh}/repos/o/r"));
            cfg.registry = gh.clone();
            cfg.follow = true;
            cfg.live.live_url = format!("{gh}/live");
        }
        app.slots = crate::slot_ctl::ctl(dir.clone(), String::new(), runner, "runner-token-0123456789abcdef0123".into(), None, quick(false));
        app.slots.set_follow(true);
        (app, runs, dir)
    }

    async fn stats_env(name: &str, files: Vec<Value>) -> (App, Arc<std::sync::Mutex<Vec<Value>>>, PathBuf) {
        let gh = serve(
            Router::new()
                .route("/repos/o/r/git/matching-refs/tags/v", get(|| async { Json(json!([{ "ref": "refs/tags/v901", "object": { "sha": "d".repeat(40) } }])) }))
                .route("/repos/o/r/commits", get(|| async { Json(json!([{ "sha": "d".repeat(40), "commit": { "message": "stats: x (#9)", "committer": { "date": "2026-12-18T15:00:00Z" } } }])) }))
                .route("/repos/o/r/compare/{spec}", get(move |axum::extract::Path(spec): axum::extract::Path<String>| {
                    let files = files.clone();
                    async move {
                        assert_eq!(spec, "v900...v901");
                        Json(json!({ "status": "ahead", "files": files }))
                    }
                })),
        )
        .await;
        let asked = Arc::new(std::sync::Mutex::new(Vec::<Value>::new()));
        let runner = serve(Router::new().route("/stats", post({
            let asked = asked.clone();
            move |Json(body): Json<Value>| {
                let asked = asked.clone();
                async move {
                    asked.lock().unwrap().push(body);
                    (StatusCode::ACCEPTED, Json(json!({ "ok": true, "status": "started" })))
                }
            }
        }).get(|| async { Json(json!({ "version": "v901", "from": "v900", "status": "started" })) })))
        .await;
        let dir = std::env::temp_dir().join(format!("monitor-stats-{name}-{}", crate::github_gate::random_hex()));
        std::fs::create_dir_all(&dir).unwrap();
        let mut app = gated(Gate::new());
        {
            let cfg = Arc::get_mut(&mut app.cfg).unwrap();
            cfg.versions_from = Some(format!("{gh}/repos/o/r"));
            cfg.build = "3a5b3db".into();
            cfg.version = "v900".into();
            cfg.stats_follow = true;
        }
        app.slots = crate::slot_ctl::ctl(dir.clone(), String::new(), runner, "runner-token-0123456789abcdef0123".into(), None, quick(false));
        app.slots.set_stats_on(true);
        (app, asked, dir)
    }

    #[tokio::test]
    async fn a_new_tag_that_changes_the_monitor_asks_the_runner_to_swap_it() {
        let (app, asked, dir) = stats_env("monitor", vec![file("api/src/monitor.html", "modified"), file("api/src/agent.rs", "modified")]).await;
        stats_tick(&app).await;
        let sent = asked.lock().unwrap().clone();
        assert_eq!(sent.len(), 1, "{}", app.slots.stats_status());
        assert_eq!((sent[0]["version"].as_str(), sent[0]["from"].as_str()), (Some("v901"), Some("v900")));
        let health: Value = reqwest::get(format!("{}/health", serve(router(app.clone())).await)).await.unwrap().json().await.unwrap();
        let s = &health["stats_follows_main"];
        assert_eq!((s["on"].as_bool(), s["version"].as_str(), s["status"].as_str()), (Some(true), Some("v901"), Some("swapping to v901 from v900, agents need a hand deploy")));
        assert_eq!((s["last"]["action"].as_str(), s["last"]["version"].as_str(), s["last"]["from"].as_str()), (Some("started"), Some("v901"), Some("v900")));
        assert!(health["sign_ins"]["github"].is_string());
        stats_tick(&app).await;
        assert_eq!(asked.lock().unwrap().len(), 1, "a swap in flight is not asked for again");
        assert_eq!(app.slots.stats_status()["status"].as_str(), Some("swapping to v901 from v900"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn a_new_tag_without_a_monitor_change_leaves_stats_alone() {
        let (app, asked, dir) = stats_env("site", vec![file("frontend/src/main.tsx", "modified"), file("api/src/chat.rs", "modified")]).await;
        stats_tick(&app).await;
        stats_tick(&app).await;
        assert!(asked.lock().unwrap().is_empty());
        assert_eq!(app.slots.stats_status()["status"].as_str(), Some("current v900, v901 has no stats change"));
        assert_eq!(app.slots.stats_run(), crate::stats_follow::Run::default());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn a_deploy_in_flight_or_a_compose_change_holds_the_swap() {
        let (app, asked, dir) = stats_env("busy", vec![file("api/src/monitor.rs", "modified")]).await;
        let held = app.slots.hold_runs_for_test().await;
        stats_tick(&app).await;
        assert_eq!(app.slots.stats_status()["status"].as_str(), Some("v901 waits for a deploy in flight"));
        drop(held);
        app.slots.put_on_for_test("beta", "v900");
        app.slots.set_follow(true);
        stats_tick(&app).await;
        assert_eq!(app.slots.stats_status()["status"].as_str(), Some("v901 waits for beta follows main"));
        assert!(asked.lock().unwrap().is_empty());
        let _ = std::fs::remove_dir_all(&dir);
        let (app, asked, dir) = stats_env("compose", vec![file("api/src/monitor.rs", "modified"), file("monitor/docker-compose.yml", "modified")]).await;
        stats_tick(&app).await;
        assert!(asked.lock().unwrap().is_empty());
        assert_eq!(app.slots.stats_status()["status"].as_str(), Some("held v901 (monitor compose changed), needs a hand deploy"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn a_swap_held_by_a_bad_github_setting_says_which_and_is_not_asked_again() {
        let (app, asked, dir) = stats_env("settings", vec![file("api/src/monitor.rs", "modified")]).await;
        app.slots.write_stats_run(crate::stats_follow::Run::new("v901", "v900", "held", "STATS_GITHUB_ALLOWED_IDS is not a comma list of numbers"));
        stats_tick(&app).await;
        assert!(asked.lock().unwrap().is_empty());
        assert_eq!(app.slots.stats_status()["status"].as_str(), Some("held v901 (STATS_GITHUB_ALLOWED_IDS is not a comma list of numbers), needs a hand deploy"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    const STATS_PULL_REFUSED: &str = "Error response from daemon: toomanyrequests: slow down\ncould not pull ghcr.io/o/nodentity-api:v901";

    async fn stats_runner(name: &str, said: &str, code: i32) -> (PathBuf, String) {
        let root = std::env::temp_dir().join(format!("monitor-stats-{name}-root-{}", crate::github_gate::random_hex()));
        std::fs::create_dir_all(root.join("scripts")).unwrap();
        let script = root.join("scripts").join("stats-follow.sh");
        crate::script_run::write_script(&script, &format!("#!/bin/sh\necho \"$1\" >> ran\n[ $1 = rollback ] && exit 0\n/bin/cat >&2 <<'SAID'\n{said}\nSAID\nexit {code}\n"));
        let health = serve(Router::new().route("/health", get(|| async { Json(json!({ "ok": true, "version": "v900" })) }))).await;
        let runner = crate::slot_ctl::stats_router_within("runner-token-0123456789abcdef0123".into(), root.clone(), format!("{health}/health"), Duration::from_millis(300), Duration::from_secs(20));
        (root, serve(runner).await)
    }

    fn stats_again(app: &App, dir: &Path, runner: &str) -> App {
        let mut app = app.clone();
        app.slots = crate::slot_ctl::ctl(dir.to_owned(), String::new(), runner.into(), "runner-token-0123456789abcdef0123".into(), None, quick(false));
        app.slots.set_stats_on(true);
        app
    }

    async fn stats_ends(app: &App) {
        stats_tick(app).await;
        for _ in 0..400 {
            if app.slots.runner_stats().await.is_some_and(|r| r.status != "started") {
                return stats_tick(app).await;
            }
            tokio::time::sleep(Duration::from_millis(25)).await;
        }
        panic!("the swap never ended");
    }

    fn stats_older(dir: &Path, secs: i64) {
        let path = dir.join("slot-state.json");
        let mut state: Value = serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
        for key in ["at", "since"] {
            if let Some(at) = state["stats"][key].as_str().and_then(|at| DateTime::parse_from_rfc3339(at).ok()) {
                state["stats"][key] = json!((at - TimeDelta::seconds(secs)).to_rfc3339());
            }
        }
        std::fs::write(path, state.to_string()).unwrap();
    }

    fn swaps(root: &Path) -> usize {
        std::fs::read_to_string(root.join("ran")).unwrap_or_default().lines().filter(|l| *l == "swap").count()
    }

    fn stats_alerts(app: &App) -> bool {
        let status = app.slots.stats_status();
        status["failed"] == true && !status["last"]["retry_at"].is_string()
    }

    #[tokio::test]
    async fn a_refused_image_pull_of_stats_is_tried_again_soon_and_then_waits_for_a_newer_tag() {
        let (app, _, dir) = stats_env("pull", vec![file("api/src/monitor.rs", "modified")]).await;
        let (root, runner) = stats_runner("pull", STATS_PULL_REFUSED, 3).await;
        let app = || stats_again(&app, &dir, &runner);
        stats_ends(&app()).await;
        assert_eq!(swaps(&root), 1);
        for (n, secs) in [60, 120, 300, 600].into_iter().enumerate() {
            stats_older(&dir, secs - 20);
            stats_tick(&app()).await;
            assert_eq!(swaps(&root), n + 1, "try {} waits {secs} seconds", n + 2);
            stats_older(&dir, 20);
            stats_ends(&app()).await;
            assert_eq!(swaps(&root), n + 2, "try {} comes after {secs} seconds", n + 2);
            assert_eq!(stats_alerts(&app()), n == 3, "only the last near try makes the alert");
            assert_eq!(app().slots.stats_status()["status"].as_str(), Some("failed v901 (stopped before the switch, nothing changed)"), "the page says what it said before");
        }
        stats_older(&dir, 7 * 3600);
        stats_tick(&app()).await;
        assert_eq!(swaps(&root), 5, "then only a newer tag goes");
        assert!(stats_alerts(&app()));
        let _ = std::fs::remove_dir_all(&dir);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[tokio::test]
    async fn any_other_end_of_a_stats_swap_still_waits_for_a_newer_tag() {
        for (name, said, code) in [
            ("backup", "backup failed", 3),
            ("dry", "could not pull ghcr.io/o/nodentity-api:v901\ndry run failed", 3),
            ("version", "could not pull ghcr.io/o/nodentity-api:v9012", 3),
            ("image", "could not pull ghcr.io/o/nodentity-pages:v901", 3),
            ("switch", STATS_PULL_REFUSED, 1),
            ("setting", STATS_PULL_REFUSED, 4),
        ] {
            let (app, _, dir) = stats_env(name, vec![file("api/src/monitor.rs", "modified")]).await;
            let (root, runner) = stats_runner(name, said, code).await;
            let app = stats_again(&app, &dir, &runner);
            stats_ends(&app).await;
            assert!(!app.slots.stats_status()["last"]["retry_at"].is_string(), "{name}");
            for secs in [60, 3600] {
                stats_older(&dir, secs);
                stats_tick(&app).await;
            }
            assert_eq!(swaps(&root), 1, "{name}: {}", app.slots.stats_status());
            let _ = std::fs::remove_dir_all(&dir);
            let _ = std::fs::remove_dir_all(&root);
        }
    }

    #[tokio::test]
    async fn a_stats_version_put_on_and_taken_off_by_hand_is_not_put_back() {
        let (app, _, dir) = stats_env("hand", vec![file("api/src/monitor.rs", "modified")]).await;
        let (root, runner) = stats_runner("hand", STATS_PULL_REFUSED, 3).await;
        let app = stats_again(&app, &dir, &runner);
        stats_ends(&app).await;
        let kept = std::fs::read(dir.join("slot-state.json")).unwrap();
        let (mut other, _, unused) = stats_env("hand-v901", vec![]).await;
        Arc::get_mut(&mut other.cfg).unwrap().version = "v901".into();
        let _ = std::fs::remove_dir_all(&unused);
        stats_tick(&stats_again(&other, &dir, &runner)).await;
        assert_eq!((app.slots.stats_run().status.as_str(), stats_alerts(&app)), ("ok", false), "it runs, so there is nothing to tell");
        stats_older(&dir, 60);
        stats_tick(&app).await;
        assert_eq!(swaps(&root), 1);
        std::fs::write(dir.join("slot-state.json"), &kept).unwrap();
        Arc::get_mut(&mut other.cfg).unwrap().version = "v899".into();
        stats_tick(&stats_again(&other, &dir, &runner)).await;
        assert!(stats_alerts(&app), "the alert is not held for a try that never comes");
        std::fs::write(dir.join("slot-state.json"), kept).unwrap();
        stats_older(&dir, 3700);
        stats_tick(&app).await;
        assert_eq!(swaps(&root), 1, "a try that is an hour late is not made");
        let _ = std::fs::remove_dir_all(&dir);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[tokio::test]
    async fn a_stats_try_whose_answer_was_lost_is_followed_to_its_end() {
        let (app, _, dir) = stats_env("lost", vec![file("api/src/monitor.rs", "modified")]).await;
        let (root, runner) = stats_runner("lost", STATS_PULL_REFUSED, 3).await;
        let app = stats_again(&app, &dir, &runner);
        stats_ends(&app).await;
        stats_older(&dir, 60);
        crate::script_run::write_script(&root.join("scripts").join("stats-follow.sh"), "#!/bin/sh\necho \"$1\" >> ran\n[ $1 = rollback ] && exit 0\n/bin/sleep 1\nexit 1\n");
        let sent = reqwest::Client::new().post(format!("{runner}/stats")).bearer_auth("runner-token-0123456789abcdef0123").json(&json!({ "version": "v901", "from": "v900", "sign_ins": [] })).send().await.unwrap();
        assert_eq!(sent.status(), 202);
        stats_tick(&app).await;
        assert_eq!(app.slots.stats_run().status, "started", "{}", app.slots.stats_status());
        assert!(!stats_alerts(&app));
        stats_ends(&app).await;
        assert_eq!((swaps(&root), app.slots.stats_run().status.as_str()), (2, "rolled back"));
        let _ = std::fs::remove_dir_all(&dir);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[tokio::test]
    async fn a_stats_swap_is_not_tried_again_over_a_run_nobody_saw_or_a_state_that_cannot_be_kept() {
        let (app, _, dir) = stats_env("unseen", vec![file("api/src/monitor.rs", "modified")]).await;
        let (root, runner) = stats_runner("unseen", STATS_PULL_REFUSED, 3).await;
        let app = stats_again(&app, &dir, &runner);
        stats_ends(&app).await;
        stats_older(&dir, 60);
        let held = app.slots.hold_runs_for_test().await;
        stats_tick(&app).await;
        assert_eq!(swaps(&root), 1, "a deploy in flight goes first");
        assert!(!stats_alerts(&app));
        drop(held);
        let kept = std::fs::read(dir.join("slot-state.json")).unwrap();
        crate::script_run::write_script(&root.join("scripts").join("stats-follow.sh"), "#!/bin/sh\necho \"$1\" >> ran\n[ $1 = rollback ]\n");
        stats_ends(&app).await;
        assert_eq!((swaps(&root), app.slots.stats_run().status.as_str()), (2, "rolled back"));
        std::fs::write(dir.join("slot-state.json"), &kept).unwrap();
        stats_tick(&app).await;
        stats_tick(&app).await;
        assert_eq!(swaps(&root), 2, "the runner says that version was rolled back since");
        assert!(stats_alerts(&app));
        let _ = std::fs::remove_dir_all(&dir);
        let _ = std::fs::remove_dir_all(&root);

        let (app, asked, dir) = stats_env("unkept", vec![file("api/src/monitor.rs", "modified")]).await;
        let (root, runner) = stats_runner("unkept", STATS_PULL_REFUSED, 3).await;
        let app = stats_again(&app, &dir, &runner);
        stats_ends(&app).await;
        stats_older(&dir, 60);
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o555)).unwrap();
        for _ in 0..3 {
            stats_tick(&app).await;
        }
        std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o755)).unwrap();
        assert_eq!((swaps(&root), asked.lock().unwrap().len()), (1, 0), "a try that cannot be counted is not made");
        let _ = std::fs::remove_dir_all(&dir);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn the_running_version_is_the_v_tag_not_the_commit() {
        assert_eq!(running_version(Some("v903"), Some("3a5b3db")), "v903");
        assert_eq!(running_version(Some(" "), Some("v903")), "v903");
        assert_eq!(running_version(None, Some("3a5b3db")), "3a5b3db");
        assert_eq!(running_version(Some("nope"), None), "dev");
    }

    #[test]
    fn stats_follows_main_unless_the_switch_says_off() {
        for on in [None, Some(""), Some("on"), Some("TRUE"), Some("1")] {
            assert!(stats_switch(on), "{on:?}");
        }
        for off in [Some("off"), Some("no"), Some("0"), Some("maybe")] {
            assert!(!stats_switch(off), "{off:?}");
        }
    }

    #[tokio::test]
    async fn beta_gets_a_build_with_additive_migrations_and_live_gets_them_first() {
        let sql = "ALTER TABLE public.boards ADD COLUMN category text DEFAULT ''::text NOT NULL;\nUPDATE public.boards SET category = 'misc' WHERE slug IN ('meta', 'random') AND category = '';";
        let files = vec![file("api/src/boards.rs", "modified"), file("api/migrations/0005-board-category.sql", "added")];
        let (app, runs, dir) = follow_env("additive", files, sql).await;
        follow_tick(&app, "o").await;
        let sent = runs.lock().unwrap().clone();
        assert_eq!(sent.len(), 1, "{:?}", app.slots.follow_status());
        assert_eq!((sent[0]["op"].as_str(), sent[0]["slot"].as_str(), sent[0]["version"].as_str()), (Some("slot"), Some("beta"), Some("v883")));
        let health: Value = reqwest::get(format!("{}/health", serve(router(app.clone())).await)).await.unwrap().json().await.unwrap();
        assert_eq!(health["beta_follows_main"]["status"].as_str(), Some("deployed v883 after live got 0005-board-category.sql"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn a_migration_that_is_not_additive_holds_beta_on_its_build() {
        for (sql, why) in [
            ("ALTER TABLE boards DROP COLUMN x;", "api/migrations/0005-x.sql: alter table boards drop column"),
            ("ALTER TABLE boards RENAME COLUMN x TO y;", "api/migrations/0005-x.sql: alter table boards rename column"),
            ("DELETE FROM boards;", "api/migrations/0005-x.sql: delete from boards"),
        ] {
            let (app, runs, dir) = follow_env("held", vec![file("api/migrations/0005-x.sql", "added")], sql).await;
            for _ in 0..2 {
                follow_tick(&app, "o").await;
                assert!(runs.lock().unwrap().is_empty(), "{sql}");
                let s = app.slots.follow_status();
                assert_eq!((s["status"].as_str(), s["version"].as_str(), s["failed"].as_bool()), (Some(format!("held v883 ({why}), beta stays on v882").as_str()), Some("v883"), Some(false)));
            }
            assert_eq!(app.slots.slot_on(crate::slot_ctl::FOLLOWER).as_deref(), Some("v882"));
            let _ = std::fs::remove_dir_all(&dir);
        }
        let (app, runs, dir) = follow_env("blog-only", vec![file("blog/api/migrations/0003-y.sql", "added")], "DROP TABLE posts;").await;
        follow_tick(&app, "o").await;
        assert_eq!(runs.lock().unwrap().len(), 1, "a blog migration never reaches the live api database");
        assert_eq!(app.slots.follow_status()["status"].as_str(), Some("deployed v883"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[derive(Default)]
    struct FakeSite {
        labelled: Vec<u32>,
        label_asks: usize,
        beta: String,
        beta_down: bool,
        beta_health: Option<String>,
        beta_s3: std::collections::VecDeque<bool>,
        live_s3: Option<bool>,
        live: String,
        stuck: bool,
        news_down: bool,
        sick_on: Option<&'static str>,
        refusal: Option<&'static str>,
        files: Vec<Value>,
        sql: String,
        runs: Vec<Value>,
        compares: usize,
        hand_pairs: std::collections::HashMap<&'static str, Vec<Value>>,
        hand_compares: Vec<String>,
        hand_answers: (Option<u16>, Option<&'static str>, u64),
        target: Option<String>,
        any_pair: bool,
        beta_broken: Option<&'static str>,
        node: String,
        node_sticks: usize,
        blips: Vec<(&'static str, StatusCode, usize)>,
        health_fails_at: Option<usize>,
        asked: Vec<String>,
        answers: std::collections::VecDeque<(bool, u16, u64)>,
    }

    fn failing_checks() -> Value {
        let count = json!({ "working": false, "failed_in_a_row": 9, "last_failed_at": "2026-12-30T06:16:00Z" });
        json!({ "since": "2026-12-30T06:00:00Z", "picture": count, "human": count })
    }

    async fn fake_site(site: Arc<std::sync::Mutex<FakeSite>>) -> String {
        let s = site.clone();
        let beta = move || {
            let s = s.clone();
            async move {
                let mut f = s.lock().unwrap();
                let s3 = if f.beta_s3.len() > 1 { f.beta_s3.pop_front() } else { f.beta_s3.front().copied() };
                if f.beta_down { (StatusCode::SERVICE_UNAVAILABLE, Json(json!({ "ok": false }))) } else { (StatusCode::OK, Json(json!({ "ok": true, "s3": s3, "build_version": f.beta_health.as_ref().unwrap_or(&f.beta), "outside_checks": failing_checks() }))) }
            }
        };
        let s = site.clone();
        let live = move || {
            let s = s.clone();
            async move {
                let f = s.lock().unwrap();
                let sick = f.sick_on == Some(f.live.as_str());
                (if sick { StatusCode::SERVICE_UNAVAILABLE } else { StatusCode::OK }, Json(json!({ "ok": !sick, "s3": f.live_s3, "build_version": f.live, "outside_checks": failing_checks() })))
            }
        };
        let s = site.clone();
        let on_node = move || {
            let s = s.clone();
            async move { Json(json!({ "ok": true, "build_version": s.lock().unwrap().node, "outside_checks": failing_checks() })) }
        };
        let s = site.clone();
        let news = move || {
            let s = s.clone();
            async move { if s.lock().unwrap().news_down { StatusCode::INTERNAL_SERVER_ERROR } else { StatusCode::OK } }
        };
        let beta_page = |path: &'static str| {
            let s = site.clone();
            move || {
                let s = s.clone();
                async move { if s.lock().unwrap().beta_broken == Some(path) { StatusCode::INTERNAL_SERVER_ERROR.into_response() } else { Json(json!({})).into_response() } }
            }
        };
        let s = site.clone();
        let compare = move |axum::extract::Path(spec): axum::extract::Path<String>| {
            let s = s.clone();
            async move {
                let mut f = s.lock().unwrap();
                f.compares += 1;
                assert!(f.any_pair || spec == format!("{}...{}", f.live, f.target.as_ref().unwrap_or(&f.beta)), "{spec}");
                Json(json!({ "status": "ahead", "files": f.files }))
            }
        };
        let s = site.clone();
        let hand_compare = move |axum::extract::Path(spec): axum::extract::Path<String>| {
            let s = s.clone();
            async move {
                let (files, (code, status, ms)) = {
                    let mut f = s.lock().unwrap();
                    f.hand_compares.push(spec.clone());
                    (f.hand_pairs.get(spec.as_str()).cloned().unwrap_or_default(), f.hand_answers)
                };
                tokio::time::sleep(Duration::from_millis(ms)).await;
                (StatusCode::from_u16(code.unwrap_or(200)).unwrap(), Json(json!({ "status": status.unwrap_or("ahead"), "files": files })))
            }
        };
        let s = site.clone();
        let contents = move |headers: axum::http::HeaderMap| {
            let s = s.clone();
            async move {
                assert_eq!(headers.get("accept").and_then(|v| v.to_str().ok()), Some("application/vnd.github.raw"));
                s.lock().unwrap().sql.clone()
            }
        };
        let s = site.clone();
        let issues = move || {
            let mut f = s.lock().unwrap();
            f.label_asks += 1;
            let rows: Vec<Value> = f.labelled.iter().map(|n| json!({ "number": n, "pull_request": {} })).collect();
            async move { Json(rows) }
        };
        let s = site.clone();
        let blip = move |req: axum::extract::Request, next: axum::middleware::Next| {
            let s = s.clone();
            async move {
                let path = req.uri().path().to_owned();
                let hit = {
                    let mut f = s.lock().unwrap();
                    f.asked.push(path.clone());
                    if path == "/live/api/health" && f.health_fails_at == Some(f.asked.iter().filter(|p| *p == "/live/api/health").count()) {
                        f.blips.push(("/live/api/health", StatusCode::BAD_GATEWAY, 1));
                    }
                    f.blips.iter_mut().find(|(p, _, left)| *p == path && *left > 0).map(|(_, code, left)| {
                        *left -= 1;
                        *code
                    })
                };
                match hit {
                    Some(code) => (code, Json(json!({}))).into_response(),
                    None => next.run(req).await,
                }
            }
        };
        let s = site.clone();
        let run = move |Json(body): Json<Value>| {
            let s = s.clone();
            async move {
                let (moves, code, ms) = s.lock().unwrap().answers.pop_front().unwrap_or((true, 200, 0));
                tokio::time::sleep(Duration::from_millis(ms)).await;
                let mut f = s.lock().unwrap();
                if body["op"] == "promote" && !f.stuck && moves {
                    f.live = body["version"].as_str().unwrap_or("").to_owned();
                    if f.node_sticks > 0 {
                        f.node_sticks -= 1;
                    } else {
                        f.node = f.live.clone();
                    }
                }
                if code != 423 {
                    f.runs.push(body);
                }
                (StatusCode::from_u16(code).unwrap(), Json(if code == 200 { json!({ "ok": true }) } else { json!({ "error": f.refusal.unwrap_or("runner refused") }) }))
            }
        };
        serve(
            Router::new()
                .route("/beta/api/health", get(beta))
                .route("/beta/api/boards", get(beta_page("/api/boards")))
                .route("/beta/api/board-threads", get(beta_page("/api/board-threads")))
                .route("/beta/api/feed", get(beta_page("/api/feed")))
                .route("/live/api/health", get(live))
                .route("/node/api/health", get(on_node.clone()))
                .route("/api/health", get(on_node))
                .route("/live/", get(|| async { "<html></html>" }))
                .route("/live/news", get(news.clone()))
                .route("/live/api/news", get(news))
                .route("/live/api/boards", get(|| async { Json(json!({ "boards": [{ "slug": "b" }] })) }))
                .route("/live/board/b", get(|| async { "<html></html>" }))
                .route("/live/api/boards/b/threads", get(|| async { Json(json!({ "threads": [] })) }))
                .route("/repos/o/r/compare/{spec}", get(compare))
                .route("/repos/o/hand/compare/{spec}", get(hand_compare))
                .route("/repos/o/r/contents/{*path}", get(contents))
                .route("/repos/o/r/issues", get(issues))
                .route("/run", post(run))
                .layer(axum::middleware::from_fn(blip)),
        )
        .await
    }

    fn live_app(fake: &Arc<std::sync::Mutex<FakeSite>>, base: &str, name: &str) -> (App, PathBuf) {
        let dir = std::env::temp_dir().join(format!("monitor-live-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let mut app = gated(Gate::new());
        {
            let cfg = Arc::get_mut(&mut app.cfg).unwrap();
            cfg.versions_from = Some(format!("{base}/repos/o/r"));
            cfg.live = LiveCfg { on: true, beta_url: format!("{base}/beta"), live_url: format!("{base}/live"), every: LIVE_EVERY, settle: Duration::ZERO, tries: 2, trains: None };
        }
        app.slots = crate::slot_ctl::ctl(dir.clone(), DEPLOY_TOKEN.into(), format!("{base}/run"), "runner-token-0123456789abcdef0123".into(), None, quick(false));
        app.slots.set_live_on(true);
        app.slots.put_on_for_test(crate::slot_ctl::FOLLOWER, &fake.lock().unwrap().beta);
        (app, dir)
    }

    fn ready(version: &str) -> crate::live_follow::Watch {
        crate::live_follow::Watch::healthy_since(version, Utc::now() - TimeDelta::seconds(crate::live_follow::WINDOW_SECS + 60))
    }

    fn site(beta: &str, live: &str) -> Arc<std::sync::Mutex<FakeSite>> {
        Arc::new(std::sync::Mutex::new(FakeSite { beta: beta.into(), live: live.into(), ..Default::default() }))
    }

    fn file(name: &str, status: &str) -> Value {
        json!({ "filename": name, "status": status })
    }

    fn sent_services(run: &Value) -> Vec<String> {
        run["services"].as_array().unwrap().iter().filter_map(|v| v.as_str().map(str::to_owned)).collect()
    }

    async fn fake_hook() -> (String, Arc<std::sync::Mutex<Vec<String>>>) {
        let posts = Arc::new(std::sync::Mutex::new(Vec::<String>::new()));
        let kept = posts.clone();
        let url = serve(Router::new().route("/hook", post(move |Json(body): Json<Value>| {
            let kept = kept.clone();
            async move {
                kept.lock().unwrap().push(body["content"].as_str().unwrap_or_default().to_owned());
                StatusCode::NO_CONTENT
            }
        })))
        .await;
        (format!("{url}/hook"), posts)
    }

    fn hooked(app: &mut App, dir: &Path, hook: &str) {
        let cfg = Arc::get_mut(&mut app.cfg).unwrap();
        cfg.webhook = Some(hook.to_owned());
        cfg.data_dir = dir.to_owned();
    }

    async fn settled(posts: &Arc<std::sync::Mutex<Vec<String>>>, want: usize) -> Vec<String> {
        for _ in 0..100 {
            if posts.lock().unwrap().len() >= want {
                break;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        tokio::time::sleep(Duration::from_millis(150)).await;
        posts.lock().unwrap().clone()
    }

    async fn next_live(app: &App, fake: &Arc<std::sync::Mutex<FakeSite>>, version: &str, path: &str, answer: Option<(bool, u16, u64)>) -> Vec<String> {
        {
            let mut f = fake.lock().unwrap();
            f.beta = version.into();
            f.files = vec![file(path, "modified")];
            f.answers.extend(answer);
            f.refusal = Some(if path.starts_with("blog/") { "the main deploy is done but blog did not deploy" } else { "the main deploy is done but admin did not deploy" });
            f.runs.clear();
        }
        app.slots.put_on_for_test(crate::slot_ctl::FOLLOWER, version);
        live_tick(app, &mut ready(version)).await;
        fake.lock().unwrap().runs.first().map(sent_services).unwrap_or_default()
    }

    async fn refused_live(app: &App, fake: &Arc<std::sync::Mutex<FakeSite>>, version: &str, moved: bool) -> Vec<String> {
        {
            let mut f = fake.lock().unwrap();
            f.beta = version.into();
            f.files = vec![file("api/src/main.rs", "modified")];
            f.answers.push_back((moved, 503, 0));
            f.refusal = None;
            f.runs.clear();
        }
        app.slots.put_on_for_test(crate::slot_ctl::FOLLOWER, version);
        live_tick(app, &mut ready(version)).await;
        fake.lock().unwrap().runs.first().map(sent_services).unwrap_or_default()
    }

    const STEP_FAILED: Option<(bool, u16, u64)> = Some((true, 503, 0));

    #[tokio::test]
    async fn an_admin_or_blog_step_that_failed_goes_again_with_the_next_version_until_it_works() {
        for (path, service) in [(ADMIN, "admin-web"), ("blog/web/index.html", "blog")] {
            let fake = site("v902", "v901");
            let base = fake_site(fake.clone()).await;
            let (app, dir) = live_app(&fake, &base, &format!("owed-{service}"));
            let sent = next_live(&app, &fake, "v902", path, STEP_FAILED).await;
            assert!(sent.contains(&service.to_owned()), "{sent:?}");
            assert_eq!(app.slots.live_status()["last"]["action"].as_str(), Some("failed"));
            assert_eq!(fake.lock().unwrap().live, "v902", "the main site is on the new version");
            let sent = next_live(&app, &fake, "v903", API, None).await;
            assert!(sent.contains(&service.to_owned()), "v903 was sent with {sent:?}, {service} stays on v901");
            assert!(!sent.contains(&"blog".to_owned()) || !sent.contains(&"admin-web".to_owned()), "only the owed one: {sent:?}");
            let sent = next_live(&app, &fake, "v904", API, None).await;
            assert!(!sent.is_empty() && !sent.contains(&service.to_owned()), "it worked with v903, v904 was sent with {sent:?}");
            let _ = std::fs::remove_dir_all(&dir);
        }
    }

    fn owed(app: &App) -> Value {
        app.slots.live_status()["owed"].clone()
    }

    const ADMIN: &str = "admin/web/Caddyfile";
    const API: &str = "api/src/main.rs";

    #[tokio::test]
    async fn an_owed_step_that_keeps_failing_lets_live_move_and_then_goes_once_a_day_until_admin_changes() {
        let fake = site("v902", "v901");
        let base = fake_site(fake.clone()).await;
        let (app, dir) = live_app(&fake, &base, "owed-cap");
        let mut with_admin = vec![];
        for n in 902..908 {
            let version = format!("v{n}");
            let path = if n == 902 { ADMIN } else { API };
            let sent = next_live(&app, &fake, &version, path, if n < 906 { STEP_FAILED } else { None }).await;
            with_admin.push(sent.contains(&"admin-web".to_owned()));
            assert_eq!(fake.lock().unwrap().live, version, "live moves on");
            live_tick(&app, &mut ready(&version)).await;
            assert_eq!(fake.lock().unwrap().runs.len(), 1, "one run per version");
        }
        assert_eq!(with_admin, [true, true, true, true, false, false]);
        assert_eq!(app.slots.live_status()["status"].as_str(), Some("current v907, beta v907 is not newer"));
        assert_eq!(owed(&app), json!({ "admin": "v902" }), "it stays on record");
        assert_eq!(app.slots.with_owed(false, false, "v907", Utc::now() + TimeDelta::hours(23)), (false, false));
        assert_eq!(app.slots.with_owed(false, false, "v907", Utc::now() + TimeDelta::hours(25)), (true, false));
        assert!(next_live(&app, &fake, "v908", ADMIN, STEP_FAILED).await.contains(&"admin-web".to_owned()));
        assert!(next_live(&app, &fake, "v909", API, None).await.contains(&"admin-web".to_owned()), "a new change gets its own tries");
        assert_eq!(owed(&app), json!({}));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn tries_count_while_versions_are_rolled_back_and_a_daily_try_is_kept_until_admin_ran() {
        let fake = site("v902", "v901");
        let base = fake_site(fake.clone()).await;
        let (app, dir) = live_app(&fake, &base, "owed-daily");
        next_live(&app, &fake, "v902", ADMIN, STEP_FAILED).await;
        fake.lock().unwrap().news_down = true;
        let mut with_admin = vec![];
        for n in 903..908 {
            with_admin.push(next_live(&app, &fake, &format!("v{n}"), API, if n < 906 { STEP_FAILED } else { None }).await.contains(&"admin-web".to_owned()));
            assert_eq!(fake.lock().unwrap().live, "v902", "v{n} is rolled back");
        }
        assert_eq!(with_admin, [true, true, true, false, false]);
        fake.lock().unwrap().news_down = false;
        app.slots.owed_a_day_ago_for_test("admin");
        assert!(refused_live(&app, &fake, "v908", false).await.contains(&"admin-web".to_owned()));
        assert!(next_live(&app, &fake, "v909", API, STEP_FAILED).await.contains(&"admin-web".to_owned()), "v908 stopped before admin");
        assert!(!next_live(&app, &fake, "v910", API, None).await.contains(&"admin-web".to_owned()), "that was today's try");
        app.slots.owed_a_day_ago_for_test("admin");
        assert!(next_live(&app, &fake, "v911", API, None).await.contains(&"admin-web".to_owned()));
        assert_eq!(owed(&app), json!({}));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn only_the_step_the_runner_names_is_owed() {
        let fake = site("v902", "v901");
        let base = fake_site(fake.clone()).await;
        let (app, dir) = live_app(&fake, &base, "owed-named");
        next_live(&app, &fake, "v902", ADMIN, None).await;
        for (version, said, want) in [("v903", "the main deploy is done but cache did not deploy", json!({})), ("v904", "the main deploy is done but cache blog did not deploy", json!({ "blog": "v904" }))] {
            {
                let mut f = fake.lock().unwrap();
                f.beta = version.into();
                f.files = vec![file(ADMIN, "modified"), file("blog/web/index.html", "modified")];
                f.answers.push_back((true, 503, 0));
                f.refusal = Some(said);
            }
            app.slots.put_on_for_test(crate::slot_ctl::FOLLOWER, version);
            live_tick(&app, &mut ready(version)).await;
            assert_eq!(owed(&app), want, "{said}");
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn a_run_that_never_got_to_admin_uses_up_no_try() {
        let fake = site("v902", "v901");
        let base = fake_site(fake.clone()).await;
        let (app, dir) = live_app(&fake, &base, "owed-main-first");
        next_live(&app, &fake, "v902", ADMIN, STEP_FAILED).await;
        for n in 903..909 {
            let moved = n % 2 == 0;
            let sent = refused_live(&app, &fake, &format!("v{n}"), moved).await;
            assert!(sent.contains(&"admin-web".to_owned()), "v{n}: {sent:?}");
        }
        assert!(next_live(&app, &fake, "v909", API, None).await.contains(&"admin-web".to_owned()));
        assert_eq!(owed(&app), json!({}));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn a_rollback_leaves_no_new_debt_and_does_not_take_an_owed_step_back() {
        let fake = site("v902", "v901");
        let base = fake_site(fake.clone()).await;
        let (app, dir) = live_app(&fake, &base, "owed-back");
        let pages = |down: bool| fake.lock().unwrap().news_down = down;
        let sent_back = || sent_services(fake.lock().unwrap().runs.last().unwrap()).contains(&"admin-web".to_owned());
        pages(true);
        assert!(next_live(&app, &fake, "v902", ADMIN, None).await.contains(&"admin-web".to_owned()));
        assert!(sent_back());
        assert_eq!((fake.lock().unwrap().live.clone(), owed(&app)), ("v901".to_owned(), json!({})), "admin is back on v901 with the rest");
        pages(false);
        assert!(!next_live(&app, &fake, "v903", API, None).await.contains(&"admin-web".to_owned()), "the admin change was taken out again");

        next_live(&app, &fake, "v904", ADMIN, STEP_FAILED).await;
        pages(true);
        assert!(next_live(&app, &fake, "v905", API, None).await.contains(&"admin-web".to_owned()));
        assert_eq!(fake.lock().unwrap().runs.len(), 2);
        assert!(!sent_back(), "admin is the same in v904 and v905, so it stays");
        assert_eq!((fake.lock().unwrap().live.clone(), owed(&app)), ("v904".to_owned(), json!({})));
        pages(false);
        assert!(!next_live(&app, &fake, "v906", API, None).await.contains(&"admin-web".to_owned()));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn a_rollback_that_missed_admin_leaves_it_owed_also_after_the_next_rollback() {
        let fake = site("v902", "v901");
        {
            let mut f = fake.lock().unwrap();
            f.news_down = true;
            f.answers.push_back((true, 200, 0));
        }
        let base = fake_site(fake.clone()).await;
        let (app, dir) = live_app(&fake, &base, "owed-missed-back");
        next_live(&app, &fake, "v902", ADMIN, STEP_FAILED).await;
        assert_eq!(app.slots.live_status()["last"]["action"].as_str(), Some("rolled back"));
        assert_eq!((fake.lock().unwrap().live.clone(), owed(&app)), ("v901".to_owned(), json!({ "admin": "v902" })));
        next_live(&app, &fake, "v903", ADMIN, None).await;
        assert_eq!(app.slots.live_status()["last"]["action"].as_str(), Some("rolled back"));
        assert_eq!(owed(&app), json!({ "admin": "v901" }), "what was kept for v901 may be v902");
        fake.lock().unwrap().news_down = false;
        assert!(next_live(&app, &fake, "v904", API, None).await.contains(&"admin-web".to_owned()), "the admin change was taken out again");
        assert_eq!(owed(&app), json!({}));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn a_busy_runner_or_a_stats_restart_keeps_what_is_owed() {
        let fake = site("v902", "v901");
        let base = fake_site(fake.clone()).await;
        let (app, dir) = live_app(&fake, &base, "owed-busy");
        next_live(&app, &fake, "v902", ADMIN, Some((false, 423, 0))).await;
        assert_eq!(owed(&app), json!({}), "nothing ran");
        next_live(&app, &fake, "v902", ADMIN, STEP_FAILED).await;
        for _ in 0..6 {
            next_live(&app, &fake, "v903", API, Some((false, 423, 0))).await;
        }
        assert_eq!((fake.lock().unwrap().runs.len(), owed(&app)), (0, json!({ "admin": "v902" })), "busy answers use up no tries");

        fake.lock().unwrap().answers.push_back((true, 200, 60_000));
        let cut = tokio::time::timeout(Duration::from_millis(300), next_live(&app, &fake, "v903", API, None)).await;
        assert!(cut.is_err());
        let mut again = live_app(&fake, &base, "owed-busy-spare").0;
        again.slots = crate::slot_ctl::ctl(dir.clone(), DEPLOY_TOKEN.into(), format!("{base}/run"), "runner-token-0123456789abcdef0123".into(), None, quick(false));
        fake.lock().unwrap().live = "v903".into();
        assert_eq!(owed(&again), json!({ "admin": "v902" }), "nobody saw how v903 ended");
        assert!(next_live(&again, &fake, "v904", API, None).await.contains(&"admin-web".to_owned()));
        assert_eq!(owed(&again), json!({}));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn a_live_rollback_is_posted_once_also_after_a_stats_restart() {
        let (hook, posts) = fake_hook().await;
        let fake = site("v902", "v901");
        fake.lock().unwrap().news_down = true;
        let base = fake_site(fake.clone()).await;
        let (mut app, dir) = live_app(&fake, &base, "alert-once");
        hooked(&mut app, &dir, &hook);
        live_tick(&app, &mut ready("v902")).await;
        assert_eq!(app.slots.live_status()["last"]["action"].as_str(), Some("rolled back"));
        let got = settled(&posts, 1).await;
        assert_eq!(got.len(), 1, "{got:?}");
        assert!(got[0].starts_with("live deploy ROLLED BACK") && got[0].contains("v902 to v901") && got[0].contains("/news answered 500"), "{got:?}");
        for _ in 0..3 {
            live_tick(&app, &mut ready("v902")).await;
        }
        let mut again = gated(Gate::new());
        hooked(&mut again, &dir, &hook);
        Arc::get_mut(&mut again.cfg).unwrap().live = app.cfg.live.clone();
        again.slots = crate::slot_ctl::ctl(dir.clone(), DEPLOY_TOKEN.into(), format!("{base}/run"), "runner-token-0123456789abcdef0123".into(), None, quick(false));
        again.slots.set_live_on(true);
        for _ in 0..3 {
            live_tick(&again, &mut ready("v902")).await;
        }
        assert_eq!(settled(&posts, 2).await.len(), 1, "the same rollback is posted once");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn a_failed_beta_deploy_and_a_rolled_back_stats_swap_are_each_posted_once() {
        let (hook, posts) = fake_hook().await;
        let (mut app, _, dir) = follow_env("alert-beta", vec![], "").await;
        hooked(&mut app, &dir, &hook);
        let refusing = serve(Router::new().route("/", post(|| async { (StatusCode::SERVICE_UNAVAILABLE, Json(json!({ "error": "exit 1: no space left" }))) }))).await;
        app.slots = crate::slot_ctl::ctl(dir.clone(), String::new(), refusing, "runner-token-0123456789abcdef0123".into(), None, quick(false));
        app.slots.set_follow(true);
        for _ in 0..3 {
            follow_tick(&app, "o").await;
        }
        let got = settled(&posts, 1).await;
        assert_eq!(got.len(), 1, "{got:?}");
        assert!(got[0].starts_with("beta deploy FAILED") && got[0].contains("v883 (exit 1: no space left)"), "{got:?}");
        let _ = std::fs::remove_dir_all(&dir);

        let (mut app, _, dir) = stats_env("alert-stats", vec![file("api/src/monitor.rs", "modified")]).await;
        hooked(&mut app, &dir, &hook);
        app.slots.write_stats_run(crate::stats_follow::Run::new("v901", "v900", "rolled back", "health did not answer after 60s"));
        for _ in 0..3 {
            stats_tick(&app).await;
        }
        let got = settled(&posts, 2).await;
        assert_eq!(got.len(), 2, "{got:?}");
        assert!(got[1].starts_with("stats deploy ROLLED BACK") && got[1].contains("v901 to v900 (health did not answer after 60s)"), "{got:?}");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn a_failure_is_posted_even_when_a_newer_tag_starts_at_once() {
        let (hook, posts) = fake_hook().await;
        let (mut app, runs, dir) = follow_env("alert-cut", vec![], "").await;
        hooked(&mut app, &dir, &hook);
        let at = (Utc::now() - TimeDelta::minutes(3)).to_rfc3339();
        std::fs::write(dir.join("slot-state.json"), json!({ "current": { "beta": { "version": "", "by": "auto", "at": at, "pending": true, "asked": "v882" } }, "follow": { "version": "v882", "status": "started", "at": at } }).to_string()).unwrap();
        let looping = tokio::spawn(follow_loop(app.clone(), "o".into()));
        let got = settled(&posts, 1).await;
        for _ in 0..100 {
            if !runs.lock().unwrap().is_empty() {
                break;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        looping.abort();
        assert_eq!(runs.lock().unwrap().first().map(|r| r["version"].clone()), Some(json!("v883")));
        assert_eq!(got.len(), 1, "{got:?}");
        assert!(got[0].starts_with("beta deploy CUT OFF") && got[0].contains("v882"), "{got:?}");
        let _ = std::fs::remove_dir_all(&dir);

        let (mut app, asked, dir) = stats_env("alert-next", vec![file("api/src/monitor.rs", "modified")]).await;
        hooked(&mut app, &dir, &hook);
        let runner = serve(Router::new().route("/stats", post({
            let asked = asked.clone();
            move |Json(body): Json<Value>| {
                let asked = asked.clone();
                async move {
                    asked.lock().unwrap().push(body);
                    StatusCode::ACCEPTED
                }
            }
        }).get(|| async { Json(json!({ "version": "v899", "from": "v900", "status": "rolled back", "error": "health did not answer after 60s", "at": Utc::now().to_rfc3339() })) })))
        .await;
        app.slots = crate::slot_ctl::ctl(dir.clone(), String::new(), runner, "runner-token-0123456789abcdef0123".into(), None, quick(false));
        app.slots.set_stats_on(true);
        app.slots.write_stats_run(crate::stats_follow::Run::new("v899", "v900", "started", ""));
        stats_tick(&app).await;
        let got = settled(&posts, 2).await;
        assert_eq!(asked.lock().unwrap().len(), 1, "the newer tag starts in the same check");
        assert_eq!(got.len(), 2, "{got:?}");
        assert!(got[1].starts_with("stats deploy ROLLED BACK") && got[1].contains("v899"), "{got:?}");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn public_health_says_when_each_follower_last_checked() {
        let dir = std::env::temp_dir().join(format!("monitor-follow-at-{}", crate::github_gate::random_hex()));
        std::fs::create_dir_all(&dir).unwrap();
        let at = (Utc::now() - TimeDelta::hours(9)).to_rfc3339();
        std::fs::write(dir.join("slot-state.json"), json!({ "check": { "status": "runner busy, v901 waits", "version": "v901", "at": at }, "live_check": { "status": "current v900", "version": "v900", "from": "v900", "at": at }, "stats_check": { "status": "current v900", "version": "v900", "at": at } }).to_string()).unwrap();
        let runner = serve(Router::new().route("/follow", get(|| async { Json(json!({ "on": true, "status": "running v900", "version": "v900", "last": {} })) }))).await;
        let mut app = gated(Gate::new());
        app.slots = crate::slot_ctl::ctl(dir.clone(), DEPLOY_TOKEN.into(), runner, "runner-token-0123456789abcdef0123".into(), None, quick(false));
        let health: Value = reqwest::get(format!("{}/health", serve(router(app)).await)).await.unwrap().json().await.unwrap();
        assert_eq!(health["ok"].as_bool(), Some(true), "a stopped follower does not turn ok off");
        for name in ["beta_follows_main", "live_follows_beta", "stats_follows_main"] {
            assert_eq!(health[name]["at"].as_str(), Some(at.as_str()), "{name}");
        }
        assert!(health["runner_follows_main"]["at"].as_str().is_some_and(|a| DateTime::parse_from_rfc3339(a).is_ok()), "when the runner last answered: {}", health["runner_follows_main"]);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn health_shows_the_last_whole_backup_and_an_old_one_is_posted_once() {
        let posts = Arc::new(std::sync::Mutex::new(Vec::<Value>::new()));
        let took = posts.clone();
        let hook = serve(Router::new().route("/", post(move |Json(v): Json<Value>| {
            took.lock().unwrap().push(v);
            async { StatusCode::NO_CONTENT }
        })))
        .await;
        let dir = std::env::temp_dir().join(format!("monitor-backup-health-{}", crate::github_gate::random_hex()));
        let status = dir.join("status");
        std::fs::create_dir_all(dir.join("data")).unwrap();
        let mut app = gated(Gate::new());
        let cfg = Arc::get_mut(&mut app.cfg).unwrap();
        cfg.data_dir = dir.join("data");
        cfg.backup_dir = status.clone();
        let stats = serve(router(app.clone())).await;
        let look = || async { reqwest::get(format!("{stats}/health")).await.unwrap().json::<Value>().await.unwrap() };
        let v = look().await;
        assert_eq!((v["ok"].as_bool(), &v["backup"]), (Some(true), &json!({ "status": "unknown", "last_ok": null })), "no folder yet");
        for field in ["build", "version", "sign_ins", "beta_follows_main", "live_follows_beta", "stats_follows_main", "runner_follows_main"] {
            assert!(v.get(field).is_some(), "{field}");
        }
        backup_check(&app, &hook, Utc::now()).await;
        std::fs::create_dir_all(&status).unwrap();
        let mark = |hours: i64| {
            let at = (Utc::now() - TimeDelta::hours(hours)).to_rfc3339_opts(SecondsFormat::Secs, true);
            std::fs::write(status.join("last-ok"), format!("{at}\n")).unwrap();
            at
        };
        let at = mark(25);
        assert_eq!(look().await["backup"], json!({ "status": "ok", "last_ok": at }));
        backup_check(&app, &hook, Utc::now()).await;
        assert!(posts.lock().unwrap().is_empty(), "nothing to tell yet");
        let at = mark(27);
        let v = look().await;
        assert_eq!((v["ok"].as_bool(), &v["backup"]), (Some(true), &json!({ "status": "old", "last_ok": at })), "an old backup never makes stats itself unhealthy");
        assert_eq!(crate::stats_follow::health_ok(&v, "b1", &[]), Ok(()), "and never stops a stats update");
        backup_check(&app, &hook, Utc::now()).await;
        backup_check(&app, &hook, Utc::now()).await;
        app.follow_alerts = Arc::default();
        backup_check(&app, &hook, Utc::now()).await;
        assert_eq!(posts.lock().unwrap().len(), 1, "once, and not again after a restart");
        assert!(posts.lock().unwrap()[0]["content"].as_str().unwrap().starts_with("nightly backup OLD: "));
        mark(1);
        backup_check(&app, &hook, Utc::now()).await;
        mark(30);
        backup_check(&app, &hook, Utc::now()).await;
        assert_eq!(posts.lock().unwrap().len(), 2, "a later outage is told again");
        let at = mark(1);
        std::fs::write(status.join("trouble"), format!("{at} damaged\n")).unwrap();
        let v = look().await;
        assert_eq!((v["ok"].as_bool(), &v["backup"]), (Some(true), &json!({ "status": "damaged", "last_ok": at })), "stats itself stays healthy");
        assert_eq!(crate::stats_follow::health_ok(&v, "b1", &[]), Ok(()), "and still updates");
        backup_check(&app, &hook, Utc::now()).await;
        app.follow_alerts = Arc::default();
        backup_check(&app, &hook, Utc::now()).await;
        assert_eq!(posts.lock().unwrap().len(), 3, "a damaged piece is told once");
        assert!(posts.lock().unwrap()[2]["content"].as_str().unwrap().contains(" DAMAGED: "));
        for (hours, fresh, count, why) in [(9, 1766395265, 4, "no room is told"), (6, 1766395265, 4, "and not every night"), (3, 1767000065, 5, "but again after a fresh night")] {
            let at = mark(hours);
            std::fs::write(status.join("trouble"), format!("{at} no-room {fresh}\n")).unwrap();
            assert_eq!(look().await["backup"], json!({ "status": "no-room", "last_ok": at }));
            backup_check(&app, &hook, Utc::now()).await;
            app.follow_alerts = Arc::default();
            backup_check(&app, &hook, Utc::now()).await;
            assert_eq!(posts.lock().unwrap().len(), count, "{why}");
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn live_waits_for_one_healthy_minute_of_beta_then_promotes_that_version() {
        let fake = site("v902", "v901");
        fake.lock().unwrap().files = vec![file("api/src/main.rs", "modified"), file("frontend/src/main.tsx", "modified")];
        let base = fake_site(fake.clone()).await;
        let (app, dir) = live_app(&fake, &base, "wait");
        let mut watch = crate::live_follow::Watch::default();
        let started = Utc::now();
        live_tick(&app, &mut watch).await;
        assert!(fake.lock().unwrap().runs.is_empty(), "a fresh beta is not promoted");
        let status = app.slots.live_status()["status"].as_str().unwrap_or_default().to_owned();
        assert!(status.starts_with("promotes v902 at ") && status.ends_with("Z, healthy 0m of 1m"), "{status}");
        let due = |s: i64| (started + TimeDelta::seconds(s)).format("%H:%MZ").to_string();
        assert!([due(60), due(120), due(125)].iter().any(|at| status == format!("promotes v902 at {at}, healthy 0m of 1m")), "{status}");
        assert_eq!(fake.lock().unwrap().compares, 0);
        let mut watch = ready("v902");
        live_tick(&app, &mut watch).await;
        let runs = fake.lock().unwrap().runs.clone();
        assert_eq!(runs.len(), 1);
        assert_eq!((runs[0]["op"].as_str(), runs[0]["slot"].as_str(), runs[0]["version"].as_str(), runs[0]["from"].as_str(), runs[0]["by"].as_str()), (Some("promote"), Some("main"), Some("v902"), Some("v901"), Some("auto")));
        let services = sent_services(&runs[0]);
        for never in ["voice", "admin-web", "admin-api", "blog"] {
            assert!(!services.iter().any(|s| s == never), "{never} went out unchanged: {services:?}");
        }
        let stats = serve(router(app.clone())).await;
        let public: Value = reqwest::get(format!("{stats}/health")).await.unwrap().json().await.unwrap();
        let p = &public["live_follows_beta"];
        assert_eq!((p["on"].as_bool(), p["status"].as_str(), p["version"].as_str(), p["last"]["action"].as_str(), p["last"]["version"].as_str(), p["last"]["from"].as_str()), (Some(true), Some("promoted v902 from v901"), Some("v902"), Some("promoted"), Some("v902"), Some("v901")));
        assert!(p["last"]["at"].as_str().is_some());
        for gone in ["error", "held_reason", "held_version", "from"] {
            assert!(p.get(gone).is_none(), "{gone} is for signed in callers");
        }
        assert!(p["last"].get("services").is_none() && p["last"].get("error").is_none());
        let health: Value = reqwest::Client::new().get(format!("{stats}/health")).bearer_auth(DEPLOY_TOKEN).send().await.unwrap().json().await.unwrap();
        let l = &health["live_follows_beta"];
        assert_eq!((l["on"].as_bool(), l["status"].as_str(), l["version"].as_str(), l["from"].as_str(), l["error"].as_str(), l["held_reason"].as_str()), (Some(true), Some("promoted v902 from v901"), Some("v902"), Some("v901"), Some(""), Some("")));
        assert!(l["at"].as_str().is_some_and(|a| chrono::DateTime::parse_from_rfc3339(a).is_ok()));
        assert_eq!(l["last"]["action"].as_str(), Some("promoted"));
        let audit = std::fs::read_to_string(dir.join("slot-audit.jsonl")).unwrap();
        assert!(audit.lines().any(|l| l.contains("\"op\":\"promote\"") && l.contains("\"status\":\"ok\"") && l.contains("\"by\":\"auto\"") && l.contains("\"version\":\"v902\"")));
        live_tick(&app, &mut watch).await;
        assert_eq!(fake.lock().unwrap().runs.len(), 1);
        assert_eq!(app.slots.live_status()["status"].as_str(), Some("current v902, beta v902 is not newer"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    struct Rail {
        fake: Arc<std::sync::Mutex<FakeSite>>,
        app: App,
        dir: PathBuf,
        watch: crate::live_follow::Watch,
        now: DateTime<Utc>,
    }

    impl Rail {
        async fn new(name: &str) -> Rail {
            let fake = site("v901", "v901");
            let base = fake_site(fake.clone()).await;
            let (mut app, dir) = live_app(&fake, &base, name);
            let trains = Some(crate::live_train::Cfg::default());
            Arc::get_mut(&mut app.cfg).unwrap().live.trains = trains;
            app.slots.set_trains(trains);
            let now = "2027-01-01T18:30:00Z".parse().unwrap();
            app.versions.lock().await.at = Some(now);
            let mut rail = Rail { fake, app, dir, watch: Default::default(), now };
            assert_eq!(rail.tick(0).await, "current v901, nothing new");
            rail
        }

        async fn tick(&mut self, secs: i64) -> String {
            self.now += TimeDelta::seconds(secs);
            let checked = live_check(&self.app, &mut self.watch, self.now).await;
            self.app.slots.keep_watch(&self.watch);
            let status = checked.0.clone();
            live_checked(&self.app, checked);
            status
        }

        async fn run(&mut self, mins: i64) -> String {
            let mut status = String::new();
            for _ in 0..mins {
                status = self.tick(60).await;
            }
            status
        }

        async fn merge(&mut self, version: &str, pr: u32) {
            self.fake.lock().unwrap().beta = version.into();
            self.app.slots.put_on_for_test(crate::slot_ctl::FOLLOWER, version);
            let mut c = self.app.versions.lock().await;
            c.list.insert(0, json!({ "release": version }));
            c.merged.1.insert(0, crate::monitor_git::Merge { sha: version.into(), pr: Some(pr), title: String::new(), at: 0, version: Some(version.into()) });
        }

        fn restart(&mut self) {
            self.watch = self.app.slots.kept_watch();
        }

        fn runner_at(&mut self, addr: std::net::SocketAddr) -> std::net::SocketAddr {
            let github = Some(self.app.github.clone());
            self.app.slots = crate::slot_ctl::ctl(self.dir.clone(), DEPLOY_TOKEN.into(), format!("http://{addr}/run"), "runner-token-0123456789abcdef0123".into(), github, crate::slot_ctl::runner_client().unwrap());
            self.app.slots.set_live_on(true);
            self.app.slots.set_trains(self.app.cfg.live.trains);
            self.restart();
            self.app.cfg.live.live_url.trim_start_matches("http://").trim_end_matches("/live").parse().unwrap()
        }

        fn live(&self) -> String {
            self.fake.lock().unwrap().live.clone()
        }

        fn runs(&self) -> usize {
            self.fake.lock().unwrap().runs.len()
        }

        fn board(&self) -> Value {
            self.app.slots.train_status(true)
        }

        fn late_since(&self) -> String {
            self.app.slots.train().view(self.app.cfg.live.trains, self.now, false)["late_since"].as_str().unwrap().to_owned()
        }

        fn last(&self) -> (String, String, String) {
            let l = &self.board()["last"];
            let text = |k: &str| l[k].as_str().unwrap_or_default().to_owned();
            (text("kind"), text("version"), text("from"))
        }
    }

    impl Drop for Rail {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.dir);
        }
    }

    fn left(kind: &str, version: &str, from: &str) -> (String, String, String) {
        (kind.into(), version.into(), from.into())
    }

    #[tokio::test]
    async fn live_moves_on_the_even_hour_with_the_newest_version_twenty_minutes_old() {
        let mut r = Rail::new("rail-hour").await;
        r.merge("v902", 12).await;
        assert_eq!(r.tick(60).await, "leaves at 2:00 pm, v902 needs 21m more on beta");
        assert!(r.run(5).await.starts_with("leaves at 2:00 pm, v902 needs 1"));
        r.merge("v903", 13).await;
        assert_eq!(r.run(16).await, "leaves at 2:00 pm with v902");
        assert_eq!((r.board()["changes"].as_u64(), r.board()["next_version"].as_str()), (Some(1), Some("v902")));
        assert_eq!(r.board()["prs"][0], json!({ "pr": 13, "version": "v903", "waits": true, "hotfix": false }));
        assert_eq!(r.run(6).await, "leaves at 2:00 pm with v903");
        r.merge("v904", 14).await;
        r.run(61).await;
        assert_eq!((r.runs(), r.live()), (0, "v901".to_owned()), "nothing moves between trains");
        r.merge("v905", 15).await;
        assert_eq!(r.tick(60).await, "promoted v904 from v901");
        assert_eq!((r.runs(), r.last()), (1, left("train", "v904", "v901")));
        assert_eq!(r.board()["prs"].as_array().map(Vec::len), Some(1));
        assert_eq!(r.run(100).await, "leaves at 4:00 pm with v905");
        assert_eq!(r.runs(), 1);
        let audit = std::fs::read_to_string(r.dir.join("slot-audit.jsonl")).unwrap();
        assert!(audit.contains("\"kind\":\"train\""), "{audit}");
    }

    #[tokio::test]
    async fn with_nothing_new_there_is_no_train_and_a_version_that_comes_later_waits_for_the_next() {
        let mut r = Rail::new("rail-empty").await;
        assert_eq!(r.run(92).await, "current v901, nothing new");
        assert_eq!(r.board()["waiting"], "nothing new");
        r.merge("v902", 12).await;
        assert_eq!(r.run(30).await, "leaves at 4:00 pm with v902");
        assert_eq!(r.runs(), 0);
    }

    #[tokio::test]
    async fn a_version_not_ready_at_the_hour_leaves_as_soon_as_it_is_and_the_next_train_keeps_its_hour() {
        let mut r = Rail::new("rail-late").await;
        r.run(80).await;
        r.merge("v902", 12).await;
        assert_eq!(r.run(15).await, "late, v902 needs 7m more on beta");
        assert_eq!(r.run(5).await, "late, v902 needs 2m more on beta");
        assert_eq!(r.run(1).await, "promoted v902 from v901");
        r.merge("v903", 13).await;
        assert_eq!(r.run(30).await, "leaves at 4:00 pm with v903");
        assert_eq!(r.runs(), 1);
    }

    async fn looks(r: &mut Rail, mins: i64, builds_every: i64, down: impl Fn(i64) -> bool) -> Vec<String> {
        let mut left = vec![];
        r.fake.lock().unwrap().any_pair = true;
        for i in 0..mins * 6 {
            let at = i * 10;
            if at % builds_every == 0 {
                let n = 902 + at / builds_every;
                r.merge(&format!("v{n}"), n as u32).await;
            }
            r.fake.lock().unwrap().beta_down = down(at);
            let runs = r.runs();
            let status = r.tick(10).await;
            if r.runs() > runs {
                assert!(!down(at), "left on an unhealthy look at {}: {status}", r.now);
                left.push(r.now.format("%H:%M:%S").to_string());
            }
        }
        left
    }

    fn on_the_hour(left: &[String], hours: &[&str]) {
        let minutes: Vec<&str> = left.iter().map(|t| &t[..5]).collect();
        assert_eq!(minutes, hours, "{left:?}");
    }

    #[tokio::test]
    async fn one_missed_look_before_the_hour_does_not_make_the_train_late() {
        let mut r = Rail::new("rail-blip").await;
        let left = looks(&mut r, 120, 600, |t| t == 89 * 60 + 20).await;
        on_the_hour(&left, &["20:00"]);
    }

    #[tokio::test]
    async fn a_miss_every_nineteen_minutes_does_not_stop_the_trains() {
        let mut r = Rail::new("rail-flap").await;
        let left = looks(&mut r, 331, 600, |t| t > 0 && t % (19 * 60) == 0).await;
        on_the_hour(&left, &["20:00", "22:00", "00:00"]);
    }

    #[tokio::test]
    async fn beta_that_fails_ten_seconds_every_two_minutes_never_gets_a_train() {
        let mut r = Rail::new("rail-sick").await;
        let left = looks(&mut r, 331, 600, |t| t > 0 && t % 120 == 0).await;
        assert_eq!(left, Vec::<String>::new());
    }

    #[tokio::test]
    async fn no_train_leaves_on_an_unhealthy_look() {
        let mut r = Rail::new("rail-down").await;
        let down = 89 * 60 + 40..90 * 60 + 20;
        let left = looks(&mut r, 120, 600, |t| down.contains(&t)).await;
        assert_eq!(left.len(), 1);
        let mut r = Rail::new("rail-down-long").await;
        let down = 89 * 60 + 40..93 * 60;
        let left = looks(&mut r, 120, 600, |t| down.contains(&t)).await;
        assert_eq!(left, ["20:23:10"], "three minutes of trouble start the twenty again");
    }

    #[tokio::test]
    async fn a_minute_of_trouble_in_pieces_starts_the_twenty_minutes_again() {
        let mut r = Rail::new("rail-pieces").await;
        let left = looks(&mut r, 130, 100_000, |t| (71 * 60..89 * 60).contains(&t) && t % 180 == 0).await;
        assert_eq!(left, ["20:17:20"], "the last of six misses ended at 19:57:20");
    }

    async fn beta_container(r: &Rail, restarts: u64, up_since: &str) {
        let c = Container { name: "slot-beta-backend".into(), state: "running".into(), health: Some("healthy".into()), restarts: Some(restarts), up_since: Some(up_since.parse().unwrap()), ..Default::default() };
        let s = Sample { at: r.now, containers: vec![c], ..Default::default() };
        r.app.metrics.lock().await.insert("node".into(), History { latest: Some(s), ..Default::default() });
    }

    #[tokio::test]
    async fn a_beta_container_that_restarts_before_the_hour_still_costs_the_twenty_minutes() {
        for (counted, told_after) in [(1, 0), (1, 30), (0, 0), (0, 30)] {
            let mut r = Rail::new(&format!("rail-crash-{counted}-{told_after}")).await;
            beta_container(&r, 0, "2027-01-01T18:00:00Z").await;
            r.merge("v902", 12).await;
            r.run(89).await;
            r.fake.lock().unwrap().beta_down = true;
            for at in (30..=1200).step_by(10) {
                if at == 30 + told_after {
                    beta_container(&r, counted, "2027-01-01T19:59:25Z").await;
                }
                r.tick(if at == 30 { 30 } else { 10 }).await;
                r.fake.lock().unwrap().beta_down = false;
                assert_eq!(r.runs(), 0, "counted {counted}, told after {told_after}: left at {}", r.now);
            }
            r.run(2).await;
            assert_eq!(r.runs(), 1, "counted {counted}, told after {told_after}");
        }
    }

    async fn beta_list(r: &Rail, at: DateTime<Utc>, restarts: u64) {
        let up_since = Some(if restarts > 0 { "2027-01-01T19:59:15Z" } else { "2027-01-01T18:00:00Z" }.parse().unwrap());
        let c = Container { name: "slot-beta-backend".into(), state: "running".into(), health: Some("healthy".into()), restarts: Some(restarts), up_since, ..Default::default() };
        r.app.metrics.lock().await.entry("node".into()).or_default().hear(Some(Answer { taken: vec![at], newest: Heard { at, received: r.now, containers: vec![c] } }));
    }

    const TROUBLE_OVER: &str = "2027-01-01T19:59:30Z";

    fn since_trouble(r: &Rail) -> i64 {
        (r.now - TROUBLE_OVER.parse::<DateTime<Utc>>().unwrap()).num_seconds()
    }

    async fn blip_before_the_hour(name: &str, every: i64, lists: impl Fn(i64) -> Option<u64>) -> (Rail, Vec<(i64, String)>) {
        let mut r = Rail::new(name).await;
        r.merge("v902", 12).await;
        let mut said = vec![];
        while r.runs() == 0 && since_trouble(&r) < 2400 {
            let next = since_trouble(&r) + 10;
            if let Some(restarts) = lists(next).filter(|_| next % every == 0) {
                beta_list(&r, r.now, restarts).await;
            }
            r.fake.lock().unwrap().beta_down = next == -10;
            said.push((next, r.tick(10).await));
        }
        assert_eq!(r.runs(), 1);
        (r, said)
    }

    #[tokio::test]
    async fn a_crash_that_a_late_container_list_tells_costs_the_twenty_minutes() {
        for still in [60, 90, 300] {
            let (r, said) = blip_before_the_hour(&format!("rail-still-{still}"), 10, |t| if t < 0 { Some(0) } else { (t >= still).then_some(1) }).await;
            assert_eq!(since_trouble(&r), still + 10 + 1200, "list after {still}s: {:?}", said.last());
        }
    }

    #[tokio::test]
    async fn a_container_list_that_never_comes_costs_twenty_minutes_and_no_more() {
        let (r, said) = blip_before_the_hour("rail-still-ever", 10, |t| (t < 0).then_some(0)).await;
        assert_eq!(since_trouble(&r), 1200, "{:?}", said.last());
        for (t, status) in said.iter().filter(|(t, _)| (0..1200).contains(t)) {
            assert_eq!(status, if *t < 30 { "leaves at 2:00 pm, v902 needs 1m more on beta" } else if *t < 40 { "late, v902 needs 1m more on beta" } else { "waits for beta's container list" }, "{t}s");
        }
    }

    #[tokio::test]
    async fn a_late_container_list_without_a_restart_lets_the_train_leave_at_once() {
        for still in [60, 90, 300] {
            let (r, _) = blip_before_the_hour(&format!("rail-still-fine-{still}"), 10, |t| (t < 0 || t >= still).then_some(0)).await;
            assert_eq!(since_trouble(&r), still);
        }
    }

    #[tokio::test]
    async fn with_lists_on_time_or_no_beta_containers_a_train_leaves_forty_seconds_after_trouble() {
        for every in [10, 20, 30] {
            let (r, _) = blip_before_the_hour(&format!("rail-on-time-{every}"), every, |_| Some(0)).await;
            assert_eq!(since_trouble(&r), 40, "a list every {every}s");
        }
        let (r, _) = blip_before_the_hour("rail-no-list", 10, |_| None).await;
        assert_eq!(since_trouble(&r), 40);
    }

    #[tokio::test]
    async fn a_deploy_while_the_container_list_stands_still_starts_the_twenty_minutes_again() {
        for (still, left) in [(true, 1200), (false, 570)] {
            let mut r = Rail::new(&format!("rail-still-deploy-{still}")).await;
            r.merge("v902", 12).await;
            let over: DateTime<Utc> = "2027-01-01T19:50:30Z".parse().unwrap();
            while r.runs() == 0 && r.now < over + TimeDelta::seconds(2400) {
                let next = (r.now - over).num_seconds() + 10;
                if next < 0 || next >= 100 || !still {
                    beta_list(&r, r.now, 0).await;
                }
                r.fake.lock().unwrap().beta_down = next == -10;
                if next == 60 {
                    r.app.slots.replacing_for_test(r.now, r.now + TimeDelta::seconds(30));
                    r.merge("v903", 13).await;
                }
                r.tick(10).await;
            }
            assert_eq!(((r.now - over).num_seconds(), r.live()), (left, "v902".to_owned()), "stands still: {still}");
        }
    }

    #[tokio::test]
    async fn stats_started_again_still_waits_for_a_list_from_after_the_trouble() {
        for metrics_kept in [true, false] {
            let mut r = Rail::new(&format!("rail-still-restart-{metrics_kept}")).await;
            r.merge("v902", 12).await;
            let mut old = r.now;
            while r.runs() == 0 && since_trouble(&r) < 2400 {
                let next = since_trouble(&r) + 10;
                if next < 0 {
                    old = r.now;
                    beta_list(&r, old, 0).await;
                }
                if next == 20 || next == 70 {
                    r.restart();
                    let c = Container { name: "slot-beta-backend".into(), state: "running".into(), restarts: Some(0), ..Default::default() };
                    let kept = metrics_kept.then(|| Sample { at: old, containers: vec![c], ..Default::default() });
                    r.app.metrics.lock().await.insert("node".into(), History { latest: kept, ..Default::default() });
                }
                if next == 90 {
                    beta_list(&r, old, 0).await;
                }
                if next == 120 {
                    beta_list(&r, r.now, 1).await;
                }
                r.fake.lock().unwrap().beta_down = next == -10;
                r.tick(10).await;
            }
            assert_eq!(since_trouble(&r), 120 + 10 + 1200, "metrics kept: {metrics_kept}");
        }
    }

    #[tokio::test]
    async fn a_hotfix_still_waits_a_whole_minute_after_a_missed_look() {
        let mut r = Rail::new("rail-hotfix-blip").await;
        r.merge("v902", 12).await;
        r.run(30).await;
        r.fake.lock().unwrap().labelled = vec![13];
        r.merge("v903", 13).await;
        for _ in 0..5 {
            r.tick(10).await;
        }
        r.fake.lock().unwrap().beta_down = true;
        assert_eq!(r.tick(10).await, "waits for a healthy beta");
        r.fake.lock().unwrap().beta_down = false;
        for i in 0..6 {
            assert_eq!(r.tick(10).await, "hotfix v903 leaves after 1m on beta", "{i}");
        }
        assert_eq!(r.tick(10).await, "promoted v903 from v901 as a hotfix");
    }

    #[tokio::test]
    async fn health_says_since_when_a_train_is_late() {
        let mut r = Rail::new("rail-since").await;
        r.run(80).await;
        r.merge("v902", 12).await;
        r.run(9).await;
        assert_eq!(r.late_since().as_str(), "");
        r.fake.lock().unwrap().beta_down = true;
        assert_eq!(r.run(5).await, "waits for a healthy beta");
        assert_eq!(r.late_since().as_str(), "2027-01-01T20:00:00Z");
        r.run(130).await;
        assert_eq!(r.late_since().as_str(), "2027-01-01T20:00:00Z", "the first hour that was missed");
        r.restart();
        r.fake.lock().unwrap().beta_down = false;
        assert_eq!(r.run(10).await, "late, v902 needs 12m more on beta");
        assert_eq!(r.late_since().as_str(), "2027-01-01T20:00:00Z");
        r.run(12).await;
        assert_eq!((r.runs(), r.late_since().as_str()), (1, ""));
    }

    #[tokio::test]
    async fn a_late_train_is_still_late_when_stats_is_replaced_while_beta_is_unhealthy() {
        for read_at_once in [true, false] {
            let mut r = Rail::new(&format!("rail-late-swap-{read_at_once}")).await;
            r.merge("v902", 12).await;
            r.run(85).await;
            r.fake.lock().unwrap().beta_down = true;
            r.run(10).await;
            assert_eq!((r.now.format("%H:%M:%S").to_string().as_str(), r.late_since().as_str()), ("20:05:00", "2027-01-01T20:00:00Z"));
            r.restart();
            let kept = if read_at_once { None } else { Some(std::mem::take(&mut *r.app.versions.lock().await)) };
            r.tick(10).await;
            assert_eq!((r.late_since().as_str(), r.board()["waiting"].as_str()), ("2027-01-01T20:00:00Z", Some("waits for a healthy beta")), "first look, list read: {read_at_once}");
            if let Some(kept) = kept {
                *r.app.versions.lock().await = kept;
            }
            assert_eq!(r.tick(10).await, "waits for a healthy beta");
            r.fake.lock().unwrap().beta_down = false;
            while r.runs() == 0 && r.now < "2027-01-01T22:30:00Z".parse::<DateTime<Utc>>().unwrap() {
                r.tick(10).await;
            }
            assert_eq!((r.now.format("%H:%M:%S").to_string().as_str(), r.late_since().as_str()), ("20:25:30", ""), "list read: {read_at_once}");
            assert_eq!(r.last(), left("train", "v902", "v901"));
        }
    }

    #[tokio::test]
    async fn a_version_merged_after_an_hour_with_nothing_new_waits_for_the_next_also_when_the_list_was_not_read() {
        for unread_from in [20, 80] {
            let mut r = Rail::new(&format!("rail-list-later-{unread_from}")).await;
            r.run(unread_from).await;
            r.restart();
            let kept = std::mem::take(&mut *r.app.versions.lock().await);
            assert_eq!(r.run(130 - unread_from).await, "current v901, nothing new");
            assert_eq!(r.late_since(), "", "nothing was known to wait");
            *r.app.versions.lock().await = kept;
            r.merge("v902", 12).await;
            assert_eq!(r.run(30).await, "leaves at 4:00 pm with v902");
            assert_eq!((r.runs(), r.late_since().as_str()), (0, ""));
        }
    }

    #[tokio::test]
    async fn a_late_train_is_remembered_while_the_version_list_cannot_be_read() {
        let mut r = Rail::new("rail-list-away").await;
        r.merge("v902", 12).await;
        r.run(85).await;
        r.fake.lock().unwrap().beta_down = true;
        r.run(1).await;
        r.restart();
        *r.app.versions.lock().await = VersionCache::default();
        assert_eq!(r.run(60).await, "waits for a healthy beta");
        assert_eq!((r.late_since().as_str(), r.board()["prs"][0]["pr"].as_u64()), ("2027-01-01T20:00:00Z", Some(12)));
        r.app.slots.put_on_for_test("main", "v902");
        r.fake.lock().unwrap().live = "v902".into();
        r.run(5).await;
        assert_eq!((r.late_since().as_str(), r.board()["prs"].as_array().map(Vec::len)), ("", Some(0)), "live got it another way");
        assert_eq!(r.runs(), 0);
    }

    #[tokio::test]
    async fn without_a_version_list_an_hour_with_nothing_new_is_over_at_once() {
        let mut r = Rail::new("rail-no-list").await;
        Arc::get_mut(&mut r.app.cfg).unwrap().versions_from = None;
        r.app.versions.lock().await.at = None;
        assert_eq!(r.run(100).await, "current v901, nothing new");
        assert_eq!(r.late_since(), "");
    }

    #[tokio::test]
    async fn an_hour_is_late_while_the_version_on_live_is_unknown() {
        let mut r = Rail::new("rail-live-unknown").await;
        r.merge("v902", 12).await;
        r.run(85).await;
        let live = std::mem::replace(&mut Arc::get_mut(&mut r.app.cfg).unwrap().live.live_url, format!("http://{}", closed_door()));
        r.run(9).await;
        assert_eq!((r.now.format("%H:%M:%S").to_string().as_str(), r.late_since().as_str()), ("20:04:00", ""));
        for _ in 0..360 {
            assert_eq!(r.tick(60).await, "live version unknown, nothing promoted");
            assert_eq!(r.late_since(), "2027-01-01T20:00:00Z", "{}", r.now);
        }
        assert_eq!(r.runs(), 0);
        Arc::get_mut(&mut r.app.cfg).unwrap().live.live_url = live;
        assert_eq!(r.tick(10).await, "promoted v902 from v901");
        assert_eq!((r.runs(), r.late_since().as_str()), (1, ""));
    }

    #[tokio::test]
    async fn a_hotfix_leaves_a_minute_after_its_build_is_on_beta() {
        let mut r = Rail::new("rail-hotfix").await;
        r.merge("v902", 12).await;
        r.run(3).await;
        r.fake.lock().unwrap().labelled = vec![13];
        r.merge("v903", 13).await;
        assert_eq!(r.tick(30).await, "hotfix v903 leaves after 1m on beta");
        let prs = r.board()["prs"].clone();
        assert_eq!((prs[0]["waits"].as_bool(), prs[1]["waits"].as_bool()), (Some(false), Some(true)), "{prs}");
        assert_eq!(r.runs(), 0);
        assert_eq!(r.tick(60).await, "promoted v903 from v901 as a hotfix");
        assert_eq!(r.last(), left("hotfix", "v903", "v901"));
        assert!(std::fs::read_to_string(r.dir.join("slot-audit.jsonl")).unwrap().contains("\"kind\":\"hotfix\""));
        r.merge("v904", 14).await;
        assert_eq!(r.run(30).await, "leaves at 2:00 pm with v904", "the hotfix does not pull the next one along");
        assert_eq!(r.runs(), 1);
        assert!(r.fake.lock().unwrap().label_asks < 12, "{}", r.fake.lock().unwrap().label_asks);
    }

    #[tokio::test]
    async fn a_restart_at_the_hour_neither_skips_nor_repeats_a_train() {
        let mut r = Rail::new("rail-restart").await;
        r.merge("v902", 12).await;
        r.run(88).await;
        r.restart();
        r.now += TimeDelta::seconds(60);
        assert_eq!(r.tick(90).await, "promoted v902 from v901", "the clock and the slot were kept");
        r.merge("v903", 13).await;
        r.restart();
        assert_eq!(r.run(40).await, "leaves at 4:00 pm with v903");
        assert_eq!(r.runs(), 1);
    }

    #[tokio::test]
    async fn after_a_rollback_the_next_train_takes_a_newer_version() {
        let mut r = Rail::new("rail-back").await;
        r.merge("v902", 12).await;
        r.run(89).await;
        r.fake.lock().unwrap().news_down = true;
        assert!(r.tick(60).await.starts_with("rolled back v902 to v901 ("));
        r.fake.lock().unwrap().news_down = false;
        assert_eq!((r.live(), r.last()), ("v901".to_owned(), left("rollback", "v901", "v902")));
        assert!(r.board()["last"]["reason"].as_str().is_some_and(|w| w.contains("/news")), "{}", r.board());
        assert!(r.app.slots.train_status(false)["last"].get("reason").is_none());
        let status = r.run(5).await;
        assert!(status.starts_with("v902 rolled back (") && status.ends_with("), waits for a newer build"), "{status}");
        assert_eq!(r.board()["waiting"], "v902 rolled back, waits for a newer build");
        r.merge("v903", 13).await;
        assert!(r.run(30).await.ends_with("), leaves at 4:00 pm with v903"));
        assert_eq!(r.runs(), 2, "the promote and the rollback");
        r.run(90).await;
        assert_eq!((r.live(), r.last()), ("v903".to_owned(), left("train", "v903", "v901")));
    }

    #[tokio::test]
    async fn a_held_migration_is_told_when_it_reaches_beta_and_holds_the_train() {
        let mut r = Rail::new("rail-held").await;
        {
            let mut f = r.fake.lock().unwrap();
            f.files = vec![file("blog/api/migrations/0004-drop-x.sql", "added")];
            f.sql = "ALTER TABLE boards DROP COLUMN x;".into();
        }
        r.merge("v902", 12).await;
        assert_eq!(r.tick(10).await, "held v902, 0004-drop-x.sql not additive");
        assert_eq!((r.board()["waiting"].as_str(), r.board()["next_version"].as_str()), (Some("held v902, 0004-drop-x.sql not additive"), Some("")));
        assert_eq!(r.app.slots.train_status(false)["waiting"], "held v902, 0004-drop-x.sql not additive");
        r.run(92).await;
        assert_eq!((r.runs(), r.live()), (0, "v901".to_owned()));
        assert_eq!(r.app.slots.live_status()["held_version"], "v902");
        r.fake.lock().unwrap().live = "v902".into();
        assert_eq!(r.run(1).await, "current v902, nothing new", "a promote by hand lets it go");
    }

    #[tokio::test]
    async fn a_busy_runner_keeps_the_train_due() {
        let mut r = Rail::new("rail-busy").await;
        r.merge("v902", 12).await;
        r.run(89).await;
        r.fake.lock().unwrap().answers.push_back((false, 423, 0));
        assert_eq!(r.tick(60).await, "runner busy, v902 waits");
        assert_eq!(r.tick(10).await, "promoted v902 from v901");
    }

    fn closed_door() -> std::net::SocketAddr {
        static TRIED: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
        loop {
            let tried = TRIED.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
            let port = 20_000 + (std::process::id().wrapping_mul(97).wrapping_add(tried) % 12_000) as u16;
            if let Ok(free) = std::net::TcpListener::bind(("127.0.0.1", port)) {
                return free.local_addr().unwrap();
            }
        }
    }

    async fn open_door(addr: std::net::SocketAddr, site: std::net::SocketAddr) {
        let door = tokio::net::TcpListener::bind(addr).await.unwrap();
        tokio::spawn(async move {
            while let Ok((mut came, _)) = door.accept().await {
                tokio::spawn(async move {
                    let mut there = tokio::net::TcpStream::connect(site).await.unwrap();
                    let _ = tokio::io::copy_bidirectional(&mut came, &mut there).await;
                });
            }
        });
    }

    async fn sent_to(came: &mut tokio::net::TcpStream) -> String {
        use tokio::io::AsyncReadExt;
        let mut got = vec![];
        while !got.ends_with(b"}") && came.read_buf(&mut got).await.is_ok_and(|n| n > 0) {}
        String::from_utf8(got).unwrap()
    }

    async fn answer_once_then_close(addr: std::net::SocketAddr, then: impl FnOnce() + Send + 'static) {
        use tokio::io::AsyncWriteExt;
        let door = tokio::net::TcpListener::bind(addr).await.unwrap();
        tokio::spawn(async move {
            let (mut came, _) = door.accept().await.unwrap();
            drop(door);
            assert!(sent_to(&mut came).await.starts_with("POST /run "));
            then();
            came.write_all(b"HTTP/1.1 200 OK\r\nconnection: close\r\ncontent-length: 2\r\n\r\n{}").await.unwrap();
        });
    }

    fn state_file(r: &Rail) -> Value {
        serde_json::from_slice(&std::fs::read(r.dir.join("slot-state.json")).unwrap()).unwrap()
    }

    #[tokio::test]
    async fn a_runner_that_refuses_one_connection_at_the_hour_does_not_use_the_version_up() {
        let mut r = Rail::new("rail-refused").await;
        r.merge("v902", 12).await;
        r.run(89).await;
        let addr = closed_door();
        let site = r.runner_at(addr);
        let refused = r.tick(60).await;
        open_door(addr, site).await;
        let next = r.tick(10).await;
        assert_eq!((r.runs(), r.live()), (1, "v902".to_owned()), "first '{refused}', 10 seconds later '{next}'");
        assert_eq!((next.as_str(), r.last()), ("promoted v902 from v901", left("train", "v902", "v901")));
        assert_eq!(r.run(130).await, "current v902, nothing new");
        assert_eq!(r.runs(), 1, "it leaves once");
    }

    #[tokio::test]
    async fn while_the_runner_is_away_the_page_says_so_and_nothing_is_marked_as_used() {
        let mut r = Rail::new("rail-away").await;
        r.fake.lock().unwrap().files = vec![file("blog/web/src/app.tsx", "modified")];
        r.merge("v902", 12).await;
        r.run(89).await;
        let before = state_file(&r);
        let addr = closed_door();
        let site = r.runner_at(addr);
        assert_eq!(r.tick(60).await, "runner is away, v902 waits");
        assert_eq!(r.app.slots.train_status(false)["waiting"], "runner is away, v902 waits");
        assert_eq!(r.app.slots.train_status(false)["next_version"], "v902");
        let after = state_file(&r);
        for same in ["live_top", "live", "owed", "current"] {
            assert_eq!(after[same], before[same], "{same}");
        }
        assert_eq!(after["train"]["due"], "2027-01-01T20:00:00Z");
        assert_eq!(r.app.slots.live_status()["failed"], false);
        let tried = || std::fs::read_to_string(r.dir.join("slot-audit.jsonl")).unwrap().lines().filter(|l| l.contains("runner is unreachable")).count();
        assert_eq!(tried(), 1);
        for _ in 0..30 {
            assert_eq!(r.tick(10).await, "runner is away, v902 waits");
        }
        let tried = || std::fs::read_to_string(r.dir.join("slot-audit.jsonl")).unwrap().lines().filter(|l| l.contains("runner is unreachable")).count();
        assert_eq!(tried(), 1, "a runner that stays away does not fill the audit file");
        r.merge("v903", 13).await;
        assert_eq!(r.run(25).await, "runner is away, v903 waits", "the newest ready version takes the train");
        r.runner_at(addr);
        assert_eq!(r.tick(10).await, "runner is away, v903 waits", "a restart of stats keeps the train");
        open_door(addr, site).await;
        assert_eq!(r.tick(10).await, "promoted v903 from v901 with blog");
        assert_eq!((r.runs(), r.last()), (1, left("train", "v903", "v901")));
    }

    #[tokio::test]
    async fn a_promote_by_hand_that_is_refused_too_does_not_use_the_train_up() {
        for pressed in ["v902", "v903"] {
            let mut r = Rail::new(&format!("rail-refused-hand-{pressed}")).await;
            r.merge("v902", 12).await;
            r.run(89).await;
            let addr = closed_door();
            let site = r.runner_at(addr);
            assert_eq!(r.tick(60).await, "runner is away, v902 waits");
            assert_eq!(by_hand(&r.app, pressed).await, 503);
            assert_eq!(state_file(&r)["live_top"], "v901");
            assert_eq!(state_file(&r)["current"]["main"]["failed"], true, "the person is still told");
            assert_eq!(r.tick(10).await, "runner is away, v902 waits");
            open_door(addr, site).await;
            r.tick(10).await;
            assert_eq!((r.runs(), r.last()), (1, left("train", "v902", "v901")), "after {pressed} by hand");
        }
    }

    #[tokio::test]
    async fn a_promote_by_hand_while_the_runner_is_asked_is_not_written_over() {
        let mut r = Rail::new("rail-away-hand").await;
        r.merge("v902", 12).await;
        r.run(89).await;
        let addr = closed_door();
        let site = r.runner_at(addr);
        assert_eq!(r.tick(60).await, "runner is away, v902 waits");
        let app = r.app.clone();
        let asked = move || {
            let app = app.clone();
            async move {
                assert_eq!(by_hand(&app, "v903").await, 200);
                StatusCode::NOT_FOUND
            }
        };
        let run = move |Json(plan): Json<Value>| async move { StatusCode::from_u16(reqwest::Client::new().post(format!("http://{site}/run")).json(&plan).send().await.unwrap().status().as_u16()).unwrap() };
        let door = tokio::net::TcpListener::bind(addr).await.unwrap();
        tokio::spawn(async move { axum::serve(door, Router::new().route("/run/follow", get(asked)).route("/run", post(run))).await.unwrap() });
        let status = r.tick(10).await;
        assert_eq!((sent_to_main(&r.fake), r.live()), (vec!["v903 hand".to_owned()], "v903".to_owned()), "{status}");
    }

    #[tokio::test]
    async fn a_plan_that_was_sent_and_redirected_to_a_closed_port_is_not_sent_again() {
        let mut r = Rail::new("rail-redirect").await;
        r.merge("v902", 12).await;
        r.run(89).await;
        let (addr, nobody) = (closed_door(), closed_door());
        r.runner_at(addr);
        let sent = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let counted = sent.clone();
        let run = move || async move {
            counted.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
            (StatusCode::TEMPORARY_REDIRECT, [("location", format!("http://{nobody}/run"))])
        };
        let door = tokio::net::TcpListener::bind(addr).await.unwrap();
        tokio::spawn(async move { axum::serve(door, Router::new().route("/run", post(run))).await.unwrap() });
        assert!(r.tick(60).await.starts_with("failed v902 (runner refused)"));
        r.run(3).await;
        assert_eq!(sent.load(std::sync::atomic::Ordering::SeqCst), 1);
    }

    #[tokio::test]
    async fn a_hotfix_waits_for_a_runner_that_refuses_the_connection() {
        let mut r = Rail::new("rail-refused-hotfix").await;
        r.fake.lock().unwrap().labelled = vec![12];
        r.merge("v902", 12).await;
        r.tick(30).await;
        let addr = closed_door();
        let site = r.runner_at(addr);
        assert_eq!(r.tick(60).await, "runner is away, v902 waits");
        open_door(addr, site).await;
        assert_eq!(r.tick(10).await, "promoted v902 from v901 as a hotfix");
        assert_eq!(r.runs(), 1);
    }

    #[tokio::test]
    async fn an_error_after_the_plan_was_sent_never_sends_it_again() {
        let mut r = Rail::new("rail-cut").await;
        r.merge("v902", 12).await;
        r.run(89).await;
        let addr = closed_door();
        r.runner_at(addr);
        let door = tokio::net::TcpListener::bind(addr).await.unwrap();
        let got = Arc::new(std::sync::Mutex::new(Vec::<String>::new()));
        let kept = got.clone();
        tokio::spawn(async move {
            while let Ok((mut came, _)) = door.accept().await {
                let sent = sent_to(&mut came).await;
                kept.lock().unwrap().push(sent);
            }
        });
        assert_eq!(r.tick(60).await, "failed v902 (runner is unreachable), live left as the runner left it");
        assert_eq!(r.tick(10).await, "v902 failed (runner is unreachable), waits for a newer build");
        r.run(130).await;
        let got = got.lock().unwrap();
        assert_eq!((got.len(), got[0].contains("\"op\":\"promote\"")), (1, true), "the next train does not send it either");
        assert_eq!(state_file(&r)["live_top"], "v902");
    }

    #[tokio::test]
    async fn a_second_roll_that_is_refused_is_not_a_train_that_never_left() {
        let mut r = Rail::new("rail-second-roll").await;
        r.merge("v902", 12).await;
        r.run(89).await;
        let addr = closed_door();
        r.runner_at(addr);
        r.app.slots.set_landed(Arc::new(|_, _| Box::pin(async { Err("1 of 2 instances not on v902".to_owned()) })));
        answer_once_then_close(addr, || {}).await;
        assert_eq!(r.tick(60).await, "failed v902 (1 of 2 instances not on v902; the second roll failed: runner is unreachable), live left as the runner left it");
        assert!(r.tick(10).await.ends_with(", waits for a newer build"));
        assert_eq!(state_file(&r)["live_top"], "v902");
    }

    #[tokio::test]
    async fn a_rollback_the_runner_refuses_is_still_told_as_failed() {
        let mut r = Rail::new("rail-refused-back").await;
        r.merge("v902", 12).await;
        r.run(89).await;
        r.fake.lock().unwrap().news_down = true;
        let addr = closed_door();
        r.runner_at(addr);
        let fake = r.fake.clone();
        answer_once_then_close(addr, move || fake.lock().unwrap().live = "v902".into()).await;
        let status = r.tick(60).await;
        assert!(status.starts_with("v902 failed its check (") && status.ends_with(") and the rollback to v901 failed (runner is unreachable)"), "{status}");
        assert_eq!(r.app.slots.live_status()["last"]["action"], "rollback failed");
        assert_eq!(state_file(&r)["current"]["main"]["failed"], true);
    }

    #[tokio::test]
    async fn stats_waits_for_a_train_only_in_the_last_ten_minutes() {
        let r = Rail::new("rail-stats").await;
        let leaves = |mins: i64| {
            r.app.slots.change_train(|t| t.board.leaves = if mins == 0 { String::new() } else { (Utc::now() + TimeDelta::minutes(mins)).to_rfc3339() });
            stats_waits_for(&r.app, "v901")
        };
        assert_eq!((leaves(100), leaves(5), leaves(0)), (None, Some("the next live train"), None), "far, near and no train");
    }

    #[tokio::test]
    async fn public_health_shows_the_train_and_nothing_else() {
        let r = Rail::new("rail-health").await;
        r.app.slots.change_train(|t| t.moved("rollback", "v901", "v902", "secret words", Utc::now()));
        let stats = serve(router(r.app.clone())).await;
        let public: Value = reqwest::get(format!("{stats}/health")).await.unwrap().json().await.unwrap();
        assert!(!public.to_string().contains("secret words"));
        let t = public["live_train"].as_object().unwrap();
        assert_eq!(t.keys().map(String::as_str).collect::<BTreeSet<_>>(), BTreeSet::from(["on", "every_hours", "min_beta_minutes", "next_at", "next_version", "changes", "waiting", "last", "late_since"]));
        assert_eq!(t["last"].as_object().unwrap().keys().map(String::as_str).collect::<BTreeSet<_>>(), BTreeSet::from(["at", "version", "kind", "from"]));
        assert_eq!((t["on"].as_bool(), t["every_hours"].as_u64(), t["min_beta_minutes"].as_u64()), (Some(true), Some(2), Some(20)));
        assert!(t["next_at"].as_str().is_some_and(|a| a.parse::<DateTime<Utc>>().is_ok()));
        r.app.slots.set_trains(None);
        let off: Value = reqwest::get(format!("{stats}/health")).await.unwrap().json().await.unwrap();
        assert_eq!((off["live_train"]["on"].as_bool(), off["live_train"]["waiting"].as_str()), (Some(false), Some("trains are off")));
    }

    #[tokio::test]
    async fn with_trains_off_live_follows_after_one_minute_as_before() {
        let mut r = Rail::new("rail-off").await;
        Arc::get_mut(&mut r.app.cfg).unwrap().live.trains = None;
        r.app.slots.set_trains(None);
        r.merge("v902", 12).await;
        assert!(r.tick(10).await.starts_with("promotes v902 at "));
        assert_eq!(r.tick(60).await, "promoted v902 from v901");
    }

    #[tokio::test]
    async fn a_build_that_passed_on_beta_goes_live_after_beta_moved_on() {
        let fake = site("v877", "v868");
        fake.lock().unwrap().target = Some("v874".into());
        let base = fake_site(fake.clone()).await;
        let (app, dir) = live_app(&fake, &base, "moved-on");
        let mut watch = ready("v874");
        live_tick(&app, &mut watch).await;
        let runs = fake.lock().unwrap().runs.clone();
        assert_eq!(runs.len(), 1, "{:?}", app.slots.live_status());
        assert_eq!((runs[0]["version"].as_str(), runs[0]["from"].as_str()), (Some("v874"), Some("v868")));
        assert_eq!(app.slots.live_status()["status"].as_str(), Some("promoted v874 from v868"));
        live_tick(&app, &mut watch).await;
        assert_eq!(fake.lock().unwrap().runs.len(), 1);
        let status = app.slots.live_status()["status"].as_str().unwrap_or_default().to_owned();
        assert!(status.starts_with("promotes v877 at ") && status.ends_with("Z, healthy 0m of 1m"), "{status}");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn beta_down_while_beta_follows_main_replaces_it_keeps_the_old_build_s_clock() {
        let fake = site("v883", "v882");
        fake.lock().unwrap().target = Some("v883".into());
        let base = fake_site(fake.clone()).await;
        let (app, dir) = live_app(&fake, &base, "replacing");
        let mut watch = crate::live_follow::Watch::healthy_since("v883", Utc::now() - TimeDelta::seconds(crate::live_follow::WINDOW_SECS - 30));
        app.slots.set_follow(true);
        assert!(matches!(crate::slot_ctl::follow_main(&app.slots, "v884").await, crate::slot_ctl::Followed::Deployed(_)));
        fake.lock().unwrap().beta = "v884".into();
        fake.lock().unwrap().beta_down = true;
        live_check(&app, &mut watch, Utc::now()).await;
        assert_eq!(fake.lock().unwrap().runs.len(), 1, "only the beta deploy ran");
        let (status, ..) = live_check(&app, &mut watch, Utc::now() + TimeDelta::seconds(45)).await;
        assert_eq!(status, "promoted v883 from v882");
        let runs = fake.lock().unwrap().runs.clone();
        assert_eq!((runs[1]["op"].as_str(), runs[1]["version"].as_str()), (Some("promote"), Some("v883")));
        let mut watch = crate::live_follow::Watch::healthy_since("v884", Utc::now() - TimeDelta::seconds(crate::live_follow::WINDOW_SECS - 30));
        let (status, ..) = live_check(&app, &mut watch, Utc::now() + TimeDelta::seconds(crate::live_follow::REPLACE_GRACE_SECS + 5)).await;
        assert!(status.starts_with("beta unhealthy (beta health "), "{status}");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn beta_health_naming_the_live_version_still_promotes_the_deployed_beta() {
        let fake = site("v866", "v863");
        let base = fake_site(fake.clone()).await;
        let (app, dir) = live_app(&fake, &base, "stale-health");
        fake.lock().unwrap().beta_health = Some("v863".into());
        let mut watch = ready("v866");
        live_tick(&app, &mut watch).await;
        let runs = fake.lock().unwrap().runs.clone();
        assert_eq!(runs.len(), 1, "{:?}", app.slots.live_status());
        assert_eq!((runs[0]["op"].as_str(), runs[0]["version"].as_str(), runs[0]["from"].as_str()), (Some("promote"), Some("v866"), Some("v863")));
        assert_eq!(app.slots.live_status()["status"].as_str(), Some("promoted v866 from v863"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn failed_beta_record_with_previous_version_still_promotes_it() {
        let fake = site("v866", "v863");
        let base = fake_site(fake.clone()).await;
        let (app, dir) = live_app(&fake, &base, "failed-beta-keeps-version");
        app.slots.put_failed_for_test(crate::slot_ctl::FOLLOWER, "v866");
        fake.lock().unwrap().beta_health = Some("v863".into());
        let mut watch = ready("v866");
        live_tick(&app, &mut watch).await;
        let runs = fake.lock().unwrap().runs.clone();
        assert_eq!(runs.len(), 1, "{:?}", app.slots.live_status());
        assert_eq!((runs[0]["op"].as_str(), runs[0]["version"].as_str(), runs[0]["from"].as_str()), (Some("promote"), Some("v866"), Some("v863")));
        assert_eq!(app.slots.live_status()["status"].as_str(), Some("promoted v866 from v863"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn no_beta_deploy_on_record_promotes_nothing() {
        let fake = site("v902", "v901");
        let base = fake_site(fake.clone()).await;
        let (app, dir) = live_app(&fake, &base, "no-record");
        std::fs::remove_file(dir.join("slot-state.json")).unwrap();
        live_tick(&app, &mut ready("v902")).await;
        assert!(fake.lock().unwrap().runs.is_empty());
        assert_eq!(app.slots.live_status()["status"].as_str(), Some("beta unhealthy (no beta deploy on record), its 1m start again"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn admin_and_blog_go_along_only_when_their_folders_changed() {
        for (files, admin, blog) in [
            (vec![file("admin/web/src/app.tsx", "modified")], true, false),
            (vec![file("blog/web/index.html", "modified")], false, true),
            (vec![file("admin/api/src/main.rs", "modified"), file("blog/api/src/main.rs", "modified")], true, true),
        ] {
            let fake = site("v902", "v901");
            fake.lock().unwrap().files = files;
            let base = fake_site(fake.clone()).await;
            let (app, dir) = live_app(&fake, &base, &format!("side-{admin}-{blog}"));
            live_tick(&app, &mut ready("v902")).await;
            let runs = fake.lock().unwrap().runs.clone();
            assert_eq!(runs.len(), 1);
            let services = sent_services(&runs[0]);
            assert_eq!(services.iter().any(|s| s == "admin-web") && services.iter().any(|s| s == "admin-api"), admin, "{services:?}");
            assert_eq!(services.iter().any(|s| s == "blog"), blog, "{services:?}");
            assert!(!services.iter().any(|s| s == "voice"));
            let status = app.slots.live_status()["status"].as_str().unwrap().to_owned();
            assert!(status.starts_with("promoted v902 from v901 with "), "{status}");
            let _ = std::fs::remove_dir_all(&dir);
        }
    }

    #[tokio::test]
    async fn a_migration_that_is_not_additive_holds_that_version_until_someone_promotes_it() {
        let fake = site("v902", "v901");
        {
            let mut f = fake.lock().unwrap();
            f.files = vec![file("api/migrations/0004-drop-x.sql", "added")];
            f.sql = "CREATE INDEX a_idx ON a (b);\nALTER TABLE boards DROP COLUMN x;".into();
        }
        let base = fake_site(fake.clone()).await;
        let (app, dir) = live_app(&fake, &base, "held");
        let mut watch = ready("v902");
        live_tick(&app, &mut watch).await;
        assert!(fake.lock().unwrap().runs.is_empty(), "nothing promoted");
        let s = app.slots.live_status();
        assert_eq!((s["held_version"].as_str(), s["held_reason"].as_str()), (Some("v902"), Some("0004-drop-x.sql not additive")));
        assert!(s["status"].as_str().unwrap().contains("api/migrations/0004-drop-x.sql: alter table boards drop column"), "{}", s["status"]);
        let audit = std::fs::read_to_string(dir.join("slot-audit.jsonl")).unwrap();
        assert!(audit.lines().any(|l| l.contains("\"op\":\"hold\"") && l.contains("\"by\":\"auto\"") && l.contains("drop column")));
        live_tick(&app, &mut watch).await;
        assert!(fake.lock().unwrap().runs.is_empty());
        assert_eq!(fake.lock().unwrap().compares, 1, "a held version is not checked again");
        assert!(app.slots.live_status()["status"].as_str().unwrap().starts_with("held v902 (0004-drop-x.sql not additive)"));
        fake.lock().unwrap().live = "v902".into();
        live_tick(&app, &mut watch).await;
        assert_eq!(app.slots.live_status()["held_version"].as_str(), Some(""), "a promote by hand clears the hold");
        fake.lock().unwrap().files = vec![file("api/migrations/0003-dms-pair-index.sql", "modified")];
        fake.lock().unwrap().beta = "v903".into();
        app.slots.put_on_for_test(crate::slot_ctl::FOLLOWER, "v903");
        live_tick(&app, &mut ready("v903")).await;
        assert!(fake.lock().unwrap().runs.is_empty(), "an edited old migration holds too");
        assert_eq!(app.slots.live_status()["held_reason"].as_str(), Some("0003-dms-pair-index.sql was modified"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn an_additive_migration_goes_live() {
        let fake = site("v902", "v901");
        {
            let mut f = fake.lock().unwrap();
            f.files = vec![file("api/migrations/0004-new.sql", "added")];
            f.sql = "CREATE TABLE t (id bigint PRIMARY KEY);\nALTER TABLE boards ADD COLUMN note text;".into();
        }
        let base = fake_site(fake.clone()).await;
        let (app, dir) = live_app(&fake, &base, "additive");
        live_tick(&app, &mut ready("v902")).await;
        assert_eq!(fake.lock().unwrap().runs.len(), 1);
        assert_eq!(fake.lock().unwrap().live, "v902");
        let _ = std::fs::remove_dir_all(&dir);
    }

    fn node_gate(app: &App, base: &str) {
        let (gate, url) = (app.clone(), format!("{base}/node/api/health"));
        app.slots.set_landed(Arc::new(move |slot: String, version: String| {
            let (app, url) = (gate.clone(), url.clone());
            Box::pin(async move {
                if slot != "main" {
                    return Ok(());
                }
                all_on(&[Instance { name: "pc1 api-2".into(), client: app.hooks.clone(), url, image_tag: None }], &version).await
            })
        }));
    }

    #[tokio::test]
    async fn a_node_left_on_the_old_build_rolls_once_more_then_the_promote_fails() {
        let fake = site("v900", "v897");
        {
            let mut f = fake.lock().unwrap();
            f.files = vec![file("api/src/main.rs", "modified")];
            f.node = "v897".into();
            f.node_sticks = 2;
        }
        let base = fake_site(fake.clone()).await;
        let (app, dir) = live_app(&fake, &base, "node-stuck");
        node_gate(&app, &base);
        let mut watch = ready("v900");
        live_tick(&app, &mut watch).await;
        let runs = fake.lock().unwrap().runs.clone();
        assert_eq!(runs.len(), 2, "one more roll, then no rollback: {runs:?}");
        assert!(runs.iter().all(|r| r["version"].as_str() == Some("v900") && r["rollback"].as_bool() != Some(true)));
        let s = app.slots.live_status();
        let why = "1 of 1 instances not on v900: pc1 api-2 on v897, after a second roll";
        assert_eq!((s["failed"].as_bool(), s["error"].as_str(), s["last"]["action"].as_str(), s["last"]["version"].as_str()), (Some(true), Some(why), Some("failed"), Some("v900")));
        live_tick(&app, &mut watch).await;
        assert_eq!(fake.lock().unwrap().runs.len(), 2, "a failed version waits for a newer beta or a promote");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn a_node_on_the_promoted_build_passes_and_a_second_roll_that_lands_passes_too() {
        for (sticks, rolls) in [(0, 1), (1, 2)] {
            let fake = site("v900", "v897");
            {
                let mut f = fake.lock().unwrap();
                f.files = vec![file("api/src/main.rs", "modified")];
                f.node = "v897".into();
                f.node_sticks = sticks;
            }
            let base = fake_site(fake.clone()).await;
            let (app, dir) = live_app(&fake, &base, &format!("node-ok-{sticks}"));
            node_gate(&app, &base);
            let mut watch = ready("v900");
            live_tick(&app, &mut watch).await;
            assert_eq!(fake.lock().unwrap().runs.len(), rolls);
            let s = app.slots.live_status();
            assert_eq!((s["failed"].as_bool(), s["last"]["action"].as_str()), (Some(false), Some("promoted")));
            let _ = std::fs::remove_dir_all(&dir);
        }
    }

    #[test]
    fn every_app_instance_has_its_own_health_port() {
        assert_eq!(instance_port("api"), Some((4000, "/api/health")));
        assert_eq!(instance_port("api-3"), Some((4013, "/api/health")));
        assert_eq!(instance_port("chat"), Some((4100, "/health")));
        assert_eq!(instance_port("chat-2"), Some((4022, "/health")));
        assert_eq!(instance_port("events"), Some((4101, "/health")));
        assert_eq!(instance_port("events-8"), Some((4038, "/health")));
        for none in ["api-9", "agent", "backend", "slot-beta-backend", "api-"] {
            assert_eq!(instance_port(none), None, "{none}");
        }
    }

    #[tokio::test]
    async fn the_node_check_asks_every_running_api_chat_and_events_instance() {
        let app = gated(Gate::new());
        let node = Target { name: "pc1".into(), url: "http://10.66.0.2:4300".into(), token: None, off: false, fleet: true };
        *app.targets.write().unwrap() = Arc::new(vec![node]);
        let c = |service: &str, state: &str, project: &str| Container { name: format!("{service}-pc1"), service: Some(service.into()), project: Some(project.into()), state: state.into(), image: "ghcr.io/o/nodentity-api:v897".into(), ..Default::default() };
        let s = Sample { containers: vec![c("api", "running", "nodentity"), c("api-2", "running", "nodentity"), c("chat", "running", "nodentity"), c("events", "running", "nodentity"), c("events-2", "exited", "nodentity"), c("agent", "running", "nodentity"), c("api", "running", "slot-beta")], ..Default::default() };
        app.metrics.lock().await.insert("pc1".into(), History { latest: Some(s), ..Default::default() });
        let found = node_instances(&app).await;
        assert!(found.iter().all(|i| i.image_tag.as_deref() == Some("v897")));
        let got: Vec<(String, String)> = found.into_iter().map(|i| (i.name, i.url)).collect();
        assert_eq!(
            got,
            vec![
                ("pc1 api".to_owned(), "http://10.66.0.2:4000/api/health".to_owned()),
                ("pc1 api-2".to_owned(), "http://10.66.0.2:4012/api/health".to_owned()),
                ("pc1 chat".to_owned(), "http://10.66.0.2:4100/health".to_owned()),
                ("pc1 events".to_owned(), "http://10.66.0.2:4101/health".to_owned()),
            ]
        );
    }

    #[tokio::test]
    async fn an_instance_without_build_version_is_judged_by_its_image_tag() {
        let base = serve(Router::new().route("/health", get(|| async { Json(json!({ "ok": true, "build": "30b022d" })) }))).await;
        let at = |tag: Option<&str>, url: String| Instance { name: "pc1 chat".into(), client: reqwest::Client::new(), url, image_tag: tag.map(str::to_owned) };
        assert_eq!(all_on(&[at(Some("v900"), format!("{base}/health"))], "v900").await, Ok(()));
        assert_eq!(all_on(&[at(Some("v897"), format!("{base}/health"))], "v900").await, Err("1 of 1 instances not on v900: pc1 chat on v897".into()));
        assert_eq!(all_on(&[at(None, format!("{base}/health"))], "v900").await, Err("1 of 1 instances not on v900: pc1 chat on no build_version".into()));
    }

    #[tokio::test]
    async fn a_failed_check_after_the_promote_rolls_live_back_through_the_same_path() {
        for (stuck, news_down, why) in [(true, false, "live health says v901"), (false, true, "/news answered 500")] {
            let fake = site("v902", "v901");
            {
                let mut f = fake.lock().unwrap();
                f.files = vec![file("admin/web/src/app.tsx", "modified")];
                f.stuck = stuck;
                f.news_down = news_down;
            }
            let base = fake_site(fake.clone()).await;
            let (app, dir) = live_app(&fake, &base, &format!("back-{stuck}"));
            let mut watch = ready("v902");
            live_tick(&app, &mut watch).await;
            let runs = fake.lock().unwrap().runs.clone();
            assert_eq!(runs.len(), 2, "{runs:?}");
            assert_eq!((runs[1]["op"].as_str(), runs[1]["version"].as_str(), runs[1]["from"].as_str(), runs[1]["rollback"].as_bool(), runs[1]["by"].as_str()), (Some("promote"), Some("v901"), Some("v902"), Some(true), Some("auto")));
            assert!(sent_services(&runs[1]).contains(&"admin-web".to_owned()), "admin goes back too");
            let s = app.slots.live_status();
            assert_eq!((s["failed"].as_bool(), s["error"].as_str(), s["last"]["action"].as_str()), (Some(true), Some(why), Some("rolled back")));
            assert_eq!(s["status"].as_str(), Some(format!("rolled back v902 to v901 ({why})").as_str()));
            let audit = std::fs::read_to_string(dir.join("slot-audit.jsonl")).unwrap();
            assert!(audit.lines().any(|l| l.contains("\"op\":\"rollback\"") && l.contains("\"by\":\"auto\"") && l.contains("\"version\":\"v901\"")));
            fake.lock().unwrap().live = "v901".into();
            live_tick(&app, &mut watch).await;
            assert_eq!(fake.lock().unwrap().runs.len(), 2, "a rolled back version is not tried again");
            assert_eq!(app.slots.live_status()["status"].as_str(), Some("v902 rolled back, waits for a newer beta or a promote"));
            let _ = std::fs::remove_dir_all(&dir);
        }
    }

    const LIVE_PAGES: [&str; 6] = ["/live/", "/live/news", "/live/api/news", "/live/api/boards", "/live/board/b", "/live/api/boards/b/threads"];

    async fn promote_with_blips(name: &str, path: &'static str, code: StatusCode, times: usize, settle: Duration) -> (Value, Vec<Value>, usize, Duration) {
        let fake = site("v902", "v901");
        fake.lock().unwrap().blips = vec![(path, code, times)];
        let base = fake_site(fake.clone()).await;
        let (mut app, dir) = live_app(&fake, &base, name);
        let live = &mut Arc::get_mut(&mut app.cfg).unwrap().live;
        live.tries = 24;
        live.settle = settle;
        let started = Instant::now();
        live_tick(&app, &mut ready("v902")).await;
        let took = started.elapsed();
        let status = app.slots.live_status();
        let _ = std::fs::remove_dir_all(&dir);
        let f = fake.lock().unwrap();
        (status, f.runs.clone(), f.asked.iter().filter(|p| *p == path).count(), took)
    }

    #[tokio::test]
    async fn a_page_that_fails_once_or_twice_after_the_promote_keeps_the_new_version() {
        for (i, path) in LIVE_PAGES.into_iter().enumerate() {
            for times in [1, 2] {
                let (status, runs, asked, _) = promote_with_blips(&format!("blip-{i}-{times}"), path, StatusCode::BAD_GATEWAY, times, Duration::ZERO).await;
                assert_eq!(status["status"].as_str(), Some("promoted v902 from v901"), "{path} failed {times} times");
                assert_eq!((runs.len(), asked), (1, times + 1), "{path} failed {times} times");
            }
        }
        let (status, runs, asked, _) = promote_with_blips("blip-body", "/live/api/boards", StatusCode::OK, 1, Duration::ZERO).await;
        assert_eq!((status["status"].as_str(), runs.len(), asked), (Some("promoted v902 from v901"), 1, 2), "one answer without boards is asked again");
    }

    #[tokio::test]
    async fn a_page_that_keeps_failing_rolls_back_after_three_tries() {
        let settle = Duration::from_millis(40);
        for (i, path) in LIVE_PAGES.into_iter().enumerate() {
            let (status, runs, asked, took) = promote_with_blips(&format!("broken-{i}"), path, StatusCode::BAD_GATEWAY, usize::MAX, settle).await;
            let page = path.trim_start_matches("/live");
            assert_eq!(status["status"].as_str(), Some(format!("rolled back v902 to v901 ({page} answered 502)").as_str()));
            assert_eq!((runs.len(), runs[1]["version"].as_str(), runs[1]["rollback"].as_bool(), asked), (2, Some("v901"), Some(true), 3), "{path}");
            assert!(took >= settle * 2, "{path}: waits between tries, took {took:?}");
        }
        let (status, runs, asked, _) = promote_with_blips("broken-body", "/live/api/boards", StatusCode::OK, usize::MAX, Duration::ZERO).await;
        assert_eq!((status["status"].as_str(), runs.len(), asked), (Some("rolled back v902 to v901 (/api/boards lists no board)"), 2, 3));
    }

    async fn checked_app(name: &str, blips: Vec<(&'static str, StatusCode, usize)>, settle: u64) -> (Arc<std::sync::Mutex<FakeSite>>, App, PathBuf) {
        let fake = site("v902", "v901");
        fake.lock().unwrap().blips = blips;
        let base = fake_site(fake.clone()).await;
        let (mut app, dir) = live_app(&fake, &base, name);
        let live = &mut Arc::get_mut(&mut app.cfg).unwrap().live;
        live.tries = 24;
        live.settle = Duration::from_millis(settle);
        (fake, app, dir)
    }

    async fn first_news(fake: &Arc<std::sync::Mutex<FakeSite>>) {
        for _ in 0..5000 {
            if fake.lock().unwrap().asked.iter().any(|p| p == "/live/news") {
                return;
            }
            tokio::time::sleep(Duration::from_millis(2)).await;
        }
        panic!("/live/news was never asked");
    }

    #[tokio::test]
    async fn the_six_pages_share_two_spare_tries_so_a_flaky_version_rolls_back() {
        let once = |pages: &[&'static str]| pages.iter().map(|p| (*p, StatusCode::BAD_GATEWAY, 1)).collect::<Vec<_>>();
        for (pages, want) in [(2, "promoted v902 from v901"), (3, "rolled back v902 to v901 (/api/news answered 502)"), (6, "rolled back v902 to v901 (/api/news answered 502)")] {
            let (_, app, dir) = checked_app(&format!("flaky-{pages}"), once(&LIVE_PAGES[..pages]), 0).await;
            live_tick(&app, &mut ready("v902")).await;
            assert_eq!(app.slots.live_status()["status"].as_str(), Some(want), "{pages} pages failed once");
            let _ = std::fs::remove_dir_all(&dir);
        }
    }

    #[tokio::test]
    async fn no_beta_deploy_or_stats_swap_starts_while_live_is_being_checked() {
        let (fake, app, dir) = checked_app("check-holds", vec![("/live/news", StatusCode::BAD_GATEWAY, usize::MAX)], 100).await;
        app.slots.set_follow(true);
        let mut watch = ready("v902");
        let rivals = async {
            first_news(&fake).await;
            let idle = app.slots.deploys_idle();
            let beta = crate::slot_ctl::follow_main(&app.slots, "v903").await;
            let stats = crate::slot_ctl::ask_stats(&app.slots, "v903", "v902", vec![]).await;
            (idle, matches!(beta, crate::slot_ctl::Followed::Busy), matches!(stats, crate::slot_ctl::StatsAsked::Busy))
        };
        let (_, (idle, beta_waits, stats_waits)) = tokio::join!(live_tick(&app, &mut watch), rivals);
        assert_eq!((idle, beta_waits, stats_waits), (false, true, true));
        assert_eq!(app.slots.live_status()["status"].as_str(), Some("rolled back v902 to v901 (/news answered 502)"));
        assert_eq!(fake.lock().unwrap().live, "v901");
        assert!(app.slots.deploys_idle(), "the check lets go when it ends");
        assert!(matches!(crate::slot_ctl::follow_main(&app.slots, "v903").await, crate::slot_ctl::Followed::Deployed(_)));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn a_failed_check_never_rolls_back_over_what_a_person_promoted_meanwhile() {
        let (fake, app, dir) = checked_app("person-wins", vec![("/live/news", StatusCode::BAD_GATEWAY, usize::MAX)], 100).await;
        let mut watch = ready("v902");
        let person = async {
            first_news(&fake).await;
            crate::slot_ctl::run_live(&app.slots, "v903", "v902", false, false, false).await
        };
        let (_, done) = tokio::join!(live_tick(&app, &mut watch), person);
        assert!(matches!(done, crate::slot_ctl::Promoted::Done));
        let (live, runs) = {
            let f = fake.lock().unwrap();
            (f.live.clone(), f.runs.len())
        };
        assert_eq!((live.as_str(), runs), ("v903", 2));
        let s = app.slots.live_status();
        assert_eq!(s["status"].as_str(), Some("v902 failed its check (/news answered 502), not rolled back, main is on v903 by now"));
        assert_eq!((s["last"]["action"].as_str(), s["last"]["version"].as_str()), (Some("failed"), Some("v902")));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn a_rollback_runs_although_the_record_still_names_the_old_version() {
        let (fake, app, dir) = checked_app("old-record", vec![("/live/news", StatusCode::BAD_GATEWAY, usize::MAX)], 20).await;
        let mut watch = ready("v902");
        let record = async {
            first_news(&fake).await;
            app.slots.put_on_for_test("main", "v901");
        };
        tokio::join!(live_tick(&app, &mut watch), record);
        assert_eq!(app.slots.live_status()["status"].as_str(), Some("rolled back v902 to v901 (/news answered 502)"));
        assert_eq!(fake.lock().unwrap().live, "v901");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn a_rollback_waits_out_a_deploy_that_got_in_first() {
        let (fake, app, dir) = checked_app("waits-out", vec![("/live/news", StatusCode::BAD_GATEWAY, usize::MAX)], 5).await;
        let mut watch = ready("v902");
        let deploy = async {
            first_news(&fake).await;
            let _deploying = app.slots.hold_runs_for_test().await;
            tokio::time::sleep(Duration::from_millis(600)).await;
        };
        tokio::join!(live_tick(&app, &mut watch), deploy);
        assert_eq!(app.slots.live_status()["status"].as_str(), Some("rolled back v902 to v901 (/news answered 502)"));
        assert_eq!(fake.lock().unwrap().live, "v901");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[derive(Default)]
    struct EdgeCached {
        broken: bool,
        kept: HashSet<String>,
        asked: Vec<String>,
    }

    async fn edge_cached_site(edge: Arc<std::sync::Mutex<EdgeCached>>) -> String {
        let answer = move |uri: axum::http::Uri| {
            let edge = edge.clone();
            async move {
                let mut e = edge.lock().unwrap();
                e.asked.push(uri.to_string());
                let body = if uri.path() == "/api/health" { json!({ "ok": true, "build_version": "v902" }) } else { json!({ "boards": [{ "slug": "b" }] }) };
                if !uri.path().starts_with("/api/") || uri.path() == "/api/health" {
                    return Json(body).into_response();
                }
                let kept = e.kept.contains(&uri.to_string());
                if e.broken && !kept {
                    return (StatusCode::INTERNAL_SERVER_ERROR, [("x-edge-cache", "MISS")]).into_response();
                }
                let from = if e.broken { "STALE" } else if kept { "EXPIRED" } else { "MISS" };
                e.kept.insert(uri.to_string());
                ([("x-edge-cache", from)], Json(body)).into_response()
            }
        };
        serve(Router::new().fallback(answer)).await
    }

    #[tokio::test]
    async fn a_broken_api_behind_the_edge_cache_fails_the_live_check() {
        let edge = Arc::new(std::sync::Mutex::new(EdgeCached::default()));
        let base = edge_cached_site(edge.clone()).await;
        for path in ["/api/news", "/api/boards", "/api/boards/b/threads"] {
            assert_eq!(reqwest::get(format!("{base}{path}")).await.unwrap().status(), 200);
        }
        let client = quick(false);
        let mut app = gated(Gate::new());
        Arc::get_mut(&mut app.cfg).unwrap().live = LiveCfg { on: true, beta_url: String::new(), live_url: base.clone(), every: LIVE_EVERY, settle: Duration::ZERO, tries: 2, trains: None };
        for _ in 0..3 {
            assert_eq!(live_verify(&app, "v902").await, Ok(()), "a healthy site passes every time");
        }
        edge.lock().unwrap().broken = true;
        let visitor = reqwest::get(format!("{base}/api/boards")).await.unwrap();
        assert_eq!((visitor.status().as_u16(), visitor.headers()["x-edge-cache"].to_str().unwrap()), (200, "STALE"), "a visitor still gets the old copy");
        assert_eq!(live_verify(&app, "v902").await, Err("/api/news answered 500".into()));
        assert_eq!(live_get(&client, &base, "/api/boards").await.map(|_| ()), Err("/api/boards answered 500".into()));
        assert_eq!(live_get(&client, &base, "/api/boards/b/threads").await.map(|_| ()), Err("/api/boards/b/threads answered 500".into()));
        edge.lock().unwrap().broken = false;
        assert_eq!(live_verify(&app, "v902").await, Ok(()));
        let asked: Vec<String> = edge.lock().unwrap().asked.iter().filter(|u| u.contains('?')).cloned().collect();
        assert_eq!(asked.iter().collect::<HashSet<_>>().len(), asked.len(), "no address is asked for twice");
    }

    #[tokio::test]
    async fn an_old_copy_from_the_edge_cache_fails_the_live_check() {
        for (from, want) in [("STALE", Err("/api/boards answered an old copy".to_owned())), ("stale", Err("/api/boards answered an old copy".to_owned())), ("MISS", Ok(())), ("HIT", Ok(())), ("EXPIRED", Ok(())), ("UPDATING", Ok(())), ("REVALIDATED", Ok(())), ("BYPASS", Ok(()))] {
            let base = serve(Router::new().route("/api/boards", get(move || async move { ([("x-edge-cache", from)], Json(json!({}))) }))).await;
            assert_eq!(live_get(&quick(false), &base, "/api/boards").await.map(|_| ()), want, "{from}");
        }
        let base = serve(Router::new().route("/api/boards", get(|| async { Json(json!({})) }))).await;
        assert_eq!(live_get(&quick(false), &base, "/api/boards").await.map(|_| ()), Ok(()), "no cache in front, as on beta");
    }

    #[tokio::test]
    async fn nothing_is_promoted_while_beta_is_unhealthy() {
        let fake = site("v902", "v901");
        fake.lock().unwrap().beta_down = true;
        let base = fake_site(fake.clone()).await;
        let (app, dir) = live_app(&fake, &base, "sick");
        let mut watch = ready("v902");
        live_tick(&app, &mut watch).await;
        assert!(fake.lock().unwrap().runs.is_empty());
        assert_eq!(app.slots.live_status()["status"].as_str(), Some("beta unhealthy (beta health answered 503), its 1m start again"));
        fake.lock().unwrap().beta_down = false;
        live_tick(&app, &mut watch).await;
        assert!(fake.lock().unwrap().runs.is_empty(), "the window starts again after a bad check");
        let mut watch = ready("v902");
        let mut s = Sample { at: Utc::now(), ..Default::default() };
        s.containers = vec![Container { name: "slot-beta-backend".into(), state: "running".into(), health: Some("unhealthy".into()), ..Default::default() }];
        app.metrics.lock().await.insert("node".into(), History { latest: Some(s), ..Default::default() });
        live_tick(&app, &mut watch).await;
        assert!(fake.lock().unwrap().runs.is_empty());
        assert_eq!(app.slots.live_status()["status"].as_str(), Some("beta unhealthy (slot-beta-backend is unhealthy), its 1m start again"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn a_beta_that_lost_storage_waits_only_while_live_has_it() {
        for (name, beta, live, goes) in [
            ("broken", vec![false], Some(true), false),
            ("outage", vec![false], Some(false), true),
            ("blip", vec![false, true], Some(true), true),
            ("fine", vec![true], Some(true), true),
            ("old-live", vec![false], None, true),
        ] {
            let fake = site("v902", "v901");
            fake.lock().unwrap().beta_s3 = beta.into();
            fake.lock().unwrap().live_s3 = live;
            let base = fake_site(fake.clone()).await;
            let (app, dir) = live_app(&fake, &base, &format!("storage-{name}"));
            live_tick(&app, &mut ready("v902")).await;
            assert_eq!(!fake.lock().unwrap().runs.is_empty(), goes, "{name}");
            if !goes {
                assert_eq!(app.slots.live_status()["status"].as_str(), Some("beta unhealthy (beta has no storage, live has it), its 1m start again"));
            }
            let _ = std::fs::remove_dir_all(&dir);
        }
    }

    #[tokio::test]
    async fn a_beta_whose_board_pages_fail_never_promotes_and_starts_its_clock_again() {
        for path in ["/api/boards", "/api/board-threads", "/api/feed"] {
            let fake = site("v883", "v882");
            fake.lock().unwrap().beta_broken = Some(path);
            let base = fake_site(fake.clone()).await;
            let (app, dir) = live_app(&fake, &base, &format!("pages-{}", path.replace('/', "-")));
            let mut watch = ready("v883");
            for _ in 0..3 {
                live_tick(&app, &mut watch).await;
                assert!(fake.lock().unwrap().runs.is_empty(), "{path}");
                assert_eq!(app.slots.live_status()["status"].as_str(), Some(format!("beta unhealthy (beta {path} answered 500), its 1m start again").as_str()));
            }
            fake.lock().unwrap().beta_broken = None;
            live_tick(&app, &mut watch).await;
            assert!(fake.lock().unwrap().runs.is_empty(), "{path}: the window starts from the first good check");
            let status = app.slots.live_status()["status"].as_str().unwrap_or_default().to_owned();
            assert!(status.starts_with("promotes v883 at ") && status.ends_with("Z, healthy 0m of 1m"), "{status}");
            let _ = std::fs::remove_dir_all(&dir);
        }
    }

    #[tokio::test]
    async fn a_busy_runner_means_try_again_at_the_next_check() {
        let fake = site("v902", "v901");
        let base = fake_site(fake.clone()).await;
        let (app, dir) = live_app(&fake, &base, "busy");
        let held = app.slots.clone();
        let _deploying = held.hold_runs_for_test().await;
        let mut watch = ready("v902");
        live_tick(&app, &mut watch).await;
        assert!(fake.lock().unwrap().runs.is_empty());
        assert_eq!(app.slots.live_status()["status"].as_str(), Some("runner busy, v902 waits"));
        assert_eq!(app.slots.live_status()["last"]["action"].as_str(), Some(""), "a busy runner leaves nothing to wait out");
        live_tick(&app, &mut watch).await;
        assert_eq!(fake.lock().unwrap().compares, 1, "the compare is asked once per pair");
        drop(_deploying);
        live_tick(&app, &mut watch).await;
        let f = fake.lock().unwrap();
        assert_eq!((f.runs.len(), f.compares), (1, 1), "the next free check promotes");
        drop(f);
        let _ = std::fs::remove_dir_all(&dir);
    }

    fn slots_again(app: &mut App, dir: &Path, base: &str) {
        app.slots = crate::slot_ctl::ctl(dir.to_owned(), DEPLOY_TOKEN.into(), format!("{base}/run"), "runner-token-0123456789abcdef0123".into(), Some(app.github.clone()), quick(false));
        app.slots.set_live_on(true);
    }

    async fn promote_by_hand(app: &App, version: &str) {
        assert_eq!(by_hand(app, version).await, 200, "{version} by hand");
    }

    async fn by_hand(app: &App, version: &str) -> u16 {
        let (client, live) = (app.hooks.clone(), app.cfg.live.live_url.clone());
        app.slots.set_released(Arc::new(move |_| {
            let (client, live) = (client.clone(), live.clone());
            Box::pin(async move { crate::slot_ctl::Seen { released: Ok(()), main_on: api_health(&client, &live).await.ok().as_ref().and_then(health_version) } })
        }));
        app.slots.set_changed(changed_gate(app.hooks.clone(), Arc::default(), app.cfg.versions_from.as_deref().map(|base| base.replace("/repos/o/r", "/repos/o/hand"))));
        let stats = serve(router(app.clone())).await;
        let res = reqwest::Client::new().post(format!("{stats}/api/monitor/slots/promote")).header("cookie", reader(app)).json(&json!({ "version": version, "voice": false })).send().await.unwrap();
        res.status().as_u16()
    }

    fn sent_to_main(fake: &Arc<std::sync::Mutex<FakeSite>>) -> Vec<String> {
        fake.lock().unwrap().runs.iter().map(|r| format!("{} {}", r["version"].as_str().unwrap_or(""), r["by"].as_str().unwrap_or("hand"))).collect()
    }

    fn hand_sends(fake: &Arc<std::sync::Mutex<FakeSite>>) -> Vec<Vec<String>> {
        fake.lock().unwrap().runs.iter().filter(|r| r["by"].as_str().is_none()).map(sent_services).collect()
    }

    const HAND_SENDS: [&str; 7] = ["frontend", "api", "chat", "events", "cache", "fleet", "agent"];

    #[tokio::test]
    async fn a_held_version_promoted_by_hand_still_owes_its_admin_or_blog_change() {
        for (path, service, other) in [(ADMIN, "admin-web", "blog"), ("blog/web/index.html", "blog", "admin-web")] {
            let fake = site("v902", "v901");
            {
                let mut f = fake.lock().unwrap();
                f.files = vec![file(path, "modified"), file("api/migrations/0009_x.sql", "added")];
                f.sql = "DROP TABLE x;".into();
                let files = f.files.clone();
                f.hand_pairs.insert("v901...v902", files);
            }
            let base = fake_site(fake.clone()).await;
            let (mut app, dir) = live_app(&fake, &base, &format!("left-out-held-{service}"));
            slots_again(&mut app, &dir, &base);
            app.slots.put_on_for_test("main", "v901");
            live_tick(&app, &mut ready("v902")).await;
            assert!(app.slots.live_status()["status"].as_str().unwrap().starts_with("held v902"));
            promote_by_hand(&app, "v902").await;
            assert_eq!(hand_sends(&fake), [HAND_SENDS], "a promote by hand sends what it always sent");
            let sent = next_live(&app, &fake, "v903", API, None).await;
            assert!(sent.contains(&service.to_owned()), "v903 was sent with {sent:?}, {service} stays on v901 for good");
            assert!(!sent.contains(&other.to_owned()), "{sent:?}");
            assert_eq!(owed(&app), json!({}));
            let sent = next_live(&app, &fake, "v904", API, None).await;
            assert!(!sent.is_empty() && !sent.contains(&service.to_owned()), "paid with v903, v904 was sent with {sent:?}");
            let _ = std::fs::remove_dir_all(&dir);
        }
    }

    #[tokio::test]
    async fn a_reverted_admin_change_leaves_admin_after_a_rollback_by_hand() {
        let fake = site("v902", "v901");
        fake.lock().unwrap().hand_pairs.insert("v901...v902", vec![file(ADMIN, "modified")]);
        let base = fake_site(fake.clone()).await;
        let (mut app, dir) = live_app(&fake, &base, "left-out-revert");
        slots_again(&mut app, &dir, &base);
        assert!(next_live(&app, &fake, "v902", ADMIN, None).await.contains(&"admin-web".to_owned()));
        promote_by_hand(&app, "v901").await;
        assert_eq!(hand_sends(&fake), [HAND_SENDS]);
        let runs = fake.lock().unwrap().runs.len();
        live_tick(&app, &mut ready("v902")).await;
        assert_eq!(app.slots.live_status()["status"].as_str(), Some(UNDONE), "the move back by hand holds");
        assert_eq!(fake.lock().unwrap().runs.len(), runs);
        let sent = next_live(&app, &fake, "v903", API, None).await;
        assert!(sent.contains(&"admin-web".to_owned()), "v903 was sent with {sent:?}, admin still runs the reverted v902");
        assert_eq!((fake.lock().unwrap().live.as_str(), owed(&app)), ("v903", json!({})));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn a_promote_by_hand_across_no_admin_or_blog_change_owes_nothing() {
        let fake = site("v902", "v901");
        fake.lock().unwrap().hand_pairs.insert("v901...v902", vec![file(API, "modified")]);
        let base = fake_site(fake.clone()).await;
        let (mut app, dir) = live_app(&fake, &base, "left-out-none");
        slots_again(&mut app, &dir, &base);
        app.slots.put_on_for_test("main", "v901");
        promote_by_hand(&app, "v902").await;
        assert_eq!(owed(&app), json!({}));
        promote_by_hand(&app, "v901").await;
        assert_eq!(owed(&app), json!({}));
        fake.lock().unwrap().answers.push_back((false, 423, 0));
        assert_eq!(by_hand(&app, "v902").await, 423);
        assert_eq!(owed(&app), json!({}), "a busy runner changes nothing");
        assert_eq!(fake.lock().unwrap().hand_compares.iter().filter(|c| *c != "v901...v902").count(), 0, "always from the older to the newer");
        let sent = next_live(&app, &fake, "v903", API, None).await;
        assert_eq!(sent, HAND_SENDS);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn a_promote_by_hand_that_cannot_be_compared_goes_as_before_and_owes_both() {
        for (what, answers, run) in [
            ("error", (Some(500), None, 0), 200),
            ("diverged", (None, Some("diverged"), 0), 200),
            ("hangs", (None, None, 60_000), 503),
        ] {
            let fake = site("v902", "v901");
            fake.lock().unwrap().hand_answers = answers;
            let base = fake_site(fake.clone()).await;
            let (mut app, dir) = live_app(&fake, &base, &format!("left-out-unsure-{what}"));
            slots_again(&mut app, &dir, &base);
            app.slots.put_on_for_test("main", "v901");
            fake.lock().unwrap().answers.push_back((true, run, 0));
            let asked = Instant::now();
            assert_eq!(by_hand(&app, "v902").await, run, "{what}");
            assert!(asked.elapsed() < Duration::from_secs(8), "{what}: {:?}", asked.elapsed());
            assert_eq!(hand_sends(&fake), [HAND_SENDS], "{what}");
            assert_eq!((fake.lock().unwrap().live.as_str(), owed(&app)), ("v902", json!({ "admin": "v902", "blog": "v902" })), "{what}");
            let sent = next_live(&app, &fake, "v903", API, None).await;
            assert!(sent.contains(&"admin-web".to_owned()) && sent.contains(&"blog".to_owned()), "{what}: {sent:?}");
            assert_eq!(owed(&app), json!({}), "{what}");
            let _ = std::fs::remove_dir_all(&dir);
        }
    }

    #[tokio::test]
    async fn a_stats_restart_in_the_middle_of_a_promote_by_hand_owes_both() {
        let fake = site("v902", "v901");
        fake.lock().unwrap().answers.push_back((true, 200, 300));
        let base = fake_site(fake.clone()).await;
        let (mut app, dir) = live_app(&fake, &base, "left-out-cut-off");
        slots_again(&mut app, &dir, &base);
        app.slots.put_on_for_test("main", "v901");
        let own = app.clone();
        let run = tokio::spawn(async move { by_hand(&own, "v902").await });
        let path = dir.join("slot-state.json");
        let mut mid = String::new();
        wait_for("the run", || {
            mid = std::fs::read_to_string(&path).unwrap_or_default();
            mid.contains("\"pending\":true")
        })
        .await;
        assert_eq!(run.await.unwrap(), 200);
        assert_eq!(owed(&app), json!({}));
        std::fs::write(&path, mid).unwrap();
        slots_again(&mut app, &dir, &base);
        assert_eq!(owed(&app), json!({ "admin": "v902", "blog": "v902" }));
        let sent = next_live(&app, &fake, "v903", API, None).await;
        assert!(sent.contains(&"admin-web".to_owned()) && sent.contains(&"blog".to_owned()), "{sent:?}");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn a_failed_admin_step_a_move_back_by_hand_and_the_next_version_pay_every_debt() {
        for back_first in [true, false] {
            let fake = site("v902", "v901");
            fake.lock().unwrap().hand_pairs.insert("v901...v902", vec![file(ADMIN, "modified")]);
            let base = fake_site(fake.clone()).await;
            let (mut app, dir) = live_app(&fake, &base, &format!("left-out-failed-{back_first}"));
            slots_again(&mut app, &dir, &base);
            next_live(&app, &fake, "v902", ADMIN, STEP_FAILED).await;
            assert_eq!(owed(&app), json!({ "admin": "v902" }));
            let last = if back_first {
                promote_by_hand(&app, "v901").await;
                live_tick(&app, &mut ready("v902")).await;
                assert_eq!(fake.lock().unwrap().live, "v901", "held after the move back by hand");
                "v903"
            } else {
                assert!(next_live(&app, &fake, "v903", API, None).await.contains(&"admin-web".to_owned()));
                promote_by_hand(&app, "v902").await;
                assert_eq!(owed(&app), json!({}), "v903 changed nothing in admin");
                live_tick(&app, &mut ready("v903")).await;
                assert_eq!(fake.lock().unwrap().live, "v902", "held after the move back by hand");
                "v904"
            };
            let sent = next_live(&app, &fake, last, API, None).await;
            assert_eq!(sent.contains(&"admin-web".to_owned()), back_first, "{sent:?}");
            assert_eq!((fake.lock().unwrap().live.as_str(), owed(&app)), (last, json!({})));
            let _ = std::fs::remove_dir_all(&dir);
        }
    }

    fn pair(fake: &Arc<std::sync::Mutex<FakeSite>>, spec: &'static str, path: &str) {
        fake.lock().unwrap().hand_pairs.insert(spec, vec![file(path, "modified")]);
    }

    fn compare_fails(fake: &Arc<std::sync::Mutex<FakeSite>>, on: bool) {
        fake.lock().unwrap().hand_answers = (on.then_some(500), None, 0);
    }

    async fn token_deploys(app: &App, version: &str, services: &[&str]) -> u16 {
        let stats = serve(router(app.clone())).await;
        reqwest::Client::new().post(format!("{stats}/api/monitor/slots/deploy")).bearer_auth(DEPLOY_TOKEN).json(&json!({ "slot": "main", "version": version, "services": services })).send().await.unwrap().status().as_u16()
    }

    fn all_runs(fake: &Arc<std::sync::Mutex<FakeSite>>) -> Vec<String> {
        fake.lock().unwrap().runs.iter().map(|r| format!("{} {}{}{}", r["version"].as_str().unwrap_or(""), r["by"].as_str().unwrap_or("hand"), if r["rollback"] == true { " rollback" } else { "" }, if sent_services(r).contains(&"admin-web".to_owned()) { " +admin" } else { "" })).collect()
    }

    async fn moved_back_in_the_check(name: &str, by_hand_first: bool, v902_changes: &'static str, no_answer: bool, moved: bool) {
        let fake = site("v901", "v900");
        pair(&fake, "v900...v901", ADMIN);
        pair(&fake, "v901...v902", v902_changes);
        let base = fake_site(fake.clone()).await;
        let (mut app, dir) = live_app(&fake, &base, name);
        slots_again(&mut app, &dir, &base);
        {
            let live = &mut Arc::get_mut(&mut app.cfg).unwrap().live;
            live.settle = Duration::from_millis(150);
            live.tries = 10;
        }
        app.slots.put_on_for_test("main", "v900");
        if by_hand_first {
            promote_by_hand(&app, "v901").await;
        } else {
            next_live(&app, &fake, "v901", ADMIN, STEP_FAILED).await;
        }
        assert_eq!(owed(&app), json!({ "admin": "v901" }));
        {
            let mut f = fake.lock().unwrap();
            f.news_down = true;
            f.asked.clear();
        }
        compare_fails(&fake, no_answer);
        let person = async {
            first_news(&fake).await;
            if moved {
                promote_by_hand(&app, "v901").await;
            }
        };
        let (sent, ()) = tokio::join!(next_live(&app, &fake, "v902", v902_changes, None), person);
        assert!(sent.contains(&"admin-web".to_owned()));
        let runs = all_runs(&fake);
        let debt = owed(&app);
        fake.lock().unwrap().news_down = false;
        compare_fails(&fake, false);
        let sent = next_live(&app, &fake, "v903", API, None).await;
        let _ = std::fs::remove_dir_all(&dir);
        let admin_went_back = runs.last().unwrap().ends_with("rollback +admin");
        assert!(!admin_went_back || sent.contains(&"admin-web".to_owned()), "admin is back on v900, live is on v903 and nothing is owed: {runs:?} {debt}");
    }

    #[tokio::test]
    async fn a_refused_promote_by_hand_in_the_check_keeps_the_debt_a_failed_rollback_needs() {
        for person in [false, true] {
            let fake = site("v902", "v901");
            pair(&fake, "v902...v903", API);
            let base = fake_site(fake.clone()).await;
            let (mut app, dir) = live_app(&fake, &base, &format!("left-out-refused-{person}"));
            slots_again(&mut app, &dir, &base);
            {
                let live = &mut Arc::get_mut(&mut app.cfg).unwrap().live;
                live.settle = Duration::from_millis(150);
                live.tries = 10;
            }
            app.slots.put_on_for_test("main", "v901");
            fake.lock().unwrap().news_down = true;
            let moves = async {
                first_news(&fake).await;
                if person {
                    {
                        let mut f = fake.lock().unwrap();
                        f.refusal = None;
                        f.answers.push_back((false, 503, 100));
                    }
                    assert_eq!(by_hand(&app, "v903").await, 503);
                }
                let mut f = fake.lock().unwrap();
                f.refusal = Some("the main deploy is done but admin did not deploy");
                f.answers.push_back((true, 503, 0));
            };
            tokio::join!(next_live(&app, &fake, "v902", ADMIN, None), moves);
            let (runs, debt) = (all_runs(&fake), owed(&app));
            fake.lock().unwrap().news_down = false;
            let sent = next_live(&app, &fake, "v904", API, None).await;
            assert!(sent.contains(&"admin-web".to_owned()), "person {person}: admin still runs v902, live came from v901: {runs:?} {debt}");
            let _ = std::fs::remove_dir_all(&dir);
        }
    }

    #[tokio::test]
    async fn an_older_admin_by_token_does_not_pay_a_newer_one_left_out_by_hand() {
        let fake = site("v902", "v901");
        pair(&fake, "v902...v905", ADMIN);
        let base = fake_site(fake.clone()).await;
        let (mut app, dir) = live_app(&fake, &base, "left-out-token");
        slots_again(&mut app, &dir, &base);
        next_live(&app, &fake, "v902", ADMIN, STEP_FAILED).await;
        promote_by_hand(&app, "v905").await;
        assert_eq!(token_deploys(&app, "v903", &["admin-web", "admin-api"]).await, 200);
        let sent = next_live(&app, &fake, "v906", API, None).await;
        let _ = std::fs::remove_dir_all(&dir);
        assert!(sent.contains(&"admin-web".to_owned()), "admin is on v903, the change of v905 never goes");
    }

    #[tokio::test]
    async fn a_debt_out_of_tries_goes_with_the_next_version_when_a_promote_by_hand_cannot_be_compared() {
        let fake = site("v902", "v902");
        compare_fails(&fake, true);
        let base = fake_site(fake.clone()).await;
        let (mut app, dir) = live_app(&fake, &base, "left-out-tries");
        slots_again(&mut app, &dir, &base);
        std::fs::write(dir.join("slot-state.json"), json!({ "current": { "main": { "version": "v902", "by": "auto", "at": "2026-12-22T00:00:00+00:00" } }, "owed": { "admin": { "version": "v898", "tries": 4, "at": Utc::now().to_rfc3339() } } }).to_string()).unwrap();
        promote_by_hand(&app, "v905").await;
        let sent = next_live(&app, &fake, "v906", API, None).await;
        let _ = std::fs::remove_dir_all(&dir);
        assert!(sent.contains(&"admin-web".to_owned()), "v905 may have changed admin, v906 went with {sent:?}");
    }

    #[tokio::test]
    async fn a_promote_by_hand_after_live_moved_outside_stats_still_owes_admin() {
        let mut lost = vec![];
        for to in ["v901", "v902"] {
            let fake = site("v903", "v903");
            pair(&fake, "v901...v902", API);
            pair(&fake, "v901...v903", ADMIN);
            pair(&fake, "v902...v903", ADMIN);
            let base = fake_site(fake.clone()).await;
            let (mut app, dir) = live_app(&fake, &base, &format!("left-out-outside-{to}"));
            slots_again(&mut app, &dir, &base);
            app.slots.put_on_for_test("main", "v901");
            promote_by_hand(&app, to).await;
            let sent = next_live(&app, &fake, "v904", API, None).await;
            let _ = std::fs::remove_dir_all(&dir);
            if !sent.contains(&"admin-web".to_owned()) {
                lost.push(to);
            }
        }
        assert!(lost.is_empty(), "admin runs v903, v904 took it out again, not sent after {lost:?}");
    }

    #[tokio::test]
    async fn a_move_back_by_hand_during_the_check_never_loses_an_older_admin_debt() {
        let one = |i: usize, by_hand_first: bool, path: &'static str, no_answer: bool, moved: bool| async move { moved_back_in_the_check(&format!("left-out-mid-check-{i}"), by_hand_first, path, no_answer, moved).await };
        tokio::join!(one(0, false, API, false, true), one(1, true, API, false, true), one(2, true, API, true, true), one(3, true, ADMIN, false, true), one(4, false, ADMIN, false, true), one(5, true, API, false, false), one(6, true, ADMIN, false, false));
    }

    const UNDONE: &str = "v902 rolled back, waits for a newer beta or a promote";

    const BROKEN: (&str, StatusCode, usize) = ("/live/news", StatusCode::BAD_GATEWAY, usize::MAX);

    async fn wait_for(what: &str, mut done: impl FnMut() -> bool) {
        for _ in 0..1500 {
            if done() {
                return;
            }
            tokio::time::sleep(Duration::from_millis(4)).await;
        }
        panic!("{what} never came");
    }

    async fn stop_while_checking(fake: &Arc<std::sync::Mutex<FakeSite>>, app: &App) {
        let own = app.clone();
        let check = tokio::spawn(async move { live_tick(&own, &mut ready("v902")).await });
        first_news(fake).await;
        check.abort();
        let _ = check.await;
        assert_eq!(app.slots.live_status()["last"]["action"].as_str(), Some("started"));
        assert_eq!(fake.lock().unwrap().live, "v902");
        assert_eq!(sent_to_main(fake), ["v902 auto"]);
    }

    async fn cut_off(name: &str, blips: Vec<(&'static str, StatusCode, usize)>) -> (Arc<std::sync::Mutex<FakeSite>>, App, PathBuf, String) {
        let (fake, mut app, dir) = checked_app(name, vec![BROKEN], 60).await;
        fake.lock().unwrap().files = vec![file("admin/web/src/app.tsx", "modified")];
        let base = app.cfg.live.live_url.trim_end_matches("/live").to_owned();
        slots_again(&mut app, &dir, &base);
        stop_while_checking(&fake, &app).await;
        {
            let mut f = fake.lock().unwrap();
            f.asked.clear();
            f.blips = blips;
        }
        slots_again(&mut app, &dir, &base);
        (fake, app, dir, base)
    }

    async fn restarted(app: &App) -> Value {
        let running = tokio::spawn(live_loop(app.clone()));
        let before = app.slots.live_status()["at"].clone();
        wait_for("the first check after the restart", || app.slots.live_status()["at"] != before).await;
        running.abort();
        let _ = running.await;
        app.slots.live_status()
    }

    async fn admin_step_fails(name: &str, blips: Vec<(&'static str, StatusCode, usize)>) -> (Arc<std::sync::Mutex<FakeSite>>, App, PathBuf, String) {
        let (fake, mut app, dir) = checked_app(name, blips, 20).await;
        {
            let mut f = fake.lock().unwrap();
            f.files = vec![file("admin/web/src/app.tsx", "modified")];
            f.answers.push_back((true, 503, 0));
        }
        let base = app.cfg.live.live_url.trim_end_matches("/live").to_owned();
        slots_again(&mut app, &dir, &base);
        (fake, app, dir, base)
    }

    fn beta_moves_to(fake: &Arc<std::sync::Mutex<FakeSite>>, app: &App, version: &str) {
        fake.lock().unwrap().beta = version.into();
        app.slots.put_on_for_test(crate::slot_ctl::FOLLOWER, version);
    }

    #[tokio::test]
    async fn live_pages_are_checked_also_when_only_the_admin_step_failed() {
        for sick in [false, true] {
            let (fake, app, dir, _) = admin_step_fails(&format!("side-broken-{sick}"), vec![BROKEN]).await;
            fake.lock().unwrap().sick_on = sick.then_some("v902");
            for _ in 0..3 {
                live_tick(&app, &mut ready("v902")).await;
            }
            let s = app.slots.live_status();
            assert_eq!((fake.lock().unwrap().live.as_str(), s["last"]["action"].as_str(), s["last"]["error"].as_str()), ("v901", Some("rolled back"), Some("runner refused; /news answered 502")), "{s}");
            assert_eq!(sent_to_main(&fake), ["v902 auto", "v901 auto"], "one rollback, never a loop");
            let back = fake.lock().unwrap().runs[1].clone();
            assert_eq!((back["rollback"].as_bool(), back["from"].as_str()), (Some(true), Some("v902")));
            fake.lock().unwrap().blips.clear();
            beta_moves_to(&fake, &app, "v903");
            live_tick(&app, &mut ready("v903")).await;
            assert_eq!((fake.lock().unwrap().live.as_str(), app.slots.live_status()["last"]["action"].as_str()), ("v903", Some("promoted")));
            let _ = std::fs::remove_dir_all(&dir);
        }
    }

    #[tokio::test]
    async fn a_failed_admin_step_with_good_pages_stays_failed_and_the_next_version_goes() {
        let (hook, posts) = fake_hook().await;
        let (fake, mut app, dir, _) = admin_step_fails("side-good", vec![("/live/news", StatusCode::BAD_GATEWAY, 1)]).await;
        hooked(&mut app, &dir, &hook);
        for _ in 0..3 {
            live_tick(&app, &mut ready("v902")).await;
        }
        let s = app.slots.live_status();
        assert_eq!((s["last"]["action"].as_str(), s["last"]["version"].as_str(), s["last"]["from"].as_str(), s["last"]["error"].as_str(), s["failed"].as_bool()), (Some("failed"), Some("v902"), Some("v901"), Some("runner refused"), Some(true)));
        assert!(!app.slots.live_state().unchecked);
        assert_eq!((sent_to_main(&fake), fake.lock().unwrap().asked.iter().filter(|p| *p == "/live/api/boards/b/threads").count()), (vec!["v902 auto".to_owned()], 1), "checked once, left alone");
        let got = settled(&posts, 1).await;
        assert!(got.len() == 1 && got[0].starts_with("live deploy FAILED") && got[0].contains("v902"), "{got:?}");
        {
            let mut f = fake.lock().unwrap();
            f.answers.push_back((true, 503, 0));
            f.blips = vec![BROKEN];
        }
        beta_moves_to(&fake, &app, "v903");
        live_tick(&app, &mut ready("v903")).await;
        assert_eq!(app.slots.live_status()["status"].as_str(), Some("rolled back v903 to v902 (runner refused; /news answered 502)"), "main's record still names v901, live came from v902");
        assert_eq!((sent_to_main(&fake), fake.lock().unwrap().live.as_str()), (vec!["v902 auto".to_owned(), "v903 auto".to_owned(), "v902 auto".to_owned()], "v902"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn a_rollback_that_missed_only_a_last_step_names_it_and_is_a_rollback_only_when_main_is_back() {
        const CACHE: &str = "the main deploy is done but cache did not deploy";
        const BOTH: &str = "the main deploy is done but cache admin did not deploy";
        for (i, (admin, said, moves, node_sticks, back)) in [
            (false, CACHE, true, 0, Some("cache")),
            (true, CACHE, true, 0, Some("cache")),
            (true, BOTH, true, 0, Some("cache and admin")),
            (true, BOTH, true, 1, None),
            (true, BOTH, false, 0, None),
            (true, "runner refused", true, 0, None),
        ]
        .into_iter()
        .enumerate()
        {
            let (fake, app, dir) = checked_app(&format!("side-back-{i}"), vec![BROKEN], 5).await;
            {
                let mut f = fake.lock().unwrap();
                f.files = if admin { vec![file("admin/web/src/app.tsx", "modified")] } else { vec![] };
                f.answers.push_back((true, 200, 0));
                f.answers.push_back((moves, 503, 0));
                f.refusal = Some(said);
            }
            let base = app.cfg.live.live_url.trim_end_matches("/live").to_owned();
            node_gate(&app, &base);
            let mut watch = ready("v902");
            let stick = async {
                first_news(&fake).await;
                fake.lock().unwrap().node_sticks = node_sticks;
            };
            tokio::join!(live_tick(&app, &mut watch), stick);
            let s = app.slots.live_status();
            let (action, error) = match back {
                Some(steps) => ("rolled back", format!("/news answered 502; main is back, but not {steps}")),
                None => ("rollback failed", format!("/news answered 502; rollback to v901 failed: {said}")),
            };
            assert_eq!((s["last"]["action"].as_str(), s["last"]["error"].as_str(), s["failed"].as_bool()), (Some(action), Some(error.as_str()), Some(true)), "case {i}");
            assert_eq!(sent_to_main(&fake), ["v902 auto", "v901 auto"]);
            live_tick(&app, &mut ready("v902")).await;
            assert_eq!(sent_to_main(&fake).len(), 2, "not sent again");
            let _ = std::fs::remove_dir_all(&dir);
        }
    }

    #[tokio::test]
    async fn a_run_whose_answer_was_lost_may_still_be_going_and_is_not_rolled_back() {
        let (fake, mut app, dir) = checked_app("side-lost", vec![("/live/news", StatusCode::BAD_GATEWAY, 3)], 20).await;
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let asked = Arc::new(std::sync::Mutex::new(Vec::<String>::new()));
        let (site, kept) = (fake.clone(), asked.clone());
        tokio::spawn(async move {
            use tokio::io::{AsyncReadExt, AsyncWriteExt};
            loop {
                let (mut s, _) = listener.accept().await.unwrap();
                let mut buf = vec![0u8; 8192];
                let mut got = String::new();
                while !got.contains("\"version\"") || !got.ends_with('}') {
                    let n = s.read(&mut buf).await.unwrap();
                    if n == 0 { break; }
                    got.push_str(&String::from_utf8_lossy(&buf[..n]));
                }
                let body: Value = serde_json::from_str(got.split("\r\n\r\n").nth(1).unwrap_or("")).unwrap_or(Value::Null);
                let v = body["version"].as_str().unwrap_or("").to_owned();
                site.lock().unwrap().live = v.clone();
                kept.lock().unwrap().push(v);
                if kept.lock().unwrap().len() > 1 {
                    let _ = s.write_all(b"HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: 11\r\nconnection: close\r\n\r\n{\"ok\":true}").await;
                }
                drop(s);
            }
        });
        app.slots = crate::slot_ctl::ctl(dir.clone(), DEPLOY_TOKEN.into(), url, "runner-token-0123456789abcdef0123".into(), None, quick(false));
        app.slots.set_live_on(true);
        live_tick(&app, &mut ready("v902")).await;
        let s = app.slots.live_status();
        let _ = std::fs::remove_dir_all(&dir);
        let _ = live_smoke(&app.hooks, &app.cfg.live).await;
        let pages_now = live_smoke(&app.hooks, &app.cfg.live).await;
        assert_eq!((asked.lock().unwrap().clone(), pages_now), (vec!["v902".to_owned()], Ok(())), "{}", s["last"]);
    }

    #[tokio::test]
    async fn a_stats_restart_after_the_rollback_failed_keeps_that_on_record() {
        let mut ends = vec![];
        for code in [200, 503] {
            let (hook, posts) = fake_hook().await;
            let (fake, mut app, dir, base) = admin_step_fails(&format!("side-window-{code}"), vec![BROKEN]).await;
            hooked(&mut app, &dir, &hook);
            node_gate(&app, &base);
            fake.lock().unwrap().answers = [(true, code, 0), (true, 503, 0)].into();
            fake.lock().unwrap().refusal = Some("the main deploy is done but cache did not deploy");
            let looks = Arc::new(tokio::sync::Notify::new());
            let slow = looks.clone();
            slots_again(&mut app, &dir, &base);
            app.slots.set_landed(Arc::new(move |_, version: String| {
                let slow = slow.clone();
                Box::pin(async move {
                    if version == "v901" {
                        slow.notify_one();
                        std::future::pending::<()>().await;
                    }
                    Ok(())
                })
            }));
            let own = app.clone();
            let check = tokio::spawn(async move { live_tick(&own, &mut ready("v902")).await });
            tokio::time::timeout(Duration::from_secs(10), looks.notified()).await.unwrap();
            check.abort();
            let _ = check.await;
            slots_again(&mut app, &dir, &base);
            let s = restarted(&app).await;
            ends.push((code, s["last"]["action"].clone(), s["last"]["error"].clone(), settled(&posts, 1).await));
            let _ = std::fs::remove_dir_all(&dir);
        }
        assert!(ends.iter().all(|(_, action, ..)| action == "rollback failed"), "{ends:#?}");
        assert!(ends.iter().all(|(.., got)| got.len() == 1 && got[0].starts_with("live deploy ROLLBACK FAILED")), "{ends:#?}");
    }

    #[tokio::test]
    async fn one_rollback_after_a_failed_run_gives_one_alert() {
        let mut seen = vec![];
        for code in [200, 503] {
            let (hook, posts) = fake_hook().await;
            let (fake, mut app, dir, _) = admin_step_fails(&format!("side-alert-{code}"), vec![BROKEN]).await;
            fake.lock().unwrap().answers = [(true, code, 0)].into();
            hooked(&mut app, &dir, &hook);
            let other_loops = async {
                first_news(&fake).await;
                follow_alerts(&app, None);
            };
            let mut watch = ready("v902");
            tokio::join!(live_tick(&app, &mut watch), other_loops);
            assert_eq!(app.slots.live_status()["last"]["action"].as_str(), Some("rolled back"));
            seen.push((code, settled(&posts, 2).await));
            let _ = std::fs::remove_dir_all(&dir);
        }
        assert_eq!(seen.iter().map(|(_, p)| p.len()).collect::<Vec<_>>(), [1, 1], "{seen:#?}");
    }

    #[tokio::test]
    async fn a_failed_run_that_left_live_where_it_was_rolls_nothing_back() {
        let (fake, app, dir, _) = admin_step_fails("side-unmoved", vec![BROKEN]).await;
        fake.lock().unwrap().answers = [(false, 503, 0)].into();
        live_tick(&app, &mut ready("v902")).await;
        let s = app.slots.live_status();
        assert_eq!((s["last"]["action"].as_str(), s["last"]["error"].as_str()), (Some("failed"), Some("runner refused")));
        assert_eq!((sent_to_main(&fake), fake.lock().unwrap().live.as_str()), (vec!["v902 auto".to_owned()], "v901"));
        assert!(!fake.lock().unwrap().asked.iter().any(|p| p == "/live/news"));
        assert!(app.slots.deploys_idle());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[derive(Clone)]
    struct Node {
        pages: &'static str,
        apis: Vec<Container>,
        pages_heard: bool,
        apis_heard: bool,
    }

    fn api_on(n: u8, version: &str, state: &str, health: Option<&str>, restarts: u64) -> Container {
        Container { name: format!("api-{n}-pc1"), service: Some(format!("api-{n}")), project: Some("nodentity".into()), state: state.into(), health: health.map(str::to_owned), restarts: Some(restarts), image: format!("ghcr.io/o/nodentity-api:{version}"), ..Default::default() }
    }

    fn node(pages: &'static str, apis: Vec<Container>) -> Node {
        Node { pages, apis, pages_heard: true, apis_heard: true }
    }

    fn old_node() -> Node {
        node("v902", vec![api_on(7, "v901", "running", Some("healthy"), 0)])
    }

    fn dead_node() -> Node {
        node("v902", vec![api_on(7, "v902", "running", Some("unhealthy"), 0), api_on(8, "v902", "restarting", None, 9)])
    }

    async fn report(metrics: &Mutex<HashMap<String, History>>, n: &Node) {
        let now = Utc::now();
        let mut m = metrics.lock().await;
        let old = now - TimeDelta::minutes(10);
        m.insert("prod".into(), History { agent: Some(json!({ "pages": { "current": "ccccccc", "version": n.pages, "scanned_at": if n.pages_heard { now } else { old } } })), ..Default::default() });
        let at = if n.apis_heard { now } else { old };
        m.insert("pc1".into(), History { heard: Some(Heard { at, received: at, containers: n.apis.clone() }), ..Default::default() });
    }

    struct Late {
        fake: Arc<std::sync::Mutex<FakeSite>>,
        app: App,
        dir: PathBuf,
        base: String,
        node: Arc<std::sync::Mutex<Node>>,
        agents: tokio::task::JoinHandle<()>,
    }

    impl Drop for Late {
        fn drop(&mut self) {
            self.agents.abort();
            let _ = std::fs::remove_dir_all(&self.dir);
        }
    }

    const NO_API: (&str, StatusCode, usize) = ("/live/api/health", StatusCode::SERVICE_UNAVAILABLE, usize::MAX);
    const ADMIN_MISSED: &str = "the main deploy is done but admin did not deploy";

    async fn late(name: &str, moved: bool, said: Option<&'static str>, after: Node) -> Late {
        let (fake, mut app, dir, base) = admin_step_fails(&format!("late-{name}"), vec![]).await;
        {
            let mut f = fake.lock().unwrap();
            f.answers = [(moved, 503, 0)].into();
            f.refusal = said;
        }
        Arc::get_mut(&mut app.cfg).unwrap().live.tries = 12;
        let hub = app.targets()[0].clone();
        let pc1 = Target { name: "pc1".into(), url: "http://127.0.0.1:4300".into(), token: None, off: false, fleet: true };
        *app.targets.write().unwrap() = Arc::new(vec![hub, pc1]);
        report(&app.metrics, &Node { pages: "v901", ..after.clone() }).await;
        let node = Arc::new(std::sync::Mutex::new(after));
        let (own, kept, site) = (app.metrics.clone(), node.clone(), fake.clone());
        let agents = tokio::spawn(async move {
            loop {
                let sent = site.lock().unwrap().runs.len();
                let last = site.lock().unwrap().runs.last().map(|r| r["rollback"] == true);
                let mut n = kept.lock().unwrap().clone();
                if sent == 0 || last == Some(true) {
                    n.pages = "v901";
                }
                report(&own, &n).await;
                tokio::time::sleep(Duration::from_millis(5)).await;
            }
        });
        Late { fake, app, dir, base, node, agents }
    }

    impl Late {
        async fn tick(&self) -> Value {
            live_tick(&self.app, &mut ready("v902")).await;
            self.app.slots.live_status()
        }

        fn sick(&self) {
            self.fake.lock().unwrap().blips = vec![NO_API];
        }
    }

    #[tokio::test]
    async fn new_pages_over_the_old_api_after_a_failed_run_go_back_once() {
        let (hook, posts) = fake_hook().await;
        let mut l = late("mixed", false, None, old_node()).await;
        hooked(&mut l.app, &l.dir, &hook);
        let s = l.tick().await;
        assert_eq!((s["last"]["action"].as_str(), s["last"]["error"].as_str()), (Some("rolled back"), Some("runner refused; the pages are on v902, the api is still on v901")), "{s}");
        assert_eq!(sent_to_main(&l.fake), ["v902 auto", "v901 auto"]);
        let back = l.fake.lock().unwrap().runs[1].clone();
        assert_eq!((back["rollback"].as_bool(), back["from"].as_str()), (Some(true), Some("v902")));
        assert!(!sent_services(&back).contains(&"admin-web".to_owned()), "the run stopped before admin, so admin has nothing to take back");
        assert_eq!(owed(&l.app), json!({ "admin": "v902" }));
        while main_on(&l.app).await.as_deref() != Some("v901") {
            tokio::time::sleep(Duration::from_millis(2)).await;
        }
        for _ in 0..4 {
            assert_eq!(l.tick().await["status"].as_str(), Some("v902 rolled back, waits for a newer beta or a promote"));
        }
        assert_eq!(sent_to_main(&l.fake).len(), 2, "never a loop");
        let got = settled(&posts, 2).await;
        assert!(got.len() == 1 && got[0].starts_with("live deploy ROLLED BACK"), "{got:?}");
    }

    #[tokio::test]
    async fn every_api_dead_after_a_failed_run_goes_back_once() {
        let l = late("dead", true, Some(ADMIN_MISSED), dead_node()).await;
        l.sick();
        let s = l.tick().await;
        assert_eq!((s["last"]["action"].as_str(), s["last"]["error"].as_str()), (Some("rolled back"), Some("the main deploy is done but admin did not deploy; the pages are on v902, no api answers")), "{s}");
        assert_eq!((sent_to_main(&l.fake), l.fake.lock().unwrap().live.as_str()), (vec!["v902 auto".to_owned(), "v901 auto".to_owned()], "v901"));
        assert!(sent_services(&l.fake.lock().unwrap().runs[1]).contains(&"admin-web".to_owned()), "the run reached admin, so admin goes back too");
        for _ in 0..3 {
            l.tick().await;
        }
        assert_eq!(sent_to_main(&l.fake).len(), 2);
    }

    #[tokio::test]
    async fn a_failed_run_without_proof_that_live_is_half_out_is_left_alone() {
        let looping = |restarts| api_on(7, "v902", "running", Some("starting"), restarts);
        let old_api = vec![api_on(7, "v901", "running", Some("healthy"), 0)];
        let cases: Vec<(&str, bool, Node)> = vec![
            ("the run failed before the pages went out", false, node("v901", old_api.clone())),
            ("the run failed before the pages went out and no api answers", true, Node { pages: "v901", ..dead_node() }),
            ("the page report is an old one", false, Node { pages_heard: false, ..node("v902", old_api) }),
            ("the page report is an old one and no api answers", true, Node { pages_heard: false, ..dead_node() }),
            ("the container list is an old one", true, Node { apis_heard: false, ..dead_node() }),
            ("no api is on the list", true, node("v902", vec![])),
            ("docker gave the agent no list", false, node("v902", vec![])),
            ("a new api was just made", false, node("v902", vec![api_on(7, "v902", "created", None, 0), api_on(8, "v901", "running", Some("healthy"), 0)])),
            ("the apis run fine, only the way to them is down", true, node("v902", vec![api_on(7, "v902", "running", Some("healthy"), 0)])),
            ("one api runs fine", true, node("v902", vec![api_on(7, "v902", "running", Some("unhealthy"), 0), api_on(8, "v902", "running", Some("healthy"), 0)])),
            ("an api is still starting", true, node("v902", vec![looping(0)])),
            ("the apis were stopped by a person", true, node("v902", vec![api_on(7, "v902", "exited", None, 0), api_on(8, "v902", "exited", None, 0)])),
            ("the dead api is not the new one", true, node("v902", vec![api_on(7, "v902", "restarting", None, 3), api_on(8, "v901", "restarting", None, 3)])),
        ];
        let one = |i: usize, what: &'static str, sick: bool, n: Node| async move {
            let l = late(&format!("alone-{i}"), false, None, n).await;
            if sick {
                l.sick();
            }
            let s = l.tick().await;
            assert_eq!((s["last"]["action"].as_str(), s["last"]["error"].as_str()), (Some("failed"), Some("runner refused")), "{what}");
            assert_eq!(sent_to_main(&l.fake), ["v902 auto"], "{what}");
            assert!(l.app.slots.deploys_idle(), "{what}");
        };
        futures_util::future::join_all(cases.into_iter().enumerate().map(|(i, (what, sick, n))| one(i, what, sick, n))).await;
    }

    #[tokio::test]
    async fn dead_apis_are_not_blamed_on_the_version_when_beta_or_storage_is_down_too() {
        let l = late("beta-down", true, Some(ADMIN_MISSED), dead_node()).await;
        l.sick();
        let asked = Utc::now();
        tokio::time::sleep(Duration::from_millis(40)).await;
        let dead = async |app: &App, version: &str| apis_dead(app, version, node_apis(app, asked).await.unwrap()).await;
        l.fake.lock().unwrap().blips.push(("/beta/api/health", StatusCode::SERVICE_UNAVAILABLE, usize::MAX));
        assert!(!dead(&l.app, "v902").await);
        l.sick();
        assert!(dead(&l.app, "v902").await, "the same list with beta up");
        assert!(!dead(&l.app, "v903").await);
        let base = serve(Router::new().route("/api/health", get(|| async { Json(json!({ "ok": true, "build_version": "v902", "s3": false })) }))).await;
        let mut app = App { metrics: l.app.metrics.clone(), targets: l.app.targets.clone(), ..gated(Gate::new()) };
        Arc::get_mut(&mut app.cfg).unwrap().live.beta_url = base;
        assert!(!dead(&app, "v902").await, "storage is down");
    }

    #[tokio::test]
    async fn a_box_without_an_api_never_blocks_and_one_with_an_api_must_be_heard() {
        let l = late("two-boxes", true, Some(ADMIN_MISSED), dead_node()).await;
        let mut all = l.app.targets().to_vec();
        all.push(Target { name: "laptop".into(), url: "http://127.0.0.1:4301".into(), token: None, off: false, fleet: true });
        *l.app.targets.write().unwrap() = Arc::new(all);
        let asked = Utc::now();
        tokio::time::sleep(Duration::from_millis(40)).await;
        assert!(node_apis(&l.app, asked).await.is_none(), "never heard");
        let last = |service: &str| History { latest: Some(Sample { containers: vec![Container { service: Some(service.into()), state: "running".into(), ..Default::default() }], ..Default::default() }), ..Default::default() };
        l.app.metrics.lock().await.insert("laptop".into(), last("api"));
        assert!(node_apis(&l.app, asked).await.is_none(), "an api there may still serve");
        l.app.metrics.lock().await.insert("laptop".into(), last("blog"));
        assert_eq!(node_apis(&l.app, asked).await.unwrap().len(), 2);
    }

    #[tokio::test]
    async fn a_node_that_was_away_for_the_first_round_is_still_judged_unless_a_newer_version_is_out() {
        for newer in [false, true] {
            let l = late(&format!("away-{newer}"), false, None, Node { apis_heard: false, ..old_node() }).await;
            l.sick();
            if newer {
                l.app.versions.lock().await.list = vec![json!({ "release": "v903" }), json!({ "release": "v902" })];
            }
            let back = async {
                let slots = l.app.slots.clone();
                wait_for("the failed run", || slots.live_status()["last"]["action"] == "failed").await;
                tokio::time::sleep(Duration::from_millis(1100)).await;
                l.fake.lock().unwrap().blips.clear();
                l.node.lock().unwrap().apis_heard = true;
            };
            let (s, ()) = tokio::join!(l.tick(), back);
            assert_eq!(sent_to_main(&l.fake).len(), if newer { 1 } else { 2 }, "{s}");
        }
    }

    #[tokio::test]
    async fn a_new_api_that_is_up_or_starting_is_waited_for_also_when_fleet_is_silent() {
        for state in ["starting", "healthy"] {
            let l = late(&format!("starting-{state}"), false, None, node("v902", vec![api_on(7, "v902", "running", Some(state), 0), api_on(8, "v901", "running", Some("healthy"), 0)])).await;
            l.tick().await;
            assert_eq!(sent_to_main(&l.fake), ["v902 auto"], "{state}");
        }
    }

    #[tokio::test]
    async fn a_run_stopped_at_its_limit_takes_no_admin_back() {
        let l = late("limit", false, Some("stopped after 40 minutes without finishing"), old_node()).await;
        assert_eq!(l.tick().await["last"]["action"].as_str(), Some("rolled back"));
        assert!(!sent_services(&l.fake.lock().unwrap().runs[1]).contains(&"admin-web".to_owned()));
        assert_eq!(owed(&l.app), json!({ "admin": "v902" }));
    }

    #[tokio::test]
    async fn an_api_that_answers_anything_is_not_dead() {
        let sick = serve(Router::new().route("/api/health", get(|| async { (StatusCode::SERVICE_UNAVAILABLE, Json(json!({ "ok": false, "postgres": false }))) }))).await;
        let gone = {
            let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
            format!("http://{}", l.local_addr().unwrap())
        };
        let at = |base: &str| Instance { name: "pc1 api".into(), client: quick(false), url: format!("{base}/api/health"), image_tag: None };
        assert!(silent(vec![at(&gone), at(&gone)]).await);
        assert!(!silent(vec![at(&gone), at(&sick)]).await);
    }

    #[tokio::test]
    async fn a_roll_still_going_on_the_node_is_waited_for() {
        for (ago, back) in [(30, false), (400, true)] {
            let l = late(&format!("rolling-{ago}"), false, None, old_node()).await;
            *l.app.rolls.write().unwrap() = json!({ "active": [{ "machine": "pc1", "service": "api", "k": 1, "n": 3, "phase": "restarting", "instance": 1, "updated": Utc::now().timestamp() - ago }] });
            l.tick().await;
            assert_eq!(sent_to_main(&l.fake).len(), if back { 2 } else { 1 }, "last heard of {ago}s ago");
        }
    }

    #[tokio::test]
    async fn a_half_out_version_that_changes_before_the_rollback_is_left_alone() {
        for (what, how) in [("the api came up", 0), ("the pages went back", 1), ("the page report stopped", 2), ("another version", 3)] {
            let l = late(&format!("changed-{how}"), false, None, old_node()).await;
            let turn = l.app.slots.hold_runs_for_test().await;
            let change = async {
                let slots = l.app.slots.clone();
                wait_for("the failed run", || slots.live_status()["last"]["action"] == "failed").await;
                tokio::time::sleep(Duration::from_millis(900)).await;
                match how {
                    0 => l.fake.lock().unwrap().live = "v902".into(),
                    1 => l.node.lock().unwrap().pages = "v901",
                    2 => l.node.lock().unwrap().pages_heard = false,
                    _ => l.fake.lock().unwrap().live = "v903".into(),
                }
                tokio::time::sleep(Duration::from_millis(50)).await;
                drop(turn);
            };
            let failed = async {
                l.app.slots.write_live(crate::slot_ctl::Live { unchecked: true, ..live_record("failed", "v902", "v901", "runner refused", vec![], ("", "")) });
                l.fake.lock().unwrap().runs.push(json!({ "version": "v902", "by": "auto" }));
                live_finish(&l.app, "v902".into(), "v901".into(), vec![], Some("runner refused".into()), false).await
            };
            let ((status, ..), ()) = tokio::join!(failed, change);
            assert_eq!(sent_to_main(&l.fake), ["v902 auto"], "{what}: {status}");
            assert!(status.contains("the pages are on v902, the api is still on v901") && status.contains("not rolled back"), "{what}: {status}");
        }
    }

    #[tokio::test]
    async fn a_half_out_version_moved_by_hand_is_not_rolled_back() {
        for to in ["v901", "v902", "v903"] {
            let l = late(&format!("hand-{to}"), false, None, old_node()).await;
            let person = async {
                let slots = l.app.slots.clone();
                wait_for("the failed run", || slots.live_status()["last"]["action"] == "failed").await;
                assert_eq!(by_hand(&l.app, to).await, 200);
            };
            let (s, ()) = tokio::join!(l.tick(), person);
            assert_eq!(sent_to_main(&l.fake), ["v902 auto".to_owned(), format!("{to} hand")], "{s}");
            assert_eq!(l.fake.lock().unwrap().live, to);
        }
    }

    #[tokio::test]
    async fn a_half_out_version_is_rolled_back_also_after_a_stats_restart() {
        let mut l = late("restart", false, None, old_node()).await;
        let own = l.app.clone();
        let check = tokio::spawn(async move { live_tick(&own, &mut ready("v902")).await });
        let slots = l.app.slots.clone();
        wait_for("the failed run", || slots.live_status()["last"]["action"] == "failed").await;
        check.abort();
        let _ = check.await;
        let (dir, base) = (l.dir.clone(), l.base.clone());
        slots_again(&mut l.app, &dir, &base);
        let s = restarted(&l.app).await;
        assert_eq!(s["last"]["action"].as_str(), Some("rolled back"), "{s}");
        assert_eq!(sent_to_main(&l.fake), ["v902 auto", "v901 auto"]);
        slots_again(&mut l.app, &dir, &base);
        assert!(l.app.slots.pick_up_check().is_none(), "judged once");
    }

    #[tokio::test]
    async fn a_rollback_to_a_version_that_is_broken_too_ends_there() {
        let l = late("target-broken", false, None, old_node()).await;
        l.fake.lock().unwrap().answers.push_back((false, 503, 0));
        let s = l.tick().await;
        assert_eq!(s["last"]["action"].as_str(), Some("rollback failed"), "{s}");
        for _ in 0..4 {
            l.tick().await;
        }
        assert_eq!(sent_to_main(&l.fake), ["v902 auto", "v901 auto"], "one try, then it waits for a newer version or a person");
    }

    #[tokio::test]
    async fn a_move_by_hand_after_a_failed_admin_step_is_not_undone() {
        for (to, code) in [("v903", 200), ("v902", 200), ("v901", 200), ("v903", 503)] {
            let (fake, app, dir, _) = admin_step_fails(&format!("side-person-{to}-{code}"), vec![BROKEN]).await;
            let person = async {
                first_news(&fake).await;
                fake.lock().unwrap().answers.push_back((true, code, 0));
                assert_eq!(by_hand(&app, to).await, code);
            };
            let mut watch = ready("v902");
            tokio::join!(live_tick(&app, &mut watch), person);
            assert_eq!((sent_to_main(&fake), fake.lock().unwrap().live.as_str()), (vec!["v902 auto".to_owned(), format!("{to} hand")], to), "{to} {code}");
            let s = app.slots.live_status();
            assert!(s["last"]["action"] == "failed" && s["last"]["error"].as_str().is_some_and(|e| e.contains("not rolled back")), "{s}");
            let _ = std::fs::remove_dir_all(&dir);
        }
    }

    async fn stopped_after_a_failed_admin_step(name: &str) -> (Arc<std::sync::Mutex<FakeSite>>, App, PathBuf, String) {
        let (fake, mut app, dir, base) = admin_step_fails(name, vec![BROKEN]).await;
        let own = app.clone();
        let check = tokio::spawn(async move { live_tick(&own, &mut ready("v902")).await });
        first_news(&fake).await;
        check.abort();
        let _ = check.await;
        assert_eq!((app.slots.live_status()["last"]["action"].as_str(), sent_to_main(&fake).len()), (Some("failed"), 1), "failed is on record before the check");
        fake.lock().unwrap().asked.clear();
        slots_again(&mut app, &dir, &base);
        (fake, app, dir, base)
    }

    #[tokio::test]
    async fn a_check_after_a_failed_admin_step_goes_on_after_a_stats_restart() {
        for good in [false, true] {
            let (fake, mut app, dir, base) = stopped_after_a_failed_admin_step(&format!("side-cut-{good}")).await;
            if good {
                fake.lock().unwrap().blips.clear();
            }
            let s = restarted(&app).await;
            let (live, action, error, sent) = if good { ("v902", "failed", "runner refused", 1) } else { ("v901", "rolled back", "runner refused; /news answered 502", 2) };
            assert_eq!((sent_to_main(&fake).len(), fake.lock().unwrap().live.as_str(), s["last"]["action"].as_str(), s["last"]["error"].as_str()), (sent, live, Some(action), Some(error)));
            slots_again(&mut app, &dir, &base);
            assert!(app.slots.pick_up_check().is_none(), "judged once");
            let _ = std::fs::remove_dir_all(&dir);
        }
    }

    #[tokio::test]
    async fn a_failed_run_is_picked_up_three_times_and_never_after_its_rollback_ran_or_a_person_moved_live() {
        let (fake, mut app, dir, base) = stopped_after_a_failed_admin_step("side-cut-loop").await;
        let path = dir.join("slot-state.json");
        let whole: Value = serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
        for n in 1..=4 {
            assert_eq!(app.slots.pick_up_check().is_some(), n <= 3, "start {n}");
            slots_again(&mut app, &dir, &base);
        }
        let s = restarted(&app).await;
        assert_eq!((s["last"]["action"].as_str(), sent_to_main(&fake).len()), (Some("failed"), 1));
        let later = (Utc::now() + TimeDelta::seconds(5)).to_rfc3339();
        let not: [(&str, &dyn Fn(&mut Value)); 5] = [
            ("a rollback that failed since", &|v| v["current"]["main"]["at"] = json!(later)),
            ("a rollback that ended since", &|v| v["current"]["main"]["failed"] = json!(false)),
            ("a run by a person since", &|v| v["current"]["main"]["by"] = json!("billy")),
            ("a later check", &|v| v["live_check"]["at"] = json!(later)),
            ("a state file from the build before", &|v| { v["live"].as_object_mut().unwrap().remove("unchecked"); }),
        ];
        for (what, change) in not {
            let mut state = whole.clone();
            change(&mut state);
            std::fs::write(&path, state.to_string()).unwrap();
            slots_again(&mut app, &dir, &base);
            assert!(app.slots.pick_up_check().is_none(), "{what}");
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn a_check_cut_off_by_a_stats_restart_runs_again_and_rolls_a_broken_version_back() {
        let (hook, posts) = fake_hook().await;
        let (fake, mut app, dir, _) = cut_off("cut-broken", vec![BROKEN]).await;
        hooked(&mut app, &dir, &hook);
        let s = restarted(&app).await;
        assert_eq!((fake.lock().unwrap().live.as_str(), s["last"]["action"].as_str(), s["last"]["error"].as_str()), ("v901", Some("rolled back"), Some("/news answered 502")));
        assert_eq!((s["last"]["version"].as_str(), s["last"]["from"].as_str()), (Some("v902"), Some("v901")));
        assert_eq!(sent_to_main(&fake), ["v902 auto", "v901 auto"]);
        let back = fake.lock().unwrap().runs[1].clone();
        assert_eq!((back["rollback"].as_bool(), back["from"].as_str()), (Some(true), Some("v902")));
        assert!(sent_services(&back).contains(&"admin-web".to_owned()), "admin goes back too");
        live_tick(&app, &mut ready("v902")).await;
        assert_eq!(restarted(&app).await["last"]["action"].as_str(), Some("rolled back"));
        assert_eq!(sent_to_main(&fake).len(), 2, "nothing is sent again, also after another restart");
        let got = settled(&posts, 1).await;
        assert_eq!(got.len(), 1, "{got:?}");
        assert!(got[0].starts_with("live deploy ROLLED BACK") && got[0].contains("v902 to v901"), "{got:?}");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn a_check_cut_off_by_a_stats_restart_runs_again_and_keeps_a_good_version() {
        let (hook, posts) = fake_hook().await;
        let (fake, mut app, dir, _) = cut_off("cut-good", vec![("/live/news", StatusCode::BAD_GATEWAY, 1)]).await;
        hooked(&mut app, &dir, &hook);
        let s = restarted(&app).await;
        assert_eq!((s["last"]["action"].as_str(), s["last"]["version"].as_str(), s["last"]["from"].as_str()), (Some("promoted"), Some("v902"), Some("v901")));
        assert_eq!(sent_to_main(&fake), ["v902 auto"]);
        assert!(fake.lock().unwrap().asked.iter().any(|p| p == "/live/api/boards/b/threads"), "every page is asked");
        assert!(settled(&posts, 0).await.is_empty());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn a_check_picked_up_after_a_restart_never_undoes_a_later_promote() {
        for (i, (by_hand_to, during)) in [("v903", false), ("v903", true), ("v902", true), ("v901", true)].into_iter().enumerate() {
            let (fake, app, dir, _) = cut_off(&format!("cut-person-{i}"), vec![BROKEN]).await;
            app.slots.set_released(Arc::new(|_| Box::pin(async { crate::slot_ctl::Seen { released: Ok(()), main_on: Some("v901".into()) } })));
            if !during {
                promote_by_hand(&app, by_hand_to).await;
            }
            let person = async {
                if during {
                    first_news(&fake).await;
                    promote_by_hand(&app, by_hand_to).await;
                }
            };
            let (s, ()) = tokio::join!(restarted(&app), person);
            assert_eq!(sent_to_main(&fake), ["v902 auto".to_owned(), format!("{by_hand_to} hand")], "{by_hand_to}, during the check: {during}, {s}");
            assert_eq!(fake.lock().unwrap().live, by_hand_to);
            if during {
                assert!(s["last"]["action"] == "failed" && s["last"]["error"].as_str().is_some_and(|e| e.contains("not rolled back")), "{s}");
            }
            let _ = std::fs::remove_dir_all(&dir);
        }
    }

    #[tokio::test]
    async fn a_check_picked_up_after_a_restart_leaves_a_move_made_outside_stats_alone() {
        for moved_to in ["v903", "v900"] {
            let (fake, app, dir, _) = cut_off(&format!("cut-outside-{moved_to}"), vec![BROKEN]).await;
            fake.lock().unwrap().live = moved_to.into();
            let s = restarted(&app).await;
            assert_eq!(sent_to_main(&fake), ["v902 auto"]);
            assert_eq!((s["last"]["action"].as_str(), s["last"]["error"].as_str()), (Some("failed"), Some(format!("live health says {moved_to}, not rolled back, main is on {moved_to} by now").as_str())));
            let _ = std::fs::remove_dir_all(&dir);
        }
        let (fake, mut app, dir, _) = cut_off("cut-outside-dead", vec![("/live/api/health", StatusCode::BAD_GATEWAY, usize::MAX)]).await;
        Arc::get_mut(&mut app.cfg).unwrap().live.tries = 3;
        app.metrics.lock().await.insert("prod".into(), History { agent: Some(json!({ "pages": { "current": "ccccccc", "version": "v903" } })), ..Default::default() });
        restarted(&app).await;
        assert_eq!(sent_to_main(&fake), ["v902 auto"], "the pages name a newer version although its api is down");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn a_check_that_is_cut_off_again_and_again_is_picked_up_three_times() {
        let (hook, posts) = fake_hook().await;
        let (fake, mut app, dir, base) = cut_off("cut-loop", vec![BROKEN]).await;
        hooked(&mut app, &dir, &hook);
        for n in 1..=3 {
            let running = tokio::spawn(live_loop(app.clone()));
            first_news(&fake).await;
            running.abort();
            let _ = running.await;
            fake.lock().unwrap().asked.clear();
            assert_eq!(app.slots.live_state().rechecks, n);
            slots_again(&mut app, &dir, &base);
        }
        assert!(settled(&posts, 0).await.is_empty());
        let s = restarted(&app).await;
        assert!(!fake.lock().unwrap().asked.iter().any(|p| p == "/live/news"), "the fourth start checks nothing");
        assert_eq!((s["last"]["action"].as_str(), sent_to_main(&fake).len()), (Some("started"), 1));
        let got = settled(&posts, 1).await;
        assert!(got.len() == 1 && got[0].starts_with("live deploy CUT OFF") && got[0].contains("v902"), "{got:?}");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn only_a_promote_that_ended_and_was_never_judged_is_picked_up() {
        let (_, app, dir, base) = cut_off("cut-only", vec![BROKEN]).await;
        let path = dir.join("slot-state.json");
        let whole: Value = serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
        let later = (Utc::now() + TimeDelta::seconds(5)).to_rfc3339();
        let picks = |change: &dyn Fn(&mut Value)| {
            let mut state = whole.clone();
            change(&mut state);
            std::fs::write(&path, state.to_string()).unwrap();
            let mut again = app.clone();
            slots_again(&mut again, &dir, &base);
            let picked = again.slots.pick_up_check().is_some();
            assert!(again.slots.deploys_idle() || again.slots.beta_replacing(Utc::now(), 0) || picked);
            picked
        };
        assert!(picks(&|_| ()));
        assert!(picks(&|v| { v["live"].as_object_mut().unwrap().remove("rechecks"); }), "a state file from the build before");
        let not: [(&str, &dyn Fn(&mut Value)); 9] = [
            ("a promote still running", &|v| { v["current"]["main"]["pending"] = json!(true); v["current"]["main"]["asked"] = json!("v902"); v["current"]["main"]["version"] = json!(""); }),
            ("a promote that failed", &|v| v["current"]["main"]["failed"] = json!(true)),
            ("a promote by a person", &|v| v["current"]["main"]["by"] = json!("billy")),
            ("another version on main", &|v| v["current"]["main"]["version"] = json!("v903")),
            ("no main on record", &|v| { v["current"].as_object_mut().unwrap().remove("main"); }),
            ("a main record from before", &|v| v["current"]["main"]["at"] = json!("2020-01-01T00:00:00+00:00")),
            ("a run that was judged", &|v| v["live"]["action"] = json!("promoted")),
            ("a run a later check gave up on", &|v| v["live_check"]["at"] = json!(later)),
            ("no version to go back to", &|v| v["live"]["from"] = json!("")),
        ];
        for (what, change) in not {
            assert!(!picks(change), "{what}");
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn a_picked_up_check_waits_for_a_site_that_is_still_starting() {
        let (fake, app, dir, _) = cut_off("cut-boot", vec![("/live/api/health", StatusCode::BAD_GATEWAY, 40)]).await;
        assert!(app.cfg.live.tries < 40);
        let s = restarted(&app).await;
        assert_eq!((s["last"]["action"].as_str(), sent_to_main(&fake).len()), (Some("promoted"), 1));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn a_picked_up_check_waits_for_pages_that_start_later_than_the_api() {
        let (fake, app, dir, _) = cut_off("cut-again-1", vec![("/live/api/health", StatusCode::BAD_GATEWAY, 5), ("/live/news", StatusCode::BAD_GATEWAY, 6)]).await;
        let s = restarted(&app).await;
        let _ = std::fs::remove_dir_all(&dir);
        assert_eq!(sent_to_main(&fake), ["v902 auto"], "{}", s["status"]);
    }

    #[tokio::test]
    async fn a_picked_up_rollback_looks_again_after_it_waited_for_the_runner() {
        let (fake, app, dir, _) = cut_off("cut-again-2a", vec![BROKEN, ("/run/follow", StatusCode::BAD_GATEWAY, 4)]).await;
        let person = async {
            wait_for("the wait for the runner", || fake.lock().unwrap().asked.iter().any(|p| p == "/run/follow")).await;
            let mut f = fake.lock().unwrap();
            f.live = "v903".into();
            f.blips.retain(|(p, _, _)| *p != "/live/news");
        };
        let (s, ()) = tokio::join!(restarted(&app), person);
        let _ = std::fs::remove_dir_all(&dir);
        let now_on = fake.lock().unwrap().live.clone();
        assert_eq!((now_on, sent_to_main(&fake)), ("v903".to_owned(), vec!["v902 auto".to_owned()]), "{}", s["status"]);
    }

    #[tokio::test]
    async fn a_rollback_stopped_before_the_runner_was_asked_is_picked_up_again() {
        let (fake, mut app, dir, base) = cut_off("cut-again-2b", vec![BROKEN, ("/run/follow", StatusCode::BAD_GATEWAY, usize::MAX)]).await;
        let running = tokio::spawn(live_loop(app.clone()));
        wait_for("the wait for the runner", || fake.lock().unwrap().asked.iter().any(|p| p == "/run/follow")).await;
        running.abort();
        let _ = running.await;
        fake.lock().unwrap().blips = vec![BROKEN];
        assert_eq!(sent_to_main(&fake), ["v902 auto"], "the runner was never asked");
        slots_again(&mut app, &dir, &base);
        let s = restarted(&app).await;
        let disk = std::fs::read_to_string(dir.join("slot-state.json")).unwrap();
        let disk: Value = serde_json::from_str(&disk).unwrap();
        let _ = std::fs::remove_dir_all(&dir);
        assert_eq!((fake.lock().unwrap().live.clone(), s["last"]["action"].as_str()), ("v901".to_owned(), Some("rolled back")), "main {} rechecks {}", disk["current"]["main"], disk["live"]["rechecks"]);
    }

    #[tokio::test]
    async fn a_check_cut_off_long_ago_is_not_picked_up() {
        let (fake, mut app, dir, base) = cut_off("cut-again-4", vec![("/live/news", StatusCode::BAD_GATEWAY, 3)]).await;
        let path = dir.join("slot-state.json");
        let mut v: Value = serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
        v["live"]["at"] = json!((Utc::now() - TimeDelta::days(30)).to_rfc3339());
        v["current"]["main"]["at"] = json!((Utc::now() - TimeDelta::days(30) + TimeDelta::minutes(5)).to_rfc3339());
        std::fs::write(&path, v.to_string()).unwrap();
        slots_again(&mut app, &dir, &base);
        let s = restarted(&app).await;
        let _ = std::fs::remove_dir_all(&dir);
        assert_eq!(sent_to_main(&fake), ["v902 auto"], "{}", s["status"]);
    }

    #[tokio::test]
    async fn a_promote_by_hand_that_timed_out_is_not_undone_after_a_restart() {
        let (fake, mut app, dir, base) = cut_off("cut-again-5", vec![BROKEN]).await;
        app.slots = crate::slot_ctl::ctl(dir.clone(), DEPLOY_TOKEN.into(), format!("{base}/run"), "runner-token-0123456789abcdef0123".into(), Some(app.github.clone()), reqwest::Client::builder().timeout(Duration::from_millis(400)).build().unwrap());
        app.slots.set_live_on(true);
        fake.lock().unwrap().answers.extend([(true, 200, 700), (false, 423, 0), (false, 423, 0)]);
        let person = async {
            first_news(&fake).await;
            fake.lock().unwrap().blips = vec![("/live/api/health", StatusCode::BAD_GATEWAY, usize::MAX), BROKEN];
            let code = by_hand(&app, "v903").await;
            fake.lock().unwrap().live = "v903".into();
            (code, fake.lock().unwrap().runs.len())
        };
        let (s, got) = tokio::join!(restarted(&app), person);
        tokio::time::sleep(Duration::from_millis(600)).await;
        let _ = std::fs::remove_dir_all(&dir);
        assert!(!sent_to_main(&fake).contains(&"v901 auto".to_owned()), "{got:?} {:?} {}", sent_to_main(&fake), s["status"]);
    }

    #[tokio::test]
    async fn one_failed_health_read_does_not_hide_a_newer_version() {
        let (fake, app, dir, _) = cut_off("cut-again-6", vec![]).await;
        {
            let mut f = fake.lock().unwrap();
            f.live = "v903".into();
            f.health_fails_at = Some(26);
        }
        let s = restarted(&app).await;
        let _ = std::fs::remove_dir_all(&dir);
        assert_eq!(sent_to_main(&fake), ["v902 auto"], "{}", s["status"]);
    }

    #[tokio::test]
    async fn nothing_is_picked_up_when_the_state_file_cannot_be_written() {
        let (fake, app, dir, _) = cut_off("cut-unwritable", vec![BROKEN]).await;
        std::fs::create_dir(dir.join("slot-state.json.tmp")).unwrap();
        assert!(app.slots.pick_up_check().is_none(), "a pick-up that cannot be counted could repeat for ever");
        assert!(app.slots.deploys_idle());
        assert_eq!(sent_to_main(&fake), ["v902 auto"]);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn no_beta_deploy_or_stats_swap_starts_while_a_check_is_picked_up() {
        let (fake, app, dir, _) = cut_off("cut-holds", vec![BROKEN]).await;
        app.slots.set_follow(true);
        let picked_up = live_loop(app.clone());
        assert!(!app.slots.deploys_idle(), "held before the loop first runs");
        assert!(matches!(crate::slot_ctl::follow_main(&app.slots, "v903").await, crate::slot_ctl::Followed::Busy));
        assert!(matches!(crate::slot_ctl::ask_stats(&app.slots, "v903", "v902", vec![]).await, crate::slot_ctl::StatsAsked::Busy));
        let running = tokio::spawn(picked_up);
        wait_for("the rollback", || app.slots.live_status()["last"]["action"] == "rolled back").await;
        wait_for("the end of the check", || app.slots.deploys_idle()).await;
        running.abort();
        assert_eq!(fake.lock().unwrap().live, "v901");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn a_rollback_by_hand_holds_until_beta_has_a_newer_version() {
        for by_auto in [true, false] {
            for checked_between in [true, false] {
                let fake = site("v902", "v901");
                let base = fake_site(fake.clone()).await;
                let (mut app, dir) = live_app(&fake, &base, &format!("hand-back-{by_auto}-{checked_between}"));
                slots_again(&mut app, &dir, &base);
                app.slots.put_on_for_test("main", "v901");
                let mut watch = ready("v902");
                if by_auto {
                    live_tick(&app, &mut watch).await;
                } else {
                    promote_by_hand(&app, "v902").await;
                }
                if checked_between {
                    live_tick(&app, &mut watch).await;
                }
                promote_by_hand(&app, "v901").await;
                let want = [if by_auto { "v902 auto" } else { "v902 hand" }, "v901 hand"];
                for _ in 0..3 {
                    live_tick(&app, &mut watch).await;
                    assert_eq!(sent_to_main(&fake), want, "a check after the rollback puts nothing back");
                    assert_eq!(app.slots.live_status()["status"].as_str(), Some(UNDONE));
                }
                slots_again(&mut app, &dir, &base);
                for mut watch in [crate::live_follow::Watch::default(), ready("v902")] {
                    live_tick(&app, &mut watch).await;
                    assert_eq!(sent_to_main(&fake), want, "nor after a stats restart");
                    assert_eq!(app.slots.live_status()["status"].as_str(), Some(UNDONE));
                }
                fake.lock().unwrap().beta = "v903".into();
                app.slots.put_on_for_test(crate::slot_ctl::FOLLOWER, "v903");
                let mut watch = ready("v902");
                let (status, ..) = live_check(&app, &mut watch, Utc::now()).await;
                assert!(status.starts_with("promotes v903 at "), "{status}");
                assert_eq!(sent_to_main(&fake), want, "v903 waits out its healthy minute");
                let (status, ..) = live_check(&app, &mut watch, Utc::now() + TimeDelta::seconds(crate::live_follow::WINDOW_SECS + 5)).await;
                assert_eq!(status, "promoted v903 from v901");
                assert_eq!(sent_to_main(&fake), [want[0], want[1], "v903 auto"], "a newer version goes live by itself");
                let _ = std::fs::remove_dir_all(&dir);
            }
        }
    }

    #[tokio::test]
    async fn live_moved_back_outside_stats_holds_too_and_an_older_beta_does_not_go_live() {
        let fake = site("v902", "v903");
        fake.lock().unwrap().target = Some("v902".into());
        let base = fake_site(fake.clone()).await;
        let (app, dir) = live_app(&fake, &base, "back-outside");
        live_tick(&app, &mut ready("v902")).await;
        assert_eq!(app.slots.live_status()["status"].as_str(), Some("current v903, beta v902 is not newer"));
        fake.lock().unwrap().live = "v901".into();
        live_tick(&app, &mut ready("v902")).await;
        assert!(fake.lock().unwrap().runs.is_empty(), "v902 is not newer than v903, which live was moved back from");
        assert_eq!(app.slots.live_status()["status"].as_str(), Some("v903 rolled back, waits for a newer beta or a promote"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn a_person_can_promote_the_rolled_back_version_again() {
        let fake = site("v902", "v901");
        let base = fake_site(fake.clone()).await;
        let (mut app, dir) = live_app(&fake, &base, "hand-again");
        slots_again(&mut app, &dir, &base);
        let mut watch = ready("v902");
        live_tick(&app, &mut watch).await;
        promote_by_hand(&app, "v901").await;
        live_tick(&app, &mut watch).await;
        promote_by_hand(&app, "v902").await;
        live_tick(&app, &mut watch).await;
        assert_eq!(sent_to_main(&fake), ["v902 auto", "v901 hand", "v902 hand"]);
        assert_eq!(app.slots.live_status()["status"].as_str(), Some("current v902, beta v902 is not newer"));
        promote_by_hand(&app, "v901").await;
        live_tick(&app, &mut watch).await;
        assert_eq!(fake.lock().unwrap().runs.len(), 4, "a second rollback holds as well");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn a_move_by_hand_during_the_check_after_a_promote_is_not_undone() {
        for moved_to in ["v900", "v903"] {
            let fake = site("v902", "v901");
            let base = fake_site(fake.clone()).await;
            let (mut app, dir) = live_app(&fake, &base, &format!("hand-mid-check-{moved_to}"));
            slots_again(&mut app, &dir, &base);
            {
                let live = &mut Arc::get_mut(&mut app.cfg).unwrap().live;
                live.settle = Duration::from_millis(100);
                live.tries = 10;
            }
            fake.lock().unwrap().answers.push_back((false, 200, 0));
            let own = app.clone();
            let check = tokio::spawn(async move { live_tick(&own, &mut ready("v902")).await });
            for _ in 0..1000 {
                if !fake.lock().unwrap().runs.is_empty() {
                    break;
                }
                tokio::time::sleep(Duration::from_millis(5)).await;
            }
            assert_eq!(sent_to_main(&fake), ["v902 auto"]);
            promote_by_hand(&app, moved_to).await;
            check.await.unwrap();
            assert_eq!(sent_to_main(&fake), ["v902 auto".to_owned(), format!("{moved_to} hand")]);
            assert_eq!(app.slots.live_status()["status"].as_str(), Some(format!("v902 failed its check (live health says {moved_to}), not rolled back, main is on {moved_to} by now").as_str()));
            live_tick(&app, &mut ready("v902")).await;
            assert_eq!(sent_to_main(&fake).len(), 2);
            assert_eq!(fake.lock().unwrap().live, moved_to);
            let _ = std::fs::remove_dir_all(&dir);
        }
    }

    #[tokio::test]
    async fn a_failed_move_by_hand_leaves_the_automatic_rollback_on() {
        let fake = site("v902", "v901");
        fake.lock().unwrap().news_down = true;
        let base = fake_site(fake.clone()).await;
        let (mut app, dir) = live_app(&fake, &base, "hand-failed-mid-check");
        slots_again(&mut app, &dir, &base);
        assert!(matches!(crate::slot_ctl::run_live(&app.slots, "v902", "v901", false, false, false).await, crate::slot_ctl::Promoted::Done));
        fake.lock().unwrap().answers.push_back((false, 503, 0));
        assert_eq!(by_hand(&app, "v901").await, 503);
        assert!(matches!(crate::slot_ctl::run_live(&app.slots, "v901", "v902", false, false, true).await, crate::slot_ctl::Promoted::Done));
        assert_eq!(fake.lock().unwrap().live, "v901");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn a_promote_by_hand_that_failed_or_was_cut_off_halfway_is_remembered() {
        for cut_off in [false, true] {
            let fake = site("v902", "v901");
            let base = fake_site(fake.clone()).await;
            let (mut app, dir) = live_app(&fake, &base, &format!("hand-halfway-{cut_off}"));
            slots_again(&mut app, &dir, &base);
            if cut_off {
                fake.lock().unwrap().answers.push_back((true, 200, 300));
                let own = app.clone();
                let run = tokio::spawn(async move { by_hand(&own, "v902").await });
                let path = dir.join("slot-state.json");
                let mut mid = String::new();
                for _ in 0..1000 {
                    mid = std::fs::read_to_string(&path).unwrap_or_default();
                    if mid.contains("\"pending\":true") {
                        break;
                    }
                    tokio::time::sleep(Duration::from_millis(5)).await;
                }
                assert!(mid.contains("\"pending\":true"));
                run.await.unwrap();
                std::fs::write(&path, mid).unwrap();
                slots_again(&mut app, &dir, &base);
            } else {
                fake.lock().unwrap().answers.push_back((true, 503, 0));
                assert_eq!(by_hand(&app, "v902").await, 503);
            }
            promote_by_hand(&app, "v901").await;
            live_tick(&app, &mut ready("v902")).await;
            assert_eq!(sent_to_main(&fake), ["v902 hand", "v901 hand"], "cut off: {cut_off}");
            assert_eq!(app.slots.live_status()["status"].as_str(), Some(UNDONE));
            let _ = std::fs::remove_dir_all(&dir);
        }
    }

    #[tokio::test]
    async fn a_busy_runner_does_not_hold_the_version_a_person_asked_for() {
        let fake = site("v902", "v901");
        let base = fake_site(fake.clone()).await;
        let (mut app, dir) = live_app(&fake, &base, "hand-busy");
        slots_again(&mut app, &dir, &base);
        live_check(&app, &mut crate::live_follow::Watch::default(), Utc::now()).await;
        fake.lock().unwrap().answers.push_back((false, 423, 0));
        assert_eq!(by_hand(&app, "v902").await, 423);
        live_tick(&app, &mut ready("v902")).await;
        assert_eq!(sent_to_main(&fake), ["v902 auto"]);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn pages_that_lag_after_a_move_promote_nothing_and_say_nothing_was_rolled_back() {
        let fake = site("v902", "v901");
        let base = fake_site(fake.clone()).await;
        let (mut app, dir) = live_app(&fake, &base, "pages-lag");
        slots_again(&mut app, &dir, &base);
        live_tick(&app, &mut ready("v902")).await;
        let pages = |v: &str| History { agent: Some(json!({ "pages": { "current": "ccccccc", "version": v } })), ..Default::default() };
        app.metrics.lock().await.insert("prod".into(), pages("v901"));
        live_tick(&app, &mut ready("v902")).await;
        assert_eq!(app.slots.live_status()["status"].as_str(), Some("live version unknown, nothing promoted"));
        promote_by_hand(&app, "v901").await;
        app.metrics.lock().await.insert("prod".into(), pages("v902"));
        fake.lock().unwrap().beta = "v903".into();
        app.slots.put_on_for_test(crate::slot_ctl::FOLLOWER, "v903");
        live_tick(&app, &mut ready("v903")).await;
        assert_eq!(sent_to_main(&fake), ["v902 auto", "v901 hand"], "v903 is not compared with the version a person just left");
        app.metrics.lock().await.insert("prod".into(), pages("v901"));
        let (status, ..) = live_check(&app, &mut ready("v903"), Utc::now()).await;
        assert_eq!(status, "promoted v903 from v901");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn a_person_can_move_live_back_while_the_pages_still_name_the_version_before() {
        let fake = site("v902", "v901");
        let base = fake_site(fake.clone()).await;
        let (mut app, dir) = live_app(&fake, &base, "back-while-pages-lag");
        slots_again(&mut app, &dir, &base);
        app.versions.lock().await.list = vec![json!({ "release": "v902" }), json!({ "release": "v901" })];
        app.slots.set_released(released_gate(app.clone()));
        let pages = |v: &str| History { agent: Some(json!({ "pages": { "current": "ccccccc", "version": v } })), ..Default::default() };
        app.metrics.lock().await.insert("prod".into(), pages("v901"));
        live_tick(&app, &mut ready("v902")).await;
        assert_eq!(app.slots.live_status()["status"].as_str(), Some("promoted v902 from v901"));
        assert_eq!(by_hand(&app, "v901").await, 200, "v902 was deployed last, so v901 is a real move back");
        assert_eq!(sent_to_main(&fake), ["v902 auto", "v901 hand"]);
        app.metrics.lock().await.insert("prod".into(), pages("v902"));
        assert_eq!(by_hand(&app, "v901").await, 409, "v901 twice in a row is a repeat, also while the pages say v902");
        app.metrics.lock().await.insert("prod".into(), pages("v901"));
        assert_eq!(by_hand(&app, "v901").await, 409, "and once they caught up");
        assert_eq!(sent_to_main(&fake).len(), 2);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn a_state_file_from_the_build_before_still_holds_a_promoted_version() {
        let fake = site("v902", "v901");
        let base = fake_site(fake.clone()).await;
        let (app, dir) = live_app(&fake, &base, "old-state");
        app.slots.write_live(live_record("promoted", "v902", "v901", "", vec![], ("", "")));
        live_tick(&app, &mut ready("v902")).await;
        assert!(fake.lock().unwrap().runs.is_empty());
        assert_eq!(app.slots.live_status()["status"].as_str(), Some(UNDONE));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn live_follows_beta_unless_the_switch_says_off() {
        for on in [None, Some(""), Some("on"), Some("TRUE"), Some(" yes ")] {
            assert!(live_switch(on), "{on:?}");
        }
        for off in [Some("off"), Some("OFF"), Some("0"), Some("maybe")] {
            assert!(!live_switch(off), "{off:?}");
        }
        assert_eq!(base_url("K", None, BETA_URL), BETA_URL);
        assert_eq!(base_url("K", Some("http://10.0.0.1:9/ "), BETA_URL), "http://10.0.0.1:9");
        assert_eq!(base_url("K", Some("ftp://x"), LIVE_URL), LIVE_URL);
        assert_eq!(base_url("K", Some("https://u@x"), LIVE_URL), LIVE_URL);
    }

    #[test]
    fn the_versions_repo_is_owner_slash_name_or_off() {
        let gh = |r: &str| Some(format!("https://api.github.com/repos/{r}"));
        assert_eq!(versions_from(None), gh(VERSIONS_REPO));
        assert_eq!(versions_from(Some(" me/repo ")), gh("me/repo"));
        assert_eq!(versions_from(Some("off")), None);
        assert_eq!(versions_from(Some(" ")), gh(VERSIONS_REPO), "compose passes an unset key as empty");
        for bad in ["me", "a/b/c", "../x", "me/re po", "me/x?y"] {
            assert_eq!(versions_from(Some(bad)), gh(VERSIONS_REPO), "{bad}");
        }
    }

    async fn fake_github(tags: Arc<std::sync::Mutex<Vec<String>>>, commits_up: Arc<std::sync::atomic::AtomicBool>, hits: Arc<std::sync::atomic::AtomicUsize>) -> String {
        let sha = "c".repeat(40);
        let s1 = sha.clone();
        serve(
            Router::new()
                .route("/repos/o/r/git/matching-refs/tags/v", get(move |h: axum::http::HeaderMap| {
                    let sha = s1.clone();
                    let tags = tags.clone();
                    let hits = hits.clone();
                    async move {
                        hits.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                        if h.get("user-agent").and_then(|v| v.to_str().ok()).unwrap_or("").is_empty() {
                            return Err(StatusCode::FORBIDDEN);
                        }
                        Ok(Json(json!(tags.lock().unwrap().iter().map(|t| tag(t, &sha)).collect::<Vec<_>>())))
                    }
                }))
                .route("/repos/o/r/commits", get(move || {
                    let sha = sha.clone();
                    let up = commits_up.clone();
                    async move {
                        if up.load(std::sync::atomic::Ordering::SeqCst) {
                            Ok(Json(json!([on_main(&sha, "tagged")])))
                        } else {
                            Err(StatusCode::FORBIDDEN)
                        }
                    }
                })),
        )
        .await
    }

    #[tokio::test]
    async fn versions_come_from_the_repo_tags_and_a_failed_commit_list_is_a_failed_pull() {
        let tags = Arc::new(std::sync::Mutex::new(vec!["v823".to_owned(), "v824".to_owned()]));
        let up = Arc::new(std::sync::atomic::AtomicBool::new(true));
        let gh = fake_github(tags, up.clone(), Arc::default()).await;
        let got = pull_versions(&mut crate::monitor_git::Repo::default(), &quick(false), &format!("{gh}/repos/o/r")).await.unwrap();
        assert_eq!(got.iter().map(|x| x["release"].as_str().unwrap()).collect::<Vec<_>>(), vec!["v824", "v823"]);
        up.store(false, std::sync::atomic::Ordering::SeqCst);
        assert!(pull_versions(&mut crate::monitor_git::Repo::default(), &quick(false), &format!("{gh}/repos/o/r")).await.is_err());
        let down = serve(Router::new()).await;
        assert!(pull_versions(&mut crate::monitor_git::Repo::default(), &quick(false), &format!("{down}/repos/o/r")).await.is_err());
    }

    async fn long_history(name: &str, commits: usize, tag: impl Fn(usize) -> Option<String>) -> (App, crate::monitor_git::fake_git::Shared) {
        use crate::monitor_git::fake_git;
        let repo = fake_git::repo(name);
        repo.lock().unwrap().history(commits, tag);
        let (a, b) = (repo.clone(), repo.clone());
        let gh = serve(
            Router::new()
                .route("/repos/o/r/{*rest}", get(move |uri: axum::http::Uri| fake_git::api(a.clone(), uri)))
                .route("/o/r.git/git-upload-pack", post(move |body: axum::body::Bytes| fake_git::upload_pack(b.clone(), body))),
        )
        .await;
        (reading_versions(Gate::new(), Some(format!("{gh}/repos/o/r"))), repo)
    }

    #[tokio::test]
    async fn a_version_older_than_the_newest_100_commits_can_be_picked_and_costs_no_extra_request() {
        let (app, repo) = long_history("reach", 150, |i| match i {
            150 => Some("v930".into()),
            51 => Some("v880".into()),
            50 => Some("v879".into()),
            30 => Some("v850".into()),
            _ => None,
        })
        .await;
        let asked = || {
            let r = repo.lock().unwrap();
            (r.git.len(), r.api.len())
        };
        let shown = |list: Vec<Value>| list.iter().map(|v| (v["release"].as_str().unwrap().to_owned(), v["older"] == true)).collect::<Vec<_>>();
        let all = [("v930", false), ("v880", false), ("v879", true), ("v850", true)].map(|(v, older)| (v.to_owned(), older)).to_vec();
        assert!(refresh_versions(&app).await);
        assert_eq!(released(&app, "v930").await, Ok(()));
        assert_eq!(released(&app, "v850").await, Ok(()), "120 commits back");
        assert_eq!(shown(versions(&app).await), all);
        assert_eq!(versions(&app).await[3]["pr"], 30);
        assert_eq!(asked(), (2, 0), "the tags and one read of the history");
        assert!(refresh_versions(&app).await);
        assert_eq!(asked(), (3, 0), "main did not move, so only the tags are read");
        repo.lock().unwrap().git_down = Some(500);
        assert!(refresh_versions(&app).await);
        assert_eq!(asked(), (4, 2), "the api is asked for the tags and one page of commits");
        assert_eq!(shown(versions(&app).await), all, "the history read before fills in what that page leaves out");
        let _ = std::fs::remove_dir_all(&repo.lock().unwrap().dir);
    }

    #[tokio::test]
    async fn a_high_tag_on_an_old_commit_can_be_picked_but_never_steers_the_followers() {
        let (app, repo) = long_history("steer", 150, |i| [(150, "v902"), (140, "v901"), (30, "v903")].iter().find(|(at, _)| *at == i).map(|(_, v)| (*v).to_owned())).await;
        assert!(refresh_versions(&app).await);
        let list = versions(&app).await;
        assert_eq!((released(&app, "v903").await, list[0]["release"].as_str()), (Ok(()), Some("v903")));
        assert_eq!((newest_version(&list), next_tag(&list).as_deref()), (Some("v902"), Some("v903")));
        assert_eq!(newest_version(&list[..1]), None, "with nothing recent tagged there is no version to follow");
        let (status, latest, _) = stats_check(&app).await;
        assert_eq!(latest, "v902", "{status}");
        let _ = std::fs::remove_dir_all(&repo.lock().unwrap().dir);
    }

    #[tokio::test]
    async fn a_version_dropped_from_main_does_not_come_back_when_only_the_api_answers() {
        let (app, repo) = long_history("dropped", 150, |i| [(150, "v902"), (140, "v901"), (30, "v850")].iter().find(|(at, _)| *at == i).map(|(_, v)| (*v).to_owned())).await;
        assert!(refresh_versions(&app).await);
        assert_eq!(released(&app, "v902").await, Ok(()));
        {
            let mut r = repo.lock().unwrap();
            crate::monitor_git::fake_git::git(&r.dir, &["update-ref", "refs/heads/main", "v901"]);
            r.git_down = Some(500);
        }
        assert!(refresh_versions(&app).await);
        assert_eq!(versions(&app).await.iter().map(|v| v["release"].as_str().unwrap().to_owned()).collect::<Vec<_>>(), vec!["v901", "v850"]);
        assert_eq!(released(&app, "v902").await, Err(crate::slots::NOT_RELEASED));
        let _ = std::fs::remove_dir_all(&repo.lock().unwrap().dir);
    }

    #[tokio::test]
    async fn the_list_stops_at_300_versions_and_at_1000_commits() {
        let (app, full) = long_history("full", 700, |i| (i % 2 == 0).then(|| format!("v{}", 900 + i / 2))).await;
        assert!(refresh_versions(&app).await);
        let list = versions(&app).await;
        assert_eq!((list.len(), &list[0]["release"], &list[299]["release"]), (VERSIONS_KEEP, &json!("v1250"), &json!("v951")));
        let (app, deep) = long_history("deep", 1100, |i| [(1100, "v903"), (101, "v902"), (100, "v901")].iter().find(|(at, _)| *at == i).map(|(_, v)| (*v).to_owned())).await;
        assert!(refresh_versions(&app).await);
        assert_eq!(versions(&app).await.iter().map(|v| v["release"].as_str().unwrap().to_owned()).collect::<Vec<_>>(), vec!["v903", "v902"]);
        for repo in [full, deep] {
            let _ = std::fs::remove_dir_all(&repo.lock().unwrap().dir);
        }
    }

    #[tokio::test]
    async fn only_a_listed_version_from_the_floor_can_be_deployed_and_a_new_tag_is_looked_up_once() {
        let tags = Arc::new(std::sync::Mutex::new(vec!["v805".to_owned(), "v806".to_owned(), "v807".to_owned()]));
        let hits = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let gh = fake_github(tags.clone(), Arc::new(std::sync::atomic::AtomicBool::new(true)), hits.clone()).await;
        let app = reading_versions(Gate::new(), Some(format!("{gh}/repos/o/r")));
        assert!(refresh_versions(&app).await);
        assert_eq!(released(&app, "v807").await, Ok(()));
        assert_eq!(released(&app, "v805").await, Err(crate::slots::NOT_RELEASED));
        assert_eq!(released(&app, "abcdef0").await, Err(crate::slots::NOT_RELEASED));
        assert_eq!(hits.load(std::sync::atomic::Ordering::SeqCst), 1);
        tags.lock().unwrap().push("v808".into());
        assert_eq!(released(&app, "v808").await, Ok(()), "a tag pushed after the last pull is looked up");
        assert_eq!(released(&app, "v809").await, Err(crate::slots::NOT_RELEASED));
        assert_eq!(hits.load(std::sync::atomic::Ordering::SeqCst), 2, "a miss right after a lookup does not ask github again");
        let off = gated(Gate::new());
        assert_eq!((released(&off, "v900").await, released(&off, "v805").await), (Ok(()), Err(crate::slots::NOT_RELEASED)));
    }

    #[tokio::test]
    async fn a_failed_refresh_keeps_the_list_and_says_when_it_was_good_and_why_it_failed() {
        let tags = Arc::new(std::sync::Mutex::new(vec!["v807".to_owned()]));
        let up = Arc::new(std::sync::atomic::AtomicBool::new(true));
        let gh = fake_github(tags, up.clone(), Arc::default()).await;
        let app = reading_versions(Gate::new(), Some(format!("{gh}/repos/o/r")));
        assert!(refresh_versions(&app).await);
        let good = app.versions.lock().await.at;
        assert!(good.is_some());
        up.store(false, std::sync::atomic::Ordering::SeqCst);
        assert!(!refresh_versions(&app).await);
        let c = app.versions.lock().await;
        assert_eq!((c.list.len(), c.at, c.error.as_str()), (1, good, "403"));
        drop(c);
        let hang = serve(Router::new().route("/repos/o/r/git/matching-refs/tags/v", get(|| async { tokio::time::sleep(Duration::from_secs(60)).await; "[]" }))).await;
        let slow = reading_versions(Gate::new(), Some(format!("{hang}/repos/o/r")));
        let started = Instant::now();
        assert!(!refresh_versions(&slow).await);
        assert!(started.elapsed() < Duration::from_secs(15));
        assert!(!slow.versions.lock().await.error.is_empty());
    }

    #[tokio::test]
    async fn main_is_on_the_version_its_pages_carry_else_the_tag_on_their_commit() {
        let tags = Arc::new(std::sync::Mutex::new(vec!["v807".to_owned()]));
        let gh = fake_github(tags, Arc::new(std::sync::atomic::AtomicBool::new(true)), Arc::default()).await;
        let app = reading_versions(Gate::new(), Some(format!("{gh}/repos/o/r")));
        assert!(refresh_versions(&app).await);
        assert_eq!(main_on(&app).await, None);
        let set = |pages: Value| {
            let app = app.clone();
            async move { app.metrics.lock().await.insert("prod".into(), History { agent: Some(json!({ "pages": pages })), ..Default::default() }) }
        };
        set(json!({ "current": "ccccccc", "version": "v900" })).await;
        assert_eq!(main_on(&app).await.as_deref(), Some("v900"));
        set(json!({ "current": "ccccccc" })).await;
        assert_eq!(main_on(&app).await.as_deref(), Some("v807"));
        set(json!({ "current": "ddddddd", "version": "bad" })).await;
        assert_eq!(main_on(&app).await, None);
    }

    #[test]
    fn deploys_come_from_a_node_api_with_the_node_token_never_its_agent_or_the_edge_token() {
        let tgt = |name: &str, url: &str, token: Option<&str>, off: bool, fleet: bool| Target { name: name.into(), url: url.into(), token: token.map(Into::into), off, fleet };
        let targets = vec![
            tgt("test-machine", "https://frontend", Some("hub-token"), false, false),
            tgt("ovh-edge", "https://edge", Some("hub-token"), false, false),
            tgt("no-token", "https://other", None, false, false),
            tgt("eve-thinkpad-t490", "http://10.66.0.3:4300", Some("eve-token"), false, true),
            tgt("pc2", "http://10.66.0.4:4300", Some("pc2-token"), true, true),
            tgt("pc3", "http://10.66.0.5:4300", None, false, true),
            tgt("pc4", "http://10.66.0.6:4300", Some("pc4-token"), false, true),
        ];
        let order = |wanted: &[&str], last: Option<&str>| api_sources(&targets, &wanted.iter().map(|w| w.to_string()).collect::<Vec<_>>(), last).into_iter().map(|s| s.name).collect::<Vec<_>>();
        let sources = api_sources(&targets, &[], None);
        assert_eq!(
            sources[0],
            ApiSource { name: "eve-thinkpad-t490".into(), url: "http://10.66.0.3:4000".into(), token: "eve-token".into(), fleet: true },
            "a node is asked at its api, port 4000, with its own token"
        );
        assert!(sources.iter().all(|s| !s.url.ends_with(":4300")), "never at an agent, which answers /api/deploys with a 404");
        assert_eq!(order(&[], None), vec!["eve-thinkpad-t490", "pc4", "test-machine", "ovh-edge"]);
        assert_eq!(order(&[], Some("pc4")), vec!["pc4", "eve-thinkpad-t490", "test-machine", "ovh-edge"], "the source that answered last goes first");
        assert_eq!(order(&["test-machine", "pc4"], Some("eve-thinkpad-t490")), vec!["test-machine", "pc4", "eve-thinkpad-t490", "ovh-edge"]);
        assert_eq!(order(&["gone"], None), vec!["eve-thinkpad-t490", "pc4", "test-machine", "ovh-edge"], "a DEPLOYS_SOURCE nobody has changes nothing");
        let no_fleet: Vec<Target> = targets.iter().filter(|t| !t.fleet).cloned().collect();
        assert_eq!(api_sources(&no_fleet, &[], None).iter().map(|s| (s.name.as_str(), s.url.as_str())).collect::<Vec<_>>(), vec![("test-machine", "https://frontend"), ("ovh-edge", "https://edge")], "with no fleet node the boxes are asked as before");
    }

    #[tokio::test]
    async fn the_deploy_log_takes_the_first_api_that_answers_and_then_pulls_only_what_is_new() {
        let rows: Arc<std::sync::Mutex<Vec<i64>>> = Arc::new(std::sync::Mutex::new(vec![3, 2, 1]));
        let asked: Arc<std::sync::Mutex<Vec<String>>> = Arc::new(std::sync::Mutex::new(vec![]));
        let (r, a) = (rows.clone(), asked.clone());
        let node = Router::new().route(
            "/api/deploys",
            get(move |headers: axum::http::HeaderMap, Query(q): Query<HashMap<String, String>>| {
                let (r, a) = (r.clone(), a.clone());
                async move {
                    if headers.get(axum::http::header::AUTHORIZATION).and_then(|v| v.to_str().ok()) != Some("Bearer eve-token") {
                        return StatusCode::UNAUTHORIZED.into_response();
                    }
                    a.lock().unwrap().push(format!("after={} limit={}", q.get("after").map(String::as_str).unwrap_or("-"), q.get("limit").map(String::as_str).unwrap_or("-")));
                    let after: i64 = q.get("after").and_then(|v| v.parse().ok()).unwrap_or(0);
                    let deploys: Vec<Value> = r.lock().unwrap().iter().filter(|id| **id > after).map(|id| json!({ "id": id, "release": format!("v{id}") })).collect();
                    Json(json!({ "deploys": deploys, "events": [], "event_days": [] })).into_response()
                }
            }),
        );
        let node = serve(node).await;
        let edge = serve(Router::new().route("/api/deploys", get(|| async { StatusCode::UNAUTHORIZED }))).await;
        let src = |name: &str, url: &str, token: &str, fleet: bool| ApiSource { name: name.into(), url: url.into(), token: token.into(), fleet };
        let sources = vec![src("pc9", "http://127.0.0.1:9", "pc9-token", true), src("eve-thinkpad-t490", &node, "eve-token", true), src("ovh-edge", &edge, "hub-token", false)];
        let c0 = quick(false);
        let mut c = DeployCache::default();
        pull_into(&mut c, &sources, &c0, &c0).await;
        assert_eq!(c.from.as_deref(), Some("eve-thinkpad-t490"));
        assert_eq!(c.deploys.iter().map(deploy_id).collect::<Vec<_>>(), vec![3, 2, 1]);
        assert_eq!(c.tried.len(), 1, "a dead node is noted and the next one asked: {:?}", c.tried);
        assert_eq!(c.tried[0]["target"], "pc9");
        let v1 = c.version;
        rows.lock().unwrap().insert(0, 4);
        pull_into(&mut c, &sources[1..], &c0, &c0).await;
        assert_eq!(c.deploys.iter().map(deploy_id).collect::<Vec<_>>(), vec![4, 3, 2, 1]);
        assert_eq!(c.version, v1 + 1);
        pull_into(&mut c, &sources[1..], &c0, &c0).await;
        assert_eq!(c.version, v1 + 1, "nothing new keeps the version");
        assert_eq!(*asked.lock().unwrap(), vec!["after=0 limit=1000", "after=3 limit=1000", "after=4 limit=1000"]);
        let mut wrong = DeployCache::default();
        pull_into(&mut wrong, &[src("eve-thinkpad-t490", &node, "hub-token", true), src("ovh-edge", &edge, "hub-token", false)], &c0, &c0).await;
        assert!(!wrong.any);
        assert_eq!(wrong.tried.iter().map(|t| t["error"].as_str().unwrap_or_default().split('.').next().unwrap_or_default().to_owned()).collect::<Vec<_>>(), vec!["401: token refused", "401: token refused"]);
        assert!(wrong.tried[0]["error"].as_str().unwrap_or_default().contains("node's token"));
    }

    #[test]
    fn a_box_reads_its_reports_from_the_node_apis_first_then_itself() {
        let tgt = |name: &str, url: &str, token: Option<&str>, fleet: bool| Target { name: name.into(), url: url.into(), token: token.map(Into::into), off: false, fleet };
        let edge = tgt("ovh-edge", "https://frontend", Some("hub-token"), false);
        let cloud = tgt("cloud", "http://10.128.0.3:4300", Some("cloud-token"), false);
        let bare = tgt("bare", "https://bare", None, false);
        let targets = vec![
            edge.clone(),
            tgt("vm2", "https://vm2", Some("vm2-token"), false),
            cloud.clone(),
            bare.clone(),
            tgt("eve-thinkpad-t490", "http://10.66.0.3:4300", Some("eve-token"), true),
            tgt("pc4", "http://10.66.0.6:4300", Some("pc4-token"), true),
        ];
        let names = |t: &Target, wanted: &[&str], last: Option<&str>, path: Option<&str>| {
            errors_sources(&targets, t, &wanted.iter().map(|w| w.to_string()).collect::<Vec<_>>(), last, agent_only(t, path)).into_iter().map(|s| (s.name, s.url, s.token)).collect::<Vec<_>>()
        };
        let s = |n: &str, u: &str, k: &str| (n.to_owned(), u.to_owned(), k.to_owned());
        assert_eq!(
            names(&edge, &[], None, Some(POLL_PATH)),
            vec![s("eve-thinkpad-t490", "http://10.66.0.3:4000", "eve-token"), s("pc4", "http://10.66.0.6:4000", "pc4-token"), s("ovh-edge", "https://frontend", "hub-token")],
            "never another box's rows, never the hub token at a node"
        );
        assert_eq!(names(&edge, &[], Some("pc4"), None)[0].0, "pc4", "the one that answered last goes first");
        assert_eq!(names(&edge, &["ovh-edge"], Some("pc4"), None)[0].0, "ovh-edge", "API_SOURCE wins");
        assert_eq!(names(&edge, &["vm2"], None, None).len(), 3, "a preferred box that is not this one is not asked for its rows");
        assert_eq!(names(&cloud, &[], None, None), vec![s("cloud", "http://10.128.0.3:4300", "cloud-token")], "an agent alone gets no fleet rows");
        let cloud_by_name = tgt("cloud", "https://cloud", Some("cloud-token"), false);
        assert_eq!(names(&cloud_by_name, &[], None, Some(AGENT_PATH)).len(), 1);
        assert_eq!(names(&bare, &[], None, None).iter().map(|s| s.0.as_str()).collect::<Vec<_>>(), vec!["eve-thinkpad-t490", "pc4"], "a box with no token of its own still reads the fleet's");
        let alone: Vec<Target> = vec![edge.clone()];
        assert_eq!(errors_sources(&alone, &edge, &[], None, false).len(), 1, "no fleet: the box itself, as before");

        let v = |xs: &[&str]| xs.iter().map(|x| x.to_string()).collect::<Vec<_>>();
        assert_eq!(api_source(Some("eve-thinkpad-t490, pc4"), Some("old")), v(&["eve-thinkpad-t490", "pc4"]));
        assert_eq!(api_source(Some(" "), Some("eve-thinkpad-t490")), v(&["eve-thinkpad-t490"]), "DEPLOYS_SOURCE still works");
        assert_eq!(api_source(None, Some("a,,b")), v(&["a", "b"]));
        assert!(api_source(None, None).is_empty());
    }

    #[tokio::test]
    async fn a_hub_routed_to_a_node_reads_reports_with_the_node_token_and_the_node_card_shows_them() {
        let routed = |want: &'static str, rows: Value| {
            Router::new().route(
                "/api/errors",
                get(move |headers: axum::http::HeaderMap| {
                    let rows = rows.clone();
                    async move {
                        if headers.get(axum::http::header::AUTHORIZATION).and_then(|v| v.to_str().ok()) != Some(&format!("Bearer {want}")) {
                            return StatusCode::UNAUTHORIZED.into_response();
                        }
                        Json(rows).into_response()
                    }
                }),
            )
        };
        let rows = json!([{ "id": 12, "machine": "eve-thinkpad-t490", "message": "on eve" }, { "id": 11, "machine": "ovh-edge", "message": "on the hub" }]);
        let edge_url = serve(routed("eve-token", rows.clone())).await;
        let node_url = serve(routed("eve-token", rows.clone())).await;
        let app = gated(Gate::new());
        let hub = Target { name: "ovh-edge".into(), url: edge_url.clone(), token: Some("hub-token".into()), off: false, fleet: false };
        let node = Target { name: "eve-thinkpad-t490".into(), url: "http://10.66.0.3:4300".into(), token: Some("eve-token".into()), off: false, fleet: true };
        *app.targets.write().unwrap() = Arc::new(vec![hub.clone(), node.clone()]);
        *app.store.lock().await = reconcile(Store::default(), &[hub.clone(), node.clone()], &[]);

        let mut plan = errors_plan(&app).await;
        assert_eq!(plan.len(), 1);
        assert_eq!(plan[0].0, "ovh-edge");
        assert_eq!(plan[0].1.iter().map(|s| (s.name.as_str(), s.url.as_str(), s.token.as_str())).collect::<Vec<_>>(), vec![("eve-thinkpad-t490", "http://10.66.0.3:4000", "eve-token"), ("ovh-edge", edge_url.as_str(), "hub-token")]);
        plan[0].1[0].url = node_url.clone();
        collect_errors(&app, plan).await;
        {
            let store = app.store.lock().await;
            let h = &store.targets[0];
            assert_eq!((h.errors_status.as_deref(), h.errors_from.as_deref(), h.errors.len()), (None, Some("eve-thinkpad-t490"), 2));
        }
        let Json(v) = state(State(app.clone())).await;
        let eve = v["targets"].as_array().unwrap().iter().find(|t| t["name"] == "eve-thinkpad-t490").unwrap().clone();
        assert_eq!(eve["errors_status"], Value::Null, "{eve}");
        assert_eq!(eve["errors"].as_array().unwrap().iter().map(|r| r["id"].as_i64().unwrap()).collect::<Vec<_>>(), vec![12]);
        assert!(!v.to_string().contains("kept with the hub's"));

        let refused = serve(routed("nobody", json!([]))).await;
        let src = |name: &str, url: &str, token: &str, fleet: bool| ApiSource { name: name.into(), url: url.into(), token: token.into(), fleet };
        app.store.lock().await.targets[0].errors.clear();
        collect_errors(&app, vec![("ovh-edge".into(), vec![src("eve-thinkpad-t490", "http://127.0.0.1:9", "eve-token", true), src("ovh-edge", &node_url, "eve-token", false)])]).await;
        assert_eq!(app.store.lock().await.targets[0].errors_from.as_deref(), Some("ovh-edge"), "a dead node falls back to the box itself");
        collect_errors(&app, vec![("ovh-edge".into(), vec![src("eve-thinkpad-t490", &refused, "eve-token", true), src("ovh-edge", &refused, "hub-token", false)])]).await;
        let why = app.store.lock().await.targets[0].errors_status.clone().unwrap();
        assert!(why.starts_with("eve-thinkpad-t490: 401: token refused. the node's token") && why.contains("; ovh-edge: 401: token refused. OPS_TOKENS here"), "{why}");
    }

    struct SilentBox {
        url: String,
        asked: Arc<tokio::sync::Notify>,
        answer: Arc<tokio::sync::Notify>,
    }

    async fn silent_box() -> SilentBox {
        let (asked, answer) = (Arc::new(tokio::sync::Notify::new()), Arc::new(tokio::sync::Notify::new()));
        let wait = {
            let (asked, answer) = (asked.clone(), answer.clone());
            move || {
                let (asked, answer) = (asked.clone(), answer.clone());
                async move {
                    asked.notify_one();
                    answer.notified().await;
                    Json(json!({ "ok": true }))
                }
            }
        };
        let url = serve(Router::new().route("/api/health", get(wait.clone())).route("/api/errors", get(wait)).route("/api/metrics", get(|| async { StatusCode::INTERNAL_SERVER_ERROR }))).await;
        SilentBox { url, asked, answer }
    }

    fn watching(name: &str, targets: Vec<Target>) -> (App, PathBuf) {
        let dir = std::env::temp_dir().join(format!("monitor-round-{name}-{}", crate::github_gate::random_hex()));
        std::fs::create_dir_all(&dir).unwrap();
        let mut app = gated(Gate::new());
        Arc::get_mut(&mut app.cfg).unwrap().data_dir = dir.clone();
        app.store = Arc::new(Mutex::new(reconcile(Store::default(), &targets, &[])));
        app.metrics = Arc::new(Mutex::new(targets.iter().map(|t| (t.name.clone(), History::default())).collect()));
        app.targets = Arc::new(std::sync::RwLock::new(Arc::new(targets)));
        (app, dir)
    }

    async fn page_data(app: &App) -> Value {
        let Json(v) = state(State(app.clone())).await;
        let _ = machines(State(app.clone())).await;
        let _ = series(State(app.clone()), Query(SeriesQuery { target: "prod".into(), range: None })).await;
        v
    }

    async fn until(app: &App, what: &str, done: impl Fn(&TargetState) -> bool) {
        for _ in 0..500 {
            if done(&app.store.lock().await.targets[0]) {
                return;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        panic!("never happened: {what}");
    }

    #[tokio::test]
    async fn the_page_data_answers_while_a_silent_box_is_checked() {
        let silent = silent_box().await;
        let (app, dir) = watching("health", vec![tgt("prod", &silent.url)]);
        let check = tokio::spawn(check_loop(app.clone()));
        silent.asked.notified().await;
        let v = tokio::time::timeout(Duration::from_secs(1), page_data(&app)).await.expect("the page data waits for the silent box");
        assert_eq!((v["targets"][0]["failures"].as_u64(), v["targets"][0]["checked_at"].is_null()), (Some(0), true), "answered before the check ended");
        until(&app, "the check's result", |t| t.failures == 1 && t.reason.as_deref().is_some_and(|r| r.starts_with("no answer")) && t.recent.len() == 1).await;
        check.abort();
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn the_page_data_answers_while_a_silent_box_is_asked_for_its_reports() {
        let silent = silent_box().await;
        let (app, dir) = watching("errors", vec![Target { token: Some("t".into()), ..tgt("prod", &silent.url) }]);
        let errors = tokio::spawn(errors_loop(app.clone()));
        silent.asked.notified().await;
        let v = tokio::time::timeout(Duration::from_secs(1), page_data(&app)).await.expect("the page data waits for the silent box");
        assert!(v["targets"][0]["errors_at"].is_null(), "answered before the pull ended");
        until(&app, "the pull's result", |t| t.errors_at.is_some() && t.errors_status.is_some()).await;
        errors.abort();
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn a_box_that_goes_down_is_one_alert_not_one_more_for_its_agent() {
        let silent = silent_box().await;
        let (app, dir) = watching("agent", vec![Target { token: Some("t".into()), ..tgt("prod", &silent.url) }]);
        {
            let mut store = app.store.lock().await;
            (store.targets[0].status, store.targets[0].failures) = (Status::Up, 2);
            app.metrics.lock().await.get_mut("prod").unwrap().agent_failures = 2;
        }
        let check = tokio::spawn(check_loop(app.clone()));
        silent.asked.notified().await;
        let metrics = tokio::spawn(metrics_loop(app.clone()));
        until(&app, "the box is down", |t| t.status == Status::Down).await;
        tokio::time::sleep(Duration::from_millis(200)).await;
        assert!(app.metrics.lock().await["prod"].agent_down, "the agent's third failure is counted");
        let kinds: Vec<String> = app.store.lock().await.targets[0].events.iter().map(|e| e.kind.clone()).collect();
        assert_eq!(kinds, vec!["down"]);
        check.abort();
        metrics.abort();
        let _ = std::fs::remove_dir_all(&dir);
    }

    fn app_container(service: &str, state: &str) -> Container {
        Container { name: format!("{service}-prod"), service: Some(service.into()), state: state.into(), up_since: (state == "running").then(|| at(-3600)), restarts: Some(0), ..Default::default() }
    }

    async fn say_samples(app: &App, samples: impl IntoIterator<Item = Sample>) -> Vec<String> {
        let mut alerts = vec![];
        for s in samples {
            alerts.extend(service_alerts(app, "prod", &crate::monitor_checks::looks(&[s])).await);
        }
        alerts
    }

    async fn event_lines(app: &App) -> Vec<(String, String)> {
        let Json(v) = state(State(app.clone())).await;
        let text = |e: &Value, k: &str| e[k].as_str().unwrap().to_owned();
        v["targets"][0]["events"].as_array().unwrap().iter().rev().map(|e| (text(e, "kind"), text(e, "text"))).collect()
    }

    #[tokio::test]
    async fn a_dead_api_instance_is_one_alert_and_one_line_and_so_is_its_return() {
        let (app, dir) = watching("dead-api", vec![tgt("prod", "http://127.0.0.1:9")]);
        app.store.lock().await.targets[0].status = Status::Up;
        let hour = |from: i64, api_2: &'static str| (from..from + 240).map(move |i| Sample { at: at(i * 15), containers: vec![app_container("api", "running"), app_container("api-2", api_2), app_container("api-3", "running")], ..Default::default() });
        assert!(say_samples(&app, hour(0, "running")).await.is_empty() && event_lines(&app).await.is_empty());
        assert_eq!(say_samples(&app, hour(240, "exited")).await, vec!["prod api-2 DOWN: its container is exited"]);
        let down = ("service-down".to_owned(), "prod api-2 DOWN: its container is exited".to_owned());
        assert_eq!(event_lines(&app).await, vec![down.clone()]);
        let again = App { store: Arc::new(Mutex::new(load(&dir).await)), ..app };
        assert!(say_samples(&again, hour(480, "exited")).await.is_empty(), "a restarted stats has said so already");
        assert_eq!(say_samples(&again, hour(720, "running")).await, vec!["prod api-2 UP after 2h 00m"]);
        assert_eq!(event_lines(&again).await, vec![down, ("service-up".to_owned(), "prod api-2 UP after 2h 00m".to_owned())]);
        let _ = std::fs::remove_dir_all(&dir);
    }

    fn disk_at(t: DateTime<Utc>, percent: u64) -> Sample {
        let disk = crate::agent::Disk { mount: "/home/docker".into(), used: 8_330_000_000 * percent, total: 833_000_000_000, avail: 8_330_000_000 * (100 - percent) };
        Sample { at: t, host: crate::agent::Host { disk: vec![disk], ..Default::default() }, ..Default::default() }
    }

    #[tokio::test]
    async fn a_nearly_full_disk_is_one_alert_and_one_line_and_so_is_its_return() {
        let (app, dir) = watching("full-disk", vec![tgt("prod", "http://127.0.0.1:9")]);
        set(&app, 0, Status::Up, 0, None).await;
        let t0 = Utc::now();
        let run = |ticks: std::ops::Range<i32>, percent: u64| ticks.map(move |i| disk_at(t0 + TimeDelta::seconds(15) * i, percent)).collect::<Vec<_>>();
        assert!(say_each(&app, "prod", run(0..8, 60)).await.is_empty() && event_lines(&app).await.is_empty());
        assert_eq!(say_each(&app, "prod", run(8..48, 95)).await, vec!["prod disk NEARLY FULL: 95% of /home/docker used"]);
        let full = ("service-down".to_owned(), "prod disk NEARLY FULL: 95% of /home/docker used".to_owned());
        assert_eq!(event_lines(&app).await, vec![full.clone()]);
        assert_eq!(app.store.lock().await.targets[0].status, Status::Up, "a full disk never makes the box down");
        let again = App { store: Arc::new(Mutex::new(load(&dir).await)), ..app };
        assert!(say_each(&again, "prod", run(48..60, 95)).await.is_empty(), "a restarted stats has said so already");
        assert_eq!(say_each(&again, "prod", run(60..70, 60)).await, vec!["prod disk has room again: 60% of /home/docker used"]);
        assert_eq!(event_lines(&again).await, vec![full, ("service-up".to_owned(), "prod disk has room again: 60% of /home/docker used".to_owned())]);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn a_full_disk_is_told_while_the_box_is_down_and_never_for_one_switched_off() {
        for (status, lines) in [(Status::Down, 1), (Status::Unknown, 1), (Status::Off, 0)] {
            let (app, dir) = watching("full-disk-down", vec![tgt("prod", "http://127.0.0.1:9")]);
            set(&app, 0, status, 3, None).await;
            let t0 = Utc::now();
            let said = say_batch(&app, "prod", (0..8).map(|i| disk_at(t0 + TimeDelta::seconds(15) * i, 100)).collect()).await;
            assert_eq!((said.len(), event_lines(&app).await.len()), (lines, lines), "{status:?}: {said:?}");
            let Json(v) = state(State(app.clone())).await;
            assert!(v["targets"][0].get("disk").is_none());
            assert_eq!(monitor_health(State(app.clone()), axum::http::HeaderMap::new()).await.0["ok"], true, "a full disk never fails health");
            let _ = std::fs::remove_dir_all(&dir);
        }
    }

    const ALL_APIS: &[&str] = &["api", "api-2", "api-3"];

    fn apis_of_three(t0: DateTime<Utc>, ticks: std::ops::Range<i32>, unhealthy: &[&str]) -> Vec<Sample> {
        let one = |s: &str| Container { up_since: Some(t0 - TimeDelta::hours(1)), health: Some(if unhealthy.contains(&s) { "unhealthy" } else { "healthy" }.into()), ..app_container(s, "running") };
        ticks.map(|i| Sample { at: t0 + TimeDelta::seconds(15) * i, containers: ALL_APIS.iter().map(|s| one(s)).collect(), ..Default::default() }).collect()
    }

    async fn say_batch(app: &App, name: &str, samples: Vec<Sample>) -> Vec<String> {
        service_alerts(app, name, &crate::monitor_checks::looks(&samples)).await
    }

    async fn say_each(app: &App, name: &str, samples: Vec<Sample>) -> Vec<String> {
        let mut said = vec![];
        for s in samples {
            said.extend(say_batch(app, name, vec![s]).await);
        }
        said
    }

    fn a_site_and_its_node(name: &str, node: Target) -> (App, PathBuf) {
        let (mut app, dir) = watching(name, vec![tgt("prod", "http://127.0.0.1:9"), node]);
        Arc::get_mut(&mut app.cfg).unwrap().targets = vec![tgt("prod", "http://127.0.0.1:9")];
        (app, dir)
    }

    async fn set(app: &App, i: usize, status: Status, failures: u32, since: Option<DateTime<Utc>>) {
        let mut store = app.store.lock().await;
        let t = &mut store.targets[i];
        (t.status, t.failures, t.since) = (status, failures, since);
    }

    #[tokio::test]
    async fn an_api_that_runs_but_never_answers_is_one_alert_and_one_line_and_so_is_its_return() {
        let (app, dir) = watching("hung-api", vec![tgt("prod", "http://127.0.0.1:9")]);
        let t0 = Utc::now() + TimeDelta::minutes(1);
        set(&app, 0, Status::Up, 0, None).await;
        assert!(say_each(&app, "prod", apis_of_three(t0, 0..8, &[])).await.is_empty());
        assert_eq!(say_each(&app, "prod", apis_of_three(t0, 8..72, &["api-2"])).await, vec!["prod api-2 DOWN: it runs but fails its health check"]);
        assert_eq!(say_each(&app, "prod", apis_of_three(t0, 72..80, &[])).await, vec!["prod api-2 UP after 16m 00s"]);
        let lines: Vec<String> = event_lines(&app).await.into_iter().map(|(kind, _)| kind).collect();
        assert_eq!(lines, vec!["service-down", "service-up"]);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn a_database_outage_is_the_site_s_line_and_not_one_more_for_each_api() {
        for (name, node) in [("no-database", Target { fleet: true, ..tgt("node", "http://127.0.0.1:9") }), ("no-database-fixed", tgt("node", "http://127.0.0.1:4300"))] {
            let (app, dir) = a_site_and_its_node(name, node);
            let t0 = Utc::now() + TimeDelta::minutes(1);
            let up = Some(t0 - TimeDelta::hours(1));
            set(&app, 1, Status::Up, 0, up).await;
            set(&app, 0, Status::Up, 0, up).await;
            say_each(&app, "node", apis_of_three(t0, 0..8, &[])).await;
            set(&app, 0, Status::Up, 2, up).await;
            assert!(say_each(&app, "node", apis_of_three(t0, 8..16, ALL_APIS)).await.is_empty(), "the site is one miss from down");
            set(&app, 0, Status::Down, 3, Some(t0)).await;
            assert!(say_each(&app, "node", apis_of_three(t0, 16..24, ALL_APIS)).await.is_empty(), "the site's own line says it");
            set(&app, 0, Status::Up, 0, Some(t0 + TimeDelta::seconds(15 * 24 - 1))).await;
            assert!(say_each(&app, "node", apis_of_three(t0, 24..26, ALL_APIS)).await.is_empty(), "docker asks again within 15 s");
            assert!(say_each(&app, "node", apis_of_three(t0, 26..34, &[])).await.is_empty());
            assert_eq!(say_each(&app, "node", apis_of_three(t0, 34..42, &["api-3"])).await, vec!["node api-3 DOWN: it runs but fails its health check"], "the site still answers through the others");
            let _ = std::fs::remove_dir_all(&dir);
        }
    }

    #[tokio::test]
    async fn samples_from_an_outage_that_arrive_after_it_are_not_a_line_for_each_api() {
        for who in [0, 1] {
            let (app, dir) = a_site_and_its_node("late", Target { fleet: true, ..tgt("node", "http://127.0.0.1:9") });
            let t0 = Utc::now() + TimeDelta::minutes(1);
            set(&app, 0, Status::Up, 0, None).await;
            set(&app, 1, Status::Up, 0, None).await;
            say_batch(&app, "node", apis_of_three(t0, 0..4, &[])).await;
            set(&app, who, Status::Up, 0, Some(t0 + TimeDelta::seconds(15 * 19 + 5))).await;
            assert!(say_batch(&app, "node", apis_of_three(t0, 4..20, ALL_APIS)).await.is_empty());
            assert!(say_each(&app, "node", apis_of_three(t0, 20..22, ALL_APIS)).await.is_empty(), "docker asks again within 15 s");
            assert_eq!(say_each(&app, "node", apis_of_three(t0, 22..30, &["api-2"])).await.len(), 1, "one that stays hung is still told");
            let _ = std::fs::remove_dir_all(&dir);
        }
    }

    #[tokio::test]
    async fn samples_from_before_stats_started_are_not_a_line_for_each_api() {
        let (app, dir) = a_site_and_its_node("reboot", Target { fleet: true, ..tgt("node", "http://127.0.0.1:9") });
        let t0 = Utc::now() - TimeDelta::minutes(10);
        set(&app, 0, Status::Up, 1, Some(t0 - TimeDelta::days(1))).await;
        set(&app, 1, Status::Up, 0, Some(t0 - TimeDelta::days(1))).await;
        let backlog = [apis_of_three(t0, 0..3, &[]), apis_of_three(t0, 3..20, ALL_APIS)].concat();
        assert!(say_batch(&app, "node", backlog).await.is_empty());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn a_box_that_stops_answering_is_not_one_more_line_for_each_api_on_it() {
        let (app, dir) = watching("whole-box", vec![tgt("prod", "http://127.0.0.1:9")]);
        app.store.lock().await.targets[0].status = Status::Up;
        let all = |from: i64, state: &'static str| (from..from + 8).map(move |i| Sample { at: at(i * 15), containers: ["api", "api-2", "api-3"].map(|s| app_container(s, state)).to_vec(), ..Default::default() });
        say_samples(&app, all(0, "running")).await;
        app.store.lock().await.targets[0].failures = 2;
        assert!(say_samples(&app, all(8, "exited")).await.is_empty() && event_lines(&app).await.is_empty(), "the box's own line says it");
        app.store.lock().await.targets[0].failures = 1;
        assert_eq!(say_samples(&app, all(16, "exited")).await.len(), 3, "one missed check hides nothing");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn a_machine_that_moves_during_a_check_does_not_get_the_old_address_s_answer() {
        let silent = silent_box().await;
        let list = serve(Router::new().route("/", get(|| async { Json(json!([{ "name": "node", "url": "http://127.0.0.2:4300", "token": "t", "state": "online" }])) }))).await;
        let node = Target { fleet: true, ..tgt("node", &silent.url.replace("127.0.0.1", "localhost")) };
        let (mut app, dir) = watching("moved", vec![node]);
        {
            let cfg = Arc::get_mut(&mut app.cfg).unwrap();
            cfg.targets = vec![];
            cfg.targets_url = Some(list);
            cfg.targets_token = Some("t".into());
            cfg.fleet_net = Net::parse("127.0.0.0/8").unwrap();
        }
        let check = tokio::spawn(check_loop(app.clone()));
        silent.asked.notified().await;
        let fleet = tokio::spawn(fleet_loop(app.clone(), FleetTracker::default()));
        while !dir.join(FLEET_FILE).exists() {
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        tokio::time::sleep(Duration::from_millis(200)).await;
        silent.answer.notify_one();
        until(&app, "checked and moved", |t| t.checked_at.is_some() && t.url == "http://127.0.0.2:4300").await;
        assert_eq!(app.store.lock().await.targets[0].health_path, None, "the new address is asked from scratch");
        check.abort();
        fleet.abort();
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn the_page_gets_the_rows_only_when_its_copy_is_old() {
        let mut c = DeployCache::default();
        assert_eq!(deploy_answer(&c, None)["log"], Value::Null);
        c.any = true;
        c.version = 4;
        c.deploys = vec![dep(2, "v2"), dep(1, "v1")];
        c.events = json!([]);
        let fresh = deploy_answer(&c, Some(3));
        assert_eq!((fresh["log"]["deploys"].as_array().map(Vec::len), fresh["log"]["version"].as_u64(), fresh["log"]["count"].as_u64()), (Some(2), Some(4), Some(2)));
        let same = deploy_answer(&c, Some(4));
        assert!(same["log"].get("deploys").is_none());
        assert_eq!((same["log"]["same"].as_bool(), same["log"]["count"].as_u64()), (Some(true), Some(2)));
    }

    fn gated(gate: Gate) -> App {
        reading_versions(gate, None)
    }

    fn reading_versions(gate: Gate, versions_from: Option<String>) -> App {
        let gate = Arc::new(gate);
        let target = Target { name: "prod".into(), url: "http://127.0.0.1:9".into(), token: None, off: false, fleet: false };
        let mut t = TargetState { name: "prod".into(), url: target.url.clone(), ..Default::default() };
        merge_errors(&mut t, vec![json!({ "id": 1, "ip": "203.0.113.9", "name": "billy" })]);
        App {
            cfg: Arc::new(Config {
                targets: vec![target.clone()],
                targets_url: None,
                targets_token: None,
                fleet_net: Net::parse(FLEET_NET).unwrap(),
                probes: vec![],
                webhook: None,
                check_every: Duration::from_secs(15),
                errors_every: Duration::from_secs(60),
                metrics_every: Duration::from_secs(15),
                down_after: 3,
                data_dir: std::env::temp_dir(),
                backup_dir: PathBuf::from("/nonexistent/backup-status"),
                port: 0,
                push_port: None,
                build: "b1".into(),
                version: "b1".into(),
                hub_ip: Some("10.66.0.1".into()),
                api_source: vec![],
                versions_from,
                follow: false,
                stats_follow: false,
                registry: REGISTRY.into(),
                live: LiveCfg::default(),
            }),
            targets: Arc::new(std::sync::RwLock::new(Arc::new(vec![target]))),
            machines: Arc::default(),
            rolls: Arc::default(),
            store: Arc::new(Mutex::new(Store { targets: vec![t], probes: vec![] })),
            round: Arc::default(),
            metrics: Arc::default(),
            faults: Arc::default(),
            started: Instant::now(),
            boxes: quick(true),
            fleet_http: fleet_client().unwrap(),
            reach: quick(false),
            hooks: quick(false),
            github: Arc::new(GitHubGate::new(crate::github_gate::Config::from_vars(Some("Iv-fake-client".into()), Some("pl-secret-monitor".into()), Some("19499098".into()), None))),
            gate,
            tickets: Arc::default(),
            deploy_log: Arc::default(),
            versions: Arc::default(),
            repo: Arc::default(),
            slots: crate::slot_ctl::ctl(std::env::temp_dir().join(format!("monitor-slots-{}", std::process::id())), String::new(), String::new(), String::new(), None, quick(false)),
            follow_alerts: Arc::default(),
            wake: Arc::default(),
        }
    }

    const DATA: [&str; 9] = [
        "/api/monitor",
        "/api/monitor/me",
        "/api/monitor/metrics?target=prod&range=1h",
        "/api/monitor/timings?range=1h",
        "/api/monitor/timings/series?target=prod&range=1h&key=x",
        "/api/monitor/timings/errors?target=prod&key=x",
        "/api/monitor/architecture?target=prod",
        "/api/monitor/machines",
        "/api/monitor/deploys",
    ];

    fn reader(app: &App) -> String {
        format!("{}={}", crate::github_gate::COOKIE, crate::github_gate::open_for_test(&app.github, None, 19499098, "ZeroNerodaHero"))
    }

    async fn unknown_route(c: &reqwest::Client, base: &str, cookie: &str) -> (u16, String) {
        let res = c.post(format!("{base}/api/monitor/no-such-route")).header("cookie", cookie).json(&json!({})).send().await.unwrap();
        (res.status().as_u16(), res.text().await.unwrap())
    }

    #[tokio::test]
    async fn the_page_offers_only_github_and_every_data_route_is_401_until_signed_in() {
        let app = gated(Gate::new());
        let cookie = reader(&app);
        let base = serve(router(app)).await;
        let c = quick(false);

        let login = c.get(format!("{base}/")).send().await.unwrap();
        assert_eq!(login.status(), 200);
        assert!(login.headers()["cache-control"].to_str().unwrap().contains("no-store"));
        let html = login.text().await.unwrap();
        assert!(html.contains(r#"id="login""#) && html.contains(r#"<body data-github="on">"#) && html.contains(r#"id="gh-start""#));
        for gone in ["/api/monitor/login", "type=\"password\"", r#"id="user""#, r#"id="password""#, r#"class="or""#, "prod", "203.0.113.9", "/api/monitor/metrics", "setInterval"] {
            assert!(!html.contains(gone), "the sign-in page has {gone} in it");
        }
        assert_eq!(c.get(format!("{base}/health")).send().await.unwrap().status(), 200);

        for path in DATA {
            for bad in [None, Some(format!("stats_session={}", crate::github_gate::random_hex()))] {
                let mut req = c.get(format!("{base}{path}"));
                if let Some(bad) = &bad {
                    req = req.header("cookie", bad);
                }
                let res = req.send().await.unwrap();
                assert_eq!(res.status(), 401, "{path} with {bad:?}");
                assert!(!res.text().await.unwrap().contains("203.0.113.9"));
            }
        }

        let unknown = unknown_route(&c, &base, "").await;
        assert_eq!(unknown.0, 404);
        for path in ["/api/monitor/login", "/api/monitor/account/password"] {
            for body in [json!({ "user": "billy", "password": "hunter2" }), json!({ "old": "a", "new": "b", "confirm": "b" })] {
                let res = c.post(format!("{base}{path}")).json(&body).send().await.unwrap();
                assert!(res.headers().get("set-cookie").is_none(), "{path}");
                assert_eq!((res.status().as_u16(), res.text().await.unwrap()), unknown, "{path} is gone, like any unknown route");
            }
            let res = c.post(format!("{base}{path}")).header("cookie", &cookie).json(&json!({ "old": "a", "new": "b", "confirm": "b" })).send().await.unwrap();
            assert_eq!((res.status().as_u16(), res.text().await.unwrap()), unknown_route(&c, &base, &cookie).await, "{path} signed in");
        }

        let page = c.get(format!("{base}/")).header("cookie", &cookie).send().await.unwrap().text().await.unwrap();
        assert!(page.contains("/api/monitor/metrics") && !page.contains(r#"id="login""#), "signed in, / is the dashboard");
        assert!(!page.contains("/api/monitor/account/password") && !page.contains("change password") && !page.contains(r#"id="pw""#), "no password control in the header");
        let st = c.get(format!("{base}/api/monitor")).header("cookie", &cookie).send().await.unwrap();
        assert_eq!(st.status(), 200);
        let st: Value = st.json().await.unwrap();
        assert_eq!(st["targets"][0]["errors"][0]["ip"], "203.0.113.9", "signed in, the reports are there");
        assert!(st["monitor"].get("user").is_none());
        for path in DATA {
            let res = c.get(format!("{base}{path}")).header("cookie", &cookie).send().await.unwrap();
            assert_ne!(res.status(), 401, "{path} signed in");
        }
        let me: Value = c.get(format!("{base}/api/monitor/me")).header("cookie", &cookie).send().await.unwrap().json().await.unwrap();
        assert_eq!(me, json!({ "github": { "login": "ZeroNerodaHero", "avatar_url": "", "id": 19499098 }, "editing": "on", "standalone": true, "user": null, "level": "edit", "account": false }));

        let out = c.post(format!("{base}/api/monitor/logout")).header("cookie", &cookie).send().await.unwrap();
        assert_eq!(out.status(), 204);
        let cleared: Vec<&str> = out.headers().get_all("set-cookie").iter().map(|v| v.to_str().unwrap()).collect();
        assert!(cleared.iter().any(|c| c.starts_with("stats_session=;") && c.contains("Max-Age=0")), "{cleared:?}");
        assert!(cleared.iter().any(|c| c.starts_with("__Host-stats_gh=;") && c.contains("Max-Age=0")), "{cleared:?}");
        assert_eq!(c.get(format!("{base}/api/monitor")).header("cookie", &cookie).send().await.unwrap().status(), 401, "a replayed cookie is nobody");
        let again = c.get(format!("{base}/")).header("cookie", &cookie).send().await.unwrap().text().await.unwrap();
        assert!(again.contains(r#"id="login""#), "signed out, / is the sign-in screen again");
    }

    #[tokio::test]
    async fn github_switched_off_says_so_and_lets_nobody_in() {
        let mut app = gated(Gate::new());
        let cookie = reader(&app);
        app.github = Arc::new(GitHubGate::new(crate::github_gate::Config::from_vars(None, None, None, None)));
        let base = serve(router(app)).await;
        let c = quick(false);
        let html = c.get(format!("{base}/")).header("cookie", &cookie).send().await.unwrap().text().await.unwrap();
        assert!(html.contains(r#"<body data-github="off">"#) && html.contains("github sign-in is not set up"));
        assert!(!html.contains("type=\"password\"") && !html.contains("/api/monitor/login"));
        let start = c.get(format!("{base}/api/monitor/github/start")).send().await.unwrap();
        assert_eq!(start.status(), 403);
        assert_eq!(start.json::<Value>().await.unwrap()["error"], crate::github_gate::OFF);
        for path in DATA {
            assert_eq!(c.get(format!("{base}{path}")).header("cookie", &cookie).send().await.unwrap().status(), 401, "{path}");
        }
        assert_eq!(c.post(format!("{base}/api/monitor/login")).json(&json!({ "user": "billy", "password": "hunter2" })).send().await.unwrap().status(), 404);
    }

    #[test]
    fn nothing_reads_the_old_password_settings() {
        for (name, src) in [("monitor.rs", include_str!("monitor.rs")), ("monitor_gate.rs", include_str!("monitor_gate.rs")), ("github_gate.rs", include_str!("github_gate.rs"))] {
            for key in ["STATS_USER", "STATS_PASSWORD", "PUBLIC"] {
                assert!(!src.contains(&format!("var(\"{key}\")")), "{name} still reads {key}");
            }
        }
    }

    #[tokio::test]
    async fn a_cross_site_change_with_a_good_cookie_is_refused_and_the_stats_page_is_not() {
        let app = gated(Gate::new());
        let cookie = reader(&app);
        let github = app.github.clone();
        let base = serve(router(app)).await;
        let c = reqwest::Client::new();
        for (origin, site) in [("https://evil.example", None), ("http://evil.example", Some("cross-site")), (base.as_str(), Some("same-site")), ("null", None)] {
            for path in ["/api/monitor/logout", "/api/monitor/github/logout", "/api/monitor/slots/deploy", "/api/monitor/slots/promote", "/api/monitor/slots/flags", "/api/monitor/mod/allow", "/api/monitor/mod/allow/me", "/api/monitor/mod/allow/1/remove", "/api/monitor/mod/ip-bans/1/lift"] {
                let mut req = c.post(format!("{base}{path}")).header("cookie", &cookie).header("origin", origin).json(&json!({}));
                if let Some(site) = site {
                    req = req.header("sec-fetch-site", site);
                }
                let res = req.send().await.unwrap();
                assert_eq!(res.status(), 403, "{path} from {origin}");
                assert_eq!(res.json::<Value>().await.unwrap()["error"], crate::monitor_gate::CROSS_SITE);
            }
        }
        let mut h = axum::http::HeaderMap::new();
        h.insert(axum::http::header::COOKIE, cookie.parse().unwrap());
        assert!(github.reader(&h, Instant::now()), "the refused sign-outs did nothing");
        let out = c.post(format!("{base}/api/monitor/logout")).header("cookie", &cookie).header("origin", &base).header("sec-fetch-site", "same-origin").send().await.unwrap();
        assert_eq!(out.status(), 204);
        assert!(!github.reader(&h, Instant::now()));
        assert_eq!(c.get(format!("{base}/api/monitor")).header("cookie", &cookie).send().await.unwrap().status(), 401, "a replayed cookie is nobody");
    }

    #[tokio::test]
    async fn the_deploy_token_still_deploys_without_an_origin_and_is_never_a_session() {
        let dir = std::env::temp_dir().join(format!("monitor-slots-token-{}", crate::github_gate::random_hex()));
        let token = format!("pl-deploy-{}", crate::github_gate::random_hex());
        let mut app = gated(Gate::new());
        let runner = format!("pl-runner-{}", crate::github_gate::random_hex());
        app.slots = crate::slot_ctl::ctl(dir.clone(), token.clone(), "http://127.0.0.1:9".into(), runner.clone(), None, quick(false));
        let base = serve(router(app)).await;
        let c = reqwest::Client::new();
        let body = json!({ "slot": "beta", "version": "v1" });
        let wrong = c.post(format!("{base}/api/monitor/slots/deploy")).bearer_auth("pl-wrong").json(&body).send().await.unwrap();
        assert_eq!(wrong.status(), 401);
        for (path, t) in ["/", "/api/monitor", "/api/monitor/me", "/api/monitor/mod"].into_iter().flat_map(|p| [(p, token.clone()), (p, runner.clone())]) {
            let res = c.get(format!("{base}{path}")).bearer_auth(&t).send().await.unwrap();
            assert!(res.headers().get("set-cookie").is_none());
            let st = res.status().as_u16();
            let body = res.text().await.unwrap();
            assert!(st == 401 || body.contains(r#"id="login""#), "{path}: a machine token reads nothing");
        }
        for origin in [None, Some("https://github.com")] {
            let mut req = c.post(format!("{base}/api/monitor/slots/deploy")).bearer_auth(&token).json(&body);
            if let Some(o) = origin {
                req = req.header("origin", o);
            }
            let res = req.send().await.unwrap();
            assert!(res.headers().get("set-cookie").is_none(), "the token opens no session");
            let st = res.status().as_u16();
            let said = res.json::<Value>().await.unwrap_or(Value::Null);
            assert!(st != 401 && st != 403, "{origin:?}: {st} {said}");
            assert_ne!(said["error"], crate::monitor_gate::CROSS_SITE);
        }
        let _ = std::fs::remove_dir_all(dir);
    }

    #[tokio::test]
    async fn the_poll_gets_a_new_cookie_at_most_once_a_day() {
        let app = gated(Gate::new());
        let cookie = reader(&app);
        let token = cookie.split_once('=').unwrap().1.to_owned();
        let github = app.github.clone();
        let base = serve(router(app)).await;
        let c = reqwest::Client::new();
        let poll = || async { c.get(format!("{base}/api/monitor/me")).header("cookie", &cookie).send().await.unwrap() };
        for _ in 0..3 {
            let res = poll().await;
            assert_eq!(res.status(), 200);
            assert!(res.headers().get("set-cookie").is_none(), "a fresh session gets no new cookie");
        }
        github.age(&token, Duration::from_secs(24 * 3600));
        let res = poll().await;
        let set: Vec<String> = res.headers().get_all("set-cookie").iter().map(|v| v.to_str().unwrap().to_owned()).collect();
        assert_eq!(set, [format!("__Host-stats_gh={token}; Path=/; Max-Age=2592000; HttpOnly; Secure; SameSite=Lax")]);
        assert!(poll().await.headers().get("set-cookie").is_none(), "renewed once, then quiet again");
        let stale = format!("__Host-stats_gh={}", crate::github_gate::random_hex());
        let res = c.get(format!("{base}/api/monitor/me")).header("cookie", &stale).send().await.unwrap();
        assert_eq!(res.status(), 401);
        assert!(res.headers().get("set-cookie").is_none(), "an unknown cookie is never renewed");
    }

    async fn github_mock(id: u64, login: &'static str) -> String {
        let app = Router::new()
            .route("/login/oauth/access_token", post(|axum::Form(f): axum::Form<HashMap<String, String>>| async move { Json(json!({ "access_token": format!("pl-token-{}", f["code"]), "token_type": "bearer" })) }))
            .route("/user", get(move || async move { Json(json!({ "id": id, "login": login, "avatar_url": "https://avatars.githubusercontent.com/u/1?v=4" })) }));
        serve(app).await
    }

    fn with_github(mut app: App, mock: &str, allowed: &str) -> App {
        let mut cfg = crate::github_gate::Config::from_vars(Some("Iv-fake-client".into()), Some(format!("pl-secret-{}", crate::github_gate::random_hex())), Some(allowed.into()), None);
        cfg.token_url = format!("{mock}/login/oauth/access_token");
        cfg.api_url = mock.to_owned();
        app.github = Arc::new(GitHubGate::new(cfg));
        app
    }

    fn set_cookies(res: &reqwest::Response) -> Vec<String> {
        res.headers().get_all("set-cookie").iter().map(|v| v.to_str().unwrap().to_owned()).collect()
    }

    fn cookie_value(set: &[String], name: &str) -> Option<String> {
        set.iter().find_map(|c| c.strip_prefix(&format!("{name}="))).map(|c| c.split(';').next().unwrap().to_owned()).filter(|v| !v.is_empty())
    }

    async fn github_start(c: &reqwest::Client, base: &str, cookie: Option<&str>) -> (String, String) {
        let mut req = c.get(format!("{base}/api/monitor/github/start"));
        if let Some(cookie) = cookie {
            req = req.header("cookie", cookie);
        }
        let res = req.send().await.unwrap();
        assert_eq!(res.status(), 302);
        let to = res.headers()["location"].to_str().unwrap().to_owned();
        assert!(to.starts_with("https://github.com/login/oauth/authorize?") && to.contains("code_challenge_method=S256"));
        let set = set_cookies(&res);
        let pre_line = set.iter().find(|c| c.starts_with("__Host-stats_pre=")).expect("a pre-login cookie");
        for part in ["Path=/", "Max-Age=600", "HttpOnly", "Secure", "SameSite=Strict"] {
            assert!(pre_line.split("; ").any(|p| p == part), "{pre_line} has no {part}");
        }
        assert!(!pre_line.to_lowercase().contains("domain"));
        let state = to.split(['?', '&']).find_map(|kv| kv.strip_prefix("state=")).unwrap().to_owned();
        (state, cookie_value(&set, "__Host-stats_pre").unwrap())
    }

    #[tokio::test]
    async fn github_signs_in_from_the_login_screen_without_a_password() {
        let mock = github_mock(19499098, "ZeroNerodaHero").await;
        let base = serve(router(with_github(gated(Gate::new()), &mock, "19499098"))).await;
        let c = quick(false);
        let html = c.get(format!("{base}/")).send().await.unwrap().text().await.unwrap();
        assert!(html.contains(r#"<body data-github="on">"#) && html.contains(r#"body[data-github="off"] #gh-start"#) && html.contains("/api/monitor/github/start"));

        let (state, _) = github_start(&c, &base, None).await;
        let cb = c.get(format!("{base}/api/monitor/github/callback?code=x1&state={state}")).send().await.unwrap();
        assert_eq!(cb.status(), 200);
        assert!(cb.headers().get("set-cookie").is_none(), "the callback reads and sets no cookies");
        assert!(cb.text().await.unwrap().contains("/api/monitor/github/finish?code=x1&amp;state="));
        let res = c.get(format!("{base}/api/monitor/github/finish?code=x1&state={state}")).send().await.unwrap();
        assert_eq!(res.status(), 400, "no pre cookie, no session");
        assert!(!set_cookies(&res).iter().any(|c| c.starts_with("__Host-stats_pre=")), "no pre cookie, nothing to clear");
        assert!(cookie_value(&set_cookies(&res), "__Host-stats_gh").is_none());

        let (state, pre) = github_start(&c, &base, None).await;
        let res = c.get(format!("{base}/api/monitor/github/finish?code=x1&state={state}")).header("cookie", format!("__Host-stats_pre={}", crate::github_gate::random_hex())).send().await.unwrap();
        assert_eq!(res.status(), 400, "another browser's pre cookie");
        let finish = format!("{base}/api/monitor/github/finish?code=x1&state={state}");
        let res = c.get(&finish).header("cookie", format!("__Host-stats_pre={pre}")).send().await.unwrap();
        assert_eq!(res.status(), 302);
        let again = c.get(&finish).header("cookie", format!("__Host-stats_pre={pre}")).send().await.unwrap();
        assert_eq!(again.status(), 400, "a replayed callback makes no second session");
        assert!(cookie_value(&set_cookies(&again), "__Host-stats_gh").is_none());
        assert_eq!(res.headers()["location"], "/");
        let set = set_cookies(&res);
        assert!(set.iter().any(|c| c.starts_with("__Host-stats_pre=;") && c.contains("Max-Age=0")), "{set:?}");
        let gh_line = set.iter().find(|c| c.starts_with("__Host-stats_gh=")).unwrap();
        assert!(gh_line.ends_with("; Path=/; Max-Age=2592000; HttpOnly; Secure; SameSite=Lax"), "{gh_line}");
        let cookie = format!("__Host-stats_gh={}", cookie_value(&set, "__Host-stats_gh").unwrap());

        let page = c.get(format!("{base}/")).header("cookie", &cookie).send().await.unwrap().text().await.unwrap();
        assert!(page.contains("/api/monitor/metrics") && !page.contains(r#"id="login""#), "a standalone github session sees the dashboard");
        for path in DATA {
            let res = c.get(format!("{base}{path}")).header("cookie", &cookie).send().await.unwrap();
            assert_ne!(res.status(), 401, "{path} with github");
        }
        let me: Value = c.get(format!("{base}/api/monitor/me")).header("cookie", &cookie).send().await.unwrap().json().await.unwrap();
        assert_eq!((me["github"]["login"].as_str(), me["editing"].as_str(), me["standalone"].as_bool()), (Some("ZeroNerodaHero"), Some("on"), Some(true)));

        let out = c.post(format!("{base}/api/monitor/logout")).header("cookie", &cookie).send().await.unwrap();
        assert_eq!(out.status(), 204);
        assert!(set_cookies(&out).iter().any(|c| c.starts_with("__Host-stats_gh=;") && c.contains("Max-Age=0")));
        assert_eq!(c.get(format!("{base}/api/monitor")).header("cookie", &cookie).send().await.unwrap().status(), 401);
        assert!(c.get(format!("{base}/")).header("cookie", &cookie).send().await.unwrap().text().await.unwrap().contains(r#"id="login""#));
    }

    #[tokio::test]
    async fn a_github_account_off_the_list_gets_no_session_and_lands_on_denied() {
        let mock = github_mock(42, "someone").await;
        let base = serve(router(with_github(gated(Gate::new()), &mock, "19499098"))).await;
        let c = quick(false);
        let (state, pre) = github_start(&c, &base, None).await;
        let res = c.get(format!("{base}/api/monitor/github/finish?code=x1&state={state}")).header("cookie", format!("__Host-stats_pre={pre}")).send().await.unwrap();
        assert_eq!(res.status(), 302);
        assert_eq!(res.headers()["location"], "/?github=denied");
        assert!(cookie_value(&set_cookies(&res), "__Host-stats_gh").is_none());
        for path in DATA {
            assert_eq!(c.get(format!("{base}{path}")).send().await.unwrap().status(), 401, "{path}");
        }
    }

    async fn error_of(res: reqwest::Response) -> (u16, String) {
        let status = res.status().as_u16();
        (status, res.json::<Value>().await.unwrap()["error"].as_str().unwrap_or("").to_owned())
    }

    async fn status_with(c: &reqwest::Client, url: &str, cookie: &str) -> u16 {
        c.get(url).header("cookie", cookie).send().await.unwrap().status().as_u16()
    }

    const MOD_READS: [&str; 4] = ["/api/monitor/mod", "/api/monitor/mod/allow", "/api/monitor/mod/ip-bans?q=pl", "/api/monitor/mod/blocks?kind=vpn&since=24h"];
    const MOD_WRITES: [&str; 4] = ["/api/monitor/mod/allow", "/api/monitor/mod/allow/me", "/api/monitor/mod/allow/3/remove", "/api/monitor/mod/ip-bans/4/lift"];

    fn gh_bound(app: &App, session: &str) -> String {
        format!("{}={}", crate::github_gate::COOKIE, crate::github_gate::open_for_test(&app.github, Some(session), 19499098, "ZeroNerodaHero"))
    }

    #[tokio::test]
    async fn a_github_sign_in_on_the_list_reads_and_writes_mod_through_a_ticket_admin_redeems() {
        let admin = crate::monitor_gate::tests::Admin::with(&[("pl-fay", "pl-fay-password-1", "view")]);
        let url = crate::monitor_gate::tests::mock_admin(admin.clone()).await;
        let app = with_github(gated(Gate::new().with_accounts(Some(&url))), "http://127.0.0.1:9", "19499098, 42");
        let node = Target { name: "eve".into(), url: "http://10.66.7.2:4300".into(), token: Some("node-token-0123456789".into()), off: false, fleet: true };
        *app.targets.write().unwrap() = Arc::new(vec![node]);
        *admin.stats.lock().unwrap() = Some((serve(push_router(app.clone())).await, "node-token-0123456789".into()));
        admin.github_ids.lock().unwrap().push(19499098);
        let base = serve(router(app.clone())).await;
        let c = quick(false);
        let gh = |id: u64, login: &str| format!("{}={}", crate::github_gate::COOKIE, crate::github_gate::open_for_test(&app.github, None, id, login));
        let post = |path: &str, cookie: &str, body: Value| c.post(format!("{base}{path}")).header("cookie", cookie).header("x-forwarded-for", "198.51.100.30").json(&body).send();

        let billy = gh(19499098, "ZeroNerodaHero");
        for path in MOD_READS {
            assert_eq!(status_with(&c, &format!("{base}{path}"), &billy).await, 200, "{path}: a github sign-in on the list reads");
        }
        let summary: Value = c.get(format!("{base}/api/monitor/mod")).header("cookie", &billy).send().await.unwrap().json().await.unwrap();
        assert_eq!((summary["level"].clone(), summary["username"].clone()), (json!("edit"), json!("gh:ZeroNerodaHero")));
        admin.mods.lock().unwrap().clear();
        let res = post("/api/monitor/mod/allow", &billy, json!({ "entry": "203.0.113.0/24", "note": "office", "added_by": "someone else" })).await.unwrap();
        assert_eq!(res.status(), 201);
        assert_eq!(res.json::<Value>().await.unwrap()["added_by"], "gh:ZeroNerodaHero", "admin records the github login, never a password user's name");
        let res = post("/api/monitor/mod/allow/me", &billy, json!({ "note": "home" })).await.unwrap();
        assert_eq!(res.json::<Value>().await.unwrap()["cidr"], "198.51.100.30");
        assert_eq!(post("/api/monitor/mod/allow/3/remove", &billy, Value::Null).await.unwrap().status(), 200);
        assert_eq!(post("/api/monitor/mod/ip-bans/4/lift", &billy, Value::Null).await.unwrap().status(), 200);
        let sent = admin.mods.lock().unwrap().clone();
        assert_eq!(sent[0]["body"], json!({ "entry": "203.0.113.0/24", "note": "office" }));
        assert!(sent.iter().all(|m| m["by"] == "gh:ZeroNerodaHero" && m["ip"] == "198.51.100.30"));

        let listed_here_only = gh(42, "pl-stranger");
        assert_eq!(error_of(c.get(format!("{base}/api/monitor/mod")).header("cookie", &listed_here_only).send().await.unwrap()).await, (403, "no access to this site".to_owned()), "admin checks its own list too");
        assert_eq!(post("/api/monitor/mod/allow", &listed_here_only, json!({ "entry": "203.0.113.7" })).await.unwrap().status(), 403);

        admin.mods.lock().unwrap().clear();
        let off_list = gh(7, "pl-nobody");
        for path in MOD_READS {
            assert_eq!(status_with(&c, &format!("{base}{path}"), &off_list).await, 401, "{path}: a github id off the list");
        }
        for path in MOD_WRITES {
            assert_eq!(post(path, &off_list, json!({ "entry": "203.0.113.7" })).await.unwrap().status(), 401, "{path}: a github id off the list");
            assert_eq!(c.post(format!("{base}{path}")).json(&json!({ "entry": "203.0.113.7" })).send().await.unwrap().status(), 401, "{path}: signed out");
        }
        assert!(admin.mods.lock().unwrap().is_empty(), "admin never asked for them");

        for gone in [format!("stats_session={}", crate::github_gate::random_hex()), gh_bound(&app, &crate::github_gate::random_hex())] {
            assert_eq!(status_with(&c, &format!("{base}/api/monitor/mod"), &gone).await, 401, "no password or bound session reads mod");
        }

        *admin.answer.lock().unwrap() = Some(401);
        assert_eq!(error_of(c.get(format!("{base}/api/monitor/mod")).header("cookie", &billy).send().await.unwrap()).await, (503, crate::monitor_gate::UNREACHABLE.to_owned()), "admin refusing a ticket is never a pass");
        *admin.answer.lock().unwrap() = None;
        assert_eq!(status_with(&c, &format!("{base}/api/monitor/mod"), &billy).await, 200);
    }

    #[tokio::test]
    async fn a_mod_ticket_is_told_once_only_to_a_known_machine_and_only_for_an_id_still_on_the_list() {
        let app = with_github(gated(Gate::new()), "http://127.0.0.1:9", "19499098");
        let node = Target { name: "eve".into(), url: "http://10.66.7.2:4300".into(), token: Some("node-token-0123456789".into()), off: false, fleet: true };
        *app.targets.write().unwrap() = Arc::new(vec![node]);
        let base = serve(push_router(app.clone())).await;
        let c = quick(false);
        let redeem = |token: Option<&str>, ticket: &str| {
            let req = c.post(format!("{base}/github-ticket")).json(&json!({ "ticket": ticket }));
            let req = match token {
                Some(t) => req.bearer_auth(t),
                None => req,
            };
            async move {
                let res = req.send().await.unwrap();
                (res.status().as_u16(), res.json::<Value>().await.unwrap_or(Value::Null))
            }
        };
        let call = crate::monitor_mod::call_of("POST", "/api/shared/mod/allow", b"{}");
        let t = app.tickets.mint(19499098, "ZeroNerodaHero", call.clone(), Instant::now()).unwrap();
        assert_eq!(redeem(None, &t).await, (401, json!({ "error": "token refused" })));
        assert_eq!(redeem(Some("nope"), &t).await, (401, json!({ "error": "token refused" })), "a wrong token learns nothing and spends nothing");
        let raw = c.post(format!("{base}/github-ticket")).body("not json").send().await.unwrap();
        assert_eq!(raw.status(), 401);
        assert_eq!(redeem(Some("node-token-0123456789"), &t).await, (200, json!({ "id": 19499098, "login": "ZeroNerodaHero", "call": call, "level": "edit" })));
        assert_eq!(redeem(Some("node-token-0123456789"), &t).await, (401, json!({ "error": "signed out" })), "once");
        assert_eq!(redeem(Some("node-token-0123456789"), &crate::github_gate::random_hex()).await.0, 401);
        let gone = app.tickets.mint(7, "pl-nobody", call.clone(), Instant::now()).unwrap();
        assert_eq!(redeem(Some("node-token-0123456789"), &gone).await.0, 401, "an id not on the list now");

        let tickets = crate::monitor_mod::Tickets::default();
        let t0 = Instant::now();
        let t = tickets.mint(1, "pl-a", call.clone(), t0).unwrap();
        assert!(tickets.redeem(&t, t0 + crate::monitor_mod::TICKET_TTL).is_none(), "expired");
        let t = tickets.mint(1, "pl-a", call.clone(), t0).unwrap();
        assert_eq!(t.len(), 64);
        assert_eq!(tickets.redeem(&t, t0).map(|b| (b.id, b.login, b.call)), Some((1, "pl-a".to_owned(), call)));
    }

    #[test]
    fn reconcile_keeps_history_by_name() {
        let stored = Store { targets: vec![TargetState { name: "prod".into(), url: "https://old".into(), failures: 2, ..Default::default() }], probes: vec![] };
        let targets = vec![
            Target { name: "dev".into(), url: "https://d".into(), token: None, off: false, fleet: false },
            Target { name: "prod".into(), url: "https://new".into(), token: Some("t".into()), off: false, fleet: false },
        ];
        let out = reconcile(stored, &targets, &[]);
        assert_eq!(out.targets.iter().map(|t| t.name.as_str()).collect::<Vec<_>>(), vec!["dev", "prod"]);
        assert_eq!((out.targets[1].url.as_str(), out.targets[1].failures), ("https://new", 2));
        assert_eq!(out.targets[0].errors_status.as_deref(), Some("no OPS_TOKEN for this box"));
    }

    #[test]
    fn agent_down_after_misses_and_up_once() {
        let mut h = History::default();
        assert_eq!(agent_check(&mut h, "prod", Ok(()), 3), None);
        assert_eq!(agent_check(&mut h, "prod", Err("no answer in 5s"), 3), None);
        assert_eq!(agent_check(&mut h, "prod", Err("no answer in 5s"), 3), None);
        assert_eq!(agent_check(&mut h, "prod", Err("502: caddy answers, the agent behind it does not"), 3), Some(("agent-down", "prod agent DOWN: 502: caddy answers, the agent behind it does not".into())));
        assert_eq!(agent_check(&mut h, "prod", Err("no answer in 5s"), 3), None);
        assert_eq!(agent_check(&mut h, "prod", Ok(()), 3), Some(("agent-up", "prod agent UP".into())));
        assert_eq!(agent_check(&mut h, "prod", Ok(()), 3), None);
        assert_eq!(agent_check(&mut h, "prod", Err("x"), 3), None);
        assert_eq!(h.agent_failures, 1);
    }

    fn sample(secs: i64, cpu: f64, containers: &[(&str, f64)]) -> Sample {
        let mut s = Sample { at: at(secs), ..Default::default() };
        s.host.cpu_pct = Some(cpu);
        s.host.mem_used = Some(1_000_000);
        s.containers = containers
            .iter()
            .map(|(name, cpu)| Container { name: name.to_string(), state: "running".into(), cpu_pct: Some(*cpu), ..Default::default() })
            .collect();
        s.containers.push(Container { name: "stopped".into(), state: "exited".into(), ..Default::default() });
        s
    }

    #[test]
    fn samples_fold_into_the_three_ranges() {
        let mut h = History::default();
        for i in 0..8 {
            h.add(sample(i * 15, (i * 10) as f64, &[("api", 1.0 + i as f64)]));
        }
        assert_eq!(h.tiers[0].len(), 8);
        assert_eq!(h.tiers[1].len(), 1);
        assert_eq!(h.tiers[1][0].n, 8);
        assert_eq!(h.tiers[1][0].h[0], Some(35.0));
        assert_eq!(h.tiers[1][0].c["api"][0], Some(4.5));
        assert!(!h.tiers[1][0].c.contains_key("stopped"));
        h.add(sample(120, 99.0, &[("api", 1.0), ("voice", 50.0)]));
        assert_eq!(h.tiers[1].len(), 2);
        assert_eq!(h.tiers[1][1].c["voice"][0], Some(50.0));
        h.add(sample(60, 1.0, &[]));
        assert_eq!(h.tiers[0].len(), 9, "an older sample than the newest is ignored");
    }

    #[test]
    fn a_range_keeps_its_window() {
        let mut tier = VecDeque::new();
        for i in 0..300 {
            fold(&mut tier, 15, 240, i * 15, &[Some(1.0)], &BTreeMap::new(), &BTreeMap::new());
        }
        assert_eq!(tier.len(), 240);
        fold(&mut tier, 15, 240, 300 * 15 + 3600 * 2, &[Some(1.0)], &BTreeMap::new(), &BTreeMap::new());
        assert_eq!(tier.len(), 1, "after a long gap the old points are past the window");
    }

    #[test]
    fn series_are_columns_with_gaps() {
        let mut h = History::default();
        h.add(sample(0, 10.0, &[("api", 1.0)]));
        h.add(sample(15, 20.0, &[("api", 2.0), ("voice", 9.0)]));
        let s = h.series(0);
        assert_eq!(s["t"], json!([at(0).timestamp(), at(15).timestamp()]));
        assert_eq!(s["host"]["cpu_pct"], json!([10.0, 20.0]));
        assert_eq!(s["host"]["mem_used"], json!([1_000_000.0, 1_000_000.0]));
        assert_eq!(s["containers"]["voice"]["cpu_pct"], json!([null, 9.0]));
        assert_eq!(s["containers"]["api"]["cpu_pct"], json!([1.0, 2.0]));
        assert_eq!(h.summary()["containers"], json!(2));
        assert_eq!(h.summary()["site"], Value::Null);
        let back: HashMap<String, History> = serde_json::from_slice(&serde_json::to_vec(&HashMap::from([("prod".to_string(), h)])).unwrap()).unwrap();
        assert_eq!(back["prod"].tiers[0].len(), 2);
        let mut h = History::default();
        h.add(Sample { site: Some(crate::agent::Site { calls: Some(3), voice: Some(118), ..Default::default() }), ..sample(30, 5.0, &[]) });
        assert_eq!(h.summary()["site"], json!({ "calls": 3, "voice": 118 }));
    }

    fn warm(secs: i64, temp: Option<f64>) -> Sample {
        let mut s = sample(secs, 5.0, &[]);
        s.host.sensors = temp.map(|c| crate::sensors::Sensors {
            cpu_temp: Some(c),
            core_temp: Some(c + 4.0),
            cpu_mhz: Some(2100.0),
            throttled: Some(1),
            zones: vec![crate::sensors::Reading { name: "nvme".into(), value: 41.0 }, crate::sensors::Reading { name: "acpitz".into(), value: 50.0 }],
            ..Default::default()
        });
        s
    }

    #[test]
    fn sensor_series_and_zones_are_stored_per_box_and_a_vm_has_none() {
        let mut h = History::default();
        h.add(warm(0, Some(60.0)));
        h.add(warm(15, Some(70.0)));
        h.add(warm(30, None));
        let s = h.series(0);
        assert_eq!(s["host"]["cpu_temp"], json!([60.0, 70.0, null]));
        assert_eq!(s["host"]["core_temp"], json!([64.0, 74.0, null]));
        assert_eq!(s["host"]["cpu_mhz"], json!([2100.0, 2100.0, null]));
        assert_eq!(s["host"]["throttled"], json!([1.0, 1.0, null]));
        assert_eq!(s["zones"], json!({ "acpitz": [50.0, 50.0, null], "nvme": [41.0, 41.0, null] }));
        assert_eq!(h.series(1)["host"]["cpu_temp"], json!([65.0]));
        assert_eq!(h.summary()["host"]["sensors"], Value::Null);
        h.add(warm(45, Some(66.0)));
        assert_eq!(h.summary()["host"]["sensors"]["cpu_temp"], json!(66.0));

        let mut vm = History::default();
        vm.add(warm(0, None));
        assert_eq!(vm.series(0)["zones"], json!({}));
        assert_eq!(vm.series(0)["host"]["cpu_temp"], json!([null]));

        let mut old = VecDeque::from([Point { t: 0, n: 1, h: vec![Some(1.0); 16], c: BTreeMap::new(), z: BTreeMap::new() }]);
        let wide: Vec<Option<f64>> = (0..HOST_SERIES.len()).map(|i| Some(i as f64)).collect();
        fold(&mut old, 120, 720, 15, &wide, &BTreeMap::new(), &BTreeMap::new());
        assert_eq!(old[0].h.len(), HOST_SERIES.len(), "a point saved before the sensor series grows to hold them");
        assert_eq!(old[0].h[16], Some(16.0));
    }

    #[test]
    fn a_cpu_at_90_for_two_minutes_alerts_once_and_cools_below_85() {
        let mut h = History::default();
        let mut said = vec![];
        let mut feed = |h: &mut History, secs: i64, temp: Option<f64>| {
            h.add(warm(secs, temp));
            if let Some((kind, text)) = heat_check(h, "eve") {
                said.push(format!("{secs} {kind} {text}"));
            }
        };
        for i in 0..4 {
            feed(&mut h, i * 15, Some(91.0));
        }
        feed(&mut h, 60, Some(80.0));
        for i in 0..17 {
            feed(&mut h, 75 + i * 15, Some(if i == 4 { 89.0 } else { 93.0 }));
        }
        feed(&mut h, 330, Some(87.0));
        feed(&mut h, 345, None);
        feed(&mut h, 360, Some(84.0));
        feed(&mut h, 375, Some(84.0));
        assert_eq!(said, vec!["270 cpu-hot eve CPU HOT: 93°C for 2m 00s", "360 cpu-cool eve CPU cooled to 84°C"]);
        assert!(!h.hot && h.hot_since.is_none());
    }

    #[tokio::test]
    async fn a_pushing_agent_is_known_by_its_token_and_its_link_is_charted() {
        let app = gated(Gate::new());
        let node = Target { name: "thinkpad".into(), url: "http://10.66.7.2:4300".into(), token: Some("node-token-0123456789".into()), off: false, fleet: true };
        *app.targets.write().unwrap() = Arc::new(vec![node]);
        let base = serve(push_router(app.clone())).await;
        let c = quick(false);
        let start = Utc::now() - TimeDelta::seconds(30);
        let at = |i: i64| start + TimeDelta::seconds(i);
        let body = json!({
            "sent_at": Utc::now(),
            "link": { "rtt_ms": 36.0, "server_ms": 2.5, "offset_ms": 0.0 },
            "samples": [ { "at": at(0), "host": { "cpu_pct": 10.0 } }, { "at": at(15), "host": { "cpu_pct": 20.0 } } ],
        });
        let none = c.post(format!("{base}/push")).json(&body).send().await.unwrap();
        assert_eq!(none.status(), 401);
        let wrong = c.post(format!("{base}/push")).bearer_auth("nope").json(&body).send().await.unwrap();
        assert_eq!(wrong.status(), 401);
        let ok = c.post(format!("{base}/push")).bearer_auth("node-token-0123456789").json(&body).send().await.unwrap();
        assert_eq!(ok.status(), 200);
        let reply: crate::agent::PushReply = ok.json().await.unwrap();
        assert!(reply.replied_at >= reply.received_at);
        assert_eq!(reply.acked.map(|a| a.timestamp()), Some(at(15).timestamp()));
        let m = app.metrics.lock().await;
        let h = m.get("thinkpad").expect("a history for the pusher");
        assert!(push_is_fresh(h.pushed_at, Utc::now(), Duration::from_secs(15)));
        let link = h.latest.as_ref().and_then(|s| s.link.clone()).expect("the newest sample carries the link");
        assert!(link.lag_ms.is_some_and(|l| l >= 14_000.0), "the newest sample was 15 s old when it came");
        let series = h.series(0);
        assert_eq!(series["host"]["net_ms"].as_array().and_then(|a| a.last()).and_then(Value::as_f64), Some(18.0));
        assert_eq!(series["host"]["server_ms"].as_array().and_then(|a| a.last()).and_then(Value::as_f64), Some(2.5));
    }

    #[tokio::test]
    async fn a_pushed_sample_from_a_clock_that_runs_ahead_does_not_stop_the_charts() {
        let app = gated(Gate::new());
        let node = Target { name: "thinkpad".into(), url: "http://10.66.7.2:4300".into(), token: Some("node-token-0123456789".into()), off: false, fleet: true };
        *app.targets.write().unwrap() = Arc::new(vec![node]);
        let base = serve(push_router(app.clone())).await;
        let c = quick(false);
        let push = async |samples: Value| {
            let res = c.post(format!("{base}/push")).bearer_auth("node-token-0123456789").json(&json!({ "link": { "rtt_ms": 36.0 }, "samples": samples })).send().await.unwrap();
            assert_eq!(res.status(), 200);
            res.json::<crate::agent::PushReply>().await.unwrap()
        };
        let start = Utc::now() - TimeDelta::seconds(90);
        let ahead = start + TimeDelta::days(1);
        let far = |cpu: f64| json!({ "at": ahead, "host": { "cpu_pct": cpu } });

        let reply = push(json!([far(99.0)])).await;
        assert_eq!(reply.acked, Some(DateTime::UNIX_EPOCH), "an agent told nothing takes its own newest sample as received and sends nothing until that time");
        for i in 0..5 {
            let at = start + TimeDelta::seconds(i * 15);
            let reply = push(json!([far(99.0), { "at": at, "host": { "cpu_pct": i as f64 } }])).await;
            assert_eq!(reply.acked, Some(at), "only what was kept is received");
        }
        let near = Utc::now() + TimeDelta::seconds(60);
        assert_eq!(push(json!([{ "at": near, "host": { "cpu_pct": 5.0 } }])).await.acked, Some(near), "a clock a minute ahead is still charted");
        assert_eq!(push(json!([])).await.acked, None);

        let m = app.metrics.lock().await;
        let h = &m["thinkpad"];
        assert_eq!(h.series(0)["host"]["cpu_pct"], json!([0.0, 1.0, 2.0, 3.0, 4.0, 5.0]));
        assert_eq!(h.latest.as_ref().map(|s| s.at), Some(near));
        assert_eq!(h.latest.as_ref().and_then(|s| s.link.as_ref()).and_then(|l| l.rtt_ms), Some(36.0), "the link goes on the newest sample that is kept");
    }

    #[tokio::test]
    async fn an_agent_whose_clock_runs_ahead_once_sends_every_sample_after_it() {
        let app = gated(Gate::new());
        let node = Target { name: "thinkpad".into(), url: "http://10.66.7.2:4300".into(), token: Some("node-token-0123456789".into()), off: false, fleet: true };
        *app.targets.write().unwrap() = Arc::new(vec![node]);
        let base = serve(push_router(app.clone())).await;
        let c = quick(false);
        let mut ring = vec![Utc::now() - TimeDelta::seconds(15)];
        let mut acked: Option<DateTime<Utc>> = None;
        let mut taken_at = None;
        for i in 0..12 {
            ring.extend(taken_at.take());
            let samples: Vec<Value> = ring.iter().filter(|at| acked.is_none_or(|a| **at > a)).map(|at| json!({ "at": at })).collect();
            taken_at = Some(Utc::now() + if i == 0 { TimeDelta::days(1) } else { TimeDelta::zero() });
            tokio::time::sleep(Duration::from_millis(5)).await;
            let res = c.post(format!("{base}/push")).bearer_auth("node-token-0123456789").json(&json!({ "samples": samples })).send().await.unwrap();
            acked = res.json::<crate::agent::PushReply>().await.unwrap().acked;
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
        let m = app.metrics.lock().await;
        assert_eq!(m["thinkpad"].latest.as_ref().map(|s| s.at), ring.last().copied(), "a sample taken before the last answer but finished after it still arrives");
        assert_eq!(m["thinkpad"].tiers[2].iter().map(|p| p.n).sum::<u32>() as usize, ring.len() - 1);
        assert!(!m["thinkpad"].agent_down);
    }

    #[tokio::test]
    async fn a_machine_that_only_sends_samples_from_ahead_is_told_as_agent_down_once_and_up_when_right() {
        let (hook, told) = fake_webhook().await;
        let mut app = gated(Gate::new());
        Arc::get_mut(&mut app.cfg).unwrap().webhook = Some(format!("{hook}/hook"));
        let node = Target { name: "prod".into(), url: "http://127.0.0.1:9".into(), token: Some("node-token-0123456789".into()), off: false, fleet: true };
        *app.targets.write().unwrap() = Arc::new(vec![node]);
        app.store.lock().await.targets[0].status = Status::Up;
        let base = serve(push_router(app.clone())).await;
        let c = quick(false);
        let push = async |at: DateTime<Utc>| {
            let res = c.post(format!("{base}/push")).bearer_auth("node-token-0123456789").json(&json!({ "samples": [{ "at": at }] })).send().await.unwrap();
            assert_eq!(res.status(), 200);
        };
        for i in 0..5 {
            push(Utc::now() + TimeDelta::minutes(20) + TimeDelta::seconds(i)).await;
            assert_eq!(app.metrics.lock().await["prod"].agent_down, i >= 2);
        }
        push(Utc::now()).await;
        assert!(!app.metrics.lock().await["prod"].agent_down);
        for _ in 0..200 {
            if told.lock().unwrap().len() >= 2 {
                break;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
        let mut said = told.lock().unwrap().clone();
        said.sort();
        assert_eq!(said.len(), 2, "{said:?}");
        assert!(said[0].starts_with("prod agent DOWN: its clock is ") && said[0].ends_with(" ahead of the monitor's"), "{said:?}");
        assert_eq!(said[1], "prod agent UP");
    }

    #[tokio::test]
    async fn a_pulled_sample_from_a_clock_that_runs_ahead_does_not_stop_the_charts() {
        let start = Utc::now() - TimeDelta::seconds(90);
        let asked = Arc::new(std::sync::atomic::AtomicI64::new(0));
        let count = asked.clone();
        let agent = serve(Router::new().route(
            "/api/metrics",
            get(move || {
                let i = count.fetch_add(1, std::sync::atomic::Ordering::SeqCst).min(4);
                async move { Json(json!({ "samples": [{ "at": start + TimeDelta::days(1), "host": { "cpu_pct": 99.0 } }, { "at": start + TimeDelta::seconds(i * 15), "host": { "cpu_pct": i as f64 } }] })) }
            }),
        ))
        .await;
        let mut app = gated(Gate::new());
        Arc::get_mut(&mut app.cfg).unwrap().metrics_every = Duration::from_millis(20);
        *app.targets.write().unwrap() = Arc::new(vec![Target { name: "prod".into(), url: agent, token: Some("t".into()), off: false, fleet: false }]);
        app.metrics.lock().await.insert("prod".into(), History::default());
        let pulling = tokio::spawn(metrics_loop(app.clone()));
        for _ in 0..500 {
            if asked.load(std::sync::atomic::Ordering::SeqCst) > 6 {
                break;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        pulling.abort();
        let m = app.metrics.lock().await;
        assert_eq!(m["prod"].series(0)["host"]["cpu_pct"], json!([0.0, 1.0, 2.0, 3.0, 4.0]));
        assert_eq!(m["prod"].latest.as_ref().map(|s| s.at), Some(start + TimeDelta::seconds(60)));
    }

    async fn told(app: &App, pushed: bool, samples: Vec<Value>) {
        let body = json!({ "samples": samples });
        if pushed {
            let base = serve(push_router(app.clone())).await;
            let res = quick(false).post(format!("{base}/push")).bearer_auth("node-token-0123456789").json(&body).send().await.unwrap();
            assert_eq!(res.status(), 200);
            return;
        }
        let asked = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let count = asked.clone();
        let agent = serve(Router::new().route(
            "/api/metrics",
            get(move || {
                count.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                let body = body.clone();
                async move { Json(body) }
            }),
        ))
        .await;
        let mut app = app.clone();
        app.targets = Arc::new(std::sync::RwLock::new(Arc::new(vec![Target { name: "pc1".into(), url: agent, token: Some("node-token-0123456789".into()), off: false, fleet: true }])));
        app.metrics.lock().await.entry("pc1".into()).or_default().checked_at = None;
        let pulling = tokio::spawn(metrics_loop(app.clone()));
        for _ in 0..500 {
            if app.metrics.lock().await["pc1"].checked_at.is_some() {
                break;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        pulling.abort();
        assert_eq!(asked.load(std::sync::atomic::Ordering::SeqCst), 1);
        assert!(app.metrics.lock().await["pc1"].checked_at.is_some());
    }

    fn told_app(fake: &Arc<std::sync::Mutex<FakeSite>>, base: &str, name: &str) -> (App, PathBuf) {
        let (app, dir) = live_app(fake, base, name);
        *app.targets.write().unwrap() = Arc::new(vec![Target { name: "pc1".into(), url: "http://10.66.0.2:4300".into(), token: Some("node-token-0123456789".into()), off: false, fleet: true }]);
        (app, dir)
    }

    fn beta_at(at: DateTime<Utc>, state: &str, health: &str, restarts: u64) -> Value {
        json!({ "at": at, "containers": [{ "name": "slot-beta-backend", "state": state, "health": health, "restarts": restarts }] })
    }

    async fn beta_status(app: &App, watch: &mut crate::live_follow::Watch) -> String {
        live_tick(app, watch).await;
        app.slots.live_status()["status"].as_str().unwrap_or_default().to_owned()
    }

    #[tokio::test]
    async fn a_beta_container_that_breaks_while_every_sample_is_ahead_holds_the_promote() {
        for pushed in [true, false] {
            for restarted in [true, false] {
                let fake = site("v902", "v901");
                let base = fake_site(fake.clone()).await;
                let (app, dir) = told_app(&fake, &base, &format!("ahead-breaks-{pushed}-{restarted}"));
                let start = Utc::now();
                let ahead = start + TimeDelta::minutes(20);
                let good = beta_at(start, "running", "healthy", 0);
                told(&app, pushed, vec![good]).await;
                let mut watch = crate::live_follow::Watch::healthy_since("v902", Utc::now());
                beta_status(&app, &mut watch).await;
                let (health, restarts) = if restarted { ("healthy", 1) } else { ("unhealthy", 0) };
                told(&app, pushed, vec![beta_at(ahead, "running", "healthy", 0), beta_at(ahead + TimeDelta::seconds(15), "running", health, restarts)]).await;
                let (status, ..) = live_check(&app, &mut watch, Utc::now() + TimeDelta::seconds(crate::live_follow::WINDOW_SECS + 5)).await;
                assert!(fake.lock().unwrap().runs.is_empty(), "pushed {pushed}, restarted {restarted}: {status}");
                assert!(status.starts_with(if restarted { "beta unhealthy (" } else { "beta unhealthy (slot-beta-backend is unhealthy)" }), "{status}");
                let m = app.metrics.lock().await;
                assert_eq!(m["pc1"].latest.as_ref().map(|s| s.at), Some(start), "refused samples stay out of the charts");
                drop(m);
                let _ = std::fs::remove_dir_all(&dir);
            }
        }
    }

    #[tokio::test]
    async fn a_list_last_kept_in_the_middle_of_a_swap_does_not_hold_the_promote_once_it_is_over() {
        for pushed in [true, false] {
            let fake = site("v902", "v901");
            let base = fake_site(fake.clone()).await;
            let (app, dir) = told_app(&fake, &base, &format!("ahead-swap-{pushed}"));
            let ahead = Utc::now() + TimeDelta::minutes(20);
            told(&app, pushed, vec![beta_at(Utc::now(), "created", "", 0)]).await;
            let status = beta_status(&app, &mut ready("v902")).await;
            assert!(status.starts_with("beta unhealthy (slot-beta-backend is created)"), "{status}");
            told(&app, pushed, vec![beta_at(ahead, "running", "healthy", 0)]).await;
            told(&app, pushed, vec![]).await;
            assert_eq!(beta_status(&app, &mut ready("v902")).await, "promoted v902 from v901", "pushed {pushed}");
            let _ = std::fs::remove_dir_all(&dir);
        }
    }

    #[tokio::test]
    async fn one_far_sample_sent_again_beside_good_ones_does_not_pin_the_containers() {
        for pushed in [true, false] {
            let fake = site("v902", "v901");
            let base = fake_site(fake.clone()).await;
            let (app, dir) = told_app(&fake, &base, &format!("ahead-pin-{pushed}"));
            for behind in [0, 20] {
                let start = Utc::now() + TimeDelta::minutes(behind);
                let far = beta_at(start + TimeDelta::days(1), "exited", "", 0);
                let on = |i: i64, health: &str| beta_at(start + TimeDelta::seconds(i), "running", health, 0);
                let trouble = async || beta_containers(&app).await.0;
                let sick = Some("slot-beta-backend is unhealthy".to_owned());

                told(&app, pushed, vec![far.clone()]).await;
                assert_eq!(trouble().await.as_deref(), Some("slot-beta-backend is exited"), "it is the newest while it is the only one");
                told(&app, pushed, vec![far.clone(), on(1, "healthy")]).await;
                assert_eq!(trouble().await, None, "pushed {pushed}, {behind}m: the agent took the good one after it");
                told(&app, pushed, vec![far.clone()]).await;
                assert_eq!(trouble().await, None, "pushed {pushed}, {behind}m: alone again, it is still the older one");
                told(&app, pushed, vec![far.clone(), on(2, "healthy"), on(3, "unhealthy")]).await;
                assert_eq!(trouble().await, sick);
                told(&app, pushed, vec![far.clone(), on(2, "healthy")]).await;
                assert_eq!(trouble().await, sick, "pushed {pushed}, {behind}m: a late answer does not bring an older list back");
                told(&app, pushed, vec![]).await;
                assert_eq!(trouble().await, sick, "an answer with no samples keeps the list");
            }
            let _ = std::fs::remove_dir_all(&dir);
        }
    }

    #[test]
    fn a_late_answer_never_seen_before_does_not_replace_a_newer_list() {
        let now = Utc::now();
        let one = |at: DateTime<Utc>, name: &str| Sample { at, containers: vec![Container { name: name.into(), ..Default::default() }], ..Default::default() };
        for minutes in [0, 20] {
            let at = now + TimeDelta::minutes(minutes);
            let mut h = History { latest: Some(one(now - TimeDelta::hours(1), "kept")), ..Default::default() };
            h.hear(answer_of(&[]));
            assert_eq!(h.containers_now()[0].name, "kept", "the kept list counts until the machine answers");
            h.hear(answer_of(&[one(at, "new")]));
            h.hear(answer_of(&[one(at - TimeDelta::seconds(15), "late")]));
            assert_eq!(h.containers_now()[0].name, "new");
        }
        let mut h = History::default();
        h.hear(answer_of(&[one(now + TimeDelta::days(1), "wrong clock")]));
        h.hear(answer_of(&[one(now, "agent started again, clock right")]));
        assert_eq!(h.containers_now()[0].name, "agent started again, clock right");
        for i in 0..2 * SEEN_KEEP as i64 {
            h.hear(answer_of(&[one(now + TimeDelta::days(1), "wrong clock"), one(now + TimeDelta::seconds(i + 1), "on")]));
        }
        h.hear(answer_of(&[one(now + TimeDelta::days(1), "wrong clock")]));
        assert_eq!(h.containers_now()[0].name, "on");
        assert!(h.seen.len() <= SEEN_KEEP);
    }

    #[test]
    fn a_beta_list_counts_from_when_it_was_taken_by_this_clock() {
        let now = Utc::now();
        let secs = TimeDelta::seconds;
        let beta = |restarts: Option<u64>| vec![Container { name: "slot-beta-backend".into(), state: "running".into(), restarts, ..Default::default() }];
        let hear = |h: &mut History, at: i64, received: i64, containers: Vec<Container>| {
            let at = now + secs(at);
            h.hear(Some(Answer { taken: vec![at], newest: Heard { at, received: now + secs(received), containers } }));
            h.beta_listed().map(|t| if t == DateTime::UNIX_EPOCH { -1 } else { (t - now).num_seconds() })
        };
        for (off, taken) in [(0, 15), (-20, -5), (20, 20), (-600, -10), (600, 20)] {
            let mut h = History::default();
            hear(&mut h, off, 5, beta(Some(0)));
            assert_eq!(hear(&mut h, 15 + off, 20, beta(Some(0))), Some(taken), "a clock {off}s off");
        }
        let mut h = History::default();
        assert_eq!(hear(&mut h, 0, 100, beta(Some(0))), Some(0), "the first list may be an old one");
        let mut h = History::default();
        assert_eq!(hear(&mut h, 0, 1, beta(None)), Some(-1), "docker did not say the restarts");
        assert_eq!(hear(&mut h, 15, 16, beta(Some(2))), Some(15));
        assert_eq!(hear(&mut h, 30, 31, vec![]), Some(15), "docker did not answer");
        assert_eq!(hear(&mut h, 45, 46, beta(None)), Some(15));
        assert_eq!(hear(&mut h, 15, 50, beta(Some(2))), Some(15), "sent again");
        assert_eq!(hear(&mut h, 60, 61, vec![Container { name: "agent".into(), ..Default::default() }]), None);
        assert_eq!(hear(&mut h, 75, 76, vec![]), None);
        let kept = Sample { at: now, containers: beta(Some(0)), ..Default::default() };
        let mut h = History { latest: Some(kept), ..Default::default() };
        assert_eq!(h.beta_listed(), Some(DateTime::UNIX_EPOCH), "a list kept on disk was heard before");
        assert_eq!(hear(&mut h, 15, 16, vec![]), Some(-1));
    }

    #[tokio::test]
    async fn the_node_check_asks_the_instances_of_the_newest_answer_while_every_sample_is_ahead() {
        for pushed in [true, false] {
            let fake = site("v902", "v901");
            let base = fake_site(fake.clone()).await;
            let (app, dir) = told_app(&fake, &base, &format!("ahead-node-{pushed}"));
            let on = |at: DateTime<Utc>, services: &[&str]| json!({ "at": at, "containers": services.iter().map(|s| json!({ "name": s, "service": s, "project": "nodentity", "state": "running" })).collect::<Vec<_>>() });
            told(&app, pushed, vec![on(Utc::now(), &["api", "chat"])]).await;
            told(&app, pushed, vec![on(Utc::now() + TimeDelta::minutes(20), &["api", "api-2"])]).await;
            let names: Vec<String> = node_instances(&app).await.into_iter().map(|i| i.name).collect();
            assert_eq!(names, ["pc1 api", "pc1 api-2"], "pushed {pushed}");
            let _ = std::fs::remove_dir_all(&dir);
        }
    }

    fn landing_app(fake: &Arc<std::sync::Mutex<FakeSite>>, base: &str, name: &str, settle: u64) -> (App, PathBuf) {
        let (mut app, dir) = told_app(fake, base, name);
        let live = &mut Arc::get_mut(&mut app.cfg).unwrap().live;
        live.tries = 12;
        live.settle = Duration::from_millis(settle);
        app.fleet_http = reqwest::Client::builder().proxy(reqwest::Proxy::http(format!("{base}/")).unwrap()).build().unwrap();
        *app.targets.write().unwrap() = Arc::new(vec![Target { name: "pc1".into(), url: "http://127.0.0.1:4300".into(), token: None, off: false, fleet: true }]);
        app.slots.set_landed(landed_gate(app.clone()));
        (app, dir)
    }

    async fn lists(app: &App, services: &[&str]) {
        let containers = services.iter().map(|s| Container { name: (*s).into(), service: Some((*s).into()), project: Some("nodentity".into()), state: "running".into(), ..Default::default() }).collect();
        let now = Utc::now();
        app.metrics.lock().await.entry("pc1".into()).or_default().heard = Some(Heard { at: now, received: now, containers });
    }

    async fn asked_for(fake: &Arc<std::sync::Mutex<FakeSite>>, path: &str) {
        for _ in 0..5000 {
            if fake.lock().unwrap().asked.iter().any(|p| p == path) {
                return;
            }
            tokio::time::sleep(Duration::from_millis(2)).await;
        }
        panic!("{path} was never asked");
    }

    const LAST_PAGE: &str = "/live/api/boards/b/threads";

    #[tokio::test]
    async fn no_instances_known_is_no_proof_that_all_are_on_the_version() {
        assert_eq!(all_on(&[], "v900").await, Err("no instances known".into()));
    }

    #[tokio::test]
    async fn a_promote_waits_for_the_list_of_instances_and_then_asks_them() {
        for (sticks, rolls, last) in [(0, 1, "promoted"), (1, 2, "promoted"), (2, 2, "failed")] {
            let fake = site("v900", "v897");
            {
                let mut f = fake.lock().unwrap();
                f.node = "v897".into();
                f.node_sticks = sticks;
            }
            let base = fake_site(fake.clone()).await;
            let (app, dir) = landing_app(&fake, &base, &format!("list-late-{sticks}"), 200);
            let answers = async {
                asked_for(&fake, LAST_PAGE).await;
                lists(&app, &["api"]).await;
            };
            let mut watch = ready("v900");
            tokio::join!(live_tick(&app, &mut watch), answers);
            let f = fake.lock().unwrap();
            assert!(f.asked.iter().any(|p| p == "/api/health"), "the instance was never asked");
            assert_eq!((f.runs.len(), f.live.as_str()), (rolls, "v900"));
            assert_eq!(app.slots.live_status()["last"]["action"].as_str(), Some(last));
            let _ = std::fs::remove_dir_all(&dir);
        }
    }

    #[tokio::test]
    async fn a_good_version_stays_live_after_one_roll_when_the_machine_never_answers() {
        for services in [None, Some(vec![]), Some(vec!["agent"])] {
            let fake = site("v900", "v897");
            let base = fake_site(fake.clone()).await;
            let (app, dir) = landing_app(&fake, &base, "list-never", 50);
            if let Some(services) = &services {
                lists(&app, services).await;
            }
            let started = Instant::now();
            live_tick(&app, &mut ready("v900")).await;
            assert!(started.elapsed() >= app.cfg.live.settle * (LIST_TRIES - 1), "it asks again before it gives up");
            let s = app.slots.live_status();
            assert_eq!((s["status"].as_str(), s["failed"].as_bool()), (Some("promoted v900 from v897"), Some(false)));
            let f = fake.lock().unwrap();
            assert_eq!((f.runs.len(), f.live.as_str()), (1, "v900"), "no second roll and no rollback");
            let _ = std::fs::remove_dir_all(&dir);
        }
    }

    #[tokio::test]
    async fn a_broken_version_goes_back_without_waiting_for_a_machine_that_never_answers() {
        let fake = site("v900", "v897");
        fake.lock().unwrap().news_down = true;
        let base = fake_site(fake.clone()).await;
        let (app, dir) = landing_app(&fake, &base, "list-never-broken", 600);
        let started = Instant::now();
        assert_eq!(instances_on(&app, "main", "v900").await, Ok(()));
        assert!(started.elapsed() < app.cfg.live.settle * (LIST_TRIES - 1), "broken pages end the wait");
        live_tick(&app, &mut ready("v900")).await;
        assert_eq!(app.slots.live_status()["status"].as_str(), Some("rolled back v900 to v897 (/news answered 500)"));
        assert_eq!(fake.lock().unwrap().live, "v897");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn a_list_that_goes_empty_is_waited_for_and_its_instances_are_asked_again() {
        for lands in [true, false] {
            let fake = site("v900", "v900");
            fake.lock().unwrap().node = "v897".into();
            let base = fake_site(fake.clone()).await;
            let (app, dir) = landing_app(&fake, &base, &format!("list-gone-{lands}"), 200);
            lists(&app, &["api"]).await;
            let gone = async {
                asked_for(&fake, "/api/health").await;
                lists(&app, &[]).await;
                asked_for(&fake, LAST_PAGE).await;
                if lands {
                    fake.lock().unwrap().node = "v900".into();
                }
                lists(&app, &["api"]).await;
            };
            let (got, ()) = tokio::join!(instances_on(&app, "main", "v900"), gone);
            assert_eq!(got, if lands { Ok(()) } else { Err("1 of 1 instances not on v900: pc1 api on v897".into()) });
            let _ = std::fs::remove_dir_all(&dir);
        }
    }

    #[tokio::test]
    async fn a_machine_switched_off_during_the_check_costs_no_second_roll() {
        let fake = site("v900", "v897");
        {
            let mut f = fake.lock().unwrap();
            f.node = "v897".into();
            f.node_sticks = 2;
        }
        let base = fake_site(fake.clone()).await;
        let (app, dir) = landing_app(&fake, &base, "list-off", 200);
        lists(&app, &["api"]).await;
        let off = async {
            asked_for(&fake, "/api/health").await;
            let pc1 = app.targets()[0].clone();
            *app.targets.write().unwrap() = Arc::new(vec![Target { off: true, ..pc1 }]);
        };
        let mut watch = ready("v900");
        tokio::join!(live_tick(&app, &mut watch), off);
        assert_eq!(app.slots.live_status()["status"].as_str(), Some("promoted v900 from v897"));
        assert_eq!(fake.lock().unwrap().runs.len(), 1);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn the_stats_github_allowlist_is_told_only_to_a_known_machine() {
        let mut app = gated(Gate::new());
        app.github = Arc::new(GitHubGate::new(crate::github_gate::Config::from_vars(None, None, None, None)));
        let node = Target { name: "thinkpad".into(), url: "http://10.66.7.2:4300".into(), token: Some("node-token-0123456789".into()), off: false, fleet: true };
        *app.targets.write().unwrap() = Arc::new(vec![node]);
        let base = serve(push_router(app.clone())).await;
        let c = quick(false);
        assert_eq!(c.get(format!("{base}/github-ids")).send().await.unwrap().status(), 401);
        assert_eq!(c.get(format!("{base}/github-ids")).bearer_auth("nope").send().await.unwrap().status(), 401);
        let off: Value = c.get(format!("{base}/github-ids")).bearer_auth("node-token-0123456789").send().await.unwrap().json().await.unwrap();
        assert_eq!(off, json!({ "ids": [] }), "github sign-in off lets nobody in");
        let cfg = crate::github_gate::Config::from_vars(Some("Iv-fake-client".into()), Some("pl-secret".into()), Some("19499098, 42".into()), None);
        app.github = Arc::new(GitHubGate::new(cfg));
        let base = serve(push_router(app.clone())).await;
        let on: Value = c.get(format!("{base}/github-ids")).bearer_auth("node-token-0123456789").send().await.unwrap().json().await.unwrap();
        assert_eq!(on, json!({ "ids": [19499098, 42] }));
        let main = serve(router(app)).await;
        for path in ["/", "/api/monitor", "/api/monitor/me"] {
            let res = c.get(format!("{main}{path}")).bearer_auth("node-token-0123456789").send().await.unwrap();
            assert!(res.headers().get("set-cookie").is_none());
            let st = res.status().as_u16();
            assert!(st == 401 || res.text().await.unwrap().contains(r#"id="login""#), "{path}: a machine token is not a browser sign-in");
        }
    }

    #[test]
    fn a_machine_that_stopped_pushing_is_pulled_again() {
        let now = Utc::now();
        let every = Duration::from_secs(15);
        assert!(!push_is_fresh(None, now, every));
        assert!(push_is_fresh(Some(now - TimeDelta::seconds(20)), now, every));
        assert!(!push_is_fresh(Some(now - TimeDelta::seconds(46)), now, every));
    }

    async fn serve(router: Router) -> String {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
        format!("http://{addr}")
    }

    fn quick(redirects: bool) -> reqwest::Client {
        let b = reqwest::Client::builder().timeout(Duration::from_secs(2));
        if redirects { b } else { b.redirect(reqwest::redirect::Policy::none()) }.build().unwrap()
    }

    #[tokio::test]
    async fn an_agent_box_is_up_on_its_own_health() {
        let agent = serve(Router::new().route("/health", get(|| async { Json(json!({ "ok": true, "up_secs": 9, "build": "b1", "samples": 3 })) }))).await;
        let (p, path) = probe(&quick(true), &agent, POLL_PATH).await;
        assert_eq!((p.ok, p.status, path), (true, Some(200), AGENT_PATH));
        assert_eq!(p.body, Some(json!({ "ok": true, "agent_up_secs": 9, "agent_build": "b1" })));
        let (p, path) = probe(&quick(true), &agent, AGENT_PATH).await;
        assert_eq!((p.ok, path), (true, AGENT_PATH));

        let spa = serve(Router::new().route("/health", get(|| async { "<html>the site</html>" }))).await;
        let (p, path) = probe(&quick(true), &spa, POLL_PATH).await;
        assert_eq!((p.ok, p.status, path), (false, Some(404), POLL_PATH), "a page at /health is not an agent");

        let app = serve(Router::new().route("/api/health", get(|| async { Json(json!({ "ok": true, "up_secs": 5 })) }))).await;
        let (p, path) = probe(&quick(true), &app, AGENT_PATH).await;
        assert_eq!((p.ok, path), (true, POLL_PATH), "a box that was an agent and is an app again finds its way back");
    }

    #[tokio::test]
    async fn a_probe_counts_an_answer_under_500_and_a_5xx_or_no_answer_is_down() {
        let base = serve(
            Router::new()
                .route("/", get(|| async { (StatusCode::NOT_FOUND, "404 page not found") }))
                .route("/busy", get(|| async { (StatusCode::SERVICE_UNAVAILABLE, "no backend") }))
                .route("/broken", get(|| async { (StatusCode::INTERNAL_SERVER_ERROR, "") }))
                .route("/moved", get(|| async { (StatusCode::FOUND, [(axum::http::header::LOCATION, "http://127.0.0.1:9/")], "") })),
        )
        .await;
        let p = reach(&quick(false), &format!("{base}/")).await;
        assert_eq!((p.ok, p.status, p.reason), (true, Some(404), None));
        let p = reach(&quick(false), &format!("{base}/moved")).await;
        assert_eq!((p.ok, p.status), (true, Some(302)), "a redirect is an answer, not followed");
        let p = reach(&quick(false), &format!("{base}/busy")).await;
        assert_eq!((p.ok, p.status, p.reason.as_deref()), (false, Some(503), Some("503: the server answers with an error")), "a 503 is down");
        let p = reach(&quick(false), &format!("{base}/broken")).await;
        assert_eq!((p.ok, p.status), (false, Some(500)));
        assert_eq!(probe_timing("https://cloud.nodentity.xyz", &p).err, 1);
        let dead = {
            let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
            l.local_addr().unwrap()
        };
        let p = reach(&quick(false), &format!("http://{dead}/")).await;
        assert!(!p.ok && p.status.is_none() && p.reason.as_deref().is_some_and(|r| r.contains("onnect")), "{:?}", p.reason);
        let row = probe_timing("https://cloud.nodentity.xyz", &p);
        assert_eq!((row.kind.as_str(), row.src.as_str(), row.n, row.err), ("probe", "monitor", 1, 1));
    }

    #[test]
    fn probes_keep_their_history_and_a_last_seen() {
        let stored = Store { targets: vec![], probes: vec![TargetState { name: "cloud".into(), url: "https://cloud.nodentity.xyz".into(), failures: 1, ..Default::default() }] };
        let probes = vec![Target { name: "cloud".into(), url: "https://cloud.nodentity.xyz".into(), token: None, off: false, fleet: false }];
        let mut out = reconcile(stored, &[], &probes);
        assert_eq!(out.probes[0].failures, 1);
        let t = &mut out.probes[0];
        apply(t, Probe { ok: true, status: Some(404), latency_ms: 80, body: None, reason: None }, at(0), 3);
        let alerts: Vec<String> = (1..=3).flat_map(|i| apply_as(t, "cloud probe", Probe { ok: false, status: None, latency_ms: 5000, body: None, reason: Some("no answer in 5s".into()) }, at(i * 15), 3)).collect();
        assert_eq!(alerts, vec!["cloud probe DOWN: no answer in 5s"], "a probe and a box called cloud do not both say cloud DOWN");
        let v = probe_view(t);
        assert_eq!((v["status"].as_str(), v["http_status"].as_u64(), v["reason"].as_str()), (Some("down"), None, Some("no answer in 5s")));
        assert_eq!(v["last_ok"], json!(at(0)));
        let back: Store = serde_json::from_str(r#"{"targets":[]}"#).unwrap();
        assert!(back.probes.is_empty(), "a store from before probes still reads");
    }

    #[tokio::test]
    async fn a_fleet_node_gets_its_overview_from_its_own_api_next_to_the_agent() {
        assert_eq!(fleet_api_url("http://10.66.0.3:4300").as_deref(), Some("http://10.66.0.3:4000"));
        assert_eq!(fleet_api_url("https://frontend"), None);
        let agent = serve(Router::new().route("/health", get(|| async { Json(json!({ "ok": true, "up_secs": 9, "build": "a1", "samples": 3 })) }))).await;
        let api = serve(Router::new().route(
            "/api/health",
            get(|| async { Json(json!({ "ok": true, "build": "229a6f8", "env": "eve-thinkpad-t490", "version": "v462", "up_secs": 60, "postgres": true, "redis": true, "debug_db": true, "errors_dropped": 0, "s3_bucket": "media" })) }),
        ))
        .await;
        let (mut p, path) = probe(&quick(false), &agent, POLL_PATH).await;
        assert_eq!(path, AGENT_PATH);
        with_api(&mut p, health_at(&quick(false), &api, POLL_PATH).await);
        let b = p.body.unwrap();
        assert_eq!((b["build"].as_str(), b["env"].as_str(), b["version"].as_str(), b["up_secs"].as_u64()), (Some("229a6f8"), Some("eve-thinkpad-t490"), Some("v462"), Some(60)));
        assert_eq!((b["agent_build"].as_str(), b["postgres"].as_bool(), b["debug_db"].as_bool()), (Some("a1"), Some(true), Some(true)));
        assert!(b.get("s3_bucket").is_none() && b.get("api_reason").is_none(), "{b}");

        let (mut p, _) = probe(&quick(false), &agent, AGENT_PATH).await;
        let gone = {
            let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
            l.local_addr().unwrap()
        };
        with_api(&mut p, health_at(&quick(false), &format!("http://{gone}"), POLL_PATH).await);
        assert!(p.ok, "the agent decides up and down, not the api");
        let b = p.body.unwrap();
        assert!(b.get("build").is_none() && b["api_reason"].as_str().is_some_and(|r| !r.is_empty()), "{b}");
    }

    #[tokio::test]
    async fn a_fleet_node_shows_its_reports_from_the_hub_and_never_a_404() {
        let app = gated(Gate::new());
        let node = Target { name: "eve-thinkpad-t490".into(), url: "http://10.66.0.3:4300".into(), token: Some("node-token".into()), off: false, fleet: true };
        let hub = app.cfg.targets[0].clone();
        *app.targets.write().unwrap() = Arc::new(vec![hub.clone(), node.clone()]);
        {
            let mut store = app.store.lock().await;
            let stored = std::mem::take(&mut *store);
            let mut stale = TargetState { name: node.name.clone(), errors_status: Some("404: that box has no ADMIN_NAMES and no OPS_TOKEN, so the route is off".into()), ..Default::default() };
            merge_errors(&mut stale, vec![json!({ "id": 7, "message": "old" })]);
            *store = reconcile(Store { targets: vec![stored.targets[0].clone(), stale], probes: vec![] }, &[hub.clone(), node.clone()], &[]);
            let h = &mut store.targets[0];
            h.errors_status = None;
            h.errors_at = Some(at(50));
            merge_errors(h, vec![json!({ "id": 2, "machine": "eve-thinkpad-t490", "message": "on the node" }), json!({ "id": 3, "machine": "hub", "message": "on the hub" })]);
        }
        let Json(v) = state(State(app.clone())).await;
        let (h, n) = (&v["targets"][0], &v["targets"][1]);
        assert_eq!(n["fleet"], true);
        assert!(h.get("fleet").is_none());
        assert_eq!(n["errors_status"], Value::Null);
        assert_eq!(n["errors_at"], json!(at(50)));
        let msgs: Vec<&str> = n["errors"].as_array().unwrap().iter().filter_map(|r| r["message"].as_str()).collect();
        assert_eq!(msgs, vec!["on the node"]);
        assert_eq!(h["errors"].as_array().unwrap().len(), 3, "the hub keeps every row");

        app.store.lock().await.targets[0].errors_status = Some("401: token refused".into());
        let Json(v) = state(State(app)).await;
        let why = v["targets"][1]["errors_status"].as_str().unwrap();
        assert!(why.contains("hub") && why.contains("401") && !why.contains("ADMIN_NAMES"), "{why}");
    }

    async fn fake_webhook() -> (String, Arc<std::sync::Mutex<Vec<String>>>) {
        let got = Arc::new(std::sync::Mutex::new(vec![]));
        let keep = got.clone();
        let hook = post(move |Json(b): Json<Value>| {
            let keep = keep.clone();
            async move {
                keep.lock().unwrap().push(b["content"].as_str().unwrap_or("").to_owned());
                StatusCode::NO_CONTENT
            }
        });
        (serve(Router::new().route("/hook", hook)).await, got)
    }

    fn alerting(hook: &str, targets: Vec<Target>, every: Duration) -> App {
        let mut app = gated(Gate::new());
        let cfg = Arc::get_mut(&mut app.cfg).unwrap();
        cfg.webhook = Some(format!("{hook}/hook"));
        cfg.check_every = every;
        cfg.data_dir = std::env::temp_dir().join(format!("monitor-alerts-{}", crate::github_gate::random_hex()));
        std::fs::create_dir_all(&cfg.data_dir).unwrap();
        cfg.targets = targets.iter().filter(|t| !t.fleet).cloned().collect();
        app.store = Arc::new(Mutex::new(reconcile(Store::default(), &targets, &[])));
        app.targets = Arc::new(std::sync::RwLock::new(Arc::new(targets)));
        app
    }

    async fn after_rounds(polls: &std::sync::atomic::AtomicUsize, n: usize) {
        let from = polls.load(std::sync::atomic::Ordering::SeqCst);
        for _ in 0..400 {
            if polls.load(std::sync::atomic::Ordering::SeqCst) >= from + n {
                return;
            }
            tokio::time::sleep(Duration::from_millis(25)).await;
        }
        panic!("the monitor stopped polling");
    }

    #[tokio::test]
    async fn storage_down_for_three_polls_posts_one_alert_and_one_when_it_is_back() {
        use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
        let (hook, got) = fake_webhook().await;
        let (s3, polls) = (Arc::new(AtomicBool::new(true)), Arc::new(AtomicUsize::new(0)));
        let (up, seen) = (s3.clone(), polls.clone());
        let site = serve(Router::new().route(
            "/api/health",
            get(move || {
                seen.fetch_add(1, Ordering::SeqCst);
                let s3 = up.load(Ordering::SeqCst);
                async move { Json(json!({ "ok": true, "postgres": true, "redis": true, "pages": false, "s3": s3 })) }
            }),
        ))
        .await;
        let prod = Target { name: "prod".into(), url: site, token: None, off: false, fleet: false };
        let app = alerting(&hook, vec![prod], Duration::from_millis(100));
        let looping = tokio::spawn(check_loop(app.clone()));
        after_rounds(&polls, 4).await;
        assert!(got.lock().unwrap().is_empty());
        s3.store(false, Ordering::SeqCst);
        after_rounds(&polls, 8).await;
        assert_eq!(*got.lock().unwrap(), vec!["prod storage DOWN: pictures and uploads fail"]);
        s3.store(true, Ordering::SeqCst);
        after_rounds(&polls, 8).await;
        looping.abort();
        let said = got.lock().unwrap().clone();
        assert_eq!(said.len(), 2, "{said:?}");
        assert!(said[1].starts_with("prod storage UP after "), "{said:?}");
        let Json(v) = state(State(app.clone())).await;
        let kinds: Vec<&str> = v["targets"][0]["events"].as_array().unwrap().iter().filter_map(|e| e["kind"].as_str()).collect();
        assert_eq!((v["targets"][0]["status"].as_str(), kinds), (Some("up"), vec!["service-up", "service-down", "up"]), "a line each, the box stays up");
        assert!(v["targets"][0].get("storage").is_none() && v["targets"][0].get("services").is_none());
        std::fs::remove_dir_all(&app.cfg.data_dir).unwrap();
    }

    #[tokio::test]
    async fn an_outside_check_that_fails_on_three_apis_is_one_alert_and_the_page_stays_as_it_is() {
        use std::sync::atomic::{AtomicU32, AtomicUsize, Ordering};
        let (hook, got) = fake_webhook().await;
        let (fails, polls) = (Arc::new(AtomicU32::new(0)), Arc::new(AtomicUsize::new(0)));
        let answer = |polls: Arc<AtomicUsize>, fails: Arc<AtomicU32>| {
            get(move || {
                let api = polls.fetch_add(1, Ordering::SeqCst) % 3;
                let n = fails.load(Ordering::SeqCst);
                let count = json!({ "working": n == 0, "failed_in_a_row": n, "last_failed_at": null });
                async move { Json(json!({ "ok": true, "postgres": true, "redis": true, "s3": true, "up_secs": 500, "outside_checks": { "since": at(api as i64), "picture": count, "human": count } })) }
            })
        };
        let site = serve(Router::new().route("/api/health", answer(polls.clone(), fails.clone()))).await;
        let node = serve(Router::new().route("/api/health", answer(Arc::new(AtomicUsize::new(1)), fails.clone()))).await;
        let prod = Target { name: "prod".into(), url: site, token: None, off: false, fleet: false };
        let pc1 = Target { name: "pc1".into(), url: node.replace("127.0.0.1", "localhost"), token: None, off: false, fleet: true };
        let app = alerting(&hook, vec![prod, pc1], Duration::from_millis(100));
        let looping = tokio::spawn(check_loop(app.clone()));
        let page = |v: &Value| {
            let boxes = v["targets"].as_array().unwrap().iter();
            boxes.map(|t| json!([t["status"], t["failures"], t["reason"], t["http_status"], t["events"], t["health"]["postgres"], t.get("outside")])).collect::<Vec<Value>>()
        };
        after_rounds(&polls, 5).await;
        let Json(before) = state(State(app.clone())).await;
        fails.store(1, Ordering::SeqCst);
        after_rounds(&polls, 12).await;
        looping.abort();
        let mut said = got.lock().unwrap().clone();
        said.sort();
        assert_eq!(said, vec!["prod human check DOWN: log in and sign up fail", "prod picture check DOWN: picture uploads fail"], "one alert a check, not one for each api");
        let Json(after) = state(State(app.clone())).await;
        assert_eq!(page(&before), page(&after));
        std::fs::remove_dir_all(&app.cfg.data_dir).unwrap();
    }

    #[tokio::test]
    async fn a_pushed_part_that_fails_three_times_is_one_alert_and_one_line_each() {
        let (hook, got) = fake_webhook().await;
        let node = Target { name: "pc1".into(), url: "http://10.66.7.2:4300".into(), token: Some("node-token-0123456789".into()), off: false, fleet: true };
        let app = alerting(&hook, vec![node], Duration::from_secs(15));
        app.store.lock().await.targets[0].status = Status::Up;
        let base = serve(push_router(app.clone())).await;
        let start = Utc::now() - TimeDelta::seconds(600);
        let c = quick(false);
        for i in 0..12i64 {
            let ok = !(3..8).contains(&i);
            let when = start + TimeDelta::seconds(i * 15);
            let mut containers: Vec<Value> = ["chat", "events", "voice"]
                .iter()
                .map(|s| {
                    let run = if ok { json!({ "at": when, "ok": true, "status": 200, "ms": 2 }) } else { json!({ "at": when, "ok": false, "status": 503, "ms": 2, "error": "answered 503" }) };
                    json!({ "name": s, "service": s, "state": "running", "up_since": start - TimeDelta::hours(1), "restarts": 0, "api": { "from": "agent", "path": "/health", "every_secs": 15, "runs": [run] } })
                })
                .collect();
            for (name, state) in [("api", "running"), ("api-2", if ok { "running" } else { "exited" })] {
                containers.push(json!({ "name": format!("{name}-pc1"), "service": name, "state": state, "up_since": ok.then_some(start - TimeDelta::hours(1)), "restarts": 0 }));
            }
            let body = json!({ "sent_at": when, "samples": [{ "at": when, "host": {}, "containers": containers }] });
            let res = c.post(format!("{base}/push")).bearer_auth("node-token-0123456789").json(&body).send().await.unwrap();
            assert_eq!(res.status(), 200);
        }
        for _ in 0..80 {
            if got.lock().unwrap().len() >= 8 {
                break;
            }
            tokio::time::sleep(Duration::from_millis(25)).await;
        }
        tokio::time::sleep(Duration::from_millis(200)).await;
        let mut said = got.lock().unwrap().clone();
        said.sort();
        assert_eq!(
            said,
            vec![
                "pc1 api-2 DOWN: its container is exited",
                "pc1 api-2 UP after 1m 15s",
                "pc1 chat DOWN: answered 503",
                "pc1 chat UP after 1m 15s",
                "pc1 events DOWN: answered 503",
                "pc1 events UP after 1m 15s",
                "pc1 voice DOWN: answered 503",
                "pc1 voice UP after 1m 15s",
            ]
        );
        let mut on_the_page: Vec<String> = event_lines(&app).await.into_iter().map(|(_, text)| text).collect();
        on_the_page.sort();
        assert_eq!(on_the_page, said);
        std::fs::remove_dir_all(&app.cfg.data_dir).unwrap();
    }

    #[test]
    fn durations_read_well() {
        assert_eq!(human(42), "42s");
        assert_eq!(human(125), "2m 05s");
        assert_eq!(human(3600 * 4 + 60 * 12), "4h 12m");
        assert_eq!(human(86400 * 3 + 3600 * 4), "3d 4h");
    }

    struct Burst {
        repo: crate::monitor_git::fake_git::Shared,
        live: Arc<std::sync::Mutex<Vec<String>>>,
        busy: Arc<std::sync::atomic::AtomicBool>,
        sent: Arc<std::sync::Mutex<Vec<String>>>,
        base: String,
        dir: PathBuf,
    }

    impl Burst {
        async fn new(name: &str) -> Burst {
            use crate::monitor_git::fake_git;
            let repo = fake_git::repo(name);
            repo.lock().unwrap().commit("start (#1)", &[("api/src/monitor.rs", "a"), ("api/migrations/0001-a.sql", "CREATE TABLE a (b INT);")], Some("v900"));
            let live = Arc::new(std::sync::Mutex::new(vec!["v900".to_owned()]));
            let busy = Arc::new(std::sync::atomic::AtomicBool::new(false));
            let sent = Arc::new(std::sync::Mutex::new(Vec::<String>::new()));
            let (r1, r2, r3) = (repo.clone(), repo.clone(), repo.clone());
            let asked = Arc::new(std::sync::atomic::AtomicUsize::new(0));
            let (l1, l2, b, s) = (live.clone(), live.clone(), busy.clone(), sent.clone());
            let live_page = move || {
                let (live, asked) = (l1.clone(), asked.clone());
                async move {
                    let on = live.lock().unwrap().clone();
                    let i = asked.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                    Json(json!({ "ok": true, "build_version": on[i % on.len()], "boards": [{ "slug": "b" }] }))
                }
            };
            let run = move |Json(body): Json<Value>| {
                let (live, busy, sent) = (l2.clone(), b.clone(), s.clone());
                async move {
                    if busy.load(std::sync::atomic::Ordering::SeqCst) {
                        return StatusCode::LOCKED.into_response();
                    }
                    let version = body["version"].as_str().unwrap_or("").to_owned();
                    let to = if body["op"] == "promote" { "live" } else { "beta" };
                    sent.lock().unwrap().push(format!("{to} {version}"));
                    if to == "live" {
                        *live.lock().unwrap() = vec![version];
                    }
                    Json(json!({ "ok": true })).into_response()
                }
            };
            let image = move |axum::extract::Path((_, _, tag)): axum::extract::Path<(String, String, String)>| {
                let repo = r3.clone();
                async move {
                    let tags = fake_git::git(&repo.lock().unwrap().dir, &["tag"]);
                    if tags.lines().any(|t| t == tag) { StatusCode::OK } else { StatusCode::NOT_FOUND }
                }
            };
            let base = serve(
                Router::new()
                    .route("/repos/o/r/{*rest}", get(move |uri: axum::http::Uri| fake_git::api(r1.clone(), uri)))
                    .route("/o/r.git/git-upload-pack", post(move |body: axum::body::Bytes| fake_git::upload_pack(r2.clone(), body)))
                    .route("/token", get(|| async { Json(json!({ "token": "anon" })) }))
                    .route("/v2/{owner}/{image}/manifests/{tag}", get(image))
                    .route("/live/", get(live_page.clone()))
                    .route("/live/{*rest}", get(live_page))
                    .route("/beta/{*rest}", get(|| async { Json(json!({ "ok": true })) }))
                    .route("/run", post(run)),
            )
            .await;
            let dir = std::env::temp_dir().join(format!("monitor-burst-{name}-{}", crate::github_gate::random_hex()));
            std::fs::create_dir_all(&dir).unwrap();
            std::fs::write(dir.join("slot-state.json"), json!({ "current": { "beta": { "version": "v900", "by": "auto", "at": "2026-12-18T14:00:00+00:00" } } }).to_string()).unwrap();
            Burst { repo, live, busy, sent, base, dir }
        }

        fn stats(&self, version: &str) -> App {
            let mut app = gated(Gate::new());
            {
                let cfg = Arc::get_mut(&mut app.cfg).unwrap();
                cfg.versions_from = Some(format!("{}/repos/o/r", self.base));
                cfg.registry = self.base.clone();
                cfg.follow = true;
                cfg.version = version.into();
                cfg.live = LiveCfg { on: true, beta_url: format!("{}/beta", self.base), live_url: format!("{}/live", self.base), every: LIVE_EVERY, settle: Duration::ZERO, tries: 2, trains: None };
            }
            app.slots = crate::slot_ctl::ctl(self.dir.clone(), String::new(), format!("{}/run", self.base), "runner-token-0123456789abcdef0123".into(), None, quick(false));
            app.slots.set_follow(true);
            app.slots.set_live_on(true);
            app.slots.set_stats_on(true);
            app
        }

        fn says(&self, app: &App) -> [String; 3] {
            [app.slots.follow_status(), app.slots.live_status(), app.slots.stats_status()].map(|s| s["status"].as_str().unwrap_or("").to_owned())
        }

        fn api_calls(&self) -> usize {
            self.repo.lock().unwrap().api.len()
        }

        fn done(self) {
            let _ = std::fs::remove_dir_all(&self.dir);
            let _ = std::fs::remove_dir_all(&self.repo.lock().unwrap().dir);
        }
    }

    #[tokio::test]
    async fn twenty_merges_in_an_hour_all_reach_beta_and_live() {
        let b = Burst::new("twenty").await;
        let mut app = b.stats("v900");
        let mut want = vec![];
        for n in 901..=920 {
            let tag = format!("v{n}");
            let mut files = vec![("frontend/src/main.tsx".to_owned(), tag.clone())];
            if n % 4 == 0 {
                files.push((format!("api/migrations/{n}-a.sql"), format!("CREATE TABLE t{n} (b INT);")));
            }
            let files: Vec<(&str, &str)> = files.iter().map(|(p, t)| (p.as_str(), t.as_str())).collect();
            b.repo.lock().unwrap().commit(&format!("change {n} (#{n})"), &files, Some(&tag));
            if n == 910 {
                app = b.stats("v900");
            }
            if n % 3 == 0 {
                refresh_versions(&app).await;
            }
            let settled = b.live.lock().unwrap().clone();
            b.busy.store(true, std::sync::atomic::Ordering::SeqCst);
            if n > 901 {
                *b.live.lock().unwrap() = vec![format!("v{}", n - 2), format!("v{}", n - 1)];
            }
            for _ in 0..6 {
                follow_tick(&app, "o").await;
            }
            stats_tick(&app).await;
            *b.live.lock().unwrap() = settled;
            b.busy.store(false, std::sync::atomic::Ordering::SeqCst);
            follow_tick(&app, "o").await;
            live_tick(&app, &mut ready(&tag)).await;
            stats_tick(&app).await;
            want.extend([format!("beta {tag}"), format!("live {tag}")]);
            println!("BURST {tag}: {} github api calls so far, {:?}", b.api_calls(), b.says(&app));
            assert_eq!(*b.sent.lock().unwrap(), want, "{:?} after {} github api calls", b.says(&app), b.api_calls());
        }
        assert_eq!(b.api_calls(), 0, "git answers everything the followers ask: {:?}", b.repo.lock().unwrap().api);
        assert_eq!(b.says(&app)[2], "current v900, v920 has no stats change");
        b.done();
    }

    async fn minute(app: &App, on: &str) {
        for i in 0..6 {
            follow_tick(app, "o").await;
            live_tick(app, &mut ready(on)).await;
            if i % 3 == 0 {
                stats_tick(app).await;
            }
        }
    }

    #[tokio::test]
    async fn a_used_up_limit_keeps_the_list_says_so_and_waits_for_the_reset() {
        let b = Burst::new("limit").await;
        let app = b.stats("v900");
        follow_tick(&app, "o").await;
        assert_eq!(b.says(&app)[0], "current v900");
        {
            let mut r = b.repo.lock().unwrap();
            r.git_down = Some(500);
            r.budget = 0;
        }
        assert!(!refresh_versions(&app).await);
        minute(&app, "v900").await;
        assert_eq!(b.api_calls(), 1, "one refusal, then no more until the reset");
        assert_eq!(versions(&app).await.len(), 1, "the last good list stays");
        let [beta, _, stats] = b.says(&app);
        for s in [&beta, &stats] {
            assert!(s.starts_with("current v900, github limit until ") && s.ends_with('Z'), "{s}");
            assert!(s.split_whitespace().count() <= 8, "{s}");
        }
        let new = b.stats("v900");
        minute(&new, "v900").await;
        assert_eq!(b.api_calls(), 2, "a restart while limited asks once, not 15 times a minute");
        let [beta, _, stats] = b.says(&new);
        for s in [&beta, &stats] {
            assert!(s.starts_with("no version tags (github limit until ") && s.split_whitespace().count() <= 8, "{s}");
        }
        assert!(b.sent.lock().unwrap().is_empty());
        b.done();
    }

    #[tokio::test]
    async fn a_compare_the_limit_refuses_waits_and_nothing_goes_out_unchecked() {
        let b = Burst::new("unchecked").await;
        let app = b.stats("v900");
        b.repo.lock().unwrap().commit("drop (#2)", &[("api/src/monitor.rs", "b"), ("api/migrations/0002-b.sql", "DROP TABLE a;")], Some("v901"));
        assert!(refresh_versions(&app).await);
        {
            let mut r = b.repo.lock().unwrap();
            r.git_down = Some(500);
            r.budget = 0;
        }
        app.slots.put_on_for_test("beta", "v901");
        live_tick(&app, &mut ready("v901")).await;
        app.slots.put_on_for_test("beta", "v900");
        app.repo.lock().await.error_for = Duration::ZERO;
        minute(&app, "v901").await;
        assert!(b.sent.lock().unwrap().is_empty(), "{:?}", b.sent.lock().unwrap());
        for s in [&b.says(&app)[0], &b.says(&app)[2]] {
            assert!(s.starts_with("v901 waits, github limit until ") && s.split_whitespace().count() <= 8, "{s}");
        }
        assert_eq!(b.api_calls(), 1);
        b.repo.lock().unwrap().git_down = None;
        follow_tick(&app, "o").await;
        assert!(b.says(&app)[0].starts_with("held v901 ("), "{:?}", b.says(&app));
        assert!(b.sent.lock().unwrap().is_empty(), "a migration that is not additive still holds");
        b.done();
    }

    #[tokio::test]
    async fn an_older_list_never_moves_anything_back() {
        let b = Burst::new("older").await;
        let app = b.stats("v900");
        b.repo.lock().unwrap().commit("two (#2)", &[("a", "2")], Some("v901"));
        follow_tick(&app, "o").await;
        live_tick(&app, &mut ready("v901")).await;
        assert_eq!(*b.sent.lock().unwrap(), ["beta v901", "live v901"]);
        {
            let r = b.repo.lock().unwrap();
            crate::monitor_git::fake_git::git(&r.dir, &["tag", "-d", "v901"]);
        }
        assert!(refresh_versions(&app).await);
        assert_eq!(versions(&app).await[0]["release"], "v900");
        minute(&app, "v900").await;
        assert_eq!(*b.sent.lock().unwrap(), ["beta v901", "live v901"]);
        b.done();
    }

    #[tokio::test]
    async fn a_github_that_only_fails_is_asked_about_once_a_minute() {
        let b = Burst::new("fails").await;
        let app = b.stats("v900");
        follow_tick(&app, "o").await;
        b.repo.lock().unwrap().commit("two (#2)", &[("api/migrations/0002-b.sql", "CREATE TABLE c (d INT);")], Some("v901"));
        b.repo.lock().unwrap().fetch_down = true;
        b.repo.lock().unwrap().api_down = true;
        for _ in 0..12 {
            follow_tick(&app, "o").await;
        }
        assert_eq!(b.api_calls(), 1, "a tag whose list does not load waits a minute: {:?}", b.repo.lock().unwrap().api);
        b.repo.lock().unwrap().fetch_down = false;
        b.repo.lock().unwrap().api_down = false;
        assert!(refresh_versions(&app).await);
        b.repo.lock().unwrap().blobs_down = true;
        b.repo.lock().unwrap().api_down = true;
        let before = b.api_calls();
        minute(&app, "v901").await;
        assert_eq!(b.api_calls(), before + 1, "a migration that cannot be read waits a minute too: {:?}", b.repo.lock().unwrap().api);
        assert!(b.sent.lock().unwrap().is_empty(), "and is never skipped");
        b.repo.lock().unwrap().blobs_down = false;
        app.repo.lock().await.error_for = Duration::ZERO;
        follow_tick(&app, "o").await;
        assert_eq!(*b.sent.lock().unwrap(), ["beta v901"], "{:?}", b.says(&app));
        b.done();
    }
}
