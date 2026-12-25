use std::sync::OnceLock;

use argon2::password_hash::{PasswordHash, PasswordHasher, PasswordVerifier, SaltString};
use argon2::{Algorithm, Argon2, Params, Version};
use axum::extract::{Path, State};
use axum::http::{HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Json;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use chrono::{DateTime, Utc};
use rand::rngs::OsRng;
use rand::RngCore;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::{PgPool, Row as _};
use uuid::Uuid;

use crate::audit::{line, Audit};
use crate::auth::{self, cookie, open_account_session};
use crate::cap::unlogged;
use crate::github::{manager, Editor};
use crate::{private, with_cookie, App, Refusal, DB_WAIT};

const ARGON2_ALGORITHM: Algorithm = Algorithm::Argon2id;
const ARGON2_VERSION: Version = Version::V0x13;
const ARGON2_M_COST_KIB: u32 = 19_456;
const ARGON2_T_COST: u32 = 2;
const ARGON2_P_COST: u32 = 1;
pub(crate) const PASSWORD_BYTES: usize = 32;
pub(crate) const MIN_PASSWORD_CHARS: usize = 12;
pub(crate) const MAX_PASSWORD_CHARS: usize = 256;
const MIN_NAME: usize = 2;
const MAX_NAME: usize = 32;
const TAKEN: &str = "that name is taken";
const REVOKED: &str = "that user is removed";
pub(crate) const NO_ACCESS: &str = "no access to this site";
pub(crate) const SHARED_LOGIN: &str = "the shared login can't change its password";
pub(crate) const NO_PASSWORD: &str = "this login has no password";
pub(crate) const WRONG_PASSWORD: &str = "wrong password";
pub(crate) const MISMATCH: &str = "new passwords don't match";
pub(crate) const LENGTH: &str = "12 to 256 characters";
pub(crate) const SAME: &str = "pick a new password";

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum Level {
    None,
    View,
    Edit,
}

impl Level {
    pub(crate) fn as_str(self) -> &'static str {
        match self {
            Level::None => "none",
            Level::View => "view",
            Level::Edit => "edit",
        }
    }

    pub(crate) fn parse(raw: &str) -> Option<Level> {
        match raw.trim() {
            "none" => Some(Level::None),
            "view" => Some(Level::View),
            "edit" => Some(Level::Edit),
            _ => None,
        }
    }

    fn stored(raw: &str) -> Level {
        Level::parse(raw).unwrap_or(Level::None)
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Site {
    Admin,
}

impl Site {
    pub(crate) fn as_str(self) -> &'static str {
        match self {
            Site::Admin => "admin",
        }
    }
}

#[derive(Clone, Debug)]
pub(crate) struct Row {
    pub(crate) id: Uuid,
    pub(crate) username: String,
    pub(crate) password_hash: String,
    pub(crate) generation: i32,
    pub(crate) created_at: DateTime<Utc>,
    pub(crate) created_by: String,
    pub(crate) password_set_at: DateTime<Utc>,
    pub(crate) revoked_at: Option<DateTime<Utc>>,
    pub(crate) revoked_by: Option<String>,
    pub(crate) last_login_at: Option<DateTime<Utc>>,
    pub(crate) admin: Level,
    pub(crate) stats: Level,
}

impl Row {
    fn shown(&self) -> Value {
        json!({
            "id": self.id,
            "username": self.username,
            "admin": self.admin,
            "stats": self.stats,
            "created_at": self.created_at,
            "created_by": self.created_by,
            "password_set_at": self.password_set_at,
            "last_login_at": self.last_login_at,
            "revoked_at": self.revoked_at,
            "revoked_by": self.revoked_by,
        })
    }
}

pub(crate) enum Change<'a> {
    Insert { id: Uuid, username: &'a str, hash: &'a str, by: &'a str, admin: Level, stats: Level },
    Levels { id: Uuid, admin: Level, stats: Level },
    Password { id: Uuid, hash: &'a str, generation: i32, was: Option<i32> },
    Revoke { id: Uuid, by: &'a str, generation: i32 },
}

pub(crate) enum Made {
    Taken,
    Failed(Refusal),
}

impl From<sqlx::Error> for Made {
    fn from(e: sqlx::Error) -> Self {
        Made::Failed(e.into())
    }
}

impl From<Refusal> for Made {
    fn from(r: Refusal) -> Self {
        Made::Failed(r)
    }
}

#[derive(Clone)]
pub(crate) enum Store {
    Pg { ro: PgPool, rw: PgPool },
    #[cfg(test)]
    Memory(std::sync::Arc<tokio::sync::Mutex<Vec<Row>>>),
}

const COLUMNS: &str = "id, username, password_hash, generation, created_at, created_by, password_set_at, revoked_at, revoked_by, last_login_at, admin_level, stats_level";

fn row_of(r: &sqlx::postgres::PgRow) -> Row {
    Row {
        id: r.get("id"),
        username: r.get("username"),
        password_hash: r.get("password_hash"),
        generation: r.get("generation"),
        created_at: r.get("created_at"),
        created_by: r.get("created_by"),
        password_set_at: r.get("password_set_at"),
        revoked_at: r.get("revoked_at"),
        revoked_by: r.get("revoked_by"),
        last_login_at: r.get("last_login_at"),
        admin: Level::stored(r.get::<String, _>("admin_level").as_str()),
        stats: Level::stored(r.get::<String, _>("stats_level").as_str()),
    }
}

fn is_unique_violation(e: &sqlx::Error) -> bool {
    e.as_database_error().and_then(|d| d.code()).is_some_and(|c| c == "23505")
}

async fn logged(audit: &Audit, entry: &Value) -> Result<(), Refusal> {
    if let Err(err) = audit.write(entry).await {
        log::error!("audit: could not write {entry}, so nothing changed: {err}");
        return Err(unlogged());
    }
    Ok(())
}

impl Store {
    #[cfg(test)]
    pub(crate) fn memory() -> Store {
        Store::Memory(std::sync::Arc::default())
    }

    pub(crate) async fn by_id(&self, id: Uuid) -> Result<Option<Row>, sqlx::Error> {
        match self {
            Store::Pg { ro, .. } => Ok(sqlx::query(&format!("SELECT {COLUMNS} FROM admin_accounts WHERE id = $1")).bind(id).fetch_optional(ro).await?.as_ref().map(row_of)),
            #[cfg(test)]
            Store::Memory(m) => Ok(m.lock().await.iter().find(|r| r.id == id).cloned()),
        }
    }

    pub(crate) async fn by_name(&self, name: &str) -> Result<Option<Row>, sqlx::Error> {
        match self {
            Store::Pg { ro, .. } => Ok(sqlx::query(&format!("SELECT {COLUMNS} FROM admin_accounts WHERE username = $1")).bind(name).fetch_optional(ro).await?.as_ref().map(row_of)),
            #[cfg(test)]
            Store::Memory(m) => Ok(m.lock().await.iter().find(|r| r.username == name).cloned()),
        }
    }

    pub(crate) async fn all(&self) -> Result<Vec<Row>, sqlx::Error> {
        match self {
            Store::Pg { ro, .. } => Ok(sqlx::query(&format!("SELECT {COLUMNS} FROM admin_accounts ORDER BY revoked_at IS NOT NULL, created_at")).fetch_all(ro).await?.iter().map(row_of).collect()),
            #[cfg(test)]
            Store::Memory(m) => {
                let mut rows = m.lock().await.clone();
                rows.sort_by_key(|r| (r.revoked_at.is_some(), r.created_at));
                Ok(rows)
            }
        }
    }

    pub(crate) async fn touch(&self, id: Uuid) {
        match self {
            Store::Pg { rw, .. } => {
                if let Err(e) = sqlx::query("UPDATE admin_accounts SET last_login_at = now() WHERE id = $1").bind(id).execute(rw).await {
                    log::warn!("account {id}: could not note the login time: {e}");
                }
            }
            #[cfg(test)]
            Store::Memory(m) => {
                if let Some(r) = m.lock().await.iter_mut().find(|r| r.id == id) {
                    r.last_login_at = Some(Utc::now());
                }
            }
        }
    }

    pub(crate) async fn change(&self, c: Change<'_>, audit: &Audit, entry: &Value) -> Result<bool, Made> {
        match self {
            Store::Pg { rw, .. } => {
                let mut tx = rw.begin().await?;
                let done = match &c {
                    Change::Insert { id, username, hash, by, admin, stats } => {
                        sqlx::query("INSERT INTO admin_accounts (id, username, password_hash, created_by, admin_level, stats_level) VALUES ($1, $2, $3, $4, $5, $6)")
                            .bind(id)
                            .bind(username)
                            .bind(hash)
                            .bind(by)
                            .bind(admin.as_str())
                            .bind(stats.as_str())
                            .execute(&mut *tx)
                            .await
                    }
                    Change::Levels { id, admin, stats } => {
                        sqlx::query("UPDATE admin_accounts SET admin_level = $2, stats_level = $3 WHERE id = $1 AND revoked_at IS NULL")
                            .bind(id)
                            .bind(admin.as_str())
                            .bind(stats.as_str())
                            .execute(&mut *tx)
                            .await
                    }
                    Change::Password { id, hash, generation, was } => {
                        sqlx::query("UPDATE admin_accounts SET password_hash = $2, password_set_at = now(), generation = $3 WHERE id = $1 AND revoked_at IS NULL AND ($4::integer IS NULL OR generation = $4)")
                            .bind(id)
                            .bind(hash)
                            .bind(generation)
                            .bind(was)
                            .execute(&mut *tx)
                            .await
                    }
                    Change::Revoke { id, by, generation } => {
                        sqlx::query("UPDATE admin_accounts SET revoked_at = now(), revoked_by = $2, generation = $3 WHERE id = $1 AND revoked_at IS NULL")
                            .bind(id)
                            .bind(by)
                            .bind(generation)
                            .execute(&mut *tx)
                            .await
                    }
                };
                match done {
                    Err(e) if is_unique_violation(&e) => return Err(Made::Taken),
                    Err(e) => return Err(e.into()),
                    Ok(r) if r.rows_affected() == 0 => return Ok(false),
                    Ok(_) => {}
                }
                logged(audit, entry).await?;
                tx.commit().await?;
                Ok(true)
            }
            #[cfg(test)]
            Store::Memory(m) => {
                let mut rows = m.lock().await;
                let live = |id: Uuid, rows: &Vec<Row>| rows.iter().position(|r| r.id == id && r.revoked_at.is_none());
                match c {
                    Change::Insert { id, username, hash, by, admin, stats } => {
                        if rows.iter().any(|r| r.username == username) {
                            return Err(Made::Taken);
                        }
                        logged(audit, entry).await?;
                        let now = Utc::now();
                        rows.push(Row {
                            id,
                            username: username.to_owned(),
                            password_hash: hash.to_owned(),
                            generation: 0,
                            created_at: now,
                            created_by: by.to_owned(),
                            password_set_at: now,
                            revoked_at: None,
                            revoked_by: None,
                            last_login_at: None,
                            admin,
                            stats,
                        });
                    }
                    Change::Levels { id, admin, stats } => {
                        let Some(i) = live(id, &rows) else { return Ok(false) };
                        logged(audit, entry).await?;
                        rows[i].admin = admin;
                        rows[i].stats = stats;
                    }
                    Change::Password { id, hash, generation, was } => {
                        let Some(i) = live(id, &rows).filter(|i| was.is_none_or(|w| rows[*i].generation == w)) else { return Ok(false) };
                        logged(audit, entry).await?;
                        rows[i].password_hash = hash.to_owned();
                        rows[i].password_set_at = Utc::now();
                        rows[i].generation = generation;
                    }
                    Change::Revoke { id, by, generation } => {
                        let Some(i) = live(id, &rows) else { return Ok(false) };
                        logged(audit, entry).await?;
                        rows[i].revoked_at = Some(Utc::now());
                        rows[i].revoked_by = Some(by.to_owned());
                        rows[i].generation = generation;
                    }
                }
                Ok(true)
            }
        }
    }
}

fn hasher() -> Argon2<'static> {
    let params = Params::new(ARGON2_M_COST_KIB, ARGON2_T_COST, ARGON2_P_COST, None).expect("argon2 params");
    Argon2::new(ARGON2_ALGORITHM, ARGON2_VERSION, params)
}

pub(crate) fn hash_password(password: &str) -> Option<String> {
    let salt = SaltString::generate(&mut OsRng);
    hasher().hash_password(password.as_bytes(), &salt).ok().map(|h| h.to_string())
}

pub(crate) fn verify_password(password: &str, hash: &str) -> bool {
    if password.chars().count() > MAX_PASSWORD_CHARS {
        return false;
    }
    PasswordHash::new(hash).map(|h| hasher().verify_password(password.as_bytes(), &h).is_ok()).unwrap_or(false)
}

fn dummy_hash() -> &'static str {
    static DUMMY: OnceLock<String> = OnceLock::new();
    DUMMY.get_or_init(|| hash_password(&new_password()).expect("argon2 hash"))
}

pub(crate) fn warm() {
    dummy_hash();
}

async fn hash_blocking(password: String) -> Option<String> {
    tokio::task::spawn_blocking(move || hash_password(&password)).await.ok().flatten()
}

async fn verify_blocking(password: String, hash: String) -> bool {
    tokio::task::spawn_blocking(move || verify_password(&password, &hash)).await.unwrap_or(false)
}

pub(crate) fn new_password() -> String {
    let mut bytes = [0u8; PASSWORD_BYTES];
    OsRng.fill_bytes(&mut bytes);
    URL_SAFE_NO_PAD.encode(bytes)
}

pub(crate) fn next_generation(old: i32) -> i32 {
    loop {
        let next = OsRng.next_u32() as i32;
        if next != old {
            return next;
        }
    }
}

pub(crate) fn session_holds(stored: i32, session: i32, revoked: bool) -> bool {
    !revoked && stored == session
}

fn new_id() -> Uuid {
    let mut bytes = [0u8; 16];
    OsRng.fill_bytes(&mut bytes);
    uuid::Builder::from_random_bytes(bytes).into_uuid()
}

pub(crate) fn clean_name(raw: &str) -> Result<String, Refusal> {
    let name = raw.trim().to_lowercase();
    let shape = name.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-' || b == b'_');
    if !(MIN_NAME..=MAX_NAME).contains(&name.len()) || !shape {
        return Err(Refusal(StatusCode::BAD_REQUEST, "2 to 32 letters, digits, - or _", "username"));
    }
    Ok(name)
}

pub(crate) fn shown_name(raw: &str) -> String {
    raw.trim().chars().filter(|c| !c.is_control()).take(64).collect()
}

pub(crate) fn password_fits(password: &str) -> bool {
    (MIN_PASSWORD_CHARS..=MAX_PASSWORD_CHARS).contains(&password.chars().count())
}

pub(crate) fn typed_or_new(typed: Option<&str>) -> Result<(String, bool), Refusal> {
    match typed.filter(|p| !p.is_empty()) {
        Some(p) if password_fits(p) => Ok((p.to_owned(), false)),
        Some(_) => Err(Refusal(StatusCode::BAD_REQUEST, LENGTH, "password")),
        None => Ok((new_password(), true)),
    }
}

pub(crate) fn new_password_checks(old: &str, new: &str, confirm: &str) -> Result<(), Refusal> {
    if new != confirm {
        return Err(Refusal(StatusCode::BAD_REQUEST, MISMATCH, "confirm"));
    }
    if !password_fits(new) {
        return Err(Refusal(StatusCode::BAD_REQUEST, LENGTH, "new"));
    }
    if new == old {
        return Err(Refusal(StatusCode::BAD_REQUEST, SAME, "new"));
    }
    Ok(())
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Blocked {
    Yourself,
    Revoked,
}

impl Blocked {
    pub(crate) fn words(self) -> &'static str {
        match self {
            Blocked::Yourself => "you can't remove yourself",
            Blocked::Revoked => "already revoked",
        }
    }
}

pub(crate) fn may_revoke(me: Option<Uuid>, target: Uuid, target_live: bool) -> Result<(), Blocked> {
    if me == Some(target) {
        return Err(Blocked::Yourself);
    }
    if !target_live {
        return Err(Blocked::Revoked);
    }
    Ok(())
}

pub(crate) struct Live {
    pub(crate) name: String,
    pub(crate) admin: Level,
}

pub(crate) async fn live(store: &Store, id: Uuid, generation: i32) -> Result<Option<Live>, sqlx::Error> {
    Ok(store.by_id(id).await?.filter(|r| session_holds(r.generation, generation, r.revoked_at.is_some())).map(|r| Live { name: r.username, admin: r.admin }))
}

pub(crate) async fn check(store: &Store, raw_name: &str, password: &str) -> Result<Option<Row>, Refusal> {
    let row = match clean_name(raw_name) {
        Ok(name) => tokio::time::timeout(DB_WAIT, store.by_name(&name)).await.map_err(|_| auth::busy())??,
        Err(_) => None,
    };
    let live = row.filter(|r| r.revoked_at.is_none());
    let hash = live.as_ref().map(|r| r.password_hash.clone()).unwrap_or_else(|| dummy_hash().to_owned());
    let right = verify_blocking(password.to_owned(), hash).await;
    Ok(live.filter(|_| right))
}

fn account_id(raw: &str) -> Result<Uuid, Refusal> {
    Uuid::parse_str(raw.trim()).map_err(|_| no_account())
}

fn no_account() -> Refusal {
    Refusal(StatusCode::NOT_FOUND, "no such user", "account")
}

fn no_hash() -> Refusal {
    Refusal(StatusCode::SERVICE_UNAVAILABLE, "could not make a password", "retry")
}

fn entry(actor: &str, headers: &HeaderMap, action: &str, id: Option<Uuid>, name: &str) -> Value {
    let mut e = line(actor, headers, action);
    e["target_name"] = json!(name);
    if let Some(id) = id {
        e["account_id"] = json!(id);
    }
    e
}

async fn refuse(app: &App, ed: &Editor, headers: &HeaderMap, attempt: &str, id: Option<Uuid>, name: &str, why: &'static str) -> Refusal {
    let mut e = entry(&ed.who(), headers, "account.refused", id, name);
    ed.stamp(&mut e);
    e["attempt"] = json!(attempt);
    e["reason"] = json!(why);
    app.audit.try_write(&e).await;
    Refusal(StatusCode::CONFLICT, why, "account")
}

pub(crate) async fn list(State(app): State<App>, headers: HeaderMap) -> Result<Response, Refusal> {
    let ed = manager(&app, &headers).await?;
    let rows: Vec<Value> = app.accounts.all().await?.iter().map(Row::shown).collect();
    let shared: Vec<Value> = app.login.is_set().then(|| json!({ "username": app.login.user, "site": "admin", "admin": Level::View, "stats": Level::None })).into_iter().collect();
    let signins = app.audit.github_signins().await?;
    let admins = app.github.admin_ids();
    let stats = app.stats_github.allowed().await;
    let mut ids: Vec<u64> = Vec::new();
    for id in admins.iter().chain(stats.iter().flatten()) {
        if !ids.contains(id) {
            ids.push(*id);
        }
    }
    let mut github = Vec::new();
    for id in ids {
        let profile = app.github.profile(id).await;
        let seen = signins.get(&id);
        github.push(json!({
            "id": id,
            "login": profile.login.or_else(|| seen.and_then(|s| s.login.clone())),
            "avatar_url": profile.avatar_url,
            "admin": if admins.contains(&id) { Level::Edit } else { Level::None },
            "stats": stats.as_ref().map_or(json!("unknown"), |s| json!(if s.contains(&id) { Level::Edit } else { Level::None })),
            "last_login_at": seen.map(|s| s.at.clone()),
        }));
    }
    Ok(private(Json(json!({ "rows": rows, "shared": shared, "github": github, "me": ed.admin_id() })).into_response()))
}

#[derive(Deserialize)]
pub(crate) struct NewAccount {
    username: String,
    #[serde(default)]
    password: Option<String>,
    #[serde(default)]
    admin: Option<Level>,
    #[serde(default)]
    stats: Option<Level>,
}

pub(crate) struct Insert<'a> {
    pub(crate) actor: &'a str,
    pub(crate) name: &'a str,
    pub(crate) password: &'a str,
    pub(crate) admin: Level,
    pub(crate) stats: Level,
}

pub(crate) async fn insert(store: &Store, audit: &Audit, editor: Option<&Editor>, headers: &HeaderMap, new: Insert<'_>) -> Result<Uuid, Made> {
    let hash = hash_blocking(new.password.to_owned()).await.ok_or_else(|| Made::Failed(no_hash()))?;
    let id = new_id();
    let mut e = entry(new.actor, headers, "account.created", Some(id), new.name);
    e["admin_level"] = json!(new.admin);
    e["stats_level"] = json!(new.stats);
    if let Some(ed) = editor {
        ed.stamp(&mut e);
    }
    store.change(Change::Insert { id, username: new.name, hash: &hash, by: new.actor, admin: new.admin, stats: new.stats }, audit, &e).await?;
    Ok(id)
}

fn reserved(app: &App, name: &str) -> bool {
    app.login.is_set() && name == app.login.user.trim().to_lowercase()
}

pub(crate) async fn create(State(app): State<App>, headers: HeaderMap, body: Option<Json<NewAccount>>) -> Result<Response, Refusal> {
    let ed = manager(&app, &headers).await?;
    let Some(Json(body)) = body else {
        return Err(Refusal(StatusCode::BAD_REQUEST, "username needed", "username"));
    };
    let name = clean_name(&body.username)?;
    let (password, generated) = typed_or_new(body.password.as_deref())?;
    let (admin, stats) = (body.admin.unwrap_or(Level::View), body.stats.unwrap_or(Level::View));
    if reserved(&app, &name) {
        return Err(refuse(&app, &ed, &headers, "create", None, &name, TAKEN).await);
    }
    let who = ed.who();
    match insert(&app.accounts, &app.audit, Some(&ed), &headers, Insert { actor: &who, name: &name, password: &password, admin, stats }).await {
        Ok(id) => Ok(private((StatusCode::CREATED, Json(json!({ "id": id, "username": name, "password": generated.then_some(password), "admin": admin, "stats": stats }))).into_response())),
        Err(Made::Taken) => Err(refuse(&app, &ed, &headers, "create", None, &name, TAKEN).await),
        Err(Made::Failed(r)) => Err(r),
    }
}

#[derive(Deserialize)]
pub(crate) struct Levels {
    admin: Level,
    stats: Level,
}

pub(crate) async fn set_levels(State(app): State<App>, headers: HeaderMap, Path(raw): Path<String>, body: Option<Json<Levels>>) -> Result<Response, Refusal> {
    let ed = manager(&app, &headers).await?;
    let id = account_id(&raw)?;
    let Some(Json(body)) = body else {
        return Err(Refusal(StatusCode::BAD_REQUEST, "admin and stats levels needed", "levels"));
    };
    let Some(row) = app.accounts.by_id(id).await? else {
        return Err(no_account());
    };
    if row.revoked_at.is_some() {
        return Err(refuse(&app, &ed, &headers, "levels_set", Some(id), &row.username, REVOKED).await);
    }
    let mut e = entry(&ed.who(), &headers, "account.levels_set", Some(id), &row.username);
    ed.stamp(&mut e);
    e["from"] = json!({ "admin": row.admin, "stats": row.stats });
    e["to"] = json!({ "admin": body.admin, "stats": body.stats });
    match app.accounts.change(Change::Levels { id, admin: body.admin, stats: body.stats }, &app.audit, &e).await {
        Ok(true) => Ok(private(Json(json!({ "id": id, "admin": body.admin, "stats": body.stats })).into_response())),
        Ok(false) => Err(refuse(&app, &ed, &headers, "levels_set", Some(id), &row.username, REVOKED).await),
        Err(Made::Taken) => Err(no_account()),
        Err(Made::Failed(r)) => Err(r),
    }
}

#[derive(Deserialize, Default)]
pub(crate) struct Reset {
    #[serde(default)]
    password: Option<String>,
}

pub(crate) async fn reset(State(app): State<App>, headers: HeaderMap, Path(raw): Path<String>, body: Option<Json<Reset>>) -> Result<Response, Refusal> {
    let ed = manager(&app, &headers).await?;
    let id = account_id(&raw)?;
    let body = body.map(|Json(b)| b).unwrap_or_default();
    let (password, generated) = typed_or_new(body.password.as_deref())?;
    let Some(row) = app.accounts.by_id(id).await? else {
        return Err(no_account());
    };
    if row.revoked_at.is_some() {
        return Err(refuse(&app, &ed, &headers, "password_reset", Some(id), &row.username, REVOKED).await);
    }
    let hash = hash_blocking(password.clone()).await.ok_or_else(no_hash)?;
    let next = next_generation(row.generation);
    let mut e = entry(&ed.who(), &headers, "account.password_reset", Some(id), &row.username);
    ed.stamp(&mut e);
    match app.accounts.change(Change::Password { id, hash: &hash, generation: next, was: None }, &app.audit, &e).await {
        Ok(true) => {}
        Ok(false) => return Err(refuse(&app, &ed, &headers, "password_reset", Some(id), &row.username, REVOKED).await),
        Err(Made::Taken) => return Err(no_account()),
        Err(Made::Failed(r)) => return Err(r),
    }
    let res = private(Json(json!({ "id": id, "username": row.username, "password": generated.then_some(password) })).into_response());
    if ed.admin_id() == Some(id) {
        return fresh_session(&app, &headers, res, id, next).await;
    }
    Ok(res)
}

async fn fresh_session(app: &App, headers: &HeaderMap, res: Response, id: Uuid, generation: i32) -> Result<Response, Refusal> {
    let token = open_account_session(app, id, generation).await?;
    let res = with_cookie(res, &cookie(Some(&token)));
    Ok(match app.github.rebind(headers, &auth::hash(&token)).await? {
        Some(gh) => with_cookie(res, &crate::github::cookie(Some(&gh))),
        None => res,
    })
}

pub(crate) async fn remove(State(app): State<App>, headers: HeaderMap, Path(raw): Path<String>) -> Result<Response, Refusal> {
    let ed = manager(&app, &headers).await?;
    let id = account_id(&raw)?;
    let Some(row) = app.accounts.by_id(id).await? else {
        return Err(no_account());
    };
    if let Err(blocked) = may_revoke(ed.admin_id(), id, row.revoked_at.is_none()) {
        return Err(refuse(&app, &ed, &headers, "remove", Some(id), &row.username, blocked.words()).await);
    }
    let who = ed.who();
    let mut e = entry(&who, &headers, "account.removed", Some(id), &row.username);
    ed.stamp(&mut e);
    match app.accounts.change(Change::Revoke { id, by: &who, generation: next_generation(row.generation) }, &app.audit, &e).await {
        Ok(true) => Ok(private(Json(json!({ "id": id, "revoked": true })).into_response())),
        Ok(false) => Err(refuse(&app, &ed, &headers, "remove", Some(id), &row.username, Blocked::Revoked.words()).await),
        Err(Made::Taken) => Err(no_account()),
        Err(Made::Failed(r)) => Err(r),
    }
}

#[derive(Deserialize)]
pub(crate) struct PasswordChange {
    pub(crate) old: String,
    pub(crate) new: String,
    pub(crate) confirm: String,
}

pub(crate) async fn change_own(app: &App, headers: &HeaderMap, row: &Row, body: &PasswordChange, site: Site) -> Result<i32, Refusal> {
    let turn = auth::turn(app, headers, &row.username).await?;
    new_password_checks(&body.old, &body.new, &body.confirm)?;
    let checking = turn.check().await?;
    if !verify_blocking(body.old.clone(), row.password_hash.clone()).await {
        auth::count_fail(app, headers, &row.username).await?;
        let mut e = entry(&row.username, headers, "account.refused", Some(row.id), &row.username);
        e["attempt"] = json!("password_change");
        e["reason"] = json!(WRONG_PASSWORD);
        e["site"] = json!(site.as_str());
        app.audit.try_write(&e).await;
        return Err(Refusal(StatusCode::UNAUTHORIZED, WRONG_PASSWORD, "old"));
    }
    drop(checking);
    drop(turn);
    let hash = hash_blocking(body.new.clone()).await.ok_or_else(no_hash)?;
    let next = next_generation(row.generation);
    let mut e = entry(&row.username, headers, "account.password_changed", Some(row.id), &row.username);
    e["site"] = json!(site.as_str());
    match app.accounts.change(Change::Password { id: row.id, hash: &hash, generation: next, was: Some(row.generation) }, &app.audit, &e).await {
        Ok(true) => Ok(next),
        Ok(false) | Err(Made::Taken) => Err(crate::github::login_needed()),
        Err(Made::Failed(r)) => Err(r),
    }
}

pub(crate) async fn own_password(State(app): State<App>, headers: HeaderMap, body: Option<Json<PasswordChange>>) -> Result<Response, Refusal> {
    let Some(admin) = auth::signed_in_as(&app, &headers).await? else {
        if app.github.standalone(&headers).await?.is_some() {
            return Err(Refusal(StatusCode::FORBIDDEN, NO_PASSWORD, "account"));
        }
        return Err(crate::github::login_needed());
    };
    let Some(id) = admin.id else {
        return Err(Refusal(StatusCode::FORBIDDEN, SHARED_LOGIN, "account"));
    };
    let Some(Json(body)) = body else {
        return Err(Refusal(StatusCode::BAD_REQUEST, "old, new and confirm needed", "old"));
    };
    let Some(row) = app.accounts.by_id(id).await?.filter(|r| r.revoked_at.is_none()) else {
        return Err(crate::github::login_needed());
    };
    let next = change_own(&app, &headers, &row, &body, Site::Admin).await?;
    let res = private(Json(json!({ "user": row.username })).into_response());
    fresh_session(&app, &headers, res, id, next).await
}

pub(crate) async fn cli_add(raw: &str, admin: Level, stats: Level, store: &Store, audit: &Audit, env_user: &str) -> Result<String, String> {
    let name = clean_name(raw).map_err(|r| r.1.to_owned())?;
    if !env_user.trim().is_empty() && name == env_user.trim().to_lowercase() {
        return Err(TAKEN.to_owned());
    }
    let password = new_password();
    match insert(store, audit, None, &HeaderMap::new(), Insert { actor: "cli", name: &name, password: &password, admin, stats }).await {
        Ok(_) => Ok(password),
        Err(Made::Taken) => Err(TAKEN.to_owned()),
        Err(Made::Failed(r)) => Err(r.1.to_owned()),
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::test_app;

    #[test]
    fn a_password_is_32_random_bytes_in_base64url() {
        let a = new_password();
        let b = new_password();
        assert_eq!(a.len(), 43);
        assert_ne!(a, b);
        assert!(a.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_'));
        assert_eq!(URL_SAFE_NO_PAD.decode(&a).unwrap().len(), PASSWORD_BYTES);
    }

    #[test]
    fn the_hash_is_argon2id_with_the_main_api_params_and_verifies() {
        let password = new_password();
        let hash = hash_password(&password).unwrap();
        assert!(hash.starts_with("$argon2id$v=19$m=19456,t=2,p=1$"));
        assert!(!hash.contains(&password));
        assert!(verify_password(&password, &hash));
        assert!(!verify_password(&format!("{password}x"), &hash));
        assert!(!verify_password("", &hash));
        assert!(!verify_password(&password, "not a hash"));
        assert_ne!(hash, hash_password(&password).unwrap(), "every hash gets its own salt");
        assert!(!verify_password(&"a".repeat(MAX_PASSWORD_CHARS + 1), &hash));
    }

    #[test]
    fn the_dummy_hash_never_matches_a_guess() {
        assert!(dummy_hash().starts_with("$argon2id$"));
        assert!(!verify_password("pl-pass-x1", dummy_hash()));
        assert!(!verify_password("", dummy_hash()));
    }

    #[test]
    fn a_new_generation_always_differs() {
        for old in [0, 1, -1, i32::MAX, i32::MIN] {
            for _ in 0..200 {
                assert_ne!(next_generation(old), old);
            }
        }
    }

    #[test]
    fn a_session_holds_only_while_its_generation_is_current_and_not_revoked() {
        assert!(session_holds(5, 5, false));
        assert!(!session_holds(6, 5, false), "a new password ends old sessions");
        assert!(!session_holds(5, 5, true), "revoked ends every session");
        let old = 9;
        let next = next_generation(old);
        assert!(!session_holds(next, old, false));
        assert!(session_holds(next, next, false));
    }

    #[test]
    fn nobody_removes_themselves_and_the_last_one_can_go() {
        let me = Uuid::from_u128(1);
        let them = Uuid::from_u128(2);
        assert_eq!(may_revoke(Some(me), me, true), Err(Blocked::Yourself));
        assert_eq!(may_revoke(Some(me), them, false), Err(Blocked::Revoked));
        assert_eq!(may_revoke(Some(me), them, true), Ok(()));
        assert_eq!(may_revoke(None, them, true), Ok(()), "the github owner manages users, so the last account can go");
        for b in [Blocked::Yourself, Blocked::Revoked] {
            let w = b.words();
            assert_eq!(w, w.to_lowercase());
            assert!(w.split_whitespace().count() <= 8);
        }
    }

    #[test]
    fn names_are_lowercase_short_and_plain() {
        assert_eq!(clean_name(" Billy ").unwrap(), "billy");
        assert_eq!(clean_name("adder-check").unwrap(), "adder-check");
        assert_eq!(clean_name("a_1").unwrap(), "a_1");
        assert!(clean_name("a").is_err());
        assert!(clean_name(&"a".repeat(33)).is_err());
        assert!(clean_name("bob smith").is_err());
        assert!(clean_name("bób").is_err());
        assert!(clean_name("").is_err());
        assert_eq!(shown_name(" bo\nb "), "bob");
        assert_eq!(shown_name(&"x".repeat(100)).len(), 64);
    }

    #[test]
    fn levels_read_and_write_as_three_words() {
        for (l, w) in [(Level::None, "none"), (Level::View, "view"), (Level::Edit, "edit")] {
            assert_eq!(l.as_str(), w);
            assert_eq!(Level::parse(w), Some(l));
            assert_eq!(serde_json::to_value(l).unwrap(), json!(w));
            assert_eq!(serde_json::from_value::<Level>(json!(w)).unwrap(), l);
        }
        assert_eq!(Level::parse("admin"), None);
        assert_eq!(Level::stored("junk"), Level::None, "an unknown stored level lets no one in");
        assert!(serde_json::from_value::<Level>(json!("owner")).is_err());
    }

    #[test]
    fn typed_passwords_are_12_to_256_characters_and_empty_makes_one() {
        assert_eq!(typed_or_new(Some("twelve-chars")).unwrap(), ("twelve-chars".to_owned(), false));
        let (made, generated) = typed_or_new(Some("")).unwrap();
        assert!(generated && made.len() == 43);
        assert!(typed_or_new(None).unwrap().1);
        assert_eq!(typed_or_new(Some("eleven-char")).unwrap_err().1, LENGTH);
        assert_eq!(typed_or_new(Some(&"é".repeat(256))).unwrap().0.chars().count(), 256);
        assert_eq!(typed_or_new(Some(&"a".repeat(257))).unwrap_err().1, LENGTH);
    }

    #[test]
    fn a_new_password_matches_its_confirm_fits_and_differs() {
        let old = "pl-old-password-1";
        assert!(new_password_checks(old, "pl-new-password-1", "pl-new-password-1").is_ok());
        assert_eq!(new_password_checks(old, "pl-new-password-1", "pl-new-password-2").unwrap_err().1, MISMATCH);
        assert_eq!(new_password_checks(old, "short", "short").unwrap_err().1, LENGTH);
        assert_eq!(new_password_checks(old, &"a".repeat(257), &"a".repeat(257)).unwrap_err().1, LENGTH);
        assert_eq!(new_password_checks(old, old, old).unwrap_err().1, SAME);
        for w in [MISMATCH, LENGTH, SAME, WRONG_PASSWORD, NO_ACCESS, SHARED_LOGIN, NO_PASSWORD, REVOKED, TAKEN] {
            assert_eq!(w, w.to_lowercase());
            assert!(w.split_whitespace().count() <= 8, "{w}");
        }
    }

    pub(crate) fn levels(admin: Level, stats: Level) -> Levels {
        Levels { admin, stats }
    }

    pub(crate) fn typed(password: &str) -> Reset {
        Reset { password: Some(password.to_owned()) }
    }

    pub(crate) async fn body(res: Response) -> (StatusCode, Value) {
        let status = res.status();
        let bytes = axum::body::to_bytes(res.into_body(), 65536).await.unwrap();
        (status, serde_json::from_slice(&bytes).unwrap_or(Value::Null))
    }

    pub(crate) fn fresh_cookie(res: &Response) -> Option<String> {
        res.headers()
            .get_all(axum::http::header::SET_COOKIE)
            .iter()
            .filter_map(|v| v.to_str().ok())
            .find_map(|c| c.strip_prefix("admin_session="))
            .map(|c| c.split(';').next().unwrap().to_owned())
            .filter(|c| !c.is_empty())
    }

    pub(crate) fn cookie_headers(cookie: &str, ip: &str) -> HeaderMap {
        let mut h = HeaderMap::new();
        h.insert(axum::http::header::COOKIE, cookie.parse().unwrap());
        h.insert("x-forwarded-for", ip.parse().unwrap());
        h
    }

    pub(crate) async fn owner(app: &App) -> HeaderMap {
        let gh = crate::github::open_for_test(&app.github, None, crate::BILLY, "ZeroNerodaHero").await;
        cookie_headers(&format!("{}={gh}", crate::github::COOKIE), "10.9.9.8")
    }

    pub(crate) async fn account_session(app: &App, name: &str, password: &str) -> Option<HeaderMap> {
        let r = check(&app.accounts, name, password).await.unwrap()?;
        let token = open_account_session(app, r.id, r.generation).await.unwrap();
        Some(cookie_headers(&format!("admin_session={token}"), "10.9.9.7"))
    }

    async fn env_session(app: &App) -> HeaderMap {
        let token = crate::auth::open_session(app).await.unwrap();
        cookie_headers(&format!("admin_session={token}"), "10.9.9.6")
    }

    pub(crate) async fn add(app: &App, h: &HeaderMap, name: &str, password: Option<&str>, admin: Level, stats: Level) -> Result<(Uuid, String), Refusal> {
        let res = create(State(app.clone()), h.clone(), Some(Json(NewAccount { username: name.into(), password: password.map(str::to_owned), admin: Some(admin), stats: Some(stats) }))).await?;
        let (status, b) = body(res).await;
        assert_eq!(status, StatusCode::CREATED);
        let id = b["id"].as_str().unwrap().parse().unwrap();
        let password = password.map(str::to_owned).unwrap_or_else(|| b["password"].as_str().unwrap().to_owned());
        Ok((id, password))
    }

    async fn every_route(app: &App, h: &HeaderMap, id: Uuid) -> Vec<Refusal> {
        let s = || State(app.clone());
        let p = || Path(id.to_string());
        vec![
            list(s(), h.clone()).await.unwrap_err(),
            create(s(), h.clone(), Some(Json(NewAccount { username: "pl-nobody".into(), password: None, admin: None, stats: None }))).await.unwrap_err(),
            set_levels(s(), h.clone(), p(), Some(Json(Levels { admin: Level::Edit, stats: Level::Edit }))).await.unwrap_err(),
            reset(s(), h.clone(), p(), None).await.unwrap_err(),
            remove(s(), h.clone(), p()).await.unwrap_err(),
        ]
    }

    #[tokio::test]
    async fn only_the_github_owner_reaches_any_account_route() {
        let (app, _dir) = test_app();
        let billy = owner(&app).await;
        let (editor_id, editor_pw) = add(&app, &billy, "pl-editor", Some("pl-editor-password"), Level::Edit, Level::Edit).await.unwrap();
        add(&app, &billy, "pl-viewer", Some("pl-viewer-password"), Level::View, Level::View).await.unwrap();
        let editor = account_session(&app, "pl-editor", &editor_pw).await.unwrap();
        let viewer = account_session(&app, "pl-viewer", "pl-viewer-password").await.unwrap();
        let env = env_session(&app).await;
        let bound_alone = {
            let gh = crate::github::open_for_test(&app.github, Some(&crate::auth::hash(&crate::github::random_hex())), crate::BILLY, "ZeroNerodaHero").await;
            cookie_headers(&format!("{}={gh}", crate::github::COOKIE), "10.9.9.5")
        };
        let stranger = {
            let gh = crate::github::open_for_test(&app.github, None, 42, "someone").await;
            cookie_headers(&format!("{}={gh}", crate::github::COOKIE), "10.9.9.4")
        };
        for (who, h, want) in [
            ("env login", &env, crate::github::NOT_OWNER),
            ("account with edit", &editor, crate::github::NOT_OWNER),
            ("account with view", &viewer, crate::github::NOT_OWNER),
            ("bound github without its password session", &bound_alone, crate::github::LOG_IN),
            ("github off the allowlist", &stranger, crate::github::LOG_IN),
            ("no session", &HeaderMap::new(), crate::github::LOG_IN),
        ] {
            for err in every_route(&app, h, editor_id).await {
                assert_eq!((err.0, err.1), (StatusCode::FORBIDDEN, want), "{who}");
            }
        }
        let token = crate::auth::open_session(&app).await.unwrap();
        let gh = crate::github::open_for_test(&app.github, Some(&crate::auth::hash(&token)), crate::BILLY, "ZeroNerodaHero").await;
        let bound = cookie_headers(&format!("admin_session={token}; {}={gh}", crate::github::COOKIE), "10.9.9.3");
        let (status, listed) = body(list(State(app.clone()), bound).await.unwrap()).await;
        assert_eq!(status, StatusCode::OK, "github bound to a password session manages too");
        assert_eq!(listed["shared"][0]["username"], app.login.user);
        let (status, listed) = body(list(State(app.clone()), billy).await.unwrap()).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(listed["rows"].as_array().unwrap().len(), 2);
        assert!(listed["rows"].as_array().unwrap().iter().all(|r| r.get("password_hash").is_none() && r["admin"].is_string() && r["stats"].is_string()));
        assert_eq!(listed["me"], Value::Null);
    }

    #[tokio::test]
    async fn accounts_are_added_leveled_reset_and_removed_and_their_sessions_follow() {
        let (app, dir) = test_app();
        let billy = owner(&app).await;
        let tag = &new_id().simple().to_string()[..8];
        let (amy, bob) = (format!("amy-{tag}"), format!("bob-{tag}"));

        let (amy_id, amy_pw) = add(&app, &billy, &amy.to_uppercase(), None, Level::View, Level::View).await.unwrap();
        assert_eq!(amy_pw.len(), 43, "left empty, the password is made and shown once");
        let stored = app.accounts.by_id(amy_id).await.unwrap().unwrap();
        assert!(stored.password_hash.starts_with("$argon2id$v=19$m=19456,t=2,p=1$") && !stored.password_hash.contains(&amy_pw));
        assert_eq!((stored.admin, stored.stats, stored.created_by.as_str()), (Level::View, Level::View, "gh:ZeroNerodaHero"));
        assert_eq!(add(&app, &billy, &amy, None, Level::View, Level::View).await.unwrap_err().1, TAKEN);
        assert_eq!(add(&app, &billy, &app.login.user.to_uppercase(), None, Level::View, Level::View).await.unwrap_err().1, TAKEN);
        let short = create(State(app.clone()), billy.clone(), Some(Json(NewAccount { username: "pl-short".into(), password: Some("short".into()), admin: None, stats: None }))).await.unwrap_err();
        assert_eq!((short.0, short.1), (StatusCode::BAD_REQUEST, LENGTH));
        let typed = create(State(app.clone()), billy.clone(), Some(Json(NewAccount { username: bob.clone(), password: Some("pl-bob-password-1".into()), admin: None, stats: None }))).await.unwrap();
        let (_, typed) = body(typed).await;
        assert_eq!((typed["password"].clone(), typed["admin"].clone(), typed["stats"].clone()), (Value::Null, json!("view"), json!("view")), "a typed password is never sent back");
        let bob_id: Uuid = typed["id"].as_str().unwrap().parse().unwrap();
        assert!(check(&app.accounts, &amy, "wrong").await.unwrap().is_none());
        assert!(check(&app.accounts, "nobody-here", &amy_pw).await.unwrap().is_none());

        let amy_h = account_session(&app, &amy, &amy_pw).await.expect("amy logs in");
        assert_eq!(crate::signed_in_admin(&app, &amy_h).await.unwrap().name, amy);

        let levels = |id: Uuid, admin: Level, stats: Level| set_levels(State(app.clone()), billy.clone(), Path(id.to_string()), Some(Json(Levels { admin, stats })));
        let (status, b) = body(levels(amy_id, Level::None, Level::Edit).await.unwrap()).await;
        assert_eq!((status, b["admin"].clone(), b["stats"].clone()), (StatusCode::OK, json!("none"), json!("edit")));
        assert!(crate::auth::signed_in_as(&app, &amy_h).await.unwrap().is_none(), "admin none ends the admin session at its next call");
        levels(amy_id, Level::Edit, Level::Edit).await.unwrap();
        assert_eq!(crate::signed_in_admin(&app, &amy_h).await.unwrap().level, Level::Edit, "the level is read from the row on every call");

        let bob_h = account_session(&app, &bob, "pl-bob-password-1").await.expect("bob logs in");
        let (status, reset_body) = body(reset(State(app.clone()), billy.clone(), Path(bob_id.to_string()), None).await.unwrap()).await;
        assert_eq!(status, StatusCode::OK);
        let bob_new = reset_body["password"].as_str().unwrap().to_owned();
        assert!(crate::auth::signed_in_as(&app, &bob_h).await.unwrap().is_none(), "a reset ends the old session");
        assert!(account_session(&app, &bob, "pl-bob-password-1").await.is_none());
        let bob_h = account_session(&app, &bob, &bob_new).await.expect("the new password works");
        let (_, typed_reset) = body(reset(State(app.clone()), billy.clone(), Path(bob_id.to_string()), Some(Json(Reset { password: Some("pl-bob-password-2".into()) }))).await.unwrap()).await;
        assert_eq!(typed_reset["password"], Value::Null);
        assert!(crate::auth::signed_in_as(&app, &bob_h).await.unwrap().is_none());
        let bob_h = account_session(&app, &bob, "pl-bob-password-2").await.expect("the typed one works");

        let (status, _) = body(remove(State(app.clone()), billy.clone(), Path(bob_id.to_string())).await.unwrap()).await;
        assert_eq!(status, StatusCode::OK);
        assert!(crate::auth::signed_in_as(&app, &bob_h).await.unwrap().is_none(), "removed ends the session at once");
        assert!(account_session(&app, &bob, "pl-bob-password-2").await.is_none());
        let err = remove(State(app.clone()), billy.clone(), Path(bob_id.to_string())).await.unwrap_err();
        assert_eq!((err.0, err.1), (StatusCode::CONFLICT, "already revoked"));
        let err = reset(State(app.clone()), billy.clone(), Path(bob_id.to_string()), None).await.unwrap_err();
        assert_eq!((err.0, err.1), (StatusCode::CONFLICT, REVOKED));
        let err = levels(bob_id, Level::Edit, Level::Edit).await.unwrap_err();
        assert_eq!((err.0, err.1), (StatusCode::CONFLICT, REVOKED));
        let (status, _) = body(remove(State(app.clone()), billy.clone(), Path(amy_id.to_string())).await.unwrap()).await;
        assert_eq!(status, StatusCode::OK, "no last-account rule: the github owner can always add one back");
        assert_eq!(remove(State(app.clone()), billy.clone(), Path(Uuid::from_u128(7).to_string())).await.unwrap_err().0, StatusCode::NOT_FOUND);

        let lines = app.audit.find(&crate::audit::Filter::default()).await.unwrap().rows;
        let text = serde_json::to_string(&lines).unwrap();
        for secret in [&amy_pw, &bob_new, &stored.password_hash, &"pl-bob-password-1".to_owned(), &"pl-bob-password-2".to_owned()] {
            assert!(!text.contains(secret.as_str()), "no password or hash in the log");
        }
        let actions: Vec<&str> = lines.iter().rev().map(|l| l["action"].as_str().unwrap()).collect();
        assert_eq!(
            actions,
            [
                "account.created",
                "account.refused",
                "account.refused",
                "account.created",
                "account.levels_set",
                "account.levels_set",
                "account.password_reset",
                "account.password_reset",
                "account.removed",
                "account.refused",
                "account.refused",
                "account.refused",
                "account.removed"
            ]
        );
        let set = lines.iter().find(|l| l["action"] == "account.levels_set").unwrap();
        assert_eq!((set["from"].clone(), set["to"].clone()), (json!({ "admin": "none", "stats": "edit" }), json!({ "admin": "edit", "stats": "edit" })));
        assert!(lines.iter().all(|l| l["target_name"].is_string() && l["github"] == "ZeroNerodaHero"));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[tokio::test]
    async fn the_owner_bound_to_an_account_cannot_remove_it_and_a_self_reset_keeps_them_in() {
        let (app, _dir) = test_app();
        let billy = owner(&app).await;
        let (me_id, me_pw) = add(&app, &billy, "pl-me", None, Level::Edit, Level::Edit).await.unwrap();
        let mine = account_session(&app, "pl-me", &me_pw).await.unwrap();
        let token = crate::auth::session_hash(&mine).unwrap();
        let gh = crate::github::open_for_test(&app.github, Some(&token), crate::BILLY, "ZeroNerodaHero").await;
        let cookie = format!("{}; {}={gh}", mine[axum::http::header::COOKIE].to_str().unwrap(), crate::github::COOKIE);
        let h = cookie_headers(&cookie, "10.9.9.2");
        let err = remove(State(app.clone()), h.clone(), Path(me_id.to_string())).await.unwrap_err();
        assert_eq!((err.0, err.1), (StatusCode::CONFLICT, "you can't remove yourself"));
        let res = reset(State(app.clone()), h.clone(), Path(me_id.to_string()), None).await.unwrap();
        let fresh = fresh_cookie(&res).expect("a fresh cookie for yourself");
        assert!(crate::auth::signed_in_as(&app, &h).await.unwrap().is_none());
        let again = cookie_headers(&format!("admin_session={fresh}"), "10.9.9.2");
        assert_eq!(crate::signed_in_admin(&app, &again).await.unwrap().id, Some(me_id));
    }

    async fn change(app: &App, h: &HeaderMap, old: &str, new: &str, confirm: &str) -> Result<Response, Refusal> {
        own_password(State(app.clone()), h.clone(), Some(Json(PasswordChange { old: old.into(), new: new.into(), confirm: confirm.into() }))).await
    }

    #[tokio::test]
    async fn a_user_changes_their_own_password_with_the_old_one() {
        let (app, dir) = test_app();
        let billy = owner(&app).await;
        let old = "pl-carl-password-1";
        add(&app, &billy, "pl-carl", Some(old), Level::View, Level::View).await.unwrap();
        let here = account_session(&app, "pl-carl", old).await.unwrap();
        let there = account_session(&app, "pl-carl", old).await.unwrap();
        let new = "pl-carl-password-2";

        let err = change(&app, &here, "pl-wrong-password", new, new).await.unwrap_err();
        assert_eq!((err.0, err.1), (StatusCode::UNAUTHORIZED, WRONG_PASSWORD));
        let fails: Option<String> = app.kv.get(&crate::auth::name_fails_key("pl-carl")).await.unwrap();
        assert_eq!(fails.as_deref(), Some("1"), "a wrong old password counts as a failed login");
        assert_eq!(change(&app, &here, old, new, "pl-carl-password-3").await.unwrap_err().1, MISMATCH);
        assert_eq!(change(&app, &here, old, "short", "short").await.unwrap_err().1, LENGTH);
        assert_eq!(change(&app, &here, old, old, old).await.unwrap_err().1, SAME);
        assert!(crate::auth::signed_in_as(&app, &here).await.unwrap().is_some(), "refusals change nothing");

        let res = change(&app, &here, old, new, new).await.unwrap();
        assert_eq!(res.status(), StatusCode::OK);
        let fresh = fresh_cookie(&res).expect("the current session gets a fresh cookie");
        let kept = cookie_headers(&format!("admin_session={fresh}"), "10.9.9.7");
        assert_eq!(crate::signed_in_admin(&app, &kept).await.unwrap().name, "pl-carl");
        assert!(crate::auth::signed_in_as(&app, &there).await.unwrap().is_none(), "the other session ends");
        assert!(crate::auth::signed_in_as(&app, &here).await.unwrap().is_none(), "and the old cookie of this one");
        assert!(account_session(&app, "pl-carl", old).await.is_none());
        assert!(account_session(&app, "pl-carl", new).await.is_some());

        let env = env_session(&app).await;
        assert_eq!(change(&app, &env, "a", new, new).await.unwrap_err().1, SHARED_LOGIN);
        assert_eq!(change(&app, &billy, "a", new, new).await.unwrap_err().1, NO_PASSWORD);
        assert_eq!(change(&app, &HeaderMap::new(), "a", new, new).await.unwrap_err().1, crate::github::LOG_IN);

        let actions: Vec<String> = app.audit.find(&crate::audit::Filter::default()).await.unwrap().rows.iter().rev().map(|l| format!("{} {}", l["action"].as_str().unwrap(), l["site"].as_str().unwrap_or(""))).collect();
        assert_eq!(actions, ["account.created ", "account.refused admin", "account.password_changed admin"]);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[tokio::test]
    async fn ten_wrong_old_passwords_lock_the_change_like_a_login() {
        let (app, _dir) = test_app();
        let billy = owner(&app).await;
        let old = "pl-dana-password-1";
        add(&app, &billy, "pl-dana", Some(old), Level::View, Level::View).await.unwrap();
        let h = account_session(&app, "pl-dana", old).await.unwrap();
        for _ in 0..10 {
            assert_eq!(change(&app, &h, "pl-wrong-password", "pl-dana-password-2", "pl-dana-password-2").await.unwrap_err().0, StatusCode::UNAUTHORIZED);
        }
        let err = change(&app, &h, old, "pl-dana-password-2", "pl-dana-password-2").await.unwrap_err();
        assert_eq!(err.0, StatusCode::TOO_MANY_REQUESTS, "locked, even with the right old password");
    }

    #[tokio::test]
    async fn the_cli_adds_with_levels_and_refuses_the_env_name() {
        let (app, _dir) = test_app();
        let pw = cli_add("pl-cli", Level::Edit, Level::None, &app.accounts, &app.audit, &app.login.user).await.unwrap();
        let row = check(&app.accounts, "pl-cli", &pw).await.unwrap().unwrap();
        assert_eq!((row.admin, row.stats, row.created_by.as_str()), (Level::Edit, Level::None, "cli"));
        assert_eq!(cli_add(&app.login.user, Level::View, Level::View, &app.accounts, &app.audit, &app.login.user).await.unwrap_err(), TAKEN);
        assert_eq!(cli_add("pl-cli", Level::View, Level::View, &app.accounts, &app.audit, &app.login.user).await.unwrap_err(), TAKEN);
    }

    #[tokio::test]
    async fn when_the_audit_line_cannot_be_written_nothing_changes() {
        let (mut app, dir) = test_app();
        let billy = owner(&app).await;
        let (id, _) = add(&app, &billy, "pl-erin", None, Level::View, Level::View).await.unwrap();
        app.audit = Audit::new(dir.join("missing").join("actions.jsonl"));
        let err = set_levels(State(app.clone()), billy.clone(), Path(id.to_string()), Some(Json(Levels { admin: Level::Edit, stats: Level::Edit }))).await.unwrap_err();
        assert_eq!(err.0, StatusCode::SERVICE_UNAVAILABLE);
        assert_eq!(app.accounts.by_id(id).await.unwrap().unwrap().admin, Level::View);
        assert_eq!(remove(State(app.clone()), billy.clone(), Path(id.to_string())).await.unwrap_err().0, StatusCode::SERVICE_UNAVAILABLE);
        assert!(app.accounts.by_id(id).await.unwrap().unwrap().revoked_at.is_none());
        assert_eq!(add(&app, &billy, "pl-frank", None, Level::View, Level::View).await.unwrap_err().0, StatusCode::SERVICE_UNAVAILABLE);
        assert!(app.accounts.by_name("pl-frank").await.unwrap().is_none());
    }

    #[tokio::test]
    async fn against_a_local_database_the_store_does_the_same() {
        let url = |k: &str| std::env::var(k).ok().filter(|v| !v.is_empty());
        let (Some(ro), Some(rw)) = (url("ADMIN_TEST_RO_URL"), url("ADMIN_TEST_RW_URL")) else {
            eprintln!("skipped: set ADMIN_TEST_RO_URL and ADMIN_TEST_RW_URL to run against a local database");
            return;
        };
        let (mut app, dir) = test_app();
        app.accounts = Store::Pg { ro: PgPool::connect(&ro).await.unwrap(), rw: PgPool::connect(&rw).await.unwrap() };
        let billy = owner(&app).await;
        let name = format!("pl-{}", &new_id().simple().to_string()[..8]);
        let (id, pw) = add(&app, &billy, &name, None, Level::Edit, Level::None).await.unwrap();
        let row = check(&app.accounts, &name, &pw).await.unwrap().unwrap();
        assert_eq!((row.id, row.admin, row.stats), (id, Level::Edit, Level::None));
        set_levels(State(app.clone()), billy.clone(), Path(id.to_string()), Some(Json(Levels { admin: Level::View, stats: Level::Edit }))).await.unwrap();
        let h = account_session(&app, &name, &pw).await.unwrap();
        let new = "pl-local-password-2";
        change(&app, &h, &pw, new, new).await.unwrap();
        assert!(account_session(&app, &name, new).await.is_some());
        remove(State(app.clone()), billy.clone(), Path(id.to_string())).await.unwrap();
        assert!(account_session(&app, &name, new).await.is_none());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[tokio::test]
    async fn the_list_shows_each_allowlisted_github_admin_with_its_last_sign_in() {
        let (app, dir) = test_app();
        let billy = owner(&app).await;
        let (_, listed) = body(list(State(app.clone()), billy.clone()).await.unwrap()).await;
        assert_eq!(listed["github"], json!([{ "id": crate::BILLY, "login": null, "avatar_url": null, "admin": "edit", "stats": "unknown", "last_login_at": null }]), "a failed lookup still lists the id, and stats out of reach is unknown");

        let signin = |at: &str, id: u64, login: &str| json!({ "at": at, "actor": format!("gh:{login}"), "ip": "10.9.9.1", "action": "github.signin", "github": login, "github_id": id });
        app.audit.write(&signin("2026-12-13T09:00:00+00:00", crate::BILLY, "ZeroNerodaHero")).await.unwrap();
        app.audit.write(&signin("2026-12-14T09:00:00+00:00", crate::BILLY, "ZeroNerodaHero")).await.unwrap();
        app.audit.write(&signin("2026-12-14T10:00:00+00:00", 42, "someone")).await.unwrap();
        app.audit.write(&json!({ "at": "2026-12-14T11:00:00+00:00", "actor": "", "ip": "10.9.9.1", "action": "github.denied", "github": "ZeroNerodaHero", "github_id": crate::BILLY })).await.unwrap();
        let (_, listed) = body(list(State(app.clone()), billy.clone()).await.unwrap()).await;
        assert_eq!(listed["github"][0]["login"], "ZeroNerodaHero", "the audit login stands in when the lookup fails");
        assert_eq!(listed["github"][0]["last_login_at"], "2026-12-14T09:00:00+00:00");

        crate::github::profile_for_test(&app.github, crate::BILLY, "ZeroNerodaHero", "https://avatars.githubusercontent.com/u/19499098?v=4").await;
        let (status, listed) = body(list(State(app.clone()), billy).await.unwrap()).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(
            listed["github"],
            json!([{ "id": crate::BILLY, "login": "ZeroNerodaHero", "avatar_url": "https://avatars.githubusercontent.com/u/19499098?v=4", "admin": "edit", "stats": "unknown", "last_login_at": "2026-12-14T09:00:00+00:00" }])
        );
        assert!(listed["rows"].as_array().unwrap().is_empty(), "github admins are not password rows");
        let _ = std::fs::remove_dir_all(dir);
    }

    async fn stats_monitor(ids: Value) -> String {
        let token = "pl-ops-token-0123456789";
        let route = move |h: HeaderMap| {
            let ids = ids.clone();
            async move {
                match h.get("authorization").and_then(|v| v.to_str().ok()) {
                    Some(t) if t == format!("Bearer {token}") => Json(json!({ "ids": ids })).into_response(),
                    _ => StatusCode::UNAUTHORIZED.into_response(),
                }
            }
        };
        let monitor = axum::Router::new().route("/github-ids", axum::routing::get(route));
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move { axum::serve(listener, monitor).await.unwrap() });
        format!("http://{addr}/github-ids")
    }

    #[tokio::test]
    async fn the_stats_column_follows_the_stats_allowlist() {
        let (mut app, dir) = test_app();
        let billy = owner(&app).await;
        let url = stats_monitor(json!([crate::BILLY, 42, 42])).await;
        app.stats_github = crate::stats_github::Client::new(Some(url.clone()), "pl-ops-token-0123456789");
        let (_, listed) = body(list(State(app.clone()), billy.clone()).await.unwrap()).await;
        let levels: Vec<_> = listed["github"].as_array().unwrap().iter().map(|g| (g["id"].clone(), g["admin"].clone(), g["stats"].clone())).collect();
        assert_eq!(levels, [(json!(crate::BILLY), json!("edit"), json!("edit")), (json!(42), json!("none"), json!("edit"))], "a stats-only id gets a row of its own");

        let url = stats_monitor(json!([42])).await;
        app.stats_github = crate::stats_github::Client::new(Some(url), "pl-ops-token-0123456789");
        let (_, listed) = body(list(State(app.clone()), billy.clone()).await.unwrap()).await;
        assert_eq!(listed["github"][0]["stats"], "none");

        app.stats_github = crate::stats_github::Client::new(Some(stats_monitor(json!([crate::BILLY])).await), "pl-wrong-token-0123456789");
        let (_, listed) = body(list(State(app.clone()), billy).await.unwrap()).await;
        assert_eq!(listed["github"].as_array().unwrap().len(), 1);
        assert_eq!(listed["github"][0]["stats"], "unknown", "a refused token is unknown, never none");
        let _ = std::fs::remove_dir_all(dir);
    }
}
