use std::collections::HashSet;
use std::sync::OnceLock;
use std::time::Duration;

use argon2::password_hash::{PasswordHash, PasswordHasher, PasswordVerifier, SaltString};
use argon2::{Algorithm, Argon2, Params, Version};
use axum::extract::rejection::JsonRejection;
use axum::extract::{FromRef, FromRequestParts, State};
use axum::http::request::Parts;
use axum::http::{header, HeaderMap, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use chrono::{DateTime, Utc};
use rand::rngs::OsRng;
use rand::RngCore;
use redis::AsyncCommands;
use serde::Deserialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use sqlx::{PgConnection, PgExecutor, PgPool};
use tokio::sync::Semaphore;
use unicode_normalization::UnicodeNormalization;
use uuid::Uuid;

use crate::finish::while_here;
use crate::{presence, profile, unique_violation, valid_name, ApiError, ApiResult, AppState};

const COOKIE: &str = "login";
pub(crate) const LOGIN_DAYS: i64 = 30;
const RENAME_DAYS: i64 = 30;
const HOLD_DAYS: i64 = 30;
const MIN_PASSWORD_CHARS: usize = 8;
const MAX_PASSWORD_CHARS: usize = 128;
const LOGIN_PER_NAME: i64 = 10;
const LOGIN_PER_IP: i64 = 100;
const LOGIN_WINDOW_SECS: i64 = 15 * 60;
const SIGNUP_PER_IP: i64 = 20;
const SIGNUP_WINDOW_SECS: i64 = 3600;
const HASH_SLOTS: usize = 4;
const TELL_TIMEOUT: Duration = Duration::from_secs(5);

const ARGON2_ALGORITHM: Algorithm = Algorithm::Argon2id;
const ARGON2_VERSION: Version = Version::V0x13;
const ARGON2_M_COST_KIB: u32 = 19_456;
const ARGON2_T_COST: u32 = 2;
const ARGON2_P_COST: u32 = 1;

fn hasher() -> Argon2<'static> {
    let params = Params::new(ARGON2_M_COST_KIB, ARGON2_T_COST, ARGON2_P_COST, None).expect("argon2 params");
    Argon2::new(ARGON2_ALGORITHM, ARGON2_VERSION, params)
}

fn hash_password(password: &str) -> Option<String> {
    let salt = SaltString::generate(&mut OsRng);
    hasher().hash_password(password.as_bytes(), &salt).ok().map(|h| h.to_string())
}

fn verify_password(password: &str, hash: &str) -> bool {
    PasswordHash::new(hash)
        .map(|h| Argon2::default().verify_password(password.as_bytes(), &h).is_ok())
        .unwrap_or(false)
}

fn needs_rehash(hash: &str) -> bool {
    let Ok(parsed) = PasswordHash::new(hash) else { return false };
    let same_algorithm = Algorithm::try_from(parsed.algorithm).is_ok_and(|a| a == ARGON2_ALGORITHM);
    let same_version = parsed.version == Some(ARGON2_VERSION.into());
    let same_params = Params::try_from(&parsed).is_ok_and(|p| {
        p.m_cost() == ARGON2_M_COST_KIB && p.t_cost() == ARGON2_T_COST && p.p_cost() == ARGON2_P_COST
    });
    let same_len = parsed.hash.is_some_and(|h| h.len() == Params::DEFAULT_OUTPUT_LEN);
    !(same_algorithm && same_version && same_params && same_len)
}

pub(crate) const NO_PASSWORD: &str = "!no-password";

pub(crate) fn is_password(stored: &str) -> bool {
    stored != NO_PASSWORD
}

pub(crate) async fn has_password(db: &PgPool, id: Uuid) -> Result<bool, sqlx::Error> {
    let stored: Option<Option<String>> = sqlx::query_scalar("SELECT password_hash FROM users WHERE id = $1").bind(id).fetch_optional(db).await?;
    Ok(stored.flatten().as_deref().is_some_and(is_password))
}

fn decoy_hash() -> &'static str {
    static DECOY: OnceLock<String> = OnceLock::new();
    DECOY.get_or_init(|| hash_password("not a password").unwrap_or_default())
}

static HASHING: Semaphore = Semaphore::const_new(HASH_SLOTS);

async fn hash_blocking(password: String) -> Result<String, ApiError> {
    let Some(slot) = while_here(HASHING.acquire()).await else {
        return Err(ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, "could not hash"));
    };
    tokio::task::spawn_blocking(move || {
        let _slot = slot;
        hash_password(&password)
    })
    .await
    .ok()
    .flatten()
    .ok_or_else(|| ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, "could not hash"))
}

#[derive(Debug)]
enum Verdict {
    Wrong,
    Right { upgraded: Option<String> },
}

async fn verify_blocking(password: String, hash: Option<String>) -> Verdict {
    let Some(slot) = while_here(HASHING.acquire()).await else { return Verdict::Wrong };
    tokio::task::spawn_blocking(move || {
        let _slot = slot;
        match hash {
            Some(hash) if verify_password(&password, &hash) => {
                Verdict::Right { upgraded: needs_rehash(&hash).then(|| hash_password(&password)).flatten() }
            }
            Some(_) => Verdict::Wrong,
            None => {
                let _ = verify_password(&password, decoy_hash());
                Verdict::Wrong
            }
        }
    })
    .await
    .unwrap_or(Verdict::Wrong)
}

pub(crate) async fn password_matches(db: &PgPool, id: Uuid, password: &str) -> bool {
    let stored: Option<String> = sqlx::query_scalar("SELECT password_hash FROM users WHERE id = $1").bind(id).fetch_optional(db).await.ok().flatten().flatten();
    let stored = stored.filter(|h| is_password(h));
    matches!(verify_blocking(password.to_owned(), stored).await, Verdict::Right { .. })
}

async fn upgrade_hash(db: &PgPool, id: Uuid, old: &str, new: &str) -> bool {
    let result = sqlx::query("UPDATE users SET password_hash = $3 WHERE id = $1 AND password_hash = $2")
        .bind(id)
        .bind(old)
        .bind(new)
        .execute(db)
        .await;
    match result {
        Ok(done) if done.rows_affected() == 1 => {
            log::info!("{id}: password hash moved to the current argon2 settings");
            true
        }
        Ok(_) => false,
        Err(e) => {
            log::warn!("{id}: could not store the rehashed password: {e}");
            false
        }
    }
}

async fn kept_hash(db: &PgPool, id: Uuid, old: String, upgraded: Option<String>) -> String {
    match upgraded {
        Some(new) if upgrade_hash(db, id, &old, &new).await => new,
        _ => old,
    }
}

fn normalize(raw: &str) -> String {
    raw.nfkc().collect()
}

fn clean_password(raw: &str) -> Option<String> {
    let password = normalize(raw);
    (MIN_PASSWORD_CHARS..=MAX_PASSWORD_CHARS).contains(&password.chars().count()).then_some(password)
}

const NEW_PASSWORD_RULE: &str = "password: 8 to 128 characters, with at least one number and one symbol";

fn is_symbol(c: char) -> bool {
    !c.is_alphanumeric() && !c.is_whitespace()
}

fn clean_new_password(raw: &str) -> Result<String, ApiError> {
    let refused = || ApiError::new(StatusCode::BAD_REQUEST, NEW_PASSWORD_RULE);
    let password = clean_password(raw).ok_or_else(refused)?;
    let has_number = password.chars().any(char::is_numeric);
    let has_symbol = password.chars().any(is_symbol);
    if has_number && has_symbol {
        Ok(password)
    } else {
        Err(refused())
    }
}

fn new_token() -> String {
    let mut bytes = [0u8; 32];
    OsRng.fill_bytes(&mut bytes);
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn token_hash(token: &str) -> Vec<u8> {
    Sha256::digest(token.as_bytes()).to_vec()
}

pub(crate) fn cookie_token(headers: &HeaderMap) -> Option<String> {
    headers
        .get_all(header::COOKIE)
        .iter()
        .filter_map(|v| v.to_str().ok())
        .flat_map(|line| line.split(';'))
        .filter_map(|kv| kv.trim().strip_prefix("login="))
        .find(|t| t.len() == 64 && t.bytes().all(|b| b.is_ascii_hexdigit()))
        .map(str::to_owned)
}

pub(crate) type LoginHash = [u8; 32];

pub(crate) fn session_hash(headers: &HeaderMap) -> Option<LoginHash> {
    cookie_token(headers).map(|t| Sha256::digest(t.as_bytes()).into())
}

pub(crate) fn set_cookie(token: &str) -> String {
    format!("{COOKIE}={token}; Path=/; Max-Age={}; HttpOnly; Secure; SameSite=Lax", LOGIN_DAYS * 86400)
}

fn clear_cookie() -> String {
    format!("{COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax")
}

async fn open_login_with(db: impl PgExecutor<'_>, id: Uuid, verified: Option<&str>) -> Result<Option<(String, String)>, sqlx::Error> {
    let token = new_token();
    let name: Option<String> = sqlx::query_scalar(
        "WITH swept AS (DELETE FROM logins WHERE user_id = $2 AND expires_at < now()),
              who AS (SELECT id, name FROM users WHERE id = $2 AND ($3::text IS NULL OR password_hash = $3) FOR SHARE)
         INSERT INTO logins (token_hash, user_id, name, expires_at) SELECT $1, id, name, now() + make_interval(days => $4) FROM who
         RETURNING name",
    )
    .bind(token_hash(&token))
    .bind(id)
    .bind(verified)
    .bind(LOGIN_DAYS as i32)
    .fetch_optional(db)
    .await?;
    Ok(name.map(|name| (token, name)))
}

pub(crate) async fn open_login(db: &PgPool, account: &Account) -> Result<String, sqlx::Error> {
    let (token, _) = open_login_with(db, account.id, None).await?.ok_or(sqlx::Error::RowNotFound)?;
    Ok(token)
}

pub(crate) struct SignedIn {
    pub(crate) login: String,
    pub(crate) guest: String,
}

pub(crate) async fn sign_in(s: &AppState, headers: &HeaderMap, account: &Account) -> Result<SignedIn, sqlx::Error> {
    let token = crate::db_pool::follow_up(|| open_login(&s.db, account)).await?;
    Ok(signed_in(s, headers, account, &token).await)
}

async fn signed_in(s: &AppState, headers: &HeaderMap, account: &Account, token: &str) -> SignedIn {
    let kept = match crate::boards::claim_asks(&s.db, headers, account).await {
        Ok(kept) => kept,
        Err(e) => {
            log::warn!("{}: friend asks not claimed: {}", account.name, e.message());
            None
        }
    };
    SignedIn { login: set_cookie(token), guest: kept.unwrap_or_else(|| CLEAR_BOARD_POSTER.to_owned()) }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Account {
    pub(crate) id: Uuid,
    pub(crate) name: String,
}

type AccountRow = (Uuid, String);

fn account(row: Option<AccountRow>) -> Option<Account> {
    row.map(|(id, name)| Account { id, name })
}

pub(crate) async fn whoami(db: &PgPool, headers: &HeaderMap) -> Result<Option<Account>, sqlx::Error> {
    let Some(token) = cookie_token(headers) else { return Ok(None) };
    let row: Option<AccountRow> = sqlx::query_as(
        "WITH seen AS (
            UPDATE logins SET last_seen = now()
            WHERE token_hash = $1 AND expires_at > now() AND last_seen < now() - interval '1 hour'
         )
         SELECT u.id, u.name FROM logins l JOIN users u ON u.id = l.user_id
         WHERE l.token_hash = $1 AND l.expires_at > now()",
    )
    .bind(token_hash(&token))
    .fetch_optional(db)
    .await?;
    Ok(account(row))
}

pub(crate) async fn whoami_readonly(db: &PgPool, headers: &HeaderMap) -> Result<Option<Account>, sqlx::Error> {
    match session_hash(headers) {
        Some(login) => account_of(db, &login).await,
        None => Ok(None),
    }
}

pub(crate) async fn account_of(db: &PgPool, login: &LoginHash) -> Result<Option<Account>, sqlx::Error> {
    let row: Option<AccountRow> = sqlx::query_as(
        "SELECT u.id, u.name FROM logins l JOIN users u ON u.id = l.user_id
         WHERE l.token_hash = $1 AND l.expires_at > now()",
    )
    .bind(login.as_slice())
    .fetch_optional(db)
    .await?;
    Ok(account(row))
}

pub(crate) async fn ended_logins(db: &PgPool, asked: &[LoginHash]) -> Result<HashSet<LoginHash>, sqlx::Error> {
    let hashes: Vec<&[u8]> = asked.iter().map(|login| login.as_slice()).collect();
    let alive: Vec<Vec<u8>> = sqlx::query_scalar(
        "SELECT l.token_hash FROM logins l JOIN users u ON u.id = l.user_id
         WHERE l.token_hash = ANY($1) AND l.expires_at > now()",
    )
    .bind(&hashes)
    .fetch_all(db)
    .await?;
    let alive: HashSet<Vec<u8>> = alive.into_iter().collect();
    Ok(asked.iter().filter(|login| !alive.contains(login.as_slice())).copied().collect())
}

pub(crate) async fn is_held(db: impl PgExecutor<'_>, name: &str, except: Option<Uuid>) -> Result<bool, sqlx::Error> {
    sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM held_names WHERE name = $1 AND until > now() AND ($2::uuid IS NULL OR user_id <> $2))",
    )
    .bind(name)
    .bind(except)
    .fetch_one(db)
    .await
}

pub(crate) const WRITER_CHANGED: &str = "who you post as changed";
pub(crate) const WRITER_CHANGED_CODE: &str = "post_as_changed";

pub(crate) async fn wrote_as(db: &PgPool, me: Uuid, name: &str, wrote: Option<&str>) -> Result<bool, sqlx::Error> {
    let Some(wrote) = wrote.map(|wrote| wrote.trim().to_lowercase()) else { return Ok(true) };
    if wrote == name {
        return Ok(true);
    }
    sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM users WHERE id = $1 AND name = $2)
             OR EXISTS (SELECT 1 FROM held_names WHERE user_id = $1 AND name = $2 AND until > now())",
    )
    .bind(me)
    .bind(wrote)
    .fetch_one(db)
    .await
}

pub(crate) async fn same_writer(db: &PgPool, me: &Account, wrote: Option<&str>) -> Result<(), ApiError> {
    if wrote_as(db, me.id, &me.name, wrote).await? {
        return Ok(());
    }
    Err(writer_changed())
}

pub(crate) fn writer_changed() -> ApiError {
    ApiError::new(StatusCode::CONFLICT, WRITER_CHANGED).code(WRITER_CHANGED_CODE)
}

pub(crate) async fn renamed_to(db: impl PgExecutor<'_>, name: &str) -> Result<Option<String>, sqlx::Error> {
    sqlx::query_scalar(
        "SELECT u.name FROM held_names h JOIN users u ON u.id = h.user_id WHERE h.name = $1 AND h.until > now()",
    )
    .bind(name)
    .fetch_optional(db)
    .await
}

pub(crate) async fn claim_name(conn: &mut PgConnection, name: &str, hash: &str) -> Result<Option<Uuid>, sqlx::Error> {
    let claimed: Option<Uuid> = sqlx::query_scalar(
        "INSERT INTO users (name, password_hash) VALUES ($1, $2)
         ON CONFLICT (name) DO UPDATE SET password_hash = EXCLUDED.password_hash
         WHERE users.password_hash IS NULL
         RETURNING id",
    )
    .bind(name)
    .bind(hash)
    .fetch_optional(&mut *conn)
    .await?;
    if claimed.is_some() && is_held(&mut *conn, name, None).await? {
        return Ok(None);
    }
    Ok(claimed)
}

pub(crate) async fn is_claimed(db: &PgPool, name: &str) -> Result<bool, sqlx::Error> {
    sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM users WHERE name = $1 AND password_hash IS NOT NULL)
             OR EXISTS (SELECT 1 FROM held_names WHERE name = $1 AND until > now())",
    )
    .bind(name)
    .fetch_one(db)
    .await
}

pub(crate) async fn name_free(db: &PgPool, name: &str) -> Result<bool, sqlx::Error> {
    if crate::new_name_ok(name).is_err() {
        return Ok(false);
    }
    Ok(!is_claimed(db, name).await?)
}

pub(crate) fn may_act_as<'a>(name: &str, me: &'a Me) -> Result<&'a Account, ApiError> {
    match &me.0 {
        Some(a) if a.name == name => Ok(a),
        Some(_) => Err(ApiError::new(StatusCode::FORBIDDEN, "that is not your name")),
        None => Err(not_logged_in()),
    }
}

pub(crate) struct Me(pub(crate) Option<Account>);

#[derive(Clone)]
pub(crate) struct Seen(pub(crate) Option<Account>);

impl<S> FromRequestParts<S> for Me
where
    S: Send + Sync,
    PgPool: FromRef<S>,
{
    type Rejection = ApiError;

    async fn from_request_parts(parts: &mut Parts, state: &S) -> Result<Self, ApiError> {
        if let Some(Seen(me)) = parts.extensions.get::<Seen>() {
            return Ok(Me(me.clone()));
        }
        Ok(Me(whoami(&PgPool::from_ref(state), &parts.headers).await?))
    }
}

pub(crate) async fn bump(s: &AppState, key: &str, window_secs: i64) -> Result<i64, ApiError> {
    let (n,): (i64,) = redis::pipe()
        .atomic()
        .incr(key, 1)
        .cmd("EXPIRE").arg(key).arg(window_secs).arg("NX").ignore()
        .query_async(&mut s.redis.clone())
        .await?;
    Ok(n)
}

pub(crate) async fn limit(s: &AppState, key: &str, window_secs: i64, max: i64, message: &str) -> Result<(), ApiError> {
    let (n, ttl) = crate::ratelimit::hit(&s.redis, key, window_secs).await?;
    if n > max {
        return Err(ApiError::new(StatusCode::TOO_MANY_REQUESTS, message).retry_after(if ttl > 0 { ttl } else { window_secs }));
    }
    Ok(())
}

pub(crate) fn counted_ip(headers: &HeaderMap) -> String {
    crate::ratelimit::counted_as(&client_ip(headers))
}

pub(crate) fn client_ip(headers: &HeaderMap) -> String {
    headers
        .get("x-forwarded-for")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.split(',').next())
        .map(|ip| ip.trim().to_owned())
        .filter(|ip| !ip.is_empty())
        .unwrap_or_else(|| "?".to_owned())
}

#[derive(Deserialize)]
struct Credentials {
    name: String,
    password: String,
    #[serde(default)]
    turnstile_token: Option<String>,
}

#[derive(Deserialize)]
struct PasswordChange {
    #[serde(default)]
    old: String,
    new: String,
}

#[derive(Deserialize)]
struct NameChange {
    name: String,
    #[serde(default)]
    password: String,
}

fn wrong() -> ApiError {
    ApiError::new(StatusCode::UNAUTHORIZED, "wrong name or password")
}

fn not_logged_in() -> ApiError {
    ApiError::new(StatusCode::UNAUTHORIZED, "not logged in")
}

fn too_many() -> ApiError {
    ApiError::new(StatusCode::TOO_MANY_REQUESTS, "too many tries. wait 15 minutes")
}

fn name_taken() -> ApiError {
    ApiError::new(StatusCode::CONFLICT, "name taken")
}

fn wrong_password() -> ApiError {
    ApiError::new(StatusCode::FORBIDDEN, "wrong password")
}

fn login_key(ip: &str, name: &str) -> String {
    format!("rl:login:name:{ip}:{name}")
}

fn from_here(headers: &HeaderMap) -> bool {
    match headers.get("sec-fetch-site") {
        None => true,
        Some(site) => matches!(site.to_str(), Ok("same-origin" | "none")),
    }
}

fn with_cookie(status: StatusCode, cookie: String, body: Value) -> Response {
    let mut res = (status, Json(body)).into_response();
    if let Ok(value) = HeaderValue::from_str(&cookie) {
        res.headers_mut().append(header::SET_COOKIE, value);
    }
    res.headers_mut().append(header::SET_COOKIE, clear_board_poster());
    res
}

const CLEAR_BOARD_POSTER: &str = "board_poster=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax";

pub(crate) fn clear_board_poster() -> HeaderValue {
    HeaderValue::from_static(CLEAR_BOARD_POSTER)
}

pub(crate) async fn limit_signup(s: &AppState, headers: &HeaderMap) -> Result<(), ApiError> {
    limit(s, &format!("rl:signup:ip:{}", counted_ip(headers)), SIGNUP_WINDOW_SECS, SIGNUP_PER_IP, "too many signups from here. try later").await
}

async fn signup(State(s): State<AppState>, headers: HeaderMap, body: Result<Json<Credentials>, JsonRejection>) -> Result<Response, ApiError> {
    let Json(body) = body?;
    let name = body.name.trim().to_lowercase();
    crate::new_name_ok(&name)?;
    let password = clean_new_password(&body.password)?;
    crate::turnstile::verify(&s, body.turnstile_token.as_deref(), &client_ip(&headers)).await?;
    limit_signup(&s, &headers).await?;
    if is_held(&s.db, &name, None).await? {
        return Err(name_taken());
    }
    let hash = hash_blocking(password).await?;
    let mut tx = s.db.begin().await?;
    let Some(id) = claim_name(&mut tx, &name, &hash).await? else {
        return Err(name_taken());
    };
    tx.commit().await?;
    let me = Account { id, name };
    let signed = sign_in(&s, &headers, &me).await?;
    crate::ip_bans::seen(&s.db, &s.redis, me.id, &client_ip(&headers));
    log::info!("{}: signed up", me.name);
    Ok(with_cookie(StatusCode::CREATED, signed.login, json!({ "id": me.id, "name": me.name })))
}

async fn login(State(s): State<AppState>, headers: HeaderMap, body: Result<Json<Credentials>, JsonRejection>) -> Result<Response, ApiError> {
    let Json(body) = body?;
    let name = body.name.trim().to_lowercase();
    if !valid_name(&name) {
        return Err(wrong());
    }
    let Some(password) = clean_password(&body.password) else { return Err(wrong()) };
    let ip = client_ip(&headers);
    crate::turnstile::verify(&s, body.turnstile_token.as_deref(), &ip).await?;
    let counted = crate::ratelimit::counted_as(&ip);
    let name_key = login_key(&counted, &name);
    let ip_key = format!("rl:login:ip:{counted}");
    let (tries, name_ttl) = crate::ratelimit::hit(&s.redis, &name_key, LOGIN_WINDOW_SECS).await?;
    let (from_ip, ip_ttl) = crate::ratelimit::hit(&s.redis, &ip_key, LOGIN_WINDOW_SECS).await?;
    if tries > LOGIN_PER_NAME || from_ip > LOGIN_PER_IP {
        let wait = if from_ip > LOGIN_PER_IP { ip_ttl.max(name_ttl) } else { name_ttl };
        return Err(too_many().retry_after(if wait > 0 { wait } else { LOGIN_WINDOW_SECS }));
    }
    let stored: Option<(Uuid, Option<String>)> = sqlx::query_as("SELECT id, password_hash FROM users WHERE name = $1")
        .bind(&name)
        .fetch_optional(&s.db)
        .await?;
    let (id, mut hash) = match stored {
        Some((id, hash)) => (Some(id), hash),
        None => (None, None),
    };
    let (me, token) = loop {
        let Verdict::Right { upgraded } = verify_blocking(password.clone(), hash.clone()).await else {
            return Err(wrong());
        };
        let (Some(id), Some(old)) = (id, hash) else { return Err(wrong()) };
        let verified = kept_hash(&s.db, id, old, upgraded).await;
        if let Some((token, name)) = open_login_with(&s.db, id, Some(&verified)).await? {
            break (Account { id, name }, token);
        }
        hash = sqlx::query_scalar("SELECT password_hash FROM users WHERE id = $1").bind(id).fetch_optional(&s.db).await?.flatten();
    };
    let _: () = s.redis.clone().del(&name_key).await?;
    let signed = signed_in(&s, &headers, &me, &token).await;
    crate::ip_bans::seen(&s.db, &s.redis, me.id, &ip);
    log::info!("{}: logged in", me.name);
    Ok(with_cookie(StatusCode::OK, signed.login, json!({ "id": me.id, "name": me.name })))
}

async fn leave_voice(s: &AppState, account: Uuid) {
    let s = s.clone();
    let left = tokio::spawn(async move {
        crate::voice::cut_grants(&s, account).await;
        crate::voice::drop_everywhere(&s, account).await;
    });
    let _ = left.await;
}

fn tell_logins_ended(s: &AppState, account: Uuid) {
    let mut redis = s.redis.clone();
    tokio::spawn(async move { presence::publish_logins_ended(&mut redis, account).await });
}

async fn logout(State(s): State<AppState>, headers: HeaderMap) -> Result<Response, ApiError> {
    if !from_here(&headers) {
        return Err(ApiError::new(StatusCode::FORBIDDEN, "not from this site"));
    }
    if let Some(token) = cookie_token(&headers) {
        let account: Option<Option<Uuid>> = sqlx::query_scalar("DELETE FROM logins WHERE token_hash = $1 RETURNING user_id")
            .bind(token_hash(&token))
            .fetch_optional(&s.db)
            .await?;
        if let Some(account) = account.flatten() {
            tell_logins_ended(&s, account);
        }
    }
    Ok(cleared_session())
}

async fn logout_all(State(s): State<AppState>, Me(me): Me) -> Result<Response, ApiError> {
    let me = me.ok_or_else(not_logged_in)?;
    sqlx::query("DELETE FROM logins WHERE user_id = $1")
        .bind(me.id)
        .execute(&s.db)
        .await?;
    tell_logins_ended(&s, me.id);
    leave_voice(&s, me.id).await;
    Ok(cleared_session())
}

fn cleared_session() -> Response {
    let mut res = StatusCode::NO_CONTENT.into_response();
    if let Ok(value) = HeaderValue::from_str(&clear_cookie()) {
        res.headers_mut().append(header::SET_COOKIE, value);
    }
    res.headers_mut().append(header::SET_COOKIE, clear_board_poster());
    res
}

async fn me(State(s): State<AppState>, Me(me): Me) -> ApiResult {
    let Some(me) = me else {
        return Ok(Json(json!({ "id": null, "name": null, "renamed_at": null, "has_password": null, "oauth_verified": null, "held": [] })));
    };
    let row: Option<(Option<DateTime<Utc>>, Option<String>, bool)> =
        sqlx::query_as(concat!("SELECT u.renamed_at, u.password_hash, ", crate::oauth::linked_sql!("u"), " FROM users u WHERE u.id = $1"))
            .bind(me.id)
            .fetch_optional(&s.db)
            .await?;
    let (renamed_at, hash, oauth_verified) = row.unwrap_or((None, None, false));
    let has_password = hash.as_deref().is_some_and(is_password);
    let held: Vec<String> = sqlx::query_scalar("SELECT name FROM held_names WHERE user_id = $1 AND until > now() ORDER BY name")
        .bind(me.id)
        .fetch_all(&s.db)
        .await?;
    Ok(Json(json!({ "id": me.id, "name": me.name, "renamed_at": renamed_at, "has_password": has_password, "oauth_verified": oauth_verified, "held": held })))
}

async fn check_password(s: &AppState, headers: &HeaderMap, me: &Account, raw: &str) -> Result<String, ApiError> {
    let Some(password) = clean_password(raw) else { return Err(wrong_password()) };
    let key = login_key(&counted_ip(headers), &me.name);
    limit(s, &key, LOGIN_WINDOW_SECS, LOGIN_PER_NAME, "too many tries. wait 15 minutes").await?;
    let stored: Option<Option<String>> = sqlx::query_scalar("SELECT password_hash FROM users WHERE id = $1")
        .bind(me.id)
        .fetch_optional(&s.db)
        .await?;
    let Some(hash) = stored.flatten() else { return Err(not_logged_in()) };
    let Verdict::Right { upgraded } = verify_blocking(password, Some(hash.clone())).await else {
        return Err(wrong_password());
    };
    let verified = kept_hash(&s.db, me.id, hash, upgraded).await;
    let _: () = s.redis.clone().del(&key).await?;
    Ok(verified)
}

async fn change_password(
    State(s): State<AppState>,
    headers: HeaderMap,
    Me(me): Me,
    body: Result<Json<PasswordChange>, JsonRejection>,
) -> Result<StatusCode, ApiError> {
    let me = me.ok_or_else(not_logged_in)?;
    let Json(body) = body?;
    let new = clean_new_password(&body.new)?;
    let was = if has_password(&s.db, me.id).await? { Some(check_password(&s, &headers, &me, &body.old).await?) } else { None };
    let hash = hash_blocking(new).await?;
    let keep = cookie_token(&headers).map(|t| token_hash(&t)).unwrap_or_default();
    let mut tx = s.db.begin().await?;
    let changed = sqlx::query("UPDATE users SET password_hash = $2 WHERE id = $1 AND COALESCE(password_hash, $4) = COALESCE($3, $4)")
        .bind(me.id)
        .bind(&hash)
        .bind(&was)
        .bind(NO_PASSWORD)
        .execute(&mut *tx)
        .await?;
    if changed.rows_affected() == 0 {
        return Err(wrong_password());
    }
    sqlx::query("DELETE FROM logins WHERE user_id = $1 AND token_hash <> $2").bind(me.id).bind(&keep).execute(&mut *tx).await?;
    tx.commit().await?;
    tell_logins_ended(&s, me.id);
    leave_voice(&s, me.id).await;
    log::info!("{}: password changed", me.name);
    Ok(StatusCode::NO_CONTENT)
}

fn rename_wait(last: Option<DateTime<Utc>>, returning: bool, now: DateTime<Utc>) -> Result<(), ApiError> {
    let Some(at) = last.filter(|_| !returning) else { return Ok(()) };
    let again = at + chrono::Duration::days(RENAME_DAYS);
    if again > now {
        return Err(ApiError::new(
            StatusCode::FORBIDDEN,
            format!("you changed your name on {}. again from {}", at.format("%Y-%m-%d"), again.format("%Y-%m-%d")),
        ));
    }
    Ok(())
}

pub(crate) async fn take_free_row(conn: &mut PgConnection, free: Uuid, me: Uuid, new: &str) -> Result<Vec<String>, ApiError> {
    let abouts: Vec<(i64, String)> =
        sqlx::query_as("SELECT id, mime FROM about_files WHERE name = $1").bind(new).fetch_all(&mut *conn).await?;
    let mut orphaned = profile::picture_keys(free);
    for (id, mime) in &abouts {
        orphaned.push(crate::about_files::about_key(free, *id, crate::about_files::ext_of(mime)));
    }
    sqlx::query("DELETE FROM about_files WHERE name = $1").bind(new).execute(&mut *conn).await?;
    let moved: Vec<Uuid> = sqlx::query_scalar(
        "UPDATE follows SET followed_id = $2 WHERE followed_id = $1 AND follower_id <> $2
           AND follower_id NOT IN (SELECT follower_id FROM follows WHERE followed_id = $2)
         RETURNING follower_id",
    )
    .bind(free)
    .bind(me)
    .fetch_all(&mut *conn)
    .await?;
    sqlx::query("SELECT 1 FROM notifications WHERE user_id = $1 OR actor_id = $1 ORDER BY id FOR UPDATE").bind(free).execute(&mut *conn).await?;
    crate::notify::follow_marks(&mut *conn, me, &moved).await?;
    sqlx::query("DELETE FROM board_watches w USING users u WHERE w.user_id = u.id AND u.id = $1 AND u.password_hash IS NULL").bind(free).execute(&mut *conn).await?;
    let gone = sqlx::query("DELETE FROM users WHERE id = $1 AND password_hash IS NULL").bind(free).execute(&mut *conn).await?;
    if gone.rows_affected() == 0 {
        return Err(name_taken());
    }
    Ok(orphaned)
}

async fn hold_rooms(conn: &mut PgConnection, me: &str, new: &str) -> Result<(), sqlx::Error> {
    let rooms: Vec<String> = sqlx::query_scalar(concat!(
        "SELECT DISTINCT r.room FROM users u CROSS JOIN LATERAL (
             SELECT channel FROM notifications WHERE user_id = u.id
             UNION ALL SELECT channel FROM notifications WHERE actor_id = u.id
             UNION ALL SELECT c.server || '/' || c.name FROM (SELECT DISTINCT channel FROM chat_lines WHERE user_id = u.id) l JOIN channels c ON ",
        crate::set_aside::key_sql!("c"),
        " = l.channel
             UNION ALL SELECT server || '/' || name FROM channels WHERE created_by_id = u.id
         ) r(room) WHERE u.name = $1 AND u.password_hash IS NULL AND r.room IS NOT NULL"
    ))
    .bind(new)
    .fetch_all(&mut *conn)
    .await?;
    let groups: Vec<&str> = rooms.iter().filter_map(|room| Some(room.split_once('/')?.0)).collect();
    sqlx::query("SELECT 1 FROM groups WHERE created_by = ANY($1) OR name = ANY($2) ORDER BY name FOR NO KEY UPDATE").bind([me, new].as_slice()).bind(&groups).execute(&mut *conn).await?;
    if !rooms.is_empty() {
        sqlx::query("SELECT 1 FROM channels WHERE server = ANY($1) AND server || '/' || name = ANY($2) ORDER BY uid FOR NO KEY UPDATE").bind(&groups).bind(&rooms).execute(&mut *conn).await?;
    }
    Ok(())
}

async fn change_name(
    State(s): State<AppState>,
    headers: HeaderMap,
    Me(me): Me,
    body: Result<Json<NameChange>, JsonRejection>,
) -> ApiResult {
    let me = me.ok_or_else(not_logged_in)?;
    let Json(body) = body?;
    let new = body.name.trim().to_lowercase();
    crate::new_name_ok(&new)?;
    if new == me.name {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "that is your name"));
    }
    if has_password(&s.db, me.id).await? {
        check_password(&s, &headers, &me, &body.password).await?;
    }

    let mut tx = s.db.begin().await?;
    crate::db_pool::allow_big_change(&mut tx).await?;
    crate::groups::hold_memberships(&mut tx, me.id).await?;
    hold_rooms(&mut tx, &me.name, &new).await?;
    let (called, last): (String, Option<DateTime<Utc>>) =
        sqlx::query_as("SELECT name, renamed_at FROM users WHERE id = $1 FOR UPDATE").bind(me.id).fetch_optional(&mut *tx).await?.ok_or_else(not_logged_in)?;
    if called != me.name {
        return Err(writer_changed());
    }
    let free: Option<Uuid> = sqlx::query_scalar("SELECT id FROM users WHERE name = $1 AND password_hash IS NULL AND id <> $2 FOR UPDATE").bind(&new).bind(me.id).fetch_optional(&mut *tx).await?;
    sqlx::query("DELETE FROM held_names WHERE until < now()").execute(&mut *tx).await?;
    let own_hold: Option<DateTime<Utc>> = sqlx::query_scalar("SELECT until FROM held_names WHERE name = $1 AND user_id = $2 AND until > now()")
        .bind(&new)
        .bind(me.id)
        .fetch_optional(&mut *tx)
        .await?;
    rename_wait(last, own_hold.is_some(), Utc::now())?;
    let taken: bool = sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM users WHERE name = $1 AND password_hash IS NOT NULL)
             OR EXISTS (SELECT 1 FROM held_names WHERE name = $1 AND user_id <> $2)",
    )
    .bind(&new)
    .bind(me.id)
    .fetch_one(&mut *tx)
    .await?;
    if taken {
        return Err(name_taken());
    }
    let orphaned = match free {
        Some(free) => take_free_row(&mut tx, free, me.id, &new).await?,
        None => Vec::new(),
    };
    let renamed_at: Option<DateTime<Utc>> = match sqlx::query_scalar(
        "UPDATE users SET name = $2, renamed_at = CASE WHEN $3 THEN renamed_at ELSE now() END WHERE id = $1 RETURNING renamed_at",
    )
        .bind(me.id)
        .bind(&new)
        .bind(own_hold.is_some())
        .fetch_one(&mut *tx)
        .await
    {
        Ok(at) => at,
        Err(e) if unique_violation(&e) => return Err(name_taken()),
        Err(e) => return Err(e.into()),
    };
    sqlx::query("UPDATE about_files SET name = $2 WHERE name = $1").bind(&me.name).bind(&new).execute(&mut *tx).await?;
    sqlx::query("DELETE FROM held_names WHERE name = $1 AND user_id = $2").bind(&new).bind(me.id).execute(&mut *tx).await?;
    sqlx::query(
        "INSERT INTO held_names (name, user_id, until) VALUES ($1, $2, COALESCE($4, now() + make_interval(days => $3)))
         ON CONFLICT (name) DO UPDATE SET user_id = EXCLUDED.user_id, until = EXCLUDED.until",
    )
    .bind(&me.name)
    .bind(me.id)
    .bind(HOLD_DAYS as i32)
    .bind(own_hold)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;

    let (mut redis, from, to) = (s.redis.clone(), me.name.clone(), new.clone());
    let told = tokio::spawn(async move { presence::publish_renamed(&mut redis, &from, &to).await });
    tokio::spawn(async move { profile::drop_pictures(&s, &orphaned).await });
    let _ = told.await;
    log::info!("{}: renamed to {new}", me.name);
    Ok(Json(json!({ "id": me.id, "name": new, "renamed_at": renamed_at })))
}

pub(crate) fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/signup", post(signup))
        .route("/api/login", post(login))
        .route("/api/logout", post(logout))
        .route("/api/logout-all", post(logout_all))
        .route("/api/me", get(me))
        .route("/api/password", post(change_password))
        .route("/api/name", post(change_name))
}

pub(crate) async fn passwd(db: &PgPool, redis_url: &str, name: &str) -> anyhow::Result<()> {
    let name = name.trim().to_lowercase();
    anyhow::ensure!(valid_name(&name), "bad name. use a-z 0-9 _ - (1 to 32)");
    anyhow::ensure!(!is_held(db, &name, None).await?, "{name} is held for the account that renamed away from it. wait for the hold to end, or use their new name");
    let password = random_password();
    let hash = hash_password(&password).ok_or_else(|| anyhow::anyhow!("could not hash"))?;
    let id: Uuid = sqlx::query_scalar(
        "INSERT INTO users (name, password_hash) VALUES ($1, $2)
         ON CONFLICT (name) DO UPDATE SET password_hash = EXCLUDED.password_hash
         RETURNING id",
    )
    .bind(&name)
    .bind(&hash)
    .fetch_one(db)
    .await?;
    sqlx::query("DELETE FROM logins WHERE user_id = $1").bind(id).execute(db).await?;
    let told = async { presence::publish_logins_ended(&mut crate::connect_redis(redis_url).await, id).await };
    if tokio::time::timeout(TELL_TIMEOUT, told).await.is_err() {
        log::warn!("{name}: redis did not answer. open connections end at their next check");
    }
    println!("{name}: the new password is  {password}");
    println!("every login of {name} is out. this is the only time it is shown.");
    Ok(())
}

fn random_password() -> String {
    const ALPHABET: &[u8] = b"abcdefghijkmnpqrstuvwxyz23456789";
    let mut bytes = [0u8; 16];
    OsRng.fill_bytes(&mut bytes);
    bytes.iter().map(|b| ALPHABET[(*b % 32) as usize] as char).collect()
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    #[test]
    fn only_the_owner_acts_as_a_name() {
        let me = |name: &str| Me(Some(Account { id: Uuid::nil(), name: name.into() }));
        assert_eq!(may_act_as("alice", &me("alice")).expect("the owner").name, "alice");
        assert_eq!(may_act_as("alice", &me("bob")).expect_err("someone else").into_response().status(), StatusCode::FORBIDDEN);
        assert_eq!(may_act_as("alice", &Me(None)).expect_err("logged out").into_response().status(), StatusCode::UNAUTHORIZED);
        assert_eq!(may_act_as("nobody-has-this", &Me(None)).expect_err("an unclaimed name").into_response().status(), StatusCode::UNAUTHORIZED);
    }

    fn refused(raw: &str) -> bool {
        match clean_new_password(raw) {
            Ok(_) => false,
            Err(e) => {
                assert_eq!(e.into_response().status(), StatusCode::BAD_REQUEST);
                true
            }
        }
    }

    #[test]
    fn a_new_password_needs_eight_characters_a_number_and_a_symbol() {
        assert!(!refused("abcdef1!"), "8 with a number and a symbol");
        assert!(!refused("correct horse battery 9!"));
        assert!(!refused("пароль-12"), "letters of any script, a hyphen is a symbol");
        assert!(refused("abcde1!"), "7 is too short");
        assert!(refused("abcdefgh!"), "no number");
        assert!(refused("abcdefgh1"), "no symbol");
        assert!(refused("abcd efg1"), "a space is not a symbol");
        assert!(refused(&format!("{}1!", "a".repeat(127))), "129 is too long");
        assert!(!refused(&format!("{}1!", "a".repeat(126))), "128 is fine");
        assert!(!refused("abcdef\u{ff11}!"));
        assert!(refused("abcde\u{0301}1!"), "7 characters after nfkc");
    }

    #[test]
    fn logging_in_asks_only_the_length() {
        assert!(clean_password("correct horse battery").is_some());
        assert!(clean_password("short").is_none());
    }

    fn hash_with(algorithm: Algorithm, version: Version, m: u32, t: u32, p: u32, password: &str) -> String {
        let salt = SaltString::generate(&mut OsRng);
        Argon2::new(algorithm, version, Params::new(m, t, p, None).unwrap())
            .hash_password(password.as_bytes(), &salt)
            .unwrap()
            .to_string()
    }

    #[test]
    fn a_hash_on_other_settings_needs_a_rehash() {
        let current = hash_password("correct horse battery 9!").unwrap();
        assert!(!needs_rehash(&current), "today's settings: {current}");
        let pw = "correct horse battery 9!";
        assert!(needs_rehash(&hash_with(Algorithm::Argon2id, Version::V0x13, 8_192, 2, 1, pw)), "less memory");
        assert!(needs_rehash(&hash_with(Algorithm::Argon2id, Version::V0x13, ARGON2_M_COST_KIB, 1, 1, pw)), "fewer passes");
        assert!(needs_rehash(&hash_with(Algorithm::Argon2id, Version::V0x13, ARGON2_M_COST_KIB, 2, 2, pw)), "more lanes");
        assert!(needs_rehash(&hash_with(Algorithm::Argon2i, Version::V0x13, ARGON2_M_COST_KIB, 2, 1, pw)), "argon2i");
        assert!(needs_rehash(&hash_with(Algorithm::Argon2id, Version::V0x10, ARGON2_M_COST_KIB, 2, 1, pw)), "version 0x10");
        assert!(!needs_rehash("not a hash"), "nothing verifies against it, nothing to rehash");
    }

    #[tokio::test]
    async fn a_right_password_on_an_old_hash_comes_back_hashed_on_todays_settings() {
        let pw = "correct horse battery 9!";
        let old = hash_with(Algorithm::Argon2id, Version::V0x13, 8_192, 1, 1, pw);
        let Verdict::Right { upgraded: Some(new) } = verify_blocking(pw.into(), Some(old.clone())).await else {
            panic!("a right password on an old hash is right, with a new hash");
        };
        assert_ne!(new, old);
        assert!(!needs_rehash(&new), "the new one is on today's settings: {new}");
        assert!(verify_password(pw, &new), "and it is the same password");

        assert!(matches!(verify_blocking("wrong guess 1!".into(), Some(old)).await, Verdict::Wrong));
        let current = hash_password(pw).unwrap();
        assert!(matches!(verify_blocking(pw.into(), Some(current)).await, Verdict::Right { upgraded: None }));
        assert!(matches!(verify_blocking(pw.into(), None).await, Verdict::Wrong));
    }

    #[tokio::test]
    #[ignore]
    async fn an_upgrade_only_replaces_the_hash_it_was_made_from() {
        let pool = test_db().await;
        let run = std::process::id();
        let id = row(&pool, &format!("rehash-{run}"), Some("old-hash")).await;
        let stored = |pool: PgPool| async move {
            sqlx::query_scalar::<_, Option<String>>("SELECT password_hash FROM users WHERE id = $1")
                .bind(id)
                .fetch_one(&pool)
                .await
                .unwrap()
        };
        upgrade_hash(&pool, id, "old-hash", "new-hash").await;
        assert_eq!(stored(pool.clone()).await.as_deref(), Some("new-hash"));
        upgrade_hash(&pool, id, "old-hash", "stale-hash").await;
        assert_eq!(stored(pool.clone()).await.as_deref(), Some("new-hash"));
    }

    pub(crate) async fn test_db() -> PgPool {
        let url = std::env::var("TEST_DATABASE_URL").expect("TEST_DATABASE_URL: the postgres to run this against");
        let pool = crate::db_pool::options().max_connections(2).connect(&url).await.expect("connect");
        crate::schema::ensure(&pool).await.expect("schema");
        pool
    }

    pub(crate) async fn row(pool: &PgPool, name: &str, hash: Option<&str>) -> Uuid {
        sqlx::query_scalar("INSERT INTO users (name, password_hash) VALUES ($1, $2) RETURNING id")
            .bind(name)
            .bind(hash)
            .fetch_one(pool)
            .await
            .expect("a row")
    }

    pub(crate) async fn rename_unfinished(pool: &PgPool, id: Uuid, old: &str, new: &str) -> (sqlx::Transaction<'static, sqlx::Postgres>, i32) {
        let mut tx = pool.begin().await.expect("a rename");
        sqlx::query("UPDATE users SET name = $2, renamed_at = now() WHERE id = $1").bind(id).bind(new).execute(&mut *tx).await.expect("the new name");
        sqlx::query("INSERT INTO held_names (name, user_id, until) VALUES ($1, $2, now() + interval '30 days')")
            .bind(old)
            .bind(id)
            .execute(&mut *tx)
            .await
            .expect("the hold");
        let pid = sqlx::query_scalar("SELECT pg_backend_pid()").fetch_one(&mut *tx).await.expect("a pid");
        (tx, pid)
    }

    pub(crate) async fn hold_rows(pool: &PgPool, name: &str, step: &str, when: &str) -> sqlx::Transaction<'static, sqlx::Postgres> {
        let key = rand::random::<i64>();
        sqlx::raw_sql(&format!(
            "CREATE FUNCTION {name}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM pg_advisory_xact_lock({key}); RETURN COALESCE(NEW, OLD); END $$;
             CREATE TRIGGER {name} BEFORE {step} FOR EACH ROW WHEN ({when}) EXECUTE FUNCTION {name}()"
        ))
        .execute(pool)
        .await
        .expect("a held row");
        let mut tx = pool.begin().await.expect("a holder");
        sqlx::query("SELECT pg_advisory_xact_lock($1)").bind(key).execute(&mut *tx).await.expect("the lock");
        tx
    }

    pub(crate) type Change = std::sync::Arc<dyn Fn() -> std::pin::Pin<Box<dyn std::future::Future<Output = ()> + Send>> + Send + Sync>;

    #[derive(Clone, Default)]
    pub(crate) struct Gap(std::sync::Arc<std::sync::Mutex<(usize, Option<Change>)>>);

    impl Gap {
        pub(crate) fn before(&self, query: usize, change: Change) {
            *self.0.lock().unwrap() = (query, Some(change));
        }

        pub(crate) fn unreached(&self) -> bool {
            self.0.lock().unwrap().1.take().is_some()
        }

        fn next(&self) -> Option<Change> {
            let mut gap = self.0.lock().unwrap();
            gap.0 = gap.0.saturating_sub(1);
            if gap.0 == 0 { gap.1.take() } else { None }
        }

        pub(crate) async fn pool(&self) -> PgPool {
            test_db().await.close().await;
            let gap = self.clone();
            sqlx::postgres::PgPoolOptions::new()
                .max_connections(1)
                .before_acquire(move |_, _| {
                    let change = gap.next();
                    Box::pin(async move {
                        if let Some(change) = change {
                            change().await;
                        }
                        Ok(true)
                    })
                })
                .connect(&std::env::var("TEST_DATABASE_URL").unwrap())
                .await
                .unwrap()
        }
    }

    pub(crate) async fn let_go_after_a_cut(held: sqlx::Transaction<'static, sqlx::Postgres>) {
        tokio::time::sleep(crate::db_pool::LONGEST_STATEMENT + std::time::Duration::from_secs(1)).await;
        held.rollback().await.expect("let go");
    }

    #[tokio::test]
    #[ignore]
    async fn a_signup_whose_first_login_is_cut_still_signs_in_once() {
        let pool = test_db().await;
        let name = format!("scut{}", std::process::id());
        let s = crate::test_state(crate::connect_postgres(&std::env::var("TEST_DATABASE_URL").unwrap(), true).await, crate::shield::Config::from_vars(|_| None)).await;
        let held = hold_rows(&pool, &name, "INSERT ON logins", &format!("NEW.name = '{name}'")).await;
        let body = Credentials { name: name.clone(), password: "long-enough-1!".into(), turnstile_token: None };
        let (done, ()) = tokio::join!(signup(State(s), HeaderMap::new(), Ok(Json(body))), let_go_after_a_cut(held));
        let logins: i64 = sqlx::query_scalar("SELECT count(*) FROM logins WHERE name = $1").bind(&name).fetch_one(&pool).await.unwrap();
        let accounts = rows_named(&pool, &name).await;
        sqlx::query(&format!("DROP FUNCTION {name} CASCADE")).execute(&pool).await.unwrap();
        sqlx::query("DELETE FROM users WHERE name = $1").bind(&name).execute(&pool).await.unwrap();
        assert_eq!(done.map(|r| r.status()).map_err(|e| e.message().to_owned()), Ok(StatusCode::CREATED));
        assert_eq!((accounts, logins), (1, 1));
    }

    pub(crate) async fn until_waiting_on(pool: &PgPool, pid: i32) {
        for _ in 0..1000 {
            let waiting: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid)))")
                .bind(pid)
                .fetch_one(pool)
                .await
                .expect("the waiting list");
            if waiting {
                return;
            }
            tokio::time::sleep(std::time::Duration::from_millis(10)).await;
        }
        panic!("nothing waited on the rename");
    }

    pub(crate) async fn rows_named(pool: &PgPool, name: &str) -> i64 {
        sqlx::query_scalar("SELECT count(*) FROM users WHERE name = $1").bind(name).fetch_one(pool).await.expect("a count")
    }

    async fn edge(pool: &PgPool, follower: Uuid, followed: Uuid, at: DateTime<Utc>) {
        sqlx::query("INSERT INTO follows (follower_id, followed_id, followed_at) VALUES ($1, $2, $3)")
            .bind(follower)
            .bind(followed)
            .bind(at)
            .execute(pool)
            .await
            .expect("an edge");
    }

    pub(crate) async fn edges_of(pool: &PgPool, follower: Uuid) -> Vec<(Uuid, DateTime<Utc>)> {
        sqlx::query_as("SELECT followed_id, followed_at FROM follows WHERE follower_id = $1")
            .bind(follower)
            .fetch_all(pool)
            .await
            .expect("edges")
    }

    #[tokio::test]
    #[ignore]
    async fn taking_a_free_name_keeps_its_followers() {
        let pool = test_db().await;
        let run = std::process::id();
        let alice = row(&pool, &format!("alice-{run}"), Some("alice-hash")).await;
        let fan = row(&pool, &format!("fan-{run}"), Some("fan-hash")).await;
        let both = row(&pool, &format!("both-{run}"), Some("both-hash")).await;
        let name = format!("nova-{run}");
        let nova = row(&pool, &name, None).await;
        let then: DateTime<Utc> = "2024-01-02T03:04:05Z".parse().unwrap();
        let later: DateTime<Utc> = "2024-06-07T08:09:10Z".parse().unwrap();
        edge(&pool, fan, nova, then).await;
        edge(&pool, both, nova, later).await;
        edge(&pool, both, alice, then).await;
        edge(&pool, alice, nova, then).await;

        let mut tx = pool.begin().await.unwrap();
        let orphaned = take_free_row(&mut tx, nova, alice, &name).await.expect("the free row is taken");
        sqlx::query("UPDATE users SET name = $2 WHERE id = $1").bind(alice).bind(&name).execute(&mut *tx).await.unwrap();
        tx.commit().await.unwrap();

        assert_eq!(orphaned, profile::picture_keys(nova));
        assert_eq!(edges_of(&pool, fan).await, vec![(alice, then)]);
        assert_eq!(edges_of(&pool, both).await, vec![(alice, then)]);
        assert_eq!(edges_of(&pool, alice).await, vec![]);
        assert_eq!(
            crate::follows::stats(&pool, &name, Some(fan)).await.unwrap(),
            crate::follows::Stats { followers: 2, following: true, follows_you: false }
        );
    }

    #[tokio::test]
    #[ignore]
    async fn taking_a_free_name_brings_no_old_friend_notice_back() {
        let pool = test_db().await;
        let run = std::process::id();
        let alice = row(&pool, &format!("alice-back{run}"), Some("h")).await;
        let [left, friend] = [row(&pool, &format!("left-back{run}"), Some("h")).await, row(&pool, &format!("friend-back{run}"), Some("h")).await];
        let name = format!("nova-back{run}");
        let nova = row(&pool, &name, None).await;
        for fan in [left, friend] {
            sqlx::query("INSERT INTO notifications (user_id, kind, actor_id) VALUES ($1, 'follow', $2)").bind(fan).bind(alice).execute(&pool).await.unwrap();
            edge(&pool, fan, nova, Utc::now()).await;
        }
        edge(&pool, alice, friend, Utc::now()).await;
        let shown = async || (crate::notify::ids_shown(&pool, left).await.len(), crate::notify::ids_shown(&pool, friend).await.len());
        let before = shown().await;

        let mut tx = pool.begin().await.unwrap();
        take_free_row(&mut tx, nova, alice, &name).await.expect("the free row is taken");
        tx.commit().await.unwrap();
        let after = shown().await;
        sqlx::query("DELETE FROM follows WHERE follower_id = $1").bind(alice).execute(&pool).await.unwrap();
        let once_gone = shown().await;
        sqlx::query("DELETE FROM users WHERE id = ANY($1)").bind(vec![alice, left, friend]).execute(&pool).await.unwrap();
        assert_eq!([before, after, once_gone], [(0, 1), (0, 1), (0, 1)], "alice took left's request back long ago, and is still friend's friend");
    }

    #[tokio::test]
    #[ignore]
    async fn a_free_row_with_favorites_is_taken_and_a_claimed_one_keeps_them() {
        let pool = test_db().await;
        let run = std::process::id();
        let alice = row(&pool, &format!("alice-fav{run}"), Some("h")).await;
        let [free, claimed] = [row(&pool, &format!("free-fav{run}"), None).await, row(&pool, &format!("claimed-fav{run}"), Some("h")).await];
        let board: Uuid = sqlx::query_scalar("INSERT INTO boards (slug, name, hue, slot_cap, bump_limit, post_max) VALUES ($1, $1, 200, 100, 300, 2000) RETURNING id").bind(format!("takefav{run}")).fetch_one(&pool).await.unwrap();
        let thread: Uuid = sqlx::query_scalar("INSERT INTO board_threads (board_id, slug, subject, poster_hash, bump_limit, auto_archive) VALUES ($1, 'kept', 'kept', '\\x01', 300, true) RETURNING id").bind(board).fetch_one(&pool).await.unwrap();
        for who in [alice, free, claimed] {
            sqlx::query("INSERT INTO board_watches (user_id, thread_id) VALUES ($1, $2)").bind(who).bind(thread).execute(&pool).await.unwrap();
        }
        let mut tx = pool.begin().await.unwrap();
        take_free_row(&mut tx, free, alice, &format!("free-fav{run}")).await.expect("the free row is taken");
        take_free_row(&mut tx, claimed, alice, &format!("claimed-fav{run}")).await.expect_err("the row is somebody's");
        tx.commit().await.unwrap();
        let mut left: Vec<Uuid> = sqlx::query_scalar("SELECT user_id FROM board_watches WHERE thread_id = $1").bind(thread).fetch_all(&pool).await.unwrap();
        sqlx::query("DELETE FROM board_watches WHERE thread_id = $1").bind(thread).execute(&pool).await.unwrap();
        sqlx::query("DELETE FROM board_threads WHERE id = $1").bind(thread).execute(&pool).await.unwrap();
        sqlx::query("DELETE FROM boards WHERE id = $1").bind(board).execute(&pool).await.unwrap();
        sqlx::query("DELETE FROM users WHERE id = ANY($1)").bind(vec![alice, claimed]).execute(&pool).await.unwrap();
        left.sort();
        let mut want = vec![alice, claimed];
        want.sort();
        assert_eq!(left, want);
    }

    #[tokio::test]
    #[ignore]
    async fn a_free_name_claimed_meanwhile_is_taken_not_deleted() {
        let pool = test_db().await;
        let run = std::process::id();
        let bob = row(&pool, &format!("bob-{run}"), Some("bob-hash")).await;
        let name = format!("nova2-{run}");
        let nova = row(&pool, &name, None).await;
        let claimed: Option<Uuid> = sqlx::query_scalar(
            "INSERT INTO users (name, password_hash) VALUES ($1, $2)
             ON CONFLICT (name) DO UPDATE SET password_hash = EXCLUDED.password_hash
             WHERE users.password_hash IS NULL
             RETURNING id",
        )
        .bind(&name)
        .bind("carol-hash")
        .fetch_optional(&pool)
        .await
        .unwrap();
        assert_eq!(claimed, Some(nova));

        let mut tx = pool.begin().await.unwrap();
        let err = take_free_row(&mut tx, nova, bob, &name).await.expect_err("the row is somebody's now");
        assert_eq!(err.into_response().status(), StatusCode::CONFLICT);
        tx.rollback().await.unwrap();

        let hash: Option<String> = sqlx::query_scalar("SELECT password_hash FROM users WHERE id = $1").bind(nova).fetch_one(&pool).await.unwrap();
        assert_eq!(hash.as_deref(), Some("carol-hash"));
    }

    #[tokio::test]
    #[ignore]
    async fn a_held_name_is_somebodys_while_the_hold_lasts() {
        let pool = test_db().await;
        let run = std::process::id();
        let nova_name = format!("nova3-{run}");
        let nova = row(&pool, &nova_name, Some("nova-hash")).await;
        let alice = format!("alice3-{run}");
        sqlx::query("INSERT INTO held_names (name, user_id, until) VALUES ($1, $2, now() + interval '30 days')")
            .bind(&alice)
            .bind(nova)
            .execute(&pool)
            .await
            .unwrap();

        assert!(is_claimed(&pool, &alice).await.unwrap(), "a held name is somebody's");
        assert!(is_claimed(&pool, &nova_name).await.unwrap(), "an account's name is somebody's");
        assert!(!is_claimed(&pool, &format!("nobody3-{run}")).await.unwrap(), "a name nobody used is free");

        sqlx::query("UPDATE held_names SET until = now() - interval '1 second' WHERE name = $1").bind(&alice).execute(&pool).await.unwrap();
        assert!(!is_claimed(&pool, &alice).await.unwrap(), "a lapsed hold holds nothing");
    }

    #[tokio::test]
    #[ignore]
    async fn signing_up_as_a_name_during_its_rename_is_refused() {
        let pool = test_db().await;
        let run = std::process::id();
        let old = format!("midold5-{run}");
        let new = format!("midnew5-{run}");
        let alice = row(&pool, &old, Some("alice-hash")).await;
        let s = crate::test_state(pool.clone(), crate::shield::Config::from_vars(|_| None)).await;
        let watch = test_db().await;
        let (rename, pid) = rename_unfinished(&watch, alice, &old, &new).await;
        let mut headers = HeaderMap::new();
        headers.insert("x-forwarded-for", HeaderValue::from_str(&format!("signup-{run}")).unwrap());
        let body = Credentials { name: old.clone(), password: "a long enough one 7!".into(), turnstile_token: None };
        let asked = tokio::spawn(signup(State(s), headers, Ok(Json(body))));
        until_waiting_on(&watch, pid).await;
        rename.commit().await.unwrap();
        let status = asked.await.unwrap().into_response().status();
        assert_eq!(status, StatusCode::CONFLICT, "the old name is held for the account that left it");
        assert_eq!(rows_named(&pool, &old).await, 0, "no account under the held name");
    }

    #[tokio::test]
    #[ignore]
    async fn a_name_is_free_only_when_nobody_has_it() {
        let pool = test_db().await;
        let run = std::process::id();
        let owner = format!("nf-owner-{run}");
        let id = row(&pool, &owner, Some("hash")).await;
        let held = format!("nf-held-{run}");
        sqlx::query("INSERT INTO held_names (name, user_id, until) VALUES ($1, $2, now() + interval '30 days')").bind(&held).bind(id).execute(&pool).await.unwrap();
        let bare = format!("nf-bare-{run}");
        row(&pool, &bare, None).await;

        assert!(!name_free(&pool, &owner).await.unwrap(), "an account's name");
        assert!(!name_free(&pool, &held).await.unwrap(), "a held name");
        assert!(!name_free(&pool, "Bad Name").await.unwrap(), "not a name");
        assert!(name_free(&pool, &bare).await.unwrap(), "a name with no account");
        assert!(name_free(&pool, &format!("nf-nobody-{run}")).await.unwrap(), "a name nobody used");
    }

    async fn logins_of(pool: &PgPool, id: Uuid) -> Vec<String> {
        sqlx::query_scalar("SELECT name FROM logins WHERE user_id = $1").bind(id).fetch_all(pool).await.unwrap()
    }

    #[tokio::test]
    #[ignore]
    async fn a_login_checked_against_the_old_password_does_not_outlive_its_change() {
        let (pool, watch) = (test_db().await, test_db().await);
        let id = row(&pool, &format!("pwl-{}", std::process::id()), Some("old-hash")).await;
        let mut change = watch.begin().await.unwrap();
        let pid: i32 = sqlx::query_scalar("SELECT pg_backend_pid()").fetch_one(&mut *change).await.unwrap();
        sqlx::query("UPDATE users SET password_hash = 'new-hash' WHERE id = $1").bind(id).execute(&mut *change).await.unwrap();
        let db = pool.clone();
        let asked = tokio::spawn(async move { open_login_with(&db, id, Some("old-hash")).await });
        until_waiting_on(&watch, pid).await;
        change.commit().await.unwrap();
        assert_eq!(asked.await.unwrap().unwrap(), None);
        assert_eq!(logins_of(&pool, id).await, Vec::<String>::new());
        assert!(open_login_with(&pool, id, Some("new-hash")).await.unwrap().is_some());
        sqlx::query("DELETE FROM users WHERE id = $1").bind(id).execute(&pool).await.unwrap();
    }

    #[tokio::test]
    #[ignore]
    async fn a_password_change_ends_a_login_still_being_written() {
        let (pool, watch) = (test_db().await, test_db().await);
        let name = format!("pwc-{}", std::process::id());
        let id = row(&pool, &name, Some(NO_PASSWORD)).await;
        let s = crate::test_state(pool.clone(), crate::shield::Config::from_vars(|_| None)).await;
        let mut login = watch.begin().await.unwrap();
        let pid: i32 = sqlx::query_scalar("SELECT pg_backend_pid()").fetch_one(&mut *login).await.unwrap();
        open_login_with(&mut *login, id, Some(NO_PASSWORD)).await.unwrap().unwrap();
        let body = PasswordChange { old: String::new(), new: "a long enough one 7!".into() };
        let asked = tokio::spawn(change_password(State(s), HeaderMap::new(), Me(Some(Account { id, name })), Ok(Json(body))));
        until_waiting_on(&watch, pid).await;
        login.commit().await.unwrap();
        assert_eq!(asked.await.unwrap().unwrap(), StatusCode::NO_CONTENT);
        assert_eq!(logins_of(&pool, id).await, Vec::<String>::new());
        sqlx::query("DELETE FROM users WHERE id = $1").bind(id).execute(&pool).await.unwrap();
    }

    #[tokio::test]
    #[ignore]
    async fn logging_in_during_a_rename_works() {
        let (pool, watch) = (test_db().await, test_db().await);
        let run = std::process::id();
        let (old, new) = (format!("lgo-{run}"), format!("lgn-{run}"));
        let id = row(&pool, &old, Some("hash")).await;
        let (rename, pid) = rename_unfinished(&watch, id, &old, &new).await;
        let (db, name) = (pool.clone(), old.clone());
        let asked = tokio::spawn(async move { open_login(&db, &Account { id, name }).await });
        until_waiting_on(&watch, pid).await;
        rename.commit().await.unwrap();
        asked.await.unwrap().expect("a login");
        assert_eq!(logins_of(&pool, id).await, vec![new]);
        sqlx::query("DELETE FROM users WHERE id = $1").bind(id).execute(&pool).await.unwrap();
    }

    #[tokio::test]
    #[ignore]
    async fn a_rename_is_told_while_storage_does_not_answer() {
        let pool = test_db().await;
        let run = std::process::id();
        let (old, new) = (format!("rts-{run}"), format!("rtn-{run}"));
        let id = row(&pool, &old, None).await;
        row(&pool, &new, None).await;
        let silent = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let mut s = crate::test_state(pool.clone(), crate::shield::Config::from_vars(|_| None)).await;
        s.s3.endpoint = format!("http://{}", silent.local_addr().unwrap());
        let ask = change_name(State(s.clone()), HeaderMap::new(), Me(Some(Account { id, name: old.clone() })), Ok(Json(NameChange { name: new.clone(), password: String::new() })));
        let answered = tokio::time::timeout(Duration::from_secs(3), ask).await;
        let told: redis::streams::StreamRangeReply = s.redis.clone().xrevrange_count(presence::EVENTS_KEY, "+", "-", 200).await.unwrap();
        let told = told.ids.iter().any(|e| e.get::<String>("name").as_ref() == Some(&old) && e.get::<String>("to").as_ref() == Some(&new));
        sqlx::query("DELETE FROM users WHERE id = $1").bind(id).execute(&pool).await.unwrap();
        assert!(answered.is_ok_and(|a| a.is_ok()), "the rename waited for storage");
        assert!(told, "chat was not told");
    }

    #[tokio::test]
    #[ignore]
    async fn a_rename_asked_under_an_older_name_is_refused() {
        let pool = test_db().await;
        let run = std::process::id();
        let [first, second, third] = [1, 2, 3].map(|n| format!("rst{n}-{run}"));
        let id = row(&pool, &second, None).await;
        for held in [&first, &third] {
            sqlx::query("INSERT INTO held_names (name, user_id, until) VALUES ($1, $2, now() + interval '30 days')").bind(held).bind(id).execute(&pool).await.unwrap();
        }
        let s = crate::test_state(pool.clone(), crate::shield::Config::from_vars(|_| None)).await;
        let rename = |shown: &str| change_name(State(s.clone()), HeaderMap::new(), Me(Some(Account { id, name: shown.to_owned() })), Ok(Json(NameChange { name: third.clone(), password: String::new() })));
        let stale = rename(&first).await.map(|_| ()).map_err(|e| e.status());
        let left = rows_named(&pool, &second).await;
        let fresh = rename(&second).await.map(|_| ()).map_err(|e| e.status());
        let held = is_held(&pool, &second, None).await.unwrap();
        sqlx::query("DELETE FROM users WHERE id = $1").bind(id).execute(&pool).await.unwrap();
        assert_eq!((stale, left), (Err(StatusCode::CONFLICT), 1));
        assert_eq!((fresh, held), (Ok(()), true), "the name it left is held");
    }

    #[test]
    fn going_back_to_your_own_held_name_never_waits() {
        let now = Utc::now();
        let yesterday = Some(now - chrono::Duration::days(1));
        let long_ago = Some(now - chrono::Duration::days(RENAME_DAYS + 1));
        assert!(rename_wait(None, false, now).is_ok(), "never renamed");
        assert!(rename_wait(long_ago, false, now).is_ok(), "the wait is over");
        let refused = rename_wait(yesterday, false, now).expect_err("once in 30 days");
        assert_eq!(refused.into_response().status(), StatusCode::FORBIDDEN);
        assert!(rename_wait(yesterday, true, now).is_ok(), "back onto a name held for me: any time");
    }

    #[test]
    fn no_password_is_not_a_password() {
        assert!(!is_password(NO_PASSWORD));
        assert!(is_password("$argon2id$v=19$m=19456,t=2,p=1$abc$def"));
        assert!(!verify_password("!no-password", NO_PASSWORD));
        assert!(!verify_password("", NO_PASSWORD));
        assert!(!needs_rehash(NO_PASSWORD));
    }

    #[tokio::test]
    #[ignore]
    async fn the_admin_pin_survives_a_rename_and_is_not_handed_on() {
        let pool = test_db().await;
        let run = std::process::id();
        let boss = format!("boss-{run}");
        let id = row(&pool, &boss, Some("boss-hash")).await;
        let admins = crate::debug::admins_with_accounts(&pool, vec![boss.clone()]).await.unwrap();
        assert_eq!(admins, vec![Account { id, name: boss.clone() }]);
        sqlx::query("UPDATE users SET name = $2 WHERE id = $1").bind(id).bind(format!("boss2-{run}")).execute(&pool).await.unwrap();
        let stranger = row(&pool, &boss, Some("stranger-hash")).await;
        let admins = crate::debug::admins_with_accounts(&pool, vec![boss.clone()]).await.unwrap();
        assert_eq!(admins.iter().map(|a| a.id).collect::<Vec<_>>(), vec![id], "still the first account, by id");
        assert!(!admins.iter().any(|a| a.id == stranger), "the stranger is no admin");
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore]
    async fn renaming_the_maker_of_a_group_does_not_deadlock_with_adding_to_it() {
        let pool = test_db().await;
        let wide = sqlx::postgres::PgPoolOptions::new().max_connections(6).connect(&std::env::var("TEST_DATABASE_URL").unwrap()).await.unwrap();
        let s = crate::test_state(wide, crate::shield::Config::from_vars(|_| None)).await;
        let run = std::process::id();
        for (i, adding) in [
            "INSERT INTO channels (server, name, created_by_id) VALUES ($1, 'extra', $2)",
            "INSERT INTO group_banned_words (group_name, word, normalized, created_by) VALUES ($1, 'extra', 'extra', $2)",
        ]
        .into_iter()
        .enumerate()
        {
            let (was, now, group) = (format!("rnd{run}-a{i}"), format!("rnd{run}-b{i}"), format!("rnd{run}-{i}"));
            let maker = row(&pool, &was, None).await;
            sqlx::query("INSERT INTO groups (name, badge, color, created_by, created_by_id) VALUES ($1, 'RND', '#5865f2', $2, $3)").bind(&group).bind(&was).bind(maker).execute(&pool).await.unwrap();
            sqlx::query("INSERT INTO memberships (name, group_name, user_id, owner) VALUES ($1, $2, $3, true)").bind(&was).bind(&group).bind(maker).execute(&pool).await.unwrap();
            let mut tx = pool.begin().await.unwrap();
            sqlx::query("SELECT 1 FROM groups WHERE name = $1 FOR UPDATE").bind(&group).execute(&mut *tx).await.unwrap();
            let renaming = {
                let (s, me, name) = (s.clone(), Account { id: maker, name: was.clone() }, now.clone());
                tokio::spawn(async move { change_name(State(s), HeaderMap::new(), Me(Some(me)), Ok(Json(NameChange { name, password: Default::default() }))).await.map(|_| ()) })
            };
            tokio::time::sleep(std::time::Duration::from_millis(400)).await;
            let added = sqlx::query(adding).bind(&group).bind(maker).execute(&mut *tx).await.map(|_| ());
            let kept = tx.commit().await;
            let renamed = renaming.await.unwrap();
            let maker_now: Option<String> = sqlx::query_scalar("SELECT created_by FROM groups WHERE name = $1").bind(&group).fetch_one(&pool).await.unwrap();
            sqlx::query("DELETE FROM groups WHERE name = $1").bind(&group).execute(&pool).await.unwrap();
            sqlx::query("DELETE FROM users WHERE id = $1").bind(maker).execute(&pool).await.unwrap();
            assert!(added.is_ok() && kept.is_ok(), "adding: {added:?}");
            assert!(renamed.is_ok(), "renaming: {:?}", renamed.map_err(|e| e.message().to_owned()));
            assert_eq!(maker_now, Some(now));
        }
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore]
    async fn banning_in_a_group_made_while_its_maker_renames_does_not_deadlock() {
        let pool = test_db().await;
        let wide = sqlx::postgres::PgPoolOptions::new().max_connections(6).connect(&std::env::var("TEST_DATABASE_URL").unwrap()).await.unwrap();
        let s = crate::test_state(wide, crate::shield::Config::from_vars(|_| None)).await;
        let run = std::process::id();
        let (was, now, other) = (format!("bnm{run}-a"), format!("bnm{run}-b"), format!("bnm{run}-c"));
        let mut ids = [Uuid::from_u128(rand::random()), Uuid::from_u128(rand::random())];
        ids.sort();
        let [member, maker] = ids;
        for (id, name) in [(maker, &was), (member, &other)] {
            sqlx::query("INSERT INTO users (id, name) VALUES ($1, $2)").bind(id).bind(name).execute(&pool).await.unwrap();
        }
        let pause = || tokio::time::sleep(std::time::Duration::from_millis(400));
        let mut maker_held = s.db.begin().await.unwrap();
        sqlx::query("SELECT 1 FROM users WHERE id = $1 FOR KEY SHARE").bind(maker).execute(&mut *maker_held).await.unwrap();
        let renaming = {
            let (s, me) = (s.clone(), Account { id: maker, name: was.clone() });
            tokio::spawn(async move { change_name(State(s), HeaderMap::new(), Me(Some(me)), Ok(Json(NameChange { name: now, password: Default::default() }))).await.map(|_| ()) })
        };
        pause().await;
        let making = crate::groups::make_group(&s.db, &s.redis, maker, &was, "bnm", "T", "#ffffff", None, "", true, 5);
        let mut banning = None;
        let mut member_held = pool.begin().await.unwrap();
        if let Ok(made) = tokio::time::timeout(std::time::Duration::from_secs(1), making).await {
            let group = made.unwrap().0;
            crate::groups::add_member(&s.db, member, &group).await.unwrap();
            sqlx::query("SELECT 1 FROM users WHERE id = $1 FOR UPDATE").bind(member).execute(&mut *member_held).await.unwrap();
            let (s, other) = (s.clone(), other.clone());
            banning = Some(tokio::spawn(async move { crate::group_mod::put_ban(&s.db, &s.redis, &group, (member, &other), Some(maker), "").await }));
            pause().await;
        }
        maker_held.rollback().await.unwrap();
        pause().await;
        member_held.rollback().await.unwrap();
        let renamed = renaming.await.unwrap().map_err(|e| e.message().to_owned());
        let done = match banning {
            Some(banning) => banning.await.unwrap(),
            None => Ok(true),
        };
        sqlx::query("DELETE FROM groups WHERE created_by_id = $1").bind(maker).execute(&pool).await.unwrap();
        sqlx::query("DELETE FROM users WHERE id = ANY($1)").bind(vec![maker, member]).execute(&pool).await.unwrap();
        assert_eq!(renamed, Ok(()));
        assert!(matches!(done, Ok(true)), "{done:?}");
    }

    struct Town {
        db: PgPool,
        base: String,
        tag: String,
    }

    impl Town {
        async fn new(tag: &str) -> Town {
            test_db().await.close().await;
            let db = sqlx::postgres::PgPoolOptions::new().max_connections(12).connect(&std::env::var("TEST_DATABASE_URL").unwrap()).await.unwrap();
            let s = crate::test_state(db.clone(), crate::shield::Config::from_vars(|_| None)).await;
            let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
            let base = format!("http://{}/api", listener.local_addr().unwrap());
            tokio::spawn(async move { axum::serve(listener, crate::router(s)).await.unwrap() });
            Town { db, base, tag: format!("{tag}{}{}", std::process::id(), rand::random::<u16>()) }
        }

        fn name(&self, who: &str) -> String {
            format!("{}-{who}", self.tag)
        }

        async fn person(&self, who: &str) -> (Uuid, String) {
            let name = self.name(who);
            let id = row(&self.db, &name, Some(NO_PASSWORD)).await;
            (id, format!("login={}", open_login(&self.db, &Account { id, name }).await.unwrap()))
        }

        async fn unclaimed(&self, name: &str) -> Uuid {
            let id = row(&self.db, &self.name(name), None).await;
            sqlx::query("INSERT INTO about_files (name, id, kind, mime, bytes) VALUES ($1, 1, 'image', 'image/webp', 1)").bind(self.name(name)).execute(&self.db).await.unwrap();
            id
        }

        fn ask(&self, cookie: &str, path: String, body: Value) -> tokio::task::JoinHandle<u16> {
            let ask = reqwest::Client::new().post(format!("{}/{path}", self.base)).header("cookie", cookie).json(&body);
            tokio::spawn(async move { ask.send().await.unwrap().status().as_u16() })
        }

        fn rename(&self, cookie: &str, to: &str) -> tokio::task::JoinHandle<u16> {
            self.ask(cookie, "name".into(), json!({ "name": self.name(to), "password": "" }))
        }

        fn follow(&self, cookie: &str, whom: &str) -> tokio::task::JoinHandle<u16> {
            self.ask(cookie, format!("users/{}/follow", self.name(whom)), json!({}))
        }

        fn unfollow(&self, cookie: &str, whom: &str) -> tokio::task::JoinHandle<u16> {
            self.ask(cookie, format!("users/{}/unfollow", self.name(whom)), json!({}))
        }

        async fn waiting_on(&self, pid: i32, many: usize) -> Vec<i32> {
            for _ in 0..1000 {
                let waits: Vec<i32> = sqlx::query_scalar("SELECT pid FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))").bind(pid).fetch_all(&self.db).await.unwrap();
                if waits.len() >= many {
                    return waits;
                }
                tokio::time::sleep(std::time::Duration::from_millis(5)).await;
            }
            panic!("{many} did not wait");
        }

        async fn followed(&self, follower: Uuid) -> Vec<Uuid> {
            edges_of(&self.db, follower).await.into_iter().map(|(id, _)| id).collect()
        }

        async fn close(self) {
            for table in ["about_files", "groups", "users"] {
                sqlx::query(&format!("DELETE FROM {table} WHERE starts_with(name, $1)")).bind(&self.tag).execute(&self.db).await.unwrap();
            }
        }
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore]
    async fn two_people_taking_names_the_other_follows_at_once_both_get_them() {
        let town = Town::new("two").await;
        let ((ann, ann_in), (bob, bob_in)) = (town.person("ann").await, town.person("bob").await);
        let (north, south) = (town.unclaimed("north").await, town.unclaimed("south").await);
        edge(&town.db, ann, south, Utc::now()).await;
        edge(&town.db, bob, north, Utc::now()).await;
        let mut held = town.db.begin().await.unwrap();
        let pid: i32 = sqlx::query_scalar("SELECT pg_backend_pid() FROM about_files WHERE starts_with(name, $1) FOR UPDATE").bind(&town.tag).fetch_all(&mut *held).await.unwrap()[0];
        let (one, two) = (town.rename(&ann_in, "north"), town.rename(&bob_in, "south"));
        town.waiting_on(pid, 2).await;
        held.rollback().await.unwrap();
        let answers = (one.await.unwrap(), two.await.unwrap());
        let now = (town.followed(ann).await, town.followed(bob).await);
        let left = (rows_named(&town.db, &town.name("ann")).await, rows_named(&town.db, &town.name("bob")).await);
        town.close().await;
        assert_eq!(answers, (200, 200));
        assert_eq!(now, (vec![bob], vec![ann]), "each follows the other under the new name");
        assert_eq!(left, (0, 0));
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore]
    async fn a_follow_or_unfollow_while_the_name_is_taken_counts() {
        let mut wrong = Vec::new();
        for late in [false, true] {
            let town = Town::new("fwt").await;
            let (ann, ann_in) = town.person("ann").await;
            let ((stays, _), (goes, goes_in), (comes, comes_in), (both, both_in)) = (town.person("stays").await, town.person("goes").await, town.person("comes").await, town.person("both").await);
            let north = town.unclaimed("north").await;
            for follower in [stays, goes, both] {
                edge(&town.db, follower, north, Utc::now()).await;
            }
            edge(&town.db, both, ann, Utc::now()).await;
            let mut held = Some(town.db.begin().await.unwrap());
            let (what, id) = if late { ("logins WHERE user_id = $1 FOR UPDATE", ann) } else { ("users WHERE id = $1 FOR KEY SHARE", north) };
            let pid: i32 = sqlx::query_scalar(&format!("SELECT pg_backend_pid() FROM {what}")).bind(id).fetch_one(&mut **held.as_mut().unwrap()).await.unwrap();
            let renamed = town.rename(&ann_in, "north");
            let rename = town.waiting_on(pid, 1).await[0];
            let asked = [town.unfollow(&goes_in, "north"), town.follow(&comes_in, "north"), town.unfollow(&both_in, "north")];
            if late {
                town.waiting_on(rename, 3).await;
                held.take().unwrap().rollback().await.unwrap();
            }
            let mut answers = Vec::new();
            for asked in asked {
                answers.push(tokio::time::timeout(std::time::Duration::from_secs(10), asked).await.expect("an answer").unwrap());
            }
            if let Some(held) = held {
                held.rollback().await.unwrap();
            }
            answers.push(renamed.await.unwrap());
            let both_want = if late { vec![] } else { vec![ann] };
            for (who, id, want) in [("stays", stays, vec![ann]), ("goes", goes, vec![]), ("comes", comes, vec![ann]), ("both", both, both_want)] {
                let got = town.followed(id).await;
                if got != want {
                    wrong.push(format!("late {late}: {who} follows {} names, not {}", got.len(), want.len()));
                }
            }
            if answers != [204, 204, 204, 200] {
                wrong.push(format!("late {late}: {answers:?}"));
            }
            town.close().await;
        }
        assert!(wrong.is_empty(), "{}", wrong.join("\n"));
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore]
    async fn a_name_with_inbox_rows_is_taken_while_their_channel_goes() {
        let town = Town::new("ich").await;
        let ((ann, ann_in), (bob, bob_in)) = (town.person("ann").await, town.person("bob").await);
        let north = town.unclaimed("north").await;
        let (group, room) = (town.name("g"), format!("{}/memes", town.name("g")));
        sqlx::query("INSERT INTO groups (name, badge, color, created_by_id) VALUES ($1, 'ICH', '#5865f2', $2)").bind(&group).bind(bob).execute(&town.db).await.unwrap();
        sqlx::query("INSERT INTO memberships (name, group_name, user_id, owner) VALUES ($1, $2, $3, true)").bind(town.name("bob")).bind(&group).bind(bob).execute(&town.db).await.unwrap();
        sqlx::query("INSERT INTO channels (server, name, home, created_by_id) VALUES ($1, 'general', true, $2), ($1, 'memes', false, $2)").bind(&group).bind(bob).execute(&town.db).await.unwrap();
        let mut rows = Vec::new();
        for (to, from) in [(north, bob), (bob, north)] {
            rows.push(sqlx::query_scalar::<_, i64>("INSERT INTO notifications (user_id, kind, actor_id, text, channel) VALUES ($1, 'chat', $2, 'words', $3) RETURNING id").bind(to).bind(from).bind(&room).fetch_one(&town.db).await.unwrap());
        }
        let mut held = town.db.begin().await.unwrap();
        let pid: i32 = sqlx::query_scalar("SELECT pg_backend_pid() FROM notifications WHERE id = $1 FOR UPDATE").bind(rows[0]).fetch_one(&mut *held).await.unwrap();
        let ask = reqwest::Client::new().delete(format!("{}/groups/{group}/channels/memes", town.base)).header("cookie", bob_in);
        let deleted = tokio::spawn(async move { ask.send().await.unwrap().status().as_u16() });
        let delete = town.waiting_on(pid, 1).await[0];
        let renamed = town.rename(&ann_in, "north");
        town.waiting_on(delete, 1).await;
        held.rollback().await.unwrap();
        let answers = (deleted.await.unwrap(), renamed.await.unwrap());
        let left: i64 = sqlx::query_scalar("SELECT count(*) FROM notifications WHERE channel = $1").bind(&room).fetch_one(&town.db).await.unwrap();
        let named: String = sqlx::query_scalar("SELECT name FROM users WHERE id = $1").bind(ann).fetch_one(&town.db).await.unwrap();
        let north = town.name("north");
        town.close().await;
        assert_eq!(answers, (204, 200));
        assert_eq!((left, named), (0, north));
    }
}
