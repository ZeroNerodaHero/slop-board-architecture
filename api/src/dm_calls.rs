use std::collections::HashMap;
use std::time::Duration;

use axum::extract::rejection::JsonRejection;
use axum::extract::State;
use axum::http::StatusCode;
use axum::routing::post;
use axum::{Json, Router};
use rand::rngs::OsRng;
use rand::RngCore;
use serde::Deserialize;
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};
use sqlx::PgPool;
use uuid::Uuid;

use crate::auth::{Account, Me};
use crate::timings::Redis;
use crate::{dms, follows, presence, voice};
use crate::{ApiError, ApiResult, AppState, Name};

pub(crate) const PREFIX: &str = "dm--";
pub(crate) const CHANNEL: &str = "call";
pub(crate) const SEATS: usize = 2;
const HASH_CHARS: usize = 28;
const RING_SECS: i64 = 30;
const KEEP_SECS: i64 = 12 * 3600;
const PAIR_SECS: i64 = 24 * 3600;
const LEFT_GRACE: Duration = Duration::from_secs(8);
const NEVER_IN: Duration = Duration::from_secs(22);
const AWAY_MS: i64 = 15_000;
const CALLS_KEY: &str = "dmcalls";
const CALL_PREFIX: &str = "dmcall:";
const CALLS_OF_PREFIX: &str = "dmcallsof:";
const OVER_PREFIX: &str = "dmcallover:";
const OVER_SECS: i64 = 60;
const ID_CHARS: usize = 16;
const CALLS_PER_MINUTE: i64 = 10;
const RATE_WINDOW_SECS: i64 = 60;

const RING: &str = r"
if redis.call('HEXISTS', KEYS[1], 'id') == 1 then return 0 end
if redis.call('EXISTS', KEYS[4]) == 1 then return 0 end
redis.call('DEL', KEYS[1])
redis.call('HSET', KEYS[1], 'id', ARGV[1], 'caller', ARGV[2], 'callee', ARGV[3], 'state', 'ringing', 'rung', ARGV[4])
redis.call('EXPIRE', KEYS[1], ARGV[5])
for i = 2, 3 do
  redis.call('SADD', KEYS[i], ARGV[6])
  redis.call('EXPIRE', KEYS[i], ARGV[7])
end
return 1";

const ACCEPT: &str = r"
if redis.call('HGET', KEYS[1], 'id') ~= ARGV[1] then return 0 end
if redis.call('HGET', KEYS[1], 'state') ~= 'ringing' then return 0 end
if redis.call('HGET', KEYS[1], 'callee') ~= ARGV[2] then return 0 end
if redis.call('EXISTS', KEYS[2]) == 1 then return 0 end
redis.call('HSET', KEYS[1], 'state', 'accepted', 'accepted', ARGV[3], 'took', ARGV[5])
redis.call('EXPIRE', KEYS[1], ARGV[4])
return 1";

const TAKE: &str = r"
local id = redis.call('HGET', KEYS[1], 'id')
if not id then return false end
if ARGV[1] ~= '' and id ~= ARGV[1] then return false end
if ARGV[2] ~= '' and redis.call('HGET', KEYS[1], 'state') ~= ARGV[2] then return false end
local all = redis.call('HGETALL', KEYS[1])
for _, who in ipairs(redis.call('HMGET', KEYS[1], 'caller', 'callee')) do
  if who then redis.call('SREM', ARGV[3] .. who, ARGV[4]) end
end
redis.call('DEL', KEYS[1])
return all";

const ON_NOW: &str = r"
local on = {}
for _, room in ipairs(redis.call('SMEMBERS', KEYS[1])) do
  local call = redis.call('HGETALL', ARGV[1] .. room)
  if #call > 0 then on[#on + 1] = {room, call} else redis.call('SREM', KEYS[1], room) end
end
return on";

const MARK_AWAY: &str = r"
if redis.call('HGET', KEYS[1], 'id') ~= ARGV[1] then return 0 end
if ARGV[2] == '' then return redis.call('HDEL', KEYS[1], 'away') end
return redis.call('HSETNX', KEYS[1], 'away', ARGV[2])";

pub(crate) fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/dm/{name}/call", post(start))
        .route("/api/dm/{name}/call/accept", post(accept))
        .route("/api/dm/{name}/call/decline", post(decline))
        .route("/api/dm/{name}/call/end", post(end))
}

#[derive(Clone, Copy, Debug, PartialEq)]
enum Phase {
    Ringing,
    Accepted,
}

impl Phase {
    fn word(self) -> &'static str {
        match self {
            Phase::Ringing => "ringing",
            Phase::Accepted => "accepted",
        }
    }
}

#[derive(Debug, PartialEq)]
struct Call {
    id: String,
    caller: Uuid,
    callee: Uuid,
    phase: Phase,
    rung: i64,
    accepted: Option<i64>,
    away: Option<i64>,
    took: Option<String>,
}

impl Call {
    fn from_fields(f: &HashMap<String, String>) -> Option<Call> {
        let phase = match f.get("state")?.as_str() {
            "ringing" => Phase::Ringing,
            "accepted" => Phase::Accepted,
            _ => return None,
        };
        Some(Call {
            id: f.get("id")?.clone(),
            caller: Uuid::parse_str(f.get("caller")?).ok()?,
            callee: Uuid::parse_str(f.get("callee")?).ok()?,
            phase,
            rung: f.get("rung")?.parse().ok()?,
            accepted: f.get("accepted").and_then(|a| a.parse().ok()),
            away: f.get("away").and_then(|a| a.parse().ok()),
            took: f.get("took").cloned(),
        })
    }

    fn has(&self, user: Uuid) -> bool {
        user == self.caller || user == self.callee
    }

    fn told_to(&self, user: Uuid, room: &str, now: i64) -> Option<(&'static str, Map<String, Value>)> {
        if !self.has(user) {
            return None;
        }
        let more = match self.phase {
            Phase::Ringing => {
                let left = RING_SECS - (now - self.rung).max(0) / 1000;
                if user == self.caller || left <= 0 {
                    return None;
                }
                ("ring", left)
            }
            Phase::Accepted => ("secs", (now - self.accepted?).max(0) / 1000),
        };
        let mut data = Map::new();
        data.insert("id".into(), json!(self.id));
        data.insert("server".into(), json!(room));
        data.insert("channel".into(), json!(CHANNEL));
        data.insert(more.0.into(), json!(more.1));
        Some((self.phase.word(), data))
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
enum How {
    Hangup,
    Declined,
    Timeout,
}

#[derive(Debug, PartialEq)]
enum Outcome {
    Missed,
    Declined,
    Ended(i64),
}

impl Outcome {
    fn of(call: &Call, how: How, now: i64) -> Outcome {
        match call.accepted {
            Some(at) => Outcome::Ended((now - at).max(0) / 1000),
            None if how == How::Declined => Outcome::Declined,
            None => Outcome::Missed,
        }
    }

    fn what(&self) -> &'static str {
        match self {
            Outcome::Missed => "missed",
            Outcome::Declined => "declined",
            Outcome::Ended(_) => "ended",
        }
    }

    fn line(&self) -> String {
        match self {
            Outcome::Ended(secs) => format!("call ended ({})", clock(*secs)),
            _ => "missed call".to_owned(),
        }
    }

    fn secs(&self) -> Option<i64> {
        match self {
            Outcome::Ended(secs) => Some(*secs),
            _ => None,
        }
    }
}

pub(crate) fn clock(secs: i64) -> String {
    let secs = secs.max(0);
    let (h, m, s) = (secs / 3600, secs / 60 % 60, secs % 60);
    if h > 0 {
        format!("{h}:{m:02}:{s:02}")
    } else {
        format!("{m}:{s:02}")
    }
}

pub(crate) fn room_of(a: Uuid, b: Uuid) -> String {
    let (lo, hi) = if a < b { (a, b) } else { (b, a) };
    let digest = Sha256::digest(format!("{lo}:{hi}"));
    let hex: String = digest.iter().map(|b| format!("{b:02x}")).collect();
    format!("{PREFIX}{}", &hex[..HASH_CHARS])
}

pub(crate) fn is_room(server: &str) -> bool {
    server.len() == PREFIX.len() + HASH_CHARS
        && server.starts_with(PREFIX)
        && server[PREFIX.len()..].bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

pub(crate) fn room_named(server: &str) -> Option<String> {
    let server = server.trim().to_lowercase();
    is_room(&server).then_some(server)
}

fn may_join(call: &Call, room: &str, user: Uuid) -> Result<(), &'static str> {
    if room_of(call.caller, call.callee) != room {
        return Err("no such call");
    }
    if user == call.caller || (user == call.callee && call.phase == Phase::Accepted) {
        return Ok(());
    }
    if user == call.callee {
        return Err("answer the call first");
    }
    Err("not your call")
}

fn call_key(room: &str) -> String {
    format!("{CALL_PREFIX}{room}")
}

fn calls_of_key(user: Uuid) -> String {
    format!("{CALLS_OF_PREFIX}{user}")
}

fn over_key(user: Uuid, press: &str) -> String {
    format!("{OVER_PREFIX}{user}:{press}")
}

fn pair_key(room: &str) -> String {
    format!("dmpair:{room}")
}

fn new_id() -> String {
    let mut bytes = [0u8; 8];
    OsRng.fill_bytes(&mut bytes);
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn is_id(id: &str) -> bool {
    id.len() == ID_CHARS && id.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

fn press_of(asked: Option<String>) -> Result<String, ApiError> {
    match asked {
        None => Ok(new_id()),
        Some(id) if is_id(&id) => Ok(id),
        Some(_) => Err(ApiError::new(StatusCode::BAD_REQUEST, "bad id")),
    }
}

fn now_ms() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

fn not_logged_in() -> ApiError {
    ApiError::new(StatusCode::UNAUTHORIZED, "not logged in")
}

fn no_call() -> ApiError {
    ApiError::new(StatusCode::NOT_FOUND, "no call")
}

async fn load(s: &AppState, room: &str) -> Result<Option<Call>, ApiError> {
    let fields: HashMap<String, String> = redis::cmd("HGETALL").arg(call_key(room)).query_async(&mut s.redis.clone()).await?;
    Ok(Call::from_fields(&fields))
}

pub(crate) async fn may_talk(s: &AppState, user: Uuid, room: &str, channel: &str) -> Result<(), ApiError> {
    if channel.trim().to_lowercase() != CHANNEL {
        return Err(no_call());
    }
    let call = load(s, room).await?.ok_or_else(no_call)?;
    may_join(&call, room, user).map_err(|why| ApiError::new(StatusCode::FORBIDDEN, why))?;
    if !follows::friends(&s.db, call.caller, call.callee).await? {
        return Err(ApiError::new(StatusCode::FORBIDDEN, dms::NOT_FRIENDS));
    }
    Ok(())
}

async fn avatar_of(db: &PgPool, user: Uuid) -> Result<Option<i64>, sqlx::Error> {
    let row: Option<Option<i64>> = sqlx::query_scalar("SELECT (EXTRACT(EPOCH FROM avatar_at))::bigint FROM users WHERE id = $1")
        .bind(user)
        .fetch_optional(db)
        .await?;
    Ok(row.flatten())
}

async fn accounts(db: &PgPool, caller: Uuid, callee: Uuid) -> Result<Option<(Account, Account)>, sqlx::Error> {
    let rows: Vec<(Uuid, String)> = sqlx::query_as("SELECT id, name FROM users WHERE id = ANY($1)").bind(vec![caller, callee]).fetch_all(db).await?;
    let find = |id: Uuid| rows.iter().find(|(r, _)| *r == id).map(|(id, name)| Account { id: *id, name: name.clone() });
    Ok(find(caller).zip(find(callee)))
}

pub(crate) struct OnNow {
    pub(crate) caller: String,
    pub(crate) callee: String,
    pub(crate) what: &'static str,
    pub(crate) data: Map<String, Value>,
}

pub(crate) async fn on_now(db: &PgPool, redis: &Redis, user: Uuid) -> Result<Vec<OnNow>, ApiError> {
    let found: Vec<(String, Vec<String>)> = redis::cmd("EVAL").arg(ON_NOW).arg(1).arg(calls_of_key(user)).arg(CALL_PREFIX).query_async(&mut redis.clone()).await?;
    let mut calls: Vec<(String, Call)> = found.into_iter().filter_map(|(room, flat)| Some((room, Call::from_fields(&fields_of(flat))?))).collect();
    calls.sort_by_key(|(_, call)| call.rung);
    let mut on = Vec::new();
    for (room, call) in calls {
        let Some((what, mut data)) = call.told_to(user, &room, now_ms()) else { continue };
        let Some((caller, callee)) = accounts(db, call.caller, call.callee).await? else { continue };
        if call.phase == Phase::Ringing {
            data.insert("avatar".into(), json!(avatar_of(db, call.caller).await?));
        }
        on.push(OnNow { caller: caller.name, callee: callee.name, what, data });
    }
    Ok(on)
}

async fn say(s: &AppState, caller: &str, callee: &str, what: &str, data: Value) {
    presence::publish_call(&mut s.redis.clone(), caller, callee, what, &data).await;
}

fn answer(call: &Call, room: &str, peer: &str) -> Value {
    json!({ "id": call.id, "server": room, "channel": CHANNEL, "state": call.phase.word(), "peer": peer, "ring": RING_SECS })
}

fn seat_asked(room: &str, tab: Option<&str>) -> Option<String> {
    tab.map(|_| format!("{room}/{CHANNEL}"))
}

async fn free_for_call(s: &AppState, user: Uuid, room: &str, tab: Option<&str>) -> Result<(), ApiError> {
    let Some(here) = seat_asked(room, tab) else { return Ok(()) };
    voice::free_to_sit(s, user, &here, tab).await
}

async fn ring(s: &AppState, room: &str, id: &str, caller: Uuid, callee: Uuid, now: i64) -> Result<bool, ApiError> {
    let made: i64 = redis::cmd("EVAL")
        .arg(RING)
        .arg(4)
        .arg(call_key(room))
        .arg(calls_of_key(caller))
        .arg(calls_of_key(callee))
        .arg(over_key(caller, id))
        .arg(id)
        .arg(caller.to_string())
        .arg(callee.to_string())
        .arg(now)
        .arg(RING_SECS + 30)
        .arg(room)
        .arg(PAIR_SECS)
        .query_async(&mut s.redis.clone())
        .await?;
    Ok(made == 1)
}

async fn join_call(s: &AppState, room: &str, call: &Call, me: &Account, other: &Account, press: &str, tab: Option<&str>) -> ApiResult {
    if call.phase == Phase::Ringing && call.callee == me.id {
        free_for_call(s, me.id, room, tab).await?;
        return take_up(s, room, call, me, other, press).await;
    }
    Ok(Json(answer(call, room, &other.name)))
}

async fn start(State(s): State<AppState>, Name(name): Name, Me(me): Me, body: Result<Option<Json<IdBody>>, JsonRejection>) -> ApiResult {
    let me = me.ok_or_else(not_logged_in)?;
    let (asked, tab) = asked_of(body)?;
    let id = press_of(asked)?;
    voice::voice_ready()?;
    let other = dms::peer(&s.db, &me, name).await?;
    if !follows::friends(&s.db, me.id, other.id).await? {
        return Err(ApiError::new(StatusCode::FORBIDDEN, dms::NOT_FRIENDS));
    }
    let room = room_of(me.id, other.id);
    if let Some(call) = load(&s, &room).await? {
        return join_call(&s, &room, &call, &me, &other, &id, tab.as_deref()).await;
    }
    free_for_call(&s, me.id, &room, tab.as_deref()).await?;
    crate::auth::limit(&s, &format!("rl:dmcall:name:{}", me.name), RATE_WINDOW_SECS, CALLS_PER_MINUTE, "slow down").await?;
    let now = now_ms();
    let mut redis = s.redis.clone();
    if !ring(&s, &room, &id, me.id, other.id, now).await? {
        let call = load(&s, &room).await?.ok_or_else(|| ApiError::new(StatusCode::CONFLICT, "try again"))?;
        return join_call(&s, &room, &call, &me, &other, &id, tab.as_deref()).await;
    }
    let () = redis::pipe()
        .cmd("SADD")
        .arg(CALLS_KEY)
        .arg(&room)
        .ignore()
        .cmd("SET")
        .arg(pair_key(&room))
        .arg(format!("{} {}", me.id, other.id))
        .arg("EX")
        .arg(PAIR_SECS)
        .ignore()
        .query_async(&mut redis)
        .await?;
    let avatar = avatar_of(&s.db, me.id).await?;
    say(&s, &me.name, &other.name, "ringing", json!({ "id": id, "server": room, "channel": CHANNEL, "avatar": avatar, "ring": RING_SECS })).await;
    log::info!("{}: calling {}", me.name, other.name);
    let timer = (s.clone(), room.clone(), id.clone());
    tokio::spawn(async move {
        let (s, room, id) = timer;
        tokio::time::sleep(Duration::from_secs(RING_SECS.unsigned_abs())).await;
        if let Err(e) = finish(&s, &room, &id, Some(Phase::Ringing), How::Timeout).await {
            log::warn!("dm call {room}: {}", e.message());
        }
    });
    let call = Call { id, caller: me.id, callee: other.id, phase: Phase::Ringing, rung: now, accepted: None, away: None, took: None };
    Ok(Json(answer(&call, &room, &other.name)))
}

#[derive(Deserialize, Default)]
struct IdBody {
    #[serde(default)]
    id: Option<String>,
    #[serde(default)]
    tab: Option<String>,
}

fn id_of(body: Result<Option<Json<IdBody>>, JsonRejection>) -> Result<Option<String>, ApiError> {
    Ok(body?.and_then(|Json(b)| b.id).filter(|id| !id.is_empty()))
}

fn asked_of(body: Result<Option<Json<IdBody>>, JsonRejection>) -> Result<(Option<String>, Option<String>), ApiError> {
    let body = body?.map(|Json(b)| b).unwrap_or_default();
    Ok((body.id.filter(|id| !id.is_empty()), voice::tab_of(body.tab)?))
}

fn same_call(call: &Call, asked: Option<&str>) -> Result<(), ApiError> {
    if asked.is_some_and(|id| id != call.id) {
        return Err(ApiError::new(StatusCode::CONFLICT, "that call is over"));
    }
    Ok(())
}

async fn take_up(s: &AppState, room: &str, call: &Call, me: &Account, other: &Account, press: &str) -> ApiResult {
    let took: i64 = redis::cmd("EVAL")
        .arg(ACCEPT)
        .arg(2)
        .arg(call_key(room))
        .arg(over_key(me.id, press))
        .arg(&call.id)
        .arg(me.id.to_string())
        .arg(now_ms())
        .arg(KEEP_SECS)
        .arg(press)
        .query_async(&mut s.redis.clone())
        .await?;
    if took == 0 {
        return Err(ApiError::new(StatusCode::CONFLICT, "that call is over"));
    }
    say(s, &other.name, &me.name, "accepted", json!({ "id": call.id, "server": room, "channel": CHANNEL })).await;
    log::info!("{}: took the call from {}", me.name, other.name);
    over_if_never_in(s.clone(), room.to_owned(), call.id.clone());
    let now = Call { id: call.id.clone(), caller: call.caller, callee: call.callee, phase: Phase::Accepted, rung: call.rung, accepted: Some(now_ms()), away: None, took: Some(press.to_owned()) };
    Ok(Json(answer(&now, room, &other.name)))
}

async fn accept(State(s): State<AppState>, Name(name): Name, Me(me): Me, body: Result<Option<Json<IdBody>>, JsonRejection>) -> ApiResult {
    let me = me.ok_or_else(not_logged_in)?;
    let (asked, tab) = asked_of(body)?;
    voice::voice_ready()?;
    let other = dms::peer(&s.db, &me, name).await?;
    if !follows::friends(&s.db, me.id, other.id).await? {
        return Err(ApiError::new(StatusCode::FORBIDDEN, dms::NOT_FRIENDS));
    }
    let room = room_of(me.id, other.id);
    let call = load(&s, &room).await?.ok_or_else(no_call)?;
    same_call(&call, asked.as_deref())?;
    if call.callee != me.id {
        return Err(ApiError::new(StatusCode::FORBIDDEN, "not your call to answer"));
    }
    if call.phase != Phase::Ringing {
        return Ok(Json(answer(&call, &room, &other.name)));
    }
    free_for_call(&s, me.id, &room, tab.as_deref()).await?;
    take_up(&s, &room, &call, &me, &other, &call.id).await
}

async fn decline(State(s): State<AppState>, Name(name): Name, Me(me): Me, body: Result<Option<Json<IdBody>>, JsonRejection>) -> Result<StatusCode, ApiError> {
    let me = me.ok_or_else(not_logged_in)?;
    let asked = id_of(body)?;
    let other = dms::peer(&s.db, &me, name).await?;
    let room = room_of(me.id, other.id);
    let Some(call) = load(&s, &room).await? else { return Ok(StatusCode::NO_CONTENT) };
    same_call(&call, asked.as_deref())?;
    if call.callee != me.id || call.phase != Phase::Ringing {
        return Err(ApiError::new(StatusCode::CONFLICT, "nothing to decline"));
    }
    finish(&s, &room, &call.id, Some(Phase::Ringing), How::Declined).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn end(State(s): State<AppState>, Name(name): Name, Me(me): Me, body: Result<Option<Json<IdBody>>, JsonRejection>) -> Result<StatusCode, ApiError> {
    let me = me.ok_or_else(not_logged_in)?;
    let asked = id_of(body)?;
    if let Some(press) = asked.as_deref().filter(|id| is_id(id)) {
        let () = redis::cmd("SET").arg(over_key(me.id, press)).arg(1).arg("EX").arg(OVER_SECS).query_async(&mut s.redis.clone()).await?;
    }
    let other = dms::peer(&s.db, &me, name).await?;
    let room = room_of(me.id, other.id);
    let Some(call) = load(&s, &room).await? else { return Ok(StatusCode::NO_CONTENT) };
    if asked.is_none() || asked != call.took {
        same_call(&call, asked.as_deref())?;
    }
    if !call.has(me.id) {
        return Err(ApiError::new(StatusCode::FORBIDDEN, "not your call"));
    }
    finish(&s, &room, &call.id, None, How::Hangup).await?;
    Ok(StatusCode::NO_CONTENT)
}

fn fields_of(flat: Vec<String>) -> HashMap<String, String> {
    let mut out = HashMap::new();
    let mut it = flat.into_iter();
    while let (Some(k), Some(v)) = (it.next(), it.next()) {
        out.insert(k, v);
    }
    out
}

async fn finish(s: &AppState, room: &str, id: &str, need: Option<Phase>, how: How) -> Result<bool, ApiError> {
    let mut redis = s.redis.clone();
    let taken: Option<Vec<String>> = redis::cmd("EVAL")
        .arg(TAKE)
        .arg(1)
        .arg(call_key(room))
        .arg(id)
        .arg(need.map(Phase::word).unwrap_or_default())
        .arg(CALLS_OF_PREFIX)
        .arg(room)
        .query_async(&mut redis)
        .await?;
    let Some(call) = taken.map(fields_of).as_ref().and_then(Call::from_fields) else { return Ok(false) };
    if let Err(e) = redis::cmd("SREM").arg(CALLS_KEY).arg(room).query_async::<i64>(&mut redis).await {
        log::warn!("dm call {room}: {e}");
    }
    let outcome = Outcome::of(&call, how, now_ms());
    let line = outcome.line();
    let kept = json!({ "outcome": outcome.what(), "secs": outcome.secs() });
    let (who, read) = match crate::db_pool::follow_up(|| accounts(&s.db, call.caller, call.callee)).await {
        Ok(who) => (who, Ok(())),
        Err(e) => (None, Err(ApiError::from(e))),
    };
    let wrote = wind_up(
        async {
            read?;
            match &who {
                Some((caller, callee)) => dms::call_line(s, caller, callee, &line, &kept).await,
                None => Ok(()),
            }
        },
        async {
            if let Some((caller, callee)) = &who {
                say(s, &caller.name, &callee.name, outcome.what(), json!({ "id": call.id, "server": room, "channel": CHANNEL, "secs": outcome.secs() })).await;
                log::info!("{}: call with {} {}", caller.name, callee.name, line);
            }
        },
        async {
            for user in [call.caller, call.callee] {
                voice::drop_from_voice(s, room, user).await;
            }
        },
    )
    .await;
    if let Err(e) = wrote {
        log::warn!("dm call {room}: ended without its line: {}", e.message());
    }
    Ok(true)
}

async fn wind_up<L, S, D>(line: L, say: S, drops: D) -> Result<(), ApiError>
where
    L: std::future::Future<Output = Result<(), ApiError>>,
    S: std::future::Future<Output = ()>,
    D: std::future::Future<Output = ()>,
{
    let wrote = line.await;
    say.await;
    drops.await;
    wrote
}

pub(crate) async fn tell(s: &AppState, room: &str, what: &str, mut data: Value) {
    let pair: Result<Option<String>, redis::RedisError> = redis::cmd("GET").arg(pair_key(room)).query_async(&mut s.redis.clone()).await;
    let pair = match pair {
        Ok(Some(pair)) => pair,
        Ok(None) => return,
        Err(e) => {
            log::warn!("dm call {room}: {e}");
            return;
        }
    };
    let mut ids = pair.split(' ').filter_map(|id| Uuid::parse_str(id).ok());
    let (Some(caller), Some(callee)) = (ids.next(), ids.next()) else { return };
    match accounts(&s.db, caller, callee).await {
        Ok(Some((caller, callee))) => {
            data["server"] = json!(room);
            say(s, &caller.name, &callee.name, what, data).await;
        }
        Ok(None) => {}
        Err(e) => log::warn!("dm call {room}: {e}"),
    }
}

pub(crate) fn left_room(s: AppState, room: String, user: Uuid) {
    tokio::spawn(async move {
        tokio::time::sleep(LEFT_GRACE).await;
        if let Err(e) = hang_up_if_gone(&s, &room, user).await {
            log::warn!("dm call {room}: {}", e.message());
        }
    });
}

async fn seated(s: &AppState, room: &str, user: Uuid) -> Result<bool, ApiError> {
    let now: Option<String> = redis::cmd("GET").arg(voice::voiceof_key(user)).query_async(&mut s.redis.clone()).await?;
    Ok(now.as_deref() == Some(format!("{room}/{CHANNEL}").as_str()))
}

async fn hang_up_if_gone(s: &AppState, room: &str, user: Uuid) -> Result<(), ApiError> {
    let Some(call) = load(s, room).await? else { return Ok(()) };
    if !call.has(user) || seated(s, room, user).await? {
        return Ok(());
    }
    if call.phase == Phase::Ringing && user == call.callee {
        return Ok(());
    }
    finish(s, room, &call.id, None, How::Hangup).await?;
    Ok(())
}

fn over_if_never_in(s: AppState, room: String, id: String) {
    tokio::spawn(async move {
        tokio::time::sleep(NEVER_IN).await;
        if let Err(e) = hang_up_if_never_in(&s, &room, &id).await {
            log::warn!("dm call {room}: {}", e.message());
        }
    });
}

async fn not_in(s: &AppState, room: &str, id: &str) -> Result<Vec<Uuid>, ApiError> {
    let Some(call) = load(s, room).await?.filter(|call| call.id == id) else { return Ok(Vec::new()) };
    let mut out = Vec::new();
    for user in [call.caller, call.callee] {
        if !seated(s, room, user).await? {
            out.push(user);
        }
    }
    Ok(out)
}

async fn hang_up_if_never_in(s: &AppState, room: &str, id: &str) -> Result<(), ApiError> {
    let out = not_in(s, room, id).await?;
    if out.is_empty() {
        return Ok(());
    }
    tokio::time::sleep(LEFT_GRACE).await;
    if not_in(s, room, id).await?.iter().any(|user| out.contains(user)) {
        finish(s, room, id, Some(Phase::Accepted), How::Hangup).await?;
    }
    Ok(())
}

async fn mark_away(s: &AppState, room: &str, id: &str, since: Option<i64>) -> Result<(), ApiError> {
    let _: i64 = redis::cmd("EVAL")
        .arg(MARK_AWAY)
        .arg(1)
        .arg(call_key(room))
        .arg(id)
        .arg(since.map(|at| at.to_string()).unwrap_or_default())
        .query_async(&mut s.redis.clone())
        .await?;
    Ok(())
}

pub(crate) async fn sweep_once(s: &AppState) -> Result<usize, ApiError> {
    let mut redis = s.redis.clone();
    let rooms: Vec<String> = redis::cmd("SMEMBERS").arg(CALLS_KEY).query_async(&mut redis).await?;
    let now = now_ms();
    let mut done = 0;
    for room in rooms {
        let Some(call) = load(s, &room).await? else {
            let _: i64 = redis::cmd("SREM").arg(CALLS_KEY).arg(&room).query_async(&mut redis).await?;
            continue;
        };
        let both_in = seated(s, &room, call.caller).await? && seated(s, &room, call.callee).await?;
        if both_in && call.phase == Phase::Accepted {
            let _: i64 = redis::cmd("EXPIRE").arg(call_key(&room)).arg(KEEP_SECS).query_async(&mut redis).await?;
        }
        match due(&call, now, both_in) {
            Due::Nothing => {}
            Due::Back => {
                mark_away(s, &room, &call.id, None).await?;
            }
            Due::Away => {
                mark_away(s, &room, &call.id, Some(now)).await?;
            }
            Due::Missed => {
                if finish(s, &room, &call.id, Some(Phase::Ringing), How::Timeout).await? {
                    done += 1;
                }
            }
            Due::Over => {
                if finish(s, &room, &call.id, Some(Phase::Accepted), How::Hangup).await? {
                    done += 1;
                }
            }
        }
    }
    Ok(done)
}

#[derive(Debug, PartialEq)]
enum Due {
    Nothing,
    Back,
    Away,
    Missed,
    Over,
}

fn due(call: &Call, now: i64, both_in: bool) -> Due {
    match call.phase {
        Phase::Ringing if now - call.rung > RING_SECS * 1000 => Due::Missed,
        Phase::Ringing => Due::Nothing,
        Phase::Accepted if both_in => {
            if call.away.is_some() {
                Due::Back
            } else {
                Due::Nothing
            }
        }
        Phase::Accepted if call.accepted.is_some_and(|at| now - at <= AWAY_MS) => Due::Nothing,
        Phase::Accepted => match call.away {
            Some(at) if now - at > AWAY_MS => Due::Over,
            Some(_) => Due::Nothing,
            None => Due::Away,
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn call(phase: Phase) -> Call {
        Call { id: "c1".into(), caller: Uuid::from_u128(1), callee: Uuid::from_u128(2), phase, rung: 1_000, accepted: None, away: None, took: None }
    }

    #[test]
    fn a_pair_has_one_room_either_way_round() {
        let (a, b, c) = (Uuid::from_u128(1), Uuid::from_u128(2), Uuid::from_u128(3));
        assert_eq!(room_of(a, b), room_of(b, a));
        assert_ne!(room_of(a, b), room_of(a, c));
        let room = room_of(a, b);
        assert!(room.starts_with(PREFIX));
        assert!(crate::valid_name(&room), "the voice server takes it: {room}");
        assert!(crate::valid_name(CHANNEL));
        assert!(is_room(&room));
        assert_eq!(room_named(&format!(" {} ", room.to_uppercase())), Some(room));
    }

    #[test]
    fn no_group_can_be_named_like_a_call() {
        assert!(!is_room("lounge"));
        assert!(!is_room("dm--abc"));
        assert!(!is_room("dm--0123456789abcdef01234567-0042"));
        assert!(!is_room(&format!("dm--{}", "g".repeat(HASH_CHARS))));
        assert!(!is_room(&format!("dm-x{}", "a".repeat(HASH_CHARS))));
        for tag in [0, 42, 9999] {
            let slug = format!("{}-{tag:04}", &format!("dm--{}", "a".repeat(40))[..27]);
            assert_eq!(slug.len(), 32);
            assert!(!is_room(&slug), "a tagged group slug ends in -NNNN: {slug}");
        }
    }

    #[test]
    fn only_the_two_get_in_and_the_callee_after_answering() {
        let room = room_of(Uuid::from_u128(1), Uuid::from_u128(2));
        let ringing = call(Phase::Ringing);
        assert_eq!(may_join(&ringing, &room, Uuid::from_u128(1)), Ok(()));
        assert_eq!(may_join(&ringing, &room, Uuid::from_u128(2)), Err("answer the call first"));
        assert_eq!(may_join(&ringing, &room, Uuid::from_u128(3)), Err("not your call"));
        let accepted = call(Phase::Accepted);
        assert_eq!(may_join(&accepted, &room, Uuid::from_u128(1)), Ok(()));
        assert_eq!(may_join(&accepted, &room, Uuid::from_u128(2)), Ok(()));
        assert_eq!(may_join(&accepted, &room, Uuid::from_u128(3)), Err("not your call"));
        let other = room_of(Uuid::from_u128(1), Uuid::from_u128(3));
        assert_eq!(may_join(&accepted, &other, Uuid::from_u128(1)), Err("no such call"));
    }

    #[test]
    fn a_call_reads_back_from_its_hash() {
        let mut f = HashMap::new();
        for (k, v) in [("id", "c1"), ("caller", "00000000-0000-0000-0000-000000000001"), ("callee", "00000000-0000-0000-0000-000000000002"), ("state", "ringing"), ("rung", "1000")] {
            f.insert(k.to_owned(), v.to_owned());
        }
        assert_eq!(Call::from_fields(&f), Some(call(Phase::Ringing)));
        f.insert("state".into(), "accepted".into());
        f.insert("accepted".into(), "5000".into());
        let back = Call::from_fields(&f).unwrap();
        assert_eq!((back.phase, back.accepted), (Phase::Accepted, Some(5000)));
        f.insert("state".into(), "odd".into());
        assert_eq!(Call::from_fields(&f), None);
        assert_eq!(Call::from_fields(&HashMap::new()), None);
        assert_eq!(fields_of(vec!["a".into(), "1".into(), "b".into()]), HashMap::from([("a".to_owned(), "1".to_owned())]));
    }

    #[test]
    fn a_page_that_missed_it_is_told_the_call_as_it_is_now() {
        let room = room_of(Uuid::from_u128(1), Uuid::from_u128(2));
        let told = |call: &Call, user, now| call.told_to(Uuid::from_u128(user), &room, now).map(|(what, data)| (what, Value::Object(data)));
        let ringing = call(Phase::Ringing);
        assert_eq!(told(&ringing, 2, 11_000), Some(("ringing", json!({ "id": "c1", "server": room, "channel": "call", "ring": 20 }))));
        assert_eq!(told(&ringing, 2, 1_000 + RING_SECS * 1000), None, "it has rung out");
        assert_eq!(told(&ringing, 1, 11_000), None, "the caller hears no ring");
        let talking = Call { accepted: Some(10_000), ..call(Phase::Accepted) };
        for user in [1, 2] {
            assert_eq!(told(&talking, user, 17_900), Some(("accepted", json!({ "id": "c1", "server": room, "channel": "call", "secs": 7 }))));
        }
        for call in [&ringing, &talking] {
            assert_eq!(told(call, 3, 11_000), None, "only the two in it are told");
        }
    }

    #[test]
    fn what_the_thread_says_when_it_is_over() {
        let ringing = call(Phase::Ringing);
        assert_eq!(Outcome::of(&ringing, How::Timeout, 9_000), Outcome::Missed);
        assert_eq!(Outcome::of(&ringing, How::Hangup, 9_000), Outcome::Missed);
        assert_eq!(Outcome::of(&ringing, How::Declined, 9_000), Outcome::Declined);
        let talked = Call { accepted: Some(10_000), ..call(Phase::Accepted) };
        assert_eq!(Outcome::of(&talked, How::Hangup, 93_500), Outcome::Ended(83));
        assert_eq!(Outcome::Ended(83).line(), "call ended (1:23)");
        assert_eq!(Outcome::Missed.line(), "missed call");
        assert_eq!(Outcome::Declined.line(), "missed call");
        assert_eq!(Outcome::Declined.what(), "declined");
        assert_eq!(Outcome::Missed.secs(), None);
    }

    #[test]
    fn a_page_that_sends_its_tab_is_asked_the_one_seat_rule() {
        let room = room_of(Uuid::from_u128(1), Uuid::from_u128(2));
        assert_eq!(seat_asked(&room, Some("t1")), Some(format!("{room}/call")));
        assert_eq!(seat_asked(&room, None), None, "an older page sends no tab and is not asked");
        let body = |v: Value| Ok(Some(Json(serde_json::from_value::<IdBody>(v).unwrap())));
        assert_eq!(asked_of(body(json!({ "id": "c1", "tab": "a1-_Z" }))).unwrap(), (Some("c1".to_owned()), Some("a1-_Z".to_owned())));
        assert_eq!(asked_of(body(json!({ "tab": "t1" }))).unwrap(), (None, Some("t1".to_owned())));
        assert_eq!(asked_of(body(json!({ "id": "" }))).unwrap(), (None, None));
        assert_eq!(asked_of(Ok(None)).unwrap(), (None, None), "no body at all");
        let bad = asked_of(body(json!({ "id": "c1", "tab": "a b" }))).unwrap_err();
        assert_eq!((bad.0, bad.message()), (StatusCode::BAD_REQUEST, "bad tab"));
        assert_eq!(id_of(body(json!({ "id": "c1", "tab": "a b" }))).unwrap(), Some("c1".to_owned()), "decline and end do not read it");
    }

    #[tokio::test]
    async fn a_line_that_is_not_kept_still_says_it_and_drops_both() {
        for fails in [true, false] {
            let done = std::sync::Mutex::new(Vec::new());
            let wrote = wind_up(
                async {
                    done.lock().unwrap().push("line");
                    if fails {
                        Err(ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, "db is down"))
                    } else {
                        Ok(())
                    }
                },
                async { done.lock().unwrap().push("say") },
                async { done.lock().unwrap().push("drops") },
            )
            .await;
            assert_eq!(*done.lock().unwrap(), ["line", "say", "drops"], "the frame goes before the disconnects");
            assert_eq!(wrote.err().map(|e| e.message().to_owned()), fails.then(|| "db is down".to_owned()));
        }
    }

    #[test]
    fn a_clock() {
        assert_eq!(clock(0), "0:00");
        assert_eq!(clock(9), "0:09");
        assert_eq!(clock(83), "1:23");
        assert_eq!(clock(3599), "59:59");
        assert_eq!(clock(3661), "1:01:01");
        assert_eq!(clock(-4), "0:00");
    }

    #[test]
    fn the_sweep_rings_out_and_hangs_up_on_the_gone() {
        let ringing = call(Phase::Ringing);
        assert_eq!(due(&ringing, 1_000 + RING_SECS * 1000, false), Due::Nothing);
        assert_eq!(due(&ringing, 1_001 + RING_SECS * 1000, false), Due::Missed);
        let talking = Call { accepted: Some(10_000), ..call(Phase::Accepted) };
        assert_eq!(due(&talking, 20_000, false), Due::Nothing, "a moment to get in");
        assert_eq!(due(&talking, 90_000, true), Due::Nothing);
        assert_eq!(due(&talking, 90_000, false), Due::Away);
        let away = Call { away: Some(90_000), ..talking };
        assert_eq!(due(&away, 100_000, false), Due::Nothing);
        assert_eq!(due(&away, 90_001 + AWAY_MS, false), Due::Over);
        assert_eq!(due(&away, 100_000, true), Due::Back);
    }

    mod db {
        use super::*;

        async fn fields(s: &AppState, room: &str) -> HashMap<String, String> {
            redis::cmd("HGETALL").arg(call_key(room)).query_async(&mut s.redis.clone()).await.unwrap()
        }

        #[tokio::test]
        #[ignore]
        async fn a_call_that_ends_during_the_sweep_does_not_block_the_next_one() {
            let s = crate::test_state(crate::auth::tests::test_db().await, crate::shield::Config::from_vars(|_| None)).await;
            let (a, b) = (Uuid::from_u128(rand::random()), Uuid::from_u128(rand::random()));
            let room = room_of(a, b);
            assert!(ring(&s, &room, "c1", a, b, 1_000).await.unwrap());
            assert!(!ring(&s, &room, "c2", a, b, 1_000).await.unwrap(), "one call at a time");
            mark_away(&s, &room, "c1", Some(5_000)).await.unwrap();
            mark_away(&s, &room, "c1", Some(6_000)).await.unwrap();
            assert_eq!(load(&s, &room).await.unwrap().unwrap().away, Some(5_000));
            mark_away(&s, &room, "c1", None).await.unwrap();
            assert_eq!(load(&s, &room).await.unwrap().unwrap().away, None);

            assert!(finish(&s, &room, "c1", None, How::Hangup).await.unwrap());
            mark_away(&s, &room, "c1", Some(7_000)).await.unwrap();
            assert!(fields(&s, &room).await.is_empty(), "an ended call leaves nothing behind");

            let _: i64 = redis::cmd("HSET").arg(call_key(&room)).arg("away").arg(7_000).query_async(&mut s.redis.clone()).await.unwrap();
            assert!(ring(&s, &room, "c3", a, b, 8_000).await.unwrap(), "a leftover is not a call");
            mark_away(&s, &room, "c1", Some(9_000)).await.unwrap();
            let call = load(&s, &room).await.unwrap().unwrap();
            assert_eq!((call.id.as_str(), call.away), ("c3", None));
            assert!(finish(&s, &room, "c3", None, How::Hangup).await.unwrap());
        }

        #[tokio::test]
        #[ignore]
        async fn only_the_two_in_a_call_read_it_and_only_while_it_is_on() {
            let s = crate::test_state(crate::auth::tests::test_db().await, crate::shield::Config::from_vars(|_| None)).await;
            let mut who = Vec::new();
            for one in ["ann", "bob", "cat"] {
                who.push(crate::auth::tests::row(&s.db, &format!("dcn{}-{one}", rand::random::<u32>()), None).await);
            }
            let (ann, bob, cat) = (who[0], who[1], who[2]);
            let (room, other) = (room_of(ann, bob), room_of(cat, bob));
            let told = |user: Uuid| {
                let s = s.clone();
                async move { on_now(&s.db, &s.redis, user).await.unwrap().into_iter().map(|on| (on.what, on.data["id"].as_str().unwrap().to_owned())).collect::<Vec<_>>() }
            };
            assert_eq!(told(bob).await, []);

            let now = now_ms();
            assert!(ring(&s, &room, "c1", ann, bob, now - 5_000).await.unwrap());
            assert!(ring(&s, &other, "c2", cat, bob, now - 1_000).await.unwrap());
            assert_eq!(told(bob).await, [("ringing", "c1".to_owned()), ("ringing", "c2".to_owned())], "the newest ring comes last");
            assert_eq!((told(ann).await, told(cat).await), (vec![], vec![]));
            let rung = on_now(&s.db, &s.redis, bob).await.unwrap();
            assert!((24..=25).contains(&rung[0].data["ring"].as_i64().unwrap()));
            let names: Vec<(Uuid, String)> = sqlx::query_as("SELECT id, name FROM users WHERE id = ANY($1)").bind(vec![ann, bob]).fetch_all(&s.db).await.unwrap();
            let name = |id| names.iter().find(|(one, _)| *one == id).unwrap().1.clone();
            assert_eq!((rung[0].caller.clone(), rung[0].callee.clone()), (name(ann), name(bob)));

            let (me, them) = (Account { id: bob, name: name(bob) }, Account { id: ann, name: name(ann) });
            let call = load(&s, &room).await.unwrap().unwrap();
            take_up(&s, &room, &call, &me, &them, &call.id).await.map(|_| ()).unwrap();
            assert_eq!(told(ann).await, [("accepted", "c1".to_owned())]);
            assert_eq!(told(cat).await, []);

            assert!(finish(&s, &room, "c1", None, How::Hangup).await.unwrap());
            assert!(finish(&s, &other, "c2", None, How::Declined).await.unwrap());
            for user in [ann, bob, cat] {
                assert_eq!(told(user).await, []);
                let kept: i64 = redis::cmd("EXISTS").arg(calls_of_key(user)).query_async(&mut s.redis.clone()).await.unwrap();
                assert_eq!(kept, 0, "nothing is kept for somebody not in a call");
            }

            assert!(ring(&s, &room, "c4", ann, bob, now_ms()).await.unwrap());
            let _: i64 = redis::cmd("DEL").arg(call_key(&room)).query_async(&mut s.redis.clone()).await.unwrap();
            assert_eq!(told(bob).await, [], "a call an older server ended");
            assert!(ring(&s, &room, "c5", ann, bob, now_ms()).await.unwrap());
            assert_eq!(told(bob).await, [("ringing", "c5".to_owned())]);
            assert!(finish(&s, &room, "c5", None, How::Hangup).await.unwrap());
            for user in [ann, bob, cat] {
                sqlx::query("DELETE FROM users WHERE id = $1").bind(user).execute(&s.db).await.unwrap();
            }
        }

        async fn told(s: &AppState, me: &Account, other: &Account) -> Result<(String, String), StatusCode> {
            match start(State(s.clone()), Name(other.name.clone()), Me(Some(me.clone())), Ok(None)).await {
                Ok(Json(v)) => Ok((v["id"].as_str().unwrap().to_owned(), v["state"].as_str().unwrap().to_owned())),
                Err(e) => Err(e.0),
            }
        }

        async fn hang_up(s: &AppState, me: &Account, other: &Account) {
            let _ = end(State(s.clone()), Name(other.name.clone()), Me(Some(me.clone())), Ok(None)).await;
        }

        async fn after(s: &AppState, beats: usize) {
            for _ in 0..beats {
                let _: String = redis::cmd("PING").query_async(&mut s.redis.clone()).await.unwrap();
            }
        }

        async fn said(s: &AppState, id: &str) -> Vec<String> {
            let all: redis::streams::StreamRangeReply = redis::AsyncCommands::xrevrange_count(&mut s.redis.clone(), presence::EVENTS_KEY, "+", "-", 500).await.unwrap();
            let ours = |e: &&redis::streams::StreamId| {
                let data: Option<Value> = e.get::<String>("data").and_then(|d| serde_json::from_str(&d).ok());
                e.get::<String>("type").as_deref() == Some("call") && data.is_some_and(|d| d["id"] == id)
            };
            all.ids.iter().rev().filter(ours).filter_map(|e| e.get("what")).collect()
        }

        async fn two_friends(s: &AppState, round: usize) -> (Account, Account) {
            let tag = &new_id()[..8];
            let mut two = Vec::new();
            for side in ["a", "b"] {
                let name = format!("{side}{round}-{tag}");
                two.push(Account { id: crate::auth::tests::row(&s.db, &name, Some("h")).await, name });
            }
            let (b, a) = (two.pop().unwrap(), two.pop().unwrap());
            sqlx::query("INSERT INTO follows (follower_id, followed_id) VALUES ($1, $2), ($2, $1)").bind(a.id).bind(b.id).execute(&s.db).await.unwrap();
            (a, b)
        }

        async fn forget(s: &AppState, a: &Account, b: &Account) {
            sqlx::query("DELETE FROM users WHERE id = ANY($1)").bind(vec![a.id, b.id]).execute(&s.db).await.unwrap();
        }

        async fn sit(s: &AppState, room: &str, who: &Account) {
            let _: () = redis::cmd("SET").arg(voice::voiceof_key(who.id)).arg(format!("{room}/{CHANNEL}")).query_async(&mut s.redis.clone()).await.unwrap();
        }

        async fn get_up(s: &AppState, who: &Account) {
            let _: i64 = redis::cmd("DEL").arg(voice::voiceof_key(who.id)).query_async(&mut s.redis.clone()).await.unwrap();
        }

        async fn pass(s: &AppState, secs: u64) {
            after(s, 20).await;
            tokio::time::pause();
            tokio::time::advance(Duration::from_secs(secs)).await;
            tokio::time::resume();
            after(s, 200).await;
        }

        async fn answered(s: &AppState, round: usize) -> (Account, Account, String, String) {
            let (a, b) = two_friends(s, round).await;
            let (id, _) = told(s, &a, &b).await.unwrap();
            let room = room_of(a.id, b.id);
            sit(s, &room, &a).await;
            assert_eq!(told(s, &b, &a).await, Ok((id.clone(), "accepted".to_owned())));
            (a, b, room, id)
        }

        #[tokio::test]
        #[ignore]
        async fn a_call_somebody_answered_and_never_got_into_is_over_after_30_seconds() {
            let s = crate::test_state(crate::auth::tests::test_db().await, crate::shield::Config::from_vars(|_| None)).await;
            let (a, b, room, id) = answered(&s, 0).await;
            pass(&s, 23).await;
            assert!(load(&s, &room).await.unwrap().is_some(), "a slow line may still get in");
            pass(&s, 9).await;
            for _ in 0..200 {
                if load(&s, &room).await.unwrap().is_none() {
                    break;
                }
                after(&s, 20).await;
            }
            assert!(load(&s, &room).await.unwrap().is_none(), "the caller is not left alone");
            for _ in 0..500 {
                if said(&s, &id).await.iter().any(|what| what == "ended") {
                    break;
                }
                tokio::time::sleep(Duration::from_millis(20)).await;
            }
            assert_eq!(said(&s, &id).await, ["ringing", "accepted", "ended"]);
            get_up(&s, &a).await;
            forget(&s, &a, &b).await;
        }

        #[tokio::test]
        #[ignore]
        async fn a_call_somebody_gets_into_late_goes_on() {
            let s = crate::test_state(crate::auth::tests::test_db().await, crate::shield::Config::from_vars(|_| None)).await;
            for (round, late) in [1, 21, 28].into_iter().enumerate() {
                let (a, b, room, id) = answered(&s, round).await;
                pass(&s, late.min(23)).await;
                pass(&s, late.saturating_sub(23)).await;
                sit(&s, &room, &b).await;
                for _ in 0..3 {
                    pass(&s, 20).await;
                }
                assert_eq!(load(&s, &room).await.unwrap().map(|call| call.id), Some(id), "in after {late} s");
                hang_up(&s, &a, &b).await;
                get_up(&s, &a).await;
                get_up(&s, &b).await;
                forget(&s, &a, &b).await;
            }
        }

        #[tokio::test]
        #[ignore]
        async fn a_short_drop_at_the_limit_and_the_next_call_are_left_alone() {
            let s = crate::test_state(crate::auth::tests::test_db().await, crate::shield::Config::from_vars(|_| None)).await;
            let (a, b, room, id) = answered(&s, 0).await;
            sit(&s, &room, &b).await;
            pass(&s, 21).await;
            get_up(&s, &b).await;
            pass(&s, 2).await;
            sit(&s, &room, &b).await;
            pass(&s, 9).await;
            assert_eq!(load(&s, &room).await.unwrap().map(|call| call.id), Some(id), "back in time");
            hang_up(&s, &a, &b).await;

            let (first, _) = told(&s, &a, &b).await.unwrap();
            told(&s, &b, &a).await.unwrap();
            hang_up(&s, &a, &b).await;
            get_up(&s, &b).await;
            pass(&s, 21).await;
            let (next, _) = told(&s, &a, &b).await.unwrap();
            assert_ne!(first, next);
            told(&s, &b, &a).await.unwrap();
            pass(&s, 10).await;
            assert_eq!(load(&s, &room).await.unwrap().map(|call| call.id), Some(next), "the first call's limit is not the next one's");
            hang_up(&s, &a, &b).await;
            get_up(&s, &a).await;
            forget(&s, &a, &b).await;
        }

        #[tokio::test]
        #[ignore]
        async fn two_who_call_each_other_at_once_are_in_one_call() {
            let s = crate::test_state(crate::auth::tests::test_db().await, crate::shield::Config::from_vars(|_| None)).await;
            for round in 0..40 {
                let (a, b) = two_friends(&s, round).await;
                let (late_a, late_b) = if round % 2 == 0 { (0, round / 4) } else { (round / 4, 0) };
                let (x, y) = tokio::join!(
                    async {
                        after(&s, late_a).await;
                        told(&s, &a, &b).await
                    },
                    async {
                        after(&s, late_b).await;
                        told(&s, &b, &a).await
                    }
                );
                let (x, y) = (x.expect("the first is answered"), y.expect("the second is answered"));
                assert_eq!(x.0, y.0, "round {round}: one call");
                let mut states = [x.1.as_str(), y.1.as_str()];
                states.sort_unstable();
                assert_eq!(states, ["accepted", "ringing"], "round {round}");
                let room = room_of(a.id, b.id);
                let call = load(&s, &room).await.unwrap().unwrap();
                assert_eq!((call.id.as_str(), call.phase), (x.0.as_str(), Phase::Accepted), "round {round}");
                assert_eq!(call.caller, if x.1 == "ringing" { a.id } else { b.id }, "round {round}: the caller is the one told ringing");
                for who in [&a, &b] {
                    assert!(may_talk(&s, who.id, &room, CHANNEL).await.is_ok(), "round {round}: {} gets in", who.name);
                }
                let said = said(&s, &x.0).await;
                assert_eq!(said.iter().filter(|w| *w == "accepted").count(), 1, "round {round}: {said:?}");
                hang_up(&s, &a, &b).await;
                forget(&s, &a, &b).await;
            }
        }

        #[tokio::test]
        #[ignore]
        async fn a_hang_up_between_two_calls_never_leaves_both_ringing() {
            let s = crate::test_state(crate::auth::tests::test_db().await, crate::shield::Config::from_vars(|_| None)).await;
            for round in 0..60 {
                let (a, b) = two_friends(&s, round).await;
                let (x, y, ()) = tokio::join!(told(&s, &a, &b), told(&s, &b, &a), async {
                    after(&s, round / 4).await;
                    let (who, other) = if round % 2 == 0 { (&a, &b) } else { (&b, &a) };
                    hang_up(&s, who, other).await;
                });
                if let (Ok(x), Ok(y)) = (&x, &y) {
                    assert!(x.0 != y.0 || x.1 != y.1, "round {round}: both told {} for one call", x.1);
                }
                for refused in [&x, &y].into_iter().filter_map(|t| t.as_ref().err()) {
                    assert_eq!(*refused, StatusCode::CONFLICT, "round {round}");
                }
                let room = room_of(a.id, b.id);
                if let Some(call) = load(&s, &room).await.unwrap() {
                    let caller = if call.caller == a.id { &x } else { &y };
                    let callee = if call.caller == a.id { &y } else { &x };
                    assert_eq!(caller, &Ok((call.id.clone(), "ringing".to_owned())), "round {round}");
                    let took = callee == &Ok((call.id.clone(), "accepted".to_owned()));
                    assert_eq!(took, call.phase == Phase::Accepted, "round {round}: {callee:?}");
                }
                hang_up(&s, &a, &b).await;
                assert!(load(&s, &room).await.unwrap().is_none());
                forget(&s, &a, &b).await;
            }
        }

        async fn pressed(s: &AppState, me: &Account, other: &Account, press: &str) -> Result<(String, String), StatusCode> {
            let body = Ok(Some(Json(IdBody { id: Some(press.to_owned()), tab: None })));
            match start(State(s.clone()), Name(other.name.clone()), Me(Some(me.clone())), body).await {
                Ok(Json(v)) => Ok((v["id"].as_str().unwrap().to_owned(), v["state"].as_str().unwrap().to_owned())),
                Err(e) => Err(e.0),
            }
        }

        async fn left(s: &AppState, me: &Account, other: &Account, press: &str) -> StatusCode {
            let body = Ok(Some(Json(IdBody { id: Some(press.to_owned()), tab: None })));
            end(State(s.clone()), Name(other.name.clone()), Me(Some(me.clone())), body).await.unwrap_or_else(|e| e.0)
        }

        async fn on(s: &AppState, a: &Account, b: &Account) -> Option<(String, Phase)> {
            load(s, &room_of(a.id, b.id)).await.unwrap().map(|call| (call.id, call.phase))
        }

        #[tokio::test]
        #[ignore]
        async fn a_start_hung_up_by_its_press_is_over_in_either_order() {
            let s = crate::test_state(crate::auth::tests::test_db().await, crate::shield::Config::from_vars(|_| None)).await;
            let (a, b) = two_friends(&s, 0).await;
            let press = new_id();
            assert_eq!(pressed(&s, &a, &b, &press).await, Ok((press.clone(), "ringing".to_owned())));
            assert_eq!(left(&s, &a, &b, &press).await, StatusCode::NO_CONTENT);
            assert_eq!(on(&s, &a, &b).await, None);
            assert_eq!(said(&s, &press).await, ["ringing", "missed"]);

            let press = new_id();
            assert_eq!(left(&s, &a, &b, &press).await, StatusCode::NO_CONTENT);
            assert_eq!(pressed(&s, &a, &b, &press).await, Err(StatusCode::CONFLICT));
            assert_eq!(on(&s, &a, &b).await, None);
            assert!(said(&s, &press).await.is_empty(), "nobody is rung");
            assert_eq!(told(&s, &a, &b).await.unwrap().1, "ringing", "the next press rings");
            hang_up(&s, &a, &b).await;
            forget(&s, &a, &b).await;
        }

        #[tokio::test]
        #[ignore]
        async fn a_start_and_its_hang_up_at_once_leave_no_call() {
            let s = crate::test_state(crate::auth::tests::test_db().await, crate::shield::Config::from_vars(|_| None)).await;
            for round in 0..40 {
                let (a, b) = two_friends(&s, round).await;
                let theirs = if round % 2 == 0 { None } else { Some(told(&s, &b, &a).await.unwrap().0) };
                let press = new_id();
                let (_, _) = tokio::join!(pressed(&s, &a, &b, &press), async {
                    after(&s, round / 4).await;
                    left(&s, &a, &b, &press).await
                });
                match (on(&s, &a, &b).await, theirs) {
                    (None, _) => {}
                    (Some(now), Some(theirs)) => assert_eq!(now, (theirs, Phase::Ringing), "round {round}: not taken up by somebody who left"),
                    (now, None) => panic!("round {round}: {now:?}"),
                }
                hang_up(&s, &a, &b).await;
                forget(&s, &a, &b).await;
            }
        }

        #[tokio::test]
        #[ignore]
        async fn a_start_that_took_up_their_ring_is_hung_up_by_its_press() {
            let s = crate::test_state(crate::auth::tests::test_db().await, crate::shield::Config::from_vars(|_| None)).await;
            let (a, b) = two_friends(&s, 0).await;
            let (theirs, _) = told(&s, &b, &a).await.unwrap();
            let press = new_id();
            assert_eq!(left(&s, &a, &b, &press).await, StatusCode::CONFLICT);
            assert_eq!(pressed(&s, &a, &b, &press).await, Err(StatusCode::CONFLICT));
            assert_eq!(on(&s, &a, &b).await, Some((theirs.clone(), Phase::Ringing)), "it can be answered on another device");

            let press = new_id();
            assert_eq!(pressed(&s, &a, &b, &press).await, Ok((theirs, "accepted".to_owned())));
            assert_eq!(left(&s, &a, &b, &press).await, StatusCode::NO_CONTENT);
            assert_eq!(on(&s, &a, &b).await, None);
            forget(&s, &a, &b).await;
        }

        #[tokio::test]
        #[ignore]
        async fn a_press_never_hangs_up_the_call_of_another_device() {
            let s = crate::test_state(crate::auth::tests::test_db().await, crate::shield::Config::from_vars(|_| None)).await;
            let (a, b) = two_friends(&s, 0).await;
            let (there, here) = (new_id(), new_id());
            pressed(&s, &a, &b, &there).await.unwrap();
            for state in ["ringing", "accepted"] {
                assert_eq!(pressed(&s, &a, &b, &here).await, Ok((there.clone(), state.to_owned())));
                assert_eq!(left(&s, &a, &b, &here).await, StatusCode::CONFLICT);
                assert_eq!(on(&s, &a, &b).await.map(|(id, _)| id), Some(there.clone()));
                told(&s, &b, &a).await.unwrap();
            }
            hang_up(&s, &a, &b).await;
            assert_eq!(pressed(&s, &a, &b, "c 1").await, Err(StatusCode::BAD_REQUEST));
            forget(&s, &a, &b).await;
        }
    }
}
