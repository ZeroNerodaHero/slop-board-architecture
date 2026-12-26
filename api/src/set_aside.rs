use std::time::Duration;

use axum::http::StatusCode;
use sqlx::{PgConnection, PgPool, Postgres, Transaction};
use tokio::sync::{Semaphore, SemaphorePermit};
use tokio::time::{sleep, timeout_at, Instant};
use uuid::Uuid;

use crate::chat::{gone_key, react_key, room_key};
use crate::timings::Redis;
use crate::ApiError;

const HOLDS: usize = 2;
const HOLD_WAIT: Duration = Duration::from_secs(5);
const FIRST_PAUSE: Duration = Duration::from_millis(10);
const LONGEST_PAUSE: Duration = Duration::from_millis(200);

static SLOTS: Semaphore = Semaphore::const_new(HOLDS);

fn busy() -> ApiError {
    ApiError::new(StatusCode::SERVICE_UNAVAILABLE, "chat is busy, try again")
}

pub(crate) fn aside(room: &str, uid: Uuid) -> String {
    format!("{room}~{uid}")
}

fn aside_key(key: &str, uid: Uuid) -> String {
    format!("aside:{}", aside(key, uid))
}

macro_rules! key_sql {
    ($c:literal) => {
        concat!("COALESCE(", $c, ".lines_key, ", $c, ".server || '/' || ", $c, ".name)")
    };
}
pub(crate) use key_sql;

macro_rules! named_sql {
    ($c:literal, $room:literal) => {
        concat!($c, ".server = split_part(", $room, ", '/', 1) AND ", $c, ".name = split_part(", $room, ", '/', 2)")
    };
}
pub(crate) use named_sql;

pub(crate) const RENAME_KEEPS_KEY: &str = "lines_key = COALESCE(lines_key, server || '/' || name)";

pub(crate) async fn key_of(db: impl sqlx::PgExecutor<'_>, room: &str) -> Result<Option<String>, sqlx::Error> {
    sqlx::query_scalar(concat!("SELECT ", key_sql!("c"), " FROM channels c WHERE ", named_sql!("c", "$1"))).bind(room).fetch_optional(db).await
}

pub(crate) async fn channel_deleted(tx: &mut PgConnection, server: &str, key: &str, had_roles: bool) -> Result<(), sqlx::Error> {
    sqlx::query(
        "INSERT INTO deleted_channels (server, lines_key, had_roles) VALUES ($1, $2, $3)
         ON CONFLICT (server, lines_key) DO UPDATE SET had_roles = deleted_channels.had_roles OR EXCLUDED.had_roles",
    )
    .bind(server)
    .bind(key)
    .bind(had_roles)
    .execute(tx)
    .await?;
    Ok(())
}

pub(crate) async fn group_deleted(tx: &mut PgConnection, server: &str) -> Result<(), sqlx::Error> {
    sqlx::query("DELETE FROM deleted_channels WHERE server = $1").bind(server).execute(tx).await?;
    Ok(())
}

enum Look {
    Held(String, String),
    Taken,
    Gone,
}

async fn look(tx: &mut PgConnection, uid: Uuid) -> Result<Look, sqlx::Error> {
    let (there, room, key): (bool, Option<String>, Option<String>) = sqlx::query_as(concat!(
        "WITH held AS (SELECT c.server || '/' || c.name AS room, ",
        key_sql!("c"),
        " AS key FROM channels c WHERE c.uid = $1 FOR KEY SHARE SKIP LOCKED)
         SELECT EXISTS (SELECT 1 FROM channels WHERE uid = $1), (SELECT room FROM held), (SELECT key FROM held)"
    ))
    .bind(uid)
    .fetch_one(tx)
    .await?;
    Ok(match room.zip(key) {
        Some((room, key)) => Look::Held(room, key),
        None if there => Look::Taken,
        None => Look::Gone,
    })
}

async fn look_to_delete(tx: &mut PgConnection, uid: Uuid) -> Result<Look, sqlx::Error> {
    Ok(match look(tx, uid).await? {
        Look::Held(..) if !crate::notify::deletes_take_turns(tx, uid).await? => Look::Taken,
        found => found,
    })
}

struct Pause(Duration);

impl Pause {
    fn next(&mut self) -> Duration {
        let now = self.0;
        self.0 = (now * 2).min(LONGEST_PAUSE);
        now
    }
}

pub(crate) struct Begun {
    pub(crate) tx: Transaction<'static, Postgres>,
    pub(crate) room: Option<String>,
    pub(crate) key: String,
}

pub(crate) async fn begin_in(db: &PgPool, room: &str, uid: Uuid) -> Result<Begun, sqlx::Error> {
    let mut pause = Pause(FIRST_PAUSE);
    loop {
        let mut tx = db.begin().await?;
        match look(&mut tx, uid).await? {
            Look::Held(room, key) => return Ok(Begun { tx, room: Some(room), key }),
            Look::Gone => return Ok(Begun { tx, room: None, key: aside(room, uid) }),
            Look::Taken => tx.rollback().await?,
        }
        sleep(pause.next()).await;
    }
}

pub(crate) async fn begin_to_delete(db: &PgPool, uid: Uuid) -> Result<Option<(Transaction<'static, Postgres>, String)>, ApiError> {
    let until = Instant::now() + HOLD_WAIT;
    let mut pause = Pause(FIRST_PAUSE);
    loop {
        let Ok(tx) = timeout_at(until, db.begin()).await else { return Err(busy()) };
        let mut tx = tx?;
        match look_to_delete(&mut tx, uid).await? {
            Look::Held(room, _) => return Ok(Some((tx, room))),
            Look::Gone => return Ok(None),
            Look::Taken => tx.rollback().await?,
        }
        #[cfg(test)]
        testing::turn_away(uid);
        wait_until(until, &mut pause).await?;
    }
}

async fn wait_until(until: Instant, pause: &mut Pause) -> Result<(), ApiError> {
    let next = Instant::now() + pause.next();
    if next >= until {
        return Err(busy());
    }
    tokio::time::sleep_until(next).await;
    Ok(())
}

pub(crate) struct Held {
    pub(crate) uid: Uuid,
    pub(crate) tx: Transaction<'static, Postgres>,
    pub(crate) room: String,
    pub(crate) key: String,
    pub(crate) slot: SemaphorePermit<'static>,
}

#[derive(Clone, Copy)]
pub(crate) enum To {
    Write,
    Delete,
}

pub(crate) async fn hold(db: &PgPool, uid: Uuid) -> Result<Option<Held>, ApiError> {
    hold_to(To::Write, db, uid).await
}

pub(crate) async fn hold_to(to: To, db: &PgPool, uid: Uuid) -> Result<Option<Held>, ApiError> {
    let until = Instant::now() + HOLD_WAIT;
    let mut pause = Pause(FIRST_PAUSE);
    loop {
        let Ok(Ok(slot)) = timeout_at(until, SLOTS.acquire()).await else { return Err(busy()) };
        let Ok(tx) = timeout_at(until, db.begin()).await else { return Err(busy()) };
        let mut tx = tx?;
        let found = match to {
            To::Write => look(&mut tx, uid).await?,
            To::Delete => look_to_delete(&mut tx, uid).await?,
        };
        match found {
            Look::Held(room, key) => return Ok(Some(Held { uid, tx, room, key, slot })),
            Look::Gone => return Ok(None),
            Look::Taken => tx.rollback().await?,
        }
        #[cfg(test)]
        testing::turn_away(uid);
        drop(slot);
        wait_until(until, &mut pause).await?;
    }
}

async fn move_key(redis: &Redis, from: &str, to: &str) -> Result<(), ApiError> {
    match redis::cmd("RENAMENX").arg(from).arg(to).query_async::<bool>(&mut redis.clone()).await {
        Ok(true) => Ok(()),
        Ok(false) => Err(busy()),
        Err(e) if e.to_string().contains("no such key") => Ok(()),
        Err(e) => Err(e.into()),
    }
}

pub(crate) async fn move_stream(redis: &Redis, from: &str, to: &str) -> Result<(), ApiError> {
    move_key(redis, &room_key(from), &room_key(to)).await?;
    move_key(redis, &gone_key(from), &gone_key(to)).await
}

pub(crate) async fn move_stream_back(redis: &Redis, from: &str, to: &str) {
    if let Err(e) = move_stream(redis, from, to).await {
        log::warn!("{to}: the stream was not moved back from {from}: {}", e.message());
    }
}

pub(crate) async fn free_streams(redis: &Redis, room: &str) -> Result<(), ApiError> {
    let uid = Uuid::from_u128(rand::random());
    for key in [room_key(room), react_key(room), gone_key(room)] {
        move_key(redis, &key, &aside_key(&key, uid)).await?;
    }
    Ok(())
}

#[cfg(test)]
pub(crate) mod testing {
    use std::collections::HashMap;
    use std::sync::{LazyLock, Mutex};

    use uuid::Uuid;

    static TURNED_AWAY: LazyLock<Mutex<HashMap<Uuid, usize>>> = LazyLock::new(Mutex::default);

    pub(super) fn turn_away(uid: Uuid) {
        *TURNED_AWAY.lock().unwrap().entry(uid).or_default() += 1;
    }

    pub(crate) fn turned_away(uid: Uuid) -> usize {
        TURNED_AWAY.lock().unwrap().get(&uid).copied().unwrap_or(0)
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    pub(crate) async fn open_room(db: &PgPool, room: &str) {
        let (group, channel) = room.split_once('/').unwrap();
        sqlx::query("INSERT INTO groups (name, badge, color) VALUES ($1, 'RM', '#5865f2') ON CONFLICT DO NOTHING").bind(group).execute(db).await.unwrap();
        sqlx::query("INSERT INTO channels (server, name) VALUES ($1, $2)").bind(group).bind(channel).execute(db).await.unwrap();
    }

    #[test]
    fn a_set_aside_room_is_no_channels_name() {
        let to = aside("cats/general", Uuid::nil());
        let (_, name) = to.split_once('/').unwrap();
        assert!(!crate::valid_name(name));
        assert!(!aside_key(&room_key("cats/general"), Uuid::nil()).starts_with("chat"));
    }
}
