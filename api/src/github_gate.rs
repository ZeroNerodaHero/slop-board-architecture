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
use chacha20poly1305::aead::{Aead, KeyInit, Payload};
use chacha20poly1305::{XChaCha20Poly1305, XNonce};
use rand::RngCore;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use hmac::{Hmac, Mac};
use sha2::{Digest, Sha256};

use crate::monitor_gate;
use crate::stats_sessions::{self, Clock, SessionFile};

pub(crate) const COOKIE: &str = "__Host-stats_gh";
pub(crate) const PRE_COOKIE: &str = "__Host-stats_pre";
pub(crate) const SESSION_TTL: Duration = stats_sessions::TTL;
pub(crate) const FILE: &str = "stats-github.json";
pub(crate) const STATE_TTL: Duration = Duration::from_secs(600);
const SKEW: u64 = 60;
pub(crate) const CALLBACK: &str = "https://stats.nodentity.xyz/api/monitor/github/callback";
pub(crate) const FINISH: &str = "/api/monitor/github/finish";
const AUTHORIZE_URL: &str = "https://github.com/login/oauth/authorize";
const TOKEN_URL: &str = "https://github.com/login/oauth/access_token";
const API_URL: &str = "https://api.github.com";
const USER_AGENT: &str = "stats.nodentity.xyz";
const MAX_PARAM: usize = 512;
pub(crate) const OFF: &str = "editing is off: github sign-in is not set up";
pub(crate) const NEEDED: &str = "sign in with github to edit";
pub(crate) const NOT_ALLOWED: &str = "that github account can't edit";
pub(crate) const EXPIRED: &str = "sign-in expired, try again";
const MISMATCH: &str = "sign-in was for another session, try again";
const GITHUB_FAILED: &str = "github sign-in failed, try again";
const SIGN_IN_FIRST: &str = "sign in first";
const OPEN_IN_A_TAB: &str = "open sign-in in a tab";
const PRE_AAD: &[u8] = b"stats-gh-pre";
const NONCE_LEN: usize = 24;
const PRE_PLAIN: usize = 72;
const PRE_LEN: usize = 150;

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
    state: [u8; 32],
    verifier: [u8; 32],
    issued: u64,
}

impl Pending {
    fn fresh(issued: u64) -> Pending {
        let mut p = Pending { state: [0; 32], verifier: [0; 32], issued };
        rand::rngs::OsRng.fill_bytes(&mut p.state);
        rand::rngs::OsRng.fill_bytes(&mut p.verifier);
        p
    }

    fn state(&self) -> String {
        stats_sessions::hex(&self.state)
    }

    fn verifier(&self) -> String {
        URL_SAFE_NO_PAD.encode(self.verifier)
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct Grant {
    pub(crate) id: u64,
    pub(crate) login: String,
    pub(crate) avatar_url: String,
    session: Option<[u8; 32]>,
    until: u64,
    renewed: u64,
    #[serde(default)]
    proof: String,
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
}

#[allow(dead_code)]
impl Editor {
    pub(crate) fn who(&self) -> String {
        match self {
            Editor::GitHub { login, .. } => format!("gh:{login}"),
        }
    }
}

#[derive(Debug)]
pub(crate) enum Finished {
    Denied { id: u64, login: String },
    Signed { token: String, grant: Grant },
}

pub(crate) struct GitHubGate {
    pub(crate) cfg: Config,
    spent: Mutex<HashMap<[u8; 32], Instant>>,
    grants: Mutex<HashMap<[u8; 32], Grant>>,
    http: reqwest::Client,
    file: Option<SessionFile>,
    clock: Clock,
    key: [u8; 32],
    pre_key: [u8; 32],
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

pub(crate) fn challenge(verifier: &str) -> String {
    URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()))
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
    read_cookie(headers, COOKIE, is_token)
}

fn pre_token(headers: &HeaderMap) -> Option<String> {
    read_cookie(headers, PRE_COOKIE, is_sealed)
}

fn is_sealed(t: &str) -> bool {
    t.len() == PRE_LEN && t.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

fn read_cookie(headers: &HeaderMap, name: &str, valid: fn(&str) -> bool) -> Option<String> {
    let prefix = format!("{name}=");
    headers
        .get_all(header::COOKIE)
        .iter()
        .filter_map(|v| v.to_str().ok())
        .flat_map(|line| line.split(';'))
        .filter_map(|kv| kv.trim().strip_prefix(prefix.as_str()))
        .find(|t| valid(t))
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

fn mac(key: &[u8], parts: &[&[u8]]) -> [u8; 32] {
    let mut m = <Hmac<Sha256> as Mac>::new_from_slice(key).expect("hmac takes any key");
    for p in parts {
        m.update(&(p.len() as u64).to_be_bytes());
        m.update(p);
    }
    m.finalize().into_bytes().into()
}

fn proof_of(key: &[u8; 32], hash: &[u8; 32], g: &Grant) -> String {
    let session = g.session.map(|s| s.to_vec()).unwrap_or_default();
    stats_sessions::hex(&mac(key, &[b"stats-gh-grant", hash, &g.id.to_be_bytes(), g.login.as_bytes(), g.avatar_url.as_bytes(), &session, &g.until.to_be_bytes(), &g.renewed.to_be_bytes()]))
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
    pub(crate) fn new(cfg: Config) -> GitHubGate {
        let http = reqwest::Client::builder().timeout(Duration::from_secs(10)).redirect(reqwest::redirect::Policy::none()).build().expect("an http client");
        let key = mac(cfg.client_secret.as_bytes(), &[b"stats-gh-grant-key"]);
        let pre_key = mac(cfg.client_secret.as_bytes(), &[b"stats-gh-pre-key"]);
        GitHubGate { cfg, spent: Mutex::default(), grants: Mutex::default(), http, file: None, clock: Clock::new(), key, pre_key }
    }

    fn seal(&self, p: &Pending) -> String {
        let mut plain = Vec::with_capacity(PRE_PLAIN);
        plain.extend_from_slice(&p.state);
        plain.extend_from_slice(&p.verifier);
        plain.extend_from_slice(&p.issued.to_be_bytes());
        let mut nonce = [0u8; NONCE_LEN];
        rand::rngs::OsRng.fill_bytes(&mut nonce);
        let sealed = XChaCha20Poly1305::new((&self.pre_key).into()).encrypt(XNonce::from_slice(&nonce), Payload { msg: &plain, aad: PRE_AAD }).expect("sealing a short cookie");
        let mut out = nonce.to_vec();
        out.extend_from_slice(&sealed);
        URL_SAFE_NO_PAD.encode(out)
    }

    fn open(&self, token: &str) -> Option<Pending> {
        let raw = URL_SAFE_NO_PAD.decode(token).ok()?;
        if raw.len() <= NONCE_LEN {
            return None;
        }
        let (nonce, sealed) = raw.split_at(NONCE_LEN);
        let plain = XChaCha20Poly1305::new((&self.pre_key).into()).decrypt(XNonce::from_slice(nonce), Payload { msg: sealed, aad: PRE_AAD }).ok()?;
        if plain.len() != PRE_PLAIN {
            return None;
        }
        Some(Pending { state: plain[..32].try_into().ok()?, verifier: plain[32..64].try_into().ok()?, issued: u64::from_be_bytes(plain[64..].try_into().ok()?) })
    }

    fn spent_guard(&self, now: Instant) -> std::sync::MutexGuard<'_, HashMap<[u8; 32], Instant>> {
        let mut s = self.spent.lock().unwrap_or_else(|e| e.into_inner());
        s.retain(|_, at| now.saturating_duration_since(*at) < STATE_TTL);
        s
    }

    fn sign(&self, hash: &[u8; 32], g: &mut Grant) {
        g.proof = proof_of(&self.key, hash, g);
    }

    fn sound(&self, hash: &[u8; 32], g: &Grant, at: u64) -> bool {
        let ttl = SESSION_TTL.as_secs();
        self.cfg.ready() && self.cfg.allows(g.id) && g.standalone() && g.until > at && g.until <= at + ttl && g.renewed <= at + ttl && same(proof_of(&self.key, hash, g).as_bytes(), g.proof.as_bytes())
    }

    pub(crate) fn with_store(mut self, dir: &Path) -> GitHubGate {
        let file = SessionFile::new(dir, FILE);
        let mut grants: HashMap<[u8; 32], Grant> = if self.clock.plausible() { file.load() } else { HashMap::new() };
        let read = grants.len();
        let now = self.clock.secs(Instant::now());
        let latest = now + SESSION_TTL.as_secs();
        for (k, g) in grants.iter_mut() {
            if g.until > latest && g.renewed <= latest && same(proof_of(&self.key, k, g).as_bytes(), g.proof.as_bytes()) {
                g.until = latest;
                self.sign(k, g);
            }
        }
        grants.retain(|k, g| self.sound(k, g, now));
        stats_sessions::trim(&mut grants, stats_sessions::MAX_SESSIONS, |_| true, |g| g.until);
        log::info!("{} stats github sign-in(s) kept from {}, {} dropped", grants.len(), file.path().display(), read - grants.len());
        self.grants = Mutex::new(grants);
        self.file = Some(file);
        if read > 0 {
            self.persist();
        }
        self
    }

    pub(crate) fn sign_in_file(&self) -> (&'static str, bool) {
        self.file.as_ref().map_or(("off", false), |f| (f.read_as(), f.exists()))
    }

    fn held(&self) -> std::sync::MutexGuard<'_, HashMap<[u8; 32], Grant>> {
        self.grants.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn persist(&self) -> bool {
        match &self.file {
            Some(file) => file.save(|| self.held().clone()),
            None => true,
        }
    }

    pub(crate) fn renew(&self, headers: &HeaderMap, now: Instant) -> Option<String> {
        let token = grant_token(headers)?;
        self.grant(headers, now)?;
        let at = self.clock.secs(now);
        let hash = digest(&token);
        let renewed = match self.held().get_mut(&hash) {
            Some(g) if at.saturating_sub(g.renewed) >= stats_sessions::RENEW_AFTER.as_secs() => {
                g.renewed = at;
                g.until = at + SESSION_TTL.as_secs();
                self.sign(&hash, g);
                true
            }
            _ => false,
        };
        renewed.then(|| {
            self.persist();
            token
        })
    }

    pub(crate) fn editing(&self, grant: Option<&Grant>) -> &'static str {
        match (self.cfg.ready(), grant) {
            (false, _) => "unconfigured",
            (true, Some(_)) => "on",
            (true, None) => "off",
        }
    }

    pub(crate) fn begin(&self, now: Instant) -> Result<(String, String), Refused> {
        if !self.cfg.ready() {
            return Err((StatusCode::FORBIDDEN, OFF));
        }
        let pending = Pending::fresh(self.clock.secs(now));
        let state = pending.state();
        let challenge = challenge(&pending.verifier());
        let pre = self.seal(&pending);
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

    #[cfg(test)]
    pub(crate) async fn finish(&self, pre: Option<&str>, code: &str, state: &str, now: Instant) -> Result<Finished, Refused> {
        self.settle(pre, code, state, now).await.0
    }

    async fn settle(&self, pre: Option<&str>, code: &str, state: &str, now: Instant) -> (Result<Finished, Refused>, bool) {
        let kept = |r: Refused| (Err(r), false);
        let ended = |r: Refused| (Err(r), true);
        if !self.cfg.ready() {
            return kept((StatusCode::FORBIDDEN, OFF));
        }
        if code.is_empty() || state.is_empty() || code.len() > MAX_PARAM || state.len() > MAX_PARAM {
            return kept((StatusCode::BAD_REQUEST, EXPIRED));
        }
        let Some(pre) = pre else {
            return kept((StatusCode::BAD_REQUEST, EXPIRED));
        };
        let Some(pending) = self.open(pre) else {
            return ended((StatusCode::BAD_REQUEST, EXPIRED));
        };
        let at = self.clock.secs(now);
        if pending.issued > at + SKEW || at.saturating_sub(pending.issued) >= STATE_TTL.as_secs() {
            return ended((StatusCode::BAD_REQUEST, EXPIRED));
        }
        if !same(pending.state().as_bytes(), state.as_bytes()) {
            return kept((StatusCode::BAD_REQUEST, MISMATCH));
        }
        if self.spent_guard(now).contains_key(&pending.state) {
            return ended((StatusCode::BAD_REQUEST, EXPIRED));
        }
        (self.exchange(code, pending.state, &pending.verifier(), now).await, true)
    }

    async fn exchange(&self, code: &str, once: [u8; 32], verifier: &str, now: Instant) -> Result<Finished, Refused> {
        let at = self.clock.secs(now);
        let form = [
            ("client_id", self.cfg.client_id.as_str()),
            ("client_secret", self.cfg.client_secret.as_str()),
            ("code", code),
            ("redirect_uri", self.cfg.callback.as_str()),
            ("code_verifier", verifier),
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
            return Ok(Finished::Denied { id: user.id, login: user.login });
        }
        if self.spent_guard(now).insert(once, now).is_some() {
            return Err((StatusCode::BAD_REQUEST, EXPIRED));
        }
        let mut grant = Grant { id: user.id, login: user.login, avatar_url: user.avatar_url.unwrap_or_default(), session: None, until: at + SESSION_TTL.as_secs(), renewed: at, proof: String::new() };
        let token = random_hex();
        let hash = digest(&token);
        self.sign(&hash, &mut grant);
        {
            let mut g = self.held();
            stats_sessions::trim(&mut g, stats_sessions::MAX_SESSIONS, |v| v.until > at, |v| v.until);
            g.insert(hash, grant.clone());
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
            if !self.sound(&key, &grant, at) {
                g.remove(&key);
                drop(g);
                log::info!("a stats github session ended: expired, off the allowlist or github sign-in is off");
                self.persist();
                return None;
            }
            grant
        };
        Some(grant)
    }

    pub(crate) fn standalone(&self, headers: &HeaderMap, now: Instant) -> Option<Grant> {
        if !self.cfg.ready() {
            return None;
        }
        self.grant(headers, now).filter(|g| g.standalone() && self.cfg.allows(g.id))
    }

    pub(crate) fn reader(&self, headers: &HeaderMap, now: Instant) -> bool {
        self.standalone(headers, now).is_some()
    }

    pub(crate) fn check(&self, headers: &HeaderMap, now: Instant) -> Result<Editor, Refused> {
        if !self.reader(headers, now) {
            return Err((StatusCode::UNAUTHORIZED, SIGN_IN_FIRST));
        }
        self.github_editor(headers, now)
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

    pub(crate) fn close(&self, headers: &HeaderMap) -> bool {
        let Some(t) = grant_token(headers) else { return true };
        if self.held().remove(&digest(&t)).is_none() {
            return true;
        }
        let saved = self.persist();
        if !saved {
            log::error!("a stats github sign-out is in memory only: the session file could not be written");
        }
        saved
    }

    pub(crate) fn status(&self, headers: &HeaderMap) -> Value {
        let now = Instant::now();
        let grant = if self.cfg.ready() { self.grant(headers, now).filter(|g| self.cfg.allows(g.id)) } else { None };
        let editing = self.editing(grant.as_ref());
        let level = if grant.is_some() { "edit" } else { "none" };
        let standalone = grant.as_ref().is_some_and(Grant::standalone);
        let github = grant.map(|g| json!({ "login": g.login, "avatar_url": g.avatar_url, "id": g.id }));
        json!({
            "github": github,
            "editing": editing,
            "standalone": standalone,
            "user": Value::Null,
            "level": level,
            "account": false,
        })
    }
}

pub(crate) async fn require_reader(State(gh): State<Arc<GitHubGate>>, req: Request, next: Next) -> Response {
    let now = Instant::now();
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
    let mut res = next.run(req).await;
    if !(res.status().is_success() || res.status().is_redirection()) {
        return res;
    }
    if !sets(&res, COOKIE) {
        if let Some(t) = gh.renew(&headers, Instant::now()) {
            res.headers_mut().append(header::SET_COOKIE, cookie(Some(&t)));
        }
    }
    res
}

#[allow(dead_code)]
pub(crate) async fn require_editor(State(gh): State<Arc<GitHubGate>>, mut req: Request, next: Next) -> Response {
    match gh.check(req.headers(), Instant::now()) {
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

fn page_navigation(headers: &HeaderMap) -> bool {
    let is = |name: &str, want: &str| headers.get(name).is_none_or(|v| v.to_str().is_ok_and(|v| v.eq_ignore_ascii_case(want)));
    let site = headers.get("sec-fetch-site").is_none_or(|v| v.to_str().is_ok_and(|v| v.eq_ignore_ascii_case("same-origin") || v.eq_ignore_ascii_case("none")));
    is("sec-fetch-dest", "document") && is("sec-fetch-mode", "navigate") && site
}

pub(crate) async fn start(State(gh): State<Arc<GitHubGate>>, headers: HeaderMap) -> Response {
    if !page_navigation(&headers) {
        return refuse(StatusCode::FORBIDDEN, OPEN_IN_A_TAB);
    }
    match gh.begin(Instant::now()) {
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
    let (done, ended) = gh.settle(pre.as_deref(), back.code.as_deref().unwrap_or(""), back.state.as_deref().unwrap_or(""), now).await;
    let mut res = match done {
        Ok(Finished::Denied { id, login }) => {
            log::warn!("stats github sign-in refused for {login} ({id}), not in STATS_GITHUB_ALLOWED_IDS");
            found("/?github=denied")
        }
        Ok(Finished::Signed { token, grant }) => {
            log::info!("stats github sign-in as {} ({})", grant.login, grant.id);
            let mut res = found("/");
            res.headers_mut().append(header::SET_COOKIE, cookie(Some(&token)));
            res
        }
        Err(refused) => answer(refused),
    };
    if ended {
        res.headers_mut().append(header::SET_COOKIE, pre_cookie(None));
    }
    res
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

pub(crate) async fn sign_out(State(gh): State<Arc<GitHubGate>>, headers: HeaderMap) -> Response {
    let mut res = logout(State(gh), headers).await;
    res.headers_mut().append(header::SET_COOKIE, monitor_gate::cookie("", 0));
    res
}

#[cfg(test)]
pub(crate) fn open_for_test(gh: &GitHubGate, session_token: Option<&str>, id: u64, login: &str) -> String {
    let token = random_hex();
    let at = gh.clock.secs(Instant::now());
    let hash = digest(&token);
    let mut grant = Grant { id, login: login.to_owned(), avatar_url: String::new(), session: session_token.map(digest), until: at + SESSION_TTL.as_secs(), renewed: at, proof: String::new() };
    gh.sign(&hash, &mut grant);
    gh.held().insert(hash, grant);
    gh.persist();
    token
}

#[cfg(test)]
impl GitHubGate {
    pub(crate) fn age(&self, token: &str, by: Duration) {
        let hash = digest(token);
        if let Some(g) = self.held().get_mut(&hash) {
            g.renewed -= by.as_secs();
            g.until -= by.as_secs();
            self.sign(&hash, g);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::routing::{get, post};
    use axum::Router;
    use std::sync::atomic::{AtomicUsize, Ordering};

    const BILLY: u64 = 19499098;

    fn good_verifier(v: &str) -> bool {
        (43..=128).contains(&v.len()) && v.bytes().all(|b| b.is_ascii_alphanumeric() || b"-._~".contains(&b))
    }

    fn config(allowed: &str) -> Config {
        Config::from_vars(Some("Iv-fake-client".into()), Some("pl-secret-github-gate-tests".into()), Some(allowed.into()), None)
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
        (GitHubGate::new(cfg), seen)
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

    fn begin(gh: &GitHubGate, now: Instant) -> (String, String, String) {
        let (url, pre) = gh.begin(now).unwrap();
        let q = query(&url);
        (q["state"].clone(), pre, q["code_challenge"].clone())
    }

    fn standalone_headers(grant: &str) -> HeaderMap {
        let mut h = HeaderMap::new();
        h.insert(header::COOKIE, HeaderValue::from_str(&format!("{COOKIE}={grant}")).unwrap());
        h
    }

    #[test]
    fn the_pre_cookie_is_host_only_http_only_secure_strict_and_ten_minutes() {
        assert_eq!(pre_cookie(Some("ab")).to_str().unwrap(), "__Host-stats_pre=ab; Path=/; Max-Age=600; HttpOnly; Secure; SameSite=Strict");
        assert_eq!(pre_cookie(None).to_str().unwrap(), "__Host-stats_pre=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Strict");
    }

    #[tokio::test]
    async fn the_verifier_reaches_github_and_matches_the_challenge() {
        let (gh, seen) = mocked("19499098", BILLY, "ZeroNerodaHero").await;
        let now = Instant::now();
        let (url, pre) = gh.begin(now).unwrap();
        assert!(url.starts_with("https://github.com/login/oauth/authorize?"));
        assert!(is_sealed(&pre));
        let q = query(&url);
        assert_eq!((q["client_id"].as_str(), q["code_challenge_method"].as_str(), q["scope"].as_str(), q["allow_signup"].as_str()), ("Iv-fake-client", "S256", "", "false"));
        assert_eq!(q["redirect_uri"], pct(CALLBACK));
        let Finished::Signed { token, grant } = gh.finish(Some(&pre), "pl-code-x1", &q["state"], now).await.unwrap() else { panic!("not signed in") };
        assert!(grant.standalone());
        let f = seen.form.lock().unwrap()[0].clone();
        assert_eq!(challenge(&f["code_verifier"]), q["code_challenge"]);
        assert!(good_verifier(&f["code_verifier"]));
        assert_eq!((f["code"].as_str(), f["redirect_uri"].as_str()), ("pl-code-x1", CALLBACK));
        assert_eq!(grant.id, BILLY);
        let h = standalone_headers(&token);
        assert!(gh.reader(&h, now));
        assert_eq!(gh.check(&h, now).unwrap(), Editor::GitHub { id: BILLY, login: "ZeroNerodaHero".into(), standalone: true });
        assert_eq!(
            gh.status(&h),
            json!({ "github": { "login": "ZeroNerodaHero", "avatar_url": "https://avatars.githubusercontent.com/u/1?v=4", "id": BILLY }, "editing": "on", "standalone": true, "user": null, "level": "edit", "account": false })
        );
        gh.close(&h);
        assert!(!gh.reader(&h, now));
        assert_eq!(gh.check(&h, now).unwrap_err().0, StatusCode::UNAUTHORIZED);
    }

    #[tokio::test]
    async fn states_are_one_time_and_expire() {
        let (gh, seen) = mocked("19499098", BILLY, "ZeroNerodaHero").await;
        let now = Instant::now();
        assert_eq!(gh.finish(Some(&random_hex()), "c", &random_hex(), now).await.unwrap_err().0, StatusCode::BAD_REQUEST);
        let (state, pre, _) = begin(&gh, now);
        assert_eq!(gh.finish(Some(&pre), "c", &state, now + STATE_TTL).await.unwrap_err(), (StatusCode::BAD_REQUEST, EXPIRED), "expired");
        let (state, pre, _) = begin(&gh, now);
        assert!(gh.finish(Some(&pre), "c", &state, now).await.is_ok());
        assert_eq!(gh.finish(Some(&pre), "c", &state, now).await.unwrap_err(), (StatusCode::BAD_REQUEST, EXPIRED), "gone after one try");
        assert_eq!(seen.form.lock().unwrap().len(), 1);
    }

    #[tokio::test]
    async fn states_are_bound_to_the_pre_login_cookie() {
        let (gh, seen) = mocked("19499098", BILLY, "ZeroNerodaHero").await;
        let now = Instant::now();
        let (state, pre, _) = begin(&gh, now);
        assert_eq!(gh.finish(None, "c", &state, now).await.unwrap_err(), (StatusCode::BAD_REQUEST, EXPIRED), "no pre cookie");
        assert_eq!(gh.finish(Some(&random_hex()), "c", &state, now).await.unwrap_err(), (StatusCode::BAD_REQUEST, EXPIRED), "another browser's");
        let (_, pre_b, _) = begin(&gh, now);
        assert_eq!(gh.finish(Some(&pre_b), "c", &state, now).await.unwrap_err(), (StatusCode::BAD_REQUEST, MISMATCH), "a state that is not this cookie's");
        assert_eq!(gh.finish(Some(&pre), "c", &random_hex(), now).await.unwrap_err(), (StatusCode::BAD_REQUEST, MISMATCH));
        assert!(seen.form.lock().unwrap().is_empty());
        assert!(matches!(gh.finish(Some(&pre), "c", &state, now).await.unwrap(), Finished::Signed { .. }), "failed tries do not spend the real one");
    }

    #[tokio::test]
    async fn a_tampered_expired_or_future_pre_cookie_is_refused_before_github_is_asked() {
        let (gh, seen) = mocked("19499098", BILLY, "ZeroNerodaHero").await;
        let now = Instant::now();
        let (state, pre, _) = begin(&gh, now);
        let mut raw = URL_SAFE_NO_PAD.decode(&pre).unwrap();
        for at in [0, NONCE_LEN, NONCE_LEN + 40, raw.len() - 1] {
            raw[at] ^= 1;
            assert_eq!(gh.finish(Some(&URL_SAFE_NO_PAD.encode(&raw)), "c", &state, now).await.unwrap_err(), (StatusCode::BAD_REQUEST, EXPIRED), "byte {at} flipped");
            raw[at] ^= 1;
        }
        assert_eq!(gh.finish(Some(&pre[..pre.len() - 4]), "c", &state, now).await.unwrap_err().1, EXPIRED, "cut short");
        assert_eq!(gh.finish(Some(&pre), "c", &state, now + STATE_TTL).await.unwrap_err().1, EXPIRED, "ten minutes on");
        let (ahead, ahead_pre, _) = begin(&gh, now + Duration::from_secs(SKEW + 5));
        assert_eq!(gh.finish(Some(&ahead_pre), "c", &ahead, now).await.unwrap_err().1, EXPIRED, "issued in the future");
        let rotated = GitHubGate::new(Config::from_vars(Some("Iv-fake-client".into()), Some("pl-secret-rotated".into()), Some("19499098".into()), None));
        assert_eq!(rotated.finish(Some(&pre), "c", &state, now).await.unwrap_err().1, EXPIRED, "another secret cannot open it");
        assert!(seen.form.lock().unwrap().is_empty());
        assert_eq!(seen.users.load(Ordering::SeqCst), 0);
        assert!(gh.finish(Some(&pre), "c", &state, now + STATE_TTL - Duration::from_secs(2)).await.is_ok(), "the real one still works");
    }

    #[tokio::test]
    async fn nothing_in_the_pre_cookie_is_readable_without_the_key() {
        let (gh, seen) = mocked("19499098", BILLY, "ZeroNerodaHero").await;
        let now = Instant::now();
        let (url, pre) = gh.begin(now).unwrap();
        let state = query(&url)["state"].clone();
        assert!(is_sealed(&pre), "{} chars", pre.len());
        assert!(gh.finish(Some(&pre), "c", &state, now).await.is_ok());
        let verifier = seen.form.lock().unwrap()[0]["code_verifier"].clone();
        let raw = URL_SAFE_NO_PAD.decode(&pre).unwrap();
        let hidden = [stats_sessions::unhex(&state).unwrap(), URL_SAFE_NO_PAD.decode(&verifier).unwrap(), gh.clock.secs(now).to_be_bytes().to_vec()];
        for secret in &hidden {
            assert!(!raw.windows(secret.len()).any(|w| w == secret.as_slice()));
        }
        assert!(!pre.contains(&state) && !pre.contains(&verifier));
        assert!(!url.contains(&verifier), "the verifier never travels in a url");
        let p = Pending::fresh(7);
        assert_ne!(gh.seal(&p), gh.seal(&p), "a fresh nonce each time");
    }

    #[tokio::test]
    async fn a_replayed_callback_makes_no_second_session() {
        let (gh, _) = mocked("19499098", BILLY, "ZeroNerodaHero").await;
        let now = Instant::now();
        let (state, pre, _) = begin(&gh, now);
        assert!(matches!(gh.finish(Some(&pre), "c", &state, now).await.unwrap(), Finished::Signed { .. }));
        for later in [0, 1, 300, 599] {
            assert_eq!(gh.finish(Some(&pre), "c", &state, now + Duration::from_secs(later)).await.unwrap_err(), (StatusCode::BAD_REQUEST, EXPIRED));
        }
        assert_eq!(gh.held().len(), 1);
        let (gh2, _) = mocked("19499098", BILLY, "ZeroNerodaHero").await;
        let gh2 = Arc::new(gh2);
        let (state, pre, _) = begin(&gh2, now);
        let runs: Vec<_> = (0..8).map(|_| {
            let (gh2, pre, state) = (gh2.clone(), pre.clone(), state.clone());
            tokio::spawn(async move { gh2.finish(Some(&pre), "c", &state, now).await.is_ok() })
        }).collect();
        let mut won = 0;
        for r in runs {
            won += usize::from(r.await.unwrap());
        }
        assert_eq!((won, gh2.held().len()), (1, 1), "racing replays still make one session");
    }

    #[tokio::test]
    async fn spent_states_are_forgotten_only_by_their_own_age() {
        let (gh, _) = mocked("19499098", BILLY, "ZeroNerodaHero").await;
        let now = Instant::now();
        let (state, pre, _) = begin(&gh, now);
        assert!(gh.finish(Some(&pre), "c", &state, now).await.is_ok());
        for _ in 0..2000 {
            let (u, _) = gh.begin(now).unwrap();
            assert!(gh.finish(None, "c", &query(&u)["state"], now).await.is_err());
        }
        assert_eq!(gh.spent_guard(now).len(), 1);
        assert!(gh.spent_guard(now + STATE_TTL).is_empty());
    }

    #[tokio::test]
    async fn an_id_off_the_allowlist_gets_no_session() {
        let (gh, _) = mocked("19499098", 42, "someone").await;
        let now = Instant::now();
        let (state, pre, _) = begin(&gh, now);
        assert!(matches!(gh.finish(Some(&pre), "c", &state, now).await.unwrap(), Finished::Denied { id: 42, .. }));
        assert!(gh.grants.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn a_session_tied_to_a_password_sign_in_is_refused_and_dropped() {
        let dir = crate::stats_sessions::scratch();
        let gh = GitHubGate::new(config("19499098")).with_store(&dir);
        let bound = open_for_test(&gh, Some(&random_hex()), BILLY, "ZeroNerodaHero");
        let alone = open_for_test(&gh, None, BILLY, "ZeroNerodaHero");
        let now = Instant::now();
        assert!(!gh.reader(&standalone_headers(&bound), now));
        assert!(gh.check(&standalone_headers(&bound), now).is_err());
        drop(gh);
        let again = GitHubGate::new(config("19499098")).with_store(&dir);
        assert_eq!(again.held().len(), 1, "only the github session is loaded");
        assert!(again.reader(&standalone_headers(&alone), now));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[tokio::test]
    async fn an_id_dropped_from_the_allowlist_loses_standalone_reads_and_writes_at_once() {
        let gh = GitHubGate::new(config("19499098"));
        let now = Instant::now();
        let alone = open_for_test(&gh, None, BILLY, "ZeroNerodaHero");
        assert!(gh.reader(&standalone_headers(&alone), now));
        let later = GitHubGate::new(config("42"));
        later.grants.lock().unwrap().extend(gh.grants.lock().unwrap().drain());
        assert!(!later.reader(&standalone_headers(&alone), now));
        assert_eq!(later.check(&standalone_headers(&alone), now).unwrap_err().0, StatusCode::UNAUTHORIZED);
        assert_eq!(later.status(&standalone_headers(&alone))["github"], Value::Null);
    }

    #[tokio::test]
    async fn a_github_sign_in_outlives_a_restart_and_ends_when_the_id_leaves_the_allowlist() {
        let dir = crate::stats_sessions::scratch();
        let gh = GitHubGate::new(config("19499098")).with_store(&dir);
        let alone = open_for_test(&gh, None, BILLY, "ZeroNerodaHero");
        let file = std::fs::read_to_string(dir.join(FILE)).unwrap();
        assert!(!file.contains(&alone));
        drop(gh);
        let now = Instant::now();
        let again = GitHubGate::new(config("19499098")).with_store(&dir);
        assert!(again.reader(&standalone_headers(&alone), now));
        assert!(again.check(&standalone_headers(&alone), now).is_ok());
        let dropped = GitHubGate::new(config("42")).with_store(&dir);
        assert!(!dropped.reader(&standalone_headers(&alone), now), "off the allowlist, out on the next request");
        assert!(dropped.check(&standalone_headers(&alone), now).is_err());
        assert!(dropped.renew(&standalone_headers(&alone), now + Duration::from_secs(2 * 86400)).is_none());
        let off = GitHubGate::new(Config::from_vars(None, None, None, None)).with_store(&dir);
        assert!(!off.reader(&standalone_headers(&alone), now), "github sign-in switched off");
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[tokio::test]
    async fn a_github_sign_in_slides_once_a_day_and_sign_out_ends_it_for_good() {
        let dir = crate::stats_sessions::scratch();
        let gh = GitHubGate::new(config("19499098")).with_store(&dir);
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
        assert!(!GitHubGate::new(config("19499098")).with_store(&dir).reader(&h, Instant::now()), "replayed after a restart");
        std::fs::remove_dir_all(dir).unwrap();
    }

    fn file_rows(dir: &Path) -> serde_json::Map<String, Value> {
        let v: Value = serde_json::from_slice(&std::fs::read(dir.join(FILE)).unwrap()).unwrap();
        v["sessions"].as_object().cloned().unwrap_or_default()
    }

    #[tokio::test]
    async fn a_planted_or_altered_record_is_refused_and_dropped() {
        let dir = crate::stats_sessions::scratch();
        let gh = GitHubGate::new(config("19499098")).with_store(&dir);
        let real = open_for_test(&gh, None, BILLY, "ZeroNerodaHero");
        drop(gh);
        let mut rows = file_rows(&dir);
        let planted = random_hex();
        let mut fake = rows.values().next().unwrap().clone();
        fake["until"] = json!(fake["until"].as_u64().unwrap());
        rows.insert(stats_sessions::hex(&digest(&planted)), fake);
        let longer = random_hex();
        let mut stretched = rows.values().next().unwrap().clone();
        stretched["until"] = json!(stretched["until"].as_u64().unwrap() + 86400);
        rows.insert(stats_sessions::hex(&digest(&longer)), stretched);
        std::fs::write(dir.join(FILE), serde_json::to_vec(&json!({ "v": 1, "sessions": rows })).unwrap()).unwrap();
        let now = Instant::now();
        let again = GitHubGate::new(config("19499098")).with_store(&dir);
        assert!(again.reader(&standalone_headers(&real), now));
        assert!(!again.reader(&standalone_headers(&planted), now), "a copied record under another token hash");
        assert!(!again.reader(&standalone_headers(&longer), now), "a record whose times were changed");
        assert_eq!(file_rows(&dir).len(), 1, "the bad ones left the file at start");
        let other = GitHubGate::new(Config::from_vars(Some("Iv-fake-client".into()), Some("pl-secret-rotated".into()), Some("19499098".into()), None)).with_store(&dir);
        assert!(!other.reader(&standalone_headers(&real), now), "a new client secret ends every session");
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[tokio::test]
    async fn a_refused_session_is_deleted_and_stays_gone_when_the_id_comes_back() {
        let dir = crate::stats_sessions::scratch();
        let gh = GitHubGate::new(config("19499098")).with_store(&dir);
        let alone = open_for_test(&gh, None, BILLY, "ZeroNerodaHero");
        drop(gh);
        let now = Instant::now();
        let dropped = GitHubGate::new(config("42")).with_store(&dir);
        assert!(!dropped.reader(&standalone_headers(&alone), now));
        assert!(file_rows(&dir).is_empty(), "off the allowlist, deleted");
        let back = GitHubGate::new(config("19499098")).with_store(&dir);
        assert!(!back.reader(&standalone_headers(&alone), now), "re-adding the id does not bring it back");
        let live = GitHubGate::new(config("19499098"));
        let t = open_for_test(&live, None, BILLY, "ZeroNerodaHero");
        let mut live = live;
        live.cfg.allowed = vec![42];
        assert!(!live.reader(&standalone_headers(&t), now));
        live.cfg.allowed = vec![BILLY];
        assert!(!live.reader(&standalone_headers(&t), now), "deleted on the first refused request");
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[tokio::test]
    async fn a_session_from_a_clock_far_ahead_is_expired() {
        let dir = crate::stats_sessions::scratch();
        let gh = GitHubGate::new(config("19499098")).with_store(&dir);
        let ahead = open_for_test(&gh, None, BILLY, "ZeroNerodaHero");
        let year = Duration::from_secs(365 * 86400);
        gh.age(&ahead, Duration::ZERO);
        {
            let hash = digest(&ahead);
            let mut held = gh.held();
            let g = held.get_mut(&hash).unwrap();
            g.until += year.as_secs();
            g.renewed += year.as_secs();
            g.proof = proof_of(&gh.key, &hash, g);
        }
        assert!(!gh.reader(&standalone_headers(&ahead), Instant::now()), "times past 30 days from now are refused");
        assert!(gh.held().is_empty());
        let late = open_for_test(&gh, None, BILLY, "ZeroNerodaHero");
        {
            let hash = digest(&late);
            let mut held = gh.held();
            let g = held.get_mut(&hash).unwrap();
            g.until += year.as_secs();
            g.proof = proof_of(&gh.key, &hash, g);
        }
        gh.persist();
        let at = Instant::now();
        let again = GitHubGate::new(config("19499098")).with_store(&dir);
        assert!(again.reader(&standalone_headers(&late), at), "an end too far ahead is cut to 30 days on load");
        assert!(!again.reader(&standalone_headers(&late), at + SESSION_TTL + Duration::from_secs(5)));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[tokio::test]
    async fn a_sign_out_that_cannot_be_written_holds_in_memory_and_says_so() {
        let dir = crate::stats_sessions::scratch();
        let gh = GitHubGate::new(config("19499098")).with_store(&dir);
        let t = open_for_test(&gh, None, BILLY, "ZeroNerodaHero");
        let h = standalone_headers(&t);
        std::fs::remove_dir_all(&dir).unwrap();
        std::fs::write(&dir, b"not a directory").unwrap();
        assert!(!gh.close(&h), "the write failed and close says so");
        assert!(!gh.reader(&h, Instant::now()), "the sign-out holds in memory");
        std::fs::remove_file(&dir).unwrap();
        let other = open_for_test(&gh, None, BILLY, "ZeroNerodaHero");
        assert!(GitHubGate::new(config("19499098")).with_store(&dir).reader(&standalone_headers(&other), Instant::now()));
        assert!(!GitHubGate::new(config("19499098")).with_store(&dir).reader(&h, Instant::now()), "the next good write carries the sign-out");
        std::fs::remove_dir_all(dir).unwrap();
    }

    fn from(ip: &str, fetch: Option<(&str, &str)>) -> HeaderMap {
        let mut h = HeaderMap::new();
        h.insert("x-forwarded-for", HeaderValue::from_str(ip).unwrap());
        if let Some((dest, mode)) = fetch {
            h.insert("sec-fetch-dest", HeaderValue::from_str(dest).unwrap());
            h.insert("sec-fetch-mode", HeaderValue::from_str(mode).unwrap());
        }
        h
    }

    async fn start_from(gh: &Arc<GitHubGate>, ip: &str, fetch: Option<(&str, &str)>) -> Response {
        start(State(gh.clone()), from(ip, fetch)).await
    }

    fn started(res: &Response) -> (String, String) {
        assert_eq!(res.status(), StatusCode::FOUND);
        let to = res.headers()[header::LOCATION].to_str().unwrap().to_owned();
        let line = res.headers()[header::SET_COOKIE].to_str().unwrap();
        let pre = line.strip_prefix(&format!("{PRE_COOKIE}=")).unwrap().split(';').next().unwrap().to_owned();
        assert_eq!(pre_cookie(Some(&pre)).to_str().unwrap(), line);
        (query(&to)["state"].clone(), pre)
    }

    #[tokio::test]
    async fn starts_from_the_owner_s_address_or_anywhere_cannot_stop_his_sign_in() {
        let (gh, _) = mocked("19499098", BILLY, "ZeroNerodaHero").await;
        let gh = Arc::new(gh);
        let now = Instant::now();
        let (state, pre) = started(&start_from(&gh, "2001:db8:1:2::1", Some(("document", "navigate"))).await);
        for i in 0..200 {
            started(&start_from(&gh, &format!("2001:db8:1:2::{:x}", i + 2), None).await);
            started(&start_from(&gh, "2001:db8:1:2::1", None).await);
        }
        for i in 0..1000 {
            started(&start_from(&gh, &format!("198.51.{}.{}", i / 250, i % 250 + 1), None).await);
        }
        assert!(gh.spent_guard(now).is_empty(), "a start keeps nothing on the server");
        assert!(matches!(gh.finish(Some(&pre), "c", &state, now).await.unwrap(), Finished::Signed { .. }));
    }

    #[tokio::test]
    async fn only_a_page_navigation_starts_a_sign_in() {
        let gh = Arc::new(GitHubGate::new(config("19499098")));
        for fetch in [("image", "no-cors"), ("script", "no-cors"), ("empty", "cors"), ("empty", "no-cors"), ("iframe", "navigate"), ("frame", "navigate"), ("document", "no-cors"), ("style", "no-cors")] {
            let res = start_from(&gh, "203.0.113.1", Some(fetch)).await;
            assert_eq!(res.status(), StatusCode::FORBIDDEN, "{fetch:?}");
            assert!(res.headers().get(header::SET_COOKIE).is_none() && res.headers().get(header::LOCATION).is_none(), "{fetch:?}");
        }
        let mut only_dest = HeaderMap::new();
        only_dest.insert("sec-fetch-dest", HeaderValue::from_static("image"));
        let res = start(State(gh.clone()), only_dest).await;
        assert!(res.status() == StatusCode::FORBIDDEN && res.headers().get(header::SET_COOKIE).is_none());
        started(&start_from(&gh, "203.0.113.1", Some(("document", "navigate"))).await);
        started(&start_from(&gh, "203.0.113.1", None).await);
    }

    #[tokio::test]
    async fn another_site_cannot_start_a_sign_in() {
        let gh = Arc::new(GitHubGate::new(config("19499098")));
        for site in ["cross-site", "same-site", "Cross-Site", ""] {
            let mut h = from("203.0.113.1", Some(("document", "navigate")));
            h.insert("sec-fetch-site", HeaderValue::from_str(site).unwrap());
            let res = start(State(gh.clone()), h).await;
            assert_eq!(res.status(), StatusCode::FORBIDDEN, "{site}");
            assert!(res.headers().get(header::SET_COOKIE).is_none() && res.headers().get(header::LOCATION).is_none(), "{site}");
        }
        for site in ["same-origin", "none"] {
            let mut h = from("203.0.113.1", Some(("document", "navigate")));
            h.insert("sec-fetch-site", HeaderValue::from_str(site).unwrap());
            started(&start(State(gh.clone()), h).await);
        }
        let mut only_site = HeaderMap::new();
        only_site.insert("sec-fetch-site", HeaderValue::from_static("cross-site"));
        assert_eq!(start(State(gh.clone()), only_site).await.status(), StatusCode::FORBIDDEN);
    }

    async fn finish_with(gh: &Arc<GitHubGate>, pre: Option<&str>, code: Option<&str>, state: Option<&str>) -> Response {
        let mut h = HeaderMap::new();
        if let Some(pre) = pre {
            h.insert(header::COOKIE, HeaderValue::from_str(&format!("{PRE_COOKIE}={pre}")).unwrap());
        }
        finish(State(gh.clone()), h, Query(Back { code: code.map(str::to_owned), state: state.map(str::to_owned) })).await
    }

    fn clears_pre(res: &Response) -> bool {
        res.headers().get_all(header::SET_COOKIE).iter().any(|v| v == pre_cookie(None))
    }

    async fn error_of(res: Response) -> (StatusCode, String) {
        let code = res.status();
        let body: Value = serde_json::from_slice(&axum::body::to_bytes(res.into_body(), 4096).await.unwrap()).unwrap();
        (code, body["error"].as_str().unwrap_or_default().to_owned())
    }

    #[tokio::test]
    async fn a_stray_finish_leaves_a_started_sign_in_alone() {
        let (gh, seen) = mocked("19499098", BILLY, "ZeroNerodaHero").await;
        let gh = Arc::new(gh);
        let (state, pre) = started(&start_from(&gh, "203.0.113.1", Some(("document", "navigate"))).await);
        for (code, st) in [(None, None), (Some("c"), None), (None, Some(state.as_str())), (Some(""), Some(""))] {
            let res = finish_with(&gh, Some(&pre), code, st).await;
            assert!(!clears_pre(&res), "{code:?} {st:?}");
            assert_eq!(error_of(res).await, (StatusCode::BAD_REQUEST, EXPIRED.to_owned()));
        }
        let made_up = random_hex();
        let bounced = bounce(FINISH, Some("c"), Some(&made_up));
        assert!(bounced.headers().get(header::SET_COOKIE).is_none());
        let res = finish_with(&gh, Some(&pre), Some("c"), Some(&made_up)).await;
        assert!(!clears_pre(&res));
        assert_eq!(error_of(res).await, (StatusCode::BAD_REQUEST, MISMATCH.to_owned()));
        let res = finish_with(&gh, None, Some("c"), Some(&state)).await;
        assert!(res.headers().get(header::SET_COOKIE).is_none(), "no cookie, nothing to clear");
        assert!(seen.form.lock().unwrap().is_empty());
        let res = finish_with(&gh, Some(&pre), Some("c"), Some(&state)).await;
        assert_eq!(res.status(), StatusCode::FOUND);
        assert!(clears_pre(&res), "a finished sign-in clears its cookie");
        assert!(res.headers().get_all(header::SET_COOKIE).iter().any(|v| v.as_bytes().starts_with(format!("{COOKIE}=").as_bytes())));
        let res = finish_with(&gh, Some(&pre), Some("c"), Some(&state)).await;
        assert!(clears_pre(&res) && res.status() == StatusCode::BAD_REQUEST, "a spent one is cleared");
    }

    #[tokio::test]
    async fn an_ended_sign_in_clears_its_cookie() {
        let (gh, _) = mocked("19499098", 42, "someone").await;
        let gh = Arc::new(gh);
        let (state, pre) = started(&start_from(&gh, "203.0.113.1", None).await);
        let res = finish_with(&gh, Some(&pre), Some("c"), Some(&state)).await;
        assert_eq!(res.headers()[header::LOCATION], "/?github=denied");
        assert!(clears_pre(&res), "refused after github answered");

        let mut cfg = config("19499098");
        cfg.token_url = "http://127.0.0.1:9/login/oauth/access_token".into();
        let down = Arc::new(GitHubGate::new(cfg));
        let (state, pre) = started(&start_from(&down, "203.0.113.1", None).await);
        let res = finish_with(&down, Some(&pre), Some("c"), Some(&state)).await;
        assert_eq!(res.status(), StatusCode::BAD_GATEWAY);
        assert!(clears_pre(&res), "github was asked and failed");

        let (state, pre) = started(&start_from(&gh, "203.0.113.1", None).await);
        let mut raw = URL_SAFE_NO_PAD.decode(&pre).unwrap();
        raw[NONCE_LEN + 3] ^= 1;
        let res = finish_with(&gh, Some(&URL_SAFE_NO_PAD.encode(&raw)), Some("c"), Some(&state)).await;
        assert!(clears_pre(&res), "a cookie that does not open");

        let old = gh.seal(&Pending::fresh(gh.clock.secs(Instant::now()) - STATE_TTL.as_secs() - 1));
        let res = finish_with(&gh, Some(&old), Some("c"), Some(&random_hex())).await;
        assert!(clears_pre(&res), "an expired cookie");
        assert_eq!(error_of(res).await, (StatusCode::BAD_REQUEST, EXPIRED.to_owned()));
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
        let gh = Arc::new(GitHubGate::new(config("19499098")));
        let edits = Router::new()
            .route("/api/monitor/thing", post(|axum::Extension(ed): axum::Extension<Editor>| async move { ed.who() }))
            .route_layer(axum::middleware::from_fn_with_state(gh.clone(), require_editor));
        let base = serve(edits).await;
        let url = format!("{base}/api/monitor/thing");
        let c = reqwest::Client::new();
        assert_eq!(c.post(&url).send().await.unwrap().status().as_u16(), 401);
        assert_eq!(status_of(&c, &url, &format!("{}={}", monitor_gate::COOKIE, random_hex())).await, 401, "a password cookie is nobody");
        let bound = open_for_test(&gh, Some(&random_hex()), BILLY, "ZeroNerodaHero");
        assert_eq!(status_of(&c, &url, &format!("{COOKIE}={bound}")).await, 401, "a session tied to a password sign-in is nobody");
        let alone = open_for_test(&gh, None, BILLY, "ZeroNerodaHero");
        let res = c.post(&url).header(header::COOKIE, format!("{COOKIE}={alone}")).send().await.unwrap();
        assert_eq!(res.status().as_u16(), 200);
        assert_eq!(res.text().await.unwrap(), "gh:ZeroNerodaHero");
        let stray = open_for_test(&gh, None, 42, "someone");
        assert_eq!(status_of(&c, &url, &format!("{COOKIE}={stray}")).await, 401);

        let off = Arc::new(GitHubGate::new(Config::from_vars(None, None, None, None)));
        let edits = Router::new().route("/api/monitor/thing", post(|| async { "done" })).route_layer(axum::middleware::from_fn_with_state(off.clone(), require_editor));
        let base = serve(edits).await;
        assert_eq!(off.status(&standalone_headers(&alone))["editing"], "unconfigured");
        off.grants.lock().unwrap().extend(gh.grants.lock().unwrap().clone());
        let res = c.post(format!("{base}/api/monitor/thing")).header(header::COOKIE, format!("{COOKIE}={alone}")).send().await.unwrap();
        assert_eq!(res.status().as_u16(), 401, "unconfigured means no github sessions at all");
        assert!(!off.reader(&standalone_headers(&alone), Instant::now()));
        assert!(off.begin(Instant::now()).is_err());
    }
}
