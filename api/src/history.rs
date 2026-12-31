use axum::extract::{Path, Query, State};
use axum::http::HeaderMap;
use axum::routing::get;
use axum::Router;
use chrono::{DateTime, Datelike, Days, NaiveDate, NaiveTime, Utc};
use redis::streams::StreamRangeReply;
use redis::{AsyncCommands, FromRedisValue};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::PgPool;
use std::collections::HashMap;
use uuid::Uuid;

use crate::chat::{lines_from, room_key, with_faces, ChatState, Line, Reply, HISTORY_LINES, KEEP_LINES, ROOM_TTL_SECS};
use crate::groups::Badge;
use crate::reactions::with_reactions;
use crate::set_aside::{key_sql, named_sql};
use crate::{valid_name, ApiError};

use axum::http::StatusCode;

const PAGE: i64 = 50;
const WINDOW: usize = 40;
const TTL_MARGIN_MS: i64 = 3600 * 1000;
const BOOT_MARGIN_MS: i64 = 2000;
const SEARCH_LIMIT: i64 = 50;
const AFTER_ALL: &str = "253402300799999-0";
pub(crate) const SEARCH_CHARS: usize = 200;
pub(crate) const LINK: &str = r"(^|[^[:alnum:]])(https?://|www\.)[^[:space:]]";
pub(crate) const VIDEO_LINK: &str = r"(^|[^[:alnum:]])(https?://|www\.)[^[:space:]]*(youtube\.com/(watch|shorts|live|embed)|youtu\.be/|youtube-nocookie\.com/embed/|twitch\.tv/[[:alnum:]_]|vimeo\.com/([^[:space:]]*/|showcase/[^[:space:]]*[?&]video=)?[0-9]|streamable\.com/|dailymotion\.com/(video|embed)/|dai\.ly/|kick\.com/[^[:space:]]*/clips?/|tiktok\.com/|\.(mp4|webm|mov|m3u8)([?#]|[[:punct:]]*([[:space:]]|$)))";

const LINE_COLUMNS: &str = concat!(
    "l.id, l.at, l.speaker, l.user_id, l.\"text\", l.verified, l.badges, l.image,
     (EXTRACT(EPOCH FROM u.avatar_at))::bigint, l.room, (",
    crate::oauth::linked_sql!("u"),
    "), l.reply, l.video, l.mentions, l.audio, CASE WHEN u.id IS NOT NULL THEN ",
    crate::about_blocks::has_page_sql!("u"),
    " END"
);
const LINE_SPEAKER: &str = "LEFT JOIN users u ON l.verified AND u.id = l.user_id
                                AND (u.name = l.speaker OR EXISTS (SELECT 1 FROM held_names h WHERE h.user_id = u.id AND h.name = l.speaker AND h.until > now()))";

fn lines_sql(wanted: &str, order: &str, limit: &str) -> String {
    format!(
        "SELECT {LINE_COLUMNS} FROM (SELECT l.* FROM {ROOMS}
           CROSS JOIN LATERAL (SELECT l.*, k.room FROM chat_lines l WHERE l.channel = k.key{wanted} ORDER BY l.at DESC, l.seq DESC LIMIT {limit}) l
           ORDER BY {order} LIMIT {limit}) l
         {LINE_SPEAKER} ORDER BY {order}"
    )
}

const ROOMS: &str = concat!(
    "(SELECT r.room, ",
    key_sql!("c"),
    " AS key FROM unnest($1::text[]) r(room) JOIN channels c ON ",
    named_sql!("c", "r.room"),
    ") k"
);

fn one_line_sql() -> String {
    format!("SELECT {LINE_COLUMNS} FROM (SELECT l.*, k.room FROM {ROOMS} JOIN chat_lines l ON l.channel = k.key AND l.id = $2) l {LINE_SPEAKER}")
}

pub(crate) fn routes() -> Router<ChatState> {
    Router::new()
        .route("/chat/{server}/{channel}/before", get(before_channel))
        .route("/chat/{server}/{channel}/after", get(after_channel))
        .route("/chat/{server}/{channel}/search", get(search_channel))
        .route("/chat/{server}/{channel}/around/{id}", get(around_channel))
}

async fn viewer(s: &ChatState, headers: &HeaderMap) -> Result<(Option<Uuid>, bool), ApiError> {
    let me = crate::auth::whoami_readonly(&s.db, headers).await?;
    let user = me.as_ref().map(|a| a.id);
    Ok((user, user.is_some_and(|id| s.is_admin_id(id))))
}

async fn seen_room(s: &ChatState, viewer: (Option<Uuid>, bool), server: &str, channel: &str) -> Result<(String, String), ApiError> {
    let (server, room) = crate::groups::channel_room(&s.db, server, channel).await?;
    let channel = room.strip_prefix(server.as_str()).and_then(|rest| rest.strip_prefix('/')).unwrap_or("");
    if !crate::groups::may_see_text(&s.db, &server, channel, viewer.0, viewer.1).await? {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "no such channel"));
    }
    Ok((server, room))
}

async fn room_of_channel(s: &ChatState, headers: &HeaderMap, server: &str, channel: &str) -> Result<(String, Option<Uuid>), ApiError> {
    let who = viewer(s, headers).await?;
    Ok((seen_room(s, who, server, channel).await?.1, who.0))
}

async fn before_channel(
    State(s): State<ChatState>,
    Path((server, channel)): Path<(String, String)>,
    headers: HeaderMap,
    Query(q): Query<IdQuery>,
) -> Result<JsonLines, ApiError> {
    let (room, me) = room_of_channel(&s, &headers, &server, &channel).await?;
    let lines = page(&s, &room, q.id.as_deref()).await?;
    let kept = if q.id.is_some() { kept_from(&s, &room).await } else { None };
    Ok(kept_lines(&s, &room, me, lines, kept).await)
}

async fn after_channel(
    State(s): State<ChatState>,
    Path((server, channel)): Path<(String, String)>,
    headers: HeaderMap,
    Query(q): Query<AfterQuery>,
) -> Result<JsonLines, ApiError> {
    let (room, me) = room_of_channel(&s, &headers, &server, &channel).await?;
    let lines = newer(&s, &room, &stream_id(&q.id)?, PAGE as usize).await?;
    let kept = kept_from(&s, &room).await;
    Ok(kept_lines(&s, &room, me, lines, kept).await)
}

async fn kept_lines(s: &ChatState, room: &str, viewer: Option<Uuid>, lines: Vec<Line>, kept: Option<String>) -> JsonLines {
    let mut answer = json_lines(s, room, viewer, lines).await;
    if let Some(kept) = kept {
        answer["kept_from"] = json!(kept);
    }
    answer
}

async fn newer(s: &ChatState, room: &str, id: &str, limit: usize) -> Result<Vec<Line>, ApiError> {
    let live = redis_newer(s, room, id, limit).await?;
    let Some((at, seq)) = at_seq(id).filter(|_| s.persist) else {
        return Ok(live);
    };
    let mut lines = merged(live, pg_newer(&s.db, room, at, seq, limit).await?);
    lines.truncate(limit);
    Ok(lines)
}

async fn kept_from(s: &ChatState, room: &str) -> Option<String> {
    if s.saves() {
        return Some("0-0".into());
    }
    let (stream, server): (HashMap<String, redis::Value>, redis::InfoDict) =
        redis::pipe().cmd("XINFO").arg("STREAM").arg(room_key(room)).cmd("INFO").arg("server").query_async(&mut s.redis.clone()).await.ok()?;
    let added = usize::from_redis_value_ref(stream.get("entries-added")?).ok()?;
    let first = Option::<(String, redis::Value)>::from_redis_value_ref(stream.get("first-entry")?).ok()?.map(|(id, _)| id);
    let now = server.get::<i64>("server_time_usec")? / 1000;
    let up = server.get::<i64>("uptime_in_seconds")?.checked_mul(1000)?;
    kept_since(added, first, now, up)
}

fn kept_since(added: usize, first: Option<String>, now: i64, up: i64) -> Option<String> {
    if added > KEEP_LINES {
        return first;
    }
    let since = (now - ROOM_TTL_SECS * 1000 + TTL_MARGIN_MS).max(now - up + BOOT_MARGIN_MS);
    match first {
        Some(id) if at_seq(&id)?.0.timestamp_millis() < since => Some(id),
        _ => Some(format!("{since}-0")),
    }
}

async fn page(s: &ChatState, room: &str, id: Option<&str>) -> Result<Vec<Line>, ApiError> {
    match id {
        Some(id) => older(s, room, &stream_id(id)?, PAGE as usize).await,
        None => {
            let live = crate::chat::latest(s, room).await?;
            with_saved(s, room, live, None, HISTORY_LINES).await
        }
    }
}

async fn search_channel(
    State(s): State<ChatState>,
    Path((server, channel)): Path<(String, String)>,
    headers: HeaderMap,
    Query(q): Query<SearchQuery>,
) -> Result<JsonLines, ApiError> {
    if !s.persist {
        return Err(not_searched());
    }
    let search = read_search(&q.q)?;
    let who = viewer(&s, &headers).await?;
    let (server, _) = seen_room(&s, who, &server, &channel).await?;
    let rooms: Vec<String> = match &search.channel {
        Some(name) => vec![seen_room(&s, who, &server, name).await?.1],
        None => crate::groups::visible_text_channels(&s.db, &server, who.0, who.1)
            .await?
            .into_iter()
            .map(|name| format!("{server}/{name}"))
            .collect(),
    };
    search_rooms(&s, &rooms, &search, &server, who.0).await
}

async fn around_channel(State(s): State<ChatState>, Path((server, channel, id)): Path<(String, String, String)>, headers: HeaderMap) -> Result<JsonLines, ApiError> {
    let (room, me) = room_of_channel(&s, &headers, &server, &channel).await?;
    window(&s, &room, &id, me).await
}

pub(crate) fn enabled() -> bool {
    flag_on(std::env::var("CHAT_PERSIST").ok().as_deref())
}

fn flag_on(raw: Option<&str>) -> bool {
    let raw = raw.unwrap_or_default().trim().to_ascii_lowercase();
    !matches!(raw.as_str(), "0" | "false" | "off" | "no")
}

pub(crate) async fn store(
    db: impl sqlx::PgExecutor<'_>,
    key: &str,
    id: &str,
    (speaker, user_id): (&str, Option<Uuid>),
    text: &str,
    image: Option<&str>,
    (video, audio): (Option<&str>, Option<&str>),
    verified: bool,
    groups: &[Badge],
    reply: Option<&Reply>,
    mentions: &[String],
) -> Result<(), sqlx::Error> {
    let Some((at, seq)) = at_seq(id) else {
        log::warn!("{key}: history id {id} is not a redis stream id");
        return Ok(());
    };
    let user_id = user_id.filter(|_| verified);
    let badges = serde_json::to_value(groups).unwrap_or_else(|_| json!([]));
    let reply = reply.and_then(|r| serde_json::to_value(r).ok());
    sqlx::query(
        "INSERT INTO chat_lines (channel, id, at, seq, speaker, user_id, \"text\", verified, badges, image, reply, video, mentions, audio)
         VALUES ($1, $2, $3, $4, $5, (SELECT u.id FROM users u WHERE u.id = $6), $7, $8, $9, $10, $11, $12, $13, $14)
         ON CONFLICT (channel, id) DO NOTHING",
    )
    .bind(key)
    .bind(id)
    .bind(at)
    .bind(seq)
    .bind(speaker)
    .bind(user_id)
    .bind(text)
    .bind(verified)
    .bind(badges)
    .bind(image)
    .bind(reply)
    .bind(video)
    .bind(mentions)
    .bind(audio)
    .execute(db)
    .await?;
    Ok(())
}

pub(crate) async fn unquote(db: impl sqlx::PgExecutor<'_>, key: &str, id: &str) -> Result<(), sqlx::Error> {
    let Some((at, seq)) = at_seq(id) else { return Ok(()) };
    sqlx::query("UPDATE chat_lines SET reply = $5 WHERE channel = $1 AND (at, seq) > ($2, $3) AND reply->>'id' = $4")
        .bind(key)
        .bind(at)
        .bind(seq)
        .bind(id)
        .bind(json!(Reply::gone(id)))
        .execute(db)
        .await?;
    Ok(())
}

#[derive(Deserialize)]
struct IdQuery {
    id: Option<String>,
}

#[derive(Deserialize)]
struct AfterQuery {
    id: String,
}

#[derive(Deserialize)]
struct SearchQuery {
    q: String,
}

pub(crate) fn read_search(q: &str) -> Result<Search, ApiError> {
    let q = q.trim();
    if q.chars().count() > SEARCH_CHARS {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "too long"));
    }
    let search = parse_search(q)?;
    if search.words.is_empty() && !search.filtered() {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "say what to look for"));
    }
    Ok(search)
}

async fn search_rooms(s: &ChatState, rooms: &[String], search: &Search, server: &str, viewer: Option<Uuid>) -> Result<JsonLines, ApiError> {
    let account: Option<Uuid> = match &search.from {
        Some(name) => {
            sqlx::query_scalar("SELECT id FROM users WHERE name = $1 AND password_hash IS NOT NULL")
                .bind(name)
                .fetch_optional(&s.db)
                .await?
        }
        None => None,
    };
    let (sql, binds) = search_sql(search, account);
    let mut query = sqlx::query_as::<_, LineRow>(&sql).bind(rooms.to_vec());
    for bind in binds {
        query = match bind {
            Bind::Text(text) => query.bind(text),
            Bind::Id(id) => query.bind(id),
            Bind::At(at) => query.bind(at),
        };
    }
    let rows: Vec<LineRow> = query.bind(SEARCH_LIMIT).fetch_all(&s.db).await?;
    let rooms: Vec<String> = rows.iter().map(|row| row.room().to_owned()).collect();
    let mut hits: Vec<Hit> = rows.into_iter().map(|row| hit_of(row, server)).collect();
    with_reactions(&s.db, viewer, rooms.iter().map(String::as_str).zip(hits.iter_mut().map(|hit| &mut hit.line))).await;
    crate::unfurl::with_embeds(&s.db, rooms.iter().map(String::as_str).zip(hits.iter_mut().map(|hit| &mut hit.line))).await;
    crate::chat::with_sizes(&s.db, hits.iter_mut().map(|hit| &mut hit.line)).await;
    Ok(json_hits(hits))
}

#[derive(Serialize)]
struct Hit {
    #[serde(flatten)]
    line: Line,
    #[serde(skip_serializing_if = "Option::is_none")]
    channel: Option<String>,
}

fn hit_of(row: LineRow, server: &str) -> Hit {
    let channel = row.room().strip_prefix(server).and_then(|rest| rest.strip_prefix('/')).map(str::to_owned);
    Hit { line: line_of(row), channel }
}

fn json_hits(hits: Vec<Hit>) -> JsonLines {
    axum::Json(json!({ "lines": hits }))
}

#[derive(Debug, Default, PartialEq)]
pub(crate) struct Search {
    pub(crate) words: String,
    pub(crate) from: Option<String>,
    pub(crate) channel: Option<String>,
    pub(crate) image: bool,
    pub(crate) link: bool,
    pub(crate) video: bool,
    pub(crate) before: Option<DateTime<Utc>>,
    pub(crate) after: Option<DateTime<Utc>>,
}

impl Search {
    fn filtered(&self) -> bool {
        self.from.is_some() || self.image || self.link || self.video || self.before.is_some() || self.after.is_some()
    }
}

pub(crate) fn parse_search(q: &str) -> Result<Search, ApiError> {
    let mut search = Search::default();
    let mut words: Vec<&str> = Vec::new();
    let mut quoted = false;
    for token in q.split_whitespace() {
        if quoted || token.starts_with('"') {
            words.push(token);
            if token.matches('"').count() % 2 == 1 {
                quoted = !quoted;
            }
            continue;
        }
        let Some((key, value)) = token.split_once(':') else {
            words.push(token);
            continue;
        };
        let key = key.to_ascii_lowercase();
        let bad = |want: &str| ApiError::new(StatusCode::BAD_REQUEST, format!("{key}: wants {want}"));
        match key.as_str() {
            "from" => {
                let name = value.to_lowercase();
                if !valid_name(&name) {
                    return Err(bad("a name, like from:bob"));
                }
                search.from = Some(name);
            }
            "channel" | "in" => {
                let name = value.trim_start_matches('#').to_lowercase();
                if !valid_name(&name) {
                    return Err(bad(&format!("a channel, like {key}:general")));
                }
                search.channel = Some(name);
            }
            "has" => match value.to_ascii_lowercase().as_str() {
                "image" | "picture" => search.image = true,
                "link" | "url" => search.link = true,
                "video" | "clip" => search.video = true,
                _ => return Err(bad("image, link or video")),
            },
            "before" | "after" => {
                let day = NaiveDate::parse_from_str(value, "%Y-%m-%d").ok().filter(|day| day.year() >= 1970);
                let Some(day) = day else {
                    return Err(bad(&format!("a day, like {key}:2026-10-30")));
                };
                if key == "before" {
                    search.before = Some(day.and_time(NaiveTime::MIN).and_utc());
                } else {
                    let next = day.checked_add_days(Days::new(1)).ok_or_else(|| bad("a day this side of the end of time"))?;
                    search.after = Some(next.and_time(NaiveTime::MIN).and_utc());
                }
            }
            _ => words.push(token),
        }
    }
    search.words = words.join(" ");
    Ok(search)
}

pub(crate) enum Bind {
    Text(String),
    Id(Uuid),
    At(DateTime<Utc>),
}

fn placeholder(binds: &mut Vec<Bind>, bind: Bind) -> String {
    binds.push(bind);
    format!("${}", binds.len() + 1)
}

fn search_sql(search: &Search, account: Option<Uuid>) -> (String, Vec<Bind>) {
    let mut binds = Vec::new();
    let mut clauses: Vec<String> = Vec::new();
    if !search.words.is_empty() {
        let words = placeholder(&mut binds, Bind::Text(search.words.clone()));
        clauses.push(format!("l.search @@ websearch_to_tsquery('simple', {words})"));
    }
    if let Some(name) = &search.from {
        let name = placeholder(&mut binds, Bind::Text(name.clone()));
        match account {
            Some(id) => {
                let id = placeholder(&mut binds, Bind::Id(id));
                clauses.push(format!("(lower(l.speaker) = {name} OR l.user_id = {id})"));
            }
            None => clauses.push(format!("lower(l.speaker) = {name}")),
        }
    }
    if search.image {
        clauses.push("l.image IS NOT NULL".to_owned());
    }
    if search.link {
        clauses.push("l.has_link".to_owned());
    }
    if search.video {
        let hosts = placeholder(&mut binds, Bind::Text(VIDEO_LINK.to_owned()));
        clauses.push(format!("(l.video IS NOT NULL OR (l.has_link AND l.\"text\" ~* {hosts}))"));
    }
    if let Some(at) = search.before {
        let at = placeholder(&mut binds, Bind::At(at));
        clauses.push(format!("l.at < {at}"));
    }
    if let Some(at) = search.after {
        let at = placeholder(&mut binds, Bind::At(at));
        clauses.push(format!("l.at >= {at}"));
    }
    let limit = binds.len() + 2;
    let wanted: String = clauses.iter().map(|clause| format!(" AND {clause}")).collect();
    (lines_sql(&wanted, "l.at DESC, l.seq DESC", &format!("${limit}")), binds)
}

async fn window(s: &ChatState, room: &str, id: &str, viewer: Option<Uuid>) -> Result<JsonLines, ApiError> {
    let id = stream_id(id)?;
    let Some((at, seq)) = at_seq(&id) else {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "bad id"));
    };
    let live = redis_line(s, room, &id).await?;
    let in_redis = live.is_some();
    let hit = match live {
        Some(line) => line,
        None if !s.persist => return Err(not_searched()),
        None => {
            let row: Option<LineRow> = sqlx::query_as(&one_line_sql()).bind([room].as_slice()).bind(&id).fetch_optional(&s.db).await?;
            line_of(row.ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "no such line"))?)
        }
    };
    let mut lines = older(s, room, &id, WINDOW).await?;
    lines.push(hit);
    let newer = if in_redis || !s.saves() { redis_newer(s, room, &id, WINDOW).await? } else { Vec::new() };
    let newer = if s.persist && !(in_redis && s.saves()) {
        let mut both = merged(newer, pg_newer(&s.db, room, at, seq, WINDOW).await?);
        both.truncate(WINDOW);
        both
    } else {
        newer
    };
    lines.extend(newer);
    Ok(json_lines(s, room, viewer, lines).await)
}

async fn older(s: &ChatState, room: &str, id: &str, limit: usize) -> Result<Vec<Line>, ApiError> {
    let mut live = redis_older(s, room, id, limit).await?;
    live.reverse();
    with_saved(s, room, live, Some(id), limit).await
}

async fn with_saved(s: &ChatState, room: &str, live: Vec<Line>, before: Option<&str>, limit: usize) -> Result<Vec<Line>, ApiError> {
    if !s.persist {
        return Ok(live);
    }
    let mut pages = [(room.to_owned(), live)];
    fill_pages(&s.db, &mut pages, before, limit).await?;
    let [(_, lines)] = pages;
    Ok(lines)
}

fn saved_sql(rooms: usize) -> String {
    let most = if rooms == 1 { "$5" } else { "asked.most" };
    format!(
        "SELECT {LINE_COLUMNS} FROM unnest($1::text[], $2::timestamptz[], $3::bigint[], $4::bigint[]) AS asked(room, at, seq, most)
         JOIN channels k ON {} CROSS JOIN LATERAL (SELECT c.*, asked.room FROM chat_lines c WHERE c.channel = {} AND (c.at, c.seq) < (asked.at, asked.seq)
                             ORDER BY c.at DESC, c.seq DESC LIMIT {most}) l
         {LINE_SPEAKER} ORDER BY l.at, l.seq",
        named_sql!("k", "asked.room"),
        key_sql!("k")
    )
}

pub(crate) async fn fill_pages(db: &PgPool, pages: &mut [(String, Vec<Line>)], before: Option<&str>, limit: usize) -> Result<(), sqlx::Error> {
    let apart = crate::slots::is_preview();
    let mut asked: (Vec<String>, Vec<DateTime<Utc>>, Vec<i64>, Vec<i64>) = Default::default();
    for (room, live) in pages.iter() {
        if !apart && live.len() >= limit {
            continue;
        }
        let first = live.first().map(|line| line.id.as_str()).filter(|_| !apart);
        let Some((at, seq)) = at_seq(first.or(before).unwrap_or(AFTER_ALL)) else { continue };
        asked.0.push(room.clone());
        asked.1.push(at);
        asked.2.push(seq);
        asked.3.push(if apart { limit } else { limit - live.len() } as i64);
    }
    if asked.0.is_empty() {
        return Ok(());
    }
    let sql = saved_sql(asked.0.len());
    let mut query = sqlx::query_as::<_, LineRow>(&sql).bind(&asked.0).bind(&asked.1).bind(&asked.2).bind(&asked.3);
    if let [most] = asked.3[..] {
        query = query.bind(most);
    }
    let rows = query.fetch_all(db).await?;
    let mut saved: HashMap<String, Vec<Line>> = HashMap::new();
    for row in rows {
        saved.entry(row.room().to_owned()).or_default().push(line_of(row));
    }
    for (room, live) in pages.iter_mut() {
        let Some(saved) = saved.remove(room.as_str()) else { continue };
        let mut lines = merged(saved, std::mem::take(live));
        let extra = lines.len().saturating_sub(limit);
        *live = lines.split_off(extra);
    }
    Ok(())
}

fn merged(mut lines: Vec<Line>, more: Vec<Line>) -> Vec<Line> {
    lines.extend(more);
    lines.sort_by_key(|line| crate::socket::id_parts(&line.id));
    lines.dedup_by(|a, b| a.id == b.id);
    lines
}

async fn redis_older(s: &ChatState, room: &str, id: &str, limit: usize) -> Result<Vec<Line>, ApiError> {
    let Some(end) = older_bound(id) else {
        return Ok(Vec::new());
    };
    let mut r = s.redis.clone();
    let reply: StreamRangeReply = r.xrevrange_count(room_key(room), end, "-", limit).await?;
    let mut lines = lines_from(&mut r, room, reply.ids).await?;
    with_faces(&s.db, &mut lines).await;
    Ok(lines)
}

async fn redis_line(s: &ChatState, room: &str, id: &str) -> Result<Option<Line>, ApiError> {
    let mut r = s.redis.clone();
    let hit: StreamRangeReply = r.xrange_count(room_key(room), id, id, 1).await?;
    let mut line = lines_from(&mut r, room, hit.ids).await?.pop();
    with_faces(&s.db, line.iter_mut()).await;
    Ok(line)
}

async fn redis_newer(s: &ChatState, room: &str, id: &str, limit: usize) -> Result<Vec<Line>, ApiError> {
    let mut r = s.redis.clone();
    let newer: StreamRangeReply = r.xrange_count(room_key(room), format!("({id}"), "+", limit).await?;
    let mut lines = lines_from(&mut r, room, newer.ids).await?;
    with_faces(&s.db, &mut lines).await;
    Ok(lines)
}

pub(crate) async fn line_at(db: impl sqlx::PgExecutor<'_>, redis: &mut crate::timings::Redis, room: &str, id: &str) -> Result<Option<Line>, ApiError> {
    let id = stream_id(id)?;
    let hit: StreamRangeReply = redis.xrange_count(room_key(room), &id, &id, 1).await?;
    if let Some(line) = lines_from(redis, room, hit.ids).await?.pop() {
        return Ok(Some(line));
    }
    let row: Option<LineRow> = sqlx::query_as(&one_line_sql()).bind([room].as_slice()).bind(&id).fetch_optional(db).await?;
    Ok(row.map(line_of))
}

pub(crate) async fn by_account(db: &PgPool, rooms: &[String], user: Uuid, before: Option<(i64, i64, &str)>, limit: i64) -> Result<Vec<(String, Line)>, sqlx::Error> {
    let sql = lines_sql(
        " AND l.user_id = $2 AND l.verified
           AND (NOT $3 OR ((EXTRACT(EPOCH FROM l.at) * 1000)::bigint, l.seq, k.room) < ($4, $5, $6))",
        "l.at DESC, l.seq DESC, l.room DESC",
        "$7",
    );
    let rows: Vec<LineRow> = sqlx::query_as(&sql)
        .bind(rooms)
        .bind(user)
        .bind(before.is_some())
        .bind(before.map_or(0, |b| b.0))
        .bind(before.map_or(0, |b| b.1))
        .bind(before.map_or("", |b| b.2))
        .bind(limit)
        .fetch_all(db)
        .await?;
    Ok(rows.into_iter().map(|row| (row.room().to_owned(), line_of(row))).collect())
}

async fn pg_newer(db: &PgPool, room: &str, at: DateTime<Utc>, seq: i64, limit: usize) -> Result<Vec<Line>, sqlx::Error> {
    let sql = format!(
        "SELECT {LINE_COLUMNS} FROM {ROOMS} CROSS JOIN LATERAL (SELECT c.*, k.room FROM chat_lines c WHERE c.channel = k.key AND (c.at, c.seq) > ($2, $3)
                                                                ORDER BY c.at, c.seq LIMIT $4) l
         {LINE_SPEAKER} ORDER BY l.at, l.seq"
    );
    let rows: Vec<LineRow> = sqlx::query_as(&sql).bind([room].as_slice()).bind(at).bind(seq).bind(limit as i64).fetch_all(db).await?;
    Ok(rows.into_iter().map(line_of).collect())
}

type LineCols = (String, DateTime<Utc>, String, Option<Uuid>, String, bool, Value, Option<String>, Option<i64>, String, bool, Option<Value>, Option<String>, Vec<String>, Option<String>, Option<bool>);

struct LineRow(LineCols);

impl<'r> sqlx::FromRow<'r, sqlx::postgres::PgRow> for LineRow {
    fn from_row(row: &'r sqlx::postgres::PgRow) -> Result<Self, sqlx::Error> {
        Ok(LineRow(LineCols::from_row(row)?))
    }
}

impl LineRow {
    fn room(&self) -> &str {
        &self.0 .9
    }
}

fn line_of(LineRow((id, at, speaker, user_id, text, verified, badges, image, avatar, _room, oauth_verified, reply, video, mentions, audio, has_page)): LineRow) -> Line {
    let groups = serde_json::from_value::<Vec<Badge>>(badges).unwrap_or_default();
    let images = crate::chat::split_pictures(image);
    let image = images.first().cloned();
    Line {
        id,
        from: speaker,
        text,
        verified,
        groups,
        avatar,
        oauth_verified,
        has_page,
        user_id,
        image,
        images,
        video: crate::chat::Video::parse(video.as_deref()),
        audio: crate::chat::Audio::parse(audio.as_deref()),
        reply: reply.and_then(|r| serde_json::from_value(r).ok()),
        mentions,
        reactions: Vec::new(),
        embed: None,
        sizes: Default::default(),
        at: at.timestamp_millis().max(0) as u64,
    }
}

type JsonLines = axum::Json<Value>;

async fn json_lines(s: &ChatState, room: &str, viewer: Option<Uuid>, mut lines: Vec<Line>) -> JsonLines {
    with_reactions(&s.db, viewer, lines.iter_mut().map(|l| (room, l))).await;
    crate::unfurl::with_embeds(&s.db, lines.iter_mut().map(|l| (room, l))).await;
    crate::chat::with_sizes(&s.db, &mut lines).await;
    axum::Json(json!({ "lines": lines }))
}

fn not_searched() -> ApiError {
    ApiError::new(StatusCode::NOT_FOUND, "search is off")
}

pub(crate) fn stream_id(raw: &str) -> Result<String, ApiError> {
    let (at, seq) = at_seq(raw).ok_or_else(|| ApiError::new(StatusCode::BAD_REQUEST, "bad id"))?;
    Ok(format!("{}-{seq}", at.timestamp_millis()))
}

pub(crate) fn at_seq(id: &str) -> Option<(DateTime<Utc>, i64)> {
    let mut parts = id.split('-');
    let head = parts.next()?;
    let tail = parts.next()?;
    if parts.next().is_some() || head.is_empty() || tail.is_empty() {
        return None;
    }
    if !head.bytes().all(|b| b.is_ascii_digit()) || !tail.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let ms = i64::try_from(head.parse::<u64>().ok()?).ok()?;
    let seq = i64::try_from(tail.parse::<u64>().ok()?).ok()?;
    Some((DateTime::from_timestamp_millis(ms)?, seq))
}

fn older_bound(id: &str) -> Option<String> {
    let (at, seq) = at_seq(id)?;
    (at.timestamp_millis() != 0 || seq != 0).then(|| format!("({id}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lines_are_saved_unless_one_of_four_words_says_no() {
        for on in [None, Some(""), Some("  "), Some("1"), Some("true"), Some(" on "), Some("YES"), Some("yes please")] {
            assert!(flag_on(on), "{on:?}");
        }
        for off in ["0", "false", " off ", "NO"] {
            assert!(!flag_on(Some(off)), "{off:?}");
        }
    }

    fn utc(day: &str) -> DateTime<Utc> {
        NaiveDate::parse_from_str(day, "%Y-%m-%d").unwrap().and_time(NaiveTime::MIN).and_utc()
    }

    #[test]
    fn words_alone_are_the_old_search() {
        let s = parse_search("hello world").unwrap();
        assert_eq!(s.words, "hello world");
        assert!(!s.filtered());
        let s = parse_search("https://example.com/x re:that").unwrap();
        assert_eq!(s.words, "https://example.com/x re:that");
        assert!(!s.filtered());
    }

    #[test]
    fn filters_come_out_from_among_the_words() {
        let s = parse_search("from:Bob has:image hello HAS:link there").unwrap();
        assert_eq!(s.from.as_deref(), Some("bob"), "a name is lower case, as nicks are compared");
        assert!(s.image && s.link && !s.video);
        assert_eq!(s.words, "hello there");
        let s = parse_search("has:video").unwrap();
        assert!(s.video && s.words.is_empty() && s.filtered());
        assert!(parse_search("has:picture").unwrap().image);
        assert!(parse_search("has:url").unwrap().link);
        assert!(parse_search("has:clip").unwrap().video);
    }

    #[test]
    fn a_channel_is_a_filter_of_a_servers_search_and_not_a_search_on_its_own() {
        let s = parse_search("channel:Clips hello").unwrap();
        assert_eq!(s.channel.as_deref(), Some("clips"), "a channel name is lower case, as the url has it");
        assert_eq!(s.words, "hello");
        assert_eq!(parse_search("in:#general gg").unwrap().channel.as_deref(), Some("general"), "`in:` and the page's `#` read the same");
        assert!(!parse_search("channel:clips").unwrap().filtered(), "a channel alone names no lines to look for");
        assert!(read_search("channel:clips").is_err());
        assert!(read_search("channel:clips has:image").is_ok(), "a filter beside it is a search");
        let want = |q: &str| parse_search(q).err().map(|e| e.message().to_owned()).unwrap_or_default();
        assert_eq!(want("channel:"), "channel: wants a channel, like channel:general");
        assert_eq!(want("in:a!b"), "in: wants a channel, like in:general");
    }

    #[test]
    fn a_hit_says_its_channel_for_a_servers_search_alone() {
        let row = |room: &str| -> LineRow {
            LineRow(("1729000000000-0".to_owned(), DateTime::from_timestamp_millis(1729000000000).unwrap(), "bob".to_owned(), None, "hi".to_owned(), false, json!([]), None, None, room.to_owned(), false, None, None, Vec::new(), None, None))
        };
        assert_eq!(hit_of(row("vip/clips"), "vip").channel.as_deref(), Some("clips"));
        let text = serde_json::to_string(&hit_of(row("vip/clips"), "vip")).unwrap();
        let hit: Value = serde_json::from_str(&text).unwrap();
        assert_eq!(hit["channel"], "clips");
        assert_eq!(hit["from"], "bob", "the line's own fields stand beside it");
    }

    #[test]
    fn a_quoted_phrase_is_never_a_filter() {
        let s = parse_search("\"from: the top\" rope").unwrap();
        assert_eq!(s.words, "\"from: the top\" rope");
        assert!(s.from.is_none());
        let s = parse_search("\"has:image\" from:ann").unwrap();
        assert_eq!(s.words, "\"has:image\"");
        assert!(!s.image && s.from.as_deref() == Some("ann"));
    }

    #[test]
    fn a_phrase_ends_at_its_closing_quote_even_mid_word() {
        let s = parse_search("\"hello world\", from:bob").unwrap();
        assert_eq!(s.words, "\"hello world\",");
        assert_eq!(s.from.as_deref(), Some("bob"));
        let s = parse_search("\"gg\"! has:video").unwrap();
        assert_eq!(s.words, "\"gg\"!");
        assert!(s.video);
        let s = parse_search("\"hello world\") from:bob").unwrap();
        assert_eq!(s.from.as_deref(), Some("bob"));
        let s = parse_search("\"a\" from:bob").unwrap();
        assert_eq!(s.words, "\"a\"");
        assert_eq!(s.from.as_deref(), Some("bob"));
    }

    #[test]
    fn the_days_are_utc_and_the_day_itself_is_out() {
        let s = parse_search("before:2026-10-30 after:2026-10-01").unwrap();
        assert_eq!(s.before, Some(utc("2026-10-30")));
        assert_eq!(s.after, Some(utc("2026-10-02")), "after a day is from the next day on");
        assert!(parse_search("before:1970-01-01").is_ok(), "the epoch is the first day a line can be at");
    }

    #[test]
    fn a_filter_it_cannot_read_says_what_it_wants() {
        let want = |q: &str| parse_search(q).err().map(|e| e.message().to_owned()).unwrap_or_default();
        assert_eq!(want("has:gif"), "has: wants image, link or video");
        assert_eq!(want("from:"), "from: wants a name, like from:bob");
        assert_eq!(want("from:b!b"), "from: wants a name, like from:bob");
        assert_eq!(want("before:yesterday"), "before: wants a day, like before:2026-10-30");
        assert_eq!(want("after:2026-13-01"), "after: wants a day, like after:2026-10-30");
        assert_eq!(want("before:-5000-01-01"), "before: wants a day, like before:2026-10-30");
        assert_eq!(want("after:-9999-01-01"), "after: wants a day, like after:2026-10-30");
        assert_eq!(want("before:1969-12-31"), "before: wants a day, like before:2026-10-30");
        assert_eq!(want("before:26-10-30"), "before: wants a day, like before:2026-10-30");
    }

    #[test]
    fn the_query_binds_each_thing_asked_in_order_and_the_limit_last() {
        let id = Uuid::nil();
        let s = parse_search("from:bob has:video hello before:2026-10-30").unwrap();
        let (sql, binds) = search_sql(&s, Some(id));
        assert!(sql.starts_with(&format!("SELECT {LINE_COLUMNS} FROM (SELECT l.* FROM {ROOMS}")), "the rooms are one array, a server's channels");
        assert!(sql.contains("WHERE l.channel = k.key AND l.search"), "each channel's own newest lines");
        assert!(sql.contains("l.search @@ websearch_to_tsquery('simple', $2)"));
        assert!(sql.contains("(lower(l.speaker) = $3 OR l.user_id = $4)"));
        assert!(sql.contains("(l.video IS NOT NULL OR (l.has_link AND l.\"text\" ~* $5))"), "an uploaded video, or a link to one");
        assert!(sql.contains("l.at < $6"));
        assert!(sql.contains("ORDER BY l.at DESC, l.seq DESC LIMIT $7) l"), "the lines are cut before a speaker is read");
        assert!(sql.ends_with("ORDER BY l.at DESC, l.seq DESC"));
        assert_eq!(binds.len(), 5);
        assert!(matches!(&binds[0], Bind::Text(w) if w == "hello"));
        assert!(matches!(&binds[1], Bind::Text(n) if n == "bob"));
        assert!(matches!(&binds[2], Bind::Id(i) if *i == id));
        assert!(matches!(&binds[3], Bind::Text(re) if re == VIDEO_LINK));
        assert!(matches!(&binds[4], Bind::At(at) if *at == utc("2026-10-30")));

        let s = parse_search("from:guest has:image").unwrap();
        let (sql, binds) = search_sql(&s, None);
        assert!(sql.contains("lower(l.speaker) = $2 AND l.image IS NOT NULL"));
        assert!(sql.contains(" LIMIT $3) l"));
        assert_eq!(binds.len(), 1);
    }

    #[test]
    fn only_a_redis_stream_id_is_a_line_id() {
        assert!(at_seq("1729000000000-0").is_some());
        assert!(at_seq("1729000000000-10").is_some());
        assert!(at_seq("0-0").is_some());
        assert!(at_seq("garbage").is_none());
        assert!(at_seq("1-2-3").is_none());
        assert!(at_seq("-1").is_none());
        assert!(at_seq("1-").is_none());
        assert!(at_seq("").is_none());
        assert!(at_seq("1729-0 ").is_none());
        assert!(at_seq("18446744073709551616-0").is_none());
        assert!(at_seq("1-18446744073709551616").is_none());
        assert!(at_seq("99999999999999999999999-0").is_none());
        assert!(at_seq("1-9223372036854775808").is_none());
        assert!(at_seq("1-9223372036854775807").is_some());
    }

    #[test]
    fn a_line_id_is_given_back_as_redis_writes_it() {
        for (raw, id) in [("1729000000000-0", "1729000000000-0"), ("1729000000000-10", "1729000000000-10"), ("001729000000000-010", "1729000000000-10"), ("00-000", "0-0"), ("1-9223372036854775807", "1-9223372036854775807")] {
            assert_eq!(stream_id(raw).ok().as_deref(), Some(id), "{raw}");
        }
        assert!(stream_id("garbage").is_err());
    }

    #[test]
    fn nothing_is_older_than_the_first_possible_id() {
        assert_eq!(older_bound("0-0"), None);
        assert_eq!(older_bound("00-000"), None);
        assert_eq!(older_bound("0-1").as_deref(), Some("(0-1"));
        assert_eq!(older_bound("1729000000000-0").as_deref(), Some("(1729000000000-0"));
        assert_eq!(older_bound("garbage"), None);
    }

    #[test]
    fn a_line_is_known_deleted_only_from_where_the_stream_could_have_lost_none() {
        const DAY: i64 = 24 * 3600 * 1000;
        let now = 1_800_000_000_000;
        let ms = |kept: Option<String>| kept.unwrap().strip_suffix("-0").unwrap().parse::<i64>().unwrap();
        let recent = || Some(format!("{}-0", now - DAY));
        let week = now - 7 * DAY + TTL_MARGIN_MS;
        assert_eq!(ms(kept_since(30, recent(), now, 90 * DAY)), week, "never trimmed: a week, less the margin");
        assert_eq!(ms(kept_since(KEEP_LINES, None, now, 90 * DAY)), week, "every line deleted");
        assert_eq!(ms(kept_since(30, Some(format!("{}-0", now - 20 * DAY)), now, 90 * DAY)), now - 20 * DAY, "an old line still there: nothing after it ran out");
        assert_eq!(ms(kept_since(30, recent(), now, DAY / 2)), now - DAY, "nothing after the first line left is lost");
        assert_eq!(ms(kept_since(1, None, now, DAY / 2)), now - DAY / 2 + BOOT_MARGIN_MS, "redis started half a day ago with nothing in it");
        assert_eq!(kept_since(KEEP_LINES + 1, recent(), now, 90 * DAY), recent(), "trimmed: from the first line left");
        assert_eq!(kept_since(KEEP_LINES + 1, None, now, 90 * DAY), None, "trimmed, and the rest deleted");
    }

    async fn before(pool: &PgPool, room: &str, id: &str) -> Vec<Line> {
        let mut pages = [(room.to_owned(), Vec::new())];
        fill_pages(pool, &mut pages, Some(id), PAGE as usize).await.unwrap();
        let [(_, lines)] = pages;
        lines
    }

    async fn face_of_the_line_in(pool: &PgPool, room: &str, speaker: &str) -> Option<i64> {
        let lines = before(pool, room, "1729000000001-0").await;
        assert_eq!(lines.len(), 1);
        assert_eq!(lines[0].from, speaker, "a line keeps the name it was said under");
        lines[0].avatar
    }

    #[tokio::test]
    #[ignore]
    async fn a_stored_lines_face_follows_a_rename_for_the_hold_and_then_is_the_letter() {
        use crate::auth::tests::{row, test_db};

        let pool = test_db().await;
        let run = std::process::id();
        let room = format!("room6-{run}/talk");
        crate::set_aside::tests::open_room(&pool, &room).await;
        let alice_name = format!("alice6-{run}");
        let alice = row(&pool, &alice_name, Some("alice-hash")).await;
        sqlx::query("UPDATE users SET avatar_at = to_timestamp(1690000000) WHERE id = $1").bind(alice).execute(&pool).await.unwrap();
        store(&pool, &room, "1729000000000-0", (&alice_name, Some(alice)), "hi", None, (None, None), true, &[], None, &[]).await.unwrap();
        assert_eq!(face_of_the_line_in(&pool, &room, &alice_name).await, Some(1690000000));
        let mark = |pool: PgPool, room: String| async move {
            before(&pool, &room, "1729000000001-0").await[0].oauth_verified
        };
        assert!(!mark(pool.clone(), room.clone()).await, "nothing linked: no oauth mark");
        sqlx::query("INSERT INTO oauth_identities (user_id, provider, provider_user_id) VALUES ($1, 'discord', $2)")
            .bind(alice)
            .bind(format!("hist-{run}"))
            .execute(&pool)
            .await
            .unwrap();
        assert!(mark(pool.clone(), room.clone()).await, "linked: the stored line wears the mark, as the row is now");

        let bob_name = format!("bob6-{run}");
        sqlx::query("UPDATE users SET name = $2, renamed_at = now() WHERE id = $1").bind(alice).bind(&bob_name).execute(&pool).await.unwrap();
        sqlx::query("INSERT INTO held_names (name, user_id, until) VALUES ($1, $2, now() + interval '30 days')")
            .bind(&alice_name)
            .bind(alice)
            .execute(&pool)
            .await
            .unwrap();
        assert_eq!(face_of_the_line_in(&pool, &room, &alice_name).await, Some(1690000000), "the face follows a rename for the hold's length");

        sqlx::query("UPDATE held_names SET until = now() - interval '1 second' WHERE name = $1").bind(&alice_name).execute(&pool).await.unwrap();
        assert_eq!(face_of_the_line_in(&pool, &room, &alice_name).await, None, "after the hold the old name is not the account's: the letter");

        let stranger = row(&pool, &alice_name, Some("stranger-hash")).await;
        sqlx::query("UPDATE users SET avatar_at = to_timestamp(1700000000) WHERE id = $1").bind(stranger).execute(&pool).await.unwrap();
        assert_eq!(face_of_the_line_in(&pool, &room, &alice_name).await, None, "a stranger on the freed name is nobody's picture on the account's words");
    }

    #[tokio::test]
    #[ignore]
    async fn a_members_kept_lines_come_newest_first_from_the_rooms_asked() {
        use crate::auth::tests::{row, test_db};

        let pool = test_db().await;
        let run = std::process::id();
        let g = format!("modlog{run}");
        let (general, clips, hidden) = (format!("{g}/general"), format!("{g}/clips"), format!("{g}/hidden"));
        for room in [&general, &clips, &hidden] {
            crate::set_aside::tests::open_room(&pool, room).await;
        }
        let al_name = format!("al{run}");
        let al = row(&pool, &al_name, Some("h")).await;
        let bo = row(&pool, &format!("bo{run}"), Some("h")).await;
        let quote = Reply::Said(crate::chat::Quote { id: "1729000000000-0".into(), from: "bo".into(), text: "hi al".into(), verified: true, avatar: None, images: 0, video: false, audio: false });
        store(&pool, &general, "1729000000000-0", ("bo", Some(bo)),"hi al", None, (None, None), true, &[], None, &[]).await.unwrap();
        store(&pool, &general, "1729000000001-0", (&al_name, Some(al)),"one", None, (None, None), true, &[], Some(&quote), &[]).await.unwrap();
        store(&pool, &clips, "1729000000002-0", (&al_name, Some(al)),"two", None, (None, None), true, &[], None, &[]).await.unwrap();
        store(&pool, &general, "1729000000002-0", (&al_name, Some(al)),"three", None, (None, None), true, &[], None, &[]).await.unwrap();
        store(&pool, &general, "1729000000003-0", (&al_name, None),"nick", None, (None, None), false, &[], None, &[]).await.unwrap();
        store(&pool, &hidden, "1729000000004-0", (&al_name, Some(al)),"secret", None, (None, None), true, &[], None, &[]).await.unwrap();

        let rooms = vec![general.clone(), clips.clone()];
        let all = by_account(&pool, &rooms, al, None, 50).await.unwrap();
        let got: Vec<(&str, &str)> = all.iter().map(|(room, l)| (room.as_str(), l.text.as_str())).collect();
        assert_eq!(got, vec![(general.as_str(), "three"), (clips.as_str(), "two"), (general.as_str(), "one")]);
        assert_eq!(all[2].1.reply.as_ref(), Some(&quote), "the reply's quote rides along");

        let first = by_account(&pool, &rooms, al, None, 1).await.unwrap();
        assert_eq!(first[0].1.text, "three");
        let rest = by_account(&pool, &rooms, al, Some((1729000000002, 0, general.as_str())), 50).await.unwrap();
        assert_eq!(rest.iter().map(|(_, l)| l.text.as_str()).collect::<Vec<_>>(), vec!["two", "one"]);
        let last = by_account(&pool, &rooms, al, Some((1729000000001, 0, general.as_str())), 50).await.unwrap();
        assert!(last.is_empty());
    }

    #[tokio::test]
    #[ignore]
    async fn a_search_reads_no_whole_channel() {
        use crate::auth::tests::test_db;

        let pool = test_db().await;
        let room = format!("room8-{}/talk", std::process::id());
        crate::set_aside::tests::open_room(&pool, &room).await;
        let mut tx = pool.begin().await.unwrap();
        sqlx::query("INSERT INTO chat_lines (channel, id, at, seq, speaker, text, verified) SELECT $1, n || '-0', to_timestamp(n), 0, 'someone' || n % 200, 'words', false FROM generate_series(1, 20000) n")
            .bind(&room)
            .execute(&mut *tx)
            .await
            .unwrap();
        sqlx::query("ANALYZE chat_lines").execute(&mut *tx).await.unwrap();
        for (q, account, index) in [
            ("from:nobody", None, "chat_lines_speaker_idx"),
            ("from:someone7", None, "chat_lines_speaker_idx"),
            ("from:nobody", Some(Uuid::nil()), "chat_lines_speaker_idx"),
            ("before:2026-10-30", None, "chat_lines_channel_idx"),
        ] {
            let (sql, binds) = search_sql(&parse_search(q).unwrap(), account);
            let mut query = sqlx::query_scalar::<_, String>(Box::leak(format!("EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF) {sql}").into_boxed_str())).bind(vec![room.clone()]);
            for bind in binds {
                query = match bind {
                    Bind::Text(text) => query.bind(text),
                    Bind::Id(id) => query.bind(id),
                    Bind::At(at) => query.bind(at),
                };
            }
            let plan = query.bind(SEARCH_LIMIT).fetch_all(&mut *tx).await.unwrap().join("\n");
            assert!(plan.contains(index) && !plan.contains("Seq Scan on chat_lines"), "{q}: {plan}");
            assert!(!plan.contains("rows=20000"), "{q} reads the whole channel: {plan}");
        }
    }

    #[tokio::test]
    #[ignore]
    async fn older_lines_of_one_channel_read_no_whole_users_table() {
        use crate::auth::tests::test_db;

        let pool = test_db().await;
        let run = std::process::id();
        let room = format!("room9-{run}/talk");
        crate::set_aside::tests::open_room(&pool, &room).await;
        let mut tx = pool.begin().await.unwrap();
        sqlx::query("INSERT INTO users (name) SELECT 'plan9-' || $1 || '-' || n FROM generate_series(1, 8000) n").bind(run.to_string()).execute(&mut *tx).await.unwrap();
        sqlx::query(
            "INSERT INTO chat_lines (channel, id, at, seq, speaker, user_id, text, verified)
             SELECT $1, n || '-0', to_timestamp(n), 0, u.name, u.id, 'words', true FROM generate_series(1, 20000) n JOIN users u ON u.name = 'plan9-' || $2 || '-' || (n % 8000 + 1)",
        )
        .bind(&room)
        .bind(run.to_string())
        .execute(&mut *tx)
        .await
        .unwrap();
        sqlx::raw_sql("ALTER TABLE chat_lines ALTER COLUMN channel SET (n_distinct = 1); ANALYZE chat_lines; ANALYZE users").execute(&mut *tx).await.unwrap();
        let most = 10_i64;
        let plan: Vec<String> = sqlx::query_scalar(&format!("EXPLAIN (COSTS OFF) {}", saved_sql(1)))
            .persistent(false)
            .bind(vec![room])
            .bind(vec![DateTime::from_timestamp(15000, 0).unwrap()])
            .bind(vec![0_i64])
            .bind(vec![most])
            .bind(most)
            .fetch_all(&mut *tx)
            .await
            .unwrap();
        tx.rollback().await.unwrap();
        let plan = plan.join("\n");
        assert!(plan.contains("users_id_idx") && !plan.contains("Seq Scan on users"), "{plan}");
    }

    #[tokio::test]
    #[ignore]
    async fn a_channel_asked_alone_gets_the_lines_the_whole_group_gives_it() {
        use crate::auth::tests::{row, test_db};

        let pool = test_db().await;
        let run = std::process::id();
        let names = [format!("ann10-{run}"), format!("bob10-{run}")];
        let ids = [row(&pool, &names[0], Some("h")).await, row(&pool, &names[1], None).await];
        let mut rooms = Vec::new();
        for (name, many) in [("empty", 0), ("few", 7), ("some", 40), ("many", 160)] {
            let room = format!("room10-{run}/{name}");
            crate::set_aside::tests::open_room(&pool, &room).await;
            for n in 0..many {
                let who = rand::random::<usize>() % 3;
                let speaker = names.get(who).map_or("guest", String::as_str);
                let id = format!("{}-{n}", 1729000000000 + rand::random::<u64>() % 60);
                store(&pool, &room, &id, (speaker, ids.get(who).copied()), &format!("{name} {n}"), None, (None, None), who < 2, &[], None, &[]).await.unwrap();
            }
            rooms.push(room);
        }
        rooms.push(format!("room10-{run}/gone"));
        for limit in [1, 6, 50, 200] {
            for before in [None, Some("1729000000030-20")] {
                let mut whole: Vec<(String, Vec<Line>)> = rooms.iter().map(|room| (room.clone(), Vec::new())).collect();
                fill_pages(&pool, &mut whole, before, limit).await.unwrap();
                let first: Vec<(String, Vec<Line>)> = whole.iter().map(|(room, lines)| (room.clone(), lines[rand::random::<usize>() % (lines.len() + 1)..].to_vec())).collect();
                let mut again = first.clone();
                fill_pages(&pool, &mut again, before, limit).await.unwrap();
                assert_eq!(json!(again), json!(whole), "limit {limit} before {before:?}: what redis holds is only filled up");
                for (page, whole) in first.into_iter().zip(&whole) {
                    for page in [page, (whole.0.clone(), Vec::new())] {
                        let mut alone = [page];
                        fill_pages(&pool, &mut alone, before, limit).await.unwrap();
                        assert_eq!(json!(alone[0]), json!(whole), "limit {limit} before {before:?}");
                    }
                }
                let sizes: Vec<usize> = whole.iter().map(|(_, lines)| lines.len()).collect();
                if before.is_none() {
                    assert_eq!(sizes, [0, limit.min(7), limit.min(40), limit.min(160), 0]);
                }
            }
        }
    }

    async fn found(pool: &PgPool, room: &str, q: &str) -> Vec<String> {
        let search = parse_search(q).unwrap();
        let account: Option<Uuid> = match &search.from {
            Some(name) => sqlx::query_scalar("SELECT id FROM users WHERE name = $1 AND password_hash IS NOT NULL").bind(name).fetch_optional(pool).await.unwrap(),
            None => None,
        };
        let (sql, binds) = search_sql(&search, account);
        let mut query = sqlx::query_as::<_, LineRow>(&sql).bind(vec![room.to_owned()]);
        for bind in binds {
            query = match bind {
                Bind::Text(text) => query.bind(text),
                Bind::Id(id) => query.bind(id),
                Bind::At(at) => query.bind(at),
            };
        }
        let rows: Vec<LineRow> = query.bind(SEARCH_LIMIT).fetch_all(pool).await.unwrap();
        rows.into_iter().map(|row| line_of(row).id).collect()
    }

    #[tokio::test]
    #[ignore]
    async fn the_filters_find_the_lines_they_name() {
        use crate::auth::tests::{row, test_db};

        let pool = test_db().await;
        let run = std::process::id();
        let room = format!("room7-{run}/talk");
        crate::set_aside::tests::open_room(&pool, &room).await;
        let ann_name = format!("ann7-{run}");
        let ann = row(&pool, &ann_name, Some("ann-hash")).await;
        let oct29 = 1_793_232_000_000u64;
        let oct30 = 1_793_318_400_000u64;
        let line = |ms: u64, seq: u64| format!("{ms}-{seq}");
        store(&pool, &room, &line(oct29, 0), (&ann_name, Some(ann)),"morning everyone", None, (None, None), true, &[], None, &[]).await.unwrap();
        store(&pool, &room, &line(oct29, 1), ("Bob", None),"look https://example.com/page.", None, (None, None), false, &[], None, &[]).await.unwrap();
        store(&pool, &room, &line(oct30, 0), (&ann_name, Some(ann)),"", Some("11111111-1111-1111-1111-111111111111"), (None, None), true, &[], None, &[]).await.unwrap();
        store(&pool, &room, &line(oct30, 1), ("cy", None),"this one www.youtube.com/watch?v=abc", None, (None, None), false, &[], None, &[]).await.unwrap();
        store(&pool, &room, &line(oct30, 2), ("cy", None),"or http://files.test/clip.mp4?x=1 later", None, (None, None), false, &[], None, &[]).await.unwrap();
        store(&pool, &room, &line(oct30, 3), ("Bob", None),"example.com is a domain not a link", None, (None, None), false, &[], None, &[]).await.unwrap();
        store(&pool, &room, &line(oct30, 4), ("cy", None),"watch this https://files.test/clip.mp4.", None, (None, None), false, &[], None, &[]).await.unwrap();
        store(&pool, &room, &line(oct30, 5), ("cy", None),"clip (https://files.test/clip.mp4)", None, (None, None), false, &[], None, &[]).await.unwrap();
        store(&pool, &room, &line(oct30, 6), ("cy", None),"lol https://x.test/a.webm!", None, (None, None), false, &[], None, &[]).await.unwrap();
        store(&pool, &room, &line(oct30, 7), ("cy", None),"I saw a.mov yesterday https://example.com", None, (None, None), false, &[], None, &[]).await.unwrap();
        store(&pool, &room, &line(oct30, 8), ("cy", None),"x.movie https://example.com", None, (None, None), false, &[], None, &[]).await.unwrap();
        store(&pool, &room, &line(oct30, 9), ("cy", None),"the youtube.com/watch page is slow, see https://example.com/help", None, (None, None), false, &[], None, &[]).await.unwrap();
        store(&pool, &room, &line(oct30, 10), ("cy", None),"see https://clip.mp4.example.com/a", None, (None, None), false, &[], None, &[]).await.unwrap();
        store(&pool, &room, &line(oct30, 11), ("cy", None),"live now https://www.twitch.tv/somebody", None, (None, None), false, &[], None, &[]).await.unwrap();
        store(&pool, &room, &line(oct30, 12), ("cy", None),"https://dai.ly/x8abc12 and https://www.dailymotion.com/video/x8abc12", None, (None, None), false, &[], None, &[]).await.unwrap();
        store(&pool, &room, &line(oct30, 13), ("cy", None),"https://player.vimeo.com/video/76979871", None, (None, None), false, &[], None, &[]).await.unwrap();
        store(&pool, &room, &line(oct30, 15), ("cy", None),"https://vimeo.com/showcase/some-name?video=119195465", None, (None, None), false, &[], None, &[]).await.unwrap();
        store(&pool, &room, &line(oct30, 16), ("cy", None),"https://vimeo.com/reviews/abc-def/videos/119195465", None, (None, None), false, &[], None, &[]).await.unwrap();
        store(&pool, &room, &line(oct30, 17), ("cy", None),"https://vimeo.com/showcase/some-name", None, (None, None), false, &[], None, &[]).await.unwrap();
        store(&pool, &room, &line(oct30, 14), (&ann_name, Some(ann)),"", None, (Some("22222222-2222-2222-2222-222222222222,33333333-3333-3333-3333-333333333333"), None), true, &[], None, &[]).await.unwrap();

        assert_eq!(found(&pool, &room, "everyone").await, vec![line(oct29, 0)], "the words alone, as before");
        assert_eq!(found(&pool, &room, "has:image").await, vec![line(oct30, 0)]);
        let linked = vec![line(oct30, 17), line(oct30, 16), line(oct30, 15), line(oct30, 13), line(oct30, 12), line(oct30, 11), line(oct30, 10), line(oct30, 9), line(oct30, 8), line(oct30, 7), line(oct30, 6), line(oct30, 5), line(oct30, 4), line(oct30, 2), line(oct30, 1), line(oct29, 1)];
        assert_eq!(found(&pool, &room, "has:link").await, linked, "newest first, and a bare domain is not a link");
        assert_eq!(
            found(&pool, &room, "has:video").await,
            vec![line(oct30, 16), line(oct30, 15), line(oct30, 14), line(oct30, 13), line(oct30, 12), line(oct30, 11), line(oct30, 6), line(oct30, 5), line(oct30, 4), line(oct30, 2), line(oct30, 1)],
            "an uploaded video; a file link may end a sentence; a video-looking word beside another link is not a video"
        );
        assert_eq!(found(&pool, &room, "has:video later").await, vec![line(oct30, 2)], "a filter and the words together");
        assert_eq!(found(&pool, &room, "from:bob").await, vec![line(oct30, 3), line(oct29, 1)], "a nick as typed, asked for in lower case");
        assert_eq!(found(&pool, &room, &format!("from:{ann_name}")).await, vec![line(oct30, 14), line(oct30, 0), line(oct29, 0)], "an account's lines");
        assert_eq!(found(&pool, &room, &format!("from:{ann_name} has:video")).await, vec![line(oct30, 14)]);
        assert_eq!(found(&pool, &room, "from:bob has:link").await, vec![line(oct29, 1)]);
        assert_eq!(found(&pool, &room, "before:2026-10-30").await, vec![line(oct29, 1), line(oct29, 0)]);
        assert_eq!(found(&pool, &room, "after:2026-10-29").await.len(), 18, "after a day is from the next day on");
        assert_eq!(found(&pool, &room, "after:2026-10-29 before:2026-10-30").await, Vec::<String>::new());

        let dee_name = format!("dee7-{run}");
        sqlx::query("UPDATE users SET name = $2, renamed_at = now() WHERE id = $1").bind(ann).bind(&dee_name).execute(&pool).await.unwrap();
        assert_eq!(found(&pool, &room, &format!("from:{dee_name}")).await, vec![line(oct30, 14), line(oct30, 0), line(oct29, 0)]);
    }
}
