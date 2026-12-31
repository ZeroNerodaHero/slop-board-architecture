use std::collections::HashMap;
use std::hash::{DefaultHasher, Hash, Hasher};
use std::time::Duration;

use axum::extract::rejection::JsonRejection;
use axum::extract::{Path, State};
use axum::http::{HeaderMap, StatusCode};
use axum::routing::{delete, get, put};
use axum::{Json, Router};
use crate::timings::Redis;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::{Connection, PgConnection, PgPool};
use tokio::sync::{Semaphore, SemaphorePermit};
use tokio::time::{timeout_at, Instant};
use uuid::Uuid;

use crate::auth::{Account, Me};
use crate::presence;
use crate::{ApiError, ApiResult, AppState};

pub(crate) const KEEP: i64 = 30;
const TEXT_CHARS: usize = 140;
const MENTION_CHARS: usize = 120;
const MENTION_WINDOW_SECS: i64 = 30;
const MENTIONS_PER_PAIR: i64 = 1;
pub(crate) const CHAT_ROWS_LIMIT: Duration = Duration::from_secs(5);
const CHAT_ROWS_AT_ONCE: usize = 2;

static CHAT_ROWS: Semaphore = Semaphore::const_new(CHAT_ROWS_AT_ONCE);
static ROOM_TURNS: [Semaphore; 64] = [const { Semaphore::const_new(1) }; 64];

fn not_logged_in() -> ApiError {
    ApiError::new(StatusCode::UNAUTHORIZED, "not logged in")
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub(crate) enum Kind {
    Follow,
    Dm,
    Chat,
    Mention,
    Shield,
    FriendAsk,
}

impl Kind {
    pub(crate) fn as_str(self) -> &'static str {
        match self {
            Kind::Follow => "follow",
            Kind::Dm => "dm",
            Kind::Chat => "chat",
            Kind::Mention => "mention",
            Kind::Shield => "shield",
            Kind::FriendAsk => "friend_ask",
        }
    }
}

#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize, Deserialize)]
pub(crate) struct Settings {
    pub(crate) follow: bool,
    pub(crate) dm: bool,
    pub(crate) chat: bool,
    pub(crate) mention: bool,
}

impl Default for Settings {
    fn default() -> Self {
        Settings { follow: true, dm: true, chat: true, mention: true }
    }
}

impl Settings {
    pub(crate) fn from_doc(doc: &Value) -> Settings {
        let on = |key: &str| doc.get(key).and_then(Value::as_bool).unwrap_or(true);
        Settings { follow: on("follow"), dm: on("dm"), chat: on("chat"), mention: on("mention") }
    }

    pub(crate) fn to_doc(self) -> Value {
        let mut doc = serde_json::Map::new();
        for (kind, on) in [(Kind::Follow, self.follow), (Kind::Dm, self.dm), (Kind::Chat, self.chat), (Kind::Mention, self.mention)] {
            if !on {
                doc.insert(kind.as_str().to_owned(), Value::Bool(false));
            }
        }
        Value::Object(doc)
    }
}

struct Actor {
    id: Uuid,
    name: String,
    verified: bool,
    avatar: Option<i64>,
}

type ActorRow = (Uuid, String, bool, Option<i64>);

const ACTOR_COLUMNS: &str = "id, name, password_hash IS NOT NULL, (EXTRACT(EPOCH FROM avatar_at))::bigint";

fn actor(row: Option<ActorRow>) -> Option<Actor> {
    row.map(|(id, name, verified, avatar)| Actor { id, name, verified, avatar })
}

async fn actor_by_id(db: &PgPool, id: Uuid) -> Result<Option<Actor>, sqlx::Error> {
    let row: Option<ActorRow> = sqlx::query_as(&format!("SELECT {ACTOR_COLUMNS} FROM users WHERE id = $1")).bind(id).fetch_optional(db).await?;
    Ok(actor(row))
}

struct Made {
    to: HashMap<String, i64>,
    at_ms: i64,
    text: String,
    channel: Option<String>,
    sealed: bool,
}

async fn clip(db: &PgPool, users: &[Uuid], admins: &[Uuid]) {
    let clipped = sqlx::query(&clip_sql()).bind(users).bind(KEEP).bind(admins).bind(crate::boards::ASK_DAYS as i32).execute(db).await;
    if let Err(e) = clipped {
        log::warn!("notify: old rows stay for now: {e}");
    }
}

pub(crate) fn clip_sql() -> String {
    format!(
        "DELETE FROM notifications WHERE id = ANY(ARRAY(
            SELECT id FROM notifications WHERE id = ANY(ARRAY(
                SELECT id FROM (
                    SELECT n.id, row_number() OVER (PARTITION BY n.user_id ORDER BY (n.read_at IS NULL AND {}) DESC, n.id DESC) AS place
                    FROM (SELECT *, count(*) OVER (PARTITION BY user_id) AS held FROM notifications WHERE user_id = ANY($1)) n
                    WHERE n.held > $2
                ) ranked WHERE place > $2
            )) FOR UPDATE SKIP LOCKED
         ))",
        shown_sql("n.user_id", "n.user_id = ANY($3)", "$4")
    )
}

fn shown_sql(user: &str, admin: &str, days: &str) -> String {
    format!("NOT {} AND (n.channel IS NULL OR {})", ask_over_sql(days), seen_channel_sql(user, admin))
}

fn admin_ids(s: &AppState) -> Vec<Uuid> {
    s.admins.iter().map(|a| a.id).collect()
}

async fn tell(redis: &Redis, kind: Kind, actor: &Actor, made: &Made) {
    if made.to.is_empty() {
        return;
    }
    let to = Value::Object(made.to.iter().map(|(name, id)| (name.clone(), json!(id))).collect());
    presence::publish_notify(
        &mut redis.clone(),
        kind.as_str(),
        &actor.name,
        &actor.id.to_string(),
        actor.verified,
        actor.avatar,
        &to,
        made.at_ms,
        &made.text,
        made.channel.as_deref(),
        made.sealed,
    )
    .await;
}

type MadeRow = (i64, String, Uuid, i64);

pub(crate) async fn followed(s: &AppState, followed: Uuid, followed_name: &str, follower: &Account) {
    friend_asks_settled(s, followed, follower.id).await;
    presence::publish_follows_changed(&mut s.redis.clone(), followed_name, None).await;
    follow_noticed(s, followed, followed_name, follower).await;
}

pub(crate) async fn friend_accepted(s: &AppState, me: &Account, from: &Account, (followed, followed_back): (bool, bool)) {
    if followed || followed_back {
        friend_asks_settled(s, me.id, from.id).await;
    }
    for name in [&from.name, &me.name] {
        presence::publish_follows_changed(&mut s.redis.clone(), name, None).await;
    }
    if followed {
        follow_noticed(s, from.id, &from.name, me).await;
    }
    if followed_back {
        follow_noticed(s, me.id, &me.name, from).await;
    }
}

fn ask_over_sql(days: &str) -> String {
    format!(
        "(n.kind = 'follow'
          AND NOT EXISTS (SELECT 1 FROM follows f WHERE f.follower_id = n.actor_id AND f.followed_id = n.user_id)
          AND (n.line_id IS NOT DISTINCT FROM '{FOLLOW_OVER}' OR NOT EXISTS (SELECT 1 FROM follows b WHERE b.follower_id = n.user_id AND b.followed_id = n.actor_id))
          AND NOT EXISTS (
            SELECT 1 FROM board_anon_requests r WHERE r.to_user = n.user_id AND r.from_user = n.actor_id AND {}
              AND NOT EXISTS (SELECT 1 FROM notifications own WHERE own.user_id = n.user_id AND own.kind = 'friend_ask' AND own.text = r.id::text)
          ))",
        crate::boards::unsettled_ask_sql("r", days)
    )
}

const FOLLOW_OVER: &str = "over";

pub(crate) async fn follow_marks(tx: &mut PgConnection, followed: Uuid, followers: &[Uuid]) -> Result<(), sqlx::Error> {
    let held: Vec<i64> = sqlx::query_scalar(
        "SELECT id FROM notifications
         WHERE kind = 'follow' AND ((user_id = $1 AND actor_id = ANY($2)) OR (user_id = ANY($2) AND actor_id = $1))
         ORDER BY id FOR NO KEY UPDATE",
    )
    .bind(followed)
    .bind(followers)
    .fetch_all(&mut *tx)
    .await?;
    if held.is_empty() {
        return Ok(());
    }
    sqlx::query(
        "UPDATE notifications n SET line_id = CASE WHEN n.user_id = $1 THEN NULL ELSE $3 END
         WHERE n.id = ANY($2)
           AND (n.user_id = $1 OR NOT EXISTS (SELECT 1 FROM follows f WHERE f.follower_id = n.actor_id AND f.followed_id = n.user_id))",
    )
    .bind(followed)
    .bind(&held)
    .bind(FOLLOW_OVER)
    .execute(tx)
    .await?;
    Ok(())
}

pub(crate) async fn unfollowed(s: &AppState, me: Uuid, them: Uuid) {
    for (owner, from) in [(them, me), (me, them)] {
        ask_over(s, owner, Some(from)).await;
    }
}

async fn ask_over(s: &AppState, owner: Uuid, from: Option<Uuid>) {
    match rows_over(&s.db, owner, from).await {
        Ok(rows) => {
            for (id, name) in rows {
                presence::publish_notify_removed(&mut s.redis.clone(), &name, id).await;
            }
        }
        Err(e) => log::warn!("notify: the rows of requests that are over, of {owner}: {e}"),
    }
}

async fn rows_over(db: &PgPool, owner: Uuid, from: Option<Uuid>) -> Result<Vec<(i64, String)>, sqlx::Error> {
    sqlx::query_as(&format!(
        "SELECT n.id, u.name FROM notifications n JOIN users u ON u.id = n.user_id
         WHERE n.user_id = $1 AND ($2::uuid IS NULL OR n.actor_id = $2) AND {}",
        ask_over_sql("$3")
    ))
    .bind(owner)
    .bind(from)
    .bind(crate::boards::ASK_DAYS as i32)
    .fetch_all(db)
    .await
}

async fn follow_noticed(s: &AppState, followed: Uuid, followed_name: &str, follower: &Account) {
    if let Err(e) = follow_row(s, followed, followed_name, follower).await {
        log::warn!("notify: {} followed {followed_name}: {}", follower.name, e.message());
    }
    ask_over(s, followed, Some(follower.id)).await;
}

async fn follow_row(s: &AppState, followed: Uuid, followed_name: &str, follower: &Account) -> Result<(), ApiError> {
    if followed == follower.id {
        return Ok(());
    }
    let Some(actor) = actor_by_id(&s.db, follower.id).await? else { return Ok(()) };
    let mut tx = s.db.begin().await?;
    sqlx::query("SELECT 1 FROM users WHERE id = $1 FOR NO KEY UPDATE").bind(followed).execute(&mut *tx).await?;
    let row: Option<(i64, i64)> = sqlx::query_as(&format!(
        "INSERT INTO notifications (user_id, kind, actor_id)
         SELECT u.id, 'follow', $2 FROM users u
         WHERE u.id = $1 AND u.password_hash IS NOT NULL
           AND COALESCE((u.notify->>'follow')::boolean, true)
           AND EXISTS (SELECT 1 FROM follows f WHERE f.follower_id = $2 AND f.followed_id = $1)
           AND NOT EXISTS (SELECT 1 FROM notifications n WHERE n.user_id = $1 AND n.kind = 'follow' AND n.actor_id = $2)
           AND (EXISTS (SELECT 1 FROM follows b WHERE b.follower_id = $1 AND b.followed_id = $2) OR NOT EXISTS (
             SELECT 1 FROM notifications n JOIN board_anon_requests r ON r.id = CASE n.kind WHEN 'friend_ask' THEN n.text::uuid END
             WHERE n.user_id = $1 AND n.kind = 'friend_ask' AND n.actor_id = $2 AND {}
           ))
         RETURNING id, (EXTRACT(EPOCH FROM at) * 1000)::bigint",
        crate::boards::unsettled_ask_sql("r", "$3")
    ))
    .bind(followed)
    .bind(actor.id)
    .bind(crate::boards::ASK_DAYS as i32)
    .fetch_optional(&mut *tx)
    .await?;
    let kept: Option<i64> = match row {
        Some(_) => None,
        None => sqlx::query_scalar("SELECT id FROM notifications WHERE user_id = $1 AND kind = 'follow' AND actor_id = $2 LIMIT 1").bind(followed).bind(actor.id).fetch_optional(&mut *tx).await?,
    };
    tx.commit().await?;
    if let Some(id) = kept {
        presence::publish_notify_back(&mut s.redis.clone(), followed_name, id).await;
    }
    let Some((id, at_ms)) = row else { return Ok(()) };
    clip(&s.db, &[followed], &admin_ids(s)).await;
    let made = Made { to: HashMap::from([(followed_name.to_owned(), id)]), at_ms, text: String::new(), channel: None, sealed: false };
    tell(&s.redis, Kind::Follow, &actor, &made).await;
    Ok(())
}

const FOLLOW_WAITS: &str = "(EXISTS (SELECT 1 FROM follows f WHERE f.follower_id = $3 AND f.followed_id = $1)
            AND NOT EXISTS (SELECT 1 FROM follows b WHERE b.follower_id = $1 AND b.followed_id = $3))";

pub(crate) async fn friend_asked(s: &AppState, to: Uuid, request: Uuid, from: Uuid) {
    if let Err(e) = friend_ask_row(s, to, request, from).await {
        log::warn!("notify: friend ask to {to}: {}", e.message());
    }
}

async fn friend_ask_row(s: &AppState, to: Uuid, request: Uuid, from: Uuid) -> Result<(), ApiError> {
    let Some(actor) = actor_by_id(&s.db, from).await? else { return Ok(()) };
    let Some(target) = actor_by_id(&s.db, to).await? else { return Ok(()) };
    let text = request.to_string();
    let mut tx = s.db.begin().await?;
    sqlx::query("SELECT 1 FROM users WHERE id = $1 FOR NO KEY UPDATE").bind(to).execute(&mut *tx).await?;
    let row: Option<(i64, i64)> = sqlx::query_as(&format!(
        "INSERT INTO notifications (user_id, kind, actor_id, text)
         SELECT u.id, 'friend_ask', $3, $2 FROM users u
         WHERE u.id = $1 AND u.password_hash IS NOT NULL
           AND NOT ({FOLLOW_WAITS} AND EXISTS (SELECT 1 FROM notifications n WHERE n.user_id = $1 AND n.kind = 'follow' AND n.actor_id = $3))
         RETURNING id, (EXTRACT(EPOCH FROM at) * 1000)::bigint",
    ))
    .bind(to)
    .bind(&text)
    .bind(from)
    .fetch_optional(&mut *tx)
    .await?;
    tx.commit().await?;
    let Some((id, at_ms)) = row else {
        asks_changed(s, to).await;
        return Ok(());
    };
    clip(&s.db, &[to], &admin_ids(s)).await;
    let made = Made { to: HashMap::from([(target.name, id)]), at_ms, text, channel: None, sealed: false };
    tell(&s.redis, Kind::FriendAsk, &actor, &made).await;
    Ok(())
}

pub(crate) async fn friend_ask_done(s: &AppState, request: Uuid, asked: Option<Uuid>) -> Vec<(Uuid, String, Uuid)> {
    let gone: Result<Vec<(i64, Uuid, String, Uuid)>, sqlx::Error> = sqlx::query_as(
        "DELETE FROM notifications n USING users u WHERE u.id = n.user_id AND n.kind = 'friend_ask' AND n.text = $1 RETURNING n.id, u.id, u.name, n.actor_id",
    )
    .bind(request.to_string())
    .fetch_all(&s.db)
    .await;
    let mut told = Vec::new();
    match gone {
        Ok(rows) => {
            for (id, to, name, from) in rows {
                presence::publish_notify_removed(&mut s.redis.clone(), &name, id).await;
                told.push((to, name, from));
            }
        }
        Err(e) => log::warn!("notify: friend ask {request} done: {e}"),
    }
    if let Some(asked) = asked {
        asks_changed(s, asked).await;
    }
    told
}

async fn asks_changed(s: &AppState, asked: Uuid) {
    match sqlx::query_scalar::<_, String>("SELECT name FROM users WHERE id = $1").bind(asked).fetch_optional(&s.db).await {
        Ok(Some(name)) => presence::publish_asks_changed(&mut s.redis.clone(), &name).await,
        Ok(None) => {}
        Err(e) => log::warn!("notify: friend asks of {asked} changed: {e}"),
    }
}

async fn friend_asks_settled(s: &AppState, a: Uuid, b: Uuid) {
    let settled: Result<Vec<(Uuid, Option<Uuid>)>, sqlx::Error> = sqlx::query_as(&format!(
        "SELECT r.id, r.to_user FROM board_anon_requests r
         WHERE ((r.from_user = $1 AND r.to_user = $2) OR (r.from_user = $2 AND r.to_user = $1)) AND r.status = 'pending' AND NOT {}
           AND EXISTS (SELECT 1 FROM follows WHERE follower_id = $1 AND followed_id = $2)
           AND EXISTS (SELECT 1 FROM follows WHERE follower_id = $2 AND followed_id = $1)",
        crate::boards::unsettled_ask_sql("r", "$3")
    ))
    .bind(a)
    .bind(b)
    .bind(crate::boards::ASK_DAYS as i32)
    .fetch_all(&s.db)
    .await;
    match settled {
        Ok(requests) => {
            for (request, asked) in requests {
                friend_ask_done(s, request, asked).await;
            }
        }
        Err(e) => log::warn!("notify: friend asks between {a} and {b}: {e}"),
    }
}

pub(crate) async fn friend_ask_withdrawn(s: &AppState, request: Uuid, asked: Option<Uuid>) {
    let told = friend_ask_done(s, request, asked).await;
    if let (true, Some(asked)) = (told.is_empty(), asked) {
        ask_over(s, asked, None).await;
    }
    for (to, name, from) in told {
        let follower: Result<Option<String>, sqlx::Error> = sqlx::query_scalar(
            "SELECT u.name FROM follows f JOIN users u ON u.id = f.follower_id
             WHERE f.follower_id = $1 AND f.followed_id = $2
               AND NOT EXISTS (SELECT 1 FROM follows b WHERE b.follower_id = $2 AND b.followed_id = $1)",
        )
        .bind(from)
        .bind(to)
        .fetch_optional(&s.db)
        .await;
        match follower {
            Ok(Some(follower)) => follow_noticed(s, to, &name, &Account { id: from, name: follower }).await,
            Ok(None) => {}
            Err(e) => log::warn!("notify: friend ask {request} withdrawn: {e}"),
        }
    }
}

pub(crate) async fn friend_declined(s: &AppState, me: Uuid, from: Uuid) {
    let gone: Result<Vec<(i64, String)>, sqlx::Error> = sqlx::query_as(
        "DELETE FROM notifications n USING users u
         WHERE n.user_id = $1 AND u.id = n.user_id AND n.kind = 'follow' AND n.actor_id = $2
           AND NOT EXISTS (SELECT 1 FROM follows b WHERE b.follower_id = $1 AND b.followed_id = $2)
         RETURNING n.id, u.name",
    )
    .bind(me)
    .bind(from)
    .fetch_all(&s.db)
    .await;
    match gone {
        Ok(rows) => {
            for (id, name) in rows {
                presence::publish_notify_removed(&mut s.redis.clone(), &name, id).await;
            }
        }
        Err(e) => log::warn!("notify: friend ask from {from} declined: {e}"),
    }
    ask_over(s, me, Some(from)).await;
}

pub(crate) async fn shield_notice(s: &AppState, me: &Account, text: &str) {
    if let Err(e) = shield_row(s, me, text).await {
        log::warn!("notify: {} shield notice: {}", me.name, e.message());
    }
}

async fn shield_row(s: &AppState, me: &Account, text: &str) -> Result<(), ApiError> {
    let Some(actor) = actor_by_id(&s.db, me.id).await? else { return Ok(()) };
    let words: String = text.chars().take(TEXT_CHARS).collect();
    let row: Option<(i64, i64)> = sqlx::query_as(
        "INSERT INTO notifications (user_id, kind, actor_id, text)
         SELECT u.id, 'shield', u.id, $2 FROM users u WHERE u.id = $1
         RETURNING id, (EXTRACT(EPOCH FROM at) * 1000)::bigint",
    )
    .bind(me.id)
    .bind(&words)
    .fetch_optional(&s.db)
    .await?;
    let Some((id, at_ms)) = row else { return Ok(()) };
    clip(&s.db, &[me.id], &admin_ids(s)).await;
    let made = Made { to: HashMap::from([(me.name.clone(), id)]), at_ms, text: words, channel: None, sealed: false };
    tell(&s.redis, Kind::Shield, &actor, &made).await;
    Ok(())
}

pub(crate) async fn messaged(s: &AppState, to: &Account, from: &Account, text: &str) {
    if let Err(e) = dm_row(s, to, from, None, text, false).await {
        log::warn!("notify: {} wrote to {}: {}", from.name, to.name, e.message());
    }
}

pub(crate) async fn messaged_line(s: &AppState, to: &Account, from: &Account, id: i64, text: &str) -> bool {
    dm_row(s, to, from, Some(id), text, false).await.unwrap_or_else(|e| {
        log::warn!("notify: {} wrote to {}: {}", from.name, to.name, e.message());
        false
    })
}

pub(crate) async fn messaged_sealed(s: &AppState, to: &Account, from: &Account, id: i64) -> bool {
    dm_row(s, to, from, Some(id), "", true).await.unwrap_or_else(|e| {
        log::warn!("notify: {} wrote to {}: {}", from.name, to.name, e.message());
        false
    })
}

pub(crate) async fn hold_inbox(tx: &mut PgConnection, owner: Uuid) -> Result<(), sqlx::Error> {
    sqlx::query("SELECT 1 FROM users WHERE id = $1 FOR NO KEY UPDATE").bind(owner).execute(tx).await?;
    Ok(())
}

async fn dm_row(s: &AppState, to: &Account, from: &Account, line: Option<i64>, text: &str, sealed: bool) -> Result<bool, ApiError> {
    let Some(actor) = actor_by_id(&s.db, from.id).await? else { return Ok(false) };
    let words: String = text.chars().take(TEXT_CHARS).collect();
    let mut tx = s.db.begin().await?;
    hold_inbox(&mut tx, to.id).await?;
    if let Some(id) = line {
        let there: Option<i32> = sqlx::query_scalar("SELECT 1 FROM dms WHERE id = $1 FOR KEY SHARE").bind(id).fetch_optional(&mut *tx).await?;
        if there.is_none() {
            return Ok(false);
        }
    }
    let row: Option<(i64, i64)> = sqlx::query_as(
        "WITH locked AS (
            SELECT id FROM users WHERE id = $1 FOR NO KEY UPDATE
         ),
         seen AS (
            SELECT 1 FROM dm_reads WHERE reader_id = $1 AND peer_id = $2 AND last_read_id >= $5
         ),
         newer AS (
            SELECT 1 FROM notifications WHERE user_id = $1 AND kind = 'dm' AND actor_id = $2 AND read_at IS NULL
              AND CASE kind WHEN 'dm' THEN line_id::bigint END > $5
         ),
         reaches AS (
            UPDATE notifications SET since_line = $5 WHERE user_id = $1 AND kind = 'dm' AND actor_id = $2 AND read_at IS NULL
              AND CASE kind WHEN 'dm' THEN LEAST(since_line, line_id::bigint) END > $5
              AND EXISTS (SELECT 1 FROM locked)
              AND NOT EXISTS (SELECT 1 FROM seen)
              AND EXISTS (
                SELECT 1 FROM users u
                WHERE u.id = $1 AND COALESCE((u.notify->>'dm')::boolean, true)
              )
         ),
         gone AS (
            DELETE FROM notifications WHERE user_id = $1 AND kind = 'dm' AND actor_id = $2 AND read_at IS NULL
              AND EXISTS (SELECT 1 FROM locked)
              AND NOT EXISTS (SELECT 1 FROM seen)
              AND NOT EXISTS (SELECT 1 FROM newer)
              AND EXISTS (
                SELECT 1 FROM users u
                WHERE u.id = $1 AND COALESCE((u.notify->>'dm')::boolean, true)
              )
            RETURNING CASE kind WHEN 'dm' THEN LEAST(since_line, line_id::bigint) END AS since
         )
         INSERT INTO notifications (user_id, kind, actor_id, text, sealed, line_id, since_line, read_at)
         SELECT u.id, 'dm', $2, $3, $4, $5::bigint::text, LEAST($5, (SELECT min(since) FROM gone)), CASE WHEN EXISTS (SELECT 1 FROM seen) THEN now() END FROM users u
         WHERE u.id = $1 AND COALESCE((u.notify->>'dm')::boolean, true)
           AND EXISTS (SELECT 1 FROM locked)
           AND NOT EXISTS (SELECT 1 FROM newer)
         RETURNING id, (EXTRACT(EPOCH FROM at) * 1000)::bigint",
    )
    .bind(to.id)
    .bind(actor.id)
    .bind(&words)
    .bind(sealed)
    .bind(line)
    .fetch_optional(&mut *tx)
    .await?;
    tx.commit().await?;
    if row.is_some() {
        clip(&s.db, &[to.id], &admin_ids(s)).await;
    }
    if let Some(line) = line {
        if dm_seen_to(&s.db, to.id, from.id, line, row.map(|(id, _)| id)).await? {
            return Ok(true);
        }
    }
    let Some((id, at_ms)) = row else { return Ok(false) };
    let made = Made { to: HashMap::from([(to.name.clone(), id)]), at_ms, text: words, channel: None, sealed };
    tell(&s.redis, Kind::Dm, &actor, &made).await;
    Ok(false)
}

async fn dm_seen_to(db: &PgPool, reader: Uuid, peer: Uuid, line: i64, note: Option<i64>) -> Result<bool, sqlx::Error> {
    let seen: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM dm_reads WHERE reader_id = $1 AND peer_id = $2 AND last_read_id >= $3)")
        .bind(reader)
        .bind(peer)
        .bind(line)
        .fetch_one(db)
        .await?;
    if seen {
        sqlx::query("UPDATE notifications SET read_at = now() WHERE id = $1 AND read_at IS NULL").bind(note).execute(db).await?;
        dm_seen(db, reader, peer).await?;
    }
    Ok(seen)
}

const DM_NOTE_BEHIND: &str = "user_id = $1 AND kind = 'dm' AND actor_id = $2 AND read_at IS NULL
           AND NOT EXISTS (
             SELECT 1 FROM dms u WHERE u.from_id = $2 AND u.to_id = $1
               AND u.id > COALESCE((SELECT r.last_read_id FROM dm_reads r WHERE r.reader_id = $1 AND r.peer_id = $2), 0)
           )";

async fn dm_unsaid(db: &PgPool, to: Uuid, from: Uuid) -> Result<(), sqlx::Error> {
    sqlx::query(&format!("DELETE FROM notifications WHERE {DM_NOTE_BEHIND}")).bind(to).bind(from).execute(db).await?;
    Ok(())
}

pub(crate) async fn dm_seen(db: &PgPool, reader: Uuid, peer: Uuid) -> Result<bool, sqlx::Error> {
    let done = sqlx::query(&format!("UPDATE notifications SET read_at = now() WHERE {DM_NOTE_BEHIND}")).bind(reader).bind(peer).execute(db).await?;
    Ok(done.rows_affected() > 0)
}

pub(crate) struct DroppedDms {
    gone: Gone,
    back: Option<BackRow>,
}

struct BackRow {
    owner: String,
    id: i64,
    line: i64,
}

type DroppedRow = (String, i64, Option<i64>, Option<i64>);

pub(crate) async fn drop_dms(tx: &mut PgConnection, to: Uuid, from: Uuid, ids: &[i64]) -> Result<DroppedDms, sqlx::Error> {
    let rows: Vec<DroppedRow> = sqlx::query_as(
        "WITH held AS (
            SELECT n.id FROM notifications n
            WHERE n.user_id = $1 AND n.kind = 'dm' AND n.actor_id = $2 AND (n.line_id = ANY($3::bigint[]::text[]) OR (n.line_id IS NULL AND NOT n.sealed AND EXISTS (
                SELECT 1 FROM dms s
                WHERE s.id = ANY($3) AND s.from_id = $2 AND s.to_id = $1 AND s.sent_at BETWEEN n.at - interval '30 seconds' AND n.at + interval '5 seconds'
                  AND left(s.text, $4) = n.text
            ) AND NOT EXISTS (
                SELECT 1 FROM dms o
                WHERE o.id <> ALL($3) AND o.from_id = $2 AND o.to_id = $1 AND o.sent_at BETWEEN n.at - interval '30 seconds' AND n.at + interval '5 seconds'
                  AND left(o.text, $4) = n.text
            )))
            ORDER BY n.id FOR UPDATE
         )
         DELETE FROM notifications n USING held, users u WHERE n.id = held.id AND u.id = n.user_id
         RETURNING u.name, n.id, CASE WHEN n.read_at IS NULL THEN n.since_line END, CASE WHEN n.read_at IS NULL THEN n.line_id::bigint END",
    )
    .bind(to)
    .bind(from)
    .bind(ids)
    .bind(TEXT_CHARS as i32)
    .fetch_all(&mut *tx)
    .await?;
    let unread = rows.iter().find_map(|(owner, _, since, line)| Some((owner.clone(), (*since)?, (*line)?)));
    let back = match unread {
        Some((owner, since, line)) => older_dm(tx, (to, from), (since, line), ids).await?.map(|(id, line)| BackRow { owner, id, line }),
        None => None,
    };
    Ok(DroppedDms { gone: gone_of(rows.into_iter().map(|(name, id, _, _)| (name, id)).collect()), back })
}

async fn older_dm(tx: &mut PgConnection, (to, from): (Uuid, Uuid), (since, line): (i64, i64), ids: &[i64]) -> Result<Option<(i64, i64)>, sqlx::Error> {
    let read: Option<i64> = sqlx::query_scalar("SELECT last_read_id FROM dm_reads WHERE reader_id = $1 AND peer_id = $2 FOR SHARE").bind(to).bind(from).fetch_optional(&mut *tx).await?;
    sqlx::query_as(
        "INSERT INTO notifications (user_id, kind, actor_id, text, sealed, line_id, since_line, at)
         SELECT u.id, 'dm', $2, CASE WHEN d.notice IS NOT NULL THEN $8 WHEN d.sealed IS NOT NULL THEN '' ELSE left(d.text, $7) END,
                d.sealed IS NOT NULL, d.id::text, $3, d.sent_at
         FROM dms d JOIN users u ON u.id = d.to_id
         WHERE d.from_id = $2 AND d.to_id = $1 AND d.id >= $3 AND d.id < $4 AND d.id > $5 AND d.id <> ALL($6)
           AND d.call IS NULL AND (d.notice IS NULL OR d.notice = 'shield_nudge')
           AND COALESCE((u.notify->>'dm')::boolean, true)
           AND NOT EXISTS (SELECT 1 FROM notifications n WHERE n.user_id = $1 AND n.kind = 'dm' AND n.actor_id = $2 AND n.read_at IS NULL)
         ORDER BY d.id DESC
         LIMIT 1
         RETURNING id, line_id::bigint",
    )
    .bind(to)
    .bind(from)
    .bind(since)
    .bind(line)
    .bind(read.unwrap_or(0))
    .bind(ids)
    .bind(TEXT_CHARS as i32)
    .bind(crate::dms::NUDGE_WORDS)
    .fetch_optional(tx)
    .await
}

pub(crate) async fn tell_dropped_dms(db: &PgPool, redis: &Redis, (to, from): (Uuid, Uuid), dropped: &DroppedDms) {
    let settled = async {
        dm_unsaid(db, to, from).await?;
        if let Some(back) = &dropped.back {
            dm_seen_to(db, to, from, back.line, Some(back.id)).await?;
        }
        Ok::<_, sqlx::Error>(())
    };
    if let Err(e) = settled.await {
        log::warn!("notify: clear the dm notices of {to} from {from}: {e}");
    }
    tell_gone(redis, &dropped.gone).await;
    if let Some(back) = &dropped.back {
        presence::publish_notify_back(&mut redis.clone(), &back.owner, back.id).await;
    }
}

pub(crate) fn room_of(server: &str, channel: &str) -> String {
    format!("{server}/{channel}")
}

const LINE_LOCK: i32 = 7_312;
const DELETES_LOCK: i32 = 7_313;
const LINES_LOOKED_AT: usize = 100;
const PASSED_KEPT: i32 = 100;
const FALL_BACK_LIMIT: Duration = Duration::from_secs(if cfg!(test) { 4 } else { 1 });
const SAID_PLACE: &str = "(EXTRACT(EPOCH FROM l.at) * 1000000)::bigint + LEAST(l.seq, 999)";
const SEALED_PLACE: &str = "(EXTRACT(EPOCH FROM l.sent_at) * 1000000)::bigint";

pub(crate) enum Line {
    Said { channel: Uuid, id: String },
    Sealed { channel: Uuid, id: i64 },
}

impl Line {
    fn stored(&self) -> String {
        match self {
            Line::Said { id, .. } => id.clone(),
            Line::Sealed { id, .. } => format!("s{id}"),
        }
    }

    fn sealed(&self) -> bool {
        matches!(self, Line::Sealed { .. })
    }

    fn is_in(&self, uid: Uuid) -> bool {
        let (Line::Said { channel, .. } | Line::Sealed { channel, .. }) = self;
        *channel == uid
    }

    async fn place(&self, tx: &mut PgConnection, redis: &Redis) -> Result<Option<i64>, ApiError> {
        match self {
            Line::Said { channel, id } => {
                lock_line_rows(tx, *channel, id).await?;
                let gone = crate::chat::was_deleted(redis, *channel, id).await?;
                Ok(crate::history::at_seq(id).filter(|_| !gone).map(|(at, seq)| at.timestamp_micros() + seq.min(999)))
            }
            Line::Sealed { id, .. } => Ok(sqlx::query_scalar(&format!("SELECT {SEALED_PLACE} FROM sealed_lines l WHERE l.id = $1 FOR KEY SHARE")).bind(id).fetch_optional(tx).await?),
        }
    }
}

async fn lock_line_rows(tx: &mut PgConnection, channel: Uuid, id: &str) -> Result<(), sqlx::Error> {
    sqlx::query("SELECT pg_advisory_xact_lock($1, hashtext($2))").bind(LINE_LOCK).bind(format!("{channel} {id}")).execute(tx).await?;
    Ok(())
}

pub(crate) async fn deletes_take_turns(tx: &mut PgConnection, channel: Uuid) -> Result<bool, sqlx::Error> {
    sqlx::query_scalar("SELECT pg_try_advisory_xact_lock($1, hashtext($2))").bind(DELETES_LOCK).bind(channel.to_string()).fetch_one(tx).await
}

fn hears_chat_sql(server: &str, channel: &str, admins: &str) -> String {
    format!(
        "SELECT m.user_id FROM memberships m JOIN users u ON u.id = m.user_id
            WHERE m.group_name = {server} AND u.password_hash IS NOT NULL
              AND COALESCE((u.notify->>'chat')::boolean, true)
              AND NOT EXISTS (SELECT 1 FROM channel_mutes cm WHERE cm.user_id = m.user_id AND cm.server = {server} AND cm.channel = {channel})
              AND EXISTS (SELECT 1 FROM channels c WHERE c.server = {server} AND c.name = {channel} AND c.kind = 'text' AND {})",
        crate::groups::member_sees_sql("m.user_id", &format!("m.user_id = ANY({admins})"))
    )
}

#[allow(clippy::too_many_arguments)]
pub(crate) async fn channel_line(db: &PgPool, redis: &Redis, server: &str, channel: &str, line: &Line, actor: Uuid, text: &str, admins: &[Uuid], told: &[Uuid]) {
    if let Err(e) = chat_rows(db, redis, server, channel, line, actor, text, admins, told).await {
        log::warn!("notify: a line in {}: {}", room_of(server, channel), e.message());
    }
}

async fn chat_rows_turn(room: &str, until: Instant) -> Option<[SemaphorePermit<'static>; 2]> {
    let mut hash = DefaultHasher::new();
    room.hash(&mut hash);
    let turns = &ROOM_TURNS[hash.finish() as usize % ROOM_TURNS.len()];
    let turn = timeout_at(until, turns.acquire()).await.ok()?.ok()?;
    let slot = timeout_at(until, CHAT_ROWS.acquire()).await.ok()?.ok()?;
    Some([turn, slot])
}

#[allow(clippy::too_many_arguments)]
async fn chat_rows(db: &PgPool, redis: &Redis, server: &str, channel: &str, line: &Line, actor: Uuid, text: &str, admins: &[Uuid], told: &[Uuid]) -> Result<(), ApiError> {
    let room = room_of(server, channel);
    let until = Instant::now() + CHAT_ROWS_LIMIT;
    let Some(_turn) = chat_rows_turn(&room, until).await else {
        log::warn!("notify: a line in {room}: the inbox rows waited too long");
        return Ok(());
    };
    let Some(actor) = actor_by_id(db, actor).await? else { return Ok(()) };
    let words: String = text.chars().take(TEXT_CHARS).collect();
    let left = until.saturating_duration_since(Instant::now()).as_millis().max(1);
    let mut tx = db.begin_with(format!("BEGIN; SET LOCAL statement_timeout = {left}")).await?;
    let held: Option<Uuid> = sqlx::query_scalar("SELECT uid FROM channels WHERE server = $1 AND name = $2 AND kind = 'text' FOR NO KEY UPDATE").bind(server).bind(channel).fetch_optional(&mut *tx).await?;
    if !held.is_some_and(|uid| line.is_in(uid)) {
        return Ok(());
    }
    let Some(place) = line.place(&mut tx, redis).await? else { return Ok(()) };
    sqlx::query("SELECT count(*) FROM (SELECT 1 FROM notifications WHERE kind = 'chat' AND channel = $1 AND read_at IS NULL ORDER BY id FOR UPDATE) held").bind(&room).execute(&mut *tx).await?;
    let sql = format!(
        "WITH recipients AS (
            {hears} AND m.user_id <> $3 AND m.user_id <> ALL($7)
         ),
         gone AS (
            DELETE FROM notifications n USING recipients r
            WHERE n.user_id = r.user_id AND n.kind = 'chat' AND n.channel = $4 AND n.read_at IS NULL
            RETURNING n.id, n.user_id, n.since_line, n.passed_lines
         ),
         unread AS (
            SELECT DISTINCT ON (user_id) user_id, since_line, passed_lines FROM gone ORDER BY user_id, id DESC
         ),
         passed AS (
            UPDATE notifications n SET
                since_line = CASE WHEN k.kept THEN n.since_line END,
                passed_lines = CASE WHEN k.kept THEN array_append(n.passed_lines, $9) END
            FROM (
                SELECT p.id, p.user_id = ANY($7) AND COALESCE(cardinality(p.passed_lines), 0) < $11 AS kept FROM notifications p
                WHERE p.kind = 'chat' AND p.channel = $4 AND p.read_at IS NULL AND p.since_line IS NOT NULL AND p.user_id <> $3
                  AND NOT EXISTS (SELECT 1 FROM recipients r WHERE r.user_id = p.user_id)
            ) k WHERE n.id = k.id
         ),
         made AS (
            INSERT INTO notifications (user_id, kind, actor_id, text, channel, sealed, line_id, since_line, passed_lines)
            SELECT r.user_id, 'chat', $3, $5, $4, $8, $9, LEAST(o.since_line, $10), CASE WHEN o.since_line IS NOT NULL THEN o.passed_lines END
            FROM recipients r LEFT JOIN unread o ON o.user_id = r.user_id
            RETURNING id, user_id, at
         )
         SELECT m.id, u.name, m.user_id, (EXTRACT(EPOCH FROM m.at) * 1000)::bigint
         FROM made m JOIN users u ON u.id = m.user_id",
        hears = hears_chat_sql("$1", "$2", "$6")
    );
    let rows: Vec<MadeRow> = sqlx::query_as(&sql)
        .bind(server)
        .bind(channel)
        .bind(actor.id)
        .bind(&room)
        .bind(&words)
        .bind(admins)
        .bind(told)
        .bind(line.sealed())
        .bind(line.stored())
        .bind(place)
        .bind(PASSED_KEPT)
        .fetch_all(&mut *tx)
        .await?;
    tx.commit().await?;
    if rows.is_empty() {
        return Ok(());
    }
    let users: Vec<Uuid> = rows.iter().map(|r| r.2).collect();
    clip(db, &users, admins).await;
    let made = Made {
        to: rows.iter().map(|(id, login, _, _)| (login.clone(), *id)).collect(),
        at_ms: rows.first().map_or_else(presence::now_ms, |r| r.3),
        text: words,
        channel: Some(room),
        sealed: line.sealed(),
    };
    tell(redis, Kind::Chat, &actor, &made).await;
    Ok(())
}

fn mention_targets_sql() -> String {
    format!(
        "SELECT u.id FROM users u
         WHERE u.name = ANY($1) AND u.id <> $2 AND u.password_hash IS NOT NULL
           AND COALESCE((u.notify->>'mention')::boolean, true)
           AND EXISTS (SELECT 1 FROM memberships m WHERE m.group_name = $3 AND m.user_id = u.id)
           AND NOT EXISTS (SELECT 1 FROM bans b WHERE b.group_name = $3 AND b.user_id = u.id)
           AND NOT EXISTS (SELECT 1 FROM channel_mutes cm WHERE cm.user_id = u.id AND cm.server = $3 AND cm.channel = $4)
           AND EXISTS (SELECT 1 FROM channels c WHERE c.server = $3 AND c.name = $4 AND c.kind = 'text' AND {sees})
         ORDER BY u.id",
        sees = crate::groups::sees_sql("u.id", "u.id = ANY($5)")
    )
}

async fn mention_targets(db: &PgPool, (server, channel): (&str, &str), actor: Uuid, names: &[String], admins: &[Uuid]) -> Result<Vec<Uuid>, sqlx::Error> {
    if names.is_empty() {
        return Ok(Vec::new());
    }
    let sql = mention_targets_sql();
    sqlx::query_scalar(&sql).bind(names).bind(actor).bind(server).bind(channel).bind(admins).fetch_all(db).await
}

pub(crate) async fn channel_uid(db: &PgPool, (server, channel): (&str, &str)) -> Result<Option<Uuid>, sqlx::Error> {
    sqlx::query_scalar("SELECT uid FROM channels WHERE server = $1 AND name = $2").bind(server).bind(channel).fetch_optional(db).await
}

async fn mention_rows(db: &PgPool, redis: &Redis, channel: Uuid, line: &Line, actor: Uuid, words: &str, targets: &[Uuid]) -> Result<(String, Vec<MadeRow>), ApiError> {
    if targets.is_empty() || !line.is_in(channel) {
        return Ok(Default::default());
    }
    let mut tx = db.begin().await?;
    let room: Option<String> = sqlx::query_scalar("SELECT server || '/' || name FROM channels WHERE uid = $1 FOR KEY SHARE").bind(channel).fetch_optional(&mut *tx).await?;
    let Some(room) = room else { return Ok(Default::default()) };
    if line.place(&mut tx, redis).await?.is_none() {
        return Ok(Default::default());
    }
    let _held: Vec<Uuid> = sqlx::query_scalar("SELECT id FROM users WHERE id = ANY($1) ORDER BY id FOR NO KEY UPDATE").bind(targets).fetch_all(&mut *tx).await?;
    let rows: Vec<MadeRow> = sqlx::query_as(
        "WITH gone AS (
            DELETE FROM notifications WHERE id IN (
                SELECT id FROM notifications WHERE user_id = ANY($1) AND kind = 'mention' AND channel = $2 AND read_at IS NULL
                ORDER BY id FOR UPDATE
            )
         ),
         made AS (
            INSERT INTO notifications (user_id, kind, actor_id, text, channel, sealed, line_id)
            SELECT t.id, 'mention', $3, $4, $2, $5, $6 FROM unnest($1::uuid[]) AS t(id)
            RETURNING id, user_id, at
         )
         SELECT m.id, u.name, m.user_id, (EXTRACT(EPOCH FROM m.at) * 1000)::bigint
         FROM made m JOIN users u ON u.id = m.user_id",
    )
    .bind(targets)
    .bind(&room)
    .bind(actor)
    .bind(words)
    .bind(line.sealed())
    .bind(line.stored())
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok((room, rows))
}

async fn unthrottled(redis: &Redis, actor: Uuid, targets: Vec<Uuid>) -> Vec<Uuid> {
    let mut kept = Vec::with_capacity(targets.len());
    for target in targets {
        match crate::ratelimit::hit(redis, &format!("rl:mention:{actor}:{target}"), MENTION_WINDOW_SECS).await {
            Ok((n, _)) if n <= MENTIONS_PER_PAIR => kept.push(target),
            Ok(_) => {}
            Err(e) => log::warn!("notify: mention throttle: {e}"),
        }
    }
    kept
}

#[allow(clippy::too_many_arguments)]
pub(crate) async fn mentioned(db: &PgPool, redis: &Redis, (server, channel): (&str, &str), line: &Line, actor: Uuid, text: &str, names: &[String], admins: &[Uuid]) -> Vec<Uuid> {
    match mention_notes(db, redis, (server, channel), line, actor, text, names, admins).await {
        Ok(told) => told,
        Err(e) => {
            log::warn!("notify: a mention in {server}/{channel}: {}", e.message());
            Vec::new()
        }
    }
}

#[allow(clippy::too_many_arguments)]
async fn mention_notes(db: &PgPool, redis: &Redis, (server, channel): (&str, &str), line: &Line, actor: Uuid, text: &str, names: &[String], admins: &[Uuid]) -> Result<Vec<Uuid>, ApiError> {
    if names.is_empty() {
        return Ok(Vec::new());
    }
    let Some(uid) = channel_uid(db, (server, channel)).await? else { return Ok(Vec::new()) };
    let targets = mention_targets(db, (server, channel), actor, names, admins).await?;
    if targets.is_empty() {
        return Ok(Vec::new());
    }
    let Some(actor) = actor_by_id(db, actor).await? else { return Ok(Vec::new()) };
    let targets = unthrottled(redis, actor.id, targets).await;
    let words: String = text.chars().take(MENTION_CHARS).collect();
    let (room, rows) = mention_rows(db, redis, uid, line, actor.id, &words, &targets).await?;
    if rows.is_empty() {
        return Ok(Vec::new());
    }
    let users: Vec<Uuid> = rows.iter().map(|r| r.2).collect();
    clip(db, &users, admins).await;
    let made = Made {
        to: rows.iter().map(|(id, login, _, _)| (login.clone(), *id)).collect(),
        at_ms: rows.first().map_or_else(presence::now_ms, |r| r.3),
        text: words,
        channel: Some(room),
        sealed: line.sealed(),
    };
    tell(redis, Kind::Mention, &actor, &made).await;
    Ok(users)
}

fn seen_channel_sql(user: &str, admin: &str) -> String {
    format!(
        "EXISTS (SELECT 1 FROM channels c WHERE c.server = split_part(n.channel, '/', 1) AND c.name = split_part(n.channel, '/', 2)
           AND (NOT {} OR {})
           AND {})",
        crate::groups::KEPT,
        crate::groups::sees_sql(user, admin),
        crate::groups::shield_sql(user, admin)
    )
}

pub(crate) async fn channel_read(db: &PgPool, reader: Uuid, admin: bool, room: &str, meant: Option<Uuid>, upto: Option<i64>) -> Result<bool, sqlx::Error> {
    let sql = format!(
        "UPDATE notifications SET read_at = now() WHERE id IN (
            SELECT n.id FROM notifications n WHERE n.user_id = $1 AND n.kind IN ('chat', 'mention') AND n.channel = $2 AND n.read_at IS NULL AND n.id <= COALESCE($4, n.id) AND {}
            AND ($5::uuid IS NULL OR EXISTS (SELECT 1 FROM channels c WHERE c.uid = $5 AND c.server || '/' || c.name = $2))
            ORDER BY n.id FOR NO KEY UPDATE OF n
         )",
        seen_channel_sql("$1", "$3")
    );
    let done = sqlx::query(&sql)
        .bind(reader)
        .bind(room)
        .bind(admin)
        .bind(upto)
        .bind(meant)
        .execute(db)
        .await?;
    Ok(done.rows_affected() > 0)
}

pub(crate) type Gone = HashMap<String, Vec<i64>>;

pub(crate) async fn drop_rooms(tx: &mut PgConnection, rooms: &[String]) -> Result<Gone, sqlx::Error> {
    let rows: Vec<(String, i64)> = sqlx::query_as(
        "WITH held AS (
            SELECT id FROM notifications WHERE kind IN ('chat', 'mention') AND channel = ANY($1) ORDER BY id FOR UPDATE
         )
         DELETE FROM notifications n USING held, users u WHERE n.id = held.id AND u.id = n.user_id
         RETURNING u.name, n.id",
    )
    .bind(rooms)
    .fetch_all(tx)
    .await?;
    Ok(gone_of(rows))
}

fn gone_of(rows: Vec<(String, i64)>) -> Gone {
    let mut gone = Gone::new();
    for (name, id) in rows {
        gone.entry(name).or_default().push(id);
    }
    gone
}

#[derive(Serialize, Deserialize)]
pub(crate) struct Back {
    pub(crate) to: HashMap<String, i64>,
    pub(crate) row: Value,
}

#[derive(Default)]
pub(crate) struct Dropped {
    gone: Gone,
    back: Vec<Back>,
}

pub(crate) async fn drop_line(tx: &mut PgConnection, redis: &Redis, room: &str, key: &str, channel: Uuid, id: &str, admins: &[Uuid]) -> Result<Dropped, sqlx::Error> {
    lock_line_rows(tx, channel, id).await?;
    let held: Vec<(i64, Uuid)> = sqlx::query_as(
        "WITH said AS (
            SELECT user_id, text, at FROM chat_lines WHERE channel = $2 AND id = $3 AND user_id IS NOT NULL
         )
         SELECT n.id, n.user_id FROM notifications n
         WHERE n.kind IN ('chat', 'mention') AND n.channel = $1 AND (n.line_id = $3 OR (n.line_id IS NULL AND NOT n.sealed AND EXISTS (
            SELECT 1 FROM said s
            WHERE s.user_id = n.actor_id AND s.at BETWEEN n.at - interval '30 seconds' AND n.at + interval '5 seconds'
              AND left(s.text, CASE n.kind WHEN 'chat' THEN $4 ELSE $5 END) = n.text
              AND NOT EXISTS (
                SELECT 1 FROM chat_lines o
                WHERE o.channel = $2 AND o.id <> $3 AND o.user_id = n.actor_id AND o.at BETWEEN n.at - interval '30 seconds' AND n.at + interval '5 seconds'
                  AND left(o.text, CASE n.kind WHEN 'chat' THEN $4 ELSE $5 END) = n.text
              )
         )))
         ORDER BY n.id FOR UPDATE",
    )
    .bind(room)
    .bind(key)
    .bind(id)
    .bind(TEXT_CHARS as i32)
    .bind(MENTION_CHARS as i32)
    .fetch_all(&mut *tx)
    .await?;
    drop_held(tx, redis, room, id, held, admins).await
}

pub(crate) async fn drop_sealed_line(tx: &mut PgConnection, redis: &Redis, room: &str, id: i64, admins: &[Uuid]) -> Result<Dropped, sqlx::Error> {
    let line = format!("s{id}");
    let held: Vec<(i64, Uuid)> = sqlx::query_as("SELECT id, user_id FROM notifications WHERE kind IN ('chat', 'mention') AND channel = $1 AND line_id = $2 ORDER BY id FOR UPDATE")
        .bind(room)
        .bind(&line)
        .fetch_all(&mut *tx)
        .await?;
    drop_held(tx, redis, room, &line, held, admins).await
}

async fn said_in_redis(redis: &Redis, room: &str) -> Vec<Said> {
    let read = tokio::time::timeout(FALL_BACK_LIMIT, crate::chat::newest_in_redis(redis, room, LINES_LOOKED_AT)).await;
    let lines = match read {
        Ok(Ok(lines)) => lines,
        Ok(Err(e)) => {
            log::warn!("notify: the lines of {room} in redis: {e}");
            return Vec::new();
        }
        Err(_) => {
            log::warn!("notify: the lines of {room} in redis took too long");
            return Vec::new();
        }
    };
    lines
        .into_iter()
        .filter(|line| line.verified)
        .filter_map(|line| {
            let (at, seq) = crate::history::at_seq(&line.id)?;
            Some(Said { actor: line.user_id?, text: line.text.chars().take(TEXT_CHARS).collect(), id: line.id, at, seq })
        })
        .collect()
}

async fn drop_held(tx: &mut PgConnection, redis: &Redis, room: &str, line: &str, held: Vec<(i64, Uuid)>, admins: &[Uuid]) -> Result<Dropped, sqlx::Error> {
    if held.is_empty() {
        return Ok(Dropped::default());
    }
    let (held, owners): (Vec<i64>, Vec<Uuid>) = held.into_iter().unzip();
    let said = said_in_redis(redis, room).await;
    let mut trial = tx.begin().await?;
    let back = match fall_back(&mut trial, room, line, (&held, &owners), admins, &said).await {
        Ok(back) => {
            trial.commit().await?;
            back
        }
        Err(e) => {
            log::warn!("notify: the older lines of {room}: {e}");
            trial.rollback().await?;
            Vec::new()
        }
    };
    let kept: Vec<i64> = back.iter().flat_map(|b| b.to.values().copied()).collect();
    let rows: Vec<(String, i64)> = sqlx::query_as("DELETE FROM notifications n USING users u WHERE n.id = ANY($1) AND n.id <> ALL($2) AND u.id = n.user_id RETURNING u.name, n.id")
        .bind(&held)
        .bind(&kept)
        .fetch_all(tx)
        .await?;
    Ok(Dropped { gone: gone_of(rows), back })
}

struct Said {
    id: String,
    actor: Uuid,
    text: String,
    at: chrono::DateTime<chrono::Utc>,
    seq: i64,
}

#[derive(sqlx::FromRow)]
struct BackAt {
    id: i64,
    login: String,
    line: String,
    actor: Uuid,
    name: String,
    verified: bool,
    avatar: Option<i64>,
    at: i64,
    text: String,
    sealed: bool,
}

async fn fall_back(tx: &mut PgConnection, room: &str, line: &str, (held, owners): (&[i64], &[Uuid]), admins: &[Uuid], said: &[Said]) -> Result<Vec<Back>, sqlx::Error> {
    let Some((server, channel)) = room.split_once('/') else { return Ok(Vec::new()) };
    let (limit, _): (String, String) = sqlx::query_as("WITH was AS MATERIALIZED (SELECT current_setting('statement_timeout') AS at) SELECT at, set_config('statement_timeout', CASE WHEN at IS NOT NULL THEN $1 END, true) FROM was")
        .bind(FALL_BACK_LIMIT.as_millis().to_string())
        .fetch_one(&mut *tx)
        .await?;
    let sql = format!(
        "WITH about AS MATERIALIZED (
            SELECT n.id, n.user_id, n.since_line, n.passed_lines FROM unnest($4::bigint[], $9::uuid[]) AS held(id, user_id) JOIN notifications n ON n.id = held.id AND n.user_id = held.user_id
            WHERE n.kind = 'chat' AND n.read_at IS NULL AND n.since_line IS NOT NULL
         ),
         heirs AS MATERIALIZED (
            SELECT b.id, b.user_id, b.since_line, COALESCE(b.passed_lines, '{{}}') || ARRAY(
                SELECT n.line_id FROM notifications n WHERE n.user_id = b.user_id AND n.kind = 'mention' AND n.channel || '' = $3 AND n.line_id IS NOT NULL
            ) AS passed
            FROM about b CROSS JOIN LATERAL (
                {hears} AND m.user_id = b.user_id OFFSET 0
            ) h
         ),
         lines AS MATERIALIZED (
            (SELECT l.id AS line, l.user_id AS actor, left(l.text, $7) AS text, false AS sealed, l.at, {SAID_PLACE} AS place
             FROM chat_lines l
             WHERE l.channel = (SELECT {key} FROM channels c WHERE c.server = $1 AND c.name = $2) AND l.id <> $6 AND l.user_id IS NOT NULL
               AND l.at >= to_timestamp((SELECT min(since_line) FROM heirs) / 1000000 - 1)
             ORDER BY l.at DESC, l.seq DESC LIMIT $8)
            UNION ALL
            (SELECT l.id, l.user_id, l.text, false, l.at, {SAID_PLACE}
             FROM unnest($10::text[], $11::uuid[], $12::text[], $13::timestamptz[], $14::bigint[]) AS l(id, user_id, text, at, seq)
             JOIN users u ON u.id = l.user_id
             WHERE l.id <> $6)
            UNION ALL
            (SELECT 's' || l.id, l.from_id, '', true, l.sent_at, {SEALED_PLACE}
             FROM sealed_lines l
             WHERE l.server = $1 AND l.channel = $2 AND 's' || l.id <> $6 AND l.from_id IS NOT NULL
             ORDER BY l.id DESC LIMIT $8)
         ),
         picked AS (
            SELECT h.id, h.user_id, l.* FROM heirs h CROSS JOIN LATERAL (
                SELECT * FROM lines WHERE lines.place >= h.since_line AND lines.actor <> h.user_id AND lines.line <> ALL(h.passed)
                ORDER BY lines.place DESC LIMIT 1
            ) l
         ),
         back AS (
            UPDATE notifications n SET actor_id = p.actor, text = p.text, sealed = p.sealed, line_id = p.line, at = p.at
            FROM picked p WHERE n.id = p.id AND n.user_id = p.user_id
            RETURNING n.id, n.user_id, n.actor_id, n.text, n.sealed, n.line_id, n.at
         )
         SELECT b.id, u.name AS login, b.line_id AS line, a.id AS actor, a.name, a.password_hash IS NOT NULL AS verified,
                (EXTRACT(EPOCH FROM a.avatar_at))::bigint AS avatar, (EXTRACT(EPOCH FROM b.at) * 1000)::bigint AS at, b.text, b.sealed
         FROM back b JOIN users u ON u.id = b.user_id JOIN users a ON a.id = b.actor_id",
        hears = hears_chat_sql("$1", "$2", "$5"),
        key = crate::set_aside::key_sql!("c"),
    );
    let rows: Vec<BackAt> = sqlx::query_as(&sql)
        .bind(server)
        .bind(channel)
        .bind(room)
        .bind(held)
        .bind(admins)
        .bind(line)
        .bind(TEXT_CHARS as i32)
        .bind(LINES_LOOKED_AT as i64)
        .bind(owners)
        .bind(said.iter().map(|s| s.id.as_str()).collect::<Vec<_>>())
        .bind(said.iter().map(|s| s.actor).collect::<Vec<_>>())
        .bind(said.iter().map(|s| s.text.as_str()).collect::<Vec<_>>())
        .bind(said.iter().map(|s| s.at).collect::<Vec<_>>())
        .bind(said.iter().map(|s| s.seq).collect::<Vec<_>>())
        .fetch_all(&mut *tx)
        .await?;
    sqlx::query("SELECT set_config('statement_timeout', $1, true)").bind(&limit).execute(tx).await?;
    let mut back: HashMap<String, Back> = HashMap::new();
    for row in rows {
        back.entry(row.line)
            .or_insert_with(|| {
                let shown = json!({
                    "kind": Kind::Chat.as_str(), "name": row.name, "verified": row.verified, "avatar": row.avatar, "at": row.at,
                    "text": row.text, "actor": row.actor, "channel": room, "sealed": row.sealed,
                });
                Back { to: HashMap::new(), row: shown }
            })
            .to
            .insert(row.login, row.id);
    }
    Ok(back.into_values().collect())
}

pub(crate) async fn tell_dropped(redis: &Redis, Dropped { gone, back }: Dropped) {
    if back.is_empty() {
        return tell_gone(redis, &gone).await;
    }
    let mut all = gone;
    for (login, id) in back.iter().flat_map(|b| &b.to) {
        all.entry(login.clone()).or_default().push(*id);
    }
    presence::publish_notify_fell_back(&mut redis.clone(), &json!(all), &json!(back)).await;
}

pub(crate) async fn rename_room(tx: &mut PgConnection, from: &str, to: &str, admins: &[Uuid]) -> Result<(Gone, Vec<String>), sqlx::Error> {
    sqlx::query("SELECT 1 FROM notifications WHERE kind IN ('chat', 'mention') AND channel IN ($1, $2) ORDER BY id FOR UPDATE").bind(from).bind(to).execute(&mut *tx).await?;
    let gone = drop_rooms(&mut *tx, &[to.to_owned()]).await?;
    sqlx::query("UPDATE notifications SET channel = $2 WHERE kind IN ('chat', 'mention') AND channel = $1").bind(from).bind(to).execute(&mut *tx).await?;
    let holders = sqlx::query_scalar(&holders_sql()).bind(to).bind(admins).fetch_all(tx).await?;
    Ok((gone, holders))
}

pub(crate) fn holders_sql() -> String {
    format!(
        "SELECT DISTINCT u.name FROM notifications n JOIN users u ON u.id = n.user_id
         WHERE n.kind IN ('chat', 'mention') AND n.channel = $1 AND {}",
        seen_channel_sql("n.user_id", "n.user_id = ANY($2)")
    )
}

pub(crate) async fn tell_gone(redis: &Redis, gone: &Gone) {
    if !gone.is_empty() {
        presence::publish_notify_gone(&mut redis.clone(), &json!(gone)).await;
    }
}

type ItemRow = (i64, String, String, bool, Option<i64>, i64, bool, String, Uuid, Option<String>, bool);

pub(crate) fn item_sql() -> String {
    let open = crate::boards::unsettled_ask_sql("r", "$3");
    format!(
        "SELECT * FROM (
         SELECT n.id, n.kind, a.name, a.password_hash IS NOT NULL, (EXTRACT(EPOCH FROM a.avatar_at))::bigint,
                (EXTRACT(EPOCH FROM n.at) * 1000)::bigint, n.read_at IS NOT NULL,
                CASE n.kind WHEN 'friend_ask' THEN COALESCE((
                  SELECT r.id::text FROM board_anon_requests r WHERE r.to_user = $1 AND r.from_user = n.actor_id AND {open} ORDER BY r.created_at, r.id LIMIT 1
                ), n.text) ELSE n.text END, a.id, n.channel, n.sealed
         FROM notifications n JOIN users a ON a.id = n.actor_id
         WHERE n.user_id = $1
           AND {}
           AND (n.kind <> 'friend_ask' OR EXISTS (
             SELECT 1 FROM board_anon_requests r
             WHERE r.id = CASE n.kind WHEN 'friend_ask' THEN n.text::uuid END AND {open}
           ))
           AND (n.kind NOT IN ('follow', 'friend_ask') OR NOT EXISTS (
             SELECT 1 FROM notifications m
             LEFT JOIN board_anon_requests r ON r.id = CASE m.kind WHEN 'friend_ask' THEN m.text::uuid END
             WHERE m.user_id = $1 AND m.actor_id = n.actor_id AND m.id < n.id AND m.kind IN ('follow', 'friend_ask')
               AND (m.kind = 'follow' OR {open})
               AND ((m.kind = 'friend_ask' AND n.kind = 'friend_ask') OR (
                 EXISTS (SELECT 1 FROM follows f WHERE f.follower_id = n.actor_id AND f.followed_id = $1)
                 AND NOT EXISTS (SELECT 1 FROM follows b WHERE b.follower_id = $1 AND b.followed_id = n.actor_id)
               ))
           ))
         ORDER BY (n.read_at IS NULL) DESC, n.id DESC
         LIMIT $2
         ) kept ORDER BY 1 DESC",
        shown_sql("$1", "$4", "$3")
    )
}

async fn item_rows(db: &PgPool, me: Uuid, admin: bool) -> Result<Vec<ItemRow>, sqlx::Error> {
    sqlx::query_as(&item_sql()).bind(me).bind(KEEP).bind(crate::boards::ASK_DAYS as i32).bind(admin).fetch_all(db).await
}

#[cfg(test)]
pub(crate) async fn requests_shown(db: &PgPool, me: Uuid) -> Vec<(String, String)> {
    item_rows(db, me, false).await.unwrap().into_iter().filter(|r| r.1 == "follow" || r.1 == "friend_ask").map(|r| (r.1, r.7)).collect()
}

#[cfg(test)]
pub(crate) async fn ids_shown(db: &PgPool, me: Uuid) -> Vec<i64> {
    item_ids(db, me, false).await
}

#[cfg(test)]
pub(crate) async fn item_ids(db: &PgPool, me: Uuid, admin: bool) -> Vec<i64> {
    item_rows(db, me, admin).await.unwrap().into_iter().map(|r| r.0).collect()
}

#[cfg(test)]
pub(crate) async fn reads_all(s: &AppState, me: &Account, newest: i64) {
    read(State(s.clone()), Me(Some(me.clone())), Ok(Json(IdBody { id: newest }))).await.ok().unwrap();
}

fn item((id, kind, name, verified, avatar, at, read, text, actor, channel, sealed): ItemRow, badges: &HashMap<String, crate::groups::Badge>) -> Value {
    let badge = channel.as_deref().and_then(|r| r.split_once('/')).and_then(|(server, _)| badges.get(server));
    let mut item = json!({ "id": id, "kind": kind, "name": name, "verified": verified, "avatar": avatar, "at": at, "read": read, "text": text, "actor": actor, "channel": channel, "badge": badge });
    if sealed {
        item["sealed"] = json!(true);
    }
    item
}

pub(crate) async fn list(State(s): State<AppState>, headers: HeaderMap, Me(me): Me) -> ApiResult {
    let me = me.ok_or_else(not_logged_in)?;
    let hashes = crate::boards::viewer_hashes(&headers, Some(&me)).unwrap_or_default();
    let kept: Option<(Value, bool)> = sqlx::query_as(&format!("SELECT notify, {} FROM users WHERE id = $1", crate::boards::ask_waits_sql("$1", "$2", "$3")))
        .bind(me.id)
        .bind(&hashes)
        .bind(crate::boards::ASK_DAYS as i32)
        .fetch_optional(&s.db)
        .await?;
    let (doc, asks_wait) = kept.unwrap_or_default();
    let settings = Settings::from_doc(&doc);
    let rows = item_rows(&s.db, me.id, s.admins.iter().any(|a| a.id == me.id)).await?;
    let mut servers: Vec<String> = rows.iter().filter_map(|r| r.9.as_deref()?.split_once('/').map(|(server, _)| server.to_owned())).collect();
    servers.sort();
    servers.dedup();
    let badges: HashMap<String, crate::groups::Badge> = crate::groups::badges_named(&s.db, &servers).await?.into_iter().map(|b| (b.name.clone(), b)).collect();
    let items: Vec<Value> = rows.into_iter().map(|row| item(row, &badges)).collect();
    Ok(Json(json!({ "settings": settings, "items": items, "asks_wait": asks_wait })))
}

#[derive(Deserialize)]
struct IdBody {
    id: i64,
}

pub(crate) async fn inbox_read(db: &PgPool, reader: Uuid, admin: bool, newest: i64) -> Result<bool, sqlx::Error> {
    let sql = format!(
        "UPDATE notifications SET read_at = now() WHERE id IN (
            SELECT n.id FROM notifications n WHERE n.user_id = $1 AND n.id <= $2 AND n.read_at IS NULL AND {}
            ORDER BY n.id FOR NO KEY UPDATE OF n
         )",
        shown_sql("$1", "$4", "$3")
    );
    let done = sqlx::query(&sql)
        .bind(reader)
        .bind(newest)
        .bind(crate::boards::ASK_DAYS as i32)
        .bind(admin)
        .execute(db)
        .await?;
    Ok(done.rows_affected() > 0)
}

async fn read(State(s): State<AppState>, Me(me): Me, body: Result<Json<IdBody>, JsonRejection>) -> Result<StatusCode, ApiError> {
    let me = me.ok_or_else(not_logged_in)?;
    let Json(body) = body?;
    if inbox_read(&s.db, me.id, s.admins.iter().any(|a| a.id == me.id), body.id).await? {
        presence::publish_notify_read(&mut s.redis.clone(), &me.name, body.id).await;
    }
    Ok(StatusCode::NO_CONTENT)
}

async fn remove(db: &PgPool, user: Uuid, id: i64) -> Result<bool, sqlx::Error> {
    let done = sqlx::query(
        "DELETE FROM notifications n USING notifications picked
         WHERE picked.id = $1 AND picked.user_id = $2 AND n.user_id = $2
           AND (n.id = picked.id OR (n.kind = 'friend_ask' AND picked.kind = 'friend_ask' AND n.actor_id = picked.actor_id)
             OR (n.id > picked.id AND n.kind IN ('follow', 'friend_ask') AND picked.kind IN ('follow', 'friend_ask') AND n.actor_id = picked.actor_id
                 AND EXISTS (SELECT 1 FROM follows f WHERE f.follower_id = n.actor_id AND f.followed_id = $2)
                 AND NOT EXISTS (SELECT 1 FROM follows b WHERE b.follower_id = $2 AND b.followed_id = n.actor_id)))",
    )
    .bind(id)
    .bind(user)
    .execute(db)
    .await?;
    Ok(done.rows_affected() > 0)
}

async fn dismiss(State(s): State<AppState>, Me(me): Me, Path(id): Path<String>) -> Result<StatusCode, ApiError> {
    let me = me.ok_or_else(not_logged_in)?;
    let no_such = || ApiError::new(StatusCode::NOT_FOUND, "no such notification");
    let id: i64 = id.parse().map_err(|_| no_such())?;
    if !remove(&s.db, me.id, id).await? {
        return Err(no_such());
    }
    presence::publish_notify_removed(&mut s.redis.clone(), &me.name, id).await;
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize)]
struct SettingsBody {
    #[serde(default = "on")]
    follow: bool,
    #[serde(default = "on")]
    dm: bool,
    #[serde(default = "on")]
    chat: bool,
    #[serde(default = "on")]
    mention: bool,
}

fn on() -> bool {
    true
}

async fn settings(State(s): State<AppState>, Me(me): Me, body: Result<Json<SettingsBody>, JsonRejection>) -> ApiResult {
    let me = me.ok_or_else(not_logged_in)?;
    let Json(body) = body?;
    let wanted = Settings { follow: body.follow, dm: body.dm, chat: body.chat, mention: body.mention };
    sqlx::query("UPDATE users SET notify = $2 WHERE id = $1").bind(me.id).bind(wanted.to_doc()).execute(&s.db).await?;
    log::info!("{}: notifications {}", me.name, wanted.to_doc());
    Ok(Json(json!(wanted)))
}

pub(crate) fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/notifications", get(list))
        .route("/api/notifications/read", put(read))
        .route("/api/notifications/settings", put(settings))
        .route("/api/notifications/{id}", delete(dismiss))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_row_never_written_keeps_everything() {
        assert_eq!(Settings::from_doc(&json!({})), Settings::default());
        assert_eq!(Settings::default().to_doc(), json!({}));
    }

    #[test]
    fn only_what_is_off_is_written() {
        let s = Settings { follow: false, dm: false, chat: true, mention: true };
        assert_eq!(s.to_doc(), json!({ "follow": false, "dm": false }));
        assert_eq!(Settings::from_doc(&s.to_doc()), s);
        assert_eq!(Settings::from_doc(&json!({ "follow": "no", "dm": 0 })), Settings::default());
        assert!(Settings::from_doc(&json!({ "dm": false })).chat);
        assert_eq!(Settings { chat: false, ..Settings::default() }.to_doc(), json!({ "chat": false }));
    }

    #[test]
    fn the_json_names_every_kind() {
        assert_eq!(serde_json::to_value(Settings::default()).unwrap(), json!({ "follow": true, "dm": true, "chat": true, "mention": true }));
    }

    #[test]
    fn a_mention_is_on_unless_turned_off() {
        assert!(Settings::default().mention);
        assert!(Settings::from_doc(&json!({ "chat": false })).mention);
        assert!(Settings::from_doc(&json!({ "mention": "no" })).mention);
        let off = Settings { mention: false, ..Settings::default() };
        assert_eq!(off.to_doc(), json!({ "mention": false }));
        assert_eq!(Settings::from_doc(&off.to_doc()), off);
        let both = Settings { chat: false, mention: false, ..Settings::default() };
        assert_eq!(Settings::from_doc(&both.to_doc()), both);
        assert_eq!(serde_json::from_value::<Settings>(serde_json::to_value(off).unwrap()).unwrap(), off);
    }

    #[test]
    fn a_mention_is_its_kind() {
        assert_eq!(Kind::Mention.as_str(), "mention");
    }

    #[test]
    fn the_mention_queries_bind_what_they_use() {
        let channel = mention_targets_sql();
        for n in 1..=5 {
            assert!(channel.contains(&format!("${n}")), "${n} in {channel}");
        }
        assert!(!channel.contains("$6"));
    }

    #[test]
    fn a_chat_rows_room_is_the_chats_key() {
        assert_eq!(room_of("gaming-0042", "clips"), "gaming-0042/clips");
        assert_eq!(crate::chat::room_key(&room_of("gaming-0042", "clips")), "chat:gaming-0042/clips");
    }

    #[test]
    fn an_item_names_its_channel() {
        let row: ItemRow = (7, "chat".into(), "alice".into(), true, None, 1, false, "hi".into(), Uuid::nil(), Some("gaming-0042/clips".into()), false);
        let item = item(row, &HashMap::new());
        assert_eq!(item["channel"], json!("gaming-0042/clips"));
        assert!(item.get("sealed").is_none());
    }

    #[test]
    fn a_dismiss_is_a_write() {
        assert_eq!(crate::ratelimit::api_rule(&axum::http::Method::DELETE, "/api/notifications/{id}"), crate::ratelimit::WRITE);
    }

    async fn mention_count(pool: &PgPool, user: Uuid, room: &str) -> (i64, i64) {
        sqlx::query_as("SELECT count(*), count(*) FILTER (WHERE read_at IS NULL) FROM notifications WHERE user_id = $1 AND kind = 'mention' AND channel = $2")
            .bind(user)
            .bind(room)
            .fetch_one(pool)
            .await
            .unwrap()
    }

    fn a_line(channel: Uuid) -> Line {
        Line::Said { channel, id: format!("{}-0", rand::random::<u32>()) }
    }

    async fn says(pool: &PgPool, place: (&str, &str), actor: Uuid, names: &[String], text: &str) -> Vec<Uuid> {
        let targets = mention_targets(pool, place, actor, names, &[]).await.unwrap();
        let uid = channel_uid(pool, place).await.unwrap().unwrap();
        let redis = crate::connect_redis(&std::env::var("REDIS_URL").unwrap_or_else(|_| "redis://127.0.0.1:6379/15".into())).await;
        mention_rows(pool, &redis, uid, &a_line(uid), actor, &text.chars().take(MENTION_CHARS).collect::<String>(), &targets).await.unwrap();
        targets
    }

    async fn open_group(pool: &PgPool, group: &str, members: &[Uuid]) {
        sqlx::query("INSERT INTO groups (name, badge, color) VALUES ($1, 'MEN', '#5865f2')").bind(group).execute(pool).await.unwrap();
        sqlx::query("INSERT INTO channels (server, name) VALUES ($1, 'general')").bind(group).execute(pool).await.unwrap();
        for user in members {
            sqlx::query("INSERT INTO memberships (name, group_name, user_id) SELECT name, $1, id FROM users WHERE id = $2").bind(group).bind(user).execute(pool).await.unwrap();
        }
    }

    #[tokio::test]
    #[ignore]
    async fn a_channel_line_naming_someone_leaves_them_one_unread_mention() {
        use crate::auth::tests::{row, test_db};
        let pool = test_db().await;
        let run = std::process::id();
        let n = |x: &str| format!("mn{run}-{x}");
        let sender = row(&pool, &n("a"), Some("h")).await;
        let other = row(&pool, &n("b"), Some("h")).await;
        let target = row(&pool, &n("t"), Some("h")).await;
        let group = format!("mng{run}");
        let elsewhere = format!("mne{run}");
        open_group(&pool, &group, &[sender, other, target]).await;
        open_group(&pool, &elsewhere, &[sender, target]).await;
        let place = (group.as_str(), "general");
        let room = room_of(place.0, place.1);
        let long = format!("hey @{} {}", n("t"), "x".repeat(300));

        assert_eq!(says(&pool, place, sender, &[n("t")], &long).await, vec![target]);
        assert_eq!(mention_count(&pool, target, &room).await, (1, 1));
        let (text, actor): (String, Uuid) = sqlx::query_as("SELECT text, actor_id FROM notifications WHERE user_id = $1 AND kind = 'mention'").bind(target).fetch_one(&pool).await.unwrap();
        assert_eq!(text.chars().count(), MENTION_CHARS);
        assert!(text.starts_with("hey @"));
        assert_eq!(actor, sender);

        says(&pool, place, other, &[n("t")], "second").await;
        assert_eq!(mention_count(&pool, target, &room).await, (1, 1), "the unread one is replaced");
        let (text, actor): (String, Uuid) = sqlx::query_as("SELECT text, actor_id FROM notifications WHERE user_id = $1 AND kind = 'mention'").bind(target).fetch_one(&pool).await.unwrap();
        assert_eq!((text.as_str(), actor), ("second", other));

        sqlx::query("UPDATE notifications SET read_at = now() WHERE user_id = $1").bind(target).execute(&pool).await.unwrap();
        says(&pool, place, sender, &[n("t")], "third").await;
        assert_eq!(mention_count(&pool, target, &room).await, (2, 1), "a read one stays and a new one comes");

        let away = (elsewhere.as_str(), "general");
        says(&pool, away, sender, &[n("t")], "fourth").await;
        assert_eq!(mention_count(&pool, target, &room).await, (2, 1), "another channel is its own");
        assert_eq!(mention_count(&pool, target, &room_of(away.0, away.1)).await, (1, 1));

        sqlx::query("DELETE FROM groups WHERE name = ANY($1)").bind(vec![group, elsewhere]).execute(&pool).await.unwrap();
        sqlx::query("DELETE FROM users WHERE id = ANY($1)").bind(vec![sender, other, target]).execute(&pool).await.unwrap();
    }

    #[tokio::test]
    #[ignore]
    async fn no_mention_for_oneself_a_name_without_an_account_or_one_who_turned_it_off() {
        use crate::auth::tests::{row, test_db};
        let pool = test_db().await;
        let run = std::process::id();
        let n = |x: &str| format!("mx{run}-{x}");
        let sender = row(&pool, &n("a"), Some("h")).await;
        let fine = row(&pool, &n("f"), Some("h")).await;
        let bare = row(&pool, &n("u"), None).await;
        let quiet = row(&pool, &n("q"), Some("h")).await;
        let group = format!("mxg{run}");
        open_group(&pool, &group, &[sender, fine, bare, quiet]).await;
        let place = (group.as_str(), "general");
        let room = room_of(place.0, place.1);

        sqlx::query("UPDATE users SET notify = $2 WHERE id = $1").bind(quiet).bind(Settings { mention: false, ..Settings::default() }.to_doc()).execute(&pool).await.unwrap();
        assert!(says(&pool, place, sender, &[n("q")], "hi").await.is_empty(), "the setting off");
        assert_eq!(mention_count(&pool, quiet, &room).await, (0, 0));
        sqlx::query("UPDATE users SET notify = $2 WHERE id = $1").bind(quiet).bind(Settings { chat: false, ..Settings::default() }.to_doc()).execute(&pool).await.unwrap();
        assert_eq!(says(&pool, place, sender, &[n("q")], "hi").await, vec![quiet], "another kind off leaves mentions on");

        assert!(says(&pool, place, sender, &[n("a")], "me").await.is_empty(), "never oneself");
        assert!(says(&pool, place, sender, &[n("u")], "hi").await.is_empty(), "never a name without an account");
        assert_eq!(says(&pool, place, sender, &[n("a"), n("f"), n("nobody")], "hi").await, vec![fine]);
        let made: i64 = sqlx::query_scalar("SELECT count(*) FROM notifications WHERE kind = 'mention' AND user_id = ANY($1)").bind(vec![sender, bare]).fetch_one(&pool).await.unwrap();
        assert_eq!(made, 0);

        sqlx::query("DELETE FROM groups WHERE name = $1").bind(&group).execute(&pool).await.unwrap();
        sqlx::query("DELETE FROM users WHERE id = ANY($1)").bind(vec![sender, fine, bare, quiet]).execute(&pool).await.unwrap();
    }

    #[tokio::test]
    #[ignore]
    async fn a_channel_mention_reaches_only_members_who_see_it_and_did_not_mute_it() {
        use crate::auth::tests::{row, test_db};
        let pool = test_db().await;
        let run = std::process::id();
        let n = |x: &str| format!("mg{run}-{x}");
        let group = format!("mgg{run}");
        sqlx::query("INSERT INTO groups (name, badge, color) VALUES ($1, 'MEN', '#5865f2')").bind(&group).execute(&pool).await.unwrap();
        sqlx::query("INSERT INTO channels (server, name) VALUES ($1, 'secret')").bind(&group).execute(&pool).await.unwrap();
        let role: Uuid = sqlx::query_scalar("INSERT INTO roles (group_name, name, color) VALUES ($1, 'inner', '#ffffff') RETURNING id")
            .bind(&group)
            .fetch_one(&pool)
            .await
            .unwrap();
        sqlx::query("INSERT INTO channel_roles (server, channel, role_id) VALUES ($1, 'secret', $2)").bind(&group).bind(role).execute(&pool).await.unwrap();
        let sender = row(&pool, &n("a"), Some("h")).await;
        let sees = row(&pool, &n("s"), Some("h")).await;
        let blind = row(&pool, &n("x"), Some("h")).await;
        let muted = row(&pool, &n("m"), Some("h")).await;
        let banned = row(&pool, &n("b"), Some("h")).await;
        let outside = row(&pool, &n("o"), Some("h")).await;
        for user in [sender, sees, blind, muted, banned] {
            sqlx::query("INSERT INTO memberships (name, group_name, user_id) SELECT name, $1, id FROM users WHERE id = $2").bind(&group).bind(user).execute(&pool).await.unwrap();
        }
        for user in [sender, sees, muted, banned, outside] {
            sqlx::query("INSERT INTO role_members (user_id, role_id) VALUES ($1, $2) ON CONFLICT DO NOTHING").bind(user).bind(role).execute(&pool).await.unwrap();
        }
        sqlx::query("INSERT INTO channel_mutes (user_id, server, channel) VALUES ($1, $2, 'secret')").bind(muted).bind(&group).execute(&pool).await.unwrap();
        sqlx::query("INSERT INTO bans (group_name, user_id) VALUES ($1, $2)").bind(&group).bind(banned).execute(&pool).await.unwrap();
        let place = (group.as_str(), "secret");
        let room = room_of(place.0, place.1);
        let everyone: Vec<String> = ["s", "x", "m", "b", "o"].iter().map(|x| n(x)).collect();

        assert_eq!(says(&pool, place, sender, &everyone, "hi all").await, vec![sees]);
        for user in [blind, muted, banned, outside] {
            assert_eq!(mention_count(&pool, user, &room).await, (0, 0));
        }
        assert_eq!(mention_count(&pool, sees, &room).await, (1, 1));
        let admitted = mention_targets(&pool, place, sender, &[n("x")], &[blind]).await.unwrap();
        assert_eq!(admitted, vec![blind], "a site admin sees every channel");
        assert!(mention_targets(&pool, (&group, "nowhere"), sender, &[n("s")], &[]).await.unwrap().is_empty());

        assert!(channel_read(&pool, sees, false, &room, None, None).await.unwrap(), "reading the channel reads its mention");
        assert_eq!(mention_count(&pool, sees, &room).await, (1, 0));
        assert_eq!(item_ids(&pool, sees, false).await.len(), 1);

        sqlx::query("UPDATE channels SET hidden = true WHERE server = $1").bind(&group).execute(&pool).await.unwrap();
        sqlx::query("DELETE FROM roles WHERE id = $1").bind(role).execute(&pool).await.unwrap();
        assert_eq!(says(&pool, place, sender, &everyone, "still here").await, Vec::<Uuid>::new(), "hidden, its last role gone");
        assert_eq!(item_ids(&pool, sees, false).await, Vec::<i64>::new(), "what was in the inbox is hidden with it");
        sqlx::query("UPDATE memberships SET owner = true WHERE group_name = $1 AND user_id = $2").bind(&group).bind(blind).execute(&pool).await.unwrap();
        assert_eq!(says(&pool, place, sender, &everyone, "owner").await, vec![blind], "its owners still hear of it");

        sqlx::query("DELETE FROM groups WHERE name = $1").bind(&group).execute(&pool).await.unwrap();
        sqlx::query("DELETE FROM users WHERE id = ANY($1)").bind(vec![sender, sees, blind, muted, banned, outside]).execute(&pool).await.unwrap();
    }

    #[tokio::test]
    #[ignore]
    async fn a_dismiss_takes_only_the_logins_own_row() {
        use crate::auth::tests::{row, test_db};
        let pool = test_db().await;
        let run = std::process::id();
        let owner = row(&pool, &format!("owner5-{run}"), Some("owner-hash")).await;
        let other = row(&pool, &format!("other5-{run}"), Some("other-hash")).await;
        let actor = row(&pool, &format!("actor5-{run}"), Some("actor-hash")).await;
        let made = |user: Uuid| {
            let pool = pool.clone();
            async move {
                sqlx::query_scalar::<_, i64>("INSERT INTO notifications (user_id, kind, actor_id) VALUES ($1, 'follow', $2) RETURNING id")
                    .bind(user)
                    .bind(actor)
                    .fetch_one(&pool)
                    .await
                    .expect("a row")
            }
        };
        let mine = made(owner).await;
        let kept = made(owner).await;
        let theirs = made(other).await;
        let count = |id: i64| {
            let pool = pool.clone();
            async move { sqlx::query_scalar::<_, i64>("SELECT count(*) FROM notifications WHERE id = $1").bind(id).fetch_one(&pool).await.unwrap() }
        };

        assert!(!remove(&pool, owner, theirs).await.unwrap(), "another login's row is not theirs to take");
        assert_eq!(count(theirs).await, 1);
        assert!(remove(&pool, owner, mine).await.unwrap());
        assert_eq!(count(mine).await, 0);
        assert_eq!(count(kept).await, 1, "the rest of the inbox stays");
        assert!(!remove(&pool, owner, mine).await.unwrap());

        sqlx::query("DELETE FROM users WHERE id = ANY($1)").bind(vec![owner, other, actor]).execute(&pool).await.unwrap();
    }

    async fn waiting(pool: &PgPool, holder: i32, many: i64) {
        for _ in 0..500 {
            let waits: i64 = sqlx::query_scalar("SELECT count(*) FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))").bind(holder).fetch_one(pool).await.unwrap();
            if waits >= many {
                return;
            }
            tokio::time::sleep(std::time::Duration::from_millis(10)).await;
        }
        panic!("nobody waits");
    }

    async fn wide_state() -> AppState {
        let wide = sqlx::postgres::PgPoolOptions::new().max_connections(8).connect(&std::env::var("TEST_DATABASE_URL").unwrap()).await.unwrap();
        crate::test_state(wide, crate::shield::Config::from_vars(|_| None)).await
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore]
    async fn two_people_writing_to_or_naming_each_other_at_once_both_hear_of_it() {
        use crate::auth::tests::{row, test_db};
        let pool = test_db().await;
        let s = wide_state().await;
        let run = std::process::id();
        let mut people = Vec::new();
        for who in ["a", "b"] {
            let name = format!("ech{run}-{who}");
            people.push(Account { id: row(&pool, &name, Some("h")).await, name });
        }
        let ids = [people[0].id, people[1].id];
        let group = format!("ech{run}");
        open_group(&pool, &group, &ids).await;
        let place = (group.as_str(), "general");
        let (room, uid) = (room_of(place.0, place.1), channel_uid(&pool, place).await.unwrap().unwrap());
        let mut bad: Vec<String> = Vec::new();
        for ways in [["dm", "dm"], ["mention", "mention"], ["dm", "mention"]] {
            sqlx::query("DELETE FROM notifications WHERE user_id = ANY($1)").bind(ids).execute(&pool).await.unwrap();
            let mut held_open = pool.begin().await.unwrap();
            for (from, way) in ways.into_iter().enumerate() {
                sqlx::query("INSERT INTO notifications (user_id, kind, actor_id, text, channel) VALUES ($1, $2, $3, 'old', $4)")
                    .bind(ids[1 - from])
                    .bind(way)
                    .bind(ids[from])
                    .bind((way == "mention").then_some(&room))
                    .execute(&pool)
                    .await
                    .unwrap();
            }
            let holder: i32 = sqlx::query_scalar("SELECT pg_backend_pid()").fetch_one(&mut *held_open).await.unwrap();
            sqlx::query("SELECT 1 FROM notifications WHERE user_id = ANY($1) FOR UPDATE").bind(ids).execute(&mut *held_open).await.unwrap();
            let mut writes = Vec::new();
            for (from, way) in ways.into_iter().enumerate() {
                let (s, me, to) = (s.clone(), people[from].clone(), people[1 - from].clone());
                writes.push(tokio::spawn(async move {
                    match way {
                        "dm" => dm_row(&s, &to, &me, None, "new", false).await.map(|_| ()),
                        _ => mention_rows(&s.db, &s.redis, uid, &a_line(uid), me.id, "new", &[to.id]).await.map(|_| ()),
                    }
                }));
            }
            waiting(&pool, holder, 2).await;
            held_open.rollback().await.unwrap();
            for (from, write) in writes.into_iter().enumerate() {
                let done = write.await.unwrap().map_err(|e| e.message().to_owned());
                let texts: Vec<String> = sqlx::query_scalar("SELECT text FROM notifications WHERE user_id = $1 AND read_at IS NULL").bind(ids[1 - from]).fetch_all(&pool).await.unwrap();
                if done != Ok(()) || texts != ["new"] {
                    bad.push(format!("{ways:?}, person {from}: {done:?}, the other's inbox {texts:?}"));
                }
            }
        }
        sqlx::query("DELETE FROM groups WHERE name = $1").bind(&group).execute(&pool).await.unwrap();
        sqlx::query("DELETE FROM users WHERE id = ANY($1)").bind(ids).execute(&pool).await.unwrap();
        assert!(bad.is_empty(), "{bad:#?}");
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore]
    async fn a_ban_goes_through_while_people_are_being_named() {
        use crate::auth::tests::test_db;
        let pool = test_db().await;
        let s = wide_state().await;
        let run = std::process::id();
        let group = format!("bwn{run}");
        let mut ids: Vec<Uuid> = (0..4).map(|_| Uuid::from_u128(rand::random())).collect();
        ids[..3].sort();
        let name = |i: usize| format!("bwn{run}-{i}");
        for (i, id) in ids.iter().enumerate() {
            sqlx::query("INSERT INTO users (id, name, password_hash) VALUES ($1, $2, 'h')").bind(id).bind(name(i)).execute(&pool).await.unwrap();
        }
        let [talker, out, moderator, other] = <[Uuid; 4]>::try_from(ids.clone()).unwrap();
        open_group(&pool, &group, &ids).await;
        let room = room_of(&group, "general");
        let uid = channel_uid(&pool, (&group, "general")).await.unwrap().unwrap();
        sqlx::query("INSERT INTO notifications (user_id, kind, actor_id, channel) VALUES ($1, 'mention', $2, $3)").bind(moderator).bind(other).bind(&room).execute(&pool).await.unwrap();
        let mut held_open = pool.begin().await.unwrap();
        let holder: i32 = sqlx::query_scalar("SELECT pg_backend_pid() FROM notifications WHERE user_id = $1 FOR UPDATE").bind(moderator).fetch_one(&mut *held_open).await.unwrap();
        let says = |actor: Uuid, targets: Vec<Uuid>| {
            let (db, redis) = (s.db.clone(), s.redis.clone());
            tokio::spawn(async move { mention_rows(&db, &redis, uid, &a_line(uid), actor, "hi", &targets).await.map(|(_, rows)| rows.len()).map_err(|e| e.message().to_owned()) })
        };
        let pause = || tokio::time::sleep(std::time::Duration::from_millis(150));
        let first = says(talker, vec![moderator]);
        waiting(&pool, holder, 1).await;
        let banning = {
            let (s, group, name) = (s.clone(), group.clone(), name(1));
            tokio::spawn(async move { crate::group_mod::put_ban(&s.db, &s.redis, &group, (out, &name), Some(moderator), "").await.map_err(|e| e.to_string()) })
        };
        pause().await;
        let second = says(other, vec![talker, out]);
        pause().await;
        held_open.rollback().await.unwrap();
        let done = (first.await.unwrap(), banning.await.unwrap(), second.await.unwrap());
        let banned = crate::group_mod::banned(&pool, out, &group).await.unwrap();
        sqlx::query("DELETE FROM groups WHERE name = $1").bind(&group).execute(&pool).await.unwrap();
        sqlx::query("DELETE FROM users WHERE id = ANY($1)").bind(&ids).execute(&pool).await.unwrap();
        assert_eq!((done, banned), ((Ok(1), Ok(true), Ok(2)), true));
    }

    #[tokio::test]
    #[ignore]
    async fn a_notification_is_told_live_even_when_the_trim_after_it_is_cut() {
        use crate::auth::tests::{hold_rows, let_go_after_a_cut, row, test_db};
        let pool = test_db().await;
        let s = crate::test_state(crate::connect_postgres(&std::env::var("TEST_DATABASE_URL").unwrap(), true).await, crate::shield::Config::from_vars(|_| None)).await;
        let run = format!("tcut{}", std::process::id());
        let mut people = Vec::new();
        for who in ["a", "b"] {
            let name = format!("{run}-{who}");
            people.push(Account { id: row(&pool, &name, Some("h")).await, name });
        }
        let (from, to) = (&people[0], &people[1]);
        open_group(&pool, &run, &[from.id, to.id]).await;
        let line = a_line(channel_uid(&pool, (&run, "general")).await.unwrap().unwrap());
        sqlx::query("INSERT INTO notifications (user_id, kind, actor_id) SELECT $1, 'follow', $1 FROM generate_series(1, $2)").bind(to.id).bind(KEEP + 5).execute(&pool).await.unwrap();
        let last: redis::streams::StreamRangeReply = redis::AsyncCommands::xrevrange_count(&mut s.redis.clone(), presence::EVENTS_KEY, "+", "-", 1).await.unwrap();
        let since = last.ids.first().map_or("0-0".to_owned(), |e| e.id.clone());
        let held = hold_rows(&pool, &run, "DELETE ON notifications", &format!("OLD.kind = 'follow' AND OLD.user_id = '{}'", to.id)).await;
        let (dm, chat, mention, ()) = tokio::join!(
            dm_row(&s, to, from, None, "hi", false),
            chat_rows(&s.db, &s.redis, &run, "general", &line, from.id, "hi", &[], &[]),
            mention_notes(&s.db, &s.redis, (&run, "general"), &line, from.id, "hi", std::slice::from_ref(&to.name), &[]),
            let_go_after_a_cut(held),
        );
        let after: redis::streams::StreamRangeReply = redis::AsyncCommands::xrange(&mut s.redis.clone(), presence::EVENTS_KEY, format!("({since}"), "+").await.unwrap();
        let mut told: Vec<String> = after.ids.iter().filter(|e| e.get::<String>("type").as_deref() == Some("notify") && e.get::<String>("actor") == Some(from.id.to_string())).filter_map(|e| e.get("kind")).collect();
        told.sort();
        sqlx::query(&format!("DROP FUNCTION {run} CASCADE")).execute(&pool).await.unwrap();
        sqlx::query("DELETE FROM groups WHERE name = $1").bind(&run).execute(&pool).await.unwrap();
        sqlx::query("DELETE FROM users WHERE id = ANY($1)").bind(vec![from.id, to.id]).execute(&pool).await.unwrap();
        assert_eq!(told, ["chat", "dm", "mention"]);
        let words = |e: ApiError| e.message().to_owned();
        assert_eq!((dm.map_err(words), chat.map_err(words), mention.map_err(words)), (Ok(false), Ok(()), Ok(vec![to.id])));
    }

    #[tokio::test]
    #[ignore]
    async fn trimming_an_inbox_does_not_wait_for_a_row_someone_else_holds() {
        use crate::auth::tests::{row, test_db};
        let pool = test_db().await;
        let run = std::process::id();
        let mut ids = Vec::new();
        for who in ["a", "b"] {
            ids.push(row(&pool, &format!("trm{run}-{who}"), Some("h")).await);
        }
        for user in &ids {
            sqlx::query("INSERT INTO notifications (user_id, kind, actor_id) SELECT $1, 'follow', $1 FROM generate_series(1, $2)").bind(user).bind(KEEP + 2).execute(&pool).await.unwrap();
        }
        let left = || sqlx::query_scalar::<_, i64>("SELECT count(*) FROM notifications WHERE user_id = ANY($1) GROUP BY user_id ORDER BY 1").bind(&ids).fetch_all(&pool);
        let mut held_open = pool.begin().await.unwrap();
        sqlx::query("SELECT 1 FROM notifications WHERE id = (SELECT min(id) FROM notifications WHERE user_id = $1) FOR UPDATE").bind(ids[0]).execute(&mut *held_open).await.unwrap();
        let trimmed = tokio::time::timeout(std::time::Duration::from_secs(1), clip(&pool, &ids, &[])).await.is_ok();
        held_open.rollback().await.unwrap();
        let first = left().await.unwrap();
        clip(&pool, &ids, &[]).await;
        let second = left().await.unwrap();
        sqlx::query("DELETE FROM users WHERE id = ANY($1)").bind(&ids).execute(&pool).await.unwrap();
        assert!(trimmed);
        assert_eq!((first, second), (vec![KEEP, KEEP + 1], vec![KEEP, KEEP]));
    }

    struct Inbox {
        s: AppState,
        ann: Account,
        bob: Account,
    }

    impl Inbox {
        async fn new(run: &str) -> Inbox {
            use crate::auth::tests::{row, test_db};
            let s = crate::test_state(test_db().await, crate::shield::Config::from_vars(|_| None)).await;
            let mut people = Vec::new();
            for who in ["ann", "bob"] {
                let name = format!("{run}{}-{who}", std::process::id());
                people.push(Account { id: row(&s.db, &name, Some("h")).await, name });
            }
            let bob = people.pop().unwrap();
            Inbox { s, ann: people.pop().unwrap(), bob }
        }

        async fn mention(&self, room: Option<&str>) -> i64 {
            sqlx::query_scalar("INSERT INTO notifications (user_id, kind, actor_id, text, channel) VALUES ($1, 'mention', $2, 'psst', $3) RETURNING id")
                .bind(self.ann.id)
                .bind(self.bob.id)
                .bind(room)
                .fetch_one(&self.s.db)
                .await
                .unwrap()
        }

        async fn line_in_the_open_chat(&self) -> i64 {
            assert!(!dm_row(&self.s, &self.ann, &self.bob, None, "hi", false).await.ok().unwrap());
            sqlx::query_scalar("UPDATE notifications SET read_at = now() WHERE user_id = $1 AND kind = 'dm' AND read_at IS NULL RETURNING id").bind(self.ann.id).fetch_one(&self.s.db).await.unwrap()
        }

        async fn lines_in_the_open_chat(&self, lines: i64) -> Vec<i64> {
            let mut ids = Vec::new();
            for _ in 0..lines {
                ids.push(self.line_in_the_open_chat().await);
            }
            ids
        }

        async fn notice(&self) -> i64 {
            shield_row(&self.s, &self.ann, "a notice").await.ok().unwrap();
            self.kept().await[0]
        }

        async fn kept(&self) -> Vec<i64> {
            sqlx::query_scalar("SELECT id FROM notifications WHERE user_id = $1 ORDER BY id DESC").bind(self.ann.id).fetch_all(&self.s.db).await.unwrap()
        }

        async fn listed(&self) -> Vec<i64> {
            item_ids(&self.s.db, self.ann.id, false).await
        }

        async fn empty(&self) {
            sqlx::query("DELETE FROM notifications WHERE user_id = $1").bind(self.ann.id).execute(&self.s.db).await.unwrap();
        }

        async fn gone(self) {
            sqlx::query("DELETE FROM users WHERE id = ANY($1)").bind(vec![self.ann.id, self.bob.id]).execute(&self.s.db).await.unwrap();
        }
    }

    fn newest_first(ids: &[i64]) -> Vec<i64> {
        let mut ids = ids.to_vec();
        ids.sort_by(|a, b| b.cmp(a));
        ids
    }

    #[tokio::test]
    #[ignore]
    async fn an_unread_mention_stays_while_lines_are_read_in_an_open_chat() {
        let inbox = Inbox::new("ium").await;
        let mention = inbox.mention(None).await;
        let lines = inbox.lines_in_the_open_chat(KEEP).await;
        let (kept, listed) = (inbox.kept().await, inbox.listed().await);
        inbox.gone().await;
        assert!(kept.contains(&mention), "the mention is gone after {KEEP} read lines");
        let mut want = newest_first(&lines[1..]);
        want.push(mention);
        assert_eq!((kept, listed), (want.clone(), want));
    }

    #[tokio::test]
    #[ignore]
    async fn an_inbox_full_of_unread_rows_keeps_the_newest_of_them() {
        let inbox = Inbox::new("iuf").await;
        inbox.lines_in_the_open_chat(5).await;
        let mut notices = Vec::new();
        for _ in 0..KEEP + 3 {
            notices.push(inbox.notice().await);
        }
        let full = (inbox.kept().await, inbox.listed().await);
        let lines = inbox.lines_in_the_open_chat(2).await;
        let after = (inbox.kept().await, inbox.listed().await);
        inbox.gone().await;
        let want = newest_first(&notices[3..]);
        assert_eq!(full, (want.clone(), want));
        let want = newest_first(&[&notices[4..], &lines[1..]].concat());
        assert_eq!(after, (want.clone(), want));
    }

    #[tokio::test]
    #[ignore]
    async fn the_list_is_what_the_trim_keeps_also_beside_an_older_api() {
        let inbox = Inbox::new("iol").await;
        let mut mentions = Vec::new();
        for _ in 0..3 {
            mentions.push(inbox.mention(None).await);
        }
        sqlx::query("INSERT INTO notifications (user_id, kind, actor_id, read_at) SELECT $1, 'dm', $2, now() FROM generate_series(1, $3)").bind(inbox.ann.id).bind(inbox.bob.id).bind(KEEP + 9).execute(&inbox.s.db).await.unwrap();
        let untrimmed = inbox.listed().await;
        clip(&inbox.s.db, &[inbox.ann.id], &[]).await;
        let trimmed = (inbox.kept().await, inbox.listed().await);
        sqlx::query("INSERT INTO notifications (user_id, kind, actor_id, read_at) SELECT $1, 'dm', $2, now() FROM generate_series(1, $3)").bind(inbox.ann.id).bind(inbox.bob.id).bind(KEEP).execute(&inbox.s.db).await.unwrap();
        sqlx::query("DELETE FROM notifications WHERE id IN (SELECT id FROM (SELECT id, row_number() OVER (PARTITION BY user_id ORDER BY id DESC) AS n FROM notifications WHERE user_id = $1) ranked WHERE n > $2)").bind(inbox.ann.id).bind(KEEP).execute(&inbox.s.db).await.unwrap();
        let older = (inbox.kept().await, inbox.listed().await);
        let next = inbox.mention(None).await;
        let lines = inbox.lines_in_the_open_chat(KEEP + 2).await;
        let newer = (inbox.kept().await, inbox.listed().await);
        inbox.gone().await;
        assert_eq!(untrimmed.len() as i64, KEEP);
        assert_eq!(untrimmed[untrimmed.len() - 3..], newest_first(&mentions));
        assert_eq!(trimmed, (untrimmed.clone(), untrimmed));
        assert_eq!((older.0.len() as i64, older.0.contains(&mentions[0])), (KEEP, false));
        assert_eq!(older.0, older.1);
        let mut want = newest_first(&lines[3..]);
        want.push(next);
        assert_eq!(newer, (want.clone(), want));
    }

    #[tokio::test]
    #[ignore]
    async fn unread_rows_of_a_channel_out_of_sight_take_no_room_from_the_others() {
        let mut inbox = Inbox::new("ioo").await;
        let room = format!("ioo{}", std::process::id());
        open_group(&inbox.s.db, &room, &[]).await;
        sqlx::query("UPDATE channels SET hidden = true WHERE server = $1").bind(&room).execute(&inbox.s.db).await.unwrap();
        let general = room_of(&room, "general");
        let mut seen = Vec::new();
        for admin in [false, true] {
            inbox.empty().await;
            inbox.s.admins = if admin { vec![inbox.ann.clone()] } else { Vec::new() };
            let hidden = inbox.mention(Some(&general)).await;
            let lines = inbox.lines_in_the_open_chat(KEEP).await;
            let kept = inbox.kept().await;
            seen.push((kept.contains(&hidden), kept.contains(&lines[0]), kept.len() as i64));
        }
        sqlx::query("DELETE FROM groups WHERE name = $1").bind(&room).execute(&inbox.s.db).await.unwrap();
        inbox.gone().await;
        assert_eq!(seen, [(false, true, KEEP), (true, false, KEEP)]);
    }

    #[tokio::test]
    #[ignore]
    async fn muting_and_notifications_follow_what_a_person_can_see() {
        use crate::auth::tests::{row, test_db};
        let mut s = crate::test_state(test_db().await, crate::shield::Config::from_vars(|_| None)).await;
        let db = s.db.clone();
        let mut redis = s.redis.clone();
        let run = std::process::id();
        let group = format!("mfs{run}");
        sqlx::query("INSERT INTO groups (name, badge, color) VALUES ($1, 'MFS', '#5865f2')").bind(&group).execute(&db).await.unwrap();
        sqlx::query("INSERT INTO channels (server, name, home) VALUES ($1, 'general', true), ($1, 'kept', false), ($1, 'open', false)").bind(&group).execute(&db).await.unwrap();
        let role: Uuid = sqlx::query_scalar("INSERT INTO roles (group_name, name, color) VALUES ($1, 'crew', '#ffffff') RETURNING id").bind(&group).fetch_one(&db).await.unwrap();
        sqlx::query("INSERT INTO channel_roles (server, channel, role_id) VALUES ($1, 'kept', $2)").bind(&group).bind(role).execute(&db).await.unwrap();
        let mut ids = HashMap::new();
        let mut cookies = HashMap::from([("nobody", String::new())]);
        for (at, who) in ["owner", "crewer", "member", "outsider", "admin"].into_iter().enumerate() {
            let name = format!("mfs{run}-{who}");
            let id = row(&db, &name, Some("h")).await;
            let token = format!("{:064x}", (u64::from(run) << 8) + 32 + at as u64);
            sqlx::query("INSERT INTO logins (token_hash, user_id, name, expires_at) VALUES (sha256(convert_to($1, 'UTF8')), $2, $3, now() + interval '1 day')").bind(&token).bind(id).bind(&name).execute(&db).await.unwrap();
            if who == "admin" {
                s.admins = vec![Account { id, name: name.clone() }];
            } else if who != "outsider" {
                sqlx::query("INSERT INTO memberships (name, group_name, user_id, owner) VALUES ($1, $2, $3, $4)").bind(&name).bind(&group).bind(id).bind(who == "owner").execute(&db).await.unwrap();
            }
            ids.insert(who, id);
            cookies.insert(who, format!("login={token}"));
        }
        let give = |who: &str| sqlx::query("INSERT INTO role_members (role_id, user_id) VALUES ($1, $2)").bind(role).bind(ids[who]).execute(&db);
        give("crewer").await.unwrap();
        for who in ["owner", "member", "admin"] {
            for channel in ["general", "kept", "open"] {
                sqlx::query("INSERT INTO notifications (user_id, kind, actor_id, text, channel) VALUES ($1, 'chat', $2, 'words', $3)").bind(ids[who]).bind(ids["crewer"]).bind(room_of(&group, channel)).execute(&db).await.unwrap();
            }
            sqlx::query("INSERT INTO notifications (user_id, kind, actor_id) VALUES ($1, 'follow', $2)").bind(ids[who]).bind(ids["crewer"]).execute(&db).await.unwrap();
            sqlx::query("INSERT INTO follows (follower_id, followed_id) VALUES ($1, $2)").bind(ids["crewer"]).bind(ids[who]).execute(&db).await.unwrap();
        }

        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}/api", listener.local_addr().unwrap());
        let server = tokio::spawn(async move { axum::serve(listener, crate::router(s)).await.unwrap() });
        let http = reqwest::Client::new();
        let ask = |who: &str, method: &str, path: String, body: Value| {
            let ask = http.request(method.parse().unwrap(), format!("{base}/{path}")).header("cookie", cookies[who].clone());
            let ask = if body.is_null() { ask } else { ask.json(&body) };
            async move {
                let answer = ask.send().await.unwrap();
                (answer.status().as_u16(), answer.text().await.unwrap())
            }
        };
        let mute = |who: &'static str, method: &'static str, channel: &str| ask(who, method, format!("groups/{group}/channels/{channel}/mute"), Value::Null);
        let lists = |who: &'static str| {
            let (room, explore, inbox) = (ask(who, "GET", format!("groups/{group}"), Value::Null), ask(who, "GET", "explore".into(), Value::Null), ask(who, "GET", "notifications".into(), Value::Null));
            let group = group.clone();
            async move {
                let read = |(status, text): (u16, String)| {
                    assert_eq!(status, 200, "{text}");
                    serde_json::from_str::<Value>(&text).unwrap()
                };
                let (room, explore, inbox) = (read(room.await), read(explore.await), read(inbox.await));
                let names = |list: &Value| list.as_array().into_iter().flatten().map(|n| n.as_str().unwrap().to_owned()).collect::<Vec<String>>();
                let yours = explore["yours"].as_array().unwrap().iter().find(|g| g["name"] == json!(group)).map(|g| names(&g["muted"])).unwrap_or_default();
                let noted = inbox["items"].as_array().unwrap().iter().map(|i| i["channel"].as_str().map_or_else(|| i["kind"].as_str().unwrap().to_owned(), |c| c.rsplit('/').next().unwrap().to_owned())).collect::<Vec<String>>();
                (names(&room["muted"]), yours, noted)
            }
        };
        let list = |names: &[&str]| names.iter().map(|n| (*n).to_owned()).collect::<Vec<String>>();
        let mut wrong: Vec<String> = Vec::new();

        for method in ["PUT", "DELETE"] {
            for who in ["member", "outsider"] {
                let (kept, made_up) = (mute(who, method, "kept").await, mute(who, method, "nope").await);
                if kept != made_up || kept.0 != 404 {
                    wrong.push(format!("{method} by {who}: {kept:?} and {made_up:?}"));
                }
            }
            for (who, channel) in [("owner", "kept"), ("crewer", "kept"), ("admin", "kept"), ("member", "open"), ("outsider", "open")] {
                let answer = mute(who, method, channel).await;
                if answer.0 != 204 {
                    wrong.push(format!("{method} by {who} on {channel}: {answer:?}"));
                }
            }
        }
        if mute("nobody", "PUT", "kept").await.0 != 401 {
            wrong.push("nobody mutes".into());
        }

        give("member").await.unwrap();
        for (who, channel) in [("member", "kept"), ("member", "open"), ("owner", "kept")] {
            assert_eq!(mute(who, "PUT", channel).await.0, 204);
        }
        let take = || sqlx::query("DELETE FROM role_members WHERE role_id = $1 AND user_id = $2").bind(role).bind(ids["member"]).execute(&db);
        take().await.unwrap();
        assert_eq!(ask("owner", "PUT", format!("groups/{group}/channels/kept"), json!({ "name": "later" })).await.0, 200);
        let mut check = |step: &str, got: (Vec<String>, Vec<String>, Vec<String>), muted: &[&str], yours: &[&str], noted: &[&str]| {
            if got != (list(muted), list(yours), list(noted)) {
                wrong.push(format!("{step}: {got:?}"));
            }
        };
        check("without the role", lists("member").await, &["open"], &["open"], &["follow", "open", "general"]);
        check("the owner", lists("owner").await, &["later"], &["later"], &["follow", "open", "later", "general"]);
        check("a site admin", lists("admin").await, &[], &[], &["follow", "open", "later", "general"]);

        let last: redis::streams::StreamRangeReply = redis::AsyncCommands::xrevrange_count(&mut redis, crate::presence::EVENTS_KEY, "+", "-", 1).await.unwrap();
        let since = last.ids.first().map_or_else(|| "0-0".to_owned(), |e| e.id.clone());
        for channel in ["later", "nope", "general"] {
            assert_eq!(ask("member", "PUT", format!("groups/{group}/channels/{channel}/read"), Value::Null).await.0, 204);
        }
        let after: redis::streams::StreamRangeReply = redis::AsyncCommands::xrange(&mut redis, crate::presence::EVENTS_KEY, format!("({since}"), "+").await.unwrap();
        let told: Vec<String> = after.ids.iter().filter(|e| e.get::<String>("name") == Some(format!("mfs{run}-member"))).filter_map(|e| e.get::<String>("channel")).collect();

        give("member").await.unwrap();
        check("with the role again", lists("member").await, &["later", "open"], &["later", "open"], &["follow", "open", "later", "general"]);
        let unread: Vec<String> = sqlx::query_scalar("SELECT channel FROM notifications WHERE user_id = $1 AND read_at IS NULL AND channel IS NOT NULL ORDER BY channel").bind(ids["member"]).fetch_all(&db).await.unwrap();
        take().await.unwrap();
        assert_eq!(ask("owner", "DELETE", format!("groups/{group}/channels/later"), Value::Null).await.0, 204);
        check("once it is gone", lists("member").await, &["open"], &["open"], &["follow", "open", "general"]);
        server.abort();

        sqlx::query("DELETE FROM groups WHERE name = $1").bind(&group).execute(&db).await.unwrap();
        sqlx::query("DELETE FROM users WHERE id = ANY($1)").bind(ids.values().copied().collect::<Vec<_>>()).execute(&db).await.unwrap();
        if told != [room_of(&group, "general")] {
            wrong.push(format!("reading tells {told:?}"));
        }
        if unread != [room_of(&group, "later"), room_of(&group, "open")] {
            wrong.push(format!("still unread: {unread:?}"));
        }
        assert!(wrong.is_empty(), "{}", wrong.join("\n"));
    }
}
