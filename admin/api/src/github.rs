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
use crate::{private, signed_in_admin, with_cookie, App, Refusal};

pub(crate) const COOKIE: &str = "__Host-admin_gh";
pub(crate) const SESSION_SECS: u64 = 8 * 3600;
pub(crate) const STATE_SECS: u64 = 600;
pub(crate) const CALLBACK: &str = "https://admin.nodentity.xyz/api/github/callback";
pub(crate) const FINISH: &str = "/api/github/finish";
const AUTHORIZE_URL: &str = "https://github.com/login/oauth/authorize";
const TOKEN_URL: &str = "https://github.com/login/oauth/access_token";
const API_URL: &str = "https://api.github.com";
const USER_AGENT: &str = "admin.nodentity.xyz";
const MAX_PARAM: usize = 512;
#[cfg(test)]
const MAX_MEMORY: usize = 1000;

#[cfg(test)]
type Memory = Arc<std::sync::Mutex<std::collections::HashMap<String, (String, std::time::Instant)>>>;
pub(crate) const OFF: &str = "editing is off: github sign-in is not set up";
pub(crate) const NEEDED: &str = "sign in with github to edit";
pub(crate) const NOT_ALLOWED: &str = "that github account can't edit";
pub(crate) const EXPIRED: &str = "sign-in expired, try again";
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

    async fn put(&self, key: &str, value: &str, secs: u64) -> Result<(), redis::RedisError> {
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

    async fn get(&self, key: &str) -> Result<Option<String>, redis::RedisError> {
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

    async fn del(&self, key: &str) -> Result<(), redis::RedisError> {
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
    session: String,
    created: i64,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub(crate) struct Grant {
    pub(crate) id: u64,
    pub(crate) login: String,
    pub(crate) avatar_url: String,
    session: String,
}

#[derive(Clone, Debug)]
pub(crate) struct Editor {
    pub(crate) admin: Admin,
    pub(crate) id: u64,
    pub(crate) login: String,
}

impl Editor {
    pub(crate) fn actor(&self) -> String {
        format!("gh:{}", self.login)
    }

    pub(crate) fn stamp(&self, entry: &mut Value) {
        entry["github"] = json!(self.login);
        entry["github_id"] = json!(self.id);
        entry["admin"] = json!(self.admin.name);
    }
}

#[derive(Debug)]
pub(crate) enum Finished {
    Denied { id: u64, login: String },
    Signed { token: String, grant: Grant },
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

pub(crate) fn cookie(token: Option<&str>) -> String {
    match token {
        Some(t) => format!("{COOKIE}={t}; Path=/; Max-Age={SESSION_SECS}; HttpOnly; Secure; SameSite=Strict"),
        None => format!("{COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Strict"),
    }
}

fn grant_token(headers: &HeaderMap) -> Option<String> {
    let prefix = format!("{COOKIE}=");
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

    pub(crate) fn editing(&self, grant: Option<&Grant>) -> &'static str {
        match (self.cfg.ready(), grant) {
            (false, _) => "unconfigured",
            (true, Some(_)) => "on",
            (true, None) => "off",
        }
    }

    pub(crate) async fn begin(&self, session: &str) -> Result<String, Refusal> {
        if !self.cfg.ready() {
            return Err(off());
        }
        let state = random_hex();
        let verifier = verifier();
        let pending = Pending { verifier: verifier.clone(), session: session.to_owned(), created: Utc::now().timestamp() };
        let body = serde_json::to_string(&pending).expect("json");
        self.kv.put(&state_key(&state), &body, STATE_SECS).await?;
        Ok(format!(
            "{}?client_id={}&redirect_uri={}&state={}&code_challenge={}&code_challenge_method=S256&scope=&allow_signup=false",
            self.cfg.authorize_url,
            pct(&self.cfg.client_id),
            pct(&self.cfg.callback),
            pct(&state),
            pct(&challenge(&verifier)),
        ))
    }

    pub(crate) async fn finish(&self, session: &str, code: &str, state: &str) -> Result<Finished, Refusal> {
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
        if !same(pending.session.as_bytes(), session.as_bytes()) {
            return Err(bad(MISMATCH));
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
            return Ok(Finished::Denied { id: user.id, login: user.login });
        }
        let grant = Grant { id: user.id, login: user.login, avatar_url: user.avatar_url.unwrap_or_default(), session: session.to_owned() };
        let token = new_token();
        self.kv.put(&grant_key(&token), &serde_json::to_string(&grant).expect("json"), SESSION_SECS).await?;
        Ok(Finished::Signed { token, grant })
    }

    pub(crate) async fn grant(&self, session: Option<&str>, headers: &HeaderMap) -> Result<Option<Grant>, Refusal> {
        let (Some(session), Some(token)) = (session, grant_token(headers)) else { return Ok(None) };
        let Some(raw) = self.kv.get(&grant_key(&token)).await? else { return Ok(None) };
        let Ok(grant) = serde_json::from_str::<Grant>(&raw) else { return Ok(None) };
        if !same(grant.session.as_bytes(), session.as_bytes()) {
            return Ok(None);
        }
        Ok(Some(grant))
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
        let Some(raw) = self.kv.take(&grant_key(&old)).await? else { return Ok(None) };
        let Ok(mut grant) = serde_json::from_str::<Grant>(&raw) else { return Ok(None) };
        grant.session = session.to_owned();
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

pub(crate) async fn editor(app: &App, headers: &HeaderMap) -> Result<Editor, Refusal> {
    let admin = signed_in_admin(app, headers).await?;
    let session = auth::session_hash(headers);
    let grant = app.github.check(session.as_deref(), headers).await?;
    Ok(Editor { admin, id: grant.id, login: grant.login })
}

pub(crate) async fn status(app: &App, headers: &HeaderMap, signed_in: bool) -> Result<Value, Refusal> {
    let grant = if signed_in && app.github.cfg.ready() {
        app.github.grant(auth::session_hash(headers).as_deref(), headers).await?.filter(|g| app.github.cfg.allows(g.id))
    } else {
        None
    };
    let editing = app.github.editing(grant.as_ref());
    let github = grant.map(|g| json!({ "login": g.login, "avatar_url": g.avatar_url, "id": g.id }));
    Ok(json!({ "github": github, "editing": editing }))
}

fn found(to: &str) -> Response {
    let mut res = StatusCode::FOUND.into_response();
    if let Ok(v) = HeaderValue::from_str(to) {
        res.headers_mut().insert(header::LOCATION, v);
    }
    private(res)
}

pub(crate) async fn start(State(app): State<App>, headers: HeaderMap) -> Result<Response, Refusal> {
    let admin = signed_in_admin(&app, &headers).await?;
    let Some(session) = auth::session_hash(&headers) else {
        return Err(Refusal(StatusCode::FORBIDDEN, "log in needed", "login"));
    };
    let to = app.github.begin(&session).await?;
    log::info!("{} starts github sign-in from {}", admin.name, auth::client_ip(&headers));
    Ok(found(&to))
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

pub(crate) async fn finish(State(app): State<App>, headers: HeaderMap, Query(back): Query<Back>) -> Result<Response, Refusal> {
    let admin = signed_in_admin(&app, &headers).await?;
    let Some(session) = auth::session_hash(&headers) else {
        return Err(Refusal(StatusCode::FORBIDDEN, "log in needed", "login"));
    };
    let done = app.github.finish(&session, back.code.as_deref().unwrap_or(""), back.state.as_deref().unwrap_or("")).await?;
    match done {
        Finished::Denied { id, login } => {
            log::warn!("{} tried github account {login} ({id}), which is not in ADMIN_GITHUB_ALLOWED_IDS", admin.name);
            let mut entry = line(&admin.name, &headers, "github.denied");
            entry["github"] = json!(login);
            entry["github_id"] = json!(id);
            app.audit.try_write(&entry).await;
            Ok(found("/?github=denied"))
        }
        Finished::Signed { token, grant } => {
            log::info!("{} signed in with github as {} ({})", admin.name, grant.login, grant.id);
            let mut entry = line(&admin.name, &headers, "github.login");
            entry["github"] = json!(grant.login);
            entry["github_id"] = json!(grant.id);
            app.audit.try_write(&entry).await;
            Ok(with_cookie(found("/"), &cookie(Some(&token))))
        }
    }
}

pub(crate) async fn logout(State(app): State<App>, headers: HeaderMap) -> Result<Response, Refusal> {
    app.github.close(&headers).await?;
    Ok(with_cookie(StatusCode::NO_CONTENT.into_response(), &cookie(None)))
}

#[cfg(test)]
pub(crate) async fn open_for_test(gh: &GitHub, session: &str, id: u64, login: &str) -> String {
    let grant = Grant { id, login: login.to_owned(), avatar_url: String::new(), session: session.to_owned() };
    let token = new_token();
    gh.kv.put(&grant_key(&token), &serde_json::to_string(&grant).unwrap(), SESSION_SECS).await.unwrap();
    token
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;
    use std::sync::Mutex;
    use axum::routing::{get, post, put};
    use axum::{Json, Router};
    use std::sync::atomic::{AtomicUsize, Ordering};

    const BILLY: u64 = 19499098;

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

    #[tokio::test]
    async fn start_redirects_to_github_with_pkce_and_no_scope() {
        let gh = GitHub::new(config("19499098"), Kv::memory());
        let url = gh.begin(&session()).await.unwrap();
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
        assert_eq!(gh.begin(&session()).await.unwrap_err().1, OFF);
        assert_eq!(gh.finish(&session(), "c", "s").await.unwrap_err().1, OFF);
        let s = session();
        let token = open_for_test(&gh, &s, BILLY, "ZeroNerodaHero").await;
        let err = gh.check(Some(&s), &with_grant(&token)).await.unwrap_err();
        assert_eq!((err.0, err.1), (StatusCode::FORBIDDEN, OFF));
        assert_eq!(gh.editing(None), "unconfigured");
    }

    #[tokio::test]
    async fn the_verifier_is_sent_and_matches_the_challenge_and_an_allowlisted_id_gets_a_session() {
        let (gh, seen) = mocked("19499098", BILLY, "ZeroNerodaHero").await;
        let s = session();
        let url = gh.begin(&s).await.unwrap();
        let q = query(&url);
        let state = unpct(&q["state"]);
        let Finished::Signed { token, grant } = gh.finish(&s, "pl-code-x1", &state).await.unwrap() else { panic!("not signed in") };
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
        assert_eq!(gh.editing(Some(&got)), "on");
        let other = session();
        assert_eq!(gh.check(Some(&other), &with_grant(&token)).await.unwrap_err().1, NEEDED, "bound to its password session");
        assert_eq!(gh.check(None, &with_grant(&token)).await.unwrap_err().1, NEEDED);
        assert!(gh.kv.get(&grant_key(&token)).await.unwrap().unwrap().contains("ZeroNerodaHero"));
        assert!(!gh.kv.get(&grant_key(&token)).await.unwrap().unwrap().contains("pl-token-x1"), "the github token is not kept");
        gh.close(&with_grant(&token)).await.unwrap();
        assert_eq!(gh.check(Some(&s), &with_grant(&token)).await.unwrap_err().1, NEEDED);
    }

    #[tokio::test]
    async fn an_id_off_the_allowlist_is_denied_without_a_session() {
        let (gh, _) = mocked("19499098", 42, "someone").await;
        let s = session();
        let state = unpct(&query(&gh.begin(&s).await.unwrap())["state"]);
        assert!(matches!(gh.finish(&s, "pl-code-x1", &state).await.unwrap(), Finished::Denied { id: 42, .. }));
        let token = open_for_test(&gh, &s, 42, "someone").await;
        let err = gh.check(Some(&s), &with_grant(&token)).await.unwrap_err();
        assert_eq!((err.0, err.1), (StatusCode::FORBIDDEN, NOT_ALLOWED));
    }

    #[tokio::test]
    async fn an_id_dropped_from_the_allowlist_stops_editing_at_once() {
        let gh = GitHub::new(config("19499098"), Kv::memory());
        let s = session();
        let token = open_for_test(&gh, &s, BILLY, "ZeroNerodaHero").await;
        assert!(gh.check(Some(&s), &with_grant(&token)).await.is_ok());
        let later = GitHub { cfg: Arc::new(config("42")), kv: gh.kv.clone(), http: gh.http.clone() };
        assert_eq!(later.check(Some(&s), &with_grant(&token)).await.unwrap_err().1, NOT_ALLOWED);
    }

    #[tokio::test]
    async fn the_state_is_one_time_bound_to_the_session_and_unknown_ones_fail() {
        let (gh, seen) = mocked("19499098", BILLY, "ZeroNerodaHero").await;
        let s = session();
        let err = gh.finish(&s, "pl-code-x1", &random_hex()).await.unwrap_err();
        assert_eq!((err.0, err.1), (StatusCode::BAD_REQUEST, EXPIRED));
        let state = unpct(&query(&gh.begin(&s).await.unwrap())["state"]);
        let err = gh.finish(&session(), "pl-code-x1", &state).await.unwrap_err();
        assert_eq!((err.0, err.1), (StatusCode::BAD_REQUEST, MISMATCH));
        let err = gh.finish(&s, "pl-code-x1", &state).await.unwrap_err();
        assert_eq!(err.1, EXPIRED, "a state is gone after one try, even a failed one");
        let state = unpct(&query(&gh.begin(&s).await.unwrap())["state"]);
        assert!(gh.finish(&s, "pl-code-x1", &state).await.is_ok());
        assert_eq!(gh.finish(&s, "pl-code-x1", &state).await.unwrap_err().1, EXPIRED);
        assert_eq!(seen.form.lock().unwrap().len(), 1, "only the good one reached github");
    }

    #[tokio::test]
    async fn an_expired_state_is_refused() {
        let (gh, seen) = mocked("19499098", BILLY, "ZeroNerodaHero").await;
        let s = session();
        let state = random_hex();
        let old = Pending { verifier: verifier(), session: s.clone(), created: Utc::now().timestamp() - STATE_SECS as i64 - 5 };
        gh.kv.put(&state_key(&state), &serde_json::to_string(&old).unwrap(), STATE_SECS).await.unwrap();
        assert_eq!(gh.finish(&s, "pl-code-x1", &state).await.unwrap_err().1, EXPIRED);
        assert!(seen.form.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn a_missing_or_empty_verifier_is_refused() {
        let (gh, seen) = mocked("19499098", BILLY, "ZeroNerodaHero").await;
        let s = session();
        for body in [json!({ "verifier": "", "session": s, "created": Utc::now().timestamp() }), json!({ "session": s, "created": Utc::now().timestamp() }), json!({ "verifier": "short", "session": s, "created": Utc::now().timestamp() })] {
            let state = random_hex();
            gh.kv.put(&state_key(&state), &body.to_string(), STATE_SECS).await.unwrap();
            let err = gh.finish(&s, "pl-code-x1", &state).await.unwrap_err();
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
        assert_eq!(gh.begin(&s).await.unwrap_err().0, StatusCode::SERVICE_UNAVAILABLE);
        assert_eq!(gh.finish(&s, "c", &random_hex()).await.unwrap_err().0, StatusCode::SERVICE_UNAVAILABLE);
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

    async fn stub(State(gh): State<GitHub>, headers: HeaderMap) -> Result<Response, Refusal> {
        let session = headers.get("x-session").and_then(|v| v.to_str().ok()).map(str::to_owned);
        let grant = gh.check(session.as_deref(), &headers).await?;
        Ok(Json(json!({ "edited_by": grant.login })).into_response())
    }

    async fn serve(app: Router) -> String {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        format!("http://{addr}/thing")
    }

    async fn call(url: &str, method: reqwest::Method, session: &str, token: Option<&str>) -> StatusCode {
        let mut req = reqwest::Client::new().request(method, url).header("x-session", session);
        if let Some(t) = token {
            req = req.header(header::COOKIE, format!("{COOKIE}={t}"));
        }
        StatusCode::from_u16(req.send().await.unwrap().status().as_u16()).unwrap()
    }

    #[tokio::test]
    async fn a_guarded_route_refuses_without_github_and_off_the_list_and_lets_the_listed_id_in() {
        use reqwest::Method;
        let gh = GitHub::new(config("19499098"), Kv::memory());
        let url = serve(Router::new().route("/thing", put(stub).get(|| async { "seen" })).with_state(gh.clone())).await;
        let s = session();
        assert_eq!(call(&url, Method::PUT, &s, None).await, StatusCode::FORBIDDEN);
        let stranger = open_for_test(&gh, &s, 42, "someone").await;
        assert_eq!(call(&url, Method::PUT, &s, Some(&stranger)).await, StatusCode::FORBIDDEN);
        let billy = open_for_test(&gh, &s, BILLY, "ZeroNerodaHero").await;
        assert_eq!(call(&url, Method::PUT, &s, Some(&billy)).await, StatusCode::OK);
        assert_eq!(call(&url, Method::PUT, &session(), Some(&billy)).await, StatusCode::FORBIDDEN);
        let off = GitHub::new(Config::from_vars(None, None, None, None), gh.kv.clone());
        let url = serve(Router::new().route("/thing", put(stub).get(|| async { "seen" })).with_state(off)).await;
        assert_eq!(call(&url, Method::PUT, &s, Some(&billy)).await, StatusCode::FORBIDDEN);
        assert_eq!(call(&url, Method::GET, &s, None).await, StatusCode::OK);
    }
}
