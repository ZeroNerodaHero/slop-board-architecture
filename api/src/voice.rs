use std::collections::HashMap;
use std::sync::OnceLock;

use axum::extract::rejection::JsonRejection;
use axum::extract::{Path, State};
use axum::http::{HeaderMap, StatusCode};
use axum::routing::post;
use axum::{Json, Router};
use futures_util::StreamExt;
use rand::rngs::OsRng;
use rand::RngCore;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use uuid::Uuid;

use crate::auth::Me;
use crate::group_mod::{allows, CHANNELS};
use crate::groups::{channel_names, even_if_hung_up, may_see, member, member_sees_sql, name_of, seat_sees, sees_sql, tell};
use crate::{ApiError, ApiResult, AppState};

const GRANT_TTL: u64 = 30;
const CUT_TTL: u64 = 60;
const DEFAULT_LIMIT: usize = 16;
const SWEEP_EVERY: i64 = 15_000;
const STALE_AFTER: i64 = 45_000;
const SERVERS_KEY: &str = "voice::servers";
const OLD_SERVERS_KEY: &str = "voice:servers";
const ORDER_TRIES: usize = 3;
const ORDER_BACKOFF: [u64; 2] = [200, 500];
const DROPS_AT_ONCE: usize = 8;
const SIGHT_WAIT: std::time::Duration = std::time::Duration::from_secs(1);
const SIGHT_WAIT_MOST: std::time::Duration = std::time::Duration::from_secs(60);
const SIGHT_REST: std::time::Duration = std::time::Duration::from_secs(10);
const SIGHT_TURN: std::time::Duration = std::time::Duration::from_secs(45);
const SIGHTS_AT_ONCE: usize = 2;
const UNANSWERED: &str = "voice::unanswered";
const NO_ANSWER: &str = "voice server did not answer";
const DROPS: &str = "voice::drops";
const DROPS_KEEP: isize = 1000;
const DROPS_TTL_SECS: i64 = 3600;
const DROPS_POP_SECS: f64 = 5.0;

const TAKE: &str = r"
local v = redis.call('HGET', KEYS[1], ARGV[1])
if not v then return false end
local ok, t = pcall(cjson.decode, v)
if ok and type(t) == 'table' then
  if ARGV[2] ~= '' and tonumber(t.beat) and tonumber(t.beat) >= tonumber(ARGV[2]) then return false end
  if ARGV[3] ~= '' and tonumber(t.id) then
    local theirs = false
    for id in string.gmatch(ARGV[3], '%d+') do
      if tonumber(id) == tonumber(t.id) then theirs = true end
    end
    if not theirs then return '' end
  end
  if ARGV[5] ~= '' and tonumber(t.session) ~= tonumber(ARGV[5]) then return '' end
end
redis.call('HDEL', KEYS[1], ARGV[1])
if ok and type(t) == 'table' and type(t.channel) == 'string' and redis.call('GET', KEYS[2]) == ARGV[4] .. '/' .. t.channel then
  redis.call('DEL', KEYS[2])
end
return v";

const BEAT: &str = r"
local v = redis.call('HGET', KEYS[1], ARGV[1])
if not v then return 0 end
local ok, t = pcall(cjson.decode, v)
if not ok or type(t) ~= 'table' then return 0 end
if ARGV[3] and ARGV[3] ~= '' and tonumber(t.id) and tonumber(t.id) ~= tonumber(ARGV[3]) then return 0 end
t.beat = tonumber(ARGV[2])
redis.call('HSET', KEYS[1], ARGV[1], cjson.encode(t))
return 1";

const MOVE_SEAT: &str = r"
local v = redis.call('HGET', KEYS[1], ARGV[1])
if not v then return 0 end
local ok, t = pcall(cjson.decode, v)
if not ok or type(t) ~= 'table' then return 0 end
if t.room ~= ARGV[2] and (t.room or t.channel ~= ARGV[3]) then return 0 end
local was = t.channel
t.room = ARGV[2]
t.channel = ARGV[4]
redis.call('HSET', KEYS[1], ARGV[1], cjson.encode(t))
if type(was) == 'string' and redis.call('GET', KEYS[2]) == ARGV[5] .. '/' .. was then
  redis.call('SET', KEYS[2], ARGV[5] .. '/' .. ARGV[4])
end
return 1";

const FORGET_IF_EMPTY: &str = r"
if redis.call('HLEN', KEYS[1]) ~= 0 then return 0 end
local gone = 0
for i = 2, #KEYS do
  if redis.call('TYPE', KEYS[i]).ok == 'set' then gone = gone + redis.call('SREM', KEYS[i], ARGV[1]) end
end
return gone";

const ANSWERED: &str = r"
if redis.call('HGET', KEYS[1], ARGV[1]) ~= ARGV[2] then return 0 end
return redis.call('HDEL', KEYS[1], ARGV[1])";

static UNMARKED: std::sync::Mutex<std::collections::BTreeMap<String, u64>> = std::sync::Mutex::new(std::collections::BTreeMap::new());

pub(crate) fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/groups/{group}/voice/{channel}/join", post(join))
        .route("/api/groups/{group}/voice-mute", post(server_mute))
        .route("/api/groups/{group}/voice-disconnect", post(disconnect))
        .route("/api/voice/redeem", post(redeem))
        .route("/api/voice/attached", post(attached))
        .route("/api/voice/left", post(left))
        .route("/api/voice/beat", post(beat))
}

#[derive(Serialize, Deserialize, Debug, PartialEq)]
struct Grant {
    user_id: Uuid,
    name: String,
    server: String,
    channel: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    tab: Option<String>,
    #[serde(default)]
    at: i64,
}

#[derive(Deserialize, Default)]
struct JoinBody {
    #[serde(default)]
    tab: Option<String>,
    #[serde(default)]
    rejoin: bool,
}

fn rejoin_asks(rejoin: bool, tab: Option<&str>) -> bool {
    rejoin && tab.is_some()
}

fn rejoin_replaced(others: Option<u64>) -> bool {
    others.is_some_and(|seats| seats > 0)
}

pub(crate) fn tab_of(tab: Option<String>) -> Result<Option<String>, ApiError> {
    match tab {
        None => Ok(None),
        Some(t) if (1..=64).contains(&t.len()) && t.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-') => Ok(Some(t)),
        Some(_) => Err(ApiError::new(StatusCode::BAD_REQUEST, "bad tab")),
    }
}

fn grant_key(grant: &str) -> String {
    format!("voicegrant:{grant}")
}

fn cut_key(user: Uuid) -> String {
    format!("voicecut:{user}")
}

fn cut_of(kept: Option<&str>) -> Option<i64> {
    kept.map(|k| k.parse().unwrap_or(i64::MAX))
}

fn grant_cut(at: i64, cut: Option<i64>) -> bool {
    cut.is_some_and(|cut| at <= cut)
}

async fn write_cut(redis: &mut crate::timings::Redis, user: Uuid, now: i64) -> Result<(), redis::RedisError> {
    redis::cmd("SET").arg(cut_key(user)).arg(now).arg("EX").arg(CUT_TTL).query_async(redis).await
}

async fn read_cut(redis: &mut crate::timings::Redis, user: Uuid) -> Result<Option<i64>, redis::RedisError> {
    let kept: Option<String> = redis::cmd("GET").arg(cut_key(user)).query_async(redis).await?;
    Ok(cut_of(kept.as_deref()))
}

pub(crate) async fn cut_grants(s: &AppState, user: Uuid) {
    if let Err(e) = write_cut(&mut s.redis.clone(), user, now_ms()).await {
        log::warn!("voice cut {user}: {e}");
    }
}

pub(crate) fn voiceof_key(user: Uuid) -> String {
    format!("voiceof:{user}")
}

fn voice_key(server: &str) -> String {
    format!("voice:{server}")
}

fn sight_turn_key(server: &str) -> String {
    format!("voice::sight:{server}")
}

pub(crate) fn muted_key(server: &str) -> String {
    format!("voicemuted:{server}")
}

#[derive(Serialize, Deserialize, Debug, PartialEq)]
struct Seated {
    name: String,
    channel: String,
    seat: usize,
    since: i64,
    beat: i64,
    session: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    id: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    room: Option<Uuid>,
}

pub(crate) type Room<'a> = (&'a str, Uuid);

#[derive(Clone, Debug, PartialEq)]
struct Seat {
    channel: String,
    room: Option<Uuid>,
}

impl Seat {
    fn read(field: &str) -> Option<Seat> {
        let field = serde_json::from_str::<Value>(field).ok()?;
        Some(Seat { channel: field["channel"].as_str()?.to_owned(), room: field["room"].as_str().and_then(|room| Uuid::parse_str(room).ok()) })
    }

    fn is_in(&self, (channel, uid): Room<'_>) -> bool {
        self.room.map_or(self.channel == channel, |room| room == uid)
    }

    fn left_for(&self, now: &Seat) -> bool {
        match (self.room, now.room) {
            (Some(was), Some(now)) => was != now,
            _ => self.channel != now.channel,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
enum Take<'a> {
    Any,
    Stale(i64),
    Seats(&'a [u64]),
    Session(i64),
}

impl Take<'_> {
    fn args(self) -> (String, String, String) {
        match self {
            Take::Any => (String::new(), String::new(), String::new()),
            Take::Stale(before) => (before.to_string(), String::new(), String::new()),
            Take::Seats(ids) => (String::new(), ids.iter().map(u64::to_string).collect::<Vec<_>>().join(","), String::new()),
            Take::Session(session) => (String::new(), String::new(), session.to_string()),
        }
    }

    fn kept(self, taken: Option<&str>) -> bool {
        taken == Some("") || (taken.is_none() && matches!(self, Take::Stale(_) | Take::Session(_)))
    }
}

fn seats_of(id: Option<u64>, took: &[u64]) -> Option<Vec<u64>> {
    id.map(|id| std::iter::once(id).chain(took.iter().copied()).collect())
}

fn elsewhere<'a>(now: Option<&'a str>, here: &str) -> Option<&'a str> {
    now.filter(|now| *now != here)
}

fn unwelcome(status: StatusCode) -> bool {
    matches!(status, StatusCode::FORBIDDEN | StatusCode::NOT_FOUND)
}

fn now_ms() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

fn beat_of(field: &str) -> Option<i64> {
    serde_json::from_str::<Value>(field).ok()?["beat"].as_i64()
}

fn stale(beat: Option<i64>, now: i64) -> bool {
    beat.is_none_or(|b| now - b > STALE_AFTER)
}

fn secret() -> Option<&'static str> {
    static SECRET: OnceLock<Option<String>> = OnceLock::new();
    SECRET
        .get_or_init(|| std::env::var("VOICE_SECRET").ok().map(|s| s.trim().to_owned()).filter(|s| !s.is_empty()))
        .as_deref()
}

fn same(a: &str, b: &str) -> bool {
    let (a, b) = (Sha256::digest(a), Sha256::digest(b));
    a.iter().zip(b.iter()).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

fn voice_on(secret: Option<&str>) -> Result<&str, ApiError> {
    secret.ok_or_else(|| ApiError::new(StatusCode::SERVICE_UNAVAILABLE, "voice is off"))
}

pub(crate) fn voice_ready() -> Result<(), ApiError> {
    voice_on(secret()).map(|_| ())
}

fn inside(headers: &HeaderMap, secret: Option<&str>) -> Result<(), ApiError> {
    if headers.contains_key("x-forwarded-for") {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "no such route"));
    }
    let secret = voice_on(secret)?;
    let given = headers.get("x-voice-secret").and_then(|v| v.to_str().ok()).unwrap_or("");
    if given.is_empty() || !same(given, secret) {
        return Err(ApiError::new(StatusCode::FORBIDDEN, "bad secret"));
    }
    Ok(())
}

fn is_admin(s: &AppState, user: Uuid) -> bool {
    s.admins.iter().any(|a| a.id == user)
}

async fn may_talk(s: &AppState, user: Uuid, server: &str, channel: &str) -> Result<(i32, Uuid), ApiError> {
    if !member(&s.db, user, server).await? {
        return Err(ApiError::new(StatusCode::FORBIDDEN, "join the group first"));
    }
    if !may_see(&s.db, server, channel, Some(user), is_admin(s, user)).await? {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "no such channel"));
    }
    let (kind, limit, room): (String, i32, Uuid) = sqlx::query_as("SELECT kind, user_limit, uid FROM channels WHERE server = $1 AND name = $2")
        .bind(server)
        .bind(channel)
        .fetch_optional(&s.db)
        .await?
        .ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "no such channel"))?;
    if kind != "voice" {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "not a voice channel"));
    }
    let timed_out: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM timeouts WHERE group_name = $1 AND user_id = $2 AND until > now())")
        .bind(server)
        .bind(user)
        .fetch_one(&s.db)
        .await?;
    if timed_out {
        return Err(ApiError::new(StatusCode::FORBIDDEN, "timed out"));
    }
    Ok((limit, room))
}

async fn may_stay(s: &AppState, user: Uuid, server: &str, room: Uuid) -> Result<bool, sqlx::Error> {
    let sql = format!(
        "SELECT EXISTS (SELECT 1 FROM channels c JOIN memberships m ON m.group_name = c.server AND m.user_id = $2
         WHERE c.server = $1 AND c.uid = $4 AND {}
         AND NOT EXISTS (SELECT 1 FROM timeouts t WHERE t.group_name = $1 AND t.user_id = $2 AND t.until > now()))",
        sees_sql("$2", "$3")
    );
    sqlx::query_scalar(&sql).bind(server).bind(user).bind(is_admin(s, user)).bind(room).fetch_one(&s.db).await
}

async fn keeps_seat(s: AppState, user: Uuid, server: String, room: Uuid, session: i64) -> bool {
    match may_stay(&s, user, &server, room).await {
        Ok(true) => true,
        Ok(false) => {
            log::info!("voice {server}: no such channel for {user}, this seat goes");
            if let Err(e) = leave(&s, &server, user, Take::Session(session)).await {
                log::warn!("voice {server}: {user}: {}", e.message());
            }
            false
        }
        Err(e) => {
            log::warn!("voice {server}: {user}: {e}");
            ask_later(&s, &server);
            true
        }
    }
}

enum Gate {
    Group(i32, Uuid),
    Dm,
}

async fn gate(s: &AppState, user: Uuid, server: &str, channel: &str) -> Result<(String, String, Gate), ApiError> {
    if let Some(room) = crate::dm_calls::room_named(server) {
        crate::dm_calls::may_talk(s, user, &room, channel).await?;
        return Ok((room, crate::dm_calls::CHANNEL.to_owned(), Gate::Dm));
    }
    let (server, channel) = channel_names(server, channel)?;
    let (limit, room) = may_talk(s, user, &server, &channel).await?;
    Ok((server, channel, Gate::Group(limit, room)))
}

async fn tell_room(s: &AppState, server: &str, room: Option<Uuid>, what: &str, data: Value) {
    if crate::dm_calls::is_room(server) {
        crate::dm_calls::tell(s, server, what, data).await;
    } else {
        tell_seers(s, server, room, what, data).await;
    }
}

fn only_for(kept: Option<bool>, seers: &[Uuid], admins: &[Uuid], subject: Option<Uuid>) -> Option<Vec<Uuid>> {
    if kept == Some(false) {
        return None;
    }
    let mut only: Vec<Uuid> = seers.iter().chain(admins).chain(subject.iter()).copied().collect();
    only.sort();
    only.dedup();
    Some(only)
}

pub(crate) fn kept_fact(server: &str, what: &str, data: &Value, only: &[Uuid]) -> [(&'static str, String); 5] {
    [("type", "group".into()), ("name", server.into()), ("what", what.into()), ("data", data.to_string()), ("only", json!(only).to_string())]
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) enum Which<'a> {
    Uid(Uuid),
    Name(&'a str),
}

async fn kept_to(db: &sqlx::PgPool, server: &str, channel: Which<'_>) -> Result<(Option<bool>, Vec<Uuid>), sqlx::Error> {
    let (uid, name) = match channel {
        Which::Uid(uid) => (Some(uid), None),
        Which::Name(name) => (None, Some(name)),
    };
    let sql = format!(
        "SELECT c.kept, CASE WHEN c.kept THEN ARRAY(SELECT m.user_id FROM memberships m WHERE m.group_name = $1 AND {}) ELSE '{{}}' END
         FROM (SELECT c.server, c.name, c.hidden, {} AS kept FROM channels c WHERE c.server = $1 AND (c.uid = $2 OR c.name = $3)) c",
        member_sees_sql("m.user_id", "false"),
        crate::groups::KEPT
    );
    let found: Option<(bool, Vec<Uuid>)> = sqlx::query_as(&sql).bind(server).bind(uid).bind(name).fetch_optional(db).await?;
    Ok(found.map_or((None, Vec::new()), |(kept, seers)| (Some(kept), seers)))
}

pub(crate) async fn seers_of(s: &AppState, server: &str, channel: Which<'_>, subject: Option<Uuid>) -> Result<Option<Vec<Uuid>>, sqlx::Error> {
    let (kept, seers) = kept_to(&s.db, server, channel).await?;
    let admins: Vec<Uuid> = s.admins.iter().map(|a| a.id).collect();
    Ok(only_for(kept, &seers, &admins, subject))
}

async fn name_now(db: &sqlx::PgPool, server: &str, room: Option<Uuid>) -> Option<String> {
    name_of(db, server, room?).await.ok().flatten()
}

async fn seat_of(s: &AppState, server: &str, user: Uuid) -> Option<Seat> {
    let field: Result<Option<String>, redis::RedisError> = redis::cmd("HGET").arg(voice_key(server)).arg(user.to_string()).query_async(&mut s.redis.clone()).await;
    match field {
        Ok(field) => field.as_deref().and_then(Seat::read),
        Err(e) => {
            log::warn!("voice seat in {server}: {e}");
            None
        }
    }
}

async fn tell_seers(s: &AppState, server: &str, room: Option<Uuid>, what: &str, data: Value) {
    let subject = data["uid"].as_str().and_then(|u| Uuid::parse_str(u).ok());
    let seat = match (data["channel"].as_str(), subject) {
        (Some(channel), _) => Some(Seat { channel: channel.to_owned(), room }),
        (None, Some(user)) => seat_of(s, server, user).await,
        (None, None) => None,
    };
    let Some(seat) = seat else {
        tell(s, server, what, data).await;
        return;
    };
    let channel = seat.room.map_or(Which::Name(&seat.channel), Which::Uid);
    let only = match seers_of(s, server, channel, subject).await {
        Ok(only) => only,
        Err(e) => {
            log::warn!("voice {what} in {server}: {e}");
            Some(subject.into_iter().collect())
        }
    };
    match only {
        None => tell(s, server, what, data).await,
        Some(only) => crate::presence::publish(&mut s.redis.clone(), &kept_fact(server, what, &data, &only)).await,
    }
}

async fn dm_full(s: &AppState, server: &str, channel: &str, user: Uuid) -> Result<(), ApiError> {
    let fields: HashMap<String, String> = redis::cmd("HGETALL").arg(voice_key(server)).query_async(&mut s.redis.clone()).await?;
    if others_in(&fields, channel, user) >= crate::dm_calls::SEATS {
        return Err(ApiError::new(StatusCode::CONFLICT, "call full"));
    }
    Ok(())
}

fn room_for(user_limit: i32) -> usize {
    match usize::try_from(user_limit) {
        Ok(n) if n > 0 => n,
        _ => DEFAULT_LIMIT,
    }
}

fn others_in(fields: &HashMap<String, String>, channel: &str, user: Uuid) -> usize {
    let me = user.to_string();
    fields
        .iter()
        .filter(|(uid, _)| **uid != me)
        .filter(|(_, v)| serde_json::from_str::<Value>(v).ok().is_some_and(|v| v["channel"] == channel))
        .count()
}

fn new_grant() -> String {
    let mut bytes = [0u8; 32];
    OsRng.fill_bytes(&mut bytes);
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

async fn join(
    State(s): State<AppState>,
    Path((group, channel)): Path<(String, String)>,
    Me(me): Me,
    body: Result<Option<Json<JoinBody>>, JsonRejection>,
) -> ApiResult {
    let who = me.ok_or_else(|| ApiError::new(StatusCode::UNAUTHORIZED, "not logged in"))?;
    let body = body?.map(|Json(b)| b).unwrap_or_default();
    let tab = tab_of(body.tab)?;
    let (server, channel, gate) = gate(&s, who.id, &group, &channel).await?;
    let mut redis = s.redis.clone();
    free_to_sit(&s, who.id, &format!("{server}/{channel}"), tab.as_deref()).await?;
    if rejoin_asks(body.rejoin, tab.as_deref()) && rejoin_replaced(tell_voice(&s, Order::Count, who.id, &server, tab.as_deref()).await) {
        return Err(ApiError::new(StatusCode::CONFLICT, "replaced"));
    }
    match gate {
        Gate::Dm => dm_full(&s, &server, &channel, who.id).await?,
        Gate::Group(limit, _) => {
            if !allows(&s, who.id, &server, CHANNELS).await? {
                let fields: HashMap<String, String> = redis::cmd("HGETALL").arg(voice_key(&server)).query_async(&mut redis).await?;
                if others_in(&fields, &channel, who.id) >= room_for(limit) {
                    return Err(ApiError::new(StatusCode::CONFLICT, "channel full"));
                }
            }
        }
    }
    voice_on(secret())?;
    let grant = new_grant();
    let kept = json!(Grant { user_id: who.id, name: who.name, server, channel, tab, at: now_ms() }).to_string();
    let set: Option<String> = redis::cmd("SET")
        .arg(grant_key(&grant))
        .arg(kept)
        .arg("EX")
        .arg(GRANT_TTL)
        .arg("NX")
        .query_async(&mut redis)
        .await?;
    if set.is_none() {
        return Err(ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, "try again"));
    }
    Ok(Json(json!({ "url": "/voice", "grant": grant, "ttl": GRANT_TTL })))
}

pub(crate) async fn free_to_sit(s: &AppState, user: Uuid, here: &str, tab: Option<&str>) -> Result<(), ApiError> {
    let now: Option<String> = redis::cmd("GET").arg(voiceof_key(user)).query_async(&mut s.redis.clone()).await?;
    if let Some(now) = elsewhere(now.as_deref(), here) {
        if !stale_voiceof(s, user, now, tab).await {
            return Err(ApiError::new(StatusCode::CONFLICT, "already in voice"));
        }
    }
    Ok(())
}

async fn stale_voiceof(s: &AppState, user: Uuid, now: &str, tab: Option<&str>) -> bool {
    let Some((server, _)) = now.split_once('/') else { return false };
    tell_voice(s, Order::Count, user, server, tab).await == Some(0)
}

#[derive(Deserialize)]
struct RedeemBody {
    grant: String,
}

async fn redeem(State(s): State<AppState>, headers: HeaderMap, body: Result<Json<RedeemBody>, JsonRejection>) -> ApiResult {
    inside(&headers, secret())?;
    let Json(body) = body?;
    let bad_grant = || ApiError::new(StatusCode::FORBIDDEN, "bad grant");
    if body.grant.len() != 64 || !body.grant.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err(bad_grant());
    }
    let mut redis = s.redis.clone();
    let kept: Option<String> = redis::cmd("GETDEL").arg(grant_key(&body.grant)).query_async(&mut redis).await?;
    let grant: Grant = kept.and_then(|k| serde_json::from_str(&k).ok()).ok_or_else(bad_grant)?;
    if grant_cut(grant.at, read_cut(&mut redis, grant.user_id).await?) {
        log::info!("voice redeem: {}'s grant is older than their logout", grant.user_id);
        return Err(bad_grant());
    }
    let (server, channel, gate) = gate(&s, grant.user_id, &grant.server, &grant.channel).await?;
    free_to_sit(&s, grant.user_id, &format!("{server}/{channel}"), grant.tab.as_deref()).await?;
    let muted = match gate {
        Gate::Dm => {
            dm_full(&s, &server, &channel, grant.user_id).await?;
            false
        }
        Gate::Group(..) => is_muted(&s, &grant.server, grant.user_id).await?,
    };
    let mut out = json!(grant);
    out["muted"] = json!(muted);
    Ok(Json(out))
}

async fn is_muted(s: &AppState, server: &str, user: Uuid) -> Result<bool, redis::RedisError> {
    redis::cmd("SISMEMBER").arg(muted_key(server)).arg(user.to_string()).query_async(&mut s.redis.clone()).await
}

#[derive(Clone, Copy, Debug, PartialEq)]
enum Order {
    Mute,
    Unmute,
    Disconnect,
    Count,
}

impl Order {
    fn word(self) -> &'static str {
        match self {
            Order::Mute => "mute",
            Order::Unmute => "unmute",
            Order::Disconnect => "disconnect",
            Order::Count => "count",
        }
    }
}

fn voice_url() -> &'static str {
    static URL: OnceLock<String> = OnceLock::new();
    URL.get_or_init(|| {
        std::env::var("VOICE_URL")
            .ok()
            .map(|u| u.trim().trim_end_matches('/').to_owned())
            .filter(|u| !u.is_empty())
            .unwrap_or_else(|| "http://voice:7881".to_owned())
    })
}

fn order_body(order: Order, user: Uuid, server: &str, tab: Option<&str>) -> Value {
    let mut body = json!({ "action": order.word(), "user_id": user, "server": server });
    if let Some(tab) = tab {
        body["tab"] = json!(tab);
    }
    body
}

fn everywhere_body(user: Uuid) -> Value {
    order_body(Order::Disconnect, user, "", None)
}

fn rename_body(server: &str, from: &str, to: &str) -> Value {
    json!({ "action": "rename", "server": server, "channel": from, "to": to })
}

#[derive(Clone, Copy, Debug, PartialEq)]
enum Asked {
    Off,
    Done(Option<u64>),
    Refused,
    Down,
}

impl Asked {
    fn seats(self) -> Option<u64> {
        match self {
            Asked::Done(seats) => seats,
            _ => None,
        }
    }

    fn unheard(self) -> bool {
        matches!(self, Asked::Refused | Asked::Down)
    }
}

fn tries_for(seated: bool) -> usize {
    if seated {
        ORDER_TRIES
    } else {
        1
    }
}

fn unreached(asked: Asked, seated: bool) -> bool {
    seated && asked.unheard()
}

fn no_answer() -> ApiError {
    ApiError::new(StatusCode::BAD_GATEWAY, NO_ANSWER)
}

async fn insist<F: std::future::Future<Output = Asked>>(tries: usize, backoff: &[u64], mut ask: impl FnMut() -> F) -> Asked {
    let mut asked = Asked::Down;
    for n in 0..tries.max(1) {
        if n > 0 {
            let wait = backoff.get(n - 1).or(backoff.last()).copied().unwrap_or(0);
            tokio::time::sleep(std::time::Duration::from_millis(wait)).await;
        }
        asked = ask().await;
        if asked != Asked::Down {
            break;
        }
    }
    asked
}

async fn tell_voice(s: &AppState, order: Order, user: Uuid, server: &str, tab: Option<&str>) -> Option<u64> {
    ask_voice(s, order.word(), &order_body(order, user, server, tab)).await.seats()
}

async fn order_voice(s: &AppState, word: &str, body: &Value, seated: bool) -> Asked {
    insist(tries_for(seated), &ORDER_BACKOFF, || ask_voice(s, word, body)).await
}

async fn ask_voice(s: &AppState, word: &str, body: &Value) -> Asked {
    let Some(secret) = secret() else { return Asked::Off };
    let req = s.http.post(format!("{}/internal/voice", voice_url())).header("x-voice-secret", secret).json(body);
    let res = crate::timings::call("voice", "POST", "/internal/voice", req).await;
    match res {
        Ok(res) if res.status().is_success() => Asked::Done(res.json::<Value>().await.ok().and_then(|v| v["seats"].as_u64())),
        Ok(res) => {
            log::warn!("voice {word}: the voice server answered {}", res.status());
            if res.status().is_server_error() {
                Asked::Down
            } else {
                Asked::Refused
            }
        }
        Err(e) => {
            log::warn!("voice {word}: voice server unreachable: {}", e.without_url());
            Asked::Down
        }
    }
}

async fn has_seat(s: &AppState, server: &str, user: Uuid) -> bool {
    let there: Result<bool, redis::RedisError> = redis::cmd("HEXISTS").arg(voice_key(server)).arg(user.to_string()).query_async(&mut s.redis.clone()).await;
    there.unwrap_or_else(|e| {
        log::warn!("voice seat in {server}: {e}");
        true
    })
}

fn seated_in(fields: &HashMap<String, String>, channel: Option<Room<'_>>) -> Vec<Uuid> {
    fields
        .iter()
        .filter(|(_, v)| channel.is_none_or(|c| Seat::read(v).is_some_and(|seat| seat.is_in(c))))
        .filter_map(|(uid, _)| Uuid::parse_str(uid).ok())
        .collect()
}

pub(crate) async fn drop_channel_from_voice(s: &AppState, server: &str, channel: Option<Room<'_>>) {
    if secret().is_none() {
        return;
    }
    let fields: Result<HashMap<String, String>, redis::RedisError> = redis::cmd("HGETALL").arg(voice_key(server)).query_async(&mut s.redis.clone()).await;
    let fields = match fields {
        Ok(fields) => fields,
        Err(e) => {
            log::warn!("voice drop {server}: {e}");
            return;
        }
    };
    drop_all_from_voice(s, server, seated_in(&fields, channel)).await;
}

fn sitting_in(fields: &HashMap<String, String>, channel: Option<Room<'_>>) -> Vec<(Uuid, Seat)> {
    fields
        .iter()
        .filter_map(|(user, field)| {
            let mut seat = Seat::read(field)?;
            if let Some((_, uid)) = channel.filter(|c| seat.is_in(*c)) {
                seat.room = Some(uid);
            }
            Some((Uuid::parse_str(user).ok()?, seat))
        })
        .filter(|(_, seat)| channel.is_none_or(|(_, uid)| seat.room.is_none_or(|room| room == uid)))
        .collect()
}

pub(crate) async fn drop_unseeing(s: &AppState, server: &str, channel: Option<Room<'_>>) {
    if secret().is_none() || unseeing_dropped(s, server, channel, Look::First).await {
        return;
    }
    ask_later(s, server);
}

fn ask_later(s: &AppState, server: &str) {
    let (s, server) = (s.clone(), server.to_owned());
    tokio::spawn(async move {
        if let Err(e) = mark_unanswered(&s, &server).await {
            log::warn!("voice sight {server}: not kept in redis: {e}");
            return ask_unmarked(&s, &server).await;
        }
        tokio::time::sleep(SIGHT_WAIT).await;
        ask_unanswered(&s, &server).await;
    });
}

async fn mark_unanswered(s: &AppState, server: &str) -> Result<(), redis::RedisError> {
    redis::cmd("HSET").arg(UNANSWERED).arg(server).arg(rand::random::<u64>().to_string()).query_async(&mut s.redis.clone()).await
}

fn unmarked() -> std::sync::MutexGuard<'static, std::collections::BTreeMap<String, u64>> {
    UNMARKED.lock().unwrap_or_else(|e| e.into_inner())
}

fn join_unmarked(server: &str) -> bool {
    let mut waiting = unmarked();
    let times = waiting.entry(server.to_owned()).or_default();
    *times += 1;
    *times == 1
}

fn unmarked_times(server: &str) -> u64 {
    unmarked().get(server).copied().unwrap_or_default()
}

fn end_unmarked(server: &str, times: u64) -> bool {
    let mut waiting = unmarked();
    if waiting.get(server).is_some_and(|now| *now != times) {
        return false;
    }
    waiting.remove(server);
    true
}

async fn ask_unmarked(s: &AppState, server: &str) {
    if !join_unmarked(server) {
        return;
    }
    let mut wait = SIGHT_WAIT;
    loop {
        tokio::time::sleep(wait).await;
        let times = unmarked_times(server);
        let marked = mark_unanswered(s, server).await.is_ok();
        if (marked || unseeing_dropped(s, server, None, Look::Again).await) && end_unmarked(server, times) {
            if marked {
                ask_unanswered(s, server).await;
            }
            return;
        }
        wait = (wait * 2).min(SIGHT_WAIT_MOST);
    }
}

async fn ask_unanswered(s: &AppState, server: &str) {
    let turn = sight_turn_key(server);
    let mut redis = s.redis.clone();
    let took: Result<Option<String>, redis::RedisError> = redis::cmd("SET").arg(&turn).arg(1).arg("NX").arg("PX").arg(SIGHT_TURN.as_millis() as u64).query_async(&mut redis).await;
    if matches!(took, Ok(None)) {
        return;
    }
    while let Some(mark) = mark_of(s, server).await {
        if !told_in_turn(s, server, &turn).await {
            hold_turn(s, &turn, SIGHT_REST).await;
            return;
        }
        let ended: Result<i64, redis::RedisError> = redis::cmd("EVAL").arg(ANSWERED).arg(1).arg(UNANSWERED).arg(server).arg(&mark).query_async(&mut redis).await;
        if !matches!(ended, Ok(0)) {
            break;
        }
    }
    let _: Result<i64, redis::RedisError> = redis::cmd("DEL").arg(&turn).query_async(&mut redis).await;
}

async fn told_in_turn(s: &AppState, server: &str, turn: &str) -> bool {
    let round = unseeing_dropped(s, server, None, Look::Again);
    tokio::pin!(round);
    loop {
        tokio::select! {
            told = &mut round => return told,
            () = tokio::time::sleep(SIGHT_TURN / 3) => hold_turn(s, turn, SIGHT_TURN).await,
        }
    }
}

async fn hold_turn(s: &AppState, turn: &str, time: std::time::Duration) {
    let held: Result<(), redis::RedisError> = redis::cmd("SET").arg(turn).arg(1).arg("PX").arg(time.as_millis() as u64).query_async(&mut s.redis.clone()).await;
    if let Err(e) = held {
        log::warn!("voice sight: {turn}: {e}");
    }
}

async fn mark_of(s: &AppState, server: &str) -> Option<String> {
    let mark: Result<Option<String>, redis::RedisError> = redis::cmd("HGET").arg(UNANSWERED).arg(server).query_async(&mut s.redis.clone()).await;
    mark.unwrap_or_else(|e| {
        log::warn!("voice sight {server}: {e}");
        None
    })
}

async fn sweep_unanswered(s: AppState) {
    let mut tick = tokio::time::interval(std::time::Duration::from_millis(SWEEP_EVERY.unsigned_abs()));
    tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
    loop {
        tick.tick().await;
        let servers: Result<Vec<String>, redis::RedisError> = redis::cmd("HKEYS").arg(UNANSWERED).query_async(&mut s.redis.clone()).await;
        match servers {
            Ok(servers) => futures_util::stream::iter(&servers).for_each_concurrent(SIGHTS_AT_ONCE, |server| ask_unanswered(&s, server)).await,
            Err(e) => log::warn!("voice sweep: sight: {e}"),
        }
    }
}

#[derive(Clone, Copy, PartialEq)]
enum Look {
    First,
    Again,
}

async fn unseeing_dropped(s: &AppState, server: &str, channel: Option<Room<'_>>, look: Look) -> bool {
    let fields: Result<HashMap<String, String>, redis::RedisError> = redis::cmd("HGETALL").arg(voice_key(server)).query_async(&mut s.redis.clone()).await;
    let fields = match fields {
        Ok(fields) => fields,
        Err(e) => {
            log::warn!("voice drop {server}: {e}");
            return false;
        }
    };
    let mut all_told = true;
    let mut unseeing = Vec::new();
    for (user, seat) in sitting_in(&fields, channel) {
        match seat_sees(&s.db, server, (&seat.channel, seat.room), user, is_admin(s, user)).await {
            Ok(Some(true)) => {}
            Ok(None) if seat.room.is_none() && look == Look::First => all_told = false,
            Ok(_) if seat_of(s, server, user).await.is_some_and(|now| seat.left_for(&now)) => all_told = false,
            Ok(_) => {
                log::info!("voice drop {server}: {user} no longer sees #{}", seat.channel);
                unseeing.push(user);
            }
            Err(e) => {
                log::warn!("voice drop {server}: {e}");
                all_told = false;
            }
        }
    }
    drop_all_from_voice(s, server, unseeing).await;
    all_told
}

fn server_of(voiceof: &str) -> Option<&str> {
    voiceof.split_once('/').map(|(server, _)| server).filter(|server| !server.is_empty())
}

pub(crate) async fn drop_everywhere(s: &AppState, user: Uuid) {
    if secret().is_none() {
        return;
    }
    ask_voice(s, "disconnect", &everywhere_body(user)).await;
    let now: Result<Option<String>, redis::RedisError> = redis::cmd("GET").arg(voiceof_key(user)).query_async(&mut s.redis.clone()).await;
    match now {
        Ok(Some(now)) => {
            if let Some(server) = server_of(&now) {
                drop_from_voice(s, server, user).await;
            }
        }
        Ok(None) => {}
        Err(e) => log::warn!("voice drop {user}: {e}"),
    }
}

pub(crate) async fn forget_group(s: &AppState, group: &str) {
    drop_channel_from_voice(s, group, None).await;
    let gone: Result<i64, redis::RedisError> = redis::cmd("DEL").arg(muted_key(group)).query_async(&mut s.redis.clone()).await;
    if let Err(e) = gone {
        log::warn!("voice forget {group}: {e}");
    }
}

async fn drop_all_from_voice(s: &AppState, server: &str, users: Vec<Uuid>) {
    futures_util::stream::iter(users).for_each_concurrent(DROPS_AT_ONCE, |user| drop_from_voice(s, server, user)).await;
}

pub(crate) async fn drop_from_voice(s: &AppState, server: &str, user: Uuid) {
    if secret().is_none() {
        return;
    }
    let seated = has_seat(s, server, user).await;
    order_voice(s, Order::Disconnect.word(), &order_body(Order::Disconnect, user, server, None), seated).await;
    if let Err(e) = leave(s, server, user, Take::Any).await {
        log::warn!("voice drop {server}: {}", e.message());
    }
}

#[derive(Serialize, Deserialize)]
struct DropAsk {
    server: String,
    user: Uuid,
    at: i64,
}

pub(crate) async fn ask_drop(redis: &mut crate::timings::Redis, server: &str, user: Uuid) {
    let raw = json!(DropAsk { server: server.to_owned(), user, at: now_ms() }).to_string();
    let asked: Result<(), redis::RedisError> =
        redis::pipe().lpush(DROPS, raw).ignore().ltrim(DROPS, 0, DROPS_KEEP - 1).ignore().expire(DROPS, DROPS_TTL_SECS).ignore().query_async(redis).await;
    if let Err(e) = asked {
        log::warn!("voice drop {server}: {user} stays in voice: {e}");
    }
}

pub(crate) async fn hear_drops(s: AppState, redis_url: String) {
    if secret().is_none() {
        return;
    }
    let client = match redis::Client::open(redis_url.as_str()) {
        Ok(client) => client,
        Err(e) => {
            log::warn!("voice drops: bad REDIS_URL: {e}");
            return;
        }
    };
    let config = crate::socket::blocking_config((DROPS_POP_SECS * 1000.0) as usize);
    let queue = crate::slots::key(DROPS);
    loop {
        match client.get_multiplexed_async_connection_with_config(&config).await {
            Ok(mut con) => loop {
                let popped: Result<Option<(String, String)>, redis::RedisError> = redis::cmd("BRPOP").arg(queue.as_ref()).arg(DROPS_POP_SECS).query_async(&mut con).await;
                match popped {
                    Ok(Some((_, raw))) => drop_asked(&s, &raw).await,
                    Ok(None) => {}
                    Err(e) => {
                        log::warn!("voice drops: {e}");
                        break;
                    }
                }
            },
            Err(e) => log::warn!("voice drops: redis: {e}"),
        }
        tokio::time::sleep(std::time::Duration::from_secs(1)).await;
    }
}

async fn drop_asked(s: &AppState, raw: &str) {
    let Ok(DropAsk { server, user, at }) = serde_json::from_str::<DropAsk>(raw) else { return };
    if came_back(s, &server, user, at).await {
        log::info!("voice drop {server}: {user} was let back in since, their seat stays");
        return;
    }
    drop_from_voice(s, &server, user).await;
}

async fn came_back(s: &AppState, server: &str, user: Uuid, at: i64) -> bool {
    let field: Result<Option<String>, redis::RedisError> = redis::cmd("HGET").arg(voice_key(server)).arg(user.to_string()).query_async(&mut s.redis.clone()).await;
    let Some(seated) = field.ok().flatten().and_then(|f| serde_json::from_str::<Seated>(&f).ok()) else { return false };
    if seated.since <= at {
        return false;
    }
    let renamed = name_now(&s.db, server, seated.room).await;
    may_talk(s, user, server, renamed.as_ref().unwrap_or(&seated.channel)).await.is_ok()
}

#[derive(Deserialize)]
struct MuteBody {
    name: String,
    muted: bool,
}

#[derive(Deserialize)]
struct NameBody {
    name: String,
}

const VOICE_MOD: i32 = crate::group_mod::KICK | crate::group_mod::VOICE;

async fn server_mute(State(s): State<AppState>, Path(group): Path<String>, Me(me): Me, body: Result<Json<MuteBody>, JsonRejection>) -> ApiResult {
    let who = me.ok_or_else(|| ApiError::new(StatusCode::UNAUTHORIZED, "not logged in"))?;
    let Json(body) = body?;
    let server = crate::group_mod::server(&s.db, &group).await?;
    let (user, name) = crate::group_mod::moderated(&s, &who, &server, VOICE_MOD, &body.name).await?;
    let mut redis = s.redis.clone();
    let changed = set_muted(&mut redis, &server, user, body.muted).await?;
    let order = if body.muted { Order::Mute } else { Order::Unmute };
    let seated = has_seat(&s, &server, user).await;
    let asked = order_voice(&s, order.word(), &order_body(order, user, &server, None), seated).await;
    if unreached(asked, seated) {
        if changed {
            if let Err(e) = set_muted(&mut redis, &server, user, !body.muted).await {
                log::warn!("voice {server}: {user}: the mute set was not put back: {e}");
            }
        }
        return Err(no_answer());
    }
    if changed {
        log::info!("{}: {} {name} in {server}'s voice", who.name, if body.muted { "muted" } else { "unmuted" });
    }
    tell_room(&s, &server, None, "voice_mute", json!({ "who": name, "uid": user, "muted": body.muted })).await;
    Ok(Json(json!({ "muted": body.muted })))
}

async fn disconnect(State(s): State<AppState>, Path(group): Path<String>, Me(me): Me, body: Result<Json<NameBody>, JsonRejection>) -> Result<StatusCode, ApiError> {
    let who = me.ok_or_else(|| ApiError::new(StatusCode::UNAUTHORIZED, "not logged in"))?;
    let Json(body) = body?;
    let server = crate::group_mod::server(&s.db, &group).await?;
    let (user, name) = crate::group_mod::moderated(&s, &who, &server, VOICE_MOD, &body.name).await?;
    voice_on(secret())?;
    let seated = has_seat(&s, &server, user).await;
    let asked = order_voice(&s, Order::Disconnect.word(), &order_body(Order::Disconnect, user, &server, None), seated).await;
    if unreached(asked, seated) {
        return Err(no_answer());
    }
    if let Err(e) = leave(&s, &server, user, Take::Any).await {
        log::warn!("voice drop {server}: {}", e.message());
    }
    log::info!("{}: disconnected {name} from {server}'s voice", who.name);
    Ok(StatusCode::NO_CONTENT)
}

async fn set_muted(redis: &mut crate::timings::Redis, server: &str, user: Uuid, muted: bool) -> Result<bool, redis::RedisError> {
    let changed: i64 = redis::cmd(if muted { "SADD" } else { "SREM" }).arg(muted_key(server)).arg(user.to_string()).query_async(redis).await?;
    Ok(changed > 0)
}

async fn take_field(redis: &mut crate::timings::Redis, server: &str, user: Uuid, take: Take<'_>) -> Result<Option<String>, redis::RedisError> {
    let (older_than, seats, session) = take.args();
    redis::cmd("EVAL")
        .arg(TAKE)
        .arg(2)
        .arg(voice_key(server))
        .arg(voiceof_key(user))
        .arg(user.to_string())
        .arg(older_than)
        .arg(seats)
        .arg(server)
        .arg(session)
        .query_async(redis)
        .await
}

const SPENT_MINUTES: &str = "server, (floor(EXTRACT(EPOCH FROM (left_at - joined_at)) / 60))::bigint";

fn count_minutes(redis: &crate::timings::Redis, spent: Vec<(String, i64)>) {
    for (server, minutes) in spent {
        crate::trending::bump(redis, &server, crate::trending::Event::VoiceMinutes(minutes));
    }
}

async fn close_session(redis: &crate::timings::Redis, db: &sqlx::PgPool, session: i64) -> Result<(), sqlx::Error> {
    let sql = format!("UPDATE voice_sessions SET left_at = now() WHERE id = $1 AND left_at IS NULL RETURNING {SPENT_MINUTES}");
    let spent: Vec<(String, i64)> = crate::db_pool::follow_up(|| {
        sqlx::query_as(&sql)
            .bind(session)
            .fetch_all(db)
    })
    .await?;
    count_minutes(redis, spent);
    Ok(())
}

async fn close_sessions(redis: &crate::timings::Redis, db: &sqlx::PgPool, server: &str, user: Uuid) -> Result<(), sqlx::Error> {
    let sql = format!("UPDATE voice_sessions SET left_at = now() WHERE user_id = $1 AND server = $2 AND left_at IS NULL RETURNING {SPENT_MINUTES}");
    let spent: Vec<(String, i64)> = crate::db_pool::follow_up(|| {
        sqlx::query_as(&sql)
            .bind(user)
            .bind(server)
            .fetch_all(db)
    })
    .await?;
    count_minutes(redis, spent);
    Ok(())
}

async fn leave(s: &AppState, server: &str, user: Uuid, take: Take<'_>) -> Result<bool, ApiError> {
    leave_seat(&mut s.redis.clone(), &s.db, server, user, take, |room, left| tell_room(s, server, room, "voice_left", left)).await
}

async fn leave_seat<F: std::future::Future<Output = ()>>(
    redis: &mut crate::timings::Redis,
    db: &sqlx::PgPool,
    server: &str,
    user: Uuid,
    take: Take<'_>,
    tell: impl FnOnce(Option<Uuid>, Value) -> F,
) -> Result<bool, ApiError> {
    let taken = take_field(redis, server, user, take).await?;
    if take.kept(taken.as_deref()) {
        return Ok(false);
    }
    let Some(taken) = taken else {
        close_sessions(redis, db, server, user).await?;
        return Ok(false);
    };
    after_take(redis, db, server, user, &taken, tell).await;
    Ok(true)
}

async fn after_take<F: std::future::Future<Output = ()>>(
    redis: &mut crate::timings::Redis,
    db: &sqlx::PgPool,
    server: &str,
    user: Uuid,
    taken: &str,
    tell: impl FnOnce(Option<Uuid>, Value) -> F,
) {
    let seated = serde_json::from_str::<Value>(taken).unwrap_or_default();
    let room = Seat::read(taken).and_then(|seat| seat.room);
    let renamed = name_now(db, server, room).await;
    let (name, channel) = (seated["name"].as_str().unwrap_or(""), renamed.as_deref().or(seated["channel"].as_str()).unwrap_or(""));
    let back: Result<bool, redis::RedisError> = redis::cmd("HEXISTS").arg(voice_key(server)).arg(user.to_string()).query_async(redis).await;
    if let Err(e) = &back {
        log::warn!("voice left {server} {user}: {e}");
    }
    if back.unwrap_or(false) {
        log::info!("voice left {server} {user}: seated again already, no voice_left");
    } else {
        tell(room, json!({ "who": name, "uid": user, "channel": channel })).await;
    }
    let closed = match seated["session"].as_i64() {
        Some(session) => close_session(redis, db, session).await,
        None => close_sessions(redis, db, server, user).await,
    };
    if let Err(e) = closed {
        log::warn!("voice left {server} {user}: the session stays open: {e}");
    }
}

pub(crate) async fn rename_room(s: &AppState, server: &str, channel: Room<'_>, to: &str) -> Result<(), ApiError> {
    let fields: Result<HashMap<String, String>, redis::RedisError> = redis::cmd("HGETALL").arg(voice_key(server)).query_async(&mut s.redis.clone()).await;
    let seated = match fields {
        Ok(fields) => !seated_in(&fields, Some(channel)).is_empty(),
        Err(e) => {
            log::warn!("voice rename {server}: {e}");
            true
        }
    };
    let asked = order_voice(s, "rename", &rename_body(server, channel.0, to), seated).await;
    if unreached(asked, seated) {
        return Err(no_answer());
    }
    Ok(())
}

pub(crate) async fn unrename_room(s: &AppState, server: &str, (from, uid): Room<'_>, to: &str) {
    let now = name_now(&s.db, server, Some(uid)).await.unwrap_or_else(|| from.to_owned());
    if now != to && ask_voice(s, "rename", &rename_body(server, to, &now)).await.unheard() {
        log::warn!("voice rename {server}: the voice server keeps {to} for a channel still named {now}");
    }
}

pub(crate) async fn follow_rename(s: &AppState, server: &str, channel: Room<'_>, to: &str) -> Result<(), ApiError> {
    move_seats(s, server, channel, to).await?;
    follow_name(s, server, (to, channel.1)).await?;
    Ok(())
}

async fn follow_name(s: &AppState, server: &str, (channel, uid): Room<'_>) -> Result<String, ApiError> {
    let mut name = channel.to_owned();
    while let Some(now) = name_of(&s.db, server, uid).await?.filter(|now| *now != name) {
        move_seats(s, server, (&name, uid), &now).await?;
        name = now;
    }
    Ok(name)
}

async fn move_seats(s: &AppState, server: &str, channel: Room<'_>, to: &str) -> Result<(), redis::RedisError> {
    let mut redis = s.redis.clone();
    let fields: HashMap<String, String> = redis::cmd("HGETALL").arg(voice_key(server)).query_async(&mut redis).await?;
    for user in seated_in(&fields, Some(channel)) {
        let _: i64 = redis::cmd("EVAL")
            .arg(MOVE_SEAT)
            .arg(2)
            .arg(voice_key(server))
            .arg(voiceof_key(user))
            .arg(user.to_string())
            .arg(channel.1.to_string())
            .arg(channel.0)
            .arg(to)
            .arg(server)
            .query_async(&mut redis)
            .await?;
    }
    Ok(())
}

#[derive(Deserialize)]
struct AttachedBody {
    user_id: Uuid,
    server: String,
    channel: String,
    seat: usize,
    #[serde(default)]
    id: Option<u64>,
    #[serde(default)]
    muted: Option<bool>,
}

async fn keep_muted(redis: &mut crate::timings::Redis, server: &str, user: Uuid) -> Result<bool, redis::RedisError> {
    let added: i64 = redis::cmd("SADD").arg(muted_key(server)).arg(user.to_string()).query_async(redis).await?;
    Ok(added > 0)
}

async fn mute_set(redis: &mut crate::timings::Redis, server: &str, user: Uuid) -> Result<(bool, bool), redis::RedisError> {
    redis::pipe().cmd("SISMEMBER").arg(muted_key(server)).arg(user.to_string()).cmd("EXISTS").arg(muted_key(server)).query_async(redis).await
}

#[derive(Clone, Copy, Debug, PartialEq)]
enum Mend {
    Nothing,
    Keep,
    Tell(Order),
}

fn mend(sits_muted: bool, in_set: bool, set_lives: bool) -> Mend {
    match (sits_muted, in_set) {
        (false, true) => Mend::Tell(Order::Mute),
        (true, false) if set_lives => Mend::Tell(Order::Unmute),
        (true, false) => Mend::Keep,
        _ => Mend::Nothing,
    }
}

async fn attached(State(s): State<AppState>, headers: HeaderMap, body: Result<Json<AttachedBody>, JsonRejection>) -> ApiResult {
    inside(&headers, secret())?;
    let Json(body) = body?;
    let user = body.user_id;
    let (server, channel, gate) = match gate(&s, user, &body.server, &body.channel).await {
        Ok(gated) => gated,
        Err(e) => {
            if let Some(room) = crate::dm_calls::room_named(&body.server) {
                tell_voice(&s, Order::Disconnect, user, &room, None).await;
            } else if unwelcome(e.0) {
                drop_from_voice(&s, &body.server.trim().to_lowercase(), user).await;
            }
            return Err(e);
        }
    };
    let room = match gate {
        Gate::Group(_, room) => Some(room),
        Gate::Dm => None,
    };
    let dm = room.is_none();
    let (name, avatar, has_page): (String, Option<i64>, bool) = sqlx::query_as(concat!("SELECT u.name, (EXTRACT(EPOCH FROM u.avatar_at))::bigint, ", crate::about_blocks::has_page_sql!("u"), " FROM users u WHERE u.id = $1"))
        .bind(user)
        .fetch_optional(&s.db)
        .await?
        .ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "no such account"))?;
    let mut redis = s.redis.clone();
    let was: Option<String> = redis::cmd("GET").arg(voiceof_key(user)).query_async(&mut redis).await?;
    let sat_here = was.as_deref().and_then(server_of) == Some(server.as_str());
    if let Some((old, _)) = was.as_deref().and_then(|w| w.split_once('/')) {
        leave(&s, old, user, Take::Any).await?;
    }
    if was.is_none_or(|w| !w.starts_with(&format!("{server}/"))) {
        leave(&s, &server, user, Take::Any).await?;
    }
    let session: i64 = if dm {
        0
    } else {
        sqlx::query_scalar("INSERT INTO voice_sessions (server, channel, user_id) VALUES ($1, $2, $3) RETURNING id")
            .bind(&server)
            .bind(&channel)
            .bind(user)
            .fetch_one(&s.db)
            .await?
    };
    let now = now_ms();
    let seated = Seated { name: name.clone(), channel: channel.clone(), seat: body.seat, since: now, beat: now, session, id: body.id, room };
    let () = redis::pipe()
        .atomic()
        .cmd("HSET")
        .arg(voice_key(&server))
        .arg(user.to_string())
        .arg(json!(seated).to_string())
        .ignore()
        .cmd("SET")
        .arg(voiceof_key(user))
        .arg(format!("{server}/{channel}"))
        .ignore()
        .cmd("SADD")
        .arg(SERVERS_KEY)
        .arg(&server)
        .ignore()
        .query_async(&mut redis)
        .await?;
    if let Some(room) = room {
        if !even_if_hung_up(keeps_seat(s.clone(), user, server.clone(), room, session)).await {
            return Err(ApiError::new(StatusCode::NOT_FOUND, "no such channel"));
        }
    }
    let channel = match room {
        Some(room) => follow_name(&s, &server, (&channel, room)).await.unwrap_or_else(|e| {
            log::warn!("voice {server}: {user} may sit under an older name: {}", e.message());
            channel
        }),
        None => channel,
    };
    if let Some(sits_muted) = body.muted.filter(|_| !dm) {
        match mute_set(&mut redis, &server, user).await {
            Ok((in_set, set_there)) => match mend(sits_muted, in_set, set_there && sat_here) {
                Mend::Nothing => {}
                Mend::Keep => match keep_muted(&mut redis, &server, user).await {
                    Ok(true) => log::info!("voice {server}: {user} sits muted and the set had lost them; they are back in it"),
                    Ok(false) => {}
                    Err(e) => log::warn!("voice {server}: {user} sits muted: {e}"),
                },
                Mend::Tell(order) => {
                    log::info!("voice {server}: {user}'s seat missed a {}; it is sent again", order.word());
                    if ask_voice(&s, order.word(), &order_body(order, user, &server, None)).await.unheard() {
                        log::warn!("voice {server}: {user}'s seat still disagrees with the mute set");
                    }
                }
            },
            Err(e) => log::warn!("voice {server}: {user}'s mute: {e}"),
        }
    }
    let muted = !dm && is_muted(&s, &server, user).await.unwrap_or(false);
    tell_room(&s, &server, room, "voice", json!({ "who": name, "uid": user, "channel": channel, "muted": muted, "avatar": avatar, "has_page": has_page })).await;
    Ok(Json(json!({ "session": session })))
}

#[derive(Deserialize)]
struct Peer {
    user_id: Uuid,
    server: String,
    #[serde(default)]
    id: Option<u64>,
}

fn beat_seat(id: Option<u64>) -> String {
    id.map(|id| id.to_string()).unwrap_or_default()
}

#[derive(Deserialize)]
struct LeftBody {
    user_id: Uuid,
    server: String,
    #[serde(default)]
    id: Option<u64>,
    #[serde(default)]
    took: Vec<u64>,
}

async fn left(State(s): State<AppState>, headers: HeaderMap, body: Result<Json<LeftBody>, JsonRejection>) -> ApiResult {
    inside(&headers, secret())?;
    let Json(body) = body?;
    let server = body.server.trim().to_lowercase();
    let seats = seats_of(body.id, &body.took);
    let left = leave(&s, &server, body.user_id, seats.as_deref().map_or(Take::Any, Take::Seats)).await?;
    if crate::dm_calls::is_room(&server) {
        crate::dm_calls::left_room(s.clone(), server, body.user_id);
    }
    Ok(Json(json!({ "left": left })))
}

#[derive(Deserialize)]
struct BeatBody {
    peers: Vec<Peer>,
}

async fn beat(State(s): State<AppState>, headers: HeaderMap, body: Result<Json<BeatBody>, JsonRejection>) -> ApiResult {
    inside(&headers, secret())?;
    let Json(body) = body?;
    if body.peers.is_empty() {
        return Ok(Json(json!({ "beat": 0 })));
    }
    let now = now_ms();
    let mut pipe = redis::pipe();
    for peer in &body.peers {
        pipe.cmd("EVAL")
            .arg(BEAT)
            .arg(1)
            .arg(voice_key(&peer.server.trim().to_lowercase()))
            .arg(peer.user_id.to_string())
            .arg(now)
            .arg(beat_seat(peer.id));
    }
    let found: Vec<i64> = pipe.query_async(&mut s.redis.clone()).await?;
    Ok(Json(json!({ "beat": found.iter().sum::<i64>(), "missing": missing(&body.peers, &found) })))
}

fn missing(peers: &[Peer], found: &[i64]) -> Vec<Value> {
    peers
        .iter()
        .zip(found)
        .filter(|(_, &f)| f == 0)
        .map(|(p, _)| json!({ "user_id": p.user_id, "server": p.server.trim().to_lowercase() }))
        .collect()
}

pub(crate) async fn sweep(s: AppState) {
    if secret().is_none() {
        return;
    }
    tokio::join!(sweep_seats(&s), sweep_unanswered(s.clone()));
}

async fn sweep_seats(s: &AppState) {
    let every = std::time::Duration::from_millis(SWEEP_EVERY.unsigned_abs());
    let start = tokio::time::Instant::now() + std::time::Duration::from_millis(STALE_AFTER.unsigned_abs());
    let mut tick = tokio::time::interval_at(start, every);
    tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
    loop {
        tick.tick().await;
        match sweep_once(s).await {
            Ok(0) => {}
            Ok(n) => log::info!("voice sweep: {n} gone without a word"),
            Err(e) => log::warn!("voice sweep: {}", e.message()),
        }
        match crate::dm_calls::sweep_once(s).await {
            Ok(0) => {}
            Ok(n) => log::info!("voice sweep: {n} dm call(s) over"),
            Err(e) => log::warn!("voice sweep: dm calls: {}", e.message()),
        }
    }
}

async fn swept_servers(redis: &mut crate::timings::Redis) -> Result<Vec<String>, redis::RedisError> {
    let mut servers: Vec<String> = redis::cmd("SMEMBERS").arg(SERVERS_KEY).query_async(redis).await?;
    let old: Result<Vec<String>, redis::RedisError> = redis::cmd("SMEMBERS").arg(OLD_SERVERS_KEY).query_async(redis).await;
    match old {
        Ok(old) => servers.extend(old),
        Err(e) => log::debug!("voice sweep: {OLD_SERVERS_KEY} is no set: {e}"),
    }
    servers.sort();
    servers.dedup();
    Ok(servers)
}

async fn forget_if_empty(redis: &mut crate::timings::Redis, server: &str) -> Result<i64, redis::RedisError> {
    redis::cmd("EVAL")
        .arg(FORGET_IF_EMPTY)
        .arg(3)
        .arg(voice_key(server))
        .arg(SERVERS_KEY)
        .arg(OLD_SERVERS_KEY)
        .arg(server)
        .query_async(redis)
        .await
}

async fn sweep_once(s: &AppState) -> Result<usize, ApiError> {
    let mut redis = s.redis.clone();
    let servers = swept_servers(&mut redis).await?;
    let now = now_ms();
    let mut gone = 0;
    for server in servers {
        let fields: HashMap<String, String> = redis::cmd("HGETALL").arg(voice_key(&server)).query_async(&mut redis).await?;
        for (uid, field) in &fields {
            if !stale(beat_of(field), now) {
                continue;
            }
            let Ok(user) = Uuid::parse_str(uid) else {
                let _: i64 = redis::cmd("HDEL").arg(voice_key(&server)).arg(uid).query_async(&mut redis).await?;
                continue;
            };
            match leave(s, &server, user, Take::Stale(now - STALE_AFTER)).await {
                Ok(true) => gone += 1,
                Ok(false) => {}
                Err(e) => log::warn!("voice sweep: {server} {user}: {}", e.message()),
            }
        }
        forget_if_empty(&mut redis, &server).await?;
    }
    Ok(gone)
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use axum::http::HeaderValue;

    #[test]
    fn an_order_says_what_who_and_where() {
        let user = Uuid::from_u128(7);
        assert_eq!(order_body(Order::Mute, user, "g", None), json!({ "action": "mute", "user_id": user, "server": "g" }));
        assert_eq!(order_body(Order::Unmute, user, "g", None)["action"], "unmute");
        assert_eq!(order_body(Order::Disconnect, user, "g", None)["action"], "disconnect");
        assert_eq!(order_body(Order::Count, user, "g", Some("t1")), json!({ "action": "count", "user_id": user, "server": "g", "tab": "t1" }));
        assert_eq!(rename_body("g", "lounge", "hall"), json!({ "action": "rename", "server": "g", "channel": "lounge", "to": "hall" }));
    }

    #[test]
    fn voice_is_moderated_by_kick_or_the_voice_power() {
        use crate::group_mod::{BAN, KICK, VOICE};
        assert_ne!(VOICE_MOD & KICK, 0);
        assert_ne!(VOICE_MOD & VOICE, 0);
        assert_eq!(VOICE_MOD & BAN, 0, "ban alone does not mute");
    }

    #[test]
    fn a_seat_that_disagrees_with_the_mute_set_is_told_the_set() {
        assert_eq!(mend(false, false, true), Mend::Nothing);
        assert_eq!(mend(true, true, true), Mend::Nothing);
        assert_eq!(mend(false, true, true), Mend::Tell(Order::Mute), "a mute that landed between the redeem and the seat");
        assert_eq!(mend(false, true, false), Mend::Tell(Order::Mute));
        assert_eq!(mend(true, false, true), Mend::Tell(Order::Unmute), "an unmute that landed between the redeem and the seat");
        assert_eq!(mend(true, false, false), Mend::Keep, "a set redis lost is filled from the seat");
        assert_eq!(mend(false, false, false), Mend::Nothing);
    }

    #[tokio::test]
    #[ignore]
    async fn the_mute_set_says_who_is_in_it_and_whether_it_is_there() {
        let mut redis = crate::connect_redis(&std::env::var("REDIS_URL").unwrap_or_else(|_| "redis://127.0.0.1:6379/15".into())).await;
        let server = format!("ms{}-{}", std::process::id(), rand::random::<u32>());
        let (al, bo) = (Uuid::from_u128(1), Uuid::from_u128(2));
        assert_eq!(mute_set(&mut redis, &server, al).await.unwrap(), (false, false));
        assert!(set_muted(&mut redis, &server, al, true).await.unwrap());
        assert_eq!(mute_set(&mut redis, &server, al).await.unwrap(), (true, true));
        assert_eq!(mute_set(&mut redis, &server, bo).await.unwrap(), (false, true));
        assert!(set_muted(&mut redis, &server, al, false).await.unwrap());
        assert_eq!(mute_set(&mut redis, &server, al).await.unwrap(), (false, false));
    }

    #[test]
    fn the_mute_set_is_the_servers() {
        assert_eq!(muted_key("g"), "voicemuted:g");
        assert_ne!(muted_key("g"), voice_key("g"));
    }

    #[test]
    fn the_gate() {
        let mut h = HeaderMap::new();
        assert_eq!(inside(&h, None).unwrap_err().message(), "voice is off");
        assert_eq!(inside(&h, Some("s3cret")).unwrap_err().message(), "bad secret");
        h.insert("x-voice-secret", HeaderValue::from_static("nope"));
        assert_eq!(inside(&h, Some("s3cret")).unwrap_err().message(), "bad secret");
        h.insert("x-voice-secret", HeaderValue::from_static("s3cret"));
        assert!(inside(&h, Some("s3cret")).is_ok());
        h.insert("x-forwarded-for", HeaderValue::from_static("203.0.113.9"));
        assert_eq!(inside(&h, Some("s3cret")).unwrap_err().message(), "no such route");
        assert_eq!(inside(&h, None).unwrap_err().message(), "no such route");
        h.insert("x-forwarded-for", HeaderValue::from_static(""));
        assert_eq!(inside(&h, Some("s3cret")).unwrap_err().message(), "no such route");
    }

    #[test]
    fn a_rejoin_only_replaces_its_own_seat() {
        let plain: JoinBody = serde_json::from_value(json!({ "tab": "t1" })).unwrap();
        assert!(!plain.rejoin);
        let again: JoinBody = serde_json::from_value(json!({ "tab": "t1", "rejoin": true })).unwrap();
        assert!(again.rejoin);
        assert!(!rejoin_asks(plain.rejoin, plain.tab.as_deref()));
        assert!(rejoin_asks(again.rejoin, again.tab.as_deref()));
        assert!(!rejoin_asks(true, None));
        assert!(rejoin_replaced(Some(1)));
        assert!(rejoin_replaced(Some(2)));
        assert!(!rejoin_replaced(Some(0)));
        assert!(!rejoin_replaced(None));
    }

    #[test]
    fn join_needs_voice_on() {
        let off = voice_on(None).unwrap_err();
        assert_eq!((off.0, off.message()), (StatusCode::SERVICE_UNAVAILABLE, "voice is off"));
        assert_eq!(voice_on(Some("s3cret")).unwrap(), "s3cret");
    }

    #[test]
    fn same_is_equality() {
        assert!(same("abc", "abc"));
        assert!(!same("abc", "abd"));
        assert!(!same("abc", "abcd"));
    }

    #[test]
    fn a_grant_is_64_hex() {
        let (a, b) = (new_grant(), new_grant());
        assert_eq!(a.len(), 64);
        assert!(a.bytes().all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c)));
        assert_ne!(a, b);
    }

    #[test]
    fn counting_a_channel() {
        let me = Uuid::from_u128(1);
        let mut f = HashMap::new();
        f.insert(Uuid::from_u128(2).to_string(), r#"{"name":"a","channel":"lounge"}"#.to_owned());
        f.insert(Uuid::from_u128(3).to_string(), r#"{"name":"b","channel":"other"}"#.to_owned());
        f.insert(me.to_string(), r#"{"name":"me","channel":"lounge"}"#.to_owned());
        f.insert(Uuid::from_u128(4).to_string(), "not json".to_owned());
        assert_eq!(others_in(&f, "lounge", me), 1);
        assert_eq!(others_in(&f, "other", me), 1);
        assert_eq!(room_for(0), DEFAULT_LIMIT);
        assert_eq!(room_for(-1), DEFAULT_LIMIT);
        assert_eq!(room_for(3), 3);
    }

    #[test]
    fn who_sits_in_a_channel_that_goes() {
        let mut f = HashMap::new();
        f.insert(Uuid::from_u128(2).to_string(), r#"{"name":"a","channel":"lounge"}"#.to_owned());
        f.insert(Uuid::from_u128(3).to_string(), r#"{"name":"b","channel":"other"}"#.to_owned());
        f.insert(Uuid::from_u128(4).to_string(), "not json".to_owned());
        f.insert("not a uuid".to_owned(), r#"{"name":"c","channel":"lounge"}"#.to_owned());
        let lounge = Uuid::from_u128(70);
        assert_eq!(seated_in(&f, Some(("lounge", lounge))), vec![Uuid::from_u128(2)]);
        assert!(seated_in(&f, Some(("gone", lounge))).is_empty());
        let mut all = seated_in(&f, None);
        all.sort();
        assert_eq!(all, vec![Uuid::from_u128(2), Uuid::from_u128(3), Uuid::from_u128(4)]);
    }

    #[test]
    fn a_kept_channel_is_heard_by_who_sees_it() {
        let (seer, admin, subject) = (Uuid::from_u128(3), Uuid::from_u128(1), Uuid::from_u128(2));
        assert_eq!(only_for(Some(false), &[seer], &[admin], Some(subject)), None, "an open channel is everyone's");
        assert_eq!(only_for(Some(true), &[seer, subject], &[admin], Some(subject)), Some(vec![admin, subject, seer]));
        assert_eq!(only_for(Some(true), &[], &[], None), Some(vec![]), "kept to nobody is told to nobody");
        assert_eq!(only_for(None, &[], &[admin], Some(subject)), Some(vec![admin, subject]), "a channel that is gone is not everyone's");
    }

    #[tokio::test]
    #[ignore]
    async fn a_kept_channel_is_kept_to_its_roles_the_owners_and_the_channels_power() {
        use crate::auth::tests::{row, test_db};
        let pool = test_db().await;
        let run = std::process::id();
        let n = |x: &str| format!("vk{run}-{x}");
        let group = format!("vkg{run}");
        sqlx::query("INSERT INTO groups (name, badge, color) VALUES ($1, 'VKG', '#5865f2')").bind(&group).execute(&pool).await.unwrap();
        for channel in ["staff", "lounge"] {
            sqlx::query("INSERT INTO channels (server, name, kind) VALUES ($1, $2, 'voice')").bind(&group).bind(channel).execute(&pool).await.unwrap();
        }
        let inner: Uuid = sqlx::query_scalar("INSERT INTO roles (group_name, name, color) VALUES ($1, 'inner', '#ffffff') RETURNING id")
            .bind(&group)
            .fetch_one(&pool)
            .await
            .unwrap();
        let shapers: Uuid = sqlx::query_scalar("INSERT INTO roles (group_name, name, color, perms) VALUES ($1, 'shapers', '#ffffff', $2) RETURNING id")
            .bind(&group)
            .bind(CHANNELS)
            .fetch_one(&pool)
            .await
            .unwrap();
        sqlx::query("INSERT INTO channel_roles (server, channel, role_id) VALUES ($1, 'staff', $2)").bind(&group).bind(inner).execute(&pool).await.unwrap();
        let holder = row(&pool, &n("h"), Some("h")).await;
        let plain = row(&pool, &n("p"), Some("h")).await;
        let owner = row(&pool, &n("o"), Some("h")).await;
        let shaper = row(&pool, &n("s"), Some("h")).await;
        let outside = row(&pool, &n("x"), Some("h")).await;
        for user in [holder, plain, owner, shaper] {
            sqlx::query("INSERT INTO memberships (name, group_name, user_id, owner) SELECT name, $1, id, id = $3 FROM users WHERE id = $2")
                .bind(&group)
                .bind(user)
                .bind(owner)
                .execute(&pool)
                .await
                .unwrap();
        }
        for (user, role) in [(holder, inner), (shaper, shapers)] {
            sqlx::query("INSERT INTO role_members (user_id, role_id) VALUES ($1, $2)").bind(user).bind(role).execute(&pool).await.unwrap();
        }

        let (kept, mut seers) = kept_to(&pool, &group, Which::Name("staff")).await.unwrap();
        seers.sort();
        let mut want = vec![holder, owner, shaper];
        want.sort();
        assert_eq!((kept, seers), (Some(true), want), "never the plain member, never someone outside");
        assert_eq!(kept_to(&pool, &group, Which::Name("lounge")).await.unwrap(), (Some(false), vec![]), "an open channel names nobody");
        assert_eq!(kept_to(&pool, &group, Which::Name("gone")).await.unwrap(), (None, vec![]), "a channel that is gone");
        sqlx::query("UPDATE channels SET hidden = true WHERE server = $1 AND name = 'staff'").bind(&group).execute(&pool).await.unwrap();
        sqlx::query("DELETE FROM roles WHERE id = $1").bind(inner).execute(&pool).await.unwrap();
        let (kept, mut seers) = kept_to(&pool, &group, Which::Name("staff")).await.unwrap();
        seers.sort();
        let mut want = vec![owner, shaper];
        want.sort();
        assert_eq!((kept, seers), (Some(true), want), "hidden, its last role gone");

        sqlx::query("DELETE FROM groups WHERE name = $1").bind(&group).execute(&pool).await.unwrap();
        sqlx::query("DELETE FROM users WHERE id = ANY($1)").bind([holder, plain, owner, shaper, outside]).execute(&pool).await.unwrap();
    }

    struct Audience {
        pool: sqlx::PgPool,
        group: String,
        staff: Uuid,
        holder: Uuid,
        people: Vec<Uuid>,
    }

    impl Audience {
        async fn new(tag: &str) -> Audience {
            use crate::auth::tests::{row, test_db};
            let pool = test_db().await;
            let group = format!("{tag}{}", std::process::id());
            sqlx::query("INSERT INTO groups (name, badge, color) VALUES ($1, 'AUD', '#5865f2')").bind(&group).execute(&pool).await.unwrap();
            let staff: Uuid = sqlx::query_scalar("INSERT INTO channels (server, name, kind) VALUES ($1, 'staff', 'voice') RETURNING uid").bind(&group).fetch_one(&pool).await.unwrap();
            let role: Uuid = sqlx::query_scalar("INSERT INTO roles (group_name, name, color) VALUES ($1, 'inner', '#ffffff') RETURNING id").bind(&group).fetch_one(&pool).await.unwrap();
            sqlx::query("INSERT INTO channel_roles (server, channel, role_id) VALUES ($1, 'staff', $2)").bind(&group).bind(role).execute(&pool).await.unwrap();
            let mut people = Vec::new();
            for who in ["holder", "plain"] {
                let id = row(&pool, &format!("{group}-{who}"), Some("h")).await;
                sqlx::query("INSERT INTO memberships (name, group_name, user_id) SELECT name, $1, id FROM users WHERE id = $2").bind(&group).bind(id).execute(&pool).await.unwrap();
                people.push(id);
            }
            let holder = people[0];
            sqlx::query("INSERT INTO role_members (user_id, role_id) VALUES ($1, $2)").bind(holder).bind(role).execute(&pool).await.unwrap();
            Audience { pool, group, staff, holder, people }
        }

        async fn renamed(&self, to: &str) {
            sqlx::query("UPDATE channels SET name = $2 WHERE uid = $1").bind(self.staff).bind(to).execute(&self.pool).await.unwrap();
        }

        async fn open(&self, name: &str) {
            sqlx::query("INSERT INTO channels (server, name, kind) VALUES ($1, $2, 'voice')").bind(&self.group).bind(name).execute(&self.pool).await.unwrap();
        }

        async fn end(self) {
            sqlx::query("DELETE FROM groups WHERE name = $1").bind(&self.group).execute(&self.pool).await.unwrap();
            sqlx::query("DELETE FROM users WHERE id = ANY($1)").bind(&self.people).execute(&self.pool).await.unwrap();
        }
    }

    #[tokio::test]
    #[ignore]
    async fn the_audience_of_a_channels_news_is_looked_up_by_its_uid() {
        let a = Audience::new("vau").await;
        let kept = || (Some(true), vec![a.holder]);
        let mut got = Vec::new();
        got.push(("as it was", kept_to(&a.pool, &a.group, Which::Uid(a.staff)).await.unwrap(), kept()));
        a.renamed("crew").await;
        got.push(("another name", kept_to(&a.pool, &a.group, Which::Uid(a.staff)).await.unwrap(), kept()));
        a.open("staff").await;
        got.push(("beside an open channel", kept_to(&a.pool, &a.group, Which::Uid(a.staff)).await.unwrap(), kept()));
        got.push(("the open channel", kept_to(&a.pool, &a.group, Which::Name("staff")).await.unwrap(), (Some(false), vec![])));
        got.push(("another group", kept_to(&a.pool, "no-such-group", Which::Uid(a.staff)).await.unwrap(), (None, vec![])));
        sqlx::query("DELETE FROM channels WHERE uid = $1").bind(a.staff).execute(&a.pool).await.unwrap();
        got.push(("gone", kept_to(&a.pool, &a.group, Which::Uid(a.staff)).await.unwrap(), (None, vec![])));
        let admin = Uuid::from_u128(1);
        let (kept, seers) = kept_to(&a.pool, &a.group, Which::Uid(a.staff)).await.unwrap();
        let told = only_for(kept, &seers, &[admin], None);
        a.end().await;
        let wrong: Vec<_> = got.iter().filter(|(_, got, want)| got != want).collect();
        assert!(wrong.is_empty(), "{wrong:?}");
        assert_eq!(told, Some(vec![admin]), "a channel that is gone is told to the site admins only");
    }

    #[tokio::test]
    #[ignore]
    async fn a_seats_news_is_told_to_the_audience_of_its_channels_uid() {
        let a = Audience::new("vas").await;
        let s = crate::test_state(a.pool.clone(), crate::shield::Config::default()).await;
        let mut redis = s.redis.clone();
        a.renamed("crew").await;
        a.open("staff").await;
        let field = json!(Seated { name: "a".into(), channel: "staff".into(), seat: 0, since: 10, beat: 2_000, session: 5, id: Some(42), room: Some(a.staff) }).to_string();
        let _: i64 = redis::cmd("HSET").arg(voice_key(&a.group)).arg(a.holder.to_string()).arg(&field).query_async(&mut redis).await.unwrap();
        tell_room(&s, &a.group, None, "voice_mute", json!({ "who": "a", "uid": a.holder, "muted": true })).await;
        tell_room(&s, &a.group, Some(a.staff), "voice", json!({ "who": "a", "uid": a.holder, "channel": "staff" })).await;
        leave_seat(&mut redis, &a.pool, &a.group, a.holder, Take::Any, |room, left| tell_room(&s, &a.group, room, "voice_left", left)).await.map_err(|e| e.0).unwrap();
        let news: redis::streams::StreamRangeReply = redis::cmd("XRANGE").arg(crate::presence::EVENTS_KEY).arg("-").arg("+").query_async(&mut redis).await.unwrap();
        let told: Vec<(String, Option<String>)> = news.ids.iter().filter(|e| e.get::<String>("name").as_deref() == Some(a.group.as_str())).map(|e| (e.get("what").unwrap(), e.get("only"))).collect();
        let only = Some(json!([a.holder]).to_string());
        a.end().await;
        assert_eq!(told, ["voice_mute", "voice", "voice_left"].map(|what| (what.to_owned(), only.clone())));
    }

    #[test]
    fn a_kept_fact_names_its_audience() {
        let only = [Uuid::from_u128(1), Uuid::from_u128(2)];
        let data = json!({ "who": "a", "uid": only[0], "channel": "staff" });
        let fields = kept_fact("g", "voice", &data, &only);
        let field = |k: &str| fields.iter().find(|(name, _)| *name == k).map(|(_, v)| v.clone()).unwrap();
        assert_eq!((field("type").as_str(), field("name").as_str(), field("what").as_str()), ("group", "g", "voice"));
        assert_eq!(serde_json::from_str::<Value>(&field("data")).unwrap(), data);
        assert_eq!(serde_json::from_str::<Vec<Uuid>>(&field("only")).unwrap(), only);
        assert_eq!(kept_fact("g", "voice_left", &data, &[])[4].1, "[]");
    }

    #[test]
    fn who_sits_where_when_sight_changes() {
        let mut f = HashMap::new();
        f.insert(Uuid::from_u128(2).to_string(), r#"{"name":"a","channel":"staff"}"#.to_owned());
        f.insert(Uuid::from_u128(3).to_string(), r#"{"name":"b","channel":"lounge"}"#.to_owned());
        f.insert(Uuid::from_u128(4).to_string(), "not json".to_owned());
        f.insert(Uuid::from_u128(5).to_string(), r#"{"name":"c"}"#.to_owned());
        f.insert("not a uuid".to_owned(), r#"{"name":"d","channel":"staff"}"#.to_owned());
        let (staff, other) = (Uuid::from_u128(70), Uuid::from_u128(71));
        f.insert(Uuid::from_u128(6).to_string(), json!({ "name": "e", "channel": "older", "room": staff }).to_string());
        f.insert(Uuid::from_u128(7).to_string(), json!({ "name": "f", "channel": "staff", "room": other }).to_string());
        let seat = |n: u128, channel: &str, room: Option<Uuid>| (Uuid::from_u128(n), Seat { channel: channel.to_owned(), room });
        let sorted = |only: Option<Room<'_>>| {
            let mut found = sitting_in(&f, only);
            found.sort_by_key(|(user, _)| *user);
            found
        };
        assert_eq!(sorted(Some(("staff", staff))), vec![seat(2, "staff", Some(staff)), seat(3, "lounge", None), seat(6, "older", Some(staff))], "a seat that does not say its channel is always looked at");
        assert_eq!(sorted(None), vec![seat(2, "staff", None), seat(3, "lounge", None), seat(6, "older", Some(staff)), seat(7, "staff", Some(other))]);
        assert_eq!(Seat::read(r#"{"channel":"staff"}"#), Some(Seat { channel: "staff".to_owned(), room: None }));
        assert_eq!(Seat::read(r#"{"channel":7}"#), None);
        let [here, renamed, away] = [("staff", Some(staff)), ("older", Some(staff)), ("staff", Some(other))].map(|(channel, room)| Seat { channel: channel.to_owned(), room });
        let unknown = |channel: &str| Seat { channel: channel.to_owned(), room: None };
        assert!(!here.left_for(&renamed) && here.left_for(&away));
        assert!(!here.left_for(&unknown("staff")) && here.left_for(&unknown("lounge")));
    }

    #[test]
    fn voiceof_names_the_server_to_drop_from() {
        assert_eq!(server_of("g/lounge"), Some("g"));
        assert_eq!(server_of("dm--a--b/call"), Some("dm--a--b"));
        assert_eq!(server_of("g"), None);
        assert_eq!(server_of("/lounge"), None);
        assert_eq!(server_of(""), None);
    }

    #[test]
    fn a_grant_round_trips() {
        let g = Grant { user_id: Uuid::from_u128(7), name: "a".into(), server: "s".into(), channel: "c".into(), tab: None, at: 1_700_000_000_123 };
        let back: Grant = serde_json::from_str(&json!(g).to_string()).unwrap();
        assert_eq!(back, g);
        assert!(!json!(g).to_string().contains("tab"), "no tab, none said");
        let g = Grant { tab: Some("t1".into()), ..g };
        assert_eq!(json!(g)["tab"], "t1");
        let old: Grant = serde_json::from_str(r#"{"user_id":"00000000-0000-0000-0000-000000000007","name":"a","server":"s","channel":"c"}"#).unwrap();
        assert_eq!(old.tab, None);
        assert_eq!(old.at, 0, "a grant of the older api has no time");
        assert_eq!(json!(g)["at"], 1_700_000_000_123i64);
    }

    #[test]
    fn a_logout_voids_the_grants_made_before_it() {
        assert!(!grant_cut(1000, None), "no cut, every grant redeems");
        assert!(grant_cut(999, Some(1000)));
        assert!(grant_cut(1000, Some(1000)), "the same millisecond is before the cut");
        assert!(!grant_cut(1001, Some(1000)), "a grant made after the logout redeems");
        assert!(grant_cut(0, Some(1000)), "a grant of the older api has no time and is cut");
        assert!(!grant_cut(0, None));
        assert_eq!(cut_of(None), None);
        assert_eq!(cut_of(Some("1700000000123")), Some(1_700_000_000_123));
        assert_eq!(cut_of(Some("junk")), Some(i64::MAX), "a cut that does not read voids every grant");
        assert!(grant_cut(now_ms(), cut_of(Some(""))));
        assert_eq!(cut_key(Uuid::from_u128(7)), "voicecut:00000000-0000-0000-0000-000000000007");
        assert!(CUT_TTL > GRANT_TTL, "the cut outlives every grant made before it");
    }

    #[tokio::test]
    #[ignore]
    async fn a_cut_is_kept_for_a_minute_and_read_back() {
        let mut redis = crate::connect_redis(&std::env::var("REDIS_URL").unwrap_or_else(|_| "redis://127.0.0.1:6379/15".into())).await;
        let user = Uuid::from_u128(rand::random::<u128>());
        assert_eq!(read_cut(&mut redis, user).await.unwrap(), None);
        write_cut(&mut redis, user, 5000).await.unwrap();
        let cut = read_cut(&mut redis, user).await.unwrap();
        assert_eq!(cut, Some(5000));
        assert!(grant_cut(5000, cut) && !grant_cut(5001, cut));
        let ttl: i64 = redis::cmd("TTL").arg(cut_key(user)).query_async(&mut redis).await.unwrap();
        assert!(ttl > GRANT_TTL as i64 && ttl <= CUT_TTL as i64, "ttl {ttl}");
        write_cut(&mut redis, user, 7000).await.unwrap();
        assert_eq!(read_cut(&mut redis, user).await.unwrap(), Some(7000));
        let _: i64 = redis::cmd("DEL").arg(cut_key(user)).query_async(&mut redis).await.unwrap();
    }

    #[test]
    fn a_tab_is_short_and_plain() {
        assert_eq!(tab_of(None).unwrap(), None);
        assert_eq!(tab_of(Some("a1-_Z".into())).unwrap().as_deref(), Some("a1-_Z"));
        assert_eq!(tab_of(Some("x".repeat(64))).unwrap().map(|t| t.len()), Some(64));
        for bad in ["", "a b", "a/b", "é", &"x".repeat(65)] {
            assert_eq!(tab_of(Some(bad.into())).unwrap_err().message(), "bad tab", "{bad:?}");
        }
    }

    #[test]
    fn the_sweep_age_check() {
        let now = 1_795_000_000_000;
        assert!(!stale(Some(now), now));
        assert!(!stale(Some(now - STALE_AFTER), now));
        assert!(stale(Some(now - STALE_AFTER - 1), now));
        assert!(stale(None, now));
        assert!(!stale(Some(now + 5_000), now));
        assert_eq!(beat_of(r#"{"name":"a","beat":12}"#), Some(12));
        assert_eq!(beat_of(r#"{"name":"a"}"#), None);
        assert_eq!(beat_of("not json"), None);
        const { assert!(STALE_AFTER + SWEEP_EVERY <= 60_000) };
    }

    #[test]
    fn a_beat_names_who_it_did_not_find() {
        let peer = |n: u128, server: &str| Peer { user_id: Uuid::from_u128(n), server: server.into(), id: None };
        let peers = [peer(1, "g"), peer(2, " G "), peer(3, "h")];
        assert_eq!(missing(&peers, &[1, 0, 0]), vec![json!({ "user_id": Uuid::from_u128(2), "server": "g" }), json!({ "user_id": Uuid::from_u128(3), "server": "h" })]);
        assert!(missing(&peers, &[1, 1, 1]).is_empty());
    }

    #[test]
    fn a_beat_peer_may_name_its_seat() {
        let user = Uuid::from_u128(7);
        let old: Peer = serde_json::from_value(json!({ "user_id": user, "server": "g" })).unwrap();
        assert_eq!((old.id, beat_seat(old.id).as_str()), (None, ""), "an older voice server names no seat: any field of theirs is beaten");
        let new: Peer = serde_json::from_value(json!({ "user_id": user, "server": "g", "id": 43 })).unwrap();
        assert_eq!((new.id, beat_seat(new.id).as_str()), (Some(43), "43"));
        assert!(BEAT.contains("ARGV[3]"), "the script is given the seat");
    }

    #[test]
    fn logging_out_everywhere_orders_a_disconnect_from_every_room() {
        let user = Uuid::from_u128(7);
        assert_eq!(everywhere_body(user), json!({ "action": "disconnect", "user_id": user, "server": "" }), "no server: a seat voiceof does not name goes too");
    }

    #[tokio::test]
    #[ignore]
    async fn a_beat_keeps_alive_only_the_field_of_the_seat_it_names() {
        let mut redis = crate::connect_redis(&std::env::var("REDIS_URL").unwrap_or_else(|_| "redis://127.0.0.1:6379/15".into())).await;
        let server = format!("beat-{}-{}", std::process::id(), rand::random::<u32>());
        let user = Uuid::from_u128(7);
        let field = |id: Option<u64>| json!(Seated { name: "a".into(), channel: "lounge".into(), seat: 0, since: 10, beat: 2_000, session: 5, id, room: None }).to_string();
        async fn put(redis: &mut crate::timings::Redis, server: &str, user: Uuid, field: &str) {
            let _: i64 = redis::cmd("HSET").arg(voice_key(server)).arg(user.to_string()).arg(field).query_async(redis).await.unwrap();
        }
        async fn beaten(redis: &mut crate::timings::Redis, server: &str, user: Uuid, now: i64, id: Option<u64>) -> (i64, Option<i64>) {
            let found: i64 = redis::cmd("EVAL").arg(BEAT).arg(1).arg(voice_key(server)).arg(user.to_string()).arg(now).arg(beat_seat(id)).query_async(redis).await.unwrap();
            let kept: Option<String> = redis::cmd("HGET").arg(voice_key(server)).arg(user.to_string()).query_async(redis).await.unwrap();
            (found, kept.as_deref().and_then(beat_of))
        }

        assert_eq!(beaten(&mut redis, &server, user, 3_000, Some(43)).await, (0, None), "no field");
        put(&mut redis, &server, user, &field(Some(42))).await;
        assert_eq!(beaten(&mut redis, &server, user, 3_000, Some(43)).await, (0, Some(2_000)), "seat 43 beats and the field is 42's: missing, and its beat is not touched");
        assert_eq!(beaten(&mut redis, &server, user, 4_000, Some(42)).await, (1, Some(4_000)), "its own seat");
        assert_eq!(beaten(&mut redis, &server, user, 5_000, None).await, (1, Some(5_000)), "an older voice server names no seat: as before");
        put(&mut redis, &server, user, &field(None)).await;
        assert_eq!(beaten(&mut redis, &server, user, 6_000, Some(43)).await, (1, Some(6_000)), "a field with no id is anyone's");
        let old: i64 = redis::cmd("EVAL").arg(BEAT).arg(1).arg(voice_key(&server)).arg(user.to_string()).arg(7_000).query_async(&mut redis).await.unwrap();
        assert_eq!(old, 1, "called with no seat argument at all");
        put(&mut redis, &server, user, "not json").await;
        assert_eq!(beaten(&mut redis, &server, user, 8_000, Some(43)).await.0, 0);
        let _: i64 = redis::cmd("DEL").arg(voice_key(&server)).query_async(&mut redis).await.unwrap();
    }

    #[test]
    fn a_seat_says_which_it_is_and_an_older_voice_server_need_not() {
        let user = Uuid::from_u128(7);
        let old: AttachedBody = serde_json::from_value(json!({ "user_id": user, "server": "g", "channel": "lounge", "seat": 2 })).unwrap();
        assert_eq!(old.id, None);
        let new: AttachedBody = serde_json::from_value(json!({ "user_id": user, "server": "g", "channel": "lounge", "seat": 2, "id": 41 })).unwrap();
        assert_eq!(new.id, Some(41));
        let s = Seated { name: "a".into(), channel: "lounge".into(), seat: 2, since: 10, beat: 20, session: 5, id: new.id, room: None };
        assert_eq!(json!(s)["id"], 41);
        let back: Seated = serde_json::from_str(&json!(s).to_string()).unwrap();
        assert_eq!(back, s);
        let before: Seated = serde_json::from_str(r#"{"name":"a","channel":"lounge","seat":2,"since":10,"beat":20,"session":5}"#).unwrap();
        assert_eq!(before.id, None, "a field an older api wrote still reads");

        let old: LeftBody = serde_json::from_value(json!({ "user_id": user, "server": "g" })).unwrap();
        assert_eq!(seats_of(old.id, &old.took), None, "no seat named: whatever field is there goes, as before");
        let new: LeftBody = serde_json::from_value(json!({ "user_id": user, "server": "g", "id": 41 })).unwrap();
        assert_eq!(seats_of(new.id, &new.took), Some(vec![41]));
        let heir: LeftBody = serde_json::from_value(json!({ "user_id": user, "server": "g", "id": 41, "took": [40, 38] })).unwrap();
        assert_eq!(seats_of(heir.id, &heir.took), Some(vec![41, 40, 38]));
    }

    #[test]
    fn what_a_leave_may_take() {
        assert_eq!(Take::Any.args(), (String::new(), String::new(), String::new()));
        assert_eq!(Take::Stale(1500).args(), ("1500".to_owned(), String::new(), String::new()));
        assert_eq!(Take::Seats(&[41, 40]).args(), (String::new(), "41,40".to_owned(), String::new()));
        assert_eq!(Take::Session(7).args(), (String::new(), String::new(), "7".to_owned()));
        assert!(Take::Session(7).kept(None) && Take::Session(7).kept(Some("")) && !Take::Session(7).kept(Some("{}")));
        assert!(Take::Seats(&[41]).kept(Some("")), "the field is a newer seat's: nothing left, no session closed");
        assert!(!Take::Seats(&[41]).kept(Some("{}")) && !Take::Seats(&[41]).kept(None));
        assert!(Take::Stale(1500).kept(None) && !Take::Stale(1500).kept(Some("{}")));
        assert!(!Take::Any.kept(None) && !Take::Any.kept(Some("{}")));
    }

    #[tokio::test]
    #[ignore]
    async fn a_left_takes_only_its_own_seats_field() {
        let mut redis = crate::connect_redis(&std::env::var("REDIS_URL").unwrap_or_else(|_| "redis://127.0.0.1:6379/15".into())).await;
        let server = format!("take-{}-{}", std::process::id(), rand::random::<u32>());
        let user = Uuid::from_u128(7);
        let field = |id: Option<u64>| json!(Seated { name: "a".into(), channel: "lounge".into(), seat: 0, since: 10, beat: 2_000, session: 5, id, room: None }).to_string();
        async fn put(redis: &mut crate::timings::Redis, server: &str, user: Uuid, field: &str) {
            let _: i64 = redis::cmd("HSET").arg(voice_key(server)).arg(user.to_string()).arg(field).query_async(redis).await.unwrap();
        }
        async fn there(redis: &mut crate::timings::Redis, server: &str, user: Uuid) -> bool {
            redis::cmd("HEXISTS").arg(voice_key(server)).arg(user.to_string()).query_async(redis).await.unwrap()
        }

        assert_eq!(take_field(&mut redis, &server, user, Take::Seats(&[41])).await.unwrap(), None, "no field");
        put(&mut redis, &server, user, &field(Some(42))).await;
        let late = take_field(&mut redis, &server, user, Take::Seats(&[41, 40])).await.unwrap();
        assert!(Take::Seats(&[41, 40]).kept(late.as_deref()) && there(&mut redis, &server, user).await, "a late left leaves a newer seat's field: {late:?}");
        assert_eq!(take_field(&mut redis, &server, user, Take::Seats(&[4])).await.unwrap().as_deref(), Some(""), "42 is not 4");
        assert_eq!(take_field(&mut redis, &server, user, Take::Stale(2_000)).await.unwrap(), None, "the sweep's check still holds");
        assert_eq!(take_field(&mut redis, &server, user, Take::Seats(&[43, 42])).await.unwrap(), Some(field(Some(42))), "a seat takes the field of one it replaced");
        assert!(!there(&mut redis, &server, user).await);

        put(&mut redis, &server, user, &field(Some(42))).await;
        assert_eq!(take_field(&mut redis, &server, user, Take::Seats(&[42])).await.unwrap(), Some(field(Some(42))), "its own");
        put(&mut redis, &server, user, &field(None)).await;
        assert_eq!(take_field(&mut redis, &server, user, Take::Seats(&[41])).await.unwrap(), Some(field(None)), "a field an older api or voice server wrote names no seat and goes");
        put(&mut redis, &server, user, "not json").await;
        assert_eq!(take_field(&mut redis, &server, user, Take::Seats(&[41])).await.unwrap().as_deref(), Some("not json"));
        put(&mut redis, &server, user, &field(Some(42))).await;
        assert_eq!(take_field(&mut redis, &server, user, Take::Stale(2_001)).await.unwrap(), Some(field(Some(42))), "the sweep takes any seat's stale field");
        put(&mut redis, &server, user, &field(Some(42))).await;
        assert_eq!(take_field(&mut redis, &server, user, Take::Any).await.unwrap(), Some(field(Some(42))), "an older voice server's left, a kick, a move");
        assert!(!there(&mut redis, &server, user).await);
    }

    #[tokio::test]
    #[ignore]
    async fn a_leave_whose_session_write_fails_still_forgets_voiceof_and_tells_the_room() {
        let mut redis = crate::connect_redis(&std::env::var("REDIS_URL").unwrap_or_else(|_| "redis://127.0.0.1:6379/15".into())).await;
        let down = sqlx::postgres::PgPoolOptions::new()
            .acquire_timeout(std::time::Duration::from_secs(1))
            .connect_lazy("postgres://nobody@127.0.0.1:1/none")
            .unwrap();
        let server = format!("leave-{}-{}", std::process::id(), rand::random::<u32>());
        let user = Uuid::from_u128(rand::random());
        let field = json!(Seated { name: "a".into(), channel: "lounge".into(), seat: 0, since: 10, beat: 2_000, session: 5, id: Some(42), room: None }).to_string();
        let _: i64 = redis::cmd("HSET").arg(voice_key(&server)).arg(user.to_string()).arg(&field).query_async(&mut redis).await.unwrap();
        let _: () = redis::cmd("SET").arg(voiceof_key(user)).arg(format!("{server}/lounge")).query_async(&mut redis).await.unwrap();
        let told = std::sync::Mutex::new(Vec::new());
        let tell = |_: Option<Uuid>, left: Value| {
            told.lock().unwrap().push(left);
            std::future::ready(())
        };

        let left = leave_seat(&mut redis, &down, &server, user, Take::Seats(&[42]), tell).await;
        assert!(matches!(left, Ok(true)), "the seat is gone whatever the database says: {:?}", left.err().map(|e| e.message().to_owned()));
        assert_eq!(*told.lock().unwrap(), [json!({ "who": "a", "uid": user, "channel": "lounge" })], "the room hears voice_left");
        let voiceof: Option<String> = redis::cmd("GET").arg(voiceof_key(user)).query_async(&mut redis).await.unwrap();
        assert_eq!(voiceof, None, "and they are free to join again");
        let there: bool = redis::cmd("HEXISTS").arg(voice_key(&server)).arg(user.to_string()).query_async(&mut redis).await.unwrap();
        assert!(!there);

        assert!(leave_seat(&mut redis, &down, &server, user, Take::Any, tell).await.is_err(), "no field taken: the error is the answer, and a retry loses nothing");
        assert_eq!(told.lock().unwrap().len(), 1);
    }

    #[tokio::test]
    #[ignore]
    async fn a_seat_that_sits_muted_puts_a_forgotten_mute_back() {
        let mut redis = crate::connect_redis(&std::env::var("REDIS_URL").unwrap_or_else(|_| "redis://127.0.0.1:6379/15".into())).await;
        let server = format!("mute-{}-{}", std::process::id(), rand::random::<u32>());
        let user = Uuid::from_u128(7);
        let member = |redis: &mut crate::timings::Redis| {
            let mut redis = redis.clone();
            let key = muted_key(&server);
            async move { redis::cmd("SISMEMBER").arg(key).arg(user.to_string()).query_async::<bool>(&mut redis).await.unwrap() }
        };
        assert!(!member(&mut redis).await);
        assert!(keep_muted(&mut redis, &server, user).await.unwrap(), "redis forgot the set: the seat's word puts them back");
        assert!(member(&mut redis).await);
        assert!(!keep_muted(&mut redis, &server, user).await.unwrap(), "already there");
        let _: i64 = redis::cmd("DEL").arg(muted_key(&server)).query_async(&mut redis).await.unwrap();
    }

    #[tokio::test]
    #[ignore]
    async fn a_take_forgets_voiceof_only_when_it_names_the_taken_seats_channel() {
        let mut redis = crate::connect_redis(&std::env::var("REDIS_URL").unwrap_or_else(|_| "redis://127.0.0.1:6379/15".into())).await;
        let server = format!("takeof-{}-{}", std::process::id(), rand::random::<u32>());
        let user = Uuid::from_u128(rand::random());
        let field = json!(Seated { name: "a".into(), channel: "lounge".into(), seat: 0, since: 10, beat: 2_000, session: 5, id: Some(41), room: None }).to_string();
        async fn seat(redis: &mut crate::timings::Redis, server: &str, user: Uuid, field: &str, voiceof: &str) {
            let _: i64 = redis::cmd("HSET").arg(voice_key(server)).arg(user.to_string()).arg(field).query_async(redis).await.unwrap();
            let _: () = redis::cmd("SET").arg(voiceof_key(user)).arg(voiceof).query_async(redis).await.unwrap();
        }
        async fn voiceof(redis: &mut crate::timings::Redis, user: Uuid) -> Option<String> {
            redis::cmd("GET").arg(voiceof_key(user)).query_async(redis).await.unwrap()
        }

        seat(&mut redis, &server, user, &field, &format!("{server}/lounge")).await;
        assert_eq!(take_field(&mut redis, &server, user, Take::Seats(&[40])).await.unwrap().as_deref(), Some(""), "not its seat");
        assert_eq!(voiceof(&mut redis, user).await, Some(format!("{server}/lounge")), "a take that takes nothing forgets nothing");
        assert_eq!(take_field(&mut redis, &server, user, Take::Stale(2_000)).await.unwrap(), None);
        assert_eq!(voiceof(&mut redis, user).await, Some(format!("{server}/lounge")));
        assert_eq!(take_field(&mut redis, &server, user, Take::Seats(&[41])).await.unwrap(), Some(field.clone()));
        assert_eq!(voiceof(&mut redis, user).await, None, "the field and voiceof go in the one script");

        for elsewhere in [format!("{server}/hall"), format!("other-{server}/lounge")] {
            seat(&mut redis, &server, user, &field, &elsewhere).await;
            assert_eq!(take_field(&mut redis, &server, user, Take::Any).await.unwrap(), Some(field.clone()));
            assert_eq!(voiceof(&mut redis, user).await, Some(elsewhere), "voiceof that names another seat stays");
        }
        seat(&mut redis, &server, user, "not json", &format!("{server}/lounge")).await;
        assert_eq!(take_field(&mut redis, &server, user, Take::Any).await.unwrap().as_deref(), Some("not json"));
        assert_eq!(voiceof(&mut redis, user).await, Some(format!("{server}/lounge")), "a field that names no channel forgets nothing");
        let _: i64 = redis::cmd("DEL").arg(voiceof_key(user)).query_async(&mut redis).await.unwrap();
    }

    #[tokio::test]
    #[ignore]
    async fn a_leave_that_overlaps_the_next_seat_leaves_that_seat_alone() {
        use crate::auth::tests::{row, test_db};
        let mut redis = crate::connect_redis(&std::env::var("REDIS_URL").unwrap_or_else(|_| "redis://127.0.0.1:6379/15".into())).await;
        let pool = test_db().await;
        let group = format!("vl{}-{}", std::process::id(), rand::random::<u16>());
        let user = row(&pool, &format!("{group}-a"), Some("h")).await;
        sqlx::query("INSERT INTO groups (name, badge, color) VALUES ($1, 'VLG', '#5865f2')").bind(&group).execute(&pool).await.unwrap();
        sqlx::query("INSERT INTO channels (server, name, kind) VALUES ($1, 'lounge', 'voice')").bind(&group).execute(&pool).await.unwrap();
        let open = |pool: &sqlx::PgPool| {
            let (pool, group) = (pool.clone(), group.clone());
            async move {
                sqlx::query_scalar::<_, i64>("INSERT INTO voice_sessions (server, channel, user_id) VALUES ($1, 'lounge', $2) RETURNING id")
                    .bind(&group)
                    .bind(user)
                    .fetch_one(&pool)
                    .await
                    .unwrap()
            }
        };
        let is_open = |pool: &sqlx::PgPool, id: i64| {
            let pool = pool.clone();
            async move { sqlx::query_scalar::<_, bool>("SELECT left_at IS NULL FROM voice_sessions WHERE id = $1").bind(id).fetch_one(&pool).await.unwrap() }
        };
        let field = |session: i64, id: u64| json!(Seated { name: "a".into(), channel: "lounge".into(), seat: 0, since: 10, beat: 2_000, session, id: Some(id), room: None }).to_string();
        let told = std::sync::Mutex::new(Vec::new());
        let tell = |_: Option<Uuid>, left: Value| {
            told.lock().unwrap().push(left);
            std::future::ready(())
        };
        async fn seat(redis: &mut crate::timings::Redis, server: &str, user: Uuid, field: &str) {
            let _: i64 = redis::cmd("HSET").arg(voice_key(server)).arg(user.to_string()).arg(field).query_async(redis).await.unwrap();
            let _: () = redis::cmd("SET").arg(voiceof_key(user)).arg(format!("{server}/lounge")).query_async(redis).await.unwrap();
        }

        let first = open(&pool).await;
        seat(&mut redis, &group, user, &field(first, 41)).await;
        let taken = take_field(&mut redis, &group, user, Take::Seats(&[41])).await.unwrap().expect("its own field");
        let second = open(&pool).await;
        seat(&mut redis, &group, user, &field(second, 42)).await;
        after_take(&mut redis, &pool, &group, user, &taken, tell).await;

        assert!(told.lock().unwrap().is_empty(), "no voice_left after the next seat's voice");
        let voiceof: Option<String> = redis::cmd("GET").arg(voiceof_key(user)).query_async(&mut redis).await.unwrap();
        assert_eq!(voiceof, Some(format!("{group}/lounge")), "the next seat's voiceof stays");
        assert!(!is_open(&pool, first).await, "the taken seat's session is closed");
        assert!(is_open(&pool, second).await, "the next seat's session stays open");

        assert!(matches!(leave_seat(&mut redis, &pool, &group, user, Take::Seats(&[42]), tell).await, Ok(true)));
        assert_eq!(*told.lock().unwrap(), [json!({ "who": "a", "uid": user, "channel": "lounge" })]);
        assert!(!is_open(&pool, second).await);
        let voiceof: Option<String> = redis::cmd("GET").arg(voiceof_key(user)).query_async(&mut redis).await.unwrap();
        assert_eq!(voiceof, None);

        sqlx::query("DELETE FROM groups WHERE name = $1").bind(&group).execute(&pool).await.unwrap();
        sqlx::query("DELETE FROM users WHERE id = $1").bind(user).execute(&pool).await.unwrap();
    }

    #[test]
    fn the_sweeps_index_is_no_servers_seat_hash() {
        assert_ne!(SERVERS_KEY, voice_key("servers"));
        assert_eq!(OLD_SERVERS_KEY, voice_key("servers"), "the key it left is one a group can have");
        let tail = SERVERS_KEY.strip_prefix("voice:").unwrap();
        assert!(!crate::valid_name(tail), "no group can be keyed {tail}");
        assert_ne!(SERVERS_KEY, muted_key(tail));
    }

    #[tokio::test]
    #[ignore]
    async fn the_sweep_reads_the_old_index_too_and_a_group_keyed_servers_does_not_stop_it() {
        let mut redis = crate::connect_redis(&std::env::var("REDIS_URL").unwrap_or_else(|_| "redis://127.0.0.1:6379/15".into())).await;
        let (old, new) = (format!("swo-{}-{}", std::process::id(), rand::random::<u32>()), format!("swn-{}-{}", std::process::id(), rand::random::<u32>()));
        async fn member(redis: &mut crate::timings::Redis, key: &str, server: &str) -> bool {
            redis::cmd("SISMEMBER").arg(key).arg(server).query_async(redis).await.unwrap()
        }
        let _: i64 = redis::cmd("DEL").arg(OLD_SERVERS_KEY).query_async(&mut redis).await.unwrap();
        let _: i64 = redis::cmd("SADD").arg(OLD_SERVERS_KEY).arg(&old).query_async(&mut redis).await.unwrap();
        let _: i64 = redis::cmd("SADD").arg(SERVERS_KEY).arg(&new).arg(&old).query_async(&mut redis).await.unwrap();
        let servers = swept_servers(&mut redis).await.unwrap();
        assert_eq!(servers.iter().filter(|s| **s == old).count(), 1, "named by both, swept once");
        assert!(servers.contains(&new));

        let _: i64 = redis::cmd("HSET").arg(voice_key(&old)).arg("u").arg("{}").query_async(&mut redis).await.unwrap();
        assert_eq!(forget_if_empty(&mut redis, &old).await.unwrap(), 0, "someone is still in");
        assert!(member(&mut redis, OLD_SERVERS_KEY, &old).await);
        let _: i64 = redis::cmd("DEL").arg(voice_key(&old)).query_async(&mut redis).await.unwrap();
        assert_eq!(forget_if_empty(&mut redis, &old).await.unwrap(), 2, "the old set drains with the new");
        assert!(!member(&mut redis, OLD_SERVERS_KEY, &old).await && !member(&mut redis, SERVERS_KEY, &old).await);

        let _: i64 = redis::cmd("DEL").arg(OLD_SERVERS_KEY).query_async(&mut redis).await.unwrap();
        let _: i64 = redis::cmd("HSET").arg(voice_key("servers")).arg("u").arg("{}").query_async(&mut redis).await.unwrap();
        assert!(swept_servers(&mut redis).await.unwrap().contains(&new), "a seat hash at the old key is not an index and not an error");
        assert_eq!(forget_if_empty(&mut redis, &new).await.unwrap(), 1);
        let _: i64 = redis::cmd("DEL").arg(voice_key("servers")).query_async(&mut redis).await.unwrap();
    }

    #[tokio::test(start_paused = true)]
    async fn an_order_is_tried_again_while_the_voice_server_is_down() {
        async fn run(tries: usize, answers: &[Asked]) -> (Asked, usize) {
            let asked = std::cell::Cell::new(0);
            let got = insist(tries, &ORDER_BACKOFF, || {
                let n = asked.get();
                asked.set(n + 1);
                std::future::ready(answers[n.min(answers.len() - 1)])
            })
            .await;
            (got, asked.get())
        }
        assert_eq!(run(ORDER_TRIES, &[Asked::Down, Asked::Down, Asked::Done(Some(2))]).await, (Asked::Done(Some(2)), 3));
        assert_eq!(run(ORDER_TRIES, &[Asked::Down]).await, (Asked::Down, ORDER_TRIES), "it gives up");
        assert_eq!(run(ORDER_TRIES, &[Asked::Done(None)]).await, (Asked::Done(None), 1));
        assert_eq!(run(ORDER_TRIES, &[Asked::Refused, Asked::Done(None)]).await, (Asked::Refused, 1), "a 4xx is its answer");
        assert_eq!(run(ORDER_TRIES, &[Asked::Off]).await, (Asked::Off, 1));
        assert_eq!(run(tries_for(false), &[Asked::Down, Asked::Done(None)]).await, (Asked::Down, 1), "nobody seated: asked once");
        assert_eq!(tries_for(true), ORDER_TRIES);
        let started = tokio::time::Instant::now();
        run(ORDER_TRIES, &[Asked::Down]).await;
        assert_eq!(started.elapsed().as_millis(), u128::from(ORDER_BACKOFF.iter().sum::<u64>()));
    }

    #[test]
    fn an_order_that_did_not_arrive_is_an_error_only_for_someone_seated() {
        for lost in [Asked::Down, Asked::Refused] {
            assert!(unreached(lost, true), "{lost:?}");
            assert!(!unreached(lost, false), "a down voice server blocks nothing nobody sits in: {lost:?}");
        }
        for fine in [Asked::Done(Some(1)), Asked::Done(None), Asked::Off] {
            assert!(!unreached(fine, true) && !unreached(fine, false), "{fine:?}");
        }
        assert_eq!(Asked::Done(Some(3)).seats(), Some(3));
        assert_eq!(Asked::Down.seats(), None);
        let refused = no_answer();
        assert_eq!((refused.0, refused.message()), (StatusCode::BAD_GATEWAY, "voice server did not answer"));
    }

    #[tokio::test]
    #[ignore]
    async fn a_mute_the_voice_server_never_heard_is_put_back() {
        let mut redis = crate::connect_redis(&std::env::var("REDIS_URL").unwrap_or_else(|_| "redis://127.0.0.1:6379/15".into())).await;
        let server = format!("unmute-{}-{}", std::process::id(), rand::random::<u32>());
        let user = Uuid::from_u128(7);
        async fn muted(redis: &mut crate::timings::Redis, server: &str, user: Uuid) -> bool {
            redis::cmd("SISMEMBER").arg(muted_key(server)).arg(user.to_string()).query_async(redis).await.unwrap()
        }
        assert!(set_muted(&mut redis, &server, user, true).await.unwrap());
        assert!(!set_muted(&mut redis, &server, user, true).await.unwrap(), "already muted: nothing to undo");
        assert!(muted(&mut redis, &server, user).await);
        assert!(set_muted(&mut redis, &server, user, false).await.unwrap());
        assert!(!muted(&mut redis, &server, user).await);
        assert!(!set_muted(&mut redis, &server, user, false).await.unwrap());
    }

    #[test]
    fn an_attached_may_say_the_seat_is_muted() {
        let user = Uuid::from_u128(7);
        let old: AttachedBody = serde_json::from_value(json!({ "user_id": user, "server": "g", "channel": "lounge", "seat": 2, "id": 41 })).unwrap();
        assert_eq!(old.muted, None, "an older voice server does not say");
        let new: AttachedBody = serde_json::from_value(json!({ "user_id": user, "server": "g", "channel": "lounge", "seat": 2, "id": 41, "muted": true })).unwrap();
        assert_eq!(new.muted, Some(true));
        let not: AttachedBody = serde_json::from_value(json!({ "user_id": user, "server": "g", "channel": "lounge", "seat": 2, "muted": false })).unwrap();
        assert_eq!(not.muted, Some(false));
    }

    #[test]
    fn in_voice_elsewhere_and_refusals_that_unseat() {
        assert_eq!(elsewhere(Some("g/lounge"), "g/lounge"), None);
        assert_eq!(elsewhere(Some("g/lounge"), "g/back"), Some("g/lounge"));
        assert_eq!(elsewhere(Some("h/lounge"), "g/lounge"), Some("h/lounge"));
        assert_eq!(elsewhere(None, "g/lounge"), None);
        assert!(unwelcome(StatusCode::FORBIDDEN) && unwelcome(StatusCode::NOT_FOUND));
        for transient in [StatusCode::BAD_REQUEST, StatusCode::CONFLICT, StatusCode::INTERNAL_SERVER_ERROR, StatusCode::SERVICE_UNAVAILABLE] {
            assert!(!unwelcome(transient), "{transient}");
        }
    }

    #[test]
    fn a_seated_field_counts_and_beats() {
        let s = Seated { name: "a".into(), channel: "lounge".into(), seat: 3, since: 10, beat: 20, session: 5, id: None, room: None };
        let field = json!(s).to_string();
        assert!(!field.contains("\"id\""), "an older voice server names no seat, and none is kept");
        assert_eq!(beat_of(&field), Some(20));
        let mut f = HashMap::new();
        f.insert(Uuid::from_u128(2).to_string(), field);
        assert_eq!(others_in(&f, "lounge", Uuid::from_u128(1)), 1);
    }

    async fn sit(s: &AppState, group: &str, user: Uuid, since: i64) {
        let seated = Seated { name: "sat".into(), channel: "lounge".into(), seat: 0, since, beat: since, session: 0, id: None, room: None };
        let () = redis::pipe()
            .cmd("HSET")
            .arg(voice_key(group))
            .arg(user.to_string())
            .arg(json!(seated).to_string())
            .ignore()
            .cmd("SET")
            .arg(voiceof_key(user))
            .arg(format!("{group}/lounge"))
            .ignore()
            .query_async(&mut s.redis.clone())
            .await
            .unwrap();
    }

    pub(crate) async fn seat(redis: &crate::timings::Redis, group: &str, channel: &str, room: Option<Uuid>, user: Uuid) {
        let mut seated = json!({ "name": "sat", "channel": channel, "seat": 0, "since": now_ms(), "beat": now_ms(), "session": 0 });
        if let Some(room) = room {
            seated["room"] = json!(room);
        }
        let () = redis::pipe()
            .cmd("HSET")
            .arg(voice_key(group))
            .arg(user.to_string())
            .arg(seated.to_string())
            .ignore()
            .cmd("SET")
            .arg(voiceof_key(user))
            .arg(format!("{group}/{channel}"))
            .ignore()
            .query_async(&mut redis.clone())
            .await
            .unwrap();
    }

    pub(crate) async fn unseat(redis: &crate::timings::Redis, group: &str, user: Uuid) {
        let () = redis::pipe().cmd("HDEL").arg(voice_key(group)).arg(user.to_string()).ignore().cmd("DEL").arg(voiceof_key(user)).ignore().query_async(&mut redis.clone()).await.unwrap();
    }

    pub(crate) async fn seats(redis: &crate::timings::Redis, group: &str) -> HashMap<Uuid, String> {
        let fields: HashMap<String, String> = redis::cmd("HGETALL").arg(voice_key(group)).query_async(&mut redis.clone()).await.unwrap();
        fields.iter().filter_map(|(user, field)| Some((Uuid::parse_str(user).ok()?, Seat::read(field)?.channel))).collect()
    }

    async fn stands(s: &AppState, group: &str, user: Uuid) -> bool {
        for _ in 0..60 {
            if !has_seat(s, group, user).await {
                return true;
            }
            tokio::time::sleep(std::time::Duration::from_millis(50)).await;
        }
        false
    }

    pub(crate) fn voice_ear() -> &'static std::sync::Mutex<Vec<Value>> {
        static HEARD: OnceLock<std::sync::Mutex<Vec<Value>>> = OnceLock::new();
        HEARD.get_or_init(|| {
            let listener = std::net::TcpListener::bind(voice_url().trim_start_matches("http://")).expect("VOICE_URL: a free local address, this test answers there");
            listener.set_nonblocking(true).unwrap();
            let app = Router::new().route(
                "/internal/voice",
                post(|Json(order): Json<Value>| async move {
                    voice_ear().lock().unwrap().push(order);
                    Json(json!({ "seats": 1 }))
                }),
            );
            std::thread::spawn(move || {
                let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
                rt.block_on(async move { axum::serve(tokio::net::TcpListener::from_std(listener).unwrap(), app).await.unwrap() });
            });
            std::sync::Mutex::default()
        })
    }

    async fn sight_room<const N: usize>(s: &AppState, who: [&str; N]) -> (String, Uuid, [Uuid; N]) {
        let group = format!("sa{}", rand::random::<u32>());
        sqlx::query("INSERT INTO groups (name, badge, color) VALUES ($1, 'SA', '#5865f2')").bind(&group).execute(&s.db).await.unwrap();
        sqlx::query("INSERT INTO channels (server, name, kind) VALUES ($1, 'lounge', 'voice')").bind(&group).execute(&s.db).await.unwrap();
        let role: Uuid = sqlx::query_scalar("INSERT INTO roles (group_name, name, color, perms) VALUES ($1, 'staff', '#5865f2', 0) RETURNING id").bind(&group).fetch_one(&s.db).await.unwrap();
        sqlx::query("INSERT INTO channel_roles (server, channel, role_id) VALUES ($1, 'lounge', $2)").bind(&group).bind(role).execute(&s.db).await.unwrap();
        let mut people = [Uuid::nil(); N];
        for (person, who) in people.iter_mut().zip(who) {
            let name = format!("{group}-{who}");
            *person = crate::auth::tests::row(&s.db, &name, None).await;
            sqlx::query("INSERT INTO memberships (name, group_name, user_id, owner) VALUES ($1, $2, $3, false)").bind(&name).bind(&group).bind(*person).execute(&s.db).await.unwrap();
            sit(s, &group, *person, now_ms()).await;
        }
        (group, role, people)
    }

    async fn clear_sight_room(s: &AppState, group: &str, people: &[Uuid]) {
        sqlx::query("DELETE FROM groups WHERE name = $1").bind(group).execute(&s.db).await.unwrap();
        sqlx::query("DELETE FROM users WHERE id = ANY($1)").bind(people).execute(&s.db).await.unwrap();
        let mut keys = redis::cmd("DEL");
        keys.arg(voice_key(group));
        for user in people {
            keys.arg(voiceof_key(*user));
        }
        keys.arg(sight_turn_key(group));
        let _: i64 = keys.query_async(&mut s.redis.clone()).await.unwrap();
        let _: i64 = redis::cmd("HDEL").arg(UNANSWERED).arg(group).query_async(&mut s.redis.clone()).await.unwrap();
    }

    async fn redis_apart(number: u8) -> crate::timings::Redis {
        let mut url = url::Url::parse(&std::env::var("REDIS_URL").unwrap_or_else(|_| "redis://127.0.0.1:6379/15".into())).unwrap();
        url.set_path(&number.to_string());
        crate::connect_redis(url.as_str()).await
    }

    async fn only_channel(db: &sqlx::PgPool, group: &str) -> Uuid {
        sqlx::query_scalar("SELECT uid FROM channels WHERE server = $1").bind(group).fetch_one(db).await.unwrap()
    }

    async fn hold(db: &sqlx::PgPool, role: Uuid, user: Uuid) {
        sqlx::query("INSERT INTO role_members (role_id, user_id) VALUES ($1, $2)").bind(role).bind(user).execute(db).await.unwrap();
    }

    async fn narrow(db: &sqlx::PgPool, wait: std::time::Duration) -> sqlx::PgPool {
        crate::db_pool::options().max_connections(1).acquire_timeout(wait).connect_with(db.connect_options().as_ref().clone()).await.unwrap()
    }

    async fn blind(db: &sqlx::PgPool) -> (sqlx::PgPool, std::sync::Arc<std::sync::atomic::AtomicUsize>) {
        let asks = std::sync::Arc::<std::sync::atomic::AtomicUsize>::default();
        let count = asks.clone();
        let nowhere = db.connect_options().as_ref().clone().options([("search_path", "pg_temp")]);
        let pool = crate::db_pool::options()
            .max_connections(1)
            .before_acquire(move |_, _| {
                count.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                Box::pin(std::future::ready(Ok(true)))
            })
            .connect_with(nowhere)
            .await
            .unwrap();
        (pool, asks)
    }

    #[tokio::test]
    #[ignore]
    async fn sight_the_database_could_not_tell_is_asked_again() {
        use std::time::Duration;

        assert!(secret().is_some(), "VOICE_SECRET: any words");
        let heard = voice_ear();
        let db = crate::auth::tests::test_db().await;
        let mut s = crate::test_state(db.clone(), crate::shield::Config::default()).await;
        let (group, role, people) = sight_room(&s, ["holds", "lost", "again"]).await;
        let [holds, lost, again] = people;
        hold(&db, role, holds).await;

        let busy = narrow(&db, Duration::from_secs(2)).await;
        let held = busy.acquire().await.unwrap();
        s.db = busy.clone();
        let lounge = only_channel(&db, &group).await;
        drop_unseeing(&s, &group, Some(("lounge", lounge))).await;
        for user in &people {
            assert!(has_seat(&s, &group, *user).await, "nobody goes on a guess");
        }
        hold(&db, role, again).await;
        drop(held);
        let mut gone = false;
        for _ in 0..10 {
            gone = gone || stands(&s, &group, lost).await;
        }
        assert!(gone, "sight is asked again until the database answers");
        s.db = db.clone();
        drop_unseeing(&s, &group, None).await;
        assert!(has_seat(&s, &group, holds).await && has_seat(&s, &group, again).await, "who sees the channel keeps the seat");
        let ours: Vec<Value> = heard.lock().unwrap().iter().filter(|order| order["server"] == group.as_str()).cloned().collect();
        assert_eq!(ours, [order_body(Order::Disconnect, lost, &group, None)]);
        clear_sight_room(&s, &group, &people).await;
    }

    fn from_voice() -> HeaderMap {
        let mut headers = HeaderMap::new();
        headers.insert("x-voice-secret", HeaderValue::from_static(secret().expect("VOICE_SECRET: any words")));
        headers
    }

    async fn attach(s: AppState, group: String, user: Uuid, id: u64) -> Result<i64, StatusCode> {
        let body = AttachedBody { user_id: user, server: group, channel: "lounge".into(), seat: 0, id: Some(id), muted: None };
        attached(State(s), from_voice(), Ok(Json(body))).await.map(|Json(done)| done["session"].as_i64().unwrap()).map_err(|e| e.0)
    }

    async fn waits_for(db: &sqlx::PgPool, pid: i32) -> bool {
        for _ in 0..100 {
            let waits: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid)))").bind(pid).fetch_one(db).await.unwrap();
            if waits {
                return true;
            }
            tokio::time::sleep(std::time::Duration::from_millis(10)).await;
        }
        false
    }

    #[tokio::test]
    #[ignore]
    async fn a_join_asks_for_the_channel_once_more_after_the_seat_is_written() {
        assert!(secret().is_some(), "VOICE_SECRET: any words");
        let heard = voice_ear();
        let db = crate::auth::tests::test_db().await;
        let aside = crate::auth::tests::test_db().await;
        let s = crate::test_state(db.clone(), crate::shield::Config::default()).await;
        let (group, role, people) = sight_room(&s, ["one", "two", "three", "four"]).await;
        let other: Uuid = sqlx::query_scalar("INSERT INTO roles (group_name, name, color, perms) VALUES ($1, 'other', '#5865f2', 0) RETURNING id").bind(&group).fetch_one(&db).await.unwrap();
        let uid = only_channel(&db, &group).await;
        for user in people {
            unseat(&s.redis, &group, user).await;
        }
        let mut wrong = Vec::new();
        for (id, (user, change)) in people.into_iter().zip(["nothing", "the person's roles", "the member", "the channel's roles"]).enumerate() {
            hold(&db, role, user).await;
            let mut busy = aside.begin().await.unwrap();
            let pid: i32 = sqlx::query_scalar("SELECT pg_backend_pid()").fetch_one(&mut *busy).await.unwrap();
            sqlx::query("SELECT 1 FROM users WHERE id = $1 FOR UPDATE").bind(user).execute(&mut *busy).await.unwrap();
            let join = tokio::spawn(attach(s.clone(), group.clone(), user, id as u64));
            assert!(waits_for(&aside, pid).await, "{change}: the join waits before its seat is written");
            assert!(!has_seat(&s, &group, user).await, "{change}: no seat yet");
            match change {
                "the person's roles" => {
                    sqlx::query("DELETE FROM role_members WHERE role_id = $1 AND user_id = $2").bind(role).bind(user).execute(&db).await.unwrap();
                }
                "the member" => {
                    sqlx::query("DELETE FROM memberships WHERE group_name = $1 AND user_id = $2").bind(&group).bind(user).execute(&db).await.unwrap();
                }
                "the channel's roles" => {
                    sqlx::query("UPDATE channel_roles SET role_id = $2 WHERE server = $1").bind(&group).bind(other).execute(&db).await.unwrap();
                }
                _ => {}
            }
            drop_unseeing(&s, &group, Some(("lounge", uid))).await;
            busy.rollback().await.unwrap();
            let joined = join.await.unwrap();
            let sits = has_seat(&s, &group, user).await;
            let of: Option<String> = redis::cmd("GET").arg(voiceof_key(user)).query_async(&mut s.redis.clone()).await.unwrap();
            let open: i64 = sqlx::query_scalar("SELECT count(*) FROM voice_sessions WHERE user_id = $1 AND left_at IS NULL").bind(user).fetch_one(&db).await.unwrap();
            let stays = change == "nothing";
            if joined.is_ok() != stays || joined.is_err_and(|status| !unwelcome(status)) || sits != stays || of.is_some() != stays || (open == 1) != stays {
                wrong.push(format!("{change}: answered {joined:?}, sits {sits}, voiceof {of:?}, {open} open"));
            }
        }
        assert!(wrong.is_empty(), "{}", wrong.join("\n"));
        assert!(!heard.lock().unwrap().iter().any(|order| people[1..].iter().any(|user| order["user_id"] == json!(user))), "the answer is the word that lets the seat go");
        clear_sight_room(&s, &group, &people).await;
    }

    #[tokio::test]
    #[ignore]
    async fn the_second_look_of_a_join_takes_its_own_seat_only() {
        assert!(secret().is_some(), "VOICE_SECRET: any words");
        let heard = voice_ear();
        let db = crate::auth::tests::test_db().await;
        let s = crate::test_state(db.clone(), crate::shield::Config::default()).await;
        let (group, role, people) = sight_room(&s, ["sat"]).await;
        let [user] = people;
        let uid = only_channel(&db, &group).await;
        let sits = |session: i64| {
            let field = json!(Seated { name: "sat".into(), channel: "lounge".into(), seat: 0, since: now_ms(), beat: now_ms(), session, id: Some(3), room: Some(uid) }).to_string();
            let (mut redis, key) = (s.redis.clone(), voice_key(&group));
            async move {
                let _: i64 = redis::cmd("HSET").arg(key).arg(user.to_string()).arg(field).query_async(&mut redis).await.unwrap();
            }
        };
        let look = |session: i64| keeps_seat(s.clone(), user, group.clone(), uid, session);

        sits(9_000_000_012).await;
        assert!(!look(9_000_000_011).await);
        assert!(has_seat(&s, &group, user).await, "a newer join's seat, also of the same id, is not the older one's to take");
        assert!(!look(9_000_000_012).await);
        assert!(!has_seat(&s, &group, user).await, "its own goes");
        assert!(!look(9_000_000_012).await, "a seat that went already is no error");

        hold(&db, role, user).await;
        sits(9_000_000_013).await;
        sqlx::query("UPDATE channels SET name = 'hall' WHERE uid = $1").bind(uid).execute(&db).await.unwrap();
        assert!(look(9_000_000_013).await && has_seat(&s, &group, user).await, "a rename is no reason to go");
        sqlx::query("INSERT INTO timeouts (group_name, user_id, until) VALUES ($1, $2, now() + interval '1 minute')").bind(&group).bind(user).execute(&db).await.unwrap();
        assert!(!look(9_000_000_013).await && !has_seat(&s, &group, user).await, "a timeout counts as it does at the gate");
        assert!(!heard.lock().unwrap().iter().any(|order| order["server"] == group.as_str()), "the voice server hears it from the answer, which names one seat");
        clear_sight_room(&s, &group, &people).await;
    }

    #[tokio::test]
    #[ignore]
    async fn a_second_look_without_an_answer_keeps_the_seat_and_is_asked_again() {
        use std::time::Duration;

        assert!(secret().is_some(), "VOICE_SECRET: any words");
        voice_ear();
        let db = crate::auth::tests::test_db().await;
        let mut s = crate::test_state(db.clone(), crate::shield::Config::default()).await;
        let (group, role, people) = sight_room(&s, ["holds", "lost"]).await;
        let [holds, lost] = people;
        hold(&db, role, holds).await;
        let uid = only_channel(&db, &group).await;
        let busy = narrow(&db, Duration::from_millis(500)).await;
        let held = busy.acquire().await.unwrap();
        s.db = busy.clone();
        for user in people {
            assert!(keeps_seat(s.clone(), user, group.clone(), uid, 0).await);
            assert!(has_seat(&s, &group, user).await, "nobody goes on a guess");
        }
        drop(held);
        let mut gone = false;
        for _ in 0..10 {
            gone = gone || stands(&s, &group, lost).await;
        }
        assert!(gone, "asked again until the database answers");
        assert!(has_seat(&s, &group, holds).await, "who sees the channel keeps the seat");
        s.db = db;
        clear_sight_room(&s, &group, &people).await;
    }

    #[tokio::test]
    #[ignore]
    async fn a_seat_is_judged_by_its_channel_while_a_rename_moves_it() {
        assert!(secret().is_some(), "VOICE_SECRET: any words");
        voice_ear();
        let db = crate::auth::tests::test_db().await;
        let s = crate::test_state(db.clone(), crate::shield::Config::default()).await;
        let mut wrong = Vec::new();
        for (known, channel_now, seats_now) in [(true, "hall", "lounge"), (true, "hall", "hall"), (true, "lounge", "hall"), (true, "lounge", "lounge"), (false, "hall", "lounge"), (false, "hall", "hall"), (false, "lounge", "lounge")] {
            for one in [true, false] {
                let (group, role, people) = sight_room(&s, ["holds", "lost"]).await;
                let [holds, lost] = people;
                hold(&db, role, holds).await;
                let uid = only_channel(&db, &group).await;
                sqlx::query("UPDATE channels SET name = $2 WHERE uid = $1").bind(uid).bind(channel_now).execute(&db).await.unwrap();
                for user in people {
                    seat(&s.redis, &group, seats_now, known.then_some(uid), user).await;
                }
                drop_unseeing(&s, &group, one.then_some(("lounge", uid))).await;
                let at_once = !has_seat(&s, &group, lost).await;
                follow_rename(&s, &group, (seats_now, uid), channel_now).await.ok().unwrap();
                let gone = stands(&s, &group, lost).await;
                tokio::time::sleep(std::time::Duration::from_millis(300)).await;
                let left = seats(&s.redis, &group).await;
                let judged_later = !known && !one && channel_now != seats_now;
                if !gone || at_once == judged_later || left != HashMap::from([(holds, channel_now.to_owned())]) {
                    wrong.push(format!("known {known}, asked for one {one}, the channel is {channel_now}, the seats say {seats_now}: who lost it is out {gone}, at once {at_once}, left {left:?}"));
                }
                clear_sight_room(&s, &group, &people).await;
            }
        }
        assert!(wrong.is_empty(), "{}", wrong.join("\n"));
    }

    #[tokio::test]
    #[ignore]
    async fn two_renames_whose_seats_move_in_the_other_order_end_at_the_name_that_is_stored() {
        let db = crate::auth::tests::test_db().await;
        let s = crate::test_state(db.clone(), crate::shield::Config::default()).await;
        for known in [true, false] {
            let (group, _, people) = sight_room(&s, ["sat"]).await;
            let uid = only_channel(&db, &group).await;
            seat(&s.redis, &group, "lounge", known.then_some(uid), people[0]).await;
            follow_rename(&s, &group, ("hall", uid), "lounge").await.ok().unwrap();
            follow_rename(&s, &group, ("lounge", uid), "hall").await.ok().unwrap();
            let of: Option<String> = redis::cmd("GET").arg(voiceof_key(people[0])).query_async(&mut s.redis.clone()).await.unwrap();
            assert_eq!((seats(&s.redis, &group).await, of), (HashMap::from([(people[0], "lounge".to_owned())]), Some(format!("{group}/lounge"))), "known {known}");
            clear_sight_room(&s, &group, &people).await;
        }
    }

    #[tokio::test]
    #[ignore]
    async fn a_channel_deleted_while_its_seats_have_an_older_name_empties_all_the_same() {
        assert!(secret().is_some(), "VOICE_SECRET: any words");
        voice_ear();
        let db = crate::auth::tests::test_db().await;
        let s = crate::test_state(db.clone(), crate::shield::Config::default()).await;
        let (group, _, people) = sight_room(&s, ["in it", "elsewhere"]).await;
        let uid = only_channel(&db, &group).await;
        seat(&s.redis, &group, "lounge", Some(uid), people[0]).await;
        seat(&s.redis, &group, "hall", Some(Uuid::from_u128(rand::random())), people[1]).await;
        drop_channel_from_voice(&s, &group, Some(("hall", uid))).await;
        assert_eq!(seats(&s.redis, &group).await, HashMap::from([(people[1], "hall".to_owned())]));
        clear_sight_room(&s, &group, &people).await;
    }

    #[tokio::test]
    #[ignore]
    async fn one_group_is_asked_again_once_however_often_it_had_no_answer() {
        use std::sync::atomic::Ordering;

        assert!(secret().is_some(), "VOICE_SECRET: any words");
        voice_ear();
        let db = crate::auth::tests::test_db().await;
        let s = crate::test_state(db.clone(), crate::shield::Config::default()).await;
        let (group, _, people) = sight_room(&s, ["sat"]).await;
        let (nowhere, asks) = blind(&db).await;
        let mut one = s.clone();
        one.db = nowhere.clone();
        let mut two = crate::test_state(nowhere, crate::shield::Config::default()).await;
        two.redis = s.redis.clone();
        for _ in 0..3 {
            drop_unseeing(&one, &group, None).await;
            drop_unseeing(&two, &group, None).await;
        }
        asks.store(0, Ordering::SeqCst);
        tokio::time::sleep(std::time::Duration::from_secs(5)).await;
        let asked = asks.load(Ordering::SeqCst);
        assert!((1..=2).contains(&asked), "one repeat for the group, not {asked} asks");
        assert!(has_seat(&s, &group, people[0]).await, "nobody goes on a guess");
        clear_sight_room(&s, &group, &people).await;
    }

    #[tokio::test]
    #[ignore]
    async fn a_new_api_takes_up_the_sight_an_older_one_had_no_answer_for() {
        assert!(secret().is_some(), "VOICE_SECRET: any words");
        voice_ear();
        let db = crate::auth::tests::test_db().await;
        let mut s = crate::test_state(db.clone(), crate::shield::Config::default()).await;
        s.redis = redis_apart(13).await;
        let (group, role, people) = sight_room(&s, ["holds", "lost"]).await;
        let [holds, lost] = people;
        hold(&db, role, holds).await;
        let server = group.clone();
        std::thread::spawn(move || {
            tokio::runtime::Runtime::new().unwrap().block_on(async {
                let db = crate::auth::tests::test_db().await;
                let mut first = crate::test_state(db.clone(), crate::shield::Config::default()).await;
                first.db = blind(&db).await.0;
                first.redis = redis_apart(13).await;
                drop_unseeing(&first, &server, None).await;
                tokio::time::sleep(std::time::Duration::from_millis(300)).await;
            });
        })
        .join()
        .unwrap();
        assert!(has_seat(&s, &group, lost).await, "nobody goes on a guess");
        let second = tokio::spawn(sweep(s.clone()));
        let mut gone = false;
        for _ in 0..22 {
            gone = gone || stands(&s, &group, lost).await;
        }
        second.abort();
        assert!(gone, "the next api asks what the last one could not");
        assert!(has_seat(&s, &group, holds).await, "who sees the channel keeps the seat");
        assert_eq!(mark_of(&s, &group).await, None, "answered, nothing is kept");
        clear_sight_room(&s, &group, &people).await;
    }

    #[tokio::test]
    #[ignore]
    async fn a_change_during_a_round_gets_a_round_of_its_own() {
        use std::time::Duration;

        assert!(secret().is_some(), "VOICE_SECRET: any words");
        voice_ear();
        let db = crate::auth::tests::test_db().await;
        let mut s = crate::test_state(db.clone(), crate::shield::Config::default()).await;
        s.redis = redis_apart(12).await;
        let (group, _, people) = sight_room(&s, ["first", "late"]).await;
        let [first, late] = people;
        let _: i64 = redis::cmd("HDEL").arg(voice_key(&group)).arg(late.to_string()).query_async(&mut s.redis.clone()).await.unwrap();

        let busy = narrow(&db, Duration::from_secs(20)).await;
        let held = busy.acquire().await.unwrap();
        let mut slow = s.clone();
        slow.db = busy.clone();
        mark_unanswered(&s, &group).await.unwrap();
        let server = group.clone();
        let round = tokio::spawn(async move { ask_unanswered(&slow, &server).await });
        tokio::time::sleep(Duration::from_millis(500)).await;
        sit(&s, &group, late, now_ms()).await;
        mark_unanswered(&s, &group).await.unwrap();
        ask_unanswered(&s, &group).await;
        assert!(has_seat(&s, &group, first).await && has_seat(&s, &group, late).await, "the group is being asked already");
        drop(held);
        round.await.unwrap();
        assert!(!has_seat(&s, &group, first).await && !has_seat(&s, &group, late).await, "the later change had a whole round");
        assert_eq!(mark_of(&s, &group).await, None);

        sqlx::query("DELETE FROM groups WHERE name = $1").bind(&group).execute(&db).await.unwrap();
        sit(&s, &group, first, now_ms()).await;
        mark_unanswered(&s, &group).await.unwrap();
        ask_unanswered(&s, &group).await;
        assert!(!has_seat(&s, &group, first).await);
        assert_eq!(mark_of(&s, &group).await, None, "a deleted group is not kept");
        clear_sight_room(&s, &group, &people).await;
    }

    #[tokio::test]
    #[ignore]
    async fn a_mark_redis_did_not_take_is_asked_from_memory() {
        use std::sync::atomic::Ordering;
        use std::time::Duration;

        assert!(secret().is_some(), "VOICE_SECRET: any words");
        voice_ear();
        let db = crate::auth::tests::test_db().await;
        let mut s = crate::test_state(db.clone(), crate::shield::Config::default()).await;
        s.redis = redis_apart(11).await;
        let _: () = redis::cmd("SET").arg(UNANSWERED).arg("no hash").query_async(&mut s.redis.clone()).await.unwrap();
        let (group, _, people) = sight_room(&s, ["lost"]).await;
        let (other, _, sat) = sight_room(&s, ["sat"]).await;

        let busy = narrow(&db, Duration::from_secs(1)).await;
        let held = busy.acquire().await.unwrap();
        let mut slow = s.clone();
        slow.db = busy.clone();
        drop_unseeing(&slow, &group, None).await;
        assert!(has_seat(&s, &group, people[0]).await, "nobody goes on a guess");
        drop(held);

        let (nowhere, asks) = blind(&db).await;
        let mut never = s.clone();
        never.db = nowhere;
        for _ in 0..3 {
            drop_unseeing(&never, &other, None).await;
        }
        asks.store(0, Ordering::SeqCst);
        tokio::time::sleep(Duration::from_secs(5)).await;
        let asked = asks.load(Ordering::SeqCst);
        assert!((1..=2).contains(&asked), "one repeat for the group, not {asked} asks");
        assert!(has_seat(&s, &other, sat[0]).await, "nobody goes on a guess");
        assert!(!has_seat(&s, &group, people[0]).await, "memory asks until the database answers");
        assert_eq!((unmarked_times(&group), unmarked_times(&other)), (0, 3));

        let _: i64 = redis::cmd("DEL").arg(UNANSWERED).query_async(&mut s.redis.clone()).await.unwrap();
        for _ in 0..50 {
            if unmarked_times(&other) == 0 {
                break;
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
        assert_eq!(unmarked_times(&other), 0);
        assert!(mark_of(&s, &other).await.is_some(), "redis keeps it again");
        clear_sight_room(&s, &group, &people).await;
        clear_sight_room(&s, &other, &sat).await;
    }

    #[tokio::test]
    #[ignore]
    async fn the_word_filters_timeout_and_ban_end_the_call_and_a_later_seat_stays() {
        use crate::auth::tests::{row, test_db};
        use crate::automod::{Banned, Matcher, Mode, Settings};

        assert!(secret().is_some(), "VOICE_SECRET: any words");
        let heard = voice_ear();

        let db = test_db().await;
        let s = crate::test_state(db.clone(), crate::shield::Config::default()).await;
        let url = std::env::var("REDIS_URL").unwrap_or_else(|_| "redis://127.0.0.1:6379/15".into());
        tokio::spawn(hear_drops(s.clone(), url));

        let group = format!("fv{}", rand::random::<u32>());
        sqlx::query("INSERT INTO groups (name, badge, color) VALUES ($1, 'FV', '#5865f2')").bind(&group).execute(&db).await.unwrap();
        sqlx::query("INSERT INTO channels (server, name, kind) VALUES ($1, 'lounge', 'voice')").bind(&group).execute(&db).await.unwrap();
        let mut people = Vec::new();
        for who in ["owner", "warned", "timed", "banned"] {
            let name = format!("{group}-{who}");
            let id = row(&db, &name, None).await;
            sqlx::query("INSERT INTO memberships (name, group_name, user_id, owner) VALUES ($1, $2, $3, $4)").bind(&name).bind(&group).bind(id).bind(who == "owner").execute(&db).await.unwrap();
            sit(&s, &group, id, now_ms() - 1000).await;
            people.push(id);
        }
        let [owner, warned, timed, banned] = people[..] else { unreachable!() };
        let filter = |warns_before_timeout, warns_before_ban| {
            let st = Settings { mode: Mode::Block, warns_before_timeout, window_minutes: 10, timeout_seconds: 60, warns_before_ban };
            Matcher::new(&[Banned { word: "badword".into(), normalized: "badword".into() }], st, 1)
        };
        let punish = |user, matcher| {
            let (s, group) = (s.clone(), group.clone());
            async move { crate::group_automod::punish(&s.db, &s.redis, &group, user, &matcher, "badword").await.unwrap() }
        };

        punish(warned, filter(3, 0)).await;
        punish(owner, filter(0, 1)).await;
        punish(timed, filter(1, 0)).await;
        assert!(stands(&s, &group, timed).await, "timed out by the filter, still in voice");
        punish(banned, filter(0, 1)).await;
        assert!(stands(&s, &group, banned).await, "banned by the filter, still in voice");
        assert!(has_seat(&s, &group, warned).await, "a warn ends no call");
        assert!(has_seat(&s, &group, owner).await, "an owner the filter spares keeps their seat");
        let ours: Vec<Value> = heard.lock().unwrap().iter().filter(|order| order["server"] == group.as_str()).cloned().collect();
        assert_eq!(ours, [order_body(Order::Disconnect, timed, &group, None), order_body(Order::Disconnect, banned, &group, None)]);

        let old = json!(DropAsk { server: group.clone(), user: timed, at: now_ms() - 5000 }).to_string();
        sit(&s, &group, timed, now_ms()).await;
        drop_asked(&s, &old).await;
        assert!(!has_seat(&s, &group, timed).await, "a seat taken while the timeout runs goes");
        sqlx::query("DELETE FROM timeouts WHERE group_name = $1").bind(&group).execute(&db).await.unwrap();
        sit(&s, &group, timed, now_ms()).await;
        drop_asked(&s, &old).await;
        assert!(has_seat(&s, &group, timed).await, "a seat taken after the timeout ended stays");

        sqlx::query("DELETE FROM groups WHERE name = $1").bind(&group).execute(&db).await.unwrap();
        sqlx::query("DELETE FROM users WHERE id = ANY($1)").bind(&people).execute(&db).await.unwrap();
        for user in people {
            let _: i64 = redis::cmd("DEL").arg(voiceof_key(user)).query_async(&mut s.redis.clone()).await.unwrap();
        }
        let _: i64 = redis::cmd("DEL").arg(voice_key(&group)).query_async(&mut s.redis.clone()).await.unwrap();
    }
}
