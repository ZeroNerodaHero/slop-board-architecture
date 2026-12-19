use std::collections::HashMap;
use std::path::Path;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use axum::extract::{Query, Request, State};
use axum::http::{header, HeaderMap, HeaderValue, StatusCode};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use axum::Json;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use rand::RngCore;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

use crate::monitor_gate::{self, Gate, Level};
use crate::stats_sessions::{self, Clock, SessionFile};

pub(crate) const COOKIE: &str = "__Host-stats_gh";
pub(crate) const PRE_COOKIE: &str = "__Host-stats_pre";
pub(crate) const SESSION_TTL: Duration = stats_sessions::TTL;
pub(crate) const FILE: &str = "stats-github.json";
pub(crate) const STATE_TTL: Duration = Duration::from_secs(600);
pub(crate) const CALLBACK: &str = "https://stats.nodentity.xyz/api/monitor/github/callback";
pub(crate) const FINISH: &str = "/api/monitor/github/finish";
const AUTHORIZE_URL: &str = "https://github.com/login/oauth/authorize";
const TOKEN_URL: &str = "https://github.com/login/oauth/access_token";
const API_URL: &str = "https://api.github.com";
const USER_AGENT: &str = "stats.nodentity.xyz";
const MAX_PARAM: usize = 512;
const MAX_ENTRIES: usize = 1000;
pub(crate) const OFF: &str = "editing is off: github sign-in is not set up";
pub(crate) const NEEDED: &str = "sign in with github to edit";
pub(crate) const NOT_ALLOWED: &str = "that github account can't edit";
pub(crate) const EXPIRED: &str = "sign-in expired, try again";
const MISMATCH: &str = "sign-in was for another session, try again";
const GITHUB_FAILED: &str = "github sign-in failed, try again";
const SIGN_IN_FIRST: &str = "sign in first";

#[derive(Clone, Debug)]
pub(crate) struct Config {
    pub(crate) client_id: String,
    pub(crate) client_secret: String,
    pub(crate) allowed: Vec<u64>,
    pub(crate) callback: String,
    pub(crate) authorize_url: String,
    pub(crate) token_url: String,
    pub(crate) api_url: String,
}

fn filled(v: Option<String>) -> Option<String> {
    v.map(|v| v.trim().to_owned()).filter(|v| !v.is_empty())
}

pub(crate) fn allowlist(raw: &str) -> Vec<u64> {
    raw.split(',').map(str::trim).filter(|s| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit())).filter_map(|s| s.parse().ok()).filter(|n| *n != 0).collect()
}

impl Config {
    pub(crate) fn from_vars(client_id: Option<String>, client_secret: Option<String>, allowed: Option<String>, callback: Option<String>) -> Config {
        Config {
            client_id: filled(client_id).unwrap_or_default(),
            client_secret: filled(client_secret).unwrap_or_default(),
            allowed: allowlist(&filled(allowed).unwrap_or_default()),
            callback: filled(callback).unwrap_or_else(|| CALLBACK.to_owned()),
            authorize_url: AUTHORIZE_URL.to_owned(),
            token_url: TOKEN_URL.to_owned(),
            api_url: API_URL.to_owned(),
        }
    }

    pub(crate) fn from_env() -> Config {
        let var = |k: &str| std::env::var(k).ok();
        Config::from_vars(var("STATS_GITHUB_CLIENT_ID"), var("STATS_GITHUB_CLIENT_SECRET"), var("STATS_GITHUB_ALLOWED_IDS"), var("STATS_GITHUB_CALLBACK_URL"))
    }

    pub(crate) fn ready(&self) -> bool {
        !self.client_id.is_empty() && !self.client_secret.is_empty() && !self.allowed.is_empty()
    }

    pub(crate) fn allows(&self, id: u64) -> bool {
        self.allowed.contains(&id)
    }
}

struct Pending {
    verifier: String,
    session: Option<[u8; 32]>,
    pre: [u8; 32],
    created: Instant,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct Grant {
    pub(crate) id: u64,
    pub(crate) login: String,
    pub(crate) avatar_url: String,
    session: Option<[u8; 32]>,
    until: u64,
    renewed: u64,
}

impl Grant {
    pub(crate) fn standalone(&self) -> bool {
        self.session.is_none()
    }
}

#[allow(dead_code)]
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum Editor {
    GitHub { id: u64, login: String, standalone: bool },
    Account { username: String },
}

#[allow(dead_code)]
impl Editor {
    pub(crate) fn who(&self) -> String {
        match self {
            Editor::GitHub { login, .. } => format!("gh:{login}"),
            Editor::Account { username } => username.clone(),
        }
    }
}

#[derive(Debug)]
pub(crate) enum Finished {
    Denied { id: u64, login: String, bound: bool },
    Signed { token: String, grant: Grant },
}

pub(crate) struct GitHubGate {
    pub(crate) cfg: Config,
    gate: Arc<Gate>,
    pending: Mutex<HashMap<[u8; 32], Pending>>,
    grants: Mutex<HashMap<[u8; 32], Grant>>,
    http: reqwest::Client,
    file: Option<SessionFile>,
    clock: Clock,
}

fn digest(s: &str) -> [u8; 32] {
    Sha256::digest(s.as_bytes()).into()
}

fn same(a: &[u8], b: &[u8]) -> bool {
    a.len() == b.len() && a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

pub(crate) fn random_hex() -> String {
    let mut raw = [0u8; 32];
    rand::rngs::OsRng.fill_bytes(&mut raw);
    raw.iter().map(|b| format!("{b:02x}")).collect()
}

pub(crate) fn verifier() -> String {
    let mut raw = [0u8; 32];
    rand::rngs::OsRng.fill_bytes(&mut raw);
    URL_SAFE_NO_PAD.encode(raw)
}

pub(crate) fn challenge(verifier: &str) -> String {
    URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()))
}

fn good_verifier(v: &str) -> bool {
    (43..=128).contains(&v.len()) && v.bytes().all(|b| b.is_ascii_alphanumeric() || b"-._~".contains(&b))
}

fn is_token(t: &str) -> bool {
    t.len() == 64 && t.bytes().all(|b| b.is_ascii_hexdigit())
}

pub(crate) fn pct(raw: &str) -> String {
    raw.bytes()
        .map(|b| if b.is_ascii_alphanumeric() || b"-._~".contains(&b) { (b as char).to_string() } else { format!("%{b:02X}") })
        .collect()
}

fn html_escape(raw: &str) -> String {
    raw.replace('&', "&amp;").replace('"', "&quot;").replace('<', "&lt;").replace('>', "&gt;").replace('\'', "&#39;")
}

pub(crate) fn cookie(token: Option<&str>) -> HeaderValue {
    let c = match token {
        Some(t) => format!("{COOKIE}={t}; Path=/; Max-Age={}; HttpOnly; Secure; SameSite=Lax", SESSION_TTL.as_secs()),
        None => format!("{COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax"),
    };
    HeaderValue::from_str(&c).expect("a cookie header")
}

pub(crate) fn pre_cookie(token: Option<&str>) -> HeaderValue {
    let c = match token {
        Some(t) => format!("{PRE_COOKIE}={t}; Path=/; Max-Age={}; HttpOnly; Secure; SameSite=Strict", STATE_TTL.as_secs()),
        None => format!("{PRE_COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Strict"),
    };
    HeaderValue::from_str(&c).expect("a cookie header")
}

fn grant_token(headers: &HeaderMap) -> Option<String> {
    read_cookie(headers, COOKIE)
}

fn pre_token(headers: &HeaderMap) -> Option<String> {
    read_cookie(headers, PRE_COOKIE)
}

fn read_cookie(headers: &HeaderMap, name: &str) -> Option<String> {
    let prefix = format!("{name}=");
    headers
        .get_all(header::COOKIE)
        .iter()
        .filter_map(|v| v.to_str().ok())
        .flat_map(|line| line.split(';'))
        .filter_map(|kv| kv.trim().strip_prefix(prefix.as_str()))
        .find(|t| is_token(t))
        .map(str::to_owned)
}

fn refuse(code: StatusCode, why: &str) -> Response {
    (code, Json(json!({ "error": why }))).into_response()
}

type Refused = (StatusCode, &'static str);

fn answer((code, why): Refused) -> Response {
    refuse(code, why)
}

fn failed(what: &str, e: impl std::fmt::Display) -> Refused {
    log::warn!("stats github sign-in: {what}: {e}");
    (StatusCode::BAD_GATEWAY, GITHUB_FAILED)
}

fn trim_to<K: Copy + Eq + std::hash::Hash, V>(map: &mut HashMap<K, V>, alive: impl Fn(&V) -> bool, age: impl Fn(&V) -> Instant) {
    map.retain(|_, v| alive(v));
    while map.len() >= MAX_ENTRIES {
        let Some(oldest) = map.iter().min_by_key(|(_, v)| age(v)).map(|(k, _)| *k) else { break };
        map.remove(&oldest);
    }
}

#[derive(Deserialize)]
struct TokenAnswer {
    access_token: Option<String>,
    error: Option<String>,
}

#[derive(Deserialize)]
struct UserAnswer {
    id: u64,
    login: String,
    #[serde(default)]
    avatar_url: Option<String>,
}

impl GitHubGate {
    pub(crate) fn new(cfg: Config, gate: Arc<Gate>) -> GitHubGate {
        let http = reqwest::Client::builder().timeout(Duration::from_secs(10)).redirect(reqwest::redirect::Policy::none()).build().expect("an http client");
        GitHubGate { cfg, gate, pending: Mutex::default(), grants: Mutex::default(), http, file: None, clock: Clock::new() }
    }

    pub(crate) fn with_store(mut self, dir: &Path) -> GitHubGate {
        let file = SessionFile::new(dir, FILE);
        let mut grants: HashMap<[u8; 32], Grant> = if self.clock.plausible() { file.load() } else { HashMap::new() };
        let now = self.clock.secs(Instant::now());
        stats_sessions::trim(&mut grants, |g| g.until > now, |g| g.until);
        log::info!("{} stats github sign-in(s) kept from {}", grants.len(), file.path().display());
        self.grants = Mutex::new(grants);
        self.file = Some(file);
        self
    }

    fn held(&self) -> std::sync::MutexGuard<'_, HashMap<[u8; 32], Grant>> {
        self.grants.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn persist(&self) {
        if let Some(file) = &self.file {
            file.save(|| self.held().clone());
        }
    }

    pub(crate) fn renew(&self, headers: &HeaderMap, now: Instant) -> Option<String> {
        let token = grant_token(headers)?;
        self.grant(headers, now).filter(|g| self.cfg.ready() && self.cfg.allows(g.id))?;
        let at = self.clock.secs(now);
        let renewed = match self.held().get_mut(&digest(&token)) {
            Some(g) if at.saturating_sub(g.renewed) >= stats_sessions::RENEW_AFTER.as_secs() => {
                g.renewed = at;
                g.until = at + SESSION_TTL.as_secs();
                true
            }
            _ => false,
        };
        renewed.then(|| {
            self.persist();
            token
        })
    }

    fn session(&self, headers: &HeaderMap, now: Instant) -> Option<[u8; 32]> {
        monitor_gate::token(headers).filter(|t| self.gate.valid(t, now)).map(|t| digest(&t))
    }

    pub(crate) fn editing(&self, grant: Option<&Grant>) -> &'static str {
        match (self.cfg.ready(), grant) {
            (false, _) => "unconfigured",
            (true, Some(_)) => "on",
            (true, None) => "off",
        }
    }

    pub(crate) fn begin(&self, session: Option<[u8; 32]>, now: Instant) -> Result<(String, String), Refused> {
        if !self.cfg.ready() {
            return Err((StatusCode::FORBIDDEN, OFF));
        }
        let state = random_hex();
        let verifier = verifier();
        let challenge = challenge(&verifier);
        let pre = random_hex();
        {
            let mut p = self.pending.lock().unwrap_or_else(|e| e.into_inner());
            trim_to(&mut p, |v| now.duration_since(v.created) < STATE_TTL, |v| v.created);
            p.insert(digest(&state), Pending { verifier, session, pre: digest(&pre), created: now });
        }
        let to = format!(
            "{}?client_id={}&redirect_uri={}&state={}&code_challenge={}&code_challenge_method=S256&scope=&allow_signup=false",
            self.cfg.authorize_url,
            pct(&self.cfg.client_id),
            pct(&self.cfg.callback),
            pct(&state),
            pct(&challenge),
        );
        Ok((to, pre))
    }

    pub(crate) async fn finish(&self, session: Option<[u8; 32]>, pre: Option<&str>, code: &str, state: &str, now: Instant) -> Result<Finished, Refused> {
        if !self.cfg.ready() {
            return Err((StatusCode::FORBIDDEN, OFF));
        }
        if code.is_empty() || state.is_empty() || code.len() > MAX_PARAM || state.len() > MAX_PARAM {
            return Err((StatusCode::BAD_REQUEST, EXPIRED));
        }
        let Some(pending) = self.pending.lock().unwrap_or_else(|e| e.into_inner()).remove(&digest(state)) else {
            return Err((StatusCode::BAD_REQUEST, EXPIRED));
        };
        if now.saturating_duration_since(pending.created) >= STATE_TTL {
            return Err((StatusCode::BAD_REQUEST, EXPIRED));
        }
        let Some(pre) = pre else {
            return Err((StatusCode::BAD_REQUEST, EXPIRED));
        };
        if !same(&pending.pre, &digest(pre)) {
            return Err((StatusCode::BAD_REQUEST, MISMATCH));
        }
        if let Some(want) = &pending.session {
            if !session.is_some_and(|s| same(want, &s)) {
                return Err((StatusCode::BAD_REQUEST, MISMATCH));
            }
        }
        if !good_verifier(&pending.verifier) {
            return Err((StatusCode::BAD_REQUEST, EXPIRED));
        }
        let form = [
            ("client_id", self.cfg.client_id.as_str()),
            ("client_secret", self.cfg.client_secret.as_str()),
            ("code", code),
            ("redirect_uri", self.cfg.callback.as_str()),
            ("code_verifier", pending.verifier.as_str()),
        ];
        let answer: TokenAnswer = self
            .http
            .post(&self.cfg.token_url)
            .header(header::ACCEPT, "application/json")
            .header(header::USER_AGENT, USER_AGENT)
            .form(&form)
            .send()
            .await
            .map_err(|e| failed("token", e))?
            .json()
            .await
            .map_err(|e| failed("token answer", e))?;
        let Some(access) = answer.access_token.filter(|t| !t.is_empty()) else {
            return Err(failed("token", answer.error.unwrap_or_else(|| "no access_token".into())));
        };
        let res = self
            .http
            .get(format!("{}/user", self.cfg.api_url.trim_end_matches('/')))
            .bearer_auth(&access)
            .header(header::ACCEPT, "application/vnd.github+json")
            .header(header::USER_AGENT, USER_AGENT)
            .send()
            .await
            .map_err(|e| failed("user", e))?;
        if !res.status().is_success() {
            return Err(failed("user", res.status()));
        }
        let user: UserAnswer = res.json().await.map_err(|e| failed("user answer", e))?;
        if !self.cfg.allows(user.id) {
            return Ok(Finished::Denied { id: user.id, login: user.login, bound: pending.session.is_some() });
        }
        let at = self.clock.secs(now);
        let grant = Grant { id: user.id, login: user.login, avatar_url: user.avatar_url.unwrap_or_default(), session: pending.session, until: at + SESSION_TTL.as_secs(), renewed: at };
        let token = random_hex();
        {
            let mut g = self.held();
            stats_sessions::trim(&mut g, |v| v.until > at, |v| v.until);
            g.insert(digest(&token), grant.clone());
        }
        self.persist();
        Ok(Finished::Signed { token, grant })
    }

    pub(crate) fn grant(&self, headers: &HeaderMap, now: Instant) -> Option<Grant> {
        let key = digest(&grant_token(headers)?);
        let at = self.clock.secs(now);
        let grant = {
            let mut g = self.held();
            let grant = g.get(&key)?.clone();
            if grant.until <= at {
                g.remove(&key);
                drop(g);
                self.persist();
                return None;
            }
            grant
        };
        match &grant.session {
            None => Some(grant),
            Some(want) => self.session(headers, now).is_some_and(|s| same(want, &s)).then_some(grant),
        }
    }

    pub(crate) fn standalone(&self, headers: &HeaderMap, now: Instant) -> Option<Grant> {
        if !self.cfg.ready() {
            return None;
        }
        self.grant(headers, now).filter(|g| g.standalone() && self.cfg.allows(g.id))
    }

    pub(crate) fn reader(&self, headers: &HeaderMap, now: Instant) -> bool {
        self.session(headers, now).is_some() || self.standalone(headers, now).is_some()
    }

    fn account_editor(&self, headers: &HeaderMap, now: Instant) -> Option<Editor> {
        self.gate.seen(headers, now).filter(|s| s.account && s.level == Level::Edit).map(|s| Editor::Account { username: s.username })
    }

    pub(crate) fn check(&self, headers: &HeaderMap, now: Instant) -> Result<Editor, Refused> {
        if !self.reader(headers, now) {
            return Err((StatusCode::UNAUTHORIZED, SIGN_IN_FIRST));
        }
        let by_github = self.github_editor(headers, now);
        match (by_github, self.account_editor(headers, now)) {
            (Ok(ed), _) => Ok(ed),
            (Err(_), Some(ed)) => Ok(ed),
            (Err(refused), None) => Err(refused),
        }
    }

    fn github_editor(&self, headers: &HeaderMap, now: Instant) -> Result<Editor, Refused> {
        if !self.cfg.ready() {
            return Err((StatusCode::FORBIDDEN, OFF));
        }
        let Some(grant) = self.grant(headers, now) else {
            return Err((StatusCode::FORBIDDEN, NEEDED));
        };
        if !self.cfg.allows(grant.id) {
            return Err((StatusCode::FORBIDDEN, NOT_ALLOWED));
        }
        Ok(Editor::GitHub { standalone: grant.standalone(), id: grant.id, login: grant.login })
    }

    pub(crate) fn close(&self, headers: &HeaderMap) {
        if let Some(t) = grant_token(headers) {
            if self.held().remove(&digest(&t)).is_some() {
                self.persist();
            }
        }
    }

    pub(crate) fn status(&self, headers: &HeaderMap) -> Value {
        let now = Instant::now();
        let grant = if self.cfg.ready() { self.grant(headers, now).filter(|g| self.cfg.allows(g.id)) } else { None };
        let seen = self.gate.seen(headers, now);
        let account_edits = seen.as_ref().is_some_and(|s| s.account && s.level == Level::Edit);
        let editing = if account_edits { "on" } else { self.editing(grant.as_ref()) };
        let level = match (&grant, &seen) {
            (Some(_), _) => "edit",
            (None, Some(s)) => s.level.as_str(),
            (None, None) => "none",
        };
        let standalone = grant.as_ref().is_some_and(Grant::standalone);
        let github = grant.map(|g| json!({ "login": g.login, "avatar_url": g.avatar_url, "id": g.id }));
        json!({
            "github": github,
            "editing": editing,
            "standalone": standalone,
            "user": seen.as_ref().map(|s| s.username.clone()),
            "level": level,
            "account": seen.is_some_and(|s| s.account),
        })
    }
}

pub(crate) async fn require_reader(State(gh): State<Arc<GitHubGate>>, req: Request, next: Next) -> Response {
    let now = Instant::now();
    if let Err(down) = gh.gate.refresh(req.headers(), now).await {
        return down;
    }
    if gh.reader(req.headers(), now) {
        return next.run(req).await;
    }
    refuse(StatusCode::UNAUTHORIZED, SIGN_IN_FIRST)
}

fn sets(res: &Response, name: &str) -> bool {
    let prefix = format!("{name}=");
    res.headers().get_all(header::SET_COOKIE).iter().any(|v| v.as_bytes().starts_with(prefix.as_bytes()))
}

pub(crate) async fn keep_signed_in(State(gh): State<Arc<GitHubGate>>, req: Request, next: Next) -> Response {
    let headers = req.headers().clone();
    let checked = gh.gate.refresh(&headers, Instant::now()).await.is_ok();
    let mut res = next.run(req).await;
    if !checked || !(res.status().is_success() || res.status().is_redirection()) {
        return res;
    }
    let now = Instant::now();
    if let Some(t) = monitor_gate::token(&headers) {
        if !sets(&res, monitor_gate::COOKIE) && gh.gate.renew(&t, now) {
            res.headers_mut().append(header::SET_COOKIE, monitor_gate::cookie(&t, monitor_gate::SESSION_TTL.as_secs()));
        }
    }
    if !sets(&res, COOKIE) {
        if let Some(t) = gh.renew(&headers, now) {
            res.headers_mut().append(header::SET_COOKIE, cookie(Some(&t)));
        }
    }
    res
}

#[allow(dead_code)]
pub(crate) async fn require_editor(State(gh): State<Arc<GitHubGate>>, mut req: Request, next: Next) -> Response {
    let now = Instant::now();
    if let Err(down) = gh.gate.refresh(req.headers(), now).await {
        return down;
    }
    match gh.check(req.headers(), now) {
        Ok(editor) => {
            req.extensions_mut().insert(editor);
            next.run(req).await
        }
        Err(refused) => answer(refused),
    }
}

fn found(to: &str) -> Response {
    let mut res = StatusCode::FOUND.into_response();
    if let Ok(v) = HeaderValue::from_str(to) {
        res.headers_mut().insert(header::LOCATION, v);
    }
    res
}

pub(crate) async fn start(State(gh): State<Arc<GitHubGate>>, headers: HeaderMap) -> Response {
    let now = Instant::now();
    match gh.begin(gh.session(&headers, now), now) {
        Ok((to, pre)) => {
            let mut res = found(&to);
            res.headers_mut().append(header::SET_COOKIE, pre_cookie(Some(&pre)));
            res
        }
        Err(refused) => answer(refused),
    }
}

#[derive(Deserialize)]
pub(crate) struct Back {
    code: Option<String>,
    state: Option<String>,
}

pub(crate) fn bounce(finish: &str, code: Option<&str>, state: Option<&str>) -> Response {
    let to = match (code, state) {
        (Some(c), Some(s)) if !c.is_empty() && !s.is_empty() && c.len() <= MAX_PARAM && s.len() <= MAX_PARAM => format!("{finish}?code={}&state={}", pct(c), pct(s)),
        _ => "/".to_owned(),
    };
    let to = html_escape(&to);
    let page = format!(
        "<!doctype html><html lang=\"en\"><head><meta charset=\"utf-8\"><meta name=\"referrer\" content=\"no-referrer\"><meta http-equiv=\"refresh\" content=\"0;url={to}\"><title>signing in</title></head><body><a href=\"{to}\">continue</a></body></html>"
    );
    let mut res = (StatusCode::OK, [(header::CONTENT_TYPE, "text/html; charset=utf-8")], page).into_response();
    res.headers_mut().insert(header::REFERRER_POLICY, HeaderValue::from_static("no-referrer"));
    res.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    res
}

pub(crate) async fn callback(Query(back): Query<Back>) -> Response {
    bounce(FINISH, back.code.as_deref(), back.state.as_deref())
}

pub(crate) async fn finish(State(gh): State<Arc<GitHubGate>>, headers: HeaderMap, Query(back): Query<Back>) -> Response {
    let now = Instant::now();
    let pre = pre_token(&headers);
    let mut res = match gh.finish(gh.session(&headers, now), pre.as_deref(), back.code.as_deref().unwrap_or(""), back.state.as_deref().unwrap_or(""), now).await {
        Ok(Finished::Denied { id, login, bound }) => {
            log::warn!("stats github sign-in refused for {login} ({id}), not in STATS_GITHUB_ALLOWED_IDS ({})", mode(bound));
            found("/?github=denied")
        }
        Ok(Finished::Signed { token, grant }) => {
            log::info!("stats github sign-in as {} ({}), {}", grant.login, grant.id, mode(!grant.standalone()));
            let mut res = found("/");
            res.headers_mut().append(header::SET_COOKIE, cookie(Some(&token)));
            res
        }
        Err(refused) => answer(refused),
    };
    res.headers_mut().append(header::SET_COOKIE, pre_cookie(None));
    res
}

fn mode(bound: bool) -> &'static str {
    if bound {
        "bound to a password session"
    } else {
        "standalone"
    }
}

pub(crate) async fn logout(State(gh): State<Arc<GitHubGate>>, headers: HeaderMap) -> Response {
    if let Some(g) = gh.grant(&headers, Instant::now()).filter(Grant::standalone) {
        log::info!("stats github sign-out for {} ({})", g.login, g.id);
    }
    gh.close(&headers);
    let mut res = StatusCode::NO_CONTENT.into_response();
    res.headers_mut().append(header::SET_COOKIE, cookie(None));
    res
}

pub(crate) async fn password_logout(State(gh): State<Arc<GitHubGate>>, headers: HeaderMap) -> Response {
    gh.close(&headers);
    let mut res = monitor_gate::logout(State(gh.gate.clone()), headers).await;
    res.headers_mut().append(header::SET_COOKIE, cookie(None));
    res
}

#[cfg(test)]
pub(crate) fn open_for_test(gh: &GitHubGate, session_token: Option<&str>, id: u64, login: &str) -> String {
    let token = random_hex();
    let at = gh.clock.secs(Instant::now());
    let grant = Grant { id, login: login.to_owned(), avatar_url: String::new(), session: session_token.map(digest), until: at + SESSION_TTL.as_secs(), renewed: at };
    gh.held().insert(digest(&token), grant);
    gh.persist();
    token
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::routing::{get, post};
    use axum::Router;
    use std::sync::atomic::{AtomicUsize, Ordering};

    const BILLY: u64 = 19499098;

    fn password_gate() -> Arc<Gate> {
        Arc::new(Gate::new(&format!("pl-user-{}", &random_hex()[..8]), &format!("pl-pass-{}", random_hex())))
    }

    fn config(allowed: &str) -> Config {
        Config::from_vars(Some("Iv-fake-client".into()), Some(format!("pl-secret-{}", random_hex())), Some(allowed.into()), None)
    }

    fn headers(session: &str, grant: Option<&str>) -> HeaderMap {
        let mut h = HeaderMap::new();
        let line = match grant {
            Some(g) => format!("{}={session}; {COOKIE}={g}", monitor_gate::COOKIE),
            None => format!("{}={session}", monitor_gate::COOKIE),
        };
        h.insert(header::COOKIE, HeaderValue::from_str(&line).unwrap());
        h
    }

    #[derive(Clone, Default)]
    struct Seen {
        form: Arc<Mutex<Vec<HashMap<String, String>>>>,
        users: Arc<AtomicUsize>,
    }

    async fn serve(app: Router) -> String {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        format!("http://{addr}")
    }

    async fn mock(id: u64, login: &'static str) -> (String, Seen) {
        let seen = Seen::default();
        let (s1, s2) = (seen.clone(), seen.clone());
        let app = Router::new()
            .route(
                "/login/oauth/access_token",
                post(move |headers: HeaderMap, axum::Form(f): axum::Form<HashMap<String, String>>| {
                    let s1 = s1.clone();
                    async move {
                        assert_eq!(headers.get(header::ACCEPT).unwrap(), "application/json");
                        s1.form.lock().unwrap().push(f);
                        Json(json!({ "access_token": "pl-token-x1", "token_type": "bearer", "scope": "" }))
                    }
                }),
            )
            .route(
                "/user",
                get(move |headers: HeaderMap| {
                    let s2 = s2.clone();
                    async move {
                        assert_eq!(headers.get(header::AUTHORIZATION).unwrap(), "Bearer pl-token-x1");
                        assert!(headers.get(header::USER_AGENT).is_some());
                        s2.users.fetch_add(1, Ordering::SeqCst);
                        Json(json!({ "id": id, "login": login, "avatar_url": "https://avatars.githubusercontent.com/u/1?v=4" }))
                    }
                }),
            );
        (serve(app).await, seen)
    }

    async fn mocked(allowed: &str, id: u64, login: &'static str) -> (GitHubGate, Seen) {
        let (base, seen) = mock(id, login).await;
        let mut cfg = config(allowed);
        cfg.token_url = format!("{base}/login/oauth/access_token");
        cfg.api_url = base;
        (GitHubGate::new(cfg, password_gate()), seen)
    }

    fn query(url: &str) -> HashMap<String, String> {
        url.split_once('?').unwrap().1.split('&').map(|kv| kv.split_once('=').map(|(k, v)| (k.to_owned(), v.to_owned())).unwrap_or((kv.to_owned(), String::new()))).collect()
    }

    #[test]
    fn the_allowlist_takes_only_numeric_ids() {
        assert_eq!(allowlist("19499098"), [BILLY]);
        assert_eq!(allowlist(" 19499098 , ,42,,"), [BILLY, 42]);
        assert_eq!(allowlist("ZeroNerodaHero, 7, -3, +5, 1e3, 0x10, 0, 12a"), [7]);
        assert!(!config("ZeroNerodaHero").ready(), "usernames never count");
        assert!(config("19499098").allows(BILLY) && !config("19499098").allows(42));
        assert!(!Config::from_vars(None, None, Some("1".into()), None).ready());
        assert_eq!(Config::from_vars(None, None, None, None).callback, CALLBACK);
    }

    #[test]
    fn the_cookie_is_host_only_http_only_secure_lax_and_lasts_thirty_days() {
        assert_eq!(cookie(Some("ab")).to_str().unwrap(), "__Host-stats_gh=ab; Path=/; Max-Age=2592000; HttpOnly; Secure; SameSite=Lax");
        assert_eq!(cookie(None).to_str().unwrap(), "__Host-stats_gh=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax");
    }

    fn begin(gh: &GitHubGate, session: Option<[u8; 32]>, now: Instant) -> (String, String, String) {
        let (url, pre) = gh.begin(session, now).unwrap();
        let q = query(&url);
        (q["state"].clone(), pre, q["code_challenge"].clone())
    }

    fn standalone_headers(grant: &str) -> HeaderMap {
        let mut h = HeaderMap::new();
        h.insert(header::COOKIE, HeaderValue::from_str(&format!("{COOKIE}={grant}")).unwrap());
        h
    }

    #[test]
    fn the_pre_cookie_is_host_only_http_only_secure_strict_and_short() {
        let c = pre_cookie(Some("ab"));
        let c = c.to_str().unwrap();
        assert!(c.starts_with("__Host-stats_pre=ab;"));
        for part in ["Path=/", "HttpOnly", "Secure", "SameSite=Strict", "Max-Age=600"] {
            assert!(c.split("; ").any(|p| p == part), "{c} has no {part}");
        }
        assert!(!c.to_lowercase().contains("domain"));
        assert!(pre_cookie(None).to_str().unwrap().contains("Max-Age=0"));
    }

    #[tokio::test]
    async fn the_verifier_reaches_github_and_matches_the_challenge() {
        let (gh, seen) = mocked("19499098", BILLY, "ZeroNerodaHero").await;
        let pw = gh.gate.open(Instant::now());
        let now = Instant::now();
        let (url, pre) = gh.begin(Some(digest(&pw)), now).unwrap();
        assert!(url.starts_with("https://github.com/login/oauth/authorize?"));
        assert!(is_token(&pre));
        let q = query(&url);
        assert_eq!((q["client_id"].as_str(), q["code_challenge_method"].as_str(), q["scope"].as_str(), q["allow_signup"].as_str()), ("Iv-fake-client", "S256", "", "false"));
        assert_eq!(q["redirect_uri"], pct(CALLBACK));
        let Finished::Signed { token, grant } = gh.finish(Some(digest(&pw)), Some(&pre), "pl-code-x1", &q["state"], now).await.unwrap() else { panic!("not signed in") };
        assert!(!grant.standalone());
        let f = seen.form.lock().unwrap()[0].clone();
        assert_eq!(challenge(&f["code_verifier"]), q["code_challenge"]);
        assert!(good_verifier(&f["code_verifier"]));
        assert_eq!((f["code"].as_str(), f["redirect_uri"].as_str()), ("pl-code-x1", CALLBACK));
        assert_eq!(grant.id, BILLY);
        assert_eq!(gh.check(&headers(&pw, Some(&token)), now).unwrap().who(), "gh:ZeroNerodaHero");
        let user = gh.gate.user().to_owned();
        assert_eq!(
            gh.status(&headers(&pw, Some(&token))),
            json!({ "github": { "login": "ZeroNerodaHero", "avatar_url": "https://avatars.githubusercontent.com/u/1?v=4", "id": BILLY }, "editing": "on", "standalone": false, "user": user, "level": "edit", "account": false })
        );
        let other = gh.gate.open(now);
        assert!(gh.check(&headers(&other, Some(&token)), now).is_err(), "bound to its password session");
        assert!(!gh.reader(&standalone_headers(&token), now), "a bound session never reads on its own");
        gh.close(&headers(&pw, Some(&token)));
        assert!(gh.check(&headers(&pw, Some(&token)), now).is_err());
    }

    #[tokio::test]
    async fn an_allowlisted_id_from_the_login_screen_gets_a_standalone_session_that_reads_and_writes() {
        let (gh, seen) = mocked("19499098", BILLY, "ZeroNerodaHero").await;
        let now = Instant::now();
        let (state, pre, challenged) = begin(&gh, None, now);
        let Finished::Signed { token, grant } = gh.finish(None, Some(&pre), "pl-code-x1", &state, now).await.unwrap() else { panic!("not signed in") };
        assert!(grant.standalone());
        assert_eq!(challenge(&seen.form.lock().unwrap()[0]["code_verifier"]), challenged);
        let h = standalone_headers(&token);
        assert!(gh.reader(&h, now));
        let ed = gh.check(&h, now).unwrap();
        assert_eq!(ed, Editor::GitHub { id: BILLY, login: "ZeroNerodaHero".into(), standalone: true });
        assert_eq!(gh.status(&h)["standalone"], true);
        assert_eq!(gh.status(&h)["editing"], "on");
        gh.close(&h);
        assert!(!gh.reader(&h, now));
        assert_eq!(gh.check(&h, now).unwrap_err().0, StatusCode::UNAUTHORIZED);
    }

    #[tokio::test]
    async fn states_are_one_time_bound_and_expire() {
        let (gh, seen) = mocked("19499098", BILLY, "ZeroNerodaHero").await;
        let now = Instant::now();
        let pw = Some(digest(&gh.gate.open(now)));
        assert_eq!(gh.finish(pw, Some(&random_hex()), "c", &random_hex(), now).await.unwrap_err().0, StatusCode::BAD_REQUEST);
        let (state, pre, _) = begin(&gh, pw, now);
        assert_eq!(gh.finish(Some(digest("someone else")), Some(&pre), "c", &state, now).await.unwrap_err(), (StatusCode::BAD_REQUEST, MISMATCH));
        assert_eq!(gh.finish(pw, Some(&pre), "c", &state, now).await.unwrap_err(), (StatusCode::BAD_REQUEST, EXPIRED), "gone after one try");
        let (state, pre, _) = begin(&gh, pw, now);
        assert_eq!(gh.finish(None, Some(&pre), "c", &state, now).await.unwrap_err(), (StatusCode::BAD_REQUEST, MISMATCH), "made with a password session, never finished without it");
        let (state, pre, _) = begin(&gh, pw, now);
        assert_eq!(gh.finish(pw, Some(&pre), "c", &state, now + STATE_TTL).await.unwrap_err(), (StatusCode::BAD_REQUEST, EXPIRED), "expired");
        let (state, pre, _) = begin(&gh, pw, now);
        assert!(gh.finish(pw, Some(&pre), "c", &state, now).await.is_ok());
        assert!(gh.finish(pw, Some(&pre), "c", &state, now).await.is_err());
        assert_eq!(seen.form.lock().unwrap().len(), 1);
    }

    #[tokio::test]
    async fn states_are_bound_to_the_pre_login_cookie() {
        let (gh, seen) = mocked("19499098", BILLY, "ZeroNerodaHero").await;
        let now = Instant::now();
        let (state, _, _) = begin(&gh, None, now);
        assert_eq!(gh.finish(None, None, "c", &state, now).await.unwrap_err(), (StatusCode::BAD_REQUEST, EXPIRED), "no pre cookie");
        let (state, pre, _) = begin(&gh, None, now);
        assert_eq!(gh.finish(None, Some(&random_hex()), "c", &state, now).await.unwrap_err(), (StatusCode::BAD_REQUEST, MISMATCH), "another browser's");
        assert_eq!(gh.finish(None, Some(&pre), "c", &state, now).await.unwrap_err().1, EXPIRED, "and the state is spent");
        let (_, pre_a, _) = begin(&gh, None, now);
        let (state_b, _, _) = begin(&gh, None, now);
        assert_eq!(gh.finish(None, Some(&pre_a), "c", &state_b, now).await.unwrap_err().1, MISMATCH);
        assert!(seen.form.lock().unwrap().is_empty());
        let pw = gh.gate.open(now);
        let (state, pre, _) = begin(&gh, None, now);
        let Finished::Signed { grant, .. } = gh.finish(Some(digest(&pw)), Some(&pre), "c", &state, now).await.unwrap() else { panic!() };
        assert!(grant.standalone(), "begun without a password session, it stays standalone");
    }

    #[tokio::test]
    async fn an_empty_verifier_is_refused_before_github_is_asked() {
        let (gh, seen) = mocked("19499098", BILLY, "ZeroNerodaHero").await;
        let now = Instant::now();
        let pw = Some(digest(&gh.gate.open(now)));
        let pre = random_hex();
        for v in ["", "short"] {
            let state = random_hex();
            gh.pending.lock().unwrap().insert(digest(&state), Pending { verifier: v.into(), session: pw, pre: digest(&pre), created: now });
            assert_eq!(gh.finish(pw, Some(&pre), "c", &state, now).await.unwrap_err().0, StatusCode::BAD_REQUEST);
        }
        assert!(seen.form.lock().unwrap().is_empty());
        assert_eq!(seen.users.load(Ordering::SeqCst), 0);
    }

    #[tokio::test]
    async fn an_id_off_the_allowlist_gets_no_session() {
        let (gh, _) = mocked("19499098", 42, "someone").await;
        let now = Instant::now();
        let pw = gh.gate.open(now);
        let (state, pre, _) = begin(&gh, Some(digest(&pw)), now);
        assert!(matches!(gh.finish(Some(digest(&pw)), Some(&pre), "c", &state, now).await.unwrap(), Finished::Denied { id: 42, bound: true, .. }));
        let (state, pre, _) = begin(&gh, None, now);
        assert!(matches!(gh.finish(None, Some(&pre), "c", &state, now).await.unwrap(), Finished::Denied { id: 42, bound: false, .. }));
        assert!(gh.grants.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn an_id_dropped_from_the_allowlist_loses_standalone_reads_and_writes_at_once() {
        let gate = password_gate();
        let gh = GitHubGate::new(config("19499098"), gate.clone());
        let now = Instant::now();
        let alone = open_for_test(&gh, None, BILLY, "ZeroNerodaHero");
        assert!(gh.reader(&standalone_headers(&alone), now));
        let later = GitHubGate::new(config("42"), gate);
        later.grants.lock().unwrap().extend(gh.grants.lock().unwrap().drain());
        assert!(!later.reader(&standalone_headers(&alone), now));
        assert_eq!(later.check(&standalone_headers(&alone), now).unwrap_err().0, StatusCode::UNAUTHORIZED);
        assert_eq!(later.status(&standalone_headers(&alone))["github"], Value::Null);
    }

    #[tokio::test]
    async fn a_github_sign_in_outlives_a_restart_and_ends_when_the_id_leaves_the_allowlist() {
        let dir = crate::stats_sessions::scratch();
        let gate = password_gate();
        let gh = GitHubGate::new(config("19499098"), gate.clone()).with_store(&dir);
        let alone = open_for_test(&gh, None, BILLY, "ZeroNerodaHero");
        let file = std::fs::read_to_string(dir.join(FILE)).unwrap();
        assert!(!file.contains(&alone));
        drop(gh);
        let now = Instant::now();
        let again = GitHubGate::new(config("19499098"), gate.clone()).with_store(&dir);
        assert!(again.reader(&standalone_headers(&alone), now));
        assert!(again.check(&standalone_headers(&alone), now).is_ok());
        let dropped = GitHubGate::new(config("42"), gate.clone()).with_store(&dir);
        assert!(!dropped.reader(&standalone_headers(&alone), now), "off the allowlist, out on the next request");
        assert!(dropped.check(&standalone_headers(&alone), now).is_err());
        assert!(dropped.renew(&standalone_headers(&alone), now + Duration::from_secs(2 * 86400)).is_none());
        let off = GitHubGate::new(Config::from_vars(None, None, None, None), gate).with_store(&dir);
        assert!(!off.reader(&standalone_headers(&alone), now), "github sign-in switched off");
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[tokio::test]
    async fn a_github_sign_in_slides_once_a_day_and_sign_out_ends_it_for_good() {
        let dir = crate::stats_sessions::scratch();
        let gh = GitHubGate::new(config("19499098"), password_gate()).with_store(&dir);
        let t0 = Instant::now();
        let alone = open_for_test(&gh, None, BILLY, "ZeroNerodaHero");
        let h = standalone_headers(&alone);
        let day = Duration::from_secs(86400);
        assert!(gh.renew(&h, t0).is_none());
        assert!(gh.renew(&h, t0 + day - Duration::from_secs(60)).is_none());
        assert_eq!(gh.renew(&h, t0 + day + Duration::from_secs(1)).as_deref(), Some(alone.as_str()));
        assert!(gh.renew(&h, t0 + day + Duration::from_secs(6)).is_none());
        assert!(gh.reader(&h, t0 + SESSION_TTL + Duration::from_secs(3600)), "renewed, it outlives the first 30 days");
        assert!(!gh.reader(&h, t0 + day + SESSION_TTL + Duration::from_secs(2)));
        let alone = open_for_test(&gh, None, BILLY, "ZeroNerodaHero");
        let h = standalone_headers(&alone);
        gh.close(&h);
        assert!(!gh.reader(&h, Instant::now()));
        assert!(!GitHubGate::new(config("19499098"), password_gate()).with_store(&dir).reader(&h, Instant::now()), "replayed after a restart");
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[tokio::test]
    async fn the_callback_bounces_without_cookies_or_script() {
        let res = bounce(FINISH, Some("a&b\"<x>"), Some("s"));
        assert_eq!(res.headers()[header::CACHE_CONTROL], "no-store");
        assert_eq!(res.headers()[header::REFERRER_POLICY], "no-referrer");
        assert!(res.headers().get(header::SET_COOKIE).is_none());
        let body = String::from_utf8(axum::body::to_bytes(res.into_body(), 4096).await.unwrap().to_vec()).unwrap();
        assert!(body.contains("url=/api/monitor/github/finish?code=a%26b%22%3Cx%3E&amp;state=s\""), "{body}");
        assert!(!body.contains("<script"));
    }

    async fn status_of(c: &reqwest::Client, url: &str, cookie: &str) -> u16 {
        c.post(url).header(header::COOKIE, cookie).send().await.unwrap().status().as_u16()
    }

    #[tokio::test]
    async fn require_editor_guards_a_mutating_route() {
        let gh = Arc::new(GitHubGate::new(config("19499098"), password_gate()));
        let edits = Router::new()
            .route("/api/monitor/thing", post(|axum::Extension(ed): axum::Extension<Editor>| async move { ed.who() }))
            .route_layer(axum::middleware::from_fn_with_state(gh.clone(), require_editor));
        let base = serve(edits).await;
        let url = format!("{base}/api/monitor/thing");
        let c = reqwest::Client::new();
        let pw = gh.gate.open(Instant::now());
        assert_eq!(c.post(&url).send().await.unwrap().status().as_u16(), 401);
        assert_eq!(status_of(&c, &url, &format!("{}={pw}", monitor_gate::COOKIE)).await, 403);
        let stranger = open_for_test(&gh, Some(&pw), 42, "someone");
        let res = c.post(&url).header(header::COOKIE, format!("{}={pw}; {COOKIE}={stranger}", monitor_gate::COOKIE)).send().await.unwrap();
        assert_eq!(res.status().as_u16(), 403);
        assert_eq!(res.json::<Value>().await.unwrap()["error"], NOT_ALLOWED);
        let billy = open_for_test(&gh, Some(&pw), BILLY, "ZeroNerodaHero");
        let res = c.post(&url).header(header::COOKIE, format!("{}={pw}; {COOKIE}={billy}", monitor_gate::COOKIE)).send().await.unwrap();
        assert_eq!(res.status().as_u16(), 200);
        assert_eq!(res.text().await.unwrap(), "gh:ZeroNerodaHero");
        let other = gh.gate.open(Instant::now());
        assert_eq!(status_of(&c, &url, &format!("{}={other}; {COOKIE}={billy}", monitor_gate::COOKIE)).await, 403);
        assert_eq!(status_of(&c, &url, &format!("{COOKIE}={billy}")).await, 401, "a bound session alone is nobody");
        let alone = open_for_test(&gh, None, BILLY, "ZeroNerodaHero");
        assert_eq!(status_of(&c, &url, &format!("{COOKIE}={alone}")).await, 200, "standalone writes");
        let stray = open_for_test(&gh, None, 42, "someone");
        assert_eq!(status_of(&c, &url, &format!("{COOKIE}={stray}")).await, 401);

        let off = Arc::new(GitHubGate::new(Config::from_vars(None, None, None, None), gh.gate.clone()));
        let edits = Router::new().route("/api/monitor/thing", post(|| async { "done" })).route_layer(axum::middleware::from_fn_with_state(off.clone(), require_editor));
        let base = serve(edits).await;
        let res = c.post(format!("{base}/api/monitor/thing")).header(header::COOKIE, format!("{}={pw}", monitor_gate::COOKIE)).send().await.unwrap();
        assert_eq!(res.status().as_u16(), 403);
        assert_eq!(res.json::<Value>().await.unwrap()["error"], OFF);
        assert_eq!(off.status(&headers(&pw, None))["editing"], "unconfigured");
        off.grants.lock().unwrap().extend(gh.grants.lock().unwrap().clone());
        let res = c.post(format!("{base}/api/monitor/thing")).header(header::COOKIE, format!("{COOKIE}={alone}")).send().await.unwrap();
        assert_eq!(res.status().as_u16(), 401, "unconfigured means no github sessions at all");
        assert!(!off.reader(&standalone_headers(&alone), Instant::now()));
        assert!(off.begin(None, Instant::now()).is_err());
    }

    #[tokio::test]
    async fn require_editor_lets_an_account_with_stats_edit_write_and_view_only_read() {
        use crate::monitor_gate::tests::{mock_admin, Admin};
        let admin = Admin::with(&[]);
        let base = mock_admin(admin.clone()).await;
        let mut gate = Gate::new("", "").with_accounts(Some(&base));
        gate.recheck = Duration::ZERO;
        let gate = Arc::new(gate);
        for cfg in [config("19499098"), Config::from_vars(None, None, None, None)] {
            let gh = Arc::new(GitHubGate::new(cfg, gate.clone()));
            let edits = Router::new()
                .route("/api/monitor/thing", post(|axum::Extension(ed): axum::Extension<Editor>| async move { ed.who() }))
                .route_layer(axum::middleware::from_fn_with_state(gh.clone(), require_editor));
            let url = format!("{}/api/monitor/thing", serve(edits).await);
            let c = reqwest::Client::new();
            admin.users.lock().unwrap().insert("pl-edith".into(), ("x".into(), "edit"));
            admin.users.lock().unwrap().insert("pl-vic".into(), ("x".into(), "view"));
            let edith = gate.open_account(admin_token(&admin, "pl-edith"), "pl-edith".into(), Level::Edit, Instant::now());
            let vic = gate.open_account(admin_token(&admin, "pl-vic"), "pl-vic".into(), Level::View, Instant::now());
            let res = c.post(&url).header(header::COOKIE, format!("{}={edith}", monitor_gate::COOKIE)).send().await.unwrap();
            assert_eq!(res.status().as_u16(), 200, "stats edit writes, github set up or not");
            assert_eq!(res.text().await.unwrap(), "pl-edith");
            assert_eq!(status_of(&c, &url, &format!("{}={vic}", monitor_gate::COOKIE)).await, 403, "view only reads");
            admin.level("pl-edith", "view");
            assert_eq!(status_of(&c, &url, &format!("{}={edith}", monitor_gate::COOKIE)).await, 403, "a level drop lands on the recheck");
            admin.level("pl-edith", "none");
            assert_eq!(status_of(&c, &url, &format!("{}={edith}", monitor_gate::COOKIE)).await, 401, "stats none ends it");
            assert_eq!(gh.status(&headers(&vic, None))["level"], "view");
            *admin.answer.lock().unwrap() = Some(500);
            assert_eq!(status_of(&c, &url, &format!("{}={vic}", monitor_gate::COOKIE)).await, 503, "admin down is a 503, not a pass");
            *admin.answer.lock().unwrap() = None;
        }
    }

    fn admin_token(admin: &crate::monitor_gate::tests::Admin, name: &str) -> String {
        let t = random_hex();
        admin.tokens.lock().unwrap().insert(t.clone(), name.to_owned());
        t
    }
}
