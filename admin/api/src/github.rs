use std::sync::Arc;
use std::time::Duration;

use axum::extract::{Query, State};
use axum::http::{header, HeaderMap, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use chrono::Utc;
use rand::rngs::OsRng;
use rand::RngCore;
use redis::aio::ConnectionManager;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

use crate::audit::line;
use crate::auth::{self, hash, is_token, new_token, same, Admin};
use crate::{private, with_cookie, App, Refusal};

pub(crate) const COOKIE: &str = "__Host-admin_gh";
pub(crate) const PRE_COOKIE: &str = "__Host-admin_pre";
pub(crate) const SESSION_SECS: u64 = 8 * 3600;
pub(crate) const STATE_SECS: u64 = 600;
pub(crate) const CALLBACK: &str = "https://admin.nodentity.xyz/api/github/callback";
pub(crate) const FINISH: &str = "/api/github/finish";
const AUTHORIZE_URL: &str = "https://github.com/login/oauth/authorize";
const TOKEN_URL: &str = "https://github.com/login/oauth/access_token";
const API_URL: &str = "https://api.github.com";
const USER_AGENT: &str = "admin.nodentity.xyz";
const MAX_PARAM: usize = 512;
const PROFILE_SECS: u64 = 24 * 3600;
const MISS_SECS: u64 = 600;
const LOOKUP_SECS: u64 = 4;
pub(crate) const STARTS_PER_WINDOW: i64 = 30;
#[cfg(test)]
const MAX_MEMORY: usize = 1000;

#[cfg(test)]
type Memory = Arc<std::sync::Mutex<std::collections::HashMap<String, (String, std::time::Instant)>>>;
pub(crate) const OFF: &str = "editing is off: github sign-in is not set up";
pub(crate) const NEEDED: &str = "sign in with github to edit";
pub(crate) const NOT_ALLOWED: &str = "that github account can't edit";
pub(crate) const EXPIRED: &str = "sign-in expired, try again";
pub(crate) const LOG_IN: &str = "log in needed";
pub(crate) const NOT_OWNER: &str = "only the owner can manage users";
const TOO_MANY: &str = "too many tries, wait a bit";
const MISMATCH: &str = "sign-in was for another session, try again";
const GITHUB_FAILED: &str = "github sign-in failed, try again";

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
        Config::from_vars(var("ADMIN_GITHUB_CLIENT_ID"), var("ADMIN_GITHUB_CLIENT_SECRET"), var("ADMIN_GITHUB_ALLOWED_IDS"), var("ADMIN_GITHUB_CALLBACK_URL"))
    }

    pub(crate) fn ready(&self) -> bool {
        !self.client_id.is_empty() && !self.client_secret.is_empty() && !self.allowed.is_empty()
    }

    pub(crate) fn allows(&self, id: u64) -> bool {
        self.allowed.contains(&id)
    }
}

#[derive(Clone)]
pub(crate) enum Kv {
    Redis(ConnectionManager),
    #[cfg(test)]
    Memory(Memory),
    #[cfg(test)]
    Broken,
}

impl Kv {
    #[cfg(test)]
    pub(crate) fn memory() -> Kv {
        Kv::Memory(Arc::default())
    }

    #[cfg(test)]
    fn held(map: &Memory) -> std::sync::MutexGuard<'_, std::collections::HashMap<String, (String, std::time::Instant)>> {
        let mut m = map.lock().unwrap_or_else(|e| e.into_inner());
        let now = std::time::Instant::now();
        m.retain(|_, (_, until)| *until > now);
        m
    }

    pub(crate) async fn put(&self, key: &str, value: &str, secs: u64) -> Result<(), redis::RedisError> {
        match self {
            Kv::Redis(r) => redis::cmd("SET").arg(key).arg(value).arg("EX").arg(secs).query_async(&mut r.clone()).await,
            #[cfg(test)]
            Kv::Memory(m) => {
                let mut m = Kv::held(m);
                if m.len() >= MAX_MEMORY {
                    if let Some(oldest) = m.iter().min_by_key(|(_, (_, until))| *until).map(|(k, _)| k.clone()) {
                        m.remove(&oldest);
                    }
                }
                m.insert(key.to_owned(), (value.to_owned(), std::time::Instant::now() + Duration::from_secs(secs)));
                Ok(())
            }
            #[cfg(test)]
            Kv::Broken => Err(std::io::Error::other("down").into()),
        }
    }

    pub(crate) async fn get(&self, key: &str) -> Result<Option<String>, redis::RedisError> {
        match self {
            Kv::Redis(r) => redis::cmd("GET").arg(key).query_async(&mut r.clone()).await,
            #[cfg(test)]
            Kv::Memory(m) => Ok(Kv::held(m).get(key).map(|(v, _)| v.clone())),
            #[cfg(test)]
            Kv::Broken => Err(std::io::Error::other("down").into()),
        }
    }

    async fn take(&self, key: &str) -> Result<Option<String>, redis::RedisError> {
        match self {
            Kv::Redis(r) => redis::cmd("GETDEL").arg(key).query_async(&mut r.clone()).await,
            #[cfg(test)]
            Kv::Memory(m) => Ok(Kv::held(m).remove(key).map(|(v, _)| v)),
            #[cfg(test)]
            Kv::Broken => Err(std::io::Error::other("down").into()),
        }
    }

    pub(crate) async fn bump(&self, key: &str, secs: u64) -> Result<i64, redis::RedisError> {
        match self {
            Kv::Redis(r) => {
                let (n, _): (i64, i64) = redis::pipe().atomic().cmd("INCR").arg(key).cmd("EXPIRE").arg(key).arg(secs).arg("NX").query_async(&mut r.clone()).await?;
                Ok(n)
            }
            #[cfg(test)]
            Kv::Memory(m) => {
                let mut m = Kv::held(m);
                let until = m.get(key).map(|(_, until)| *until).unwrap_or_else(|| std::time::Instant::now() + Duration::from_secs(secs));
                let n = m.get(key).and_then(|(v, _)| v.parse::<i64>().ok()).unwrap_or(0) + 1;
                m.insert(key.to_owned(), (n.to_string(), until));
                Ok(n)
            }
            #[cfg(test)]
            Kv::Broken => Err(std::io::Error::other("down").into()),
        }
    }

    pub(crate) async fn del(&self, key: &str) -> Result<(), redis::RedisError> {
        match self {
            Kv::Redis(r) => redis::cmd("DEL").arg(key).query_async(&mut r.clone()).await,
            #[cfg(test)]
            Kv::Memory(m) => {
                Kv::held(m).remove(key);
                Ok(())
            }
            #[cfg(test)]
            Kv::Broken => Err(std::io::Error::other("down").into()),
        }
    }
}

#[derive(Serialize, Deserialize)]
struct Pending {
    verifier: String,
    #[serde(default)]
    session: Option<String>,
    #[serde(default)]
    pre: String,
    created: i64,
    #[serde(default)]
    next: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub(crate) struct Grant {
    pub(crate) id: u64,
    pub(crate) login: String,
    pub(crate) avatar_url: String,
    #[serde(default)]
    session: Option<String>,
}

impl Grant {
    pub(crate) fn standalone(&self) -> bool {
        self.session.is_none()
    }

    pub(crate) fn actor(&self) -> String {
        format!("gh:{}", self.login)
    }
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
pub(crate) struct Profile {
    #[serde(default)]
    pub(crate) login: Option<String>,
    #[serde(default)]
    pub(crate) avatar_url: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Signer {
    pub(crate) id: u64,
    pub(crate) login: String,
}

#[derive(Clone, Debug)]
pub(crate) struct Editor {
    pub(crate) admin: Option<Admin>,
    pub(crate) github: Option<Signer>,
}

impl Editor {
    fn signed(admin: Option<Admin>, grant: Grant) -> Editor {
        Editor { admin: admin.filter(|_| !grant.standalone()), github: Some(Signer { id: grant.id, login: grant.login }) }
    }

    pub(crate) fn actor(&self) -> String {
        match (&self.github, &self.admin) {
            (Some(g), _) => format!("gh:{}", g.login),
            (None, Some(a)) => a.name.clone(),
            (None, None) => String::new(),
        }
    }

    pub(crate) fn who(&self) -> String {
        self.admin.as_ref().map(|a| a.name.clone()).unwrap_or_else(|| self.actor())
    }

    pub(crate) fn admin_id(&self) -> Option<uuid::Uuid> {
        self.admin.as_ref().and_then(|a| a.id)
    }

    pub(crate) fn stamp(&self, entry: &mut Value) {
        entry["github"] = json!(self.github.as_ref().map(|g| g.login.clone()));
        entry["github_id"] = json!(self.github.as_ref().map(|g| g.id));
        entry["admin"] = json!(self.admin.as_ref().map(|a| a.name.clone()));
    }
}

#[derive(Debug)]
pub(crate) enum Finished {
    Denied { id: u64, login: String, bound: bool },
    Signed { token: String, grant: Grant, next: Option<String> },
}

#[derive(Clone)]
pub(crate) struct GitHub {
    pub(crate) cfg: Arc<Config>,
    kv: Kv,
    http: reqwest::Client,
}

fn off() -> Refusal {
    Refusal(StatusCode::FORBIDDEN, OFF, "github")
}

fn needed() -> Refusal {
    Refusal(StatusCode::FORBIDDEN, NEEDED, "github")
}

fn bad(why: &'static str) -> Refusal {
    Refusal(StatusCode::BAD_REQUEST, why, "github")
}

fn failed(what: &str, e: impl std::fmt::Display) -> Refusal {
    log::warn!("github sign-in: {what}: {e}");
    Refusal(StatusCode::BAD_GATEWAY, GITHUB_FAILED, "github")
}

pub(crate) fn random_hex() -> String {
    new_token()
}

pub(crate) fn verifier() -> String {
    let mut bytes = [0u8; 32];
    OsRng.fill_bytes(&mut bytes);
    URL_SAFE_NO_PAD.encode(bytes)
}

pub(crate) fn challenge(verifier: &str) -> String {
    URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()))
}

fn good_verifier(v: &str) -> bool {
    (43..=128).contains(&v.len()) && v.bytes().all(|b| b.is_ascii_alphanumeric() || b"-._~".contains(&b))
}

pub(crate) fn pct(raw: &str) -> String {
    raw.bytes()
        .map(|b| if b.is_ascii_alphanumeric() || b"-._~".contains(&b) { (b as char).to_string() } else { format!("%{b:02X}") })
        .collect()
}

fn html_escape(raw: &str) -> String {
    raw.replace('&', "&amp;").replace('"', "&quot;").replace('<', "&lt;").replace('>', "&gt;").replace('\'', "&#39;")
}

fn state_key(state: &str) -> String {
    format!("adminsite:ghstate:{}", hash(state))
}

fn grant_key(token: &str) -> String {
    format!("adminsite:gh:{}", hash(token))
}

fn profile_key(id: u64) -> String {
    format!("adminsite:ghprofile:{id}")
}

fn starts_key(ip: &str) -> String {
    format!("adminsite:ghstarts:{}", hash(&auth::counted_as(ip)))
}

pub(crate) fn cookie(token: Option<&str>) -> String {
    match token {
        Some(t) => format!("{COOKIE}={t}; Path=/; Max-Age={SESSION_SECS}; HttpOnly; Secure; SameSite=Strict"),
        None => format!("{COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Strict"),
    }
}

pub(crate) fn pre_cookie(token: Option<&str>) -> String {
    match token {
        Some(t) => format!("{PRE_COOKIE}={t}; Path=/; Max-Age={STATE_SECS}; HttpOnly; Secure; SameSite=Strict"),
        None => format!("{PRE_COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Strict"),
    }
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

impl GitHub {
    pub(crate) fn new(cfg: Config, kv: Kv) -> GitHub {
        let http = reqwest::Client::builder().timeout(Duration::from_secs(10)).redirect(reqwest::redirect::Policy::none()).build().expect("an http client");
        GitHub { cfg: Arc::new(cfg), kv, http }
    }

    pub(crate) async fn begin(&self, session: Option<&str>, ip: &str) -> Result<(String, String), Refusal> {
        self.begin_to(session, ip, None).await
    }

    pub(crate) async fn begin_to(&self, session: Option<&str>, ip: &str, next: Option<&str>) -> Result<(String, String), Refusal> {
        if !self.cfg.ready() {
            return Err(off());
        }
        if self.kv.bump(&starts_key(ip), STATE_SECS).await? > STARTS_PER_WINDOW {
            return Err(Refusal(StatusCode::TOO_MANY_REQUESTS, TOO_MANY, "retry"));
        }
        let state = random_hex();
        let verifier = verifier();
        let pre = random_hex();
        let next = next.filter(|n| slot_of(n).is_some()).map(str::to_owned);
        let pending = Pending { verifier: verifier.clone(), session: session.map(str::to_owned), pre: hash(&pre), created: Utc::now().timestamp(), next };
        let body = serde_json::to_string(&pending).expect("json");
        self.kv.put(&state_key(&state), &body, STATE_SECS).await?;
        let to = format!(
            "{}?client_id={}&redirect_uri={}&state={}&code_challenge={}&code_challenge_method=S256&scope=&allow_signup=false",
            self.cfg.authorize_url,
            pct(&self.cfg.client_id),
            pct(&self.cfg.callback),
            pct(&state),
            pct(&challenge(&verifier)),
        );
        Ok((to, pre))
    }

    pub(crate) async fn finish(&self, session: Option<&str>, pre: Option<&str>, code: &str, state: &str) -> Result<Finished, Refusal> {
        if !self.cfg.ready() {
            return Err(off());
        }
        if code.is_empty() || state.is_empty() || code.len() > MAX_PARAM || state.len() > MAX_PARAM {
            return Err(bad(EXPIRED));
        }
        let Some(raw) = self.kv.take(&state_key(state)).await? else {
            return Err(bad(EXPIRED));
        };
        let Ok(pending) = serde_json::from_str::<Pending>(&raw) else {
            return Err(bad(EXPIRED));
        };
        if Utc::now().timestamp().saturating_sub(pending.created) > STATE_SECS as i64 {
            return Err(bad(EXPIRED));
        }
        let Some(pre) = pre else {
            return Err(bad(EXPIRED));
        };
        if !same(pending.pre.as_bytes(), hash(pre).as_bytes()) {
            return Err(bad(MISMATCH));
        }
        if let Some(want) = &pending.session {
            if !session.is_some_and(|s| same(want.as_bytes(), s.as_bytes())) {
                return Err(bad(MISMATCH));
            }
        }
        if !good_verifier(&pending.verifier) {
            return Err(bad(EXPIRED));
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
        let next = pending.next.clone().filter(|n| slot_of(n).is_some());
        let grant = Grant { id: user.id, login: user.login, avatar_url: user.avatar_url.unwrap_or_default(), session: pending.session };
        self.remember(grant.id, &Profile { login: Some(grant.login.clone()), avatar_url: Some(grant.avatar_url.clone()).filter(|u| !u.is_empty()) }, PROFILE_SECS).await;
        let token = new_token();
        self.kv.put(&grant_key(&token), &serde_json::to_string(&grant).expect("json"), SESSION_SECS).await?;
        Ok(Finished::Signed { token, grant, next })
    }

    async fn remember(&self, id: u64, profile: &Profile, secs: u64) {
        if let Err(e) = self.kv.put(&profile_key(id), &serde_json::to_string(profile).expect("json"), secs).await {
            log::warn!("github profile {id}: could not cache: {e}");
        }
    }

    async fn lookup(&self, id: u64) -> Option<Profile> {
        let res = self
            .http
            .get(format!("{}/user/{id}", self.cfg.api_url.trim_end_matches('/')))
            .header(header::ACCEPT, "application/vnd.github+json")
            .header(header::USER_AGENT, USER_AGENT)
            .timeout(Duration::from_secs(LOOKUP_SECS))
            .send()
            .await
            .inspect_err(|e| log::warn!("github profile {id}: {e}"))
            .ok()?;
        if !res.status().is_success() {
            log::warn!("github profile {id}: {}", res.status());
            return None;
        }
        let user: UserAnswer = res.json().await.inspect_err(|e| log::warn!("github profile {id}: {e}")).ok()?;
        (user.id == id).then(|| Profile { login: Some(user.login), avatar_url: user.avatar_url.filter(|u| !u.is_empty()) })
    }

    pub(crate) async fn profile(&self, id: u64) -> Profile {
        if let Ok(Some(raw)) = self.kv.get(&profile_key(id)).await {
            if let Ok(p) = serde_json::from_str::<Profile>(&raw) {
                return p;
            }
        }
        match self.lookup(id).await {
            Some(p) => {
                self.remember(id, &p, PROFILE_SECS).await;
                p
            }
            None => {
                let p = Profile::default();
                self.remember(id, &p, MISS_SECS).await;
                p
            }
        }
    }

    pub(crate) fn admin_ids(&self) -> Vec<u64> {
        if !self.cfg.ready() {
            return Vec::new();
        }
        let mut ids: Vec<u64> = Vec::new();
        for id in &self.cfg.allowed {
            if !ids.contains(id) {
                ids.push(*id);
            }
        }
        ids
    }

    pub(crate) async fn grant(&self, session: Option<&str>, headers: &HeaderMap) -> Result<Option<Grant>, Refusal> {
        let Some(token) = grant_token(headers) else { return Ok(None) };
        let Some(raw) = self.kv.get(&grant_key(&token)).await? else { return Ok(None) };
        let Ok(grant) = serde_json::from_str::<Grant>(&raw) else { return Ok(None) };
        let held = match (&grant.session, session) {
            (None, _) => true,
            (Some(want), Some(have)) => same(want.as_bytes(), have.as_bytes()),
            (Some(_), None) => false,
        };
        Ok(held.then_some(grant))
    }

    pub(crate) async fn standalone(&self, headers: &HeaderMap) -> Result<Option<Grant>, Refusal> {
        if !self.cfg.ready() {
            return Ok(None);
        }
        Ok(self.grant(None, headers).await?.filter(|g| g.standalone() && self.cfg.allows(g.id)))
    }

    pub(crate) async fn check(&self, session: Option<&str>, headers: &HeaderMap) -> Result<Grant, Refusal> {
        if !self.cfg.ready() {
            return Err(off());
        }
        let Some(grant) = self.grant(session, headers).await? else {
            return Err(needed());
        };
        if !self.cfg.allows(grant.id) {
            return Err(Refusal(StatusCode::FORBIDDEN, NOT_ALLOWED, "github"));
        }
        Ok(grant)
    }

    pub(crate) async fn rebind(&self, headers: &HeaderMap, session: &str) -> Result<Option<String>, Refusal> {
        let Some(old) = grant_token(headers) else { return Ok(None) };
        let Some(raw) = self.kv.get(&grant_key(&old)).await? else { return Ok(None) };
        let Ok(mut grant) = serde_json::from_str::<Grant>(&raw) else { return Ok(None) };
        if grant.standalone() {
            return Ok(None);
        }
        self.kv.del(&grant_key(&old)).await?;
        grant.session = Some(session.to_owned());
        let token = new_token();
        self.kv.put(&grant_key(&token), &serde_json::to_string(&grant).expect("json"), SESSION_SECS).await?;
        Ok(Some(token))
    }

    pub(crate) async fn close(&self, headers: &HeaderMap) -> Result<(), redis::RedisError> {
        match grant_token(headers) {
            Some(t) => self.kv.del(&grant_key(&t)).await,
            None => Ok(()),
        }
    }
}

pub(crate) fn login_needed() -> Refusal {
    Refusal(StatusCode::FORBIDDEN, LOG_IN, "login")
}

pub(crate) fn editor_from(admin: Option<Admin>, checked: Result<Grant, Refusal>) -> Result<Editor, Refusal> {
    match (admin, checked) {
        (_, Err(r)) if r.0 == StatusCode::SERVICE_UNAVAILABLE => Err(r),
        (Some(a), Err(_)) if a.edits() => Ok(Editor { admin: Some(a), github: None }),
        (None, Err(_)) => Err(login_needed()),
        (Some(_), Err(r)) => Err(r),
        (admin, Ok(grant)) => Ok(Editor::signed(admin, grant)),
    }
}

pub(crate) fn manager_from(admin: Option<Admin>, checked: Result<Grant, Refusal>) -> Result<Editor, Refusal> {
    match (admin, checked) {
        (_, Err(r)) if r.0 == StatusCode::SERVICE_UNAVAILABLE => Err(r),
        (None, Err(_)) => Err(login_needed()),
        (Some(_), Err(_)) => Err(not_owner()),
        (admin, Ok(grant)) => Ok(Editor::signed(admin, grant)),
    }
}

pub(crate) fn not_owner() -> Refusal {
    Refusal(StatusCode::FORBIDDEN, NOT_OWNER, "owner")
}

async fn checked(app: &App, headers: &HeaderMap) -> Result<(Option<Admin>, Result<Grant, Refusal>), Refusal> {
    let admin = auth::signed_in_as(app, headers).await?;
    let session = admin.as_ref().and_then(|_| auth::session_hash(headers));
    let checked = app.github.check(session.as_deref(), headers).await;
    Ok((admin, checked))
}

pub(crate) async fn editor(app: &App, headers: &HeaderMap) -> Result<Editor, Refusal> {
    let (admin, checked) = checked(app, headers).await?;
    editor_from(admin, checked)
}

pub(crate) async fn manager(app: &App, headers: &HeaderMap) -> Result<Editor, Refusal> {
    let (admin, checked) = checked(app, headers).await?;
    manager_from(admin, checked)
}

pub(crate) async fn counted(app: &App, headers: &HeaderMap, signed_in: bool) -> Result<Option<Grant>, Refusal> {
    if !app.github.cfg.ready() {
        return Ok(None);
    }
    let session = if signed_in { auth::session_hash(headers) } else { None };
    Ok(app.github.grant(session.as_deref(), headers).await?.filter(|g| app.github.cfg.allows(g.id)))
}

fn found(to: &str) -> Response {
    let mut res = StatusCode::FOUND.into_response();
    if let Ok(v) = HeaderValue::from_str(to) {
        res.headers_mut().insert(header::LOCATION, v);
    }
    private(res)
}

#[derive(Deserialize)]
pub(crate) struct StartQuery {
    #[serde(default)]
    next: Option<String>,
}

pub(crate) async fn start(State(app): State<App>, headers: HeaderMap, Query(q): Query<StartQuery>) -> Result<Response, Refusal> {
    let admin = auth::signed_in_as(&app, &headers).await?;
    let session = admin.as_ref().and_then(|_| auth::session_hash(&headers));
    let ip = auth::client_ip(&headers);
    let next = q.next.as_deref().filter(|n| slot_of(n).is_some());
    let (to, pre) = app.github.begin_to(session.as_deref(), &ip, next).await?;
    match &admin {
        Some(a) => log::info!("{} starts github sign-in to edit from {ip}", a.name),
        None => log::info!("github sign-in starts from {ip}"),
    }
    Ok(with_cookie(found(&to), &pre_cookie(Some(&pre))))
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

pub(crate) async fn finish(State(app): State<App>, headers: HeaderMap, Query(back): Query<Back>) -> Response {
    let res = match finished(&app, &headers, &back).await {
        Ok(res) => res,
        Err(r) => r.into_response(),
    };
    with_cookie(res, &pre_cookie(None))
}

fn mode(bound: bool) -> &'static str {
    if bound {
        "bound"
    } else {
        "standalone"
    }
}

async fn finished(app: &App, headers: &HeaderMap, back: &Back) -> Result<Response, Refusal> {
    let admin = auth::signed_in_as(app, headers).await?;
    let session = admin.as_ref().and_then(|_| auth::session_hash(headers));
    let pre = pre_token(headers);
    let done = app.github.finish(session.as_deref(), pre.as_deref(), back.code.as_deref().unwrap_or(""), back.state.as_deref().unwrap_or("")).await?;
    match done {
        Finished::Denied { id, login, bound } => {
            let admin = admin.filter(|_| bound);
            log::warn!("github account {login} ({id}) is not in ADMIN_GITHUB_ALLOWED_IDS ({})", mode(bound));
            let mut entry = line(&admin.as_ref().map(|a| a.name.clone()).unwrap_or_default(), headers, "github.denied");
            entry["github"] = json!(login);
            entry["github_id"] = json!(id);
            entry["mode"] = json!(mode(bound));
            app.audit.try_write(&entry).await;
            Ok(found("/?github=denied"))
        }
        Finished::Signed { token, grant, next } => {
            let bound = !grant.standalone();
            let admin = admin.filter(|_| bound);
            log::info!("github sign-in as {} ({}), {}", grant.login, grant.id, mode(bound));
            let mut entry = line(&admin.as_ref().map(|a| a.name.clone()).unwrap_or_else(|| grant.actor()), headers, "github.signin");
            entry["github"] = json!(grant.login);
            entry["github_id"] = json!(grant.id);
            entry["mode"] = json!(mode(bound));
            entry["admin"] = json!(admin.map(|a| a.name));
            app.audit.try_write(&entry).await;
            let to = next.filter(|n| slot_of(&n).is_some()).unwrap_or_else(|| "/".into());
            Ok(with_cookie(found(&to), &cookie(Some(&token))))
        }
    }
}

fn slot_of(next: &str) -> Option<&'static str> {
    match next {
        "/api/github/slot-start?slot=alpha" => Some("alpha"),
        "/api/github/slot-start?slot=beta" => Some("beta"),
        "/api/github/slot-start?slot=charlie" => Some("charlie"),
        _ => None,
    }
}

fn preview_slot(slot: &str) -> Option<&'static str> {
    match slot {
        "alpha" => Some("alpha"),
        "beta" => Some("beta"),
        "charlie" => Some("charlie"),
        _ => None,
    }
}

fn handoff_key(code: &str) -> String {
    format!("slotgate:code:{:x}", Sha256::digest(code.as_bytes()))
}

#[derive(Deserialize)]
pub(crate) struct SlotQuery {
    #[serde(default)]
    slot: String,
}

pub(crate) async fn slot_start(State(app): State<App>, headers: HeaderMap, Query(q): Query<SlotQuery>) -> Result<Response, Refusal> {
    let Some(slot) = preview_slot(&q.slot) else {
        return Err(bad("bad slot"));
    };
    if !app.github.cfg.ready() {
        return Err(off());
    }
    let grant = app.github.grant(None, &headers).await?.filter(|g| app.github.cfg.allows(g.id));
    let Some(grant) = grant else {
        let next = format!("/api/github/slot-start?slot={slot}");
        return Ok(found(&format!("/api/github/start?next={}", pct(&next))));
    };
    let code = random_hex();
    let body = json!({ "slot": slot, "id": grant.id }).to_string();
    if app.github.kv.put(&handoff_key(&code), &body, 60).await.is_err() {
        return Err(Refusal(StatusCode::FORBIDDEN, "closed", "github"));
    }
    Ok(found(&format!("https://{slot}.nodentity.xyz/_slot/finish?code={code}")))
}

pub(crate) async fn logout(State(app): State<App>, headers: HeaderMap) -> Result<Response, Refusal> {
    let grant = app.github.grant(None, &headers).await?;
    app.github.close(&headers).await?;
    if let Some(g) = grant {
        let mut entry = line(&g.actor(), &headers, "logout");
        entry["github"] = json!(g.login);
        entry["github_id"] = json!(g.id);
        app.audit.try_write(&entry).await;
    }
    Ok(with_cookie(StatusCode::NO_CONTENT.into_response(), &cookie(None)))
}

#[cfg(test)]
pub(crate) async fn open_for_test(gh: &GitHub, session: Option<&str>, id: u64, login: &str) -> String {
    let grant = Grant { id, login: login.to_owned(), avatar_url: String::new(), session: session.map(str::to_owned) };
    let token = new_token();
    gh.kv.put(&grant_key(&token), &serde_json::to_string(&grant).unwrap(), SESSION_SECS).await.unwrap();
    token
}

#[cfg(test)]
pub(crate) async fn profile_for_test(gh: &GitHub, id: u64, login: &str, avatar_url: &str) {
    gh.remember(id, &Profile { login: Some(login.to_owned()), avatar_url: Some(avatar_url.to_owned()) }, PROFILE_SECS).await;
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::accounts::Level;
    use std::collections::HashMap;
    use std::sync::Mutex;
    use axum::routing::{get, post, put};
    use axum::{Json, Router};
    use std::sync::atomic::{AtomicUsize, Ordering};

    const BILLY: u64 = 19499098;

    #[tokio::test]
    #[ignore]
    async fn a_count_always_ends_also_one_left_without_an_end() {
        let url = std::env::var("ADMIN_TEST_REDIS_URL").unwrap();
        let mut r = ConnectionManager::new(redis::Client::open(url).unwrap()).await.unwrap();
        let kv = Kv::Redis(r.clone());
        let key = format!("adminsite:fails:pl-{}", random_hex());
        let _: () = redis::cmd("SET").arg(&key).arg(10).query_async(&mut r).await.unwrap();
        assert_eq!(kv.bump(&key, 600).await.unwrap(), 11);
        let _: () = redis::cmd("EXPIRE").arg(&key).arg(100).query_async(&mut r).await.unwrap();
        assert_eq!(kv.bump(&key, 600).await.unwrap(), 12);
        let left: i64 = redis::cmd("TTL").arg(&key).query_async(&mut r).await.unwrap();
        assert!((1..=100).contains(&left), "{left}");
        kv.del(&key).await.unwrap();
    }

    fn placeholder(tag: &str) -> String {
        format!("pl-{tag}-{}", random_hex())
    }

    fn config(allowed: &str) -> Config {
        Config::from_vars(Some("Iv-fake-client".into()), Some(placeholder("secret")), Some(allowed.into()), None)
    }

    fn session() -> String {
        hash(&random_hex())
    }

    fn with_grant(token: &str) -> HeaderMap {
        let mut h = HeaderMap::new();
        h.insert(header::COOKIE, HeaderValue::from_str(&format!("admin_session=x; {COOKIE}={token}")).unwrap());
        h
    }

    #[derive(Clone, Default)]
    struct Seen {
        form: Arc<Mutex<Vec<HashMap<String, String>>>>,
        users: Arc<AtomicUsize>,
    }

    async fn mock(id: u64, login: &'static str) -> (String, Seen) {
        let seen = Seen::default();
        let s1 = seen.clone();
        let s2 = seen.clone();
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
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        (format!("http://{addr}"), seen)
    }

    async fn mocked(allowed: &str, id: u64, login: &'static str) -> (GitHub, Seen) {
        let (base, seen) = mock(id, login).await;
        let mut cfg = config(allowed);
        cfg.token_url = format!("{base}/login/oauth/access_token");
        cfg.api_url = base;
        (GitHub::new(cfg, Kv::memory()), seen)
    }

    fn query(url: &str) -> HashMap<String, String> {
        url.split_once('?').unwrap().1.split('&').map(|kv| kv.split_once('=').map(|(k, v)| (k.to_owned(), v.to_owned())).unwrap_or((kv.to_owned(), String::new()))).collect()
    }

    fn unpct(s: &str) -> String {
        let b = s.as_bytes();
        let mut out = Vec::new();
        let mut i = 0;
        while i < b.len() {
            if b[i] == b'%' {
                out.push(u8::from_str_radix(&s[i + 1..i + 3], 16).unwrap());
                i += 3;
            } else {
                out.push(b[i]);
                i += 1;
            }
        }
        String::from_utf8(out).unwrap()
    }

    #[test]
    fn the_allowlist_takes_only_numeric_ids() {
        assert_eq!(allowlist("19499098"), [BILLY]);
        assert_eq!(allowlist(" 19499098 , ,42,,"), [BILLY, 42]);
        assert_eq!(allowlist("ZeroNerodaHero, 7, -3, +5, 1e3, 0x10, 0, 12a"), [7]);
        assert!(allowlist("").is_empty());
        let cfg = config("ZeroNerodaHero");
        assert!(!cfg.ready(), "usernames never count");
        let cfg = config("19499098");
        assert!(cfg.allows(BILLY) && !cfg.allows(42));
    }

    #[test]
    fn not_configured_unless_id_secret_and_allowlist_are_all_set() {
        assert!(!Config::from_vars(None, None, None, None).ready());
        assert!(!Config::from_vars(Some("Iv-fake-client".into()), None, Some("1".into()), None).ready());
        assert!(!Config::from_vars(None, Some(placeholder("secret")), Some("1".into()), None).ready());
        assert!(!Config::from_vars(Some("Iv-fake-client".into()), Some(placeholder("secret")), Some(" ".into()), None).ready());
        assert!(Config::from_vars(Some("Iv-fake-client".into()), Some(placeholder("secret")), Some("1".into()), None).ready());
        assert_eq!(Config::from_vars(None, None, None, None).callback, CALLBACK);
        assert_eq!(Config::from_vars(None, None, None, Some("http://127.0.0.1:9/cb".into())).callback, "http://127.0.0.1:9/cb");
    }

    #[test]
    fn a_slot_return_is_one_of_three_paths() {
        assert_eq!(slot_of("/api/github/slot-start?slot=alpha"), Some("alpha"));
        assert_eq!(slot_of("/api/github/slot-start?slot=beta"), Some("beta"));
        assert_eq!(slot_of("/api/github/slot-start?slot=charlie"), Some("charlie"));
        assert_eq!(slot_of("/api/github/slot-start?slot=main"), None);
        assert_eq!(slot_of("/api/github/slot-start?slot=alpha&next=https://evil.example"), None);
        assert_eq!(slot_of("https://evil.example/api/github/slot-start?slot=alpha"), None);
    }

    #[test]
    fn the_cookie_is_host_only_http_only_secure_and_strict() {
        let c = cookie(Some("ab"));
        assert!(c.starts_with("__Host-admin_gh=ab;"));
        for part in ["Path=/", "HttpOnly", "Secure", "SameSite=Strict", "Max-Age=28800"] {
            assert!(c.split("; ").any(|p| p == part), "{c} has no {part}");
        }
        assert!(!c.to_lowercase().contains("domain"));
        let gone = cookie(None);
        assert!(gone.starts_with("__Host-admin_gh=;") && gone.contains("Max-Age=0") && gone.contains("Path=/") && gone.contains("Secure") && !gone.to_lowercase().contains("domain"));
    }

    const IP: &str = "10.9.9.7";

    async fn begin(gh: &GitHub, s: Option<&str>) -> (String, String, String) {
        let (url, pre) = gh.begin(s, IP).await.unwrap();
        let q = query(&url);
        (unpct(&q["state"]), pre, q["code_challenge"].clone())
    }

    fn with_pre(pre: &str) -> HeaderMap {
        let mut h = HeaderMap::new();
        h.insert(header::COOKIE, HeaderValue::from_str(&format!("{PRE_COOKIE}={pre}")).unwrap());
        h
    }

    #[test]
    fn the_pre_cookie_is_host_only_http_only_secure_strict_and_short() {
        let c = pre_cookie(Some("ab"));
        assert!(c.starts_with("__Host-admin_pre=ab;"));
        for part in ["Path=/", "HttpOnly", "Secure", "SameSite=Strict", "Max-Age=600"] {
            assert!(c.split("; ").any(|p| p == part), "{c} has no {part}");
        }
        assert!(!c.to_lowercase().contains("domain"));
        let gone = pre_cookie(None);
        assert!(gone.starts_with("__Host-admin_pre=;") && gone.contains("Max-Age=0"));
        let tok = random_hex();
        assert_eq!(pre_token(&with_pre(&tok)), Some(tok));
        assert_eq!(pre_token(&with_pre("short")), None);
    }

    #[tokio::test]
    async fn start_redirects_to_github_with_pkce_and_no_scope() {
        let gh = GitHub::new(config("19499098"), Kv::memory());
        let (url, pre) = gh.begin(None, IP).await.unwrap();
        assert!(is_token(&pre));
        assert!(url.starts_with("https://github.com/login/oauth/authorize?"));
        let q = query(&url);
        assert_eq!(q["client_id"], "Iv-fake-client");
        assert_eq!(unpct(&q["redirect_uri"]), CALLBACK);
        assert_eq!(q["code_challenge_method"], "S256");
        assert_eq!(q["scope"], "");
        assert_eq!(q["allow_signup"], "false");
        assert_eq!(q["state"].len(), 64);
        assert_eq!(q["code_challenge"].len(), 43);
        assert!(!url.contains("secret"));
    }

    #[tokio::test]
    async fn not_configured_refuses_start_finish_and_edits() {
        let gh = GitHub::new(Config::from_vars(None, None, Some("19499098".into()), None), Kv::memory());
        assert_eq!(gh.begin(Some(&session()), IP).await.unwrap_err().1, OFF);
        assert_eq!(gh.begin(None, IP).await.unwrap_err().1, OFF);
        assert_eq!(gh.finish(Some(&session()), Some(&random_hex()), "c", "s").await.unwrap_err().1, OFF);
        assert_eq!(gh.finish(None, Some(&random_hex()), "c", "s").await.unwrap_err().1, OFF);
        let s = session();
        let token = open_for_test(&gh, Some(&s), BILLY, "ZeroNerodaHero").await;
        let err = gh.check(Some(&s), &with_grant(&token)).await.unwrap_err();
        assert_eq!((err.0, err.1), (StatusCode::FORBIDDEN, OFF));
        assert_eq!(crate::editing(gh.cfg.ready(), false, false), "unconfigured");
        let alone = open_for_test(&gh, None, BILLY, "ZeroNerodaHero").await;
        assert!(gh.standalone(&with_grant(&alone)).await.unwrap().is_none(), "no github sessions at all while unconfigured");
        let err = editor_from(None, gh.check(None, &with_grant(&alone)).await).unwrap_err();
        assert_eq!((err.0, err.1), (StatusCode::FORBIDDEN, LOG_IN));
    }

    #[tokio::test]
    async fn the_verifier_is_sent_and_matches_the_challenge_and_an_allowlisted_id_gets_a_session() {
        let (gh, seen) = mocked("19499098", BILLY, "ZeroNerodaHero").await;
        let s = session();
        let (url, pre) = gh.begin(Some(&s), IP).await.unwrap();
        let q = query(&url);
        let state = unpct(&q["state"]);
        let Finished::Signed { token, grant, next } = gh.finish(Some(&s), Some(&pre), "pl-code-x1", &state).await.unwrap() else { panic!("not signed in") };
        assert!(next.is_none());
        assert!(!grant.standalone(), "started with a password session, so bound to it");
        let forms = seen.form.lock().unwrap().clone();
        assert_eq!(forms.len(), 1);
        let f = &forms[0];
        assert_eq!(f["client_id"], "Iv-fake-client");
        assert_eq!(f["code"], "pl-code-x1");
        assert_eq!(f["redirect_uri"], CALLBACK);
        assert!(f["client_secret"].starts_with("pl-secret-"));
        assert!(good_verifier(&f["code_verifier"]));
        assert_eq!(challenge(&f["code_verifier"]), q["code_challenge"]);
        assert_eq!((grant.id, grant.login.as_str()), (BILLY, "ZeroNerodaHero"));
        assert!(is_token(&token));
        let got = gh.check(Some(&s), &with_grant(&token)).await.unwrap();
        assert_eq!(got.id, BILLY);
        assert_eq!(crate::editing(gh.cfg.ready(), true, false), "on");
        let other = session();
        assert_eq!(gh.check(Some(&other), &with_grant(&token)).await.unwrap_err().1, NEEDED, "bound to its password session");
        assert_eq!(gh.check(None, &with_grant(&token)).await.unwrap_err().1, NEEDED);
        assert!(gh.standalone(&with_grant(&token)).await.unwrap().is_none(), "a bound session never reads on its own");
        assert!(gh.kv.get(&grant_key(&token)).await.unwrap().unwrap().contains("ZeroNerodaHero"));
        assert!(!gh.kv.get(&grant_key(&token)).await.unwrap().unwrap().contains("pl-token-x1"), "the github token is not kept");
        gh.close(&with_grant(&token)).await.unwrap();
        assert_eq!(gh.check(Some(&s), &with_grant(&token)).await.unwrap_err().1, NEEDED);
    }

    #[tokio::test]
    async fn a_github_sign_in_caches_the_login_and_avatar_for_the_admins_list() {
        let (gh, _) = mocked("19499098, 19499098, 42", BILLY, "ZeroNerodaHero").await;
        assert_eq!(gh.admin_ids(), [BILLY, 42], "each id once");
        assert_eq!(gh.profile(42).await, Profile::default(), "a failed lookup falls back to nothing");
        let (state, pre, _) = begin(&gh, None).await;
        assert!(matches!(gh.finish(None, Some(&pre), "pl-code-x1", &state).await.unwrap(), Finished::Signed { .. }));
        assert_eq!(gh.profile(BILLY).await, Profile { login: Some("ZeroNerodaHero".into()), avatar_url: Some("https://avatars.githubusercontent.com/u/1?v=4".into()) });
        let off = GitHub::new(Config::from_vars(None, None, Some("19499098".into()), None), Kv::memory());
        assert!(off.admin_ids().is_empty(), "nobody gets in by github while it is off");
    }

    #[tokio::test]
    async fn a_profile_lookup_reads_the_public_user_by_id() {
        let app = axum::Router::new().route(
            "/user/{id}",
            get(|axum::extract::Path(id): axum::extract::Path<u64>| async move { Json(json!({ "id": id, "login": "ZeroNerodaHero", "avatar_url": "https://avatars.githubusercontent.com/u/19499098?v=4" })) }),
        );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        let mut cfg = config("19499098");
        cfg.api_url = format!("http://{addr}");
        let gh = GitHub::new(cfg, Kv::memory());
        let want = Profile { login: Some("ZeroNerodaHero".into()), avatar_url: Some("https://avatars.githubusercontent.com/u/19499098?v=4".into()) };
        assert_eq!(gh.profile(BILLY).await, want);
        assert!(gh.kv.get(&profile_key(BILLY)).await.unwrap().unwrap().contains("ZeroNerodaHero"), "cached");
    }

    #[tokio::test]
    async fn an_id_off_the_allowlist_is_denied_without_a_session() {
        let (gh, _) = mocked("19499098", 42, "someone").await;
        let s = session();
        let (state, pre, _) = begin(&gh, Some(&s)).await;
        assert!(matches!(gh.finish(Some(&s), Some(&pre), "pl-code-x1", &state).await.unwrap(), Finished::Denied { id: 42, bound: true, .. }));
        let (state, pre, _) = begin(&gh, None).await;
        assert!(matches!(gh.finish(None, Some(&pre), "pl-code-x1", &state).await.unwrap(), Finished::Denied { id: 42, bound: false, .. }));
        let Kv::Memory(m) = &gh.kv else { panic!() };
        assert!(!m.lock().unwrap().keys().any(|k| k.starts_with("adminsite:gh:")), "no session is kept for a stranger");
        let token = open_for_test(&gh, Some(&s), 42, "someone").await;
        let err = gh.check(Some(&s), &with_grant(&token)).await.unwrap_err();
        assert_eq!((err.0, err.1), (StatusCode::FORBIDDEN, NOT_ALLOWED));
    }

    #[tokio::test]
    async fn an_allowlisted_id_from_the_login_screen_gets_a_standalone_session_that_reads_and_writes() {
        let (gh, seen) = mocked("19499098", BILLY, "ZeroNerodaHero").await;
        let (state, pre, challenged) = begin(&gh, None).await;
        let Finished::Signed { token, grant, next } = gh.finish(None, Some(&pre), "pl-code-x1", &state).await.unwrap() else { panic!("not signed in") };
        assert!(next.is_none());
        assert!(grant.standalone());
        assert_eq!(challenge(&seen.form.lock().unwrap()[0]["code_verifier"]), challenged);
        let h = with_grant(&token);
        assert_eq!(gh.standalone(&h).await.unwrap().unwrap().id, BILLY, "reads");
        let ed = editor_from(None, gh.check(None, &h).await).unwrap();
        assert_eq!((ed.github.clone(), ed.admin.is_none(), ed.who()), (Some(Signer { id: BILLY, login: "ZeroNerodaHero".into() }), true, "gh:ZeroNerodaHero".to_owned()), "writes");
        let mut entry = json!({});
        ed.stamp(&mut entry);
        assert_eq!(entry, json!({ "github": "ZeroNerodaHero", "github_id": BILLY, "admin": null }));
        let someone = env_admin();
        let ed = editor_from(Some(someone), gh.check(Some(&session()), &h).await).unwrap();
        assert!(ed.admin.is_none(), "a standalone session never borrows a password admin's name");
        assert_eq!(gh.rebind(&h, &session()).await.unwrap(), None, "a standalone session is not moved");
        assert!(gh.standalone(&h).await.unwrap().is_some());
        gh.close(&h).await.unwrap();
        assert!(gh.standalone(&h).await.unwrap().is_none());
        assert_eq!(editor_from(None, gh.check(None, &h).await).unwrap_err().1, LOG_IN);
    }

    #[tokio::test]
    async fn the_editor_needs_a_github_session_bound_to_this_password_session_or_standalone() {
        let gh = GitHub::new(config("19499098"), Kv::memory());
        let s = session();
        let admin = env_admin();
        let err = editor_from(None, gh.check(None, &HeaderMap::new()).await).unwrap_err();
        assert_eq!((err.0, err.1), (StatusCode::FORBIDDEN, LOG_IN), "nobody at all");
        let err = editor_from(Some(admin.clone()), gh.check(Some(&s), &HeaderMap::new()).await).unwrap_err();
        assert_eq!((err.0, err.1), (StatusCode::FORBIDDEN, NEEDED), "a password session alone only reads");
        let bound = open_for_test(&gh, Some(&s), BILLY, "ZeroNerodaHero").await;
        let ed = editor_from(Some(admin.clone()), gh.check(Some(&s), &with_grant(&bound)).await).unwrap();
        assert_eq!(ed.admin.as_ref().map(|a| a.name.as_str()), Some("pl-admin"));
        assert_eq!((ed.actor(), ed.who()), ("gh:ZeroNerodaHero".to_owned(), "pl-admin".to_owned()));
        let mut entry = json!({});
        ed.stamp(&mut entry);
        assert_eq!(entry["admin"], "pl-admin");
        let err = editor_from(None, gh.check(None, &with_grant(&bound)).await).unwrap_err();
        assert_eq!(err.1, LOG_IN, "a bound session without its password session is nothing");
        let err = editor_from(Some(admin), gh.check(Some(&session()), &with_grant(&bound)).await).unwrap_err();
        assert_eq!(err.1, NEEDED, "nor under another password session");
        let down = Refusal(StatusCode::SERVICE_UNAVAILABLE, "sessions are busy", "retry");
        assert_eq!(editor_from(None, Err(down)).unwrap_err().0, StatusCode::SERVICE_UNAVAILABLE);
    }

    fn env_admin() -> Admin {
        Admin { name: "pl-admin".into(), id: None, level: Level::View }
    }

    fn account(level: Level) -> Admin {
        Admin { name: "pl-account".into(), id: Some(uuid::Uuid::from_u128(9)), level }
    }

    #[tokio::test]
    async fn an_account_with_edit_writes_without_github_and_view_does_not() {
        let gh = GitHub::new(config("19499098"), Kv::memory());
        let s = session();
        let ed = editor_from(Some(account(Level::Edit)), gh.check(Some(&s), &HeaderMap::new()).await).unwrap();
        assert_eq!((ed.github.clone(), ed.actor(), ed.who()), (None, "pl-account".to_owned(), "pl-account".to_owned()));
        let mut entry = json!({});
        ed.stamp(&mut entry);
        assert_eq!(entry, json!({ "github": null, "github_id": null, "admin": "pl-account" }));
        let err = editor_from(Some(account(Level::View)), gh.check(Some(&s), &HeaderMap::new()).await).unwrap_err();
        assert_eq!((err.0, err.1), (StatusCode::FORBIDDEN, NEEDED), "view only reads");
        let err = editor_from(Some(Admin { level: Level::Edit, ..env_admin() }), gh.check(Some(&s), &HeaderMap::new()).await).unwrap_err();
        assert_eq!(err.1, NEEDED, "the env login never edits on its own");
        let off = GitHub::new(Config::from_vars(None, None, None, None), Kv::memory());
        assert!(editor_from(Some(account(Level::Edit)), off.check(Some(&s), &HeaderMap::new()).await).is_ok(), "github not set up, edit accounts still write");
        let bound = open_for_test(&gh, Some(&s), BILLY, "ZeroNerodaHero").await;
        let ed = editor_from(Some(account(Level::View)), gh.check(Some(&s), &with_grant(&bound)).await).unwrap();
        assert_eq!((ed.actor(), ed.who()), ("gh:ZeroNerodaHero".to_owned(), "pl-account".to_owned()), "a view account plus bound github writes as before");
        let down = Refusal(StatusCode::SERVICE_UNAVAILABLE, "sessions are busy", "retry");
        assert_eq!(editor_from(Some(account(Level::Edit)), Err(down)).unwrap_err().0, StatusCode::SERVICE_UNAVAILABLE);
    }

    #[tokio::test]
    async fn only_a_counted_github_session_manages_users() {
        let gh = GitHub::new(config("19499098"), Kv::memory());
        let s = session();
        let alone = open_for_test(&gh, None, BILLY, "ZeroNerodaHero").await;
        let ed = manager_from(None, gh.check(None, &with_grant(&alone)).await).unwrap();
        assert_eq!((ed.admin.is_none(), ed.who()), (true, "gh:ZeroNerodaHero".to_owned()), "standalone");
        let bound = open_for_test(&gh, Some(&s), BILLY, "ZeroNerodaHero").await;
        let ed = manager_from(Some(account(Level::View)), gh.check(Some(&s), &with_grant(&bound)).await).unwrap();
        assert_eq!(ed.admin_id(), Some(uuid::Uuid::from_u128(9)), "bound to a password session");
        for (who, admin) in [("env login", env_admin()), ("account with edit", account(Level::Edit)), ("account with view", account(Level::View))] {
            let err = manager_from(Some(admin), gh.check(Some(&s), &HeaderMap::new()).await).unwrap_err();
            assert_eq!((err.0, err.1), (StatusCode::FORBIDDEN, NOT_OWNER), "{who}");
        }
        let err = manager_from(None, gh.check(None, &with_grant(&bound)).await).unwrap_err();
        assert_eq!((err.0, err.1), (StatusCode::FORBIDDEN, LOG_IN), "bound without its password session");
        let err = manager_from(None, gh.check(None, &HeaderMap::new()).await).unwrap_err();
        assert_eq!((err.0, err.1), (StatusCode::FORBIDDEN, LOG_IN), "no session");
        let stranger = open_for_test(&gh, None, 42, "someone").await;
        assert_eq!(manager_from(None, gh.check(None, &with_grant(&stranger)).await).unwrap_err().1, LOG_IN);
        let down = Refusal(StatusCode::SERVICE_UNAVAILABLE, "sessions are busy", "retry");
        assert_eq!(manager_from(Some(account(Level::Edit)), Err(down)).unwrap_err().0, StatusCode::SERVICE_UNAVAILABLE);
        assert_eq!(NOT_OWNER.split_whitespace().count(), 6);
    }

    #[tokio::test]
    async fn an_old_grant_without_the_standalone_shape_stays_bound() {
        let gh = GitHub::new(config("19499098"), Kv::memory());
        let s = session();
        let token = random_hex();
        let old = json!({ "id": BILLY, "login": "ZeroNerodaHero", "avatar_url": "", "session": s });
        gh.kv.put(&grant_key(&token), &old.to_string(), SESSION_SECS).await.unwrap();
        assert!(gh.standalone(&with_grant(&token)).await.unwrap().is_none());
        assert!(gh.check(Some(&s), &with_grant(&token)).await.is_ok());
    }

    #[tokio::test]
    async fn an_id_dropped_from_the_allowlist_stops_editing_and_standalone_reading_at_once() {
        let gh = GitHub::new(config("19499098"), Kv::memory());
        let s = session();
        let token = open_for_test(&gh, Some(&s), BILLY, "ZeroNerodaHero").await;
        let alone = open_for_test(&gh, None, BILLY, "ZeroNerodaHero").await;
        assert!(gh.check(Some(&s), &with_grant(&token)).await.is_ok());
        assert!(gh.standalone(&with_grant(&alone)).await.unwrap().is_some());
        let later = GitHub { cfg: Arc::new(config("42")), kv: gh.kv.clone(), http: gh.http.clone() };
        assert_eq!(later.check(Some(&s), &with_grant(&token)).await.unwrap_err().1, NOT_ALLOWED);
        assert!(later.standalone(&with_grant(&alone)).await.unwrap().is_none(), "no reads");
        assert_eq!(editor_from(None, later.check(None, &with_grant(&alone)).await).unwrap_err().1, LOG_IN, "no writes");
    }

    #[tokio::test]
    async fn the_state_is_one_time_bound_to_the_session_and_unknown_ones_fail() {
        let (gh, seen) = mocked("19499098", BILLY, "ZeroNerodaHero").await;
        let s = session();
        let err = gh.finish(Some(&s), Some(&random_hex()), "pl-code-x1", &random_hex()).await.unwrap_err();
        assert_eq!((err.0, err.1), (StatusCode::BAD_REQUEST, EXPIRED));
        let (state, pre, _) = begin(&gh, Some(&s)).await;
        let err = gh.finish(Some(&session()), Some(&pre), "pl-code-x1", &state).await.unwrap_err();
        assert_eq!((err.0, err.1), (StatusCode::BAD_REQUEST, MISMATCH));
        let err = gh.finish(Some(&s), Some(&pre), "pl-code-x1", &state).await.unwrap_err();
        assert_eq!(err.1, EXPIRED, "a state is gone after one try, even a failed one");
        let (state, pre, _) = begin(&gh, Some(&s)).await;
        let err = gh.finish(None, Some(&pre), "pl-code-x1", &state).await.unwrap_err();
        assert_eq!((err.0, err.1), (StatusCode::BAD_REQUEST, MISMATCH), "made with a password session, never finished without it");
        let (state, pre, _) = begin(&gh, Some(&s)).await;
        assert!(gh.finish(Some(&s), Some(&pre), "pl-code-x1", &state).await.is_ok());
        assert_eq!(gh.finish(Some(&s), Some(&pre), "pl-code-x1", &state).await.unwrap_err().1, EXPIRED);
        assert_eq!(seen.form.lock().unwrap().len(), 1, "only the good one reached github");
    }

    #[tokio::test]
    async fn the_state_is_bound_to_the_pre_login_cookie() {
        let (gh, seen) = mocked("19499098", BILLY, "ZeroNerodaHero").await;
        let (state, _, _) = begin(&gh, None).await;
        let err = gh.finish(None, None, "pl-code-x1", &state).await.unwrap_err();
        assert_eq!((err.0, err.1), (StatusCode::BAD_REQUEST, EXPIRED), "no pre cookie");
        assert_eq!(gh.finish(None, None, "pl-code-x1", &state).await.unwrap_err().1, EXPIRED);
        let (state, pre, _) = begin(&gh, None).await;
        let err = gh.finish(None, Some(&random_hex()), "pl-code-x1", &state).await.unwrap_err();
        assert_eq!((err.0, err.1), (StatusCode::BAD_REQUEST, MISMATCH), "another browser's pre cookie");
        assert_eq!(gh.finish(None, Some(&pre), "pl-code-x1", &state).await.unwrap_err().1, EXPIRED, "and the state is spent");
        let (_, pre_a, _) = begin(&gh, None).await;
        let (state_b, _, _) = begin(&gh, None).await;
        assert_eq!(gh.finish(None, Some(&pre_a), "pl-code-x1", &state_b).await.unwrap_err().1, MISMATCH);
        let (state, pre, _) = begin(&gh, None).await;
        let Finished::Signed { grant, .. } = gh.finish(Some(&session()), Some(&pre), "pl-code-x1", &state).await.unwrap() else { panic!() };
        assert!(grant.standalone(), "begun without a password session, it stays standalone");
        assert_eq!(seen.form.lock().unwrap().len(), 1);
        let old = json!({ "verifier": verifier(), "created": Utc::now().timestamp() });
        let state = random_hex();
        gh.kv.put(&state_key(&state), &old.to_string(), STATE_SECS).await.unwrap();
        assert_eq!(gh.finish(None, Some(&random_hex()), "pl-code-x1", &state).await.unwrap_err().1, MISMATCH, "a state with no pre hash never passes");
    }

    #[tokio::test]
    async fn starts_are_limited_per_address() {
        let gh = GitHub::new(config("19499098"), Kv::memory());
        for _ in 0..STARTS_PER_WINDOW {
            assert!(gh.begin(None, IP).await.is_ok());
        }
        assert_eq!(gh.begin(None, IP).await.unwrap_err().0, StatusCode::TOO_MANY_REQUESTS);
        assert!(gh.begin(None, "10.9.9.6").await.is_ok());
    }

    #[tokio::test]
    async fn admin_counts_one_ipv6_home_as_one_address() {
        let gh = GitHub::new(config("19499098"), Kv::memory());
        for host in 0..STARTS_PER_WINDOW {
            assert!(gh.begin(None, &format!("2001:db8:1:2::{host:x}")).await.is_ok());
        }
        assert_eq!(gh.begin(None, "2001:db8:1:2:ffff::1").await.unwrap_err().0, StatusCode::TOO_MANY_REQUESTS);
        assert!(gh.begin(None, "2001:db8:1:3::1").await.is_ok());
    }

    #[tokio::test]
    async fn an_expired_state_is_refused() {
        let (gh, seen) = mocked("19499098", BILLY, "ZeroNerodaHero").await;
        let s = session();
        let state = random_hex();
        let pre = random_hex();
        let old = Pending { verifier: verifier(), session: Some(s.clone()), pre: hash(&pre), created: Utc::now().timestamp() - STATE_SECS as i64 - 5, next: None };
        gh.kv.put(&state_key(&state), &serde_json::to_string(&old).unwrap(), STATE_SECS).await.unwrap();
        assert_eq!(gh.finish(Some(&s), Some(&pre), "pl-code-x1", &state).await.unwrap_err().1, EXPIRED);
        assert!(seen.form.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn a_missing_or_empty_verifier_is_refused() {
        let (gh, seen) = mocked("19499098", BILLY, "ZeroNerodaHero").await;
        let s = session();
        let pre = random_hex();
        let now = Utc::now().timestamp();
        for body in [
            json!({ "verifier": "", "session": s, "pre": hash(&pre), "created": now }),
            json!({ "session": s, "pre": hash(&pre), "created": now }),
            json!({ "verifier": "short", "session": s, "pre": hash(&pre), "created": now }),
        ] {
            let state = random_hex();
            gh.kv.put(&state_key(&state), &body.to_string(), STATE_SECS).await.unwrap();
            let err = gh.finish(Some(&s), Some(&pre), "pl-code-x1", &state).await.unwrap_err();
            assert_eq!(err.0, StatusCode::BAD_REQUEST, "{body}");
        }
        assert!(seen.form.lock().unwrap().is_empty());
        assert_eq!(seen.users.load(Ordering::SeqCst), 0);
    }

    #[tokio::test]
    async fn a_broken_store_fails_closed() {
        let gh = GitHub::new(config("19499098"), Kv::Broken);
        let s = session();
        let err = gh.check(Some(&s), &with_grant(&random_hex())).await.unwrap_err();
        assert_eq!(err.0, StatusCode::SERVICE_UNAVAILABLE);
        assert_eq!(gh.standalone(&with_grant(&random_hex())).await.unwrap_err().0, StatusCode::SERVICE_UNAVAILABLE);
        assert_eq!(editor_from(None, gh.check(None, &with_grant(&random_hex())).await).unwrap_err().0, StatusCode::SERVICE_UNAVAILABLE);
        assert_eq!(gh.begin(Some(&s), IP).await.unwrap_err().0, StatusCode::SERVICE_UNAVAILABLE);
        assert_eq!(gh.begin(None, IP).await.unwrap_err().0, StatusCode::SERVICE_UNAVAILABLE);
        assert_eq!(gh.finish(Some(&s), Some(&random_hex()), "c", &random_hex()).await.unwrap_err().0, StatusCode::SERVICE_UNAVAILABLE);
    }

    #[tokio::test]
    async fn the_callback_bounces_to_finish_with_escaped_values_and_no_cookies() {
        let res = bounce(FINISH, Some("a&b\"<x>"), Some("st ate"));
        assert_eq!(res.status(), StatusCode::OK);
        assert_eq!(res.headers()[header::CACHE_CONTROL], "no-store");
        assert_eq!(res.headers()[header::REFERRER_POLICY], "no-referrer");
        assert!(res.headers().get(header::SET_COOKIE).is_none());
        let body = String::from_utf8(axum::body::to_bytes(res.into_body(), 4096).await.unwrap().to_vec()).unwrap();
        assert!(body.contains("content=\"0;url=/api/github/finish?code=a%26b%22%3Cx%3E&amp;state=st%20ate\""), "{body}");
        assert!(!body.contains("<script"));
        let body = String::from_utf8(axum::body::to_bytes(bounce(FINISH, None, Some("s")).into_body(), 4096).await.unwrap().to_vec()).unwrap();
        assert!(body.contains("url=/\""));
    }

    fn password(headers: &HeaderMap) -> (Option<Admin>, Option<String>) {
        let session = headers.get("x-session").and_then(|v| v.to_str().ok()).map(str::to_owned);
        (session.as_ref().map(|_| env_admin()), session)
    }

    async fn stub(State(gh): State<GitHub>, headers: HeaderMap) -> Result<Response, Refusal> {
        let (admin, session) = password(&headers);
        let ed = editor_from(admin, gh.check(session.as_deref(), &headers).await)?;
        Ok(Json(json!({ "edited_by": ed.actor(), "admin": ed.admin.map(|a| a.name) })).into_response())
    }

    async fn read_stub(State(gh): State<GitHub>, headers: HeaderMap) -> Result<Response, Refusal> {
        if password(&headers).0.is_some() || gh.standalone(&headers).await?.is_some() {
            return Ok("seen".into_response());
        }
        Err(login_needed())
    }

    async fn serve(app: Router) -> String {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        format!("http://{addr}/thing")
    }

    async fn call(url: &str, method: reqwest::Method, session: Option<&str>, token: Option<&str>) -> StatusCode {
        let mut req = reqwest::Client::new().request(method, url);
        if let Some(s) = session {
            req = req.header("x-session", s);
        }
        if let Some(t) = token {
            req = req.header(header::COOKIE, format!("{COOKIE}={t}"));
        }
        StatusCode::from_u16(req.send().await.unwrap().status().as_u16()).unwrap()
    }

    fn routes(gh: GitHub) -> Router {
        Router::new().route("/thing", put(stub).get(read_stub)).with_state(gh)
    }

    #[tokio::test]
    async fn a_guarded_route_refuses_without_github_and_off_the_list_and_lets_the_listed_id_in() {
        use reqwest::Method;
        let gh = GitHub::new(config("19499098"), Kv::memory());
        let url = serve(routes(gh.clone())).await;
        let s = session();
        let s = Some(s.as_str());
        assert_eq!(call(&url, Method::GET, None, None).await, StatusCode::FORBIDDEN, "no session reads nothing");
        assert_eq!(call(&url, Method::PUT, None, None).await, StatusCode::FORBIDDEN);
        assert_eq!(call(&url, Method::GET, s, None).await, StatusCode::OK, "a password session reads");
        assert_eq!(call(&url, Method::PUT, s, None).await, StatusCode::FORBIDDEN, "but does not write");
        let stranger = open_for_test(&gh, s, 42, "someone").await;
        assert_eq!(call(&url, Method::PUT, s, Some(&stranger)).await, StatusCode::FORBIDDEN);
        let billy = open_for_test(&gh, s, BILLY, "ZeroNerodaHero").await;
        assert_eq!(call(&url, Method::PUT, s, Some(&billy)).await, StatusCode::OK, "password plus bound github writes");
        assert_eq!(call(&url, Method::PUT, Some(&session()), Some(&billy)).await, StatusCode::FORBIDDEN);
        assert_eq!(call(&url, Method::GET, None, Some(&billy)).await, StatusCode::FORBIDDEN, "a bound session alone reads nothing");
        let alone = open_for_test(&gh, None, BILLY, "ZeroNerodaHero").await;
        assert_eq!(call(&url, Method::GET, None, Some(&alone)).await, StatusCode::OK, "standalone reads");
        assert_eq!(call(&url, Method::PUT, None, Some(&alone)).await, StatusCode::OK, "standalone writes");
        let stray = open_for_test(&gh, None, 42, "someone").await;
        assert_eq!(call(&url, Method::GET, None, Some(&stray)).await, StatusCode::FORBIDDEN);
        assert_eq!(call(&url, Method::PUT, None, Some(&stray)).await, StatusCode::FORBIDDEN);

        let dropped = GitHub { cfg: Arc::new(config("42")), kv: gh.kv.clone(), http: gh.http.clone() };
        let url = serve(routes(dropped)).await;
        assert_eq!(call(&url, Method::GET, None, Some(&alone)).await, StatusCode::FORBIDDEN, "off the list, the standalone session is cut off");
        assert_eq!(call(&url, Method::PUT, None, Some(&alone)).await, StatusCode::FORBIDDEN);

        let off = GitHub::new(Config::from_vars(None, None, None, None), gh.kv.clone());
        let url = serve(routes(off)).await;
        assert_eq!(call(&url, Method::PUT, s, Some(&billy)).await, StatusCode::FORBIDDEN);
        assert_eq!(call(&url, Method::GET, None, Some(&alone)).await, StatusCode::FORBIDDEN);
        assert_eq!(call(&url, Method::PUT, None, Some(&alone)).await, StatusCode::FORBIDDEN);
        assert_eq!(call(&url, Method::GET, s, None).await, StatusCode::OK, "unconfigured, password reads still work");

        let broken = GitHub::new(config("19499098"), Kv::Broken);
        let url = serve(routes(broken)).await;
        assert_eq!(call(&url, Method::GET, None, Some(&alone)).await, StatusCode::SERVICE_UNAVAILABLE);
        assert_eq!(call(&url, Method::PUT, s, Some(&billy)).await, StatusCode::SERVICE_UNAVAILABLE);
    }
}
