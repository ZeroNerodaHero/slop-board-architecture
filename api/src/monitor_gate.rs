use std::collections::HashMap;
use std::net::SocketAddr;
use std::path::Path;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use axum::extract::{ConnectInfo, Request, State};
use axum::http::{header, HeaderMap, HeaderValue, Method, StatusCode};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use axum::Json;
use rand::RngCore;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

use crate::stats_sessions::{self, Clock, SessionFile};

pub(crate) const COOKIE: &str = "stats_session";
pub(crate) const SESSION_TTL: Duration = stats_sessions::TTL;
pub(crate) const FILE: &str = "stats-sessions.json";
pub(crate) const CROSS_SITE: &str = "refused: not from the stats page";
pub(crate) const FAILS_ALLOWED: u32 = 10;
pub(crate) const FAIL_WINDOW: Duration = Duration::from_secs(600);
pub(crate) const RECHECK: Duration = Duration::from_secs(30);
pub(crate) const ASK_TIMEOUT: Duration = Duration::from_secs(5);
pub(crate) const DEFAULT_ACCOUNTS_URL: &str = "http://10.66.7.2:4600";
const MAX_BODY: usize = 4096;
pub(crate) const WRONG: &str = "wrong user or password";
pub(crate) const NO_ACCESS: &str = "no access to this site";
pub(crate) const UNREACHABLE: &str = "accounts are unreachable, try again";
pub(crate) const TOO_MANY: &str = "too many tries, wait a bit";
pub(crate) const SHARED_LOGIN: &str = "the shared login can't change its password";
pub(crate) const SIGN_IN_FIRST: &str = "sign in first";

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum Level {
    View,
    Edit,
}

impl Level {
    pub(crate) fn as_str(self) -> &'static str {
        match self {
            Level::View => "view",
            Level::Edit => "edit",
        }
    }

    fn parse(raw: &str) -> Option<Level> {
        match raw {
            "view" => Some(Level::View),
            "edit" => Some(Level::Edit),
            _ => None,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum Who {
    Env,
    Account { token: String, username: String, level: Level, checked: Option<Instant> },
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Seen {
    pub(crate) username: String,
    pub(crate) level: Level,
    pub(crate) account: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
struct Held {
    until: u64,
    renewed: u64,
    #[serde(flatten)]
    kind: Kind,
    #[serde(skip)]
    checked: Option<Instant>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
enum Kind {
    Env { proof: String },
    Account { username: String, level: Level, nonce: String, sealed: String },
}

impl Kind {
    fn account(token: &str, admin: &str, username: String, level: Level) -> Kind {
        let nonce = crate::github_gate::random_hex();
        let sealed = stats_sessions::seal(token, &nonce, admin);
        Kind::Account { username, level, nonce, sealed }
    }
}

pub(crate) struct Accounts {
    base: String,
    http: reqwest::Client,
}

#[derive(Debug)]
pub(crate) enum Asked {
    Yes(Value),
    No(StatusCode, String, String),
    Down,
}

fn said(v: &Value, key: &str) -> String {
    v.get(key).and_then(Value::as_str).map(|s| s.chars().filter(|c| !c.is_control()).take(80).collect()).unwrap_or_default()
}

impl Accounts {
    pub(crate) fn new(base: &str) -> Accounts {
        let http = reqwest::Client::builder().timeout(ASK_TIMEOUT).redirect(reqwest::redirect::Policy::none()).build().expect("an http client");
        Accounts { base: base.trim_end_matches('/').to_owned(), http }
    }

    pub(crate) fn base(&self) -> &str {
        &self.base
    }

    async fn ask(&self, path: &str, body: Value, ip: Option<&str>) -> Asked {
        let mut req = self.http.post(format!("{}{path}", self.base)).json(&body);
        if let Some(ip) = ip {
            req = req.header("x-forwarded-for", ip);
        }
        let res = match req.send().await {
            Ok(res) => res,
            Err(e) => {
                log::warn!("accounts at {}: {e}", self.base);
                return Asked::Down;
            }
        };
        let status = res.status().as_u16();
        let body: Value = res.json().await.unwrap_or(Value::Null);
        match status {
            200..=299 => Asked::Yes(body),
            400 | 401 | 403 | 429 => Asked::No(StatusCode::from_u16(status).unwrap_or(StatusCode::BAD_REQUEST), said(&body, "error"), said(&body, "need")),
            _ => {
                log::warn!("accounts at {} answered {status} for {path}", self.base);
                Asked::Down
            }
        }
    }
}

#[derive(Debug)]
pub(crate) enum Relayed {
    Answer(StatusCode, Value),
    Down,
}

impl Accounts {
    pub(crate) async fn relay(&self, method: reqwest::Method, path: &str, token: &str, query: &[(&str, String)], body: Option<Value>, ip: &str) -> Relayed {
        let mut req = self.http.request(method, format!("{}{path}", self.base)).bearer_auth(token).header("x-forwarded-for", ip);
        if !query.is_empty() {
            req = req.query(query);
        }
        if let Some(body) = body {
            req = req.json(&body);
        }
        let res = match req.send().await {
            Ok(res) => res,
            Err(e) => {
                log::warn!("accounts at {}: {e}", self.base);
                return Relayed::Down;
            }
        };
        let status = res.status().as_u16();
        let body: Value = res.json().await.unwrap_or(Value::Null);
        match status {
            200..=299 => Relayed::Answer(StatusCode::from_u16(status).unwrap_or(StatusCode::OK), body),
            400 | 401 | 403 | 404 | 409 | 429 => Relayed::Answer(StatusCode::from_u16(status).unwrap_or(StatusCode::BAD_REQUEST), json!({ "error": said(&body, "error") })),
            _ => {
                log::warn!("accounts at {} answered {status} for {path}", self.base);
                Relayed::Down
            }
        }
    }
}

pub(crate) fn accounts_url(raw: Option<String>) -> Option<String> {
    match raw.map(|v| v.trim().to_owned()).filter(|v| !v.is_empty()) {
        None => Some(DEFAULT_ACCOUNTS_URL.to_owned()),
        Some(v) if v.eq_ignore_ascii_case("off") || v.eq_ignore_ascii_case("none") => None,
        Some(v) => Some(v),
    }
}

pub(crate) struct Gate {
    user: String,
    password: String,
    sessions: Mutex<HashMap<[u8; 32], Held>>,
    fails: Mutex<HashMap<String, (Instant, u32)>>,
    accounts: Option<Accounts>,
    pub(crate) recheck: Duration,
    file: Option<SessionFile>,
    clock: Clock,
}

#[derive(Deserialize)]
struct Login {
    user: String,
    password: String,
}

#[derive(Deserialize)]
struct Change {
    old: String,
    new: String,
    confirm: String,
}

fn digest(s: &str) -> [u8; 32] {
    Sha256::digest(s.as_bytes()).into()
}

fn same(a: &str, b: &str) -> bool {
    digest(a).iter().zip(digest(b).iter()).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

fn setting(raw: Option<String>) -> String {
    raw.map(|v| v.trim().to_owned()).filter(|v| !v.is_empty()).unwrap_or_default()
}

fn admin_token(v: &Value) -> Option<String> {
    v.get("token").and_then(Value::as_str).filter(|t| t.len() == 64 && t.bytes().all(|b| b.is_ascii_hexdigit())).map(str::to_owned)
}

fn signed(v: &Value) -> Option<(String, Level)> {
    let username = v.get("username").and_then(Value::as_str).filter(|u| !u.is_empty() && u.len() <= 64)?;
    let level = Level::parse(v.get("level").and_then(Value::as_str)?)?;
    Some((username.to_owned(), level))
}

impl Gate {
    pub(crate) fn new(user: &str, password: &str) -> Gate {
        Gate { user: user.into(), password: password.into(), sessions: Mutex::default(), fails: Mutex::default(), accounts: None, recheck: RECHECK, file: None, clock: Clock::new() }
    }

    pub(crate) fn with_accounts(mut self, base: Option<&str>) -> Gate {
        self.accounts = base.map(Accounts::new);
        self
    }

    pub(crate) fn with_store(mut self, dir: &Path) -> Gate {
        let file = SessionFile::new(dir, FILE);
        let mut sessions: HashMap<[u8; 32], Held> = if self.clock.plausible() { file.load() } else { HashMap::new() };
        let now = self.clock.secs(Instant::now());
        stats_sessions::trim(&mut sessions, |h| h.until > now, |h| h.until);
        log::info!("{} stats sign-in(s) kept from {}", sessions.len(), file.path().display());
        self.sessions = Mutex::new(sessions);
        self.file = Some(file);
        self
    }

    pub(crate) fn from_vars(user: Option<String>, password: Option<String>) -> Gate {
        Gate::new(&setting(user), &setting(password))
    }

    pub(crate) fn from_env() -> Gate {
        let url = accounts_url(std::env::var("ADMIN_ACCOUNTS_URL").ok());
        Gate::from_vars(std::env::var("STATS_USER").ok(), std::env::var("STATS_PASSWORD").ok()).with_accounts(url.as_deref())
    }

    pub(crate) fn user(&self) -> &str {
        &self.user
    }

    pub(crate) fn accounts(&self) -> Option<&Accounts> {
        self.accounts.as_ref()
    }

    pub(crate) fn is_set(&self) -> bool {
        !self.user.is_empty() && !self.password.is_empty()
    }

    pub(crate) fn check(&self, user: &str, password: &str) -> bool {
        self.is_set() & same(user, &self.user) & same(password, &self.password)
    }

    fn held(&self) -> std::sync::MutexGuard<'_, HashMap<[u8; 32], Held>> {
        self.sessions.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn persist(&self) {
        if let Some(file) = &self.file {
            file.save(|| self.held().clone());
        }
    }

    fn proof(&self, token: &str) -> String {
        stats_sessions::hex(&stats_sessions::keyed(token, &[b"stats-env", self.user.as_bytes(), self.password.as_bytes()]))
    }

    fn keep(&self, kind: impl FnOnce(&str) -> Kind, checked: Option<Instant>, now: Instant) -> String {
        let mut raw = [0u8; 32];
        rand::rngs::OsRng.fill_bytes(&mut raw);
        let token = stats_sessions::hex(&raw);
        let at = self.clock.secs(now);
        {
            let mut s = self.held();
            stats_sessions::trim(&mut s, |h| h.until > at, |h| h.until);
            s.insert(digest(&token), Held { until: at + SESSION_TTL.as_secs(), renewed: at, kind: kind(&token), checked });
        }
        self.persist();
        token
    }

    pub(crate) fn open(&self, now: Instant) -> String {
        self.keep(|t| Kind::Env { proof: self.proof(t) }, None, now)
    }

    pub(crate) fn open_account(&self, token: String, username: String, level: Level, now: Instant) -> String {
        self.keep(|t| Kind::account(t, &token, username, level), Some(now), now)
    }

    fn read(&self, token: &str, h: &Held) -> Option<Who> {
        match &h.kind {
            Kind::Env { proof } => (self.is_set() && same(proof, &self.proof(token))).then_some(Who::Env),
            Kind::Account { username, level, nonce, sealed } => {
                self.accounts.as_ref()?;
                let admin = stats_sessions::open(token, nonce, sealed).filter(|a| a.len() == 64 && a.bytes().all(|b| b.is_ascii_hexdigit()))?;
                Some(Who::Account { token: admin, username: username.clone(), level: *level, checked: h.checked })
            }
        }
    }

    pub(crate) fn who(&self, token: &str, now: Instant) -> Option<Who> {
        let key = digest(token);
        let at = self.clock.secs(now);
        let found = {
            let mut s = self.held();
            let h = s.get(&key)?;
            match (h.until > at).then(|| self.read(token, h)).flatten() {
                Some(who) => Some(who),
                None => {
                    s.remove(&key);
                    None
                }
            }
        };
        if found.is_none() {
            self.persist();
        }
        found
    }

    pub(crate) fn valid(&self, token: &str, now: Instant) -> bool {
        self.who(token, now).is_some()
    }

    pub(crate) fn renew(&self, token: &str, now: Instant) -> bool {
        match self.who(token, now) {
            None => return false,
            Some(Who::Account { checked, .. }) if !checked.is_some_and(|c| now.saturating_duration_since(c) < self.recheck) => return false,
            Some(_) => {}
        }
        let at = self.clock.secs(now);
        let renewed = match self.held().get_mut(&digest(token)) {
            Some(h) if at.saturating_sub(h.renewed) >= stats_sessions::RENEW_AFTER.as_secs() => {
                h.renewed = at;
                h.until = at + SESSION_TTL.as_secs();
                true
            }
            _ => false,
        };
        if renewed {
            self.persist();
        }
        renewed
    }

    pub(crate) fn seen(&self, headers: &HeaderMap, now: Instant) -> Option<Seen> {
        match self.who(&token(headers)?, now)? {
            Who::Env => Some(Seen { username: self.user.clone(), level: Level::View, account: false }),
            Who::Account { username, level, .. } => Some(Seen { username, level, account: true }),
        }
    }

    pub(crate) fn account(&self, headers: &HeaderMap, now: Instant) -> Option<(String, String, Level)> {
        match self.who(&token(headers)?, now)? {
            Who::Account { token, username, level, .. } => Some((token, username, level)),
            Who::Env => None,
        }
    }

    pub(crate) fn close(&self, token: &str) -> Option<Who> {
        let gone = self.held().remove(&digest(token))?;
        self.persist();
        self.read(token, &gone)
    }

    fn drop_user(&self, username: &str, keep: &[u8; 32]) -> usize {
        let ended = {
            let mut s = self.held();
            let before = s.len();
            s.retain(|k, h| k == keep || !matches!(&h.kind, Kind::Account { username: u, .. } if u == username));
            before - s.len()
        };
        self.persist();
        ended
    }

    fn reseal(&self, mine: &str, admin: &str, now: Instant) {
        if let Some(h) = self.held().get_mut(&digest(mine)) {
            if let Kind::Account { username, level, .. } = &h.kind {
                h.kind = Kind::account(mine, admin, username.clone(), *level);
                h.checked = Some(now);
            }
        }
        self.persist();
    }

    pub(crate) async fn refresh(&self, headers: &HeaderMap, now: Instant) -> Result<(), Response> {
        let Some(token) = token(headers) else { return Ok(()) };
        let Some(Who::Account { token: admin, checked, .. }) = self.who(&token, now) else { return Ok(()) };
        if checked.is_some_and(|c| now.saturating_duration_since(c) < self.recheck) {
            return Ok(());
        }
        let Some(accounts) = &self.accounts else { return Ok(()) };
        match accounts.ask("/api/shared/session", json!({ "token": admin }), None).await {
            Asked::Yes(v) => {
                let Some((username, level)) = signed(&v) else { return Err(refuse(StatusCode::SERVICE_UNAVAILABLE, UNREACHABLE)) };
                let changed = {
                    let mut s = self.held();
                    match s.get_mut(&digest(&token)) {
                        Some(h) if self.read(&token, h).is_some_and(|w| matches!(w, Who::Account { token: t, .. } if t == admin)) => {
                            h.checked = Some(now);
                            match &mut h.kind {
                                Kind::Account { username: u, level: l, .. } if *u != username || *l != level => {
                                    *u = username;
                                    *l = level;
                                    true
                                }
                                _ => false,
                            }
                        }
                        _ => false,
                    }
                };
                if changed {
                    self.persist();
                }
                Ok(())
            }
            Asked::No(StatusCode::UNAUTHORIZED, ..) => {
                self.close(&token);
                log::info!("a stats account session ended: admin no longer holds it");
                Ok(())
            }
            _ => Err(refuse(StatusCode::SERVICE_UNAVAILABLE, UNREACHABLE)),
        }
    }

    fn blocked(&self, ip: &str, now: Instant) -> Option<u64> {
        let f = self.fails.lock().unwrap_or_else(|e| e.into_inner());
        let (start, n) = f.get(ip)?;
        let left = FAIL_WINDOW.saturating_sub(now.duration_since(*start));
        (*n >= FAILS_ALLOWED && !left.is_zero()).then(|| left.as_secs().max(1))
    }

    fn failed(&self, ip: &str, now: Instant) {
        let mut f = self.fails.lock().unwrap_or_else(|e| e.into_inner());
        if f.len() > 10_000 {
            f.retain(|_, (start, _)| now.duration_since(*start) < FAIL_WINDOW);
        }
        let e = f.entry(ip.to_owned()).or_insert((now, 0));
        if now.duration_since(e.0) >= FAIL_WINDOW {
            *e = (now, 0);
        }
        e.1 += 1;
    }

    fn cleared(&self, ip: &str) {
        self.fails.lock().unwrap_or_else(|e| e.into_inner()).remove(ip);
    }
}

pub(crate) fn token(headers: &HeaderMap) -> Option<String> {
    headers
        .get_all(header::COOKIE)
        .iter()
        .filter_map(|v| v.to_str().ok())
        .flat_map(|v| v.split(';'))
        .find_map(|kv| kv.trim().strip_prefix(COOKIE).and_then(|rest| rest.strip_prefix('=')).map(str::to_owned))
        .filter(|t| !t.is_empty())
}

pub(crate) fn cookie(value: &str, max_age: u64) -> HeaderValue {
    HeaderValue::from_str(&format!("{COOKIE}={value}; Path=/; Max-Age={max_age}; HttpOnly; Secure; SameSite=Lax")).expect("a cookie header")
}

fn loopback(host: &str) -> bool {
    let name = match host.strip_prefix('[') {
        Some(rest) => rest.split(']').next().unwrap_or(""),
        None => host.rsplit_once(':').map_or(host, |(h, _)| h),
    };
    matches!(name, "localhost" | "127.0.0.1" | "::1")
}

pub(crate) fn same_site_origin(origin: &str, host: &str) -> bool {
    let Some((scheme, authority)) = origin.split_once("://") else { return false };
    if host.is_empty() || !authority.eq_ignore_ascii_case(host) {
        return false;
    }
    scheme == "https" || (scheme == "http" && loopback(host))
}

pub(crate) fn cross_site(method: &Method, headers: &HeaderMap, authority: Option<&str>) -> bool {
    if matches!(*method, Method::GET | Method::HEAD | Method::OPTIONS) {
        return false;
    }
    let cookies = headers.get_all(header::COOKIE).iter().any(|v| !v.is_empty());
    if !cookies && headers.contains_key(header::AUTHORIZATION) {
        return false;
    }
    let text = |name| headers.get(name).map(|v| v.to_str().unwrap_or("?"));
    if text("sec-fetch-site").is_some_and(|site| site != "same-origin") {
        return true;
    }
    match text(header::ORIGIN.as_str()) {
        None => false,
        Some(origin) => !same_site_origin(origin, text(header::HOST.as_str()).or(authority).unwrap_or("")),
    }
}

pub(crate) async fn same_origin(req: Request, next: Next) -> Response {
    if cross_site(req.method(), req.headers(), req.uri().authority().map(|a| a.as_str())) {
        log::warn!("stats refused a cross-site {} {} from {}", req.method(), req.uri().path(), client_ip(&req));
        return refuse(StatusCode::FORBIDDEN, CROSS_SITE);
    }
    next.run(req).await
}

pub(crate) fn refuse(code: StatusCode, why: &str) -> Response {
    (code, Json(json!({ "error": why }))).into_response()
}

pub(crate) fn client_ip(req: &Request) -> String {
    crate::ratelimit::forwarded_ip(req.headers())
        .or_else(|| req.extensions().get::<ConnectInfo<SocketAddr>>().map(|c| c.0.ip().to_string()))
        .unwrap_or_else(|| "?".into())
}

fn signed_in(token: &str) -> Response {
    let mut res = StatusCode::NO_CONTENT.into_response();
    res.headers_mut().insert(header::SET_COOKIE, cookie(token, SESSION_TTL.as_secs()));
    res
}

pub(crate) async fn login(State(gate): State<Arc<Gate>>, req: Request) -> Response {
    let ip = client_ip(&req);
    let now = Instant::now();
    if let Some(left) = gate.blocked(&ip, now) {
        let mut res = refuse(StatusCode::TOO_MANY_REQUESTS, &format!("too many wrong passwords. try again in {left}s"));
        res.headers_mut().insert(header::RETRY_AFTER, HeaderValue::from(left));
        return res;
    }
    let Ok(body) = axum::body::to_bytes(req.into_body(), MAX_BODY).await else {
        return refuse(StatusCode::PAYLOAD_TOO_LARGE, "too big");
    };
    let Ok(form) = serde_json::from_slice::<Login>(&body) else {
        return refuse(StatusCode::BAD_REQUEST, "want json { user, password }");
    };
    let shown: String = form.user.chars().take(64).collect();
    if gate.check(&form.user, &form.password) {
        gate.cleared(&ip);
        log::info!("stats sign-in from {ip} with the shared login");
        return signed_in(&gate.open(now));
    }
    let Some(accounts) = &gate.accounts else {
        gate.failed(&ip, now);
        log::warn!("stats sign-in refused from {ip}, user {shown:?}");
        return refuse(StatusCode::UNAUTHORIZED, WRONG);
    };
    match accounts.ask("/api/shared/login", json!({ "username": form.user, "password": form.password }), Some(&ip)).await {
        Asked::Yes(v) => match (admin_token(&v), signed(&v)) {
            (Some(t), Some((username, level))) => {
                gate.cleared(&ip);
                log::info!("stats sign-in from {ip} as {username} ({})", level.as_str());
                signed_in(&gate.open_account(t, username, level, now))
            }
            _ => refuse(StatusCode::SERVICE_UNAVAILABLE, UNREACHABLE),
        },
        Asked::No(StatusCode::UNAUTHORIZED, ..) => {
            gate.failed(&ip, now);
            log::warn!("stats sign-in refused from {ip}, user {shown:?}");
            refuse(StatusCode::UNAUTHORIZED, WRONG)
        }
        Asked::No(StatusCode::FORBIDDEN, ..) => {
            log::warn!("stats sign-in from {ip} as {shown:?}: no access to stats");
            refuse(StatusCode::FORBIDDEN, NO_ACCESS)
        }
        Asked::No(StatusCode::TOO_MANY_REQUESTS, ..) => refuse(StatusCode::TOO_MANY_REQUESTS, TOO_MANY),
        _ => refuse(StatusCode::SERVICE_UNAVAILABLE, UNREACHABLE),
    }
}

pub(crate) async fn logout(State(gate): State<Arc<Gate>>, headers: HeaderMap) -> Response {
    if let Some(Who::Account { token, .. }) = token(&headers).and_then(|t| gate.close(&t)) {
        if let Some(accounts) = &gate.accounts {
            if let Asked::Down = accounts.ask("/api/shared/logout", json!({ "token": token }), None).await {
                log::warn!("could not end the admin side of a stats session; admin ends it on its own");
            }
        }
    }
    let mut res = StatusCode::NO_CONTENT.into_response();
    res.headers_mut().insert(header::SET_COOKIE, cookie("", 0));
    res
}

pub(crate) async fn change_password(State(gate): State<Arc<Gate>>, req: Request) -> Response {
    let ip = client_ip(&req);
    let now = Instant::now();
    let Some(mine) = token(req.headers()) else { return refuse(StatusCode::UNAUTHORIZED, SIGN_IN_FIRST) };
    let (admin, username) = match gate.who(&mine, now) {
        None => return refuse(StatusCode::UNAUTHORIZED, SIGN_IN_FIRST),
        Some(Who::Env) => return refuse(StatusCode::FORBIDDEN, SHARED_LOGIN),
        Some(Who::Account { token, username, .. }) => (token, username),
    };
    let Some(accounts) = &gate.accounts else { return refuse(StatusCode::SERVICE_UNAVAILABLE, UNREACHABLE) };
    let Ok(body) = axum::body::to_bytes(req.into_body(), MAX_BODY).await else {
        return refuse(StatusCode::PAYLOAD_TOO_LARGE, "too big");
    };
    let Ok(change) = serde_json::from_slice::<Change>(&body) else {
        return refuse(StatusCode::BAD_REQUEST, "want json { old, new, confirm }");
    };
    let ask = json!({ "token": admin, "old": change.old, "new": change.new, "confirm": change.confirm });
    match accounts.ask("/api/shared/password", ask, Some(&ip)).await {
        Asked::Yes(v) => {
            let Some(fresh) = admin_token(&v) else { return refuse(StatusCode::SERVICE_UNAVAILABLE, UNREACHABLE) };
            let key = digest(&mine);
            gate.reseal(&mine, &fresh, now);
            let ended = gate.drop_user(&username, &key);
            log::info!("{username} changed their password from stats; {ended} other stats session(s) ended");
            StatusCode::NO_CONTENT.into_response()
        }
        Asked::No(StatusCode::UNAUTHORIZED, why, need) if need != "old" => {
            log::info!("{username}: admin no longer holds this stats session ({why})");
            gate.close(&mine);
            refuse(StatusCode::UNAUTHORIZED, SIGN_IN_FIRST)
        }
        Asked::No(code, why, _) if !why.is_empty() => refuse(code, &why),
        Asked::No(StatusCode::TOO_MANY_REQUESTS, ..) => refuse(StatusCode::TOO_MANY_REQUESTS, TOO_MANY),
        _ => refuse(StatusCode::SERVICE_UNAVAILABLE, UNREACHABLE),
    }
}

#[cfg(test)]
impl Gate {
    pub(crate) fn age(&self, token: &str, by: Duration) {
        if let Some(h) = self.held().get_mut(&digest(token)) {
            h.renewed -= by.as_secs();
            h.until -= by.as_secs();
        }
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use axum::routing::post;
    use axum::Router;
    use std::sync::atomic::{AtomicUsize, Ordering};

    #[test]
    fn the_password_is_checked_whole() {
        let g = Gate::new("billy", "hunter2");
        assert!(g.check("billy", "hunter2"));
        assert!(!g.check("billy", "hunter"));
        assert!(!g.check("bill", "hunter2"));
        assert!(!g.check("", ""));
        assert!(g.is_set());
    }

    #[test]
    fn an_unset_or_empty_login_lets_no_one_in() {
        let user = format!("pl-user-{:x}", rand::random::<u64>());
        let password = format!("pl-pass-{:x}", rand::random::<u64>());
        for (u, p) in [(None, None), (Some(user.clone()), None), (None, Some(password.clone())), (Some(String::new()), Some(String::new())), (Some(" ".into()), Some(password.clone())), (Some(user.clone()), Some("  ".into()))] {
            let g = Gate::from_vars(u.clone(), p.clone());
            assert!(!g.is_set(), "{u:?} {p:?}");
            assert!(!g.check(u.as_deref().unwrap_or(""), p.as_deref().unwrap_or("")));
            assert!(!g.check("", ""));
            assert!(!g.check(&user, &password));
        }
        let g = Gate::from_vars(Some(user.clone()), Some(password.clone()));
        assert!(g.is_set() && g.check(&user, &password));
    }

    #[test]
    fn a_session_lasts_thirty_days_and_ends_on_sign_out() {
        let g = Gate::new("u", "p");
        let t0 = Instant::now();
        let a = g.open(t0);
        let b = g.open(t0);
        assert_eq!(a.len(), 64);
        assert_ne!(a, b);
        assert!(g.valid(&a, t0 + SESSION_TTL - Duration::from_secs(1)));
        assert!(!g.valid(&a, t0 + SESSION_TTL));
        assert!(!g.valid(&a, t0), "an expired session is gone, not just asleep");
        g.close(&b);
        assert!(!g.valid(&b, t0));
        assert!(!g.valid("", t0));
    }

    fn stored(dir: &Path) -> String {
        std::fs::read_to_string(dir.join(FILE)).unwrap_or_default()
    }

    #[test]
    fn a_session_outlives_a_restart_and_the_file_holds_no_token() {
        let dir = crate::stats_sessions::scratch();
        let admin = crate::github_gate::random_hex();
        let g = Gate::new("pl-u", "pl-p").with_accounts(Some("http://127.0.0.1:9")).with_store(&dir);
        let t0 = Instant::now();
        let env = g.open(t0);
        let acct = g.open_account(admin.clone(), "pl-ann".into(), Level::Edit, t0);
        let file = stored(&dir);
        for secret in [&env, &acct, &admin, &"pl-p".to_owned()] {
            assert!(!file.contains(secret.as_str()), "the file holds a secret");
        }
        assert!(file.contains(&crate::stats_sessions::hex(&digest(&env))), "it holds the hash");
        drop(g);
        let again = Gate::new("pl-u", "pl-p").with_accounts(Some("http://127.0.0.1:9")).with_store(&dir);
        let now = Instant::now();
        assert_eq!(again.who(&env, now), Some(Who::Env));
        assert_eq!(again.who(&acct, now), Some(Who::Account { token: admin, username: "pl-ann".into(), level: Level::Edit, checked: None }), "a restart rechecks with admin before trusting the level");
        assert!(!again.valid(&crate::github_gate::random_hex(), now));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn renewal_slides_at_most_once_a_day_and_disuse_ends_it_at_thirty_days() {
        let dir = crate::stats_sessions::scratch();
        let g = Gate::new("pl-u", "pl-p").with_store(&dir);
        let t0 = Instant::now();
        let a = g.open(t0);
        let day = Duration::from_secs(24 * 3600);
        assert!(!g.renew(&a, t0));
        assert!(!g.renew(&a, t0 + day - Duration::from_secs(1)));
        assert!(g.renew(&a, t0 + day));
        assert!(!g.renew(&a, t0 + day + Duration::from_secs(5)), "the 5 s poll gets no new cookie");
        assert!(!g.renew(&a, t0 + day + Duration::from_secs(3600)));
        let reopened = Gate::new("pl-u", "pl-p").with_store(&dir);
        let base = Instant::now();
        assert!(reopened.valid(&a, base + SESSION_TTL - Duration::from_secs(5)), "the renewal was saved");
        let b = g.open(t0);
        assert!(g.valid(&b, t0 + SESSION_TTL - Duration::from_secs(1)));
        assert!(!g.valid(&b, t0 + SESSION_TTL));
        assert!(!stored(&dir).contains(&crate::stats_sessions::hex(&digest(&b))), "an expired one leaves the file");
        assert!(!g.renew(&b, t0 + SESSION_TTL));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn sign_out_removes_the_record_and_a_replayed_cookie_is_refused() {
        let dir = crate::stats_sessions::scratch();
        let g = Gate::new("pl-u", "pl-p").with_store(&dir);
        let t0 = Instant::now();
        let a = g.open(t0);
        assert_eq!(g.close(&a), Some(Who::Env));
        assert!(!g.valid(&a, t0));
        assert!(!stored(&dir).contains(&crate::stats_sessions::hex(&digest(&a))));
        assert!(!Gate::new("pl-u", "pl-p").with_store(&dir).valid(&a, Instant::now()), "not even after a restart");
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_new_stats_password_or_accounts_turned_off_ends_old_sessions() {
        let dir = crate::stats_sessions::scratch();
        let g = Gate::new("pl-u", "pl-p").with_accounts(Some("http://127.0.0.1:9")).with_store(&dir);
        let t0 = Instant::now();
        let env = g.open(t0);
        let acct = g.open_account(crate::github_gate::random_hex(), "pl-ann".into(), Level::View, t0);
        drop(g);
        let now = Instant::now();
        assert!(Gate::new("pl-u", "pl-p").with_accounts(Some("http://127.0.0.1:9")).with_store(&dir).valid(&env, now));
        let changed = Gate::new("pl-u", "pl-p2").with_store(&dir);
        assert!(!changed.valid(&env, now), "a new STATS_PASSWORD ends the shared login's sessions");
        assert!(!changed.valid(&acct, now), "no accounts, no account sessions");
        assert!(!Gate::new("pl-u", "pl-p").with_store(&dir).valid(&env, now), "and they stay ended");
        let other = Gate::new("pl-u2", "pl-p").with_store(&dir);
        let mine = other.open(now);
        assert!(!Gate::new("", "").with_store(&dir).valid(&mine, now), "the login turned off lets no session in");
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_damaged_file_starts_empty_and_is_replaced() {
        let dir = crate::stats_sessions::scratch();
        std::fs::write(dir.join(FILE), b"{\"v\":1,\"sessions\":{\"x\": nope").unwrap();
        let g = Gate::new("pl-u", "pl-p").with_store(&dir);
        let a = g.open(Instant::now());
        assert!(Gate::new("pl-u", "pl-p").with_store(&dir).valid(&a, Instant::now()));
        std::fs::write(dir.join(FILE), b"\x00\x01").unwrap();
        assert!(!Gate::new("pl-u", "pl-p").with_store(&dir).valid(&a, Instant::now()));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn an_account_session_renews_only_right_after_admin_vouched_for_it() {
        let g = Gate::new("", "").with_accounts(Some("http://127.0.0.1:9"));
        let t0 = Instant::now();
        let a = g.open_account(crate::github_gate::random_hex(), "pl-ann".into(), Level::View, t0);
        let day = Duration::from_secs(24 * 3600);
        assert!(!g.renew(&a, t0 + day), "a day since admin was asked");
        g.held().get_mut(&digest(&a)).unwrap().checked = Some(t0 + day);
        assert!(g.renew(&a, t0 + day + Duration::from_secs(1)));
    }

    #[test]
    fn each_sign_in_gets_a_fresh_256_bit_token() {
        let g = Gate::new("pl-u", "pl-p");
        let t0 = Instant::now();
        let tokens: std::collections::HashSet<String> = (0..50).map(|_| g.open(t0)).collect();
        assert_eq!(tokens.len(), 50);
        assert!(tokens.iter().all(|t| t.len() == 64 && t.bytes().all(|b| b.is_ascii_hexdigit())));
    }

    fn with(pairs: &[(&'static str, &'static str)]) -> HeaderMap {
        let mut h = HeaderMap::new();
        for (k, v) in pairs {
            h.append(*k, HeaderValue::from_static(v));
        }
        h
    }

    #[test]
    fn only_the_stats_page_itself_may_change_things() {
        let cookie = ("cookie", "stats_session=abc");
        let host = ("host", "stats.nodentity.xyz");
        assert!(!cross_site(&Method::POST, &with(&[cookie, host, ("origin", "https://stats.nodentity.xyz"), ("sec-fetch-site", "same-origin")]), None));
        assert!(!cross_site(&Method::POST, &with(&[cookie, host]), None), "no browser, no ambient cookie to ride");
        for bad in [
            vec![cookie, host, ("origin", "https://evil.example")],
            vec![cookie, host, ("origin", "https://beta.nodentity.xyz")],
            vec![cookie, host, ("origin", "http://stats.nodentity.xyz")],
            vec![cookie, host, ("origin", "null")],
            vec![cookie, host, ("sec-fetch-site", "same-site")],
            vec![cookie, host, ("sec-fetch-site", "cross-site")],
            vec![cookie, host, ("origin", "https://stats.nodentity.xyz"), ("sec-fetch-site", "cross-site")],
            vec![cookie, host, ("origin", "https://stats.nodentity.xyz.evil.example")],
            vec![cookie, ("origin", "https://stats.nodentity.xyz")],
            vec![host, ("origin", "https://evil.example")],
            vec![cookie, host, ("authorization", "Bearer x"), ("origin", "https://evil.example")],
        ] {
            assert!(cross_site(&Method::POST, &with(&bad), None), "{bad:?}");
        }
        assert!(!cross_site(&Method::POST, &with(&[cookie, ("origin", "https://stats.nodentity.xyz")]), Some("stats.nodentity.xyz")), "http/2 has no host header");
        assert!(!cross_site(&Method::GET, &with(&[cookie, host, ("origin", "https://evil.example")]), None));
        assert!(!cross_site(&Method::POST, &with(&[("authorization", "Bearer x"), ("origin", "https://evil.example"), ("sec-fetch-site", "cross-site")]), None), "the deploy token is not a session");
        assert!(!cross_site(&Method::POST, &with(&[("cookie", "stats_session=abc"), ("host", "127.0.0.1:3002"), ("origin", "http://127.0.0.1:3002")]), None));
        assert!(cross_site(&Method::POST, &with(&[("cookie", "stats_session=abc"), ("host", "10.0.0.5:3002"), ("origin", "http://10.0.0.5:3002")]), None), "plain http only on loopback");
        assert!(cross_site(&Method::DELETE, &with(&[cookie, host, ("origin", "https://evil.example")]), None));
    }

    #[test]
    fn wrong_passwords_lock_one_address_for_a_while() {
        let g = Gate::new("u", "p");
        let t0 = Instant::now();
        for _ in 0..FAILS_ALLOWED {
            assert!(g.blocked("1.2.3.4", t0).is_none());
            g.failed("1.2.3.4", t0);
        }
        assert_eq!(g.blocked("1.2.3.4", t0), Some(FAIL_WINDOW.as_secs()));
        assert!(g.blocked("5.6.7.8", t0).is_none());
        assert!(g.blocked("1.2.3.4", t0 + FAIL_WINDOW).is_none());
        g.cleared("1.2.3.4");
        assert!(g.blocked("1.2.3.4", t0).is_none());
    }

    #[test]
    fn the_cookie_is_read_among_others() {
        let mut h = HeaderMap::new();
        h.insert(header::COOKIE, HeaderValue::from_static("a=1; stats_session=abc; b=2"));
        assert_eq!(token(&h).as_deref(), Some("abc"));
        h.insert(header::COOKIE, HeaderValue::from_static("stats_sessionx=abc; stats_session="));
        assert_eq!(token(&h), None);
    }

    #[test]
    fn the_cookie_lasts_thirty_days_and_belongs_to_the_stats_host_only() {
        let c = cookie("abc", SESSION_TTL.as_secs());
        assert_eq!(c.to_str().unwrap(), "stats_session=abc; Path=/; Max-Age=2592000; HttpOnly; Secure; SameSite=Lax");
        assert!(!c.to_str().unwrap().to_lowercase().contains("domain"));
    }

    #[test]
    fn shared_accounts_default_to_admin_over_the_tunnel_and_can_be_turned_off() {
        assert_eq!(accounts_url(None).as_deref(), Some(DEFAULT_ACCOUNTS_URL));
        assert_eq!(accounts_url(Some("  ".into())).as_deref(), Some(DEFAULT_ACCOUNTS_URL), "empty in compose means the default");
        assert_eq!(accounts_url(Some("off".into())), None);
        assert_eq!(accounts_url(Some(" NONE ".into())), None);
        assert_eq!(accounts_url(Some("http://127.0.0.1:9".into())).as_deref(), Some("http://127.0.0.1:9"));
        assert_eq!(Accounts::new("http://127.0.0.1:9/").base(), "http://127.0.0.1:9");
        for w in [WRONG, NO_ACCESS, UNREACHABLE, TOO_MANY, SHARED_LOGIN, SIGN_IN_FIRST] {
            assert_eq!(w, w.to_lowercase());
            assert!(w.split_whitespace().count() <= 8, "{w}");
        }
    }

    #[derive(Clone, Default)]
    pub(crate) struct Admin {
        pub(crate) users: Arc<Mutex<HashMap<String, (String, &'static str)>>>,
        pub(crate) tokens: Arc<Mutex<HashMap<String, String>>>,
        pub(crate) asks: Arc<AtomicUsize>,
        pub(crate) forwarded: Arc<Mutex<Vec<String>>>,
        pub(crate) answer: Arc<Mutex<Option<u16>>>,
        pub(crate) logouts: Arc<AtomicUsize>,
        pub(crate) mods: Arc<Mutex<Vec<Value>>>,
        pub(crate) stats: Arc<Mutex<Option<(String, String)>>>,
        pub(crate) github_ids: Arc<Mutex<Vec<u64>>>,
    }

    impl Admin {
        pub(crate) fn with(users: &[(&str, &str, &'static str)]) -> Admin {
            let a = Admin::default();
            a.users.lock().unwrap().extend(users.iter().map(|(u, p, l)| (u.to_string(), (p.to_string(), *l))));
            a
        }

        pub(crate) fn level(&self, user: &str, level: &'static str) {
            self.users.lock().unwrap().get_mut(user).unwrap().1 = level;
        }

        fn forced(&self) -> Option<Response> {
            self.asks.fetch_add(1, Ordering::SeqCst);
            self.answer.lock().unwrap().map(|code| (StatusCode::from_u16(code).unwrap(), Json(json!({ "error": "forced", "need": "x" }))).into_response())
        }

        fn holder(&self, token: &str) -> Option<(String, &'static str)> {
            let name = self.tokens.lock().unwrap().get(token).cloned()?;
            let level = self.users.lock().unwrap().get(&name)?.1;
            (level != "none").then_some((name, level))
        }

        async fn by_ticket(&self, ticket: &str, call: &str) -> Result<(String, &'static str), StatusCode> {
            let Some((url, token)) = self.stats.lock().unwrap().clone() else { return Err(StatusCode::UNAUTHORIZED) };
            let res = reqwest::Client::new().post(format!("{url}/github-ticket")).bearer_auth(token).json(&json!({ "ticket": ticket })).send().await.map_err(|_| StatusCode::BAD_GATEWAY)?;
            if !res.status().is_success() {
                return Err(StatusCode::UNAUTHORIZED);
            }
            let v: Value = res.json().await.map_err(|_| StatusCode::BAD_GATEWAY)?;
            if v["call"] != call {
                return Err(StatusCode::UNAUTHORIZED);
            }
            let id = v["id"].as_u64().ok_or(StatusCode::BAD_GATEWAY)?;
            if !self.github_ids.lock().unwrap().contains(&id) {
                return Err(StatusCode::FORBIDDEN);
            }
            Ok((format!("gh:{}", v["login"].as_str().unwrap_or("")), "edit"))
        }

        fn mint(&self, name: &str) -> String {
            let t = crate::github_gate::random_hex();
            self.tokens.lock().unwrap().insert(t.clone(), name.to_owned());
            t
        }
    }

    pub(crate) async fn mock_admin(admin: Admin) -> String {
        let (a, b, c, d, e) = (admin.clone(), admin.clone(), admin.clone(), admin.clone(), admin.clone());
        let app = Router::new()
            .route(
                "/api/shared/login",
                post(move |headers: HeaderMap, Json(v): Json<Value>| {
                    let a = a.clone();
                    async move {
                        if let Some(r) = a.forced() {
                            return r;
                        }
                        a.forwarded.lock().unwrap().push(headers.get("x-forwarded-for").and_then(|v| v.to_str().ok()).unwrap_or("").to_owned());
                        let (u, p) = (v["username"].as_str().unwrap_or(""), v["password"].as_str().unwrap_or(""));
                        let found = a.users.lock().unwrap().get(u).cloned();
                        match found {
                            Some((pw, level)) if pw == p && level != "none" => Json(json!({ "token": a.mint(u), "username": u, "level": level })).into_response(),
                            Some((pw, _)) if pw == p => (StatusCode::FORBIDDEN, Json(json!({ "error": "no access to this site", "need": "login" }))).into_response(),
                            _ => (StatusCode::UNAUTHORIZED, Json(json!({ "error": "wrong username or password", "need": "login" }))).into_response(),
                        }
                    }
                }),
            )
            .route(
                "/api/shared/session",
                post(move |Json(v): Json<Value>| {
                    let b = b.clone();
                    async move {
                        if let Some(r) = b.forced() {
                            return r;
                        }
                        match b.holder(v["token"].as_str().unwrap_or("")) {
                            Some((name, level)) => Json(json!({ "username": name, "level": level })).into_response(),
                            None => (StatusCode::UNAUTHORIZED, Json(json!({ "error": "signed out", "need": "login" }))).into_response(),
                        }
                    }
                }),
            )
            .route(
                "/api/shared/password",
                post(move |Json(v): Json<Value>| {
                    let c = c.clone();
                    async move {
                        if let Some(r) = c.forced() {
                            return r;
                        }
                        let Some((name, _)) = c.holder(v["token"].as_str().unwrap_or("")) else {
                            return (StatusCode::UNAUTHORIZED, Json(json!({ "error": "signed out", "need": "login" }))).into_response();
                        };
                        let right = c.users.lock().unwrap().get(&name).map(|u| u.0.clone()) == v["old"].as_str().map(str::to_owned);
                        if !right {
                            return (StatusCode::UNAUTHORIZED, Json(json!({ "error": "wrong password", "need": "old" }))).into_response();
                        }
                        if v["new"] != v["confirm"] {
                            return (StatusCode::BAD_REQUEST, Json(json!({ "error": "new passwords don't match", "need": "confirm" }))).into_response();
                        }
                        c.users.lock().unwrap().get_mut(&name).unwrap().0 = v["new"].as_str().unwrap().to_owned();
                        c.tokens.lock().unwrap().retain(|_, n| *n != name);
                        Json(json!({ "token": c.mint(&name), "username": name, "level": "view" })).into_response()
                    }
                }),
            )
            .route(
                "/api/shared/logout",
                post(move |Json(v): Json<Value>| {
                    let d = d.clone();
                    async move {
                        d.logouts.fetch_add(1, Ordering::SeqCst);
                        d.tokens.lock().unwrap().remove(v["token"].as_str().unwrap_or(""));
                        StatusCode::NO_CONTENT
                    }
                }),
            )
            .route(
                "/api/shared/mod/{*rest}",
                axum::routing::any(move |method: axum::http::Method, axum::extract::Path(rest): axum::extract::Path<String>, axum::extract::RawQuery(query): axum::extract::RawQuery, headers: HeaderMap, body: axum::body::Bytes| {
                    let e = e.clone();
                    async move {
                        if let Some(r) = e.forced() {
                            return r;
                        }
                        let bearer = headers.get(header::AUTHORIZATION).and_then(|v| v.to_str().ok()).and_then(|v| v.strip_prefix("Bearer ")).unwrap_or("");
                        let held = match bearer.strip_prefix(crate::monitor_mod::TICKET_PREFIX) {
                            Some(ticket) => e.by_ticket(ticket, &crate::monitor_mod::call_of(method.as_str(), &format!("/api/shared/mod/{rest}"), &body)).await,
                            None => e.holder(bearer).ok_or(StatusCode::UNAUTHORIZED),
                        };
                        let (name, level) = match held {
                            Ok(h) => h,
                            Err(code) => return (code, Json(json!({ "error": if code == StatusCode::FORBIDDEN { "no access to this site" } else { "signed out" }, "need": "login" }))).into_response(),
                        };
                        let body: Value = serde_json::from_slice(&body).unwrap_or(Value::Null);
                        let ip = headers.get("x-forwarded-for").and_then(|v| v.to_str().ok()).unwrap_or("").to_owned();
                        e.mods.lock().unwrap().push(json!({ "method": method.as_str(), "path": rest, "query": query, "body": body, "by": name, "ip": ip }));
                        if method == axum::http::Method::POST && level != "edit" {
                            return (StatusCode::FORBIDDEN, Json(json!({ "error": "view only", "need": "edit" }))).into_response();
                        }
                        match (method.as_str(), rest.as_str()) {
                            ("GET", "summary") => Json(json!({ "allow": 1, "ip_bans": 2, "blocks": [], "level": level, "username": name })).into_response(),
                            ("POST", "allow") if body["entry"] == "taken" => (StatusCode::CONFLICT, Json(json!({ "error": "already allowed", "need": "entry", "secret": "x" }))).into_response(),
                            ("POST", "allow") => (StatusCode::CREATED, Json(json!({ "id": 9, "cidr": body["cidr"], "added_by": name }))).into_response(),
                            ("POST", p) if p.ends_with("/lift") && p.starts_with("ip-bans/404") => (StatusCode::NOT_FOUND, Json(json!({ "error": "not found", "need": "id" }))).into_response(),
                            ("POST", _) => Json(json!({ "ok": true })).into_response(),
                            _ => Json(json!({ "rows": [], "query": query })).into_response(),
                        }
                    }
                }),
            );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        format!("http://{addr}")
    }

    fn session_headers(token: &str) -> HeaderMap {
        let mut h = HeaderMap::new();
        h.insert(header::COOKIE, HeaderValue::from_str(&format!("{COOKIE}={token}")).unwrap());
        h
    }

    #[tokio::test]
    async fn a_recheck_ends_a_session_admin_no_longer_holds_and_keeps_it_while_admin_is_down() {
        let admin = Admin::with(&[("pl-ann", "pl-ann-password-1", "view")]);
        let base = mock_admin(admin.clone()).await;
        let gate = Gate::new("", "").with_accounts(Some(&base));
        let t0 = Instant::now();
        let held = admin.mint("pl-ann");
        let mine = gate.open_account(held.clone(), "pl-ann".into(), Level::View, t0);
        let h = session_headers(&mine);
        let asks = admin.asks.load(Ordering::SeqCst);
        assert!(gate.refresh(&h, t0 + Duration::from_secs(29)).await.is_ok());
        assert_eq!(admin.asks.load(Ordering::SeqCst), asks, "no ask inside 30 s");
        admin.level("pl-ann", "edit");
        assert!(gate.refresh(&h, t0 + RECHECK).await.is_ok());
        assert_eq!(gate.seen(&h, t0 + RECHECK).unwrap().level, Level::Edit, "a level change lands on the recheck");
        *admin.answer.lock().unwrap() = Some(502);
        let err = gate.refresh(&h, t0 + RECHECK * 3).await.unwrap_err();
        assert_eq!(err.status(), StatusCode::SERVICE_UNAVAILABLE);
        assert!(gate.valid(&mine, t0 + RECHECK * 3), "admin down: the session is kept");
        *admin.answer.lock().unwrap() = None;
        admin.level("pl-ann", "none");
        assert!(gate.refresh(&h, t0 + RECHECK * 4).await.is_ok());
        assert!(!gate.valid(&mine, t0 + RECHECK * 4), "stats none: admin answers 401 and the session ends");
        let env = gate.open(t0);
        assert!(gate.refresh(&session_headers(&env), t0 + RECHECK * 9).await.is_ok(), "the env login never asks admin");
        let dead = Gate::new("", "").with_accounts(Some("http://127.0.0.1:1"));
        let mine = dead.open_account(held, "pl-ann".into(), Level::View, t0);
        assert_eq!(dead.refresh(&session_headers(&mine), t0 + RECHECK).await.unwrap_err().status(), StatusCode::SERVICE_UNAVAILABLE);
        assert!(dead.valid(&mine, t0 + RECHECK));
    }
}
