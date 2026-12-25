use std::collections::HashSet;
use std::future::Future;
use std::io::Write;
use std::net::IpAddr;
use std::sync::{Arc, OnceLock, RwLock};
use std::time::Duration;

use axum::http::StatusCode;
use futures_util::StreamExt;
use serde_json::Value;
use sqlx::PgPool;
use uuid::Uuid;

use crate::timings::Redis;
use crate::{ApiError, AppState};

pub(crate) const CODE: &str = "vpn";
pub(crate) const WORDS: &str = "turn off your vpn to post. you can still read.";
const KIND: &str = "vpn";
const PROXYCHECK: &str = "proxycheck";
const LISTS_EVERY: Duration = Duration::from_secs(6 * 3600);
const LISTS_AGAIN: Duration = Duration::from_secs(5 * 60);
pub(crate) const ALLOW_EVERY: Duration = Duration::from_secs(60);
const DOWNLOAD_TIMEOUT: Duration = Duration::from_secs(20);
const ASK_TIMEOUT: Duration = Duration::from_millis(800);
const RESUBSCRIBE_AFTER: Duration = Duration::from_secs(5);
const VERDICT_SECS: u64 = 24 * 3600;
const PENDING_SECS: u64 = 60;
const LOG_GATE_SECS: u64 = 60;
const DAY_COUNTER_SECS: u64 = 2 * 24 * 3600;
const FREE_CAP: i64 = 95;
const KEYED_CAP: i64 = 950;
const MAX_LINE: usize = 512;
pub(crate) const ALLOW_CHANNEL: &str = "mod:allow";
pub(crate) const UPLOAD_KINDS: [&str; 2] = ["dm", "group"];

pub(crate) const HOSTING_ASNS: &[u32] = &[
    16509, 14618, 396982, 8075, 14061, 16276, 24940, 63949, 20473, 9009, 60068, 212238, 60781, 28753, 51167, 31898, 45102, 37963, 132203, 8100,
    40676, 47583, 12876, 8560, 199524, 36352, 53667, 62240, 136907, 49981, 202425,
];

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Verdict {
    Allow,
    Block { provider: &'static str },
}

impl Verdict {
    pub(crate) fn blocked(self) -> bool {
        matches!(self, Verdict::Block { .. })
    }
}

pub(crate) fn refusal() -> ApiError {
    ApiError::new(StatusCode::FORBIDDEN, WORDS).code(CODE)
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum List {
    Relay,
    Tor,
    Vpn,
    Dc,
    Asn,
}

impl List {
    pub(crate) const ALL: [List; 5] = [List::Relay, List::Tor, List::Vpn, List::Dc, List::Asn];

    pub(crate) fn url(self) -> &'static str {
        match self {
            List::Relay => "https://mask-api.icloud.com/egress-ip-ranges.csv",
            List::Tor => "https://check.torproject.org/torbulkexitlist",
            List::Vpn => "https://raw.githubusercontent.com/X4BNet/lists_vpn/main/output/vpn/ipv4.txt",
            List::Dc => "https://raw.githubusercontent.com/X4BNet/lists_vpn/main/output/datacenter/ipv4.txt",
            List::Asn => "https://iptoasn.com/data/ip2asn-combined.tsv.gz",
        }
    }

    fn provider(self) -> &'static str {
        match self {
            List::Relay => "relay",
            List::Tor => "tor",
            List::Vpn => "x4b-vpn",
            List::Dc => "x4b-dc",
            List::Asn => "asn",
        }
    }

    fn cap(self) -> usize {
        match self {
            List::Relay => 64 << 20,
            List::Tor => 4 << 20,
            List::Vpn | List::Dc => 16 << 20,
            List::Asn => 48 << 20,
        }
    }

    fn min(self) -> usize {
        match self {
            List::Relay | List::Asn => 1000,
            List::Tor | List::Vpn | List::Dc => 100,
        }
    }

    fn gz(self) -> bool {
        self == List::Asn
    }

    pub(crate) fn parse(self, line: &str) -> Option<(u128, u128)> {
        let line = line.trim();
        if line.is_empty() || line.starts_with('#') {
            return None;
        }
        match self {
            List::Relay => cidr(line.split(',').next()?),
            List::Tor | List::Vpn | List::Dc => cidr(line.split_whitespace().next()?),
            List::Asn => {
                let mut cols = line.split('\t');
                let (start, end, asn) = (cols.next()?, cols.next()?, cols.next()?);
                if !HOSTING_ASNS.contains(&asn.trim().parse::<u32>().ok()?) {
                    return None;
                }
                let (start, end): (IpAddr, IpAddr) = (start.trim().parse().ok()?, end.trim().parse().ok()?);
                if start.is_ipv4() != end.is_ipv4() {
                    return None;
                }
                let (lo, hi) = (key_of(start), key_of(end));
                (lo <= hi).then_some((lo, hi))
            }
        }
    }
}

pub(crate) fn key_of(ip: IpAddr) -> u128 {
    match ip {
        IpAddr::V4(v4) => u128::from(v4.to_ipv6_mapped()),
        IpAddr::V6(v6) => match v6.to_ipv4_mapped() {
            Some(v4) => u128::from(v4.to_ipv6_mapped()),
            None => u128::from(v6),
        },
    }
}

pub(crate) fn parse_ip(ip: &str) -> Option<IpAddr> {
    ip.trim().parse().ok()
}

pub(crate) fn cidr(raw: &str) -> Option<(u128, u128)> {
    let raw = raw.trim();
    let (addr, bits) = match raw.split_once('/') {
        Some((addr, bits)) => (addr, Some(bits.trim().parse::<u32>().ok()?)),
        None => (raw, None),
    };
    let ip: IpAddr = addr.trim().parse().ok()?;
    let mapped = matches!(ip, IpAddr::V4(_)) || matches!(ip, IpAddr::V6(v6) if v6.to_ipv4_mapped().is_some());
    let prefix = match (ip, bits) {
        (IpAddr::V4(_), Some(b)) if b <= 32 => 96 + b,
        (IpAddr::V4(_), None) => 128,
        (IpAddr::V6(_), Some(b)) if b <= 128 => b.max(if mapped { 96 } else { 0 }),
        (IpAddr::V6(_), None) => 128,
        _ => return None,
    };
    let host = 128 - prefix;
    let mask = if host >= 128 { 0 } else { u128::MAX << host };
    let lo = key_of(ip) & mask;
    Some((lo, lo | !mask))
}

fn public(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => !(v4.is_private() || v4.is_loopback() || v4.is_link_local() || v4.is_unspecified() || v4.is_broadcast()),
        IpAddr::V6(v6) => match v6.to_ipv4_mapped() {
            Some(v4) => public(IpAddr::V4(v4)),
            None => !(v6.is_loopback() || v6.is_unspecified() || (v6.segments()[0] & 0xfe00) == 0xfc00 || (v6.segments()[0] & 0xffc0) == 0xfe80),
        },
    }
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub(crate) struct Ranges(Vec<(u128, u128)>);

impl Ranges {
    pub(crate) fn of(mut found: Vec<(u128, u128)>) -> Ranges {
        found.sort_unstable();
        let mut merged: Vec<(u128, u128)> = Vec::with_capacity(found.len());
        for (lo, hi) in found {
            match merged.last_mut() {
                Some(last) if lo <= last.1.saturating_add(1) => last.1 = last.1.max(hi),
                _ => merged.push((lo, hi)),
            }
        }
        merged.shrink_to_fit();
        Ranges(merged)
    }

    pub(crate) fn contains(&self, at: u128) -> bool {
        let after = self.0.partition_point(|(lo, _)| *lo <= at);
        after > 0 && self.0[after - 1].1 >= at
    }

    pub(crate) fn len(&self) -> usize {
        self.0.len()
    }
}

#[derive(Clone, Debug, Default)]
pub(crate) struct Allow {
    users: HashSet<Uuid>,
    ranges: Ranges,
}

impl Allow {
    pub(crate) fn of(rows: Vec<(Option<String>, Option<Uuid>)>) -> Allow {
        let mut users = HashSet::new();
        let mut found = Vec::new();
        for (net, user) in rows {
            if let Some(user) = user {
                users.insert(user);
            }
            if let Some(range) = net.as_deref().and_then(cidr) {
                found.push(range);
            }
        }
        Allow { users, ranges: Ranges::of(found) }
    }

    fn lets(&self, user: Option<Uuid>, at: u128) -> bool {
        user.is_some_and(|u| self.users.contains(&u)) || self.ranges.contains(at)
    }
}

#[derive(Clone, Default)]
struct Lists {
    relay: Arc<Ranges>,
    tor: Arc<Ranges>,
    vpn: Arc<Ranges>,
    dc: Arc<Ranges>,
    asn: Arc<Ranges>,
}

impl Lists {
    fn slot(&mut self, list: List) -> &mut Arc<Ranges> {
        match list {
            List::Relay => &mut self.relay,
            List::Tor => &mut self.tor,
            List::Vpn => &mut self.vpn,
            List::Dc => &mut self.dc,
            List::Asn => &mut self.asn,
        }
    }
}

pub(crate) trait Fetch: Send + Sync + 'static {
    fn fetch<'a>(&'a self, url: &'a str, cap: usize, sink: &'a mut (dyn Write + Send)) -> impl Future<Output = anyhow::Result<()>> + Send + 'a;
}

pub(crate) trait Ask: Send + Sync + 'static {
    fn ask<'a>(&'a self, ip: &'a str) -> impl Future<Output = Option<bool>> + Send + 'a;
}

pub(crate) trait Store: Clone + Send + Sync + 'static {
    fn get<'a>(&'a self, key: &'a str) -> impl Future<Output = Option<String>> + Send + 'a;
    fn set_ex<'a>(&'a self, key: &'a str, value: &'a str, secs: u64) -> impl Future<Output = ()> + Send + 'a;
    fn set_nx_ex<'a>(&'a self, key: &'a str, secs: u64) -> impl Future<Output = bool> + Send + 'a;
    fn incr_ex<'a>(&'a self, key: &'a str, secs: u64) -> impl Future<Output = Option<i64>> + Send + 'a;
}

impl Store for Redis {
    async fn get<'a>(&'a self, key: &'a str) -> Option<String> {
        redis::cmd("GET").arg(key).query_async::<Option<String>>(&mut self.clone()).await.ok().flatten()
    }

    async fn set_ex<'a>(&'a self, key: &'a str, value: &'a str, secs: u64) {
        if let Err(e) = redis::cmd("SET").arg(key).arg(value).arg("EX").arg(secs).query_async::<()>(&mut self.clone()).await {
            log::warn!("vpn: {e}");
        }
    }

    async fn set_nx_ex<'a>(&'a self, key: &'a str, secs: u64) -> bool {
        let got: Result<Option<String>, _> = redis::cmd("SET").arg(key).arg("1").arg("NX").arg("EX").arg(secs).query_async(&mut self.clone()).await;
        matches!(got, Ok(Some(_)))
    }

    async fn incr_ex<'a>(&'a self, key: &'a str, secs: u64) -> Option<i64> {
        let mut pipe = redis::pipe();
        pipe.cmd("INCR").arg(key).cmd("EXPIRE").arg(key).arg(secs).ignore();
        let got: Result<(i64,), _> = pipe.query_async(&mut self.clone()).await;
        got.map(|(n,)| n).map_err(|e| log::warn!("vpn: {e}")).ok()
    }
}

pub(crate) struct Http(pub(crate) reqwest::Client);

impl Fetch for Http {
    async fn fetch<'a>(&'a self, url: &'a str, cap: usize, sink: &'a mut (dyn Write + Send)) -> anyhow::Result<()> {
        let mut res = self.0.get(url).timeout(DOWNLOAD_TIMEOUT).send().await?.error_for_status()?;
        let expected = res.content_length();
        if expected.is_some_and(|n| n as usize > cap) {
            anyhow::bail!("{url}: over {cap} bytes");
        }
        let mut got = 0usize;
        while let Some(chunk) = res.chunk().await? {
            got += chunk.len();
            if got > cap {
                anyhow::bail!("{url}: over {cap} bytes");
            }
            sink.write_all(&chunk)?;
        }
        if expected.is_some_and(|n| n as usize != got) {
            anyhow::bail!("{url}: cut short at {got} bytes");
        }
        Ok(())
    }
}

pub(crate) struct ProxyCheck {
    http: reqwest::Client,
    key: Option<String>,
}

impl Ask for ProxyCheck {
    async fn ask<'a>(&'a self, ip: &'a str) -> Option<bool> {
        let mut req = self.http.get(format!("https://proxycheck.io/v3/{ip}")).timeout(ASK_TIMEOUT);
        if let Some(key) = &self.key {
            req = req.query(&[("key", key)]);
        }
        let res = req.send().await.ok()?;
        if !res.status().is_success() {
            return None;
        }
        proxycheck_says(&res.json::<Value>().await.ok()?, ip)
    }
}

pub(crate) fn proxycheck_says(body: &Value, ip: &str) -> Option<bool> {
    let status = body.get("status").and_then(Value::as_str).unwrap_or("ok");
    if !matches!(status, "ok" | "warning") {
        return None;
    }
    let entry = body
        .get(ip.trim())
        .filter(|e| e.is_object())
        .or_else(|| body.as_object()?.values().find(|v| v.get("detections").is_some() || v.get("network").is_some()))?;
    let detections = entry.get("detections");
    let network = entry.get("network").and_then(|n| n.get("type")).and_then(Value::as_str);
    if detections.is_none() && network.is_none() {
        return None;
    }
    let flagged = ["proxy", "vpn", "tor", "hosting"].iter().any(|k| detections.and_then(|d| d.get(*k)).and_then(Value::as_bool).unwrap_or(false));
    Some(flagged || network.is_some_and(|t| t.eq_ignore_ascii_case("hosting")))
}

struct Lines {
    list: List,
    buf: Vec<u8>,
    found: Vec<(u128, u128)>,
}

impl Lines {
    fn new(list: List) -> Lines {
        Lines { list, buf: Vec::with_capacity(MAX_LINE), found: Vec::new() }
    }

    fn line(&mut self) {
        if let Some(range) = std::str::from_utf8(&self.buf).ok().and_then(|l| self.list.parse(l)) {
            self.found.push(range);
        }
        self.buf.clear();
    }

    fn end(mut self) -> Vec<(u128, u128)> {
        self.line();
        self.found
    }
}

impl Write for Lines {
    fn write(&mut self, data: &[u8]) -> std::io::Result<usize> {
        for &b in data {
            if b == b'\n' {
                self.line();
            } else if self.buf.len() < MAX_LINE {
                self.buf.push(b);
            }
        }
        Ok(data.len())
    }

    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

pub(crate) struct Detector<F, A> {
    lists: RwLock<Lists>,
    allow: RwLock<Arc<Allow>>,
    fetch: F,
    ask: A,
    cap: i64,
}

fn verdict_key(net: &str) -> String {
    format!("vpn:{net}")
}

fn pending_key(net: &str) -> String {
    format!("vpn:pending:{net}")
}

fn day_key() -> String {
    format!("vpn:pc:{}", chrono::Utc::now().format("%Y-%m-%d"))
}

fn log_key(net: &str, route: &str) -> String {
    format!("vpn:log:{net}:{route}")
}

impl<F: Fetch, A: Ask> Detector<F, A> {
    pub(crate) fn new(fetch: F, ask: A, cap: i64) -> Detector<F, A> {
        Detector { lists: RwLock::default(), allow: RwLock::default(), fetch, ask, cap }
    }

    pub(crate) async fn refresh(&self, list: List) -> anyhow::Result<usize> {
        let mut lines = Lines::new(list);
        if list.gz() {
            let mut gz = flate2::write::GzDecoder::new(lines);
            self.fetch.fetch(list.url(), list.cap(), &mut gz).await?;
            lines = gz.finish()?;
        } else {
            self.fetch.fetch(list.url(), list.cap(), &mut lines).await?;
        }
        let found = lines.end();
        if found.len() < list.min() {
            anyhow::bail!("{}: only {} ranges, keeping the last list", list.provider(), found.len());
        }
        let ranges = Arc::new(Ranges::of(found));
        let kept = ranges.len();
        *self.lists.write().unwrap_or_else(|e| e.into_inner()).slot(list) = ranges;
        Ok(kept)
    }

    async fn refresh_these(&self, lists: &[List]) -> Vec<List> {
        let mut failed = Vec::new();
        for list in lists {
            match self.refresh(*list).await {
                Ok(n) => log::info!("vpn: {} list has {n} ranges", list.provider()),
                Err(e) => {
                    log::warn!("vpn: {e}");
                    failed.push(*list);
                }
            }
        }
        failed
    }

    pub(crate) fn set_allow(&self, allow: Allow) {
        *self.allow.write().unwrap_or_else(|e| e.into_inner()) = Arc::new(allow);
    }

    fn listed(&self, user: Option<Uuid>, ip: IpAddr) -> Option<Verdict> {
        let at = key_of(ip);
        let allow = self.allow.read().unwrap_or_else(|e| e.into_inner()).clone();
        if allow.lets(user, at) {
            return Some(Verdict::Allow);
        }
        let lists = self.lists.read().unwrap_or_else(|e| e.into_inner()).clone();
        if lists.relay.contains(at) {
            return Some(Verdict::Allow);
        }
        let hit = [(&lists.tor, List::Tor), (&lists.vpn, List::Vpn), (&lists.dc, List::Dc), (&lists.asn, List::Asn)].into_iter().find(|(ranges, _)| ranges.contains(at));
        hit.map(|(_, list)| Verdict::Block { provider: list.provider() })
    }

    pub(crate) async fn decide<S: Store>(self: &Arc<Self>, store: &S, key: Option<&[u8; 32]>, user: Option<Uuid>, ip: &str) -> (Verdict, Option<tokio::task::JoinHandle<()>>) {
        let Some(addr) = parse_ip(ip) else { return (Verdict::Allow, None) };
        if let Some(verdict) = self.listed(user, addr) {
            return (verdict, None);
        }
        if !public(addr) {
            return (Verdict::Allow, None);
        }
        let Some(net) = key.and_then(|k| crate::net_hash::net_hash_with(k, ip)) else { return (Verdict::Allow, None) };
        match store.get(&verdict_key(&net)).await.as_deref() {
            Some("1") => (Verdict::Block { provider: PROXYCHECK }, None),
            Some("0") => (Verdict::Allow, None),
            _ => {
                let (me, store, ip) = (self.clone(), store.clone(), ip.trim().to_owned());
                (Verdict::Allow, Some(tokio::spawn(async move { me.second(&store, &ip, &net).await })))
            }
        }
    }

    async fn second<S: Store>(&self, store: &S, ip: &str, net: &str) {
        if !store.set_nx_ex(&pending_key(net), PENDING_SECS).await {
            return;
        }
        match store.incr_ex(&day_key(), DAY_COUNTER_SECS).await {
            Some(n) if n <= self.cap => {}
            _ => return,
        }
        if let Ok(Some(flagged)) = tokio::time::timeout(ASK_TIMEOUT, self.ask.ask(ip)).await {
            store.set_ex(&verdict_key(net), if flagged { "1" } else { "0" }, VERDICT_SECS).await;
        }
    }
}

type Live = Detector<Http, ProxyCheck>;

static DETECTOR: OnceLock<Arc<Live>> = OnceLock::new();

pub(crate) trait Ctx {
    fn db(&self) -> &PgPool;
    fn redis(&self) -> &Redis;
}

impl Ctx for AppState {
    fn db(&self) -> &PgPool {
        &self.db
    }
    fn redis(&self) -> &Redis {
        &self.redis
    }
}

impl Ctx for crate::chat::ChatState {
    fn db(&self) -> &PgPool {
        &self.db
    }
    fn redis(&self) -> &Redis {
        &self.redis
    }
}

async fn settled<C: Ctx>(state: &C, user: Option<Uuid>, ip: &str) -> (Verdict, bool) {
    let Some(detector) = DETECTOR.get() else { return (Verdict::Allow, false) };
    let key = crate::net_hash::key(state.db()).await.map_err(|e| log::warn!("vpn: {e}")).ok();
    let (verdict, asking) = detector.decide(state.redis(), key, user, ip).await;
    (verdict, asking.is_none())
}

pub(crate) async fn verdict<C: Ctx>(state: &C, user: Option<Uuid>, ip: &str, route: &'static str, group: Option<&str>) -> Verdict {
    verdict_settled(state, user, ip, route, group).await.0
}

async fn verdict_settled<C: Ctx>(state: &C, user: Option<Uuid>, ip: &str, route: &'static str, group: Option<&str>) -> (Verdict, bool) {
    let (verdict, done) = settled(state, user, ip).await;
    if let Verdict::Block { provider } = verdict {
        logged(state.db(), state.redis(), user, ip, route, group, provider);
    }
    (verdict, done)
}

pub(crate) async fn gate<C: Ctx>(state: &C, user: Option<Uuid>, ip: &str, route: &'static str, group: Option<&str>) -> Result<(), ApiError> {
    match verdict(state, user, ip, route, group).await {
        Verdict::Allow => Ok(()),
        Verdict::Block { .. } => Err(refusal()),
    }
}

fn logged(db: &PgPool, redis: &Redis, user: Option<Uuid>, ip: &str, route: &'static str, group: Option<&str>, provider: &'static str) {
    let (db, redis, ip, group) = (db.clone(), redis.clone(), ip.to_owned(), group.map(str::to_owned));
    tokio::spawn(async move {
        let net = match crate::net_hash::net_hash(&db, &ip).await {
            Ok(Some(net)) => net,
            Ok(None) => return,
            Err(e) => {
                log::warn!("vpn log: {e}");
                return;
            }
        };
        if !redis.set_nx_ex(&log_key(&net, route), LOG_GATE_SECS).await {
            return;
        }
        let wrote = sqlx::query("INSERT INTO ip_block_log (kind, net_hash, user_id, group_name, route, provider) VALUES ($1, $2, $3, $4, $5, $6)")
            .bind(KIND)
            .bind(&net)
            .bind(user)
            .bind(group)
            .bind(route)
            .bind(provider)
            .execute(&db)
            .await;
        if let Err(e) = wrote {
            log::warn!("vpn log: {e}");
        }
    });
}

#[derive(Default)]
pub(crate) struct Once(Option<Verdict>);

impl Once {
    pub(crate) async fn check<C: Ctx>(&mut self, state: &C, user: Option<Uuid>, ip: &str, route: &'static str, group: Option<&str>) -> Verdict {
        if let Some(known) = self.0 {
            return known;
        }
        let (known, done) = verdict_settled(state, user, ip, route, group).await;
        if done {
            self.0 = Some(known);
        }
        known
    }
}

pub(crate) fn upload_kind(query: Option<&str>) -> Option<&'static str> {
    let asked = url::form_urlencoded::parse(query.unwrap_or("").as_bytes()).find(|(k, _)| k == "kind").map(|(_, v)| v.into_owned())?;
    UPLOAD_KINDS.into_iter().find(|k| *k == asked)
}

pub(crate) fn upload_checked(kind: Option<&str>) -> bool {
    kind != Some("dm")
}

pub(crate) async fn upload_gate<F, Fut>(kind: Option<&str>, check: F) -> Result<(), ApiError>
where
    F: FnOnce() -> Fut,
    Fut: Future<Output = Verdict>,
{
    if !upload_checked(kind) {
        return Ok(());
    }
    match check().await {
        Verdict::Allow => Ok(()),
        Verdict::Block { .. } => Err(refusal()),
    }
}

pub(crate) async fn upload<C: Ctx>(state: &C, user: Uuid, headers: &axum::http::HeaderMap, kind: Option<&str>, route: &'static str) -> Result<(), ApiError> {
    let ip = crate::auth::client_ip(headers);
    upload_gate(kind, || verdict(state, Some(user), &ip, route, None)).await
}

pub(crate) fn start(db: PgPool, redis_url: &str) {
    let http = match reqwest::Client::builder().timeout(DOWNLOAD_TIMEOUT).build() {
        Ok(http) => http,
        Err(e) => {
            log::warn!("vpn: no http client, checks are off: {e}");
            return;
        }
    };
    let key = std::env::var("PROXYCHECK_KEY").ok().map(|k| k.trim().to_owned()).filter(|k| !k.is_empty());
    let cap = if key.is_some() { KEYED_CAP } else { FREE_CAP };
    let detector = Arc::new(Detector::new(Http(http.clone()), ProxyCheck { http, key }, cap));
    if DETECTOR.set(detector.clone()).is_err() {
        return;
    }
    log::info!("vpn: proxycheck {} a key, {cap} asks a day", if cap == KEYED_CAP { "with" } else { "without" });
    tokio::spawn(keep_lists(detector.clone()));
    tokio::spawn(keep_allow(detector.clone(), db.clone()));
    match redis::Client::open(redis_url) {
        Ok(client) => {
            tokio::spawn(hear_allow(detector, db, client));
        }
        Err(e) => log::warn!("vpn: {ALLOW_CHANNEL}: {e}"),
    }
}

async fn keep_lists<F: Fetch, A: Ask>(detector: Arc<Detector<F, A>>) {
    loop {
        let next = tokio::time::Instant::now() + LISTS_EVERY;
        let mut wait = LISTS_AGAIN;
        let mut failed = detector.refresh_these(&List::ALL).await;
        while !failed.is_empty() && tokio::time::Instant::now() + wait < next {
            tokio::time::sleep(wait).await;
            wait *= 2;
            failed = detector.refresh_these(&failed).await;
        }
        tokio::time::sleep_until(next).await;
    }
}

pub(crate) const ALLOW_SQL: &str = "SELECT cidr::text, user_id FROM ip_allow WHERE revoked_at IS NULL";

pub(crate) async fn load_allow(db: &PgPool) -> Result<Allow, sqlx::Error> {
    let rows: Vec<(Option<String>, Option<Uuid>)> = sqlx::query_as(ALLOW_SQL).fetch_all(db).await?;
    Ok(Allow::of(rows))
}

async fn reload<F: Fetch, A: Ask>(detector: &Detector<F, A>, db: &PgPool) {
    match load_allow(db).await {
        Ok(allow) => detector.set_allow(allow),
        Err(e) => log::warn!("vpn: allow list: {e}"),
    }
}

async fn keep_allow(detector: Arc<Live>, db: PgPool) {
    let mut tick = tokio::time::interval(ALLOW_EVERY);
    tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
    loop {
        tick.tick().await;
        reload(&detector, &db).await;
    }
}

async fn hear_allow(detector: Arc<Live>, db: PgPool, client: redis::Client) {
    loop {
        match client.get_async_pubsub().await {
            Ok(mut pubsub) => match pubsub.subscribe(ALLOW_CHANNEL).await {
                Ok(()) => {
                    let mut said = pubsub.on_message();
                    while said.next().await.is_some() {
                        reload(&detector, &db).await;
                    }
                    log::warn!("vpn: {ALLOW_CHANNEL} closed, subscribing again");
                }
                Err(e) => log::warn!("vpn: {ALLOW_CHANNEL}: {e}"),
            },
            Err(e) => log::warn!("vpn: {ALLOW_CHANNEL}: {e}"),
        }
        tokio::time::sleep(RESUBSCRIBE_AFTER).await;
    }
}

#[cfg(test)]
mod tests {
    use std::collections::HashMap;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Mutex;

    use serde_json::json;

    use super::*;

    const KEY: [u8; 32] = [9; 32];

    #[derive(Default)]
    struct Fixtures(Mutex<HashMap<&'static str, Result<Vec<u8>, String>>>);

    impl Fixtures {
        fn put(&self, list: List, body: Result<Vec<u8>, String>) {
            self.0.lock().unwrap().insert(list.url(), body);
        }
    }

    impl Fetch for Fixtures {
        async fn fetch<'a>(&'a self, url: &'a str, cap: usize, sink: &'a mut (dyn Write + Send)) -> anyhow::Result<()> {
            let body = self.0.lock().unwrap().get(url).cloned().unwrap_or_else(|| Err("no fixture".into()));
            let body = body.map_err(|e| anyhow::anyhow!(e))?;
            if body.len() > cap {
                anyhow::bail!("over cap");
            }
            sink.write_all(&body)?;
            Ok(())
        }
    }

    #[derive(Clone)]
    struct Mock {
        says: Option<bool>,
        late: bool,
        calls: Arc<AtomicUsize>,
    }

    impl Mock {
        fn saying(says: Option<bool>) -> Mock {
            Mock { says, late: false, calls: Arc::default() }
        }
    }

    impl Ask for Mock {
        async fn ask<'a>(&'a self, _ip: &'a str) -> Option<bool> {
            self.calls.fetch_add(1, Ordering::SeqCst);
            if self.late {
                tokio::time::sleep(Duration::from_secs(5)).await;
            }
            self.says
        }
    }

    #[derive(Clone, Default)]
    struct Mem(Arc<Mutex<HashMap<String, (String, u64)>>>);

    impl Mem {
        fn value(&self, key: &str) -> Option<String> {
            self.0.lock().unwrap().get(key).map(|(v, _)| v.clone())
        }
        fn ttl(&self, key: &str) -> Option<u64> {
            self.0.lock().unwrap().get(key).map(|(_, t)| *t)
        }
        fn put(&self, key: &str, value: &str) {
            self.0.lock().unwrap().insert(key.to_owned(), (value.to_owned(), 0));
        }
    }

    impl Store for Mem {
        async fn get<'a>(&'a self, key: &'a str) -> Option<String> {
            self.value(key)
        }
        async fn set_ex<'a>(&'a self, key: &'a str, value: &'a str, secs: u64) {
            self.0.lock().unwrap().insert(key.to_owned(), (value.to_owned(), secs));
        }
        async fn set_nx_ex<'a>(&'a self, key: &'a str, secs: u64) -> bool {
            let mut map = self.0.lock().unwrap();
            if map.contains_key(key) {
                return false;
            }
            map.insert(key.to_owned(), ("1".into(), secs));
            true
        }
        async fn incr_ex<'a>(&'a self, key: &'a str, secs: u64) -> Option<i64> {
            let mut map = self.0.lock().unwrap();
            let n = map.get(key).and_then(|(v, _)| v.parse::<i64>().ok()).unwrap_or(0) + 1;
            map.insert(key.to_owned(), (n.to_string(), secs));
            Some(n)
        }
    }

    fn many(prefix: &str, n: usize) -> String {
        (0..n).map(|i| format!("{prefix}.{}.{}\n", i / 250, i % 250 + 1)).collect()
    }

    fn fixtures() -> Fixtures {
        let f = Fixtures::default();
        let mut tor = many("185.220", 120);
        tor.push_str("172.224.226.9\n");
        f.put(List::Tor, Ok(tor.into_bytes()));
        let relay: String = (0..1100).map(|i| format!("172.{}.{}.0/24,US,US-CA,Los Angeles,\n", 200 + i / 250, i % 250)).collect();
        f.put(List::Relay, Ok(format!("2a02:26f7:b3c0:4000::/64,GB,GB-EN,London,\n172.224.226.0/24,US,US-NY,New York,\n{relay}").into_bytes()));
        f.put(List::Vpn, Ok(format!("# x4b vpn\n{}", (0..150).map(|i| format!("45.{}.0.0/16\n", i)).collect::<String>()).into_bytes()));
        f.put(List::Dc, Ok((0..150).map(|i| format!("104.{}.0.0/16\n", i)).collect::<String>().into_bytes()));
        f.put(List::Asn, Ok(asn_gz()));
        f
    }

    fn asn_gz() -> Vec<u8> {
        let mut tsv = String::new();
        for i in 0..1200u32 {
            tsv.push_str(&format!("5.{}.{}.0\t5.{}.{}.255\t24940\tDE\tHETZNER-AS\n", i / 250, i % 250, i / 250, i % 250));
        }
        tsv.push_str("8.8.8.0\t8.8.8.255\t15169\tUS\tGOOGLE\n");
        tsv.push_str("2a01:4f8::\t2a01:4f8:ffff:ffff:ffff:ffff:ffff:ffff\t24940\tDE\tHETZNER-AS\n");
        let mut gz = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::fast());
        gz.write_all(tsv.as_bytes()).unwrap();
        gz.finish().unwrap()
    }

    async fn loaded(ask: Mock) -> Arc<Detector<Fixtures, Mock>> {
        let d = Arc::new(Detector::new(fixtures(), ask, FREE_CAP));
        for list in List::ALL {
            d.refresh(list).await.unwrap();
        }
        d
    }

    async fn verdict_of(d: &Arc<Detector<Fixtures, Mock>>, store: &Mem, user: Option<Uuid>, ip: &str) -> Verdict {
        let (verdict, pending) = d.decide(store, Some(&KEY), user, ip).await;
        if let Some(pending) = pending {
            pending.await.unwrap();
        }
        verdict
    }

    fn net(ip: &str) -> String {
        crate::net_hash::net_hash_with(&KEY, ip).unwrap()
    }

    #[test]
    fn ranges_merge_and_find_by_binary_search() {
        let r = Ranges::of(vec![(10, 20), (15, 30), (31, 40), (50, 60), (1, 2)]);
        assert_eq!(r.0, vec![(1, 2), (10, 40), (50, 60)]);
        for (at, hit) in [(0, false), (1, true), (2, true), (3, false), (10, true), (40, true), (41, false), (55, true), (61, false), (u128::MAX, false)] {
            assert_eq!(r.contains(at), hit, "{at}");
        }
        assert!(!Ranges::default().contains(5));
    }

    #[test]
    fn ipv4_and_ipv6_live_apart_and_a_mapped_ipv6_is_its_ipv4() {
        let v4 = cidr("10.0.0.0/8").unwrap();
        assert_eq!(cidr("::ffff:10.0.0.0/104"), Some(v4));
        assert_eq!(key_of("::ffff:10.1.2.3".parse().unwrap()), key_of("10.1.2.3".parse().unwrap()));
        let v6 = Ranges::of(vec![cidr("2000::/3").unwrap()]);
        let v4 = Ranges::of(vec![cidr("0.0.0.0/0").unwrap()]);
        assert!(!v6.contains(key_of("10.1.2.3".parse().unwrap())), "an ipv4 is never in an ipv6 range");
        assert!(!v4.contains(key_of("2001:db8::1".parse().unwrap())), "an ipv6 is never in an ipv4 range");
        assert!(v4.contains(key_of("::ffff:8.8.8.8".parse().unwrap())));
        assert_eq!(cidr("1.2.3.4"), cidr("1.2.3.4/32"));
        assert_eq!(cidr("0.0.0.0/0").map(|(lo, hi)| hi - lo), Some(u32::MAX as u128));
        assert_eq!(cidr("::/0"), Some((0, u128::MAX)));
        assert_eq!(cidr("1.2.3.4/33"), None);
        assert_eq!(cidr("nope"), None);
        assert_eq!(cidr("2001:db8::/129"), None);
    }

    #[test]
    fn each_list_line_parses_its_own_way() {
        assert_eq!(List::Relay.parse("172.224.224.0/27,GB,GB-EN,London,"), cidr("172.224.224.0/27"));
        assert_eq!(List::Tor.parse("185.220.101.1"), cidr("185.220.101.1"));
        assert_eq!(List::Vpn.parse("# comment"), None);
        assert_eq!(List::Dc.parse(""), None);
        assert!(List::Asn.parse("5.9.0.0\t5.9.255.255\t24940\tDE\tHETZNER-AS").is_some());
        assert_eq!(List::Asn.parse("8.8.8.0\t8.8.8.255\t15169\tUS\tGOOGLE"), None, "not a hosting asn");
        assert_eq!(List::Asn.parse("5.9.0.0\t2a01::\t24940\tDE\tX"), None, "mixed families");
        assert_eq!(List::Asn.parse("garbage"), None);
        assert!(!HOSTING_ASNS.contains(&15169));
    }

    #[tokio::test]
    async fn a_tor_exit_is_blocked() {
        let d = loaded(Mock::saying(Some(false))).await;
        let store = Mem::default();
        assert_eq!(verdict_of(&d, &store, None, "185.220.0.7").await, Verdict::Block { provider: "tor" });
        assert_eq!(verdict_of(&d, &store, None, "45.3.9.9").await, Verdict::Block { provider: "x4b-vpn" });
        assert_eq!(verdict_of(&d, &store, None, "104.20.1.1").await, Verdict::Block { provider: "x4b-dc" });
        assert_eq!(verdict_of(&d, &store, None, "5.1.3.200").await, Verdict::Block { provider: "asn" });
        assert_eq!(verdict_of(&d, &store, None, "2a01:4f8:1:2::3").await, Verdict::Block { provider: "asn" });
        assert_eq!(d.ask.calls.load(Ordering::SeqCst), 0, "a list hit never asks the provider");
    }

    #[tokio::test]
    async fn private_relay_is_allowed_even_when_a_block_list_has_it() {
        let d = loaded(Mock::saying(Some(true))).await;
        let store = Mem::default();
        assert_eq!(verdict_of(&d, &store, None, "172.224.226.9").await, Verdict::Allow);
        assert_eq!(verdict_of(&d, &store, None, "2a02:26f7:b3c0:4000::12").await, Verdict::Allow);
        assert_eq!(d.ask.calls.load(Ordering::SeqCst), 0);
    }

    #[tokio::test]
    async fn a_whitelisted_ip_cidr_or_account_is_allowed() {
        let d = loaded(Mock::saying(Some(true))).await;
        let store = Mem::default();
        let friend = Uuid::from_u128(42);
        d.set_allow(Allow::of(vec![(Some("185.220.0.7/32".into()), None), (Some("45.3.0.0/16".into()), None), (None, Some(friend))]));
        assert_eq!(verdict_of(&d, &store, None, "185.220.0.7").await, Verdict::Allow, "one ip");
        assert_eq!(verdict_of(&d, &store, None, "185.220.0.8").await, Verdict::Block { provider: "tor" }, "its neighbour is not");
        assert_eq!(verdict_of(&d, &store, None, "45.3.200.1").await, Verdict::Allow, "inside the cidr");
        assert_eq!(verdict_of(&d, &store, Some(friend), "104.20.1.1").await, Verdict::Allow, "the account");
        assert_eq!(verdict_of(&d, &store, Some(Uuid::from_u128(43)), "104.20.1.1").await, Verdict::Block { provider: "x4b-dc" });
        store.put(&verdict_key(&net("203.0.114.9")), "1");
        d.set_allow(Allow::of(vec![(None, Some(friend))]));
        assert_eq!(verdict_of(&d, &store, Some(friend), "203.0.114.9").await, Verdict::Allow, "skips the cached verdict too");
    }

    #[tokio::test]
    async fn a_failed_or_short_download_keeps_the_last_list() {
        let d = loaded(Mock::saying(None)).await;
        let store = Mem::default();
        d.fetch.put(List::Tor, Err("timed out".into()));
        assert!(d.refresh(List::Tor).await.is_err());
        assert_eq!(verdict_of(&d, &store, None, "185.220.0.7").await, Verdict::Block { provider: "tor" });
        d.fetch.put(List::Tor, Ok(Vec::new()));
        assert!(d.refresh(List::Tor).await.is_err(), "empty");
        d.fetch.put(List::Tor, Ok(b"185.220.0.1\n185.220.0.2\n".to_vec()));
        assert!(d.refresh(List::Tor).await.is_err(), "looks cut short");
        let mut cut = asn_gz();
        cut.truncate(cut.len() / 2);
        d.fetch.put(List::Asn, Ok(cut));
        assert!(d.refresh(List::Asn).await.is_err(), "a broken gzip");
        assert_eq!(verdict_of(&d, &store, None, "185.220.0.7").await, Verdict::Block { provider: "tor" });
        assert_eq!(verdict_of(&d, &store, None, "5.1.3.200").await, Verdict::Block { provider: "asn" });
    }

    #[tokio::test(start_paused = true)]
    async fn a_list_that_failed_is_fetched_again_in_minutes_not_hours() {
        let d = Arc::new(Detector::new(Fixtures::default(), Mock::saying(None), 10));
        let store = Mem::default();
        let kept = tokio::spawn(keep_lists(d.clone()));
        tokio::time::sleep(Duration::from_secs(60)).await;
        d.fetch.put(List::Tor, Ok((0..120).map(|i| format!("185.220.0.{i}\n")).collect::<String>().into_bytes()));
        assert_eq!(verdict_of(&d, &store, None, "185.220.0.7").await, Verdict::Allow);
        tokio::time::sleep(LISTS_AGAIN).await;
        assert_eq!(verdict_of(&d, &store, None, "185.220.0.7").await, Verdict::Block { provider: "tor" });
        d.fetch.put(List::Vpn, Ok((0..120).map(|i| format!("45.3.{i}.0/24\n")).collect::<String>().into_bytes()));
        tokio::time::sleep(LISTS_EVERY).await;
        assert_eq!(verdict_of(&d, &store, None, "45.3.7.1").await, Verdict::Block { provider: "x4b-vpn" });
        kept.abort();
    }

    #[tokio::test]
    async fn a_miss_is_allowed_now_and_the_answer_is_cached_for_a_day() {
        let d = loaded(Mock::saying(Some(true))).await;
        let store = Mem::default();
        let ip = "198.51.200.9";
        assert_eq!(verdict_of(&d, &store, None, ip).await, Verdict::Allow);
        assert_eq!(store.value(&verdict_key(&net(ip))).as_deref(), Some("1"));
        assert_eq!(store.ttl(&verdict_key(&net(ip))), Some(VERDICT_SECS));
        assert_eq!(store.ttl(&pending_key(&net(ip))), Some(PENDING_SECS));
        assert_eq!(verdict_of(&d, &store, None, ip).await, Verdict::Block { provider: "proxycheck" });
        assert_eq!(d.ask.calls.load(Ordering::SeqCst), 1);
        let clean = loaded(Mock::saying(Some(false))).await;
        let ok = "198.51.201.9";
        assert_eq!(verdict_of(&clean, &store, None, ok).await, Verdict::Allow);
        assert_eq!(store.value(&verdict_key(&net(ok))).as_deref(), Some("0"));
        assert_eq!(verdict_of(&clean, &store, None, ok).await, Verdict::Allow);
        assert_eq!(clean.ask.calls.load(Ordering::SeqCst), 1);
    }

    #[tokio::test(start_paused = true)]
    async fn a_timeout_or_a_bad_answer_is_allowed_and_nothing_is_cached() {
        let late = Mock { says: Some(true), late: true, calls: Arc::default() };
        let d = loaded(late).await;
        let store = Mem::default();
        let ip = "198.51.202.9";
        assert_eq!(verdict_of(&d, &store, None, ip).await, Verdict::Allow);
        assert_eq!(store.value(&verdict_key(&net(ip))), None);
        assert_eq!(d.ask.calls.load(Ordering::SeqCst), 1);
        let broken = loaded(Mock::saying(None)).await;
        let other = "198.51.203.9";
        assert_eq!(verdict_of(&broken, &store, None, other).await, Verdict::Allow);
        assert_eq!(store.value(&verdict_key(&net(other))), None);
    }

    #[tokio::test]
    async fn a_cached_one_is_blocked_without_asking() {
        let d = loaded(Mock::saying(Some(false))).await;
        let store = Mem::default();
        let ip = "198.51.204.9";
        store.put(&verdict_key(&net(ip)), "1");
        assert_eq!(verdict_of(&d, &store, None, ip).await, Verdict::Block { provider: "proxycheck" });
        assert_eq!(d.ask.calls.load(Ordering::SeqCst), 0);
    }

    #[tokio::test]
    async fn the_daily_cap_stops_the_asks() {
        let d = loaded(Mock::saying(Some(true))).await;
        let store = Mem::default();
        store.put(&day_key(), &(FREE_CAP - 1).to_string());
        assert_eq!(verdict_of(&d, &store, None, "198.51.205.1").await, Verdict::Allow);
        assert_eq!(d.ask.calls.load(Ordering::SeqCst), 1, "the 95th ask goes out");
        assert_eq!(verdict_of(&d, &store, None, "198.51.205.2").await, Verdict::Allow);
        assert_eq!(verdict_of(&d, &store, None, "198.51.205.3").await, Verdict::Allow);
        assert_eq!(d.ask.calls.load(Ordering::SeqCst), 1, "no more today");
        assert_eq!(store.value(&verdict_key(&net("198.51.205.2"))), None);
        assert!(day_key().starts_with("vpn:pc:20"));
        assert_eq!((FREE_CAP, KEYED_CAP), (95, 950));
    }

    #[tokio::test]
    async fn one_ask_per_net_at_a_time() {
        let d = loaded(Mock::saying(Some(true))).await;
        let store = Mem::default();
        let ip = "198.51.206.9";
        store.put(&pending_key(&net(ip)), "1");
        assert_eq!(verdict_of(&d, &store, None, ip).await, Verdict::Allow);
        assert_eq!(d.ask.calls.load(Ordering::SeqCst), 0);
    }

    #[tokio::test]
    async fn no_ip_a_private_ip_or_no_key_is_allowed_without_asking() {
        let d = loaded(Mock::saying(Some(true))).await;
        let store = Mem::default();
        for ip in ["?", "", "not an ip", "10.0.0.8", "127.0.0.1", "192.168.1.4", "::1", "fd00::1"] {
            assert_eq!(verdict_of(&d, &store, None, ip).await, Verdict::Allow, "{ip}");
        }
        let (verdict, pending) = d.decide(&store, None, None, "198.51.207.9").await;
        assert_eq!((verdict, pending.is_none()), (Verdict::Allow, true));
        assert_eq!(d.ask.calls.load(Ordering::SeqCst), 0);
    }

    #[test]
    fn proxycheck_answers_are_read_leniently() {
        let ip = "198.51.100.7";
        let hit = json!({ "status": "ok", ip: { "network": { "type": "Residential" }, "detections": { "proxy": false, "vpn": true, "tor": false, "hosting": false } } });
        assert_eq!(proxycheck_says(&hit, ip), Some(true));
        let hosting = json!({ "status": "ok", ip: { "network": { "type": "Hosting" }, "detections": { "proxy": false } } });
        assert_eq!(proxycheck_says(&hosting, ip), Some(true));
        let clean = json!({ "status": "ok", ip: { "network": { "type": "Residential" }, "detections": { "proxy": false, "vpn": false, "tor": false, "hosting": false, "anonymous": true } } });
        assert_eq!(proxycheck_says(&clean, ip), Some(false));
        let keyed_otherwise = json!({ "status": "warning", "message": "x", "::ffff:198.51.100.7": { "detections": { "tor": true } } });
        assert_eq!(proxycheck_says(&keyed_otherwise, ip), Some(true));
        assert_eq!(proxycheck_says(&json!({ "status": "denied", "message": "limit" }), ip), None);
        assert_eq!(proxycheck_says(&json!({ "status": "error" }), ip), None);
        assert_eq!(proxycheck_says(&json!({ "status": "ok" }), ip), None);
        assert_eq!(proxycheck_says(&json!("nope"), ip), None);
        assert_eq!(proxycheck_says(&json!({ ip: { "detections": "x" } }), ip), Some(false));
    }

    #[test]
    fn the_refusal_is_a_403_with_the_vpn_code() {
        let e = refusal();
        assert_eq!((e.status(), e.message()), (StatusCode::FORBIDDEN, WORDS));
    }

    #[tokio::test]
    async fn the_refusal_body_carries_the_code() {
        use axum::response::IntoResponse;
        let body = axum::body::to_bytes(refusal().into_response().into_body(), 4096).await.unwrap();
        let said: Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(said, json!({ "error": WORDS, "code": "vpn" }));
    }

    #[test]
    fn the_upload_kind_is_dm_group_or_nothing() {
        assert_eq!(upload_kind(Some("kind=dm")), Some("dm"));
        assert_eq!(upload_kind(Some("peaks=0.1,0.2&kind=group")), Some("group"));
        assert_eq!(upload_kind(Some("kind=public")), None);
        assert_eq!(upload_kind(Some("kind=DM")), None);
        assert_eq!(upload_kind(Some("kind=other")), None);
        assert_eq!(upload_kind(Some("")), None);
        assert_eq!(upload_kind(None), None);
    }

    #[tokio::test]
    async fn an_upload_for_a_dm_skips_the_check_and_every_other_kind_is_checked() {
        for (query, checked) in [(Some("kind=dm"), false), (Some("kind=group"), true), (None, true), (Some("kind=bogus"), true)] {
            let calls = AtomicUsize::new(0);
            let kind = upload_kind(query);
            let answer = upload_gate(kind, || async {
                calls.fetch_add(1, Ordering::SeqCst);
                Verdict::Block { provider: "tor" }
            })
            .await;
            assert_eq!(calls.load(Ordering::SeqCst), usize::from(checked), "{query:?}");
            assert_eq!(answer.is_err(), checked, "{query:?}");
            if let Err(e) = answer {
                assert_eq!((e.status(), e.message()), (StatusCode::FORBIDDEN, WORDS));
            }
        }
        let calls = AtomicUsize::new(0);
        let allowed = upload_gate(Some("group"), || async {
            calls.fetch_add(1, Ordering::SeqCst);
            Verdict::Allow
        })
        .await;
        assert!(allowed.is_ok());
        assert_eq!(calls.load(Ordering::SeqCst), 1);
    }

    fn sources() -> Vec<(String, String)> {
        let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
        let mut out = Vec::new();
        for entry in std::fs::read_dir(dir).unwrap() {
            let path = entry.unwrap().path();
            if path.extension().is_some_and(|e| e == "rs") && path.file_name().is_some_and(|n| n != "vpn.rs") {
                let text = std::fs::read_to_string(&path).unwrap();
                let shipped = text.split("\n#[cfg(test)]\nmod tests").next().unwrap_or_default().to_owned();
                out.push((path.file_name().unwrap().to_string_lossy().into_owned(), shipped));
            }
        }
        out
    }

    fn fn_of(text: &str, at: usize) -> &str {
        let head = &text[..at];
        let start = head.rfind(" fn ").into_iter().chain(head.rfind("\nfn ")).max().unwrap() + 4;
        let name = &text[start..];
        &name[..name.find(['(', '<']).unwrap()]
    }

    #[test]
    fn only_the_posting_handlers_run_the_check() {
        let allowed: HashSet<(&str, &str)> = [
            ("chat.rs", "handle"),
            ("chat.rs", "handle_server"),
            ("rt.rs", "say"),
            ("shield_groups.rs", "send_sealed"),
            ("chat_images.rs", "upload"),
            ("chat_videos.rs", "upload"),
            ("chat_audio.rs", "upload"),
            ("boards.rs", "gate_out"),
        ]
        .into_iter()
        .collect();
        let mut found = HashSet::new();
        for (file, text) in sources() {
            for needle in ["vpn::check(", "vpn::verdict(", "vpn::gate(", "vpn::upload(", ".check(&self.s, ", ".check(&s, "] {
                for (at, _) in text.match_indices(needle) {
                    if needle.starts_with(".check(") && !text[..at].ends_with("vpn") {
                        continue;
                    }
                    found.insert((file.clone(), fn_of(&text, at).to_owned()));
                }
            }
        }
        let found: HashSet<(&str, &str)> = found.iter().map(|(f, n)| (f.as_str(), n.as_str())).collect();
        let stray: Vec<_> = found.difference(&allowed).collect();
        assert!(stray.is_empty(), "the vpn check runs outside the posting handlers: {stray:?}");
        for (file, name) in &allowed {
            assert!(found.contains(&(*file, *name)), "{file} {name} lost its vpn gate");
        }
        for (file, text) in sources() {
            if ["dms.rs", "auth.rs", "oauth.rs", "groups.rs", "history.rs", "home.rs", "events.rs"].contains(&file.as_str()) {
                assert!(!text.contains("vpn::"), "{file} must stay open on a vpn");
            }
        }
    }

    #[test]
    fn upload_routes_are_posts_and_gets_stay_open() {
        for (file, text) in sources() {
            if !["chat_images.rs", "chat_videos.rs", "chat_audio.rs"].contains(&file.as_str()) {
                continue;
            }
            assert!(text.contains("post(upload)"), "{file}");
            assert!(text.contains("get(show)"), "{file}");
            let show = &text[text.find("async fn show").unwrap()..];
            let show = &show[..show.find("\n}\n").unwrap()];
            assert!(!show.contains("vpn"), "{file}: show never checks");
            let upload = &text[text.find("async fn upload").unwrap()..];
            let upload = &upload[..upload.find("\n}\n").unwrap()];
            let gate = upload.find("vpn::upload(").expect("gated");
            let body = upload.find("Arriving(req)").expect("the body is read after the gate");
            assert!(gate < body, "{file}: the gate runs before the body is read");
        }
    }

    #[tokio::test]
    #[ignore]
    async fn the_allow_list_loads_live_rows_only() {
        let pool = crate::auth::tests::test_db().await;
        let run = std::process::id();
        let user = crate::auth::tests::row(&pool, &format!("vpnallow{run}"), Some("h")).await;
        let a: i64 = sqlx::query_scalar("INSERT INTO ip_allow (cidr, added_by) VALUES ('198.18.40.0/24', 'test') RETURNING id").fetch_one(&pool).await.unwrap();
        let b: i64 = sqlx::query_scalar("INSERT INTO ip_allow (user_id, added_by) VALUES ($1, 'test') RETURNING id").bind(user).fetch_one(&pool).await.unwrap();
        let c: i64 = sqlx::query_scalar("INSERT INTO ip_allow (cidr, added_by, revoked_at) VALUES ('198.18.41.7/32', 'test', now()) RETURNING id").fetch_one(&pool).await.unwrap();
        let allow = load_allow(&pool).await.unwrap();
        assert!(allow.lets(None, key_of("198.18.40.77".parse().unwrap())));
        assert!(allow.lets(Some(user), key_of("1.1.1.1".parse().unwrap())));
        assert!(!allow.lets(None, key_of("198.18.41.7".parse().unwrap())), "revoked");
        sqlx::query("DELETE FROM ip_allow WHERE id IN ($1, $2, $3)").bind(a).bind(b).bind(c).execute(&pool).await.unwrap();
    }
}
