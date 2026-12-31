use std::collections::{HashMap, HashSet};

use axum::extract::rejection::{JsonRejection, QueryRejection};
use axum::extract::{Path, Query, State};
use axum::http::{header, HeaderMap, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post, put};
use axum::{Json, Router};
use base64::engine::general_purpose::URL_SAFE_NO_PAD as B64U;
use base64::Engine;
use ed25519_dalek::{Signature, VerifyingKey};
use serde::Deserialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use sqlx::PgPool;
use uuid::Uuid;

use crate::auth::{Account, Me};
use crate::groups;
use crate::send_once::{self, Saved};
use crate::shield::{self, enc, low_order_x25519, MAX_ENV_BYTES};
use crate::{ApiError, AppState};

pub(crate) const REASONS: [&str; 6] = ["create", "remove", "leave", "ban", "manual", "keys-reset"];
const LEASE_MS: i64 = 30_000;
const MAX_KEEPERS: usize = 10;
const MAX_INVITE_SECS: i64 = 30 * 24 * 60 * 60;
const MAX_INVITE_USES: i32 = 1000;
const INVITES_PER_HOUR: i64 = 20;
const SHARE_INVITE_SECS: i64 = 7 * 24 * 60 * 60;
const SHARE_INVITE_KEEP_SECS: i64 = 24 * 60 * 60;
const HOUR_SECS: i64 = 60 * 60;
const SEALED_BURST: i64 = 3;
const SEALED_WINDOW_SECS: i64 = 10;
const SEALEDREACT_MAX: i64 = 10;
const SEALEDREACT_WINDOW_SECS: i64 = 10;
const PAGE: i64 = 50;
const MAX_PAGE: i64 = 100;
const MAX_MENTIONS: usize = 20;
const MAX_NOTE_CHARS: usize = 200;
const MIN_CT: usize = 16 + 256;
const GROUP_KEYS: [&str; 12] = ["v", "t", "sid", "cid", "epoch", "from", "mid", "ts", "skid", "iv", "ct", "sig"];

pub(crate) const NOT_PRIVATE: &str = "not a private group";
pub(crate) const STAYS_PRIVATE: &str = "a private group stays private";
pub(crate) const SHIELDED: &str = "this group is private now. reload the page";
const NOT_MEMBER: &str = "not a member";
const UPDATING: &str = "updating keys";
const NO_INVITE: &str = "no such invite";
const SET_UP_FIRST: &str = "set up private messaging first";

#[derive(Debug, PartialEq, Eq)]
pub(crate) enum Refusal {
    TooBig,
    Bad(&'static str),
    Stale(i32),
    Missing { missing: Vec<String>, extra: Vec<String> },
}

impl Refusal {
    fn status(&self) -> StatusCode {
        match self {
            Refusal::TooBig => StatusCode::PAYLOAD_TOO_LARGE,
            Refusal::Bad(_) => StatusCode::BAD_REQUEST,
            Refusal::Stale(_) | Refusal::Missing { .. } => StatusCode::CONFLICT,
        }
    }

    fn body(&self) -> Value {
        match self {
            Refusal::TooBig => json!({ "error": "message too big" }),
            Refusal::Bad(why) => json!({ "error": why }),
            Refusal::Stale(epoch) => json!({ "error": "stale epoch", "epoch": epoch }),
            Refusal::Missing { missing, extra } => json!({ "error": "missing wraps", "missing": missing, "extra": extra }),
        }
    }
}

pub(crate) enum Fail {
    Api(ApiError),
    No(Refusal),
}

impl Fail {
    #[cfg(test)]
    pub(crate) fn status(&self) -> StatusCode {
        match self {
            Fail::Api(e) => e.status(),
            Fail::No(r) => r.status(),
        }
    }
}

impl std::fmt::Debug for Fail {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Fail::Api(e) => write!(f, "Api({}, {})", e.status(), e.message()),
            Fail::No(r) => write!(f, "No({r:?})"),
        }
    }
}

impl From<send_once::Broke> for Fail {
    fn from(broke: send_once::Broke) -> Self {
        Fail::Api(broke.into())
    }
}

impl From<ApiError> for Fail {
    fn from(e: ApiError) -> Self {
        Fail::Api(e)
    }
}

impl From<sqlx::Error> for Fail {
    fn from(e: sqlx::Error) -> Self {
        Fail::Api(e.into())
    }
}

impl From<redis::RedisError> for Fail {
    fn from(e: redis::RedisError) -> Self {
        Fail::Api(e.into())
    }
}

impl From<JsonRejection> for Fail {
    fn from(e: JsonRejection) -> Self {
        Fail::Api(e.into())
    }
}

impl From<Refusal> for Fail {
    fn from(r: Refusal) -> Self {
        Fail::No(r)
    }
}

impl IntoResponse for Fail {
    fn into_response(self) -> Response {
        match self {
            Fail::Api(e) => e.into_response(),
            Fail::No(r) => {
                if let Refusal::Stale(epoch) = &r {
                    log::info!("shield refused: stale epoch (now {epoch})");
                }
                no_store(r.status(), r.body())
            }
        }
    }
}

type Done = Result<Response, Fail>;

fn no_store(status: StatusCode, body: Value) -> Response {
    let mut r = (status, Json(body)).into_response();
    r.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static("private, no-store"));
    r
}

fn ok(body: Value) -> Done {
    Ok(no_store(StatusCode::OK, body))
}

fn err(status: StatusCode, words: impl Into<String>) -> Fail {
    Fail::Api(ApiError::new(status, words))
}

fn login(me: Option<Account>) -> Result<Account, Fail> {
    me.ok_or_else(|| err(StatusCode::UNAUTHORIZED, "not logged in"))
}

fn bytes<const N: usize>(s: &str) -> Option<[u8; N]> {
    B64U.decode(s).ok()?.try_into().ok()
}

pub(crate) struct Author<'a> {
    pub(crate) id: Uuid,
    pub(crate) kid: &'a [u8],
    pub(crate) ed: &'a [u8],
}

impl Author<'_> {
    fn verify(&self, msg: &[u8], sig: &[u8; 64]) -> bool {
        let Ok(ed) = <[u8; 32]>::try_from(self.ed) else { return false };
        let Ok(vk) = VerifyingKey::from_bytes(&ed) else { return false };
        vk.verify_strict(msg, &Signature::from_bytes(sig)).is_ok()
    }
}

#[derive(Deserialize, Clone, Debug)]
pub(crate) struct EpochIn {
    pub(crate) epoch: i64,
    pub(crate) created_by: String,
    pub(crate) creator_kid: String,
    pub(crate) commit: String,
    pub(crate) prev: Option<String>,
    pub(crate) members_hash: String,
    pub(crate) reason: String,
    pub(crate) sig: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Epoch {
    pub(crate) n: i32,
    pub(crate) creator: Uuid,
    pub(crate) creator_kid: [u8; 16],
    pub(crate) commit: [u8; 32],
    pub(crate) prev: Option<[u8; 40]>,
    pub(crate) members_hash: [u8; 32],
    pub(crate) reason: String,
    pub(crate) sig: [u8; 64],
}

pub(crate) fn members_hash(members: &[Uuid]) -> [u8; 32] {
    let mut ids: Vec<Uuid> = members.to_vec();
    ids.sort();
    ids.dedup();
    let mut h = Sha256::new();
    for id in ids {
        h.update(id.as_bytes());
    }
    h.finalize().into()
}

pub(crate) fn epoch_transcript(sid: Uuid, e: &Epoch) -> Vec<u8> {
    let mut m = Vec::with_capacity(256);
    enc(&mut m, b"nodentity/shield/v1/epoch");
    enc(&mut m, sid.as_bytes());
    enc(&mut m, &(e.n as u64).to_be_bytes());
    enc(&mut m, e.creator.as_bytes());
    enc(&mut m, &e.creator_kid);
    enc(&mut m, &e.commit);
    enc(&mut m, e.prev.as_ref().map_or(&[][..], |p| &p[..]));
    enc(&mut m, e.reason.as_bytes());
    enc(&mut m, &e.members_hash);
    m
}

pub(crate) fn check_epoch(raw: &EpochIn, sid: Uuid, n: i32, by: &Author, members: &[Uuid]) -> Result<Epoch, Refusal> {
    let bad = Refusal::Bad("bad epoch");
    if raw.epoch != i64::from(n) {
        return Err(if raw.epoch < 1 || raw.epoch > i64::from(i32::MAX) { bad } else { Refusal::Stale(n - 1) });
    }
    let reason = raw.reason.as_str();
    if !REASONS.contains(&reason) || (n == 1) != (reason == "create") {
        return Err(bad);
    }
    let prev = match (&raw.prev, n) {
        (None, 1) => None,
        (Some(p), n) if n > 1 => Some(bytes::<40>(p).ok_or(Refusal::Bad("bad epoch"))?),
        _ => return Err(bad),
    };
    let (Some(creator_kid), Some(commit), Some(hash), Some(sig)) = (bytes::<16>(&raw.creator_kid), bytes::<32>(&raw.commit), bytes::<32>(&raw.members_hash), bytes::<64>(&raw.sig)) else {
        return Err(bad);
    };
    let Ok(creator) = Uuid::parse_str(&raw.created_by) else { return Err(bad) };
    if creator != by.id {
        return Err(Refusal::Bad("not from you"));
    }
    if creator_kid[..] != *by.kid {
        return Err(Refusal::Bad("keys changed"));
    }
    if !members.contains(&by.id) {
        return Err(Refusal::Bad("not a member"));
    }
    if hash != members_hash(members) {
        return Err(Refusal::Bad("members hash"));
    }
    let e = Epoch { n, creator, creator_kid, commit, prev, members_hash: hash, reason: reason.to_owned(), sig };
    if !by.verify(&epoch_transcript(sid, &e), &e.sig) {
        return Err(Refusal::Bad("bad signature"));
    }
    Ok(e)
}

#[derive(Deserialize, Clone, Debug)]
pub(crate) struct WrapIn {
    pub(crate) user: String,
    pub(crate) epoch: i64,
    pub(crate) recipient_kid: String,
    pub(crate) wrapper: String,
    pub(crate) wrapper_kid: String,
    pub(crate) epk: String,
    pub(crate) w: String,
    pub(crate) sig: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Wrap {
    pub(crate) user: Uuid,
    pub(crate) n: i32,
    pub(crate) recipient_kid: [u8; 16],
    pub(crate) wrapper: Uuid,
    pub(crate) wrapper_kid: [u8; 16],
    pub(crate) epk: [u8; 32],
    pub(crate) w: [u8; 40],
    pub(crate) sig: [u8; 64],
}

pub(crate) fn wrap_transcript(sid: Uuid, w: &Wrap) -> Vec<u8> {
    let mut m = Vec::with_capacity(256);
    enc(&mut m, b"nodentity/shield/v1/wrap");
    enc(&mut m, sid.as_bytes());
    enc(&mut m, &(w.n as u64).to_be_bytes());
    enc(&mut m, w.user.as_bytes());
    enc(&mut m, &w.recipient_kid);
    enc(&mut m, w.wrapper.as_bytes());
    enc(&mut m, &w.wrapper_kid);
    enc(&mut m, &w.epk);
    enc(&mut m, &w.w);
    m
}

pub(crate) fn check_wraps(raw: &[WrapIn], sid: Uuid, n: i32, by: &Author, max: usize) -> Result<Vec<Wrap>, Refusal> {
    if raw.len() > max {
        return Err(Refusal::Bad("too many wraps"));
    }
    let bad = || Refusal::Bad("bad wrap");
    let mut seen: HashSet<Uuid> = HashSet::with_capacity(raw.len());
    let mut out = Vec::with_capacity(raw.len());
    for r in raw {
        if r.epoch != i64::from(n) {
            return Err(Refusal::Stale(n));
        }
        let (Ok(user), Ok(wrapper)) = (Uuid::parse_str(&r.user), Uuid::parse_str(&r.wrapper)) else { return Err(bad()) };
        let (Some(recipient_kid), Some(wrapper_kid), Some(epk), Some(w), Some(sig)) =
            (bytes::<16>(&r.recipient_kid), bytes::<16>(&r.wrapper_kid), bytes::<32>(&r.epk), bytes::<40>(&r.w), bytes::<64>(&r.sig))
        else {
            return Err(bad());
        };
        if wrapper != by.id {
            return Err(Refusal::Bad("not from you"));
        }
        if wrapper_kid[..] != *by.kid {
            return Err(Refusal::Bad("keys changed"));
        }
        if low_order_x25519(&epk) || !seen.insert(user) {
            return Err(bad());
        }
        let wrap = Wrap { user, n, recipient_kid, wrapper, wrapper_kid, epk, w, sig };
        if !by.verify(&wrap_transcript(sid, &wrap), &wrap.sig) {
            return Err(Refusal::Bad("bad signature"));
        }
        out.push(wrap);
    }
    Ok(out)
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Member {
    pub(crate) id: Uuid,
    pub(crate) name: String,
    pub(crate) owner: bool,
    pub(crate) kid: Option<Vec<u8>>,
}

pub(crate) fn keyed(roster: &[Member]) -> Vec<Uuid> {
    roster.iter().filter(|m| m.kid.is_some()).map(|m| m.id).collect()
}

pub(crate) fn coverage(wraps: &[Wrap], roster: &[Member], exact: bool) -> Result<(), Refusal> {
    let at: HashMap<Uuid, &Member> = roster.iter().map(|m| (m.id, m)).collect();
    let fits = |w: &Wrap| at.get(&w.user).and_then(|m| m.kid.as_deref()).is_some_and(|kid| kid == w.recipient_kid);
    let extra: Vec<String> = wraps
        .iter()
        .filter(|w| !fits(w))
        .map(|w| at.get(&w.user).map_or_else(|| w.user.to_string(), |m| m.name.clone()))
        .collect();
    let missing: Vec<String> = if exact {
        roster
            .iter()
            .filter(|m| m.kid.as_ref().is_some_and(|kid| !wraps.iter().any(|w| w.user == m.id && w.recipient_kid[..] == kid[..])))
            .map(|m| m.name.clone())
            .collect()
    } else {
        Vec::new()
    };
    if missing.is_empty() && extra.is_empty() {
        Ok(())
    } else {
        Err(Refusal::Missing { missing, extra })
    }
}

pub(crate) struct Place {
    pub(crate) sid: Uuid,
    pub(crate) cid: Uuid,
    pub(crate) epoch: i32,
}

#[allow(clippy::too_many_arguments)]
pub(crate) fn group_header(sid: Uuid, cid: Uuid, epoch: u64, from: Uuid, mid: &[u8], ts: u64, skid: &[u8], iv: &[u8]) -> Vec<u8> {
    let mut h = Vec::with_capacity(200);
    enc(&mut h, b"nodentity/shield/v1/group");
    enc(&mut h, &[1u8]);
    enc(&mut h, sid.as_bytes());
    enc(&mut h, cid.as_bytes());
    enc(&mut h, &epoch.to_be_bytes());
    enc(&mut h, from.as_bytes());
    enc(&mut h, mid);
    enc(&mut h, &ts.to_be_bytes());
    enc(&mut h, skid);
    enc(&mut h, iv);
    h
}

pub(crate) fn check_group_env(raw: &Value, place: &Place, by: &Author) -> Result<[u8; 16], Refusal> {
    let size = serde_json::to_vec(raw).map(|b| b.len()).unwrap_or(usize::MAX);
    if size > MAX_ENV_BYTES {
        return Err(Refusal::TooBig);
    }
    let bad = Refusal::Bad("bad envelope");
    let Some(o) = raw.as_object() else { return Err(bad) };
    if o.len() != GROUP_KEYS.len() || !GROUP_KEYS.iter().all(|k| o.contains_key(*k)) {
        return Err(bad);
    }
    if o["v"].as_i64() != Some(1) || o["t"].as_str() != Some("group") {
        return Err(bad);
    }
    let (Some(sid), Some(cid), Some(from), Some(epoch), Some(ts)) = (
        o["sid"].as_str().and_then(|s| Uuid::parse_str(s).ok()),
        o["cid"].as_str().and_then(|s| Uuid::parse_str(s).ok()),
        o["from"].as_str().and_then(|s| Uuid::parse_str(s).ok()),
        o["epoch"].as_u64().filter(|n| *n >= 1),
        o["ts"].as_u64(),
    ) else {
        return Err(bad);
    };
    let field = |k: &str| o[k].as_str().and_then(|s| B64U.decode(s).ok());
    let (Some(mid), Some(skid), Some(iv), Some(ct), Some(sig)) = (field("mid"), field("skid"), field("iv"), field("ct"), field("sig")) else {
        return Err(bad);
    };
    if mid.len() != 16 || skid.len() != 16 || iv.len() != 12 || ct.len() < MIN_CT {
        return Err(bad);
    }
    let Ok(sig) = <[u8; 64]>::try_from(sig) else { return Err(bad) };
    if from != by.id {
        return Err(Refusal::Bad("not from you"));
    }
    if sid != place.sid || cid != place.cid {
        return Err(Refusal::Bad("wrong chat"));
    }
    if epoch != place.epoch as u64 {
        return Err(Refusal::Stale(place.epoch));
    }
    if skid != by.kid {
        return Err(Refusal::Bad("keys changed"));
    }
    let header = group_header(sid, cid, epoch, from, &mid, ts, &skid, &iv);
    let mut msg = Vec::with_capacity(header.len() + 64);
    enc(&mut msg, b"nodentity/shield/v1/sig");
    msg.extend_from_slice(&header);
    enc(&mut msg, &Sha256::digest(&ct));
    if !by.verify(&msg, &sig) {
        return Err(Refusal::Bad("bad signature"));
    }
    let mut out = [0u8; 16];
    out.copy_from_slice(&mid);
    Ok(out)
}

pub(crate) fn sealed_id(raw: &str) -> Option<i64> {
    raw.strip_prefix('s').and_then(|n| n.parse::<i64>().ok()).filter(|n| *n > 0)
}

fn line_id(raw: &str) -> Option<i64> {
    sealed_id(raw).or_else(|| raw.parse::<i64>().ok().filter(|n| *n > 0))
}

fn invite_code() -> String {
    B64U.encode(rand::random::<[u8; 16]>())
}

pub(crate) fn valid_code(code: &str) -> bool {
    code.len() == 22 && code.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

#[derive(Debug, Clone)]
pub(crate) struct Shielded {
    pub(crate) shield_id: Uuid,
    pub(crate) epoch: i32,
    pub(crate) rotate_since: Option<i64>,
}

type ShieldRow = (Option<Uuid>, Option<i32>, Option<i64>);

fn shielded_of(row: Option<ShieldRow>) -> Option<Shielded> {
    let (Some(shield_id), Some(epoch), rotate_since) = row? else { return None };
    Some(Shielded { shield_id, epoch, rotate_since })
}

#[derive(sqlx::FromRow)]
pub(crate) struct ShieldColumns {
    shield_id: Option<Uuid>,
    shield_epoch: Option<i32>,
    shield_rotate_since: Option<i64>,
}

impl ShieldColumns {
    pub(crate) fn on(self) -> Option<Shielded> {
        shielded_of(Some((self.shield_id, self.shield_epoch, self.shield_rotate_since)))
    }
}

const SHIELD_COLUMNS: &str = "shield_id, shield_epoch, (EXTRACT(EPOCH FROM shield_rotate_since) * 1000)::bigint";

pub(crate) async fn shielded(db: &PgPool, group: &str) -> Result<Option<Shielded>, sqlx::Error> {
    let row: Option<ShieldRow> = sqlx::query_as(&format!("SELECT {SHIELD_COLUMNS} FROM groups WHERE name = $1")).bind(group).fetch_optional(db).await?;
    Ok(shielded_of(row))
}

async fn locked(tx: &mut sqlx::PgConnection, group: &str) -> Result<Option<Shielded>, sqlx::Error> {
    let row: Option<ShieldRow> = sqlx::query_as(&format!("SELECT {SHIELD_COLUMNS} FROM groups WHERE name = $1 FOR UPDATE")).bind(group).fetch_optional(&mut *tx).await?;
    Ok(shielded_of(row))
}

pub(crate) async fn roster<'e>(db: impl sqlx::PgExecutor<'e>, group: &str) -> Result<Vec<Member>, sqlx::Error> {
    let rows: Vec<(Uuid, String, bool, Option<Vec<u8>>)> = sqlx::query_as(
        "SELECT m.user_id, u.name, m.owner, k.kid FROM memberships m JOIN users u ON u.id = m.user_id
         LEFT JOIN shield_keys k ON k.user_id = m.user_id
         WHERE m.group_name = $1 ORDER BY u.name",
    )
    .bind(group)
    .fetch_all(db)
    .await?;
    Ok(rows.into_iter().map(|(id, name, owner, kid)| Member { id, name, owner, kid }).collect())
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub(crate) struct Standing {
    pub(crate) member: bool,
    pub(crate) owner: bool,
    pub(crate) keeper: bool,
}

impl Standing {
    pub(crate) fn keeps(self) -> bool {
        self.owner || self.keeper
    }
}

pub(crate) async fn standing<'e>(db: impl sqlx::PgExecutor<'e>, user: Uuid, group: &str) -> Result<Standing, sqlx::Error> {
    let row: Option<(bool, bool)> = sqlx::query_as(
        "SELECT m.owner, EXISTS (SELECT 1 FROM group_keepers k WHERE k.group_name = m.group_name AND k.user_id = m.user_id)
         FROM memberships m WHERE m.user_id = $1 AND m.group_name = $2",
    )
    .bind(user)
    .bind(group)
    .fetch_optional(db)
    .await?;
    Ok(row.map_or_else(Standing::default, |(owner, keeper)| Standing { member: true, owner, keeper }))
}

async fn my_key(db: &PgPool, me: Uuid) -> Result<(Vec<u8>, Vec<u8>), Fail> {
    let Some((kid, _, ed)) = shield::current_key(db, me).await? else {
        return Err(err(StatusCode::CONFLICT, SET_UP_FIRST));
    };
    Ok((kid, ed))
}

async fn insert_epoch(tx: &mut sqlx::PgConnection, group: &str, e: &Epoch) -> Result<(), sqlx::Error> {
    sqlx::query(
        "INSERT INTO group_epochs (group_name, epoch, created_by, creator_kid, commit, prev, members_hash, reason, sig)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)",
    )
    .bind(group)
    .bind(e.n)
    .bind(e.creator)
    .bind(&e.creator_kid[..])
    .bind(&e.commit[..])
    .bind(e.prev.as_ref().map(|p| p.to_vec()))
    .bind(&e.members_hash[..])
    .bind(&e.reason)
    .bind(&e.sig[..])
    .execute(&mut *tx)
    .await?;
    Ok(())
}

async fn insert_wraps(tx: &mut sqlx::PgConnection, group: &str, wraps: &[Wrap]) -> Result<(), sqlx::Error> {
    if wraps.is_empty() {
        return Ok(());
    }
    let ns: Vec<i32> = wraps.iter().map(|w| w.n).collect();
    let users: Vec<Uuid> = wraps.iter().map(|w| w.user).collect();
    let recipients: Vec<Vec<u8>> = wraps.iter().map(|w| w.recipient_kid.to_vec()).collect();
    let wrappers: Vec<Uuid> = wraps.iter().map(|w| w.wrapper).collect();
    let wrapper_kids: Vec<Vec<u8>> = wraps.iter().map(|w| w.wrapper_kid.to_vec()).collect();
    let epks: Vec<Vec<u8>> = wraps.iter().map(|w| w.epk.to_vec()).collect();
    let wrapped: Vec<Vec<u8>> = wraps.iter().map(|w| w.w.to_vec()).collect();
    let sigs: Vec<Vec<u8>> = wraps.iter().map(|w| w.sig.to_vec()).collect();
    sqlx::query("DELETE FROM group_key_wraps WHERE group_name = $1 AND (epoch, user_id) IN (SELECT * FROM unnest($2::int[], $3::uuid[]))")
        .bind(group)
        .bind(&ns)
        .bind(&users)
        .execute(&mut *tx)
        .await?;
    sqlx::query(
        "INSERT INTO group_key_wraps (group_name, epoch, user_id, recipient_kid, wrapper_id, wrapper_kid, epk, wrapped, sig)
         SELECT $1, * FROM unnest($2::int[], $3::uuid[], $4::bytea[], $5::uuid[], $6::bytea[], $7::bytea[], $8::bytea[], $9::bytea[])",
    )
    .bind(group)
    .bind(&ns)
    .bind(&users)
    .bind(&recipients)
    .bind(&wrappers)
    .bind(&wrapper_kids)
    .bind(&epks)
    .bind(&wrapped)
    .bind(&sigs)
    .execute(&mut *tx)
    .await?;
    Ok(())
}

fn keeper_ids(names: &[String], roster: &[Member]) -> Result<Vec<Uuid>, Fail> {
    if names.len() > MAX_KEEPERS {
        return Err(err(StatusCode::BAD_REQUEST, format!("{MAX_KEEPERS} keepers at most")));
    }
    let mut ids = Vec::with_capacity(names.len());
    for raw in names {
        let name = raw.trim().to_lowercase();
        let Some(m) = roster.iter().find(|m| m.name == name) else {
            return Err(err(StatusCode::BAD_REQUEST, "keepers must be members"));
        };
        if !ids.contains(&m.id) {
            ids.push(m.id);
        }
    }
    Ok(ids)
}

async fn set_keepers(tx: &mut sqlx::PgConnection, group: &str, ids: &[Uuid], by: Uuid) -> Result<(), sqlx::Error> {
    sqlx::query("DELETE FROM group_keepers WHERE group_name = $1 AND user_id <> ALL($2)").bind(group).bind(ids).execute(&mut *tx).await?;
    sqlx::query(
        "INSERT INTO group_keepers (group_name, user_id, added_by) SELECT $1, t.id, $3 FROM unnest($2::uuid[]) AS t(id)
         ON CONFLICT (group_name, user_id) DO NOTHING",
    )
    .bind(group)
    .bind(ids)
    .bind(by)
    .execute(&mut *tx)
    .await?;
    Ok(())
}

pub(crate) async fn keeper_names<'e>(db: impl sqlx::PgExecutor<'e>, group: &str) -> Result<Vec<String>, sqlx::Error> {
    sqlx::query_scalar("SELECT u.name FROM group_keepers k JOIN users u ON u.id = k.user_id WHERE k.group_name = $1 ORDER BY u.name").bind(group).fetch_all(db).await
}

const MAY_ANSWER: &str = "(m.owner
           OR EXISTS (SELECT 1 FROM group_keepers k WHERE k.group_name = m.group_name AND k.user_id = m.user_id)
           OR (EXISTS (SELECT 1 FROM groups g WHERE g.name = m.group_name AND g.shield_id IS NULL)
             AND EXISTS (SELECT 1 FROM role_members rm JOIN roles r ON r.id = rm.role_id
                         WHERE rm.user_id = m.user_id AND r.group_name = m.group_name AND r.perms & $2 <> 0)))";

async fn who_may_answer(db: &PgPool, group: &str) -> Result<Vec<String>, sqlx::Error> {
    sqlx::query_scalar(&format!(
        "SELECT u.name FROM memberships m JOIN users u ON u.id = m.user_id
         WHERE m.group_name = $1 AND {MAY_ANSWER}
         ORDER BY u.name"
    ))
    .bind(group)
    .bind(crate::group_mod::BAN)
    .fetch_all(db)
    .await
}

pub(crate) async fn may_answer_an_ask_of(db: &PgPool, me: Uuid, them: Uuid) -> Result<bool, sqlx::Error> {
    sqlx::query_scalar(&format!(
        "SELECT EXISTS (SELECT 1 FROM memberships m JOIN group_join_requests a ON a.group_name = m.group_name
         WHERE m.user_id = $1 AND a.user_id = $3 AND {MAY_ANSWER})"
    ))
    .bind(me)
    .bind(crate::group_mod::BAN)
    .bind(them)
    .fetch_one(db)
    .await
}

pub(crate) async fn needed_to_open(db: &PgPool, me: Uuid, admin: bool, them: Uuid, kid: &[u8]) -> Result<bool, sqlx::Error> {
    sqlx::query_scalar(&format!(
        "SELECT EXISTS (SELECT 1 FROM memberships m WHERE m.user_id = $1 AND (
            EXISTS (SELECT 1 FROM group_epochs e WHERE e.group_name = m.group_name AND e.created_by = $3 AND e.creator_kid = $4)
            OR EXISTS (SELECT 1 FROM group_key_wraps w WHERE w.group_name = m.group_name AND w.user_id = m.user_id AND w.wrapper_id = $3 AND w.wrapper_kid = $4)
            OR EXISTS (SELECT 1 FROM sealed_lines l JOIN channels c ON c.server = l.server AND c.name = l.channel
                       WHERE l.from_id = $3 AND l.server = m.group_name AND l.env->>'skid' = $5 AND c.kind = 'text' AND {})))",
        groups::sees_sql("$1", "$2")
    ))
    .bind(me)
    .bind(admin)
    .bind(them)
    .bind(kid)
    .bind(B64U.encode(kid))
    .fetch_one(db)
    .await
}

#[derive(Deserialize)]
pub(crate) struct FlipBody {
    pub(crate) shield_id: String,
    pub(crate) epoch: EpochIn,
    pub(crate) wraps: Vec<WrapIn>,
    #[serde(default)]
    pub(crate) keepers: Vec<String>,
}

pub(crate) async fn flip_core(db: &PgPool, group: &str, me: Uuid, body: &FlipBody, max: i64) -> Result<Uuid, Fail> {
    let sid = Uuid::parse_str(body.shield_id.trim()).ok().filter(|u| u.get_version_num() == 4).ok_or_else(|| err(StatusCode::BAD_REQUEST, "bad shield_id"))?;
    let (kid, ed) = my_key(db, me).await?;
    let by = Author { id: me, kid: &kid, ed: &ed };
    let mut tx = db.begin().await?;
    let row: Option<Option<Uuid>> = sqlx::query_scalar("SELECT shield_id FROM groups WHERE name = $1 FOR UPDATE").bind(group).fetch_optional(&mut *tx).await?;
    match row {
        None => return Err(err(StatusCode::NOT_FOUND, "no such group")),
        Some(Some(_)) => return Err(err(StatusCode::CONFLICT, "already private")),
        Some(None) => {}
    }
    if !standing(&mut *tx, me, group).await?.owner {
        return Err(err(StatusCode::FORBIDDEN, "only an owner makes it private"));
    }
    let roster = roster(&mut *tx, group).await?;
    if roster.len() as i64 > max {
        return Err(err(StatusCode::CONFLICT, format!("a private group holds {max} members at most")));
    }
    let keepers = keeper_ids(&body.keepers, &roster)?;
    let wraps = check_wraps(&body.wraps, sid, 1, &by, max as usize)?;
    coverage(&wraps, &roster, true)?;
    let epoch = check_epoch(&body.epoch, sid, 1, &by, &keyed(&roster))?;
    let taken = sqlx::query("UPDATE groups SET shield_id = $2, shield_epoch = 1, shield_at = now(), shield_rotate_since = NULL, public = false WHERE name = $1")
        .bind(group)
        .bind(sid)
        .execute(&mut *tx)
        .await;
    if let Err(sqlx::Error::Database(e)) = &taken {
        if e.is_unique_violation() {
            return Err(err(StatusCode::CONFLICT, "pick another shield_id"));
        }
    }
    taken?;
    insert_epoch(&mut tx, group, &epoch).await?;
    insert_wraps(&mut tx, group, &wraps).await?;
    set_keepers(&mut tx, group, &keepers, me).await?;
    tx.commit().await?;
    Ok(sid)
}

#[derive(Deserialize)]
pub(crate) struct EpochBody {
    pub(crate) epoch: EpochIn,
    pub(crate) wraps: Vec<WrapIn>,
}

pub(crate) async fn epoch_core(db: &PgPool, group: &str, me: Uuid, body: &EpochBody, max: i64) -> Result<Epoch, Fail> {
    let (kid, ed) = my_key(db, me).await?;
    let by = Author { id: me, kid: &kid, ed: &ed };
    let mut tx = db.begin().await?;
    let Some(now) = locked(&mut tx, group).await? else { return Err(err(StatusCode::NOT_FOUND, NOT_PRIVATE)) };
    let stand = standing(&mut *tx, me, group).await?;
    if !stand.member {
        return Err(err(StatusCode::FORBIDDEN, NOT_MEMBER));
    }
    let n = now.epoch + 1;
    if body.epoch.epoch != i64::from(n) {
        return Err(Refusal::Stale(now.epoch).into());
    }
    if now.rotate_since.is_none() && !stand.keeps() {
        return Err(err(StatusCode::FORBIDDEN, "only an owner or keeper rotates"));
    }
    let roster = roster(&mut *tx, group).await?;
    let wraps = check_wraps(&body.wraps, now.shield_id, n, &by, max as usize)?;
    coverage(&wraps, &roster, true)?;
    let epoch = check_epoch(&body.epoch, now.shield_id, n, &by, &keyed(&roster))?;
    insert_epoch(&mut tx, group, &epoch).await?;
    insert_wraps(&mut tx, group, &wraps).await?;
    sqlx::query("UPDATE groups SET shield_epoch = $2, shield_rotate_since = NULL WHERE name = $1").bind(group).bind(n).execute(&mut *tx).await?;
    tx.commit().await?;
    Ok(epoch)
}

#[derive(Deserialize)]
pub(crate) struct WrapsBody {
    pub(crate) wraps: Vec<WrapIn>,
}

pub(crate) async fn wraps_core(db: &PgPool, group: &str, me: Uuid, body: &WrapsBody, max: i64) -> Result<(i32, Vec<String>), Fail> {
    let (kid, ed) = my_key(db, me).await?;
    let by = Author { id: me, kid: &kid, ed: &ed };
    let mut tx = db.begin().await?;
    let Some(now) = locked(&mut tx, group).await? else { return Err(err(StatusCode::NOT_FOUND, NOT_PRIVATE)) };
    if !standing(&mut *tx, me, group).await?.keeps() {
        return Err(err(StatusCode::FORBIDDEN, "only an owner or keeper hands over keys"));
    }
    let wraps = check_wraps(&body.wraps, now.shield_id, now.epoch, &by, max as usize)?;
    let roster = roster(&mut *tx, group).await?;
    coverage(&wraps, &roster, false)?;
    insert_wraps(&mut tx, group, &wraps).await?;
    tx.commit().await?;
    let names = wraps.iter().filter_map(|w| roster.iter().find(|m| m.id == w.user).map(|m| m.name.clone())).collect();
    Ok((now.epoch, names))
}

#[cfg(test)]
pub(crate) async fn remove(db: &PgPool, user: Uuid, group: &str) -> Result<(bool, Option<i64>), sqlx::Error> {
    let mut tx = db.begin().await?;
    let removed = remove_in(&mut tx, user, group).await?;
    tx.commit().await?;
    Ok(removed)
}

pub(crate) async fn remove_in(tx: &mut sqlx::Transaction<'_, sqlx::Postgres>, user: Uuid, group: &str) -> Result<(bool, Option<i64>), sqlx::Error> {
    sqlx::query("SELECT 1 FROM groups WHERE name = $1 FOR NO KEY UPDATE").bind(group).execute(&mut **tx).await?;
    let gone = sqlx::query("DELETE FROM memberships WHERE user_id = $1 AND group_name = $2").bind(user).bind(group).execute(&mut **tx).await?.rows_affected() > 0;
    let since: Option<i64> = if gone {
        sqlx::query_scalar(
            "UPDATE groups SET shield_rotate_since = now() WHERE name = $1 AND shield_id IS NOT NULL
             RETURNING (EXTRACT(EPOCH FROM shield_rotate_since) * 1000)::bigint",
        )
        .bind(group)
        .fetch_optional(&mut **tx)
        .await?
    } else {
        None
    };
    Ok((gone, since))
}

pub(crate) async fn tell_rotate(s: &AppState, group: &str, reason: &str, since: Option<i64>) {
    tell_rotate_on(&mut s.redis.clone(), group, reason, since).await;
}

pub(crate) async fn tell_rotate_on(r: &mut crate::timings::Redis, group: &str, reason: &str, since: Option<i64>) {
    if let Some(since) = since {
        crate::presence::publish_group(r, group, "rotate", &json!({ "reason": reason, "since": since })).await;
        log::info!("{group}: keys rotate after a {reason}");
    }
}

pub(crate) async fn refuse_public(db: &PgPool, group: &str, public: bool) -> Result<(), ApiError> {
    if public && shielded(db, group).await?.is_some() {
        return Err(ApiError::new(StatusCode::CONFLICT, STAYS_PRIVATE));
    }
    Ok(())
}

pub(crate) async fn tell_keepers(s: &AppState, group: &str, what: &str, data: Value, also: Option<&str>) {
    let mut to = crate::db_pool::follow_up(|| who_may_answer(&s.db, group)).await.unwrap_or_default();
    if let Some(also) = also {
        to.push(also.to_owned());
    }
    to.sort();
    to.dedup();
    crate::presence::publish_group_tell(&mut s.redis.clone(), group, what, &data, &to).await;
}

async fn tell_of_own_ask(s: &AppState, group: &str, me: &Account, what: &str, data: Value) {
    let sealed = crate::db_pool::follow_up(|| shielded(&s.db, group)).await.is_ok_and(|shield| shield.is_some());
    tell_keepers(s, group, what, data, sealed.then_some(me.name.as_str())).await;
}

pub(crate) async fn at_cap(db: &PgPool, user: Uuid) -> Result<bool, sqlx::Error> {
    let held: i64 = sqlx::query_scalar("SELECT count(*) FROM memberships WHERE user_id = $1").bind(user).fetch_one(db).await?;
    Ok(held >= groups::GROUPS_PER_MEMBER)
}

pub(crate) async fn request_join(s: &AppState, me: &Account, group: &str, invite: Option<&str>, note: &str) -> Result<bool, ApiError> {
    let note: String = note.trim().chars().take(MAX_NOTE_CHARS).collect();
    let mut tx = s.db.begin().await?;
    if !groups::hold_to_ask(&mut tx, me.id, group).await? {
        return Ok(false);
    }
    sqlx::query(
        "INSERT INTO group_join_requests (group_name, user_id, invite_code, note) VALUES ($1, $2, $3, $4)
         ON CONFLICT (group_name, user_id) DO UPDATE SET invite_code = COALESCE(EXCLUDED.invite_code, group_join_requests.invite_code), note = EXCLUDED.note",
    )
    .bind(group)
    .bind(me.id)
    .bind(invite)
    .bind(&note)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    log::info!("{}: asked to join {group}", me.name);
    tell_of_own_ask(s, group, me, "join_request", json!({ "name": me.name })).await;
    Ok(true)
}

pub(crate) async fn join_instead(s: &AppState, me: &Account, group: &str) -> Result<Option<Response>, ApiError> {
    if shielded(&s.db, group).await?.is_none() {
        return Ok(None);
    }
    if !s.shield.groups {
        return Err(ApiError::new(StatusCode::FORBIDDEN, "this group takes invites only"));
    }
    if at_cap(&s.db, me.id).await? {
        return Err(ApiError::new(StatusCode::CONFLICT, format!("you can be in up to {} groups", groups::GROUPS_PER_MEMBER)).code("group_limit"));
    }
    if !request_join(s, me, group, None, "").await? {
        return Ok(Some(StatusCode::NO_CONTENT.into_response()));
    }
    Ok(Some((StatusCode::ACCEPTED, Json(json!({ "pending": true }))).into_response()))
}

pub(crate) async fn joined_with_keys(s: &AppState, group: &str, who: &str) {
    groups::tell(s, group, "keys_pending", json!({ "who": [who] })).await;
}

#[derive(Debug)]
pub(crate) enum Redeemed {
    Joined(String),
    Pending,
    Member,
}

pub(crate) async fn redeem_core(db: &PgPool, code: &str, me: &Account, ip: &str, max: i64) -> Result<(String, Redeemed), Fail> {
    if !valid_code(code) {
        return Err(err(StatusCode::NOT_FOUND, NO_INVITE));
    }
    let found: Option<(String, bool, bool)> = sqlx::query_as(
        "SELECT group_name, auto_approve, revoked_at IS NULL AND (expires_at IS NULL OR expires_at > now()) FROM group_invites WHERE code = $1",
    )
    .bind(code)
    .fetch_optional(db)
    .await?;
    let (group, auto, live) = found.ok_or_else(|| err(StatusCode::NOT_FOUND, NO_INVITE))?;
    if shielded(db, &group).await?.is_none() {
        return Err(err(StatusCode::NOT_FOUND, NO_INVITE));
    }
    if groups::member(db, me.id, &group).await? {
        return Ok((group, Redeemed::Member));
    }
    if crate::group_mod::banned(db, me.id, &group).await? {
        return Err(err(StatusCode::FORBIDDEN, "you are banned"));
    }
    crate::ip_bans::gate(db, &group, me.id, ip, "invite").await?;
    if at_cap(db, me.id).await? {
        return Err(Fail::Api(ApiError::new(StatusCode::CONFLICT, format!("you can be in up to {} groups", groups::GROUPS_PER_MEMBER)).code("group_limit")));
    }
    let asked: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM group_join_requests WHERE group_name = $1 AND user_id = $2)")
        .bind(&group)
        .bind(me.id)
        .fetch_one(db)
        .await?;
    if asked && !auto && live {
        return Ok((group, Redeemed::Pending));
    }
    if auto && groups::member_count(db, &group).await? >= max {
        return Err(err(StatusCode::CONFLICT, format!("a private group holds {max} members at most")));
    }
    let mut tx = db.begin().await?;
    if !groups::hold_to_ask(&mut tx, me.id, &group).await? {
        return Ok((group, Redeemed::Member));
    }
    let used: Option<bool> = sqlx::query_scalar(
        "UPDATE group_invites SET uses = uses + 1
         WHERE code = $1 AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > now()) AND (max_uses IS NULL OR uses < max_uses)
         RETURNING auto_approve",
    )
    .bind(code)
    .fetch_optional(&mut *tx)
    .await?;
    let Some(auto) = used else { return Err(err(StatusCode::GONE, "that invite is used up")) };
    if !auto {
        let note: String = String::new();
        sqlx::query(
            "INSERT INTO group_join_requests (group_name, user_id, invite_code, note) VALUES ($1, $2, $3, $4)
             ON CONFLICT (group_name, user_id) DO UPDATE SET invite_code = EXCLUDED.invite_code",
        )
        .bind(&group)
        .bind(me.id)
        .bind(code)
        .bind(&note)
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        return Ok((group, Redeemed::Pending));
    }
    let added = groups::add_member_in(&mut tx, me.id, &group).await?;
    tx.commit().await?;
    Ok((group, Redeemed::Joined(added.name)))
}

fn they_are_banned() -> Fail {
    err(StatusCode::FORBIDDEN, "they are banned")
}

async fn refuse_banned(db: &PgPool, user: Uuid, group: &str) -> Result<(), Fail> {
    if !crate::group_mod::banned(db, user, group).await? {
        return Ok(());
    }
    sqlx::query("DELETE FROM group_join_requests WHERE group_name = $1 AND user_id = $2").bind(group).bind(user).execute(db).await?;
    Err(they_are_banned())
}

fn no_such_request() -> Fail {
    err(StatusCode::NOT_FOUND, "no such request")
}

async fn let_in(tx: &mut sqlx::PgConnection, group: &str, user: Uuid, by: Uuid, ip_banned: bool) -> Result<String, Fail> {
    let added = groups::add_member_in(&mut *tx, user, group).await.map_err(|e| match e.status() {
        StatusCode::UNAUTHORIZED => no_such_request(),
        StatusCode::FORBIDDEN => they_are_banned(),
        StatusCode::CONFLICT => Fail::Api(ApiError::new(StatusCode::CONFLICT, format!("they can be in up to {} groups", groups::GROUPS_PER_MEMBER)).code("group_limit")),
        _ => e.into(),
    })?;
    if !added.had_asked {
        return Err(no_such_request());
    }
    if ip_banned {
        crate::ip_bans::exempt(&mut *tx, group, user, by).await?;
    }
    Ok(added.name)
}

pub(crate) async fn approve_core(db: &PgPool, group: &str, me: Uuid, name: &str, body: &WrapsBody, max: i64) -> Result<(String, usize), Fail> {
    let Some(now) = shielded(db, group).await? else { return Err(err(StatusCode::NOT_FOUND, NOT_PRIVATE)) };
    if !standing(db, me, group).await?.keeps() {
        return Err(err(StatusCode::FORBIDDEN, "only an owner or keeper approves"));
    }
    let row: Option<(Uuid, Option<Vec<u8>>, bool)> = sqlx::query_as(
        "SELECT r.user_id, k.kid, r.ip_banned FROM group_join_requests r JOIN users u ON u.id = r.user_id
         LEFT JOIN shield_keys k ON k.user_id = r.user_id WHERE r.group_name = $1 AND u.name = $2",
    )
    .bind(group)
    .bind(crate::askable(name))
    .fetch_optional(db)
    .await?;
    let (user, kid, ip_banned) = row.ok_or_else(no_such_request)?;
    refuse_banned(db, user, group).await?;
    let wraps = match &kid {
        Some(kid) => {
            let (mine, ed) = my_key(db, me).await?;
            let by = Author { id: me, kid: &mine, ed: &ed };
            let wraps = check_wraps(&body.wraps, now.shield_id, now.epoch, &by, max as usize)?;
            let fits = wraps.len() == 1 && wraps[0].user == user && wraps[0].recipient_kid[..] == kid[..];
            if !fits {
                return Err(Refusal::Missing { missing: vec![name.to_owned()], extra: Vec::new() }.into());
            }
            wraps
        }
        None => Vec::new(),
    };
    if groups::member_count(db, group).await? >= max {
        return Err(err(StatusCode::CONFLICT, format!("a private group holds {max} members at most")));
    }
    let mut tx = db.begin().await?;
    let name = let_in(&mut tx, group, user, me, ip_banned).await?;
    insert_wraps(&mut tx, group, &wraps).await?;
    tx.commit().await?;
    Ok((name, wraps.len()))
}

pub(crate) async fn approve_open(db: &PgPool, group: &str, me: Uuid, name: &str) -> Result<String, Fail> {
    let row: Option<Uuid> = sqlx::query_scalar(
        "SELECT r.user_id FROM group_join_requests r JOIN users u ON u.id = r.user_id
         WHERE r.group_name = $1 AND u.name = $2 AND r.ip_banned",
    )
    .bind(group)
    .bind(crate::askable(name))
    .fetch_optional(db)
    .await?;
    let user = row.ok_or_else(no_such_request)?;
    refuse_banned(db, user, group).await?;
    let mut tx = db.begin().await?;
    let name = let_in(&mut tx, group, user, me, true).await?;
    tx.commit().await?;
    Ok(name)
}

async fn turn_away(db: &PgPool, group: &str, name: &str) -> Result<(), Fail> {
    let done = sqlx::query("DELETE FROM group_join_requests r USING users u WHERE u.id = r.user_id AND r.group_name = $1 AND u.name = $2")
        .bind(group)
        .bind(crate::askable(name))
        .execute(db)
        .await?;
    if done.rows_affected() == 0 {
        return Err(no_such_request());
    }
    Ok(())
}

fn ms(at: chrono::DateTime<chrono::Utc>) -> i64 {
    at.timestamp_millis()
}

type EpochRow = (i32, Option<Uuid>, Vec<u8>, Vec<u8>, Option<Vec<u8>>, Vec<u8>, String, Vec<u8>, chrono::DateTime<chrono::Utc>);

fn epoch_json((epoch, by, kid, commit, prev, hash, reason, sig, at): EpochRow) -> Value {
    json!({
        "epoch": epoch,
        "created_by": by,
        "creator_kid": B64U.encode(kid),
        "commit": B64U.encode(commit),
        "prev": prev.map(|p| B64U.encode(p)),
        "members_hash": B64U.encode(hash),
        "reason": reason,
        "sig": B64U.encode(sig),
        "created_at": ms(at),
    })
}

type WrapRow = (Uuid, i32, Vec<u8>, Option<Uuid>, Vec<u8>, Vec<u8>, Vec<u8>, Vec<u8>);

fn wrap_json((user, epoch, rkid, wrapper, wkid, epk, w, sig): WrapRow) -> Value {
    json!({
        "user": user,
        "epoch": epoch,
        "recipient_kid": B64U.encode(rkid),
        "wrapper": wrapper,
        "wrapper_kid": B64U.encode(wkid),
        "epk": B64U.encode(epk),
        "w": B64U.encode(w),
        "sig": B64U.encode(sig),
    })
}

pub(crate) async fn my_wraps(db: &PgPool, group: &str, me: Uuid) -> Result<Vec<Value>, sqlx::Error> {
    let rows: Vec<WrapRow> = sqlx::query_as(
        "SELECT user_id, epoch, recipient_kid, wrapper_id, wrapper_kid, epk, wrapped, sig FROM group_key_wraps
         WHERE group_name = $1 AND user_id = $2 ORDER BY epoch, created_at",
    )
    .bind(group)
    .bind(me)
    .fetch_all(db)
    .await?;
    Ok(rows.into_iter().map(wrap_json).collect())
}

pub(crate) async fn pending_of(db: &PgPool, group: &str, epoch: i32) -> Result<Vec<(String, Uuid, Vec<u8>)>, sqlx::Error> {
    sqlx::query_as(
        "SELECT u.name, m.user_id, k.kid FROM memberships m JOIN users u ON u.id = m.user_id JOIN shield_keys k ON k.user_id = m.user_id
         WHERE m.group_name = $1 AND NOT EXISTS (
            SELECT 1 FROM group_key_wraps w WHERE w.group_name = m.group_name AND w.epoch = $2 AND w.user_id = m.user_id AND w.recipient_kid = k.kid)
         ORDER BY u.name",
    )
    .bind(group)
    .bind(epoch)
    .fetch_all(db)
    .await
}

async fn group_arg(s: &AppState, raw: &str) -> Result<String, Fail> {
    Ok(crate::group_mod::server(&s.db, raw).await?)
}

async fn member_of_shield(s: &AppState, me: &Account, group: &str) -> Result<(Shielded, Standing), Fail> {
    let now = shielded(&s.db, group).await?.ok_or_else(|| err(StatusCode::NOT_FOUND, NOT_PRIVATE))?;
    let stand = standing(&s.db, me.id, group).await?;
    if !stand.member {
        return Err(err(StatusCode::FORBIDDEN, NOT_MEMBER));
    }
    Ok((now, stand))
}

fn flagged(s: &AppState, me: Option<Account>) -> Result<Account, Fail> {
    Ok(shield::gate(s, me, s.shield.groups)?)
}

async fn get_shield(State(s): State<AppState>, Path(group): Path<String>, Me(me): Me) -> Done {
    let me = login(me)?;
    let group = group_arg(&s, &group).await?;
    let (now, stand) = member_of_shield(&s, &me, &group).await?;
    let epochs: Vec<EpochRow> = sqlx::query_as(
        "SELECT epoch, created_by, creator_kid, commit, prev, members_hash, reason, sig, created_at FROM group_epochs WHERE group_name = $1 ORDER BY epoch",
    )
    .bind(&group)
    .fetch_all(&s.db)
    .await?;
    let roster = roster(&s.db, &group).await?;
    let pending = if stand.keeps() { pending_of(&s.db, &group, now.epoch).await? } else { Vec::new() };
    ok(json!({
        "shield_id": now.shield_id,
        "epoch": now.epoch,
        "rotate_since": now.rotate_since,
        "epochs": epochs.into_iter().map(epoch_json).collect::<Vec<_>>(),
        "my_wraps": my_wraps(&s.db, &group, me.id).await?,
        "keepers": keeper_names(&s.db, &group).await?,
        "owners": roster.iter().filter(|m| m.owner).map(|m| m.name.clone()).collect::<Vec<_>>(),
        "keeper": stand.keeps(),
        "members": roster.iter().map(|m| json!({ "name": m.name, "id": m.id, "kid": m.kid.as_ref().map(|k| B64U.encode(k)) })).collect::<Vec<_>>(),
        "pending": pending.into_iter().map(|(name, id, kid)| json!({ "name": name, "id": id, "kid": B64U.encode(kid) })).collect::<Vec<_>>(),
        "awaiting_keys": roster.iter().filter(|m| m.kid.is_none()).map(|m| m.name.clone()).collect::<Vec<_>>(),
    }))
}

async fn get_keys(State(s): State<AppState>, Path(group): Path<String>, Me(me): Me) -> Done {
    let me = login(me)?;
    let group = group_arg(&s, &group).await?;
    if !standing(&s.db, me.id, &group).await?.member {
        return Err(err(StatusCode::FORBIDDEN, NOT_MEMBER));
    }
    ok(Value::Array(shield::keys_of_group(&s.db, &group).await?))
}

async fn flip(State(s): State<AppState>, Path(group): Path<String>, Me(me): Me, body: Result<Json<FlipBody>, JsonRejection>) -> Done {
    let me = flagged(&s, me)?;
    let Json(body) = body?;
    let group = group_arg(&s, &group).await?;
    let sid = flip_core(&s.db, &group, me.id, &body, s.shield.group_max).await?;
    log::info!("{}: made {group} private ({} wraps)", me.name, body.wraps.len());
    groups::tell(&s, &group, "access", json!({ "public": false })).await;
    groups::tell(&s, &group, "shield", json!({ "shield_id": sid, "epoch": 1 })).await;
    groups::tell(&s, &group, "keepers", json!({ "keepers": crate::db_pool::follow_up(|| keeper_names(&s.db, &group)).await? })).await;
    Ok(no_store(StatusCode::CREATED, json!({ "shield_id": sid, "epoch": 1 })))
}

async fn new_epoch(State(s): State<AppState>, Path(group): Path<String>, Me(me): Me, body: Result<Json<EpochBody>, JsonRejection>) -> Done {
    let me = login(me)?;
    let Json(body) = body?;
    let group = group_arg(&s, &group).await?;
    let epoch = epoch_core(&s.db, &group, me.id, &body, s.shield.group_max).await?;
    let _: Result<i64, redis::RedisError> = redis::cmd("DEL").arg(lease_key(&group)).query_async(&mut s.redis.clone()).await;
    log::info!("{}: {group} epoch {} ({})", me.name, epoch.n, epoch.reason);
    groups::tell(&s, &group, "epoch", json!({ "epoch": epoch.n, "by": me.name, "reason": epoch.reason })).await;
    Ok(no_store(StatusCode::CREATED, json!({ "epoch": epoch.n })))
}

fn lease_key(group: &str) -> String {
    format!("shield:rot:{group}")
}

async fn claim(State(s): State<AppState>, Path(group): Path<String>, Me(me): Me) -> Done {
    let me = login(me)?;
    let group = group_arg(&s, &group).await?;
    let (now, _) = member_of_shield(&s, &me, &group).await?;
    if now.rotate_since.is_none() {
        return ok(json!({ "granted": false, "lease_ms": LEASE_MS }));
    }
    let mut r = s.redis.clone();
    let uid = me.id.to_string();
    let set: Option<String> = redis::cmd("SET").arg(lease_key(&group)).arg(&uid).arg("NX").arg("PX").arg(LEASE_MS).query_async(&mut r).await?;
    let granted = set.is_some() || {
        let holder: Option<String> = redis::cmd("GET").arg(lease_key(&group)).query_async(&mut r).await?;
        holder.as_deref() == Some(uid.as_str())
    };
    ok(json!({ "granted": granted, "lease_ms": LEASE_MS }))
}

async fn post_wraps(State(s): State<AppState>, Path(group): Path<String>, Me(me): Me, body: Result<Json<WrapsBody>, JsonRejection>) -> Done {
    let me = login(me)?;
    let Json(body) = body?;
    let group = group_arg(&s, &group).await?;
    let (epoch, who) = wraps_core(&s.db, &group, me.id, &body, s.shield.group_max).await?;
    if !who.is_empty() {
        groups::tell(&s, &group, "wrapped", json!({ "who": who, "epoch": epoch })).await;
    }
    Ok(StatusCode::NO_CONTENT.into_response())
}

#[derive(Deserialize)]
struct NamesBody {
    names: Vec<String>,
}

async fn put_keepers(State(s): State<AppState>, Path(group): Path<String>, Me(me): Me, body: Result<Json<NamesBody>, JsonRejection>) -> Done {
    let me = flagged(&s, me)?;
    let Json(body) = body?;
    let group = group_arg(&s, &group).await?;
    let mut tx = s.db.begin().await?;
    if locked(&mut tx, &group).await?.is_none() {
        return Err(err(StatusCode::NOT_FOUND, NOT_PRIVATE));
    }
    if !standing(&mut *tx, me.id, &group).await?.owner {
        return Err(err(StatusCode::FORBIDDEN, "only an owner picks keepers"));
    }
    let roster = roster(&mut *tx, &group).await?;
    let ids = keeper_ids(&body.names, &roster)?;
    set_keepers(&mut tx, &group, &ids, me.id).await?;
    let keepers = keeper_names(&mut *tx, &group).await?;
    tx.commit().await?;
    groups::tell(&s, &group, "keepers", json!({ "keepers": keepers })).await;
    ok(json!({ "keepers": keepers }))
}

async fn keeper_of(s: &AppState, me: Option<Account>, raw: &str) -> Result<(Account, String), Fail> {
    let me = flagged(s, me)?;
    let group = group_arg(s, raw).await?;
    keeper_gate(&s.db, me.id, &group).await?;
    Ok((me, group))
}

async fn keeper_gate(db: &PgPool, me: Uuid, group: &str) -> Result<(), Fail> {
    if shielded(db, group).await?.is_none() {
        return Err(err(StatusCode::NOT_FOUND, NOT_PRIVATE));
    }
    if !standing(db, me, group).await?.keeps() {
        return Err(err(StatusCode::FORBIDDEN, "only an owner or keeper does that"));
    }
    Ok(())
}

async fn sharer_gate(db: &PgPool, me: Uuid, group: &str) -> Result<(), Fail> {
    if shielded(db, group).await?.is_none() {
        return Err(err(StatusCode::NOT_FOUND, NOT_PRIVATE));
    }
    if !standing(db, me, group).await?.member {
        return Err(err(StatusCode::FORBIDDEN, NOT_MEMBER));
    }
    Ok(())
}

#[derive(Deserialize)]
struct InviteBody {
    max_uses: Option<i32>,
    expires_in_secs: Option<i64>,
    auto_approve: Option<bool>,
}

type InviteRow = (String, Option<i32>, i32, bool, Option<chrono::DateTime<chrono::Utc>>, Option<chrono::DateTime<chrono::Utc>>, chrono::DateTime<chrono::Utc>, Option<String>);

const INVITE_COLUMNS: &str = "i.code, i.max_uses, i.uses, i.auto_approve, i.expires_at, i.revoked_at, i.created_at, u.name
                              FROM group_invites i LEFT JOIN users u ON u.id = i.created_by";

fn invite_json((code, max_uses, uses, auto, expires, revoked, created, by): InviteRow) -> Value {
    json!({
        "url": format!("/join/{code}"),
        "code": code,
        "max_uses": max_uses,
        "uses": uses,
        "auto_approve": auto,
        "expires_at": expires.map(ms),
        "revoked": revoked.is_some(),
        "created_at": ms(created),
        "created_by": by,
    })
}

async fn make_invite(State(s): State<AppState>, Path(group): Path<String>, Me(me): Me, body: Result<Json<InviteBody>, JsonRejection>) -> Done {
    let (me, group) = keeper_of(&s, me, &group).await?;
    let Json(body) = body?;
    if body.max_uses.is_some_and(|n| !(1..=MAX_INVITE_USES).contains(&n)) {
        return Err(err(StatusCode::BAD_REQUEST, format!("1 to {MAX_INVITE_USES} uses")));
    }
    if body.expires_in_secs.is_some_and(|n| !(60..=MAX_INVITE_SECS).contains(&n)) {
        return Err(err(StatusCode::BAD_REQUEST, "an invite lasts 30 days at most"));
    }
    let code = invite_code();
    sqlx::query(
        "INSERT INTO group_invites (code, group_name, created_by, max_uses, auto_approve, expires_at)
         VALUES ($1, $2, $3, $4, $5, CASE WHEN $6::bigint IS NULL THEN NULL ELSE now() + make_interval(secs => $6::bigint) END)",
    )
    .bind(&code)
    .bind(&group)
    .bind(me.id)
    .bind(body.max_uses)
    .bind(body.auto_approve.unwrap_or(true))
    .bind(body.expires_in_secs)
    .execute(&s.db)
    .await?;
    let sql = format!("SELECT {INVITE_COLUMNS} WHERE i.code = $1");
    let row: InviteRow = crate::db_pool::follow_up(|| sqlx::query_as(&sql).bind(&code).fetch_one(&s.db)).await?;
    log::info!("{}: made an invite to {group}", me.name);
    Ok(no_store(StatusCode::CREATED, invite_json(row)))
}

async fn reusable_share(db: &PgPool, group: &str, me: Uuid) -> Result<Option<InviteRow>, sqlx::Error> {
    sqlx::query_as(&format!(
        "SELECT {INVITE_COLUMNS}
         WHERE i.group_name = $1 AND i.created_by = $2 AND NOT i.auto_approve AND i.revoked_at IS NULL
           AND i.expires_at > now() + make_interval(secs => $3::bigint) AND (i.max_uses IS NULL OR i.uses < i.max_uses)
         ORDER BY i.expires_at DESC LIMIT 1"
    ))
    .bind(group)
    .bind(me)
    .bind(SHARE_INVITE_KEEP_SECS)
    .fetch_optional(db)
    .await
}

async fn new_share(db: &PgPool, group: &str, me: Uuid) -> Result<InviteRow, sqlx::Error> {
    let code = invite_code();
    sqlx::query(
        "INSERT INTO group_invites (code, group_name, created_by, max_uses, auto_approve, expires_at)
         VALUES ($1, $2, $3, NULL, false, now() + make_interval(secs => $4::bigint))",
    )
    .bind(&code)
    .bind(group)
    .bind(me)
    .bind(SHARE_INVITE_SECS)
    .execute(db)
    .await?;
    sqlx::query_as(&format!("SELECT {INVITE_COLUMNS} WHERE i.code = $1")).bind(&code).fetch_one(db).await
}

async fn share_invite(State(s): State<AppState>, Path(group): Path<String>, Me(me): Me) -> Done {
    let me = flagged(&s, me)?;
    let group = group_arg(&s, &group).await?;
    sharer_gate(&s.db, me.id, &group).await?;
    if let Some(row) = reusable_share(&s.db, &group, me.id).await? {
        return Ok(no_store(StatusCode::OK, invite_json(row)));
    }
    crate::auth::limit(&s, &format!("rl:invite-share:{}", me.id), HOUR_SECS, INVITES_PER_HOUR, "too many invites").await?;
    let row = new_share(&s.db, &group, me.id).await?;
    log::info!("{}: made a share invite to {group}", me.name);
    Ok(no_store(StatusCode::CREATED, invite_json(row)))
}

async fn list_invites(State(s): State<AppState>, Path(group): Path<String>, Me(me): Me) -> Done {
    let (_, group) = keeper_of(&s, me, &group).await?;
    let rows: Vec<InviteRow> = sqlx::query_as(&format!("SELECT {INVITE_COLUMNS} WHERE i.group_name = $1 ORDER BY i.created_at DESC LIMIT 100")).bind(&group).fetch_all(&s.db).await?;
    ok(Value::Array(rows.into_iter().map(invite_json).collect()))
}

async fn revoke_invite(State(s): State<AppState>, Path((group, code)): Path<(String, String)>, Me(me): Me) -> Done {
    let (me, group) = keeper_of(&s, me, &group).await?;
    let done = sqlx::query("UPDATE group_invites SET revoked_at = COALESCE(revoked_at, now()) WHERE code = $1 AND group_name = $2").bind(crate::askable(&code)).bind(&group).execute(&s.db).await?;
    if done.rows_affected() == 0 {
        return Err(err(StatusCode::NOT_FOUND, NO_INVITE));
    }
    log::info!("{}: revoked an invite to {group}", me.name);
    Ok(StatusCode::NO_CONTENT.into_response())
}

type PreviewRow = (String, Option<String>, Option<i64>, bool, i64);

async fn preview_invite(State(s): State<AppState>, Path(code): Path<String>, Me(me): Me) -> Done {
    flagged(&s, me)?;
    if !valid_code(&code) {
        return Err(err(StatusCode::NOT_FOUND, NO_INVITE));
    }
    let row: Option<PreviewRow> = sqlx::query_as(
        "SELECT g.name, g.title, (EXTRACT(EPOCH FROM g.icon_at))::bigint, i.auto_approve,
                (SELECT count(*) FROM memberships m WHERE m.group_name = g.name)
         FROM group_invites i JOIN groups g ON g.name = i.group_name
         WHERE i.code = $1 AND g.shield_id IS NOT NULL AND i.revoked_at IS NULL AND (i.expires_at IS NULL OR i.expires_at > now())
           AND (i.max_uses IS NULL OR i.uses < i.max_uses)",
    )
    .bind(&code)
    .fetch_optional(&s.db)
    .await?;
    let Some((group, title, icon, auto, members)) = row else { return Err(err(StatusCode::NOT_FOUND, NO_INVITE)) };
    ok(json!({ "group": group, "title": title, "icon": icon, "members": members, "auto_approve": auto }))
}

#[derive(Deserialize, Default)]
struct NoteBody {
    #[serde(default)]
    note: String,
}

async fn redeem(State(s): State<AppState>, Path(code): Path<String>, Me(me): Me, headers: HeaderMap, body: Result<Json<NoteBody>, JsonRejection>) -> Done {
    let me = flagged(&s, me)?;
    let note = body.map(|Json(b)| b.note).unwrap_or_default();
    crate::auth::limit(&s, &format!("rl:invite:{}", me.id), HOUR_SECS, INVITES_PER_HOUR, "too many invites").await?;
    let (group, how) = redeem_core(&s.db, code.trim(), &me, &crate::auth::client_ip(&headers), s.shield.group_max).await?;
    match how {
        Redeemed::Member => ok(json!({ "joined": true, "group": group })),
        Redeemed::Joined(name) => {
            let members = groups::member_count(&s.db, &group).await?;
            groups::tell_also(&s, &group, "joined", json!({ "who": name, "members": members }), std::slice::from_ref(&name)).await;
            joined_with_keys(&s, &group, &name).await;
            log::info!("{name}: joined {group} by invite");
            ok(json!({ "joined": true, "group": group }))
        }
        Redeemed::Pending => {
            if !note.trim().is_empty() {
                let note: String = note.trim().chars().take(MAX_NOTE_CHARS).collect();
                crate::db_pool::follow_up(|| {
                    sqlx::query("UPDATE group_join_requests SET note = $3 WHERE group_name = $1 AND user_id = $2")
                        .bind(&group)
                        .bind(me.id)
                        .bind(&note)
                        .execute(&s.db)
                })
                .await?;
            }
            tell_keepers(&s, &group, "join_request", json!({ "name": me.name }), None).await;
            Ok(no_store(StatusCode::ACCEPTED, json!({ "pending": true, "group": group })))
        }
    }
}

type RequestRow = (String, Option<i64>, chrono::DateTime<chrono::Utc>, Option<String>, Option<Vec<u8>>, String, bool);

async fn asks_of(s: &AppState, me: Option<Account>, raw: &str) -> Result<(Account, String, bool), Fail> {
    let group = group_arg(s, raw).await?;
    if shielded(&s.db, &group).await?.is_some() {
        let (me, group) = keeper_of(s, me, &group).await?;
        return Ok((me, group, true));
    }
    let me = login(me)?;
    crate::group_mod::need(s, me.id, &group, crate::group_mod::BAN).await?;
    Ok((me, group, false))
}

async fn join_requests(State(s): State<AppState>, Path(group): Path<String>, Me(me): Me) -> Done {
    let (_, group, sealed) = asks_of(&s, me, &group).await?;
    let rows: Vec<RequestRow> = sqlx::query_as(
        "SELECT u.name, (EXTRACT(EPOCH FROM u.avatar_at))::bigint, r.requested_at, r.invite_code, k.kid, r.note, r.ip_banned
         FROM group_join_requests r JOIN users u ON u.id = r.user_id LEFT JOIN shield_keys k ON k.user_id = r.user_id
         WHERE r.group_name = $1 AND ($2 OR r.ip_banned) ORDER BY r.requested_at LIMIT 200",
    )
    .bind(&group)
    .bind(sealed)
    .fetch_all(&s.db)
    .await?;
    let names: Vec<String> = rows.iter().map(|r| r.0.clone()).collect();
    let mut asks: Vec<Value> = rows
        .into_iter()
        .map(|(name, avatar, at, invite, kid, note, ip_banned)| {
            json!({ "name": name, "avatar": avatar, "requested_at": ms(at), "invite": invite, "kid": kid.map(|k| B64U.encode(k)), "note": note, "ip_banned": ip_banned })
        })
        .collect();
    crate::ip_bans::flag_alts(&mut asks, &crate::ip_bans::possible_alts(&s.db, &group, &names).await?);
    ok(Value::Array(asks))
}

async fn approve(State(s): State<AppState>, Path((group, name)): Path<(String, String)>, Me(me): Me, body: Result<Json<WrapsBody>, JsonRejection>) -> Done {
    let (me, group, sealed) = asks_of(&s, me, &group).await?;
    let name = name.trim().to_lowercase();
    if !sealed {
        let name = approve_open(&s.db, &group, me.id, &name).await?;
        log::info!("{}: let {name} into {group} past an ip ban", me.name);
        let members = groups::member_count(&s.db, &group).await?;
        groups::tell_also(&s, &group, "joined", json!({ "who": name, "members": members }), std::slice::from_ref(&name)).await;
        tell_keepers(&s, &group, "join_handled", json!({ "name": name, "approved": true }), Some(&name)).await;
        return ok(json!({}));
    }
    let body = body.map(|Json(b)| b).unwrap_or(WrapsBody { wraps: Vec::new() });
    let (name, wrapped) = approve_core(&s.db, &group, me.id, &name, &body, s.shield.group_max).await?;
    log::info!("{}: let {name} into {group}", me.name);
    let members = groups::member_count(&s.db, &group).await?;
    groups::tell_also(&s, &group, "joined", json!({ "who": name, "members": members }), std::slice::from_ref(&name)).await;
    if wrapped > 0 {
        let epoch = crate::db_pool::follow_up(|| shielded(&s.db, &group)).await?.map_or(0, |g| g.epoch);
        groups::tell(&s, &group, "wrapped", json!({ "who": [name.clone()], "epoch": epoch })).await;
    } else {
        joined_with_keys(&s, &group, &name).await;
    }
    tell_keepers(&s, &group, "join_handled", json!({ "name": name, "approved": true }), Some(&name)).await;
    ok(json!({}))
}

async fn deny(State(s): State<AppState>, Path((group, name)): Path<(String, String)>, Me(me): Me) -> Done {
    let (me, group, _) = asks_of(&s, me, &group).await?;
    let name = name.trim().to_lowercase();
    turn_away(&s.db, &group, &name).await?;
    log::info!("{}: turned {name} away from {group}", me.name);
    tell_keepers(&s, &group, "join_handled", json!({ "name": name, "approved": false }), Some(&name)).await;
    Ok(StatusCode::NO_CONTENT.into_response())
}

async fn withdraw(State(s): State<AppState>, Path(group): Path<String>, Me(me): Me) -> Done {
    let me = flagged(&s, me)?;
    let group = group_arg(&s, &group).await?;
    let done = sqlx::query("DELETE FROM group_join_requests WHERE group_name = $1 AND user_id = $2").bind(&group).bind(me.id).execute(&s.db).await?;
    if done.rows_affected() > 0 {
        tell_of_own_ask(&s, &group, &me, "join_handled", json!({ "name": me.name, "approved": false })).await;
    }
    Ok(StatusCode::NO_CONTENT.into_response())
}

pub(crate) async fn room_view(db: &mut sqlx::PgConnection, group: &str, user: Option<Uuid>, mine: bool, shield: Option<Shielded>) -> Result<(Value, Value), sqlx::Error> {
    let (Some(user), Some(now)) = (user, shield) else { return Ok((Value::Null, Value::Null)) };
    if !mine {
        let asked: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM group_join_requests WHERE group_name = $1 AND user_id = $2)").bind(group).bind(user).fetch_one(&mut *db).await?;
        return Ok((Value::Null, json!({ "pending": asked })));
    }
    let stand = standing(&mut *db, user, group).await?;
    let pending_count = if stand.keeps() {
        let waiting: i64 = sqlx::query_scalar("SELECT count(*) FROM group_join_requests WHERE group_name = $1").bind(group).fetch_one(&mut *db).await?;
        waiting
    } else {
        0
    };
    Ok((
        json!({
            "id": now.shield_id,
            "epoch": now.epoch,
            "rotate_since": now.rotate_since,
            "keeper": stand.keeps(),
            "keepers": keeper_names(&mut *db, group).await?,
            "pending_count": pending_count,
        }),
        Value::Null,
    ))
}

type SealedRow = (i64, String, Option<Uuid>, String, Option<i64>, Value, bool, i64, Option<bool>);

const SEALED_COLUMNS: &str = concat!(
    "l.id, l.channel, l.from_id, COALESCE(u.name, ''), (EXTRACT(EPOCH FROM u.avatar_at))::bigint, l.env, l.embed_hidden,
                              (EXTRACT(EPOCH FROM l.sent_at) * 1000)::bigint, CASE WHEN u.id IS NOT NULL THEN ",
    crate::about_blocks::has_page_sql!("u"),
    " END FROM sealed_lines l LEFT JOIN users u ON u.id = l.from_id"
);

async fn sealed_json(db: &PgPool, viewer: Option<Uuid>, rows: Vec<SealedRow>) -> Result<Vec<Value>, sqlx::Error> {
    let ids: Vec<i64> = rows.iter().map(|r| r.0).collect();
    let reacts: Vec<(i64, String, i64, Vec<String>, bool)> = sqlx::query_as(
        "SELECT r.line_id, r.emoji, count(*), array_agg(u.name ORDER BY r.reacted_at), COALESCE(bool_or(r.user_id = $2), false)
         FROM sealed_line_reactions r JOIN users u ON u.id = r.user_id
         WHERE r.line_id = ANY($1) GROUP BY r.line_id, r.emoji ORDER BY min(r.reacted_at)",
    )
    .bind(&ids)
    .bind(viewer)
    .fetch_all(db)
    .await?;
    let mut authors: Vec<Uuid> = rows.iter().filter_map(|r| r.2).collect();
    authors.sort();
    authors.dedup();
    let badges: HashMap<Uuid, Value> = groups::badges_by_id(db, &authors).await?.into_iter().map(|(id, b)| (id, json!([b]))).collect();
    Ok(rows
        .into_iter()
        .map(|(id, channel, from_id, from, avatar, env, hidden, at, has_page)| {
            let reactions: Vec<Value> = reacts
                .iter()
                .filter(|r| r.0 == id)
                .map(|(_, emoji, count, who, me)| {
                    let mut r = json!({ "emoji": emoji, "count": count, "who": who });
                    if *me {
                        r["me"] = json!(true);
                    }
                    r
                })
                .collect();
            json!({
                "id": format!("s{id}"),
                "from": from,
                "from_id": from_id,
                "verified": from_id.is_some(),
                "oauth_verified": false,
                "groups": from_id.and_then(|u| badges.get(&u).cloned()).unwrap_or_else(|| json!([])),
                "avatar": avatar,
                "has_page": has_page,
                "at": at,
                "text": "",
                "sealed": env,
                "reactions": reactions,
                "embed_hidden": hidden,
                "channel": channel,
            })
        })
        .collect())
}

pub(crate) async fn sealed_lines_by_id(db: &PgPool, viewer: Option<Uuid>, server: &str, ids: &[i64]) -> Result<Vec<Value>, sqlx::Error> {
    let rows: Vec<SealedRow> = sqlx::query_as(&format!("SELECT {SEALED_COLUMNS} WHERE l.server = $1 AND l.id = ANY($2) ORDER BY l.id")).bind(server).bind(ids).fetch_all(db).await?;
    sealed_json(db, viewer, rows).await
}

struct ChannelAt {
    server: String,
    channel: String,
    uid: Uuid,
    shield: Shielded,
}

async fn sealed_channel(s: &AppState, me: &Account, group: &str, channel: &str) -> Result<ChannelAt, Fail> {
    let (server, channel) = groups::channel_names(group, channel)?;
    let server = group_arg(s, &server).await?;
    let shield = shielded(&s.db, &server).await?.ok_or_else(|| err(StatusCode::NOT_FOUND, NOT_PRIVATE))?;
    let admin = s.admins.iter().any(|a| a.id == me.id);
    let uid = groups::text_channel_seen(&s.db, &server, &channel, Some(me.id), admin).await?.ok_or_else(|| err(StatusCode::NOT_FOUND, "no such channel"))?;
    Ok(ChannelAt { server, channel, uid, shield })
}

#[derive(Deserialize)]
struct SealedBody {
    sealed: Value,
    #[serde(default)]
    blobs: Vec<String>,
    #[serde(default)]
    mentions: Vec<String>,
    #[serde(default, rename = "as")]
    wrote_as: Option<String>,
}

fn say_refusal(r: crate::chat::Refused) -> Fail {
    let (words, wait) = r.parts();
    match wait {
        Some(wait) => Fail::Api(ApiError::new(StatusCode::TOO_MANY_REQUESTS, words).retry_after(wait.div_ceil(1000) as i64)),
        None if words == "join the group first" => err(StatusCode::FORBIDDEN, words),
        None => err(StatusCode::SERVICE_UNAVAILABLE, words),
    }
}

async fn send_sealed(State(s): State<AppState>, Path((group, channel)): Path<(String, String)>, Me(me): Me, headers: HeaderMap, body: Result<Json<SealedBody>, JsonRejection>) -> Done {
    let who = me.as_ref().map(|m| m.id);
    let ip = crate::auth::client_ip(&headers);
    if let Some(id) = who {
        crate::vpn::gate(&s, Some(id), &ip, crate::chat::VPN_GROUP_ROUTE, Some(&group)).await?;
    }
    let key = send_once::key_of(who, "sealed", send_once::header(&headers)?.as_deref());
    let db = s.db.clone();
    let find = move |made| sent_sealed(db.clone(), who, made);
    let sent = send_once::once(&s.redis, key, find, |saved| post_sealed(s.clone(), group, channel, me, body, saved)).await;
    if let (Ok(_), Some(id)) = (&sent, who) {
        crate::ip_bans::seen(&s.db, &s.redis, id, &ip);
    }
    sent
}

async fn sent_sealed(db: PgPool, me: Option<Uuid>, made: Value) -> Result<Option<Response>, Fail> {
    let rows: Vec<SealedRow> = sqlx::query_as(&format!("SELECT {SEALED_COLUMNS} WHERE l.id = $1 AND l.from_id = $2")).bind(made.as_i64()).bind(me).fetch_all(&db).await?;
    let line = sealed_json(&db, me, rows).await?.pop();
    Ok(line.map(|line| no_store(StatusCode::CREATED, line)))
}

async fn post_sealed(s: AppState, group: String, channel: String, me: Option<Account>, body: Result<Json<SealedBody>, JsonRejection>, saved: Saved) -> Done {
    let me = login(me)?;
    let Json(body) = body?;
    crate::auth::same_writer(&s.db, &me, body.wrote_as.as_deref()).await?;
    let mut at = sealed_channel(&s, &me, &group, &channel).await?;
    let admin = s.admins.iter().any(|a| a.id == me.id);
    crate::chat::may_say(&s.db, &s.redis, &at.server, &at.channel, me.id, admin).await.map_err(say_refusal)?;
    crate::auth::limit(&s, &format!("rl:sealed:{}:{}", me.id, at.server), SEALED_WINDOW_SECS, SEALED_BURST, crate::chat::SLOW_DOWN).await?;
    if at.shield.rotate_since.is_some() {
        return Err(err(StatusCode::CONFLICT, UPDATING));
    }
    let blobs = crate::shield_media::blob_ids(&body.blobs)?;
    if body.mentions.len() > MAX_MENTIONS {
        return Err(err(StatusCode::BAD_REQUEST, "too many mentions"));
    }
    let mut mentions: Vec<String> = body.mentions.iter().map(|m| m.trim().trim_start_matches('@').to_lowercase()).filter(|m| !m.is_empty()).collect();
    mentions.sort();
    mentions.dedup();
    let (kid, ed) = my_key(&s.db, me.id).await?;
    let place = Place { sid: at.shield.shield_id, cid: at.uid, epoch: at.shield.epoch };
    let mid = check_group_env(&body.sealed, &place, &Author { id: me.id, kid: &kid, ed: &ed })?;
    let id;
    (id, at.channel) = insert_sealed(&s.db, &at, me.id, &body.sealed, &mid, &blobs).await?;
    saved.keep(&json!(id)).await;
    let ids = [id];
    let line = crate::db_pool::follow_up(|| sealed_lines_by_id(&s.db, Some(me.id), &at.server, &ids)).await?.into_iter().next().ok_or_else(|| err(StatusCode::NOT_FOUND, "no such line"))?;
    let admins: Vec<Uuid> = s.admins.iter().map(|a| a.id).collect();
    let noted = crate::notify::Line::Sealed { channel: at.uid, id };
    let told = crate::notify::mentioned(&s.db, &s.redis, &noted, me.id, "", &mentions, &admins).await;
    crate::notify::channel_line(&s.db, &s.redis, &noted, me.id, "", &admins, &told).await;
    groups::tell_channel(&s, &at.server, at.uid, "sealed", json!({ "channel": at.channel, "line": line })).await;
    log::info!("{}: sealed line in {}/{} ({} blobs)", me.name, at.server, at.channel, blobs.len());
    Ok(no_store(StatusCode::CREATED, line))
}

async fn insert_sealed(db: &PgPool, at: &ChannelAt, me: Uuid, env: &Value, mid: &[u8; 16], blobs: &[Uuid]) -> Result<(i64, String), Fail> {
    let mut tx = db.begin().await?;
    let made: Result<Option<(i64, String)>, sqlx::Error> = sqlx::query_as(
        "INSERT INTO sealed_lines (server, channel, from_id, epoch, v, env, mid)
         SELECT c.server, c.name, $3, $4, 1, $5, $6 FROM channels c WHERE c.server = $1 AND c.uid = $2 FOR KEY SHARE
         RETURNING id, channel",
    )
    .bind(&at.server)
    .bind(at.uid)
    .bind(me)
    .bind(at.shield.epoch)
    .bind(env)
    .bind(&mid[..])
    .fetch_optional(&mut *tx)
    .await;
    let (id, channel) = match made {
        Ok(Some(made)) => made,
        Ok(None) => return Err(err(StatusCode::NOT_FOUND, crate::rt::NO_SUCH_CHANNEL)),
        Err(sqlx::Error::Database(e)) if e.is_unique_violation() => return Err(err(StatusCode::CONFLICT, "already sent")),
        Err(e) => return Err(e.into()),
    };
    if !blobs.is_empty() {
        let moved = sqlx::query(
            "UPDATE shield_blobs SET line_id = $1, posted_at = now()
             WHERE id = ANY($2) AND created_by = $3 AND place_kind = 'group' AND place_group = $4 AND posted_at IS NULL",
        )
        .bind(id)
        .bind(blobs)
        .bind(me)
        .bind(&at.server)
        .execute(&mut *tx)
        .await?
        .rows_affected();
        if moved != blobs.len() as u64 {
            return Err(err(StatusCode::BAD_REQUEST, "bad media"));
        }
    }
    tx.commit().await?;
    Ok((id, channel))
}

#[derive(Deserialize)]
struct PageQuery {
    before: Option<String>,
    after: Option<String>,
    around: Option<String>,
    limit: Option<i64>,
}

async fn sealed_after(db: &PgPool, at: &ChannelAt, id: i64, limit: i64) -> Result<Vec<SealedRow>, sqlx::Error> {
    sqlx::query_as(&format!("SELECT {SEALED_COLUMNS} WHERE l.server = $1 AND l.channel = $2 AND l.id > $3 ORDER BY l.id LIMIT $4"))
        .bind(&at.server)
        .bind(&at.channel)
        .bind(id)
        .bind(limit)
        .fetch_all(db)
        .await
}

async fn page_sealed(State(s): State<AppState>, Path((group, channel)): Path<(String, String)>, Me(me): Me, q: Result<Query<PageQuery>, QueryRejection>) -> Done {
    let me = login(me)?;
    let Query(q) = q.map_err(|_| err(StatusCode::BAD_REQUEST, "bad query"))?;
    let at = sealed_channel(&s, &me, &group, &channel).await?;
    let limit = q.limit.unwrap_or(PAGE).clamp(1, MAX_PAGE);
    let pick = |raw: &Option<String>| raw.as_deref().map(|r| line_id(r).ok_or_else(|| err(StatusCode::BAD_REQUEST, "bad id"))).transpose();
    let (before, after, around) = (pick(&q.before)?, if q.after.as_deref() == Some("s0") { Some(0) } else { pick(&q.after)? }, pick(&q.around)?);
    if let Some(id) = after {
        let rows = sealed_after(&s.db, &at, id, limit).await?;
        let lines = sealed_json(&s.db, Some(me.id), rows).await?;
        return ok(json!({ "lines": lines, "next": null }));
    }
    let older_sql = format!("SELECT {SEALED_COLUMNS} WHERE l.server = $1 AND l.channel = $2 AND l.id < $3 ORDER BY l.id DESC LIMIT $4");
    let (top, want, newer) = match around {
        Some(mid) => {
            let half = (limit / 2).max(1);
            (mid + 1, half, sealed_after(&s.db, &at, mid, limit - half).await?)
        }
        None => (before.unwrap_or(i64::MAX), limit, Vec::new()),
    };
    let mut rows: Vec<SealedRow> = sqlx::query_as(&older_sql).bind(&at.server).bind(&at.channel).bind(top).bind(want + 1).fetch_all(&s.db).await?;
    let more = rows.len() as i64 > want;
    rows.truncate(want as usize);
    rows.reverse();
    let next = if more { rows.first().map(|r| format!("s{}", r.0)) } else { None };
    rows.extend(newer);
    let lines = sealed_json(&s.db, Some(me.id), rows).await?;
    ok(json!({ "lines": lines, "next": next }))
}

#[derive(Deserialize)]
struct ReactBody {
    emoji: String,
    on: bool,
    #[serde(default, rename = "as")]
    wrote_as: Option<String>,
}

async fn react_sealed(State(s): State<AppState>, Path((group, channel, id)): Path<(String, String, String)>, Me(me): Me, body: Result<Json<ReactBody>, JsonRejection>) -> Done {
    let me = login(me)?;
    let Json(body) = body?;
    crate::auth::same_writer(&s.db, &me, body.wrote_as.as_deref()).await?;
    let mut at = sealed_channel(&s, &me, &group, &channel).await?;
    if !standing(&s.db, me.id, &at.server).await?.member {
        return Err(err(StatusCode::FORBIDDEN, "join the group first"));
    }
    let timed_out: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM timeouts WHERE group_name = $1 AND user_id = $2 AND until > now())").bind(&at.server).bind(me.id).fetch_one(&s.db).await?;
    if timed_out {
        return Err(err(StatusCode::FORBIDDEN, "timed out"));
    }
    crate::auth::limit(&s, &format!("rl:sealedreact:{}", me.id), SEALEDREACT_WINDOW_SECS, SEALEDREACT_MAX, crate::chat::SLOW_DOWN).await?;
    let id = line_id(&id).ok_or_else(|| err(StatusCode::NOT_FOUND, crate::chat::NO_SUCH_LINE))?;
    let emoji = body.emoji.trim().to_owned();
    if !crate::reactions::allowed(&emoji) {
        return Err(err(StatusCode::BAD_REQUEST, "bad emoji"));
    }
    let there: Option<String> = sqlx::query_scalar("SELECT c.name FROM sealed_lines l JOIN channels c ON c.server = l.server AND c.name = l.channel WHERE l.id = $1 AND c.uid = $2").bind(id).bind(at.uid).fetch_optional(&s.db).await?;
    at.channel = there.ok_or_else(|| err(StatusCode::NOT_FOUND, crate::chat::NO_SUCH_LINE))?;
    let changed = if body.on {
        sqlx::query("INSERT INTO sealed_line_reactions (line_id, emoji, user_id) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING").bind(id).bind(&emoji).bind(me.id).execute(&s.db).await?
    } else {
        sqlx::query("DELETE FROM sealed_line_reactions WHERE line_id = $1 AND emoji = $2 AND user_id = $3").bind(id).bind(&emoji).bind(me.id).execute(&s.db).await?
    }
    .rows_affected()
        > 0;
    let ids = [id];
    let line = crate::db_pool::follow_up(|| sealed_lines_by_id(&s.db, Some(me.id), &at.server, &ids)).await?;
    let reactions = line.first().map_or_else(|| json!([]), |l| l["reactions"].clone());
    if changed {
        groups::tell_channel(&s, &at.server, at.uid, "sealed_react", json!({ "channel": at.channel, "id": format!("s{id}"), "emoji": emoji, "who": me.name, "on": body.on })).await;
    }
    ok(json!({ "reactions": reactions }))
}

pub(crate) struct SealedAt {
    pub(crate) server: String,
    pub(crate) channel: String,
    pub(crate) uid: Uuid,
    pub(crate) id: i64,
}

pub(crate) async fn may_touch_sealed(s: &AppState, who: &Account, group: &str, channel: &str, id: i64) -> Result<(SealedAt, Option<Uuid>), ApiError> {
    let (server, channel) = groups::channel_names(group, channel)?;
    let server = crate::group_mod::server(&s.db, &server).await?;
    let admin = s.admins.iter().any(|a| a.id == who.id);
    let no_channel = || ApiError::new(StatusCode::NOT_FOUND, crate::rt::NO_SUCH_CHANNEL);
    let uid = groups::text_channel_seen(&s.db, &server, &channel, Some(who.id), admin).await?.ok_or_else(no_channel)?;
    let (channel, there, author): (String, bool, Option<Uuid>) = sqlx::query_as(
        "SELECT c.name, l.id IS NOT NULL, l.from_id FROM channels c
         LEFT JOIN sealed_lines l ON l.id = $1 AND l.server = c.server AND l.channel = c.name
         WHERE c.uid = $2",
    )
    .bind(id)
    .bind(uid)
    .fetch_optional(&s.db)
    .await?
    .ok_or_else(no_channel)?;
    if !there {
        return Err(ApiError::new(StatusCode::NOT_FOUND, crate::chat::NO_SUCH_LINE));
    }
    Ok((SealedAt { server, channel, uid, id }, author))
}

pub(crate) async fn unsay(s: &AppState, at: &SealedAt) -> Result<(), ApiError> {
    let Some((mut tx, room)) = crate::set_aside::begin_to_delete(&s.db, at.uid).await? else {
        return Err(ApiError::new(StatusCode::NOT_FOUND, crate::rt::NO_SUCH_CHANNEL));
    };
    let channel = room.split_once('/').map_or(at.channel.as_str(), |(_, name)| name);
    let blobs: Option<Vec<Uuid>> = sqlx::query_scalar(
        "WITH gone AS (DELETE FROM sealed_lines WHERE id = $1 AND server = $2 AND channel = $3 RETURNING id),
              blobs AS (DELETE FROM shield_blobs WHERE line_id IN (SELECT id FROM gone) RETURNING id)
         SELECT ARRAY(SELECT id FROM blobs) FROM gone",
    )
    .bind(at.id)
    .bind(&at.server)
    .bind(channel)
    .fetch_optional(&mut *tx)
    .await?;
    let Some(blobs) = blobs else { return Err(ApiError::new(StatusCode::NOT_FOUND, crate::chat::NO_SUCH_LINE)) };
    let sid = format!("s{}", at.id);
    let unpinned = sqlx::query("DELETE FROM channel_pins WHERE server = $1 AND channel = $2 AND message_id = $3").bind(&at.server).bind(channel).bind(&sid).execute(&mut *tx).await?;
    let admins: Vec<Uuid> = s.admins.iter().map(|a| a.id).collect();
    let dropped = crate::notify::drop_sealed_line(&mut tx, &s.redis, &crate::notify::room_of(&at.server, channel), at.id, &admins).await?;
    tx.commit().await?;
    crate::notify::tell_dropped(&s.redis, dropped).await;
    if unpinned.rows_affected() > 0 {
        groups::tell_channel(s, &at.server, at.uid, "unpin", json!({ "channel": channel, "id": sid })).await;
    }
    groups::tell_channel(s, &at.server, at.uid, "sealed_delete", json!({ "channel": channel, "id": sid })).await;
    crate::shield_media::forget(s, &blobs).await;
    Ok(())
}

pub(crate) async fn hide_sealed_embed(s: &AppState, at: &SealedAt) -> Result<(), ApiError> {
    let channel: Option<String> = sqlx::query_scalar("UPDATE sealed_lines SET embed_hidden = true WHERE id = $1 RETURNING channel").bind(at.id).fetch_optional(&s.db).await?;
    let channel = channel.ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, crate::chat::NO_SUCH_LINE))?;
    groups::tell_channel(s, &at.server, at.uid, "sealed_embed", json!({ "channel": channel, "id": format!("s{}", at.id), "hidden": true })).await;
    Ok(())
}

pub(crate) async fn member_sealed(db: &PgPool, viewer: Uuid, server: &str, channels: &[String], user: Uuid) -> Result<Vec<Value>, sqlx::Error> {
    let rows: Vec<SealedRow> = sqlx::query_as(&format!("SELECT {SEALED_COLUMNS} WHERE l.server = $1 AND l.channel = ANY($2) AND l.from_id = $3 ORDER BY l.id DESC LIMIT $4"))
        .bind(server)
        .bind(channels)
        .bind(user)
        .bind(PAGE)
        .fetch_all(db)
        .await?;
    sealed_json(db, Some(viewer), rows).await
}

pub(crate) fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/groups/{group}/shield", get(get_shield).post(flip))
        .route("/api/groups/{group}/shield/keys", get(get_keys))
        .route("/api/groups/{group}/shield/epochs", post(new_epoch))
        .route("/api/groups/{group}/shield/rotation/claim", post(claim))
        .route("/api/groups/{group}/shield/wraps", post(post_wraps))
        .route("/api/groups/{group}/keepers", put(put_keepers))
        .route("/api/groups/{group}/invites", get(list_invites).post(make_invite))
        .route("/api/groups/{group}/invites/share", post(share_invite))
        .route("/api/groups/{group}/invites/{code}", axum::routing::delete(revoke_invite))
        .route("/api/groups/join/{code}", get(preview_invite).post(redeem))
        .route("/api/groups/{group}/join-requests", get(join_requests))
        .route("/api/groups/{group}/join-requests/mine", axum::routing::delete(withdraw))
        .route("/api/groups/{group}/join-requests/{name}/approve", post(approve))
        .route("/api/groups/{group}/join-requests/{name}/deny", post(deny))
        .route("/api/groups/{group}/channels/{channel}/sealed", get(page_sealed).post(send_sealed))
        .route("/api/groups/{group}/channels/{channel}/sealed/{id}/react", put(react_sealed))
}

#[cfg(test)]
mod tests {
    use super::*;
    use ed25519_dalek::{Signer, SigningKey};

    struct Who {
        id: Uuid,
        sk: SigningKey,
        kid: [u8; 16],
    }

    impl Who {
        fn new(seed: u8) -> Self {
            Who { id: Uuid::from_u128(u128::from(seed) << 64 | 0x4000_8000_0000_0000_0000), sk: SigningKey::from_bytes(&[seed; 32]), kid: [seed; 16] }
        }

        fn ed(&self) -> [u8; 32] {
            self.sk.verifying_key().to_bytes()
        }

        fn epoch(&self, sid: Uuid, n: i32, reason: &str, members: &[Uuid]) -> EpochIn {
            let e = Epoch {
                n,
                creator: self.id,
                creator_kid: self.kid,
                commit: [9; 32],
                prev: (n > 1).then_some([8; 40]),
                members_hash: members_hash(members),
                reason: reason.into(),
                sig: [0; 64],
            };
            let sig = self.sk.sign(&epoch_transcript(sid, &e)).to_bytes();
            EpochIn {
                epoch: i64::from(n),
                created_by: self.id.to_string(),
                creator_kid: B64U.encode(self.kid),
                commit: B64U.encode(e.commit),
                prev: e.prev.map(|p| B64U.encode(p)),
                members_hash: B64U.encode(e.members_hash),
                reason: reason.into(),
                sig: B64U.encode(sig),
            }
        }

        fn wrap(&self, sid: Uuid, n: i32, to: Uuid, kid: [u8; 16]) -> WrapIn {
            let w = Wrap { user: to, n, recipient_kid: kid, wrapper: self.id, wrapper_kid: self.kid, epk: [5; 32], w: [6; 40], sig: [0; 64] };
            let sig = self.sk.sign(&wrap_transcript(sid, &w)).to_bytes();
            WrapIn {
                user: to.to_string(),
                epoch: i64::from(n),
                recipient_kid: B64U.encode(kid),
                wrapper: self.id.to_string(),
                wrapper_kid: B64U.encode(self.kid),
                epk: B64U.encode(w.epk),
                w: B64U.encode(w.w),
                sig: B64U.encode(sig),
            }
        }
    }

    fn sid() -> Uuid {
        Uuid::parse_str("44444444-4444-4444-8444-444444444444").unwrap()
    }

    fn member(w: &Who, name: &str, keyed: bool) -> Member {
        Member { id: w.id, name: name.into(), owner: false, kid: keyed.then(|| w.kid.to_vec()) }
    }

    #[test]
    fn the_members_hash_is_over_sorted_ids_whatever_order_they_come_in() {
        let (a, b) = (Who::new(1).id, Who::new(2).id);
        assert_eq!(members_hash(&[a, b]), members_hash(&[b, a, b]));
        let mut want = Sha256::new();
        want.update(a.as_bytes());
        want.update(b.as_bytes());
        assert_eq!(members_hash(&[b, a]), <[u8; 32]>::from(want.finalize()));
    }

    #[test]
    fn a_well_signed_epoch_passes_and_every_bent_field_is_refused() {
        let (alice, bob) = (Who::new(1), Who::new(2));
        let ed = alice.ed();
        let by = Author { id: alice.id, kid: &alice.kid, ed: &ed };
        let members = [alice.id, bob.id];
        let good = alice.epoch(sid(), 1, "create", &members);
        let e = check_epoch(&good, sid(), 1, &by, &members).unwrap();
        assert_eq!((e.n, e.prev, e.reason.as_str()), (1, None, "create"));
        let two = alice.epoch(sid(), 2, "remove", &members);
        assert!(check_epoch(&two, sid(), 2, &by, &members).is_ok());

        assert_eq!(check_epoch(&two, sid(), 3, &by, &members), Err(Refusal::Stale(2)));
        assert_eq!(check_epoch(&good, sid(), 1, &by, &[alice.id]), Err(Refusal::Bad("members hash")));
        assert_eq!(check_epoch(&good, sid(), 1, &by, &[bob.id]), Err(Refusal::Bad("not a member")));
        let other = Uuid::parse_str("44444444-4444-4444-8444-444444444445").unwrap();
        assert_eq!(check_epoch(&good, other, 1, &by, &members), Err(Refusal::Bad("bad signature")));
        let mut forged = good.clone();
        forged.commit = B64U.encode([1u8; 32]);
        assert_eq!(check_epoch(&forged, sid(), 1, &by, &members), Err(Refusal::Bad("bad signature")));
        let mut theirs = bob.epoch(sid(), 1, "create", &members);
        assert_eq!(check_epoch(&theirs, sid(), 1, &by, &members), Err(Refusal::Bad("not from you")));
        theirs.created_by = alice.id.to_string();
        assert_eq!(check_epoch(&theirs, sid(), 1, &by, &members), Err(Refusal::Bad("keys changed")));
        let mut prev_on_one = good.clone();
        prev_on_one.prev = Some(B64U.encode([8u8; 40]));
        assert_eq!(check_epoch(&prev_on_one, sid(), 1, &by, &members), Err(Refusal::Bad("bad epoch")));
        let mut no_prev = two.clone();
        no_prev.prev = None;
        assert_eq!(check_epoch(&no_prev, sid(), 2, &by, &members), Err(Refusal::Bad("bad epoch")));
        let create_again = alice.epoch(sid(), 2, "create", &members);
        assert_eq!(check_epoch(&create_again, sid(), 2, &by, &members), Err(Refusal::Bad("bad epoch")));
        let odd = alice.epoch(sid(), 2, "because", &members);
        assert_eq!(check_epoch(&odd, sid(), 2, &by, &members), Err(Refusal::Bad("bad epoch")));
    }

    #[test]
    fn wraps_must_be_signed_by_the_caller_for_this_epoch_once_each() {
        let (alice, bob, carol) = (Who::new(1), Who::new(2), Who::new(3));
        let ed = alice.ed();
        let by = Author { id: alice.id, kid: &alice.kid, ed: &ed };
        let wraps = vec![alice.wrap(sid(), 1, alice.id, alice.kid), alice.wrap(sid(), 1, bob.id, bob.kid)];
        assert_eq!(check_wraps(&wraps, sid(), 1, &by, 500).unwrap().len(), 2);
        assert_eq!(check_wraps(&wraps, sid(), 1, &by, 1), Err(Refusal::Bad("too many wraps")));
        assert_eq!(check_wraps(&wraps, sid(), 2, &by, 500), Err(Refusal::Stale(2)));
        let twice = vec![alice.wrap(sid(), 1, bob.id, bob.kid), alice.wrap(sid(), 1, bob.id, bob.kid)];
        assert_eq!(check_wraps(&twice, sid(), 1, &by, 500), Err(Refusal::Bad("bad wrap")));
        assert_eq!(check_wraps(&[carol.wrap(sid(), 1, bob.id, bob.kid)], sid(), 1, &by, 500), Err(Refusal::Bad("not from you")));
        let mut low = alice.wrap(sid(), 1, bob.id, bob.kid);
        low.epk = B64U.encode([0u8; 32]);
        assert_eq!(check_wraps(&[low], sid(), 1, &by, 500), Err(Refusal::Bad("bad wrap")));
        let mut moved = alice.wrap(sid(), 1, bob.id, bob.kid);
        moved.user = carol.id.to_string();
        assert_eq!(check_wraps(&[moved], sid(), 1, &by, 500), Err(Refusal::Bad("bad signature")));
    }

    #[test]
    fn a_new_epoch_covers_exactly_the_keyed_members_and_never_a_removed_one() {
        let (alice, bob, carol, dave) = (Who::new(1), Who::new(2), Who::new(3), Who::new(4));
        let ed = alice.ed();
        let by = Author { id: alice.id, kid: &alice.kid, ed: &ed };
        let roster = vec![member(&alice, "alice", true), member(&bob, "bob", true), member(&dave, "dave", false)];
        let wrap = |w: &Who| alice.wrap(sid(), 2, w.id, w.kid);
        let full = check_wraps(&[wrap(&alice), wrap(&bob)], sid(), 2, &by, 500).unwrap();
        assert_eq!(coverage(&full, &roster, true), Ok(()));
        let short = check_wraps(&[wrap(&alice)], sid(), 2, &by, 500).unwrap();
        assert_eq!(coverage(&short, &roster, true), Err(Refusal::Missing { missing: vec!["bob".into()], extra: vec![] }));
        let kicked = check_wraps(&[wrap(&alice), wrap(&bob), wrap(&carol)], sid(), 2, &by, 500).unwrap();
        assert_eq!(coverage(&kicked, &roster, true), Err(Refusal::Missing { missing: vec![], extra: vec![carol.id.to_string()] }));
        let old_kid = check_wraps(&[wrap(&alice), alice.wrap(sid(), 2, bob.id, [7; 16])], sid(), 2, &by, 500).unwrap();
        assert!(matches!(coverage(&old_kid, &roster, true), Err(Refusal::Missing { .. })));
        let keyless = check_wraps(&[alice.wrap(sid(), 2, dave.id, dave.kid)], sid(), 2, &by, 500).unwrap();
        assert!(coverage(&keyless, &roster, false).is_err());
        let handoff = check_wraps(&[wrap(&bob)], sid(), 2, &by, 500).unwrap();
        assert_eq!(coverage(&handoff, &roster, false), Ok(()));
        let hash = members_hash(&keyed(&roster));
        assert_eq!(hash, members_hash(&[bob.id, alice.id]));
    }

    fn vector_message() -> (Value, Uuid, [u8; 16], [u8; 32]) {
        let v: Value = serde_json::from_str(include_str!("../../frontend/tests/shield-vectors.json")).unwrap();
        let g = &v["group"];
        let alice = Uuid::parse_str(v["alice"]["uuid"].as_str().unwrap()).unwrap();
        let kid: [u8; 16] = B64U.decode(v["alice"]["kid_b64u"].as_str().unwrap()).unwrap().try_into().unwrap();
        let ed: [u8; 32] = B64U.decode(v["alice"]["ed25519_pk_b64u"].as_str().unwrap()).unwrap().try_into().unwrap();
        let hex = |s: &str| (0..s.len()).step_by(2).map(|i| u8::from_str_radix(&s[i..i + 2], 16).unwrap()).collect::<Vec<u8>>();
        let m = &g["message"];
        let wire = json!({
            "v": 1,
            "t": "group",
            "sid": g["shield_id"],
            "cid": g["channel_uid"],
            "epoch": 2,
            "from": alice,
            "mid": B64U.encode(hex(m["mid"].as_str().unwrap())),
            "ts": m["ts"],
            "skid": B64U.encode(kid),
            "iv": B64U.encode(hex(m["iv_hex"].as_str().unwrap())),
            "ct": m["ct_b64u"],
            "sig": m["sig_b64u"],
        });
        (wire, alice, kid, ed)
    }

    #[test]
    fn the_vector_group_line_passes_the_server_checks_and_bent_copies_do_not() {
        let (wire, alice, kid, ed) = vector_message();
        let by = Author { id: alice, kid: &kid, ed: &ed };
        let cid = Uuid::parse_str("55555555-5555-4555-8555-555555555555").unwrap();
        let place = Place { sid: sid(), cid, epoch: 2 };
        assert_eq!(check_group_env(&wire, &place, &by).unwrap(), [6u8; 16]);
        assert_eq!(check_group_env(&wire, &Place { epoch: 3, ..place }, &by), Err(Refusal::Stale(3)));
        let place = Place { sid: sid(), cid, epoch: 2 };
        assert_eq!(check_group_env(&wire, &Place { cid: sid(), ..place }, &by), Err(Refusal::Bad("wrong chat")));
        let place = Place { sid: sid(), cid, epoch: 2 };
        let mut ct = wire.clone();
        let mut raw = B64U.decode(ct["ct"].as_str().unwrap()).unwrap();
        raw[0] ^= 1;
        ct["ct"] = json!(B64U.encode(raw));
        assert_eq!(check_group_env(&ct, &place, &by), Err(Refusal::Bad("bad signature")));
        let mut ts = wire.clone();
        ts["ts"] = json!(1);
        assert_eq!(check_group_env(&ts, &place, &by), Err(Refusal::Bad("bad signature")));
        let mut extra = wire.clone();
        extra["text"] = json!("hi");
        assert_eq!(check_group_env(&extra, &place, &by), Err(Refusal::Bad("bad envelope")));
        let other = Who::new(9);
        assert_eq!(check_group_env(&wire, &place, &Author { id: other.id, kid: &kid, ed: &ed }), Err(Refusal::Bad("not from you")));
        assert_eq!(check_group_env(&wire, &place, &Author { id: alice, kid: &[1; 16], ed: &ed }), Err(Refusal::Bad("keys changed")));
        let mut big = wire.clone();
        big["ct"] = json!("A".repeat(MAX_ENV_BYTES));
        assert_eq!(check_group_env(&big, &place, &by), Err(Refusal::TooBig));
    }

    #[test]
    fn sealed_ids_read_only_the_s_form_and_invite_codes_are_22_url_safe_chars() {
        assert_eq!(sealed_id("s42"), Some(42));
        assert_eq!(sealed_id("42"), None);
        assert_eq!(sealed_id("s0"), None);
        assert_eq!(sealed_id("1700000000000-0"), None);
        assert_eq!(line_id("42"), Some(42));
        let code = invite_code();
        assert!(valid_code(&code), "{code}");
        assert!(!valid_code("short") && !valid_code(&"a/".repeat(11)));
    }

    #[test]
    fn with_the_groups_flag_off_every_new_group_route_is_a_404() {
        let c = shield::Config::from_vars(|_| None);
        assert!(!c.groups);
        let me = Account { id: Uuid::nil(), name: "billy".into() };
        assert_eq!(shield::gate_with(&c, Some(me), c.groups).unwrap_err().status(), StatusCode::NOT_FOUND);
        let on = shield::Config::from_vars(|k| (k == "SHIELD_GROUPS").then(|| "1".to_string()));
        assert!(on.groups && on.group_max == 500);
    }

    #[test]
    fn refusals_say_what_the_client_needs() {
        assert_eq!(Refusal::Stale(4).status(), StatusCode::CONFLICT);
        assert_eq!(Refusal::Stale(4).body(), json!({ "error": "stale epoch", "epoch": 4 }));
        let missing = Refusal::Missing { missing: vec!["bob".into()], extra: vec![] };
        assert_eq!(missing.status(), StatusCode::CONFLICT);
        assert_eq!(missing.body()["missing"], json!(["bob"]));
    }

    #[test]
    fn a_plain_member_shares_but_keeps_nothing_and_a_stranger_does_neither() {
        let member = Standing { member: true, owner: false, keeper: false };
        assert!(member.member && !member.keeps());
        let stranger = Standing::default();
        assert!(!stranger.member && !stranger.keeps());
        assert!(Standing { member: true, owner: false, keeper: true }.keeps());
        assert!(Standing { member: true, owner: true, keeper: false }.keeps());
    }

    mod db {
        use super::*;
        use crate::auth::tests::{row, test_db, until_waiting_on};

        struct Room {
            pool: PgPool,
            group: String,
            owner: Who,
            bob: Who,
            carol: Who,
            names: [String; 3],
        }

        async fn key_for(pool: &PgPool, w: &Who) {
            sqlx::query("INSERT INTO shield_keys (user_id, kid, x25519, ed25519, binding_sig, created_ms) VALUES ($1, $2, $3, $4, $5, 0)")
                .bind(w.id)
                .bind(&w.kid[..])
                .bind(&[9u8; 32][..])
                .bind(&w.ed()[..])
                .bind(&[0u8; 64][..])
                .execute(pool)
                .await
                .unwrap();
        }

        async fn room(tag: &str) -> Room {
            let pool = test_db().await;
            let _ = std::env::var("REDIS_URL");
            let run = format!("{}{}", std::process::id(), rand::random::<u16>());
            let names = [format!("sgo{tag}{run}"), format!("sgb{tag}{run}"), format!("sgc{tag}{run}")];
            let mut ids = Vec::new();
            for n in &names {
                ids.push(row(&pool, n, Some("hash")).await);
            }
            let seed = rand::random::<u8>() | 1;
            let mut owner = Who::new(seed);
            let mut bob = Who::new(seed.wrapping_add(2));
            let mut carol = Who::new(seed.wrapping_add(4));
            owner.id = ids[0];
            bob.id = ids[1];
            carol.id = ids[2];
            owner.kid = rand::random();
            bob.kid = rand::random();
            carol.kid = rand::random();
            let group = format!("sg{tag}{run}");
            sqlx::query("INSERT INTO groups (name, badge, color, created_by_id, public) VALUES ($1, 'SG', '#ffffff', $2, false)").bind(&group).bind(owner.id).execute(&pool).await.unwrap();
            for (i, w) in [&owner, &bob].into_iter().enumerate() {
                sqlx::query("INSERT INTO memberships (name, group_name, user_id, owner) VALUES ($1, $2, $3, $4)").bind(&names[i]).bind(&group).bind(w.id).bind(i == 0).execute(&pool).await.unwrap();
                key_for(&pool, w).await;
            }
            key_for(&pool, &carol).await;
            Room { pool, group, owner, bob, carol, names }
        }

        impl Room {
            fn flip_body(&self, sid: Uuid, to: &[&Who]) -> FlipBody {
                FlipBody {
                    shield_id: sid.to_string(),
                    epoch: self.owner.epoch(sid, 1, "create", &[self.owner.id, self.bob.id]),
                    wraps: to.iter().map(|w| self.owner.wrap(sid, 1, w.id, w.kid)).collect(),
                    keepers: vec![],
                }
            }

            fn account(&self, i: usize, w: &Who) -> Account {
                Account { id: w.id, name: self.names[i].clone() }
            }

            async fn drop(self) {
                sqlx::query("DELETE FROM groups WHERE name = $1").bind(&self.group).execute(&self.pool).await.unwrap();
                sqlx::query("DELETE FROM users WHERE id = ANY($1)").bind(vec![self.owner.id, self.bob.id, self.carol.id]).execute(&self.pool).await.unwrap();
            }
        }

        #[tokio::test]
        #[ignore]
        async fn shield_groups_flip_needs_every_wrap_then_a_kick_rotates_and_the_kicked_get_nothing() {
            let r = room("f").await;
            let sid = Uuid::from_u128(rand::random::<u128>() & !(0xf << 76) & !(0x3 << 62) | (0x4 << 76) | (0x2 << 62));
            let short = flip_core(&r.pool, &r.group, r.owner.id, &r.flip_body(sid, &[&r.owner]), 500).await.unwrap_err();
            assert_eq!(short.status(), StatusCode::CONFLICT);
            assert!(matches!(short, Fail::No(Refusal::Missing { ref missing, .. }) if missing == &vec![r.names[1].clone()]));
            assert!(shielded(&r.pool, &r.group).await.unwrap().is_none(), "nothing changed");
            let not_owner = flip_core(&r.pool, &r.group, r.bob.id, &r.flip_body(sid, &[&r.owner, &r.bob]), 500).await.unwrap_err();
            assert_eq!(not_owner.status(), StatusCode::FORBIDDEN);
            let too_small = flip_core(&r.pool, &r.group, r.owner.id, &r.flip_body(sid, &[&r.owner, &r.bob]), 1).await.unwrap_err();
            assert_eq!(too_small.status(), StatusCode::CONFLICT);
            assert_eq!(flip_core(&r.pool, &r.group, r.owner.id, &r.flip_body(sid, &[&r.owner, &r.bob]), 500).await.unwrap(), sid);
            let g = shielded(&r.pool, &r.group).await.unwrap().unwrap();
            assert_eq!((g.shield_id, g.epoch, g.rotate_since), (sid, 1, None));
            assert_eq!(my_wraps(&r.pool, &r.group, r.bob.id).await.unwrap().len(), 1);
            let again = flip_core(&r.pool, &r.group, r.owner.id, &r.flip_body(Uuid::from_u128(rand::random::<u128>() & !(0xf << 76) & !(0x3 << 62) | (0x4 << 76) | (0x2 << 62)), &[&r.owner, &r.bob]), 500).await.unwrap_err();
            assert_eq!(again.status(), StatusCode::CONFLICT);
            assert!(refuse_public(&r.pool, &r.group, true).await.is_err());

            let unasked = EpochBody { epoch: r.bob.epoch(sid, 2, "manual", &[r.owner.id, r.bob.id]), wraps: vec![r.bob.wrap(sid, 2, r.owner.id, r.owner.kid), r.bob.wrap(sid, 2, r.bob.id, r.bob.kid)] };
            assert_eq!(epoch_core(&r.pool, &r.group, r.bob.id, &unasked, 500).await.unwrap_err().status(), StatusCode::FORBIDDEN, "no rotation is owed and bob keeps nothing");

            let (gone, since) = remove(&r.pool, r.bob.id, &r.group).await.unwrap();
            assert!(gone && since.is_some(), "a kick sets rotate_since in the same transaction");
            assert!(shielded(&r.pool, &r.group).await.unwrap().unwrap().rotate_since.is_some());
            assert!(my_wraps(&r.pool, &r.group, r.bob.id).await.unwrap().is_empty(), "the kicked member's wraps went with the membership");
            assert!(!standing(&r.pool, r.bob.id, &r.group).await.unwrap().member, "every members-only route answers 403");

            let with_bob = EpochBody { epoch: r.owner.epoch(sid, 2, "remove", &[r.owner.id, r.bob.id]), wraps: vec![r.owner.wrap(sid, 2, r.owner.id, r.owner.kid), r.owner.wrap(sid, 2, r.bob.id, r.bob.kid)] };
            assert_eq!(epoch_core(&r.pool, &r.group, r.owner.id, &with_bob, 500).await.unwrap_err().status(), StatusCode::CONFLICT);
            let stale = EpochBody { epoch: r.owner.epoch(sid, 3, "remove", &[r.owner.id]), wraps: vec![r.owner.wrap(sid, 3, r.owner.id, r.owner.kid)] };
            assert!(matches!(epoch_core(&r.pool, &r.group, r.owner.id, &stale, 500).await.unwrap_err(), Fail::No(Refusal::Stale(1))));
            let good = EpochBody { epoch: r.owner.epoch(sid, 2, "remove", &[r.owner.id]), wraps: vec![r.owner.wrap(sid, 2, r.owner.id, r.owner.kid)] };
            assert_eq!(epoch_core(&r.pool, &r.group, r.owner.id, &good, 500).await.unwrap().n, 2);
            let g = shielded(&r.pool, &r.group).await.unwrap().unwrap();
            assert_eq!((g.epoch, g.rotate_since), (2, None));
            let (gone, since) = remove(&r.pool, r.bob.id, &r.group).await.unwrap();
            assert!(!gone && since.is_none(), "removing a non-member rotates nothing");
            r.drop().await;
        }

        struct Asked {
            pool: PgPool,
            group: String,
            keeper: Uuid,
            guest: Account,
        }

        async fn asked_past_a_ban(tag: &str) -> Asked {
            let pool = test_db().await;
            let group = format!("apl{tag}{}", std::process::id());
            let name = format!("{group}-g");
            let keeper = row(&pool, &format!("{group}-k"), Some("hash")).await;
            let guest = Account { id: row(&pool, &name, Some("hash")).await, name };
            sqlx::query("INSERT INTO groups (name, badge, color) VALUES ($1, 'APL', '#5865f2')").bind(&group).execute(&pool).await.unwrap();
            assert!(crate::ip_bans::file_appeal(&pool, &group, guest.id).await.unwrap());
            Asked { pool, group, keeper, guest }
        }

        impl Asked {
            fn said(e: Fail) -> (StatusCode, String) {
                match e {
                    Fail::Api(e) => (e.status(), e.message().to_owned()),
                    Fail::No(r) => panic!("{r:?}"),
                }
            }

            async fn approve(&self) -> Result<(), (StatusCode, String)> {
                approve_open(&self.pool, &self.group, self.keeper, &self.guest.name).await.map(|_| ()).map_err(Self::said)
            }

            async fn deny(&self) -> Result<(), (StatusCode, String)> {
                turn_away(&self.pool, &self.group, &self.guest.name).await.map_err(Self::said)
            }

            async fn left(&self) -> (bool, i64, i64) {
                let count = |table: &str| format!("SELECT count(*) FROM {table} WHERE group_name = $1 AND user_id = $2");
                let asks: i64 = sqlx::query_scalar(&count("group_join_requests")).bind(&self.group).bind(self.guest.id).fetch_one(&self.pool).await.unwrap();
                let exempt: i64 = sqlx::query_scalar(&count("group_ip_exempt")).bind(&self.group).bind(self.guest.id).fetch_one(&self.pool).await.unwrap();
                (groups::member(&self.pool, self.guest.id, &self.group).await.unwrap(), asks, exempt)
            }

            async fn drop(self) {
                sqlx::query("DELETE FROM groups WHERE name LIKE $1").bind(format!("{}%", self.group)).execute(&self.pool).await.unwrap();
                sqlx::query("DELETE FROM users WHERE id = ANY($1)").bind(vec![self.keeper, self.guest.id]).execute(&self.pool).await.unwrap();
            }
        }

        #[tokio::test]
        #[ignore]
        async fn denying_a_request_that_is_gone_says_so() {
            let gone = Err((StatusCode::NOT_FOUND, "no such request".to_owned()));
            let a = asked_past_a_ban("n").await;
            assert_eq!(a.deny().await, Ok(()));
            assert_eq!(a.left().await, (false, 0, 0));
            assert_eq!(a.deny().await, gone, "a second refusal has nothing to refuse");
            assert!(crate::ip_bans::file_appeal(&a.pool, &a.group, a.guest.id).await.unwrap());
            assert_eq!(a.approve().await, Ok(()));
            assert_eq!(a.deny().await, gone, "another owner let them in first");
            assert_eq!(a.left().await, (true, 0, 1), "they stay a member");
            a.drop().await;
        }

        #[tokio::test]
        #[ignore]
        async fn approving_an_appeal_during_a_rename_lets_them_in() {
            let a = asked_past_a_ban("r").await;
            let watch = test_db().await;
            let now = format!("{}2", a.guest.name);
            let mut renaming = a.pool.begin().await.unwrap();
            groups::hold_memberships(&mut renaming, a.guest.id).await.unwrap();
            let pid: i32 = sqlx::query_scalar("SELECT pg_backend_pid() FROM users WHERE id = $1 FOR UPDATE").bind(a.guest.id).fetch_one(&mut *renaming).await.unwrap();
            let rename = async {
                until_waiting_on(&watch, pid).await;
                sqlx::query("UPDATE users SET name = $2 WHERE id = $1").bind(a.guest.id).bind(&now).execute(&mut *renaming).await.unwrap();
                renaming.commit().await.unwrap();
            };
            let (approved, ()) = tokio::join!(a.approve(), rename);
            let left = a.left().await;
            let called: Option<String> = sqlx::query_scalar("SELECT name FROM memberships WHERE group_name = $1 AND user_id = $2").bind(&a.group).bind(a.guest.id).fetch_optional(&a.pool).await.unwrap();
            a.drop().await;
            assert_eq!((approved, left, called), (Ok(()), (true, 0, 1), Some(now)));
        }

        #[tokio::test]
        #[ignore]
        async fn an_appeal_from_someone_who_fills_up_meanwhile_is_kept() {
            let a = asked_past_a_ban("f").await;
            let watch = test_db().await;
            let mut filling = a.pool.begin().await.unwrap();
            groups::hold_memberships(&mut filling, a.guest.id).await.unwrap();
            let pid: i32 = sqlx::query_scalar("SELECT pg_backend_pid()").fetch_one(&mut *filling).await.unwrap();
            let fill = async {
                until_waiting_on(&watch, pid).await;
                for sql in [
                    "INSERT INTO groups (name, badge, color) SELECT $1 || '-' || n, 'APL', '#5865f2' FROM generate_series(1, $2) n WHERE $3::uuid IS NOT NULL",
                    "INSERT INTO memberships (name, group_name, user_id) SELECT u.name, $1 || '-' || n, u.id FROM users u, generate_series(1, $2) n WHERE u.id = $3",
                ] {
                    sqlx::query(sql).bind(&a.group).bind(groups::GROUPS_PER_MEMBER).bind(a.guest.id).execute(&mut *filling).await.unwrap();
                }
                filling.commit().await.unwrap();
            };
            let (approved, ()) = tokio::join!(a.approve(), fill);
            let left = a.left().await;
            a.drop().await;
            assert_eq!((approved, left), (Err((StatusCode::CONFLICT, format!("they can be in up to {} groups", groups::GROUPS_PER_MEMBER))), (false, 1, 0)));
        }

        #[tokio::test]
        #[ignore]
        async fn approving_an_appeal_while_the_group_is_deleted_is_a_404() {
            let a = asked_past_a_ban("d").await;
            let watch = test_db().await;
            let mut deleting = a.pool.begin().await.unwrap();
            let pid: i32 = sqlx::query_scalar("SELECT pg_backend_pid() FROM groups WHERE name = $1 FOR UPDATE").bind(&a.group).fetch_one(&mut *deleting).await.unwrap();
            let delete = async {
                until_waiting_on(&watch, pid).await;
                sqlx::query("DELETE FROM groups WHERE name = $1").bind(&a.group).execute(&mut *deleting).await.unwrap();
                deleting.commit().await.unwrap();
            };
            let (approved, ()) = tokio::join!(a.approve(), delete);
            a.drop().await;
            assert_eq!(approved, Err((StatusCode::NOT_FOUND, "no such group".to_owned())));
        }

        #[tokio::test]
        #[ignore]
        async fn getting_in_another_way_clears_the_appeal() {
            let a = asked_past_a_ban("w").await;
            assert!(groups::add_member(&a.pool, a.guest.id, &a.group).await.unwrap().joined);
            let left = a.left().await;
            a.drop().await;
            assert_eq!(left, (true, 0, 0));
        }

        #[tokio::test]
        #[ignore]
        async fn an_appeal_sent_while_they_get_in_is_not_filed() {
            let a = asked_past_a_ban("s").await;
            let watch = test_db().await;
            let mut joining = a.pool.begin().await.unwrap();
            groups::hold_memberships(&mut joining, a.guest.id).await.unwrap();
            let pid: i32 = sqlx::query_scalar("SELECT pg_backend_pid()").fetch_one(&mut *joining).await.unwrap();
            sqlx::query("DELETE FROM group_join_requests WHERE group_name = $1").bind(&a.group).execute(&mut *joining).await.unwrap();
            sqlx::query("INSERT INTO memberships (name, group_name, user_id) VALUES ($1, $2, $3)").bind(&a.guest.name).bind(&a.group).bind(a.guest.id).execute(&mut *joining).await.unwrap();
            let join = async {
                until_waiting_on(&watch, pid).await;
                joining.commit().await.unwrap();
            };
            let (filed, ()) = tokio::join!(crate::ip_bans::file_appeal(&a.pool, &a.group, a.guest.id), join);
            let left = a.left().await;
            a.drop().await;
            assert_eq!((filed.unwrap(), left), (false, (true, 0, 0)));
        }

        struct Sealed {
            s: AppState,
            watch: PgPool,
            group: String,
            keeper: Uuid,
            guest: Account,
            code: String,
        }

        async fn sealed(tag: &str) -> Sealed {
            let watch = test_db().await;
            let s = crate::test_state(test_db().await, crate::shield::Config::from_vars(|k| (k == "SHIELD_GROUPS").then(|| "1".to_owned()))).await;
            let group = format!("seal{tag}{}", std::process::id());
            let (boss, name) = (format!("{group}-k"), format!("{group}-g"));
            let keeper = row(&s.db, &boss, Some("hash")).await;
            let guest = Account { id: row(&s.db, &name, Some("hash")).await, name };
            sqlx::query("INSERT INTO groups (name, badge, color, public, shield_id, shield_epoch) VALUES ($1, 'SEA', '#5865f2', false, $2, 1)").bind(&group).bind(Uuid::from_u128(rand::random())).execute(&s.db).await.unwrap();
            sqlx::query("INSERT INTO memberships (name, group_name, user_id, owner) VALUES ($1, $2, $3, true)").bind(&boss).bind(&group).bind(keeper).execute(&s.db).await.unwrap();
            let code = invite_code();
            sqlx::query("INSERT INTO group_invites (code, group_name, created_by, auto_approve) VALUES ($1, $2, $3, false)").bind(&code).bind(&group).bind(keeper).execute(&s.db).await.unwrap();
            Sealed { s, watch, group, keeper, guest, code }
        }

        impl Sealed {
            async fn ask(&self, way: &str) -> (StatusCode, Value) {
                let (s, me) = (State(self.s.clone()), Me(Some(self.guest.clone())));
                let res = match way {
                    "join" => groups::join(s, Path(self.group.clone()), me, HeaderMap::new()).await.unwrap_or_else(|e| e.into_response()),
                    "invite" => redeem(s, Path(self.code.clone()), me, HeaderMap::new(), Ok(Json(NoteBody { note: "hi".to_owned() }))).await.unwrap_or_else(|e| e.into_response()),
                    _ => match crate::ip_bans::file_appeal(&self.s.db, &self.group, self.guest.id).await {
                        Ok(_) => StatusCode::ACCEPTED.into_response(),
                        Err(e) => e.into_response(),
                    },
                };
                let status = res.status();
                let body = axum::body::to_bytes(res.into_body(), 4096).await.unwrap();
                (status, serde_json::from_slice(&body).unwrap_or(Value::Null))
            }

            async fn ask_while(&self, way: &str, sql: &str) -> (StatusCode, Value) {
                let mut first = self.watch.begin().await.unwrap();
                groups::hold_memberships(&mut first, self.guest.id).await.unwrap();
                let pid: i32 = sqlx::query_scalar("SELECT pg_backend_pid() FROM groups WHERE name = $1 FOR UPDATE").bind(&self.group).fetch_one(&mut *first).await.unwrap();
                sqlx::query(sql).bind(&self.group).bind(self.guest.id).execute(&mut *first).await.unwrap();
                let finish = async {
                    until_waiting_on(&self.watch, pid).await;
                    first.commit().await.unwrap();
                };
                tokio::join!(self.ask(way), finish).0
            }

            async fn left(&self) -> (i64, i32, usize) {
                let asks: i64 = sqlx::query_scalar("SELECT count(*) FROM group_join_requests WHERE group_name = $1").bind(&self.group).fetch_one(&self.watch).await.unwrap();
                let uses: i32 = sqlx::query_scalar("SELECT uses FROM group_invites WHERE code = $1").bind(&self.code).fetch_one(&self.watch).await.unwrap();
                let events: redis::streams::StreamRangeReply = redis::cmd("XRANGE").arg(crate::presence::EVENTS_KEY).arg("-").arg("+").query_async(&mut self.s.redis.clone()).await.unwrap();
                let told = events.ids.iter().filter(|e| {
                    let said = format!("{:?}", e.map);
                    said.contains("join_request") && said.contains(&self.group)
                });
                (asks, uses, told.count())
            }

            async fn drop(self) {
                sqlx::query("DELETE FROM groups WHERE name = $1").bind(&self.group).execute(&self.watch).await.unwrap();
                sqlx::query("DELETE FROM users WHERE id = ANY($1)").bind(vec![self.keeper, self.guest.id]).execute(&self.watch).await.unwrap();
            }
        }

        const GETS_IN: &str = "INSERT INTO memberships (name, group_name, user_id) SELECT name, $1, id FROM users WHERE id = $2";
        const IS_BANNED: &str = "INSERT INTO bans (group_name, user_id) VALUES ($1, $2)";

        #[tokio::test]
        #[ignore]
        async fn an_ask_from_someone_who_just_got_in_is_not_filed() {
            let mut got = Vec::new();
            for way in ["join", "invite"] {
                let a = sealed(&format!("m{way}")).await;
                let said = a.ask_while(way, GETS_IN).await;
                let fits = match way {
                    "join" => (StatusCode::NO_CONTENT, Value::Null),
                    _ => (StatusCode::OK, json!({ "joined": true, "group": a.group })),
                };
                got.push((way, said == fits, said, a.left().await));
                a.drop().await;
            }
            assert!(got.iter().all(|g| g.1 && g.3 == (0, 0, 0)), "{got:#?}");
        }

        #[tokio::test]
        #[ignore]
        async fn an_ask_from_someone_who_was_just_banned_is_not_filed() {
            let mut got = Vec::new();
            for way in ["join", "invite", "appeal"] {
                let a = sealed(&format!("b{way}")).await;
                let said = a.ask_while(way, IS_BANNED).await;
                got.push((way, said, a.left().await));
                a.drop().await;
            }
            assert!(got.iter().all(|g| g.1 == (StatusCode::FORBIDDEN, json!({ "error": "you are banned" })) && g.2 == (0, 0, 0)), "{got:#?}");
        }

        #[tokio::test]
        #[ignore]
        async fn an_ask_nobody_answered_yet_is_filed_and_told() {
            let mut got = Vec::new();
            for way in ["join", "invite"] {
                let a = sealed(&format!("a{way}")).await;
                let said = a.ask(way).await.0;
                got.push((way, said, a.left().await));
                a.drop().await;
            }
            assert_eq!(got, [("join", StatusCode::ACCEPTED, (1, 0, 1)), ("invite", StatusCode::ACCEPTED, (1, 1, 1))]);
        }

        #[tokio::test]
        #[ignore]
        async fn getting_in_during_a_rename_uses_the_new_name() {
            let mut got = Vec::new();
            for way in ["join", "invite"] {
                let a = sealed(&format!("r{way}")).await;
                let now = format!("{}2", a.guest.name);
                match way {
                    "join" => sqlx::query("UPDATE groups SET shield_id = NULL, shield_epoch = NULL, public = true WHERE name = $1").bind(&a.group),
                    _ => sqlx::query("UPDATE group_invites SET auto_approve = true WHERE group_name = $1").bind(&a.group),
                }
                .execute(&a.watch)
                .await
                .unwrap();
                let mut renaming = a.watch.begin().await.unwrap();
                groups::hold_memberships(&mut renaming, a.guest.id).await.unwrap();
                let pid: i32 = sqlx::query_scalar("SELECT pg_backend_pid() FROM users WHERE id = $1 FOR UPDATE").bind(a.guest.id).fetch_one(&mut *renaming).await.unwrap();
                sqlx::query("UPDATE users SET name = $2 WHERE id = $1").bind(a.guest.id).bind(&now).execute(&mut *renaming).await.unwrap();
                let rename = async {
                    until_waiting_on(&a.watch, pid).await;
                    renaming.commit().await.unwrap();
                };
                let (said, ()) = tokio::join!(a.ask(way), rename);
                let called: Option<String> = sqlx::query_scalar("SELECT name FROM memberships WHERE group_name = $1 AND user_id = $2").bind(&a.group).bind(a.guest.id).fetch_optional(&a.watch).await.unwrap();
                let events: redis::streams::StreamRangeReply = redis::cmd("XRANGE").arg(crate::presence::EVENTS_KEY).arg("-").arg("+").query_async(&mut a.s.redis.clone()).await.unwrap();
                let told = events.ids.iter().map(|e| format!("{:?}", e.map)).any(|e| e.contains("joined") && e.contains(&a.group) && e.contains(&now));
                got.push((way, said.0.is_success() && called == Some(now) && told, said, called, told));
                a.drop().await;
            }
            assert!(got.iter().all(|g| g.1), "{got:#?}");
        }

        async fn told(a: &Sealed) -> Vec<(String, Value, Vec<String>)> {
            let events: redis::streams::StreamRangeReply = redis::cmd("XRANGE").arg(crate::presence::EVENTS_KEY).arg("-").arg("+").query_async(&mut a.s.redis.clone()).await.unwrap();
            let own = events.ids.iter().filter(|e| e.get::<String>("name").as_deref() == Some(a.group.as_str()) && e.get::<String>("what").is_some_and(|what| what.starts_with("join_")));
            own.map(|e| {
                assert_eq!(e.get::<String>("type").as_deref(), Some("group_tell"), "only the named hear it");
                let data: Value = serde_json::from_str(&e.get::<String>("data").unwrap()).unwrap();
                (e.get("what").unwrap(), data["approved"].clone(), serde_json::from_str(&e.get::<String>("to").unwrap()).unwrap())
            })
            .collect()
        }

        #[tokio::test]
        #[ignore]
        async fn an_ask_is_told_to_those_who_may_answer_it_and_in_an_encrypted_group_to_who_asked() {
            let mut got = Vec::new();
            for open in [true, false] {
                let a = sealed(if open { "ho" } else { "hs" }).await;
                if open {
                    sqlx::query("UPDATE groups SET shield_id = NULL, shield_epoch = NULL, public = true WHERE name = $1").bind(&a.group).execute(&a.watch).await.unwrap();
                }
                let other = format!("{}2", a.group);
                sqlx::query("INSERT INTO groups (name, badge, color) VALUES ($1, 'SEB', '#5865f2')").bind(&other).execute(&a.watch).await.unwrap();
                let mut ids = Vec::new();
                for (who, perms, home, member) in [
                    ("ban", crate::group_mod::BAN | crate::group_mod::KICK, &a.group, true),
                    ("kick", crate::group_mod::KICK, &a.group, true),
                    ("former", crate::group_mod::BAN, &a.group, false),
                    ("elsewhere", crate::group_mod::BAN, &other, true),
                    ("plain", 0, &a.group, true),
                ] {
                    let name = format!("{}-{who}", a.group);
                    let id = row(&a.watch, &name, Some("hash")).await;
                    ids.push(id);
                    sqlx::query("WITH made AS (INSERT INTO roles (group_name, name, color, perms) VALUES ($1, $2, '#ffffff', $3) RETURNING id) INSERT INTO role_members (user_id, role_id) SELECT $4, id FROM made")
                        .bind(home)
                        .bind(who)
                        .bind(perms)
                        .bind(id)
                        .execute(&a.watch)
                        .await
                        .unwrap();
                    if member {
                        sqlx::query("INSERT INTO memberships (name, group_name, user_id) VALUES ($1, $2, $3)").bind(&name).bind(&a.group).bind(id).execute(&a.watch).await.unwrap();
                    }
                }
                let state = || State(a.s.clone());
                let guest = || Me(Some(a.guest.clone()));
                let owner = || Me(Some(Account { id: a.keeper, name: format!("{}-k", a.group) }));
                let at = || Path((a.group.clone(), a.guest.name.clone()));
                for _ in 0..2 {
                    assert!(request_join(&a.s, &a.guest, &a.group, None, "").await.is_ok_and(|filed| filed));
                    assert!(withdraw(state(), Path(a.group.clone()), guest()).await.is_ok());
                }
                assert!(withdraw(state(), Path(a.group.clone()), guest()).await.is_ok(), "nothing is left to take back");
                assert!(crate::ip_bans::file_appeal(&a.s.db, &a.group, a.guest.id).await.is_ok_and(|filed| filed));
                assert!(deny(state(), at(), owner()).await.is_ok());
                assert!(crate::ip_bans::file_appeal(&a.s.db, &a.group, a.guest.id).await.is_ok_and(|filed| filed));
                assert!(approve(state(), at(), owner(), Ok(Json(WrapsBody { wraps: Vec::new() }))).await.is_ok());
                let short = |to: Vec<String>| to.iter().map(|name| name.rsplit('-').next().unwrap().to_owned()).collect::<Vec<_>>().join(" ");
                got.push(told(&a).await.into_iter().map(|(what, approved, to)| format!("{what} {approved}: {}", short(to))).collect::<Vec<_>>());
                sqlx::query("DELETE FROM groups WHERE name = $1").bind(&other).execute(&a.watch).await.unwrap();
                sqlx::query("DELETE FROM users WHERE id = ANY($1)").bind(ids).execute(&a.watch).await.unwrap();
                a.drop().await;
            }
            let want = |hears: &str, asked: &str| {
                let taken_back = [format!("join_request null: {hears}"), format!("join_handled false: {hears}")];
                [taken_back.clone(), taken_back, [format!("join_handled false: {asked}"), format!("join_handled true: {asked}")]].concat()
            };
            assert_eq!(got, [want("ban k", "ban g k"), want("g k", "g k")]);
        }

        #[tokio::test]
        #[ignore]
        async fn somebody_who_asks_can_be_let_in_by_those_who_may_answer_and_nobody_else() {
            async fn said(answer: Result<Response, ApiError>) -> (StatusCode, String) {
                let res = answer.unwrap_or_else(IntoResponse::into_response);
                let status = res.status();
                (status, String::from_utf8(axum::body::to_bytes(res.into_body(), 4096).await.unwrap().to_vec()).unwrap())
            }

            let mut got = Vec::new();
            for open in [false, true] {
                let mut a = sealed(if open { "ko" } else { "ks" }).await;
                a.s.shield = std::sync::Arc::new(crate::shield::Config::from_vars(|k| ["SHIELD_KEYS", "SHIELD_GROUPS"].contains(&k).then(|| "1".to_owned())));
                if open {
                    sqlx::query("UPDATE groups SET shield_id = NULL, shield_epoch = NULL, public = true WHERE name = $1").bind(&a.group).execute(&a.watch).await.unwrap();
                }
                let other = format!("{}2", a.group);
                sqlx::query("INSERT INTO groups (name, badge, color, public, shield_id, shield_epoch) VALUES ($1, 'SEB', '#5865f2', false, $2, 1)").bind(&other).bind(Uuid::from_u128(rand::random())).execute(&a.watch).await.unwrap();
                let mut people = vec![("owner", Account { id: a.keeper, name: format!("{}-k", a.group) })];
                for (who, home, member, keeps, perms) in [
                    ("keeper", &a.group, true, true, 0),
                    ("ban", &a.group, true, false, crate::group_mod::BAN),
                    ("kick", &a.group, true, false, crate::group_mod::KICK),
                    ("plain", &a.group, true, false, 0),
                    ("former", &a.group, false, true, crate::group_mod::BAN),
                    ("elsewhere", &other, true, true, crate::group_mod::BAN),
                    ("stranger", &a.group, false, false, 0),
                ] {
                    let name = format!("{}-{who}", a.group);
                    let id = row(&a.watch, &name, Some("hash")).await;
                    if member || keeps {
                        sqlx::query("INSERT INTO memberships (name, group_name, user_id) VALUES ($1, $2, $3)").bind(&name).bind(home).bind(id).execute(&a.watch).await.unwrap();
                    }
                    if keeps {
                        sqlx::query("INSERT INTO group_keepers (group_name, user_id, added_by) VALUES ($1, $2, $2)").bind(home).bind(id).execute(&a.watch).await.unwrap();
                    }
                    if perms != 0 {
                        sqlx::query("WITH made AS (INSERT INTO roles (group_name, name, color, perms) VALUES ($1, $2, '#ffffff', $3) RETURNING id) INSERT INTO role_members (user_id, role_id) SELECT $4, id FROM made")
                            .bind(home)
                            .bind(who)
                            .bind(perms)
                            .bind(id)
                            .execute(&a.watch)
                            .await
                            .unwrap();
                    }
                    if keeps && !member {
                        assert!(remove(&a.s.db, id, home).await.unwrap().0);
                    }
                    people.push((who, Account { id, name }));
                }
                let kid: [u8; 16] = rand::random();
                let readers = |step: &'static str| {
                    let (s, people, guest) = (&a.s, &people, &a.guest);
                    async move {
                        let mut read = Vec::new();
                        for (who, me) in people {
                            let me = || Me(Some(me.clone()));
                            let nobody = said(shield::keys_of(State(s.clone()), me(), crate::Name("nobody-of-this-name".to_owned())).await).await;
                            assert_eq!(nobody.0, StatusCode::NOT_FOUND);
                            let no_kid = said(shield::key_history(State(s.clone()), me(), Path(B64U.encode([0u8; 16]))).await).await;
                            assert_eq!(no_kid.0, StatusCode::NOT_FOUND);
                            let keys = said(shield::keys_of(State(s.clone()), me(), crate::Name(guest.name.clone())).await).await;
                            let old = said(shield::key_history(State(s.clone()), me(), Path(B64U.encode(kid))).await).await;
                            assert_eq!(keys.0, old.0, "{step} {who}");
                            if keys.0 == StatusCode::OK {
                                assert!(keys.1.contains(&B64U.encode(kid)), "{step} {who}");
                                read.push(*who);
                            } else {
                                assert_eq!((keys, old), (nobody, no_kid), "{step} {who}: the same answer as for no keys");
                            }
                        }
                        format!("{step}: {}", read.join(" "))
                    }
                };
                let state = || State(a.s.clone());
                let guest = || Me(Some(a.guest.clone()));
                let ask = |group: String| {
                    let (s, me) = (&a.s, &a.guest);
                    async move {
                        let filed = if open { crate::ip_bans::file_appeal(&s.db, &group, me.id).await } else { request_join(s, me, &group, None, "").await };
                        assert!(filed.is_ok_and(|filed| filed));
                    }
                };
                ask(a.group.clone()).await;
                got.push(readers("asks, no keys").await);
                sqlx::query("INSERT INTO shield_keys (user_id, kid, x25519, ed25519, binding_sig, created_ms) VALUES ($1, $2, $3, $4, $5, 0)")
                    .bind(a.guest.id)
                    .bind(&kid[..])
                    .bind(&[9u8; 32][..])
                    .bind(&[8u8; 32][..])
                    .bind(&[0u8; 64][..])
                    .execute(&a.watch)
                    .await
                    .unwrap();
                got.push(readers("asks").await);
                assert!(withdraw(state(), Path(a.group.clone()), guest()).await.is_ok());
                got.push(readers("took it back").await);
                ask(a.group.clone()).await;
                assert!(deny(state(), Path((a.group.clone(), a.guest.name.clone())), Me(Some(people[0].1.clone()))).await.is_ok());
                got.push(readers("denied").await);
                ask(a.group.clone()).await;
                sqlx::query("DELETE FROM group_keepers WHERE group_name = $1").bind(&a.group).execute(&a.watch).await.unwrap();
                got.push(readers("asks, no keepers").await);
                groups::add_member(&a.s.db, a.guest.id, &a.group).await.unwrap();
                got.push(readers("let in").await);
                remove(&a.s.db, a.guest.id, &a.group).await.unwrap();
                got.push(readers("left").await);
                ask(other.clone()).await;
                got.push(readers("asks elsewhere").await);
                sqlx::query("DELETE FROM groups WHERE name = $1").bind(&other).execute(&a.watch).await.unwrap();
                sqlx::query("DELETE FROM users WHERE id = ANY($1)").bind(people[1..].iter().map(|(_, who)| who.id).collect::<Vec<_>>()).execute(&a.watch).await.unwrap();
                a.drop().await;
            }
            let want = |asks: &str, unkept: &str| {
                ["asks, no keys: ", &format!("asks: {asks}"), "took it back: ", "denied: ", &format!("asks, no keepers: {unkept}"), "let in: owner keeper ban kick plain", "left: ", "asks elsewhere: elsewhere"].map(str::to_owned)
            };
            assert_eq!(got, [want("owner keeper", "owner"), want("owner keeper ban", "owner ban")].concat());
        }

        #[tokio::test]
        #[ignore]
        async fn an_encrypted_group_opens_after_the_first_owner_has_left() {
            async fn said(answer: Result<Response, ApiError>) -> (StatusCode, String) {
                let res = answer.unwrap_or_else(IntoResponse::into_response);
                let status = res.status();
                (status, String::from_utf8(axum::body::to_bytes(res.into_body(), 4096).await.unwrap().to_vec()).unwrap())
            }
            async fn keep(db: &PgPool, table: &str, user: Uuid) -> [u8; 16] {
                let kid: [u8; 16] = rand::random();
                sqlx::query(&format!("INSERT INTO {table} (user_id, kid, x25519, ed25519, binding_sig, created_ms) VALUES ($1, $2, $3, $4, $5, 0)"))
                    .bind(user)
                    .bind(&kid[..])
                    .bind(&[9u8; 32][..])
                    .bind(&[8u8; 32][..])
                    .bind(&[0u8; 64][..])
                    .execute(db)
                    .await
                    .unwrap();
                kid
            }
            async fn epoch(db: &PgPool, group: &str, by: Uuid, kid: [u8; 16]) {
                sqlx::query("INSERT INTO group_epochs (group_name, epoch, created_by, creator_kid, commit, members_hash, reason, sig) VALUES ($1, 1, $2, $3, $4, $4, 'create', $5)")
                    .bind(group)
                    .bind(by)
                    .bind(&kid[..])
                    .bind(&[1u8; 32][..])
                    .bind(&[2u8; 64][..])
                    .execute(db)
                    .await
                    .unwrap();
            }
            async fn line(db: &PgPool, group: &str, channel: &str, by: Uuid, kid: [u8; 16]) {
                sqlx::query("INSERT INTO sealed_lines (server, channel, from_id, epoch, v, env, mid) VALUES ($1, $2, $3, 1, 1, $4, $5)")
                    .bind(group)
                    .bind(channel)
                    .bind(by)
                    .bind(json!({ "skid": B64U.encode(kid) }))
                    .bind(&rand::random::<[u8; 16]>()[..])
                    .execute(db)
                    .await
                    .unwrap();
            }

            let mut a = sealed("ol").await;
            a.s.shield = std::sync::Arc::new(crate::shield::Config::from_vars(|k| ["SHIELD_KEYS", "SHIELD_GROUPS"].contains(&k).then(|| "1".to_owned())));
            let db = &a.watch;
            let other = format!("{}2", a.group);
            sqlx::query("INSERT INTO groups (name, badge, color, public, shield_id, shield_epoch) VALUES ($1, 'SEB', '#5865f2', false, $2, 1)").bind(&other).bind(Uuid::from_u128(rand::random())).execute(db).await.unwrap();
            sqlx::query("INSERT INTO channels (server, name, hidden) VALUES ($1, 'talk', false), ($1, 'den', true), ($2, 'talk', false)").bind(&a.group).bind(&other).execute(db).await.unwrap();
            let mut people = std::collections::BTreeMap::from([("owner", Account { id: a.keeper, name: format!("{}-k", a.group) })]);
            for (who, home) in [("ann", &a.group), ("bob", &a.group), ("cat", &a.group), ("former", &a.group), ("lee", &a.group), ("sly", &a.group), ("sue", &a.group), ("elsewhere", &other), ("stranger", &other)] {
                let name = format!("{}-{who}", a.group);
                let id = row(db, &name, Some("hash")).await;
                if who != "stranger" {
                    sqlx::query("INSERT INTO memberships (name, group_name, user_id) VALUES ($1, $2, $3)").bind(&name).bind(home).bind(id).execute(db).await.unwrap();
                }
                people.insert(who, Account { id, name });
            }
            let id = |who: &str| people[who].id;
            let made = keep(db, "shield_key_history", id("ann")).await;
            let unused = keep(db, "shield_key_history", id("ann")).await;
            let now = keep(db, "shield_keys", id("ann")).await;
            let wrote = keep(db, "shield_keys", id("sue")).await;
            let wrote_hidden = keep(db, "shield_keys", id("sly")).await;
            let let_in = keep(db, "shield_keys", id("lee")).await;
            let made_elsewhere = keep(db, "shield_key_history", id("ann")).await;
            let wrote_elsewhere = keep(db, "shield_key_history", id("sue")).await;
            epoch(db, &a.group, id("ann"), made).await;
            epoch(db, &other, id("ann"), made_elsewhere).await;
            line(db, &a.group, "talk", id("sue"), wrote).await;
            line(db, &a.group, "den", id("sly"), wrote_hidden).await;
            line(db, &other, "talk", id("sue"), wrote_elsewhere).await;
            sqlx::query("INSERT INTO group_key_wraps (group_name, epoch, user_id, recipient_kid, wrapper_id, wrapper_kid, epk, wrapped, sig) VALUES ($1, 1, $2, $3, $4, $5, $6, $7, $8)")
                .bind(&a.group)
                .bind(id("bob"))
                .bind(&[3u8; 16][..])
                .bind(id("lee"))
                .bind(&let_in[..])
                .bind(&[4u8; 32][..])
                .bind(&[5u8; 40][..])
                .bind(&[6u8; 64][..])
                .execute(db)
                .await
                .unwrap();

            let kids = [("made", made), ("wrote", wrote), ("wrote hidden", wrote_hidden), ("let in", let_in), ("unused", unused), ("now", now), ("made elsewhere", made_elsewhere), ("wrote elsewhere", wrote_elsewhere)];
            let read = |step: &'static str| {
                let (s, people) = (&a.s, &people);
                async move {
                    let mut lists = vec![format!("{step}:")];
                    let me = |who: &str| Me(Some(people[who].clone()));
                    for (what, kid) in kids {
                        let mut opened = Vec::new();
                        for who in ["owner", "bob", "cat", "former", "elsewhere", "stranger"] {
                            let none = said(shield::key_history(State(s.clone()), me(who), Path(B64U.encode([0u8; 16]))).await).await;
                            assert_eq!(none.0, StatusCode::NOT_FOUND);
                            let got = said(shield::key_history(State(s.clone()), me(who), Path(B64U.encode(kid))).await).await;
                            if got.0 == StatusCode::OK {
                                let body: Value = serde_json::from_str(&got.1).unwrap();
                                assert_eq!(body["kid"], B64U.encode(kid));
                                opened.push(if body.get("name").is_some() || body.get("retired_at").is_some() { format!("{who}+") } else { who.to_owned() });
                            } else {
                                assert_eq!(got, none, "{step} {what} {who}");
                            }
                        }
                        lists.push(format!("{what}: {}", opened.join(" ")));
                    }
                    let mut named = Vec::new();
                    for who in ["owner", "bob", "cat", "former", "elsewhere", "stranger"] {
                        for of in ["ann", "sue", "sly", "lee"] {
                            if said(shield::keys_of(State(s.clone()), me(who), crate::Name(people[of].name.clone())).await).await.0 == StatusCode::OK {
                                named.push(format!("{who}>{of}"));
                            }
                        }
                    }
                    lists.push(format!("by name: {}", named.join(" ")));
                    lists
                }
            };
            for who in ["former", "ann", "sue", "sly", "lee"] {
                assert!(remove(&a.s.db, id(who), &a.group).await.unwrap().0);
            }
            let left = read("left").await;
            sqlx::query("UPDATE users SET name = name || 'x' WHERE id = $1").bind(id("ann")).execute(db).await.unwrap();
            let renamed = read("renamed").await;
            sqlx::query("DELETE FROM users WHERE id = $1").bind(id("ann")).execute(db).await.unwrap();
            let deleted = read("deleted").await;
            sqlx::query("DELETE FROM groups WHERE name = $1").bind(&other).execute(db).await.unwrap();
            sqlx::query("DELETE FROM users WHERE id = ANY($1)").bind(people.values().map(|who| who.id).filter(|id| *id != a.keeper).collect::<Vec<_>>()).execute(db).await.unwrap();
            a.drop().await;

            let want = |step: &str, made: &str, made_elsewhere: &str| {
                [
                    &format!("{step}:"),
                    &format!("made: {made}"),
                    "wrote: owner bob cat",
                    "wrote hidden: owner",
                    "let in: bob",
                    "unused: ",
                    "now: ",
                    &format!("made elsewhere: {made_elsewhere}"),
                    "wrote elsewhere: elsewhere",
                    "by name: ",
                ]
                .map(str::to_owned)
                .to_vec()
            };
            assert_eq!(left, want("left", "owner bob cat", "elsewhere"));
            assert_eq!(renamed, want("renamed", "owner bob cat", "elsewhere"));
            assert_eq!(deleted, want("deleted", "", ""));
        }

        async fn share_core(db: &PgPool, group: &str, me: Uuid) -> Result<InviteRow, Fail> {
            sharer_gate(db, me, group).await?;
            if let Some(row) = reusable_share(db, group, me).await? {
                return Ok(row);
            }
            Ok(new_share(db, group, me).await?)
        }

        #[tokio::test]
        #[ignore]
        async fn shield_groups_a_member_shares_an_invite_but_never_lists_or_revokes() {
            let r = room("s").await;
            assert_eq!(share_core(&r.pool, &r.group, r.bob.id).await.unwrap_err().status(), StatusCode::NOT_FOUND, "no shield, no invites");
            let sid = Uuid::from_u128(rand::random::<u128>() & !(0xf << 76) & !(0x3 << 62) | (0x4 << 76) | (0x2 << 62));
            flip_core(&r.pool, &r.group, r.owner.id, &r.flip_body(sid, &[&r.owner, &r.bob]), 500).await.unwrap();
            let stand = standing(&r.pool, r.bob.id, &r.group).await.unwrap();
            assert!(stand.member && !stand.keeps(), "bob is a plain member");

            let first = share_core(&r.pool, &r.group, r.bob.id).await.unwrap();
            let again = share_core(&r.pool, &r.group, r.bob.id).await.unwrap();
            assert_eq!(first.0, again.0, "the same live invite comes back");
            assert!(!first.3, "a keeper still approves");
            assert!(first.4.is_some_and(|at| at > chrono::Utc::now() + chrono::Duration::days(6)));
            assert_eq!(first.7.as_deref(), Some(r.names[1].as_str()));

            assert_eq!(keeper_gate(&r.pool, r.bob.id, &r.group).await.unwrap_err().status(), StatusCode::FORBIDDEN, "listing and revoking stay keeper-only");
            keeper_gate(&r.pool, r.owner.id, &r.group).await.unwrap();
            assert_eq!(share_core(&r.pool, &r.group, r.carol.id).await.unwrap_err().status(), StatusCode::FORBIDDEN, "a stranger gets no invite");

            let carol = r.account(2, &r.carol);
            assert!(matches!(redeem_core(&r.pool, &first.0, &carol, "?", 500).await.unwrap().1, Redeemed::Pending), "the shared invite works and asks a keeper");

            sqlx::query("UPDATE group_invites SET revoked_at = now() WHERE code = $1").bind(&first.0).execute(&r.pool).await.unwrap();
            let fresh = share_core(&r.pool, &r.group, r.bob.id).await.unwrap();
            assert_ne!(fresh.0, first.0, "a revoked invite is never handed out again");
            r.drop().await;
        }

        #[tokio::test]
        #[ignore]
        async fn shield_groups_invites_hold_their_limits_and_bans() {
            let r = room("i").await;
            let sid = Uuid::from_u128(rand::random::<u128>() & !(0xf << 76) & !(0x3 << 62) | (0x4 << 76) | (0x2 << 62));
            flip_core(&r.pool, &r.group, r.owner.id, &r.flip_body(sid, &[&r.owner, &r.bob]), 500).await.unwrap();
            let make = |max: Option<i32>, auto: bool| {
                let pool = r.pool.clone();
                let group = r.group.clone();
                let by = r.owner.id;
                async move {
                    let code = invite_code();
                    sqlx::query("INSERT INTO group_invites (code, group_name, created_by, max_uses, auto_approve) VALUES ($1, $2, $3, $4, $5)")
                        .bind(&code)
                        .bind(&group)
                        .bind(by)
                        .bind(max)
                        .bind(auto)
                        .execute(&pool)
                        .await
                        .unwrap();
                    code
                }
            };
            let carol = r.account(2, &r.carol);
            let full = make(None, true).await;
            assert_eq!(redeem_core(&r.pool, &full, &carol, "?", 2).await.unwrap_err().status(), StatusCode::CONFLICT, "a full group takes no one by invite");
            assert!(!standing(&r.pool, carol.id, &r.group).await.unwrap().member);
            let spent: i32 = sqlx::query_scalar("SELECT uses FROM group_invites WHERE code = $1").bind(&full).fetch_one(&r.pool).await.unwrap();
            assert_eq!(spent, 0, "a join refused for size spends no use");
            let once = make(Some(1), true).await;
            assert!(matches!(redeem_core(&r.pool, &once, &carol, "?", 500).await.unwrap().1, Redeemed::Joined(_)));
            assert!(matches!(redeem_core(&r.pool, &once, &carol, "?", 500).await.unwrap().1, Redeemed::Member), "a member opening the invite again is told so");
            assert!(standing(&r.pool, carol.id, &r.group).await.unwrap().member);
            assert_eq!(pending_of(&r.pool, &r.group, 1).await.unwrap().iter().map(|p| p.1).collect::<Vec<_>>(), vec![carol.id], "carol waits for a keeper's wrap");
            let (_, since) = remove(&r.pool, carol.id, &r.group).await.unwrap();
            assert!(since.is_some());
            sqlx::query("UPDATE groups SET shield_rotate_since = NULL WHERE name = $1").bind(&r.group).execute(&r.pool).await.unwrap();
            assert_eq!(redeem_core(&r.pool, &once, &carol, "?", 500).await.unwrap_err().status(), StatusCode::GONE, "max_uses 1: the second use is refused");

            let revoked = make(None, true).await;
            sqlx::query("UPDATE group_invites SET revoked_at = now() WHERE code = $1").bind(&revoked).execute(&r.pool).await.unwrap();
            assert_eq!(redeem_core(&r.pool, &revoked, &carol, "?", 500).await.unwrap_err().status(), StatusCode::GONE);

            let asks = make(Some(1), false).await;
            assert!(matches!(redeem_core(&r.pool, &asks, &carol, "?", 500).await.unwrap().1, Redeemed::Pending));
            assert!(matches!(redeem_core(&r.pool, &asks, &carol, "?", 500).await.unwrap().1, Redeemed::Pending), "opening a one-use invite again still shows the request");
            let asked: i32 = sqlx::query_scalar("SELECT uses FROM group_invites WHERE code = $1").bind(&asks).fetch_one(&r.pool).await.unwrap();
            assert_eq!(asked, 1);
            let shut = make(None, false).await;
            sqlx::query("UPDATE group_invites SET revoked_at = now() WHERE code = $1").bind(&shut).execute(&r.pool).await.unwrap();
            assert_eq!(redeem_core(&r.pool, &shut, &carol, "?", 500).await.unwrap_err().status(), StatusCode::GONE, "a revoked invite stays gone even with a request open");
            sqlx::query("UPDATE group_invites SET revoked_at = now() WHERE code = $1").bind(&asks).execute(&r.pool).await.unwrap();
            assert_eq!(redeem_core(&r.pool, &asks, &carol, "?", 500).await.unwrap_err().status(), StatusCode::GONE, "revoking the invite carol used shuts it for her too");
            let late = make(None, false).await;
            sqlx::query("UPDATE group_invites SET expires_at = now() - interval '1 minute' WHERE code = $1").bind(&late).execute(&r.pool).await.unwrap();
            assert_eq!(redeem_core(&r.pool, &late, &carol, "?", 500).await.unwrap_err().status(), StatusCode::GONE, "an expired invite stays gone even with a request open");
            assert!(!standing(&r.pool, carol.id, &r.group).await.unwrap().member, "a non-auto invite makes a join request");
            let none = WrapsBody { wraps: vec![] };
            let refused = approve_core(&r.pool, &r.group, r.owner.id, &r.names[2], &none, 500).await.unwrap_err();
            assert_eq!(refused.status(), StatusCode::CONFLICT, "approving without a wrap for a user with keys is a 409");
            assert_eq!(approve_core(&r.pool, &r.group, r.bob.id, &r.names[2], &none, 500).await.unwrap_err().status(), StatusCode::FORBIDDEN, "bob keeps nothing");
            let wrapped = WrapsBody { wraps: vec![r.owner.wrap(sid, 1, carol.id, r.carol.kid)] };
            assert_eq!(approve_core(&r.pool, &r.group, r.owner.id, &r.names[2], &wrapped, 500).await.unwrap(), (r.names[2].clone(), 1));
            assert_eq!(my_wraps(&r.pool, &r.group, carol.id).await.unwrap().len(), 1);
            assert!(pending_of(&r.pool, &r.group, 1).await.unwrap().is_empty());

            remove(&r.pool, carol.id, &r.group).await.unwrap();
            sqlx::query("INSERT INTO bans (group_name, user_id, by_id, reason) VALUES ($1, $2, $3, '')").bind(&r.group).bind(carol.id).bind(r.owner.id).execute(&r.pool).await.unwrap();
            let open = make(None, true).await;
            assert_eq!(redeem_core(&r.pool, &open, &carol, "?", 500).await.unwrap_err().status(), StatusCode::FORBIDDEN, "a banned user can't come back by invite");
            let uses: i32 = sqlx::query_scalar("SELECT uses FROM group_invites WHERE code = $1").bind(&open).fetch_one(&r.pool).await.unwrap();
            assert_eq!(uses, 0, "a refused join spends no use");
            let ids = [r.owner.id, r.bob.id, carol.id, Uuid::from_u128(rand::random())];
            let batch = groups::badges_by_id(&r.pool, &ids).await.unwrap();
            for id in ids {
                let one = groups::badges_of(&r.pool, id).await.unwrap();
                assert_eq!(json!(batch.get(&id).map(|b| vec![b]).unwrap_or_default()), json!(one), "one query gives each author the same badge");
            }
            r.drop().await;
        }

        fn envelope(sid: Uuid, cid: Uuid, by: &Who) -> Value {
            let (mid, iv, ct) = (rand::random::<[u8; 16]>(), [6u8; 12], vec![7u8; MIN_CT]);
            let mut msg = Vec::new();
            enc(&mut msg, b"nodentity/shield/v1/sig");
            msg.extend_from_slice(&group_header(sid, cid, 1, by.id, &mid, 1, &by.kid, &iv));
            enc(&mut msg, &Sha256::digest(&ct));
            json!({
                "v": 1, "t": "group", "sid": sid.to_string(), "cid": cid.to_string(), "epoch": 1, "from": by.id.to_string(), "mid": B64U.encode(mid), "ts": 1,
                "skid": B64U.encode(by.kid), "iv": B64U.encode(iv), "ct": B64U.encode(&ct), "sig": B64U.encode(by.sk.sign(&msg).to_bytes()),
            })
        }

        #[tokio::test]
        #[ignore]
        async fn a_sealed_line_whose_reading_back_is_cut_is_answered_and_told() {
            use crate::auth::tests::let_go_after_a_cut;
            let r = room("c").await;
            let sid = Uuid::from_u128(rand::random::<u128>() & !(0xf << 76) & !(0x3 << 62) | (0x4 << 76) | (0x2 << 62));
            flip_core(&r.pool, &r.group, r.owner.id, &r.flip_body(sid, &[&r.owner, &r.bob]), 500).await.unwrap();
            let cid: Uuid = sqlx::query_scalar("INSERT INTO channels (server, name) VALUES ($1, 'talk') RETURNING uid").bind(&r.group).fetch_one(&r.pool).await.unwrap();
            let limited = crate::connect_postgres(&std::env::var("TEST_DATABASE_URL").unwrap(), true).await;
            let s = crate::test_state(limited, shield::Config::from_vars(|k| k.starts_with("SHIELD_").then(|| "1".to_owned()))).await;
            let mut held = r.pool.begin().await.unwrap();
            sqlx::query("LOCK TABLE sealed_line_reactions IN ACCESS EXCLUSIVE MODE").execute(&mut *held).await.unwrap();
            let body: SealedBody = serde_json::from_value(json!({ "sealed": envelope(sid, cid, &r.owner) })).unwrap();
            let post = send_sealed(State(s.clone()), Path((r.group.clone(), "talk".into())), Me(Some(r.account(0, &r.owner))), HeaderMap::new(), Ok(Json(body)));
            let (sent, ()) = tokio::join!(post, let_go_after_a_cut(held));
            let kept: i64 = sqlx::query_scalar("SELECT count(*) FROM sealed_lines WHERE server = $1").bind(&r.group).fetch_one(&r.pool).await.unwrap();
            let events: redis::streams::StreamRangeReply = redis::AsyncCommands::xrevrange_count(&mut s.redis.clone(), crate::presence::EVENTS_KEY, "+", "-", 1000).await.unwrap();
            let told = events.ids.iter().filter(|e| e.get::<String>("name").as_ref() == Some(&r.group) && e.get::<String>("what").as_deref() == Some("sealed")).count();
            r.drop().await;
            assert_eq!(kept, 1);
            assert_eq!(sent.map(|r| r.status()).map_err(|e| e.status()), Ok(StatusCode::CREATED));
            assert_eq!(told, 1);
        }

        #[tokio::test]
        #[ignore]
        async fn a_sealed_line_is_stored_in_the_channel_it_was_written_for() {
            use crate::auth::tests::{Change, Gap};
            let r = room("w").await;
            let sid = Uuid::from_u128(rand::random::<u128>() & !(0xf << 76) & !(0x3 << 62) | (0x4 << 76) | (0x2 << 62));
            flip_core(&r.pool, &r.group, r.owner.id, &r.flip_body(sid, &[&r.owner, &r.bob]), 500).await.unwrap();
            let gap = Gap::default();
            let s = crate::test_state(gap.pool().await, shield::Config::from_vars(|k| k.starts_with("SHIELD_").then(|| "1".to_owned()))).await;
            let mut redis = s.redis.clone();
            let mut wrong = Vec::new();
            let sight = 3;
            for (how, mentions) in [("renamed", vec![]), ("taken", vec![]), ("taken", vec![r.names[1].clone()]), ("deleted", vec![])] {
                for query in 1.. {
                    let (old, new) = (format!("o{query}"), format!("n{query}"));
                    let cid: Uuid = sqlx::query_scalar("INSERT INTO channels (server, name) VALUES ($1, $2) RETURNING uid").bind(&r.group).bind(&old).fetch_one(&r.pool).await.unwrap();
                    let _: i64 = redis::cmd("DEL").arg(format!("rl:sealed:{}:{}", r.owner.id, r.group)).arg(format!("rl:mention:{}:{}", r.owner.id, r.bob.id)).query_async(&mut redis).await.unwrap();
                    let since: redis::streams::StreamRangeReply = redis::AsyncCommands::xrevrange_count(&mut redis, crate::presence::EVENTS_KEY, "+", "-", 1).await.unwrap();
                    let since = since.ids.first().map_or_else(|| "0-0".to_owned(), |e| e.id.clone());
                    let before = std::sync::Arc::new(std::sync::Mutex::new((false, 0)));
                    let change: Change = {
                        let (db, group, old, new, before, bob) = (r.pool.clone(), r.group.clone(), old.clone(), new.clone(), before.clone(), r.bob.id);
                        std::sync::Arc::new(move || {
                            let (db, group, old, new, before) = (db.clone(), group.clone(), old.clone(), new.clone(), before.clone());
                            Box::pin(async move {
                                let there: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM sealed_lines WHERE server = $1 AND channel = $2)").bind(&group).bind(&old).fetch_one(&db).await.unwrap();
                                let rows: i64 = sqlx::query_scalar("SELECT count(*) FROM notifications WHERE user_id = $1 AND channel = $2").bind(bob).bind(format!("{group}/{old}")).fetch_one(&db).await.unwrap();
                                *before.lock().unwrap() = (there, rows);
                                if how == "deleted" {
                                    sqlx::query("DELETE FROM channels WHERE server = $1 AND name = $2").bind(&group).bind(&old).execute(&db).await.unwrap();
                                    return;
                                }
                                sqlx::query("UPDATE channels SET name = $3 WHERE server = $1 AND name = $2").bind(&group).bind(&old).bind(&new).execute(&db).await.unwrap();
                                if how == "taken" {
                                    sqlx::query("INSERT INTO channels (server, name) VALUES ($1, $2)").bind(&group).bind(&old).execute(&db).await.unwrap();
                                }
                            })
                        })
                    };
                    gap.before(query, change);
                    let body: SealedBody = serde_json::from_value(json!({ "sealed": envelope(sid, cid, &r.owner), "mentions": mentions })).unwrap();
                    let sent = post_sealed(s.clone(), r.group.clone(), old.clone(), Some(r.account(0, &r.owner)), Ok(Json(body)), Saved::default()).await;
                    let unreached = gap.unreached();
                    let (status, line) = match sent {
                        Ok(answer) => (answer.status(), serde_json::from_slice::<Value>(&axum::body::to_bytes(answer.into_body(), 1 << 20).await.unwrap()).unwrap()),
                        Err(e) => (e.status(), Value::Null),
                    };
                    let (there, rows) = *before.lock().unwrap();
                    let stored: Vec<Uuid> = sqlx::query_scalar("SELECT c.uid FROM sealed_lines l JOIN channels c ON c.server = l.server AND c.name = l.channel WHERE l.server = $1 AND l.channel IN ($2, $3)").bind(&r.group).bind(&old).bind(&new).fetch_all(&r.pool).await.unwrap();
                    let told: Vec<String> = sqlx::query_scalar("SELECT channel FROM notifications WHERE user_id = $1 AND channel IN ($2, $3) ORDER BY id").bind(r.bob.id).bind(format!("{}/{old}", r.group)).bind(format!("{}/{new}", r.group)).fetch_all(&r.pool).await.unwrap();
                    let news: redis::streams::StreamRangeReply = redis::AsyncCommands::xrange(&mut redis, crate::presence::EVENTS_KEY, format!("({since}"), "+").await.unwrap();
                    let news: Vec<Value> = news.ids.iter().filter(|e| e.get::<String>("name").as_ref() == Some(&r.group) && e.get::<String>("what").as_deref() == Some("sealed")).map(|e| serde_json::from_str::<Value>(&e.get::<String>("data").unwrap()).unwrap()["channel"].clone()).collect();
                    let now = if there || unreached { &old } else { &new };
                    let right = if query <= sight && !unreached {
                        status.is_client_error() && stored.is_empty() && told.is_empty() && news.is_empty()
                    } else if how == "deleted" && !unreached {
                        status == StatusCode::NOT_FOUND && stored.is_empty() && told.len() as i64 == rows || there
                    } else {
                        let late = told.iter().filter(|room| **room == format!("{}/{old}", r.group)).count() as i64 > rows && !unreached;
                        status == StatusCode::CREATED && stored == [cid] && news == [json!(now)] && !late && (there || (told.len() == 1 && line["channel"] == json!(now)))
                    };
                    if !status.is_success() && !status.is_client_error() || !right {
                        wrong.push(format!("{how}, {} mentions, before query {query}: {status}, in its own channel {}, stored {}, there {there}, told {told:?} ({rows}), news {news:?}, answer {}", mentions.len(), stored == [cid], stored.len(), line["channel"]));
                    }
                    sqlx::query("DELETE FROM channels WHERE server = $1 AND name IN ($2, $3)").bind(&r.group).bind(&old).bind(&new).execute(&r.pool).await.unwrap();
                    sqlx::query("DELETE FROM notifications WHERE user_id = $1").bind(r.bob.id).execute(&r.pool).await.unwrap();
                    if unreached {
                        assert!(query > sight, "{query}");
                        break;
                    }
                }
            }
            r.drop().await;
            assert!(wrong.is_empty(), "{}", wrong.join("\n"));
        }

        #[tokio::test]
        #[ignore]
        async fn who_hears_of_a_sealed_line_is_looked_up_by_the_channel_it_is_in() {
            use crate::auth::tests::{Change, Gap};
            let r = room("h").await;
            let sid = Uuid::from_u128(rand::random::<u128>() & !(0xf << 76) & !(0x3 << 62) | (0x4 << 76) | (0x2 << 62));
            flip_core(&r.pool, &r.group, r.owner.id, &r.flip_body(sid, &[&r.owner, &r.bob]), 500).await.unwrap();
            sqlx::query("INSERT INTO memberships (name, group_name, user_id) VALUES ($1, $2, $3)").bind(&r.names[2]).bind(&r.group).bind(r.carol.id).execute(&r.pool).await.unwrap();
            let role: Uuid = sqlx::query_scalar("INSERT INTO roles (group_name, name, color) VALUES ($1, 'crew', '#ffffff') RETURNING id").bind(&r.group).fetch_one(&r.pool).await.unwrap();
            sqlx::query("INSERT INTO role_members (user_id, role_id) VALUES ($1, $2)").bind(r.bob.id).bind(role).execute(&r.pool).await.unwrap();
            let gap = Gap::default();
            let s = crate::test_state(gap.pool().await, shield::Config::from_vars(|k| k.starts_with("SHIELD_").then(|| "1".to_owned()))).await;
            let mut redis = s.redis.clone();
            let mut wrong = Vec::new();
            let sight = 3;
            for (how, mentions) in [("taken", vec![r.names[1].clone(), r.names[2].clone()]), ("taken", vec![]), ("renamed", vec![r.names[1].clone(), r.names[2].clone()]), ("renamed", vec![])] {
                let kind = if mentions.is_empty() { "chat" } else { "mention" };
                for query in 1.. {
                    let (old, new) = (format!("o{query}"), format!("n{query}"));
                    let cid: Uuid = sqlx::query_scalar("INSERT INTO channels (server, name) VALUES ($1, $2) RETURNING uid").bind(&r.group).bind(&old).fetch_one(&r.pool).await.unwrap();
                    sqlx::query("INSERT INTO channel_roles (server, channel, role_id) VALUES ($1, $2, $3)").bind(&r.group).bind(&old).bind(role).execute(&r.pool).await.unwrap();
                    let limits = [format!("rl:sealed:{}:{}", r.owner.id, r.group), format!("rl:mention:{}:{}", r.owner.id, r.bob.id), format!("rl:mention:{}:{}", r.owner.id, r.carol.id)];
                    let _: i64 = redis::AsyncCommands::del(&mut redis, &limits).await.unwrap();
                    let since: redis::streams::StreamRangeReply = redis::AsyncCommands::xrevrange_count(&mut redis, crate::presence::EVENTS_KEY, "+", "-", 1).await.unwrap();
                    let since = since.ids.first().map_or_else(|| "0-0".to_owned(), |e| e.id.clone());
                    let change: Change = {
                        let (db, group, old, new) = (r.pool.clone(), r.group.clone(), old.clone(), new.clone());
                        std::sync::Arc::new(move || {
                            let (db, group, old, new) = (db.clone(), group.clone(), old.clone(), new.clone());
                            Box::pin(async move {
                                let mut tx = db.begin().await.unwrap();
                                sqlx::query("UPDATE channels SET name = $3 WHERE server = $1 AND name = $2").bind(&group).bind(&old).bind(&new).execute(&mut *tx).await.unwrap();
                                crate::notify::rename_room(&mut tx, &crate::notify::room_of(&group, &old), &crate::notify::room_of(&group, &new), &[]).await.unwrap();
                                tx.commit().await.unwrap();
                                if how == "taken" {
                                    sqlx::query("INSERT INTO channels (server, name) VALUES ($1, $2)").bind(&group).bind(&old).execute(&db).await.unwrap();
                                }
                            })
                        })
                    };
                    gap.before(query, change);
                    let body: SealedBody = serde_json::from_value(json!({ "sealed": envelope(sid, cid, &r.owner), "mentions": mentions })).unwrap();
                    let sent = post_sealed(s.clone(), r.group.clone(), old.clone(), Some(r.account(0, &r.owner)), Ok(Json(body)), Saved::default()).await;
                    let unreached = gap.unreached();
                    let status = sent.map_or_else(|e| e.status(), |answer| answer.status());
                    let rows: Vec<(String, String, String)> = sqlx::query_as("SELECT u.name, n.kind, n.channel FROM notifications n JOIN users u ON u.id = n.user_id WHERE n.user_id = ANY($1) ORDER BY n.id").bind(vec![r.bob.id, r.carol.id]).fetch_all(&r.pool).await.unwrap();
                    let news: redis::streams::StreamRangeReply = redis::AsyncCommands::xrange(&mut redis, crate::presence::EVENTS_KEY, format!("({since}"), "+").await.unwrap();
                    let told: Vec<String> = news.ids.iter().filter(|e| e.get::<String>("type").as_deref() == Some("notify") && e.get::<String>("actor") == Some(r.owner.id.to_string())).flat_map(|e| serde_json::from_str::<HashMap<String, i64>>(&e.get::<String>("to").unwrap()).unwrap().into_keys()).collect();
                    let refused = query <= sight && !unreached;
                    let now = crate::notify::room_of(&r.group, if unreached { &old } else { &new });
                    let right = if refused { status.is_client_error() && rows.is_empty() && told.is_empty() } else { status == StatusCode::CREATED && rows == [(r.names[1].clone(), kind.to_owned(), now)] && told == [r.names[1].clone()] };
                    if !right {
                        wrong.push(format!("{how}, {} mentions, before query {query}: {status}, rows {rows:?}, told {told:?}", mentions.len()));
                    }
                    sqlx::query("DELETE FROM channels WHERE server = $1 AND name IN ($2, $3)").bind(&r.group).bind(&old).bind(&new).execute(&r.pool).await.unwrap();
                    sqlx::query("DELETE FROM notifications WHERE user_id = ANY($1)").bind(vec![r.bob.id, r.carol.id]).execute(&r.pool).await.unwrap();
                    if unreached {
                        assert!(query > sight, "{query}");
                        break;
                    }
                }
            }
            r.drop().await;
            assert!(wrong.is_empty(), "{}", wrong.join("\n"));
        }

        #[tokio::test]
        #[ignore]
        async fn a_sealed_line_goes_with_its_channel_while_it_is_stored() {
            let r = room("v").await;
            let sid = Uuid::from_u128(rand::random::<u128>() & !(0xf << 76) & !(0x3 << 62) | (0x4 << 76) | (0x2 << 62));
            flip_core(&r.pool, &r.group, r.owner.id, &r.flip_body(sid, &[&r.owner, &r.bob]), 500).await.unwrap();
            let cids: Vec<Uuid> = sqlx::query_scalar("INSERT INTO channels (server, name) VALUES ($1, 'talk'), ($1, 'else') RETURNING uid").bind(&r.group).fetch_all(&r.pool).await.unwrap();
            let own = sqlx::postgres::PgPoolOptions::new().max_connections(4).connect(&std::env::var("TEST_DATABASE_URL").unwrap()).await.unwrap();
            let s = crate::test_state(own.clone(), shield::Config::from_vars(|k| k.starts_with("SHIELD_").then(|| "1".to_owned()))).await;
            let sealed = envelope(sid, cids[0], &r.owner);
            let mid = B64U.decode(sealed["mid"].as_str().unwrap()).unwrap();
            let mut held = r.pool.begin().await.unwrap();
            let pid: i32 = sqlx::query_scalar("SELECT pg_backend_pid()").fetch_one(&mut *held).await.unwrap();
            sqlx::query("INSERT INTO sealed_lines (server, channel, from_id, epoch, v, env, mid) VALUES ($1, 'else', $2, 1, 1, '{}', $3)").bind(&r.group).bind(r.owner.id).bind(&mid).execute(&mut *held).await.unwrap();
            let body: SealedBody = serde_json::from_value(json!({ "sealed": sealed })).unwrap();
            let post = send_sealed(State(s.clone()), Path((r.group.clone(), "talk".into())), Me(Some(r.account(0, &r.owner))), HeaderMap::new(), Ok(Json(body)));
            let change = async {
                crate::auth::tests::until_waiting_on(&own, pid).await;
                let rename = async {
                    sqlx::query("UPDATE channels SET name = 'moved' WHERE uid = $1").bind(cids[0]).execute(&own).await.unwrap();
                    sqlx::query("INSERT INTO channels (server, name) VALUES ($1, 'talk')").bind(&r.group).execute(&own).await.unwrap();
                };
                let let_go = async {
                    tokio::time::sleep(std::time::Duration::from_millis(500)).await;
                    held.rollback().await.unwrap();
                };
                tokio::join!(rename, let_go);
            };
            let (sent, ()) = tokio::join!(post, change);
            let stored: Vec<Uuid> = sqlx::query_scalar("SELECT c.uid FROM sealed_lines l JOIN channels c ON c.server = l.server AND c.name = l.channel WHERE l.server = $1").bind(&r.group).fetch_all(&r.pool).await.unwrap();
            r.drop().await;
            assert_eq!(sent.map(|r| r.status()).map_err(|e| e.status()), Ok(StatusCode::CREATED));
            assert_eq!(stored, [cids[0]]);
        }

        #[tokio::test]
        #[ignore]
        async fn a_reaction_and_a_hidden_preview_go_with_their_sealed_line() {
            use crate::auth::tests::{Change, Gap};
            let r = room("z").await;
            let sid = Uuid::from_u128(rand::random::<u128>() & !(0xf << 76) & !(0x3 << 62) | (0x4 << 76) | (0x2 << 62));
            flip_core(&r.pool, &r.group, r.owner.id, &r.flip_body(sid, &[&r.owner, &r.bob]), 500).await.unwrap();
            let gap = Gap::default();
            let s = crate::test_state(gap.pool().await, shield::Config::from_vars(|k| k.starts_with("SHIELD_").then(|| "1".to_owned()))).await;
            let mut redis = s.redis.clone();
            let mut wrong = Vec::new();
            for (what, sight, how) in [("sealed_react", 3, "renamed"), ("sealed_react", 3, "taken"), ("sealed_embed", 2, "renamed"), ("sealed_embed", 2, "taken"), ("sealed_embed", 2, "line deleted")] {
                for query in 1.. {
                    let (old, new) = (format!("o{query}"), format!("n{query}"));
                    sqlx::query("INSERT INTO channels (server, name) VALUES ($1, $2)").bind(&r.group).bind(&old).execute(&r.pool).await.unwrap();
                    let id: i64 = sqlx::query_scalar("INSERT INTO sealed_lines (server, channel, from_id, epoch, v, env, mid) VALUES ($1, $2, $3, 1, 1, '{}', uuid_send(gen_random_uuid())) RETURNING id").bind(&r.group).bind(&old).bind(r.owner.id).fetch_one(&r.pool).await.unwrap();
                    let _: i64 = redis::cmd("DEL").arg(format!("rl:sealedreact:{}", r.owner.id)).query_async(&mut redis).await.unwrap();
                    let change: Change = {
                        let (db, group, old, new) = (r.pool.clone(), r.group.clone(), old.clone(), new.clone());
                        std::sync::Arc::new(move || {
                            let (db, group, old, new) = (db.clone(), group.clone(), old.clone(), new.clone());
                            Box::pin(async move {
                                if how == "line deleted" {
                                    sqlx::query("DELETE FROM sealed_lines WHERE id = $1").bind(id).execute(&db).await.unwrap();
                                    return;
                                }
                                sqlx::query("UPDATE channels SET name = $3 WHERE server = $1 AND name = $2").bind(&group).bind(&old).bind(&new).execute(&db).await.unwrap();
                                if how == "taken" {
                                    sqlx::query("INSERT INTO channels (server, name) VALUES ($1, $2)").bind(&group).bind(&old).execute(&db).await.unwrap();
                                }
                            })
                        })
                    };
                    gap.before(query, change);
                    let me = r.account(0, &r.owner);
                    let status = if what == "sealed_react" {
                        let body: ReactBody = serde_json::from_value(json!({ "emoji": "🔥", "on": true })).unwrap();
                        react_sealed(State(s.clone()), Path((r.group.clone(), old.clone(), format!("s{id}"))), Me(Some(me)), Ok(Json(body))).await.map_or_else(|e| e.status(), |a| a.status())
                    } else {
                        let hidden = async {
                            let (at, _) = may_touch_sealed(&s, &me, &r.group, &old, id).await?;
                            hide_sealed_embed(&s, &at).await
                        };
                        hidden.await.map_or_else(|e| e.status(), |()| StatusCode::NO_CONTENT)
                    };
                    let unreached = gap.unreached();
                    let kept: Option<bool> = sqlx::query_scalar("SELECT embed_hidden OR EXISTS (SELECT 1 FROM sealed_line_reactions WHERE line_id = l.id) FROM sealed_lines l WHERE id = $1").bind(id).fetch_optional(&r.pool).await.unwrap();
                    let news: redis::streams::StreamRangeReply = redis::AsyncCommands::xrevrange_count(&mut redis, crate::presence::EVENTS_KEY, "+", "-", 1000).await.unwrap();
                    let news = news.ids.iter().filter(|e| e.get::<String>("what").as_deref() == Some(what) && serde_json::from_str::<Value>(&e.get::<String>("data").unwrap()).unwrap()["id"] == json!(format!("s{id}"))).count();
                    let done = status.is_success();
                    let expected = if how == "line deleted" && !unreached { !done || kept.is_none() } else { done == (query > sight || unreached) && kept == Some(done) };
                    if !expected || status.is_server_error() || news != usize::from(done) {
                        wrong.push(format!("{what}, {how}, before query {query}: {status}, kept {kept:?}, told {news}"));
                    }
                    sqlx::query("DELETE FROM channels WHERE server = $1 AND name IN ($2, $3)").bind(&r.group).bind(&old).bind(&new).execute(&r.pool).await.unwrap();
                    if unreached {
                        assert!(query > sight, "{query}");
                        break;
                    }
                }
            }
            r.drop().await;
            assert!(wrong.is_empty(), "{}", wrong.join("\n"));
        }

        #[tokio::test]
        #[ignore]
        async fn line_rows_go_with_a_sealed_line() {
            let r = room("n").await;
            let sid = Uuid::from_u128(rand::random::<u128>() & !(0xf << 76) & !(0x3 << 62) | (0x4 << 76) | (0x2 << 62));
            flip_core(&r.pool, &r.group, r.owner.id, &r.flip_body(sid, &[&r.owner, &r.bob]), 500).await.unwrap();
            let cid: Uuid = sqlx::query_scalar("INSERT INTO channels (server, name) VALUES ($1, 'talk') RETURNING uid").bind(&r.group).fetch_one(&r.pool).await.unwrap();
            let s = crate::test_state(r.pool.clone(), shield::Config::from_vars(|k| k.starts_with("SHIELD_").then(|| "1".to_owned()))).await;
            let rows = || sqlx::query_scalar::<_, String>("SELECT kind FROM notifications WHERE user_id = $1 AND channel IS NOT NULL ORDER BY id").bind(r.bob.id).fetch_all(&r.pool);
            let mut seen = Vec::new();
            for mentions in [vec![], vec![r.names[1].clone()]] {
                let body: SealedBody = serde_json::from_value(json!({ "sealed": envelope(sid, cid, &r.owner), "mentions": mentions })).unwrap();
                let sent = send_sealed(State(s.clone()), Path((r.group.clone(), "talk".into())), Me(Some(r.account(0, &r.owner))), HeaderMap::new(), Ok(Json(body))).await;
                assert_eq!(sent.map(|r| r.status()).map_err(|e| e.status()), Ok(StatusCode::CREATED));
                seen.push(rows().await.unwrap());
                let id: i64 = sqlx::query_scalar("SELECT max(id) FROM sealed_lines WHERE server = $1").bind(&r.group).fetch_one(&r.pool).await.unwrap();
                unsay(&s, &SealedAt { server: r.group.clone(), channel: "talk".into(), uid: cid, id }).await.unwrap();
                seen.push(rows().await.unwrap());
            }
            r.drop().await;
            let none = Vec::<String>::new();
            assert_eq!(seen, [vec!["chat".to_owned()], none.clone(), vec!["mention".to_owned()], none]);
        }

        #[tokio::test]
        #[ignore]
        async fn the_files_of_a_sealed_line_are_deleted_with_it() {
            let r = room("f").await;
            let sid = Uuid::from_u128(rand::random::<u128>() & !(0xf << 76) & !(0x3 << 62) | (0x4 << 76) | (0x2 << 62));
            flip_core(&r.pool, &r.group, r.owner.id, &r.flip_body(sid, &[&r.owner, &r.bob]), 500).await.unwrap();
            let cid: Uuid = sqlx::query_scalar("INSERT INTO channels (server, name) VALUES ($1, 'talk') RETURNING uid").bind(&r.group).fetch_one(&r.pool).await.unwrap();
            let mut s = crate::test_state(r.pool.clone(), shield::Config::from_vars(|k| k.starts_with("SHIELD_").then(|| "1".to_owned()))).await;
            let (bucket, store) = crate::s3::tests::Bucket::open().await;
            s.s3 = store;
            let mut ends = Vec::new();
            for down in [false, true] {
                let body: SealedBody = serde_json::from_value(json!({ "sealed": envelope(sid, cid, &r.owner) })).unwrap();
                let sent = send_sealed(State(s.clone()), Path((r.group.clone(), "talk".into())), Me(Some(r.account(0, &r.owner))), HeaderMap::new(), Ok(Json(body))).await;
                assert_eq!(sent.map(|r| r.status()).map_err(|e| e.status()), Ok(StatusCode::CREATED));
                let id: i64 = sqlx::query_scalar("SELECT max(id) FROM sealed_lines WHERE server = $1").bind(&r.group).fetch_one(&r.pool).await.unwrap();
                let mut files = Vec::new();
                for kind in ["image", "video", "poster", "audio", "preview"] {
                    let file: Uuid = sqlx::query_scalar("INSERT INTO shield_blobs (id, kind, bytes, created_by, token_id, place_kind, place_group, line_id, posted_at) VALUES (gen_random_uuid(), $1, 32, $2, 't', 'group', $3, $4, now()) RETURNING id")
                        .bind(kind)
                        .bind(r.owner.id)
                        .bind(&r.group)
                        .bind(id)
                        .fetch_one(&r.pool)
                        .await
                        .unwrap();
                    bucket.put(crate::shield_media::blob_key(file));
                    files.push(file);
                }
                bucket.set_down(down);
                unsay(&s, &SealedAt { server: r.group.clone(), channel: "talk".into(), uid: cid, id }).await.unwrap();
                bucket.set_down(false);
                let rows: i64 = sqlx::query_scalar("SELECT count(*) FROM shield_blobs WHERE id = ANY($1)").bind(&files).fetch_one(&r.pool).await.unwrap();
                let waiting: i64 = sqlx::query_scalar("SELECT count(*) FROM shield_blobs_gone WHERE id = ANY($1)").bind(&files).fetch_one(&r.pool).await.unwrap();
                ends.push((rows, files.iter().filter(|id| bucket.holds(**id)).count(), waiting));
                sqlx::query("DELETE FROM shield_blobs_gone WHERE id = ANY($1)").bind(&files).execute(&r.pool).await.unwrap();
            }
            r.drop().await;
            assert_eq!(ends, [(0, 0, 0), (0, 5, 5)], "gone at once, or waiting for the sweep when storage fails");
        }

        #[tokio::test]
        #[ignore]
        async fn sealed_lines_read_on_from_a_line_as_they_read_back() {
            let r = room("p").await;
            let sid = Uuid::from_u128(rand::random::<u128>() & !(0xf << 76) & !(0x3 << 62) | (0x4 << 76) | (0x2 << 62));
            flip_core(&r.pool, &r.group, r.owner.id, &r.flip_body(sid, &[&r.owner, &r.bob]), 500).await.unwrap();
            let s = crate::test_state(r.pool.clone(), shield::Config::from_vars(|k| k.starts_with("SHIELD_").then(|| "1".to_owned()))).await;
            let mut ids = Vec::new();
            for name in ["talk", "talk", "other", "talk", "talk", "talk"] {
                sqlx::query("INSERT INTO channels (server, name) VALUES ($1, $2) ON CONFLICT DO NOTHING").bind(&r.group).bind(name).execute(&r.pool).await.unwrap();
                let at = sealed_channel(&s, &r.account(0, &r.owner), &r.group, name).await.unwrap_or_else(|e| panic!("refused {}", e.status()));
                let (id, _) = insert_sealed(&r.pool, &at, r.owner.id, &envelope(sid, at.uid, &r.owner), &rand::random(), &[]).await.unwrap_or_else(|e| panic!("not kept {}", e.status()));
                if name == "talk" {
                    ids.push(format!("s{id}"));
                }
            }
            let page = |who: Option<crate::auth::Account>, query: String| {
                let (s, group) = (s.clone(), r.group.clone());
                async move {
                    let query = Query::<PageQuery>::try_from_uri(&format!("/?{query}").parse().unwrap());
                    let answer = page_sealed(State(s), Path((group, "talk".into())), Me(who), query).await.map_err(|e| e.status())?;
                    let body: Value = serde_json::from_slice(&axum::body::to_bytes(answer.into_body(), 1 << 20).await.unwrap()).unwrap();
                    Ok::<_, StatusCode>(body["lines"].as_array().unwrap().iter().map(|line| line["id"].as_str().unwrap().to_owned()).collect::<Vec<_>>())
                }
            };
            let bob = || Some(r.account(1, &r.bob));
            let mut read = Vec::new();
            for query in [format!("after={}&limit=2", ids[0]), format!("after={}&limit=2", ids[2]), format!("after={}&limit=2", ids[4]), "after=s0&limit=3".to_owned(), format!("before={}&limit=2", ids[2])] {
                read.push(page(bob(), query).await);
            }
            let refused = [page(None, format!("after={}", ids[0])).await, page(bob(), "after=x".to_owned()).await];
            r.drop().await;
            let some = |from: usize, to: usize| Ok(ids[from..to].to_vec());
            assert_eq!(read, [some(1, 3), some(3, 5), some(5, 5), some(0, 3), some(0, 2)]);
            assert_eq!(refused, [Err(StatusCode::UNAUTHORIZED), Err(StatusCode::BAD_REQUEST)]);
        }

        #[tokio::test]
        #[ignore]
        async fn send_again_a_sealed_line_in_a_new_envelope_is_one_line() {
            let r = room("k").await;
            let sid = Uuid::from_u128(rand::random::<u128>() & !(0xf << 76) & !(0x3 << 62) | (0x4 << 76) | (0x2 << 62));
            flip_core(&r.pool, &r.group, r.owner.id, &r.flip_body(sid, &[&r.owner, &r.bob]), 500).await.unwrap();
            let cid: Uuid = sqlx::query_scalar("INSERT INTO channels (server, name) VALUES ($1, 'talk') RETURNING uid").bind(&r.group).fetch_one(&r.pool).await.unwrap();
            let s = crate::test_state(r.pool.clone(), shield::Config::from_vars(|k| k.starts_with("SHIELD_").then(|| "1".to_owned()))).await;
            let envelope = |by: &Who| envelope(sid, cid, by);
            let key = Uuid::from_u128(rand::random()).to_string();
            let mut said = Vec::new();
            for (i, by, key) in [(0, &r.owner, Some(&key)), (0, &r.owner, Some(&key)), (1, &r.bob, Some(&key)), (1, &r.bob, None)] {
                let mut headers = HeaderMap::new();
                if let Some(key) = key {
                    headers.insert("idempotency-key", key.parse().unwrap());
                }
                let body: SealedBody = serde_json::from_value(json!({ "sealed": envelope(by) })).unwrap();
                let sent = send_sealed(State(s.clone()), Path((r.group.clone(), "talk".into())), Me(Some(r.account(i, by))), headers, Ok(Json(body))).await;
                let sent = sent.unwrap_or_else(|e| panic!("refused {}", e.status()));
                said.push(serde_json::from_slice::<Value>(&axum::body::to_bytes(sent.into_body(), 1 << 20).await.unwrap()).unwrap());
            }
            let body = |written: usize| serde_json::from_value::<SealedBody>(json!({ "sealed": envelope(&r.bob), "as": r.names[written] })).unwrap();
            let post = |written: usize| send_sealed(State(s.clone()), Path((r.group.clone(), "talk".into())), Me(Some(r.account(1, &r.bob))), HeaderMap::new(), Ok(Json(body(written))));
            let written = [post(0).await.map_err(|e| e.status()).err(), post(1).await.map_err(|e| e.status()).err()];
            let rows: Vec<(Uuid, i64)> = sqlx::query_as("SELECT from_id, count(*) FROM sealed_lines WHERE server = $1 GROUP BY 1").bind(&r.group).fetch_all(&r.pool).await.unwrap();
            let of = |who: Uuid| rows.iter().find(|row| row.0 == who).map_or(0, |row| row.1);
            let (owner, bob) = (of(r.owner.id), of(r.bob.id));
            r.drop().await;
            assert_eq!(owner, 1, "lines after sending again");
            assert_eq!((&said[1]["id"], &said[1]["sealed"], &said[1]["channel"]), (&said[0]["id"], &said[0]["sealed"], &json!("talk")), "the envelope that was kept comes back");
            assert_ne!(said[2]["id"], said[0]["id"], "one key is one person's");
            assert_eq!(written, [Some(StatusCode::CONFLICT), None], "a line carries the account it was written as");
            assert_eq!(bob, 3, "a page with no key sends each line");
        }
    }
}
