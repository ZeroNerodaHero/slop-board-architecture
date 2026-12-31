use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::routing::get;
use axum::{Json, Router};
use serde_json::{json, Map, Value};
use sqlx::PgPool;
use uuid::Uuid;

use crate::auth::Me;
use crate::chat::{with_faces, Line, Reply};
use crate::group_mod::{allows, CHANNELS};
use crate::groups::{channel_room, tell_channel, text_channel_seen};
use crate::set_aside::{hold, Held};
use crate::{history, ApiError, ApiResult, AppState};

pub(crate) const MAX_PINS: i64 = 50;

pub(crate) fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/groups/{group}/channels/{channel}/pins", get(list))
        .route("/api/groups/{group}/channels/{channel}/pins/{message}", axum::routing::post(pin).delete(unpin))
}

fn not_logged_in() -> ApiError {
    ApiError::new(StatusCode::UNAUTHORIZED, "not logged in")
}

fn no_such_channel() -> ApiError {
    ApiError::new(StatusCode::NOT_FOUND, "no such channel")
}

fn is_admin(s: &AppState, user: Option<Uuid>) -> bool {
    user.is_some_and(|id| s.admins.iter().any(|a| a.id == id))
}

async fn seen(s: &AppState, group: &str, channel: &str, user: Option<Uuid>) -> Result<(String, String, String, Uuid), ApiError> {
    let (server, room) = channel_room(&s.db, group, channel).await?;
    let channel = room[server.len() + 1..].to_owned();
    let uid = text_channel_seen(&s.db, &server, &channel, user, is_admin(s, user)).await?.ok_or_else(no_such_channel)?;
    Ok((server, channel, room, uid))
}

pub(crate) async fn pinned_ids<'e>(db: impl sqlx::PgExecutor<'e>, server: &str, channels: &[String]) -> Result<Map<String, Value>, sqlx::Error> {
    let rows: Vec<(String, String)> = sqlx::query_as(
        "SELECT channel, message_id FROM channel_pins WHERE server = $1 AND channel = ANY($2) ORDER BY pinned_at DESC, message_id DESC",
    )
    .bind(server)
    .bind(channels)
    .fetch_all(db)
    .await?;
    let mut out = Map::new();
    for (channel, id) in rows {
        if let Value::Array(ids) = out.entry(channel).or_insert_with(|| Value::Array(Vec::new())) {
            ids.push(Value::String(id));
        }
    }
    Ok(out)
}

pub(crate) async fn unquote(db: impl sqlx::PgExecutor<'_>, room: &str, id: &str) -> Result<(), sqlx::Error> {
    let Some((server, channel)) = room.split_once('/') else { return Ok(()) };
    sqlx::query("UPDATE channel_pins SET line = jsonb_set(line, '{reply}', $4) WHERE server = $1 AND channel = $2 AND line->'reply'->>'id' = $3")
        .bind(server)
        .bind(channel)
        .bind(id)
        .bind(json!(Reply::gone(id)))
        .execute(db)
        .await?;
    Ok(())
}

type PinRow = (Value, Option<Uuid>, Option<String>, i64);

async fn sealed_of(db: &PgPool, room: &str, rows: &[PinRow], viewer: Option<Uuid>) -> Result<Vec<Value>, sqlx::Error> {
    let sealed_ids: Vec<i64> = rows.iter().filter_map(|(line, _, _, _)| line["sealed_id"].as_i64()).collect();
    let server = room.split_once('/').map_or(room, |(server, _)| server);
    if sealed_ids.is_empty() {
        return Ok(Vec::new());
    }
    crate::shield_groups::sealed_lines_by_id(db, viewer, server, &sealed_ids).await
}

async fn pins_json(db: &PgPool, room: &str, rows: Vec<PinRow>, sealed: Vec<Value>) -> Vec<Value> {
    let mut out: Vec<(i64, Value)> = Vec::new();
    for (line, _, by, at) in &rows {
        let Some(id) = line["sealed_id"].as_i64() else { continue };
        let Some(Value::Object(mut one)) = sealed.iter().find(|l| l["id"] == json!(format!("s{id}"))).cloned() else { continue };
        one.insert("pinned_by".into(), json!(by));
        one.insert("pinned_at".into(), json!(at));
        out.push((*at, Value::Object(one)));
    }
    let plain = plain_pins(db, room, rows.into_iter().filter(|(line, _, _, _)| line.get("sealed_id").is_none()).collect()).await;
    out.extend(plain.into_iter().map(|p| (p["pinned_at"].as_i64().unwrap_or(0), p)));
    out.sort_by(|a, b| b.0.cmp(&a.0));
    out.into_iter().map(|(_, v)| v).collect()
}

async fn plain_pins(db: &PgPool, room: &str, rows: Vec<PinRow>) -> Vec<Value> {
    let mut kept: Vec<(Line, Option<String>, i64)> = rows
        .into_iter()
        .filter_map(|(line, speaker, by, at)| {
            let mut line: Line = serde_json::from_value(line).ok()?;
            line.user_id = speaker;
            Some((line, by, at))
        })
        .collect();
    with_faces(db, kept.iter_mut().map(|(line, _, _)| line)).await;
    crate::unfurl::with_embeds(db, kept.iter_mut().map(|(line, _, _)| (room, line))).await;
    kept.into_iter()
        .filter_map(|(line, by, at)| {
            let Value::Object(mut out) = serde_json::to_value(line).ok()? else { return None };
            out.insert("pinned_by".into(), json!(by));
            out.insert("pinned_at".into(), json!(at));
            Some(Value::Object(out))
        })
        .collect()
}

const PIN_COLUMNS: &str = "p.line, p.speaker_id, u.name, (EXTRACT(EPOCH FROM p.pinned_at) * 1000)::bigint
                           FROM channel_pins p LEFT JOIN users u ON u.id = p.pinned_by";

async fn list(State(s): State<AppState>, Path((group, channel)): Path<(String, String)>, Me(me): Me) -> ApiResult {
    let user = me.as_ref().map(|a| a.id);
    let (server, channel, room, _) = seen(&s, &group, &channel, user).await?;
    let sql = format!("SELECT {PIN_COLUMNS} WHERE p.server = $1 AND p.channel = $2 ORDER BY p.pinned_at DESC, p.message_id DESC");
    let rows: Vec<PinRow> = sqlx::query_as(&sql).bind(&server).bind(&channel).fetch_all(&s.db).await?;
    let sealed = sealed_of(&s.db, &room, &rows, user).await.unwrap_or_default();
    Ok(Json(json!({ "pins": pins_json(&s.db, &room, rows, sealed).await })))
}

async fn pin(State(s): State<AppState>, Path((group, channel, message)): Path<(String, String, String)>, Me(me): Me) -> ApiResult {
    let who = me.ok_or_else(not_logged_in)?;
    let (server, _, _, uid) = seen(&s, &group, &channel, Some(who.id)).await?;
    if !allows(&s, who.id, &server, CHANNELS).await? {
        return Err(ApiError::new(StatusCode::FORBIDDEN, "you can't pin here"));
    }
    let sealed = crate::shield_groups::sealed_id(&message);
    let id = match sealed {
        Some(n) => format!("s{n}"),
        None => history::stream_id(&message)?,
    };
    let mut tx = s.db.begin().await?;
    let channel: Option<String> = sqlx::query_scalar("SELECT name FROM channels WHERE server = $1 AND uid = $2 AND kind = 'text' FOR UPDATE")
        .bind(&server)
        .bind(uid)
        .fetch_optional(&mut *tx)
        .await?;
    let channel = channel.ok_or_else(no_such_channel)?;
    let room = format!("{server}/{channel}");
    let line = match sealed {
        Some(n) => sqlx::query_scalar("SELECT from_id FROM sealed_lines WHERE id = $1 AND server = $2 AND channel = $3")
            .bind(n)
            .bind(&server)
            .bind(&channel)
            .fetch_optional(&mut *tx)
            .await?
            .map(|speaker: Option<Uuid>| (speaker, json!({ "sealed_id": n }))),
        None => match history::line_at(&mut *tx, &mut s.redis.clone(), &room, &id).await? {
            Some(line) => {
                let kept = serde_json::to_value(&line).map_err(|e| ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
                Some((line.user_id, kept))
            }
            None => None,
        },
    };
    let Some((speaker, kept)) = line else { return Err(ApiError::new(StatusCode::NOT_FOUND, "no such line")) };
    let (count, already): (i64, bool) = sqlx::query_as(
        "SELECT count(*), COALESCE(bool_or(message_id = $3), false) FROM channel_pins WHERE server = $1 AND channel = $2",
    )
    .bind(&server)
    .bind(&channel)
    .bind(&id)
    .fetch_one(&mut *tx)
    .await?;
    if !already {
        if count >= MAX_PINS {
            return Err(ApiError::new(StatusCode::BAD_REQUEST, format!("{MAX_PINS} pins at most: unpin one first")));
        }
        sqlx::query("INSERT INTO channel_pins (server, channel, message_id, line, speaker_id, pinned_by) VALUES ($1, $2, $3, $4, $5, $6)")
            .bind(&server)
            .bind(&channel)
            .bind(&id)
            .bind(&kept)
            .bind(speaker)
            .bind(who.id)
            .execute(&mut *tx)
            .await?;
    }
    tx.commit().await?;
    if !already {
        log::info!("{}: pinned {id} in #{channel} of {server}", who.name);
        tell_channel(&s, &server, uid, "pin", json!({ "channel": channel, "id": id })).await;
    }
    let sql = format!("SELECT {PIN_COLUMNS} WHERE p.server = $1 AND p.channel = (SELECT c.name FROM channels c WHERE c.uid = $2) AND p.message_id = $3");
    let rows: Vec<PinRow> = crate::db_pool::follow_up(|| sqlx::query_as(&sql).bind(&server).bind(uid).bind(&id).fetch_all(&s.db)).await?;
    let sealed = crate::db_pool::follow_up(|| sealed_of(&s.db, &room, &rows, Some(who.id))).await?;
    let pin = pins_json(&s.db, &room, rows, sealed).await.into_iter().next().ok_or_else(no_such_channel)?;
    Ok(Json(pin))
}

async fn unpin(State(s): State<AppState>, Path((group, channel, message)): Path<(String, String, String)>, Me(me): Me) -> Result<StatusCode, ApiError> {
    let who = me.ok_or_else(not_logged_in)?;
    let (server, channel, _, uid) = seen(&s, &group, &channel, Some(who.id)).await?;
    if !allows(&s, who.id, &server, CHANNELS).await? {
        return Err(ApiError::new(StatusCode::FORBIDDEN, "you can't unpin here"));
    }
    let id = match crate::shield_groups::sealed_id(&message) {
        Some(n) => format!("s{n}"),
        None => history::stream_id(&message)?,
    };
    let Held { mut tx, room, slot, .. } = hold(&s.db, uid).await?.ok_or_else(no_such_channel)?;
    let channel = room.split_once('/').map_or(channel, |(_, name)| name.to_owned());
    let gone = sqlx::query("DELETE FROM channel_pins WHERE server = $1 AND channel = $2 AND message_id = $3")
        .bind(&server)
        .bind(&channel)
        .bind(&id)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    drop(slot);
    if gone.rows_affected() > 0 {
        log::info!("{}: unpinned {id} in #{channel} of {server}", who.name);
        tell_channel(&s, &server, uid, "unpin", json!({ "channel": channel, "id": id })).await;
    }
    Ok(StatusCode::NO_CONTENT)
}
