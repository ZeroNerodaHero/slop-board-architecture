use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use axum::body::Bytes;
use axum::extract::rejection::{BytesRejection, FailedToBufferBody};
use axum::extract::{DefaultBodyLimit, FromRequest, Path, Query, Request, State};
use axum::http::{header, HeaderMap, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{delete, get, patch, post, put};
use axum::{Json, Router};
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use chrono::{DateTime, Utc};
use hmac::{Hmac, Mac};
use rand::rngs::OsRng;
use rand::RngCore;
use redis::AsyncCommands;
use serde::Deserialize;
use serde_json::{json, Value};
use sha2::Sha256;
use sqlx::{Postgres, Transaction};
use uuid::Uuid;

use crate::auth::{self, Account, Me};
use crate::chat_images::{self, prepare};
use crate::media::{self, Kind};
use crate::moderate::{self, UploadKind};
use crate::pictures;
use crate::s3;
use crate::{unique_violation, ApiError, AppState};

type HmacSha256 = Hmac<Sha256>;

const SUBJECT_MAX: usize = 80;
const TRIP_MAX: usize = 64;
const FEED_DEFAULT: i64 = 40;
const CARD_DEFAULT: i64 = 50;
const POST_PAGE: i64 = 200;
const WATCH_CAP: i64 = 100;
const BLOG_FRESH: Duration = Duration::from_secs(60);
const BLOG_STALE: Duration = Duration::from_secs(3600);
const BLOG_FALLBACK: &str = "https://blog.nodentity.xyz";
const CLAIM_MINUTES: i64 = 30;
const RESERVED: &[&str] = &["feed", "news", "blog", "watch", "watches", "filters", "archive", "new", "admin", "api", "me"];

struct BlogCache {
    at: Instant,
    posts: Value,
}

pub(crate) fn routes() -> Router<AppState> {
    let images = Router::new().route("/api/board-images", post(upload_image)).layer(DefaultBodyLimit::max(10 * 1024 * 1024));
    Router::new()
        .route("/api/boards", get(list_boards))
        .route("/api/boards/{slug}/threads", get(catalogue).post(open_thread))
        .route("/api/boards/{slug}/archive", get(archive))
        .route("/api/boards/{slug}/threads/{thread}", get(thread_page))
        .route("/api/boards/{slug}/threads/{thread}/mine", get(mine))
        .route("/api/boards/{slug}/threads/{thread}/posts", post(reply))
        .route("/api/boards/{slug}/threads/{thread}/posts/{post_id}", get(inspect_post).delete(delete_post))
        .route("/api/boards/{slug}/threads/{thread}/posts/{post_id}/ask", post(ask))
        .route("/api/boards/{slug}/threads/{thread}/continuations/{to_id}", delete(unlink))
        .route("/api/feed", get(feed))
        .route("/api/news", get(news))
        .route("/api/blog", get(blog))
        .route("/api/me/watches", get(watches))
        .route("/api/me/watches/{board}/{slug}", put(watch_put).delete(watch_delete))
        .route("/api/me/watches/{board}/{slug}/seen", post(watch_seen))
        .route("/api/me/board-filters", get(filters_get).put(filters_put))
        .route("/api/me/board-filters/boards/{slug}", put(filter_board_put).delete(filter_board_delete))
        .route("/api/me/board-filters/words", post(filter_word_post))
        .route("/api/me/board-filters/words/{word}", delete(filter_word_delete))
        .route("/api/me/board-filters/threads/{board}/{slug}", put(filter_thread_put).delete(filter_thread_delete))
        .route("/api/profile/{name}", get(profile))
        .route("/api/profile/{name}/diary", get(diary_page))
        .route("/api/profile/diary", post(diary_write))
        .route("/api/profile/diary/{id}", delete(diary_delete))
        .route("/api/anon-requests", get(anon_requests))
        .route("/api/anon-requests/{id}/accept", post(anon_accept))
        .route("/api/anon-requests/{id}/decline", post(anon_decline))
        .route("/api/anon-chats", get(anon_chats))
        .route("/api/anon-chats/{id}", get(anon_chat))
        .route("/api/anon-chats/{id}/messages", post(anon_message))
        .route("/api/anon-chats/{id}/close", post(anon_close))
        .route("/api/anon-chats/{id}/reveal", post(anon_reveal))
        .route("/api/admin/boards", get(admin_boards).post(admin_board_create))
        .route("/api/admin/boards/{slug}", patch(admin_board_patch))
        .route("/api/admin/boards/{slug}/archive", post(admin_board_archive))
        .route("/api/admin/boards/{slug}/restore", post(admin_board_restore))
        .route("/api/admin/boards/{slug}/threads/{thread}", delete(admin_thread_close))
        .route("/api/admin/boards/{slug}/threads/{thread}/restore", post(admin_thread_restore))
        .route("/api/admin/boards/{slug}/threads/{thread}/sticky", post(admin_sticky))
        .route("/api/admin/boards/{slug}/threads/{thread}/lock", post(admin_lock))
        .route("/api/admin/boards/{slug}/threads/{thread}/sink", post(admin_sink))
        .route("/api/admin/board-bans", get(admin_bans).post(admin_ban))
        .route("/api/admin/board-bans/{id}", delete(admin_unban))
        .route("/api/admin/news", post(admin_news_create))
        .route("/api/admin/news/{id}", patch(admin_news_patch))
        .merge(images)
}

fn coded(status: StatusCode, message: &'static str, code: &'static str) -> ApiError {
    ApiError::new(status, message).code(code)
}

fn on(s: &AppState) -> Result<(), ApiError> {
    if s.boards_enabled {
        Ok(())
    } else {
        Err(ApiError::new(StatusCode::NOT_FOUND, "no such route"))
    }
}

fn ms(at: DateTime<Utc>) -> i64 {
    at.timestamp_millis()
}

fn hex_of(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn key_env(name: &str) -> Result<Vec<u8>, ApiError> {
    let raw = std::env::var(name).unwrap_or_default();
    let raw = raw.trim().to_owned();
    if raw.len() < 16 {
        Err(coded(StatusCode::SERVICE_UNAVAILABLE, "boards keys missing", "boards_unconfigured"))
    } else {
        Ok(raw.into_bytes())
    }
}

fn mac_bytes(key: &[u8], parts: &[&[u8]]) -> Vec<u8> {
    let mut mac = HmacSha256::new_from_slice(key).expect("hmac key");
    for part in parts {
        mac.update(part);
    }
    mac.finalize().into_bytes().to_vec()
}

fn poster_digest(key: &[u8], kind: &str, id: &str) -> Vec<u8> {
    mac_bytes(key, &[kind.as_bytes(), b":", id.as_bytes()])
}

pub(crate) fn anon_hex(key: &[u8], thread: Uuid, poster: &[u8], n: u8) -> String {
    let n = [n];
    hex_of(&mac_bytes(key, &[thread.as_bytes(), poster, &n])).chars().take(16).collect()
}

pub(crate) fn trip_public(key: &[u8], secret: &str) -> String {
    let bytes = mac_bytes(key, &[secret.trim().as_bytes()]);
    const ABC: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-";
    bytes.iter().take(10).map(|b| ABC[(*b as usize) % 64] as char).collect()
}

fn read_poster_cookie(headers: &HeaderMap) -> Option<String> {
    headers
        .get_all(header::COOKIE)
        .iter()
        .filter_map(|v| v.to_str().ok())
        .flat_map(|line| line.split(';'))
        .filter_map(|kv| kv.trim().strip_prefix("board_poster="))
        .find(|t| t.len() == 64 && t.bytes().all(|b| b.is_ascii_hexdigit()))
        .map(str::to_owned)
}

fn mint_cookie() -> (String, String) {
    let mut raw = [0u8; 32];
    OsRng.fill_bytes(&mut raw);
    let token = hex_of(&raw);
    let header = format!("board_poster={token}; Path=/; Max-Age=31536000; HttpOnly; Secure; SameSite=Lax");
    (token, header)
}

struct Poster {
    hash: Vec<u8>,
    account: Option<Uuid>,
    set_cookie: Option<String>,
}

fn poster_from(headers: &HeaderMap, me: Option<&Account>, mint: bool) -> Result<Option<Poster>, ApiError> {
    let key = key_env("BOARD_POSTER_KEY")?;
    if let Some(me) = me {
        return Ok(Some(Poster { hash: poster_digest(&key, "acct", &me.id.to_string()), account: Some(me.id), set_cookie: None }));
    }
    if let Some(token) = read_poster_cookie(headers) {
        return Ok(Some(Poster { hash: poster_digest(&key, "anon", &token), account: None, set_cookie: None }));
    }
    if !mint {
        return Ok(None);
    }
    let (token, header) = mint_cookie();
    Ok(Some(Poster { hash: poster_digest(&key, "anon", &token), account: None, set_cookie: Some(header) }))
}

async fn gate_out(s: &AppState, _headers: &HeaderMap, ip: &str, token: Option<&str>) -> Result<(), ApiError> {
    match crate::vpn::verdict(s, None, ip, "board write", None).await {
        crate::vpn::Verdict::Allow => {}
        crate::vpn::Verdict::Block { .. } => return Err(crate::vpn::refusal()),
    }
    crate::turnstile::verify(s, token, ip).await.map_err(|e| ApiError::new(e.status(), e.message()).code("turnstile_failed"))
}

fn inet_of(ip: &str) -> Option<String> {
    ip.parse::<std::net::IpAddr>().ok().map(|ip| ip.to_string())
}

async fn banned(s: &AppState, account: Option<Uuid>, hash: &[u8], ip: &str) -> Result<(), ApiError> {
    let net = crate::guests::net_hash(&s.db, ip).await?.unwrap_or_default();
    let row: Option<(Option<DateTime<Utc>>,)> = sqlx::query_as(
        "SELECT expires_at FROM board_bans
         WHERE lifted_at IS NULL AND (expires_at IS NULL OR expires_at > now())
           AND (
             ($1::uuid IS NOT NULL AND user_id = $1)
             OR poster_hash = $2
             OR (
               net_hash IS NOT NULL AND net_hash = $3 AND user_id IS NULL AND poster_hash IS NULL
               AND NOT EXISTS (
                 SELECT 1 FROM ip_allow
                 WHERE revoked_at IS NULL AND (
                   ($1::uuid IS NOT NULL AND user_id = $1)
                   OR ($4::inet IS NOT NULL AND cidr IS NOT NULL AND $4::inet <<= cidr)
                 )
               )
             )
           )
         ORDER BY expires_at NULLS FIRST LIMIT 1",
    )
    .bind(account)
    .bind(hash)
    .bind(if net.is_empty() { None::<String> } else { Some(net) })
    .bind(inet_of(ip))
    .fetch_optional(&s.db)
    .await?;
    if row.is_some() {
        Err(coded(StatusCode::FORBIDDEN, "banned", "board_banned"))
    } else {
        Ok(())
    }
}

fn trip_of(raw: Option<&str>) -> Result<Option<String>, ApiError> {
    let Some(raw) = raw.map(str::trim).filter(|t| !t.is_empty()) else { return Ok(None) };
    if raw.chars().count() > TRIP_MAX {
        return Err(coded(StatusCode::BAD_REQUEST, "tripcode too long", "trip_too_long"));
    }
    Ok(Some(trip_public(&key_env("BOARD_TRIP_KEY")?, raw)))
}

fn text_ok(text: &str, max: i32, image: bool) -> Result<(), ApiError> {
    if text.trim().is_empty() && !image {
        return Err(coded(StatusCode::BAD_REQUEST, "post is empty", "text_empty"));
    }
    if text.chars().count() > max as usize {
        return Err(coded(StatusCode::BAD_REQUEST, "post is too long", "text_too_long"));
    }
    Ok(())
}

fn clamp(asked: Option<i64>, default: i64, max: i64) -> i64 {
    asked.unwrap_or(default).clamp(1, max)
}

fn cached(body: Value, secs: u64) -> Response {
    let mut res = Json(body).into_response();
    let value = format!("public, max-age=0, s-maxage={secs}, stale-while-revalidate={}", secs.saturating_mul(3));
    if let Ok(value) = HeaderValue::from_str(&value) {
        res.headers_mut().insert(header::CACHE_CONTROL, value);
    }
    res
}

fn private_json(status: StatusCode, body: Value, cookie: Option<String>) -> Response {
    let mut res = (status, Json(body)).into_response();
    res.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static("private, no-store"));
    if let Some(cookie) = cookie.and_then(|c| HeaderValue::from_str(&c).ok()) {
        res.headers_mut().append(header::SET_COOKIE, cookie);
    }
    res
}

fn board_json(row: &(String, String, String, String, String, String, i16, i32, i32, i32, bool, bool, bool, i32, i64)) -> Value {
    json!({
        "slug": row.0, "title": row.1, "description": row.2, "belong": row.3, "dont": row.4, "note": row.5,
        "hue": row.6, "slots": row.7, "bumpLimit": row.8, "postMax": row.9, "strictSfw": row.10,
        "autoArchive": row.11, "siteModsOnly": row.12, "threads": row.13, "archived": row.14,
    })
}

const BOARD_COLS: &str = "b.slug, b.name, b.description, b.belong, b.dont, b.note, b.hue, b.slot_cap, b.bump_limit, b.post_max, b.strict_sfw, b.auto_archive, b.site_mods_only, b.live_count, (SELECT count(*) FROM board_threads t WHERE t.board_id = b.id AND t.archived_at IS NOT NULL)";

async fn list_boards(State(s): State<AppState>) -> Result<Response, ApiError> {
    on(&s)?;
    let rows: Vec<(String, String, String, String, String, String, i16, i32, i32, i32, bool, bool, bool, i32, i64)> =
        sqlx::query_as(&format!("SELECT {BOARD_COLS} FROM boards b WHERE b.archived_at IS NULL ORDER BY b.position, b.slug")).fetch_all(&s.db).await?;
    Ok(cached(json!({ "boards": rows.iter().map(board_json).collect::<Vec<_>>() }), 30))
}

#[derive(Deserialize)]
struct ListQuery {
    cursor: Option<String>,
    limit: Option<i64>,
    after: Option<i64>,
    before: Option<i64>,
    board: Option<String>,
}

fn card_json(slug: &str, board: &str, subject: &str, bumped: DateTime<Utc>, replies: i32, images: i32, archived: bool, locked: bool, sunk: bool, sticky: bool, excerpt: &str, thumb: Option<Uuid>) -> Value {
    json!({
        "slug": slug, "board": board, "subject": subject, "bumpedAt": ms(bumped), "replies": replies, "images": images,
        "archived": archived, "closed": archived || locked, "sunk": sunk, "sticky": sticky, "excerpt": excerpt,
        "thumb": thumb.map(|id| format!("/api/chat-images/{id}")),
    })
}

async fn catalogue(State(s): State<AppState>, Path(slug): Path<String>, Query(q): Query<ListQuery>) -> Result<Response, ApiError> {
    on(&s)?;
    let board = load_board(&s, &slug, false).await?;
    let limit = clamp(q.limit, CARD_DEFAULT, 50);
    let cursor = q.cursor.as_deref().map(decode_catalogue).transpose()?;
    let rows = live_cards(&s, board.0, cursor, limit + 1).await?;
    let next = (rows.len() as i64 > limit).then(|| rows.get(limit as usize - 1).map(|row| encode_catalogue(row.8, row.7, row.3, row.10))).flatten();
    let threads: Vec<Value> = rows.into_iter().take(limit as usize).map(|row| card_json(&row.1, &slug, &row.2, row.3, row.4, row.5, false, row.6, row.7, row.8, &row.11, row.12)).collect();
    Ok(cached(json!({ "board": board_json(&board.1), "threads": threads, "next": next }), 5))
}

async fn archive(State(s): State<AppState>, Path(slug): Path<String>, Query(q): Query<ListQuery>) -> Result<Response, ApiError> {
    on(&s)?;
    let board = load_board(&s, &slug, true).await?;
    let limit = clamp(q.limit, CARD_DEFAULT, 50);
    let cursor = q.cursor.as_deref().map(decode_archive).transpose()?;
    let rows: Vec<(String, String, DateTime<Utc>, i32, i32, bool, bool, bool, String, Option<Uuid>, Uuid)> = sqlx::query_as(
        "SELECT t.slug, t.subject, t.archived_at, t.reply_count, t.image_count, t.locked_at IS NOT NULL, t.sunk, t.sticky, t.op_excerpt, t.thumb_image_id, t.id
         FROM board_threads t
         WHERE t.board_id = $1 AND t.archived_at IS NOT NULL
           AND ($2::timestamptz IS NULL OR (t.archived_at, t.id) < ($2, $3))
         ORDER BY t.archived_at DESC, t.id DESC
         LIMIT $4",
    )
    .bind(board.0)
    .bind(cursor.map(|c| c.0))
    .bind(cursor.map(|c| c.1))
    .bind(limit + 1)
    .fetch_all(&s.db)
    .await?;
    let next = (rows.len() as i64 > limit).then(|| rows.get((limit as usize).saturating_sub(1)).map(|row| encode_pair(row.2, row.10))).flatten();
    let threads: Vec<Value> = rows.into_iter().take(limit as usize).map(|row| card_json(&row.0, &slug, &row.1, row.2, row.3, row.4, true, row.5, row.6, row.7, &row.8, row.9)).collect();
    Ok(cached(json!({ "board": board_json(&board.1), "threads": threads, "next": next }), 60))
}

type LiveCard = (Uuid, String, String, DateTime<Utc>, i32, i32, bool, bool, bool, bool, Uuid, String, Option<Uuid>);

async fn live_cards(s: &AppState, board: Uuid, cursor: Option<(bool, bool, DateTime<Utc>, Uuid)>, limit: i64) -> Result<Vec<LiveCard>, ApiError> {
    let (sticky, sunk, at, id) = cursor.unzip4();
    let rows = sqlx::query_as(
        "SELECT t.id, t.slug, t.subject, t.bumped_at, t.reply_count, t.image_count, t.locked_at IS NOT NULL, t.sunk, t.sticky, t.sticky, t.id, t.op_excerpt, t.thumb_image_id
         FROM board_threads t
         WHERE t.board_id = $1 AND t.archived_at IS NULL
           AND ($2::bool IS NULL OR t.sticky < $2 OR (t.sticky = $2 AND t.sunk > $3) OR (t.sticky = $2 AND t.sunk = $3 AND t.bumped_at < $4) OR (t.sticky = $2 AND t.sunk = $3 AND t.bumped_at = $4 AND t.id < $5))
         ORDER BY t.sticky DESC, t.sunk ASC, t.bumped_at DESC, t.id DESC
         LIMIT $6",
    )
    .bind(board)
    .bind(sticky)
    .bind(sunk)
    .bind(at)
    .bind(id)
    .bind(limit)
    .fetch_all(&s.db)
    .await?;
    Ok(rows)
}

trait Unzip4 {
    fn unzip4(self) -> (Option<bool>, Option<bool>, Option<DateTime<Utc>>, Option<Uuid>);
}

impl Unzip4 for Option<(bool, bool, DateTime<Utc>, Uuid)> {
    fn unzip4(self) -> (Option<bool>, Option<bool>, Option<DateTime<Utc>>, Option<Uuid>) {
        match self {
            Some((a, b, c, d)) => (Some(a), Some(b), Some(c), Some(d)),
            None => (None, None, None, None),
        }
    }
}

async fn load_board(s: &AppState, slug: &str, allow_archived: bool) -> Result<(Uuid, (String, String, String, String, String, String, i16, i32, i32, i32, bool, bool, bool, i32, i64)), ApiError> {
    let row: Option<(Uuid, String, String, String, String, String, String, i16, i32, i32, i32, bool, bool, bool, i32, bool)> = sqlx::query_as(
        "SELECT b.id, b.slug, b.name, b.description, b.belong, b.dont, b.note, b.hue, b.slot_cap, b.bump_limit, b.post_max, b.strict_sfw, b.auto_archive, b.site_mods_only, b.live_count, b.archived_at IS NOT NULL FROM boards b WHERE b.slug = $1",
    )
    .bind(slug)
    .fetch_optional(&s.db)
    .await?;
    let Some(row) = row else { return Err(coded(StatusCode::NOT_FOUND, "no such board", "not_found")) };
    if row.15 && !allow_archived {
        return Err(coded(StatusCode::NOT_FOUND, "no such board", "not_found"));
    }
    let archived: i64 = sqlx::query_scalar("SELECT count(*) FROM board_threads WHERE board_id = $1 AND archived_at IS NOT NULL").bind(row.0).fetch_one(&s.db).await?;
    Ok((row.0, (row.1, row.2, row.3, row.4, row.5, row.6, row.7, row.8, row.9, row.10, row.11, row.12, row.13, row.14, archived)))
}

fn encode_catalogue(sticky: bool, sunk: bool, at: DateTime<Utc>, id: Uuid) -> String {
    URL_SAFE_NO_PAD.encode(format!("{}:{}:{}:{id}", u8::from(sticky), u8::from(sunk), at.timestamp_micros()))
}

fn decode_catalogue(raw: &str) -> Result<(bool, bool, DateTime<Utc>, Uuid), ApiError> {
    let text = URL_SAFE_NO_PAD.decode(raw).ok().and_then(|b| String::from_utf8(b).ok()).ok_or_else(|| coded(StatusCode::BAD_REQUEST, "bad cursor", "bad_cursor"))?;
    let mut parts = text.splitn(4, ':');
    let sticky = parts.next() == Some("1");
    let sunk = parts.next() == Some("1");
    let at = parts.next().and_then(|n| n.parse::<i64>().ok()).and_then(DateTime::from_timestamp_micros).ok_or_else(|| coded(StatusCode::BAD_REQUEST, "bad cursor", "bad_cursor"))?;
    let id = parts.next().and_then(|id| Uuid::parse_str(id).ok()).ok_or_else(|| coded(StatusCode::BAD_REQUEST, "bad cursor", "bad_cursor"))?;
    Ok((sticky, sunk, at, id))
}

fn encode_pair(at: DateTime<Utc>, id: Uuid) -> String {
    URL_SAFE_NO_PAD.encode(format!("{}:{id}", at.timestamp_micros()))
}

fn decode_archive(raw: &str) -> Result<(DateTime<Utc>, Uuid), ApiError> {
    let text = URL_SAFE_NO_PAD.decode(raw).ok().and_then(|b| String::from_utf8(b).ok()).ok_or_else(|| coded(StatusCode::BAD_REQUEST, "bad cursor", "bad_cursor"))?;
    let (micros, id) = text.split_once(':').ok_or_else(|| coded(StatusCode::BAD_REQUEST, "bad cursor", "bad_cursor"))?;
    let at = micros.parse::<i64>().ok().and_then(DateTime::from_timestamp_micros).ok_or_else(|| coded(StatusCode::BAD_REQUEST, "bad cursor", "bad_cursor"))?;
    let id = Uuid::parse_str(id).map_err(|_| coded(StatusCode::BAD_REQUEST, "bad cursor", "bad_cursor"))?;
    Ok((at, id))
}

async fn thread_page(State(s): State<AppState>, Path((slug, thread)): Path<(String, String)>, Query(q): Query<ListQuery>) -> Result<Response, ApiError> {
    on(&s)?;
    let found = find_thread(&s, &slug, &thread).await?;
    let limit = clamp(q.limit, POST_PAGE, 200);
    let (posts, has_before, has_after) = page_posts(&s, found.id, q.after, q.before, limit).await?;
    let (from, into) = links_of(&s, &[found.id]).await?;
    Ok(cached(
        json!({
            "board": board_json(&found.board),
            "thread": thread_json(&found, from.get(&found.id), into.get(&found.id), &posts, has_before, has_after),
        }),
        5,
    ))
}

async fn mine(State(s): State<AppState>, headers: HeaderMap, Path((slug, thread)): Path<(String, String)>, Me(me): Me) -> Result<Response, ApiError> {
    on(&s)?;
    let found = find_thread(&s, &slug, &thread).await?;
    let poster = poster_from(&headers, me.as_ref(), false)?;
    let ids: Vec<i64> = match poster {
        Some(poster) => sqlx::query_scalar("SELECT public_id FROM board_posts WHERE thread_id = $1 AND poster_hash = $2 ORDER BY public_id").bind(found.id).bind(poster.hash).fetch_all(&s.db).await?,
        None => Vec::new(),
    };
    Ok(private_json(StatusCode::OK, json!({ "postIds": ids }), None))
}

struct FoundThread {
    id: Uuid,
    board_id: Uuid,
    slug: String,
    subject: String,
    bumped: DateTime<Utc>,
    created: DateTime<Utc>,
    replies: i32,
    images: i32,
    archived: bool,
    locked: bool,
    sunk: bool,
    sticky: bool,
    post_max: i32,
    board: (String, String, String, String, String, String, i16, i32, i32, i32, bool, bool, bool, i32, i64),
}

async fn find_thread(s: &AppState, board: &str, slug: &str) -> Result<FoundThread, ApiError> {
    let loaded = load_board(s, board, true).await?;
    let row: Option<(Uuid, String, String, DateTime<Utc>, DateTime<Utc>, i32, i32, bool, bool, bool, bool, i32)> = sqlx::query_as(
        "SELECT t.id, t.slug, t.subject, t.bumped_at, t.created_at, t.reply_count, t.image_count, t.archived_at IS NOT NULL, t.locked_at IS NOT NULL, t.sunk, t.sticky, b.post_max
         FROM board_threads t JOIN boards b ON b.id = t.board_id
         WHERE b.slug = $1 AND t.slug = $2",
    )
    .bind(board)
    .bind(slug)
    .fetch_optional(&s.db)
    .await?;
    let Some(row) = row else { return Err(coded(StatusCode::NOT_FOUND, "no such thread", "not_found")) };
    Ok(FoundThread {
        id: row.0,
        board_id: loaded.0,
        slug: row.1,
        subject: row.2,
        bumped: row.3,
        created: row.4,
        replies: row.5,
        images: row.6,
        archived: row.7,
        locked: row.8,
        sunk: row.9,
        sticky: row.10,
        post_max: row.11,
        board: loaded.1,
    })
}

fn thread_json(found: &FoundThread, from: Option<&Vec<Value>>, into: Option<&Vec<Value>>, posts: &[Value], has_before: bool, has_after: bool) -> Value {
    let op = posts.iter().find(|p| p.get("op").and_then(|v| v.as_bool()) == Some(true)).cloned().unwrap_or(Value::Null);
    json!({
        "id": found.id, "slug": found.slug, "subject": found.subject, "bumpedAt": ms(found.bumped), "createdAt": ms(found.created),
        "archived": found.archived, "closed": found.archived || found.locked, "sunk": found.sunk, "sticky": found.sticky,
        "replies": found.replies, "images": found.images,
        "continuesFrom": from.and_then(|v| v.first()).cloned(),
        "continuedIn": into.cloned().unwrap_or_default(),
        "op": op, "posts": posts, "hasMoreBefore": has_before, "hasMoreAfter": has_after,
    })
}

async fn page_posts(s: &AppState, thread: Uuid, after: Option<i64>, before: Option<i64>, limit: i64) -> Result<(Vec<Value>, bool, bool), ApiError> {
    let rows: Vec<(i64, String, Option<String>, String, Option<Uuid>, Option<i32>, Option<i32>, DateTime<Utc>, bool)> = if let Some(after) = after {
        sqlx::query_as(
            "SELECT p.public_id, p.anon, p.trip, p.body, p.image_id, i.width, i.height, p.created_at, p.is_op
             FROM board_posts p LEFT JOIN chat_images i ON i.id = p.image_id
             WHERE p.thread_id = $1 AND p.public_id > $2 ORDER BY p.public_id ASC LIMIT $3",
        )
        .bind(thread)
        .bind(after)
        .bind(limit + 1)
        .fetch_all(&s.db)
        .await?
    } else if let Some(before) = before {
        let mut rows: Vec<(i64, String, Option<String>, String, Option<Uuid>, Option<i32>, Option<i32>, DateTime<Utc>, bool)> = sqlx::query_as(
            "SELECT p.public_id, p.anon, p.trip, p.body, p.image_id, i.width, i.height, p.created_at, p.is_op
             FROM board_posts p LEFT JOIN chat_images i ON i.id = p.image_id
             WHERE p.thread_id = $1 AND p.public_id < $2 ORDER BY p.public_id DESC LIMIT $3",
        )
        .bind(thread)
        .bind(before)
        .bind(limit + 1)
        .fetch_all(&s.db)
        .await?;
        rows.reverse();
        rows
    } else {
        let mut rows: Vec<(i64, String, Option<String>, String, Option<Uuid>, Option<i32>, Option<i32>, DateTime<Utc>, bool)> = sqlx::query_as(
            "SELECT p.public_id, p.anon, p.trip, p.body, p.image_id, i.width, i.height, p.created_at, p.is_op
             FROM board_posts p LEFT JOIN chat_images i ON i.id = p.image_id
             WHERE p.thread_id = $1 ORDER BY p.public_id DESC LIMIT $2",
        )
        .bind(thread)
        .bind(limit + 1)
        .fetch_all(&s.db)
        .await?;
        rows.reverse();
        rows
    };
    let extra = rows.len() as i64 > limit;
    let rows: Vec<_> = if after.is_some() { rows.into_iter().take(limit as usize).collect() } else { rows.into_iter().rev().take(limit as usize).rev().collect() };
    let has_before = if after.is_some() {
        true
    } else if before.is_some() {
        extra
    } else {
        extra
    };
    let has_after = after.is_some() && extra;
    let posts = rows.iter().map(|row| post_json(row.0, &row.1, row.2.as_deref(), &row.3, row.4, row.5, row.6, row.7, row.8)).collect();
    Ok((posts, has_before, has_after))
}

fn post_json(id: i64, anon: &str, trip: Option<&str>, text: &str, image: Option<Uuid>, w: Option<i32>, h: Option<i32>, at: DateTime<Utc>, op: bool) -> Value {
    json!({
        "id": id, "anon": anon, "trip": trip, "text": text, "at": ms(at), "op": op,
        "image": image.map(|id| json!({ "id": id, "src": format!("/api/chat-images/{id}"), "alt": "", "w": w.unwrap_or(0), "h": h.unwrap_or(0) })),
    })
}

async fn links_of(s: &AppState, ids: &[Uuid]) -> Result<(HashMap<Uuid, Vec<Value>>, HashMap<Uuid, Vec<Value>>), ApiError> {
    let rows: Vec<(Uuid, Uuid, String, String, String, String, String, String)> = sqlx::query_as(
        "SELECT c.from_id, c.to_id, fb.slug, ft.slug, ft.subject, tb.slug, tt.slug, tt.subject
         FROM board_continuations c
         JOIN board_threads ft ON ft.id = c.from_id JOIN boards fb ON fb.id = ft.board_id
         JOIN board_threads tt ON tt.id = c.to_id JOIN boards tb ON tb.id = tt.board_id
         WHERE c.from_id = ANY($1) OR c.to_id = ANY($1)",
    )
    .bind(ids)
    .fetch_all(&s.db)
    .await?;
    let mut from = HashMap::new();
    let mut into = HashMap::new();
    for row in rows {
        from.entry(row.1).or_insert_with(Vec::new).push(json!({ "board": row.2, "slug": row.3, "subject": row.4 }));
        let list: &mut Vec<Value> = into.entry(row.0).or_insert_with(Vec::new);
        if list.len() < 10 {
            list.push(json!({ "board": row.5, "slug": row.6, "subject": row.7 }));
        }
    }
    Ok((from, into))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct WriteBody {
    subject: Option<String>,
    text: Option<String>,
    image_id: Option<String>,
    #[serde(default, alias = "tripcode")]
    trip: Option<String>,
    continues: Option<String>,
    #[serde(default, alias = "turnstile_token", alias = "turnstile")]
    turnstile_token: Option<String>,
}

async fn open_thread(State(s): State<AppState>, headers: HeaderMap, Path(slug): Path<String>, Me(me): Me, Json(body): Json<WriteBody>) -> Result<Response, ApiError> {
    on(&s)?;
    let ip = auth::client_ip(&headers);
    if me.is_none() {
        gate_out(&s, &headers, &ip, body.turnstile_token.as_deref()).await?;
    }
    let poster = poster_from(&headers, me.as_ref(), true)?.ok_or_else(|| coded(StatusCode::SERVICE_UNAVAILABLE, "boards keys missing", "boards_unconfigured"))?;
    let subject = body.subject.unwrap_or_default();
    let subject = subject.trim();
    if subject.is_empty() || subject.chars().count() > SUBJECT_MAX {
        return Err(coded(StatusCode::BAD_REQUEST, "bad subject", "bad_subject"));
    }
    let image = body.image_id.as_deref().and_then(|id| Uuid::parse_str(id).ok()).ok_or_else(|| coded(StatusCode::BAD_REQUEST, "image required", "image_required"))?;
    let text = body.text.unwrap_or_default();
    let board = load_board(&s, &slug, false).await?;
    text_ok(&text, board.1.9, true)?;
    let trip = trip_of(body.trip.as_deref())?;
    if board_flag(&s, board.0, "site_mods_only").await? && !crate::debug::is_admin(&s, &headers).await? {
        return Err(coded(StatusCode::FORBIDDEN, "mods only", "mods_only"));
    }
    let idem = idem_header(&headers)?;
    if let Some(hit) = idem_hit(&s, &poster.hash, "thread", idem.as_deref()).await? {
        return Ok(private_json(StatusCode::CREATED, hit, poster.set_cookie));
    }
    auth::limit(&s, &format!("rl:board:thread:who:{}", hex_of(&poster.hash)), 600, 2, "slow down").await?;
    auth::limit(&s, &format!("rl:board:thread:ip:{ip}"), 600, 4, "slow down").await?;
    banned(&s, poster.account, &poster.hash, &ip).await?;
    let net = crate::guests::net_hash(&s.db, &ip).await?;
    let mut tx = s.db.begin().await?;
    sqlx::query("SELECT id FROM boards WHERE id = $1 FOR UPDATE").bind(board.0).execute(&mut *tx).await?;
    let image_size = claim_image(&mut tx, image, &slug, &poster.hash).await?;
    let (bump_limit, auto_archive): (i32, bool) = sqlx::query_as("SELECT bump_limit, auto_archive FROM boards WHERE id = $1").bind(board.0).fetch_one(&mut *tx).await?;
    let (thread_id, thread_slug) = insert_thread(&mut tx, board.0, subject, poster.account, &poster.hash, bump_limit, auto_archive, &excerpt_of(&text), image).await?;
    let anon = ensure_anon(&mut tx, thread_id, &poster.hash).await?;
    let public_id: i64 = sqlx::query_scalar(
        "INSERT INTO board_posts (thread_id, author_id, poster_hash, anon, is_op, body, trip, image_id, net_hash)
         VALUES ($1, $2, $3, $4, true, $5, $6, $7, $8) RETURNING public_id",
    )
    .bind(thread_id)
    .bind(poster.account)
    .bind(&poster.hash)
    .bind(&anon)
    .bind(&text)
    .bind(&trip)
    .bind(image)
    .bind(&net)
    .fetch_one(&mut *tx)
    .await?;
    sqlx::query("UPDATE board_threads SET last_public_id = $2 WHERE id = $1").bind(thread_id).bind(public_id).execute(&mut *tx).await?;
    if let Some(continues) = body.continues.as_deref() {
        link_parent(&mut tx, &slug, continues, thread_id).await?;
    }
    prune(&mut tx, board.0).await?;
    tx.commit().await?;
    let post = post_json(public_id, &anon, trip.as_deref(), &text, Some(image), Some(image_size.0), Some(image_size.1), Utc::now(), true);
    let made = json!({ "thread": { "slug": thread_slug, "subject": subject, "posts": [post] }, "post": post });
    idem_store(&s, &poster.hash, "thread", idem.as_deref(), &made).await;
    publish(&s, "board_feed", &slug, &thread_slug, feed_event(public_id, &slug, &thread_slug, subject, "thread", &text, None, Some(image), image_size, false, false)).await;
    publish(&s, "board_post", &slug, &thread_slug, json!({ "board": slug, "slug": thread_slug, "post": post, "closed": false, "sunk": false })).await;
    Ok(private_json(StatusCode::CREATED, made, poster.set_cookie))
}

async fn reply(State(s): State<AppState>, headers: HeaderMap, Path((slug, thread)): Path<(String, String)>, Me(me): Me, Json(body): Json<WriteBody>) -> Result<Response, ApiError> {
    on(&s)?;
    let ip = auth::client_ip(&headers);
    if me.is_none() {
        gate_out(&s, &headers, &ip, body.turnstile_token.as_deref()).await?;
    }
    let poster = poster_from(&headers, me.as_ref(), true)?.ok_or_else(|| coded(StatusCode::SERVICE_UNAVAILABLE, "boards keys missing", "boards_unconfigured"))?;
    let found = find_thread(&s, &slug, &thread).await?;
    if found.archived || found.locked {
        return Err(coded(StatusCode::CONFLICT, "comments closed", "comments_closed"));
    }
    let text = body.text.unwrap_or_default();
    let image = body.image_id.as_deref().and_then(|id| Uuid::parse_str(id).ok());
    text_ok(&text, found.post_max, image.is_some())?;
    let trip = trip_of(body.trip.as_deref())?;
    let idem = idem_header(&headers)?;
    if let Some(hit) = idem_hit(&s, &poster.hash, "reply", idem.as_deref()).await? {
        return Ok(private_json(StatusCode::CREATED, hit, poster.set_cookie));
    }
    banned(&s, poster.account, &poster.hash, &ip).await?;
    auth::limit(&s, &format!("rl:board:reply:who:{}", hex_of(&poster.hash)), 60, 6, "slow down").await?;
    auth::limit(&s, &format!("rl:board:reply:ip:{ip}"), 60, 10, "slow down").await?;
    auth::limit(&s, &format!("rl:board:reply:thread:{ip}:{}", found.id), 60, 4, "slow down").await?;
    let net = crate::guests::net_hash(&s.db, &ip).await?;
    let mut tx = s.db.begin().await?;
    sqlx::query("SELECT id FROM boards WHERE id = $1 FOR UPDATE").bind(found.board_id).execute(&mut *tx).await?;
    let open: Option<(Option<DateTime<Utc>>, Option<DateTime<Utc>>)> =
        sqlx::query_as("SELECT archived_at, locked_at FROM board_threads WHERE id = $1 FOR UPDATE").bind(found.id).fetch_optional(&mut *tx).await?;
    if open.is_none_or(|(archived, locked)| archived.is_some() || locked.is_some()) {
        return Err(coded(StatusCode::CONFLICT, "comments closed", "comments_closed"));
    }
    let size = match image {
        Some(id) => Some(claim_image(&mut tx, id, &slug, &poster.hash).await?),
        None => None,
    };
    let anon = ensure_anon(&mut tx, found.id, &poster.hash).await?;
    let public_id: i64 = sqlx::query_scalar(
        "INSERT INTO board_posts (thread_id, author_id, poster_hash, anon, is_op, body, trip, image_id, net_hash)
         VALUES ($1, $2, $3, $4, false, $5, $6, $7, $8) RETURNING public_id",
    )
    .bind(found.id)
    .bind(poster.account)
    .bind(&poster.hash)
    .bind(&anon)
    .bind(&text)
    .bind(&trip)
    .bind(image)
    .bind(&net)
    .fetch_one(&mut *tx)
    .await?;
    let bumped: (bool, bool) = sqlx::query_as(
        "UPDATE board_threads SET
            reply_count = reply_count + 1,
            image_count = image_count + CASE WHEN $2::uuid IS NULL THEN 0 ELSE 1 END,
            bump_count = CASE WHEN sunk OR bump_count >= bump_limit THEN bump_count ELSE bump_count + 1 END,
            bumped_at = CASE WHEN sunk OR bump_count >= bump_limit THEN bumped_at ELSE clock_timestamp() END,
            sunk = CASE WHEN NOT auto_archive AND bump_count + 1 >= bump_limit THEN true ELSE sunk END,
            archived_at = CASE WHEN auto_archive AND bump_count + 1 >= bump_limit THEN clock_timestamp() ELSE archived_at END,
            archive_reason = CASE WHEN auto_archive AND bump_count + 1 >= bump_limit THEN 'end' ELSE archive_reason END,
            last_public_id = $3
         WHERE id = $1 AND archived_at IS NULL AND locked_at IS NULL
         RETURNING (archived_at IS NOT NULL), sunk",
    )
    .bind(found.id)
    .bind(image)
    .bind(public_id)
    .fetch_one(&mut *tx)
    .await?;
    tx.commit().await?;
    let post = post_json(public_id, &anon, trip.as_deref(), &text, image, size.map(|s| s.0), size.map(|s| s.1), Utc::now(), false);
    let quote = first_quote(&s, found.id, &text).await?;
    let made = json!({ "post": post, "closed": bumped.0, "sunk": bumped.1 });
    idem_store(&s, &poster.hash, "reply", idem.as_deref(), &made).await;
    publish(&s, "board_feed", &slug, &thread, feed_event(public_id, &slug, &thread, &found.subject, "reply", &text, quote.as_deref(), image, size.unwrap_or((0, 0)), bumped.0, bumped.1)).await;
    publish(&s, "board_post", &slug, &thread, json!({ "board": slug, "slug": thread, "post": post, "closed": bumped.0, "sunk": bumped.1 })).await;
    if bumped.0 || bumped.1 {
        publish(&s, "board_thread_state", &slug, &thread, json!({ "board": slug, "slug": thread, "archived": bumped.0, "closed": bumped.0, "sunk": bumped.1, "sticky": found.sticky })).await;
    }
    Ok(private_json(StatusCode::CREATED, made, poster.set_cookie))
}

fn feed_event(id: i64, board: &str, slug: &str, subject: &str, kind: &str, text: &str, quote: Option<&str>, image: Option<Uuid>, size: (i32, i32), closed: bool, sunk: bool) -> Value {
    let text: String = text.chars().take(280).collect();
    json!({
        "postId": id, "board": board, "slug": slug, "subject": subject, "kind": kind, "text": text,
        "quote": quote.map(|q| q.chars().take(80).collect::<String>()),
        "image": image.map(|id| json!({ "id": id, "src": format!("/api/chat-images/{id}"), "w": size.0, "h": size.1 })),
        "at": Utc::now().timestamp_millis(), "closed": closed, "sunk": sunk,
    })
}

async fn claim_image(tx: &mut Transaction<'_, Postgres>, id: Uuid, room: &str, hash: &[u8]) -> Result<(i32, i32), ApiError> {
    let row: Option<(Option<String>, Option<String>, Option<Vec<u8>>, Option<DateTime<Utc>>, Option<i32>, Option<i32>)> = sqlx::query_as(
        "SELECT posted_kind, intended_kind, claim_poster_hash, claim_expires_at, width, height FROM chat_images WHERE id = $1 FOR UPDATE",
    )
    .bind(id)
    .fetch_optional(&mut **tx)
    .await?;
    let Some((posted, intended, claim, exp, w, h)) = row else { return Err(coded(StatusCode::NOT_FOUND, "no such image", "image_missing")) };
    if claim.as_deref() != Some(hash) {
        return Err(coded(StatusCode::FORBIDDEN, "not your image", "image_not_yours"));
    }
    if intended.as_deref() != Some("board") || posted.is_some() || exp.is_none_or(|t| t <= Utc::now()) {
        return Err(coded(StatusCode::CONFLICT, "image already used", "image_used"));
    }
    let n = sqlx::query(
        "UPDATE chat_images SET posted_kind = 'stream', posted_room = $2, posted_at = now()
         WHERE id = $1 AND posted_kind IS NULL AND intended_kind = 'board' AND claim_poster_hash = $3 AND claim_expires_at > now()",
    )
    .bind(id)
    .bind(room)
    .bind(hash)
    .execute(&mut **tx)
    .await?
    .rows_affected();
    if n != 1 {
        return Err(coded(StatusCode::CONFLICT, "image already used", "image_used"));
    }
    Ok((w.unwrap_or(0), h.unwrap_or(0)))
}

async fn ensure_anon(tx: &mut Transaction<'_, Postgres>, thread: Uuid, hash: &[u8]) -> Result<String, ApiError> {
    let existing: Option<String> = sqlx::query_scalar("SELECT anon FROM board_anons WHERE thread_id = $1 AND poster_hash = $2").bind(thread).bind(hash).fetch_optional(&mut **tx).await?;
    if let Some(anon) = existing {
        return Ok(anon);
    }
    let key = key_env("BOARD_ANON_KEY")?;
    for n in 0..8u8 {
        let anon = anon_hex(&key, thread, hash, n);
        match sqlx::query("INSERT INTO board_anons (thread_id, poster_hash, anon) VALUES ($1, $2, $3)").bind(thread).bind(hash).bind(&anon).execute(&mut **tx).await {
            Ok(_) => return Ok(anon),
            Err(e) if unique_violation(&e) => continue,
            Err(e) => return Err(e.into()),
        }
    }
    Err(coded(StatusCode::CONFLICT, "anon collision", "anon_collision"))
}

async fn prune(tx: &mut Transaction<'_, Postgres>, board: Uuid) -> Result<(), ApiError> {
    let cap: i32 = sqlx::query_scalar("SELECT slot_cap FROM boards WHERE id = $1").bind(board).fetch_one(&mut **tx).await?;
    sqlx::query(
        "UPDATE board_threads SET archived_at = clock_timestamp(), archive_reason = 'cap'
         WHERE board_id = $1 AND archived_at IS NULL AND id IN (
           SELECT id FROM board_threads WHERE board_id = $1 AND archived_at IS NULL
           ORDER BY sticky ASC, bumped_at ASC, id ASC OFFSET $2
         )",
    )
    .bind(board)
    .bind(cap)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

async fn link_parent(tx: &mut Transaction<'_, Postgres>, board: &str, continues: &str, child: Uuid) -> Result<(), ApiError> {
    let (parent_board, parent_slug) = continues.split_once('/').unwrap_or((board, continues));
    let parent: Option<Uuid> = sqlx::query_scalar(
        "SELECT t.id FROM board_threads t JOIN boards b ON b.id = t.board_id WHERE b.slug = $1 AND t.slug = $2 AND b.archived_at IS NULL",
    )
    .bind(parent_board)
    .bind(parent_slug)
    .fetch_optional(&mut **tx)
    .await?;
    let Some(parent) = parent else { return Err(coded(StatusCode::BAD_REQUEST, "no such thread", "invalid_continues")) };
    if parent == child {
        return Err(coded(StatusCode::BAD_REQUEST, "no such thread", "invalid_continues"));
    }
    let kids: i64 = sqlx::query_scalar("SELECT count(*) FROM board_continuations WHERE from_id = $1").bind(parent).fetch_one(&mut **tx).await?;
    if kids >= 10 {
        return Err(coded(StatusCode::CONFLICT, "too many continuations", "continues_full"));
    }
    sqlx::query("INSERT INTO board_continuations (from_id, to_id) VALUES ($1, $2)").bind(parent).bind(child).execute(&mut **tx).await.map_err(|e| {
        if unique_violation(&e) {
            coded(StatusCode::CONFLICT, "already continued", "already_continued")
        } else {
            e.into()
        }
    })?;
    Ok(())
}

async fn board_flag(s: &AppState, id: Uuid, column: &str) -> Result<bool, ApiError> {
    let sql = format!("SELECT {column} FROM boards WHERE id = $1");
    Ok(sqlx::query_scalar(&sql).bind(id).fetch_one(&s.db).await?)
}

fn excerpt_of(text: &str) -> String {
    text.chars().take(140).collect()
}

const SLUG_STEM_MAX: usize = 40;
const SLUG_TRIES: usize = 8;
const BASE36: &[u8] = b"0123456789abcdefghijklmnopqrstuvwxyz";

pub(crate) fn slugify(subject: &str) -> String {
    let mut out = String::new();
    let mut dash = false;
    for ch in subject.chars() {
        let c = ch.to_ascii_lowercase();
        if c.is_ascii_alphanumeric() {
            out.push(c);
            dash = false;
        } else if !dash && !out.is_empty() {
            out.push('-');
            dash = true;
        }
        if out.len() >= SLUG_STEM_MAX {
            break;
        }
    }
    let out = out.trim_matches('-').to_owned();
    if out.is_empty() { "thread".into() } else { out }
}

fn slug_suffix() -> String {
    let mut raw = [0u8; 6];
    OsRng.fill_bytes(&mut raw);
    raw.iter().map(|b| BASE36[(*b as usize) % 36] as char).collect()
}

pub(crate) fn thread_slug(subject: &str) -> String {
    format!("{}-{}", slugify(subject), slug_suffix())
}

async fn insert_thread(tx: &mut Transaction<'_, Postgres>, board: Uuid, subject: &str, author: Option<Uuid>, poster: &[u8], bump_limit: i32, auto_archive: bool, excerpt: &str, image: Uuid) -> Result<(Uuid, String), ApiError> {
    for _ in 0..SLUG_TRIES {
        let thread_slug = thread_slug(subject);
        let inserted: Option<Uuid> = sqlx::query_scalar(
            "INSERT INTO board_threads (board_id, slug, subject, author_id, poster_hash, bump_limit, auto_archive, op_excerpt, thumb_image_id, image_count)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 1)
             ON CONFLICT (board_id, slug) DO NOTHING
             RETURNING id",
        )
        .bind(board)
        .bind(&thread_slug)
        .bind(subject)
        .bind(author)
        .bind(poster)
        .bind(bump_limit)
        .bind(auto_archive)
        .bind(excerpt)
        .bind(image)
        .fetch_optional(&mut **tx)
        .await?;
        if let Some(id) = inserted {
            return Ok((id, thread_slug));
        }
    }
    Err(coded(StatusCode::CONFLICT, "could not open", "slug_collision"))
}

pub(crate) fn quotes_in(body: &str) -> Vec<i64> {
    let mut out = Vec::new();
    let bytes = body.as_bytes();
    let mut i = 0;
    while i + 2 < bytes.len() {
        if bytes[i] == b'>' && bytes[i + 1] == b'>' && bytes[i + 2].is_ascii_digit() {
            let start = i + 2;
            let mut end = start;
            while end < bytes.len() && bytes[end].is_ascii_digit() {
                end += 1;
            }
            if let Ok(n) = body[start..end].parse::<i64>() {
                out.push(n);
            }
            i = end;
        } else {
            i += 1;
        }
    }
    out
}

async fn first_quote(s: &AppState, thread: Uuid, body: &str) -> Result<Option<String>, ApiError> {
    let Some(id) = quotes_in(body).into_iter().next() else { return Ok(None) };
    let row: Option<String> = sqlx::query_scalar("SELECT left(body, 80) FROM board_posts WHERE thread_id = $1 AND public_id = $2").bind(thread).bind(id).fetch_optional(&s.db).await?;
    Ok(row)
}

fn idem_header(headers: &HeaderMap) -> Result<Option<String>, ApiError> {
    let Some(raw) = headers.get("idempotency-key").and_then(|v| v.to_str().ok()) else { return Ok(None) };
    let raw = raw.trim();
    if raw.is_empty() {
        return Ok(None);
    }
    if raw.len() > 80 || !raw.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-') {
        return Err(coded(StatusCode::BAD_REQUEST, "bad idempotency key", "bad_idempotency_key"));
    }
    Ok(Some(raw.to_owned()))
}

async fn idem_hit(s: &AppState, hash: &[u8], kind: &str, key: Option<&str>) -> Result<Option<Value>, ApiError> {
    let Some(key) = key else { return Ok(None) };
    let redis_key = format!("board:idem:{}:{kind}:{key}", hex_of(hash));
    let raw: Option<String> = s.redis.clone().get(&redis_key).await.unwrap_or(None);
    Ok(raw.and_then(|raw| serde_json::from_str(&raw).ok()))
}

async fn idem_store(s: &AppState, hash: &[u8], kind: &str, key: Option<&str>, body: &Value) {
    let Some(key) = key else { return };
    let redis_key = format!("board:idem:{}:{kind}:{key}", hex_of(hash));
    let _: Result<(), _> = s.redis.clone().set_ex(&redis_key, body.to_string(), 60).await;
}

async fn publish(s: &AppState, kind: &str, board: &str, slug: &str, data: Value) {
    crate::presence::publish(
        &mut s.redis.clone(),
        &[("type", kind.into()), ("name", board.into()), ("board", board.into()), ("slug", slug.into()), ("data", data.to_string())],
    )
    .await;
}

async fn upload_image(State(s): State<AppState>, headers: HeaderMap, Me(me): Me, req: Request) -> Result<Response, ApiError> {
    on(&s)?;
    let ip = auth::client_ip(&headers);
    let token = headers.get("x-turnstile-token").and_then(|v| v.to_str().ok()).map(str::to_owned);
    if me.is_none() {
        gate_out(&s, &headers, &ip, token.as_deref()).await?;
    }
    let poster = poster_from(&headers, me.as_ref(), true)?.ok_or_else(|| coded(StatusCode::SERVICE_UNAVAILABLE, "boards keys missing", "boards_unconfigured"))?;
    let body: Result<Bytes, BytesRejection> = Bytes::from_request(req, &s).await;
    let body = match body {
        Ok(body) => body,
        Err(BytesRejection::FailedToBufferBody(FailedToBufferBody::LengthLimitError(_))) => return Err(ApiError::new(StatusCode::PAYLOAD_TOO_LARGE, "image too big")),
        Err(_) => return Err(coded(StatusCode::BAD_REQUEST, "bad body", "bad_body")),
    };
    if pictures::format_of(&body).is_none() {
        return Err(coded(StatusCode::BAD_REQUEST, "not a picture", "not_a_picture"));
    }
    banned(&s, poster.account, &poster.hash, &ip).await?;
    auth::limit(&s, &format!("rl:board:image:who:{}", hex_of(&poster.hash)), 600, 10, "slow down").await?;
    auth::limit(&s, &format!("rl:board:image:ip:{ip}"), 600, 10, "slow down").await?;
    let stored = prepare(body).await?;
    let sha = media::sha256_hex(&stored.bytes);
    if moderate::known_bad(&s.db, &sha).await? {
        return Err(coded(StatusCode::UNPROCESSABLE_ENTITY, "image was refused", "image_refused"));
    }
    let passed = moderate::check(&s, moderate::Upload { kind: UploadKind::BoardImage, who: poster.account, ip: Some(&ip), mime: pictures::WEBP, key: None, sha: Some(&sha) }, &stored.bytes).await?;
    if passed.nsfw || passed.graphic || (moderate::enabled() && !passed.checked) {
        return Err(coded(StatusCode::UNPROCESSABLE_ENTITY, "image was refused", "image_refused"));
    }
    let mut raw = [0u8; 16];
    OsRng.fill_bytes(&mut raw);
    raw[6] = (raw[6] & 0x0f) | 0x40;
    raw[8] = (raw[8] & 0x3f) | 0x80;
    let id = Uuid::from_bytes(raw);
    let key = chat_images::key_of(id, pictures::WEBP);
    s3::put(&s.s3, &key, &stored.bytes, pictures::WEBP).await.map_err(|_| ApiError::new(StatusCode::BAD_GATEWAY, "could not save the picture"))?;
    let size = pictures::dimensions(&stored.bytes);
    let net = crate::guests::net_hash(&s.db, &ip).await?;
    let saved = sqlx::query(
        "INSERT INTO chat_images (id, mime, created_by, sha256, nsfw, graphic, moderated, width, height, intended_kind, claim_poster_hash, claim_net_hash, claim_expires_at)
         VALUES ($1, $2, $3, $4, false, false, $5, $6, $7, 'board', $8, $9, now() + make_interval(mins => $10))",
    )
    .bind(id)
    .bind(pictures::WEBP)
    .bind(poster.account)
    .bind(&sha)
    .bind(passed.checked)
    .bind(size.map(|(w, _)| w as i32))
    .bind(size.map(|(_, h)| h as i32))
    .bind(&poster.hash)
    .bind(&net)
    .bind(CLAIM_MINUTES)
    .execute(&s.db)
    .await;
    if let Err(e) = saved {
        let _ = s3::delete(&s.s3, &key).await;
        return Err(e.into());
    }
    moderate::set_key(&s.db, passed.row, &key).await;
    let (w, h) = size.unwrap_or((0, 0));
    Ok(private_json(StatusCode::CREATED, json!({ "id": id, "w": w, "h": h }), poster.set_cookie))
}

async fn feed(State(s): State<AppState>, Query(q): Query<ListQuery>) -> Result<Response, ApiError> {
    on(&s)?;
    let limit = clamp(q.limit, FEED_DEFAULT, 50);
    let rows: Vec<(i64, String, String, String, String, bool, Option<Uuid>, Option<i32>, Option<i32>, DateTime<Utc>, bool, bool, Uuid, String)> = sqlx::query_as(
        "SELECT p.public_id, b.slug, t.slug, t.subject, p.body, p.is_op, p.image_id, i.width, i.height, p.created_at,
                (t.archived_at IS NOT NULL OR t.locked_at IS NOT NULL), t.sunk, p.thread_id, p.anon
         FROM board_posts p
         JOIN board_threads t ON t.id = p.thread_id
         JOIN boards b ON b.id = t.board_id
         LEFT JOIN chat_images i ON i.id = p.image_id
         WHERE b.archived_at IS NULL AND t.archived_at IS NULL
           AND ($1::bigint IS NULL OR p.public_id < $1)
           AND ($2::text IS NULL OR b.slug = $2)
         ORDER BY p.public_id DESC
         LIMIT $3",
    )
    .bind(q.before)
    .bind(q.board.as_deref())
    .bind(limit)
    .fetch_all(&s.db)
    .await?;
    let mut posts = Vec::new();
    for row in &rows {
        let quote = first_quote(&s, row.12, &row.4).await?;
        let text: String = row.4.chars().take(280).collect();
        posts.push(json!({
            "postId": row.0, "board": row.1, "slug": row.2, "subject": row.3, "anon": row.13,
            "kind": if row.5 { "thread" } else { "reply" }, "text": text, "quote": quote,
            "image": row.6.map(|id| json!({ "id": id, "src": format!("/api/chat-images/{id}"), "w": row.7.unwrap_or(0), "h": row.8.unwrap_or(0) })),
            "at": ms(row.9), "closed": row.10, "sunk": row.11,
        }));
    }
    let next = posts.last().and_then(|p| p.get("postId")).cloned();
    let next = if (rows.len() as i64) == limit { next.unwrap_or(Value::Null) } else { Value::Null };
    Ok(cached(json!({ "posts": posts, "next": next }), 2))
}

async fn news(State(s): State<AppState>) -> Result<Response, ApiError> {
    on(&s)?;
    let rows: Vec<(Uuid, String, String, String, Option<String>, DateTime<Utc>)> =
        sqlx::query_as("SELECT id, slug, title, body, href, published_at FROM site_news WHERE published_at IS NOT NULL ORDER BY published_at DESC LIMIT 20").fetch_all(&s.db).await?;
    let posts: Vec<Value> = rows.into_iter().map(|row| json!({ "id": row.0, "slug": row.1, "title": row.2, "body": row.3, "href": row.4, "publishedAt": ms(row.5) })).collect();
    Ok(cached(json!({ "posts": posts }), 60))
}

fn blog_slot() -> &'static Mutex<Option<BlogCache>> {
    static SLOT: OnceLock<Mutex<Option<BlogCache>>> = OnceLock::new();
    SLOT.get_or_init(|| Mutex::new(None))
}

fn blog_flight() -> &'static tokio::sync::Mutex<()> {
    static FLIGHT: OnceLock<tokio::sync::Mutex<()>> = OnceLock::new();
    FLIGHT.get_or_init(|| tokio::sync::Mutex::new(()))
}

async fn blog(State(s): State<AppState>) -> Result<Response, ApiError> {
    on(&s)?;
    Ok(cached(json!({ "posts": blog_posts(&s.http).await }), 60))
}

async fn blog_posts(http: &reqwest::Client) -> Value {
    if let Some(hit) = blog_fresh() {
        return hit;
    }
    let _flight = blog_flight().lock().await;
    if let Some(hit) = blog_fresh() {
        return hit;
    }
    match fetch_blog(http).await {
        Some(posts) => {
            if let Ok(mut guard) = blog_slot().lock() {
                *guard = Some(BlogCache { at: Instant::now(), posts: posts.clone() });
            }
            posts
        }
        None => blog_stale().unwrap_or_else(|| json!([])),
    }
}

fn blog_fresh() -> Option<Value> {
    let guard = blog_slot().lock().ok()?;
    let hit = guard.as_ref()?;
    (hit.at.elapsed() < BLOG_FRESH).then(|| hit.posts.clone())
}

fn blog_stale() -> Option<Value> {
    let guard = blog_slot().lock().ok()?;
    let hit = guard.as_ref()?;
    (hit.at.elapsed() < BLOG_STALE).then(|| hit.posts.clone())
}

async fn fetch_blog(http: &reqwest::Client) -> Option<Value> {
    let base = std::env::var("BLOG_PUBLIC_URL").ok().map(|v| v.trim().trim_end_matches('/').to_owned()).filter(|v| v.starts_with("https://")).unwrap_or_else(|| BLOG_FALLBACK.into());
    let res = http.get(format!("{base}/api/posts")).timeout(Duration::from_secs(3)).send().await.ok()?;
    if !res.status().is_success() {
        return None;
    }
    let body = res.json::<Value>().await.ok()?;
    Some(slim_blog(&body, &base))
}

fn slim_blog(body: &Value, base: &str) -> Value {
    let Some(rows) = body.as_array() else { return json!([]) };
    let posts: Vec<Value> = rows.iter().take(8).filter_map(|row| {
        let slug = row.get("slug")?.as_str()?;
        let title = row.get("title")?.as_str()?.to_owned();
        let description = row.get("description").and_then(|v| v.as_str()).unwrap_or("");
        let excerpt = if description.is_empty() { plain(row.get("body_html").and_then(|v| v.as_str()).unwrap_or("")) } else { description.to_owned() };
        let excerpt: String = excerpt.chars().take(180).collect();
        let published = row.get("published_at").and_then(epoch_of);
        Some(json!({ "slug": slug, "title": title, "excerpt": excerpt, "url": format!("{base}/{slug}"), "publishedAt": published }))
    }).collect();
    Value::Array(posts)
}

fn plain(html: &str) -> String {
    let mut out = String::new();
    let mut tag = false;
    for c in html.chars() {
        match c {
            '<' => tag = true,
            '>' => tag = false,
            _ if !tag => out.push(c),
            _ => {}
        }
    }
    out.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn epoch_of(v: &Value) -> Option<i64> {
    v.as_i64().or_else(|| v.as_str().and_then(|s| DateTime::parse_from_rfc3339(s).ok()).map(|t| t.timestamp_millis()))
}

async fn require_account(me: Option<Account>) -> Result<Account, ApiError> {
    me.ok_or_else(|| ApiError::new(StatusCode::UNAUTHORIZED, "log in"))
}

async fn watches(State(s): State<AppState>, Me(me): Me) -> Result<Response, ApiError> {
    on(&s)?;
    let me = require_account(me).await?;
    let rows: Vec<(String, String, String, i64, i64, i64, DateTime<Utc>, bool, bool, bool, Option<Uuid>)> = sqlx::query_as(
        "SELECT b.slug, t.slug, t.subject,
                (SELECT count(*) FROM board_posts p WHERE p.thread_id = t.id AND p.public_id > w.seen_public_id),
                t.last_public_id, w.seen_public_id, t.bumped_at, t.archived_at IS NOT NULL, t.locked_at IS NOT NULL, t.sunk, t.thumb_image_id
         FROM board_watches w
         JOIN board_threads t ON t.id = w.thread_id
         JOIN boards b ON b.id = t.board_id
         WHERE w.user_id = $1
         ORDER BY t.bumped_at DESC
         LIMIT 100",
    )
    .bind(me.id)
    .fetch_all(&s.db)
    .await?;
    let watches: Vec<Value> = rows.into_iter().map(|row| json!({
        "board": row.0, "slug": row.1, "subject": row.2, "unread": row.3, "lastPostId": row.4, "seenPostId": row.5,
        "bumpedAt": ms(row.6), "archived": row.7, "closed": row.7 || row.8, "sunk": row.9,
        "thumb": row.10.map(|id| format!("/api/chat-images/{id}")),
    })).collect();
    Ok(private_json(StatusCode::OK, json!({ "watches": watches }), None))
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct SeenBody {
    seen_post_id: Option<i64>,
    post_id: Option<i64>,
}

async fn watch_put(State(s): State<AppState>, Path((board, slug)): Path<(String, String)>, Me(me): Me, body: Option<Json<SeenBody>>) -> Result<Response, ApiError> {
    on(&s)?;
    let me = require_account(me).await?;
    let found = find_thread(&s, &board, &slug).await?;
    let count: i64 = sqlx::query_scalar("SELECT count(*) FROM board_watches WHERE user_id = $1").bind(me.id).fetch_one(&s.db).await?;
    let exists: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM board_watches WHERE user_id = $1 AND thread_id = $2)").bind(me.id).bind(found.id).fetch_one(&s.db).await?;
    if count >= WATCH_CAP && !exists {
        return Err(coded(StatusCode::CONFLICT, "too many watched threads", "watch_limit"));
    }
    let seen = body.and_then(|b| b.seen_post_id.or(b.post_id));
    sqlx::query(
        "INSERT INTO board_watches (user_id, thread_id, seen_public_id)
         VALUES ($1, $2, COALESCE($3, (SELECT COALESCE(MAX(public_id), 0) FROM board_posts WHERE thread_id = $2)))
         ON CONFLICT (user_id, thread_id) DO UPDATE SET seen_public_id = GREATEST(board_watches.seen_public_id, EXCLUDED.seen_public_id)",
    )
    .bind(me.id)
    .bind(found.id)
    .bind(seen)
    .execute(&s.db)
    .await?;
    Ok(private_json(StatusCode::NO_CONTENT, Value::Null, None))
}

async fn watch_delete(State(s): State<AppState>, Path((board, slug)): Path<(String, String)>, Me(me): Me) -> Result<Response, ApiError> {
    on(&s)?;
    let me = require_account(me).await?;
    let found = find_thread(&s, &board, &slug).await?;
    sqlx::query("DELETE FROM board_watches WHERE user_id = $1 AND thread_id = $2").bind(me.id).bind(found.id).execute(&s.db).await?;
    Ok(private_json(StatusCode::NO_CONTENT, Value::Null, None))
}

async fn watch_seen(State(s): State<AppState>, Path((board, slug)): Path<(String, String)>, Me(me): Me, Json(body): Json<SeenBody>) -> Result<Response, ApiError> {
    on(&s)?;
    let me = require_account(me).await?;
    let found = find_thread(&s, &board, &slug).await?;
    let seen = body.post_id.or(body.seen_post_id).unwrap_or(0);
    sqlx::query("UPDATE board_watches SET seen_public_id = GREATEST(seen_public_id, $3) WHERE user_id = $1 AND thread_id = $2").bind(me.id).bind(found.id).bind(seen).execute(&s.db).await?;
    Ok(private_json(StatusCode::NO_CONTENT, Value::Null, None))
}

async fn filters_get(State(s): State<AppState>, Me(me): Me) -> Result<Response, ApiError> {
    on(&s)?;
    let me = require_account(me).await?;
    Ok(private_json(StatusCode::OK, filters_of(&s, me.id).await?, None))
}

async fn filters_of(s: &AppState, user: Uuid) -> Result<Value, ApiError> {
    let boards: Vec<String> = sqlx::query_scalar("SELECT b.slug FROM board_filter_boards f JOIN boards b ON b.id = f.board_id WHERE f.user_id = $1 ORDER BY b.slug").bind(user).fetch_all(&s.db).await?;
    let words: Vec<String> = sqlx::query_scalar("SELECT word FROM board_filter_words WHERE user_id = $1 ORDER BY word").bind(user).fetch_all(&s.db).await?;
    let threads: Vec<(String, String)> = sqlx::query_as(
        "SELECT b.slug, t.slug FROM board_filter_hides h JOIN board_threads t ON t.id = h.thread_id JOIN boards b ON b.id = t.board_id WHERE h.user_id = $1 ORDER BY b.slug, t.slug",
    )
    .bind(user)
    .fetch_all(&s.db)
    .await?;
    Ok(json!({
        "hiddenBoards": boards,
        "words": words,
        "hiddenThreads": threads.into_iter().map(|(board, slug)| json!({ "board": board, "slug": slug })).collect::<Vec<_>>(),
    }))
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct FiltersBody {
    hidden_boards: Vec<String>,
    words: Vec<String>,
    hidden_threads: Vec<ThreadRef>,
}

#[derive(Deserialize)]
struct ThreadRef {
    board: String,
    slug: String,
}

async fn filters_put(State(s): State<AppState>, Me(me): Me, Json(body): Json<FiltersBody>) -> Result<Response, ApiError> {
    on(&s)?;
    let me = require_account(me).await?;
    if body.hidden_boards.len() > 50 || body.words.len() > 50 || body.hidden_threads.len() > 200 {
        return Err(coded(StatusCode::BAD_REQUEST, "too many filters", "too_many_filters"));
    }
    let mut tx = s.db.begin().await?;
    sqlx::query("DELETE FROM board_filter_boards WHERE user_id = $1").bind(me.id).execute(&mut *tx).await?;
    sqlx::query("DELETE FROM board_filter_words WHERE user_id = $1").bind(me.id).execute(&mut *tx).await?;
    sqlx::query("DELETE FROM board_filter_hides WHERE user_id = $1").bind(me.id).execute(&mut *tx).await?;
    for slug in body.hidden_boards {
        let id: Option<Uuid> = sqlx::query_scalar("SELECT id FROM boards WHERE slug = $1").bind(&slug).fetch_optional(&mut *tx).await?;
        if let Some(id) = id {
            sqlx::query("INSERT INTO board_filter_boards (user_id, board_id) VALUES ($1, $2) ON CONFLICT DO NOTHING").bind(me.id).bind(id).execute(&mut *tx).await?;
        }
    }
    for word in body.words {
        if let Some(word) = clean_word(&word) {
            sqlx::query("INSERT INTO board_filter_words (user_id, word) VALUES ($1, $2) ON CONFLICT DO NOTHING").bind(me.id).bind(word).execute(&mut *tx).await?;
        }
    }
    for thread in body.hidden_threads {
        if let Ok(found) = find_thread(&s, &thread.board, &thread.slug).await {
            sqlx::query("INSERT INTO board_filter_hides (user_id, thread_id) VALUES ($1, $2) ON CONFLICT DO NOTHING").bind(me.id).bind(found.id).execute(&mut *tx).await?;
        }
    }
    tx.commit().await?;
    Ok(private_json(StatusCode::OK, filters_of(&s, me.id).await?, None))
}

fn clean_word(word: &str) -> Option<String> {
    let word = word.trim().to_lowercase();
    (word.chars().count() >= 1 && word.chars().count() <= 32 && word.chars().all(|c| c.is_ascii_alphanumeric())).then_some(word)
}

async fn filter_board_put(State(s): State<AppState>, Path(slug): Path<String>, Me(me): Me) -> Result<Response, ApiError> {
    on(&s)?;
    let me = require_account(me).await?;
    let id: Option<Uuid> = sqlx::query_scalar("SELECT id FROM boards WHERE slug = $1").bind(&slug).fetch_optional(&s.db).await?;
    let Some(id) = id else { return Err(coded(StatusCode::NOT_FOUND, "no such board", "not_found")) };
    let count: i64 = sqlx::query_scalar("SELECT count(*) FROM board_filter_boards WHERE user_id = $1").bind(me.id).fetch_one(&s.db).await?;
    if count >= 50 {
        return Err(coded(StatusCode::CONFLICT, "too many filters", "too_many_filters"));
    }
    sqlx::query("INSERT INTO board_filter_boards (user_id, board_id) VALUES ($1, $2) ON CONFLICT DO NOTHING").bind(me.id).bind(id).execute(&s.db).await?;
    Ok(private_json(StatusCode::NO_CONTENT, Value::Null, None))
}

async fn filter_board_delete(State(s): State<AppState>, Path(slug): Path<String>, Me(me): Me) -> Result<Response, ApiError> {
    on(&s)?;
    let me = require_account(me).await?;
    sqlx::query("DELETE FROM board_filter_boards WHERE user_id = $1 AND board_id = (SELECT id FROM boards WHERE slug = $2)").bind(me.id).bind(slug).execute(&s.db).await?;
    Ok(private_json(StatusCode::NO_CONTENT, Value::Null, None))
}

#[derive(Deserialize)]
struct WordBody {
    word: String,
}

async fn filter_word_post(State(s): State<AppState>, Me(me): Me, Json(body): Json<WordBody>) -> Result<Response, ApiError> {
    on(&s)?;
    let me = require_account(me).await?;
    let Some(word) = clean_word(&body.word) else { return Err(coded(StatusCode::BAD_REQUEST, "bad word", "bad_word")) };
    let count: i64 = sqlx::query_scalar("SELECT count(*) FROM board_filter_words WHERE user_id = $1").bind(me.id).fetch_one(&s.db).await?;
    if count >= 50 {
        return Err(coded(StatusCode::CONFLICT, "too many filters", "too_many_filters"));
    }
    sqlx::query("INSERT INTO board_filter_words (user_id, word) VALUES ($1, $2) ON CONFLICT DO NOTHING").bind(me.id).bind(word).execute(&s.db).await?;
    Ok(private_json(StatusCode::NO_CONTENT, Value::Null, None))
}

async fn filter_word_delete(State(s): State<AppState>, Path(word): Path<String>, Me(me): Me) -> Result<Response, ApiError> {
    on(&s)?;
    let me = require_account(me).await?;
    sqlx::query("DELETE FROM board_filter_words WHERE user_id = $1 AND word = $2").bind(me.id).bind(word.to_lowercase()).execute(&s.db).await?;
    Ok(private_json(StatusCode::NO_CONTENT, Value::Null, None))
}

async fn filter_thread_put(State(s): State<AppState>, Path((board, slug)): Path<(String, String)>, Me(me): Me) -> Result<Response, ApiError> {
    on(&s)?;
    let me = require_account(me).await?;
    let found = find_thread(&s, &board, &slug).await?;
    let count: i64 = sqlx::query_scalar("SELECT count(*) FROM board_filter_hides WHERE user_id = $1").bind(me.id).fetch_one(&s.db).await?;
    if count >= 200 {
        return Err(coded(StatusCode::CONFLICT, "too many filters", "too_many_filters"));
    }
    sqlx::query("INSERT INTO board_filter_hides (user_id, thread_id) VALUES ($1, $2) ON CONFLICT DO NOTHING").bind(me.id).bind(found.id).execute(&s.db).await?;
    Ok(private_json(StatusCode::NO_CONTENT, Value::Null, None))
}

async fn filter_thread_delete(State(s): State<AppState>, Path((board, slug)): Path<(String, String)>, Me(me): Me) -> Result<Response, ApiError> {
    on(&s)?;
    let me = require_account(me).await?;
    let found = find_thread(&s, &board, &slug).await?;
    sqlx::query("DELETE FROM board_filter_hides WHERE user_id = $1 AND thread_id = $2").bind(me.id).bind(found.id).execute(&s.db).await?;
    Ok(private_json(StatusCode::NO_CONTENT, Value::Null, None))
}

async fn profile(State(s): State<AppState>, Path(name): Path<String>) -> Result<Response, ApiError> {
    on(&s)?;
    let live: Option<(Uuid, String)> = sqlx::query_as("SELECT id, name FROM streamers WHERE lower(name) = lower($1)").bind(&name).fetch_optional(&s.db).await?;
    if let Some((id, name)) = live {
        let diary = diary_rows(&s, id, None, 10).await?;
        return Ok(cached(json!({ "name": name, "ghost": false, "redirect": Value::Null, "diary": diary }), 30));
    }
    if let Some(to) = auth::renamed_to(&s.db, &name).await? {
        return Ok(cached(json!({ "name": name, "ghost": false, "redirect": to, "diary": [] }), 30));
    }
    Err(coded(StatusCode::NOT_FOUND, "no such profile", "not_found"))
}

async fn diary_page(State(s): State<AppState>, Path(name): Path<String>, Query(q): Query<ListQuery>) -> Result<Response, ApiError> {
    on(&s)?;
    let id: Option<Uuid> = sqlx::query_scalar("SELECT id FROM streamers WHERE lower(name) = lower($1)").bind(&name).fetch_optional(&s.db).await?;
    let Some(id) = id else { return Err(coded(StatusCode::NOT_FOUND, "no such profile", "not_found")) };
    let rows = diary_rows(&s, id, None, clamp(q.limit, 30, 50)).await?;
    Ok(cached(json!({ "diary": rows }), 30))
}

async fn diary_rows(s: &AppState, user: Uuid, _before: Option<Uuid>, limit: i64) -> Result<Vec<Value>, ApiError> {
    let rows: Vec<(Uuid, String, DateTime<Utc>)> =
        sqlx::query_as("SELECT id, body, created_at FROM diary_entries WHERE user_id = $1 ORDER BY created_at DESC LIMIT $2").bind(user).bind(limit).fetch_all(&s.db).await?;
    Ok(rows.into_iter().map(|row| json!({ "id": row.0, "body": row.1, "at": ms(row.2) })).collect())
}

#[derive(Deserialize)]
struct DiaryBody {
    body: String,
}

async fn diary_write(State(s): State<AppState>, headers: HeaderMap, Me(me): Me, Json(body): Json<DiaryBody>) -> Result<Response, ApiError> {
    on(&s)?;
    let me = require_account(me).await?;
    let ip = auth::client_ip(&headers);
    let key = key_env("BOARD_POSTER_KEY")?;
    let hash = poster_digest(&key, "acct", &me.id.to_string());
    banned(&s, Some(me.id), &hash, &ip).await?;
    let text = body.body.trim();
    if text.is_empty() || text.chars().count() > 2000 {
        return Err(coded(StatusCode::BAD_REQUEST, "bad diary", "bad_diary"));
    }
    let row: (Uuid, DateTime<Utc>) = sqlx::query_as("INSERT INTO diary_entries (user_id, body) VALUES ($1, $2) RETURNING id, created_at").bind(me.id).bind(text).fetch_one(&s.db).await?;
    Ok(private_json(StatusCode::CREATED, json!({ "id": row.0, "body": text, "at": ms(row.1) }), None))
}

async fn diary_delete(State(s): State<AppState>, Path(id): Path<Uuid>, Me(me): Me) -> Result<Response, ApiError> {
    on(&s)?;
    let me = require_account(me).await?;
    let n = sqlx::query("DELETE FROM diary_entries WHERE id = $1 AND user_id = $2").bind(id).bind(me.id).execute(&s.db).await?.rows_affected();
    if n == 0 {
        return Err(coded(StatusCode::NOT_FOUND, "no such entry", "not_found"));
    }
    Ok(private_json(StatusCode::NO_CONTENT, Value::Null, None))
}

async fn actor(s: &AppState, headers: &HeaderMap) -> Result<String, ApiError> {
    on(s)?;
    if !crate::debug::is_admin(s, headers).await? {
        return Err(coded(StatusCode::FORBIDDEN, "not an admin", "not_admin"));
    }
    let me = auth::whoami(&s.db, headers).await?;
    let name = me.map(|m| m.name).unwrap_or_else(|| "ops".into());
    auth::limit(s, &format!("rl:board-admin:{name}"), 600, 120, "slow down").await?;
    Ok(name)
}

fn audit(action: &str, actor: &str, detail: &str) {
    log::info!("audit board action={action} actor={actor} {detail}");
}

async fn inspect_post(State(s): State<AppState>, headers: HeaderMap, Path((slug, thread, post_id)): Path<(String, String, i64)>) -> Result<Response, ApiError> {
    let actor = actor(&s, &headers).await?;
    let row: Option<(i64, Uuid, String, Option<Uuid>, Option<String>, Vec<u8>, Option<String>, Option<Uuid>, String, DateTime<Utc>)> = sqlx::query_as(
        "SELECT p.public_id, p.thread_id, p.anon, p.author_id, s.name, p.poster_hash, p.net_hash, p.image_id, p.body, p.created_at
         FROM board_posts p
         JOIN board_threads t ON t.id = p.thread_id
         JOIN boards b ON b.id = t.board_id
         LEFT JOIN streamers s ON s.id = p.author_id
         WHERE b.slug = $1 AND t.slug = $2 AND p.public_id = $3",
    )
    .bind(&slug)
    .bind(&thread)
    .bind(post_id)
    .fetch_optional(&s.db)
    .await?;
    let Some(row) = row else { return Err(coded(StatusCode::NOT_FOUND, "no such post", "not_found")) };
    audit("post.inspect", &actor, &format!("post={post_id}"));
    Ok(private_json(
        StatusCode::OK,
        json!({
            "postId": row.0, "threadId": row.1, "anon": row.2,
            "author": row.3.map(|id| json!({ "id": id, "name": row.4 })),
            "posterHashPrefix": hex_of(&row.5).chars().take(8).collect::<String>(),
            "netHashPrefix": row.6.map(|n| n.chars().take(8).collect::<String>()),
            "imageId": row.7, "text": row.8, "createdAt": ms(row.9),
        }),
        None,
    ))
}

async fn delete_post(State(s): State<AppState>, headers: HeaderMap, Path((slug, thread, post_id)): Path<(String, String, i64)>) -> Result<Response, ApiError> {
    let actor = actor(&s, &headers).await?;
    let found = find_thread(&s, &slug, &thread).await?;
    let row: Option<(bool, Option<Uuid>, String)> = sqlx::query_as(
        "SELECT p.is_op, p.image_id, COALESCE(i.mime, 'image/webp') FROM board_posts p LEFT JOIN chat_images i ON i.id = p.image_id WHERE p.thread_id = $1 AND p.public_id = $2",
    )
    .bind(found.id)
    .bind(post_id)
    .fetch_optional(&s.db)
    .await?;
    let Some((is_op, image, mime)) = row else { return Err(coded(StatusCode::NOT_FOUND, "no such post", "not_found")) };
    if is_op {
        return Err(coded(StatusCode::CONFLICT, "delete the thread", "cannot_delete_op"));
    }
    let mut tx = s.db.begin().await?;
    sqlx::query("INSERT INTO board_post_removals (public_id, thread_id, image_id, actor) VALUES ($1, $2, $3, $4)").bind(post_id).bind(found.id).bind(image).bind(&actor).execute(&mut *tx).await?;
    sqlx::query("UPDATE board_threads SET reply_count = GREATEST(reply_count - 1, 0), image_count = GREATEST(image_count - CASE WHEN $2::uuid IS NULL THEN 0 ELSE 1 END, 0) WHERE id = $1")
        .bind(found.id)
        .bind(image)
        .execute(&mut *tx)
        .await?;
    sqlx::query("DELETE FROM board_posts WHERE public_id = $1").bind(post_id).execute(&mut *tx).await?;
    if let Some(image) = image {
        sqlx::query("DELETE FROM chat_images WHERE id = $1").bind(image).execute(&mut *tx).await?;
    }
    tx.commit().await?;
    if let Some(image) = image {
        let _ = s3::delete(&s.s3, &chat_images::key_of(image, &mime)).await;
        media::purge(Kind::Image, image);
    }
    audit("post.delete", &actor, &format!("post={post_id}"));
    publish(&s, "board_post_removed", &slug, &thread, json!({ "board": slug, "slug": thread, "postId": post_id })).await;
    Ok(private_json(StatusCode::NO_CONTENT, Value::Null, None))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct BanBody {
    post_id: Option<i64>,
    user: Option<String>,
    scope: Option<Vec<String>>,
    reason: Option<String>,
    expires_at: Option<i64>,
}

async fn admin_ban(State(s): State<AppState>, headers: HeaderMap, Json(body): Json<BanBody>) -> Result<Response, ApiError> {
    let actor = actor(&s, &headers).await?;
    let reason = body.reason.unwrap_or_default();
    let expires = body.expires_at.and_then(DateTime::from_timestamp_millis);
    if let Some(name) = body.user.as_deref() {
        let id: Option<Uuid> = sqlx::query_scalar("SELECT id FROM streamers WHERE lower(name) = lower($1)").bind(name).fetch_optional(&s.db).await?;
        let Some(id) = id else { return Err(coded(StatusCode::NOT_FOUND, "no such account", "not_found")) };
        let ban: Uuid = sqlx::query_scalar("INSERT INTO board_bans (user_id, reason, expires_at, actor) VALUES ($1, $2, $3, $4) RETURNING id").bind(id).bind(&reason).bind(expires).bind(&actor).fetch_one(&s.db).await?;
        audit("ban.account", &actor, &format!("id={ban}"));
        return Ok(private_json(StatusCode::CREATED, json!({ "id": ban }), None));
    }
    let Some(post_id) = body.post_id else { return Err(coded(StatusCode::BAD_REQUEST, "name the post", "bad_ban")) };
    let row: Option<(Option<Uuid>, Vec<u8>, Option<String>)> = sqlx::query_as("SELECT author_id, poster_hash, net_hash FROM board_posts WHERE public_id = $1").bind(post_id).fetch_optional(&s.db).await?;
    let Some((author, hash, net)) = row else { return Err(coded(StatusCode::NOT_FOUND, "no such post", "not_found")) };
    let scope = body.scope.unwrap_or_else(|| vec!["poster".into()]);
    let mut id = None;
    if scope.iter().any(|s| s == "account") {
        if let Some(author) = author {
            id = Some(sqlx::query_scalar::<_, Uuid>("INSERT INTO board_bans (user_id, reason, expires_at, actor) VALUES ($1, $2, $3, $4) RETURNING id").bind(author).bind(&reason).bind(expires).bind(&actor).fetch_one(&s.db).await?);
        }
    }
    if scope.iter().any(|s| s == "poster") {
        id = Some(sqlx::query_scalar::<_, Uuid>("INSERT INTO board_bans (poster_hash, reason, expires_at, actor) VALUES ($1, $2, $3, $4) RETURNING id").bind(&hash).bind(&reason).bind(expires).bind(&actor).fetch_one(&s.db).await?);
    }
    if scope.iter().any(|s| s == "net") {
        if let Some(net) = net {
            id = Some(sqlx::query_scalar::<_, Uuid>("INSERT INTO board_bans (net_hash, reason, expires_at, actor) VALUES ($1, $2, $3, $4) RETURNING id").bind(net).bind(&reason).bind(expires).bind(&actor).fetch_one(&s.db).await?);
        }
    }
    let Some(id) = id else { return Err(coded(StatusCode::BAD_REQUEST, "nothing to ban", "bad_ban")) };
    audit("ban.post", &actor, &format!("post={post_id} id={id}"));
    Ok(private_json(StatusCode::CREATED, json!({ "id": id }), None))
}

async fn admin_bans(State(s): State<AppState>, headers: HeaderMap, Query(_q): Query<ListQuery>) -> Result<Response, ApiError> {
    let _actor = actor(&s, &headers).await?;
    let rows: Vec<(Uuid, Option<String>, Option<String>, String, Option<DateTime<Utc>>, DateTime<Utc>)> = sqlx::query_as(
        "SELECT b.id, s.name, encode(b.poster_hash, 'hex'), COALESCE(b.net_hash, ''), b.expires_at, b.created_at
         FROM board_bans b LEFT JOIN streamers s ON s.id = b.user_id
         WHERE b.lifted_at IS NULL
         ORDER BY b.created_at DESC LIMIT 50",
    )
    .fetch_all(&s.db)
    .await?;
    let bans: Vec<Value> = rows.into_iter().map(|row| json!({
        "id": row.0, "user": row.1, "posterHashPrefix": row.2.unwrap_or_default().chars().take(8).collect::<String>(),
        "netHashPrefix": if row.3.is_empty() { Value::Null } else { json!(row.3.chars().take(8).collect::<String>()) },
        "expiresAt": row.4.map(ms), "createdAt": ms(row.5),
    })).collect();
    Ok(private_json(StatusCode::OK, json!({ "bans": bans }), None))
}

async fn admin_unban(State(s): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>) -> Result<Response, ApiError> {
    let actor = actor(&s, &headers).await?;
    sqlx::query("UPDATE board_bans SET lifted_at = now() WHERE id = $1 AND lifted_at IS NULL").bind(id).execute(&s.db).await?;
    audit("ban.lift", &actor, &format!("id={id}"));
    Ok(private_json(StatusCode::NO_CONTENT, Value::Null, None))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct BoardWrite {
    slug: Option<String>,
    title: Option<String>,
    hue: Option<i16>,
    description: Option<String>,
    belong: Option<String>,
    dont: Option<String>,
    note: Option<String>,
    slots: Option<i32>,
    bump_limit: Option<i32>,
    post_max: Option<i32>,
    strict_sfw: Option<bool>,
    auto_archive: Option<bool>,
    site_mods_only: Option<bool>,
}

fn slug_ok(slug: &str) -> Result<(), ApiError> {
    if RESERVED.contains(&slug) || !slug.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit()) || slug.is_empty() || slug.len() > 32 {
        return Err(coded(StatusCode::BAD_REQUEST, "reserved slug", "reserved_slug"));
    }
    Ok(())
}

async fn admin_boards(State(s): State<AppState>, headers: HeaderMap) -> Result<Response, ApiError> {
    let _actor = actor(&s, &headers).await?;
    let rows: Vec<(String, String, String, String, String, String, i16, i32, i32, i32, bool, bool, bool, i32, i64)> =
        sqlx::query_as(&format!("SELECT {BOARD_COLS} FROM boards b ORDER BY b.position, b.slug")).fetch_all(&s.db).await?;
    Ok(private_json(StatusCode::OK, json!({ "boards": rows.iter().map(board_json).collect::<Vec<_>>() }), None))
}

async fn admin_board_create(State(s): State<AppState>, headers: HeaderMap, Json(body): Json<BoardWrite>) -> Result<Response, ApiError> {
    let actor = actor(&s, &headers).await?;
    let slug = body.slug.unwrap_or_default();
    slug_ok(&slug)?;
    let title = body.title.unwrap_or_default();
    if title.trim().is_empty() {
        return Err(coded(StatusCode::BAD_REQUEST, "bad board", "bad_board"));
    }
    sqlx::query(
        "INSERT INTO boards (slug, name, description, belong, dont, note, hue, slot_cap, bump_limit, post_max, strict_sfw, auto_archive, site_mods_only)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)",
    )
    .bind(&slug)
    .bind(title.trim())
    .bind(body.description.unwrap_or_default())
    .bind(body.belong.unwrap_or_default())
    .bind(body.dont.unwrap_or_default())
    .bind(body.note.unwrap_or_default())
    .bind(body.hue.unwrap_or(210))
    .bind(body.slots.unwrap_or(150))
    .bind(body.bump_limit.unwrap_or(300))
    .bind(body.post_max.unwrap_or(2000))
    .bind(body.strict_sfw.unwrap_or(false))
    .bind(body.auto_archive.unwrap_or(true))
    .bind(body.site_mods_only.unwrap_or(false))
    .execute(&s.db)
    .await
    .map_err(|e| if unique_violation(&e) { coded(StatusCode::CONFLICT, "board exists", "board_exists") } else { e.into() })?;
    audit("board.create", &actor, &format!("slug={slug}"));
    Ok(private_json(StatusCode::CREATED, json!({ "slug": slug }), None))
}

async fn admin_board_patch(State(s): State<AppState>, headers: HeaderMap, Path(slug): Path<String>, Json(body): Json<BoardWrite>) -> Result<Response, ApiError> {
    let actor = actor(&s, &headers).await?;
    let id: Option<Uuid> = sqlx::query_scalar("SELECT id FROM boards WHERE slug = $1").bind(&slug).fetch_optional(&s.db).await?;
    let Some(id) = id else { return Err(coded(StatusCode::NOT_FOUND, "no such board", "not_found")) };
    sqlx::query(
        "UPDATE boards SET
            name = COALESCE($2, name), description = COALESCE($3, description), belong = COALESCE($4, belong), dont = COALESCE($5, dont), note = COALESCE($6, note),
            hue = COALESCE($7, hue), slot_cap = COALESCE($8, slot_cap), bump_limit = COALESCE($9, bump_limit), post_max = COALESCE($10, post_max),
            strict_sfw = COALESCE($11, strict_sfw), auto_archive = COALESCE($12, auto_archive), site_mods_only = COALESCE($13, site_mods_only)
         WHERE id = $1",
    )
    .bind(id)
    .bind(body.title.as_deref())
    .bind(body.description.as_deref())
    .bind(body.belong.as_deref())
    .bind(body.dont.as_deref())
    .bind(body.note.as_deref())
    .bind(body.hue)
    .bind(body.slots)
    .bind(body.bump_limit)
    .bind(body.post_max)
    .bind(body.strict_sfw)
    .bind(body.auto_archive)
    .bind(body.site_mods_only)
    .execute(&s.db)
    .await?;
    if let Some(limit) = body.bump_limit {
        sqlx::query("UPDATE board_threads SET bump_limit = $2, sunk = CASE WHEN sunk_at IS NOT NULL THEN sunk ELSE (NOT auto_archive AND bump_count >= $2) END WHERE board_id = $1 AND archived_at IS NULL")
            .bind(id)
            .bind(limit)
            .execute(&s.db)
            .await?;
    }
    if body.slots.is_some() {
        let mut tx = s.db.begin().await?;
        prune(&mut tx, id).await?;
        tx.commit().await?;
    }
    audit("board.patch", &actor, &format!("slug={slug}"));
    Ok(private_json(StatusCode::NO_CONTENT, Value::Null, None))
}

async fn admin_board_archive(State(s): State<AppState>, headers: HeaderMap, Path(slug): Path<String>) -> Result<Response, ApiError> {
    let actor = actor(&s, &headers).await?;
    sqlx::query("UPDATE boards SET archived_at = COALESCE(archived_at, now()) WHERE slug = $1").bind(&slug).execute(&s.db).await?;
    audit("board.archive", &actor, &format!("slug={slug}"));
    Ok(private_json(StatusCode::NO_CONTENT, Value::Null, None))
}

async fn admin_board_restore(State(s): State<AppState>, headers: HeaderMap, Path(slug): Path<String>) -> Result<Response, ApiError> {
    let actor = actor(&s, &headers).await?;
    sqlx::query("UPDATE boards SET archived_at = NULL WHERE slug = $1").bind(&slug).execute(&s.db).await?;
    audit("board.restore", &actor, &format!("slug={slug}"));
    Ok(private_json(StatusCode::NO_CONTENT, Value::Null, None))
}

async fn set_thread(s: &AppState, headers: &HeaderMap, slug: &str, thread: &str, sql: &str) -> Result<(String, FoundThread), ApiError> {
    let actor = actor(s, headers).await?;
    let found = find_thread(s, slug, thread).await?;
    sqlx::query(sql).bind(found.id).execute(&s.db).await?;
    Ok((actor, found))
}

async fn admin_thread_close(State(s): State<AppState>, headers: HeaderMap, Path((slug, thread)): Path<(String, String)>) -> Result<Response, ApiError> {
    let (actor, found) = set_thread(&s, &headers, &slug, &thread, "UPDATE board_threads SET archived_at = COALESCE(archived_at, clock_timestamp()), archive_reason = COALESCE(archive_reason, 'admin'), locked_at = COALESCE(locked_at, clock_timestamp()) WHERE id = $1").await?;
    audit("thread.close", &actor, &format!("slug={slug}/{thread}"));
    publish(&s, "board_thread_state", &slug, &thread, json!({ "board": slug, "slug": thread, "archived": true, "closed": true, "sunk": found.sunk, "sticky": found.sticky })).await;
    Ok(private_json(StatusCode::NO_CONTENT, Value::Null, None))
}

async fn admin_thread_restore(State(s): State<AppState>, headers: HeaderMap, Path((slug, thread)): Path<(String, String)>) -> Result<Response, ApiError> {
    let (actor, found) = set_thread(&s, &headers, &slug, &thread, "UPDATE board_threads SET archived_at = NULL, archive_reason = NULL, locked_at = NULL WHERE id = $1").await?;
    audit("thread.restore", &actor, &format!("slug={slug}/{thread}"));
    publish(&s, "board_thread_state", &slug, &thread, json!({ "board": slug, "slug": thread, "archived": false, "closed": false, "sunk": found.sunk, "sticky": found.sticky })).await;
    Ok(private_json(StatusCode::NO_CONTENT, Value::Null, None))
}

#[derive(Deserialize)]
struct OnBody {
    on: bool,
}

async fn admin_sticky(State(s): State<AppState>, headers: HeaderMap, Path((slug, thread)): Path<(String, String)>, Json(body): Json<OnBody>) -> Result<Response, ApiError> {
    let actor = actor(&s, &headers).await?;
    let found = find_thread(&s, &slug, &thread).await?;
    sqlx::query("UPDATE board_threads SET sticky = $2 WHERE id = $1").bind(found.id).bind(body.on).execute(&s.db).await?;
    audit("thread.sticky", &actor, &format!("slug={slug}/{thread} on={}", body.on));
    publish(&s, "board_thread_state", &slug, &thread, json!({ "board": slug, "slug": thread, "archived": found.archived, "closed": found.archived || found.locked, "sunk": found.sunk, "sticky": body.on })).await;
    Ok(private_json(StatusCode::NO_CONTENT, Value::Null, None))
}

async fn admin_lock(State(s): State<AppState>, headers: HeaderMap, Path((slug, thread)): Path<(String, String)>, Json(body): Json<OnBody>) -> Result<Response, ApiError> {
    let actor = actor(&s, &headers).await?;
    let found = find_thread(&s, &slug, &thread).await?;
    sqlx::query("UPDATE board_threads SET locked_at = CASE WHEN $2 THEN COALESCE(locked_at, clock_timestamp()) ELSE NULL END WHERE id = $1").bind(found.id).bind(body.on).execute(&s.db).await?;
    audit("thread.lock", &actor, &format!("slug={slug}/{thread} on={}", body.on));
    publish(&s, "board_thread_state", &slug, &thread, json!({ "board": slug, "slug": thread, "archived": found.archived, "closed": found.archived || body.on, "sunk": found.sunk, "sticky": found.sticky })).await;
    Ok(private_json(StatusCode::NO_CONTENT, Value::Null, None))
}

async fn admin_sink(State(s): State<AppState>, headers: HeaderMap, Path((slug, thread)): Path<(String, String)>, Json(body): Json<OnBody>) -> Result<Response, ApiError> {
    let actor = actor(&s, &headers).await?;
    let found = find_thread(&s, &slug, &thread).await?;
    sqlx::query("UPDATE board_threads SET sunk = $2, sunk_at = CASE WHEN $2 THEN COALESCE(sunk_at, clock_timestamp()) ELSE NULL END WHERE id = $1").bind(found.id).bind(body.on).execute(&s.db).await?;
    audit("thread.sink", &actor, &format!("slug={slug}/{thread} on={}", body.on));
    publish(&s, "board_thread_state", &slug, &thread, json!({ "board": slug, "slug": thread, "archived": found.archived, "closed": found.archived || found.locked, "sunk": body.on, "sticky": found.sticky })).await;
    Ok(private_json(StatusCode::NO_CONTENT, Value::Null, None))
}

async fn unlink(State(s): State<AppState>, headers: HeaderMap, Path((slug, thread, to_id)): Path<(String, String, Uuid)>) -> Result<Response, ApiError> {
    let actor = actor(&s, &headers).await?;
    let found = find_thread(&s, &slug, &thread).await?;
    sqlx::query("DELETE FROM board_continuations WHERE from_id = $1 AND to_id = $2").bind(found.id).bind(to_id).execute(&s.db).await?;
    audit("continuation.unlink", &actor, &format!("from={slug}/{thread}"));
    Ok(private_json(StatusCode::NO_CONTENT, Value::Null, None))
}

fn href_ok(href: &str) -> bool {
    let href = href.trim();
    href.starts_with("https://") || href.starts_with("http://") || (href.starts_with('/') && !href.starts_with("//"))
}

#[derive(Deserialize)]
struct NewsWrite {
    slug: Option<String>,
    title: Option<String>,
    body: Option<String>,
    href: Option<String>,
    publish: Option<bool>,
}

async fn admin_news_create(State(s): State<AppState>, headers: HeaderMap, Json(body): Json<NewsWrite>) -> Result<Response, ApiError> {
    let actor = actor(&s, &headers).await?;
    let slug = body.slug.unwrap_or_default();
    let title = body.title.unwrap_or_default();
    if slug.trim().is_empty() || title.trim().is_empty() {
        return Err(coded(StatusCode::BAD_REQUEST, "bad news", "bad_news"));
    }
    if let Some(href) = body.href.as_deref() {
        if !href_ok(href) {
            return Err(coded(StatusCode::BAD_REQUEST, "bad link", "bad_href"));
        }
    }
    let id: Uuid = sqlx::query_scalar(
        "INSERT INTO site_news (slug, title, body, href, published_at, actor) VALUES ($1, $2, $3, $4, CASE WHEN $5 THEN now() ELSE NULL END, $6) RETURNING id",
    )
    .bind(slug.trim())
    .bind(title.trim())
    .bind(body.body.unwrap_or_default())
    .bind(body.href.as_deref().map(str::trim))
    .bind(body.publish.unwrap_or(false))
    .bind(&actor)
    .fetch_one(&s.db)
    .await
    .map_err(|e| if unique_violation(&e) { coded(StatusCode::CONFLICT, "news exists", "news_exists") } else { e.into() })?;
    audit("news.create", &actor, &format!("id={id}"));
    Ok(private_json(StatusCode::CREATED, json!({ "id": id }), None))
}

async fn admin_news_patch(State(s): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>, Json(body): Json<NewsWrite>) -> Result<Response, ApiError> {
    let actor = actor(&s, &headers).await?;
    if let Some(href) = body.href.as_deref() {
        if !href_ok(href) {
            return Err(coded(StatusCode::BAD_REQUEST, "bad link", "bad_href"));
        }
    }
    sqlx::query(
        "UPDATE site_news SET
            title = COALESCE($2, title), body = COALESCE($3, body), href = COALESCE($4, href),
            published_at = CASE WHEN $5::bool IS NULL THEN published_at WHEN $5 THEN COALESCE(published_at, now()) ELSE NULL END
         WHERE id = $1",
    )
    .bind(id)
    .bind(body.title.as_deref())
    .bind(body.body.as_deref())
    .bind(body.href.as_deref())
    .bind(body.publish)
    .execute(&s.db)
    .await?;
    audit("news.patch", &actor, &format!("id={id}"));
    Ok(private_json(StatusCode::NO_CONTENT, Value::Null, None))
}

async fn ask(State(s): State<AppState>, headers: HeaderMap, Path((slug, thread, post_id)): Path<(String, String, i64)>, Me(me): Me, Json(body): Json<WriteBody>) -> Result<Response, ApiError> {
    on(&s)?;
    let ip = auth::client_ip(&headers);
    if me.is_none() {
        gate_out(&s, &headers, &ip, body.turnstile_token.as_deref()).await?;
    }
    let poster = poster_from(&headers, me.as_ref(), true)?.ok_or_else(|| coded(StatusCode::SERVICE_UNAVAILABLE, "boards keys missing", "boards_unconfigured"))?;
    let found = find_thread(&s, &slug, &thread).await?;
    let target: Option<(Vec<u8>, Option<Uuid>)> = sqlx::query_as("SELECT poster_hash, author_id FROM board_posts WHERE thread_id = $1 AND public_id = $2").bind(found.id).bind(post_id).fetch_optional(&s.db).await?;
    let Some((to_hash, to_user)) = target else { return Err(coded(StatusCode::NOT_FOUND, "no such post", "not_found")) };
    if to_hash == poster.hash {
        return Err(coded(StatusCode::BAD_REQUEST, "that is you", "ask_self"));
    }
    banned(&s, poster.account, &poster.hash, &ip).await?;
    auth::limit(&s, &format!("rl:board:ask:who:{}", hex_of(&poster.hash)), 3600, 10, "slow down").await?;
    auth::limit(&s, &format!("rl:board:ask:ip:{ip}"), 3600, 15, "slow down").await?;
    let id: Uuid = sqlx::query_scalar(
        "INSERT INTO board_anon_requests (thread_id, to_public_id, from_hash, to_hash, from_user, to_user) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id",
    )
    .bind(found.id)
    .bind(post_id)
    .bind(&poster.hash)
    .bind(&to_hash)
    .bind(poster.account)
    .bind(to_user)
    .fetch_one(&s.db)
    .await
    .map_err(|e| if unique_violation(&e) { coded(StatusCode::CONFLICT, "already asked", "already_asked") } else { e.into() })?;
    Ok(private_json(StatusCode::CREATED, json!({ "id": id }), poster.set_cookie))
}

async fn anon_requests(State(s): State<AppState>, headers: HeaderMap, Me(me): Me) -> Result<Response, ApiError> {
    on(&s)?;
    let poster = poster_from(&headers, me.as_ref(), false)?;
    let Some(poster) = poster else { return Ok(private_json(StatusCode::OK, json!({ "requests": [], "next": Value::Null }), None)) };
    let rows: Vec<(Uuid, String, String, i64, String, bool, Option<Uuid>, DateTime<Utc>)> = sqlx::query_as(
        "SELECT r.id, b.slug, t.slug, r.to_public_id, r.status, (r.to_hash = $1), c.id, r.created_at
         FROM board_anon_requests r
         JOIN board_threads t ON t.id = r.thread_id
         JOIN boards b ON b.id = t.board_id
         LEFT JOIN board_anon_chats c ON c.request_id = r.id
         WHERE r.from_hash = $1 OR r.to_hash = $1
         ORDER BY r.created_at DESC LIMIT 50",
    )
    .bind(&poster.hash)
    .fetch_all(&s.db)
    .await?;
    let requests: Vec<Value> = rows.into_iter().map(|row| json!({
        "id": row.0, "board": row.1, "slug": row.2, "postId": row.3, "status": row.4, "incoming": row.5, "chatId": row.6, "createdAt": ms(row.7),
    })).collect();
    Ok(private_json(StatusCode::OK, json!({ "requests": requests, "next": Value::Null }), None))
}

async fn anon_accept(State(s): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>, Me(me): Me) -> Result<Response, ApiError> {
    on(&s)?;
    let ip = auth::client_ip(&headers);
    let poster = poster_from(&headers, me.as_ref(), false)?.ok_or_else(|| coded(StatusCode::FORBIDDEN, "not your ask", "not_yours"))?;
    banned(&s, poster.account, &poster.hash, &ip).await?;
    let row: Option<(Vec<u8>, Vec<u8>, Option<Uuid>, Option<Uuid>, Uuid)> = sqlx::query_as(
        "SELECT from_hash, to_hash, from_user, to_user, thread_id FROM board_anon_requests WHERE id = $1 AND status = 'pending'",
    )
    .bind(id)
    .fetch_optional(&s.db)
    .await?;
    let Some((from_hash, to_hash, from_user, to_user, _thread)) = row else { return Err(coded(StatusCode::NOT_FOUND, "no such ask", "not_found")) };
    if to_hash != poster.hash {
        return Err(coded(StatusCode::FORBIDDEN, "not your ask", "not_yours"));
    }
    let mut tx = s.db.begin().await?;
    sqlx::query("UPDATE board_anon_requests SET status = 'accepted' WHERE id = $1").bind(id).execute(&mut *tx).await?;
    let chat: Uuid = sqlx::query_scalar("INSERT INTO board_anon_chats (request_id) VALUES ($1) RETURNING id").bind(id).fetch_one(&mut *tx).await?;
    sqlx::query("INSERT INTO board_anon_members (chat_id, poster_hash, user_id) VALUES ($1, $2, $3), ($1, $4, $5)")
        .bind(chat)
        .bind(&from_hash)
        .bind(from_user)
        .bind(&to_hash)
        .bind(to_user)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(private_json(StatusCode::OK, json!({ "chatId": chat }), None))
}

async fn anon_decline(State(s): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>, Me(me): Me) -> Result<Response, ApiError> {
    on(&s)?;
    let poster = poster_from(&headers, me.as_ref(), false)?.ok_or_else(|| coded(StatusCode::FORBIDDEN, "not your ask", "not_yours"))?;
    let n = sqlx::query("UPDATE board_anon_requests SET status = 'declined' WHERE id = $1 AND status = 'pending' AND to_hash = $2").bind(id).bind(&poster.hash).execute(&s.db).await?.rows_affected();
    if n == 0 {
        return Err(coded(StatusCode::NOT_FOUND, "no such ask", "not_found"));
    }
    Ok(private_json(StatusCode::NO_CONTENT, Value::Null, None))
}

async fn anon_chats(State(s): State<AppState>, headers: HeaderMap, Me(me): Me) -> Result<Response, ApiError> {
    on(&s)?;
    let poster = poster_from(&headers, me.as_ref(), false)?;
    let Some(poster) = poster else { return Ok(private_json(StatusCode::OK, json!({ "chats": [], "next": Value::Null }), None)) };
    let rows: Vec<(Uuid, String, String, i64, bool, Option<DateTime<Utc>>, Option<DateTime<Utc>>)> = sqlx::query_as(
        "SELECT c.id, b.slug, t.slug, r.to_public_id, (peer.reveal_at IS NOT NULL AND me.reveal_at IS NOT NULL), me.reveal_at, c.closed_at
         FROM board_anon_members me
         JOIN board_anon_chats c ON c.id = me.chat_id
         JOIN board_anon_requests r ON r.id = c.request_id
         JOIN board_threads t ON t.id = r.thread_id
         JOIN boards b ON b.id = t.board_id
         JOIN board_anon_members peer ON peer.chat_id = c.id AND peer.poster_hash <> me.poster_hash
         WHERE me.poster_hash = $1
         ORDER BY c.created_at DESC LIMIT 50",
    )
    .bind(&poster.hash)
    .fetch_all(&s.db)
    .await?;
    let chats: Vec<Value> = rows.into_iter().map(|row| json!({
        "id": row.0, "board": row.1, "slug": row.2, "postId": row.3, "revealed": row.4, "youRevealed": row.5.is_some(), "closed": row.6.is_some(),
    })).collect();
    Ok(private_json(StatusCode::OK, json!({ "chats": chats, "next": Value::Null }), None))
}

async fn anon_chat(State(s): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>, Me(me): Me, Query(q): Query<ListQuery>) -> Result<Response, ApiError> {
    on(&s)?;
    let poster = poster_from(&headers, me.as_ref(), false)?.ok_or_else(|| coded(StatusCode::FORBIDDEN, "not your chat", "not_yours"))?;
    let member: Option<(Option<DateTime<Utc>>, Option<DateTime<Utc>>)> = sqlx::query_as(
        "SELECT me.reveal_at, c.closed_at FROM board_anon_members me JOIN board_anon_chats c ON c.id = me.chat_id WHERE me.chat_id = $1 AND me.poster_hash = $2",
    )
    .bind(id)
    .bind(&poster.hash)
    .fetch_optional(&s.db)
    .await?;
    let Some((you_revealed, closed)) = member else { return Err(coded(StatusCode::FORBIDDEN, "not your chat", "not_yours")) };
    let limit = clamp(q.limit, 50, 50);
    let messages: Vec<(i64, String, DateTime<Utc>, bool)> = sqlx::query_as(
        "SELECT id, body, created_at, poster_hash = $2 FROM board_anon_messages WHERE chat_id = $1 AND ($3::bigint IS NULL OR id < $3) ORDER BY id DESC LIMIT $4",
    )
    .bind(id)
    .bind(&poster.hash)
    .bind(q.before)
    .bind(limit)
    .fetch_all(&s.db)
    .await?;
    let next = (messages.len() as i64 == limit).then(|| messages.last().map(|m| m.0)).flatten();
    let messages: Vec<Value> = messages.into_iter().rev().map(|row| json!({ "id": row.0, "text": row.1, "at": ms(row.2), "yours": row.3 })).collect();
    Ok(private_json(
        StatusCode::OK,
        json!({ "id": id, "youRevealed": you_revealed.is_some(), "closed": closed.is_some(), "canReveal": poster.account.is_some(), "messages": messages, "next": next }),
        None,
    ))
}

#[derive(Deserialize)]
struct ChatBody {
    text: String,
}

async fn anon_message(State(s): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>, Me(me): Me, Json(body): Json<ChatBody>) -> Result<Response, ApiError> {
    on(&s)?;
    let ip = auth::client_ip(&headers);
    let poster = poster_from(&headers, me.as_ref(), false)?.ok_or_else(|| coded(StatusCode::FORBIDDEN, "not your chat", "not_yours"))?;
    banned(&s, poster.account, &poster.hash, &ip).await?;
    let text = body.text.trim();
    if text.is_empty() || text.chars().count() > 1000 {
        return Err(coded(StatusCode::BAD_REQUEST, "bad message", "bad_message"));
    }
    let open: Option<bool> = sqlx::query_scalar(
        "SELECT c.closed_at IS NULL FROM board_anon_members me JOIN board_anon_chats c ON c.id = me.chat_id WHERE me.chat_id = $1 AND me.poster_hash = $2",
    )
    .bind(id)
    .bind(&poster.hash)
    .fetch_optional(&s.db)
    .await?;
    if open != Some(true) {
        return Err(coded(StatusCode::CONFLICT, "chat is closed", "chat_closed"));
    }
    auth::limit(&s, &format!("rl:board:anon:{id}:{}", hex_of(&poster.hash)), 60, 20, "slow down").await?;
    let msg: (i64, DateTime<Utc>) = sqlx::query_as("INSERT INTO board_anon_messages (chat_id, poster_hash, body) VALUES ($1, $2, $3) RETURNING id, created_at").bind(id).bind(&poster.hash).bind(text).fetch_one(&s.db).await?;
    Ok(private_json(StatusCode::CREATED, json!({ "id": msg.0, "text": text, "at": ms(msg.1), "yours": true }), None))
}

async fn anon_close(State(s): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>, Me(me): Me) -> Result<Response, ApiError> {
    on(&s)?;
    let poster = poster_from(&headers, me.as_ref(), false)?.ok_or_else(|| coded(StatusCode::FORBIDDEN, "not your chat", "not_yours"))?;
    let n = sqlx::query(
        "UPDATE board_anon_chats SET closed_at = COALESCE(closed_at, now()) WHERE id = $1 AND EXISTS (SELECT 1 FROM board_anon_members WHERE chat_id = $1 AND poster_hash = $2)",
    )
    .bind(id)
    .bind(&poster.hash)
    .execute(&s.db)
    .await?
    .rows_affected();
    if n == 0 {
        return Err(coded(StatusCode::FORBIDDEN, "not your chat", "not_yours"));
    }
    Ok(private_json(StatusCode::NO_CONTENT, Value::Null, None))
}

async fn anon_reveal(State(s): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>, Me(me): Me) -> Result<Response, ApiError> {
    on(&s)?;
    let me = require_account(me).await?;
    let poster = poster_from(&headers, Some(&me), false)?.ok_or_else(|| coded(StatusCode::FORBIDDEN, "not your chat", "not_yours"))?;
    let n = sqlx::query("UPDATE board_anon_members SET reveal_at = COALESCE(reveal_at, now()), user_id = $3 WHERE chat_id = $1 AND poster_hash = $2")
        .bind(id)
        .bind(&poster.hash)
        .bind(me.id)
        .execute(&s.db)
        .await?
        .rows_affected();
    if n == 0 {
        return Err(coded(StatusCode::FORBIDDEN, "not your chat", "not_yours"));
    }
    Ok(private_json(StatusCode::NO_CONTENT, Value::Null, None))
}

pub(crate) fn bumps(count: i32, limit: i32) -> bool {
    count < limit
}

pub(crate) fn closes_at_end(auto_archive: bool, count: i32, limit: i32) -> bool {
    auto_archive && count >= limit
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bumps_stop_at_the_limit_and_only_auto_boards_close() {
        assert!(bumps(0, 300));
        assert!(bumps(299, 300));
        assert!(!bumps(300, 300));
        assert!(!closes_at_end(false, 1000, 1000));
        assert!(closes_at_end(true, 300, 300));
        assert!(!closes_at_end(true, 299, 300));
    }

    #[test]
    fn subjects_become_readable_slugs() {
        assert_eq!(slugify("Linux help!!"), "linux-help");
        assert_eq!(slugify("  "), "thread");
        assert_eq!(slugify("---cars---"), "cars");
        assert!(slugify(&"word ".repeat(30)).len() <= 40);
    }

    #[test]
    fn the_same_subject_gets_a_different_slug() {
        let first = thread_slug("Linux fan curve");
        let second = thread_slug("Linux fan curve");
        assert_ne!(first, second);
        for slug in [first, second] {
            let (stem, tail) = slug.rsplit_once('-').unwrap();
            assert_eq!(stem, "linux-fan-curve");
            assert!(stem.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-'));
            assert_eq!(tail.len(), 6);
            assert!(tail.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit()));
            assert!(slug_matches(&slug));
        }
    }

    fn slug_matches(slug: &str) -> bool {
        let Some((stem, tail)) = slug.rsplit_once('-') else { return false };
        !stem.is_empty() && stem.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-') && tail.len() == 6 && tail.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit())
    }

    #[test]
    fn quotes_are_the_post_numbers() {
        assert_eq!(quotes_in("see >>12 and >>3, not >> and >4"), vec![12, 3]);
        assert!(quotes_in("no quotes").is_empty());
    }

    #[test]
    fn anon_is_16_hex_and_trip_is_10() {
        let key = b"0123456789abcdef";
        let thread = Uuid::nil();
        let poster = b"poster-hash-bytes";
        let anon = anon_hex(key, thread, poster, 0);
        assert_eq!(anon.len(), 16);
        assert!(anon.chars().all(|c| c.is_ascii_hexdigit()));
        assert_ne!(anon, anon_hex(key, thread, poster, 1));
        let trip = trip_public(key, " secret ");
        assert_eq!(trip.chars().count(), 10);
        assert_eq!(trip, trip_public(key, "secret"));
    }

    #[test]
    fn the_seed_lists_eight_boards() {
        let sql = include_str!("../migrations/0061-boards.sql");
        for slug in ["meta", "random", "tech", "games", "auto", "anime", "music", "soc"] {
            assert!(sql.contains(&format!("'{slug}'")), "{slug}");
        }
        assert!(sql.contains("1000"));
        assert!(sql.contains("4000"));
        assert!(sql.contains("ON DELETE RESTRICT"));
        assert!(sql.contains("public_id"));
    }
}
