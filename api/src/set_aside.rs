use axum::http::StatusCode;
use sqlx::{PgConnection, PgPool, Postgres, Transaction};
use uuid::Uuid;

use crate::chat::{react_key, room_key};
use crate::timings::Redis;
use crate::ApiError;

pub(crate) fn aside(room: &str, uid: Uuid) -> String {
    format!("{room}~{uid}")
}

fn aside_key(key: &str, uid: Uuid) -> String {
    format!("aside:{}", aside(key, uid))
}

pub(crate) async fn move_rows(tx: &mut PgConnection, from: &str, to: &str) -> Result<(), sqlx::Error> {
    for sql in [
        "UPDATE chat_lines SET channel = $2 WHERE channel = $1",
        "UPDATE chat_reactions SET channel = $2 WHERE channel = $1",
        "UPDATE chat_embeds SET channel = $2 WHERE channel = $1",
    ] {
        sqlx::query(sql).bind(from).bind(to).execute(&mut *tx).await?;
    }
    Ok(())
}

async fn held_room(tx: &mut PgConnection, uid: Uuid) -> Result<Option<String>, sqlx::Error> {
    sqlx::query_scalar("SELECT server || '/' || name FROM channels WHERE uid = $1 FOR KEY SHARE").bind(uid).fetch_optional(tx).await
}

pub(crate) async fn room_now(tx: &mut PgConnection, room: &str, uid: Uuid) -> Result<String, sqlx::Error> {
    Ok(held_room(tx, uid).await?.unwrap_or_else(|| aside(room, uid)))
}

pub(crate) struct Held {
    pub(crate) tx: Transaction<'static, Postgres>,
    pub(crate) room: String,
}

pub(crate) async fn hold(db: &PgPool, uid: Uuid) -> Result<Option<Held>, sqlx::Error> {
    let mut tx = db.begin().await?;
    Ok(held_room(&mut tx, uid).await?.map(|room| Held { tx, room }))
}

async fn move_key(redis: &Redis, from: &str, to: &str) -> Result<(), ApiError> {
    match redis::cmd("RENAMENX").arg(from).arg(to).query_async::<bool>(&mut redis.clone()).await {
        Ok(true) => Ok(()),
        Ok(false) => Err(ApiError::new(StatusCode::SERVICE_UNAVAILABLE, "chat is busy, try again")),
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
