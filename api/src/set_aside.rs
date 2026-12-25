use std::time::Duration;

use axum::http::StatusCode;
use sqlx::{PgConnection, PgPool, Postgres, Transaction};
use tokio::sync::{Semaphore, SemaphorePermit};
use tokio::time::{sleep, timeout_at, Instant};
use uuid::Uuid;

use crate::chat::{react_key, room_key};
use crate::timings::Redis;
use crate::ApiError;

const HOLDS: usize = 4;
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

pub(crate) async fn move_rows(tx: &mut PgConnection, from: &str, to: &str) -> Result<(), sqlx::Error> {
    crate::db_pool::allow_big_change(tx).await?;
    for sql in [
        "UPDATE chat_lines SET channel = $2 WHERE channel = $1",
        "UPDATE chat_reactions SET channel = $2 WHERE channel = $1",
        "UPDATE chat_embeds SET channel = $2 WHERE channel = $1",
        "UPDATE chat_images SET posted_channel = $2 WHERE posted_channel = $1",
        "UPDATE chat_videos SET posted_channel = $2 WHERE posted_channel = $1",
        "UPDATE chat_audio SET posted_channel = $2 WHERE posted_channel = $1",
    ] {
        sqlx::query(sql).bind(from).bind(to).execute(&mut *tx).await?;
    }
    Ok(())
}

enum Look {
    Held(String),
    Taken,
    Gone,
}

async fn look(tx: &mut PgConnection, uid: Uuid) -> Result<Look, sqlx::Error> {
    let (there, room): (bool, Option<String>) = sqlx::query_as(
        "WITH held AS (SELECT server || '/' || name AS room FROM channels WHERE uid = $1 FOR KEY SHARE SKIP LOCKED)
         SELECT EXISTS (SELECT 1 FROM channels WHERE uid = $1), (SELECT room FROM held)",
    )
    .bind(uid)
    .fetch_one(tx)
    .await?;
    Ok(match room {
        Some(room) => Look::Held(room),
        None if there => Look::Taken,
        None => Look::Gone,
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

pub(crate) async fn begin_in(db: &PgPool, room: &str, uid: Uuid) -> Result<(Transaction<'static, Postgres>, String), sqlx::Error> {
    let mut pause = Pause(FIRST_PAUSE);
    loop {
        let mut tx = db.begin().await?;
        match look(&mut tx, uid).await? {
            Look::Held(room) => return Ok((tx, room)),
            Look::Gone => return Ok((tx, aside(room, uid))),
            Look::Taken => tx.rollback().await?,
        }
        sleep(pause.next()).await;
    }
}

pub(crate) struct Held {
    pub(crate) uid: Uuid,
    pub(crate) tx: Transaction<'static, Postgres>,
    pub(crate) room: String,
    pub(crate) slot: SemaphorePermit<'static>,
}

pub(crate) async fn hold(db: &PgPool, uid: Uuid) -> Result<Option<Held>, ApiError> {
    let until = Instant::now() + HOLD_WAIT;
    let mut pause = Pause(FIRST_PAUSE);
    loop {
        let Ok(Ok(slot)) = timeout_at(until, SLOTS.acquire()).await else { return Err(busy()) };
        let mut tx = db.begin().await?;
        match look(&mut tx, uid).await? {
            Look::Held(room) => return Ok(Some(Held { uid, tx, room, slot })),
            Look::Gone => return Ok(None),
            Look::Taken => tx.rollback().await?,
        }
        #[cfg(test)]
        testing::turn_away(uid);
        drop(slot);
        let next = Instant::now() + pause.next();
        if next >= until {
            return Err(busy());
        }
        tokio::time::sleep_until(next).await;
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
    move_key(redis, &room_key(from), &room_key(to)).await
}

pub(crate) async fn move_stream_back(redis: &Redis, from: &str, to: &str) {
    if let Err(e) = move_stream(redis, from, to).await {
        log::warn!("{to}: the stream was not moved back from {from}: {}", e.message());
    }
}

pub(crate) async fn free_name(tx: &mut PgConnection, redis: &Redis, room: &str) -> Result<(), ApiError> {
    let uid = Uuid::from_u128(rand::random());
    move_rows(tx, room, &aside(room, uid)).await?;
    for key in [room_key(room), react_key(room)] {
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
mod tests {
    use super::*;

    #[test]
    fn a_set_aside_room_is_no_channels_name() {
        let to = aside("cats/general", Uuid::nil());
        let (_, name) = to.split_once('/').unwrap();
        assert!(!crate::valid_name(name));
        assert!(!aside_key(&room_key("cats/general"), Uuid::nil()).starts_with("chat"));
    }
}
