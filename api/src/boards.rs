use std::collections::{HashMap, HashSet};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use axum::body::Bytes;
use axum::extract::rejection::{BytesRejection, FailedToBufferBody, JsonRejection};
use axum::extract::{DefaultBodyLimit, Path, Query, Request, State};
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
use serde::Deserialize;
use serde_json::{json, Value};
use sha2::Sha256;
use sqlx::{FromRow, Postgres, Row, Transaction};
use uuid::Uuid;

use crate::arriving::{Arriving, Counted};
use crate::auth::{self, Account, Me};
use crate::board_cards;
use crate::board_files;
use crate::board_nsfw::{self, Veil};
use crate::chat::{self, Peaks};
use crate::chat_audio;
use crate::chat_images::{self, prepare};
use crate::chat_videos;
use crate::media::{self, Kind};
use crate::moderate::{self, UploadKind};
use crate::news_pictures;
use crate::pictures;
use crate::post_text;
use crate::s3;
use crate::send_once::{self, Saved};
use crate::{unique_violation, ApiError, AppState};

type HmacSha256 = Hmac<Sha256>;

const SUBJECT_MAX: usize = 80;
const BOARD_TITLE_MAX: usize = 64;
const BOARD_CATEGORY_MAX: usize = 32;
const FEED_DEFAULT: i64 = 40;
const GALLERY_DEFAULT: i64 = 18;
const CARD_DEFAULT: i64 = 50;
const CARD_ALL_MAX: i64 = 300;
const POST_PAGE: i64 = 200;
const WATCH_CAP: i64 = 100;
const WATCH_LOCK: i32 = 7_314;
const BLOG_FRESH: Duration = Duration::from_secs(60);
const BLOG_STALE: Duration = Duration::from_secs(3600);
const BLOG_FALLBACK: &str = "https://blog.nodentity.xyz";
pub(crate) const CLAIM_MINUTES: i32 = 30;
const RESERVED: &[&str] = &["feed", "news", "blog", "watches", "filters", "archive", "new", "admin", "api", "me"];

struct BlogCache {
    at: Instant,
    posts: Value,
}

pub(crate) fn routes() -> Router<AppState> {
    let images = Router::new().route("/api/board-images", post(upload_image)).layer(DefaultBodyLimit::max(10 * 1024 * 1024));
    let audio = Router::new().route("/api/board-audio", post(upload_audio)).layer(DefaultBodyLimit::max(chat_audio::MAX_BYTES + 256 * 1024));
    let files = Router::new().route("/api/board-files", post(board_files::upload)).layer(DefaultBodyLimit::max(board_files::MAX_BYTES));
    Router::new()
        .route("/api/boards", get(list_boards))
        .route("/api/boards/{slug}/threads", get(catalogue).post(open_thread))
        .route("/api/board-threads", get(catalogues))
        .route("/api/boards/{slug}/archive", get(archive))
        .route("/api/boards/{slug}/threads/{thread}", get(thread_page))
        .route("/api/boards/{slug}/threads/{thread}/mine", get(mine))
        .route("/api/boards/{slug}/threads/{thread}/views", post(view))
        .route("/api/boards/{slug}/threads/{thread}/posts", post(reply))
        .route("/api/boards/{slug}/threads/{thread}/posts/{post_id}", get(inspect_post).delete(delete_post))
        .route("/api/boards/{slug}/threads/{thread}/posts/{post_id}/ask", post(ask))
        .route("/api/boards/{slug}/threads/{thread}/posts/{post_id}/card/hide", post(hide_card))
        .route("/api/boards/{slug}/threads/{thread}/posts/{post_id}/links/hide", post(hide_link))
        .route("/api/boards/{slug}/threads/{thread}/continuations/{to_id}", delete(unlink))
        .route("/api/board-files/{id}", get(board_files::show))
        .route("/api/feed", get(feed))
        .route("/api/news", get(news))
        .route("/api/news/{slug}", get(news_post))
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
        .route("/api/anon-requests/{id}/cancel", post(anon_cancel))
        .route("/api/anon-chats", get(anon_chats))
        .route("/api/anon-chats/{id}", get(anon_chat))
        .route("/api/anon-chats/{id}/messages", post(anon_message))
        .route("/api/anon-chats/{id}/close", post(anon_close))
        .route("/api/anon-chats/{id}/reveal", post(anon_reveal))
        .route("/api/admin/boards", get(admin_boards).post(admin_board_create))
        .route("/api/admin/board-order", put(admin_board_order))
        .route("/api/admin/board-uploads", get(admin_uploads))
        .route("/api/admin/board-uploads/{id}/take-down", post(admin_upload_take_down))
        .route("/api/admin/boards/{slug}", patch(admin_board_patch))
        .route("/api/admin/boards/{slug}/threads", get(admin_threads))
        .route("/api/admin/boards/{slug}/archive", post(admin_board_archive))
        .route("/api/admin/boards/{slug}/restore", post(admin_board_restore))
        .route("/api/admin/boards/{slug}/threads/{thread}", delete(admin_thread_close))
        .route("/api/admin/boards/{slug}/threads/{thread}/posts", get(admin_posts))
        .route("/api/admin/boards/{slug}/threads/{thread}/restore", post(admin_thread_restore))
        .route("/api/admin/boards/{slug}/threads/{thread}/sticky", post(admin_sticky))
        .route("/api/admin/boards/{slug}/threads/{thread}/lock", post(admin_lock))
        .route("/api/admin/boards/{slug}/threads/{thread}/sink", post(admin_sink))
        .route("/api/admin/board-bans", get(admin_bans).post(admin_ban))
        .route("/api/admin/board-bans/{id}", delete(admin_unban))
        .route("/api/admin/news", get(admin_news).post(admin_news_create))
        .route("/api/admin/news/{id}", patch(admin_news_patch).delete(admin_news_delete))
        .merge(crate::news_pictures::routes())
        .merge(images)
        .merge(audio)
        .merge(files)
}

pub(crate) fn coded(status: StatusCode, message: &'static str, code: &'static str) -> ApiError {
    ApiError::new(status, message).code(code)
}

fn ms(at: DateTime<Utc>) -> i64 {
    at.timestamp_millis()
}

pub(crate) fn hex_of(bytes: &[u8]) -> String {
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
    poster_cookie(hex_of(&raw))
}

fn poster_cookie(token: String) -> (String, String) {
    let header = format!("board_poster={token}; Path=/; Max-Age=31536000; HttpOnly; Secure; SameSite=Lax");
    (token, header)
}

pub(crate) struct Poster {
    pub(crate) hash: Vec<u8>,
    pub(crate) account: Option<Uuid>,
    pub(crate) set_cookie: Option<String>,
}

pub(crate) fn poster_from(headers: &HeaderMap, me: Option<&Account>, mint: bool) -> Result<Option<Poster>, ApiError> {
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
    Ok(Some(first_poster(&key, mint_cookie())))
}

fn first_poster(key: &[u8], (token, header): (String, String)) -> Poster {
    Poster { hash: poster_digest(key, "anon", &token), account: None, set_cookie: Some(header) }
}

fn sender_of(headers: &HeaderMap, me: Option<&Account>, idem: Option<&str>) -> Result<Poster, ApiError> {
    if let Some(poster) = poster_from(headers, me, false)? {
        return Ok(poster);
    }
    let key = key_env("BOARD_POSTER_KEY")?;
    let made = match idem.and_then(|raw| Uuid::parse_str(raw).ok()) {
        Some(id) => poster_cookie(hex_of(&poster_digest(&key, "first", &id.to_string()))),
        None => mint_cookie(),
    };
    Ok(first_poster(&key, made))
}

pub(crate) async fn gate_out(s: &AppState, _headers: &HeaderMap, ip: &str, token: Option<&str>) -> Result<(), ApiError> {
    match crate::vpn::verdict(s, None, ip, "board write", None).await {
        crate::vpn::Verdict::Allow => {}
        crate::vpn::Verdict::Block { .. } => return Err(crate::vpn::refusal()),
    }
    crate::turnstile::verify(s, token, ip).await.map_err(|e| ApiError::new(e.status(), e.message()).code("turnstile_failed"))
}

pub(crate) fn fresh_id() -> Uuid {
    let mut raw = [0u8; 16];
    OsRng.fill_bytes(&mut raw);
    raw[6] = (raw[6] & 0x0f) | 0x40;
    raw[8] = (raw[8] & 0x3f) | 0x80;
    Uuid::from_bytes(raw)
}

pub(crate) fn turnstile_header(headers: &HeaderMap) -> Option<&str> {
    headers.get("x-turnstile-token").and_then(|v| v.to_str().ok())
}

pub(crate) async fn banned(s: &AppState, account: Option<Uuid>, hash: &[u8], ip: &str) -> Result<(), ApiError> {
    let net = crate::net_hash::net_hash(&s.db, ip).await?.unwrap_or_default();
    let row: Option<(String,)> = sqlx::query_as(
        "SELECT CASE WHEN user_id IS NULL AND poster_hash IS NULL THEN '' ELSE reason END FROM board_bans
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
    .bind(crate::net_hash::inet_of(ip))
    .fetch_optional(&s.db)
    .await?;
    match row {
        Some((reason,)) => Err(ApiError::new(StatusCode::FORBIDDEN, banned_words(&reason)).code("board_banned")),
        None => Ok(()),
    }
}

const BAN_REASON_MAX: usize = 200;

fn banned_words(reason: &str) -> String {
    match reason.trim() {
        "" => "banned".into(),
        why => format!("banned: {}", why.chars().take(BAN_REASON_MAX).collect::<String>()),
    }
}

fn ban_reason(raw: Option<String>) -> Result<String, ApiError> {
    let reason = raw.unwrap_or_default().trim().to_owned();
    if reason.chars().count() > BAN_REASON_MAX {
        return Err(coded(StatusCode::BAD_REQUEST, "reason is too long", "bad_ban"));
    }
    Ok(reason)
}

fn posting_as(as_account: bool, as_name: Option<&str>, me: Option<&str>) -> Result<bool, ApiError> {
    let show = shown_account(as_account, me.is_some()).map_err(|status| coded(status, "log in", "login_required"))?;
    if show && as_name.is_some_and(|name| Some(name.trim().to_lowercase().as_str()) != me) {
        return Err(coded(StatusCode::CONFLICT, "who you post as changed", "post_as_changed"));
    }
    Ok(show)
}

fn shown_account(as_account: bool, logged_in: bool) -> Result<bool, StatusCode> {
    if !as_account {
        return Ok(false);
    }
    if !logged_in {
        return Err(StatusCode::UNAUTHORIZED);
    }
    Ok(true)
}

fn text_ok(text: &str, max: i32, media: bool) -> Result<(), ApiError> {
    if text.trim().is_empty() && !media {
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
    let value = format!("public, max-age=0, s-maxage={secs}");
    if let Ok(value) = HeaderValue::from_str(&value) {
        res.headers_mut().insert(header::CACHE_CONTROL, value);
    }
    res
}

pub(crate) fn private_json(status: StatusCode, body: Value, cookie: Option<String>) -> Response {
    let mut res = (status, Json(body)).into_response();
    res.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static("private, no-store"));
    if let Some(cookie) = cookie.and_then(|c| HeaderValue::from_str(&c).ok()) {
        res.headers_mut().append(header::SET_COOKIE, cookie);
    }
    res
}

#[derive(sqlx::FromRow)]
struct BoardRow {
    slug: String,
    title: String,
    description: String,
    belong: String,
    dont: String,
    note: String,
    hue: i16,
    slots: i32,
    bump_limit: i32,
    post_max: i32,
    strict_sfw: bool,
    nsfw: bool,
    auto_archive: bool,
    site_mods_only: bool,
    category: String,
    threads: i32,
    posts: i64,
    images: i64,
    archived: i64,
}

fn board_json(row: &BoardRow) -> Value {
    json!({
        "slug": row.slug, "title": row.title, "description": row.description, "belong": row.belong, "dont": row.dont, "note": row.note,
        "hue": row.hue, "slots": row.slots, "bumpLimit": row.bump_limit, "postMax": row.post_max, "strictSfw": row.strict_sfw, "nsfw": row.nsfw,
        "autoArchive": row.auto_archive, "siteModsOnly": row.site_mods_only, "category": row.category, "threads": row.threads,
        "posts": row.posts, "images": row.images, "archived": row.archived,
    })
}

fn site_totals(boards: &[BoardRow]) -> Value {
    json!({
        "threads": boards.iter().map(|b| i64::from(b.threads)).sum::<i64>(),
        "posts": boards.iter().map(|b| b.posts).sum::<i64>(),
        "images": boards.iter().map(|b| b.images).sum::<i64>(),
        "archived": boards.iter().map(|b| b.archived).sum::<i64>(),
    })
}

const BOARD_COLS: &str = "b.slug, b.name AS title, b.description, b.belong, b.dont, b.note, b.hue, b.slot_cap AS slots, b.bump_limit, b.post_max, b.strict_sfw, b.nsfw, b.auto_archive, b.site_mods_only, b.category, b.thread_count AS threads,
    (SELECT count(*) + COALESCE(sum(t.reply_count), 0) FROM board_threads t WHERE t.board_id = b.id AND t.archived_at IS NULL)::bigint AS posts,
    (SELECT COALESCE(sum(t.image_count), 0) FROM board_threads t WHERE t.board_id = b.id AND t.archived_at IS NULL)::bigint AS images,
    (SELECT count(*) FROM board_threads t WHERE t.board_id = b.id AND t.archived_at IS NOT NULL) AS archived";

const COUNTED_AT: &str = "(extract(epoch FROM statement_timestamp()) * 1000)::bigint AS counted_at";

async fn list_boards(State(s): State<AppState>) -> Result<Response, ApiError> {
    let found = sqlx::query(&format!("SELECT {BOARD_COLS}, {COUNTED_AT} FROM boards b WHERE b.archived_at IS NULL ORDER BY b.position, b.slug")).fetch_all(&s.db).await?;
    let at: i64 = match found.first() {
        Some(row) => row.try_get("counted_at")?,
        None => 0,
    };
    let rows = found.iter().map(BoardRow::from_row).collect::<Result<Vec<_>, _>>()?;
    Ok(cached(json!({ "boards": rows.iter().map(board_json).collect::<Vec<_>>(), "totals": site_totals(&rows), "at": at }), 30))
}

fn counts_json(row: &BoardRow, at: i64) -> Value {
    json!({ "board": row.slug, "threads": row.threads, "posts": row.posts, "images": row.images, "archived": row.archived, "at": at })
}

fn list_json(at: i64) -> Value {
    json!({ "at": at })
}

async fn publish_list(s: &AppState) {
    publish(s, "board_list", "", "", list_json(Utc::now().timestamp_millis())).await;
}

async fn publish_counts(s: &AppState, board: &str) {
    let found = sqlx::query(&format!("SELECT {BOARD_COLS}, {COUNTED_AT} FROM boards b WHERE b.slug = $1 AND b.archived_at IS NULL")).bind(board).fetch_optional(&s.db).await;
    let Ok(Some(row)) = found else { return };
    let (Ok(counted), Ok(at)) = (BoardRow::from_row(&row), row.try_get::<i64, _>("counted_at")) else { return };
    publish(s, "board_counts", board, "", counts_json(&counted, at)).await;
}

#[derive(Deserialize)]
struct ListQuery {
    cursor: Option<String>,
    limit: Option<i64>,
    after: Option<i64>,
    before: Option<i64>,
    board: Option<String>,
}

#[derive(sqlx::FromRow)]
struct CardRow {
    id: Uuid,
    slug: String,
    subject: String,
    bumped_at: DateTime<Utc>,
    created_at: DateTime<Utc>,
    archived_at: Option<DateTime<Utc>>,
    reply_count: i32,
    image_count: i32,
    view_count: i32,
    locked: bool,
    sunk: bool,
    sticky: bool,
    op_excerpt: String,
    thumb_image_id: Option<Uuid>,
    lead_video: bool,
    thumb_removed: bool,
    thumb_width: Option<i32>,
    thumb_height: Option<i32>,
    thumb_cover: Option<String>,
    op_num: i64,
    op_text: String,
    op_name: Option<String>,
    last_post_at: DateTime<Utc>,
}

const CARD_COLS: &str = concat!(
    "t.id, t.slug, t.subject, t.bumped_at, t.created_at, t.archived_at, t.reply_count, t.image_count, t.view_count, t.locked_at IS NOT NULL AS locked,
    t.sunk, t.sticky, t.op_excerpt, t.thumb_image_id,
    EXISTS (SELECT 1 FROM board_post_files f WHERE f.post_id = op.id AND f.kind = 'video' AND (t.thumb_image_id IS NULL OR f.poster = t.thumb_image_id)) AS lead_video,
    EXISTS (SELECT 1 FROM media_removed r WHERE r.id = t.thumb_image_id) AS thumb_removed, lead.width AS thumb_width, lead.height AS thumb_height, ",
    board_nsfw::cover_sql!("lead", "(SELECT b.nsfw FROM boards b WHERE b.id = t.board_id)"),
    " AS thumb_cover, op.public_id AS op_num, left(op.body, 8000) AS op_text,
    CASE WHEN op.as_account THEN COALESCE(ou.name, 'deleted') END AS op_name,
    (SELECT p.created_at FROM board_posts p WHERE p.thread_id = t.id ORDER BY p.public_id DESC LIMIT 1) AS last_post_at
    FROM board_threads t JOIN board_posts op ON op.thread_id = t.id AND op.is_op LEFT JOIN users ou ON op.as_account AND ou.id = op.author_id LEFT JOIN chat_images lead ON lead.id = t.thumb_image_id",
);

const LAST_REPLIES: i64 = 3;
const LAST_TEXT_MAX: i32 = 300;

#[derive(sqlx::FromRow)]
struct LastRow {
    thread_id: Uuid,
    public_id: i64,
    created_at: DateTime<Utc>,
    body: String,
    name: Option<String>,
    image_id: Option<Uuid>,
    video: bool,
    removed: bool,
    cover: Option<String>,
}

pub(crate) fn with_thumb(mut card: Value, removed: bool, cover: Option<&str>) -> Value {
    if board_nsfw::veil(cover) == Veil::Withheld {
        card["video"] = json!(false);
    }
    if removed {
        card["thumbRemoved"] = json!(true);
        return card;
    }
    board_nsfw::with_cover(card, "thumbCover", cover)
}

fn last_json(row: &LastRow) -> Value {
    let last = json!({
        "no": row.public_id, "name": row.name, "at": ms(row.created_at), "text": row.body,
        "thumb": row.image_id.map(|id| format!("/api/chat-images/{id}")), "video": row.video,
    });
    with_thumb(last, row.removed, row.cover.as_deref())
}

async fn last_replies(db: &sqlx::PgPool, threads: &[Uuid]) -> Result<HashMap<Uuid, Vec<Value>>, ApiError> {
    if threads.is_empty() {
        return Ok(HashMap::new());
    }
    let rows: Vec<LastRow> = sqlx::query_as(concat!(
        "SELECT r.thread_id, r.public_id, r.created_at, left(r.body, $3) AS body,
                CASE WHEN r.as_account THEN COALESCE(u.name, 'deleted') END AS name,
                l.image_id, f.id IS NOT NULL AND f.poster IS NOT DISTINCT FROM l.image_id AS video,
                EXISTS (SELECT 1 FROM media_removed m WHERE m.id = l.image_id) AS removed, ",
        board_nsfw::cover_sql!("still", "(SELECT b.nsfw FROM board_threads bt JOIN boards b ON b.id = bt.board_id WHERE bt.id = r.thread_id)"),
        " AS cover
         FROM unnest($1::uuid[]) AS t(id)
         CROSS JOIN LATERAL (
           SELECT p.id, p.thread_id, p.public_id, p.created_at, p.body, p.as_account, p.author_id
           FROM board_posts p WHERE p.thread_id = t.id AND NOT p.is_op
           ORDER BY p.public_id DESC LIMIT $2
         ) r
         LEFT JOIN users u ON r.as_account AND u.id = r.author_id
         LEFT JOIN board_post_files f ON f.post_id = r.id AND f.kind = 'video'
         CROSS JOIN LATERAL (
           SELECT COALESCE(CASE WHEN f.position = 0 THEN f.poster END, (SELECT i.image_id FROM board_post_images i WHERE i.post_id = r.id ORDER BY i.position LIMIT 1), f.poster) AS image_id
         ) l
         LEFT JOIN chat_images still ON still.id = l.image_id
         ORDER BY r.public_id ASC",
    ))
    .bind(threads)
    .bind(LAST_REPLIES)
    .bind(LAST_TEXT_MAX)
    .fetch_all(db)
    .await?;
    let mut out: HashMap<Uuid, Vec<Value>> = HashMap::new();
    for row in &rows {
        out.entry(row.thread_id).or_default().push(last_json(row));
    }
    Ok(out)
}

fn with_last(threads: &mut [Value], ids: &[Uuid], last: &mut HashMap<Uuid, Vec<Value>>) {
    for (card, id) in threads.iter_mut().zip(ids) {
        card["last"] = json!(last.remove(id).unwrap_or_default());
    }
}

fn card_json(board: &str, row: &CardRow) -> Value {
    let archived = row.archived_at.is_some();
    let mut card = json!({
        "slug": row.slug, "board": board, "subject": row.subject, "opNum": row.op_num, "createdAt": ms(row.created_at), "bumpedAt": ms(row.archived_at.unwrap_or(row.bumped_at)),
        "replies": row.reply_count, "images": row.image_count, "views": row.view_count,
        "archived": archived, "closed": archived || row.locked, "sunk": row.sunk, "sticky": row.sticky, "excerpt": row.op_excerpt,
        "thumb": row.thumb_image_id.map(|id| format!("/api/chat-images/{id}")), "video": row.lead_video,
        "opText": row.op_text, "opName": row.op_name, "lastPostAt": ms(row.last_post_at),
    });
    if let Some(aspect) = row.thumb_width.zip(row.thumb_height).and_then(|(w, h)| aspect_of(w, h)) {
        card["thumbAspect"] = json!(aspect);
    }
    with_thumb(card, row.thumb_removed, row.thumb_cover.as_deref())
}

async fn catalogue(State(s): State<AppState>, Path(slug): Path<String>, Query(q): Query<ListQuery>) -> Result<Response, ApiError> {
    let board = load_board(&s, &slug, false).await?;
    let limit = clamp(q.limit, CARD_DEFAULT, 50);
    let cursor = q.cursor.as_deref().map(decode_catalogue).transpose()?;
    let rows = active_cards(&s, board.0, cursor, limit + 1).await?;
    let (mut threads, next) = card_page(&slug, &rows, limit);
    let ids: Vec<Uuid> = rows.iter().take(threads.len()).map(|row| row.id).collect();
    with_last(&mut threads, &ids, &mut last_replies(&s.db, &ids).await?);
    Ok(cached(json!({ "board": board_json(&board.1), "threads": threads, "next": next }), 5))
}

fn card_page(board: &str, rows: &[CardRow], limit: i64) -> (Vec<Value>, Option<String>) {
    let next = (rows.len() as i64 > limit).then(|| rows.get(limit as usize - 1).map(|row| encode_catalogue(row.sticky, row.sunk, row.bumped_at, row.id))).flatten();
    let threads: Vec<Value> = rows.iter().take(limit as usize).map(|row| card_json(board, row)).collect();
    (threads, next)
}

async fn first_pages(s: &AppState, limit: i64) -> Result<Value, ApiError> {
    let boards: Vec<(Uuid, String)> = sqlx::query_as("SELECT b.id, b.slug FROM boards b WHERE b.archived_at IS NULL ORDER BY b.position, b.slug").fetch_all(&s.db).await?;
    let ids: Vec<Uuid> = boards.iter().map(|b| b.0).collect();
    let rows: Vec<BoardCardRow> = sqlx::query_as(&format!(
        "SELECT b.board_id, c.* FROM unnest($1::uuid[]) WITH ORDINALITY AS b(board_id, ord)
         CROSS JOIN LATERAL (
           SELECT {CARD_COLS}
           WHERE t.board_id = b.board_id AND t.archived_at IS NULL
           ORDER BY t.sticky DESC, t.sunk ASC, t.bumped_at DESC, t.id DESC
           LIMIT $2
         ) c
         ORDER BY b.ord, c.sticky DESC, c.sunk ASC, c.bumped_at DESC, c.id DESC"
    ))
    .bind(&ids)
    .bind(limit + 1)
    .fetch_all(&s.db)
    .await?;
    let mut by_board: HashMap<Uuid, Vec<CardRow>> = HashMap::new();
    for row in rows {
        by_board.entry(row.board_id).or_default().push(row.card);
    }
    let shown: Vec<Uuid> = by_board.values().flat_map(|rows| rows.iter().take(limit as usize).map(|row| row.id)).collect();
    let mut last = last_replies(&s.db, &shown).await?;
    let lists: Vec<Value> = boards
        .into_iter()
        .map(|(id, slug)| {
            let rows = by_board.remove(&id).unwrap_or_default();
            let (mut threads, next) = card_page(&slug, &rows, limit);
            let ids: Vec<Uuid> = rows.iter().take(threads.len()).map(|row| row.id).collect();
            with_last(&mut threads, &ids, &mut last);
            json!({ "slug": slug, "threads": threads, "next": next })
        })
        .collect();
    Ok(json!({ "boards": lists }))
}

#[derive(sqlx::FromRow)]
struct BoardCardRow {
    board_id: Uuid,
    #[sqlx(flatten)]
    card: CardRow,
}

async fn catalogues(State(s): State<AppState>) -> Result<Response, ApiError> {
    Ok(cached(first_pages(&s, CARD_ALL_MAX).await?, 5))
}

async fn archive(State(s): State<AppState>, Path(slug): Path<String>, Query(q): Query<ListQuery>) -> Result<Response, ApiError> {
    let board = load_board(&s, &slug, true).await?;
    let limit = clamp(q.limit, CARD_DEFAULT, 50);
    let cursor = q.cursor.as_deref().map(decode_archive).transpose()?;
    let rows: Vec<CardRow> = sqlx::query_as(&format!(
        "SELECT {CARD_COLS}
         WHERE t.board_id = $1 AND t.archived_at IS NOT NULL
           AND ($2::timestamptz IS NULL OR (t.archived_at, t.id) < ($2, $3))
         ORDER BY t.archived_at DESC, t.id DESC
         LIMIT $4"
    ))
    .bind(board.0)
    .bind(cursor.map(|c| c.0))
    .bind(cursor.map(|c| c.1))
    .bind(limit + 1)
    .fetch_all(&s.db)
    .await?;
    let next = (rows.len() as i64 > limit).then(|| rows.get((limit as usize).saturating_sub(1)).and_then(|row| row.archived_at.map(|at| encode_pair(at, row.id)))).flatten();
    let threads: Vec<Value> = rows.iter().take(limit as usize).map(|row| card_json(&slug, row)).collect();
    Ok(cached(json!({ "board": board_json(&board.1), "threads": threads, "next": next }), 60))
}

async fn active_cards(s: &AppState, board: Uuid, cursor: Option<(bool, bool, DateTime<Utc>, Uuid)>, limit: i64) -> Result<Vec<CardRow>, ApiError> {
    let (sticky, sunk, at, id) = cursor.unzip4();
    let rows = sqlx::query_as(&format!(
        "SELECT {CARD_COLS}
         WHERE t.board_id = $1 AND t.archived_at IS NULL
           AND ($2::bool IS NULL OR t.sticky < $2 OR (t.sticky = $2 AND t.sunk > $3) OR (t.sticky = $2 AND t.sunk = $3 AND t.bumped_at < $4) OR (t.sticky = $2 AND t.sunk = $3 AND t.bumped_at = $4 AND t.id < $5))
         ORDER BY t.sticky DESC, t.sunk ASC, t.bumped_at DESC, t.id DESC
         LIMIT $6"
    ))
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

async fn load_board(s: &AppState, slug: &str, allow_archived: bool) -> Result<(Uuid, BoardRow), ApiError> {
    if slug.contains('\0') {
        return Err(coded(StatusCode::NOT_FOUND, "no such board", "not_found"));
    }
    let row = sqlx::query(&format!("SELECT {BOARD_COLS}, b.id, b.archived_at IS NOT NULL AS board_archived FROM boards b WHERE b.slug = $1")).bind(slug).fetch_optional(&s.db).await?;
    let Some(row) = row else { return Err(coded(StatusCode::NOT_FOUND, "no such board", "not_found")) };
    if row.try_get::<bool, _>("board_archived")? && !allow_archived {
        return Err(coded(StatusCode::NOT_FOUND, "no such board", "not_found"));
    }
    Ok((row.try_get("id")?, BoardRow::from_row(&row)?))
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

pub(crate) fn encode_pair(at: DateTime<Utc>, id: Uuid) -> String {
    URL_SAFE_NO_PAD.encode(format!("{}:{id}", at.timestamp_micros()))
}

pub(crate) fn decode_archive(raw: &str) -> Result<(DateTime<Utc>, Uuid), ApiError> {
    let text = URL_SAFE_NO_PAD.decode(raw).ok().and_then(|b| String::from_utf8(b).ok()).ok_or_else(|| coded(StatusCode::BAD_REQUEST, "bad cursor", "bad_cursor"))?;
    let (micros, id) = text.split_once(':').ok_or_else(|| coded(StatusCode::BAD_REQUEST, "bad cursor", "bad_cursor"))?;
    let at = micros.parse::<i64>().ok().and_then(DateTime::from_timestamp_micros).ok_or_else(|| coded(StatusCode::BAD_REQUEST, "bad cursor", "bad_cursor"))?;
    let id = Uuid::parse_str(id).map_err(|_| coded(StatusCode::BAD_REQUEST, "bad cursor", "bad_cursor"))?;
    Ok((at, id))
}

async fn thread_page(State(s): State<AppState>, Path((slug, thread)): Path<(String, String)>, Query(q): Query<ListQuery>) -> Result<Response, ApiError> {
    let found = find_thread(&s, &slug, &thread).await?;
    let limit = clamp(q.limit, POST_PAGE, 200);
    let ids = [found.id];
    let ((posts, has_before, has_after), (from, into)) = tokio::try_join!(page_posts(&s, found.id, q.after, q.before, limit), links_of(&s, &ids))?;
    Ok(cached(
        json!({
            "board": board_json(&found.board),
            "thread": thread_json(&found, from.get(&found.id), into.get(&found.id), &posts, has_before, has_after),
        }),
        5,
    ))
}

async fn mine(State(s): State<AppState>, headers: HeaderMap, Path((slug, thread)): Path<(String, String)>, Me(me): Me) -> Result<Response, ApiError> {
    let found = find_thread(&s, &slug, &thread).await?;
    let poster = poster_from(&headers, me.as_ref(), false)?;
    let ids: Vec<i64> = match poster {
        Some(poster) => sqlx::query_scalar("SELECT public_id FROM board_posts WHERE thread_id = $1 AND poster_hash = $2 ORDER BY public_id").bind(found.id).bind(poster.hash).fetch_all(&s.db).await?,
        None => Vec::new(),
    };
    let hides = crate::debug::is_admin(&s, &headers).await?;
    Ok(private_json(StatusCode::OK, json!({ "postIds": ids, "hidesCards": hides }), None))
}

const VIEW_SECS: u64 = 30 * 24 * 60 * 60;

const VIEW_COUNT: &str = r"
local base = redis.call('GET', KEYS[2])
if not base or redis.call('EXISTS', KEYS[1]) == 0 then
  redis.call('DEL', KEYS[1])
  base = ARGV[2]
  redis.call('SET', KEYS[2], base)
end
local seen = redis.call('PFCOUNT', KEYS[1])
if tonumber(base) + seen < tonumber(ARGV[2]) then
  base = tonumber(ARGV[2]) - seen
  redis.call('SET', KEYS[2], base)
end
local added = redis.call('PFADD', KEYS[1], ARGV[1])
redis.call('EXPIRE', KEYS[1], ARGV[3])
redis.call('EXPIRE', KEYS[2], ARGV[3])
return {added, tonumber(base) + redis.call('PFCOUNT', KEYS[1])}
";

fn view_keys(thread: Uuid) -> (String, String) {
    (format!("board:views:{{{thread}}}"), format!("board:views:{{{thread}}}:base"))
}

async fn count_view(s: &AppState, thread: Uuid, shown: i32, viewer: &str) -> Result<Option<i32>, ApiError> {
    let (hll, base) = view_keys(thread);
    let (added, total): (i64, i64) = redis::cmd("EVAL").arg(VIEW_COUNT).arg(2).arg(&hll).arg(&base).arg(viewer).arg(shown).arg(VIEW_SECS).query_async(&mut s.redis.clone()).await?;
    if added == 0 {
        return Ok(None);
    }
    let total = i32::try_from(total).unwrap_or(i32::MAX);
    sqlx::query("UPDATE board_threads SET view_count = $2 WHERE id = $1 AND view_count < $2").bind(thread).bind(total).execute(&s.db).await?;
    Ok(Some(total))
}

async fn view(State(s): State<AppState>, headers: HeaderMap, Path((slug, thread)): Path<(String, String)>, Me(me): Me) -> Result<Response, ApiError> {
    let found = find_thread(&s, &slug, &thread).await?;
    let viewer = match poster_from(&headers, me.as_ref(), false)? {
        Some(poster) => poster.hash,
        None => poster_digest(&key_env("BOARD_POSTER_KEY")?, "ip", &auth::client_ip(&headers)),
    };
    count_view(&s, found.id, found.views, &hex_of(&viewer)).await?;
    tokio::spawn(async move { board_cards::of_a_read_thread(&s, found.id).await });
    Ok(private_json(StatusCode::NO_CONTENT, Value::Null, None))
}

struct FoundThread {
    id: Uuid,
    board_id: Uuid,
    slug: String,
    subject: String,
    bumped: DateTime<Utc>,
    created: DateTime<Utc>,
    last_post: DateTime<Utc>,
    replies: i32,
    images: i32,
    views: i32,
    archived: bool,
    locked: bool,
    sunk: bool,
    sticky: bool,
    post_max: i32,
    board_archived: bool,
    board: BoardRow,
}

async fn find_thread(s: &AppState, board: &str, slug: &str) -> Result<FoundThread, ApiError> {
    let thread = sqlx::query_as::<_, (Uuid, String, String, DateTime<Utc>, DateTime<Utc>, i32, i32, bool, bool, bool, bool, i32, bool, i32, DateTime<Utc>)>(
        "SELECT t.id, t.slug, t.subject, t.bumped_at, t.created_at, t.reply_count, t.image_count, t.archived_at IS NOT NULL, t.locked_at IS NOT NULL, t.sunk, t.sticky, b.post_max, b.archived_at IS NOT NULL, t.view_count,
                COALESCE((SELECT p.created_at FROM board_posts p WHERE p.thread_id = t.id ORDER BY p.public_id DESC LIMIT 1), t.created_at)
         FROM board_threads t JOIN boards b ON b.id = t.board_id
         WHERE b.slug = $1 AND t.slug = $2",
    )
    .bind(crate::askable(board))
    .bind(crate::askable(slug))
    .fetch_optional(&s.db);
    let (loaded, row) = tokio::join!(load_board(s, board, true), thread);
    let (loaded, row) = (loaded?, row?);
    let Some(row) = row else { return Err(coded(StatusCode::NOT_FOUND, "no such thread", "not_found")) };
    Ok(FoundThread {
        id: row.0,
        board_id: loaded.0,
        slug: row.1,
        subject: row.2,
        bumped: row.3,
        created: row.4,
        last_post: row.14,
        replies: row.5,
        images: row.6,
        views: row.13,
        archived: row.7,
        locked: row.8,
        sunk: row.9,
        sticky: row.10,
        post_max: row.11,
        board_archived: row.12,
        board: loaded.1,
    })
}

fn thread_json(found: &FoundThread, from: Option<&Vec<Value>>, into: Option<&Vec<Value>>, posts: &[Value], has_before: bool, has_after: bool) -> Value {
    let op = posts.iter().find(|p| p.get("op").and_then(|v| v.as_bool()) == Some(true)).cloned().unwrap_or(Value::Null);
    json!({
        "id": found.id, "slug": found.slug, "subject": found.subject, "bumpedAt": ms(found.bumped), "createdAt": ms(found.created), "lastPostAt": ms(found.last_post),
        "archived": found.archived, "closed": found.archived || found.locked || found.board_archived, "sunk": found.sunk, "sticky": found.sticky,
        "replies": found.replies, "images": found.images, "views": found.views,
        "continuesFrom": from.and_then(|v| v.first()).cloned(),
        "continuedIn": into.cloned().unwrap_or_default(),
        "op": op, "posts": posts, "hasMoreBefore": has_before, "hasMoreAfter": has_after,
    })
}

type PostRow = (i64, String, String, DateTime<Utc>, bool, bool, Option<Uuid>, Uuid, Option<i64>);

const POST_COLS: &str = "p.public_id, p.anon, p.body, p.created_at, p.is_op, p.as_account, p.author_id, p.id, p.reply_to";

async fn page_posts(s: &AppState, thread: Uuid, after: Option<i64>, before: Option<i64>, limit: i64) -> Result<(Vec<Value>, bool, bool), ApiError> {
    let rows: Vec<PostRow> = if let Some(after) = after {
        sqlx::query_as(&format!(
            "SELECT {POST_COLS}
             FROM board_posts p
             WHERE p.thread_id = $1 AND p.public_id > $2 ORDER BY p.public_id ASC LIMIT $3",
        ))
        .bind(thread)
        .bind(after)
        .bind(limit + 1)
        .fetch_all(&s.db)
        .await?
    } else if let Some(before) = before {
        let mut rows: Vec<PostRow> = sqlx::query_as(&format!(
            "SELECT {POST_COLS}
             FROM board_posts p
             WHERE p.thread_id = $1 AND p.public_id < $2 ORDER BY p.public_id DESC LIMIT $3",
        ))
        .bind(thread)
        .bind(before)
        .bind(limit + 1)
        .fetch_all(&s.db)
        .await?;
        rows.reverse();
        rows
    } else {
        let mut rows: Vec<PostRow> = sqlx::query_as(&format!(
            "SELECT {POST_COLS}
             FROM board_posts p
             WHERE p.thread_id = $1 ORDER BY p.public_id DESC LIMIT $2",
        ))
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
    let post_ids: Vec<Uuid> = rows.iter().map(|row| row.7).collect();
    let reply_ids: Vec<i64> = rows.iter().filter_map(|row| row.8).collect();
    let texts: Vec<(Uuid, &str)> = rows.iter().map(|row| (row.7, row.2.as_str())).collect();
    let cards = async { Ok(board_cards::on_posts(&s.db, &texts).await) };
    let (pictures, voices, files, targets, cards) = tokio::try_join!(pictures_of(&s.db, &post_ids), voices_of(&s.db, &post_ids), files_of(&s.db, &post_ids), reply_targets(&s.db, &reply_ids), cards)?;
    let mut ids: Vec<Uuid> = rows.iter().filter(|row| row.5).filter_map(|row| row.6).collect();
    ids.extend(targets.values().filter(|target| target.show).filter_map(|target| target.author_id));
    let authors = authors_of(&s.db, &ids).await?;
    let posts = rows
        .iter()
        .map(|row| {
            let author = author_on(row.5, row.6, &authors);
            let images = pictures.get(&row.7).map(Vec::as_slice).unwrap_or(&[]);
            let reply = row.8.and_then(|id| targets.get(&id).map(|target| reply_json(id, target, &authors)));
            let file = files.get(&row.7);
            let mut post = post_json(row.0, &row.1, &row.2, images, voices.get(&row.7), file.map(|f| &f.0), file.and_then(|f| f.1), row.8, reply.as_ref(), row.3, row.4, author.as_ref());
            for (key, shown) in cards.get(&row.7).into_iter().flatten() {
                post[key.as_str()] = shown.clone();
            }
            post
        })
        .collect();
    Ok((posts, has_before, has_after))
}

fn author_json(name: &str, avatar: Option<i64>, verified: bool, oauth_verified: bool, has_page: bool, groups: &[crate::groups::Badge]) -> Value {
    let badge = groups.first().cloned();
    json!({
        "name": name,
        "avatar": avatar,
        "verified": verified,
        "oauth_verified": oauth_verified,
        "has_page": has_page,
        "groups": groups,
        "badge": badge,
    })
}

fn tombstone_author() -> Value {
    author_json("deleted", None, false, false, false, &[])
}

fn author_on(show: bool, id: Option<Uuid>, authors: &HashMap<Uuid, Value>) -> Option<Value> {
    if !show {
        return None;
    }
    Some(id.and_then(|id| authors.get(&id).cloned()).unwrap_or_else(tombstone_author))
}

async fn authors_of(db: &sqlx::PgPool, ids: &[Uuid]) -> Result<HashMap<Uuid, Value>, ApiError> {
    let mut wanted = ids.to_vec();
    wanted.sort();
    wanted.dedup();
    if wanted.is_empty() {
        return Ok(HashMap::new());
    }
    let rows: Vec<(Uuid, String, Option<i64>, bool, bool, bool)> = sqlx::query_as(concat!(
        "SELECT u.id, u.name, (EXTRACT(EPOCH FROM u.avatar_at))::bigint, u.password_hash IS NOT NULL, ",
        crate::oauth::linked_sql!("u"),
        ", ",
        crate::about_blocks::has_page_sql!("u"),
        " FROM users u WHERE u.id = ANY($1)",
    ))
    .bind(&wanted)
    .fetch_all(db)
    .await?;
    let names: Vec<String> = rows.iter().filter(|row| row.3).map(|row| row.1.clone()).collect();
    let badges = crate::groups::badges_by_name(db, &names).await?;
    let mut out = HashMap::new();
    for (id, name, avatar, verified, linked, has_page) in rows {
        let groups = badges.get(&name).cloned().into_iter().collect::<Vec<_>>();
        out.insert(id, author_json(&name, avatar, verified, linked && verified, has_page, &groups));
    }
    for id in wanted {
        out.entry(id).or_insert_with(tombstone_author);
    }
    Ok(out)
}

async fn author_now(db: &sqlx::PgPool, show: bool, id: Option<Uuid>) -> Option<Value> {
    if !show {
        return None;
    }
    let Some(id) = id else { return Some(tombstone_author()) };
    match authors_of(db, &[id]).await {
        Ok(map) => Some(map.get(&id).cloned().unwrap_or_else(tombstone_author)),
        Err(e) => {
            log::warn!("board author: {e:?}");
            Some(tombstone_author())
        }
    }
}

struct HeldImage {
    id: Uuid,
    w: i32,
    h: i32,
    removed: bool,
    cover: Option<String>,
}

struct HeldAudio {
    id: Uuid,
    duration_ms: i32,
    peaks: Option<Vec<i16>>,
}

#[derive(sqlx::FromRow)]
pub(crate) struct HeldFile {
    pub(crate) id: Uuid,
    pub(crate) kind: String,
    pub(crate) mime: String,
    pub(crate) name: String,
    pub(crate) bytes: i32,
    pub(crate) pages: Option<i32>,
    pub(crate) video_id: Option<Uuid>,
    pub(crate) poster: Option<Uuid>,
    pub(crate) width: Option<i32>,
    pub(crate) height: Option<i32>,
    pub(crate) duration_ms: Option<i32>,
    pub(crate) removed: bool,
    pub(crate) cover: Option<String>,
}

const FILE_COLS: &str = concat!(
    "f.id, f.kind, f.mime, f.name, f.bytes, f.pages, f.video_id, f.poster, f.width, f.height, f.duration_ms,
    f.kind = 'video' AND EXISTS (SELECT 1 FROM media_removed r WHERE r.id IN (f.id, f.video_id, f.poster)) AS removed,
    (SELECT ",
    board_nsfw::cover_sql!("still", "(SELECT b.nsfw FROM board_posts bp JOIN board_threads bt ON bt.id = bp.thread_id JOIN boards b ON b.id = bt.board_id WHERE bp.id = f.post_id)"),
    " FROM chat_images still WHERE still.id = f.poster) AS cover",
);

fn aspect_of(w: i32, h: i32) -> Option<f64> {
    if w <= 0 || h <= 0 {
        return None;
    }
    Some((w as f64 / h as f64 * 1000.0).round() / 1000.0)
}

fn image_json(held: &HeldImage) -> Value {
    let id = held.id;
    let mut image = json!({
        "id": id,
        "src": format!("/api/chat-images/{id}"),
        "alt": "",
    });
    if let Some(aspect) = aspect_of(held.w, held.h) {
        image["aspect"] = json!(aspect);
    }
    if held.removed {
        image["removed"] = json!(true);
        return image;
    }
    board_nsfw::with_cover(image, "cover", held.cover.as_deref())
}

fn audio_json(audio: &HeldAudio) -> Value {
    let mut out = json!({
        "id": audio.id,
        "src": format!("/api/chat-audio/{}", audio.id),
        "durationMs": audio.duration_ms.max(0),
    });
    if let Some(peaks) = audio.peaks.as_deref().and_then(Peaks::of_kept) {
        out["peaks"] = serde_json::to_value(&peaks).unwrap_or(Value::Null);
    }
    out
}

pub(crate) fn file_json(file: &HeldFile) -> Value {
    let src = match file.video_id {
        Some(video) => format!("/api/chat-videos/{video}"),
        None => format!("/api/board-files/{}", file.id),
    };
    let mut out = json!({ "id": file.id, "kind": file.kind, "mime": file.mime, "name": file.name, "size": file.bytes, "src": src });
    if let Some(video) = file.video_id.filter(|_| file.removed || board_nsfw::veil(file.cover.as_deref()) != Veil::Withheld) {
        out["videoId"] = json!(video);
    }
    if let Some(pages) = file.pages {
        out["pages"] = json!(pages);
    }
    if let Some(poster) = file.poster {
        out["poster"] = json!(format!("/api/chat-images/{poster}"));
        out["posterId"] = json!(poster);
    }
    if let Some(w) = file.width {
        out["w"] = json!(w);
    }
    if let Some(h) = file.height {
        out["h"] = json!(h);
    }
    if let Some(ms) = file.duration_ms {
        out["durationMs"] = json!(ms);
    }
    if file.removed {
        out["name"] = json!("");
        out["removed"] = json!(true);
        return out;
    }
    board_nsfw::with_cover(out, "cover", file.cover.as_deref())
}

fn post_json(id: i64, anon: &str, text: &str, images: &[HeldImage], audio: Option<&HeldAudio>, file: Option<&HeldFile>, file_at: Option<i16>, reply_to: Option<i64>, reply: Option<&Value>, at: DateTime<Utc>, op: bool, author: Option<&Value>) -> Value {
    let mut post = json!({
        "id": id, "anon": anon, "text": text, "at": ms(at), "op": op,
        "images": images.iter().map(image_json).collect::<Vec<_>>(),
        "audio": audio.map(audio_json),
        "file": file.map(file_json),
        "fileAt": file.and(file_at),
        "replyTo": reply_to,
        "reply": reply,
    });
    if let Some(author) = author {
        post["author"] = author.clone();
    }
    post
}

struct ReplyTarget {
    anon: String,
    text: String,
    images: i64,
    audio: bool,
    file: bool,
    show: bool,
    author_id: Option<Uuid>,
}

async fn reply_targets(db: &sqlx::PgPool, ids: &[i64]) -> Result<HashMap<i64, ReplyTarget>, ApiError> {
    if ids.is_empty() {
        return Ok(HashMap::new());
    }
    let rows: Vec<(i64, String, String, i64, bool, bool, bool, Option<Uuid>)> = sqlx::query_as(
        "SELECT p.public_id, p.anon, left(p.body, 120),
                (SELECT count(*) FROM board_post_images i WHERE i.post_id = p.id),
                p.audio_id IS NOT NULL, EXISTS (SELECT 1 FROM board_post_files f WHERE f.post_id = p.id), p.as_account, p.author_id
         FROM board_posts p WHERE p.public_id = ANY($1)",
    )
    .bind(ids)
    .fetch_all(db)
    .await?;
    Ok(rows
        .into_iter()
        .map(|row| (row.0, ReplyTarget { anon: row.1, text: row.2, images: row.3, audio: row.4, file: row.5, show: row.6, author_id: row.7 }))
        .collect())
}

fn reply_json(id: i64, target: &ReplyTarget, authors: &HashMap<Uuid, Value>) -> Value {
    let mut reply = json!({
        "id": id,
        "anon": target.anon,
        "text": target.text,
        "images": target.images,
        "audio": target.audio,
        "file": target.file,
    });
    if let Some(author) = author_on(target.show, target.author_id, authors) {
        reply["author"] = author;
    }
    reply
}

async fn reply_of(db: &sqlx::PgPool, id: Option<i64>) -> Result<Option<Value>, ApiError> {
    let Some(id) = id else { return Ok(None) };
    let targets = reply_targets(db, &[id]).await?;
    let Some(target) = targets.get(&id) else { return Ok(None) };
    let ids: Vec<Uuid> = target.show.then_some(target.author_id).flatten().into_iter().collect();
    let authors = authors_of(db, &ids).await?;
    Ok(Some(reply_json(id, target, &authors)))
}

async fn pictures_of(db: &sqlx::PgPool, posts: &[Uuid]) -> Result<HashMap<Uuid, Vec<HeldImage>>, ApiError> {
    let rows: Vec<(Uuid, Uuid, Option<i32>, Option<i32>, bool, Option<String>)> = sqlx::query_as(concat!(
        "SELECT i.post_id, i.image_id, c.width, c.height, EXISTS (SELECT 1 FROM media_removed r WHERE r.id = i.image_id), ",
        board_nsfw::cover_sql!("c", "(SELECT b.nsfw FROM board_posts bp JOIN board_threads bt ON bt.id = bp.thread_id JOIN boards b ON b.id = bt.board_id WHERE bp.id = i.post_id)"),
        " FROM board_post_images i JOIN chat_images c ON c.id = i.image_id
         WHERE i.post_id = ANY($1)
         ORDER BY i.position",
    ))
    .bind(posts)
    .fetch_all(db)
    .await?;
    let mut map: HashMap<Uuid, Vec<HeldImage>> = HashMap::new();
    for (post, id, w, h, removed, cover) in rows {
        map.entry(post).or_default().push(HeldImage { id, w: w.unwrap_or(0), h: h.unwrap_or(0), removed, cover });
    }
    Ok(map)
}

async fn voices_of(db: &sqlx::PgPool, posts: &[Uuid]) -> Result<HashMap<Uuid, HeldAudio>, ApiError> {
    let rows: Vec<(Uuid, Uuid, i32, Option<Vec<i16>>)> = sqlx::query_as(
        "SELECT p.id, a.id, a.duration_ms, a.peaks FROM board_posts p JOIN chat_audio a ON a.id = p.audio_id WHERE p.id = ANY($1)",
    )
    .bind(posts)
    .fetch_all(db)
    .await?;
    Ok(rows.into_iter().map(|(post, id, duration_ms, peaks)| (post, HeldAudio { id, duration_ms, peaks })).collect())
}

async fn files_of(db: &sqlx::PgPool, posts: &[Uuid]) -> Result<HashMap<Uuid, (HeldFile, Option<i16>)>, ApiError> {
    let rows = sqlx::query(&format!("SELECT f.post_id, f.position, {FILE_COLS} FROM board_post_files f WHERE f.post_id = ANY($1)")).bind(posts).fetch_all(db).await?;
    let mut out = HashMap::new();
    for row in rows {
        out.insert(row.try_get("post_id")?, (HeldFile::from_row(&row)?, row.try_get("position")?));
    }
    Ok(out)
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
    #[serde(default)]
    image_ids: Vec<String>,
    audio_id: Option<String>,
    file_id: Option<String>,
    reply_to: Option<i64>,
    #[serde(default)]
    as_account: bool,
    #[serde(default)]
    as_name: Option<String>,
    continues: Option<String>,
    #[serde(default)]
    turnstile_token: Option<String>,
    #[serde(default)]
    order: Vec<String>,
    #[serde(default)]
    primary: Option<String>,
}

fn display_order(images: &[Uuid], file: Option<Uuid>, order: &[String], primary: Option<&str>) -> Result<Vec<Uuid>, ApiError> {
    let bad_order = || coded(StatusCode::BAD_REQUEST, "bad order", "bad_order");
    let chosen: Vec<Uuid> = images.iter().copied().chain(file).collect();
    let primary = match primary.map(str::trim).filter(|raw| !raw.is_empty()) {
        Some(raw) => Some(Uuid::parse_str(raw).ok().filter(|id| chosen.contains(id)).ok_or_else(|| coded(StatusCode::BAD_REQUEST, "bad primary", "bad_primary"))?),
        None => None,
    };
    if order.is_empty() {
        return Ok(primary.into_iter().chain(chosen.into_iter().filter(|id| Some(*id) != primary)).collect());
    }
    let mut out = Vec::with_capacity(order.len());
    for raw in order {
        let id = Uuid::parse_str(raw.trim()).map_err(|_| bad_order())?;
        if !chosen.contains(&id) || out.contains(&id) {
            return Err(bad_order());
        }
        out.push(id);
    }
    if out.len() != chosen.len() {
        return Err(bad_order());
    }
    Ok(out)
}

fn placed(display: &[Uuid], file: Option<Uuid>) -> (Vec<Uuid>, Option<i16>) {
    let images = display.iter().copied().filter(|id| Some(*id) != file).collect();
    let file_at = file.and_then(|file| display.iter().position(|id| *id == file)).map(|at| at as i16);
    (images, file_at)
}

fn laid_out(images: Vec<Uuid>, file: Option<Uuid>, order: &[String], primary: Option<&str>) -> Result<(Vec<Uuid>, Option<i16>), ApiError> {
    let display = display_order(&images, file, order, primary)?;
    Ok(placed(&display, file))
}

async fn open_thread(State(s): State<AppState>, headers: HeaderMap, Path(slug): Path<String>, Me(me): Me, Json(body): Json<WriteBody>) -> Result<Response, ApiError> {
    let show = posting_as(body.as_account, body.as_name.as_deref(), me.as_ref().map(|me| me.name.as_str()))?;
    let ip = auth::client_ip(&headers);
    if me.is_none() {
        gate_out(&s, &headers, &ip, body.turnstile_token.as_deref()).await?;
    }
    let idem = send_once::header(&headers)?;
    let poster = sender_of(&headers, me.as_ref(), idem.as_deref())?;
    let cookie = poster.set_cookie.clone();
    let key = idem_key(&poster.hash, "thread", idem.as_deref());
    let made = write_once(&s, key, write_thread(s.clone(), headers, slug, poster, ip, show, body)).await?;
    Ok(private_json(StatusCode::CREATED, made, cookie))
}

async fn write_thread(s: AppState, headers: HeaderMap, slug: String, poster: Poster, ip: String, show: bool, body: WriteBody) -> Result<Value, ApiError> {
    let subject = post_text::clean(&body.subject.unwrap_or_default());
    let subject = subject.trim();
    if subject.is_empty() || subject.chars().count() > SUBJECT_MAX {
        return Err(coded(StatusCode::BAD_REQUEST, "bad subject", "bad_subject"));
    }
    let images = chosen_images(body.image_id, body.image_ids)?;
    let audio = chosen_audio(body.audio_id)?;
    let file = chosen_file(body.file_id)?;
    let (images, file_at) = laid_out(images, file, &body.order, body.primary.as_deref())?;
    if images.is_empty() && file.is_none() {
        return Err(coded(StatusCode::BAD_REQUEST, "image or video required", "image_required"));
    }
    let text = post_text::clean(&body.text.unwrap_or_default());
    let board = load_board(&s, &slug, false).await?;
    text_ok(&text, board.1.post_max, true)?;
    if board_flag(&s, board.0, "site_mods_only").await? && !crate::debug::is_admin(&s, &headers).await? {
        return Err(coded(StatusCode::FORBIDDEN, "mods only", "mods_only"));
    }
    auth::limit(&s, &format!("rl:board:thread:who:{}", hex_of(&poster.hash)), 600, 2, "slow down").await?;
    auth::limit(&s, &format!("rl:board:thread:ip:{}", crate::ratelimit::counted_as(&ip)), 600, 4, "slow down").await?;
    banned(&s, poster.account, &poster.hash, &ip).await?;
    let net = crate::net_hash::net_hash(&s.db, &ip).await?;
    let mut tx = s.db.begin().await?;
    let nsfw: bool = sqlx::query_scalar("SELECT nsfw FROM boards WHERE id = $1 FOR UPDATE").bind(board.0).fetch_one(&mut *tx).await?;
    let held = claim_images(&mut tx, &images, &slug, &poster.hash, nsfw).await?;
    let voice = match audio {
        Some(id) => Some(claim_audio(&mut tx, id, &slug, &poster.hash).await?),
        None => None,
    };
    let video_poster = match file {
        Some(id) if file_at == Some(0) => {
            let held = hold_file(&mut tx, id, &poster.hash, nsfw).await?;
            held.poster.filter(|_| held.kind == "video")
        }
        _ => None,
    };
    let (bump_limit, auto_archive): (i32, bool) = sqlx::query_as("SELECT bump_limit, auto_archive FROM boards WHERE id = $1").bind(board.0).fetch_one(&mut *tx).await?;
    let lead = lead_of(&held, file_at, video_poster);
    if lead.is_none() {
        return Err(coded(StatusCode::BAD_REQUEST, "image or video required", "image_required"));
    }
    let (thread_id, thread_slug) = insert_thread(&mut tx, board.0, subject, poster.account, &poster.hash, bump_limit, auto_archive, &excerpt_of(&text), lead, held.len() as i32).await?;
    let anon = ensure_anon(&mut tx, thread_id, &poster.hash).await?;
    let saved = save_post(&mut tx, thread_id, poster.account, &poster.hash, &anon, true, &text, &net, show, &held, lead, voice.as_ref(), None).await?;
    let public_id = saved.public_id;
    let attached = match file {
        Some(id) => Some(claim_file(&mut tx, id, saved.id, file_at, &slug, &poster.hash, nsfw).await?),
        None => None,
    };
    sqlx::query("UPDATE board_threads SET last_public_id = $2 WHERE id = $1").bind(thread_id).bind(public_id).execute(&mut *tx).await?;
    if let Some(continues) = body.continues.as_deref() {
        link_parent(&mut tx, &slug, continues, thread_id).await?;
    }
    let displaced = prune(&mut tx, board.0).await?;
    tx.commit().await?;
    publish_pruned(&s, &slug, &displaced, None).await;
    let author = author_now(&s.db, show, poster.account).await;
    let post = post_json(public_id, &anon, &text, &held, voice.as_ref(), attached.as_ref(), file_at, None, None, saved.at, true, author.as_ref());
    let made = json!({ "thread": { "slug": thread_slug, "subject": subject, "posts": [post.clone()] }, "post": post.clone() });
    publish(&s, "board_feed", &slug, &thread_slug, feed_event(public_id, &slug, &thread_slug, subject, "thread", &text, &held, voice.as_ref(), attached.as_ref(), file_at, None, None, saved.at, false, false, author.as_ref())).await;
    publish(&s, "board_post", &slug, &thread_slug, json!({ "board": slug, "slug": thread_slug, "post": post, "closed": false, "sunk": false })).await;
    board_cards::of_a_new_post(&s, public_id, &text, &ip).await;
    publish_counts(&s, &slug).await;
    Ok(made)
}

async fn reply(State(s): State<AppState>, headers: HeaderMap, Path((slug, thread)): Path<(String, String)>, Me(me): Me, Json(body): Json<WriteBody>) -> Result<Response, ApiError> {
    let show = posting_as(body.as_account, body.as_name.as_deref(), me.as_ref().map(|me| me.name.as_str()))?;
    let ip = auth::client_ip(&headers);
    if me.is_none() {
        gate_out(&s, &headers, &ip, body.turnstile_token.as_deref()).await?;
    }
    let idem = send_once::header(&headers)?;
    let poster = sender_of(&headers, me.as_ref(), idem.as_deref())?;
    let cookie = poster.set_cookie.clone();
    let key = idem_key(&poster.hash, "reply", idem.as_deref());
    let made = write_once(&s, key, write_reply(s.clone(), slug, thread, poster, ip, show, body)).await?;
    Ok(private_json(StatusCode::CREATED, made, cookie))
}

async fn write_reply(s: AppState, slug: String, thread: String, poster: Poster, ip: String, show: bool, body: WriteBody) -> Result<Value, ApiError> {
    let found = find_thread(&s, &slug, &thread).await?;
    if found.archived || found.locked || found.board_archived {
        return Err(coded(StatusCode::CONFLICT, "comments closed", "comments_closed"));
    }
    let text = post_text::clean(&body.text.unwrap_or_default());
    let images = chosen_images(body.image_id, body.image_ids)?;
    let audio = chosen_audio(body.audio_id)?;
    let file = chosen_file(body.file_id)?;
    let (images, file_at) = laid_out(images, file, &body.order, body.primary.as_deref())?;
    let reply_to = match body.reply_to {
        Some(id) if id > 0 => {
            let hit: Option<i64> = sqlx::query_scalar("SELECT public_id FROM board_posts WHERE thread_id = $1 AND public_id = $2").bind(found.id).bind(id).fetch_optional(&s.db).await?;
            Some(hit.ok_or_else(|| coded(StatusCode::BAD_REQUEST, "no such post", "reply_missing"))?)
        }
        Some(_) => return Err(coded(StatusCode::BAD_REQUEST, "no such post", "reply_missing")),
        None => None,
    };
    text_ok(&text, found.post_max, !images.is_empty() || audio.is_some() || file.is_some())?;
    banned(&s, poster.account, &poster.hash, &ip).await?;
    auth::limit(&s, &format!("rl:board:reply:who:{}", hex_of(&poster.hash)), 60, 6, "slow down").await?;
    auth::limit(&s, &format!("rl:board:reply:ip:{}", crate::ratelimit::counted_as(&ip)), 60, 10, "slow down").await?;
    auth::limit(&s, &format!("rl:board:reply:thread:{}:{}", crate::ratelimit::counted_as(&ip), found.id), 60, 4, "slow down").await?;
    let net = crate::net_hash::net_hash(&s.db, &ip).await?;
    let mut tx = s.db.begin().await?;
    let (board_open, nsfw): (bool, bool) = sqlx::query_as("SELECT archived_at IS NULL, nsfw FROM boards WHERE id = $1 FOR UPDATE").bind(found.board_id).fetch_one(&mut *tx).await?;
    if !board_open {
        return Err(coded(StatusCode::CONFLICT, "comments closed", "comments_closed"));
    }
    let open: Option<(Option<DateTime<Utc>>, Option<DateTime<Utc>>)> =
        sqlx::query_as("SELECT archived_at, locked_at FROM board_threads WHERE id = $1 FOR UPDATE").bind(found.id).fetch_optional(&mut *tx).await?;
    if open.is_none_or(|(archived, locked)| archived.is_some() || locked.is_some()) {
        return Err(coded(StatusCode::CONFLICT, "comments closed", "comments_closed"));
    }
    let held = claim_images(&mut tx, &images, &slug, &poster.hash, nsfw).await?;
    let voice = match audio {
        Some(id) => Some(claim_audio(&mut tx, id, &slug, &poster.hash).await?),
        None => None,
    };
    let anon = ensure_anon(&mut tx, found.id, &poster.hash).await?;
    if let Some(id) = reply_to {
        let still: Option<i64> = sqlx::query_scalar("SELECT public_id FROM board_posts WHERE thread_id = $1 AND public_id = $2").bind(found.id).bind(id).fetch_optional(&mut *tx).await?;
        if still.is_none() {
            return Err(coded(StatusCode::BAD_REQUEST, "no such post", "reply_missing"));
        }
    }
    let saved = save_post(&mut tx, found.id, poster.account, &poster.hash, &anon, false, &text, &net, show, &held, held.first().map(|image| image.id), voice.as_ref(), reply_to).await?;
    let public_id = saved.public_id;
    let attached = match file {
        Some(id) => Some(claim_file(&mut tx, id, saved.id, file_at, &slug, &poster.hash, nsfw).await?),
        None => None,
    };
    let bumped: (bool, bool) = sqlx::query_as(
        "UPDATE board_threads SET
            reply_count = reply_count + 1,
            image_count = image_count + $2,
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
    .bind(held.len() as i32)
    .bind(public_id)
    .fetch_one(&mut *tx)
    .await?;
    tx.commit().await?;
    let author = author_now(&s.db, show, poster.account).await;
    let reply = reply_of(&s.db, reply_to).await.unwrap_or_else(|e| {
        log::warn!("board reply quote: {e:?}");
        None
    });
    let post = post_json(public_id, &anon, &text, &held, voice.as_ref(), attached.as_ref(), file_at, reply_to, reply.as_ref(), saved.at, false, author.as_ref());
    let made = json!({ "post": post.clone(), "closed": bumped.0, "sunk": bumped.1 });
    publish(&s, "board_feed", &slug, &thread, feed_event(public_id, &slug, &thread, &found.subject, "reply", &text, &held, voice.as_ref(), attached.as_ref(), file_at, reply_to, reply.as_ref(), saved.at, bumped.0, bumped.1, author.as_ref())).await;
    publish(&s, "board_post", &slug, &thread, json!({ "board": slug, "slug": thread, "post": post, "closed": bumped.0, "sunk": bumped.1 })).await;
    board_cards::of_a_new_post(&s, public_id, &text, &ip).await;
    if bumped.0 || bumped.1 {
        publish(&s, "board_thread_state", &slug, &thread, json!({ "board": slug, "slug": thread, "archived": bumped.0, "closed": bumped.0, "sunk": bumped.1, "sticky": found.sticky })).await;
    }
    publish_counts(&s, &slug).await;
    Ok(made)
}

fn lead_of(images: &[HeldImage], file_at: Option<i16>, video_poster: Option<Uuid>) -> Option<Uuid> {
    let image = images.first().map(|image| image.id);
    if file_at == Some(0) { video_poster.or(image) } else { image.or(video_poster) }
}

fn feed_event(id: i64, board: &str, slug: &str, subject: &str, kind: &str, text: &str, images: &[HeldImage], audio: Option<&HeldAudio>, file: Option<&HeldFile>, file_at: Option<i16>, reply_to: Option<i64>, reply: Option<&Value>, at: DateTime<Utc>, closed: bool, sunk: bool, author: Option<&Value>) -> Value {
    let text: String = text.chars().take(280).collect();
    let mut event = json!({
        "postId": id, "board": board, "slug": slug, "subject": subject, "kind": kind, "text": text,
        "images": images.iter().map(image_json).collect::<Vec<_>>(),
        "audio": audio.map(audio_json),
        "file": file.map(file_json),
        "fileAt": file.and(file_at),
        "replyTo": reply_to,
        "reply": reply,
        "at": ms(at), "closed": closed, "sunk": sunk,
    });
    if let Some(author) = author {
        event["author"] = author.clone();
    }
    event
}

async fn claim_image(tx: &mut Transaction<'_, Postgres>, id: Uuid, channel: &str, hash: &[u8], nsfw: bool) -> Result<HeldImage, ApiError> {
    #[allow(clippy::type_complexity)]
    let row: Option<(Option<String>, Option<String>, Option<Vec<u8>>, Option<DateTime<Utc>>, Option<i32>, Option<i32>, Option<String>)> = sqlx::query_as(concat!(
        "SELECT c.posted_kind, c.intended_kind, c.claim_poster_hash, c.claim_expires_at, c.width, c.height, ",
        board_nsfw::held_cover!("c"),
        " FROM chat_images c WHERE c.id = $1 FOR UPDATE",
    ))
    .bind(id)
    .fetch_optional(&mut **tx)
    .await?;
    let Some((posted, intended, claim, exp, w, h, cover)) = row else { return Err(coded(StatusCode::NOT_FOUND, "no such image", "image_missing")) };
    if claim.as_deref() != Some(hash) {
        return Err(coded(StatusCode::FORBIDDEN, "not your image", "image_not_yours"));
    }
    if intended.as_deref() != Some("board") || posted.is_some() || exp.is_none_or(|t| t <= Utc::now()) {
        return Err(coded(StatusCode::CONFLICT, "image already used", "image_used"));
    }
    if cover.is_some() && !nsfw {
        return Err(moderate::no_nsfw());
    }
    let n = sqlx::query(
        "UPDATE chat_images SET posted_kind = 'public', posted_channel = $2, posted_at = now()
         WHERE id = $1 AND posted_kind IS NULL AND intended_kind = 'board' AND claim_poster_hash = $3 AND claim_expires_at > now() AND NOT EXISTS (SELECT 1 FROM media_removed r WHERE r.id = $1)",
    )
    .bind(id)
    .bind(channel)
    .bind(hash)
    .execute(&mut **tx)
    .await?
    .rows_affected();
    if n != 1 {
        return Err(coded(StatusCode::CONFLICT, "image already used", "image_used"));
    }
    Ok(HeldImage { id, w: w.unwrap_or(0), h: h.unwrap_or(0), removed: false, cover })
}

async fn claim_images(tx: &mut Transaction<'_, Postgres>, ids: &[Uuid], channel: &str, hash: &[u8], nsfw: bool) -> Result<Vec<HeldImage>, ApiError> {
    if ids.len() > 1 {
        sqlx::query("SELECT 1 FROM chat_images WHERE id = ANY($1) AND claim_poster_hash = $2 ORDER BY id FOR UPDATE").bind(ids).bind(hash).execute(&mut **tx).await?;
    }
    let mut out = Vec::with_capacity(ids.len());
    for id in ids {
        out.push(claim_image(tx, *id, channel, hash, nsfw).await?);
    }
    Ok(out)
}

async fn claim_audio(tx: &mut Transaction<'_, Postgres>, id: Uuid, channel: &str, hash: &[u8]) -> Result<HeldAudio, ApiError> {
    let row: Option<(Option<String>, Option<String>, Option<Vec<u8>>, Option<DateTime<Utc>>, i32, Option<Vec<i16>>)> = sqlx::query_as(
        "SELECT posted_kind, intended_kind, claim_poster_hash, claim_expires_at, duration_ms, peaks FROM chat_audio WHERE id = $1 FOR UPDATE",
    )
    .bind(id)
    .fetch_optional(&mut **tx)
    .await?;
    let Some((posted, intended, claim, exp, duration_ms, peaks)) = row else { return Err(coded(StatusCode::NOT_FOUND, "no such voice", "audio_missing")) };
    if claim.as_deref() != Some(hash) {
        return Err(coded(StatusCode::FORBIDDEN, "not your voice", "audio_not_yours"));
    }
    if intended.as_deref() != Some("board") || posted.is_some() || exp.is_none_or(|t| t <= Utc::now()) {
        return Err(coded(StatusCode::CONFLICT, "voice already used", "audio_used"));
    }
    let n = sqlx::query(
        "UPDATE chat_audio SET posted_kind = 'public', posted_channel = $2, posted_at = now()
         WHERE id = $1 AND posted_kind IS NULL AND intended_kind = 'board' AND claim_poster_hash = $3 AND claim_expires_at > now() AND NOT EXISTS (SELECT 1 FROM media_removed r WHERE r.id = $1)",
    )
    .bind(id)
    .bind(channel)
    .bind(hash)
    .execute(&mut **tx)
    .await?
    .rows_affected();
    if n != 1 {
        return Err(coded(StatusCode::CONFLICT, "voice already used", "audio_used"));
    }
    Ok(HeldAudio { id, duration_ms, peaks })
}

async fn hold_file(tx: &mut Transaction<'_, Postgres>, id: Uuid, hash: &[u8], nsfw: bool) -> Result<HeldFile, ApiError> {
    let row = sqlx::query(&format!("SELECT {FILE_COLS}, f.posted_at, f.claim_poster_hash, f.claim_expires_at FROM board_post_files f WHERE f.id = $1 FOR UPDATE"))
        .bind(id)
        .fetch_optional(&mut **tx)
        .await?;
    let Some(row) = row else { return Err(coded(StatusCode::NOT_FOUND, "no such file", "file_missing")) };
    let posted: Option<DateTime<Utc>> = row.try_get("posted_at")?;
    let claim: Option<Vec<u8>> = row.try_get("claim_poster_hash")?;
    let exp: Option<DateTime<Utc>> = row.try_get("claim_expires_at")?;
    if claim.as_deref() != Some(hash) {
        return Err(coded(StatusCode::FORBIDDEN, "not your file", "file_not_yours"));
    }
    if posted.is_some() || exp.is_none_or(|t| t <= Utc::now()) {
        return Err(coded(StatusCode::CONFLICT, "file already used", "file_used"));
    }
    let mut file = HeldFile::from_row(&row)?;
    file.cover = sqlx::query_scalar(concat!("SELECT ", board_nsfw::held_cover!("c"), " FROM chat_images c WHERE c.id = $1")).bind(file.poster).fetch_optional(&mut **tx).await?.flatten();
    if file.cover.is_some() && !nsfw {
        return Err(moderate::no_nsfw());
    }
    Ok(file)
}

async fn claim_file(tx: &mut Transaction<'_, Postgres>, id: Uuid, post: Uuid, position: Option<i16>, channel: &str, hash: &[u8], nsfw: bool) -> Result<HeldFile, ApiError> {
    let file = hold_file(tx, id, hash, nsfw).await?;
    let n = sqlx::query(
        "UPDATE board_post_files SET post_id = $2, posted_at = now(), position = $4
         WHERE id = $1 AND posted_at IS NULL AND post_id IS NULL AND claim_poster_hash = $3 AND claim_expires_at > now() AND NOT EXISTS (SELECT 1 FROM media_removed r WHERE r.id = $1)",
    )
    .bind(id)
    .bind(post)
    .bind(hash)
    .bind(position)
    .execute(&mut **tx)
    .await?
    .rows_affected();
    if n != 1 {
        return Err(coded(StatusCode::CONFLICT, "file already used", "file_used"));
    }
    if let Some(video) = file.video_id {
        let n = sqlx::query("UPDATE chat_videos SET posted_kind = 'public', posted_channel = $2, posted_at = now() WHERE id = $1 AND posted_kind IS NULL")
            .bind(video)
            .bind(channel)
            .execute(&mut **tx)
            .await?
            .rows_affected();
        if n != 1 {
            return Err(coded(StatusCode::CONFLICT, "file already used", "file_used"));
        }
        sqlx::query("UPDATE chat_images SET posted_kind = 'public', posted_channel = $2, posted_at = now() WHERE id = $1 AND posted_kind IS NULL")
            .bind(file.poster)
            .bind(channel)
            .execute(&mut **tx)
            .await?;
    }
    Ok(file)
}

struct SavedPost {
    id: Uuid,
    public_id: i64,
    at: DateTime<Utc>,
}

async fn save_post(tx: &mut Transaction<'_, Postgres>, thread: Uuid, author: Option<Uuid>, poster: &[u8], anon: &str, op: bool, text: &str, net: &Option<String>, show: bool, images: &[HeldImage], lead: Option<Uuid>, audio: Option<&HeldAudio>, reply_to: Option<i64>) -> Result<SavedPost, ApiError> {
    let row: (Uuid, i64, DateTime<Utc>) = sqlx::query_as(
        "INSERT INTO board_posts (thread_id, author_id, poster_hash, anon, is_op, body, image_id, audio_id, net_hash, as_account, reply_to)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id, public_id, created_at",
    )
    .bind(thread)
    .bind(author)
    .bind(poster)
    .bind(anon)
    .bind(op)
    .bind(text)
    .bind(lead)
    .bind(audio.map(|audio| audio.id))
    .bind(net)
    .bind(show)
    .bind(reply_to)
    .fetch_one(&mut **tx)
    .await?;
    for (position, image) in images.iter().enumerate() {
        sqlx::query("INSERT INTO board_post_images (post_id, image_id, position) VALUES ($1, $2, $3)")
            .bind(row.0)
            .bind(image.id)
            .bind(position as i16)
            .execute(&mut **tx)
            .await?;
    }
    Ok(SavedPost { id: row.0, public_id: row.1, at: row.2 })
}

fn chosen_images(one: Option<String>, many: Vec<String>) -> Result<Vec<Uuid>, ApiError> {
    let raw = if many.is_empty() { one.into_iter().collect::<Vec<_>>() } else { many };
    if raw.len() > chat::MAX_IMAGES {
        return Err(coded(StatusCode::BAD_REQUEST, "too many images", "too_many_images"));
    }
    let mut out = Vec::new();
    for raw in raw {
        let Ok(id) = Uuid::parse_str(raw.trim()) else { return Err(coded(StatusCode::BAD_REQUEST, "bad image", "bad_image")) };
        if !out.contains(&id) {
            out.push(id);
        }
    }
    Ok(out)
}

fn chosen_file(raw: Option<String>) -> Result<Option<Uuid>, ApiError> {
    let Some(raw) = raw.map(|raw| raw.trim().to_owned()).filter(|raw| !raw.is_empty()) else { return Ok(None) };
    Uuid::parse_str(&raw).map(Some).map_err(|_| coded(StatusCode::BAD_REQUEST, "bad file", "bad_file"))
}

fn chosen_audio(raw: Option<String>) -> Result<Option<Uuid>, ApiError> {
    let Some(raw) = raw.map(|raw| raw.trim().to_owned()).filter(|raw| !raw.is_empty()) else { return Ok(None) };
    Uuid::parse_str(&raw).map(Some).map_err(|_| coded(StatusCode::BAD_REQUEST, "bad voice", "bad_audio"))
}

async fn ensure_anon(tx: &mut Transaction<'_, Postgres>, thread: Uuid, hash: &[u8]) -> Result<String, ApiError> {
    let existing: Option<String> = sqlx::query_scalar("SELECT anon FROM board_anons WHERE thread_id = $1 AND poster_hash = $2").bind(thread).bind(hash).fetch_optional(&mut **tx).await?;
    if let Some(anon) = existing {
        return Ok(anon);
    }
    let key = key_env("BOARD_ANON_KEY")?;
    for n in 0..8u8 {
        let anon = anon_hex(&key, thread, hash, n);
        let made: Option<String> = sqlx::query_scalar("INSERT INTO board_anons (thread_id, poster_hash, anon) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING RETURNING anon")
            .bind(thread)
            .bind(hash)
            .bind(&anon)
            .fetch_optional(&mut **tx)
            .await?;
        if let Some(anon) = made {
            return Ok(anon);
        }
        let raced: Option<String> = sqlx::query_scalar("SELECT anon FROM board_anons WHERE thread_id = $1 AND poster_hash = $2").bind(thread).bind(hash).fetch_optional(&mut **tx).await?;
        if let Some(anon) = raced {
            return Ok(anon);
        }
    }
    Err(coded(StatusCode::CONFLICT, "anon collision", "anon_collision"))
}

async fn prune(tx: &mut Transaction<'_, Postgres>, board: Uuid) -> Result<Vec<(String, bool, bool)>, ApiError> {
    let cap: i32 = sqlx::query_scalar("SELECT slot_cap FROM boards WHERE id = $1").bind(board).fetch_one(&mut **tx).await?;
    let gone: Vec<(String, bool, bool)> = sqlx::query_as(
        "UPDATE board_threads SET archived_at = clock_timestamp(), archive_reason = 'cap'
         WHERE board_id = $1 AND archived_at IS NULL AND id IN (
           SELECT id FROM board_threads WHERE board_id = $1 AND archived_at IS NULL
           ORDER BY sticky DESC, sunk ASC, bumped_at DESC, id DESC OFFSET $2
         )
         RETURNING slug, sunk, sticky",
    )
    .bind(board)
    .bind(cap)
    .fetch_all(&mut **tx)
    .await?;
    Ok(gone)
}

async fn publish_pruned(s: &AppState, board_slug: &str, displaced: &[(String, bool, bool)], skip_slug: Option<&str>) {
    for (slug, sunk, sticky) in displaced.iter().filter(|(slug, _, _)| Some(slug.as_str()) != skip_slug) {
        publish(s, "board_thread_state", board_slug, slug, json!({ "board": board_slug, "slug": slug, "archived": true, "closed": true, "sunk": sunk, "sticky": sticky })).await;
    }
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

async fn insert_thread(tx: &mut Transaction<'_, Postgres>, board: Uuid, subject: &str, author: Option<Uuid>, poster: &[u8], bump_limit: i32, auto_archive: bool, excerpt: &str, image: Option<Uuid>, images: i32) -> Result<(Uuid, String), ApiError> {
    for _ in 0..SLUG_TRIES {
        let thread_slug = thread_slug(subject);
        let inserted: Option<Uuid> = sqlx::query_scalar(
            "INSERT INTO board_threads (board_id, slug, subject, author_id, poster_hash, bump_limit, auto_archive, op_excerpt, thumb_image_id, image_count)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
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
        .bind(images)
        .fetch_optional(&mut **tx)
        .await?;
        if let Some(id) = inserted {
            return Ok((id, thread_slug));
        }
    }
    Err(coded(StatusCode::CONFLICT, "could not open", "slug_collision"))
}

fn idem_key(hash: &[u8], kind: &str, key: Option<&str>) -> Option<String> {
    key.map(|key| format!("board:idem:{}:{kind}:{key}", hex_of(hash)))
}

async fn write_once<F>(s: &AppState, key: Option<String>, write: F) -> Result<Value, ApiError>
where
    F: std::future::Future<Output = Result<Value, ApiError>> + Send + 'static,
{
    write_claimed(s, key, send_once::BUSY_SECS, write).await
}

async fn write_claimed<F>(s: &AppState, key: Option<String>, busy_secs: u64, write: F) -> Result<Value, ApiError>
where
    F: std::future::Future<Output = Result<Value, ApiError>> + Send + 'static,
{
    let write = |saved: Saved| async move {
        let made = write.await?;
        saved.keep(&made).await;
        Ok(made)
    };
    send_once::once_in(busy_secs, &s.redis, key, |made| std::future::ready(Ok(Some(made))), write).await
}

pub(crate) async fn publish(s: &AppState, kind: &str, board: &str, slug: &str, data: Value) {
    crate::presence::publish(
        &mut s.redis.clone(),
        &[("type", kind.into()), ("name", board.into()), ("board", board.into()), ("slug", slug.into()), ("data", data.to_string())],
    )
    .await;
}

pub(crate) struct CheckedPicture {
    pub(crate) bytes: Vec<u8>,
    pub(crate) sha: String,
    pub(crate) passed: moderate::Passed,
}

pub(crate) async fn picture_sent(route: &'static str, file: Counted) -> Result<Bytes, ApiError> {
    match crate::timings::received("POST", route, file.all()).await {
        Ok(body) => Ok(body),
        Err(BytesRejection::FailedToBufferBody(FailedToBufferBody::LengthLimitError(_))) => Err(ApiError::new(StatusCode::PAYLOAD_TOO_LARGE, "image too big")),
        Err(_) => Err(coded(StatusCode::BAD_REQUEST, "bad body", "bad_body")),
    }
}

pub(crate) async fn checked_picture(s: &AppState, kind: UploadKind, who: Option<Uuid>, ip: Option<&str>, body: Bytes) -> Result<CheckedPicture, ApiError> {
    let bytes = prepare(body).await?.bytes;
    let sha = media::sha256_hex(&bytes);
    if moderate::known_bad(&s.db, &sha).await? {
        return Err(coded(StatusCode::UNPROCESSABLE_ENTITY, "image was refused", "image_refused"));
    }
    let passed = moderate::check(s, moderate::Upload { kind, who, ip, mime: pictures::WEBP, key: None, sha: Some(&sha) }, &bytes).await?;
    if ((passed.nsfw || passed.graphic) && moderate::policy(kind).block_sexual) || (moderate::enabled() && !passed.checked) {
        return Err(coded(StatusCode::UNPROCESSABLE_ENTITY, "image was refused", "image_refused"));
    }
    Ok(CheckedPicture { bytes, sha, passed })
}

async fn upload_image(State(s): State<AppState>, headers: HeaderMap, Me(me): Me, req: Request) -> Result<Response, ApiError> {
    let ip = auth::client_ip(&headers);
    if me.is_none() {
        gate_out(&s, &headers, &ip, turnstile_header(&headers)).await?;
    }
    let poster = poster_from(&headers, me.as_ref(), true)?.ok_or_else(|| coded(StatusCode::SERVICE_UNAVAILABLE, "boards keys missing", "boards_unconfigured"))?;
    let nsfw = board_nsfw::named_board_takes(&s.db, req.uri().query()).await?;
    let (file, _place) = Arriving(req).counted(&crate::encoding::sender(poster.account, &ip)).await?;
    let body = picture_sent("/api/board-images", file).await?;
    if pictures::format_of(&body).is_none() {
        return Err(coded(StatusCode::BAD_REQUEST, "not a picture", "not_a_picture"));
    }
    banned(&s, poster.account, &poster.hash, &ip).await?;
    auth::limit(&s, &format!("rl:board:image:who:{}", hex_of(&poster.hash)), 600, 10, "slow down").await?;
    auth::limit(&s, &format!("rl:board:image:ip:{}", crate::ratelimit::counted_as(&ip)), 600, 10, "slow down").await?;
    let CheckedPicture { bytes, sha, passed } = checked_picture(&s, UploadKind::BoardImage { nsfw }, poster.account, Some(&ip), body).await?;
    let cover = board_nsfw::cover_of(passed, &bytes).await;
    let id = fresh_id();
    let key = chat_images::key_of(id, pictures::WEBP);
    s3::put(&s.s3, &key, &bytes, pictures::WEBP).await.map_err(|_| ApiError::new(StatusCode::BAD_GATEWAY, "could not save the picture"))?;
    let size = pictures::dimensions(&bytes);
    let net = crate::net_hash::net_hash(&s.db, &ip).await?;
    let saved = sqlx::query(
        "INSERT INTO chat_images (id, mime, created_by, sha256, nsfw, graphic, moderated, width, height, intended_kind, claim_poster_hash, claim_net_hash, claim_expires_at, bytes, cover)
         VALUES ($1, $2, $3, $4, $12, $13, $5, $6, $7, 'board', $8, $9, now() + make_interval(mins => $10), $11, $14)",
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
    .bind(chat_images::weight_of(bytes.len()))
    .bind(passed.nsfw)
    .bind(passed.graphic)
    .bind(&cover)
    .execute(&s.db)
    .await;
    if let Err(e) = saved {
        let _ = s3::delete(&s.s3, &key).await;
        return Err(e.into());
    }
    moderate::set_key(&s.db, passed.row, &key).await;
    let mut body = json!({ "id": id });
    if let Some((w, h)) = size {
        if let Some(aspect) = aspect_of(w as i32, h as i32) {
            body["aspect"] = json!(aspect);
        }
    }
    let body = board_nsfw::with_cover(body, "cover", cover.as_deref());
    Ok(private_json(StatusCode::CREATED, body, poster.set_cookie))
}

async fn upload_audio(State(s): State<AppState>, headers: HeaderMap, Me(me): Me, req: Request) -> Result<Response, ApiError> {
    let peaks = chat_audio::peaks_of(req.uri().query()).map_err(|_| coded(StatusCode::BAD_REQUEST, "bad waveform", "bad_peaks"))?;
    let ip = auth::client_ip(&headers);
    if me.is_none() {
        gate_out(&s, &headers, &ip, turnstile_header(&headers)).await?;
    }
    let poster = poster_from(&headers, me.as_ref(), true)?.ok_or_else(|| coded(StatusCode::SERVICE_UNAVAILABLE, "boards keys missing", "boards_unconfigured"))?;
    let (file, _place) = Arriving(req).counted(&crate::encoding::sender(poster.account, &ip)).await?;
    let body = match file.all().await {
        Ok(body) => body,
        Err(BytesRejection::FailedToBufferBody(FailedToBufferBody::LengthLimitError(_))) => return Err(ApiError::new(StatusCode::PAYLOAD_TOO_LARGE, "voice message too big. 2 mb at most")),
        Err(_) => return Err(coded(StatusCode::BAD_REQUEST, "bad body", "bad_body")),
    };
    banned(&s, poster.account, &poster.hash, &ip).await?;
    auth::limit(&s, &format!("rl:board:audio:who:{}", hex_of(&poster.hash)), 600, 10, "slow down").await?;
    auth::limit(&s, &format!("rl:board:audio:ip:{}", crate::ratelimit::counted_as(&ip)), 600, 10, "slow down").await?;
    let ready = chat_audio::ingest(&s, "board", &crate::encoding::sender(poster.account, &ip), None, body).await?;
    let id = fresh_id();
    let key = chat_audio::key_of(id, ready.mime);
    s3::put(&s.s3, &key, &ready.audio, ready.mime).await.map_err(|_| ApiError::new(StatusCode::BAD_GATEWAY, "could not save the voice message"))?;
    let net = crate::net_hash::net_hash(&s.db, &ip).await?;
    let saved = sqlx::query(
        "INSERT INTO chat_audio (id, mime, bytes, duration_ms, created_by, sha256, peaks, intended_kind, claim_poster_hash, claim_net_hash, claim_expires_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'board', $8, $9, now() + make_interval(mins => $10))",
    )
    .bind(id)
    .bind(ready.mime)
    .bind(ready.audio.len() as i32)
    .bind(ready.duration_ms as i32)
    .bind(poster.account)
    .bind(media::sha256_hex(&ready.audio))
    .bind(peaks.as_ref().map(Peaks::kept))
    .bind(&poster.hash)
    .bind(&net)
    .bind(CLAIM_MINUTES)
    .execute(&s.db)
    .await;
    if let Err(e) = saved {
        let _ = s3::delete(&s.s3, &key).await;
        return Err(e.into());
    }
    let mut out = json!({ "id": id, "durationMs": ready.duration_ms });
    if let Some(peaks) = peaks {
        out["peaks"] = serde_json::to_value(&peaks).unwrap_or(Value::Null);
    }
    Ok(private_json(StatusCode::CREATED, out, poster.set_cookie))
}

#[derive(Deserialize)]
struct FeedShape {
    with: Option<String>,
}

const IMAGE_SHOWN: &str = "NOT i.nsfw AND NOT i.graphic AND NOT EXISTS (SELECT 1 FROM media_removed r WHERE r.id = i.id)";
const VIDEO_SHOWN: &str = "f.kind = 'video' AND still.nsfw IS NOT TRUE AND still.graphic IS NOT TRUE AND NOT EXISTS (SELECT 1 FROM media_removed r WHERE r.id IN (f.id, f.video_id, f.poster))";

async fn shown_media(db: &sqlx::PgPool, posts: &[Uuid]) -> Result<HashSet<Uuid>, sqlx::Error> {
    let ids: Vec<Uuid> = sqlx::query_scalar(&format!(
        "SELECT i.id FROM board_post_images pi JOIN chat_images i ON i.id = pi.image_id WHERE pi.post_id = ANY($1) AND {IMAGE_SHOWN}
         UNION ALL
         SELECT f.id FROM board_post_files f LEFT JOIN chat_images still ON still.id = f.poster WHERE f.post_id = ANY($1) AND {VIDEO_SHOWN}"
    ))
    .bind(posts)
    .fetch_all(db)
    .await?;
    Ok(ids.into_iter().collect())
}

fn feed_sql(with_pictures: bool) -> String {
    let only = if with_pictures {
        format!(
            "AND COALESCE(
                 (SELECT true FROM board_post_images pi JOIN chat_images i ON i.id = pi.image_id WHERE pi.post_id = p.id AND {IMAGE_SHOWN} LIMIT 1),
                 (SELECT true FROM board_post_files f LEFT JOIN chat_images still ON still.id = f.poster WHERE f.post_id = p.id AND {VIDEO_SHOWN} LIMIT 1),
                 false)"
        )
    } else {
        String::new()
    };
    format!(
        "SELECT p.public_id, b.slug, t.slug, t.subject, p.body, p.is_op, p.created_at,
                (t.archived_at IS NOT NULL OR t.locked_at IS NOT NULL), t.sunk, p.thread_id, p.anon, p.as_account, p.author_id, p.id, p.reply_to
         FROM board_posts p
         JOIN board_threads t ON t.id = p.thread_id
         JOIN boards b ON b.id = t.board_id
         WHERE b.archived_at IS NULL AND t.archived_at IS NULL
           AND ($1::bigint IS NULL OR p.public_id < $1)
           AND ($2::text IS NULL OR b.slug = $2)
           {only}
         ORDER BY p.public_id DESC
         LIMIT $3"
    )
}

async fn feed(State(s): State<AppState>, Query(q): Query<ListQuery>, Query(shape): Query<FeedShape>) -> Result<Response, ApiError> {
    let with_pictures = shape.with.as_deref() == Some("pictures");
    let limit = clamp(q.limit, if with_pictures { GALLERY_DEFAULT } else { FEED_DEFAULT }, 50);
    let rows: Vec<(i64, String, String, String, String, bool, DateTime<Utc>, bool, bool, Uuid, String, bool, Option<Uuid>, Uuid, Option<i64>)> = sqlx::query_as(&feed_sql(with_pictures))
    .bind(q.before)
    .bind(q.board.as_deref().map(crate::askable))
    .bind(limit)
    .fetch_all(&s.db)
    .await?;
    let post_ids: Vec<Uuid> = rows.iter().map(|row| row.13).collect();
    let reply_ids: Vec<i64> = rows.iter().filter_map(|row| row.14).collect();
    let (mut pictures, voices, mut files, targets) = tokio::try_join!(pictures_of(&s.db, &post_ids), voices_of(&s.db, &post_ids), files_of(&s.db, &post_ids), reply_targets(&s.db, &reply_ids))?;
    if with_pictures {
        let shown = shown_media(&s.db, &post_ids).await?;
        pictures.values_mut().for_each(|images| images.retain(|image| shown.contains(&image.id)));
        files.retain(|_, (file, _)| file.kind != "video" || shown.contains(&file.id));
    }
    let mut ids: Vec<Uuid> = rows.iter().filter(|row| row.11).filter_map(|row| row.12).collect();
    ids.extend(targets.values().filter(|target| target.show).filter_map(|target| target.author_id));
    let authors = authors_of(&s.db, &ids).await?;
    let mut posts = Vec::new();
    for row in &rows {
        let text: String = row.4.chars().take(280).collect();
        let author = author_on(row.11, row.12, &authors);
        let images = pictures.get(&row.13).map(Vec::as_slice).unwrap_or(&[]);
        let reply = row.14.and_then(|id| targets.get(&id).map(|target| reply_json(id, target, &authors)));
        let mut item = json!({
            "postId": row.0, "board": row.1, "slug": row.2, "subject": row.3, "anon": row.10,
            "kind": if row.5 { "thread" } else { "reply" }, "text": text,
            "images": images.iter().map(image_json).collect::<Vec<_>>(),
            "audio": voices.get(&row.13).map(audio_json),
            "file": files.get(&row.13).map(|f| file_json(&f.0)),
            "fileAt": files.get(&row.13).and_then(|f| f.1),
            "replyTo": row.14, "reply": reply,
            "at": ms(row.6), "closed": row.7, "sunk": row.8,
        });
        if let Some(author) = author {
            item["author"] = author;
        }
        posts.push(item);
    }
    let next = posts.last().and_then(|p| p.get("postId")).cloned();
    let next = if (rows.len() as i64) == limit { next.unwrap_or(Value::Null) } else { Value::Null };
    Ok(cached(json!({ "posts": posts, "next": next }), 2))
}

const NEWS_SLUG_MAX: usize = 80;

fn news_slug(text: &str) -> String {
    let mut out = String::new();
    for c in text.chars() {
        if c.is_ascii_alphanumeric() {
            out.push(c.to_ascii_lowercase());
        } else if !out.is_empty() && !out.ends_with('-') {
            out.push('-');
        }
        if out.len() >= NEWS_SLUG_MAX {
            break;
        }
    }
    out.trim_end_matches('-').to_owned()
}

fn news_free_slug(wanted: &str, taken: &HashSet<String>) -> String {
    let base = if wanted.is_empty() { "news" } else { wanted };
    if !taken.contains(base) {
        return base.to_owned();
    }
    (2..).map(|n| format!("{base}-{n}")).find(|s| !taken.contains(s)).unwrap_or_default()
}

type NewsRow = (Uuid, String, String, String, Option<String>, DateTime<Utc>);

fn news_json(row: NewsRow, slug: String, images: Option<Vec<Value>>) -> Value {
    json!({ "id": row.0, "slug": slug, "title": row.2, "body": row.3, "href": row.4, "publishedAt": ms(row.5), "images": images.unwrap_or_default() })
}

fn news_slugs(rows: &[(Uuid, String)]) -> Vec<String> {
    let mut used = HashSet::new();
    rows.iter()
        .map(|(id, slug)| {
            let clean = news_slug(slug);
            if clean.is_empty() || news_pick(rows, &clean) != Some(*id) || !used.insert(clean.clone()) { id.to_string() } else { clean }
        })
        .collect()
}

const NEWS_ALL: usize = 200;
const NEWS_PAGE: i64 = 8;
const NEWS_TITLES: usize = 1000;

#[derive(Deserialize)]
struct NewsQuery {
    limit: Option<i64>,
    before: Option<String>,
    at: Option<String>,
    titles: Option<bool>,
}

#[derive(sqlx::FromRow)]
struct NewsKey {
    id: Uuid,
    slug: String,
    title: String,
    published_at: DateTime<Utc>,
}

fn news_page(keys: &[NewsKey], before: Option<(DateTime<Utc>, Uuid)>, at: Option<Uuid>, limit: usize) -> std::ops::Range<usize> {
    let from = before.map_or(0, |cursor| keys.partition_point(|k| (k.published_at, k.id) >= cursor));
    let wanted = at.and_then(|id| keys.iter().position(|k| k.id == id)).and_then(|i| i.checked_sub(from));
    let most = wanted.map_or(limit, |i| (i + limit).min(NEWS_ALL));
    from..keys.len().min(from + most)
}

async fn news(State(s): State<AppState>, Query(q): Query<NewsQuery>) -> Result<Response, ApiError> {
    let keys: Vec<NewsKey> =
        sqlx::query_as("SELECT id, slug, title, published_at FROM site_news WHERE published_at IS NOT NULL ORDER BY published_at DESC, id DESC").fetch_all(&s.db).await?;
    let pairs: Vec<(Uuid, String)> = keys.iter().map(|k| (k.id, k.slug.clone())).collect();
    let mut slugs: HashMap<Uuid, String> = keys.iter().map(|k| k.id).zip(news_slugs(&pairs)).collect();
    if q.titles == Some(true) {
        let titles: Vec<Value> =
            keys.into_iter().take(NEWS_TITLES).map(|k| json!({ "slug": slugs.remove(&k.id), "id": k.id, "title": k.title, "publishedAt": ms(k.published_at) })).collect();
        return Ok(cached(json!({ "titles": titles }), 60));
    }
    let paged = q.limit.is_some() || q.before.is_some() || q.at.is_some();
    let at = q.at.as_deref().and_then(|name| news_pick(&pairs, name));
    let page = if paged {
        let before = q.before.as_deref().map(decode_archive).transpose()?;
        news_page(&keys, before, at, clamp(q.limit, NEWS_PAGE, 50) as usize)
    } else {
        0..keys.len().min(NEWS_ALL)
    };
    let next = keys.get(page.clone()).and_then(<[NewsKey]>::last).filter(|_| page.end < keys.len()).map(|k| encode_pair(k.published_at, k.id));
    let ids: Vec<Uuid> = keys[page].iter().map(|k| k.id).collect();
    let rows: Vec<NewsRow> = sqlx::query_as(
        "SELECT id, slug, title, body, href, published_at FROM site_news WHERE id = ANY($1) AND published_at IS NOT NULL ORDER BY published_at DESC, id DESC",
    )
    .bind(&ids)
    .fetch_all(&s.db)
    .await?;
    let mut images = news_pictures::of_news(&s.db, &ids).await?;
    let posts: Vec<Value> = rows
        .into_iter()
        .map(|row| {
            let slug = slugs.remove(&row.0).unwrap_or_else(|| row.0.to_string());
            let images = images.remove(&row.0);
            news_json(row, slug, images)
        })
        .collect();
    let mut answer = json!({ "posts": posts });
    if paged {
        answer["next"] = json!(next);
    }
    if q.at.is_some() {
        answer["at"] = json!(at);
    }
    Ok(cached(answer, 60))
}

fn news_pick(rows: &[(Uuid, String)], wanted: &str) -> Option<Uuid> {
    let clean = news_slug(wanted);
    rows.iter()
        .find(|(id, slug)| id.to_string() == wanted || slug == wanted)
        .or_else(|| rows.iter().find(|(_, slug)| !clean.is_empty() && news_slug(slug) == clean))
        .map(|(id, _)| *id)
}

async fn news_post(State(s): State<AppState>, Path(slug): Path<String>) -> Result<Response, ApiError> {
    let rows: Vec<(Uuid, String)> =
        sqlx::query_as("SELECT id, slug FROM site_news WHERE published_at IS NOT NULL ORDER BY published_at DESC, id DESC").fetch_all(&s.db).await?;
    let Some(id) = news_pick(&rows, &slug) else {
        return Err(coded(StatusCode::NOT_FOUND, "no such news", "not_found"));
    };
    let shown = rows.iter().map(|k| k.0).zip(news_slugs(&rows)).find(|(at, _)| *at == id).map(|(_, slug)| slug).unwrap_or_else(|| id.to_string());
    let row: Option<NewsRow> =
        sqlx::query_as("SELECT id, slug, title, body, href, published_at FROM site_news WHERE id = $1 AND published_at IS NOT NULL").bind(id).fetch_optional(&s.db).await?;
    let Some(row) = row else {
        return Err(coded(StatusCode::NOT_FOUND, "no such news", "not_found"));
    };
    let images = news_pictures::of_news(&s.db, &[id]).await?.remove(&id);
    Ok(cached(json!({ "post": news_json(row, shown, images) }), 60))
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
    let me = require_account(me).await?;
    Ok(private_json(StatusCode::OK, crate::my_threads::watched(&s.db, me.id).await?, None))
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct SeenBody {
    seen_post_id: Option<i64>,
    post_id: Option<i64>,
}

async fn watch_put(State(s): State<AppState>, Path((board, slug)): Path<(String, String)>, Me(me): Me, body: Option<Json<SeenBody>>) -> Result<Response, ApiError> {
    let me = require_account(me).await?;
    let found = find_thread(&s, &board, &slug).await?;
    let mut tx = s.db.begin().await?;
    sqlx::query("SELECT pg_advisory_xact_lock($1, hashtext($2::text))").bind(WATCH_LOCK).bind(me.id).execute(&mut *tx).await?;
    let count: i64 = sqlx::query_scalar("SELECT count(*) FROM board_watches WHERE user_id = $1").bind(me.id).fetch_one(&mut *tx).await?;
    let exists: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM board_watches WHERE user_id = $1 AND thread_id = $2)").bind(me.id).bind(found.id).fetch_one(&mut *tx).await?;
    if count >= WATCH_CAP && !exists {
        return Err(coded(StatusCode::CONFLICT, "100 favorites at most", "watch_limit"));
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
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(private_json(StatusCode::NO_CONTENT, Value::Null, None))
}

async fn watch_delete(State(s): State<AppState>, Path((board, slug)): Path<(String, String)>, Me(me): Me) -> Result<Response, ApiError> {
    let me = require_account(me).await?;
    let found = find_thread(&s, &board, &slug).await?;
    sqlx::query("DELETE FROM board_watches WHERE user_id = $1 AND thread_id = $2").bind(me.id).bind(found.id).execute(&s.db).await?;
    Ok(private_json(StatusCode::NO_CONTENT, Value::Null, None))
}

async fn watch_seen(State(s): State<AppState>, Path((board, slug)): Path<(String, String)>, Me(me): Me, body: Result<Json<SeenBody>, JsonRejection>) -> Result<Response, ApiError> {
    let me = require_account(me).await?;
    let Json(body) = body?;
    let found = find_thread(&s, &board, &slug).await?;
    sqlx::query(
        "UPDATE board_watches SET seen_public_id = GREATEST(seen_public_id, $3, (SELECT max(public_id) FROM board_posts WHERE $3 IS NULL AND thread_id = $2))
         WHERE user_id = $1 AND thread_id = $2",
    )
    .bind(me.id)
    .bind(found.id)
    .bind(body.post_id.or(body.seen_post_id))
    .execute(&s.db)
    .await?;
    Ok(private_json(StatusCode::NO_CONTENT, Value::Null, None))
}

async fn filters_get(State(s): State<AppState>, Me(me): Me) -> Result<Response, ApiError> {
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

async fn filters_put(State(s): State<AppState>, Me(me): Me, body: Result<Json<FiltersBody>, JsonRejection>) -> Result<Response, ApiError> {
    let me = require_account(me).await?;
    let Json(body) = body?;
    if body.hidden_boards.len() > 50 || body.words.len() > 50 || body.hidden_threads.len() > 200 {
        return Err(coded(StatusCode::BAD_REQUEST, "too many filters", "too_many_filters"));
    }
    let mut tx = s.db.begin().await?;
    sqlx::query("DELETE FROM board_filter_boards WHERE user_id = $1").bind(me.id).execute(&mut *tx).await?;
    sqlx::query("DELETE FROM board_filter_words WHERE user_id = $1").bind(me.id).execute(&mut *tx).await?;
    sqlx::query("DELETE FROM board_filter_hides WHERE user_id = $1").bind(me.id).execute(&mut *tx).await?;
    sqlx::query("INSERT INTO board_filter_boards (user_id, board_id) SELECT $1, b.id FROM boards b WHERE b.slug = ANY($2::text[]) ON CONFLICT DO NOTHING")
        .bind(me.id)
        .bind(&body.hidden_boards)
        .execute(&mut *tx)
        .await?;
    let words: Vec<String> = body.words.iter().filter_map(|w| clean_word(w)).collect();
    sqlx::query("INSERT INTO board_filter_words (user_id, word) SELECT $1, w FROM unnest($2::text[]) AS w ON CONFLICT DO NOTHING").bind(me.id).bind(&words).execute(&mut *tx).await?;
    let (boards, slugs): (Vec<String>, Vec<String>) = body.hidden_threads.into_iter().map(|t| (t.board, t.slug)).unzip();
    sqlx::query(
        "INSERT INTO board_filter_hides (user_id, thread_id)
         SELECT $1, t.id FROM unnest($2::text[], $3::text[]) AS r(board, slug)
         JOIN boards b ON b.slug = r.board
         JOIN board_threads t ON t.board_id = b.id AND t.slug = r.slug
         ON CONFLICT DO NOTHING",
    )
    .bind(me.id)
    .bind(&boards)
    .bind(&slugs)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(private_json(StatusCode::OK, crate::db_pool::follow_up(|| filters_of(&s, me.id)).await?, None))
}

fn clean_word(word: &str) -> Option<String> {
    let word = word.trim().to_lowercase();
    (word.chars().count() >= 1 && word.chars().count() <= 32 && word.chars().all(|c| c.is_ascii_alphanumeric())).then_some(word)
}

async fn filter_board_put(State(s): State<AppState>, Path(slug): Path<String>, Me(me): Me) -> Result<Response, ApiError> {
    let me = require_account(me).await?;
    let id: Option<Uuid> = sqlx::query_scalar("SELECT id FROM boards WHERE slug = $1").bind(crate::askable(&slug)).fetch_optional(&s.db).await?;
    let Some(id) = id else { return Err(coded(StatusCode::NOT_FOUND, "no such board", "not_found")) };
    let count: i64 = sqlx::query_scalar("SELECT count(*) FROM board_filter_boards WHERE user_id = $1").bind(me.id).fetch_one(&s.db).await?;
    if count >= 50 {
        return Err(coded(StatusCode::CONFLICT, "too many filters", "too_many_filters"));
    }
    sqlx::query("INSERT INTO board_filter_boards (user_id, board_id) VALUES ($1, $2) ON CONFLICT DO NOTHING").bind(me.id).bind(id).execute(&s.db).await?;
    Ok(private_json(StatusCode::NO_CONTENT, Value::Null, None))
}

async fn filter_board_delete(State(s): State<AppState>, Path(slug): Path<String>, Me(me): Me) -> Result<Response, ApiError> {
    let me = require_account(me).await?;
    sqlx::query("DELETE FROM board_filter_boards WHERE user_id = $1 AND board_id = (SELECT id FROM boards WHERE slug = $2)").bind(me.id).bind(crate::askable(&slug)).execute(&s.db).await?;
    Ok(private_json(StatusCode::NO_CONTENT, Value::Null, None))
}

#[derive(Deserialize)]
struct WordBody {
    word: String,
}

async fn filter_word_post(State(s): State<AppState>, Me(me): Me, body: Result<Json<WordBody>, JsonRejection>) -> Result<Response, ApiError> {
    let me = require_account(me).await?;
    let Json(body) = body?;
    let Some(word) = clean_word(&body.word) else { return Err(coded(StatusCode::BAD_REQUEST, "bad word", "bad_word")) };
    let count: i64 = sqlx::query_scalar("SELECT count(*) FROM board_filter_words WHERE user_id = $1").bind(me.id).fetch_one(&s.db).await?;
    if count >= 50 {
        return Err(coded(StatusCode::CONFLICT, "too many filters", "too_many_filters"));
    }
    sqlx::query("INSERT INTO board_filter_words (user_id, word) VALUES ($1, $2) ON CONFLICT DO NOTHING").bind(me.id).bind(word).execute(&s.db).await?;
    Ok(private_json(StatusCode::NO_CONTENT, Value::Null, None))
}

async fn filter_word_delete(State(s): State<AppState>, Path(word): Path<String>, Me(me): Me) -> Result<Response, ApiError> {
    let me = require_account(me).await?;
    sqlx::query("DELETE FROM board_filter_words WHERE user_id = $1 AND word = $2").bind(me.id).bind(crate::askable(&word).to_lowercase()).execute(&s.db).await?;
    Ok(private_json(StatusCode::NO_CONTENT, Value::Null, None))
}

async fn filter_thread_put(State(s): State<AppState>, Path((board, slug)): Path<(String, String)>, Me(me): Me) -> Result<Response, ApiError> {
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
    let me = require_account(me).await?;
    let found = find_thread(&s, &board, &slug).await?;
    sqlx::query("DELETE FROM board_filter_hides WHERE user_id = $1 AND thread_id = $2").bind(me.id).bind(found.id).execute(&s.db).await?;
    Ok(private_json(StatusCode::NO_CONTENT, Value::Null, None))
}

async fn profile(State(s): State<AppState>, Path(name): Path<String>) -> Result<Response, ApiError> {
    let user: Option<(Uuid, String)> = sqlx::query_as("SELECT id, name FROM users WHERE name = lower($1)").bind(crate::askable(&name)).fetch_optional(&s.db).await?;
    if let Some((id, name)) = user {
        let (diary, _) = diary_rows(&s, id, None, 10).await?;
        return Ok(cached(json!({ "name": name, "ghost": false, "redirect": Value::Null, "diary": diary }), 30));
    }
    if let Some(to) = auth::renamed_to(&s.db, crate::askable(&name)).await? {
        return Ok(cached(json!({ "name": name, "ghost": false, "redirect": to, "diary": [] }), 30));
    }
    Err(coded(StatusCode::NOT_FOUND, "no such profile", "not_found"))
}

async fn diary_page(State(s): State<AppState>, Path(name): Path<String>, Query(q): Query<ListQuery>) -> Result<Response, ApiError> {
    let id: Option<Uuid> = sqlx::query_scalar("SELECT id FROM users WHERE name = lower($1)").bind(crate::askable(&name)).fetch_optional(&s.db).await?;
    let Some(id) = id else { return Err(coded(StatusCode::NOT_FOUND, "no such profile", "not_found")) };
    let cursor = q.cursor.as_deref().map(decode_archive).transpose()?;
    let (rows, next) = diary_rows(&s, id, cursor, clamp(q.limit, 30, 50)).await?;
    Ok(cached(json!({ "diary": rows, "next": next }), 30))
}

async fn diary_rows(s: &AppState, user: Uuid, before: Option<(DateTime<Utc>, Uuid)>, limit: i64) -> Result<(Vec<Value>, Option<String>), ApiError> {
    let rows: Vec<(Uuid, String, DateTime<Utc>)> = sqlx::query_as(
        "SELECT id, body, created_at FROM diary_entries
         WHERE user_id = $1 AND ($2::timestamptz IS NULL OR (created_at, id) < ($2, $3))
         ORDER BY created_at DESC, id DESC
         LIMIT $4",
    )
    .bind(user)
    .bind(before.map(|c| c.0))
    .bind(before.map(|c| c.1))
    .bind(limit + 1)
    .fetch_all(&s.db)
    .await?;
    let next = (rows.len() as i64 > limit).then(|| rows.get((limit as usize).saturating_sub(1)).map(|row| encode_pair(row.2, row.0))).flatten();
    Ok((rows.into_iter().take(limit as usize).map(|row| json!({ "id": row.0, "body": row.1, "at": ms(row.2) })).collect(), next))
}

#[derive(Deserialize)]
struct DiaryBody {
    body: String,
}

async fn diary_write(State(s): State<AppState>, headers: HeaderMap, Me(me): Me, body: Result<Json<DiaryBody>, JsonRejection>) -> Result<Response, ApiError> {
    let me = require_account(me).await?;
    let Json(body) = body?;
    let ip = auth::client_ip(&headers);
    let key = key_env("BOARD_POSTER_KEY")?;
    let hash = poster_digest(&key, "acct", &me.id.to_string());
    banned(&s, Some(me.id), &hash, &ip).await?;
    auth::limit(&s, &format!("rl:diary:{}", me.id), 600, 20, "slow down").await?;
    let text = post_text::clean(&body.body);
    let text = text.trim();
    if text.is_empty() || text.chars().count() > 2000 {
        return Err(coded(StatusCode::BAD_REQUEST, "bad diary", "bad_diary"));
    }
    let row: (Uuid, DateTime<Utc>) = sqlx::query_as("INSERT INTO diary_entries (user_id, body) VALUES ($1, $2) RETURNING id, created_at").bind(me.id).bind(text).fetch_one(&s.db).await?;
    Ok(private_json(StatusCode::CREATED, json!({ "id": row.0, "body": text, "at": ms(row.1) }), None))
}

async fn diary_delete(State(s): State<AppState>, Path(id): Path<Uuid>, Me(me): Me) -> Result<Response, ApiError> {
    let me = require_account(me).await?;
    let n = sqlx::query("DELETE FROM diary_entries WHERE id = $1 AND user_id = $2").bind(id).bind(me.id).execute(&s.db).await?.rows_affected();
    if n == 0 {
        return Err(coded(StatusCode::NOT_FOUND, "no such entry", "not_found"));
    }
    Ok(private_json(StatusCode::NO_CONTENT, Value::Null, None))
}

async fn actor(s: &AppState, headers: &HeaderMap) -> Result<String, ApiError> {
    let name = admin_name(s, headers).await?;
    auth::limit(s, &format!("rl:board-admin:{name}"), 600, 120, "slow down").await?;
    Ok(name)
}

pub(crate) async fn admin_name(s: &AppState, headers: &HeaderMap) -> Result<String, ApiError> {
    if !crate::debug::is_admin(s, headers).await? {
        return Err(coded(StatusCode::FORBIDDEN, "not an admin", "not_admin"));
    }
    Ok(match auth::whoami(&s.db, headers).await? {
        Some(me) => me.name,
        None => headers
            .get("x-admin-actor")
            .and_then(|v| v.to_str().ok())
            .filter(|v| !v.is_empty() && v.len() <= 64 && v.bytes().all(|b| b.is_ascii_graphic()))
            .map_or_else(|| "ops".into(), |v| format!("admin:{v}")),
    })
}

pub(crate) fn audit(action: &str, actor: &str, detail: &str) {
    log::info!("audit board action={action} actor={actor} {detail}");
}

async fn inspect_post(State(s): State<AppState>, headers: HeaderMap, Path((slug, thread, post_id)): Path<(String, String, i64)>) -> Result<Response, ApiError> {
    let actor = actor(&s, &headers).await?;
    #[allow(clippy::type_complexity)]
    let row: Option<(i64, Uuid, String, Option<Uuid>, Option<String>, Vec<u8>, Option<String>, Uuid, String, DateTime<Utc>, bool, Option<Uuid>, Option<i64>, Option<Uuid>, Option<String>, Option<String>)> = sqlx::query_as(
        "SELECT p.public_id, p.thread_id, p.anon, p.author_id, u.name, p.poster_hash, p.net_hash, p.id, p.body, p.created_at, p.as_account, p.audio_id, p.reply_to, f.id, f.kind, f.name
         FROM board_posts p
         JOIN board_threads t ON t.id = p.thread_id
         JOIN boards b ON b.id = t.board_id
         LEFT JOIN users u ON u.id = p.author_id
         LEFT JOIN board_post_files f ON f.post_id = p.id
         WHERE b.slug = $1 AND t.slug = $2 AND p.public_id = $3",
    )
    .bind(crate::askable(&slug))
    .bind(crate::askable(&thread))
    .bind(post_id)
    .fetch_optional(&s.db)
    .await?;
    let Some(row) = row else { return Err(coded(StatusCode::NOT_FOUND, "no such post", "not_found")) };
    let image_ids: Vec<Uuid> = sqlx::query_scalar("SELECT image_id FROM board_post_images WHERE post_id = $1 ORDER BY position").bind(row.7).fetch_all(&s.db).await?;
    audit("post.inspect", &actor, &format!("post={post_id}"));
    Ok(private_json(
        StatusCode::OK,
        json!({
            "postId": row.0, "threadId": row.1, "anon": row.2, "asAccount": row.10,
            "author": row.3.map(|id| json!({ "id": id, "name": row.4 })),
            "posterHashPrefix": hex_of(&row.5).chars().take(8).collect::<String>(),
            "netHashPrefix": row.6.map(|n| n.chars().take(8).collect::<String>()),
            "imageIds": image_ids, "audioId": row.11, "replyTo": row.12, "text": row.8, "createdAt": ms(row.9),
            "file": row.13.map(|id| json!({ "fileId": id, "kind": row.14, "name": row.15 })),
        }),
        None,
    ))
}

async fn delete_post(State(s): State<AppState>, headers: HeaderMap, Path((slug, thread, post_id)): Path<(String, String, i64)>) -> Result<Response, ApiError> {
    let actor = actor(&s, &headers).await?;
    let found = find_thread(&s, &slug, &thread).await?;
    let mut tx = s.db.begin().await?;
    sqlx::query("SELECT 1 FROM board_threads WHERE id = $1 FOR UPDATE").bind(found.id).execute(&mut *tx).await?;
    let row: Option<(bool, Uuid, Option<Uuid>)> = sqlx::query_as("SELECT is_op, id, audio_id FROM board_posts WHERE thread_id = $1 AND public_id = $2 FOR UPDATE").bind(found.id).bind(post_id).fetch_optional(&mut *tx).await?;
    let Some((is_op, post, audio)) = row else { return Err(coded(StatusCode::NOT_FOUND, "no such post", "not_found")) };
    if is_op {
        return Err(coded(StatusCode::CONFLICT, "delete the thread", "cannot_delete_op"));
    }
    let images: Vec<(Uuid, String)> = sqlx::query_as(
        "SELECT c.id, c.mime FROM board_post_images i JOIN chat_images c ON c.id = i.image_id WHERE i.post_id = $1 ORDER BY i.position",
    )
    .bind(post)
    .fetch_all(&mut *tx)
    .await?;
    let audio_mime: Option<String> = match audio {
        Some(id) => sqlx::query_scalar("SELECT mime FROM chat_audio WHERE id = $1").bind(id).fetch_optional(&mut *tx).await?,
        None => None,
    };
    let file: Option<(Uuid, Option<String>, Option<Uuid>, Option<Uuid>)> =
        sqlx::query_as("SELECT id, s3_key, video_id, poster FROM board_post_files WHERE post_id = $1").bind(post).fetch_optional(&mut *tx).await?;
    let file_id = file.as_ref().map(|f| f.0);
    let file_key = file.as_ref().and_then(|f| f.1.clone());
    let video: Option<(Uuid, String)> = match file.as_ref().and_then(|f| f.2) {
        Some(id) => sqlx::query_scalar("SELECT mime FROM chat_videos WHERE id = $1").bind(id).fetch_optional(&mut *tx).await?.map(|mime| (id, mime)),
        None => None,
    };
    let poster: Option<(Uuid, String)> = match file.as_ref().and_then(|f| f.3) {
        Some(id) => sqlx::query_scalar("SELECT mime FROM chat_images WHERE id = $1").bind(id).fetch_optional(&mut *tx).await?.map(|mime| (id, mime)),
        None => None,
    };
    let image_ids: Vec<Uuid> = images.iter().map(|(id, _)| *id).collect();
    sqlx::query("INSERT INTO board_post_removals (public_id, thread_id, image_id, audio_id, file_id, actor) VALUES ($1, $2, $3, $4, $5, $6)")
        .bind(post_id)
        .bind(found.id)
        .bind(image_ids.first().copied())
        .bind(audio)
        .bind(file_id)
        .bind(&actor)
        .execute(&mut *tx)
        .await?;
    sqlx::query("UPDATE board_threads SET reply_count = GREATEST(reply_count - 1, 0), image_count = GREATEST(image_count - $2, 0) WHERE id = $1")
        .bind(found.id)
        .bind(image_ids.len() as i32)
        .execute(&mut *tx)
        .await?;
    sqlx::query("DELETE FROM board_post_images WHERE post_id = $1").bind(post).execute(&mut *tx).await?;
    if let Some(id) = file_id {
        sqlx::query("DELETE FROM board_post_files WHERE id = $1").bind(id).execute(&mut *tx).await?;
        media::remember_removed(&mut *tx, Kind::File, id, None).await?;
    }
    sqlx::query("DELETE FROM board_posts WHERE public_id = $1").bind(post_id).execute(&mut *tx).await?;
    if !image_ids.is_empty() {
        sqlx::query("DELETE FROM chat_images WHERE id = ANY($1)").bind(&image_ids).execute(&mut *tx).await?;
    }
    if let Some(audio) = audio {
        sqlx::query("DELETE FROM chat_audio WHERE id = $1").bind(audio).execute(&mut *tx).await?;
    }
    if let Some((id, _)) = &video {
        sqlx::query("DELETE FROM chat_videos WHERE id = $1").bind(id).execute(&mut *tx).await?;
        media::remember_removed(&mut *tx, Kind::Video, *id, None).await?;
    }
    if let Some((id, _)) = &poster {
        sqlx::query("DELETE FROM chat_images WHERE id = $1").bind(id).execute(&mut *tx).await?;
        media::remember_removed(&mut *tx, Kind::Image, *id, None).await?;
    }
    let carded = board_cards::take_off(&mut tx, &[post], None).await?;
    tx.commit().await?;
    board_cards::forget(&s, &carded).await;
    if let Some(id) = file_id {
        if let Some(key) = &file_key {
            let _ = s3::delete(&s.s3, key).await;
        }
        media::purge(Kind::File, id);
    }
    if let Some((id, mime)) = &video {
        let _ = s3::delete(&s.s3, &chat_videos::key_of(*id, mime)).await;
        media::purge(Kind::Video, *id);
    }
    if let Some((id, mime)) = &poster {
        let _ = chat_images::delete_stored(&s.s3, *id, mime).await;
        media::purge(Kind::Image, *id);
    }
    for (image, mime) in &images {
        let _ = chat_images::delete_stored(&s.s3, *image, mime).await;
        media::purge(Kind::Image, *image);
    }
    if let (Some(audio), Some(mime)) = (audio, audio_mime) {
        let _ = s3::delete(&s.s3, &chat_audio::key_of(audio, &mime)).await;
        media::purge(Kind::Audio, audio);
    }
    audit("post.delete", &actor, &format!("post={post_id}"));
    let mut frame = json!({ "board": slug, "slug": thread, "postId": post_id, "images": image_ids.len() });
    match last_replies(&s.db, &[found.id]).await {
        Ok(mut last) => frame["last"] = json!(last.remove(&found.id).unwrap_or_default()),
        Err(e) => log::warn!("removed post {post_id}: last replies not read: {}", e.1),
    }
    publish(&s, "board_post_removed", &slug, &thread, frame).await;
    publish_counts(&s, &slug).await;
    Ok(private_json(StatusCode::NO_CONTENT, Value::Null, None))
}

#[derive(Deserialize)]
struct LinkBody {
    url: String,
}

async fn hide_card(State(s): State<AppState>, headers: HeaderMap, Path((slug, thread, post_id)): Path<(String, String, i64)>) -> Result<Response, ApiError> {
    hide_on(s, headers, (slug, thread, post_id), board_cards::Hide::Card).await
}

async fn hide_link(State(s): State<AppState>, headers: HeaderMap, Path((slug, thread, post_id)): Path<(String, String, i64)>, Json(body): Json<LinkBody>) -> Result<Response, ApiError> {
    hide_on(s, headers, (slug, thread, post_id), board_cards::Hide::Link(&body.url)).await
}

async fn hide_on(s: AppState, headers: HeaderMap, (slug, thread, post_id): (String, String, i64), which: board_cards::Hide<'_>) -> Result<Response, ApiError> {
    let actor = actor(&s, &headers).await?;
    let found = find_thread(&s, &slug, &thread).await?;
    if !board_cards::hide(&s, (&slug, &thread, found.id), post_id, which).await? {
        return Err(coded(StatusCode::NOT_FOUND, "no such post", "not_found"));
    }
    audit("card.hide", &actor, &format!("post={post_id}"));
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

async fn admin_ban(State(s): State<AppState>, headers: HeaderMap, body: Result<Json<BanBody>, JsonRejection>) -> Result<Response, ApiError> {
    let actor = actor(&s, &headers).await?;
    let Json(body) = body?;
    let reason = ban_reason(body.reason)?;
    let expires = match body.expires_at {
        Some(at) => Some(DateTime::from_timestamp_millis(at).ok_or_else(|| coded(StatusCode::BAD_REQUEST, "no such date", "bad_ban"))?),
        None => None,
    };
    if let Some(name) = body.user.as_deref() {
        let id: Option<Uuid> = sqlx::query_scalar("SELECT id FROM users WHERE name = lower($1)").bind(name).fetch_optional(&s.db).await?;
        let Some(id) = id else { return Err(coded(StatusCode::NOT_FOUND, "no such account", "not_found")) };
        let ban: Uuid = sqlx::query_scalar("INSERT INTO board_bans (user_id, reason, expires_at, actor) VALUES ($1, $2, $3, $4) RETURNING id").bind(id).bind(&reason).bind(expires).bind(&actor).fetch_one(&s.db).await?;
        audit("ban.account", &actor, &format!("id={ban}"));
        return Ok(private_json(StatusCode::CREATED, json!({ "id": ban }), None));
    }
    let Some(post_id) = body.post_id else { return Err(coded(StatusCode::BAD_REQUEST, "name the post", "bad_ban")) };
    let row: Option<(Vec<u8>, Option<String>)> = sqlx::query_as("SELECT poster_hash, net_hash FROM board_posts WHERE public_id = $1").bind(post_id).fetch_optional(&s.db).await?;
    let Some((hash, net)) = row else { return Err(coded(StatusCode::NOT_FOUND, "no such post", "not_found")) };
    let scope = body.scope.unwrap_or_else(|| vec!["poster".into()]);
    let net = net.filter(|n| !n.is_empty());
    if net.is_none() && scope.iter().any(|s| s == "net") {
        return Err(coded(StatusCode::BAD_REQUEST, "this post has no network", "no_net"));
    }
    let mut tx = s.db.begin().await?;
    let mut id = None;
    if scope.iter().any(|s| s == "poster") {
        id = Some(sqlx::query_scalar::<_, Uuid>("INSERT INTO board_bans (poster_hash, reason, expires_at, actor) VALUES ($1, $2, $3, $4) RETURNING id").bind(&hash).bind(&reason).bind(expires).bind(&actor).fetch_one(&mut *tx).await?);
    }
    if scope.iter().any(|s| s == "net") {
        if let Some(net) = net {
            id = Some(sqlx::query_scalar::<_, Uuid>("INSERT INTO board_bans (net_hash, reason, expires_at, actor) VALUES ($1, $2, $3, $4) RETURNING id").bind(net).bind(&reason).bind(expires).bind(&actor).fetch_one(&mut *tx).await?);
        }
    }
    let Some(id) = id else { return Err(coded(StatusCode::BAD_REQUEST, "nothing to ban", "bad_ban")) };
    tx.commit().await?;
    audit("ban.post", &actor, &format!("post={post_id} id={id}"));
    Ok(private_json(StatusCode::CREATED, json!({ "id": id }), None))
}

async fn admin_bans(State(s): State<AppState>, headers: HeaderMap, Query(q): Query<PageQuery>) -> Result<Response, ApiError> {
    let _actor = actor(&s, &headers).await?;
    let (page, offset) = page_of(&q);
    let rows: Vec<(Uuid, Option<String>, Option<String>, String, Option<DateTime<Utc>>, DateTime<Utc>, String)> = sqlx::query_as(
        "SELECT b.id, u.name, encode(b.poster_hash, 'hex'), COALESCE(b.net_hash, ''), b.expires_at, b.created_at, b.reason
         FROM board_bans b LEFT JOIN users u ON u.id = b.user_id
         WHERE b.lifted_at IS NULL
         ORDER BY b.created_at DESC, b.id LIMIT $1 OFFSET $2",
    )
    .bind(ADMIN_PAGE + 1)
    .bind(offset)
    .fetch_all(&s.db)
    .await?;
    let bans: Vec<Value> = rows.into_iter().map(|row| json!({
        "id": row.0, "user": row.1, "posterHashPrefix": row.2.unwrap_or_default().chars().take(8).collect::<String>(),
        "netHashPrefix": if row.3.is_empty() { Value::Null } else { json!(row.3.chars().take(8).collect::<String>()) },
        "expiresAt": row.4.map(ms), "createdAt": ms(row.5), "reason": row.6,
    })).collect();
    Ok(private_json(StatusCode::OK, paged(bans, page), None))
}

async fn admin_unban(State(s): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>) -> Result<Response, ApiError> {
    let actor = actor(&s, &headers).await?;
    let done = sqlx::query("UPDATE board_bans SET lifted_at = COALESCE(lifted_at, now()) WHERE id = $1").bind(id).execute(&s.db).await?;
    if done.rows_affected() == 0 {
        return Err(coded(StatusCode::NOT_FOUND, "no such ban", "not_found"));
    }
    audit("ban.lift", &actor, &format!("id={id}"));
    Ok(private_json(StatusCode::NO_CONTENT, Value::Null, None))
}

#[derive(Deserialize, Default)]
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
    nsfw: Option<bool>,
    auto_archive: Option<bool>,
    site_mods_only: Option<bool>,
    category: Option<String>,
}

fn category_of(raw: &str) -> String {
    raw.split_whitespace().collect::<Vec<_>>().join(" ").to_lowercase()
}

fn slug_ok(slug: &str) -> Result<(), ApiError> {
    if RESERVED.contains(&slug) || !slug.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit()) || slug.is_empty() || slug.len() > 32 {
        return Err(coded(StatusCode::BAD_REQUEST, "reserved slug", "reserved_slug"));
    }
    Ok(())
}

fn board_write_ok(body: &BoardWrite) -> Result<(), ApiError> {
    let bad = || coded(StatusCode::BAD_REQUEST, "bad board", "bad_board");
    if body.title.as_deref().is_some_and(|t| t.trim().is_empty() || t.trim().chars().count() > BOARD_TITLE_MAX) {
        return Err(bad());
    }
    if body.hue.is_some_and(|h| !(0..=359).contains(&h)) || body.slots.is_some_and(|n| n <= 0) || body.bump_limit.is_some_and(|n| n <= 0) || body.post_max.is_some_and(|n| !(1..=8000).contains(&n)) {
        return Err(bad());
    }
    if body.category.as_deref().map(category_of).is_some_and(|c| c.chars().count() > BOARD_CATEGORY_MAX || c.chars().any(char::is_control)) {
        return Err(bad());
    }
    Ok(())
}

fn board_write_err(e: sqlx::Error) -> ApiError {
    if unique_violation(&e) {
        coded(StatusCode::CONFLICT, "board exists", "board_exists")
    } else if e.as_database_error().and_then(|d| d.code()).is_some_and(|code| code == "23514") {
        coded(StatusCode::BAD_REQUEST, "bad board", "bad_board")
    } else {
        e.into()
    }
}

async fn admin_boards(State(s): State<AppState>, headers: HeaderMap) -> Result<Response, ApiError> {
    let _actor = actor(&s, &headers).await?;
    let rows = sqlx::query(&format!("SELECT {BOARD_COLS}, b.position, b.archived_at FROM boards b ORDER BY b.position, b.slug")).fetch_all(&s.db).await?;
    let mut boards = Vec::with_capacity(rows.len());
    for row in &rows {
        let mut board = board_json(&BoardRow::from_row(row)?);
        board["position"] = json!(row.try_get::<i32, _>("position")?);
        board["archivedAt"] = json!(row.try_get::<Option<DateTime<Utc>>, _>("archived_at")?.map(ms));
        boards.push(board);
    }
    Ok(private_json(StatusCode::OK, json!({ "boards": boards }), None))
}

async fn admin_board_create(State(s): State<AppState>, headers: HeaderMap, body: Result<Json<BoardWrite>, JsonRejection>) -> Result<Response, ApiError> {
    let actor = actor(&s, &headers).await?;
    let Json(body) = body?;
    if body.title.is_none() {
        return Err(coded(StatusCode::BAD_REQUEST, "bad board", "bad_board"));
    }
    board_write_ok(&body)?;
    let slug = body.slug.unwrap_or_default();
    slug_ok(&slug)?;
    let title = body.title.unwrap_or_default();
    sqlx::query(
        "INSERT INTO boards (slug, name, description, belong, dont, note, hue, slot_cap, bump_limit, post_max, strict_sfw, auto_archive, site_mods_only, category, nsfw, position)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, (SELECT COALESCE(max(position), 0) + 1 FROM boards))",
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
    .bind(body.category.as_deref().map(category_of).unwrap_or_default())
    .bind(body.nsfw.unwrap_or(false))
    .execute(&s.db)
    .await
    .map_err(board_write_err)?;
    audit("board.create", &actor, &format!("slug={slug}"));
    publish_list(&s).await;
    Ok(private_json(StatusCode::CREATED, json!({ "slug": slug }), None))
}

async fn admin_board_patch(State(s): State<AppState>, headers: HeaderMap, Path(slug): Path<String>, body: Result<Json<BoardWrite>, JsonRejection>) -> Result<Response, ApiError> {
    let actor = actor(&s, &headers).await?;
    let Json(body) = body?;
    board_write_ok(&body)?;
    let id = admin_board_id(&s, &slug).await?;
    let mut tx = s.db.begin().await?;
    sqlx::query(
        "UPDATE boards SET
            name = COALESCE($2, name), description = COALESCE($3, description), belong = COALESCE($4, belong), dont = COALESCE($5, dont), note = COALESCE($6, note),
            hue = COALESCE($7, hue), slot_cap = COALESCE($8, slot_cap), bump_limit = COALESCE($9, bump_limit), post_max = COALESCE($10, post_max),
            strict_sfw = COALESCE($11, strict_sfw), auto_archive = COALESCE($12, auto_archive), site_mods_only = COALESCE($13, site_mods_only),
            category = COALESCE($14, category), nsfw = COALESCE($15, nsfw)
         WHERE id = $1",
    )
    .bind(id)
    .bind(body.title.as_deref().map(str::trim))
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
    .bind(body.category.as_deref().map(category_of))
    .bind(body.nsfw)
    .execute(&mut *tx)
    .await
    .map_err(board_write_err)?;
    if let Some(limit) = body.bump_limit {
        sqlx::query("UPDATE board_threads SET bump_limit = $2, sunk = CASE WHEN sunk_at IS NOT NULL THEN sunk ELSE (NOT auto_archive AND bump_count >= $2) END WHERE board_id = $1 AND archived_at IS NULL")
            .bind(id)
            .bind(limit)
            .execute(&mut *tx)
            .await?;
    }
    let displaced = match body.slots {
        Some(_) => prune(&mut tx, id).await?,
        None => Vec::new(),
    };
    tx.commit().await?;
    if body.slots.is_some() {
        publish_pruned(&s, &slug, &displaced, None).await;
        publish_counts(&s, &slug).await;
    }
    audit("board.patch", &actor, &format!("slug={slug}"));
    publish_list(&s).await;
    Ok(private_json(StatusCode::NO_CONTENT, Value::Null, None))
}

async fn admin_board_archive(State(s): State<AppState>, headers: HeaderMap, Path(slug): Path<String>) -> Result<Response, ApiError> {
    let actor = actor(&s, &headers).await?;
    let done = sqlx::query("UPDATE boards SET archived_at = COALESCE(archived_at, now()) WHERE slug = $1").bind(crate::askable(&slug)).execute(&s.db).await?;
    if done.rows_affected() == 0 {
        return Err(coded(StatusCode::NOT_FOUND, "no such board", "not_found"));
    }
    audit("board.archive", &actor, &format!("slug={slug}"));
    publish_list(&s).await;
    Ok(private_json(StatusCode::NO_CONTENT, Value::Null, None))
}

async fn admin_board_restore(State(s): State<AppState>, headers: HeaderMap, Path(slug): Path<String>) -> Result<Response, ApiError> {
    let actor = actor(&s, &headers).await?;
    let done = sqlx::query("UPDATE boards SET archived_at = NULL WHERE slug = $1").bind(crate::askable(&slug)).execute(&s.db).await?;
    if done.rows_affected() == 0 {
        return Err(coded(StatusCode::NOT_FOUND, "no such board", "not_found"));
    }
    audit("board.restore", &actor, &format!("slug={slug}"));
    publish_list(&s).await;
    Ok(private_json(StatusCode::NO_CONTENT, Value::Null, None))
}

async fn set_thread(s: &AppState, headers: &HeaderMap, slug: &str, thread: &str, sql: &str) -> Result<(String, FoundThread), ApiError> {
    let actor = actor(s, headers).await?;
    let found = find_thread(s, slug, thread).await?;
    let mut tx = s.db.begin().await?;
    sqlx::query("SELECT id FROM boards WHERE id = $1 FOR UPDATE").bind(found.board_id).execute(&mut *tx).await?;
    sqlx::query(sql).bind(found.id).execute(&mut *tx).await?;
    tx.commit().await?;
    Ok((actor, found))
}

async fn admin_thread_close(State(s): State<AppState>, headers: HeaderMap, Path((slug, thread)): Path<(String, String)>) -> Result<Response, ApiError> {
    let (actor, found) = set_thread(&s, &headers, &slug, &thread, "UPDATE board_threads SET archived_at = COALESCE(archived_at, clock_timestamp()), archive_reason = COALESCE(archive_reason, 'admin'), locked_at = COALESCE(locked_at, clock_timestamp()) WHERE id = $1").await?;
    audit("thread.close", &actor, &format!("slug={slug}/{thread}"));
    publish(&s, "board_thread_state", &slug, &thread, json!({ "board": slug, "slug": thread, "archived": true, "closed": true, "sunk": found.sunk, "sticky": found.sticky })).await;
    publish_counts(&s, &slug).await;
    Ok(private_json(StatusCode::NO_CONTENT, Value::Null, None))
}

async fn admin_thread_restore(State(s): State<AppState>, headers: HeaderMap, Path((slug, thread)): Path<(String, String)>) -> Result<Response, ApiError> {
    let actor = actor(&s, &headers).await?;
    let found = find_thread(&s, &slug, &thread).await?;
    let mut tx = s.db.begin().await?;
    sqlx::query("SELECT id FROM boards WHERE id = $1 FOR UPDATE").bind(found.board_id).execute(&mut *tx).await?;
    sqlx::query("UPDATE board_threads SET archived_at = NULL, archive_reason = NULL, locked_at = NULL, bumped_at = clock_timestamp() WHERE id = $1").bind(found.id).execute(&mut *tx).await?;
    let displaced = prune(&mut tx, found.board_id).await?;
    let archived: bool = sqlx::query_scalar("SELECT archived_at IS NOT NULL FROM board_threads WHERE id = $1").bind(found.id).fetch_one(&mut *tx).await?;
    tx.commit().await?;
    audit("thread.restore", &actor, &format!("slug={slug}/{thread}"));
    publish(&s, "board_thread_state", &slug, &thread, json!({ "board": slug, "slug": thread, "archived": archived, "closed": archived || found.board_archived, "sunk": found.sunk, "sticky": found.sticky })).await;
    publish_pruned(&s, &slug, &displaced, Some(&found.slug)).await;
    publish_counts(&s, &slug).await;
    Ok(private_json(StatusCode::NO_CONTENT, Value::Null, None))
}

#[derive(Deserialize)]
struct OnBody {
    on: bool,
}

async fn admin_sticky(State(s): State<AppState>, headers: HeaderMap, Path((slug, thread)): Path<(String, String)>, body: Result<Json<OnBody>, JsonRejection>) -> Result<Response, ApiError> {
    let actor = actor(&s, &headers).await?;
    let Json(body) = body?;
    let found = find_thread(&s, &slug, &thread).await?;
    sqlx::query("UPDATE board_threads SET sticky = $2 WHERE id = $1").bind(found.id).bind(body.on).execute(&s.db).await?;
    audit("thread.sticky", &actor, &format!("slug={slug}/{thread} on={}", body.on));
    publish(&s, "board_thread_state", &slug, &thread, json!({ "board": slug, "slug": thread, "archived": found.archived, "closed": found.archived || found.locked || found.board_archived, "sunk": found.sunk, "sticky": body.on })).await;
    Ok(private_json(StatusCode::NO_CONTENT, Value::Null, None))
}

async fn admin_lock(State(s): State<AppState>, headers: HeaderMap, Path((slug, thread)): Path<(String, String)>, body: Result<Json<OnBody>, JsonRejection>) -> Result<Response, ApiError> {
    let actor = actor(&s, &headers).await?;
    let Json(body) = body?;
    let found = find_thread(&s, &slug, &thread).await?;
    sqlx::query("UPDATE board_threads SET locked_at = CASE WHEN $2 THEN COALESCE(locked_at, clock_timestamp()) ELSE NULL END WHERE id = $1").bind(found.id).bind(body.on).execute(&s.db).await?;
    audit("thread.lock", &actor, &format!("slug={slug}/{thread} on={}", body.on));
    publish(&s, "board_thread_state", &slug, &thread, json!({ "board": slug, "slug": thread, "archived": found.archived, "closed": found.archived || body.on || found.board_archived, "sunk": found.sunk, "sticky": found.sticky })).await;
    Ok(private_json(StatusCode::NO_CONTENT, Value::Null, None))
}

async fn admin_sink(State(s): State<AppState>, headers: HeaderMap, Path((slug, thread)): Path<(String, String)>, body: Result<Json<OnBody>, JsonRejection>) -> Result<Response, ApiError> {
    let actor = actor(&s, &headers).await?;
    let Json(body) = body?;
    let found = find_thread(&s, &slug, &thread).await?;
    sqlx::query("UPDATE board_threads SET sunk = $2, sunk_at = CASE WHEN $2 THEN COALESCE(sunk_at, clock_timestamp()) ELSE NULL END WHERE id = $1").bind(found.id).bind(body.on).execute(&s.db).await?;
    audit("thread.sink", &actor, &format!("slug={slug}/{thread} on={}", body.on));
    publish(&s, "board_thread_state", &slug, &thread, json!({ "board": slug, "slug": thread, "archived": found.archived, "closed": found.archived || found.locked || found.board_archived, "sunk": body.on, "sticky": found.sticky })).await;
    Ok(private_json(StatusCode::NO_CONTENT, Value::Null, None))
}

async fn unlink(State(s): State<AppState>, headers: HeaderMap, Path((slug, thread, to_id)): Path<(String, String, Uuid)>) -> Result<Response, ApiError> {
    let actor = actor(&s, &headers).await?;
    let found = find_thread(&s, &slug, &thread).await?;
    let done = sqlx::query("DELETE FROM board_continuations WHERE from_id = $1 AND to_id = $2").bind(found.id).bind(to_id).execute(&s.db).await?;
    if done.rows_affected() == 0 {
        return Err(coded(StatusCode::NOT_FOUND, "no such link", "not_found"));
    }
    audit("continuation.unlink", &actor, &format!("from={slug}/{thread}"));
    Ok(private_json(StatusCode::NO_CONTENT, Value::Null, None))
}

fn href_ok(href: &str) -> bool {
    let href = href.trim();
    !href.contains('\\') && (href.starts_with("https://") || href.starts_with("http://") || (href.starts_with('/') && !href.starts_with("//")))
}

#[derive(Deserialize)]
struct NewsWrite {
    slug: Option<String>,
    title: Option<String>,
    body: Option<String>,
    href: Option<String>,
    publish: Option<bool>,
    images: Option<Vec<Uuid>>,
}

async fn admin_news_create(State(s): State<AppState>, headers: HeaderMap, body: Result<Json<NewsWrite>, JsonRejection>) -> Result<Response, ApiError> {
    let actor = actor(&s, &headers).await?;
    let Json(body) = body?;
    let title = body.title.unwrap_or_default();
    if title.trim().is_empty() {
        return Err(coded(StatusCode::BAD_REQUEST, "bad news", "bad_news"));
    }
    let wanted = body.slug.as_deref().map(news_slug).filter(|s| !s.is_empty()).unwrap_or_else(|| news_slug(&title));
    if let Some(href) = body.href.as_deref() {
        if !href_ok(href) {
            return Err(coded(StatusCode::BAD_REQUEST, "bad link", "bad_href"));
        }
    }
    let images = body.images.unwrap_or_default();
    news_pictures::chosen(&images)?;
    let taken: HashSet<String> = sqlx::query_scalar::<_, String>("SELECT slug FROM site_news").fetch_all(&s.db).await?.iter().flat_map(|s| [s.clone(), news_slug(s)]).collect();
    let slug = news_free_slug(&wanted, &taken);
    let mut tx = s.db.begin().await?;
    let id: Uuid = sqlx::query_scalar(
        "INSERT INTO site_news (slug, title, body, href, published_at, actor) VALUES ($1, $2, $3, $4, CASE WHEN $5 THEN now() ELSE NULL END, $6) RETURNING id",
    )
    .bind(&slug)
    .bind(title.trim())
    .bind(body.body.unwrap_or_default())
    .bind(body.href.as_deref().map(str::trim))
    .bind(body.publish.unwrap_or(false))
    .bind(&actor)
    .fetch_one(&mut *tx)
    .await
    .map_err(|e| if unique_violation(&e) { coded(StatusCode::CONFLICT, "news exists", "news_exists") } else { e.into() })?;
    if !images.is_empty() {
        news_pictures::keep(&mut tx, id, &images).await?;
    }
    tx.commit().await?;
    audit("news.create", &actor, &format!("id={id}"));
    Ok(private_json(StatusCode::CREATED, json!({ "id": id, "slug": slug }), None))
}

async fn admin_news_patch(State(s): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>, body: Result<Json<NewsWrite>, JsonRejection>) -> Result<Response, ApiError> {
    let actor = actor(&s, &headers).await?;
    let Json(body) = body?;
    let title = body.title.as_deref().map(str::trim);
    if title.is_some_and(str::is_empty) {
        return Err(coded(StatusCode::BAD_REQUEST, "bad news", "bad_news"));
    }
    if let Some(href) = body.href.as_deref().filter(|h| !h.is_empty()) {
        if !href_ok(href) {
            return Err(coded(StatusCode::BAD_REQUEST, "bad link", "bad_href"));
        }
    }
    if let Some(images) = &body.images {
        news_pictures::chosen(images)?;
    }
    let mut tx = s.db.begin().await?;
    let done = sqlx::query(
        "UPDATE site_news SET
            title = COALESCE($2, title), body = COALESCE($3, body), href = CASE WHEN $4 = '' THEN NULL ELSE COALESCE($4, href) END,
            published_at = CASE WHEN $5::bool IS NULL THEN published_at WHEN $5 THEN COALESCE(published_at, now()) ELSE NULL END
         WHERE id = $1",
    )
    .bind(id)
    .bind(title)
    .bind(body.body.as_deref())
    .bind(body.href.as_deref())
    .bind(body.publish)
    .execute(&mut *tx)
    .await?;
    if done.rows_affected() == 0 {
        return Err(coded(StatusCode::NOT_FOUND, "no such news", "not_found"));
    }
    let gone = match &body.images {
        Some(images) => news_pictures::keep(&mut tx, id, images).await?,
        None => Vec::new(),
    };
    let closed = if body.publish == Some(false) { news_pictures::ids_of(&mut *tx, id).await? } else { Vec::new() };
    tx.commit().await?;
    news_pictures::close(closed);
    news_pictures::clean_up(&s, gone).await;
    audit("news.patch", &actor, &format!("id={id}"));
    Ok(private_json(StatusCode::NO_CONTENT, Value::Null, None))
}

const ADMIN_PAGE: i64 = 100;
const WEIGHT_WAIT: Duration = Duration::from_millis(400);

#[derive(Deserialize)]
struct PageQuery {
    page: Option<i64>,
}

fn page_of(q: &PageQuery) -> (i64, i64) {
    let page = q.page.unwrap_or(0).clamp(0, 10_000);
    (page, page * ADMIN_PAGE)
}

fn paged(mut rows: Vec<Value>, page: i64) -> Value {
    let more = rows.len() as i64 > ADMIN_PAGE;
    rows.truncate(ADMIN_PAGE as usize);
    json!({ "rows": rows, "page": page, "more": more })
}

async fn admin_board_id(s: &AppState, slug: &str) -> Result<Uuid, ApiError> {
    let id: Option<Uuid> = sqlx::query_scalar("SELECT id FROM boards WHERE slug = $1").bind(crate::askable(slug)).fetch_optional(&s.db).await?;
    id.ok_or_else(|| coded(StatusCode::NOT_FOUND, "no such board", "not_found"))
}

async fn admin_threads(State(s): State<AppState>, headers: HeaderMap, Path(slug): Path<String>, Query(q): Query<PageQuery>) -> Result<Response, ApiError> {
    let _actor = actor(&s, &headers).await?;
    let board = admin_board_id(&s, &slug).await?;
    let (page, offset) = page_of(&q);
    let rows: Vec<(String, String, i32, i32, DateTime<Utc>, DateTime<Utc>, bool, bool, bool, Option<DateTime<Utc>>, Option<String>)> = sqlx::query_as(
        "SELECT slug, subject, reply_count, image_count, bumped_at, created_at, sticky, locked_at IS NOT NULL, sunk, archived_at, archive_reason
         FROM board_threads WHERE board_id = $1
         ORDER BY bumped_at DESC, id LIMIT $2 OFFSET $3",
    )
    .bind(board)
    .bind(ADMIN_PAGE + 1)
    .bind(offset)
    .fetch_all(&s.db)
    .await?;
    let threads = rows.into_iter().map(|row| json!({
        "slug": row.0, "subject": row.1, "replies": row.2, "images": row.3, "bumpedAt": ms(row.4), "createdAt": ms(row.5),
        "sticky": row.6, "locked": row.7, "sunk": row.8, "archivedAt": row.9.map(ms), "archiveReason": row.10,
    })).collect();
    Ok(private_json(StatusCode::OK, paged(threads, page), None))
}

async fn admin_posts(State(s): State<AppState>, headers: HeaderMap, Path((slug, thread)): Path<(String, String)>, Query(q): Query<PageQuery>) -> Result<Response, ApiError> {
    let _actor = actor(&s, &headers).await?;
    let found = find_thread(&s, &slug, &thread).await?;
    let (page, offset) = page_of(&q);
    let rows: Vec<(i64, Option<String>, Option<String>, Option<String>, Option<DateTime<Utc>>, Vec<Uuid>, bool, Option<String>, Option<String>, Option<DateTime<Utc>>, Vec<Uuid>)> = sqlx::query_as(
        "SELECT p.public_id, p.anon, p.body, CASE WHEN p.as_account THEN u.name END, p.created_at, ARRAY(SELECT i.image_id FROM board_post_images i WHERE i.post_id = p.id ORDER BY i.position), p.audio_id IS NOT NULL, f.kind, NULL::text, NULL::timestamptz,
                ARRAY(SELECT i.image_id FROM board_post_images i JOIN media_removed m ON m.id = i.image_id WHERE i.post_id = p.id ORDER BY i.position)
         FROM board_posts p LEFT JOIN users u ON u.id = p.author_id LEFT JOIN board_post_files f ON f.post_id = p.id WHERE p.thread_id = $1
         UNION ALL
         SELECT r.public_id, NULL, NULL, NULL, NULL, '{}'::uuid[], false, NULL, r.actor, r.removed_at, '{}'::uuid[]
         FROM board_post_removals r WHERE r.thread_id = $1
         ORDER BY 1 LIMIT $2 OFFSET $3",
    )
    .bind(found.id)
    .bind(ADMIN_PAGE + 1)
    .bind(offset)
    .fetch_all(&s.db)
    .await?;
    let shown: Vec<Uuid> = rows.iter().take(ADMIN_PAGE as usize).flat_map(|row| row.5.iter().copied()).collect();
    let covers = covers_of(&s.db, &shown).await?;
    let covered = |ids: &[Uuid]| ids.iter().filter_map(|id| Some((id.to_string(), json!(covers.get(id)?)))).collect::<serde_json::Map<_, _>>();
    let posts = rows.into_iter().map(|row| match row.9 {
        Some(at) => json!({ "id": row.0, "removedBy": row.8, "removedAt": ms(at) }),
        None => json!({ "covers": covered(&row.5), "id": row.0, "anon": row.1, "text": row.2, "author": row.3, "at": row.4.map(ms), "images": row.5, "audio": row.6, "file": row.7, "removedImages": row.10 }),
    }).collect();
    Ok(private_json(StatusCode::OK, paged(posts, page), None))
}

async fn covers_of(db: &sqlx::PgPool, pictures: &[Uuid]) -> Result<HashMap<Uuid, String>, ApiError> {
    let rows: Vec<(Uuid, String)> = sqlx::query_as(concat!(
        "SELECT c.id, ",
        board_nsfw::held_cover!("c"),
        " FROM chat_images c WHERE c.id = ANY($1) AND (c.nsfw OR c.graphic)
           AND NOT EXISTS (SELECT 1 FROM (SELECT i.post_id FROM board_post_images i WHERE i.image_id = c.id UNION ALL SELECT f.post_id FROM board_post_files f WHERE f.poster = c.id) held
                           JOIN board_posts p ON p.id = held.post_id JOIN board_threads t ON t.id = p.thread_id JOIN boards b ON b.id = t.board_id WHERE NOT b.nsfw)",
    ))
    .bind(pictures)
    .fetch_all(db)
    .await?;
    Ok(rows.into_iter().collect())
}

async fn admin_uploads(State(s): State<AppState>, headers: HeaderMap, Query(q): Query<PageQuery>) -> Result<Response, ApiError> {
    let _actor = actor(&s, &headers).await?;
    let (page, offset) = page_of(&q);
    #[allow(clippy::type_complexity)]
    let rows: Vec<(Uuid, String, DateTime<Utc>, Option<String>, Option<String>, Option<i64>, bool, Option<Uuid>, Option<i32>, Option<String>, String)> = sqlx::query_as(
        "SELECT f.id, f.kind, f.created_at, b.slug, t.slug, p.public_id, EXISTS (SELECT 1 FROM media_removed r WHERE r.id = f.id), f.poster, f.bytes, f.name, f.mime FROM (
             SELECT i.id, 'image' AS kind, i.created_at, COALESCE((SELECT pi.post_id FROM board_post_images pi WHERE pi.image_id = i.id), (SELECT c.post_id FROM board_post_cards c WHERE c.image_id = i.id LIMIT 1)) AS post_id, NULL::uuid AS poster, i.bytes, NULL::text AS name, i.mime FROM chat_images i WHERE i.intended_kind = 'board'
             UNION ALL
             SELECT a.id, 'audio', a.created_at, (SELECT bp.id FROM board_posts bp WHERE bp.audio_id = a.id), NULL::uuid, a.bytes, NULL::text, a.mime FROM chat_audio a WHERE a.intended_kind = 'board'
             UNION ALL
             SELECT bf.id, bf.kind, bf.created_at, bf.post_id, bf.poster, bf.bytes, bf.name, bf.mime FROM board_post_files bf
         ) f
         LEFT JOIN board_posts p ON p.id = f.post_id
         LEFT JOIN board_threads t ON t.id = p.thread_id
         LEFT JOIN boards b ON b.id = t.board_id
         ORDER BY f.created_at DESC, f.id LIMIT $1 OFFSET $2",
    )
    .bind(ADMIN_PAGE + 1)
    .bind(offset)
    .fetch_all(&s.db)
    .await?;
    let unweighed: Vec<(Uuid, String)> = rows.iter().take(ADMIN_PAGE as usize).filter(|row| row.1 == "image" && row.8.is_none()).map(|row| (row.0, row.10.clone())).collect();
    let weighed = if unweighed.is_empty() { HashMap::new() } else { chat_images::weigh(&s.db, &s.s3, unweighed, WEIGHT_WAIT).await };
    let pictures: Vec<Uuid> = rows.iter().take(ADMIN_PAGE as usize).filter(|row| !row.6).filter_map(|row| if row.1 == "image" { Some(row.0) } else { row.7 }).collect();
    let covers = covers_of(&s.db, &pictures).await?;
    let uploads = rows.into_iter().map(|row| json!({
        "cover": covers.get(&row.7.unwrap_or(row.0)),
        "id": row.0, "kind": row.1, "createdAt": ms(row.2), "board": row.3, "thread": row.4, "post": row.5, "removed": row.6, "poster": row.7,
        "bytes": row.8.or_else(|| weighed.get(&row.0).copied()), "name": row.9,
    })).collect();
    Ok(private_json(StatusCode::OK, paged(uploads, page), None))
}

pub(crate) async fn tell_removed(s: &AppState, ids: &[Uuid]) {
    let found: Result<Vec<(String, String, i64, Vec<Uuid>, Vec<Uuid>)>, _> = sqlx::query_as(
        "SELECT b.slug, t.slug, p.public_id, array_remove(array_agg(x.picture), NULL), array_remove(array_agg(x.video), NULL) FROM (
             SELECT i.post_id, i.image_id AS picture, NULL::uuid AS video FROM board_post_images i WHERE i.image_id = ANY($1)
             UNION ALL
             SELECT f.post_id, f.poster, f.video_id FROM board_post_files f WHERE f.kind = 'video' AND (f.id = ANY($1) OR f.video_id = ANY($1) OR f.poster = ANY($1))
         ) x
         JOIN board_posts p ON p.id = x.post_id JOIN board_threads t ON t.id = p.thread_id JOIN boards b ON b.id = t.board_id
         GROUP BY b.slug, t.slug, p.public_id",
    )
    .bind(ids)
    .fetch_all(&s.db)
    .await;
    let found = found.unwrap_or_else(|e| {
        log::warn!("removed pictures {ids:?}: open pages not told: {e}");
        Vec::new()
    });
    for (board, slug, post, pictures, videos) in found {
        let srcs: Vec<String> = pictures.iter().map(|id| format!("/api/chat-images/{id}")).chain(videos.iter().map(|id| format!("/api/chat-videos/{id}"))).collect();
        publish(s, "board_picture_removed", &board, &slug, json!({ "board": board, "slug": slug, "postId": post, "srcs": srcs })).await;
    }
}

async fn board_upload(db: &sqlx::PgPool, id: Uuid) -> Result<Option<Vec<(Kind, Uuid)>>, ApiError> {
    let image: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM chat_images WHERE id = $1 AND intended_kind = 'board')").bind(id).fetch_one(db).await?;
    if image {
        return Ok(Some(vec![(Kind::Image, id)]));
    }
    let audio: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM chat_audio WHERE id = $1 AND intended_kind = 'board')").bind(id).fetch_one(db).await?;
    if audio {
        return Ok(Some(vec![(Kind::Audio, id)]));
    }
    let file: Option<(Option<Uuid>, Option<Uuid>)> = sqlx::query_as("SELECT video_id, poster FROM board_post_files WHERE id = $1").bind(id).fetch_optional(db).await?;
    Ok(file.map(|(video, poster)| {
        let mut all = vec![(Kind::File, id)];
        all.extend(video.map(|v| (Kind::Video, v)));
        all.extend(poster.map(|p| (Kind::Image, p)));
        all
    }))
}

async fn admin_upload_take_down(State(s): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>) -> Result<Response, ApiError> {
    let actor = actor(&s, &headers).await?;
    let Some(parts) = board_upload(&s.db, id).await? else {
        return Err(coded(StatusCode::NOT_FOUND, "no such upload", "not_found"));
    };
    let mut tx = s.db.begin().await?;
    for (kind, part) in &parts {
        media::remember_removed(&mut *tx, *kind, *part, None).await?;
    }
    tx.commit().await?;
    for (kind, part) in &parts {
        media::purge(*kind, *part);
    }
    tell_removed(&s, &parts.iter().map(|part| part.1).collect::<Vec<_>>()).await;
    audit("upload.take_down", &actor, &format!("upload={id}"));
    Ok(private_json(StatusCode::NO_CONTENT, Value::Null, None))
}

#[derive(Deserialize)]
struct BoardOrder {
    slugs: Vec<String>,
}

async fn admin_board_order(State(s): State<AppState>, headers: HeaderMap, body: Result<Json<BoardOrder>, JsonRejection>) -> Result<Response, ApiError> {
    let actor = actor(&s, &headers).await?;
    let Json(body) = body?;
    let mut tx = s.db.begin().await?;
    let total = sqlx::query("SELECT 1 FROM boards ORDER BY id FOR NO KEY UPDATE").execute(&mut *tx).await?.rows_affected();
    let moved = sqlx::query("UPDATE boards b SET position = o.n::int FROM unnest($1::text[]) WITH ORDINALITY AS o(slug, n) WHERE b.slug = o.slug")
        .bind(&body.slugs)
        .execute(&mut *tx)
        .await?
        .rows_affected();
    if moved != total || body.slugs.len() as u64 != total {
        return Err(coded(StatusCode::BAD_REQUEST, "list every board once", "bad_order"));
    }
    tx.commit().await?;
    audit("board.order", &actor, &format!("slugs={}", body.slugs.join(",")));
    publish_list(&s).await;
    Ok(private_json(StatusCode::NO_CONTENT, Value::Null, None))
}

async fn admin_news(State(s): State<AppState>, headers: HeaderMap, Query(q): Query<PageQuery>) -> Result<Response, ApiError> {
    let _actor = actor(&s, &headers).await?;
    let (page, offset) = page_of(&q);
    let rows: Vec<(Uuid, String, String, String, Option<String>, Option<DateTime<Utc>>, String, DateTime<Utc>)> = sqlx::query_as(
        "SELECT id, slug, title, body, href, published_at, actor, created_at FROM site_news ORDER BY created_at DESC, id LIMIT $1 OFFSET $2",
    )
    .bind(ADMIN_PAGE + 1)
    .bind(offset)
    .fetch_all(&s.db)
    .await?;
    let mut images = news_pictures::of_news(&s.db, &rows.iter().map(|row| row.0).collect::<Vec<_>>()).await?;
    let news = rows.into_iter().map(|row| json!({
        "id": row.0, "slug": row.1, "title": row.2, "body": row.3, "href": row.4, "publishedAt": row.5.map(ms), "actor": row.6, "createdAt": ms(row.7),
        "images": images.remove(&row.0).unwrap_or_default(),
    })).collect();
    Ok(private_json(StatusCode::OK, paged(news, page), None))
}

async fn admin_news_delete(State(s): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>) -> Result<Response, ApiError> {
    let actor = actor(&s, &headers).await?;
    let mut tx = s.db.begin().await?;
    let pictures = news_pictures::take_off_all(&mut tx, id).await?;
    let gone = sqlx::query("DELETE FROM site_news WHERE id = $1").bind(id).execute(&mut *tx).await?.rows_affected();
    if gone == 0 {
        return Err(coded(StatusCode::NOT_FOUND, "no such news", "not_found"));
    }
    tx.commit().await?;
    news_pictures::clean_up(&s, pictures).await;
    audit("news.delete", &actor, &format!("id={id}"));
    Ok(private_json(StatusCode::NO_CONTENT, Value::Null, None))
}

pub(crate) const ASK_DAYS: i64 = 7;
const ASK_SWEEP_EVERY: std::time::Duration = std::time::Duration::from_secs(3600);
const ASK_SWEEP_LEASE: &str = "board-asks:sweep";
const ASK_SWEEP_BATCH: i64 = 500;

fn ask_expired() -> ApiError {
    coded(StatusCode::GONE, "request expired", "expired")
}

async fn stale_ask(s: &AppState, id: Uuid) -> Result<bool, ApiError> {
    let stale: Option<bool> = sqlx::query_scalar(&format!("SELECT r.status = 'pending' AND NOT {} FROM board_anon_requests r WHERE r.id = $1", live_ask_sql("r", "$2")))
        .bind(id)
        .bind(ASK_DAYS as i32)
        .fetch_optional(&s.db)
        .await?;
    Ok(stale.unwrap_or(false))
}

async fn stale_sent(s: &AppState, id: Uuid) -> Result<bool, ApiError> {
    let stale: bool = sqlx::query_scalar(&format!(
        "SELECT EXISTS (SELECT 1 FROM board_anon_request_posts p JOIN board_anon_requests r ON r.id = p.request_id
         WHERE p.id = $1 AND p.created_at <= now() - make_interval(days => $2::int) AND {})",
        waiting_post_sql("p", "r")
    ))
    .bind(id)
    .bind(ASK_DAYS as i32)
    .fetch_one(&s.db)
    .await?;
    Ok(stale || stale_ask(s, id).await?)
}

fn waiting_post_sql(post: &str, ask: &str) -> String {
    format!("({ask}.status = 'pending' OR ({ask}.status = 'declined' AND {post}.to_public_id <> {ask}.to_public_id))")
}

fn live_ask_sql(ask: &str, days: &str) -> String {
    format!(
        "({ask}.created_at > now() - make_interval(days => {days}::int) AND COALESCE((
            SELECT max(sent.created_at) FROM board_anon_request_posts sent WHERE sent.request_id = {ask}.id
         ) > now() - make_interval(days => {days}::int), true))"
    )
}

pub(crate) fn unsettled_ask_sql(ask: &str, days: &str) -> String {
    let live = live_ask_sql(ask, days);
    format!(
        "({ask}.status = 'pending' AND {live} AND NOT EXISTS (
            SELECT 1 FROM follows there JOIN follows back ON back.follower_id = there.followed_id AND back.followed_id = there.follower_id
            WHERE there.follower_id = {ask}.from_user AND there.followed_id = {ask}.to_user AND GREATEST(there.followed_at, back.followed_at) > {ask}.created_at
         ) AND NOT EXISTS (
            SELECT 1 FROM board_anon_requests met JOIN board_anon_chats opened ON opened.request_id = met.id
            WHERE met.status = 'accepted' AND met.from_user = {ask}.to_user AND met.to_user = {ask}.from_user AND opened.created_at > {ask}.created_at
         ))"
    )
}

pub(crate) fn ask_waits_sql(me: &str, hashes: &str, days: &str) -> String {
    format!(
        "EXISTS (SELECT 1 FROM board_anon_requests r WHERE (r.to_user = {me} OR (r.to_user IS NULL AND r.to_hash = ANY({hashes}))) AND {})",
        unsettled_ask_sql("r", days)
    )
}

pub(crate) async fn sweep_asks_once(s: &AppState) -> Result<usize, ApiError> {
    let live = live_ask_sql("r", "$1");
    let gone: Vec<(Uuid, Option<Uuid>)> = sqlx::query_as(&format!(
        "DELETE FROM board_anon_requests WHERE id IN (
            SELECT r.id FROM board_anon_requests r WHERE r.status = 'pending' AND NOT {live} LIMIT $2
         ) RETURNING id, to_user",
    ))
    .bind(ASK_DAYS as i32)
    .bind(ASK_SWEEP_BATCH)
    .fetch_all(&s.db)
    .await?;
    for (id, asked) in &gone {
        crate::notify::friend_ask_withdrawn(s, *id, *asked).await;
    }
    let posts = sqlx::query(&format!(
        "DELETE FROM board_anon_request_posts WHERE id IN (
            SELECT p.id FROM board_anon_request_posts p JOIN board_anon_requests r ON r.id = p.request_id
            WHERE p.created_at <= now() - make_interval(days => $1::int) AND {} AND (r.status <> 'pending' OR {live}) LIMIT $2
         )",
        waiting_post_sql("p", "r")
    ))
    .bind(ASK_DAYS as i32)
    .bind(ASK_SWEEP_BATCH)
    .execute(&s.db)
    .await?
    .rows_affected();
    Ok(gone.len() + posts as usize)
}

pub(crate) async fn sweep_asks(s: AppState) {
    let start = tokio::time::Instant::now() + ASK_SWEEP_EVERY;
    let mut tick = tokio::time::interval_at(start, ASK_SWEEP_EVERY);
    tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
    loop {
        tick.tick().await;
        let got: Result<Option<String>, _> = redis::cmd("SET").arg(ASK_SWEEP_LEASE).arg("1").arg("NX").arg("EX").arg(ASK_SWEEP_EVERY.as_secs() - 60).query_async(&mut s.redis.clone()).await;
        if !matches!(got, Ok(Some(_))) {
            continue;
        }
        match sweep_asks_once(&s).await {
            Ok(0) => {}
            Ok(n) => log::info!("friend asks: {n} expired"),
            Err(e) => log::warn!("friend asks sweep: {}", e.message()),
        }
    }
}

fn sign_in_first() -> ApiError {
    coded(StatusCode::UNAUTHORIZED, "sign in to add friends", "sign_in")
}

pub(crate) fn viewer_hashes(headers: &HeaderMap, me: Option<&Account>) -> Result<Vec<Vec<u8>>, ApiError> {
    let mut hashes = Vec::new();
    if let Some(poster) = poster_from(headers, me, false)? {
        hashes.push(poster.hash);
    }
    if me.is_some() {
        if let Some(poster) = poster_from(headers, None, false)? {
            hashes.push(poster.hash);
        }
    }
    Ok(hashes)
}

fn asked_of(hashes: &[Vec<u8>], me: Option<Uuid>, to_hash: &[u8], to_user: Option<Uuid>) -> bool {
    match to_user {
        Some(_) => to_user == me,
        None => hashes.iter().any(|h| h.as_slice() == to_hash),
    }
}

pub(crate) async fn claim_asks(db: &sqlx::PgPool, headers: &HeaderMap, me: &Account) -> Result<Option<String>, ApiError> {
    let Some(token) = read_poster_cookie(headers) else { return Ok(None) };
    let guest = poster_digest(&key_env("BOARD_POSTER_KEY")?, "anon", &token);
    let owner = match auth::cookie_token(headers) {
        None => Some(me.id),
        Some(_) => auth::whoami_readonly(db, headers).await?.map(|before| before.id),
    };
    let Some(owner) = owner else { return Ok(None) };
    sqlx::query(
        "UPDATE board_anon_requests SET to_user = $2
         WHERE to_hash = $1 AND status = 'pending' AND to_user IS NULL AND from_user IS DISTINCT FROM $2
           AND NOT EXISTS (SELECT 1 FROM board_anon_requests o WHERE o.to_hash = $1 AND o.to_user <> $2)",
    )
    .bind(&guest)
    .bind(owner)
    .execute(db)
    .await?;
    Ok((owner == me.id).then(|| format!("board_poster={token}; Path=/; Max-Age={}; HttpOnly; Secure; SameSite=Lax", auth::LOGIN_DAYS * 86400)))
}

struct NewAsk<'a> {
    thread: Uuid,
    post: i64,
    from_hash: &'a [u8],
    from: Uuid,
    to_hash: &'a [u8],
    to: Option<Uuid>,
}

async fn hold_asker(tx: &mut sqlx::PgConnection, ask: Uuid) -> Result<(), sqlx::Error> {
    sqlx::query(
        "SELECT 1 FROM users WHERE id = (
            SELECT r.from_user FROM board_anon_requests r
            WHERE r.id = COALESCE((SELECT p.request_id FROM board_anon_request_posts p WHERE p.id = $1), $1)
         ) FOR NO KEY UPDATE",
    )
    .bind(ask)
    .execute(tx)
    .await
    .map(|_| ())
}

async fn show_again(tx: &mut sqlx::PgConnection, request: Uuid) -> Result<bool, sqlx::Error> {
    let hidden: Option<Uuid> = sqlx::query_scalar(&format!(
        "SELECT r.id FROM board_anon_requests r
         WHERE r.id = $1 AND r.status = 'pending' AND NOT {}
           AND NOT EXISTS (
             SELECT 1 FROM follows there JOIN follows back ON back.follower_id = there.followed_id AND back.followed_id = there.follower_id
             WHERE there.follower_id = r.from_user AND there.followed_id = r.to_user
           )
           AND NOT EXISTS (SELECT 1 FROM board_anon_requests o WHERE o.from_user = r.from_user AND o.to_user = r.to_user AND {})
         FOR UPDATE OF r",
        unsettled_ask_sql("r", "$2"),
        unsettled_ask_sql("o", "$2")
    ))
    .bind(request)
    .bind(ASK_DAYS as i32)
    .fetch_optional(&mut *tx)
    .await?;
    let Some(hidden) = hidden else { return Ok(false) };
    keep_own_post(tx, hidden).await?;
    sqlx::query("UPDATE board_anon_requests SET created_at = now() WHERE id = $1").bind(hidden).execute(tx).await?;
    Ok(true)
}

async fn keep_own_post(tx: &mut sqlx::PgConnection, request: Uuid) -> Result<(), sqlx::Error> {
    sqlx::query(
        "INSERT INTO board_anon_request_posts (id, request_id, thread_id, to_public_id, created_at)
         SELECT id, id, thread_id, to_public_id, created_at FROM board_anon_requests r
         WHERE id = $1 AND NOT EXISTS (SELECT 1 FROM board_anon_request_posts p WHERE p.request_id = r.id)",
    )
    .bind(request)
    .execute(tx)
    .await
    .map(|_| ())
}

async fn send_ask(db: &sqlx::PgPool, ask: &NewAsk<'_>) -> Result<(Uuid, Option<Uuid>), ApiError> {
    let mut tx = db.begin().await?;
    sqlx::query("SELECT 1 FROM users WHERE id = $1 FOR NO KEY UPDATE").bind(ask.from).execute(&mut *tx).await?;
    let waiting = waiting_post_sql("p", "r");
    let same_post: Option<(Uuid, Uuid)> = sqlx::query_as(&format!(
        "SELECT COALESCE(p.id, r.id), r.id FROM board_anon_requests r
         LEFT JOIN board_anon_request_posts p ON p.request_id = r.id
         WHERE r.from_hash = $1 AND COALESCE(p.to_public_id, r.to_public_id) = $2 AND COALESCE(p.created_at, r.created_at) > now() - make_interval(days => $3::int)
           AND {waiting}
         LIMIT 1",
    ))
    .bind(ask.from_hash)
    .bind(ask.post)
    .bind(ASK_DAYS as i32)
    .fetch_optional(&mut *tx)
    .await?;
    if let Some((id, request)) = same_post {
        let shown = show_again(&mut tx, request).await?;
        tx.commit().await?;
        return Ok((id, shown.then_some(request)));
    }
    sqlx::query(&format!("DELETE FROM board_anon_request_posts p USING board_anon_requests r WHERE r.id = p.request_id AND r.from_hash = $1 AND p.to_public_id = $2 AND {waiting}"))
        .bind(ask.from_hash)
        .bind(ask.post)
        .execute(&mut *tx)
        .await?;
    let open: Option<Uuid> = sqlx::query_scalar(&format!(
        "SELECT r.id FROM board_anon_requests r
         WHERE r.from_hash = $1 AND (r.to_public_id = $5 OR CASE WHEN $3::uuid IS NULL THEN r.to_user IS NULL AND r.to_hash = $2 ELSE r.to_user = $3 END)
           AND {}
         ORDER BY r.created_at DESC, r.id DESC LIMIT 1 FOR UPDATE OF r",
        unsettled_ask_sql("r", "$4")
    ))
    .bind(ask.from_hash)
    .bind(ask.to_hash)
    .bind(ask.to)
    .bind(ASK_DAYS as i32)
    .bind(ask.post)
    .fetch_optional(&mut *tx)
    .await?;
    sqlx::query(
        "UPDATE board_anon_requests r SET thread_id = f.thread_id, to_public_id = f.to_public_id
         FROM (SELECT DISTINCT ON (request_id) request_id, thread_id, to_public_id FROM board_anon_request_posts
               WHERE created_at > now() - make_interval(days => $4::int)
                 AND request_id IN (SELECT id FROM board_anon_requests WHERE from_hash = $1 AND to_public_id = $2 AND status = 'pending')
               ORDER BY request_id, created_at, id) f
         WHERE r.id = f.request_id AND r.status = 'pending' AND r.id IS DISTINCT FROM $3",
    )
    .bind(ask.from_hash)
    .bind(ask.post)
    .bind(open)
    .bind(ASK_DAYS as i32)
    .execute(&mut *tx)
    .await?;
    let id = match open {
        Some(open) => {
            keep_own_post(&mut tx, open).await?;
            let id = sqlx::query_scalar("INSERT INTO board_anon_request_posts (request_id, thread_id, to_public_id) VALUES ($1, $2, $3) RETURNING id")
                .bind(open)
                .bind(ask.thread)
                .bind(ask.post)
                .fetch_one(&mut *tx)
                .await?;
            sqlx::query("UPDATE board_anon_requests SET created_at = now() WHERE id = $1").bind(open).execute(&mut *tx).await?;
            id
        }
        None => sqlx::query_scalar(
            "INSERT INTO board_anon_requests (thread_id, to_public_id, from_hash, to_hash, from_user, to_user) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id",
        )
        .bind(ask.thread)
        .bind(ask.post)
        .bind(ask.from_hash)
        .bind(ask.to_hash)
        .bind(ask.from)
        .bind(ask.to)
        .fetch_one(&mut *tx)
        .await
        .map_err(|e| if unique_violation(&e) { coded(StatusCode::CONFLICT, "already asked", "already_asked") } else { e.into() })?,
    };
    tx.commit().await?;
    Ok((id, open.is_none().then_some(id)))
}

async fn ask(State(s): State<AppState>, headers: HeaderMap, Path((slug, thread, post_id)): Path<(String, String, i64)>, Me(me): Me) -> Result<Response, ApiError> {
    let ip = auth::client_ip(&headers);
    let Some(account) = me.as_ref() else { return Err(sign_in_first()) };
    let poster = poster_from(&headers, me.as_ref(), true)?.ok_or_else(|| coded(StatusCode::SERVICE_UNAVAILABLE, "boards keys missing", "boards_unconfigured"))?;
    let found = find_thread(&s, &slug, &thread).await?;
    if found.board_archived {
        return Err(coded(StatusCode::CONFLICT, "comments closed", "comments_closed"));
    }
    let target: Option<(Vec<u8>, Option<Uuid>)> = sqlx::query_as("SELECT poster_hash, author_id FROM board_posts WHERE thread_id = $1 AND public_id = $2").bind(found.id).bind(post_id).fetch_optional(&s.db).await?;
    let Some((to_hash, to_user)) = target else { return Err(coded(StatusCode::NOT_FOUND, "no such post", "not_found")) };
    if to_hash == poster.hash || to_user == Some(account.id) {
        return Err(coded(StatusCode::BAD_REQUEST, "that is you", "ask_self"));
    }
    banned(&s, poster.account, &poster.hash, &ip).await?;
    let stale: Vec<(Uuid, Option<Uuid>)> = sqlx::query_as(&format!(
        "DELETE FROM board_anon_requests r
         WHERE r.from_hash = $2 AND r.status = 'pending' AND NOT {}
           AND (r.to_public_id = $1 OR EXISTS (SELECT 1 FROM board_anon_request_posts p WHERE p.request_id = r.id AND p.to_public_id = $1))
         RETURNING r.id, r.to_user",
        live_ask_sql("r", "$3")
    ))
    .bind(post_id)
    .bind(&poster.hash)
    .bind(ASK_DAYS as i32)
    .fetch_all(&s.db)
    .await?;
    for (old, asked) in stale {
        crate::notify::friend_ask_withdrawn(&s, old, asked).await;
    }
    auth::limit(&s, &format!("rl:board:ask:who:{}", hex_of(&poster.hash)), 3600, 10, "slow down").await?;
    auth::limit(&s, &format!("rl:board:ask:ip:{}", crate::ratelimit::counted_as(&ip)), 3600, 15, "slow down").await?;
    let sent = NewAsk { thread: found.id, post: post_id, from_hash: &poster.hash, from: account.id, to_hash: &to_hash, to: to_user };
    let (id, ring) = send_ask(&s.db, &sent).await?;
    if let (Some(to), Some(request)) = (to_user, ring) {
        crate::notify::friend_ask_done(&s, request, None).await;
        crate::notify::friend_asked(&s, to, request, account.id).await;
    }
    Ok(private_json(StatusCode::CREATED, json!({ "id": id }), poster.set_cookie))
}

async fn anon_requests(State(s): State<AppState>, headers: HeaderMap, Me(me): Me) -> Result<Response, ApiError> {
    let hashes = viewer_hashes(&headers, me.as_ref())?;
    let me = me.map(|m| m.id);
    if hashes.is_empty() && me.is_none() {
        return Ok(private_json(StatusCode::OK, json!({ "requests": [], "next": Value::Null }), None));
    }
    type AskRow = (Uuid, String, String, i64, String, bool, Option<Uuid>, DateTime<Utc>, Option<String>, Option<i64>, Option<bool>, i64);
    let incoming = |ask: &str| format!("COALESCE(CASE WHEN {ask}.to_user IS NULL THEN {ask}.to_hash = ANY($1) ELSE {ask}.to_user = $2 END, false)");
    let (mine, theirs, open, other_open) = (incoming("r"), incoming("o"), unsettled_ask_sql("r", "$3"), unsettled_ask_sql("o", "$3"));
    let (waiting, live) = (waiting_post_sql("p", "r"), live_ask_sql("r", "$3"));
    let rows: Vec<AskRow> = sqlx::query_as(&format!(
        "SELECT COALESCE(p.id, r.id), b.slug, t.slug, COALESCE(p.to_public_id, r.to_public_id),
                CASE WHEN {waiting} THEN 'pending' ELSE r.status END,
                {mine}, c.id, COALESCE(p.created_at, r.created_at),
                fu.name, (EXTRACT(EPOCH FROM fu.avatar_at))::bigint, fu.password_hash IS NOT NULL,
                (EXTRACT(EPOCH FROM CASE WHEN {mine} THEN LEAST(r.created_at, (SELECT max(sent.created_at) FROM board_anon_request_posts sent WHERE sent.request_id = r.id))
                  ELSE COALESCE(p.created_at, r.created_at) END + make_interval(days => $3::int)) * 1000)::bigint
         FROM board_anon_requests r
         LEFT JOIN board_anon_request_posts p ON p.request_id = r.id AND NOT {mine}
              AND (NOT {waiting} OR p.created_at > now() - make_interval(days => $3::int))
         JOIN board_threads t ON t.id = COALESCE(p.thread_id, r.thread_id)
         JOIN boards b ON b.id = t.board_id
         LEFT JOIN board_anon_chats c ON c.request_id = r.id
         LEFT JOIN users fu ON fu.id = r.from_user
         WHERE (r.from_hash = ANY($1) OR (r.to_user IS NULL AND r.to_hash = ANY($1)) OR ($2::uuid IS NOT NULL AND (r.from_user = $2 OR r.to_user = $2)))
           AND (r.status <> 'pending' OR {live})
           AND (r.status <> 'pending' OR NOT {mine} OR ({open} AND NOT EXISTS (
             SELECT 1 FROM board_anon_requests o
             WHERE o.from_hash = r.from_hash AND o.id <> r.id AND {theirs} AND {other_open}
               AND (o.to_user IS NULL, o.created_at, o.id) < (r.to_user IS NULL, r.created_at, r.id)
           )))
         ORDER BY COALESCE(p.created_at, r.created_at) DESC LIMIT 50",
    ))
    .bind(&hashes)
    .bind(me)
    .bind(ASK_DAYS as i32)
    .fetch_all(&s.db)
    .await?;
    let requests: Vec<Value> = rows.into_iter().map(|row| {
        let from = match (row.5, row.8) {
            (true, Some(name)) => json!({ "name": name, "avatar": row.9, "verified": row.10.unwrap_or(false) }),
            _ => Value::Null,
        };
        json!({
            "id": row.0, "board": row.1, "slug": row.2, "postId": row.3, "status": row.4, "incoming": row.5, "chatId": row.6, "createdAt": ms(row.7), "expiresAt": row.11, "from": from,
        })
    }).collect();
    Ok(private_json(StatusCode::OK, json!({ "requests": requests, "next": Value::Null }), None))
}

async fn anon_accept(State(s): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>, Me(me): Me) -> Result<Response, ApiError> {
    let ip = auth::client_ip(&headers);
    let hashes = viewer_hashes(&headers, me.as_ref())?;
    let row: Option<(Vec<u8>, Option<Uuid>, Option<Uuid>, String)> =
        sqlx::query_as("SELECT to_hash, to_user, from_user, status FROM board_anon_requests WHERE id = $1").bind(id).fetch_optional(&s.db).await?;
    let Some((to_hash, _, from_user, status)) = row.filter(|(hash, user, ..)| asked_of(&hashes, me.as_ref().map(|m| m.id), hash, *user)) else {
        return Err(coded(StatusCode::NOT_FOUND, "no such ask", "not_found"));
    };
    let Some(me) = me else { return Err(coded(StatusCode::UNAUTHORIZED, "sign in to accept", "sign_in")) };
    banned(&s, Some(me.id), &to_hash, &ip).await?;
    let not_pending = || coded(StatusCode::CONFLICT, "not pending", "not_pending");
    if status != "pending" {
        return Err(not_pending());
    }
    if stale_ask(&s, id).await? {
        return Err(ask_expired());
    }
    let Some(from_user) = from_user else { return Err(coded(StatusCode::CONFLICT, "they have no account", "no_account")) };
    if from_user == me.id {
        return Err(coded(StatusCode::BAD_REQUEST, "that is you", "ask_self"));
    }
    let mut tx = s.db.begin().await?;
    let both: Vec<(Uuid, String)> = sqlx::query_as("SELECT id, name FROM users WHERE id = ANY($1) ORDER BY id FOR NO KEY UPDATE").bind([me.id, from_user]).fetch_all(&mut *tx).await?;
    let from = both.into_iter().find(|(id, _)| *id == from_user).map(|(id, name)| Account { id, name });
    let Some(from) = from else { return Err(coded(StatusCode::CONFLICT, "they have no account", "no_account")) };
    let taken: Option<(Vec<u8>, Vec<u8>, Option<Uuid>)> = sqlx::query_as(&format!(
        "UPDATE board_anon_requests r SET status = 'accepted', to_user = $3
         WHERE r.id = $1 AND r.status = 'pending' AND {} AND (r.to_user IS NULL OR r.to_user = $3)
         RETURNING r.from_hash, r.to_hash, r.to_user",
        live_ask_sql("r", "$2")
    ))
    .bind(id)
    .bind(ASK_DAYS as i32)
    .bind(me.id)
    .fetch_optional(&mut *tx)
    .await?;
    let Some((from_hash, to_hash, to_user)) = taken else {
        tx.rollback().await?;
        return Err(if stale_ask(&s, id).await? { ask_expired() } else { not_pending() });
    };
    let chat: Uuid = sqlx::query_scalar("INSERT INTO board_anon_chats (request_id) VALUES ($1) RETURNING id")
        .bind(id)
        .fetch_one(&mut *tx)
        .await
        .map_err(|e| if unique_violation(&e) { not_pending() } else { e.into() })?;
    sqlx::query("INSERT INTO board_anon_members (chat_id, poster_hash, user_id) VALUES ($1, $2, $3), ($1, $4, $5)")
        .bind(chat)
        .bind(&from_hash)
        .bind(from.id)
        .bind(&to_hash)
        .bind(to_user.or(Some(me.id)))
        .execute(&mut *tx)
        .await?;
    let rest = settle_rest(&mut tx, &from_hash, &hashes, Some(me.id)).await?;
    let made = crate::follows::befriend(&mut tx, me.id, from.id).await?;
    let crossed: Vec<Uuid> = sqlx::query_scalar("SELECT id FROM board_anon_requests WHERE from_user = $1 AND to_user = $2 AND status = 'pending'").bind(me.id).bind(from.id).fetch_all(&mut *tx).await?;
    tx.commit().await?;
    let mine = std::iter::once(id).chain(rest).map(|done| (done, me.id));
    for (done, asked) in mine.chain(crossed.into_iter().map(|done| (done, from.id))) {
        crate::notify::friend_ask_done(&s, done, Some(asked)).await;
    }
    crate::notify::friend_accepted(&s, &me, &from, made).await;
    Ok(private_json(StatusCode::OK, json!({ "chatId": chat, "name": from.name }), None))
}

async fn settle_rest(tx: &mut sqlx::PgConnection, from_hash: &[u8], hashes: &[Vec<u8>], me: Option<Uuid>) -> Result<Vec<Uuid>, sqlx::Error> {
    sqlx::query_scalar(&format!(
        "UPDATE board_anon_requests r SET status = 'accepted', to_user = COALESCE(r.to_user, $3)
         WHERE r.from_hash = $1 AND r.status = 'pending' AND {} AND ((r.to_user IS NULL AND r.to_hash = ANY($2)) OR ($3::uuid IS NOT NULL AND r.to_user = $3))
         RETURNING r.id",
        live_ask_sql("r", "$4")
    ))
    .bind(from_hash)
    .bind(hashes)
    .bind(me)
    .bind(ASK_DAYS as i32)
    .fetch_all(tx)
    .await
}

async fn fold_rest(tx: &mut sqlx::PgConnection, declined: Uuid, from_hash: &[u8], hashes: &[Vec<u8>], me: Option<Uuid>) -> Result<Vec<Uuid>, sqlx::Error> {
    let rest: Vec<Uuid> = sqlx::query_scalar(&format!(
        "SELECT r.id FROM board_anon_requests r
         WHERE r.from_hash = $1 AND r.status = 'pending' AND {} AND ((r.to_user IS NULL AND r.to_hash = ANY($2)) OR ($3::uuid IS NOT NULL AND r.to_user = $3))
         ORDER BY r.id FOR UPDATE",
        live_ask_sql("r", "$4")
    ))
    .bind(from_hash)
    .bind(hashes)
    .bind(me)
    .bind(ASK_DAYS as i32)
    .fetch_all(&mut *tx)
    .await?;
    if rest.is_empty() {
        return Ok(rest);
    }
    for sql in [
        "INSERT INTO board_anon_request_posts (id, request_id, thread_id, to_public_id, created_at)
         SELECT r.id, $1, r.thread_id, r.to_public_id, r.created_at FROM board_anon_requests r
         WHERE (r.id = $1 OR r.id = ANY($2)) AND NOT EXISTS (SELECT 1 FROM board_anon_request_posts p WHERE p.request_id = r.id)
         ON CONFLICT DO NOTHING",
        "UPDATE board_anon_request_posts p SET request_id = $1
         WHERE p.request_id = ANY($2) AND NOT EXISTS (SELECT 1 FROM board_anon_request_posts d WHERE d.request_id = $1 AND d.to_public_id = p.to_public_id)",
        "DELETE FROM board_anon_requests WHERE id <> $1 AND id = ANY($2)",
    ] {
        sqlx::query(sql).bind(declined).bind(&rest).execute(&mut *tx).await?;
    }
    Ok(rest)
}

async fn anon_decline(State(s): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>, Me(me): Me) -> Result<Response, ApiError> {
    let hashes = viewer_hashes(&headers, me.as_ref())?;
    let me = me.map(|m| m.id);
    let mut tx = s.db.begin().await?;
    hold_asker(&mut tx, id).await?;
    sqlx::query(
        "UPDATE board_anon_requests r SET thread_id = f.thread_id, to_public_id = f.to_public_id
         FROM (SELECT thread_id, to_public_id FROM board_anon_request_posts
               WHERE request_id = $1 AND created_at > now() - make_interval(days => $2::int) ORDER BY created_at, id LIMIT 1) f
         WHERE r.id = $1 AND r.status = 'pending' AND NOT EXISTS (
           SELECT 1 FROM board_anon_request_posts p WHERE p.request_id = r.id AND p.to_public_id = r.to_public_id AND p.created_at > now() - make_interval(days => $2::int)
         )",
    )
    .bind(id)
    .bind(ASK_DAYS as i32)
    .execute(&mut *tx)
    .await?;
    let declined: Option<(Vec<u8>, Option<Uuid>)> = sqlx::query_as(&format!(
        "UPDATE board_anon_requests r SET status = 'declined'
         WHERE r.id = $1 AND r.status = 'pending' AND {} AND ((r.to_user IS NULL AND r.to_hash = ANY($2)) OR ($3::uuid IS NOT NULL AND r.to_user = $3))
         RETURNING r.from_hash, r.from_user",
        live_ask_sql("r", "$4")
    ))
    .bind(id)
    .bind(&hashes)
    .bind(me)
    .bind(ASK_DAYS as i32)
    .fetch_optional(&mut *tx)
    .await?;
    let Some((from_hash, from_user)) = declined else {
        tx.rollback().await?;
        let to: Option<(Vec<u8>, Option<Uuid>)> = sqlx::query_as("SELECT to_hash, to_user FROM board_anon_requests WHERE id = $1").bind(id).fetch_optional(&s.db).await?;
        let mine = to.is_some_and(|(hash, user)| asked_of(&hashes, me, &hash, user));
        return Err(if mine && stale_ask(&s, id).await? { ask_expired() } else { coded(StatusCode::NOT_FOUND, "no such ask", "not_found") });
    };
    let rest = fold_rest(&mut tx, id, &from_hash, &hashes, me).await?;
    tx.commit().await?;
    for done in std::iter::once(id).chain(rest) {
        crate::notify::friend_ask_done(&s, done, me).await;
    }
    if let (Some(me), Some(from)) = (me, from_user) {
        crate::notify::friend_declined(&s, me, from).await;
    }
    Ok(private_json(StatusCode::NO_CONTENT, Value::Null, None))
}

async fn anon_cancel(State(s): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>, Me(me): Me) -> Result<Response, ApiError> {
    let hashes = viewer_hashes(&headers, me.as_ref())?;
    let me = me.map(|m| m.id);
    let mut tx = s.db.begin().await?;
    hold_asker(&mut tx, id).await?;
    let merged: Option<Uuid> = sqlx::query_scalar(&format!(
        "DELETE FROM board_anon_request_posts p USING board_anon_requests r
         WHERE p.id = $1 AND r.id = p.request_id AND p.created_at > now() - make_interval(days => $4::int)
           AND {}
           AND (r.from_hash = ANY($2) OR ($3::uuid IS NOT NULL AND r.from_user = $3))
         RETURNING r.id",
        waiting_post_sql("p", "r")
    ))
    .bind(id)
    .bind(&hashes)
    .bind(me)
    .bind(ASK_DAYS as i32)
    .fetch_optional(&mut *tx)
    .await?;
    if let Some(request) = merged {
        sqlx::query(
            "UPDATE board_anon_requests r SET thread_id = f.thread_id, to_public_id = f.to_public_id, created_at = GREATEST(f.newest, (
               SELECT max(opened.created_at) FROM board_anon_requests met JOIN board_anon_chats opened ON opened.request_id = met.id
               WHERE met.status = 'accepted' AND met.from_user = r.to_user AND met.to_user = r.from_user AND opened.created_at <= r.created_at
             ))
             FROM (SELECT thread_id, to_public_id, max(created_at) OVER () AS newest FROM board_anon_request_posts
                   WHERE request_id = $1 AND created_at > now() - make_interval(days => $2::int) ORDER BY created_at, id LIMIT 1) f
             WHERE r.id = $1 AND r.status = 'pending'",
        )
        .bind(request)
        .bind(ASK_DAYS as i32)
        .execute(&mut *tx)
        .await?;
    }
    let gone: Option<(Uuid, Option<Uuid>)> = sqlx::query_as(&format!(
        "DELETE FROM board_anon_requests r
         WHERE r.id = $1 AND r.status = 'pending' AND r.created_at > now() - make_interval(days => $4::int) AND ($5 OR {}) AND (r.from_hash = ANY($2) OR ($3::uuid IS NOT NULL AND r.from_user = $3))
           AND NOT EXISTS (SELECT 1 FROM board_anon_request_posts p WHERE p.request_id = r.id AND p.created_at > now() - make_interval(days => $4::int))
         RETURNING r.id, r.to_user",
        live_ask_sql("r", "$4")
    ))
    .bind(merged.unwrap_or(id))
    .bind(&hashes)
    .bind(me)
    .bind(ASK_DAYS as i32)
    .bind(merged.is_some())
    .fetch_optional(&mut *tx)
    .await?;
    tx.commit().await?;
    if merged.is_none() && gone.is_none() {
        return Err(if stale_sent(&s, id).await? { ask_expired() } else { coded(StatusCode::NOT_FOUND, "no such ask", "not_found") });
    }
    if let Some((gone, asked)) = gone {
        crate::notify::friend_ask_withdrawn(&s, gone, asked).await;
    }
    Ok(private_json(StatusCode::NO_CONTENT, Value::Null, None))
}

async fn anon_chats(State(s): State<AppState>, headers: HeaderMap, Me(me): Me) -> Result<Response, ApiError> {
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
    let ip = auth::client_ip(&headers);
    let poster = poster_from(&headers, me.as_ref(), false)?.ok_or_else(|| coded(StatusCode::FORBIDDEN, "not your chat", "not_yours"))?;
    banned(&s, poster.account, &poster.hash, &ip).await?;
    let text = post_text::clean(&body.text);
    let text = text.trim();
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
    match open {
        None => return Err(coded(StatusCode::FORBIDDEN, "not your chat", "not_yours")),
        Some(false) => return Err(coded(StatusCode::CONFLICT, "chat is closed", "chat_closed")),
        Some(true) => {}
    }
    auth::limit(&s, &format!("rl:board:anon:{id}:{}", hex_of(&poster.hash)), 60, 20, "slow down").await?;
    let msg: (i64, DateTime<Utc>) = sqlx::query_as("INSERT INTO board_anon_messages (chat_id, poster_hash, body) VALUES ($1, $2, $3) RETURNING id, created_at").bind(id).bind(&poster.hash).bind(text).fetch_one(&s.db).await?;
    Ok(private_json(StatusCode::CREATED, json!({ "id": msg.0, "text": text, "at": ms(msg.1), "yours": true }), None))
}

async fn anon_close(State(s): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>, Me(me): Me) -> Result<Response, ApiError> {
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

#[cfg(test)]
pub(crate) mod tests {
    use axum::extract::FromRequest;
    use redis::AsyncCommands;

    use super::*;
    use crate::board_cards::Part;

    async fn broken<T: serde::de::DeserializeOwned>() -> JsonRejection {
        let req = axum::http::Request::builder().header("content-type", "application/json").body(axum::body::Body::from("{")).unwrap();
        Json::<T>::from_request(req, &()).await.err().expect("a broken body is refused")
    }

    #[tokio::test]
    #[ignore]
    async fn account_and_admin_writes_ask_who_you_are_before_reading_the_body() {
        let s = crate::test_state(crate::auth::tests::test_db().await, crate::shield::Config::from_vars(|_| None)).await;
        let out = filters_put(State(s.clone()), Me(None), Err(broken::<FiltersBody>().await)).await.err().expect("refused");
        assert_eq!(out.status(), StatusCode::UNAUTHORIZED);
        let out = filter_word_post(State(s.clone()), Me(None), Err(broken::<WordBody>().await)).await.err().expect("refused");
        assert_eq!(out.status(), StatusCode::UNAUTHORIZED);
        let out = watch_seen(State(s.clone()), Path(("b".into(), "t".into())), Me(None), Err(broken::<SeenBody>().await)).await.err().expect("refused");
        assert_eq!(out.status(), StatusCode::UNAUTHORIZED);
        let out = diary_write(State(s.clone()), HeaderMap::new(), Me(None), Err(broken::<DiaryBody>().await)).await.err().expect("refused");
        assert_eq!(out.status(), StatusCode::UNAUTHORIZED);
        let out = admin_board_create(State(s.clone()), HeaderMap::new(), Err(broken::<BoardWrite>().await)).await.err().expect("refused");
        assert_eq!(out.status(), StatusCode::FORBIDDEN);
        let out = admin_ban(State(s.clone()), HeaderMap::new(), Err(broken::<BanBody>().await)).await.err().expect("refused");
        assert_eq!(out.status(), StatusCode::FORBIDDEN);
        let out = admin_sticky(State(s), HeaderMap::new(), Path(("b".into(), "t".into())), Err(broken::<OnBody>().await)).await.err().expect("refused");
        assert_eq!(out.status(), StatusCode::FORBIDDEN);
    }

    #[test]
    fn a_reload_never_shows_the_browsers_old_copy() {
        let shared = cached(json!({ "posts": [] }), 5);
        assert_eq!(shared.headers()[header::CACHE_CONTROL], "public, max-age=0, s-maxage=5");
        assert_eq!(crate::media::ANON_EDGE_CACHE, "public, max-age=0, s-maxage=60");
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
    fn a_post_keeps_aspect_and_a_reply_target() {
        let images = [HeldImage { id: Uuid::nil(), w: 320, h: 180, removed: false, cover: None }];
        let audio = HeldAudio { id: Uuid::nil(), duration_ms: 1500, peaks: Some(vec![10, 40]) };
        let reply = json!({ "id": 9, "anon": "abcdabcdabcdabcd", "text": "earlier", "images": 1, "audio": false });
        let post = post_json(1, "a4e91c20b7d3e1f0", "hi", &images, Some(&audio), None, None, Some(9), Some(&reply), Utc::now(), false, None);
        assert!(post["images"][0].get("w").is_none());
        assert!(post["images"][0].get("h").is_none());
        let aspect = post["images"][0]["aspect"].as_f64().unwrap();
        assert!((aspect - 1.778).abs() < 0.0001);
        assert_eq!(post["audio"]["durationMs"], 1500);
        assert!(post["audio"].get("w").is_none());
        assert_eq!(post["replyTo"], 9);
        assert_eq!(post["reply"]["id"], 9);
        assert!(post.get("quote").is_none());
        let too_many: Vec<String> = (0..=chat::MAX_IMAGES).map(|_| Uuid::nil().to_string()).collect();
        assert_eq!(chosen_images(None, too_many).unwrap_err().status(), StatusCode::BAD_REQUEST);
        assert_eq!(chat::MAX_IMAGES, 10);
        assert!(chosen_images(Some(Uuid::nil().to_string()), vec![]).unwrap().len() == 1);
        assert!(chosen_audio(Some("nope".into())).is_err());
        assert!(text_ok("", 100, true).is_ok());
        assert!(text_ok("", 100, false).is_err());
    }

    fn board(threads: i32, posts: i64, images: i64, archived: i64) -> BoardRow {
        BoardRow {
            slug: "tech".into(),
            title: "Tech".into(),
            description: String::new(),
            belong: String::new(),
            dont: String::new(),
            note: String::new(),
            hue: 200,
            slots: 150,
            bump_limit: 300,
            post_max: 2000,
            strict_sfw: false,
            nsfw: false,
            auto_archive: true,
            site_mods_only: false,
            category: String::new(),
            threads,
            posts,
            images,
            archived,
        }
    }

    #[test]
    fn site_totals_add_up_every_board() {
        let boards = [board(3, 40, 12, 7), board(0, 0, 0, 2), board(5, 9, 5, 0)];
        assert_eq!(site_totals(&boards), json!({ "threads": 8, "posts": 49, "images": 17, "archived": 9 }));
        assert_eq!(site_totals(&[]), json!({ "threads": 0, "posts": 0, "images": 0, "archived": 0 }));
        let one = board_json(&boards[0]);
        assert_eq!((one["threads"].clone(), one["posts"].clone(), one["images"].clone(), one["archived"].clone()), (json!(3), json!(40), json!(12), json!(7)));
    }

    #[test]
    fn a_list_frame_only_says_when_the_list_changed() {
        assert_eq!(list_json(42), json!({ "at": 42 }));
    }

    #[test]
    fn a_counts_frame_carries_one_boards_numbers_and_when_they_were_counted() {
        let mut row = board(3, 40, 12, 7);
        row.slug = "tech".into();
        assert_eq!(counts_json(&row, 1234), json!({ "board": "tech", "threads": 3, "posts": 40, "images": 12, "archived": 7, "at": 1234 }));
        assert!(COUNTED_AT.contains("statement_timestamp()"));
    }

    #[test]
    fn posts_and_images_count_active_threads_and_archived_counts_the_rest() {
        let active = "WHERE t.board_id = b.id AND t.archived_at IS NULL";
        let gone = "WHERE t.board_id = b.id AND t.archived_at IS NOT NULL";
        assert!(BOARD_COLS.contains(&format!("(SELECT count(*) + COALESCE(sum(t.reply_count), 0) FROM board_threads t {active})")));
        assert!(BOARD_COLS.contains(&format!("(SELECT COALESCE(sum(t.image_count), 0) FROM board_threads t {active})")));
        assert!(BOARD_COLS.contains(&format!("(SELECT count(*) FROM board_threads t {gone})")));
        let posts = BOARD_COLS.find("sum(t.reply_count)").unwrap();
        let images = BOARD_COLS.find("sum(t.image_count)").unwrap();
        let archived = BOARD_COLS.find(gone).unwrap();
        assert!(posts < images && images < archived, "the columns line up with BoardRow");
    }

    #[test]
    fn a_file_is_one_uuid_or_nothing() {
        let id = Uuid::from_u128(5);
        assert_eq!(chosen_file(None).unwrap(), None);
        assert_eq!(chosen_file(Some("  ".into())).unwrap(), None);
        assert_eq!(chosen_file(Some(format!(" {id} "))).unwrap(), Some(id));
        assert_eq!(chosen_file(Some("nope".into())).unwrap_err().status(), StatusCode::BAD_REQUEST);
        assert!(text_ok("", 100, chosen_file(Some(id.to_string())).unwrap().is_some()).is_ok());
    }

    fn strs(ids: &[Uuid]) -> Vec<String> {
        ids.iter().map(Uuid::to_string).collect()
    }

    #[test]
    fn the_order_sent_is_the_order_kept() {
        let (a, b, v) = (Uuid::from_u128(1), Uuid::from_u128(2), Uuid::from_u128(9));
        assert_eq!(display_order(&[a, b], Some(v), &strs(&[v, b, a]), None).unwrap(), vec![v, b, a]);
        assert_eq!(laid_out(vec![a, b], Some(v), &strs(&[v, b, a]), None).unwrap(), (vec![b, a], Some(0)));
        assert_eq!(laid_out(vec![a, b], Some(v), &strs(&[b, v, a]), None).unwrap(), (vec![b, a], Some(1)));
        assert_eq!(laid_out(vec![a, b], Some(v), &strs(&[a, b, v]), None).unwrap(), (vec![a, b], Some(2)));
        assert_eq!(laid_out(vec![a, b], None, &strs(&[b, a]), None).unwrap(), (vec![b, a], None));
    }

    #[test]
    fn a_primary_moves_first_only_when_no_order_is_sent() {
        let (a, b, v) = (Uuid::from_u128(1), Uuid::from_u128(2), Uuid::from_u128(9));
        assert_eq!(laid_out(vec![a, b], Some(v), &[], Some(&format!(" {b} "))).unwrap(), (vec![b, a], Some(2)));
        assert_eq!(laid_out(vec![a, b], Some(v), &[], Some(&v.to_string())).unwrap(), (vec![a, b], Some(0)));
        assert_eq!(laid_out(vec![a, b], Some(v), &strs(&[v, a, b]), Some(&b.to_string())).unwrap(), (vec![a, b], Some(0)));
        assert_eq!(laid_out(vec![a, b], None, &strs(&[b, a]), Some("")).unwrap(), (vec![b, a], None));
    }

    #[test]
    fn with_no_images_the_file_keeps_its_place() {
        let v = Uuid::from_u128(9);
        assert_eq!(laid_out(vec![], Some(v), &strs(&[v]), None).unwrap(), (vec![], Some(0)));
        assert_eq!(laid_out(vec![], Some(v), &[], None).unwrap(), (vec![], Some(0)));
        assert_eq!(laid_out(vec![], None, &[], None).unwrap(), (vec![], None));
    }

    #[test]
    fn an_empty_order_keeps_the_old_layout() {
        let (a, b, v) = (Uuid::from_u128(1), Uuid::from_u128(2), Uuid::from_u128(9));
        assert_eq!(laid_out(vec![a, b], Some(v), &[], None).unwrap(), (vec![a, b], Some(2)));
        assert_eq!(laid_out(vec![a, b], None, &[], None).unwrap(), (vec![a, b], None));
    }

    #[tokio::test]
    async fn a_bad_order_or_primary_is_refused() {
        let (a, b, v, x) = (Uuid::from_u128(1), Uuid::from_u128(2), Uuid::from_u128(9), Uuid::from_u128(77));
        let code = |r: Result<(Vec<Uuid>, Option<i16>), ApiError>| async move {
            let (status, body) = code_of(r.unwrap_err()).await;
            assert_eq!(status, StatusCode::BAD_REQUEST);
            body["code"].as_str().unwrap().to_owned()
        };
        for order in [strs(&[a, b]), strs(&[a, b, v, x]), strs(&[a, b, x]), strs(&[a, a, v]), strs(&[a, b, v, v]), vec![a.to_string(), b.to_string(), "nope".into()]] {
            assert_eq!(code(laid_out(vec![a, b], Some(v), &order, None)).await, "bad_order", "{order:?}");
        }
        assert_eq!(code(laid_out(vec![a, b], None, &strs(&[a, b, v]), None)).await, "bad_order");
        for primary in [x.to_string(), "nope".into()] {
            assert_eq!(code(laid_out(vec![a, b], Some(v), &strs(&[a, b, v]), Some(&primary))).await, "bad_primary", "{primary}");
        }
        assert_eq!(code(laid_out(vec![], Some(v), &[], Some(&x.to_string()))).await, "bad_primary");
    }

    #[test]
    fn a_card_carries_its_number_times_and_views() {
        let created = DateTime::from_timestamp(1_700_000_000, 0).unwrap();
        let bumped = DateTime::from_timestamp(1_700_000_600, 0).unwrap();
        let replied = DateTime::from_timestamp(1_700_000_900, 0).unwrap();
        let mut row = CardRow {
            id: Uuid::from_u128(1),
            slug: "t".into(),
            subject: "s".into(),
            bumped_at: bumped,
            created_at: created,
            archived_at: None,
            reply_count: 2,
            image_count: 1,
            view_count: 40,
            locked: false,
            sunk: false,
            sticky: false,
            op_excerpt: "hi".into(),
            thumb_image_id: None,
            lead_video: false,
            thumb_removed: false,
            thumb_cover: None,
            thumb_width: None,
            thumb_height: None,
            op_num: 17,
            op_text: "hi there".into(),
            op_name: None,
            last_post_at: replied,
        };
        let card = card_json("tech", &row);
        assert_eq!((card["opNum"].clone(), card["views"].clone()), (json!(17), json!(40)));
        assert_eq!((card["createdAt"].clone(), card["bumpedAt"].clone()), (json!(ms(created)), json!(ms(bumped))));
        assert_eq!((card["archived"].clone(), card["closed"].clone()), (json!(false), json!(false)));
        let archived = DateTime::from_timestamp(1_700_001_200, 0).unwrap();
        row.archived_at = Some(archived);
        let card = card_json("tech", &row);
        assert_eq!((card["archived"].clone(), card["closed"].clone()), (json!(true), json!(true)));
        assert_eq!(card["bumpedAt"], json!(ms(archived)));
        assert_eq!(card["lastPostAt"], json!(ms(replied)));
    }

    #[test]
    fn the_first_picture_or_video_leads_a_thread() {
        let (a, b, poster) = (Uuid::from_u128(1), Uuid::from_u128(2), Uuid::from_u128(9));
        let held = [a, b].map(|id| HeldImage { id, w: 1, h: 1, removed: false, cover: None });
        assert_eq!(lead_of(&held, None, None), Some(a));
        assert_eq!(lead_of(&held, Some(0), Some(poster)), Some(poster));
        assert_eq!(lead_of(&held, Some(1), Some(poster)), Some(a));
        assert_eq!(lead_of(&held, Some(0), None), Some(a), "a pdf in front, or a video with no still, leaves the picture as the lead");
        assert_eq!(lead_of(&[], Some(0), Some(poster)), Some(poster));
        assert_eq!(lead_of(&[], Some(0), None), None);
    }

    #[test]
    fn a_card_carries_the_shape_of_its_picture() {
        let mut row = card(1, false, false);
        row.thumb_image_id = Some(Uuid::from_u128(9));
        for (size, told) in [((Some(1600), Some(1200)), json!(1.333)), ((Some(360), Some(640)), json!(0.563)), ((None, None), Value::Null), ((Some(0), Some(9)), Value::Null)] {
            (row.thumb_width, row.thumb_height) = size;
            assert_eq!(card_json("tech", &row)["thumbAspect"], told, "{size:?}");
        }
    }

    #[test]
    fn a_video_card_carries_its_poster_and_the_video_mark() {
        let mut row = card(1, false, false);
        let poster = Uuid::from_u128(9);
        row.thumb_image_id = Some(poster);
        row.lead_video = true;
        let card = card_json("tech", &row);
        assert_eq!(card["thumb"], json!(format!("/api/chat-images/{poster}")));
        assert_eq!(card["video"], json!(true));
        row.thumb_image_id = None;
        let card = card_json("tech", &row);
        assert_eq!((card["thumb"].clone(), card["video"].clone()), (Value::Null, json!(true)));
    }

    #[test]
    fn a_card_carries_its_starter_and_newest_replies() {
        let at = DateTime::from_timestamp(1_700_000_000, 0).unwrap();
        let mut rows = [card(1, false, false), card(2, false, false)];
        rows[0].op_name = Some("cockkiller".into());
        let card = card_json("tech", &rows[0]);
        assert_eq!((card["opText"].clone(), card["opName"].clone()), (json!("hi"), json!("cockkiller")));
        assert_eq!(card_json("tech", &rows[1])["opName"], Value::Null);
        let image = Uuid::from_u128(9);
        let reply = LastRow { thread_id: rows[0].id, public_id: 40, created_at: at, body: ">>1\nyes".into(), name: None, image_id: Some(image), video: false, removed: false, cover: None };
        let (mut threads, _) = card_page("tech", &rows, 2);
        let ids: Vec<Uuid> = rows.iter().map(|row| row.id).collect();
        let mut last = HashMap::from([(rows[0].id, vec![last_json(&reply)])]);
        with_last(&mut threads, &ids, &mut last);
        assert_eq!(threads[0]["last"], json!([{ "no": 40, "name": null, "at": ms(at), "text": ">>1\nyes", "thumb": format!("/api/chat-images/{image}"), "video": false }]));
        assert_eq!(threads[1]["last"], json!([]));
    }

    fn card(n: u128, sticky: bool, sunk: bool) -> CardRow {
        let at = DateTime::from_timestamp(1_700_000_000 - n as i64 * 60, 0).unwrap();
        CardRow {
            id: Uuid::from_u128(n),
            slug: format!("t{n}"),
            subject: "s".into(),
            bumped_at: at,
            created_at: at,
            archived_at: None,
            reply_count: 0,
            image_count: 1,
            view_count: 0,
            locked: false,
            sunk,
            sticky,
            op_excerpt: "hi".into(),
            thumb_image_id: None,
            lead_video: false,
            thumb_removed: false,
            thumb_cover: None,
            thumb_width: None,
            thumb_height: None,
            op_num: n as i64,
            op_text: "hi".into(),
            op_name: None,
            last_post_at: at,
        }
    }

    #[test]
    fn a_card_page_stops_at_the_limit() {
        let rows = [card(1, true, false), card(2, false, false), card(3, false, true)];
        let (threads, next) = card_page("tech", &rows, 2);
        assert_eq!(threads.iter().map(|t| t["slug"].clone()).collect::<Vec<_>>(), [json!("t1"), json!("t2")]);
        assert!(threads.iter().all(|t| t["board"] == "tech"));
        assert_eq!(next, Some(encode_catalogue(rows[1].sticky, rows[1].sunk, rows[1].bumped_at, rows[1].id)));
        let (threads, next) = card_page("tech", &rows[..2], 2);
        assert_eq!((threads.len(), next), (2, None));
        let (threads, next) = card_page("tech", &[], 2);
        assert!(threads.is_empty() && next.is_none());
    }

    #[test]
    fn news_slugs_are_url_safe() {
        assert_eq!(news_slug("testing news"), "testing-news");
        assert_eq!(news_slug("  Hello, PPL!! v2 "), "hello-ppl-v2");
        assert_eq!(news_slug("héllo wörld"), "h-llo-w-rld");
        assert_eq!(news_slug("🎉🎉"), "");
        assert!(news_slug(&"a".repeat(300)).len() <= NEWS_SLUG_MAX);
        assert!(news_slug(&"ab ".repeat(100)).bytes().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-'));
        let taken: HashSet<String> = ["testing news", "testing-news", "news"].into_iter().map(String::from).collect();
        assert_eq!(news_free_slug("testing-news", &taken), "testing-news-2");
        assert_eq!(news_free_slug("", &taken), "news-2");
        assert_eq!(news_free_slug("fresh", &taken), "fresh");
    }

    #[test]
    fn news_pages_follow_time_and_id_and_reach_the_news_asked_for() {
        let when = |n: i64| DateTime::from_timestamp(1_700_000_000 + n, 0).unwrap();
        let key = |id: u128, at: i64| NewsKey { id: Uuid::from_u128(id), slug: format!("n{id}"), title: String::new(), published_at: when(at) };
        let mut keys: Vec<NewsKey> = (0..300).map(|i| key(1000 - i, 300 - i as i64)).collect();
        assert_eq!(news_page(&keys, None, None, 8), 0..8);
        let cursor = (keys[7].published_at, keys[7].id);
        assert_eq!(news_page(&keys, Some(cursor), None, 8), 8..16);
        assert_eq!(news_page(&keys, None, Some(keys[20].id), 8), 0..28, "it reaches the news and the ones after it");
        assert_eq!(news_page(&keys, Some(cursor), Some(keys[20].id), 8), 8..28);
        assert_eq!(news_page(&keys, Some(cursor), Some(keys[2].id), 8), 8..16, "a newer one is there already");
        assert_eq!(news_page(&keys, None, Some(keys[290].id), 8), 0..NEWS_ALL, "never more than the most");
        assert_eq!(news_page(&keys, Some((keys[295].published_at, keys[295].id)), None, 8), 296..300);
        assert_eq!(news_page(&keys, Some((keys[299].published_at, keys[299].id)), None, 8), 300..300);
        keys.insert(0, key(2000, 400));
        assert_eq!(news_page(&keys, Some(cursor), None, 8), 9..17, "a new one on top moves nothing");
        let same: Vec<NewsKey> = (0..6).map(|i| key(6 - i, 1)).collect();
        assert_eq!(news_page(&same, Some((same[2].published_at, same[2].id)), None, 2), 3..5, "one moment, parted by the id");
        keys.remove(8);
        assert_eq!(news_page(&keys, Some(cursor), None, 8), 8..16, "the one the cursor names may be gone");
    }

    #[test]
    fn old_news_slugs_with_spaces_still_open() {
        let id = Uuid::from_u128(7);
        let rows = [(id, "testing news".to_owned()), (Uuid::from_u128(8), "other".to_owned())];
        assert_eq!(news_pick(&rows, "testing-news"), Some(id));
        assert_eq!(news_pick(&rows, "testing news"), Some(id));
        assert_eq!(news_pick(&rows, &id.to_string()), Some(id));
        assert_eq!(news_pick(&rows, "missing"), None);
        assert_eq!(news_pick(&rows, "---"), None);
        let older = Uuid::from_u128(9);
        let twins = [(id, "foo bar".to_owned()), (older, "foo-bar".to_owned()), (Uuid::from_u128(10), "🎉".to_owned())];
        assert_eq!(news_pick(&twins, "foo-bar"), Some(older));
        assert_eq!(news_pick(&twins, "foo bar"), Some(id));
        assert_eq!(news_slugs(&twins), vec![id.to_string(), "foo-bar".to_owned(), Uuid::from_u128(10).to_string()]);
        assert_eq!(news_slugs(&rows), vec!["testing-news".to_owned(), "other".to_owned()]);
    }

    #[test]
    fn hrefs_with_backslashes_are_refused() {
        assert!(href_ok("https://x.com/a") && href_ok("/news"));
        assert!(!href_ok("/\\evil.com") && !href_ok("https://x.com\\@evil.com") && !href_ok("//evil.com"));
    }

    #[test]
    fn a_file_says_what_it_is_and_where_it_lives() {
        let id = Uuid::from_u128(1);
        let pdf = HeldFile {
            id,
            kind: "pdf".into(),
            mime: "application/pdf".into(),
            name: "notes.pdf".into(),
            bytes: 2048,
            pages: Some(3),
            video_id: None,
            poster: None,
            width: None,
            height: None,
            duration_ms: None,
            removed: false,
            cover: None,
        };
        assert_eq!(
            file_json(&pdf),
            json!({ "id": id, "kind": "pdf", "mime": "application/pdf", "name": "notes.pdf", "size": 2048, "src": format!("/api/board-files/{id}"), "pages": 3 })
        );
        let (video, poster) = (Uuid::from_u128(2), Uuid::from_u128(3));
        let clip = HeldFile {
            id,
            kind: "video".into(),
            mime: "video/mp4".into(),
            name: "clip.mp4".into(),
            bytes: 9000,
            pages: None,
            video_id: Some(video),
            poster: Some(poster),
            width: Some(640),
            height: Some(360),
            duration_ms: Some(90_000),
            removed: false,
            cover: None,
        };
        let out = file_json(&clip);
        assert_eq!(out["src"], format!("/api/chat-videos/{video}"));
        assert_eq!(out["poster"], format!("/api/chat-images/{poster}"));
        assert_eq!((out["videoId"].clone(), out["posterId"].clone()), (json!(video), json!(poster)));
        assert_eq!((out["w"].clone(), out["h"].clone(), out["durationMs"].clone()), (json!(640), json!(360), json!(90_000)));
        assert!(out.get("pages").is_none());
        assert_eq!(out["name"], "clip.mp4");
        let gone = file_json(&HeldFile { name: clip.name.clone(), kind: clip.kind.clone(), mime: clip.mime.clone(), cover: clip.cover.clone(), removed: true, ..clip });
        let mut expected = out.clone();
        expected["name"] = json!("");
        expected["removed"] = json!(true);
        assert_eq!(gone, expected, "a removed file keeps everything but its name");
        let post = post_json(1, "a4e91c20b7d3e1f0", "", &[], None, Some(&clip), Some(1), None, None, Utc::now(), false, None);
        assert_eq!((post["file"].clone(), post["fileAt"].clone()), (out, json!(1)));
        let event = feed_event(1, "tech", "t", "s", "reply", "", &[], None, Some(&pdf), None, None, None, Utc::now(), false, false, None);
        assert_eq!((event["file"]["pages"].clone(), event["fileAt"].clone()), (json!(3), Value::Null));
        let bare = post_json(1, "a4e91c20b7d3e1f0", "hi", &[], None, None, Some(0), None, None, Utc::now(), false, None);
        assert!(bare["file"].is_null() && bare["fileAt"].is_null());
    }

    #[test]
    fn the_turnstile_token_is_body_camel_case_or_upload_header() {
        let body: WriteBody = serde_json::from_value(json!({ "turnstileToken": "body" })).unwrap();
        assert_eq!(body.turnstile_token.as_deref(), Some("body"));
        for old in ["turnstile_token", "turnstile"] {
            let body: WriteBody = serde_json::from_value(json!({ old: "body" })).unwrap();
            assert_eq!(body.turnstile_token, None);
        }
        let mut headers = HeaderMap::new();
        assert_eq!(turnstile_header(&headers), None);
        headers.insert("x-turnstile-token", HeaderValue::from_static("header"));
        assert_eq!(turnstile_header(&headers), Some("header"));
    }

    #[test]
    fn anon_is_16_hex() {
        let key = b"0123456789abcdef";
        let thread = Uuid::nil();
        let poster = b"poster-hash-bytes";
        let anon = anon_hex(key, thread, poster, 0);
        assert_eq!(anon.len(), 16);
        assert!(anon.chars().all(|c| c.is_ascii_hexdigit()));
        assert_ne!(anon, anon_hex(key, thread, poster, 1));
    }

    #[test]
    fn an_anon_post_never_exposes_an_author() {
        let post = post_json(1, "a4e91c20b7d3e1f0", "hi", &[], None, None, None, None, None, Utc::now(), false, None);
        assert!(post.get("author").is_none());
        assert!(post.get("you").is_none());
        assert!(post["replyTo"].is_null());
        assert_eq!(post["anon"], "a4e91c20b7d3e1f0");
        let event = feed_event(1, "tech", "linux-fan-curve-k3x9q2", "linux fan curve", "reply", "hi", &[], None, None, None, None, None, Utc::now(), false, false, None);
        assert!(event.get("author").is_none());
        assert!(event.get("you").is_none());
        assert!(event["replyTo"].is_null());
    }

    #[test]
    fn an_account_post_names_who_it_is_from() {
        let changed = |r: Result<bool, ApiError>| r.err().map(|e| (e.0, e.1, e.3));
        assert_eq!(posting_as(true, Some("beta-user"), Some("beta-user")).ok(), Some(true));
        assert_eq!(posting_as(true, Some(" Beta-User "), Some("beta-user")).ok(), Some(true));
        assert_eq!(changed(posting_as(true, Some("beta-user"), Some("other-user"))), Some((StatusCode::CONFLICT, "who you post as changed".to_owned(), Some("post_as_changed"))));
        assert_eq!(posting_as(true, None, Some("other-user")).ok(), Some(true));
        assert_eq!(posting_as(false, None, Some("beta-user")).ok(), Some(false));
        assert_eq!(posting_as(false, Some("beta-user"), Some("other-user")).ok(), Some(false));
        assert_eq!(posting_as(false, Some("beta-user"), None).ok(), Some(false));
        assert_eq!(changed(posting_as(true, Some("beta-user"), None)), Some((StatusCode::UNAUTHORIZED, "log in".to_owned(), Some("login_required"))));
        assert_eq!(changed(posting_as(true, None, None)), Some((StatusCode::UNAUTHORIZED, "log in".to_owned(), Some("login_required"))));
    }

    #[test]
    fn an_account_post_needs_a_login() {
        assert_eq!(shown_account(true, false), Err(StatusCode::UNAUTHORIZED));
        assert_eq!(shown_account(false, false), Ok(false));
        assert_eq!(shown_account(false, true), Ok(false));
        assert_eq!(shown_account(true, true), Ok(true));
    }

    #[test]
    fn an_account_post_exposes_the_chat_author() {
        let badge = crate::groups::Badge {
            name: "vip".into(),
            badge: "VIP".into(),
            color: "#ff00aa".into(),
            icon: Some(1700000000),
            about: None,
            members: None,
            banner: None,
            title: None,
            text_color: None,
        };
        let author = author_json("bob", Some(7), true, false, true, &[badge.clone()]);
        assert!(author.get("id").is_none());
        assert_eq!(author["name"], "bob");
        assert_eq!(author["avatar"], 7);
        assert_eq!(author["verified"], true);
        assert_eq!(author["oauth_verified"], false);
        assert_eq!(author["badge"], serde_json::to_value(&badge).unwrap());
        assert_eq!(author["groups"], serde_json::to_value(vec![badge]).unwrap());
        let post = post_json(2, "a4e91c20b7d3e1f0", "hi", &[], None, None, None, None, None, Utc::now(), false, Some(&author));
        assert_eq!(post["author"], author);
        assert!(post.get("you").is_none());
        let gone = tombstone_author();
        assert_eq!(gone["name"], "deleted");
        assert!(gone["avatar"].is_null());
        assert_eq!(gone["verified"], false);
        assert_eq!(gone["oauth_verified"], false);
        assert!(gone["badge"].is_null());
        assert_eq!(gone["groups"], json!([]));
        assert!(gone.get("id").is_none());
    }

    #[test]
    fn the_baseline_seeds_eight_boards() {
        let sql = include_str!("../migrations/0001-baseline.sql");
        for slug in ["meta", "random", "tech", "games", "auto", "anime", "music", "soc"] {
            assert!(sql.contains(&format!("('{slug}', ")), "{slug}");
        }
        let filled = include_str!("../migrations/0004-board-category.sql");
        for slug in ["meta", "random", "tech", "games", "auto", "anime", "music", "soc"] {
            assert!(filled.contains(&format!("'{slug}'")), "{slug} has a category");
        }
        assert!(!filled.contains("DELETE"));
        let seed = include_str!("../../scripts/seed-boards.sql");
        assert!(seed.contains("as_account"));
        assert!(seed.contains("'seed'"));
        assert!(seed.contains("reply_to"));
        assert!(seed.contains("board_post_images"));
        assert!(seed.contains("chat_audio"));
    }

    async fn admin_state() -> AppState {
        let mut s = crate::test_state(crate::auth::tests::test_db().await, crate::shield::Config::from_vars(|_| None)).await;
        s.ops_token = Some("admin-test-token".into());
        s
    }

    fn ops() -> HeaderMap {
        let mut h = HeaderMap::new();
        h.insert(header::AUTHORIZATION, HeaderValue::from_static("Bearer admin-test-token"));
        h
    }

    async fn body_of(res: Response) -> Value {
        assert!(res.status().is_success(), "{}", res.status());
        serde_json::from_slice(&axum::body::to_bytes(res.into_body(), usize::MAX).await.unwrap()).unwrap()
    }

    fn first() -> Query<PageQuery> {
        Query(PageQuery { page: None })
    }

    #[tokio::test]
    #[ignore]
    async fn an_upload_take_down_marks_it_removed_and_keeps_the_file() {
        let s = admin_state().await;
        let image: Uuid = sqlx::query_scalar("INSERT INTO chat_images (id, mime, intended_kind) VALUES (gen_random_uuid(), 'image/webp', 'board') RETURNING id").fetch_one(&s.db).await.unwrap();
        assert_eq!(admin_upload_take_down(State(s.clone()), HeaderMap::new(), Path(image)).await.unwrap_err().status(), StatusCode::FORBIDDEN);
        assert_eq!(admin_upload_take_down(State(s.clone()), ops(), Path(Uuid::from_u128(rand::random()))).await.unwrap_err().status(), StatusCode::NOT_FOUND);
        for _ in 0..2 {
            assert_eq!(admin_upload_take_down(State(s.clone()), ops(), Path(image)).await.unwrap().status(), StatusCode::NO_CONTENT);
        }
        let removed: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM media_removed WHERE id = $1 AND kind = 'image')").bind(image).fetch_one(&s.db).await.unwrap();
        let kept: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM chat_images WHERE id = $1)").bind(image).fetch_one(&s.db).await.unwrap();
        assert!(removed && kept);
        assert_eq!(media::missing(&s.db, Kind::Image, image).await.status(), StatusCode::GONE);
        let listed = body_of(admin_uploads(State(s.clone()), ops(), first()).await.unwrap()).await;
        let row = listed["rows"].as_array().into_iter().flatten().find(|u| u["id"] == json!(image)).cloned().unwrap_or(Value::Null);
        assert_eq!(row["removed"], json!(true), "{listed}");
        sqlx::query("DELETE FROM media_removed WHERE id = $1").bind(image).execute(&s.db).await.unwrap();
        sqlx::query("DELETE FROM chat_images WHERE id = $1").bind(image).execute(&s.db).await.unwrap();
    }

    #[tokio::test]
    #[ignore]
    async fn a_board_nobody_has_costs_no_connection() {
        use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
        let mut s = admin_state().await;
        let taken = std::sync::Arc::new((AtomicBool::new(false), AtomicUsize::new(0), tokio::sync::Notify::new()));
        let (on_take, on_return) = (taken.clone(), taken.clone());
        s.db = sqlx::postgres::PgPoolOptions::new()
            .max_connections(2)
            .test_before_acquire(false)
            .before_acquire(move |_, _| {
                let taken = on_take.clone();
                Box::pin(async move {
                    if taken.0.load(Ordering::SeqCst) && taken.1.fetch_add(1, Ordering::SeqCst) % 2 == 1 {
                        taken.2.notified().await;
                    }
                    Ok(true)
                })
            })
            .after_release(move |_, _| {
                if on_return.0.load(Ordering::SeqCst) {
                    on_return.2.notify_one();
                }
                Box::pin(async { Ok(true) })
            })
            .connect(&std::env::var("TEST_DATABASE_URL").unwrap())
            .await
            .unwrap();
        drop(tokio::try_join!(s.db.acquire(), s.db.acquire()).unwrap());
        while s.db.num_idle() < 2 {
            tokio::task::yield_now().await;
        }
        taken.0.store(true, Ordering::SeqCst);
        let refused = find_thread(&s, "nobodyhasthis", "x").await.err().expect("no such board");
        assert_eq!((refused.status(), refused.message()), (StatusCode::NOT_FOUND, "no such board"));
        assert_eq!(taken.1.load(Ordering::SeqCst), 2, "both lookups took a connection");
        assert_eq!(s.db.size(), 2, "a connection was lost");
    }

    #[tokio::test]
    #[ignore]
    async fn admin_lists_and_writes_need_an_admin() {
        let s = admin_state().await;
        let nobody = HeaderMap::new();
        let mut wrong = HeaderMap::new();
        wrong.insert(header::AUTHORIZATION, HeaderValue::from_static("Bearer nope"));
        for h in [nobody, wrong] {
            let refused = [
                admin_boards(State(s.clone()), h.clone()).await.unwrap_err(),
                admin_threads(State(s.clone()), h.clone(), Path("meta".into()), first()).await.unwrap_err(),
                admin_posts(State(s.clone()), h.clone(), Path(("meta".into(), "x".into())), first()).await.unwrap_err(),
                admin_uploads(State(s.clone()), h.clone(), first()).await.unwrap_err(),
                admin_news(State(s.clone()), h.clone(), first()).await.unwrap_err(),
                admin_news_delete(State(s.clone()), h.clone(), Path(Uuid::nil())).await.unwrap_err(),
                admin_board_order(State(s.clone()), h.clone(), Ok(Json(BoardOrder { slugs: vec![] }))).await.unwrap_err(),
            ];
            for err in refused {
                assert_eq!(err.status(), StatusCode::FORBIDDEN);
            }
        }
        assert_eq!(admin_boards(State(s.clone()), ops()).await.unwrap().status(), StatusCode::OK);
        assert_eq!(admin_threads(State(s.clone()), ops(), Path("nosuchboard".into()), first()).await.unwrap_err().status(), StatusCode::NOT_FOUND);
    }

    #[tokio::test]
    #[ignore]
    async fn the_cap_archives_sunk_then_the_oldest_threads_and_keeps_stickies() {
        let s = admin_state().await;
        let db = s.db.clone();
        let slug = format!("cap{}", std::process::id());
        let board: Uuid = sqlx::query_scalar("INSERT INTO boards (slug, name, hue, slot_cap, bump_limit, post_max, position) VALUES ($1, $1, 1, 3, 10, 100, 78) RETURNING id").bind(&slug).fetch_one(&db).await.unwrap();
        for (t, sticky, sunk, age) in [("pinned", true, false, 300.0), ("sunk", false, true, 0.0), ("old", false, false, 200.0), ("mid", false, false, 100.0), ("new", false, false, 50.0)] {
            sqlx::query("INSERT INTO board_threads (board_id, slug, subject, poster_hash, bump_limit, auto_archive, sticky, sunk, bumped_at) VALUES ($1, $2, $2, '\x01', 10, true, $3, $4, now() - make_interval(secs => $5))")
                .bind(board)
                .bind(t)
                .bind(sticky)
                .bind(sunk)
                .bind(age)
                .execute(&db)
                .await
                .unwrap();
        }
        let mut tx = db.begin().await.unwrap();
        prune(&mut tx, board).await.unwrap();
        tx.commit().await.unwrap();
        let kept: Vec<String> = sqlx::query_scalar("SELECT slug FROM board_threads WHERE board_id = $1 AND archived_at IS NULL ORDER BY slug").bind(board).fetch_all(&db).await.unwrap();
        assert_eq!(kept, ["mid", "new", "pinned"]);
    }

    fn words(text: &str) -> Json<WriteBody> {
        Json(WriteBody { subject: None, text: Some(text.into()), image_id: None, image_ids: Vec::new(), audio_id: None, file_id: None, reply_to: None, as_account: false, as_name: None, continues: None, turnstile_token: None, order: Vec::new(), primary: None })
    }

    async fn code_of(err: ApiError) -> (StatusCode, Value) {
        let res = err.into_response();
        let status = res.status();
        (status, serde_json::from_slice(&axum::body::to_bytes(res.into_body(), usize::MAX).await.unwrap()).unwrap())
    }

    #[tokio::test]
    #[ignore]
    async fn db_archived_board_blocks_replies_and_marks_thread_closed() {
        if std::env::var("BOARD_POSTER_KEY").is_err() {
            return;
        }
        let s = admin_state().await;
        let db = s.db.clone();
        let run = std::process::id();
        let slug = format!("arc{run}");
        let thread = format!("open-thread-{run}");
        let name = format!("arc{run}");
        let who = crate::auth::tests::row(&db, &name, None).await;
        let board: Uuid = sqlx::query_scalar("INSERT INTO boards (slug, name, hue, slot_cap, bump_limit, post_max, position) VALUES ($1, $1, 1, 10, 10, 100, 79) RETURNING id").bind(&slug).fetch_one(&db).await.unwrap();
        let tid: Uuid = sqlx::query_scalar("INSERT INTO board_threads (board_id, slug, subject, poster_hash, bump_limit, auto_archive) VALUES ($1, $2, 'open', '\x01', 10, true) RETURNING id").bind(board).bind(&thread).fetch_one(&db).await.unwrap();
        sqlx::query("INSERT INTO board_anons (thread_id, poster_hash, anon) VALUES ($1, '\x01', 'a1')").bind(tid).execute(&db).await.unwrap();
        let post: i64 = sqlx::query_scalar("INSERT INTO board_posts (thread_id, poster_hash, anon, body) VALUES ($1, '\x01', 'a1', 'first') RETURNING public_id").bind(tid).fetch_one(&db).await.unwrap();
        sqlx::query("UPDATE boards SET archived_at = now() WHERE id = $1").bind(board).execute(&db).await.unwrap();

        let found = find_thread(&s, &slug, &thread).await.unwrap();
        assert!(found.board_archived);
        assert!(!found.archived);
        let page = body_of(thread_page(State(s.clone()), Path((slug.clone(), thread.clone())), Query(ListQuery { cursor: None, limit: None, after: None, before: None, board: None })).await.unwrap()).await;
        assert_eq!(page["thread"]["archived"], false);
        assert_eq!(page["thread"]["closed"], true);
        let posted: DateTime<Utc> = sqlx::query_scalar("SELECT created_at FROM board_posts WHERE public_id = $1").bind(post).fetch_one(&db).await.unwrap();
        assert_eq!(page["thread"]["lastPostAt"], json!(ms(posted)));

        let me = crate::auth::Account { id: who, name: name.clone() };
        let refused = reply(State(s.clone()), HeaderMap::new(), Path((slug.clone(), thread.clone())), Me(Some(me.clone())), words("late")).await.unwrap_err();
        let (status, body) = code_of(refused).await;
        assert_eq!(status, StatusCode::CONFLICT);
        assert_eq!(body["code"], "comments_closed");
        let asked = ask(State(s.clone()), HeaderMap::new(), Path((slug.clone(), thread.clone(), post)), Me(Some(me))).await.unwrap_err();
        let (status, body) = code_of(asked).await;
        assert_eq!(status, StatusCode::CONFLICT);
        assert_eq!(body["code"], "comments_closed");
        let posts: i64 = sqlx::query_scalar("SELECT count(*) FROM board_posts WHERE thread_id = $1").bind(tid).fetch_one(&db).await.unwrap();
        assert_eq!(posts, 1);

        sqlx::query("DELETE FROM board_posts WHERE thread_id = $1").bind(tid).execute(&db).await.unwrap();
        sqlx::query("DELETE FROM board_anons WHERE thread_id = $1").bind(tid).execute(&db).await.unwrap();
        sqlx::query("DELETE FROM board_threads WHERE id = $1").bind(tid).execute(&db).await.unwrap();
        sqlx::query("DELETE FROM boards WHERE id = $1").bind(board).execute(&db).await.unwrap();
        sqlx::query("DELETE FROM users WHERE id = $1").bind(who).execute(&db).await.unwrap();
    }

    #[tokio::test]
    #[ignore]
    async fn db_post_numbers_follow_insert_order_across_connections() {
        let db = crate::auth::tests::test_db().await;
        let run = std::process::id();
        let thread = format!("seq-thread-{run}");
        let tid: Uuid = sqlx::query_scalar("INSERT INTO board_threads (board_id, slug, subject, poster_hash, bump_limit, auto_archive) SELECT id, $1, 'seq', '\x01', 10, true FROM boards WHERE slug = 'tech' RETURNING id").bind(&thread).fetch_one(&db).await.unwrap();
        sqlx::query("INSERT INTO board_anons (thread_id, poster_hash, anon) VALUES ($1, '\x01', 'a1')").bind(tid).execute(&db).await.unwrap();
        let mut a = db.acquire().await.unwrap();
        let mut b = db.acquire().await.unwrap();
        let mut ids = Vec::new();
        for i in 0..4 {
            let conn = if i % 2 == 0 { &mut *a } else { &mut *b };
            let id: i64 = sqlx::query_scalar("INSERT INTO board_posts (thread_id, poster_hash, anon, body) VALUES ($1, '\x01', 'a1', 'n') RETURNING public_id").bind(tid).fetch_one(conn).await.unwrap();
            ids.push(id);
        }
        drop((a, b));
        assert!(ids.windows(2).all(|w| w[1] > w[0]), "post numbers {ids:?}");
        sqlx::query("DELETE FROM board_posts WHERE thread_id = $1").bind(tid).execute(&db).await.unwrap();
        sqlx::query("DELETE FROM board_anons WHERE thread_id = $1").bind(tid).execute(&db).await.unwrap();
        sqlx::query("DELETE FROM board_threads WHERE id = $1").bind(tid).execute(&db).await.unwrap();
    }

    #[tokio::test]
    #[ignore]
    async fn db_admin_thread_restore_enforces_slot_cap() {
        let s = admin_state().await;
        let db = s.db.clone();
        let slug = format!("rst{}", std::process::id());
        let cap = 2;
        let board: Uuid = sqlx::query_scalar("INSERT INTO boards (slug, name, hue, slot_cap, bump_limit, post_max, position) VALUES ($1, $1, 1, $2, 10, 100, 80) RETURNING id").bind(&slug).bind(cap).fetch_one(&db).await.unwrap();
        for (t, age, archived) in [("old", 200.0, false), ("mid", 100.0, false), ("back", 10.0, true)] {
            sqlx::query("INSERT INTO board_threads (board_id, slug, subject, poster_hash, bump_limit, auto_archive, bumped_at, archived_at, archive_reason) VALUES ($1, $2, $2, '\x01', 10, true, now() - make_interval(secs => $3), CASE WHEN $4 THEN now() END, CASE WHEN $4 THEN 'admin' END)")
                .bind(board)
                .bind(t)
                .bind(age)
                .bind(archived)
                .execute(&db)
                .await
                .unwrap();
        }
        let active = |db: sqlx::PgPool| async move { sqlx::query_scalar::<_, String>("SELECT slug FROM board_threads WHERE board_id = $1 AND archived_at IS NULL ORDER BY slug").bind(board).fetch_all(&db).await.unwrap() };
        let r = s.redis.clone();
        let latest = |mut r: crate::timings::Redis| async move {
            let reply: redis::streams::StreamRangeReply = redis::AsyncCommands::xrevrange_count(&mut r, crate::presence::EVENTS_KEY, "+", "-", 1).await.unwrap();
            reply.ids.first().map(|e| e.id.clone()).unwrap_or_else(|| "0".into())
        };
        let heard = |mut r: crate::timings::Redis, since: String, board: String, kind: &'static str| async move {
            let after: redis::streams::StreamRangeReply = redis::AsyncCommands::xrange(&mut r, crate::presence::EVENTS_KEY, format!("({since}"), "+").await.unwrap();
            after
                .ids
                .iter()
                .filter(|e| e.get::<String>("type").as_deref() == Some(kind) && e.get::<String>("board").as_deref() == Some(board.as_str()))
                .map(|e| serde_json::from_str::<Value>(&e.get::<String>("data").unwrap()).unwrap())
                .collect::<Vec<Value>>()
        };

        let since = latest(r.clone()).await;
        assert_eq!(admin_thread_restore(State(s.clone()), ops(), Path((slug.clone(), "back".into()))).await.unwrap().status(), StatusCode::NO_CONTENT);
        let told = heard(r.clone(), since.clone(), slug.clone(), "board_thread_state").await;
        let counted = heard(r.clone(), since, slug.clone(), "board_counts").await;
        assert_eq!(counted.len(), 1);
        assert_eq!((counted[0]["board"].clone(), counted[0]["threads"].clone(), counted[0]["posts"].clone(), counted[0]["images"].clone(), counted[0]["archived"].clone()), (json!(slug), json!(2), json!(2), json!(0), json!(1)));
        assert!(counted[0]["at"].as_i64().unwrap() > 0);
        let gone: Vec<&Value> = told.iter().filter(|e| e["slug"] == "old").collect();
        assert_eq!(gone.len(), 1);
        assert_eq!(*gone[0], json!({ "board": slug, "slug": "old", "archived": true, "closed": true, "sunk": false, "sticky": false }));
        let back: Vec<&Value> = told.iter().filter(|e| e["slug"] == "back").collect();
        assert_eq!(back.len(), 1);
        assert_eq!((back[0]["archived"].clone(), back[0]["closed"].clone()), (json!(false), json!(false)));
        let kept = active(db.clone()).await;
        assert!(kept.len() <= cap as usize);
        assert_eq!(kept, ["back", "mid"]);
        let reason: Option<String> = sqlx::query_scalar("SELECT archive_reason FROM board_threads WHERE board_id = $1 AND slug = 'old'").bind(board).fetch_one(&db).await.unwrap();
        assert_eq!(reason.as_deref(), Some("cap"));

        let mut tx = db.begin().await.unwrap();
        sqlx::query("UPDATE board_threads SET archived_at = NULL, archive_reason = NULL WHERE board_id = $1 AND slug = 'old'").bind(board).execute(&mut *tx).await.unwrap();
        let displaced = prune(&mut tx, board).await.unwrap();
        tx.commit().await.unwrap();
        assert_eq!(displaced, [("old".to_string(), false, false)]);
        let kept = active(db.clone()).await;
        assert!(kept.len() <= cap as usize);
        assert_eq!(kept, ["back", "mid"]);

        sqlx::query("UPDATE board_threads SET archived_at = now(), archive_reason = 'admin' WHERE board_id = $1 AND slug = 'mid'").bind(board).execute(&db).await.unwrap();
        sqlx::query("UPDATE boards SET archived_at = now() WHERE id = $1").bind(board).execute(&db).await.unwrap();
        let since = latest(r.clone()).await;
        assert_eq!(admin_thread_restore(State(s.clone()), ops(), Path((slug.clone(), "mid".into()))).await.unwrap().status(), StatusCode::NO_CONTENT);
        let told = heard(r.clone(), since.clone(), slug.clone(), "board_thread_state").await;
        assert!(heard(r.clone(), since, slug.clone(), "board_counts").await.is_empty(), "an archived board is off the list, so it sends no counts");
        let mid: Vec<&Value> = told.iter().filter(|e| e["slug"] == "mid").collect();
        assert_eq!(mid.len(), 1);
        assert_eq!((mid[0]["archived"].clone(), mid[0]["closed"].clone()), (json!(false), json!(true)));

        sqlx::query("DELETE FROM board_threads WHERE board_id = $1").bind(board).execute(&db).await.unwrap();
        sqlx::query("DELETE FROM boards WHERE id = $1").bind(board).execute(&db).await.unwrap();
    }

    #[tokio::test]
    #[ignore]
    async fn admin_board_writes_refuse_bad_values_and_missing_targets() {
        let s = admin_state().await;
        let db = s.db.clone();
        let run = std::process::id();
        let slug = format!("chk{run}");
        let missing = format!("nope{run}");
        let write = |f: fn(&mut BoardWrite)| {
            let mut w = BoardWrite { slug: Some(slug.clone()), title: Some("checks".into()), ..Default::default() };
            f(&mut w);
            Ok(Json(w))
        };
        let bad: [fn(&mut BoardWrite); 10] = [
            |w| w.hue = Some(400),
            |w| w.hue = Some(-1),
            |w| w.slots = Some(0),
            |w| w.bump_limit = Some(-5),
            |w| w.post_max = Some(0),
            |w| w.post_max = Some(8001),
            |w| w.title = None,
            |w| w.title = Some("   ".into()),
            |w| w.title = Some("x".repeat(BOARD_TITLE_MAX + 1)),
            |w| w.slug = Some(String::new()),
        ];
        for f in bad {
            assert_eq!(admin_board_create(State(s.clone()), ops(), write(f)).await.unwrap_err().status(), StatusCode::BAD_REQUEST);
        }
        let none: Option<Uuid> = sqlx::query_scalar("SELECT id FROM boards WHERE slug = $1").bind(&slug).fetch_optional(&db).await.unwrap();
        assert!(none.is_none());
        assert_eq!(admin_board_create(State(s.clone()), ops(), write(|w| { w.hue = Some(359); w.post_max = Some(8000); })).await.unwrap().status(), StatusCode::CREATED);
        assert_eq!(admin_board_create(State(s.clone()), ops(), write(|_| {})).await.unwrap_err().status(), StatusCode::CONFLICT);

        let patch = |f: fn(&mut BoardWrite)| {
            let mut w = BoardWrite::default();
            f(&mut w);
            Ok(Json(w))
        };
        let bad_patch: [fn(&mut BoardWrite); 7] = [
            |w| w.hue = Some(360),
            |w| w.slots = Some(0),
            |w| w.bump_limit = Some(0),
            |w| w.post_max = Some(9000),
            |w| w.title = Some(String::new()),
            |w| w.title = Some(" ".into()),
            |w| w.title = Some("x".repeat(BOARD_TITLE_MAX + 1)),
        ];
        for f in bad_patch {
            assert_eq!(admin_board_patch(State(s.clone()), ops(), Path(slug.clone()), patch(f)).await.unwrap_err().status(), StatusCode::BAD_REQUEST);
        }
        let row: (String, i16, i32, i32) = sqlx::query_as("SELECT name, hue, slot_cap, post_max FROM boards WHERE slug = $1").bind(&slug).fetch_one(&db).await.unwrap();
        assert_eq!(row, ("checks".to_string(), 359, 150, 8000));
        assert_eq!(admin_board_patch(State(s.clone()), ops(), Path(slug.clone()), patch(|w| { w.hue = Some(0); w.title = Some(" renamed ".into()); })).await.unwrap().status(), StatusCode::NO_CONTENT);
        let row: (String, i16) = sqlx::query_as("SELECT name, hue FROM boards WHERE slug = $1").bind(&slug).fetch_one(&db).await.unwrap();
        assert_eq!(row, ("renamed".to_string(), 0));
        assert_eq!(admin_board_patch(State(s.clone()), ops(), Path(missing.clone()), patch(|_| {})).await.unwrap_err().status(), StatusCode::NOT_FOUND);

        assert_eq!(admin_board_archive(State(s.clone()), ops(), Path(missing.clone())).await.unwrap_err().status(), StatusCode::NOT_FOUND);
        assert_eq!(admin_board_restore(State(s.clone()), ops(), Path(missing.clone())).await.unwrap_err().status(), StatusCode::NOT_FOUND);
        let mut r = s.redis.clone();
        let before: redis::streams::StreamRangeReply = redis::AsyncCommands::xrevrange_count(&mut r, crate::presence::EVENTS_KEY, "+", "-", 1).await.unwrap();
        let since = before.ids.first().map(|e| e.id.clone()).unwrap_or_else(|| "0".into());
        assert_eq!(admin_board_archive(State(s.clone()), ops(), Path(slug.clone())).await.unwrap().status(), StatusCode::NO_CONTENT);
        assert_eq!(admin_board_archive(State(s.clone()), ops(), Path(slug.clone())).await.unwrap().status(), StatusCode::NO_CONTENT);
        assert_eq!(admin_board_restore(State(s.clone()), ops(), Path(slug.clone())).await.unwrap().status(), StatusCode::NO_CONTENT);
        let after: redis::streams::StreamRangeReply = redis::AsyncCommands::xrange(&mut r, crate::presence::EVENTS_KEY, format!("({since}"), "+").await.unwrap();
        let lists = after.ids.iter().filter(|e| e.get::<String>("type").as_deref() == Some("board_list")).count();
        assert!(lists >= 3, "each archive and restore tells board:feed the list changed, got {lists}");

        let edit = |title: Option<&str>| Ok(Json(NewsWrite { slug: None, title: title.map(str::to_owned), body: None, href: None, publish: None, images: None }));
        assert_eq!(admin_news_patch(State(s.clone()), ops(), Path(Uuid::nil()), edit(Some("x"))).await.unwrap_err().status(), StatusCode::NOT_FOUND);
        let news: Uuid = sqlx::query_scalar("INSERT INTO site_news (slug, title, actor) VALUES ($1, 'kept', 'ops') RETURNING id").bind(&slug).fetch_one(&db).await.unwrap();
        assert_eq!(admin_news_patch(State(s.clone()), ops(), Path(news), edit(Some("  "))).await.unwrap_err().status(), StatusCode::BAD_REQUEST);
        assert_eq!(admin_news_patch(State(s.clone()), ops(), Path(news), edit(None)).await.unwrap().status(), StatusCode::NO_CONTENT);
        assert_eq!(sqlx::query_scalar::<_, String>("SELECT title FROM site_news WHERE id = $1").bind(news).fetch_one(&db).await.unwrap(), "kept");
        assert_eq!(admin_news_patch(State(s.clone()), ops(), Path(news), edit(Some(" new "))).await.unwrap().status(), StatusCode::NO_CONTENT);
        assert_eq!(sqlx::query_scalar::<_, String>("SELECT title FROM site_news WHERE id = $1").bind(news).fetch_one(&db).await.unwrap(), "new");
        sqlx::query("DELETE FROM site_news WHERE id = $1").bind(news).execute(&db).await.unwrap();

        assert_eq!(admin_unban(State(s.clone()), ops(), Path(Uuid::nil())).await.unwrap_err().status(), StatusCode::NOT_FOUND);
        let ban: Uuid = sqlx::query_scalar("INSERT INTO board_bans (poster_hash, reason, actor) VALUES ($1, 'x', 'ops') RETURNING id").bind(format!("chk{run}").into_bytes()).fetch_one(&db).await.unwrap();
        assert_eq!(admin_unban(State(s.clone()), ops(), Path(ban)).await.unwrap().status(), StatusCode::NO_CONTENT);
        assert_eq!(admin_unban(State(s.clone()), ops(), Path(ban)).await.unwrap().status(), StatusCode::NO_CONTENT);
        sqlx::query("DELETE FROM board_bans WHERE id = $1").bind(ban).execute(&db).await.unwrap();

        let board: Uuid = sqlx::query_scalar("SELECT id FROM boards WHERE slug = $1").bind(&slug).fetch_one(&db).await.unwrap();
        let from: Uuid = sqlx::query_scalar("INSERT INTO board_threads (board_id, slug, subject, poster_hash, bump_limit, auto_archive) VALUES ($1, 'from', 'from', '\x01', 10, true) RETURNING id").bind(board).fetch_one(&db).await.unwrap();
        let to: Uuid = sqlx::query_scalar("INSERT INTO board_threads (board_id, slug, subject, poster_hash, bump_limit, auto_archive) VALUES ($1, 'to', 'to', '\x01', 10, true) RETURNING id").bind(board).fetch_one(&db).await.unwrap();
        sqlx::query("INSERT INTO board_continuations (from_id, to_id) VALUES ($1, $2)").bind(from).bind(to).execute(&db).await.unwrap();
        assert_eq!(unlink(State(s.clone()), ops(), Path((slug.clone(), "from".into(), Uuid::nil()))).await.unwrap_err().status(), StatusCode::NOT_FOUND);
        assert_eq!(unlink(State(s.clone()), ops(), Path((slug.clone(), "from".into(), to))).await.unwrap().status(), StatusCode::NO_CONTENT);
        assert_eq!(unlink(State(s.clone()), ops(), Path((slug.clone(), "from".into(), to))).await.unwrap_err().status(), StatusCode::NOT_FOUND);

        sqlx::query("DELETE FROM board_threads WHERE board_id = $1").bind(board).execute(&db).await.unwrap();
        sqlx::query("DELETE FROM boards WHERE id = $1").bind(board).execute(&db).await.unwrap();
    }

    #[tokio::test]
    #[ignore]
    async fn admin_board_category_is_saved_cleared_and_listed() {
        let s = admin_state().await;
        let db = s.db.clone();
        let run = std::process::id();
        let bare = format!("cat{run}");
        let filed = format!("cot{run}");
        let create = |slug: &str, category: Option<&str>| Ok(Json(BoardWrite { slug: Some(slug.into()), title: Some(slug.into()), category: category.map(Into::into), ..Default::default() }));
        let long = "x".repeat(BOARD_CATEGORY_MAX + 1);
        assert_eq!(admin_board_create(State(s.clone()), ops(), create(&bare, Some(&long))).await.unwrap_err().status(), StatusCode::BAD_REQUEST);
        assert_eq!(admin_board_create(State(s.clone()), ops(), create(&bare, None)).await.unwrap().status(), StatusCode::CREATED);
        assert_eq!(admin_board_create(State(s.clone()), ops(), create(&filed, Some("  Video   Games "))).await.unwrap().status(), StatusCode::CREATED);
        let listed = list_boards(State(s.clone())).await.unwrap();
        let body: Value = serde_json::from_slice(&axum::body::to_bytes(listed.into_body(), usize::MAX).await.unwrap()).unwrap();
        let category = |slug: &str| body["boards"].as_array().unwrap().iter().find(|b| b["slug"] == slug).map(|b| b["category"].clone());
        assert_eq!(category(&bare), Some(json!("")));
        assert_eq!(category(&filed), Some(json!("video games")));
        let patch = |category: &str| Ok(Json(BoardWrite { category: Some(category.into()), ..Default::default() }));
        assert_eq!(admin_board_patch(State(s.clone()), ops(), Path(bare.clone()), patch(&long)).await.unwrap_err().status(), StatusCode::BAD_REQUEST);
        assert_eq!(admin_board_patch(State(s.clone()), ops(), Path(bare.clone()), patch("ai stuff")).await.unwrap().status(), StatusCode::NO_CONTENT);
        assert_eq!(admin_board_patch(State(s.clone()), ops(), Path(filed.clone()), patch(" ")).await.unwrap().status(), StatusCode::NO_CONTENT);
        assert_eq!(admin_board_patch(State(s.clone()), ops(), Path(bare.clone()), Ok(Json(BoardWrite { hue: Some(9), ..Default::default() }))).await.unwrap().status(), StatusCode::NO_CONTENT);
        let rows: Vec<(String, String)> = sqlx::query_as("SELECT slug, category FROM boards WHERE slug = ANY($1) ORDER BY slug").bind(vec![bare.clone(), filed.clone()]).fetch_all(&db).await.unwrap();
        assert_eq!(rows, vec![(bare.clone(), "ai stuff".to_string()), (filed.clone(), String::new())]);
        sqlx::query("DELETE FROM boards WHERE slug = ANY($1)").bind(vec![bare, filed]).execute(&db).await.unwrap();
    }

    #[tokio::test]
    #[ignore]
    async fn db_restoring_an_old_thread_on_a_full_board_keeps_it_and_pushes_the_oldest_out() {
        let s = admin_state().await;
        let db = s.db.clone();
        let slug = format!("rfu{}", std::process::id());
        let board: Uuid = sqlx::query_scalar("INSERT INTO boards (slug, name, hue, slot_cap, bump_limit, post_max, position) VALUES ($1, $1, 1, 2, 10, 100, 81) RETURNING id").bind(&slug).fetch_one(&db).await.unwrap();
        for (t, age, archived) in [("older", 100.0, false), ("newer", 50.0, false), ("ancient", 500.0, true)] {
            sqlx::query("INSERT INTO board_threads (board_id, slug, subject, poster_hash, bump_limit, auto_archive, bumped_at, archived_at, archive_reason) VALUES ($1, $2, $2, '\x01', 10, true, now() - make_interval(secs => $3), CASE WHEN $4 THEN now() END, CASE WHEN $4 THEN 'admin' END)")
                .bind(board)
                .bind(t)
                .bind(age)
                .bind(archived)
                .execute(&db)
                .await
                .unwrap();
        }
        assert_eq!(admin_thread_restore(State(s.clone()), ops(), Path((slug.clone(), "ancient".into()))).await.unwrap().status(), StatusCode::NO_CONTENT);
        let live: Vec<String> = sqlx::query_scalar("SELECT slug FROM board_threads WHERE board_id = $1 AND archived_at IS NULL ORDER BY slug").bind(board).fetch_all(&db).await.unwrap();
        assert_eq!(live, ["ancient", "newer"]);
        let reason: Option<String> = sqlx::query_scalar("SELECT archive_reason FROM board_threads WHERE board_id = $1 AND slug = 'older'").bind(board).fetch_one(&db).await.unwrap();
        assert_eq!(reason.as_deref(), Some("cap"));
        let count: i32 = sqlx::query_scalar("SELECT thread_count FROM boards WHERE id = $1").bind(board).fetch_one(&db).await.unwrap();
        assert_eq!(count, 2);

        let mut tx = db.begin().await.unwrap();
        sqlx::query("INSERT INTO board_threads (board_id, slug, subject, poster_hash, bump_limit, auto_archive) VALUES ($1, 'fresh', 'fresh', '\x01', 10, true)").bind(board).execute(&mut *tx).await.unwrap();
        let displaced = prune(&mut tx, board).await.unwrap();
        tx.commit().await.unwrap();
        assert_eq!(displaced, [("newer".to_string(), false, false)]);
        let live: Vec<String> = sqlx::query_scalar("SELECT slug FROM board_threads WHERE board_id = $1 AND archived_at IS NULL ORDER BY slug").bind(board).fetch_all(&db).await.unwrap();
        assert_eq!(live, ["ancient", "fresh"]);

        sqlx::query("DELETE FROM board_threads WHERE board_id = $1").bind(board).execute(&db).await.unwrap();
        sqlx::query("DELETE FROM boards WHERE id = $1").bind(board).execute(&db).await.unwrap();
    }

    #[test]
    fn a_ban_reason_is_told_to_the_poster() {
        assert_eq!(banned_words(""), "banned");
        assert_eq!(banned_words("  "), "banned");
        assert_eq!(banned_words(" spam "), "banned: spam");
        assert_eq!(banned_words(&"x".repeat(300)), format!("banned: {}", "x".repeat(BAN_REASON_MAX)));
        assert_eq!(ban_reason(None).unwrap(), "");
        assert_eq!(ban_reason(Some("  spam ".into())).unwrap(), "spam");
        assert_eq!(ban_reason(Some(format!(" {} ", "é".repeat(BAN_REASON_MAX)))).unwrap().chars().count(), BAN_REASON_MAX);
        assert_eq!(ban_reason(Some("x".repeat(BAN_REASON_MAX + 1))).unwrap_err().status(), StatusCode::BAD_REQUEST);
    }

    #[tokio::test]
    #[ignore]
    async fn db_network_bans_need_a_network_and_reasons_are_shown() {
        let s = admin_state().await;
        let db = s.db.clone();
        let run = std::process::id();
        let slug = format!("nbn{run}");
        let hash = format!("nbn-poster-{run}").into_bytes();
        let board: Uuid = sqlx::query_scalar("INSERT INTO boards (slug, name, hue, slot_cap, bump_limit, post_max, position) VALUES ($1, $1, 1, 10, 10, 100, 82) RETURNING id").bind(&slug).fetch_one(&db).await.unwrap();
        let tid: Uuid = sqlx::query_scalar("INSERT INTO board_threads (board_id, slug, subject, poster_hash, bump_limit, auto_archive) VALUES ($1, 't', 't', $2, 10, true) RETURNING id").bind(board).bind(&hash).fetch_one(&db).await.unwrap();
        sqlx::query("INSERT INTO board_anons (thread_id, poster_hash, anon) VALUES ($1, $2, 'a1')").bind(tid).bind(&hash).execute(&db).await.unwrap();
        let bare: i64 = sqlx::query_scalar("INSERT INTO board_posts (thread_id, poster_hash, anon, body) VALUES ($1, $2, 'a1', 'no net') RETURNING public_id").bind(tid).bind(&hash).fetch_one(&db).await.unwrap();
        let netted: i64 = sqlx::query_scalar("INSERT INTO board_posts (thread_id, poster_hash, anon, body, net_hash) VALUES ($1, $2, 'a1', 'net', $3) RETURNING public_id").bind(tid).bind(&hash).bind(format!("nbn-net-{run}")).fetch_one(&db).await.unwrap();
        let ask = |post: i64, scope: &[&str], reason: Option<&str>| BanBody { post_id: Some(post), user: None, scope: Some(scope.iter().map(|s| s.to_string()).collect()), reason: reason.map(Into::into), expires_at: None };
        let bans_on = |db: sqlx::PgPool, hash: Vec<u8>, net: String| async move { sqlx::query_scalar::<_, i64>("SELECT count(*) FROM board_bans WHERE poster_hash = $1 OR net_hash = $2").bind(hash).bind(net).fetch_one(&db).await.unwrap() };

        for scope in [&["net"][..], &["poster", "net"][..]] {
            let err = admin_ban(State(s.clone()), ops(), Ok(Json(ask(bare, scope, None)))).await.unwrap_err();
            assert_eq!(err.status(), StatusCode::BAD_REQUEST);
            assert_eq!(err.message(), "this post has no network");
        }
        for never in [i64::MAX, i64::MIN] {
            let endless = BanBody { expires_at: Some(never), ..ask(bare, &["poster"], None) };
            assert_eq!(admin_ban(State(s.clone()), ops(), Ok(Json(endless))).await.map(|r| r.status()).map_err(|e| e.status()), Err(StatusCode::BAD_REQUEST));
        }
        assert_eq!(bans_on(db.clone(), hash.clone(), format!("nbn-net-{run}")).await, 0);

        let refuse = format!("nbn_refuse_{run}");
        sqlx::raw_sql(&format!(
            "CREATE FUNCTION {refuse}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'refused'; END $$;
             CREATE TRIGGER {refuse} BEFORE INSERT ON board_bans FOR EACH ROW WHEN (NEW.net_hash = 'nbn-net-{run}') EXECUTE FUNCTION {refuse}()"
        ))
        .execute(&db)
        .await
        .unwrap();
        let half = admin_ban(State(s.clone()), ops(), Ok(Json(ask(netted, &["poster", "net"], Some("raid"))))).await.map(|r| r.status()).map_err(|e| e.status());
        sqlx::raw_sql(&format!("DROP FUNCTION {refuse}() CASCADE")).execute(&db).await.unwrap();
        assert_eq!(half, Err(StatusCode::INTERNAL_SERVER_ERROR));
        assert_eq!(bans_on(db.clone(), hash.clone(), format!("nbn-net-{run}")).await, 0, "a ban that failed halfway leaves nothing behind");
        assert_eq!(admin_ban(State(s.clone()), ops(), Ok(Json(ask(netted, &["poster", "net"], Some("raid"))))).await.unwrap().status(), StatusCode::CREATED);
        assert_eq!(bans_on(db.clone(), hash.clone(), format!("nbn-net-{run}")).await, 2, "both or nothing");
        sqlx::query("DELETE FROM board_bans WHERE poster_hash = $1 OR net_hash = $2").bind(&hash).bind(format!("nbn-net-{run}")).execute(&db).await.unwrap();

        let by_net = body_of(admin_ban(State(s.clone()), ops(), Ok(Json(ask(netted, &["net"], Some("raid"))))).await.unwrap()).await;
        let long = "x".repeat(BAN_REASON_MAX + 1);
        assert_eq!(admin_ban(State(s.clone()), ops(), Ok(Json(ask(bare, &["poster"], Some(&long))))).await.unwrap_err().status(), StatusCode::BAD_REQUEST);
        assert_eq!(bans_on(db.clone(), hash.clone(), format!("nbn-net-{run}")).await, 1);
        let by_poster = body_of(admin_ban(State(s.clone()), ops(), Ok(Json(ask(bare, &["poster"], Some("  spam "))))).await.unwrap()).await;
        let mut page = 0;
        let mut rows = Vec::new();
        loop {
            let got = body_of(admin_bans(State(s.clone()), ops(), Query(PageQuery { page: Some(page) })).await.unwrap()).await;
            rows.extend(got["rows"].as_array().unwrap().iter().cloned());
            if got["more"] != true {
                break;
            }
            page += 1;
        }
        let reason_of = |id: &Value| rows.iter().find(|b| b["id"] == *id).expect("ban listed")["reason"].clone();
        assert_eq!(reason_of(&by_net["id"]), "raid");
        assert_eq!(reason_of(&by_poster["id"]), "spam");

        let told = banned(&s, None, &hash, "203.0.113.250").await.unwrap_err();
        assert_eq!(told.status(), StatusCode::FORBIDDEN);
        assert_eq!(told.message(), "banned: spam");

        let ip = "198.51.100.77";
        let net = crate::net_hash::net_hash(&db, ip).await.unwrap().unwrap();
        sqlx::query("INSERT INTO board_bans (net_hash, reason, actor) VALUES ($1, 'raid from this network', 'ops')").bind(&net).execute(&db).await.unwrap();
        let told = banned(&s, None, format!("nbn-other-{run}").as_bytes(), ip).await.unwrap_err();
        assert_eq!(told.status(), StatusCode::FORBIDDEN);
        assert_eq!(told.message(), "banned");
        sqlx::query("DELETE FROM board_bans WHERE net_hash = $1").bind(&net).execute(&db).await.unwrap();

        sqlx::query("DELETE FROM board_bans WHERE poster_hash = $1 OR net_hash = $2").bind(&hash).bind(format!("nbn-net-{run}")).execute(&db).await.unwrap();
        sqlx::query("DELETE FROM board_posts WHERE thread_id = $1").bind(tid).execute(&db).await.unwrap();
        sqlx::query("DELETE FROM board_anons WHERE thread_id = $1").bind(tid).execute(&db).await.unwrap();
        sqlx::query("DELETE FROM board_threads WHERE id = $1").bind(tid).execute(&db).await.unwrap();
        sqlx::query("DELETE FROM boards WHERE id = $1").bind(board).execute(&db).await.unwrap();
    }

    #[tokio::test]
    #[ignore]
    async fn uploads_tell_their_size_and_learn_the_old_ones() {
        board_keys();
        let mut s = admin_state().await;
        let shared = s.db.clone();
        let own = format!("upload_sizes_{}", &crate::github_gate::random_hex()[..16]);
        sqlx::query(&format!("CREATE DATABASE {own}")).execute(&shared).await.unwrap();
        s.db = sqlx::postgres::PgPoolOptions::new().max_connections(5).connect_with(shared.connect_options().as_ref().clone().database(&own)).await.unwrap();
        crate::schema::ensure(&s.db).await.unwrap();
        let listed = |s: AppState| async move { body_of(admin_uploads(State(s), ops(), first()).await.unwrap()).await["rows"].as_array().unwrap().clone() };
        let of = |rows: &[Value], id: Uuid| rows.iter().find(|u| u["id"] == json!(id)).expect("upload listed").clone();
        let kept = |id: Uuid| sqlx::query_scalar::<_, Option<i32>>("SELECT bytes FROM chat_images WHERE id = $1").bind(id).fetch_one(&s.db);

        let (_bucket, store) = crate::s3::tests::Bucket::open().await;
        s.s3 = store;
        let who = crate::auth::Account { id: crate::auth::tests::row(&s.db, "sizes", None).await, name: "sizes".into() };
        let picture = board_cards::tests::drawn(9).bytes;
        let sent = Request::builder().method("POST").uri("/api/board-images").body(axum::body::Body::from(picture.clone())).unwrap();
        let made = body_of(upload_image(State(s.clone()), HeaderMap::new(), Me(Some(who.clone())), sent).await.unwrap()).await;
        let fresh: Uuid = serde_json::from_value(made["id"].clone()).unwrap();
        let weight = prepare(picture.into()).await.unwrap().bytes.len();
        assert_eq!(kept(fresh).await.unwrap(), Some(weight as i32), "a new picture keeps its size at once");
        assert_eq!(of(&listed(s.clone()).await, fresh)["bytes"], json!(weight));

        let file: Uuid = sqlx::query_scalar("INSERT INTO board_post_files (kind, mime, name, bytes, s3_key) VALUES ('pdf', 'application/pdf', 'plans.pdf', 4321, 'x') RETURNING id").fetch_one(&s.db).await.unwrap();
        let voice: Uuid = sqlx::query_scalar("INSERT INTO chat_audio (id, mime, bytes, duration_ms, intended_kind) VALUES (gen_random_uuid(), 'audio/webm', 777, 1000, 'board') RETURNING id").fetch_one(&s.db).await.unwrap();
        let old: Vec<Uuid> = sqlx::query_scalar("INSERT INTO chat_images (id, mime, intended_kind) SELECT gen_random_uuid(), 'image/webp', 'board' FROM generate_series(1, 9) RETURNING id").fetch_all(&s.db).await.unwrap();

        let quiet = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        s.s3 = crate::s3::tests::local_store(quiet.local_addr().unwrap().port());
        let asked = Instant::now();
        let rows = listed(s.clone()).await;
        assert!(asked.elapsed() < WEIGHT_WAIT + Duration::from_secs(2), "the list waits for storage: {:?}", asked.elapsed());
        assert!(old.iter().all(|id| of(&rows, *id)["bytes"].is_null()), "a size nobody knows is not made up");
        assert_eq!((of(&rows, file)["bytes"].clone(), of(&rows, file)["name"].clone()), (json!(4321), json!("plans.pdf")));
        assert_eq!((of(&rows, voice)["bytes"].clone(), of(&rows, voice)["name"].clone()), (json!(777), Value::Null));
        drop(quiet);

        let (store, serving) = crate::s3::tests::holds(vec![7; 250_000].into(), true).await;
        s.s3 = store;
        for _ in 0..50 {
            if listed(s.clone()).await.iter().all(|u| !u["bytes"].is_null()) {
                break;
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
        serving.abort();
        let _ = serving.await;
        let rows = listed(s.clone()).await;
        for id in old {
            assert_eq!(of(&rows, id)["bytes"], json!(250_000));
            assert_eq!(kept(id).await.unwrap(), Some(250_000), "an old picture is read once");
        }
        assert_eq!(kept(fresh).await.unwrap(), Some(weight as i32));
        s.db.close().await;
        sqlx::query(&format!("DROP DATABASE {own} WITH (FORCE)")).execute(&shared).await.unwrap();
    }

    #[tokio::test]
    #[ignore]
    async fn the_gallery_lists_public_board_pictures_in_pages() {
        let mut s = admin_state().await;
        let shared = s.db.clone();
        let own = format!("gallery_{}", &crate::github_gate::random_hex()[..16]);
        sqlx::query(&format!("CREATE DATABASE {own}")).execute(&shared).await.unwrap();
        s.db = sqlx::postgres::PgPoolOptions::new().max_connections(5).connect_with(shared.connect_options().as_ref().clone().database(&own)).await.unwrap();
        let db = s.db.clone();
        crate::schema::ensure(&db).await.unwrap();

        let board = |slug: &'static str, gone: bool| {
            sqlx::query_scalar::<_, Uuid>("INSERT INTO boards (slug, name, hue, slot_cap, bump_limit, post_max, position, archived_at) VALUES ($1, $1, 1, 10, 10, 100, 90, CASE WHEN $2 THEN now() END) RETURNING id").bind(slug).bind(gone).fetch_one(&db)
        };
        let thread = |board: Uuid, slug: &'static str, archived: bool| {
            sqlx::query_scalar::<_, Uuid>("INSERT INTO board_threads (board_id, slug, subject, poster_hash, bump_limit, auto_archive, archived_at, archive_reason) VALUES ($1, $2, $2, '\x01', 10, true, CASE WHEN $3 THEN now() END, CASE WHEN $3 THEN 'cap' END) RETURNING id").bind(board).bind(slug).bind(archived).fetch_one(&db)
        };
        let post = |thread: Uuid, text: &'static str| sqlx::query_as::<_, (Uuid, i64)>("INSERT INTO board_posts (thread_id, poster_hash, anon, body) VALUES ($1, '\x01', 'a', $2) RETURNING id, public_id").bind(thread).bind(text).fetch_one(&db);
        let image = |sha: &'static str, bytes: Option<i32>, nsfw: bool| {
            sqlx::query_scalar::<_, Uuid>("INSERT INTO chat_images (id, mime, sha256, bytes, nsfw, width, height) VALUES (gen_random_uuid(), 'image/webp', $1, $2, $3, 40, 30) RETURNING id").bind(sha).bind(bytes).bind(nsfw).fetch_one(&db)
        };
        let attach = |post: Uuid, image: Uuid, at: i16| sqlx::query("INSERT INTO board_post_images (post_id, image_id, position) VALUES ($1, $2, $3)").bind(post).bind(image).bind(at).execute(&db);
        let clip = |post: Uuid, sha: &'static str, still: Uuid| {
            sqlx::query("WITH v AS (INSERT INTO chat_videos (id, mime, bytes, duration_ms, poster, intended_kind) VALUES (gen_random_uuid(), 'video/mp4', 5000, 1000, $3, 'board') RETURNING id)
                 INSERT INTO board_post_files (kind, mime, name, bytes, sha256, video_id, poster, post_id, posted_at) SELECT 'video', 'video/mp4', 'clip.mp4', 5000, $2, v.id, $3, $1, now() FROM v").bind(post).bind(sha).bind(still).execute(&db)
        };
        let take_down = |id: Uuid| sqlx::query("INSERT INTO media_removed (id, kind) VALUES ($1, 'image')").bind(id).execute(&db);
        let asked = |s: AppState| async move { body_of(feed(State(s), list_query(None, None), Query(FeedShape { with: Some("pictures".into()) })).await.unwrap()).await };
        let ids = |answer: &Value| answer["posts"].as_array().unwrap().iter().map(|p| p["postId"].as_i64().unwrap()).collect::<Vec<_>>();

        sqlx::query("DELETE FROM boards").execute(&db).await.unwrap();
        let (open, closed) = (board("open", false).await.unwrap(), board("closed", true).await.unwrap());
        let (live, kept, hidden) = (thread(open, "live", false).await.unwrap(), thread(open, "kept", true).await.unwrap(), thread(closed, "hidden", false).await.unwrap());

        sqlx::query("INSERT INTO board_anons (thread_id, poster_hash, anon) SELECT id, '\x01', 'a' FROM board_threads").execute(&db).await.unwrap();

        let empty = asked(s.clone()).await;
        assert_eq!((ids(&empty), empty["next"].clone()), (vec![], Value::Null));

        let (first, first_no) = post(live, "two pictures").await.unwrap();
        attach(first, image("one", Some(100), false).await.unwrap(), 0).await.unwrap();
        let down = image("down", Some(1_000_000), false).await.unwrap();
        attach(first, down, 1).await.unwrap();
        take_down(down).await.unwrap();
        post(live, "words only").await.unwrap();
        let (again, again_no) = post(live, "the same file").await.unwrap();
        attach(again, image("one", None, false).await.unwrap(), 0).await.unwrap();
        let (film, film_no) = post(live, "a video").await.unwrap();
        clip(film, "film", image("still", Some(30), false).await.unwrap()).await.unwrap();
        let (covered, _) = post(live, "held back").await.unwrap();
        attach(covered, image("nsfw", Some(1_000_000), true).await.unwrap(), 0).await.unwrap();
        let (bad_film, _) = post(live, "a video with a bad still").await.unwrap();
        clip(bad_film, "bad", image("bad still", Some(1_000_000), true).await.unwrap()).await.unwrap();
        let (old, _) = post(kept, "in the archive").await.unwrap();
        attach(old, image("old", Some(20), false).await.unwrap(), 0).await.unwrap();
        let (gone, _) = post(hidden, "a board that is gone").await.unwrap();
        attach(gone, image("gone", Some(1_000_000), false).await.unwrap(), 0).await.unwrap();
        image("private", Some(1_000_000), false).await.unwrap();
        image("one", Some(999), false).await.unwrap();

        let listed = asked(s.clone()).await;
        assert_eq!(ids(&listed), [film_no, again_no, first_no], "newest first, and only posts with something to show");
        assert_eq!(listed["posts"][2]["images"].as_array().unwrap().len(), 1, "a picture that was taken down is left out of its post");
        assert!(listed.get("media").is_none() && listed["next"].is_null(), "{listed}");

        let page = |before: Option<i64>| {
            let s = s.clone();
            async move {
                let mut query = list_query(None, None);
                (query.0.before, query.0.limit) = (before, Some(2));
                body_of(feed(State(s), query, Query(FeedShape { with: Some("pictures".into()) })).await.unwrap()).await
            }
        };
        let newest = page(None).await;
        assert_eq!((ids(&newest), newest["next"].clone()), (vec![film_no, again_no], json!(again_no)));
        let older = page(Some(again_no)).await;
        assert_eq!((ids(&older), older["next"].clone()), (vec![first_no], Value::Null), "the last page says so");

        let plain = body_of(feed(State(s.clone()), list_query(None, None), Query(FeedShape { with: None })).await.unwrap()).await;
        assert_eq!(ids(&plain).len(), 6, "{plain}");

        db.close().await;
        sqlx::query(&format!("DROP DATABASE {own} WITH (FORCE)")).execute(&shared).await.unwrap();
    }

    #[tokio::test]
    #[ignore]
    async fn admin_lists_include_archived_and_removed() {
        let mut s = admin_state().await;
        let shared = s.db.clone();
        let own = format!("admin_lists_{}", &crate::github_gate::random_hex()[..16]);
        sqlx::query(&format!("CREATE DATABASE {own}")).execute(&shared).await.unwrap();
        s.db = sqlx::postgres::PgPoolOptions::new().max_connections(2).connect_with(shared.connect_options().as_ref().clone().database(&own)).await.unwrap();
        crate::schema::ensure(&s.db).await.unwrap();
        let db = s.db.clone();
        let run = std::process::id();
        let slug = format!("adm{run}");
        let thread = format!("old-thread-{run}");
        let name = format!("adm{run}");
        let who = crate::auth::tests::row(&db, &name, None).await;
        let board: Uuid = sqlx::query_scalar("INSERT INTO boards (slug, name, hue, slot_cap, bump_limit, post_max, position, archived_at) VALUES ($1, $1, 1, 10, 10, 100, 77, now()) RETURNING id").bind(&slug).fetch_one(&db).await.unwrap();
        let tid: Uuid = sqlx::query_scalar("INSERT INTO board_threads (board_id, slug, subject, poster_hash, bump_limit, auto_archive, archived_at, archive_reason) VALUES ($1, $2, 'old', '\x01', 10, true, now(), 'admin') RETURNING id").bind(board).bind(&thread).fetch_one(&db).await.unwrap();
        sqlx::query("INSERT INTO board_anons (thread_id, poster_hash, anon) VALUES ($1, '\x01', 'a1')").bind(tid).execute(&db).await.unwrap();
        let image: Uuid = sqlx::query_scalar("INSERT INTO chat_images (id, mime, created_by, intended_kind) VALUES (gen_random_uuid(), 'image/webp', $1, 'board') RETURNING id").bind(who).fetch_one(&db).await.unwrap();
        let (post, kept): (Uuid, i64) = sqlx::query_as("INSERT INTO board_posts (thread_id, author_id, poster_hash, anon, body, image_id) VALUES ($1, $2, '\x01', 'a1', 'kept', $3) RETURNING id, public_id").bind(tid).bind(who).bind(image).fetch_one(&db).await.unwrap();
        sqlx::query("INSERT INTO board_post_images (post_id, image_id, position) VALUES ($1, $2, 0)").bind(post).bind(image).execute(&db).await.unwrap();
        let gone: i64 = sqlx::query_scalar("INSERT INTO board_post_removals (public_id, thread_id, actor) VALUES (nextval('board_posts_public_id_seq'), $1, 'ops') RETURNING public_id").bind(tid).fetch_one(&db).await.unwrap();

        let boards = body_of(admin_boards(State(s.clone()), ops()).await.unwrap()).await;
        let mine = boards["boards"].as_array().unwrap().iter().find(|b| b["slug"] == slug.as_str()).expect("archived board listed").clone();
        assert_eq!(mine["position"], 77);
        assert!(mine["archivedAt"].is_i64());
        assert_eq!(mine["archived"], 1);

        let threads = body_of(admin_threads(State(s.clone()), ops(), Path(slug.clone()), first()).await.unwrap()).await;
        assert_eq!(threads["more"], false);
        assert_eq!(threads["rows"][0]["slug"], thread.as_str());
        assert!(threads["rows"][0]["archivedAt"].is_i64());
        assert_eq!(threads["rows"][0]["archiveReason"], "admin");

        let posts = body_of(admin_posts(State(s.clone()), ops(), Path((slug.clone(), thread.clone())), first()).await.unwrap()).await;
        let rows = posts["rows"].as_array().unwrap();
        assert_eq!(rows.len(), 2);
        assert_eq!(rows[0]["id"], kept);
        assert_eq!(rows[0]["text"], "kept");
        assert!(rows[0]["author"].is_null());
        assert!(rows[0]["file"].is_null());
        assert_eq!(rows[0]["images"], json!([image]));
        assert_eq!(rows[1]["id"], gone);
        assert_eq!(rows[1]["removedBy"], "ops");
        assert!(rows[1]["removedAt"].is_i64());
        assert!(rows[1].get("text").is_none());

        let uploads = body_of(admin_uploads(State(s.clone()), ops(), first()).await.unwrap()).await;
        let up = uploads["rows"].as_array().unwrap().iter().find(|u| u["id"] == json!(image)).expect("upload listed").clone();
        assert_eq!((up["kind"].as_str(), up["board"].as_str(), up["thread"].as_str(), up["post"].as_i64()), (Some("image"), Some(slug.as_str()), Some(thread.as_str()), Some(kept)));
        assert!(up.get("user").is_none());

        let mut editor = ops();
        editor.insert("x-admin-actor", HeaderValue::from_static("pl-editor"));
        let made = body_of(admin_news_create(State(s.clone()), editor.clone(), Ok(Json(NewsWrite { slug: Some(format!("draft-{run}")), title: Some("draft".into()), body: None, href: Some("/meta".into()), publish: None, images: None }))).await.unwrap()).await;
        let id: Uuid = serde_json::from_value(made["id"].clone()).unwrap();
        admin_news_patch(State(s.clone()), editor, Path(id), Ok(Json(NewsWrite { slug: None, title: None, body: None, href: Some(String::new()), publish: None, images: None }))).await.unwrap();
        let news = body_of(admin_news(State(s.clone()), ops(), first()).await.unwrap()).await;
        let draft = news["rows"].as_array().unwrap().iter().find(|n| n["id"] == made["id"]).expect("draft listed").clone();
        assert!(draft["publishedAt"].is_null());
        assert!(draft["href"].is_null());
        assert_eq!(draft["actor"], "admin:pl-editor");
        assert_eq!(admin_news_delete(State(s.clone()), ops(), Path(id)).await.unwrap().status(), StatusCode::NO_CONTENT);
        assert_eq!(admin_news_delete(State(s.clone()), ops(), Path(id)).await.unwrap_err().status(), StatusCode::NOT_FOUND);

        let title = format!("Hello PPL {run}!");
        let made = body_of(admin_news_create(State(s.clone()), ops(), Ok(Json(NewsWrite { slug: Some("  ".into()), title: Some(title.clone()), body: Some("hi *this* is test".into()), href: None, publish: Some(true), images: None }))).await.unwrap()).await;
        let clean = format!("hello-ppl-{run}");
        assert_eq!(made["slug"], json!(clean));
        let again = body_of(admin_news_create(State(s.clone()), ops(), Ok(Json(NewsWrite { slug: None, title: Some(title), body: None, href: None, publish: None, images: None }))).await.unwrap()).await;
        assert_eq!(again["slug"], json!(format!("{clean}-2")));
        let open = body_of(news_post(State(s.clone()), Path(clean.clone())).await.unwrap()).await;
        assert_eq!((open["post"]["slug"].clone(), open["post"]["body"].clone()), (json!(clean), json!("hi *this* is test")));
        assert_eq!(news_post(State(s.clone()), Path(format!("{clean}-2"))).await.unwrap_err().status(), StatusCode::NOT_FOUND);
        for made in [made, again] {
            let id: Uuid = serde_json::from_value(made["id"].clone()).unwrap();
            admin_news_delete(State(s.clone()), ops(), Path(id)).await.unwrap();
        }

        let all: Vec<String> = sqlx::query_scalar("SELECT slug FROM boards ORDER BY position, slug").fetch_all(&db).await.unwrap();
        let bad = admin_board_order(State(s.clone()), ops(), Ok(Json(BoardOrder { slugs: vec![slug.clone(), slug.clone()] }))).await.unwrap_err();
        assert_eq!(bad.status(), StatusCode::BAD_REQUEST);
        let dupes = vec![all[0].clone(); all.len()];
        assert_eq!(admin_board_order(State(s.clone()), ops(), Ok(Json(BoardOrder { slugs: dupes }))).await.unwrap_err().status(), StatusCode::BAD_REQUEST);
        let unchanged: Vec<String> = sqlx::query_scalar("SELECT slug FROM boards ORDER BY position, slug").fetch_all(&db).await.unwrap();
        assert_eq!(unchanged, all);
        let reversed: Vec<String> = all.iter().rev().cloned().collect();
        assert_eq!(admin_board_order(State(s.clone()), ops(), Ok(Json(BoardOrder { slugs: reversed.clone() }))).await.unwrap().status(), StatusCode::NO_CONTENT);
        let now: Vec<String> = sqlx::query_scalar("SELECT slug FROM boards ORDER BY position, slug").fetch_all(&db).await.unwrap();
        assert_eq!(now, reversed);
        admin_board_order(State(s.clone()), ops(), Ok(Json(BoardOrder { slugs: all }))).await.unwrap();
        let added = format!("adn{run}");
        let created = admin_board_create(State(s.clone()), ops(), Ok(Json(BoardWrite { slug: Some(added.clone()), title: Some("added".into()), hue: None, description: None, belong: None, dont: None, note: None, slots: None, bump_limit: None, post_max: None, strict_sfw: None, nsfw: None, auto_archive: None, site_mods_only: None, category: None }))).await.unwrap();
        assert_eq!(created.status(), StatusCode::CREATED);
        let last: Vec<String> = sqlx::query_scalar("SELECT slug FROM boards ORDER BY position DESC, slug DESC LIMIT 1").fetch_all(&db).await.unwrap();
        assert_eq!(last, vec![added.clone()]);
        let switched = |body: BoardWrite| admin_board_patch(State(s.clone()), ops(), Path(added.clone()), Ok(Json(body)));
        let listed = || async { body_of(admin_boards(State(s.clone()), ops()).await.unwrap()).await["boards"].as_array().unwrap().iter().find(|b| b["slug"] == json!(added)).unwrap()["nsfw"].clone() };
        assert_eq!(listed().await, json!(false), "a new board has it off");
        switched(BoardWrite { nsfw: Some(true), ..Default::default() }).await.unwrap();
        assert_eq!(listed().await, json!(true));
        switched(BoardWrite { hue: Some(9), strict_sfw: Some(true), ..Default::default() }).await.unwrap();
        assert_eq!(listed().await, json!(true), "a save without it leaves it");
        switched(BoardWrite { nsfw: Some(false), ..Default::default() }).await.unwrap();
        assert_eq!(listed().await, json!(false));
        sqlx::query("DELETE FROM boards WHERE slug = $1").bind(&added).execute(&db).await.unwrap();
        let by_post = body_of(admin_ban(State(s.clone()), ops(), Ok(Json(BanBody { post_id: Some(kept), user: None, scope: Some(vec!["poster".into()]), reason: None, expires_at: None }))).await.unwrap()).await;
        let by_name = body_of(admin_ban(State(s.clone()), ops(), Ok(Json(BanBody { post_id: None, user: Some(name.clone()), scope: None, reason: None, expires_at: None }))).await.unwrap()).await;
        let bans = body_of(admin_bans(State(s.clone()), ops(), first()).await.unwrap()).await;
        assert!(bans["rows"].is_array() && bans["more"].is_boolean());
        let ban_of = |id: &Value| bans["rows"].as_array().unwrap().iter().find(|b| b["id"] == *id).expect("ban listed").clone();
        assert!(ban_of(&by_post["id"])["user"].is_null());
        assert_eq!(ban_of(&by_name["id"])["user"], name.as_str());
        sqlx::query("DELETE FROM board_bans WHERE user_id = $1 OR id::text = $2").bind(who).bind(by_post["id"].as_str().unwrap()).execute(&db).await.unwrap();

        sqlx::query("DELETE FROM board_post_images WHERE post_id = $1").bind(post).execute(&db).await.unwrap();
        sqlx::query("DELETE FROM board_posts WHERE id = $1").bind(post).execute(&db).await.unwrap();
        sqlx::query("DELETE FROM board_post_removals WHERE thread_id = $1").bind(tid).execute(&db).await.unwrap();
        sqlx::query("DELETE FROM board_anons WHERE thread_id = $1").bind(tid).execute(&db).await.unwrap();
        sqlx::query("DELETE FROM board_threads WHERE id = $1").bind(tid).execute(&db).await.unwrap();
        sqlx::query("DELETE FROM boards WHERE id = $1").bind(board).execute(&db).await.unwrap();
        sqlx::query("DELETE FROM chat_images WHERE id = $1").bind(image).execute(&db).await.unwrap();
        sqlx::query("DELETE FROM users WHERE id = $1").bind(who).execute(&db).await.unwrap();
        db.close().await;
        sqlx::query(&format!("DROP DATABASE {own} WITH (FORCE)")).execute(&shared).await.unwrap();
    }

    #[tokio::test]
    #[ignore]
    async fn db_every_board_first_page_matches_the_catalogue() {
        let s = admin_state().await;
        let db = s.db.clone();
        let run = std::process::id();
        let full = format!("fpa{run}");
        let empty = format!("fpb{run}");
        let gone = format!("fpc{run}");
        let mut boards = Vec::new();
        for (slug, position, archived) in [(&full, 81, false), (&empty, 82, false), (&gone, 83, true)] {
            let id: Uuid = sqlx::query_scalar("INSERT INTO boards (slug, name, hue, slot_cap, bump_limit, post_max, position, archived_at) VALUES ($1, $1, 1, 10, 10, 100, $2, CASE WHEN $3 THEN now() END) RETURNING id")
                .bind(slug)
                .bind(position)
                .bind(archived)
                .fetch_one(&db)
                .await
                .unwrap();
            boards.push(id);
        }
        let mut threads = Vec::new();
        let mut images = Vec::new();
        for (board, t, sticky, sunk, age) in [(boards[0], "pin", true, false, 300.0), (boards[0], "live", false, false, 100.0), (boards[0], "sunk", false, true, 0.0), (boards[2], "hidden", false, false, 50.0)] {
            let image: Uuid = sqlx::query_scalar("INSERT INTO chat_images (id, mime, intended_kind) VALUES (gen_random_uuid(), 'image/webp', 'board') RETURNING id").fetch_one(&db).await.unwrap();
            let tid: Uuid = sqlx::query_scalar("INSERT INTO board_threads (board_id, slug, subject, poster_hash, bump_limit, auto_archive, sticky, sunk, bumped_at, thumb_image_id) VALUES ($1, $2, $2, '\x01', 10, true, $3, $4, now() - make_interval(secs => $5), $6) RETURNING id")
                .bind(board)
                .bind(t)
                .bind(sticky)
                .bind(sunk)
                .bind(age)
                .bind(image)
                .fetch_one(&db)
                .await
                .unwrap();
            sqlx::query("INSERT INTO board_anons (thread_id, poster_hash, anon) VALUES ($1, '\x01', 'a1')").bind(tid).execute(&db).await.unwrap();
            sqlx::query("INSERT INTO board_posts (thread_id, poster_hash, anon, is_op, body, image_id) VALUES ($1, '\x01', 'a1', true, 'op', $2)").bind(tid).bind(image).execute(&db).await.unwrap();
            threads.push(tid);
            images.push(image);
        }

        let entry = |answer: &Value, slug: &str| answer["boards"].as_array().unwrap().iter().position(|b| b["slug"] == slug);
        let small = first_pages(&s, 2).await.unwrap();
        assert!(entry(&small, &gone).is_none());
        let at_full = entry(&small, &full).expect("board listed");
        let at_empty = entry(&small, &empty).expect("empty board listed");
        assert!(at_full < at_empty);
        assert_eq!(small["boards"][at_empty]["threads"], json!([]));
        assert!(small["boards"][at_empty]["next"].is_null());
        let first = &small["boards"][at_full];
        let slugs = |list: &Value| list.as_array().unwrap().iter().map(|t| t["slug"].as_str().unwrap().to_string()).collect::<Vec<_>>();
        assert_eq!(slugs(&first["threads"]), ["pin", "live"]);
        let cursor = first["next"].as_str().expect("next set").to_string();
        let rest = body_of(catalogue(State(s.clone()), Path(full.clone()), Query(ListQuery { cursor: Some(cursor), limit: Some(2), after: None, before: None, board: None })).await.unwrap()).await;
        assert_eq!(slugs(&rest["threads"]), ["sunk"]);
        assert!(rest["next"].is_null());

        let all = first_pages(&s, CARD_ALL_MAX).await.unwrap();
        let own = body_of(catalogue(State(s.clone()), Path(full.clone()), Query(ListQuery { cursor: None, limit: None, after: None, before: None, board: None })).await.unwrap()).await;
        let at_full = entry(&all, &full).unwrap();
        assert_eq!(all["boards"][at_full]["threads"], own["threads"]);
        assert_eq!(all["boards"][at_full]["next"], own["next"]);
        assert_eq!(slugs(&own["threads"]), ["pin", "live", "sunk"]);

        let res = catalogues(State(s.clone())).await.unwrap();
        assert_eq!(res.status(), StatusCode::OK);
        assert_eq!(res.headers()[header::CACHE_CONTROL], "public, max-age=0, s-maxage=5");

        for tid in &threads {
            sqlx::query("DELETE FROM board_posts WHERE thread_id = $1").bind(tid).execute(&db).await.unwrap();
            sqlx::query("DELETE FROM board_anons WHERE thread_id = $1").bind(tid).execute(&db).await.unwrap();
        }
        for tid in &threads {
            sqlx::query("DELETE FROM board_threads WHERE id = $1").bind(tid).execute(&db).await.unwrap();
        }
        for board in &boards {
            sqlx::query("DELETE FROM boards WHERE id = $1").bind(board).execute(&db).await.unwrap();
        }
        for image in &images {
            sqlx::query("DELETE FROM chat_images WHERE id = $1").bind(image).execute(&db).await.unwrap();
        }
    }

    pub(crate) fn board_keys() {
        for key in ["BOARD_POSTER_KEY", "BOARD_ANON_KEY"] {
            if key_env(key).is_err() {
                std::env::set_var(key, "board-test-key-0123456789");
            }
        }
    }

    async fn anon_thread(db: &sqlx::PgPool, tag: &str) -> Uuid {
        let slug = format!("{tag}-thread-{}", std::process::id());
        sqlx::query_scalar("INSERT INTO board_threads (board_id, slug, subject, poster_hash, bump_limit, auto_archive) SELECT id, $1, 'anon', '\x01', 10, true FROM boards WHERE slug = 'tech' RETURNING id").bind(&slug).fetch_one(db).await.unwrap()
    }

    async fn drop_anon_thread(db: &sqlx::PgPool, tid: Uuid) {
        sqlx::query("DELETE FROM board_anon_messages WHERE chat_id IN (SELECT c.id FROM board_anon_chats c JOIN board_anon_requests r ON r.id = c.request_id WHERE r.thread_id = $1)").bind(tid).execute(db).await.unwrap();
        sqlx::query("DELETE FROM board_anon_members WHERE chat_id IN (SELECT c.id FROM board_anon_chats c JOIN board_anon_requests r ON r.id = c.request_id WHERE r.thread_id = $1)").bind(tid).execute(db).await.unwrap();
        sqlx::query("DELETE FROM board_anon_chats WHERE request_id IN (SELECT id FROM board_anon_requests WHERE thread_id = $1)").bind(tid).execute(db).await.unwrap();
        sqlx::query("DELETE FROM board_anon_requests WHERE thread_id = $1").bind(tid).execute(db).await.unwrap();
        sqlx::query("DELETE FROM board_anons WHERE thread_id = $1").bind(tid).execute(db).await.unwrap();
        sqlx::query("DELETE FROM board_threads WHERE id = $1").bind(tid).execute(db).await.unwrap();
    }

    async fn two_people(db: &sqlx::PgPool, tag: &str) -> (Account, Account) {
        let run = std::process::id();
        let (a, b) = (format!("{tag}a{run}"), format!("{tag}b{run}"));
        let ida = crate::auth::tests::row(db, &a, None).await;
        let idb = crate::auth::tests::row(db, &b, None).await;
        (Account { id: ida, name: a }, Account { id: idb, name: b })
    }

    async fn ask_between(db: &sqlx::PgPool, tid: Uuid, from: &Account, to: &Account) -> Uuid {
        let fh = poster_from(&HeaderMap::new(), Some(from), false).unwrap().unwrap().hash;
        let th = poster_from(&HeaderMap::new(), Some(to), false).unwrap().unwrap().hash;
        sqlx::query_scalar("INSERT INTO board_anon_requests (thread_id, to_public_id, from_hash, to_hash, from_user, to_user) VALUES ($1, 1, $2, $3, $4, $5) RETURNING id")
            .bind(tid)
            .bind(&fh)
            .bind(&th)
            .bind(from.id)
            .bind(to.id)
            .fetch_one(db)
            .await
            .unwrap()
    }

    fn list_query(cursor: Option<String>, limit: Option<i64>) -> Query<ListQuery> {
        Query(ListQuery { cursor, limit, after: None, before: None, board: None })
    }

    async fn card_thread(db: &sqlx::PgPool, board: Uuid, slug: &str, sticky: bool, sunk: bool, age: f64) -> Uuid {
        let image: Uuid = sqlx::query_scalar("INSERT INTO chat_images (id, mime, intended_kind) VALUES (gen_random_uuid(), 'image/webp', 'board') RETURNING id").fetch_one(db).await.unwrap();
        let tid: Uuid = sqlx::query_scalar("INSERT INTO board_threads (board_id, slug, subject, poster_hash, bump_limit, auto_archive, sticky, sunk, bumped_at, thumb_image_id) VALUES ($1, $2, $2, '\x01', 10, true, $3, $4, now() - make_interval(secs => $5), $6) RETURNING id")
            .bind(board)
            .bind(slug)
            .bind(sticky)
            .bind(sunk)
            .bind(age)
            .bind(image)
            .fetch_one(db)
            .await
            .unwrap();
        sqlx::query("INSERT INTO board_anons (thread_id, poster_hash, anon) VALUES ($1, '\x01', 'a1')").bind(tid).execute(db).await.unwrap();
        sqlx::query("INSERT INTO board_posts (thread_id, poster_hash, anon, is_op, body, image_id) VALUES ($1, '\x01', 'a1', true, 'op', $2)").bind(tid).bind(image).execute(db).await.unwrap();
        tid
    }

    async fn drop_boards(db: &sqlx::PgPool, boards: &[Uuid]) {
        for board in boards {
            let images: Vec<Uuid> = sqlx::query_scalar("SELECT thumb_image_id FROM board_threads WHERE board_id = $1 AND thumb_image_id IS NOT NULL").bind(board).fetch_all(db).await.unwrap();
            sqlx::query("DELETE FROM board_filter_hides WHERE thread_id IN (SELECT id FROM board_threads WHERE board_id = $1)").bind(board).execute(db).await.unwrap();
            sqlx::query("DELETE FROM board_filter_boards WHERE board_id = $1").bind(board).execute(db).await.unwrap();
            sqlx::query("DELETE FROM board_posts WHERE thread_id IN (SELECT id FROM board_threads WHERE board_id = $1)").bind(board).execute(db).await.unwrap();
            sqlx::query("DELETE FROM board_anons WHERE thread_id IN (SELECT id FROM board_threads WHERE board_id = $1)").bind(board).execute(db).await.unwrap();
            sqlx::query("DELETE FROM board_threads WHERE board_id = $1").bind(board).execute(db).await.unwrap();
            sqlx::query("DELETE FROM boards WHERE id = $1").bind(board).execute(db).await.unwrap();
            sqlx::query("DELETE FROM chat_images WHERE id = ANY($1)").bind(&images).execute(db).await.unwrap();
        }
    }

    async fn video_thread(db: &sqlx::PgPool, board: Uuid, slug: &str, image: bool, poster: bool) -> (Uuid, Option<Uuid>) {
        let tid = card_thread(db, board, slug, false, false, 1.0).await;
        let op: Uuid = sqlx::query_scalar("SELECT id FROM board_posts WHERE thread_id = $1 AND is_op").bind(tid).fetch_one(db).await.unwrap();
        let poster_id: Option<Uuid> = if poster {
            Some(sqlx::query_scalar("INSERT INTO chat_images (id, mime, intended_kind) VALUES (gen_random_uuid(), 'image/webp', 'board') RETURNING id").fetch_one(db).await.unwrap())
        } else {
            None
        };
        if !image {
            let lead = match poster_id {
                Some(id) => id,
                None => sqlx::query_scalar("SELECT image_id FROM board_posts WHERE id = $1").bind(op).fetch_one(db).await.unwrap(),
            };
            sqlx::query("UPDATE board_posts SET image_id = $2 WHERE id = $1").bind(op).bind(lead).execute(db).await.unwrap();
            sqlx::query("UPDATE board_threads SET thumb_image_id = $2 WHERE id = $1").bind(tid).bind(poster_id).execute(db).await.unwrap();
        }
        let video: Uuid = sqlx::query_scalar("INSERT INTO chat_videos (id, mime, bytes, duration_ms, poster, intended_kind) VALUES (gen_random_uuid(), 'video/mp4', 10, 1000, $1, 'board') RETURNING id")
            .bind(poster_id)
            .fetch_one(db)
            .await
            .unwrap();
        sqlx::query(
            "INSERT INTO board_post_files (kind, mime, name, bytes, video_id, poster, post_id, posted_at)
             VALUES ('video', 'video/mp4', 'clip.mp4', 10, $1, $2, $3, now())",
        )
        .bind(video)
        .bind(poster_id)
        .bind(op)
        .execute(db)
        .await
        .unwrap();
        (op, poster_id)
    }

    #[tokio::test]
    #[ignore]
    async fn db_a_video_poster_leads_a_new_thread_with_no_image() {
        let s = admin_state().await;
        let db = s.db.clone();
        let slug = format!("vop{}", std::process::id());
        let board: Uuid = sqlx::query_scalar("INSERT INTO boards (slug, name, hue, slot_cap, bump_limit, post_max, position) VALUES ($1, $1, 1, 10, 10, 100, 88) RETURNING id").bind(&slug).fetch_one(&db).await.unwrap();
        let poster: Uuid = sqlx::query_scalar("INSERT INTO chat_images (id, mime, intended_kind) VALUES (gen_random_uuid(), 'image/webp', 'board') RETURNING id").fetch_one(&db).await.unwrap();
        let mut tx = db.begin().await.unwrap();
        let (tid, _) = insert_thread(&mut tx, board, "clip", None, b"\x01", 10, true, "", Some(poster), 0).await.unwrap();
        let anon = ensure_anon(&mut tx, tid, b"\x01").await.unwrap();
        assert!(save_post(&mut tx, tid, None, b"\x01", &anon, true, "", &None, false, &[], None, None, None).await.is_err(), "an op with nothing to lead is refused");
        tx.rollback().await.unwrap();
        let mut tx = db.begin().await.unwrap();
        let (tid, _) = insert_thread(&mut tx, board, "clip", None, b"\x01", 10, true, "", Some(poster), 0).await.unwrap();
        let anon = ensure_anon(&mut tx, tid, b"\x01").await.unwrap();
        save_post(&mut tx, tid, None, b"\x01", &anon, true, "", &None, false, &[], Some(poster), None, None).await.unwrap();
        tx.commit().await.unwrap();
        let (thumb, images): (Option<Uuid>, i32) = sqlx::query_as("SELECT thumb_image_id, image_count FROM board_threads WHERE id = $1").bind(tid).fetch_one(&db).await.unwrap();
        assert_eq!((thumb, images), (Some(poster), 0));
        let pictures: i64 = sqlx::query_scalar("SELECT count(*) FROM board_post_images i JOIN board_posts p ON p.id = i.post_id WHERE p.thread_id = $1").bind(tid).fetch_one(&db).await.unwrap();
        assert_eq!(pictures, 0, "the poster is not shown as a picture in the post");
        drop_boards(&db, &[board]).await;
    }

    async fn claimable_image(db: &sqlx::PgPool, hash: &[u8]) -> Uuid {
        sqlx::query_scalar(
            "INSERT INTO chat_images (id, mime, intended_kind, claim_poster_hash, claim_expires_at, width, height)
             VALUES (gen_random_uuid(), 'image/webp', 'board', $1, now() + interval '10 minutes', 4, 3) RETURNING id",
        )
        .bind(hash)
        .fetch_one(db)
        .await
        .unwrap()
    }

    #[tokio::test]
    #[ignore]
    async fn db_a_video_put_first_leads_the_thread_and_keeps_its_place() {
        board_keys();
        let s = admin_state().await;
        let db = s.db.clone();
        let slug = format!("pri{}", std::process::id());
        let hash: &[u8] = b"\x03";
        let board: Uuid = sqlx::query_scalar("INSERT INTO boards (slug, name, hue, slot_cap, bump_limit, post_max, position) VALUES ($1, $1, 1, 10, 10, 100, 86) RETURNING id").bind(&slug).fetch_one(&db).await.unwrap();
        let (a, b) = (claimable_image(&db, hash).await, claimable_image(&db, hash).await);
        let poster: Uuid = sqlx::query_scalar("INSERT INTO chat_images (id, mime, intended_kind) VALUES (gen_random_uuid(), 'image/webp', 'board') RETURNING id").fetch_one(&db).await.unwrap();
        let video: Uuid = sqlx::query_scalar("INSERT INTO chat_videos (id, mime, bytes, duration_ms, poster, intended_kind) VALUES (gen_random_uuid(), 'video/mp4', 10, 1000, $1, 'board') RETURNING id")
            .bind(poster)
            .fetch_one(&db)
            .await
            .unwrap();
        let file: Uuid = sqlx::query_scalar(
            "INSERT INTO board_post_files (kind, mime, name, bytes, video_id, poster, claim_poster_hash, claim_expires_at)
             VALUES ('video', 'video/mp4', 'clip.mp4', 10, $1, $2, $3, now() + interval '10 minutes') RETURNING id",
        )
        .bind(video)
        .bind(poster)
        .bind(hash)
        .fetch_one(&db)
        .await
        .unwrap();

        let (images, file_at) = laid_out(vec![a, b], Some(file), &strs(&[file, b, a]), None).unwrap();
        assert_eq!((images.clone(), file_at), (vec![b, a], Some(0)));
        let mut tx = db.begin().await.unwrap();
        let held = claim_images(&mut tx, &images, &slug, hash, false).await.unwrap();
        let lead = lead_of(&held, file_at, Some(poster));
        let (tid, thread_slug) = insert_thread(&mut tx, board, "pick", None, hash, 10, true, "", lead, held.len() as i32).await.unwrap();
        let anon = ensure_anon(&mut tx, tid, hash).await.unwrap();
        let saved = save_post(&mut tx, tid, None, hash, &anon, true, "", &None, false, &held, lead, None, None).await.unwrap();
        claim_file(&mut tx, file, saved.id, file_at, &slug, hash, false).await.unwrap();
        sqlx::query("UPDATE board_threads SET last_public_id = $2 WHERE id = $1").bind(tid).bind(saved.public_id).execute(&mut *tx).await.unwrap();
        tx.commit().await.unwrap();

        let thumb: Option<Uuid> = sqlx::query_scalar("SELECT thumb_image_id FROM board_threads WHERE id = $1").bind(tid).fetch_one(&db).await.unwrap();
        let op_image: Option<Uuid> = sqlx::query_scalar("SELECT image_id FROM board_posts WHERE id = $1").bind(saved.id).fetch_one(&db).await.unwrap();
        assert_eq!((thumb, op_image), (Some(poster), Some(poster)));
        let positions: Vec<(Uuid, i16)> = sqlx::query_as("SELECT image_id, position FROM board_post_images WHERE post_id = $1 ORDER BY position").bind(saved.id).fetch_all(&db).await.unwrap();
        assert_eq!(positions, vec![(b, 0), (a, 1)]);
        let at: Option<i16> = sqlx::query_scalar("SELECT position FROM board_post_files WHERE id = $1").bind(file).fetch_one(&db).await.unwrap();
        assert_eq!(at, Some(0));

        let page = body_of(thread_page(State(s.clone()), Path((slug.clone(), thread_slug.clone())), list_query(None, None)).await.unwrap()).await;
        let op = &page["thread"]["op"];
        let shown: Vec<Value> = op["images"].as_array().unwrap().iter().map(|image| image["id"].clone()).collect();
        assert_eq!(shown, vec![json!(b), json!(a)]);
        assert_eq!((op["file"]["id"].clone(), op["fileAt"].clone()), (json!(file), json!(0)));
        let listed = body_of(catalogue(State(s.clone()), Path(slug.clone()), list_query(None, None)).await.unwrap()).await;
        let card = listed["threads"].as_array().unwrap().iter().find(|c| c["slug"] == json!(thread_slug)).cloned().unwrap();
        assert_eq!((card["thumb"].clone(), card["video"].clone()), (json!(format!("/api/chat-images/{poster}")), json!(true)));
        sqlx::query("UPDATE chat_images SET width = 1600, height = 1200 WHERE id = $1").bind(poster).execute(&db).await.unwrap();
        let listed = body_of(catalogue(State(s.clone()), Path(slug.clone()), list_query(None, None)).await.unwrap()).await;
        assert_eq!(listed["threads"].as_array().unwrap().iter().find(|c| c["slug"] == json!(thread_slug)).unwrap()["thumbAspect"], json!(1.333));

        sqlx::query("UPDATE board_posts SET is_op = false WHERE id = $1").bind(saved.id).execute(&db).await.unwrap();
        for (place, picture, video) in [(Some(0i16), poster, true), (Some(1), b, false), (None, b, false)] {
            sqlx::query("UPDATE board_post_files SET position = $2 WHERE id = $1").bind(file).bind(place).execute(&db).await.unwrap();
            let last = last_replies(&db, &[tid]).await.unwrap().remove(&tid).unwrap();
            assert_eq!((last[0]["thumb"].clone(), last[0]["video"].clone()), (json!(format!("/api/chat-images/{picture}")), json!(video)), "{place:?}");
        }
        sqlx::query("UPDATE board_post_files SET position = 0, poster = NULL WHERE id = $1").bind(file).execute(&db).await.unwrap();
        let last = last_replies(&db, &[tid]).await.unwrap().remove(&tid).unwrap();
        assert_eq!((last[0]["thumb"].clone(), last[0]["video"].clone()), (json!(format!("/api/chat-images/{b}")), json!(false)), "a video with no still");
        sqlx::query("UPDATE board_post_files SET poster = $2 WHERE id = $1").bind(file).bind(poster).execute(&db).await.unwrap();
        sqlx::query("UPDATE board_posts SET is_op = true WHERE id = $1").bind(saved.id).execute(&db).await.unwrap();

        sqlx::query("UPDATE board_post_files SET position = NULL WHERE id = $1").bind(file).execute(&db).await.unwrap();
        let page = body_of(thread_page(State(s.clone()), Path((slug.clone(), thread_slug.clone())), list_query(None, None)).await.unwrap()).await;
        assert!(page["thread"]["op"]["fileAt"].is_null(), "an old row has no place: the file sits after the images");

        sqlx::query("DELETE FROM board_post_files WHERE id = $1").bind(file).execute(&db).await.unwrap();
        sqlx::query("DELETE FROM chat_videos WHERE id = $1").bind(video).execute(&db).await.unwrap();
        sqlx::query("DELETE FROM board_post_images WHERE post_id = $1").bind(saved.id).execute(&db).await.unwrap();
        drop_boards(&db, &[board]).await;
        sqlx::query("DELETE FROM chat_images WHERE id = ANY($1)").bind(vec![a, b, poster]).execute(&db).await.unwrap();
    }

    #[tokio::test]
    #[ignore]
    async fn db_a_video_thread_shows_its_poster_or_a_video_tile() {
        let s = admin_state().await;
        let db = s.db.clone();
        let slug = format!("vid{}", std::process::id());
        let board: Uuid = sqlx::query_scalar("INSERT INTO boards (slug, name, hue, slot_cap, bump_limit, post_max, position) VALUES ($1, $1, 1, 10, 10, 100, 87) RETURNING id").bind(&slug).fetch_one(&db).await.unwrap();
        let (with_poster, poster) = video_thread(&db, board, "with-poster", false, true).await;
        let (no_poster, _) = video_thread(&db, board, "no-poster", false, false).await;
        let (both, both_poster) = video_thread(&db, board, "both", true, true).await;
        card_thread(&db, board, "plain", false, false, 2.0).await;
        let listed = body_of(catalogue(State(s.clone()), Path(slug.clone()), list_query(None, None)).await.unwrap()).await;
        let by = |t: &str| listed["threads"].as_array().unwrap().iter().find(|c| c["slug"] == json!(t)).cloned().unwrap();
        assert_eq!((by("with-poster")["thumb"].clone(), by("with-poster")["video"].clone()), (json!(format!("/api/chat-images/{}", poster.unwrap())), json!(true)));
        assert_eq!((by("no-poster")["thumb"].clone(), by("no-poster")["video"].clone()), (Value::Null, json!(true)));
        assert_eq!(by("both")["video"], json!(false));
        assert_ne!(by("both")["thumb"], json!(format!("/api/chat-images/{}", both_poster.unwrap())));
        assert_eq!(by("plain")["video"], json!(false));
        let name = format!("vw{}", std::process::id());
        let who = crate::auth::tests::row(&db, &name, None).await;
        let me = crate::auth::Account { id: who, name };
        for t in ["with-poster", "both"] {
            watch_put(State(s.clone()), Path((slug.clone(), t.into())), Me(Some(me.clone())), None).await.unwrap();
        }
        let watched = body_of(watches(State(s.clone()), Me(Some(me))).await.unwrap()).await;
        let watch = |t: &str| watched["watches"].as_array().unwrap().iter().find(|w| w["slug"] == json!(t)).cloned().unwrap();
        assert_eq!((watch("with-poster")["thumb"].clone(), watch("with-poster")["video"].clone()), (json!(format!("/api/chat-images/{}", poster.unwrap())), json!(true)));
        assert_eq!(watch("both")["video"], json!(false));
        sqlx::query("DELETE FROM board_watches WHERE user_id = $1").bind(who).execute(&db).await.unwrap();
        let videos: Vec<Uuid> = sqlx::query_scalar("DELETE FROM board_post_files WHERE post_id = ANY($1) RETURNING video_id").bind(vec![with_poster, no_poster, both]).fetch_all(&db).await.unwrap();
        sqlx::query("DELETE FROM chat_videos WHERE id = ANY($1)").bind(&videos).execute(&db).await.unwrap();
        let posters: Vec<Uuid> = [poster, both_poster].into_iter().flatten().collect();
        drop_boards(&db, &[board]).await;
        sqlx::query("DELETE FROM chat_images WHERE id = ANY($1)").bind(&posters).execute(&db).await.unwrap();
    }

    #[tokio::test]
    #[ignore]
    async fn db_a_picture_taken_down_is_marked_wherever_it_was_shown() {
        let s = admin_state().await;
        let db = s.db.clone();
        let slug = format!("gon{}", std::process::id());
        let board: Uuid = sqlx::query_scalar("INSERT INTO boards (slug, name, hue, slot_cap, bump_limit, post_max, position) VALUES ($1, $1, 1, 10, 10, 100, 86) RETURNING id").bind(&slug).fetch_one(&db).await.unwrap();
        let (clip, poster) = video_thread(&db, board, "clip", false, true).await;
        let drawn = card_thread(&db, board, "drawn", false, false, 2.0).await;
        let op: (Uuid, Uuid, i64) = sqlx::query_as("SELECT id, image_id, public_id FROM board_posts WHERE thread_id = $1 AND is_op").bind(drawn).fetch_one(&db).await.unwrap();
        let second: Uuid = sqlx::query_scalar("INSERT INTO chat_images (id, mime, width, height, intended_kind) VALUES (gen_random_uuid(), 'image/webp', 300, 200, 'board') RETURNING id").fetch_one(&db).await.unwrap();
        for (position, image) in [op.1, second].into_iter().enumerate() {
            sqlx::query("INSERT INTO board_post_images (post_id, image_id, position) VALUES ($1, $2, $3)").bind(op.0).bind(image).bind(position as i16).execute(&db).await.unwrap();
        }
        let reply: (Uuid, i64) = sqlx::query_as("INSERT INTO board_posts (thread_id, poster_hash, anon, body) VALUES ($1, '\x01', 'a1', 'look') RETURNING id, public_id").bind(drawn).fetch_one(&db).await.unwrap();
        let third: Uuid = sqlx::query_scalar("INSERT INTO chat_images (id, mime, intended_kind) VALUES (gen_random_uuid(), 'image/webp', 'board') RETURNING id").fetch_one(&db).await.unwrap();
        sqlx::query("INSERT INTO board_post_images (post_id, image_id, position) VALUES ($1, $2, 0)").bind(reply.0).bind(third).execute(&db).await.unwrap();
        let file: Uuid = sqlx::query_scalar("SELECT id FROM board_post_files WHERE post_id = $1").bind(clip).fetch_one(&db).await.unwrap();
        let src = |id: Uuid| json!(format!("/api/chat-images/{id}"));

        let thread = |name: &'static str| {
            let (s, slug) = (s.clone(), slug.clone());
            async move { body_of(thread_page(State(s), Path((slug, name.to_owned())), list_query(None, None)).await.unwrap()).await["thread"].clone() }
        };
        let cards = || {
            let (s, slug) = (s.clone(), slug.clone());
            async move {
                let one = body_of(catalogue(State(s.clone()), Path(slug.clone()), list_query(None, None)).await.unwrap()).await["threads"].clone();
                let all = first_pages(&s, 50).await.unwrap()["boards"].as_array().unwrap().iter().find(|b| b["slug"] == json!(slug)).unwrap()["threads"].clone();
                assert_eq!(one, all);
                one.as_array().unwrap().clone()
            }
        };
        let by = |cards: &[Value], name: &str| cards.iter().find(|c| c["slug"] == json!(name)).cloned().unwrap();

        let before = (thread("drawn").await, thread("clip").await, cards().await);
        assert!(!format!("{before:?}").to_lowercase().contains("removed"), "nothing is marked while nothing is taken down: {before:?}");

        let newest: redis::streams::StreamRangeReply = redis::AsyncCommands::xrevrange_count(&mut s.redis.clone(), crate::presence::EVENTS_KEY, "+", "-", 1).await.unwrap();
        let since = newest.ids.first().map_or("0".to_owned(), |e| e.id.clone());
        for id in [op.1, third, file] {
            assert_eq!(admin_upload_take_down(State(s.clone()), ops(), Path(id)).await.unwrap().status(), StatusCode::NO_CONTENT);
        }
        let heard: redis::streams::StreamRangeReply = redis::AsyncCommands::xrange(&mut s.redis.clone(), crate::presence::EVENTS_KEY, format!("({since}"), "+").await.unwrap();
        let told: Vec<Value> = heard
            .ids
            .iter()
            .filter(|e| e.get::<String>("type").as_deref() == Some("board_picture_removed") && e.get::<String>("board").as_deref() == Some(&slug))
            .map(|e| serde_json::from_str(&e.get::<String>("data").unwrap()).unwrap())
            .collect();
        assert_eq!(told.len(), 3, "{told:?}");
        assert_eq!(told[0], json!({ "board": slug, "slug": "drawn", "postId": op.2, "srcs": [src(op.1)] }));
        assert_eq!((told[1]["postId"].clone(), told[1]["srcs"].clone()), (json!(reply.1), json!([src(third)])));
        assert_eq!((told[2]["slug"].clone(), told[2]["srcs"][0].clone()), (json!("clip"), src(poster.unwrap())));
        assert!(told[2]["srcs"][1].as_str().unwrap().starts_with("/api/chat-videos/"), "{told:?}");

        let after = thread("drawn").await;
        assert_eq!(after["op"]["images"][0], json!({ "id": op.1, "src": src(op.1), "alt": "", "removed": true }));
        assert_eq!(after["op"]["images"][1], before.0["op"]["images"][1], "the picture beside it is as it was");
        assert_eq!(after["posts"].as_array().unwrap().iter().find(|p| p["id"] == json!(reply.1)).unwrap()["images"][0]["removed"], json!(true));
        let video = thread("clip").await["op"]["file"].clone();
        assert_eq!((video["removed"].clone(), video["poster"].clone(), video["name"].clone()), (json!(true), src(poster.unwrap()), json!("")));
        assert_eq!(video["src"], before.1["op"]["file"]["src"]);
        assert_ne!(before.1["op"]["file"]["name"], json!(""));
        let shown = cards().await;
        for name in ["drawn", "clip"] {
            assert_eq!(by(&shown, name)["thumbRemoved"], json!(true), "{name}");
            assert_eq!(by(&shown, name)["thumb"], by(&before.2, name)["thumb"], "{name}: an older page asks as before");
        }
        assert_eq!(by(&shown, "drawn")["last"][0]["thumbRemoved"], json!(true));

        let me = crate::auth::Account { id: crate::auth::tests::row(&db, &format!("gw{}", std::process::id()), None).await, name: format!("gw{}", std::process::id()) };
        watch_put(State(s.clone()), Path((slug.clone(), "drawn".into())), Me(Some(me.clone())), None).await.unwrap();
        let watched = body_of(watches(State(s.clone()), Me(Some(me.clone()))).await.unwrap()).await;
        assert_eq!(watched["watches"][0]["thumbRemoved"], json!(true), "{watched}");

        let posts = |h: HeaderMap| admin_posts(State(s.clone()), h, Path((slug.clone(), "drawn".into())), first());
        assert_eq!(posts(HeaderMap::new()).await.unwrap_err().status(), StatusCode::FORBIDDEN);
        let rows = body_of(posts(ops()).await.unwrap()).await["rows"].clone();
        assert_eq!((rows[0]["images"].clone(), rows[0]["removedImages"].clone()), (json!([op.1, second]), json!([op.1])));
        assert_eq!(media::missing(&db, Kind::Image, op.1).await.status(), StatusCode::GONE, "the picture itself stays closed");

        delete_post(State(s.clone()), ops(), Path((slug.clone(), "drawn".into(), reply.1))).await.unwrap();
        let left = thread("drawn").await;
        assert!(left["posts"].as_array().unwrap().iter().all(|p| p["id"] != json!(reply.1)), "a deleted post leaves no picture behind");
        assert_eq!(by(&cards().await, "drawn")["last"], json!([]));

        sqlx::query("DELETE FROM board_watches WHERE user_id = $1").bind(me.id).execute(&db).await.unwrap();
        sqlx::query("DELETE FROM users WHERE id = $1").bind(me.id).execute(&db).await.unwrap();
        sqlx::query("DELETE FROM board_post_images WHERE post_id = $1").bind(op.0).execute(&db).await.unwrap();
        sqlx::query("DELETE FROM board_post_removals r USING board_threads t WHERE t.id = r.thread_id AND t.board_id = $1").bind(board).execute(&db).await.unwrap();
        let video: Uuid = sqlx::query_scalar("DELETE FROM board_post_files WHERE id = $1 RETURNING video_id").bind(file).fetch_one(&db).await.unwrap();
        sqlx::query("DELETE FROM chat_videos WHERE id = $1").bind(video).execute(&db).await.unwrap();
        sqlx::query("DELETE FROM media_removed WHERE id = ANY($1)").bind(vec![op.1, third, file, video, poster.unwrap()]).execute(&db).await.unwrap();
        drop_boards(&db, &[board]).await;
        sqlx::query("DELETE FROM chat_images WHERE id = ANY($1)").bind(vec![op.1, second, third, poster.unwrap()]).execute(&db).await.unwrap();
    }

    struct Starred {
        s: AppState,
        slug: String,
        board: Uuid,
        thread: Uuid,
        me: Account,
    }

    impl Starred {
        async fn new(run: &str, slots: i32) -> Starred {
            let s = admin_state().await;
            let slug = format!("{run}{}", std::process::id());
            let board: Uuid = sqlx::query_scalar("INSERT INTO boards (slug, name, hue, slot_cap, bump_limit, post_max, position) VALUES ($1, $1, 1, $2, 10, 100, 84) RETURNING id").bind(&slug).bind(slots).fetch_one(&s.db).await.unwrap();
            let thread = card_thread(&s.db, board, "kept", false, false, 900.0).await;
            let name = format!("{run}u{}", std::process::id());
            let me = Account { id: crate::auth::tests::row(&s.db, &name, Some("h")).await, name };
            let at = Starred { s, slug, board, thread, me };
            assert_eq!(at.star("kept").await.unwrap().status(), StatusCode::NO_CONTENT);
            at
        }

        fn place(&self, thread: &str) -> Path<(String, String)> {
            Path((self.slug.clone(), thread.to_owned()))
        }

        fn who(&self) -> Me {
            Me(Some(self.me.clone()))
        }

        async fn star(&self, thread: &str) -> Result<Response, ApiError> {
            watch_put(State(self.s.clone()), self.place(thread), self.who(), None).await
        }

        async fn list(&self) -> Value {
            body_of(watches(State(self.s.clone()), self.who()).await.unwrap()).await
        }

        async fn post(&self, thread: Uuid) -> i64 {
            sqlx::query_scalar("INSERT INTO board_posts (thread_id, poster_hash, anon, body) VALUES ($1, '\x01', 'a1', 'a reply') RETURNING public_id").bind(thread).fetch_one(&self.s.db).await.unwrap()
        }

        async fn clear(self) {
            sqlx::query("DELETE FROM board_watches WHERE user_id = $1").bind(self.me.id).execute(&self.s.db).await.unwrap();
            sqlx::query("DELETE FROM board_post_removals WHERE thread_id = $1").bind(self.thread).execute(&self.s.db).await.unwrap();
            drop_boards(&self.s.db, &[self.board]).await;
            sqlx::query("DELETE FROM users WHERE id = $1").bind(self.me.id).execute(&self.s.db).await.unwrap();
        }
    }

    #[tokio::test]
    #[ignore]
    async fn db_a_favorite_is_put_seen_and_taken_away() {
        let at = Starred::new("fav", 10).await;
        let first = at.list().await;
        assert_eq!(at.star("kept").await.unwrap().status(), StatusCode::NO_CONTENT);
        let again = at.list().await;
        at.post(at.thread).await;
        let middle = at.post(at.thread).await;
        at.post(at.thread).await;
        let mut unread = vec![at.list().await["watches"][0]["unread"].clone()];
        for body in [SeenBody { post_id: Some(middle), seen_post_id: None }, SeenBody { post_id: Some(1), seen_post_id: None }, SeenBody::default()] {
            watch_seen(State(at.s.clone()), at.place("kept"), at.who(), Ok(Json(body))).await.unwrap();
            unread.push(at.list().await["watches"][0]["unread"].clone());
        }
        watch_delete(State(at.s.clone()), at.place("kept"), at.who()).await.unwrap();
        watch_delete(State(at.s.clone()), at.place("kept"), at.who()).await.unwrap();
        let gone = at.list().await;
        let stranger = watch_put(State(at.s.clone()), at.place("kept"), Me(None), None).await.unwrap_err().into_response().status();
        at.clear().await;
        assert_eq!(first["watches"][0]["slug"], json!("kept"));
        assert_eq!(first, again, "a second star keeps its place in the list");
        assert_eq!(unread, [json!(3), json!(1), json!(1), json!(0)], "seen only moves on, and with no post named it is the newest");
        assert_eq!(gone["watches"], json!([]));
        assert_eq!(stranger, StatusCode::UNAUTHORIZED);
    }

    #[tokio::test]
    #[ignore]
    async fn db_favorites_stop_at_the_cap() {
        let at = Starred::new("favcap", 1000).await;
        sqlx::query(
            "WITH made AS (INSERT INTO board_threads (board_id, slug, subject, poster_hash, bump_limit, auto_archive) SELECT $1, 'more' || n, 'more', '\x01', 10, true FROM generate_series(1, $3) n RETURNING id)
             INSERT INTO board_watches (user_id, thread_id) SELECT $2, id FROM made",
        )
        .bind(at.board)
        .bind(at.me.id)
        .bind(WATCH_CAP as i32 - 1)
        .execute(&at.s.db)
        .await
        .unwrap();
        card_thread(&at.s.db, at.board, "one-too-many", false, false, 1.0).await;
        let kept = at.star("kept").await.unwrap().status();
        let refused = at.star("one-too-many").await.unwrap_err().into_response();
        let status = refused.status();
        let said: Value = serde_json::from_slice(&axum::body::to_bytes(refused.into_body(), usize::MAX).await.unwrap()).unwrap();
        let count = at.list().await["watches"].as_array().unwrap().len();
        watch_delete(State(at.s.clone()), at.place("more1"), at.who()).await.unwrap();
        let fits = at.star("one-too-many").await.unwrap().status();
        at.clear().await;
        assert_eq!((kept, status, fits), (StatusCode::NO_CONTENT, StatusCode::CONFLICT, StatusCode::NO_CONTENT));
        assert_eq!((said["error"].clone(), said["code"].clone()), (json!(format!("{WATCH_CAP} favorites at most")), json!("watch_limit")));
        assert_eq!(count as i64, WATCH_CAP);
    }

    #[tokio::test]
    #[ignore]
    async fn db_two_favorites_at_once_stop_at_the_cap() {
        let mut at = Starred::new("two", 1000).await;
        at.s.db = crate::db_pool::options().max_connections(4).connect(&std::env::var("TEST_DATABASE_URL").unwrap()).await.unwrap();
        sqlx::query(
            "WITH made AS (INSERT INTO board_threads (board_id, slug, subject, poster_hash, bump_limit, auto_archive) SELECT $1, 'more' || n, 'more', '\x01', 10, true FROM generate_series(1, $3) n RETURNING id)
             INSERT INTO board_watches (user_id, thread_id) SELECT $2, id FROM made",
        )
        .bind(at.board)
        .bind(at.me.id)
        .bind(WATCH_CAP as i32 - 2)
        .execute(&at.s.db)
        .await
        .unwrap();
        for new in ["left", "right"] {
            card_thread(&at.s.db, at.board, new, false, false, 1.0).await;
        }
        let stored = || sqlx::query_scalar::<_, i64>("SELECT count(*) FROM board_watches WHERE user_id = $1").bind(at.me.id).fetch_one(&at.s.db);
        let before = stored().await.unwrap();
        let mut hold = at.s.db.begin().await.unwrap();
        sqlx::query("SELECT 1 FROM users WHERE id = $1 FOR UPDATE").bind(at.me.id).execute(&mut *hold).await.unwrap();
        let holder: i32 = sqlx::query_scalar("SELECT pg_backend_pid()").fetch_one(&mut *hold).await.unwrap();
        let release = async {
            let mut waiting = 0;
            for _ in 0..200 {
                waiting = sqlx::query_scalar::<_, i64>(
                    "WITH RECURSIVE behind AS (
                         SELECT $1 AS pid UNION SELECT a.pid FROM pg_stat_activity a JOIN behind b ON b.pid = ANY(pg_blocking_pids(a.pid))
                     ) SELECT count(*) - 1 FROM behind",
                )
                .bind(holder)
                .fetch_one(&at.s.db)
                .await
                .unwrap();
                if waiting >= 2 {
                    break;
                }
                tokio::time::sleep(Duration::from_millis(20)).await;
            }
            hold.rollback().await.unwrap();
            waiting
        };
        let (left, right, waiting) = tokio::join!(at.star("left"), at.star("right"), release);
        let after = stored().await.unwrap();
        let (saved, refused): (Vec<_>, Vec<_>) = [left, right].into_iter().partition(Result::is_ok);
        let saved: Vec<StatusCode> = saved.into_iter().map(|r| r.unwrap().status()).collect();
        let mut said = Vec::new();
        for no in refused {
            let no = no.unwrap_err().into_response();
            let status = no.status();
            let body: Value = serde_json::from_slice(&axum::body::to_bytes(no.into_body(), usize::MAX).await.unwrap()).unwrap();
            said.push((status, body["error"].clone(), body["code"].clone()));
        }
        at.clear().await;
        assert_eq!(waiting, 2, "both saves were under way together");
        assert_eq!((before, after), (WATCH_CAP - 1, WATCH_CAP));
        assert_eq!(saved, [StatusCode::NO_CONTENT]);
        assert_eq!(said, [(StatusCode::CONFLICT, json!("100 favorites at most"), json!("watch_limit"))]);
    }

    #[tokio::test]
    #[ignore]
    async fn db_a_favorite_thread_is_closed_and_brought_back() {
        let at = Starred::new("fcl", 10).await;
        admin_thread_close(State(at.s.clone()), ops(), at.place("kept")).await.unwrap();
        let closed = at.list().await;
        admin_thread_restore(State(at.s.clone()), ops(), at.place("kept")).await.unwrap();
        let back = at.list().await;
        admin_board_archive(State(at.s.clone()), ops(), Path(at.slug.clone())).await.unwrap();
        let off = at.list().await;
        let place = format!("{}/kept", at.slug);
        at.clear().await;
        assert_eq!((&closed["watches"][0]["slug"], &closed["watches"][0]["archived"]), (&json!("kept"), &json!(true)));
        assert_eq!(back["watches"][0]["archived"], json!(false));
        assert_eq!(off, json!({ "watches": [], "away": [place] }));
    }

    #[tokio::test]
    #[ignore]
    async fn db_a_full_board_archives_a_favorite_thread() {
        let at = Starred::new("fpr", 1).await;
        card_thread(&at.s.db, at.board, "newer", false, false, 1.0).await;
        let mut tx = at.s.db.begin().await.unwrap();
        let gone = prune(&mut tx, at.board).await.unwrap();
        tx.commit().await.unwrap();
        let list = at.list().await;
        at.clear().await;
        assert_eq!(gone, [("kept".to_owned(), false, false)]);
        assert_eq!((&list["watches"][0]["slug"], &list["watches"][0]["archived"]), (&json!("kept"), &json!(true)));
    }

    #[tokio::test]
    #[ignore]
    async fn db_a_removed_post_leaves_the_count_of_a_favorite() {
        let at = Starred::new("frm", 10).await;
        let (post, _) = (at.post(at.thread).await, at.post(at.thread).await);
        let before = at.list().await["watches"][0]["unread"].clone();
        delete_post(State(at.s.clone()), ops(), Path((at.slug.clone(), "kept".into(), post))).await.unwrap();
        let after = at.list().await["watches"][0]["unread"].clone();
        at.clear().await;
        assert_eq!((before, after), (json!(2), json!(1)));
    }

    #[tokio::test]
    #[ignore]
    async fn db_first_pages_keep_each_board_order_and_limit_in_one_query() {
        let s = admin_state().await;
        let db = s.db.clone();
        let run = std::process::id();
        let one = format!("fqa{run}");
        let two = format!("fqb{run}");
        let mut boards = Vec::new();
        for (slug, position) in [(&one, 86), (&two, 85)] {
            let id: Uuid = sqlx::query_scalar("INSERT INTO boards (slug, name, hue, slot_cap, bump_limit, post_max, position) VALUES ($1, $1, 1, 10, 10, 100, $2) RETURNING id").bind(slug).bind(position).fetch_one(&db).await.unwrap();
            boards.push(id);
        }
        for (board, t, sticky, sunk, age) in [
            (boards[0], "a-old", false, false, 400.0),
            (boards[0], "a-sunk", false, true, 1.0),
            (boards[0], "a-new", false, false, 10.0),
            (boards[0], "a-pin", true, false, 900.0),
            (boards[1], "b-new", false, false, 5.0),
            (boards[1], "b-mid", false, false, 50.0),
            (boards[1], "b-old", false, false, 500.0),
        ] {
            card_thread(&db, board, t, sticky, sunk, age).await;
        }
        let slugs = |list: &Value| list.as_array().unwrap().iter().map(|t| t["slug"].as_str().unwrap().to_string()).collect::<Vec<_>>();
        let entry = |answer: &Value, slug: &str| answer["boards"].as_array().unwrap().iter().position(|b| b["slug"] == slug).unwrap();

        let small = first_pages(&s, 2).await.unwrap();
        let (at_one, at_two) = (entry(&small, &one), entry(&small, &two));
        assert!(at_two < at_one);
        assert_eq!(slugs(&small["boards"][at_one]["threads"]), ["a-pin", "a-new"]);
        assert_eq!(slugs(&small["boards"][at_two]["threads"]), ["b-new", "b-mid"]);
        for (at, slug) in [(at_one, &one), (at_two, &two)] {
            let own = body_of(catalogue(State(s.clone()), Path(slug.clone()), list_query(None, Some(2))).await.unwrap()).await;
            assert_eq!(small["boards"][at]["threads"], own["threads"]);
            assert_eq!(small["boards"][at]["next"], own["next"]);
            assert!(own["next"].is_string());
            assert_eq!(small["boards"][at].as_object().unwrap().len(), 3);
        }

        let all = first_pages(&s, CARD_ALL_MAX).await.unwrap();
        assert_eq!(slugs(&all["boards"][entry(&all, &one)]["threads"]), ["a-pin", "a-new", "a-old", "a-sunk"]);
        assert_eq!(slugs(&all["boards"][entry(&all, &two)]["threads"]), ["b-new", "b-mid", "b-old"]);
        assert!(all["boards"][entry(&all, &one)]["next"].is_null());
        assert!(all["boards"][entry(&all, &two)]["next"].is_null());

        drop_boards(&db, &boards).await;
    }

    #[tokio::test]
    #[ignore]
    async fn db_accepting_an_ask_twice_opens_one_chat() {
        board_keys();
        let s = admin_state().await;
        let db = s.db.clone();
        let tid = anon_thread(&db, "acc").await;
        let (asker, target) = two_people(&db, "acc").await;
        let id = ask_between(&db, tid, &asker, &target).await;

        let (status, body) = code_of(anon_accept(State(s.clone()), HeaderMap::new(), Path(id), Me(Some(asker.clone()))).await.unwrap_err()).await;
        assert_eq!(status, StatusCode::NOT_FOUND);
        assert_eq!(body["code"], "not_found");

        let (one, two) = tokio::join!(
            anon_accept(State(s.clone()), HeaderMap::new(), Path(id), Me(Some(target.clone()))),
            anon_accept(State(s.clone()), HeaderMap::new(), Path(id), Me(Some(target.clone()))),
        );
        let (won, lost) = match (one, two) {
            (Ok(won), Err(lost)) | (Err(lost), Ok(won)) => (won, lost),
            (one, two) => panic!("expected one win and one loss, got {:?} and {:?}", one.map(|r| r.status()), two.map(|r| r.status())),
        };
        assert_eq!(won.status(), StatusCode::OK);
        let (status, body) = code_of(lost).await;
        assert_eq!(status, StatusCode::CONFLICT);
        assert_eq!(body["code"], "not_pending");
        let again = anon_accept(State(s.clone()), HeaderMap::new(), Path(id), Me(Some(target.clone()))).await.unwrap_err();
        let (status, body) = code_of(again).await;
        assert_eq!(status, StatusCode::CONFLICT);
        assert_eq!(body["code"], "not_pending");
        let chats: i64 = sqlx::query_scalar("SELECT count(*) FROM board_anon_chats WHERE request_id = $1").bind(id).fetch_one(&db).await.unwrap();
        assert_eq!(chats, 1);
        let members: i64 = sqlx::query_scalar("SELECT count(*) FROM board_anon_members m JOIN board_anon_chats c ON c.id = m.chat_id WHERE c.request_id = $1").bind(id).fetch_one(&db).await.unwrap();
        assert_eq!(members, 2);
        let missing = anon_accept(State(s.clone()), HeaderMap::new(), Path(fresh_id()), Me(Some(target.clone()))).await.unwrap_err();
        assert_eq!(missing.status(), StatusCode::NOT_FOUND);

        drop_anon_thread(&db, tid).await;
        sqlx::query("DELETE FROM users WHERE id = ANY($1)").bind(vec![asker.id, target.id]).execute(&db).await.unwrap();
    }

    fn poster_cookie(token: &str) -> HeaderMap {
        let mut h = HeaderMap::new();
        h.insert(header::COOKIE, HeaderValue::from_str(&format!("board_poster={token}")).unwrap());
        h
    }

    async fn incoming(s: &AppState, headers: HeaderMap, me: Option<&Account>) -> Vec<Value> {
        let listed = body_of(anon_requests(State(s.clone()), headers, Me(me.cloned())).await.unwrap()).await;
        listed["requests"].as_array().unwrap().iter().filter(|r| r["incoming"] == true).cloned().collect()
    }

    #[tokio::test]
    #[ignore]
    async fn db_a_signed_out_post_gets_its_friend_ask_after_signing_in() {
        board_keys();
        let s = admin_state().await;
        let db = s.db.clone();
        let tid = anon_thread(&db, "fri").await;
        let (asker, target) = two_people(&db, "fri").await;
        let (token, _) = mint_cookie();
        let token = token.as_str();
        let cookie_hash = poster_from(&poster_cookie(token), None, false).unwrap().unwrap().hash;
        let asker_hash = poster_from(&HeaderMap::new(), Some(&asker), false).unwrap().unwrap().hash;
        let id: Uuid = sqlx::query_scalar("INSERT INTO board_anon_requests (thread_id, to_public_id, from_hash, to_hash, from_user, to_user) VALUES ($1, 1, $2, $3, $4, NULL) RETURNING id")
            .bind(tid)
            .bind(&asker_hash)
            .bind(&cookie_hash)
            .bind(asker.id)
            .fetch_one(&db)
            .await
            .unwrap();

        assert!(incoming(&s, HeaderMap::new(), Some(&target)).await.is_empty());
        assert_eq!(incoming(&s, poster_cookie(token), None).await.len(), 1);
        let seen = incoming(&s, poster_cookie(token), Some(&target)).await;
        assert_eq!(seen.len(), 1);
        assert_eq!(seen[0]["status"], "pending");
        assert_eq!(seen[0]["from"]["name"], asker.name.as_str());
        assert!(incoming(&s, HeaderMap::new(), Some(&asker)).await.is_empty());
        let sent = body_of(anon_requests(State(s.clone()), HeaderMap::new(), Me(Some(asker.clone()))).await.unwrap()).await;
        let sent = &sent["requests"][0];
        assert_eq!(sent["incoming"], false);
        assert!(sent["from"].is_null());
        assert!(!sent.to_string().contains(&target.name));

        let (status, body) = code_of(anon_accept(State(s.clone()), poster_cookie(token), Path(id), Me(None)).await.unwrap_err()).await;
        assert_eq!(status, StatusCode::UNAUTHORIZED);
        assert_eq!(body["code"], "sign_in");
        assert!(!crate::follows::friends(&db, asker.id, target.id).await.unwrap());

        let made = body_of(anon_accept(State(s.clone()), poster_cookie(token), Path(id), Me(Some(target.clone()))).await.unwrap()).await;
        assert_eq!(made["name"], asker.name.as_str());
        assert!(crate::follows::friends(&db, asker.id, target.id).await.unwrap());

        drop_anon_thread(&db, tid).await;
        sqlx::query("DELETE FROM users WHERE id = ANY($1)").bind(vec![asker.id, target.id]).execute(&db).await.unwrap();
    }

    async fn sign_in_site() -> (AppState, String) {
        board_keys();
        let s = admin_state().await;
        let app = Router::new().merge(auth::routes()).merge(crate::oauth::routes()).merge(routes()).with_state(s.clone());
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        (s, base)
    }

    #[derive(Clone)]
    struct Browser {
        base: String,
        ip: String,
        jar: HashMap<String, String>,
    }

    impl Browser {
        fn guest(base: &str) -> (Self, Vec<u8>) {
            let token = mint_cookie().0;
            let hash = poster_from(&poster_cookie(&token), None, false).unwrap().unwrap().hash;
            let jar = HashMap::from([("board_poster".to_owned(), token)]);
            (Self { base: base.to_owned(), ip: format!("test-{}", fresh_id()), jar }, hash)
        }

        async fn send(&mut self, method: reqwest::Method, path: &str, body: Option<Value>) -> (StatusCode, Value) {
            let cookies = self.jar.iter().map(|(k, v)| format!("{k}={v}")).collect::<Vec<_>>().join("; ");
            let mut req = reqwest::Client::new().request(method, format!("{}{path}", self.base)).header("cookie", cookies).header("x-forwarded-for", &self.ip);
            if let Some(body) = body {
                req = req.json(&body);
            }
            let res = req.send().await.unwrap();
            for line in res.headers().get_all("set-cookie") {
                let line = line.to_str().unwrap();
                let (name, value) = line.split(';').next().unwrap().split_once('=').unwrap();
                if line.contains("Max-Age=0") {
                    self.jar.remove(name);
                } else {
                    self.jar.insert(name.to_owned(), value.to_owned());
                }
            }
            let status = StatusCode::from_u16(res.status().as_u16()).unwrap();
            (status, serde_json::from_str(&res.text().await.unwrap()).unwrap_or(Value::Null))
        }

        async fn post(&mut self, path: &str, body: Value) -> (StatusCode, Value) {
            self.send(reqwest::Method::POST, path, Some(body)).await
        }

        async fn signup(&mut self, name: &str) {
            let (status, body) = self.post("/api/signup", json!({ "name": name, "password": "correct-horse-1" })).await;
            assert_eq!(status, StatusCode::CREATED, "{body}");
        }

        async fn login(&mut self, name: &str) {
            let (status, body) = self.post("/api/login", json!({ "name": name, "password": "correct-horse-1" })).await;
            assert_eq!(status, StatusCode::OK, "{body}");
        }

        async fn waiting(&mut self) -> Vec<String> {
            let (status, body) = self.send(reqwest::Method::GET, "/api/anon-requests", None).await;
            assert_eq!(status, StatusCode::OK, "{body}");
            body["requests"].as_array().unwrap().iter().filter(|r| r["incoming"] == true).map(|r| r["id"].as_str().unwrap().to_owned()).collect()
        }

        async fn accept(&mut self, id: Uuid) -> StatusCode {
            self.send(reqwest::Method::POST, &format!("/api/anon-requests/{id}/accept"), None).await.0
        }
    }

    async fn ask_guest(db: &sqlx::PgPool, tid: Uuid, post: i64, from: &Account, guest: &[u8]) -> Uuid {
        let from_hash = poster_from(&HeaderMap::new(), Some(from), false).unwrap().unwrap().hash;
        sqlx::query_scalar("INSERT INTO board_anon_requests (thread_id, to_public_id, from_hash, to_hash, from_user, to_user) VALUES ($1, $2, $3, $4, $5, NULL) RETURNING id")
            .bind(tid)
            .bind(post)
            .bind(&from_hash)
            .bind(guest)
            .bind(from.id)
            .fetch_one(db)
            .await
            .unwrap()
    }

    async fn drop_people(db: &sqlx::PgPool, tid: Uuid, names: &[String]) {
        drop_anon_thread(db, tid).await;
        tokio::time::sleep(Duration::from_millis(200)).await;
        for sql in [
            "DELETE FROM follows WHERE follower_id IN (SELECT id FROM users WHERE name = ANY($1)) OR followed_id IN (SELECT id FROM users WHERE name = ANY($1))",
            "DELETE FROM notifications WHERE user_id IN (SELECT id FROM users WHERE name = ANY($1))",
            "DELETE FROM logins WHERE user_id IN (SELECT id FROM users WHERE name = ANY($1))",
            "DELETE FROM oauth_identities WHERE user_id IN (SELECT id FROM users WHERE name = ANY($1))",
            "DELETE FROM account_nets WHERE user_id IN (SELECT id FROM users WHERE name = ANY($1))",
            "DELETE FROM users WHERE name = ANY($1)",
        ] {
            sqlx::query(sql).bind(names).execute(db).await.unwrap();
        }
    }

    async fn id_of(db: &sqlx::PgPool, name: &str) -> Uuid {
        sqlx::query_scalar("SELECT id FROM users WHERE name = $1").bind(name).fetch_one(db).await.unwrap()
    }

    #[tokio::test]
    #[ignore]
    async fn db_a_guests_friend_ask_survives_every_way_of_signing_in() {
        let (s, base) = sign_in_site().await;
        let db = s.db.clone();
        let run = std::process::id();
        let tid = anon_thread(&db, "swy").await;
        let (asker, _) = two_people(&db, "swy").await;
        let names: Vec<String> = ["swyup", "swyin", "swyapp", "swynew"].iter().map(|n| format!("{n}{run}")).collect();
        let mut lost = Vec::new();
        for (n, way) in ["signup", "login", "oauth app login", "oauth signup"].into_iter().enumerate() {
            let name = names[n].as_str();
            if way == "login" || way == "oauth app login" {
                Browser::guest(&base).0.signup(name).await;
            }
            let (mut browser, guest) = Browser::guest(&base);
            let id = ask_guest(&db, tid, n as i64 + 1, &asker, &guest).await;
            assert_eq!(browser.waiting().await, vec![id.to_string()], "{way}: the guest sees it");
            assert_eq!(browser.accept(id).await, StatusCode::UNAUTHORIZED, "{way}: the guest is told to sign in");
            match way {
                "signup" => browser.signup(name).await,
                "login" => browser.login(name).await,
                "oauth app login" => {
                    let body = crate::oauth::tests::app_login(&s, id_of(&db, name).await).await;
                    assert_eq!(browser.post("/api/oauth/handoff", body).await.0, StatusCode::OK);
                }
                _ => {
                    let (cookie, token) = crate::oauth::tests::newcomer_cookie(&s, &format!("swy-{run}")).await;
                    browser.jar.insert(cookie.to_owned(), token);
                    assert_eq!(browser.post("/api/oauth/signup", json!({ "name": name })).await.0, StatusCode::CREATED);
                }
            }
            let kept = !browser.jar.contains_key("board_poster");
            assert_eq!(kept, way == "signup" || way == "login", "{way}: the guest cookie is cleared as before");
            browser.jar.remove("board_poster");
            let seen = browser.waiting().await;
            let accepted = browser.accept(id).await;
            if seen != vec![id.to_string()] || accepted != StatusCode::OK {
                lost.push(format!("{way}: sees {} and accept says {accepted}", seen.len()));
                continue;
            }
            assert!(crate::follows::friends(&db, asker.id, id_of(&db, name).await).await.unwrap(), "{way}");
        }
        assert!(lost.is_empty(), "{lost:#?}");
        let mut everyone = names.clone();
        everyone.extend([asker.name.clone(), format!("swyb{run}")]);
        drop_people(&db, tid, &everyone).await;
    }

    #[tokio::test]
    #[ignore]
    async fn db_signing_in_never_hands_over_someone_elses_friend_ask() {
        let (s, base) = sign_in_site().await;
        let db = s.db.clone();
        let run = std::process::id();
        let tid = anon_thread(&db, "own").await;
        let (asker, after_revoked) = two_people(&db, "own").await;
        let (after_switched, racer) = two_people(&db, "owx").await;
        let (first, second) = (format!("ownone{run}"), format!("owntwo{run}"));
        for name in [&first, &second] {
            Browser::guest(&base).0.signup(name).await;
        }
        let me = |id: Uuid, name: &String| Account { id, name: name.clone() };
        let (one, two) = (me(id_of(&db, &first).await, &first), me(id_of(&db, &second).await, &second));
        let owner = |id: Uuid| {
            let db = db.clone();
            async move { sqlx::query_scalar::<_, Option<Uuid>>("SELECT to_user FROM board_anon_requests WHERE id = $1").bind(id).fetch_one(&db).await.unwrap() }
        };

        let (mut shared, guest) = Browser::guest(&base);
        let kept = shared.jar["board_poster"].clone();
        let (mut stranger, other_guest) = Browser::guest(&base);
        let mine = ask_guest(&db, tid, 1, &asker, &guest).await;
        let own = ask_guest(&db, tid, 2, &one, &guest).await;
        let elsewhere = ask_guest(&db, tid, 3, &asker, &other_guest).await;
        let refused = ask_guest(&db, tid, 4, &asker, &guest).await;
        sqlx::query("UPDATE board_anon_requests SET status = 'declined' WHERE id = $1").bind(refused).execute(&db).await.unwrap();

        assert_eq!(shared.post("/api/login", json!({ "name": first, "password": "wrong-horse-1" })).await.0, StatusCode::UNAUTHORIZED);
        assert_eq!(owner(mine).await, None, "a refused login claims nothing");
        shared.login(&first).await;
        assert_eq!(shared.waiting().await, vec![mine.to_string()]);
        assert_eq!(owner(own).await, None, "your own ask is not handed to you");
        assert_eq!(owner(refused).await, None, "an answered ask stays as it was");
        assert_eq!(owner(elsewhere).await, None, "another guest's ask stays theirs");
        assert_eq!(stranger.waiting().await, vec![elsewhere.to_string()]);

        shared.send(reqwest::Method::POST, "/api/logout", None).await;
        shared.login(&second).await;
        assert!(shared.waiting().await.is_empty(), "the next account on this computer");
        assert_eq!(shared.accept(mine).await, StatusCode::NOT_FOUND);

        let later = ask_guest(&db, tid, 5, &asker, &guest).await;
        let mut stale = shared.clone();
        stale.jar.insert("board_poster".into(), kept.clone());
        assert!(!stale.waiting().await.contains(&mine.to_string()), "an old guest cookie does not open a claimed ask");
        assert_eq!(stale.accept(mine).await, StatusCode::NOT_FOUND);
        stale.jar.remove("login");
        assert!(!stale.waiting().await.contains(&mine.to_string()), "nor signed out");
        stale.login(&second).await;
        assert_eq!(owner(mine).await, Some(one.id));
        assert_eq!(owner(later).await, None, "a guest cookie one account claimed never pays out to another");

        let (mut switching, held) = Browser::guest(&base);
        let held = ask_guest(&db, tid, 6, &asker, &held).await;
        switching.jar.insert("login".into(), crate::auth::open_login(&db, &one).await.unwrap());
        switching.login(&second).await;
        assert_eq!(owner(held).await, Some(one.id), "switching accounts leaves it with the one signed in before");
        assert!(switching.waiting().await.is_empty());

        for (ended, asker) in [("revoked", &after_revoked), ("switched", &after_switched)] {
            let (mut shared, held) = Browser::guest(&base);
            let old = crate::oauth::tests::app_login(&s, one.id).await;
            assert_eq!(shared.post("/api/oauth/handoff", old).await.0, StatusCode::OK);
            let late = ask_guest(&db, tid, if ended == "revoked" { 8 } else { 9 }, asker, &held).await;
            assert_eq!(shared.waiting().await.iter().filter(|id| **id == late.to_string()).count(), 1, "a provider sign-in still sees a later ask");
            if ended == "revoked" {
                sqlx::query("DELETE FROM logins WHERE user_id = $1").bind(one.id).execute(&db).await.unwrap();
            }
            let (mut by_password, mut by_provider) = (shared.clone(), shared);
            by_password.login(&second).await;
            let next = crate::oauth::tests::app_login(&s, two.id).await;
            assert_eq!(by_provider.post("/api/oauth/handoff", next).await.0, StatusCode::OK);
            for (way, browser) in [("password", &mut by_password), ("provider", &mut by_provider)] {
                assert!(!browser.jar.contains_key("board_poster"), "{ended}, {way}: the guest cookie does not follow the next account");
                assert!(!browser.waiting().await.contains(&late.to_string()), "{ended}, {way}");
                assert_eq!(browser.accept(late).await, StatusCode::NOT_FOUND, "{ended}, {way}");
            }
            assert_eq!(owner(late).await, (ended == "switched").then_some(one.id), "{ended}");
        }

        let (racing, raced) = Browser::guest(&base);
        let raced = ask_guest(&db, tid, 7, &racer, &raced).await;
        let (mut a, mut b) = (racing.clone(), racing);
        tokio::join!(a.login(&first), b.login(&second));
        let (a, b) = (a.waiting().await.contains(&raced.to_string()), b.waiting().await.contains(&raced.to_string()));
        assert!(a != b, "two sign-ins at once: one owner, got {a} and {b}");
        assert!([Some(one.id), Some(two.id)].contains(&owner(raced).await));

        drop_people(&db, tid, &[first, second, asker.name.clone(), after_revoked.name, after_switched.name, racer.name]).await;
    }

    #[tokio::test]
    #[ignore]
    async fn db_accepting_loses_to_an_account_that_claimed_the_ask_first() {
        board_keys();
        let s = admin_state().await;
        let db = s.db.clone();
        let other_db = crate::auth::tests::test_db().await;
        let tid = anon_thread(&db, "rac").await;
        let (asker, holder) = two_people(&db, "rac").await;
        let claimer = crate::auth::tests::row(&db, &format!("racc{}", std::process::id()), None).await;
        let token = mint_cookie().0;
        let guest = poster_from(&poster_cookie(&token), None, false).unwrap().unwrap().hash;
        let id = ask_guest(&db, tid, 1, &asker, &guest).await;

        let mut tx = other_db.begin().await.unwrap();
        sqlx::query("UPDATE board_anon_requests SET to_user = $2 WHERE id = $1").bind(id).bind(claimer).execute(&mut *tx).await.unwrap();
        let accepting = tokio::spawn(anon_accept(State(s.clone()), poster_cookie(&token), Path(id), Me(Some(holder.clone()))));
        tokio::time::sleep(Duration::from_millis(1500)).await;
        assert!(!accepting.is_finished());
        let last = db.acquire().await.unwrap();
        assert_eq!((db.size(), db.num_idle()), (2, 0));
        tx.commit().await.unwrap();
        let answer = tokio::time::timeout(Duration::from_secs(8), accepting).await.expect("it asks for no second connection while it holds one");
        assert_eq!(answer.unwrap().unwrap_err().status(), StatusCode::CONFLICT);
        drop(last);
        assert!(!crate::follows::friends(&db, asker.id, holder.id).await.unwrap());
        let row: (String, Option<Uuid>) = sqlx::query_as("SELECT status, to_user FROM board_anon_requests WHERE id = $1").bind(id).fetch_one(&db).await.unwrap();
        assert_eq!(row, ("pending".to_owned(), Some(claimer)));

        drop_anon_thread(&db, tid).await;
        sqlx::query("DELETE FROM users WHERE id = ANY($1)").bind(vec![asker.id, holder.id, claimer]).execute(&db).await.unwrap();
    }

    #[tokio::test]
    #[ignore]
    async fn db_a_friend_ask_reaches_the_account_that_posted_and_tells_it() {
        board_keys();
        let s = admin_state().await;
        let db = s.db.clone();
        let tid = anon_thread(&db, "frn").await;
        let (asker, target) = two_people(&db, "frn").await;
        sqlx::query("UPDATE users SET password_hash = 'x', notify = '{\"follow\": false}'::jsonb WHERE id = $1").bind(target.id).execute(&db).await.unwrap();
        let asker_hash = poster_from(&HeaderMap::new(), Some(&asker), false).unwrap().unwrap().hash;
        let id: Uuid = sqlx::query_scalar("INSERT INTO board_anon_requests (thread_id, to_public_id, from_hash, to_hash, from_user, to_user) VALUES ($1, 1, $2, '\x0badc0de', $3, $4) RETURNING id")
            .bind(tid)
            .bind(&asker_hash)
            .bind(asker.id)
            .bind(target.id)
            .fetch_one(&db)
            .await
            .unwrap();
        assert_eq!(incoming(&s, HeaderMap::new(), Some(&target)).await.len(), 1);

        crate::notify::friend_asked(&s, target.id, id, asker.id).await;
        let told = |db: sqlx::PgPool| async move {
            sqlx::query_as::<_, (i64, Option<Uuid>, Option<String>)>("SELECT count(*), max(actor_id::text)::uuid, max(text) FROM notifications WHERE user_id = $1 AND kind = 'friend_ask'")
                .bind(target.id)
                .fetch_one(&db)
                .await
                .unwrap()
        };
        assert_eq!(told(db.clone()).await, (1, Some(asker.id), Some(id.to_string())));

        let (status, body) = code_of(anon_accept(State(s.clone()), HeaderMap::new(), Path(id), Me(Some(asker.clone()))).await.unwrap_err()).await;
        assert_eq!(status, StatusCode::NOT_FOUND);
        assert_eq!(body["code"], "not_found");
        assert_eq!(anon_decline(State(s.clone()), HeaderMap::new(), Path(id), Me(Some(target.clone()))).await.unwrap().status(), StatusCode::NO_CONTENT);
        assert_eq!(told(db.clone()).await.0, 0);
        assert!(incoming(&s, HeaderMap::new(), Some(&target)).await.iter().all(|r| r["status"] == "declined"));
        assert!(!crate::follows::friends(&db, asker.id, target.id).await.unwrap());

        let again: Uuid = sqlx::query_scalar("INSERT INTO board_anon_requests (thread_id, to_public_id, from_hash, to_hash, from_user, to_user) VALUES ($1, 2, $2, '\\x0badc0de', $3, $4) RETURNING id")
            .bind(tid)
            .bind(&asker_hash)
            .bind(asker.id)
            .bind(target.id)
            .fetch_one(&db)
            .await
            .unwrap();
        crate::notify::friend_asked(&s, target.id, again, asker.id).await;
        assert_eq!(told(db.clone()).await.0, 1);
        assert_eq!(anon_cancel(State(s.clone()), HeaderMap::new(), Path(again), Me(Some(target.clone()))).await.unwrap_err().status(), StatusCode::NOT_FOUND);
        assert_eq!(anon_cancel(State(s.clone()), HeaderMap::new(), Path(again), Me(Some(asker.clone()))).await.unwrap().status(), StatusCode::NO_CONTENT);
        assert_eq!(told(db.clone()).await.0, 0);
        assert!(incoming(&s, HeaderMap::new(), Some(&target)).await.iter().all(|r| r["id"] != again.to_string()));

        let (status, body) = code_of(ask(State(s.clone()), HeaderMap::new(), Path(("tech".into(), "x".into(), 1)), Me(None)).await.unwrap_err()).await;
        assert_eq!(status, StatusCode::UNAUTHORIZED);
        assert_eq!(body["code"], "sign_in");

        sqlx::query("DELETE FROM notifications WHERE user_id = $1").bind(target.id).execute(&db).await.unwrap();
        drop_anon_thread(&db, tid).await;
        sqlx::query("DELETE FROM users WHERE id = ANY($1)").bind(vec![asker.id, target.id]).execute(&db).await.unwrap();
    }

    struct AskRoom {
        s: AppState,
        tid: Uuid,
        slug: String,
        asker: Account,
        target: Account,
        posts: Vec<i64>,
        ip: HeaderMap,
    }

    impl AskRoom {
        async fn new(tag: &str) -> Self {
            board_keys();
            let s = admin_state().await;
            let tid = anon_thread(&s.db, tag).await;
            let slug: String = sqlx::query_scalar("SELECT slug FROM board_threads WHERE id = $1").bind(tid).fetch_one(&s.db).await.unwrap();
            let (asker, target) = two_people(&s.db, tag).await;
            sqlx::query("UPDATE users SET password_hash = 'x' WHERE id = ANY($1)").bind(vec![asker.id, target.id]).execute(&s.db).await.unwrap();
            let hash = poster_from(&HeaderMap::new(), Some(&target), false).unwrap().unwrap().hash;
            let mut room = AskRoom { s, tid, slug, asker, target, posts: Vec::new(), ip: HeaderMap::new() };
            room.ip.insert("x-forwarded-for", HeaderValue::from_str(&format!("{tag}-{}", fresh_id())).unwrap());
            for _ in 0..3 {
                let post = room.post(&hash, Some(room.target.id)).await;
                room.posts.push(post);
            }
            room
        }

        async fn post(&self, hash: &[u8], author: Option<Uuid>) -> i64 {
            sqlx::query("INSERT INTO board_anons (thread_id, poster_hash, anon) VALUES ($1, $2, encode($2, 'hex')) ON CONFLICT DO NOTHING").bind(self.tid).bind(hash).execute(&self.s.db).await.unwrap();
            sqlx::query_scalar("INSERT INTO board_posts (thread_id, poster_hash, anon, is_op, body, author_id) VALUES ($1, $2, encode($2, 'hex'), false, 'hi', $3) RETURNING public_id")
                .bind(self.tid)
                .bind(hash)
                .bind(author)
                .fetch_one(&self.s.db)
                .await
                .unwrap()
        }

        async fn guest(&self) -> (HeaderMap, i64, i64) {
            let mut cookie = HeaderMap::new();
            cookie.insert(header::COOKIE, HeaderValue::from_str(&format!("board_poster={}{}", fresh_id().simple(), fresh_id().simple())).unwrap());
            let hash = poster_from(&cookie, None, false).unwrap().unwrap().hash;
            (cookie, self.post(&hash, None).await, self.post(&hash, None).await)
        }

        async fn ask(&self, post: i64) -> Uuid {
            self.ask_as(&self.asker, post).await
        }

        async fn ask_as(&self, who: &Account, post: i64) -> Uuid {
            let res = ask(State(self.s.clone()), self.ip.clone(), Path(("tech".into(), self.slug.clone(), post)), Me(Some(who.clone()))).await.unwrap();
            assert_eq!(res.status(), StatusCode::CREATED);
            let body = body_of(res).await;
            assert_eq!(body.as_object().unwrap().len(), 1);
            serde_json::from_value(body["id"].clone()).unwrap()
        }

        async fn old_ask(&self, post: i64, hours: i32) -> Uuid {
            let id = ask_between(&self.s.db, self.tid, &self.asker, &self.target).await;
            sqlx::query("UPDATE board_anon_requests SET to_public_id = $2, created_at = now() - make_interval(hours => $3) WHERE id = $1").bind(id).bind(post).bind(hours).execute(&self.s.db).await.unwrap();
            crate::notify::friend_asked(&self.s, self.target.id, id, self.asker.id).await;
            id
        }

        async fn rows(&self) -> i64 {
            sqlx::query_scalar("SELECT count(*) FROM board_anon_requests WHERE from_user = $1 AND status = 'pending'").bind(self.asker.id).fetch_one(&self.s.db).await.unwrap()
        }

        async fn waiting(&self) -> Vec<(String, i64)> {
            self.waiting_with(&HeaderMap::new()).await
        }

        async fn waiting_with(&self, headers: &HeaderMap) -> Vec<(String, i64)> {
            incoming(&self.s, headers.clone(), Some(&self.target)).await.iter().filter(|r| r["status"] == "pending").map(|r| (r["id"].as_str().unwrap().to_owned(), r["postId"].as_i64().unwrap())).collect()
        }

        async fn sent(&self) -> Vec<(i64, String)> {
            let listed = body_of(anon_requests(State(self.s.clone()), HeaderMap::new(), Me(Some(self.asker.clone()))).await.unwrap()).await;
            let mut sent: Vec<(i64, String)> = listed["requests"].as_array().unwrap().iter().filter(|r| r["incoming"] == false).map(|r| (r["postId"].as_i64().unwrap(), r["status"].as_str().unwrap().to_owned())).collect();
            sent.sort();
            sent
        }

        async fn listed_by(&self, who: &Account) -> Vec<Value> {
            let listed = body_of(anon_requests(State(self.s.clone()), HeaderMap::new(), Me(Some(who.clone()))).await.unwrap()).await;
            listed["requests"].as_array().unwrap().iter().filter(|r| r["incoming"] == false).cloned().collect()
        }

        async fn age(&self, id: Uuid, days: i32) {
            for table in ["board_anon_requests", "board_anon_request_posts"] {
                sqlx::query(&format!("UPDATE {table} SET created_at = now() - make_interval(days => $2) WHERE id = $1")).bind(id).bind(days).execute(&self.s.db).await.unwrap();
            }
        }

        async fn refused(&self, act: &str, id: Uuid) -> (StatusCode, Value) {
            let (s, headers, id, me) = (State(self.s.clone()), HeaderMap::new(), Path(id), Me(Some(self.asker.clone())));
            let refused = match act {
                "accept" => anon_accept(s, headers, id, me).await,
                "decline" => anon_decline(s, headers, id, me).await,
                _ => anon_cancel(s, headers, id, me).await,
            };
            code_of(refused.unwrap_err()).await
        }

        async fn last_event(&self) -> String {
            let last: redis::streams::StreamRangeReply = redis::AsyncCommands::xrevrange_count(&mut self.s.redis.clone(), crate::presence::EVENTS_KEY, "+", "-", 1).await.unwrap();
            last.ids.first().map_or("0-0".to_owned(), |e| e.id.clone())
        }

        async fn heard(&self, who: &Account, since: &str) -> Vec<(String, i64)> {
            let after: redis::streams::StreamRangeReply = redis::AsyncCommands::xrange(&mut self.s.redis.clone(), crate::presence::EVENTS_KEY, format!("({since}"), "+").await.unwrap();
            let mut heard = Vec::new();
            for e in &after.ids {
                let field = |key: &str| e.get::<String>(key).unwrap_or_default();
                match field("type").as_str() {
                    "notify" => {
                        let to: Value = serde_json::from_str(&field("to")).unwrap();
                        heard.extend(to[&who.name].as_i64().map(|id| (field("kind"), id)));
                    }
                    "notify_removed" if field("name") == who.name => heard.push(("removed".to_owned(), field("id").parse().unwrap())),
                    _ => {}
                }
            }
            heard
        }

        async fn follows_told(&self, since: &str) -> Vec<&'static str> {
            self.named_in("follows_changed", since).await
        }

        async fn named_in(&self, fact: &str, since: &str) -> Vec<&'static str> {
            let after: redis::streams::StreamRangeReply = redis::AsyncCommands::xrange(&mut self.s.redis.clone(), crate::presence::EVENTS_KEY, format!("({since}"), "+").await.unwrap();
            let named = after.ids.iter().filter(|e| e.get::<String>("type").as_deref() == Some(fact)).filter_map(|e| e.get::<String>("name"));
            named.filter_map(|name| [(&self.asker, "asker"), (&self.target, "target")].into_iter().find(|(who, _)| who.name == name).map(|(_, who)| who)).collect()
        }

        async fn notes_of(&self, who: &Account) -> Vec<(String, i64)> {
            sqlx::query_as("SELECT kind, id FROM notifications WHERE user_id = $1 ORDER BY id").bind(who.id).fetch_all(&self.s.db).await.unwrap()
        }

        async fn told(&self) -> Vec<(String, String)> {
            crate::notify::requests_shown(&self.s.db, self.target.id).await
        }

        async fn stored_notes(&self) -> i64 {
            sqlx::query_scalar("SELECT count(*) FROM notifications WHERE user_id = $1").bind(self.target.id).fetch_one(&self.s.db).await.unwrap()
        }

        async fn accept(&self, id: Uuid) -> Value {
            body_of(anon_accept(State(self.s.clone()), HeaderMap::new(), Path(id), Me(Some(self.target.clone()))).await.unwrap()).await
        }

        async fn decline(&self, id: Uuid) {
            self.decline_with(&HeaderMap::new(), id).await
        }

        async fn decline_with(&self, headers: &HeaderMap, id: Uuid) {
            assert_eq!(anon_decline(State(self.s.clone()), headers.clone(), Path(id), Me(Some(self.target.clone()))).await.unwrap().status(), StatusCode::NO_CONTENT);
        }

        async fn cancel(&self, id: Uuid) {
            assert_eq!(anon_cancel(State(self.s.clone()), HeaderMap::new(), Path(id), Me(Some(self.asker.clone()))).await.unwrap().status(), StatusCode::NO_CONTENT);
        }

        async fn follow(&self, from: &Account, to: &Account) {
            if let Some((id, name)) = crate::follows::follow_as(&self.s.db, from.id, &from.name, to.name.clone()).await.unwrap() {
                crate::notify::followed(&self.s, id, &name, from).await;
            }
        }

        async fn gone(self) {
            let db = &self.s.db;
            let both = vec![self.asker.id, self.target.id];
            drop_anon_thread_posts(db, self.tid).await;
            for sql in ["DELETE FROM follows WHERE follower_id = ANY($1)", "DELETE FROM notifications WHERE user_id = ANY($1)", "DELETE FROM users WHERE id = ANY($1)"] {
                sqlx::query(sql).bind(&both).execute(db).await.unwrap();
            }
        }
    }

    async fn drop_anon_thread_posts(db: &sqlx::PgPool, tid: Uuid) {
        sqlx::query("DELETE FROM board_posts WHERE thread_id = $1").bind(tid).execute(db).await.unwrap();
        drop_anon_thread(db, tid).await;
    }

    #[tokio::test]
    #[ignore]
    async fn db_a_second_friend_ask_joins_the_first_and_the_asker_sees_two() {
        let room = AskRoom::new("mrg").await;
        let [one, two, three] = room.posts[..] else { unreachable!() };
        let first = room.ask(one).await;
        let second = room.ask(two).await;
        assert_ne!(first, second);
        assert_eq!(room.ask(two).await, second, "the same post again answers the same");
        assert_eq!(room.rows().await, 1);
        assert_eq!(room.waiting().await, vec![(first.to_string(), one)]);
        assert_eq!(room.stored_notes().await, 1);
        assert_eq!(room.told().await, vec![("friend_ask".to_owned(), first.to_string())]);
        let pending = |posts: &[i64]| posts.iter().map(|p| (*p, "pending".to_owned())).collect::<Vec<_>>();
        assert_eq!(room.sent().await, pending(&[one, two]));

        room.cancel(first).await;
        assert_eq!(room.sent().await, pending(&[two]));
        assert_eq!(room.waiting().await, vec![(first.to_string(), two)], "the other ask still stands");
        assert_eq!(room.told().await.len(), 1);
        let third = room.ask(three).await;
        room.cancel(second).await;
        room.cancel(third).await;
        assert_eq!((room.rows().await, room.stored_notes().await), (0, 0));
        assert!(room.waiting().await.is_empty() && room.sent().await.is_empty());
        room.gone().await;
    }

    #[tokio::test]
    #[ignore]
    async fn db_an_accept_is_told_to_both_with_or_without_a_notice() {
        for (tag, before, noticed) in [
            ("fon", "SELECT $1, $2", true),
            ("fof", "UPDATE users SET notify = '{\"follow\": false}' WHERE id IN ($1, $2)", false),
            ("fol", "INSERT INTO notifications (user_id, kind, actor_id) VALUES ($1, 'follow', $2), ($2, 'follow', $1)", false),
            ("fob", "UPDATE users SET password_hash = NULL WHERE id IN ($1, $2)", false),
        ] {
            let room = AskRoom::new(tag).await;
            let id = room.ask(room.posts[0]).await;
            sqlx::query(before).bind(room.asker.id).bind(room.target.id).execute(&room.s.db).await.unwrap();
            let since = room.last_event().await;
            room.accept(id).await;
            assert!(crate::follows::friends(&room.s.db, room.asker.id, room.target.id).await.unwrap(), "{tag}");
            let follows = |heard: Vec<(String, i64)>| heard.iter().filter(|(kind, _)| kind == "follow").count();
            let notices = (follows(room.heard(&room.asker, &since).await), follows(room.heard(&room.target, &since).await));
            assert_eq!(notices, if noticed { (1, 1) } else { (0, 0) }, "{tag}");
            assert_eq!(room.follows_told(&since).await, ["asker", "target"], "{tag}");
            room.gone().await;
        }
    }

    #[tokio::test]
    #[ignore]
    async fn db_an_accept_is_told_to_both_when_one_already_follows() {
        let mut told = Vec::new();
        for (tag, target_first) in [("fot", true), ("foa", false)] {
            let room = AskRoom::new(tag).await;
            let id = room.ask(room.posts[0]).await;
            let (before, after) = if target_first { (&room.target, &room.asker) } else { (&room.asker, &room.target) };
            room.follow(before, after).await;
            let since = room.last_event().await;
            room.accept(id).await;
            assert!(crate::follows::friends(&room.s.db, room.asker.id, room.target.id).await.unwrap(), "{tag}");
            let follows = |heard: Vec<(String, i64)>| heard.iter().filter(|(kind, _)| kind == "follow").count();
            let notices = (follows(room.heard(before, &since).await), follows(room.heard(after, &since).await));
            told.push((tag, notices, room.follows_told(&since).await));
            room.gone().await;
        }
        assert_eq!(told, ["fot", "foa"].map(|tag| (tag, (1, 0), vec!["asker", "target"])));
    }

    #[tokio::test]
    #[ignore]
    async fn db_a_cancelled_ask_tells_of_no_new_follow() {
        let room = AskRoom::new("fcn").await;
        let id = room.ask(room.posts[0]).await;
        room.follow(&room.asker, &room.target).await;
        let since = room.last_event().await;
        room.cancel(id).await;
        assert_eq!(room.heard(&room.target, &since).await.iter().filter(|(kind, _)| kind == "follow").count(), 1);
        assert!(room.follows_told(&since).await.is_empty());
        room.gone().await;
    }

    #[tokio::test]
    #[ignore]
    async fn db_two_friend_asks_at_the_same_moment_make_one() {
        let room = AskRoom::new("rao").await;
        let (a, b, c) = tokio::join!(room.ask(room.posts[0]), room.ask(room.posts[1]), room.ask(room.posts[2]));
        assert!(a != b && b != c && a != c);
        assert_eq!(room.rows().await, 1);
        assert_eq!((room.waiting().await.len(), room.told().await.len(), room.stored_notes().await), (1, 1, 1));
        assert_eq!(room.sent().await.len(), 3);
        room.gone().await;
    }

    #[tokio::test]
    #[ignore]
    async fn db_a_guest_poster_gets_one_friend_ask_a_person() {
        let room = AskRoom::new("gst").await;
        let (cookie, one, two) = room.guest().await;
        let first = room.ask(one).await;
        room.ask(two).await;
        assert_eq!(room.rows().await, 1);
        let seen = incoming(&room.s, cookie.clone(), None).await;
        assert_eq!(seen.iter().map(|r| r["id"].clone()).collect::<Vec<_>>(), vec![json!(first.to_string())]);
        room.ask(room.posts[0]).await;
        assert_eq!(room.rows().await, 2, "nobody knows yet that the guest is the same person");
        assert_eq!(incoming(&room.s, cookie, Some(&room.target)).await.len(), 1, "signed in, both are one");
        room.gone().await;
    }

    #[tokio::test]
    #[ignore]
    async fn db_answering_a_merged_friend_ask_settles_all_of_it() {
        let room = AskRoom::new("stl").await;
        let [one, two, three] = room.posts[..] else { unreachable!() };
        let first = room.ask(one).await;
        let second = room.ask(two).await;
        room.decline(first).await;
        assert!(room.waiting().await.is_empty() && room.told().await.is_empty());
        assert_eq!(room.sent().await, vec![(one, "declined".to_owned()), (two, "pending".to_owned())], "the asker is not told both posts are one person");
        room.cancel(second).await;
        assert_eq!(room.sent().await, vec![(one, "declined".to_owned())]);

        let again = room.ask(one).await;
        assert_eq!(room.waiting().await, vec![(again.to_string(), one)], "asked again after a decline");
        assert_eq!(room.told().await.len(), 1);
        room.ask(two).await;
        room.ask(three).await;
        assert_eq!(room.accept(again).await["name"], json!(room.asker.name));
        assert!(crate::follows::friends(&room.s.db, room.asker.id, room.target.id).await.unwrap());
        assert_eq!(room.rows().await, 0);
        assert!(room.waiting().await.is_empty());
        assert!(room.told().await.iter().all(|(kind, _)| kind == "follow"));
        assert!(room.sent().await.iter().all(|(_, status)| status != "pending"));
        room.gone().await;
    }

    async fn decline_guest_and_account_asks(tag: &str, claimed: bool) {
        for guest_declined in [true, false] {
            let room = AskRoom::new(tag).await;
            let (cookie, one, two) = room.guest().await;
            let account = room.posts[0];
            let guest_ask = room.ask(one).await;
            let second = room.ask(two).await;
            let account_ask = room.ask(account).await;
            assert_eq!(room.rows().await, 2);
            let headers = if claimed {
                sqlx::query("UPDATE board_anon_requests SET to_user = $2 WHERE id = $1").bind(guest_ask).bind(room.target.id).execute(&room.s.db).await.unwrap();
                crate::notify::friend_asked(&room.s, room.target.id, guest_ask, room.asker.id).await;
                HeaderMap::new()
            } else {
                cookie
            };
            let (declined, shown, folded) = if guest_declined { (guest_ask, one, account_ask) } else { (account_ask, account, second) };
            room.decline_with(&headers, declined).await;

            let expected = |posts: &[i64]| {
                let mut list: Vec<(i64, String)> = posts.iter().map(|p| (*p, if *p == shown { "declined" } else { "pending" }.to_owned())).collect();
                list.sort();
                list
            };
            let all = expected(&[one, two, account]);
            assert_eq!(room.sent().await, all, "the asker is not told the guest and the account are one person");
            assert!(room.waiting_with(&headers).await.is_empty() && room.waiting().await.is_empty());
            assert!(room.told().await.is_empty());
            assert_eq!((room.rows().await, room.stored_notes().await), (0, 0));

            room.cancel(folded).await;
            let left = expected(&if guest_declined { [one, two] } else { [one, account] });
            assert_eq!(room.sent().await, left, "a folded post keeps the id the asker has");
            room.gone().await;
        }
    }

    #[tokio::test]
    #[ignore]
    async fn db_declining_with_the_guest_cookie_never_links_the_guest_to_the_account() {
        decline_guest_and_account_asks("lnk", false).await;
    }

    #[tokio::test]
    #[ignore]
    async fn db_declining_a_claimed_guest_ask_never_links_the_guest_to_the_account() {
        decline_guest_and_account_asks("clm", true).await;
    }

    static SWEEPING: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

    async fn ask_again_after_a_decline(tag: &str, guest_declined: bool) {
        let room = AskRoom::new(tag).await;
        let (cookie, guest_post, _) = room.guest().await;
        let (_, other_post, _) = room.guest().await;
        let account_post = room.posts[0];
        let guest_ask = room.ask(guest_post).await;
        let account_ask = room.ask(account_post).await;
        let other = room.ask(other_post).await;
        let (declined, declined_post, folded, folded_post) = if guest_declined { (guest_ask, guest_post, account_ask, account_post) } else { (account_ask, account_post, guest_ask, guest_post) };
        let before = room.listed_by(&room.asker).await;
        room.decline_with(&cookie, declined).await;

        for (post, id) in [(other_post, other), (folded_post, folded)] {
            assert_eq!(room.ask(post).await, id, "a request that still waits keeps its id");
        }
        let mut after = room.listed_by(&room.asker).await;
        for row in &mut after {
            if row["postId"] == declined_post {
                assert_eq!(row["status"], "declined");
                row["status"] = json!("pending");
            }
        }
        assert_eq!(after, before, "only the answered row changes");
        assert!(room.waiting_with(&cookie).await.is_empty() && room.told().await.is_empty());
        for act in ["accept", "decline"] {
            assert_eq!(room.refused(act, folded).await, room.refused(act, other).await, "{act}");
        }

        let anew = room.ask(declined_post).await;
        assert_ne!(anew, declined);
        let mut shown: Vec<(i64, String)> = [(guest_post, "pending"), (account_post, "pending"), (other_post, "pending"), (declined_post, "declined")].map(|(post, status)| (post, status.to_owned())).to_vec();
        shown.sort();
        let mut sent = room.sent().await;
        sent.sort();
        assert_eq!(sent, shown, "the answered row stays");
        room.cancel(anew).await;

        for id in [folded, other] {
            room.cancel(id).await;
            assert_eq!(room.refused("cancel", id).await.0, StatusCode::NOT_FOUND);
        }
        let again = room.ask(folded_post).await;
        assert!(again != folded && room.ask(other_post).await != other, "a cancelled request starts over");
        assert_eq!(room.waiting_with(&cookie).await, vec![(again.to_string(), folded_post)]);
        room.gone().await;
    }

    #[tokio::test]
    #[ignore]
    async fn db_asking_again_after_a_decline_gives_back_the_same_request() {
        ask_again_after_a_decline("agn", false).await;
        ask_again_after_a_decline("agm", true).await;
    }

    #[tokio::test]
    #[ignore]
    async fn db_requests_waiting_after_a_decline_end_after_seven_days() {
        let _alone = SWEEPING.lock().await;
        let room = AskRoom::new("end").await;
        let (cookie, guest_post, _) = room.guest().await;
        let (_, other_post, _) = room.guest().await;
        let folded = room.ask(guest_post).await;
        let declined = room.ask(room.posts[0]).await;
        let other = room.ask(other_post).await;
        room.decline_with(&cookie, declined).await;
        for id in [folded, other, declined] {
            room.age(id, 8).await;
        }
        assert_eq!(room.sent().await, vec![(room.posts[0], "declined".to_owned())]);
        for act in ["accept", "decline", "cancel"] {
            assert_eq!(room.refused(act, folded).await, room.refused(act, other).await, "{act} before the sweep");
        }
        assert_eq!(room.refused("cancel", declined).await.0, StatusCode::NOT_FOUND, "an answered request did not expire");
        while sweep_asks_once(&room.s).await.unwrap() > 0 {}
        for act in ["accept", "decline", "cancel"] {
            assert_eq!(room.refused(act, folded).await, room.refused(act, other).await, "{act} after the sweep");
        }
        assert_eq!(room.sent().await, vec![(room.posts[0], "declined".to_owned())]);
        assert_ne!(room.ask(guest_post).await, folded, "an expired request starts over");
        room.gone().await;
    }

    #[tokio::test]
    #[ignore]
    async fn db_declining_leaves_an_expired_post_out_of_the_list() {
        let room = AskRoom::new("frt").await;
        let [one, two, _] = room.posts[..] else { unreachable!() };
        let first = room.ask(one).await;
        room.ask(two).await;
        sqlx::query("UPDATE board_anon_request_posts SET created_at = now() - interval '8 days' WHERE id = $1").bind(first).execute(&room.s.db).await.unwrap();
        assert_eq!(room.sent().await, vec![(two, "pending".to_owned())]);
        room.decline(first).await;
        assert_eq!(room.sent().await, vec![(two, "declined".to_owned())]);
        room.gone().await;
    }

    #[tokio::test]
    #[ignore]
    async fn db_a_cancelled_follow_keeps_its_row_while_an_ask_on_a_post_waits() {
        let room = AskRoom::new("cfw").await;
        room.follow(&room.asker, &room.target).await;
        let id = room.ask(room.posts[0]).await;
        let [(_, row)] = room.notes_of(&room.target).await[..] else { panic!("one row for both") };
        let follow = vec![("follow".to_owned(), String::new())];
        assert_eq!(room.told().await, follow);

        let since = room.last_event().await;
        room.unfriend().await;
        crate::notify::unfollowed(&room.s, room.asker.id, room.target.id).await;
        assert_eq!((room.told().await, room.heard(&room.target, &since).await), (follow, vec![]), "the ask on the post has no other row");
        room.cancel(id).await;
        assert_eq!((room.told().await, room.heard(&room.target, &since).await), (vec![], vec![("removed".to_owned(), row)]), "it goes with the last request");
        room.gone().await;
    }

    #[tokio::test]
    #[ignore]
    async fn db_a_follow_that_is_over_goes_with_the_last_ask_though_they_were_added() {
        for (tag, declined) in [("ovc", false), ("ovd", true)] {
            let room = AskRoom::new(tag).await;
            room.follow(&room.asker, &room.target).await;
            let id = room.ask(room.posts[0]).await;
            let [(_, row)] = room.notes_of(&room.target).await[..] else { panic!("one row for both") };
            room.unfriend().await;
            crate::notify::unfollowed(&room.s, room.asker.id, room.target.id).await;
            room.follow(&room.target, &room.asker).await;
            assert_eq!(room.told().await, vec![("follow".to_owned(), String::new())], "{tag}: the ask on the post has no other row");
            let since = room.last_event().await;
            if declined { room.decline(id).await } else { room.cancel(id).await }
            assert_eq!((room.told().await, room.heard(&room.target, &since).await), (vec![], vec![("removed".to_owned(), row)]), "{tag}: open pages drop it too");
            room.gone().await;
        }
    }

    #[tokio::test]
    #[ignore]
    async fn db_a_crossed_friend_ask_stays_away_after_unfriending() {
        let room = AskRoom::new("crs").await;
        let (s, db) = (&room.s, &room.s.db);
        let hash = poster_from(&HeaderMap::new(), Some(&room.asker), false).unwrap().unwrap().hash;
        let (theirs, later) = (room.post(&hash, Some(room.asker.id)).await, room.post(&hash, Some(room.asker.id)).await);
        let shown = || async {
            let list = incoming(s, HeaderMap::new(), Some(&room.asker)).await.iter().filter(|r| r["status"] == "pending").count();
            let bell = crate::notify::requests_shown(db, room.asker.id).await.iter().filter(|(kind, _)| kind == "friend_ask").count();
            (list, bell)
        };
        let unfollow = |from: Uuid, to: Uuid| async move {
            sqlx::query("DELETE FROM follows WHERE follower_id = $1 AND followed_id = $2").bind(from).bind(to).execute(db).await.unwrap();
        };

        let id = room.ask(room.posts[0]).await;
        let crossed = room.ask_as(&room.target, theirs).await;
        assert_eq!(shown().await, (1, 1));
        room.accept(id).await;
        assert_eq!(shown().await, (0, 0));
        unfollow(room.asker.id, room.target.id).await;
        assert_eq!(shown().await, (0, 0), "one of them unfriended");
        unfollow(room.target.id, room.asker.id).await;
        assert_eq!(shown().await, (0, 0), "both unfriended");
        let own: Vec<(Value, Value)> = room.listed_by(&room.target).await.iter().map(|r| (r["id"].clone(), r["status"].clone())).collect();
        assert_eq!(own, vec![(json!(crossed.to_string()), json!("pending"))], "their own list does not change");

        room.ask_as(&room.target, later).await;
        assert_eq!(shown().await.0, 1, "a new request after that is shown");
        room.gone().await;
    }

    #[tokio::test]
    #[ignore]
    async fn db_crossed_friend_asks_accepted_at_once_both_finish() {
        for round in 0..5 {
            let room = AskRoom::new(&format!("cr{round}")).await;
            let hash = poster_from(&HeaderMap::new(), Some(&room.asker), false).unwrap().unwrap().hash;
            let theirs = room.post(&hash, Some(room.asker.id)).await;
            let one = room.ask(room.posts[0]).await;
            let two = room.ask_as(&room.target, theirs).await;
            let accept = |id: Uuid, me: &Account| anon_accept(State(room.s.clone()), HeaderMap::new(), Path(id), Me(Some(me.clone())));
            let (a, b) = tokio::time::timeout(Duration::from_secs(60), async { tokio::join!(accept(one, &room.target), accept(two, &room.asker)) }).await.expect("both finish");
            assert_eq!((a.unwrap().status(), b.unwrap().status()), (StatusCode::OK, StatusCode::OK));
            assert!(crate::follows::friends(&room.s.db, room.asker.id, room.target.id).await.unwrap());
            room.gone().await;
        }
    }

    #[tokio::test]
    #[ignore]
    async fn db_a_refused_accept_leaves_the_friend_ask_waiting() {
        for asker_full in [true, false] {
            let room = AskRoom::new(if asker_full { "fla5" } else { "flt5" }).await;
            let db = &room.s.db;
            let full = if asker_full { &room.asker } else { &room.target };
            let crowd = format!("{}-c", full.name);
            sqlx::query(
                "WITH made AS (INSERT INTO users (name) SELECT $2 || i FROM generate_series(1, $3) i RETURNING id)
                 INSERT INTO follows (follower_id, followed_id) SELECT $1, id FROM made",
            )
            .bind(full.id)
            .bind(&crowd)
            .bind(crate::follows::FOLLOWS_PER_LOGIN as i32)
            .execute(db)
            .await
            .unwrap();
            let id = room.ask(room.posts[0]).await;
            for _ in 0..2 {
                let refused = anon_accept(State(room.s.clone()), HeaderMap::new(), Path(id), Me(Some(room.target.clone()))).await.unwrap_err();
                assert_eq!(refused.status(), StatusCode::FORBIDDEN);
            }
            assert_eq!(room.waiting().await, vec![(id.to_string(), room.posts[0])]);
            assert_eq!(room.told().await, vec![("friend_ask".to_owned(), id.to_string())]);
            let edges: i64 = sqlx::query_scalar("SELECT count(*) FROM follows WHERE follower_id = ANY($1) AND followed_id = ANY($1)").bind([room.asker.id, room.target.id]).fetch_one(db).await.unwrap();
            assert_eq!(edges, 0, "nobody follows anybody yet");

            sqlx::query("DELETE FROM users WHERE name = $1 || '1'").bind(&crowd).execute(db).await.unwrap();
            room.accept(id).await;
            assert!(crate::follows::friends(db, room.asker.id, room.target.id).await.unwrap());
            sqlx::query("DELETE FROM users WHERE name LIKE $1 || '%'").bind(&crowd).execute(db).await.unwrap();
            room.gone().await;
        }
    }

    #[tokio::test]
    #[ignore]
    async fn db_an_accept_of_crossed_friend_asks_tells_the_other_person() {
        let room = AskRoom::new("tel").await;
        let hash = poster_from(&HeaderMap::new(), Some(&room.asker), false).unwrap().unwrap().hash;
        let (theirs, later) = (room.post(&hash, Some(room.asker.id)).await, room.post(&hash, Some(room.asker.id)).await);
        let id = room.ask(room.posts[0]).await;
        room.ask_as(&room.target, theirs).await;
        let [(_, asked)] = room.notes_of(&room.asker).await[..] else { panic!("one friend ask") };
        let since = room.last_event().await;
        room.accept(id).await;
        let notes = room.notes_of(&room.asker).await;
        let [(kind, told)] = &notes[..] else { panic!("{notes:?}") };
        assert!(kind == "follow" && *told != asked, "{notes:?}");
        assert_eq!(room.heard(&room.asker, &since).await, vec![("removed".to_owned(), asked), ("follow".to_owned(), *told)]);
        assert_eq!(crate::notify::requests_shown(&room.s.db, room.asker.id).await, vec![("follow".to_owned(), String::new())]);

        sqlx::query("DELETE FROM follows WHERE follower_id = ANY($1)").bind([room.asker.id, room.target.id]).execute(&room.s.db).await.unwrap();
        let again = room.ask_as(&room.target, later).await;
        assert_eq!(crate::notify::requests_shown(&room.s.db, room.asker.id).await[0], ("friend_ask".to_owned(), again.to_string()), "a new request after unfriending rings again");
        room.gone().await;
    }

    impl AskRoom {
        async fn posts_by_asker(&self) -> [i64; 3] {
            let hash = poster_from(&HeaderMap::new(), Some(&self.asker), false).unwrap().unwrap().hash;
            [self.post(&hash, Some(self.asker.id)).await, self.post(&hash, Some(self.asker.id)).await, self.post(&hash, Some(self.asker.id)).await]
        }

        async fn accept_first(&self) {
            let id = self.ask(self.posts[0]).await;
            self.accept(id).await;
        }

        async fn unfriend(&self) {
            sqlx::query("DELETE FROM follows WHERE follower_id = ANY($1) AND followed_id = ANY($1)").bind([self.asker.id, self.target.id]).execute(&self.s.db).await.unwrap();
        }

        async fn age_post(&self, id: Uuid, days: i32) {
            let aged = sqlx::query("UPDATE board_anon_request_posts SET created_at = now() - make_interval(days => $2) WHERE id = $1").bind(id).bind(days).execute(&self.s.db).await.unwrap();
            assert_eq!(aged.rows_affected(), 1);
        }

        async fn reached(&self) -> (Vec<String>, Vec<String>) {
            let list = incoming(&self.s, HeaderMap::new(), Some(&self.asker)).await.iter().filter(|r| r["status"] == "pending").map(|r| r["id"].as_str().unwrap().to_owned()).collect();
            let bell = crate::notify::requests_shown(&self.s.db, self.asker.id).await.into_iter().filter(|(kind, _)| kind == "friend_ask").map(|(_, id)| id).collect();
            (list, bell)
        }
    }

    fn both(id: Uuid) -> (Vec<String>, Vec<String>) {
        (vec![id.to_string()], vec![id.to_string()])
    }

    fn neither() -> (Vec<String>, Vec<String>) {
        (vec![], vec![])
    }

    #[tokio::test]
    #[ignore]
    async fn db_asking_the_same_post_again_after_unfriending_reaches_them() {
        let _alone = SWEEPING.lock().await;
        let room = AskRoom::new("aga").await;
        let [theirs, ..] = room.posts_by_asker().await;
        let first = room.ask_as(&room.target, theirs).await;
        room.accept_first().await;
        let since = room.last_event().await;
        let before = room.listed_by(&room.target).await;
        assert_eq!(room.ask_as(&room.target, theirs).await, first);
        assert_eq!(room.reached().await, neither(), "still friends");
        room.unfriend().await;
        assert_eq!(room.reached().await, neither());
        assert!(room.heard(&room.asker, &since).await.is_empty());

        for _ in 0..3 {
            assert_eq!(room.ask_as(&room.target, theirs).await, first);
            assert_eq!(room.reached().await, both(first));
            let heard = room.heard(&room.asker, &since).await;
            assert!(heard.len() == 1 && heard[0].0 == "friend_ask", "rings once: {heard:?}");
            assert_eq!(room.listed_by(&room.target).await, before, "their own list does not change");
        }
        let got = incoming(&room.s, HeaderMap::new(), Some(&room.asker)).await;
        assert!(got.iter().any(|r| r["id"] == json!(first.to_string()) && r["expiresAt"] == before[0]["expiresAt"]), "both see the same end");

        room.age_post(first, 8).await;
        assert!(room.listed_by(&room.target).await.is_empty());
        assert_eq!(room.reached().await, neither(), "it ends seven days after it was sent");
        for act in ["accept", "decline"] {
            assert_eq!(room.refused(act, first).await.0, StatusCode::GONE, "{act}");
        }
        let late = anon_cancel(State(room.s.clone()), HeaderMap::new(), Path(first), Me(Some(room.target.clone()))).await.unwrap_err();
        assert_eq!(late.status(), StatusCode::GONE);
        while sweep_asks_once(&room.s).await.unwrap() > 0 {}
        assert!(room.listed_by(&room.target).await.is_empty() && room.reached().await == neither());
        assert_eq!(room.heard(&room.asker, &since).await.last().unwrap().0, "removed");
        let anew = room.ask_as(&room.target, theirs).await;
        assert_ne!(anew, first, "an expired request starts over");
        assert_eq!(room.reached().await, both(anew));
        room.gone().await;
    }

    #[tokio::test]
    #[ignore]
    async fn db_a_request_that_reached_them_again_can_be_answered_and_cancelled() {
        for end in ["accept", "decline", "cancel"] {
            let room = AskRoom::new(&format!("ag{}", &end[..2])).await;
            let [one, two, three] = room.posts_by_asker().await;
            let first = room.ask_as(&room.target, one).await;
            let second = room.ask_as(&room.target, two).await;
            for (id, days) in [(first, 3), (second, 2)] {
                room.age_post(id, days).await;
            }
            sqlx::query("UPDATE board_anon_requests SET created_at = now() - interval '2 days' WHERE id = $1").bind(first).execute(&room.s.db).await.unwrap();
            room.accept_first().await;
            room.unfriend().await;
            let before = room.listed_by(&room.target).await;
            assert_eq!(room.ask_as(&room.target, one).await, first);
            assert_eq!(room.ask_as(&room.target, two).await, second);
            assert_eq!(room.listed_by(&room.target).await, before);
            assert_eq!(room.reached().await, both(first));
            let since = room.last_event().await;
            match end {
                "accept" => {
                    anon_accept(State(room.s.clone()), HeaderMap::new(), Path(first), Me(Some(room.asker.clone()))).await.unwrap();
                    assert!(crate::follows::friends(&room.s.db, room.asker.id, room.target.id).await.unwrap());
                }
                "decline" => {
                    anon_decline(State(room.s.clone()), HeaderMap::new(), Path(first), Me(Some(room.asker.clone()))).await.unwrap();
                    let since = room.last_event().await;
                    assert_eq!(room.ask_as(&room.target, two).await, second);
                    assert!(room.heard(&room.asker, &since).await.is_empty(), "a declined request stays declined");
                }
                _ => {
                    let cancel = |id: Uuid| anon_cancel(State(room.s.clone()), HeaderMap::new(), Path(id), Me(Some(room.target.clone())));
                    let third = room.ask_as(&room.target, three).await;
                    cancel(third).await.unwrap();
                    cancel(second).await.unwrap();
                    assert_eq!(room.reached().await, both(first), "the post asked again still stands");
                    assert!(room.heard(&room.asker, &since).await.is_empty());
                    cancel(first).await.unwrap();
                    assert_eq!(room.heard(&room.asker, &since).await.iter().map(|(kind, _)| kind.as_str()).collect::<Vec<_>>(), ["removed"]);
                }
            }
            assert_eq!(room.reached().await, neither());
            room.gone().await;
        }
    }

    #[tokio::test]
    #[ignore]
    async fn db_asking_an_old_post_again_adds_nothing_to_an_open_request() {
        let room = AskRoom::new("ago").await;
        let [one, two, _] = room.posts_by_asker().await;
        let first = room.ask_as(&room.target, one).await;
        room.accept_first().await;
        room.unfriend().await;
        let open = room.ask_as(&room.target, two).await;
        assert_eq!(room.reached().await, both(open));
        let since = room.last_event().await;
        assert_eq!(room.ask_as(&room.target, one).await, first);
        assert_eq!(room.reached().await, both(open));
        assert!(room.heard(&room.asker, &since).await.is_empty());
        room.gone().await;
    }

    #[tokio::test]
    #[ignore]
    async fn db_asking_a_post_again_after_its_seven_days_always_works() {
        for (tag, unfriended, open_first) in [("agh", true, false), ("agj", true, true), ("agu", false, false)] {
            let room = AskRoom::new(tag).await;
            let [one, two, three] = room.posts_by_asker().await;
            let first = room.ask_as(&room.target, one).await;
            let second = room.ask_as(&room.target, two).await;
            if unfriended {
                room.accept_first().await;
                room.unfriend().await;
            }
            room.age_post(first, 8).await;
            let open = if open_first { Some(room.ask_as(&room.target, three).await) } else { None };
            let again = room.ask_as(&room.target, one).await;
            assert!(again != first && again != second);
            assert_eq!(room.reached().await, both(open.unwrap_or(if unfriended { again } else { first })), "{tag}");
            let mut sent: Vec<i64> = room.listed_by(&room.target).await.iter().map(|r| r["postId"].as_i64().unwrap()).collect();
            sent.sort();
            assert_eq!(sent, if open_first { vec![one, two, three] } else { vec![one, two] });
            for id in open.into_iter().chain([second, again]) {
                let done = anon_cancel(State(room.s.clone()), HeaderMap::new(), Path(id), Me(Some(room.target.clone()))).await.unwrap();
                assert_eq!(done.status(), StatusCode::NO_CONTENT, "{tag}");
            }
            assert!(room.listed_by(&room.target).await.is_empty() && room.reached().await == neither());
            room.gone().await;
        }
    }

    #[tokio::test]
    #[ignore]
    async fn db_following_back_keeps_the_bell_and_its_number_the_same() {
        following_back([("bka", false, false), ("bkc", false, true)]).await;
    }

    #[tokio::test]
    #[ignore]
    async fn db_an_asker_who_follows_last_keeps_the_bell_and_its_number_the_same() {
        following_back([("bkb", true, false), ("bkd", true, true)]).await;
    }

    async fn following_back(cases: [(&str, bool, bool); 2]) {
        for (tag, asker_last, crossed) in cases {
            let room = AskRoom::new(tag).await;
            let since = room.last_event().await;
            room.ask(room.posts[0]).await;
            if crossed {
                room.ask_as(&room.target, room.posts_by_asker().await[0]).await;
            }
            let (one, other) = if asker_last { (&room.target, &room.asker) } else { (&room.asker, &room.target) };
            let mut apart = Vec::new();
            for step in 0..3 {
                match step {
                    1 => room.follow(one, other).await,
                    2 => room.follow(other, one).await,
                    _ => {}
                }
                for who in [&room.asker, &room.target] {
                    let mut live = std::collections::BTreeSet::new();
                    for (kind, id) in room.heard(who, &since).await {
                        if kind == "removed" { live.remove(&id) } else { live.insert(id) };
                    }
                    let listed: std::collections::BTreeSet<i64> = crate::notify::ids_shown(&room.s.db, who.id).await.into_iter().collect();
                    if live != listed {
                        apart.push((step, who.name.clone(), live, listed));
                    }
                }
            }
            assert!(apart.is_empty(), "{tag}: {apart:?}");
            assert_eq!(room.rows().await, 1, "the request itself stays");
            room.gone().await;
        }
    }

    #[tokio::test]
    #[ignore]
    async fn db_a_friend_ask_that_ends_tells_the_person_it_was_sent_to() {
        let _alone = SWEEPING.lock().await;
        for dismissed in [true, false] {
            for end in ["decline", "cancel", "accept", "expire", "follow back"] {
                let room = AskRoom::new("end").await;
                let id = room.ask(room.posts[0]).await;
                if end == "follow back" {
                    room.follow(&room.asker, &room.target).await;
                }
                if dismissed {
                    sqlx::query("DELETE FROM notifications WHERE user_id = $1").bind(room.target.id).execute(&room.s.db).await.unwrap();
                }
                let since = room.last_event().await;
                match end {
                    "decline" => room.decline(id).await,
                    "cancel" => room.cancel(id).await,
                    "accept" => drop(room.accept(id).await),
                    "expire" => {
                        room.age(id, 8).await;
                        while sweep_asks_once(&room.s).await.unwrap() > 0 {}
                    }
                    _ => room.follow(&room.target, &room.asker).await,
                }
                assert!(room.waiting().await.is_empty(), "{end}");
                let mut told = room.named_in("asks_changed", &since).await;
                told.dedup();
                assert_eq!(told, ["target"], "{end}, dismissed {dismissed}");
                if matches!(end, "decline" | "expire") {
                    assert!(room.heard(&room.asker, &since).await.is_empty() && room.follows_told(&since).await.is_empty(), "{end}: the asker hears nothing");
                }
                room.gone().await;
            }
        }
    }

    #[tokio::test]
    #[ignore]
    async fn db_a_friend_ask_that_stays_open_tells_nobody_that_it_ended() {
        let room = AskRoom::new("sty").await;
        room.ask(room.posts[0]).await;
        let second = room.ask(room.posts[1]).await;
        room.cancel(second).await;
        assert_eq!(room.waiting().await.len(), 1);
        assert!(room.named_in("asks_changed", "0-0").await.is_empty());
        room.gone().await;
    }

    #[tokio::test]
    #[ignore]
    async fn db_a_friend_ask_without_a_row_of_its_own_still_reaches_an_open_page() {
        for (tag, follows, told, rows) in [("nrf", true, vec!["target"], vec![]), ("nrp", false, vec![], vec!["friend_ask"])] {
            let room = AskRoom::new(tag).await;
            if follows {
                room.follow(&room.asker, &room.target).await;
            }
            let since = room.last_event().await;
            let id = room.ask(room.posts[0]).await;
            assert_eq!(room.waiting().await, vec![(id.to_string(), room.posts[0])], "{tag}");
            assert_eq!(room.named_in("asks_changed", &since).await, told, "{tag}");
            assert_eq!(room.heard(&room.target, &since).await.iter().map(|(kind, _)| kind.as_str()).collect::<Vec<_>>(), rows, "{tag}");
            assert!(room.heard(&room.asker, &since).await.is_empty() && room.follows_told(&since).await.is_empty(), "{tag}: the asker hears nothing");
            assert_eq!(room.stored_notes().await, 1, "{tag}");

            let since = room.last_event().await;
            assert_eq!(room.ask(room.posts[0]).await, id);
            room.ask(room.posts[1]).await;
            assert!(room.named_in("asks_changed", &since).await.is_empty(), "{tag}: a request that is open already is not told again");
            room.decline(id).await;
            let since = room.last_event().await;
            room.ask(room.posts[1]).await;
            assert!(room.named_in("asks_changed", &since).await.is_empty() && room.heard(&room.target, &since).await.is_empty(), "{tag}: a declined request stays quiet");
            room.gone().await;
        }
    }

    #[tokio::test]
    #[ignore]
    async fn db_the_notifications_say_whether_a_friend_ask_waits() {
        let _alone = SWEEPING.lock().await;
        let room = AskRoom::new("wts").await;
        let (cookie, guest_post, _) = room.guest().await;
        let none = HeaderMap::new();
        let waits = |headers: &HeaderMap, who: &Account| {
            let (s, headers, who) = (room.s.clone(), headers.clone(), who.clone());
            async move { crate::notify::list(State(s), headers, Me(Some(who))).await.unwrap().0["asks_wait"].as_bool().unwrap() }
        };
        assert!(!waits(&none, &room.target).await);
        room.follow(&room.asker, &room.target).await;
        for end in ["decline", "cancel", "expire", "accept"] {
            let id = room.ask(room.posts[0]).await;
            assert!(!room.waiting().await.is_empty() && waits(&none, &room.target).await, "{end}: it waits");
            assert!(!waits(&none, &room.asker).await, "{end}: the asker has none waiting");
            sqlx::query("DELETE FROM notifications WHERE user_id = $1").bind(room.target.id).execute(&room.s.db).await.unwrap();
            assert!(waits(&none, &room.target).await, "{end}: also with an empty bell");
            match end {
                "decline" => room.decline(id).await,
                "cancel" => room.cancel(id).await,
                "expire" => {
                    room.age(id, 8).await;
                    assert!(!waits(&none, &room.target).await, "an old one waits no more");
                    while sweep_asks_once(&room.s).await.unwrap() > 0 {}
                }
                _ => drop(room.accept(id).await),
            }
            assert!(room.waiting().await.is_empty() && !waits(&none, &room.target).await, "{end}: it is over");
        }
        room.ask(guest_post).await;
        assert!(room.waiting().await.is_empty() && !waits(&none, &room.target).await, "a guest's request is not the account's");
        assert!(!room.waiting_with(&cookie).await.is_empty() && waits(&cookie, &room.target).await, "the list shows it in the guest's own browser");
        room.gone().await;
    }

    #[tokio::test]
    #[ignore]
    async fn db_a_declined_friend_ask_to_a_guest_post_tells_the_person_who_declined() {
        let room = AskRoom::new("dcg").await;
        let (cookie, post, _) = room.guest().await;
        let id = room.ask(post).await;
        let since = room.last_event().await;
        room.decline_with(&cookie, id).await;
        assert_eq!(room.named_in("asks_changed", &since).await, ["target"]);
        room.gone().await;
    }

    #[tokio::test]
    #[ignore]
    async fn db_cancelling_a_friend_ask_tells_the_follow_it_hid() {
        let room = AskRoom::new("hid").await;
        let id = room.ask(room.posts[0]).await;
        room.follow(&room.asker, &room.target).await;
        let [(_, asked)] = room.notes_of(&room.target).await[..] else { panic!("one friend ask") };
        let since = room.last_event().await;
        room.cancel(id).await;
        let notes = room.notes_of(&room.target).await;
        let [(kind, told)] = &notes[..] else { panic!("{notes:?}") };
        assert!(kind == "follow" && *told != asked, "{notes:?}");
        assert_eq!(room.heard(&room.target, &since).await, vec![("removed".to_owned(), asked), ("follow".to_owned(), *told)]);
        room.gone().await;
    }

    #[tokio::test]
    #[ignore]
    async fn db_friend_asks_doubled_before_the_merge_show_as_one() {
        for accept in [true, false] {
            let room = AskRoom::new(if accept { "olda" } else { "oldd" }).await;
            let older = room.old_ask(room.posts[0], 5).await;
            let newer = room.old_ask(room.posts[1], 3).await;
            assert_eq!((room.rows().await, room.stored_notes().await), (2, 2));
            assert_eq!(room.waiting().await, vec![(older.to_string(), room.posts[0])]);
            assert_eq!(room.told().await, vec![("friend_ask".to_owned(), older.to_string())]);
            room.ask(room.posts[2]).await;
            assert_eq!(room.rows().await, 2, "no third row");
            assert_eq!(room.waiting().await, vec![(older.to_string(), room.posts[0])]);
            assert_eq!(room.sent().await.len(), 3);
            if accept {
                room.accept(newer).await;
            } else {
                room.decline(older).await;
            }
            assert_eq!(room.rows().await, 0);
            assert!(room.waiting().await.is_empty());
            assert!(room.told().await.iter().all(|(kind, _)| kind == "follow"));
            room.gone().await;
        }
    }

    #[tokio::test]
    #[ignore]
    async fn db_a_follow_and_a_friend_ask_from_one_person_tell_once() {
        let room = AskRoom::new("fla").await;
        room.follow(&room.asker, &room.target).await;
        let id = room.ask(room.posts[0]).await;
        assert_eq!(room.stored_notes().await, 1);
        assert_eq!(room.told().await, vec![("follow".to_owned(), String::new())]);
        assert_eq!(room.waiting().await.len(), 1);
        room.decline(id).await;
        assert_eq!(room.stored_notes().await, 0);
        room.gone().await;

        let room = AskRoom::new("flb").await;
        let id = room.ask(room.posts[0]).await;
        room.follow(&room.asker, &room.target).await;
        assert_eq!(room.stored_notes().await, 1);
        assert_eq!(room.told().await, vec![("friend_ask".to_owned(), id.to_string())]);
        room.cancel(id).await;
        assert_eq!(room.told().await, vec![("follow".to_owned(), String::new())], "the follow still waits");
        room.ask(room.posts[1]).await;
        assert_eq!(room.stored_notes().await, 1);
        room.follow(&room.target, &room.asker).await;
        assert!(room.waiting().await.is_empty(), "following back answers it");
        assert_eq!(room.told().await.len(), 1);
        room.gone().await;
    }

    #[tokio::test]
    #[ignore]
    async fn db_a_friend_ask_expires_seven_days_after_it_was_sent() {
        let _alone = SWEEPING.lock().await;
        board_keys();
        let s = admin_state().await;
        let db = s.db.clone();
        let tid = anon_thread(&db, "exp").await;
        let (asker, target) = two_people(&db, "exp").await;
        sqlx::query("UPDATE users SET password_hash = 'x' WHERE id = $1").bind(target.id).execute(&db).await.unwrap();
        let asker_hash = poster_from(&HeaderMap::new(), Some(&asker), false).unwrap().unwrap().hash;
        let target_hash = poster_from(&HeaderMap::new(), Some(&target), false).unwrap().unwrap().hash;
        let aged = |post: i64, secs: i64| {
            let (db, asker_hash, target_hash) = (db.clone(), asker_hash.clone(), target_hash.clone());
            let (asker, target) = (asker.id, target.id);
            async move {
                sqlx::query_scalar::<_, Uuid>(
                    "INSERT INTO board_anon_requests (thread_id, to_public_id, from_hash, to_hash, from_user, to_user, created_at)
                     VALUES ($1, $2, $3, $4, $5, $6, now() - make_interval(days => 7) + make_interval(secs => $7)) RETURNING id",
                )
                .bind(tid)
                .bind(post)
                .bind(&asker_hash)
                .bind(&target_hash)
                .bind(asker)
                .bind(target)
                .bind(secs as f64)
                .fetch_one(&db)
                .await
                .unwrap()
            }
        };
        let fresh = aged(1, 120).await;
        let stale = aged(2, -120).await;
        let stale_too = aged(3, -60).await;
        crate::notify::friend_asked(&s, target.id, stale, asker.id).await;

        let seen: Vec<String> = incoming(&s, HeaderMap::new(), Some(&target)).await.iter().map(|r| r["id"].as_str().unwrap().to_string()).collect();
        assert_eq!(seen, vec![fresh.to_string()]);
        let listed = body_of(anon_requests(State(s.clone()), HeaderMap::new(), Me(Some(asker.clone()))).await.unwrap()).await;
        let left = listed["requests"][0]["expiresAt"].as_i64().unwrap() - Utc::now().timestamp_millis();
        assert!((0..180_000).contains(&left), "{left}");
        assert_eq!(listed["requests"].as_array().unwrap().len(), 1);

        for refused in [
            anon_accept(State(s.clone()), HeaderMap::new(), Path(stale), Me(Some(target.clone()))).await.unwrap_err(),
            anon_decline(State(s.clone()), HeaderMap::new(), Path(stale), Me(Some(target.clone()))).await.unwrap_err(),
            anon_cancel(State(s.clone()), HeaderMap::new(), Path(stale_too), Me(Some(asker.clone()))).await.unwrap_err(),
        ] {
            let (status, body) = code_of(refused).await;
            assert_eq!(status, StatusCode::GONE);
            assert_eq!(body["error"], "request expired");
        }
        assert!(!crate::follows::friends(&db, asker.id, target.id).await.unwrap());

        assert!(sweep_asks_once(&s).await.unwrap() >= 2);
        let left: Vec<Uuid> = sqlx::query_scalar("SELECT id FROM board_anon_requests WHERE thread_id = $1 ORDER BY to_public_id").bind(tid).fetch_all(&db).await.unwrap();
        assert_eq!(left, vec![fresh]);
        let told: i64 = sqlx::query_scalar("SELECT count(*) FROM notifications WHERE user_id = $1 AND kind = 'friend_ask'").bind(target.id).fetch_one(&db).await.unwrap();
        assert_eq!(told, 0);

        assert_eq!(anon_accept(State(s.clone()), HeaderMap::new(), Path(fresh), Me(Some(target.clone()))).await.unwrap().status(), StatusCode::OK);
        assert!(crate::follows::friends(&db, asker.id, target.id).await.unwrap());

        drop_anon_thread(&db, tid).await;
        sqlx::query("DELETE FROM follows WHERE follower_id = ANY($1)").bind(vec![asker.id, target.id]).execute(&db).await.unwrap();
        sqlx::query("DELETE FROM notifications WHERE user_id = ANY($1)").bind(vec![asker.id, target.id]).execute(&db).await.unwrap();
        sqlx::query("DELETE FROM users WHERE id = ANY($1)").bind(vec![asker.id, target.id]).execute(&db).await.unwrap();
    }

    #[tokio::test]
    #[ignore]
    async fn db_a_stranger_messaging_a_chat_is_refused_not_told_closed() {
        board_keys();
        let s = admin_state().await;
        let db = s.db.clone();
        let tid = anon_thread(&db, "msg").await;
        let (asker, target) = two_people(&db, "msg").await;
        let id = ask_between(&db, tid, &asker, &target).await;
        let opened = body_of(anon_accept(State(s.clone()), HeaderMap::new(), Path(id), Me(Some(target.clone()))).await.unwrap()).await;
        let chat: Uuid = serde_json::from_value(opened["chatId"].clone()).unwrap();
        let say = |who: &Account, chat: Uuid| anon_message(State(s.clone()), HeaderMap::new(), Path(chat), Me(Some(who.clone())), Json(ChatBody { text: "hey".into() }));

        let (status, body) = code_of(say(&asker, fresh_id()).await.unwrap_err()).await;
        assert_eq!(status, StatusCode::FORBIDDEN);
        assert_eq!(body["code"], "not_yours");
        let mut cookie = HeaderMap::new();
        cookie.insert(header::COOKIE, HeaderValue::from_static("board_poster=00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff"));
        let outsider = anon_message(State(s.clone()), cookie, Path(chat), Me(None), Json(ChatBody { text: "hey".into() })).await.unwrap_err();
        let (status, body) = code_of(outsider).await;
        assert_eq!(status, StatusCode::FORBIDDEN);
        assert_eq!(body["code"], "not_yours");

        assert_eq!(say(&asker, chat).await.unwrap().status(), StatusCode::CREATED);
        assert_eq!(anon_close(State(s.clone()), HeaderMap::new(), Path(chat), Me(Some(target.clone()))).await.unwrap().status(), StatusCode::NO_CONTENT);
        let (status, body) = code_of(say(&asker, chat).await.unwrap_err()).await;
        assert_eq!(status, StatusCode::CONFLICT);
        assert_eq!(body["code"], "chat_closed");

        drop_anon_thread(&db, tid).await;
        sqlx::query("DELETE FROM users WHERE id = ANY($1)").bind(vec![asker.id, target.id]).execute(&db).await.unwrap();
    }

    #[tokio::test]
    #[ignore]
    async fn db_blank_or_flipped_chat_messages_are_refused_or_cleaned() {
        board_keys();
        let s = admin_state().await;
        let db = s.db.clone();
        let tid = anon_thread(&db, "btm").await;
        let (asker, target) = two_people(&db, "btm").await;
        let id = ask_between(&db, tid, &asker, &target).await;
        let opened = body_of(anon_accept(State(s.clone()), HeaderMap::new(), Path(id), Me(Some(target.clone()))).await.unwrap()).await;
        let chat: Uuid = serde_json::from_value(opened["chatId"].clone()).unwrap();
        let say = |text: &str| {
            let sent = anon_message(State(s.clone()), HeaderMap::new(), Path(chat), Me(Some(asker.clone())), Json(ChatBody { text: text.into() }));
            let db = db.clone();
            async move {
                match sent.await {
                    Ok(res) => {
                        let made = body_of(res).await;
                        let stored: String = sqlx::query_scalar("SELECT body FROM board_anon_messages WHERE id = $1").bind(made["id"].as_i64().unwrap()).fetch_one(&db).await.unwrap();
                        assert_eq!(made["text"], stored);
                        Ok(stored)
                    }
                    Err(e) => {
                        let (status, body) = code_of(e).await;
                        Err((status, body["code"].clone()))
                    }
                }
            }
        };
        let mut blanks = Vec::new();
        for text in ["\u{200B}", "\u{200D} \u{FEFF}\n", "\u{202E}", "\u{3164}\u{2800}"] {
            blanks.push(say(text).await);
        }
        let flipped = say("normal \u{202E}gnp.exe rest \u{202D}of my line").await;
        let mut kept = Vec::new();
        for text in KEPT_TEXTS {
            kept.push(say(text).await);
        }
        drop_anon_thread(&db, tid).await;
        sqlx::query("DELETE FROM users WHERE id = ANY($1)").bind(vec![asker.id, target.id]).execute(&db).await.unwrap();
        for blank in blanks {
            assert_eq!(blank, Err((StatusCode::BAD_REQUEST, json!("bad_message"))));
        }
        assert_eq!(flipped.unwrap(), "normal gnp.exe rest of my line");
        for (text, got) in KEPT_TEXTS.iter().zip(kept) {
            assert_eq!(got.unwrap(), text.trim());
        }
    }

    #[tokio::test]
    #[ignore]
    async fn db_a_taken_anon_name_moves_to_the_next_one() {
        board_keys();
        let db = crate::auth::tests::test_db().await;
        let tid = anon_thread(&db, "nam").await;
        let key = key_env("BOARD_ANON_KEY").unwrap();
        let hash = b"\x07colliding poster".to_vec();
        sqlx::query("INSERT INTO board_anons (thread_id, poster_hash, anon) VALUES ($1, '\x02', $2)").bind(tid).bind(anon_hex(&key, tid, &hash, 0)).execute(&db).await.unwrap();

        let mut tx = db.begin().await.unwrap();
        let anon = ensure_anon(&mut tx, tid, &hash).await.unwrap();
        assert_eq!(anon, anon_hex(&key, tid, &hash, 1));
        assert_eq!(ensure_anon(&mut tx, tid, &hash).await.unwrap(), anon);
        let alive: i32 = sqlx::query_scalar("SELECT 1").fetch_one(&mut *tx).await.unwrap();
        assert_eq!(alive, 1);
        tx.commit().await.unwrap();
        let stored: String = sqlx::query_scalar("SELECT anon FROM board_anons WHERE thread_id = $1 AND poster_hash = $2").bind(tid).bind(&hash).fetch_one(&db).await.unwrap();
        assert_eq!(stored, anon);

        drop_anon_thread(&db, tid).await;
    }

    #[tokio::test]
    #[ignore]
    async fn db_filters_put_saves_known_items_and_skips_unknown_ones() {
        let s = admin_state().await;
        let db = s.db.clone();
        let run = std::process::id();
        let slug = format!("fla{run}");
        let other = format!("flb{run}");
        let mut boards = Vec::new();
        for (b, position) in [(&slug, 87), (&other, 88)] {
            let id: Uuid = sqlx::query_scalar("INSERT INTO boards (slug, name, hue, slot_cap, bump_limit, post_max, position) VALUES ($1, $1, 1, 10, 10, 100, $2) RETURNING id").bind(b).bind(position).fetch_one(&db).await.unwrap();
            boards.push(id);
        }
        card_thread(&db, boards[0], "kept", false, false, 1.0).await;
        card_thread(&db, boards[1], "also", false, false, 1.0).await;
        let name = format!("flt{run}");
        let who = crate::auth::tests::row(&db, &name, None).await;
        let me = || Me(Some(Account { id: who, name: name.clone() }));
        let thread = |board: &str, slug: &str| ThreadRef { board: board.into(), slug: slug.into() };

        let body = FiltersBody {
            hidden_boards: vec![other.clone(), "nosuchboard".into(), other.clone()],
            words: vec![" Hello ".into(), "bad word!".into(), "hello".into(), "zed".into(), String::new()],
            hidden_threads: vec![thread(&slug, "kept"), thread(&slug, "nope"), thread("nosuchboard", "kept"), thread(&other, "kept"), thread(&other, "also"), thread(&slug, "kept")],
        };
        let saved = body_of(filters_put(State(s.clone()), me(), Ok(Json(body))).await.unwrap()).await;
        assert_eq!(saved["hiddenBoards"], json!([other]));
        assert_eq!(saved["words"], json!(["hello", "zed"]));
        assert_eq!(saved["hiddenThreads"], json!([{ "board": slug, "slug": "kept" }, { "board": other, "slug": "also" }]));
        let again = body_of(filters_get(State(s.clone()), me()).await.unwrap()).await;
        assert_eq!(again, saved);

        let cleared = body_of(filters_put(State(s.clone()), me(), Ok(Json(FiltersBody::default()))).await.unwrap()).await;
        assert_eq!(cleared, json!({ "hiddenBoards": [], "words": [], "hiddenThreads": [] }));

        let too_many = FiltersBody { hidden_threads: (0..201).map(|n| thread(&slug, &format!("t{n}"))).collect(), ..FiltersBody::default() };
        assert_eq!(filters_put(State(s.clone()), me(), Ok(Json(too_many))).await.unwrap_err().status(), StatusCode::BAD_REQUEST);
        assert_eq!(filters_put(State(s.clone()), Me(None), Ok(Json(FiltersBody::default()))).await.unwrap_err().status(), StatusCode::UNAUTHORIZED);

        drop_boards(&db, &boards).await;
        sqlx::query("DELETE FROM board_filter_words WHERE user_id = $1").bind(who).execute(&db).await.unwrap();
        sqlx::query("DELETE FROM users WHERE id = $1").bind(who).execute(&db).await.unwrap();
    }

    #[tokio::test]
    #[ignore]
    async fn db_diary_pages_reach_every_entry_newest_first() {
        let s = admin_state().await;
        let db = s.db.clone();
        let run = std::process::id();
        let name = format!("dia{run}");
        let who = crate::auth::tests::row(&db, &name, None).await;
        for age in [0.0, 60.0, 60.0, 60.0, 120.0, 180.0, 180.0] {
            sqlx::query("INSERT INTO diary_entries (user_id, body, created_at) VALUES ($1, 'x', date_trunc('second', now()) - make_interval(secs => $2))").bind(who).bind(age).execute(&db).await.unwrap();
        }
        let want: Vec<Uuid> = sqlx::query_scalar("SELECT id FROM diary_entries WHERE user_id = $1 ORDER BY created_at DESC, id DESC").bind(who).fetch_all(&db).await.unwrap();
        assert_eq!(want.len(), 7);

        let mut got = Vec::new();
        let mut cursor = None;
        let mut pages = 0;
        loop {
            let page = body_of(diary_page(State(s.clone()), Path(name.to_uppercase()), list_query(cursor.clone(), Some(2))).await.unwrap()).await;
            pages += 1;
            for row in page["diary"].as_array().unwrap() {
                got.push(Uuid::parse_str(row["id"].as_str().unwrap()).unwrap());
                assert_eq!(row.as_object().unwrap().len(), 3);
            }
            match page["next"].as_str() {
                Some(next) => cursor = Some(next.to_string()),
                None => break,
            }
        }
        assert_eq!(got, want);
        assert_eq!(pages, 4);

        let whole = body_of(diary_page(State(s.clone()), Path(name.clone()), list_query(None, None)).await.unwrap()).await;
        assert_eq!(whole["diary"].as_array().unwrap().len(), 7);
        assert!(whole["next"].is_null());

        let shown = body_of(profile(State(s.clone()), Path(name.to_uppercase())).await.unwrap()).await;
        assert_eq!(shown["name"], json!(name));
        assert_eq!(shown["diary"].as_array().unwrap().len(), 7);
        assert!(shown.get("next").is_none());

        let bad = diary_page(State(s.clone()), Path(name.clone()), list_query(Some("nope".into()), None)).await.unwrap_err();
        assert_eq!(bad.status(), StatusCode::BAD_REQUEST);
        let missing = diary_page(State(s.clone()), Path(format!("nobody{run}")), list_query(None, None)).await.unwrap_err();
        assert_eq!(missing.status(), StatusCode::NOT_FOUND);

        sqlx::query("DELETE FROM diary_entries WHERE user_id = $1").bind(who).execute(&db).await.unwrap();
        sqlx::query("DELETE FROM users WHERE id = $1").bind(who).execute(&db).await.unwrap();
    }

    async fn viewed_thread(db: &sqlx::PgPool, tag: &str, views: i32) -> (Uuid, Uuid) {
        let slug = format!("{tag}{}", std::process::id());
        let board: Uuid = sqlx::query_scalar("INSERT INTO boards (slug, name, hue, slot_cap, bump_limit, post_max, position) VALUES ($1, $1, 1, 10, 10, 100, 86) RETURNING id").bind(&slug).fetch_one(db).await.unwrap();
        let tid = card_thread(db, board, "seen", false, false, 1.0).await;
        sqlx::query("UPDATE board_threads SET view_count = $2 WHERE id = $1").bind(tid).bind(views).execute(db).await.unwrap();
        (board, tid)
    }

    async fn views_of(db: &sqlx::PgPool, tid: Uuid) -> i32 {
        sqlx::query_scalar("SELECT view_count FROM board_threads WHERE id = $1").bind(tid).fetch_one(db).await.unwrap()
    }

    async fn look(s: &AppState, tid: Uuid, viewer: &str) -> i32 {
        let before = views_of(&s.db, tid).await;
        count_view(s, tid, before, viewer).await.unwrap();
        let after = views_of(&s.db, tid).await;
        assert!(after >= before, "views went from {before} to {after}");
        after
    }

    async fn forget_views(s: &AppState, tid: Uuid, keys: &[&str]) {
        let _: i64 = redis::cmd("DEL").arg(keys).query_async(&mut s.redis.clone()).await.unwrap();
        let (hll, base) = view_keys(tid);
        let left: i64 = redis::cmd("EXISTS").arg(&hll).arg(&base).query_async(&mut s.redis.clone()).await.unwrap();
        assert!(keys.len() < 2 || left == 0);
    }

    async fn drop_viewed(s: &AppState, board: Uuid, tid: Uuid) {
        let (hll, base) = view_keys(tid);
        forget_views(s, tid, &[&hll, &base]).await;
        drop_boards(&s.db, &[board]).await;
    }

    #[tokio::test]
    #[ignore]
    async fn db_view_counts_each_viewer_once() {
        let s = admin_state().await;
        let (board, tid) = viewed_thread(&s.db, "vwonce", 0).await;
        assert_eq!(look(&s, tid, "aa01").await, 1);
        assert_eq!(look(&s, tid, "aa01").await, 1, "a refresh is not a new view");
        assert_eq!(count_view(&s, tid, 1, "aa01").await.unwrap(), None);
        assert_eq!(look(&s, tid, "aa02").await, 2);
        assert_eq!(look(&s, tid, "aa01").await, 2);
        assert_eq!(look(&s, tid, "aa03").await, 3);
        drop_viewed(&s, board, tid).await;
    }

    #[tokio::test]
    #[ignore]
    async fn db_view_counts_on_from_the_old_total() {
        let s = admin_state().await;
        let (board, tid) = viewed_thread(&s.db, "vwseed", 40).await;
        assert_eq!(look(&s, tid, "bb01").await, 41);
        assert_eq!(look(&s, tid, "bb01").await, 41);
        assert_eq!(look(&s, tid, "bb02").await, 42);
        let (_, base) = view_keys(tid);
        let seeded: i64 = redis::cmd("GET").arg(&base).query_async(&mut s.redis.clone()).await.unwrap();
        assert_eq!(seeded, 40);
        drop_viewed(&s, board, tid).await;
    }

    #[tokio::test]
    #[ignore]
    async fn db_view_count_never_drops_when_redis_forgets() {
        let s = admin_state().await;
        let (board, tid) = viewed_thread(&s.db, "vwlost", 5).await;
        let (hll, base) = view_keys(tid);
        for v in ["cc01", "cc02", "cc03"] {
            look(&s, tid, v).await;
        }
        assert_eq!(views_of(&s.db, tid).await, 8);
        forget_views(&s, tid, &[&hll, &base]).await;
        let after = look(&s, tid, "cc01").await;
        assert!((8..=9).contains(&after), "{after}");
        assert_eq!(look(&s, tid, "cc01").await, after);
        assert_eq!(look(&s, tid, "cc04").await, after + 1);
        let now = views_of(&s.db, tid).await;
        forget_views(&s, tid, &[&hll]).await;
        let after = look(&s, tid, "cc02").await;
        assert!((now..=now + 1).contains(&after), "{after}");
        assert_eq!(look(&s, tid, "cc02").await, after);
        assert_eq!(look(&s, tid, "cc05").await, after + 1);
        let now = views_of(&s.db, tid).await;
        forget_views(&s, tid, &[&base]).await;
        let after = look(&s, tid, "cc03").await;
        assert!((now..=now + 1).contains(&after), "{after}");
        assert_eq!(look(&s, tid, "cc06").await, after + 1);
        drop_viewed(&s, board, tid).await;
    }

    #[tokio::test]
    #[ignore]
    async fn db_view_count_survives_old_code_bumping_alongside() {
        let s = admin_state().await;
        let (board, tid) = viewed_thread(&s.db, "vwold", 10).await;
        let bump = |n: i32| {
            let db = s.db.clone();
            async move {
                for _ in 0..n {
                    sqlx::query("UPDATE board_threads SET view_count = view_count + 1 WHERE id = $1").bind(tid).execute(&db).await.unwrap();
                }
                views_of(&db, tid).await
            }
        };
        assert_eq!(look(&s, tid, "dd01").await, 11);
        assert_eq!(bump(3).await, 14);
        assert_eq!(look(&s, tid, "dd01").await, 14);
        assert_eq!(look(&s, tid, "dd02").await, 15, "a new viewer after old bumps still counts");
        assert_eq!(bump(1).await, 16);
        assert_eq!(look(&s, tid, "dd03").await, 17);
        assert_eq!(look(&s, tid, "dd02").await, 17);
        assert_eq!(look(&s, tid, "dd04").await, 18);
        drop_viewed(&s, board, tid).await;
    }

    async fn send_state() -> AppState {
        board_keys();
        let mut s = admin_state().await;
        let url = std::env::var("TEST_DATABASE_URL").unwrap();
        s.db = sqlx::postgres::PgPoolOptions::new().max_connections(8).connect(&url).await.unwrap();
        s
    }

    async fn send_place(db: &sqlx::PgPool, tag: &str) -> (Uuid, String, Uuid) {
        let slug = format!("{tag}{}", std::process::id());
        let board: Uuid = sqlx::query_scalar("INSERT INTO boards (slug, name, hue, slot_cap, bump_limit, post_max, position) VALUES ($1, $1, 1, 10, 10, 100, 91) RETURNING id").bind(&slug).fetch_one(db).await.unwrap();
        let tid = card_thread(db, board, "here", false, false, 1.0).await;
        (board, slug, tid)
    }

    fn send_headers(key: &str) -> HeaderMap {
        let mut h = HeaderMap::new();
        h.insert("idempotency-key", HeaderValue::from_str(key).unwrap());
        h.insert("x-forwarded-for", HeaderValue::from_str(&format!("10.{}.{}.{}", rand::random::<u8>(), rand::random::<u8>(), rand::random::<u8>())).unwrap());
        h
    }

    async fn sent_replies(db: &sqlx::PgPool, tid: Uuid) -> i64 {
        sqlx::query_scalar("SELECT count(*) FROM board_posts WHERE thread_id = $1 AND NOT is_op").bind(tid).fetch_one(db).await.unwrap()
    }

    async fn sender(db: &sqlx::PgPool, tag: &str) -> Account {
        let name = format!("{tag}{}", std::process::id());
        Account { id: crate::auth::tests::row(db, &name, None).await, name }
    }

    async fn drop_send(s: &AppState, board: Uuid, me: Option<Uuid>) {
        sqlx::query("DELETE FROM board_post_images WHERE post_id IN (SELECT p.id FROM board_posts p JOIN board_threads t ON t.id = p.thread_id WHERE t.board_id = $1)").bind(board).execute(&s.db).await.unwrap();
        drop_boards(&s.db, &[board]).await;
        sqlx::query("DELETE FROM users WHERE id = $1").bind(me).execute(&s.db).await.unwrap();
    }

    async fn sent_files(s: &AppState, voice: bool, senders: usize, each: usize, over: usize, body: &[u8]) -> (usize, Vec<(StatusCode, String)>) {
        let mut jobs = tokio::task::JoinSet::new();
        for _ in 0..senders {
            let me = Account { id: Uuid::from_u128(rand::random()), name: "sends".into() };
            let headers = send_headers("files");
            for _ in 0..each {
                let (s, me, headers, mut req) = (State(s.clone()), Me(Some(me.clone())), headers.clone(), Request::new(axum::body::Body::from(body.to_vec())));
                DefaultBodyLimit::max(board_files::MAX_BYTES).apply(&mut req);
                jobs.spawn(async move { if voice { upload_audio(s, headers, me, req).await } else { board_files::upload(s, headers, me, req).await } });
            }
        }
        let mut answers = Vec::new();
        while let Ok(Some(done)) = tokio::time::timeout(Duration::from_secs(if answers.len() < over { 40 } else { 1 }), jobs.join_next()).await {
            let refused = done.unwrap().unwrap_or_else(IntoResponse::into_response);
            let status = refused.status();
            let said: Value = serde_json::from_slice(&axum::body::to_bytes(refused.into_body(), 1024).await.unwrap()).expect("no place is free");
            answers.push((status, said["error"].as_str().unwrap_or_default().to_owned()));
        }
        (jobs.len(), answers)
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore]
    async fn db_videos_voice_clips_and_pdfs_wait_their_turn_like_pictures() {
        const MB: usize = 1024 * 1024;
        let s = send_state().await;
        let filled = |mut head: Vec<u8>, len: usize| {
            head.resize(len, 0);
            head
        };
        let video = filled(board_files::tests::mp4(), 24 * MB);
        let pdf = filled(b"%PDF-1.7\n".to_vec(), 24 * MB);
        let clip = filled(chat_audio::tests::mp4(b"M4A ", 5, &[chat_audio::tests::trak(b"soun", b"mp4a")]), 2 * MB);
        for (what, line, voice, senders, each, body) in [("pdf", &board_files::PDF_JOBS, false, 4, 2, pdf), ("video", &crate::chat_videos::CONVERTS, false, 4, 2, video), ("voice clip", &chat_audio::JOBS, true, 9, 8, clip)] {
            let held = line.all_places().await;
            let fit = 120 * MB / body.len();
            let over = senders * each - fit;
            let (waiting, answers) = sent_files(&s, voice, senders, each, over, &body).await;
            drop(held);
            assert_eq!((waiting, answers.len()), (fit, over), "{what}: {answers:?}");
            assert!(answers.iter().all(|a| *a == (StatusCode::SERVICE_UNAVAILABLE, "try again".to_owned())), "{what}: {answers:?}");
        }
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore]
    async fn db_opposite_board_orders_at_once_both_save() {
        let mut s = admin_state().await;
        let shared = s.db.clone();
        let own = format!("board_orders_{}", &crate::github_gate::random_hex()[..16]);
        sqlx::query(&format!("CREATE DATABASE {own}")).execute(&shared).await.unwrap();
        s.db = sqlx::postgres::PgPoolOptions::new().max_connections(6).connect_with(shared.connect_options().as_ref().clone().database(&own)).await.unwrap();
        crate::schema::ensure(&s.db).await.unwrap();
        sqlx::query("INSERT INTO boards (slug, name, hue, slot_cap, bump_limit, post_max, position) SELECT 'order' || n, 'order', 1, 10, 10, 100, 100 + n FROM generate_series(1, 40) n").execute(&s.db).await.unwrap();
        let there: Vec<String> = sqlx::query_scalar("SELECT slug FROM boards ORDER BY position, slug").fetch_all(&s.db).await.unwrap();
        let back: Vec<String> = there.iter().rev().cloned().collect();
        let mut keeper = ops();
        keeper.insert("x-admin-actor", HeaderValue::from_str(&own).unwrap());
        let mut said = HashMap::new();
        let mut mixed = 0;
        for _ in 0..20 {
            let mut set = tokio::task::JoinSet::new();
            for slugs in [&there, &back, &there, &back] {
                set.spawn(admin_board_order(State(s.clone()), keeper.clone(), Ok(Json(BoardOrder { slugs: slugs.clone() }))));
            }
            for done in set.join_all().await {
                *said.entry(done.map_or_else(|e| e.status(), |r| r.status()).as_u16()).or_insert(0) += 1;
            }
            let now: Vec<String> = sqlx::query_scalar("SELECT slug FROM boards ORDER BY position, slug").fetch_all(&s.db).await.unwrap();
            mixed += i32::from(now != there && now != back);
        }
        s.db.close().await;
        sqlx::query(&format!("DROP DATABASE {own} WITH (FORCE)")).execute(&shared).await.unwrap();
        assert_eq!((said, mixed), (HashMap::from([(204, 80)]), 0));
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore]
    async fn db_closing_a_thread_lets_a_reply_that_holds_the_board_finish() {
        let s = send_state().await;
        let (board, slug, tid) = send_place(&s.db, "clo").await;
        let mut replying = s.db.begin().await.unwrap();
        let holder: i32 = sqlx::query_scalar("SELECT pg_backend_pid() FROM boards WHERE id = $1 FOR UPDATE").bind(board).fetch_one(&mut *replying).await.unwrap();
        let closing = tokio::spawn(admin_thread_close(State(s.clone()), ops(), Path((slug.clone(), "here".into()))));
        crate::auth::tests::until_waiting_on(&s.db, holder).await;
        let reached = sqlx::query("SELECT 1 FROM board_threads WHERE id = $1 FOR UPDATE").bind(tid).execute(&mut *replying).await.map(|_| ()).map_err(|e| e.to_string());
        replying.rollback().await.unwrap();
        let closed = closing.await.unwrap().map(|r| r.status()).map_err(|e| e.message().to_owned());
        let left: (i32, bool) = sqlx::query_as("SELECT b.thread_count, t.archived_at IS NOT NULL FROM boards b JOIN board_threads t ON t.board_id = b.id WHERE b.id = $1").bind(board).fetch_one(&s.db).await.unwrap();
        drop_send(&s, board, None).await;
        assert_eq!((reached, closed, left), (Ok(()), Ok(StatusCode::NO_CONTENT), (0, true)));
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore]
    async fn db_a_new_bump_limit_holds_the_board_while_it_changes_the_threads() {
        let s = send_state().await;
        let (board, slug, tid) = send_place(&s.db, "bmp").await;
        let mut held = s.db.begin().await.unwrap();
        let holder: i32 = sqlx::query_scalar("SELECT pg_backend_pid() FROM board_threads WHERE id = $1 FOR UPDATE").bind(tid).fetch_one(&mut *held).await.unwrap();
        let body = serde_json::from_value(json!({ "bumpLimit": 7 })).unwrap();
        let saving = tokio::spawn(admin_board_patch(State(s.clone()), ops(), Path(slug.clone()), Ok(Json(body))));
        crate::auth::tests::until_waiting_on(&s.db, holder).await;
        let free: Option<i32> = sqlx::query_scalar("SELECT 1 FROM boards WHERE id = $1 FOR UPDATE SKIP LOCKED").bind(board).fetch_optional(&s.db).await.unwrap();
        held.commit().await.unwrap();
        let saved = saving.await.unwrap().map(|r| r.status()).map_err(|e| e.message().to_owned());
        let limits: (i32, i32) = sqlx::query_as("SELECT b.bump_limit, t.bump_limit FROM boards b JOIN board_threads t ON t.board_id = b.id WHERE b.id = $1").bind(board).fetch_one(&s.db).await.unwrap();
        drop_send(&s, board, None).await;
        assert_eq!((free, saved, limits), (None, Ok(StatusCode::NO_CONTENT), (7, 7)));
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore]
    async fn db_the_same_pictures_in_two_posts_in_opposite_order_never_deadlock() {
        let s = send_state().await;
        let (board, slug, _) = send_place(&s.db, "opp").await;
        let me = sender(&s.db, "opp").await;
        let hash = poster_from(&HeaderMap::new(), Some(&me), true).unwrap().unwrap().hash;
        let mut ids = Vec::new();
        for _ in 0..3 {
            ids.push(claimable_image(&s.db, &hash).await);
        }
        ids.sort();
        let chosen = vec![ids[0], ids[2], ids[1]];
        let mut first = s.db.begin().await.unwrap();
        let holder: i32 = sqlx::query_scalar("SELECT pg_backend_pid() FROM chat_images WHERE id = $1 FOR UPDATE").bind(ids[0]).fetch_one(&mut *first).await.unwrap();
        let body = serde_json::from_value(json!({ "text": "both", "asAccount": true, "imageIds": [ids[2], ids[1], ids[0]] })).unwrap();
        let second = tokio::spawn(reply(State(s.clone()), send_headers("opposite"), Path((slug.clone(), "here".into())), Me(Some(me.clone())), Json(body)));
        crate::auth::tests::until_waiting_on(&s.db, holder).await;
        let held = claim_images(&mut first, &chosen, &slug, &hash, false).await.map(|held| held.iter().map(|image| image.id).collect::<Vec<_>>()).map_err(|e| e.status());
        if held.is_ok() {
            first.commit().await.unwrap();
        } else {
            first.rollback().await.unwrap();
        }
        let answered = second.await.unwrap().map_or_else(|e| e.status(), |r| r.status());
        drop_send(&s, board, Some(me.id)).await;
        sqlx::query("DELETE FROM chat_images WHERE id = ANY($1)").bind(&ids).execute(&s.db).await.unwrap();
        assert_eq!((held, answered), (Ok(chosen), StatusCode::CONFLICT));
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore]
    async fn db_a_thread_and_a_comment_take_the_voice_before_the_video() {
        let s = send_state().await;
        let me = sender(&s.db, "vid").await;
        let hash = poster_from(&HeaderMap::new(), Some(&me), true).unwrap().unwrap().hash;
        let mut seen = Vec::new();
        for thread in [true, false] {
            let (board, slug, _) = send_place(&s.db, if thread { "vth" } else { "vco" }).await;
            let poster: Uuid = sqlx::query_scalar("INSERT INTO chat_images (id, mime, intended_kind) VALUES (gen_random_uuid(), 'image/webp', 'board') RETURNING id").fetch_one(&s.db).await.unwrap();
            let video: Uuid = sqlx::query_scalar("INSERT INTO chat_videos (id, mime, bytes, duration_ms, poster, intended_kind) VALUES (gen_random_uuid(), 'video/mp4', 10, 1000, $1, 'board') RETURNING id").bind(poster).fetch_one(&s.db).await.unwrap();
            let file: Uuid = sqlx::query_scalar(
                "INSERT INTO board_post_files (kind, mime, name, bytes, video_id, poster, claim_poster_hash, claim_expires_at)
                 VALUES ('video', 'video/mp4', 'clip.mp4', 10, $1, $2, $3, now() + interval '10 minutes') RETURNING id",
            )
            .bind(video)
            .bind(poster)
            .bind(&hash)
            .fetch_one(&s.db)
            .await
            .unwrap();
            let voice: Uuid = sqlx::query_scalar(
                "INSERT INTO chat_audio (id, mime, bytes, duration_ms, intended_kind, claim_poster_hash, claim_expires_at)
                 VALUES (gen_random_uuid(), 'audio/webm', 1, 1000, 'board', $1, now() + interval '10 minutes') RETURNING id",
            )
            .bind(&hash)
            .fetch_one(&s.db)
            .await
            .unwrap();
            let mut other = s.db.begin().await.unwrap();
            let holder: i32 = sqlx::query_scalar("SELECT pg_backend_pid() FROM chat_audio WHERE id = $1 FOR UPDATE").bind(voice).fetch_one(&mut *other).await.unwrap();
            let body = serde_json::from_value(json!({ "subject": "clip", "text": "both", "asAccount": true, "fileId": file, "audioId": voice })).unwrap();
            let (state, headers, who) = (State(s.clone()), send_headers("voice"), Me(Some(me.clone())));
            let sending = if thread {
                tokio::spawn(open_thread(state, headers, Path(slug.clone()), who, Json(body)))
            } else {
                tokio::spawn(reply(state, headers, Path((slug.clone(), "here".into())), who, Json(body)))
            };
            crate::auth::tests::until_waiting_on(&s.db, holder).await;
            let free: Option<i32> = sqlx::query_scalar("SELECT 1 FROM board_post_files WHERE id = $1 FOR UPDATE SKIP LOCKED").bind(file).fetch_optional(&mut *other).await.unwrap();
            other.rollback().await.unwrap();
            let answered = sending.await.unwrap().map_or_else(|e| e.status(), |r| r.status());
            let lead: Option<Uuid> = sqlx::query_scalar("SELECT thumb_image_id FROM board_threads WHERE board_id = $1 AND subject = 'clip'").bind(board).fetch_optional(&s.db).await.unwrap().flatten();
            sqlx::query("DELETE FROM board_post_files WHERE id = $1").bind(file).execute(&s.db).await.unwrap();
            sqlx::query("DELETE FROM chat_videos WHERE id = $1").bind(video).execute(&s.db).await.unwrap();
            drop_send(&s, board, None).await;
            sqlx::query("DELETE FROM chat_audio WHERE id = $1").bind(voice).execute(&s.db).await.unwrap();
            sqlx::query("DELETE FROM chat_images WHERE id = $1").bind(poster).execute(&s.db).await.unwrap();
            seen.push((thread, free.is_some(), answered, lead == Some(poster)));
        }
        sqlx::query("DELETE FROM users WHERE id = $1").bind(me.id).execute(&s.db).await.unwrap();
        assert_eq!(seen, vec![(true, true, StatusCode::CREATED, true), (false, true, StatusCode::CREATED, false)]);
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore]
    async fn db_a_reply_removed_twice_at_once_is_missing_the_second_time() {
        let s = send_state().await;
        let (board, slug, tid) = send_place(&s.db, "rmv").await;
        let hash = format!("rmv-{}", std::process::id()).into_bytes();
        sqlx::query("INSERT INTO board_anons (thread_id, poster_hash, anon) VALUES ($1, $2, 'r1')").bind(tid).bind(&hash).execute(&s.db).await.unwrap();
        let mut posts = Vec::new();
        for body in ["goes", "stays"] {
            posts.push(sqlx::query_scalar::<_, i64>("INSERT INTO board_posts (thread_id, poster_hash, anon, body) VALUES ($1, $2, 'r1', $3) RETURNING public_id").bind(tid).bind(&hash).bind(body).fetch_one(&s.db).await.unwrap());
        }
        sqlx::query("UPDATE board_threads SET reply_count = 2 WHERE id = $1").bind(tid).execute(&s.db).await.unwrap();
        let mut hold = s.db.begin().await.unwrap();
        sqlx::query("SELECT 1 FROM board_threads WHERE id = $1 FOR UPDATE").bind(tid).execute(&mut *hold).await.unwrap();
        let mut set = tokio::task::JoinSet::new();
        for _ in 0..2 {
            set.spawn(delete_post(State(s.clone()), ops(), Path((slug.clone(), "here".into(), posts[0]))));
        }
        tokio::time::sleep(std::time::Duration::from_millis(400)).await;
        hold.commit().await.unwrap();
        let mut said: Vec<u16> = set.join_all().await.into_iter().map(|r| r.map_or_else(|e| e.status(), |r| r.status()).as_u16()).collect();
        said.sort_unstable();
        let replies: i32 = sqlx::query_scalar("SELECT reply_count FROM board_threads WHERE id = $1").bind(tid).fetch_one(&s.db).await.unwrap();
        sqlx::query("DELETE FROM board_post_removals WHERE thread_id = $1").bind(tid).execute(&s.db).await.unwrap();
        drop_send(&s, board, None).await;
        assert_eq!((said, replies), (vec![204, 404], 1));
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore]
    async fn db_one_key_sent_five_times_at_once_makes_one_reply() {
        let s = send_state().await;
        let (board, slug, tid) = send_place(&s.db, "sfa").await;
        let me = sender(&s.db, "sfa").await;
        let headers = send_headers(&fresh_id().to_string());
        let mut set = tokio::task::JoinSet::new();
        for _ in 0..5 {
            set.spawn(reply(State(s.clone()), headers.clone(), Path((slug.clone(), "here".into())), Me(Some(me.clone())), words("once")));
        }
        let mut ids = HashSet::new();
        let mut refused = 0;
        while let Some(done) = set.join_next().await {
            match done.unwrap() {
                Ok(res) => {
                    ids.insert(body_of(res).await["post"]["id"].as_i64().unwrap());
                }
                Err(_) => refused += 1,
            }
        }
        let rows = sent_replies(&s.db, tid).await;
        drop_send(&s, board, Some(me.id)).await;
        assert_eq!((rows, ids.len(), refused), (1, 1, 0), "rows, different answers, refusals");
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore]
    async fn db_a_retried_new_thread_answers_with_the_first_one() {
        let s = send_state().await;
        let (board, slug, _) = send_place(&s.db, "sft").await;
        let me = sender(&s.db, "sft").await;
        let hash = poster_from(&HeaderMap::new(), Some(&me), false).unwrap().unwrap().hash;
        let image: Uuid = sqlx::query_scalar("INSERT INTO chat_images (id, mime, intended_kind, claim_poster_hash, claim_expires_at, width, height) VALUES (gen_random_uuid(), 'image/webp', 'board', $1, now() + interval '5 minutes', 10, 10) RETURNING id").bind(&hash).fetch_one(&s.db).await.unwrap();
        let headers = send_headers(&fresh_id().to_string());
        let open = || {
            let mut body = words("op");
            body.0.subject = Some("only one".into());
            body.0.image_ids = vec![image.to_string()];
            open_thread(State(s.clone()), headers.clone(), Path(slug.clone()), Me(Some(me.clone())), body)
        };
        let (a, b) = tokio::join!(open(), open());
        let later = open().await;
        let rows: i64 = sqlx::query_scalar("SELECT count(*) FROM board_threads WHERE board_id = $1 AND subject = 'only one'").bind(board).fetch_one(&s.db).await.unwrap();
        let mut slugs = Vec::new();
        for res in [a, b, later] {
            slugs.push(match res {
                Ok(res) => body_of(res).await["thread"]["slug"].as_str().unwrap().to_owned(),
                Err(e) => e.message().to_owned(),
            });
        }
        drop_send(&s, board, Some(me.id)).await;
        assert_eq!(rows, 1);
        assert!(slugs.iter().all(|slug| slug.starts_with("only-one-") && *slug == slugs[0]), "{slugs:?}");
    }

    async fn claimable_text_file(db: &sqlx::PgPool, hash: &[u8]) -> Uuid {
        sqlx::query_scalar(
            "INSERT INTO board_post_files (kind, mime, name, bytes, s3_key, claim_poster_hash, claim_expires_at)
             VALUES ('text', 'text/plain', 'notes.txt', 5, 'board-test/notes.txt', $1, now() + interval '10 minutes') RETURNING id",
        )
        .bind(hash)
        .fetch_one(db)
        .await
        .unwrap()
    }

    #[tokio::test]
    #[ignore]
    async fn db_a_file_fits_after_the_most_pictures_a_post_can_have() {
        board_keys();
        let s = send_state().await;
        let (board, slug, _) = send_place(&s.db, "tenpics").await;
        let me = sender(&s.db, "tenpics").await;
        let hash = poster_from(&HeaderMap::new(), Some(&me), false).unwrap().unwrap().hash;
        let last = chat::MAX_IMAGES;
        let mut images = Vec::new();
        let mut files = Vec::new();
        let mut seen = Vec::new();
        for (thread, at) in [(false, last), (false, 1), (true, last)] {
            let mut mine = Vec::new();
            for _ in 0..last {
                mine.push(claimable_image(&s.db, &hash).await);
            }
            let file = claimable_text_file(&s.db, &hash).await;
            let mut order = strs(&mine);
            order.insert(at, file.to_string());
            let mut body = words("all of them");
            body.0.subject = thread.then(|| "all of them".into());
            body.0.image_ids = strs(&mine);
            body.0.file_id = Some(file.to_string());
            body.0.order = order;
            let headers = send_headers(&fresh_id().to_string());
            let sent = if thread {
                open_thread(State(s.clone()), headers, Path(slug.clone()), Me(Some(me.clone())), body).await
            } else {
                reply(State(s.clone()), headers, Path((slug.clone(), "here".into())), Me(Some(me.clone())), body).await
            };
            let status = sent.as_ref().map(|res| res.status()).map_err(|e| e.message().to_owned());
            let saved: Option<i16> = sqlx::query_scalar("SELECT position FROM board_post_files WHERE id = $1").bind(file).fetch_one(&s.db).await.unwrap();
            seen.push((thread, at, status, saved));
            images.extend(mine);
            files.push(file);
        }
        let page = body_of(thread_page(State(s.clone()), Path((slug.clone(), "here".into())), list_query(None, None)).await.unwrap()).await;
        let over = sqlx::query("UPDATE board_post_files SET position = $2 WHERE id = $1").bind(files[0]).bind(last as i16 + 1).execute(&s.db).await.is_err();
        let under = sqlx::query("UPDATE board_post_files SET position = -1 WHERE id = $1").bind(files[0]).execute(&s.db).await.is_err();
        sqlx::query("DELETE FROM board_post_files WHERE id = ANY($1)").bind(&files).execute(&s.db).await.unwrap();
        drop_send(&s, board, Some(me.id)).await;
        sqlx::query("DELETE FROM chat_images WHERE id = ANY($1)").bind(&images).execute(&s.db).await.unwrap();
        let want: Vec<_> = [(false, last), (false, 1), (true, last)].into_iter().map(|(thread, at)| (thread, at, Ok(StatusCode::CREATED), Some(at as i16))).collect();
        assert_eq!(seen, want, "new thread, file's place, answer, saved place");
        assert!(page.to_string().contains(&format!("\"fileAt\":{last}")), "{page}");
        assert!(over && under, "a place no post can have is still refused");
    }

    #[tokio::test]
    #[ignore]
    async fn db_a_post_is_told_with_the_time_it_is_stored_with() {
        let s = send_state().await;
        let (board, slug, _) = send_place(&s.db, "clk").await;
        let me = sender(&s.db, "clk").await;
        let hash = poster_from(&HeaderMap::new(), Some(&me), false).unwrap().unwrap().hash;
        let image = claimable_image(&s.db, &hash).await;
        let files = [claimable_text_file(&s.db, &hash).await, claimable_text_file(&s.db, &hash).await];
        let newest: redis::streams::StreamRangeReply = redis::AsyncCommands::xrevrange_count(&mut s.redis.clone(), crate::presence::EVENTS_KEY, "+", "-", 1).await.unwrap();
        let since = newest.ids.first().map_or("0".to_owned(), |e| e.id.clone());
        let time = |post: &Value, id: &str| (post[id].as_i64().unwrap(), post["at"].as_i64().unwrap());
        let held = |file: Uuid| {
            let db = s.db.clone();
            async move {
                let mut hold = db.begin().await.unwrap();
                sqlx::query("SELECT 1 FROM board_post_files WHERE id = $1 FOR UPDATE").bind(file).execute(&mut *hold).await.unwrap();
                hold
            }
        };
        let let_go = |hold: Transaction<'static, Postgres>| async move {
            tokio::time::sleep(Duration::from_millis(300)).await;
            hold.commit().await.unwrap();
        };

        let mut body = words("first");
        body.0.subject = Some("one clock".into());
        body.0.image_id = Some(image.to_string());
        body.0.file_id = Some(files[0].to_string());
        let hold = held(files[0]).await;
        let (opened, _) = tokio::join!(open_thread(State(s.clone()), send_headers(&fresh_id().to_string()), Path(slug.clone()), Me(Some(me.clone())), body), let_go(hold));
        let opened = body_of(opened.unwrap()).await;
        let thread = opened["thread"]["slug"].as_str().unwrap().to_owned();
        let send = |body| reply(State(s.clone()), send_headers(&fresh_id().to_string()), Path((slug.clone(), thread.clone())), Me(Some(me.clone())), body);
        let mut body = words("one more");
        body.0.file_id = Some(files[1].to_string());
        let hold = held(files[1]).await;
        let (one, _) = tokio::join!(send(body), let_go(hold));
        let (one, two) = (body_of(one.unwrap()).await, body_of(send(words("two more")).await.unwrap()).await);
        let answered = [&opened, &one, &two].map(|sent| time(&sent["post"], "id"));
        let page = body_of(thread_page(State(s.clone()), Path((slug.clone(), thread.clone())), list_query(None, None)).await.unwrap()).await;
        let stored: Vec<_> = page["thread"]["posts"].as_array().unwrap().iter().map(|post| time(post, "id")).collect();
        delete_post(State(s.clone()), ops(), Path((slug.clone(), thread.clone(), answered[2].0))).await.unwrap();

        let heard: redis::streams::StreamRangeReply = redis::AsyncCommands::xrange(&mut s.redis.clone(), crate::presence::EVENTS_KEY, format!("({since}"), "+").await.unwrap();
        let told = |kind: &str| -> Vec<Value> {
            let mine = heard.ids.iter().filter(|e| e.get::<String>("type").as_deref() == Some(kind) && e.get::<String>("board").as_deref() == Some(&slug));
            mine.map(|e| serde_json::from_str(&e.get::<String>("data").unwrap()).unwrap()).collect()
        };
        let live: Vec<_> = told("board_post").iter().map(|frame| time(&frame["post"], "id")).collect();
        let feed: Vec<_> = told("board_feed").iter().map(|frame| time(frame, "postId")).collect();
        let left: Vec<_> = told("board_post_removed").iter().map(|frame| time(frame["last"].as_array().unwrap().last().unwrap(), "no")).collect();
        sqlx::query("DELETE FROM board_post_files WHERE id = ANY($1)").bind(files).execute(&s.db).await.unwrap();
        sqlx::query("DELETE FROM board_post_removals WHERE public_id = $1").bind(answered[2].0).execute(&s.db).await.unwrap();
        drop_send(&s, board, Some(me.id)).await;

        let off = |told: &[(i64, i64)]| told.iter().zip(&stored).map(|(told, stored)| (told.0 == stored.0, told.1 - stored.1)).collect::<Vec<_>>();
        let same = vec![(true, 0); 3];
        assert_eq!(stored.len(), 3);
        assert_eq!((off(&answered), off(&live), off(&feed)), (same.clone(), same.clone(), same), "the answer, the thread's live message, the feed's");
        assert_eq!(left, [live[1]], "after a delete the newest reply left is the one the page has counted");
    }

    #[tokio::test]
    #[ignore]
    async fn db_a_refused_reply_frees_its_key() {
        let s = send_state().await;
        let (board, slug, tid) = send_place(&s.db, "sfr").await;
        let me = sender(&s.db, "sfr").await;
        let headers = send_headers(&fresh_id().to_string());
        let send = || reply(State(s.clone()), headers.clone(), Path((slug.clone(), "here".into())), Me(Some(me.clone())), words("again"));
        sqlx::query("UPDATE board_threads SET locked_at = now() WHERE id = $1").bind(tid).execute(&s.db).await.unwrap();
        assert_eq!(send().await.unwrap_err().status(), StatusCode::CONFLICT);
        sqlx::query("UPDATE board_threads SET locked_at = NULL WHERE id = $1").bind(tid).execute(&s.db).await.unwrap();
        let first = body_of(send().await.unwrap()).await["post"]["id"].clone();
        sqlx::query("UPDATE board_threads SET locked_at = now() WHERE id = $1").bind(tid).execute(&s.db).await.unwrap();
        let again = send().await.map_err(|e| e.message().to_owned());
        let rows = sent_replies(&s.db, tid).await;
        drop_send(&s, board, Some(me.id)).await;
        assert_eq!(rows, 1);
        assert_eq!(body_of(again.expect("a saved reply is found even once the thread closed")).await["post"]["id"], first);
    }

    #[tokio::test]
    #[ignore]
    async fn db_a_first_visit_retry_without_its_cookie_is_the_same_poster() {
        let s = send_state().await;
        let (board, slug, tid) = send_place(&s.db, "sfc").await;
        let headers = send_headers(&fresh_id().to_string());
        let mut cookies = HashSet::new();
        for _ in 0..2 {
            let res = reply(State(s.clone()), headers.clone(), Path((slug.clone(), "here".into())), Me(None), words("hello")).await.unwrap();
            cookies.insert(res.headers()[header::SET_COOKIE].to_str().unwrap().to_owned());
        }
        let rows = sent_replies(&s.db, tid).await;
        drop_send(&s, board, None).await;
        assert_eq!((rows, cookies.len()), (1, 1), "rows, different cookies");
        let mut held = HeaderMap::new();
        held.insert(header::COOKIE, HeaderValue::from_str(cookies.iter().next().unwrap().split(';').next().unwrap()).unwrap());
        assert!(read_poster_cookie(&held).is_some());
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore]
    async fn db_a_reply_whose_sender_hung_up_is_saved_and_found_again() {
        let s = send_state().await;
        let (board, slug, tid) = send_place(&s.db, "sfh").await;
        let me = sender(&s.db, "sfh").await;
        let headers = send_headers(&fresh_id().to_string());
        let send = || reply(State(s.clone()), headers.clone(), Path((slug.clone(), "here".into())), Me(Some(me.clone())), words("gone"));
        let mut hold = s.db.begin().await.unwrap();
        sqlx::query("SELECT id FROM boards WHERE id = $1 FOR UPDATE").bind(board).execute(&mut *hold).await.unwrap();
        assert!(tokio::time::timeout(Duration::from_millis(500), send()).await.is_err());
        hold.commit().await.unwrap();
        let mut rows = 0;
        for _ in 0..50 {
            rows = sent_replies(&s.db, tid).await;
            if rows > 0 {
                break;
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
        let again = send().await.map(|res| res.status()).map_err(|e| e.message().to_owned());
        let after = sent_replies(&s.db, tid).await;
        drop_send(&s, board, Some(me.id)).await;
        assert_eq!((rows, after, again), (1, 1, Ok(StatusCode::CREATED)));
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore]
    async fn db_a_saved_reply_that_cannot_read_its_quote_is_not_sent_twice() {
        let s = send_state().await;
        let (board, slug, tid) = send_place(&s.db, "sfq").await;
        let me = sender(&s.db, "sfq").await;
        let send = |s: &AppState, headers: &HeaderMap, to: Option<i64>| {
            let mut body = words("quoting");
            body.0.reply_to = to;
            reply(State(s.clone()), headers.clone(), Path((slug.clone(), "here".into())), Me(Some(me.clone())), body)
        };
        let quoted = body_of(send(&s, &send_headers(&fresh_id().to_string()), None).await.unwrap()).await["post"]["id"].as_i64();
        let mut tight = s.clone();
        let url = std::env::var("TEST_DATABASE_URL").unwrap();
        tight.db = sqlx::postgres::PgPoolOptions::new().max_connections(1).acquire_timeout(Duration::from_secs(60)).connect(&url).await.unwrap();
        let pid: i32 = sqlx::query_scalar("SELECT pg_backend_pid()").fetch_one(&tight.db).await.unwrap();
        let headers = send_headers(&fresh_id().to_string());
        let mut hold = s.db.begin().await.unwrap();
        sqlx::query("SELECT id FROM boards WHERE id = $1 FOR UPDATE").bind(board).execute(&mut *hold).await.unwrap();
        let first = tokio::spawn(send(&tight, &headers, quoted));
        let mut waiting = false;
        while !waiting && !first.is_finished() {
            waiting = sqlx::query_scalar("SELECT wait_event_type IS NOT DISTINCT FROM 'Lock' FROM pg_stat_activity WHERE pid = $1").bind(pid).fetch_one(&s.db).await.unwrap();
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        let mut next = Box::pin(tight.db.acquire());
        assert!(futures_util::FutureExt::now_or_never(&mut next).is_none(), "the reply has the only connection");
        hold.commit().await.unwrap();
        let taken = next.await;
        drop(tight.db.close());
        let first = first.await.unwrap();
        let again = send(&s, &headers, quoted).await;
        let rows = sent_replies(&s.db, tid).await;
        drop_send(&s, board, Some(me.id)).await;
        assert!(waiting && taken.is_ok(), "the only connection was taken after the commit");
        assert_eq!(rows, 2, "the quoted reply and one quoting it");
        let first = body_of(first.expect("a saved reply is not an error")).await;
        assert_eq!((&first["post"]["replyTo"], &first["post"]["reply"]), (&json!(quoted), &Value::Null));
        assert_eq!(body_of(again.unwrap()).await, first);
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore]
    async fn db_a_reply_slower_than_its_claim_is_not_sent_twice() {
        let s = send_state().await;
        let (board, slug, tid) = send_place(&s.db, "sfs").await;
        let me = sender(&s.db, "sfs").await;
        let key = format!("board:idem:test:reply:{}", fresh_id());
        let send = || {
            let (s, key, slug) = (s.clone(), key.clone(), slug.clone());
            let poster = poster_from(&HeaderMap::new(), Some(&me), false).unwrap().unwrap();
            let ip = format!("10.9.{}.{}", rand::random::<u8>(), rand::random::<u8>());
            tokio::spawn(async move { write_claimed(&s, Some(key), 2, write_reply(s.clone(), slug, "here".into(), poster, ip, false, words("slow").0)).await })
        };
        let mut hold = s.db.begin().await.unwrap();
        sqlx::query("SELECT id FROM boards WHERE id = $1 FOR UPDATE").bind(board).execute(&mut *hold).await.unwrap();
        let first = send();
        tokio::time::sleep(Duration::from_secs(3)).await;
        let mut r = s.redis.clone();
        let held: Option<String> = r.get(&key).await.unwrap();
        let left: i64 = r.ttl(&key).await.unwrap();
        let again = send();
        tokio::time::sleep(Duration::from_millis(300)).await;
        hold.commit().await.unwrap();
        let (first, again) = (first.await.unwrap(), again.await.unwrap());
        let rows = sent_replies(&s.db, tid).await;
        let kept: i64 = r.ttl(&key).await.unwrap();
        let _: () = r.del(&key).await.unwrap();
        drop_send(&s, board, Some(me.id)).await;
        assert_eq!(rows, 1);
        assert_eq!(first.unwrap(), again.unwrap());
        assert_eq!(held.as_deref(), Some(send_once::BUSY));
        assert!((0..=2).contains(&left), "a dead process frees its key: {left}");
        assert!(kept > 23 * 60 * 60, "the answer keeps its day: {kept}");
    }

    const KEPT_TEXTS: [&str; 9] = [
        "one\n\n\n\n\n\ntwo\r\nthree",
        "fn main() {\n\tif x {\n        y();\n    }\n}",
        "\u{1F468}\u{200D}\u{1F469}\u{200D}\u{1F467} \u{2764}\u{FE0F} \u{1F3F4}\u{E0067}\u{E0062}\u{E007F}",
        "\u{0645}\u{0631}\u{062D}\u{0628}\u{0627} \u{200F}(C++)\u{200E} \u{2067}\u{0628}\u{2069}",
        "\u{05E9}\u{05B8}\u{05C1}\u{05DC}\u{05D5}\u{05B9}\u{05DD} \u{202B}\u{05D0}!\u{202C}",
        "\u{0645}\u{06CC}\u{200C}\u{062E}\u{0648}\u{0627}\u{0647}\u{0645}",
        "\u{1797}\u{17B6}\u{179F}\u{17B6}\u{200B}\u{1781}\u{17D2}\u{1798}\u{17C2}\u{179A}",
        "e\u{0301}\u{0302}\u{0303}\u{0304}\u{0305}\u{0306}",
        "  plain words  ",
    ];

    #[tokio::test]
    #[ignore]
    async fn db_blank_or_flipped_replies_are_refused_or_cleaned() {
        let s = send_state().await;
        let (board, slug, _) = send_place(&s.db, "btr").await;
        let send = |text: &str| {
            let (s, slug, body) = (s.clone(), slug.clone(), words(text));
            async move {
                let out = reply(State(s.clone()), send_headers(&fresh_id().to_string()), Path((slug, "here".into())), Me(None), body).await;
                match out {
                    Ok(res) => {
                        let id = body_of(res).await["post"]["id"].as_i64().unwrap();
                        Ok(sqlx::query_scalar::<_, String>("SELECT body FROM board_posts WHERE public_id = $1").bind(id).fetch_one(&s.db).await.unwrap())
                    }
                    Err(e) => Err(code_of(e).await),
                }
            }
        };
        let mut blanks = Vec::new();
        for text in ["\u{200B}", "\u{200B}\u{200D} \u{FEFF}\n", "\u{202E}", "\u{3164}\u{2800}"] {
            blanks.push(send(text).await.map_err(|(status, body)| (status, body["code"].clone())));
        }
        let flipped = send("normal \u{202E}gnp.exe rest \u{202D}of my line").await;
        let mut kept = Vec::new();
        for text in KEPT_TEXTS {
            kept.push(send(text).await);
        }
        drop_send(&s, board, None).await;
        for blank in blanks {
            assert_eq!(blank, Err((StatusCode::BAD_REQUEST, json!("text_empty"))));
        }
        assert_eq!(flipped.unwrap(), "normal gnp.exe rest of my line");
        for (text, got) in KEPT_TEXTS.iter().zip(kept) {
            assert_eq!(got.unwrap(), *text);
        }
    }

    #[tokio::test]
    #[ignore]
    async fn db_blank_or_flipped_titles_are_refused_or_cleaned() {
        let s = send_state().await;
        let (board, slug, _) = send_place(&s.db, "btt").await;
        let mut got = Vec::new();
        for (subject, text) in [("\u{200B}\u{2060}", "op"), ("\u{202E}gnp.exe", "op"), ("\u{05E9}\u{05DC} \u{200F}\u{1F469}\u{200D}\u{1F467}", "\u{200B}")] {
            let key = fresh_id().to_string();
            let headers = send_headers(&key);
            let image = claimable_image(&s.db, &sender_of(&headers, None, Some(&key)).unwrap().hash).await;
            let mut body = words(text);
            body.0.subject = Some(subject.into());
            body.0.image_ids = vec![image.to_string()];
            got.push(match open_thread(State(s.clone()), headers, Path(slug.clone()), Me(None), body).await {
                Ok(res) => {
                    let made = body_of(res).await;
                    Ok((made["thread"]["subject"].as_str().unwrap().to_owned(), made["post"]["text"].as_str().unwrap().to_owned()))
                }
                Err(e) => Err(code_of(e).await.1["code"].clone()),
            });
        }
        drop_send(&s, board, None).await;
        assert_eq!(got[0], Err(json!("bad_subject")));
        assert_eq!(got[1], Ok(("gnp.exe".into(), "op".into())));
        assert_eq!(got[2], Ok(("\u{05E9}\u{05DC} \u{200F}\u{1F469}\u{200D}\u{1F467}".into(), String::new())));
    }

    #[tokio::test]
    #[ignore]
    async fn db_blank_or_flipped_diary_entries_are_refused_or_cleaned() {
        let s = send_state().await;
        let me = sender(&s.db, "btd").await;
        let send = |text: &str| diary_write(State(s.clone()), send_headers("d"), Me(Some(me.clone())), Ok(Json(DiaryBody { body: text.into() })));
        let blank = send("\u{200B}\u{FEFF}").await.map(|res| res.status()).map_err(|e| e.status());
        let flipped = body_of(send("a \u{202E}b").await.unwrap()).await["body"].clone();
        let mut kept = Vec::new();
        for text in KEPT_TEXTS {
            kept.push(body_of(send(text).await.unwrap()).await["body"].clone());
        }
        sqlx::query("DELETE FROM diary_entries WHERE user_id = $1").bind(me.id).execute(&s.db).await.unwrap();
        sqlx::query("DELETE FROM users WHERE id = $1").bind(me.id).execute(&s.db).await.unwrap();
        assert_eq!(blank, Err(StatusCode::BAD_REQUEST));
        assert_eq!(flipped, "a b");
        for (text, got) in KEPT_TEXTS.iter().zip(kept) {
            assert_eq!(got, text.trim());
        }
    }

    struct Carded {
        s: AppState,
        bucket: crate::s3::tests::Bucket,
        board: Uuid,
        slug: String,
    }

    impl Carded {
        async fn new(tag: &str) -> Carded {
            board_keys();
            let mut s = admin_state().await;
            let (bucket, store) = crate::s3::tests::Bucket::open().await;
            s.s3 = store;
            let slug = format!("{tag}{}", std::process::id());
            let board = sqlx::query_scalar("INSERT INTO boards (slug, name, hue, slot_cap, bump_limit, post_max, position) VALUES ($1, $1, 1, 10, 100, 1000, 77) RETURNING id").bind(&slug).fetch_one(&s.db).await.unwrap();
            Carded { s, bucket, board, slug }
        }

        fn place(&self, thread: &str, post: i64) -> Path<(String, String, i64)> {
            Path((self.slug.clone(), thread.into(), post))
        }

        async fn say(&self, thread: Uuid, poster: &str, text: &str) -> i64 {
            sqlx::query("INSERT INTO board_anons (thread_id, poster_hash, anon) VALUES ($1, $2::bytea, $2) ON CONFLICT DO NOTHING").bind(thread).bind(poster.as_bytes()).execute(&self.s.db).await.unwrap_or_default();
            sqlx::query_scalar("INSERT INTO board_posts (thread_id, poster_hash, anon, body) VALUES ($1, $2, 'a1', $3) RETURNING public_id").bind(thread).bind(poster.as_bytes()).bind(text).fetch_one(&self.s.db).await.unwrap()
        }

        async fn card(&self, thread: &str, post: i64) -> Value {
            self.shown(thread, post).await["card"].clone()
        }

        async fn shown(&self, thread: &str, post: i64) -> Value {
            let page = body_of(thread_page(State(self.s.clone()), Path((self.slug.clone(), thread.into())), list_query(None, None)).await.unwrap()).await;
            page["thread"]["posts"].as_array().unwrap().iter().find(|p| p["id"] == json!(post)).unwrap().clone()
        }

        async fn seen(&self, picture: Uuid) -> bool {
            media::access(&self.s.db, Kind::Image, picture, None, false).await.unwrap().is_some()
        }

        async fn left(&self, picture: Uuid) -> bool {
            self.bucket.holds(picture) || self.seen(picture).await
        }

        async fn clear(self) {
            let posts: Vec<Uuid> = sqlx::query_scalar("SELECT p.id FROM board_posts p JOIN board_threads t ON t.id = p.thread_id WHERE t.board_id = $1").bind(self.board).fetch_all(&self.s.db).await.unwrap();
            let mut tx = self.s.db.begin().await.unwrap();
            board_cards::take_off(&mut tx, &posts, None).await.unwrap();
            tx.commit().await.unwrap();
            sqlx::query("DELETE FROM board_post_images WHERE post_id = ANY($1)").bind(&posts).execute(&self.s.db).await.unwrap();
            sqlx::query("DELETE FROM board_post_removals r USING board_threads t WHERE t.id = r.thread_id AND t.board_id = $1").bind(self.board).execute(&self.s.db).await.unwrap();
            drop_boards(&self.s.db, &[self.board]).await;
        }
    }

    #[tokio::test]
    #[ignore]
    async fn db_a_link_in_a_thread_or_a_reply_gets_a_card_named_or_not() {
        let at = Carded::new("cdn").await;
        let name = format!("cdn{}", std::process::id());
        let me = crate::auth::Account { id: crate::auth::tests::row(&at.s.db, &name, None).await, name: name.clone() };
        let link = format!("https://example.com/{name}");
        crate::unfurl::pretend_page(&at.s, &link, Some("the page")).await;
        for who in [Some(me.clone()), None] {
            let mut headers = HeaderMap::new();
            headers.insert(header::COOKIE, HeaderValue::from_str(&format!("board_poster={}", mint_cookie().0)).unwrap());
            headers.insert("x-forwarded-for", HeaderValue::from_str(&format!("2001:db8:{:x}:{:x}::1", rand::random::<u16>(), rand::random::<u16>())).unwrap());
            let hash = poster_from(&headers, who.as_ref(), false).unwrap().unwrap().hash;
            let image: Uuid = sqlx::query_scalar("INSERT INTO chat_images (id, mime, width, height, intended_kind, claim_poster_hash, claim_expires_at) VALUES (gen_random_uuid(), 'image/webp', 9, 9, 'board', $1, now() + interval '5 minutes') RETURNING id")
                .bind(&hash)
                .fetch_one(&at.s.db)
                .await
                .unwrap();
            let Json(mut body) = words(&format!("look {link}"));
            (body.subject, body.image_id) = (Some("with a link".into()), Some(image.to_string()));
            let made: Value = open_thread(State(at.s.clone()), headers.clone(), Path(at.slug.clone()), Me(who.clone()), Json(body)).await.map(|res| axum::body::to_bytes(res.into_body(), usize::MAX)).unwrap().await.map(|b| serde_json::from_slice(&b).unwrap()).unwrap();
            let thread = made["thread"]["slug"].as_str().unwrap().to_owned();
            let said: Value = reply(State(at.s.clone()), headers, Path((at.slug.clone(), thread.clone())), Me(who.clone()), words(&format!("https://youtu.be/jNQXAC9IVRw then {link}"))).await.map(|res| axum::body::to_bytes(res.into_body(), usize::MAX)).unwrap().await.map(|b| serde_json::from_slice(&b).unwrap()).unwrap();
            for post in [made["post"]["id"].as_i64().unwrap(), said["post"]["id"].as_i64().unwrap()] {
                assert_eq!(at.card(&thread, post).await, Value::Null, "the post is there before its card");
                let jobs = board_cards::tests::queued(&at.s, post).await;
                assert_eq!(jobs.len(), 1);
                assert!(!jobs[0].contains(&name) && !jobs[0].contains(&hex_of(&hash)) && !jobs[0].contains("2001"), "{jobs:?}");
                board_cards::tests::try_now(&at.s, post).await;
                assert_eq!(at.card(&thread, post).await, json!({ "url": link, "title": "the page" }));
            }
        }
        at.s.redis.clone().del::<_, ()>(format!("unfurl:page:{}", media::sha256_hex(link.as_bytes()))).await.unwrap();
        let s = at.s.clone();
        at.clear().await;
        sqlx::query("DELETE FROM users WHERE id = $1").bind(me.id).execute(&s.db).await.unwrap();
    }

    #[tokio::test]
    #[ignore]
    async fn db_a_deleted_post_takes_its_card_and_picture_along() {
        let at = Carded::new("cdd").await;
        let tid = card_thread(&at.s.db, at.board, "kept", false, false, 1.0).await;
        let (post, old, stays) = (at.say(tid, "p1", "one").await, at.say(tid, "p1", "two").await, at.say(tid, "p1", "three").await);
        let mut pictures = Vec::new();
        for post in [post, old, stays] {
            let card = board_cards::tests::drawn(9);
            let weight = card.bytes.len() as i32;
            let (kept, picture) = board_cards::tests::put_card(&at.s, post, Part::Card, Some(card)).await;
            assert!(kept && at.seen(picture.unwrap()).await && at.bucket.holds(picture.unwrap()));
            assert_eq!(sqlx::query_scalar::<_, Option<i32>>("SELECT bytes FROM chat_images WHERE id = $1").bind(picture).fetch_one(&at.s.db).await.unwrap(), Some(weight));
            assert_eq!(at.card("kept", post).await["image"], json!({ "id": picture.unwrap(), "width": 60, "height": 40 }));
            pictures.push(picture.unwrap());
        }
        let (kept, still) = board_cards::tests::put_card(&at.s, post, Part::Still, Some(board_cards::tests::drawn(8))).await;
        assert!(kept && at.seen(still.unwrap()).await, "a post has a card and a video's still");
        assert_eq!(at.shown("kept", post).await["still"], json!({ "url": "https://youtu.be/jNQXAC9IVRw", "image": { "id": still.unwrap(), "width": 60, "height": 40 } }));
        assert!(media::on_a_board(&at.s.db, Kind::Image, pictures[0]).await.unwrap());
        assert!(!board_cards::tests::put_card(&at.s, post, Part::Card, None).await.0, "a post has one card");

        delete_post(State(at.s.clone()), ops(), at.place("kept", post)).await.unwrap();
        assert!(!at.left(pictures[0]).await && !at.left(still.unwrap()).await, "a mod removed the post");

        sqlx::query("DELETE FROM board_posts WHERE public_id = $1").bind(old).execute(&at.s.db).await.unwrap();
        board_cards::tests::sweep_now(&at.s).await;
        assert!(!at.left(pictures[1]).await, "a version without cards removed the post");

        let (kept, late) = board_cards::tests::put_card_late(&at.s, &at.slug, Some(board_cards::tests::drawn(3))).await;
        assert!(!kept && !at.left(late.unwrap()).await, "the post was gone before its card came");

        admin_thread_close(State(at.s.clone()), ops(), Path((at.slug.clone(), "kept".into()))).await.unwrap();
        board_cards::tests::sweep_now(&at.s).await;
        assert_eq!(at.card("kept", stays).await["image"]["id"], json!(pictures[2]), "a closed thread is still read, with its pictures");
        assert!(at.seen(pictures[2]).await);

        admin_upload_take_down(State(at.s.clone()), ops(), Path(pictures[2])).await.unwrap();
        let card = at.card("kept", stays).await;
        assert_eq!((card["title"].clone(), card.get("image").cloned()), (json!("a story"), None), "a picture taken down leaves the card without it");
        at.clear().await;
    }

    #[tokio::test]
    #[ignore]
    async fn db_who_deletes_a_post_hides_its_card_for_good() {
        let at = Carded::new("cdh").await;
        let tid = card_thread(&at.s.db, at.board, "kept", false, false, 1.0).await;
        let post = at.say(tid, "p1", "https://example.com/hidden").await;
        let (_, picture) = board_cards::tests::put_card(&at.s, post, Part::Card, Some(board_cards::tests::drawn(5))).await;
        let (_, still) = board_cards::tests::put_card(&at.s, post, Part::Still, Some(board_cards::tests::drawn(6))).await;
        let refused = hide_card(State(at.s.clone()), HeaderMap::new(), at.place("kept", post)).await.unwrap_err();
        assert_eq!(refused.status(), StatusCode::FORBIDDEN);
        for (headers, may) in [(HeaderMap::new(), false), (ops(), true)] {
            let own = body_of(mine(State(at.s.clone()), headers, Path((at.slug.clone(), "kept".into())), Me(None)).await.unwrap()).await;
            assert_eq!(own["hidesCards"], json!(may));
        }
        assert!(at.card("kept", post).await["image"].is_object());

        assert_eq!(hide_card(State(at.s.clone()), ops(), at.place("kept", post)).await.unwrap().status(), StatusCode::NO_CONTENT);
        assert_eq!(at.card("kept", post).await, Value::Null);
        assert!(!at.left(picture.unwrap()).await);
        assert_eq!(at.shown("kept", post).await["still"]["image"]["id"], json!(still.unwrap()), "the video keeps its still");
        assert!(!board_cards::tests::put_card(&at.s, post, Part::Card, None).await.0, "a late job brings nothing back");
        assert_eq!(board_cards::tests::read_again(&at.s, tid).await, 0, "reading the thread does not ask again");
        hide_card(State(at.s.clone()), ops(), at.place("kept", post)).await.unwrap();
        assert_eq!(hide_card(State(at.s.clone()), ops(), at.place("kept", 1)).await.unwrap_err().status(), StatusCode::NOT_FOUND);
        at.clear().await;
    }

    #[tokio::test]
    #[ignore]
    async fn db_older_posts_are_tried_once_and_a_few_at_a_time() {
        let at = Carded::new("cdo").await;
        let tid = card_thread(&at.s.db, at.board, "kept", false, false, 1.0).await;
        let mut posts = Vec::new();
        for n in 0..5 {
            at.say(tid, "p1", "no link here").await;
            at.say(tid, "p1", "a video file https://example.com/clip.mp4").await;
            posts.push(at.say(tid, "p1", &format!("https://example.com/old/{n}")).await);
        }
        assert_eq!(board_cards::tests::read_at_once(&at.s, tid).await, 3);
        assert_eq!(board_cards::tests::read_at_once(&at.s, tid).await, 0, "not again within seconds");
        assert_eq!(board_cards::tests::read_again(&at.s, tid).await, 2);
        assert_eq!(board_cards::tests::read_again(&at.s, tid).await, 0, "each is tried once");
        for post in &posts {
            assert_eq!(board_cards::tests::queued(&at.s, *post).await.len(), 1);
        }
        crate::unfurl::pretend_page(&at.s, "https://example.com/old/0", None).await;
        board_cards::tests::try_now(&at.s, posts[0]).await;
        assert!(board_cards::tests::tried_for(&at.s, posts[0]).await > 80_000, "a page without a card is left alone for a day");
        assert_eq!(at.card("kept", posts[0]).await, Value::Null);

        let video = format!("https://vimeo.com/{}", 7_000_000_000 + i64::from(std::process::id()));
        let both = at.say(tid, "p1", &format!("{video} https://example.com/old/1")).await;
        crate::unfurl::pretend_page(&at.s, &video, None).await;
        crate::unfurl::pretend_page(&at.s, "https://example.com/old/1", Some("the page")).await;
        assert_eq!(board_cards::tests::read_again(&at.s, tid).await, 1);
        assert_eq!(board_cards::tests::queued(&at.s, both).await.len(), 1, "a card and a still are one job");
        board_cards::tests::try_now(&at.s, both).await;
        let shown = at.shown("kept", both).await;
        assert_eq!((shown["card"]["title"].clone(), shown.get("still")), (json!("the page"), None), "a video without a picture keeps its plain tile");
        assert_eq!(board_cards::tests::read_again(&at.s, tid).await, 0, "its still is not asked for again the same day");
        let bodies: Vec<String> = sqlx::query_scalar("SELECT body FROM board_posts WHERE thread_id = $1 AND body LIKE '%old/0'").bind(tid).fetch_all(&at.s.db).await.unwrap();
        assert_eq!(bodies, ["https://example.com/old/0"], "the post itself is not changed");
        at.clear().await;
    }

    #[tokio::test]
    #[ignore]
    async fn db_a_card_whose_job_was_lost_is_tried_again_after_minutes() {
        let at = Carded::new("cdj").await;
        let tid = card_thread(&at.s.db, at.board, "kept", false, false, 1.0).await;
        let link = format!("https://example.com/lost/{}", at.slug);
        let post = at.say(tid, "p1", &link).await;
        assert_eq!(board_cards::tests::read_again(&at.s, tid).await, 1);
        assert_eq!(board_cards::tests::queued(&at.s, post).await.len(), 1, "the job is taken and its api stops");
        board_cards::tests::minutes_pass(&at.s, post, 2).await;
        assert_eq!(board_cards::tests::read_again(&at.s, tid).await, 0, "the first job may still be at work");
        board_cards::tests::minutes_pass(&at.s, post, 4).await;
        assert_eq!(board_cards::tests::read_again(&at.s, tid).await, 1, "a lost job is followed by a second one");
        assert_eq!(board_cards::tests::queued(&at.s, post).await.len(), 1);

        crate::unfurl::pretend_page(&at.s, &link, Some("words the database refuses \0")).await;
        board_cards::tests::try_now(&at.s, post).await;
        assert_eq!(at.card("kept", post).await, Value::Null);
        board_cards::tests::minutes_pass(&at.s, post, 6).await;
        assert_eq!(board_cards::tests::read_again(&at.s, tid).await, 1, "a card that was not stored is tried again");
        assert_eq!(board_cards::tests::queued(&at.s, post).await.len(), 1);
        crate::unfurl::pretend_page(&at.s, &link, Some("the page")).await;
        board_cards::tests::try_now(&at.s, post).await;
        assert_eq!(at.card("kept", post).await["title"], json!("the page"));
        assert!(board_cards::tests::tried_for(&at.s, post).await > 80_000);
        at.clear().await;
    }

    #[tokio::test]
    #[ignore]
    async fn db_a_site_is_not_asked_more_often_because_jobs_are_lost() {
        let at = Carded::new("cdm").await;
        let tid = card_thread(&at.s.db, at.board, "kept", false, false, 1.0).await;
        let long = Duration::from_secs(25);
        let slow = at.say(tid, "p1", &format!("https://example.com/slow/{}", at.slug)).await;
        assert_eq!(board_cards::tests::read_again(&at.s, tid).await, 1);
        board_cards::tests::queued(&at.s, slow).await;
        board_cards::tests::try_queued(&at.s, slow, 0, Duration::ZERO).await;
        assert!(board_cards::tests::tried_for(&at.s, slow).await > 80_000, "a site that is too slow is left alone for a day");

        let lost = at.say(tid, "p1", &format!("https://example.com/often/{}", at.slug)).await;
        for _ in 0..3 {
            assert_eq!(board_cards::tests::read_again(&at.s, tid).await, 1);
            board_cards::tests::queued(&at.s, lost).await;
            assert!((151..=300).contains(&board_cards::tests::tried_for(&at.s, lost).await), "longer than a job can wait and work");
            board_cards::tests::minutes_pass(&at.s, lost, 6).await;
        }
        assert_eq!(board_cards::tests::read_again(&at.s, tid).await, 1);
        board_cards::tests::queued(&at.s, lost).await;
        assert!(board_cards::tests::tried_for(&at.s, lost).await > 80_000, "a job that is lost each time waits for a day");

        let late = at.say(tid, "p1", &format!("https://example.com/late/{}", at.slug)).await;
        assert_eq!(board_cards::tests::read_again(&at.s, tid).await, 1);
        board_cards::tests::queued(&at.s, late).await;
        board_cards::tests::try_queued(&at.s, late, 400, long).await;
        assert!(board_cards::tests::tried_for(&at.s, late).await > 60, "the mark is the one of a newer job");
        board_cards::tests::try_queued(&at.s, late, 130, long).await;
        assert!((1..=60).contains(&board_cards::tests::tried_for(&at.s, late).await), "a job that waited too long is tried again in a minute");
        at.clear().await;
    }

    #[tokio::test]
    #[ignore]
    async fn db_cards_are_limited_by_poster_by_address_and_for_all_boards() {
        let mut at = Carded::new("cdl").await;
        let own = std::env::var("REDIS_URL").unwrap_or_else(|_| "redis://127.0.0.1:6379/15".into());
        at.s.redis = crate::connect_redis(&format!("{}/14", own.trim_end_matches(|c: char| c.is_ascii_digit()).trim_end_matches('/'))).await;
        let mut r = at.s.redis.clone();
        let ip = format!("2001:db8:{:x}:{:x}::1", rand::random::<u16>(), rand::random::<u16>());
        let (own_ip, all, link) = (format!("rl:unfurl:board:ip:{}", crate::ratelimit::counted_as(&ip)), "rl:unfurl:boards", "https://example.com/limits");
        r.del::<_, ()>(all).await.unwrap();
        crate::unfurl::pretend_page(&at.s, link, Some("the page")).await;
        let tid = card_thread(&at.s.db, at.board, "kept", false, false, 1.0).await;
        let poster = format!("poster-{}", std::process::id());
        let mut made = Vec::new();
        for _ in 0..21 {
            let post = at.say(tid, &poster, link).await;
            board_cards::of_a_new_post(&at.s, post, link, &ip).await;
            made.push((post, board_cards::tests::queued(&at.s, post).await.len()));
        }
        assert!(made[..20].iter().all(|(_, jobs)| *jobs == 1));
        assert_eq!(made[20].1, 0, "one past the limit of an address");
        r.del::<_, ()>(&own_ip).await.unwrap();
        board_cards::of_a_new_post(&at.s, made[20].0, link, &ip).await;
        for (post, _) in &made {
            board_cards::tests::try_now(&at.s, *post).await;
        }
        assert_ne!(at.card("kept", made[19].0).await, Value::Null);
        assert_eq!(at.card("kept", made[20].0).await, Value::Null, "one past the limit of a poster");
        assert!(board_cards::tests::tried_for(&at.s, made[20].0).await <= 60, "it may be tried again in a minute");
        r.set_ex::<_, _, ()>(all, 60, 60).await.unwrap();
        let other = at.say(tid, "somebody else", link).await;
        board_cards::tests::try_now(&at.s, other).await;
        assert_eq!(at.card("kept", other).await, Value::Null, "all boards together have a limit");
        r.del::<_, ()>(all).await.unwrap();
        board_cards::tests::try_now(&at.s, other).await;
        assert_ne!(at.card("kept", other).await, Value::Null);
        at.clear().await;
    }

    fn film(tag: &str, n: usize) -> String {
        format!("https://youtu.be/{tag}{:0>width$}", n, width = 11 - tag.len())
    }

    fn page(tag: &str, n: usize) -> String {
        format!("https://news.stand-in.example/{tag}/{n}")
    }

    async fn unfurl_minute_passes(s: &AppState) {
        s.redis.clone().del::<_, ()>(&["rl:unfurl:boards", "rl:unfurl:boards:more"]).await.unwrap();
    }

    fn tag_of(kind: &str) -> String {
        format!("{kind}{:04x}", rand::random::<u16>())
    }

    impl Carded {
        async fn since(&self) -> String {
            let newest: redis::streams::StreamRangeReply = redis::AsyncCommands::xrevrange_count(&mut self.s.redis.clone(), crate::presence::EVENTS_KEY, "+", "-", 1).await.unwrap();
            newest.ids.first().map_or_else(|| "0".into(), |e| e.id.clone())
        }

        async fn told(&self, since: &str) -> Vec<Value> {
            let heard: redis::streams::StreamRangeReply = redis::AsyncCommands::xrange(&mut self.s.redis.clone(), crate::presence::EVENTS_KEY, format!("({since}"), "+").await.unwrap();
            let field = |e: &redis::streams::StreamId, name: &str| e.get::<String>(name).unwrap_or_default();
            heard.ids.iter().filter(|e| field(e, "type") == "board_post_card" && field(e, "board") == self.slug).map(|e| serde_json::from_str(&field(e, "data")).unwrap()).collect()
        }

        async fn links(&self, post: i64) -> Vec<Value> {
            self.shown("kept", post).await["links"].as_array().cloned().unwrap_or_default()
        }

        async fn pictures(&self, post: i64) -> Vec<Uuid> {
            self.links(post).await.iter().filter_map(|link| link["image"]["id"].as_str()?.parse().ok()).collect()
        }

        async fn thread(&self) -> Uuid {
            card_thread(&self.s.db, self.board, "kept", false, false, 1.0).await
        }
    }

    fn ats(links: &[Value]) -> Vec<u64> {
        links.iter().map(|link| link["at"].as_u64().unwrap()).collect()
    }

    #[tokio::test]
    #[ignore]
    async fn db_every_link_of_a_post_gets_its_own_picture_and_words() {
        let at = Carded::new("cla").await;
        let tid = at.thread().await;
        for (n, turns) in [(1, 1), (2, 1), (16, 4), (20, 4)] {
            unfurl_minute_passes(&at.s).await;
            let tag = tag_of("a");
            let all: Vec<String> = (0..n).map(|i| if i % 3 == 2 { page(&tag, i) } else { film(&tag, i) }).collect();
            let post = at.say(tid, &tag, &format!("{} and once more {}", all.join(" "), all.join("\n"))).await;
            let since = at.since().await;
            assert_eq!(board_cards::tests::work_off(&at.s, post).await, turns, "{n} links");
            let links = at.links(post).await;
            let kept = n.min(16);
            assert_eq!(links.iter().map(|link| link["url"].as_str().unwrap()).collect::<Vec<_>>(), all[..kept], "in the order of the post");
            assert_eq!(ats(&links), (0..kept as u64).collect::<Vec<_>>());
            for (i, link) in links.iter().enumerate() {
                let words = if i % 3 == 2 { format!("page {tag}/{i}") } else { format!("film {}", &all[i][17..]) };
                assert_eq!(link["title"], json!(words));
                assert_eq!(crate::stand_in_sites::asked(if i % 3 == 2 { &all[i] } else { &all[i][17..] }), if i % 3 == 2 { 1 } else { 2 }, "each site is asked once");
            }
            let pictures: HashSet<Uuid> = at.pictures(post).await.into_iter().collect();
            assert_eq!(pictures.len(), kept, "each has its own picture");
            let shas: i64 = sqlx::query_scalar("SELECT count(DISTINCT sha256) FROM chat_images WHERE id = ANY($1)").bind(pictures.into_iter().collect::<Vec<_>>()).fetch_one(&at.s.db).await.unwrap();
            assert_eq!(shas as usize, kept);
            let shown = at.shown("kept", post).await;
            assert_eq!(shown["still"]["url"], json!(all[0]));
            assert_eq!(shown.get("card").map(|card| card["url"].clone()), all.get(2).map(|url| json!(url)));
            let mut told = at.told(&since).await;
            told.sort_by_key(|event| event["at"].as_u64());
            assert_eq!(ats(&told), ats(&links));
            for (event, link) in told.iter().zip(&links) {
                let mut card = event["card"].clone();
                card["at"] = event["at"].clone();
                assert_eq!((&event["url"], &card), (&link["url"], link));
                let part = match &link["url"] {
                    url if *url == shown["still"]["url"] => "still",
                    url if *url == shown["card"]["url"] => "card",
                    _ => "link",
                };
                assert_eq!(event["part"], json!(part));
            }
            for url in &all[kept..] {
                assert_eq!(crate::stand_in_sites::asked(&url[url.len() - 7..]), 0, "past 16 a link is only its words");
            }
        }
        at.clear().await;
    }

    #[tokio::test]
    #[ignore]
    async fn db_a_site_that_fails_or_is_slow_holds_no_other_link_back() {
        let at = Carded::new("clf").await;
        let tid = at.thread().await;
        unfurl_minute_passes(&at.s).await;
        let tag = tag_of("f");
        let all = [film(&tag, 0), format!("https://news.stand-in.example/{tag}/slow"), film("down", rand::random::<u16>().into()), page(&tag, 3), page(&tag, 4), format!("https://news.stand-in.example/{tag}/plain"), film(&tag, 6)];
        let post = at.say(tid, &tag, &all.join(" ")).await;
        let worker = tokio::spawn({
            let s = at.s.clone();
            async move { board_cards::tests::work_off(&s, post).await }
        });
        while ats(&at.links(post).await) != [0, 3] {
            assert!(!worker.is_finished(), "what is ready is stored before the slow one is done: {:?}", at.links(post).await);
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        assert_eq!(worker.await.unwrap(), 2);
        assert_eq!(ats(&at.links(post).await), [0, 3, 4, 6], "a link without a card keeps its place free");
        assert_eq!(at.card("kept", post).await, Value::Null, "the first page gave none");
        assert!(board_cards::tests::tried_for(&at.s, post).await > 80_000);
        assert_eq!(board_cards::tests::read_again(&at.s, tid).await, 0);
        board_cards::tests::try_now(&at.s, post).await;
        for quiet in [all[1].as_str(), &all[2][17..], all[5].as_str()] {
            assert!(crate::stand_in_sites::asked(quiet) <= 2, "{quiet} is not asked again the same day");
        }
        assert_eq!(crate::stand_in_sites::asked(&all[1]), 1);
        at.clear().await;
    }

    #[tokio::test]
    #[ignore]
    async fn db_a_known_bad_picture_of_any_link_is_left_out() {
        let at = Carded::new("clb").await;
        let tid = at.thread().await;
        unfurl_minute_passes(&at.s).await;
        let tag = tag_of("b");
        let all = [film(&tag, 0), film(&tag, 1), page(&tag, 2), page(&tag, 3)];
        for name in [all[1][17..].to_owned(), format!("{tag}/3")] {
            let sha = media::sha256_hex(&crate::unfurl::shrink(&crate::stand_in_sites::drawn(&name)).unwrap().bytes);
            sqlx::query("INSERT INTO uploads (kind, uploader_name, sha256, bytes, mime, categories, status) VALUES ('board_card', $1, $2, 1, 'image/webp', '{\"sexual/minors\": true}', 'rejected')").bind(&tag).bind(sha).execute(&at.s.db).await.unwrap();
        }
        let post = at.say(tid, &tag, &all.join(" ")).await;
        board_cards::tests::work_off(&at.s, post).await;
        let links = at.links(post).await;
        sqlx::query("DELETE FROM uploads WHERE uploader_name = $1").bind(&tag).execute(&at.s.db).await.unwrap();
        assert_eq!(links.iter().map(|link| (link["at"].as_u64().unwrap(), link["image"].is_object())).collect::<Vec<_>>(), [(0, true), (2, true), (3, false)], "a video has no tile of its own then, a page keeps its words");
        at.clear().await;
    }

    #[tokio::test]
    #[ignore]
    async fn db_hiding_a_link_hides_that_one_for_good() {
        let at = Carded::new("clh").await;
        let tid = at.thread().await;
        unfurl_minute_passes(&at.s).await;
        let tag = tag_of("h");
        let all = [film(&tag, 0), film(&tag, 1), page(&tag, 2), page(&tag, 3)];
        let post = at.say(tid, &tag, &all.join(" ")).await;
        board_cards::tests::work_off(&at.s, post).await;
        let pictures = at.pictures(post).await;
        let hide = |headers: HeaderMap, url: &str| hide_link(State(at.s.clone()), headers, at.place("kept", post), Json(LinkBody { url: url.into() }));
        assert_eq!(hide(HeaderMap::new(), &all[1]).await.unwrap_err().status(), StatusCode::FORBIDDEN);
        assert_eq!(hide(ops(), "https://example.com/elsewhere").await.unwrap_err().status(), StatusCode::NOT_FOUND);
        let hidden = |links: &[Value]| links.iter().map(|link| link["hidden"] == json!(true)).collect::<Vec<_>>();
        for (i, url) in all.iter().enumerate() {
            let since = at.since().await;
            if i == 2 {
                hide_card(State(at.s.clone()), ops(), at.place("kept", post)).await.unwrap();
            } else {
                hide(ops(), url).await.unwrap();
            }
            let links = at.links(post).await;
            assert_eq!(hidden(&links), (0..4).map(|n| n <= i).collect::<Vec<_>>(), "only that one");
            assert_eq!(links[i], json!({ "at": i, "url": url, "hidden": true }));
            let told = at.told(&since).await;
            assert_eq!((told.len(), &told[0]["at"], &told[0]["url"], &told[0]["card"]), (1, &json!(i), &json!(url), &Value::Null));
            for (n, picture) in pictures.iter().enumerate() {
                assert_eq!(at.left(*picture).await, n > i);
            }
            assert!(!board_cards::tests::put_link_late(&at.s, post, url).await, "a late job brings nothing back");
        }
        let shown = at.shown("kept", post).await;
        assert_eq!((shown.get("card"), shown.get("still")), (None, None));
        assert_eq!(board_cards::tests::read_again(&at.s, tid).await, 0);
        hide(ops(), &all[1]).await.unwrap();
        at.clear().await;
    }

    #[tokio::test]
    #[ignore]
    async fn db_an_older_version_reads_and_deletes_a_post_with_many_links() {
        let at = Carded::new("clo").await;
        let tid = at.thread().await;
        unfurl_minute_passes(&at.s).await;
        let tag = tag_of("o");
        let all: Vec<String> = (0..6).map(|i| if i % 3 == 2 { page(&tag, i) } else { film(&tag, i) }).collect();
        let (here, there) = (at.say(tid, &tag, &all.join(" ")).await, at.say(tid, &tag, &all.join(" ")).await);
        board_cards::tests::work_off(&at.s, here).await;
        board_cards::tests::work_off(&at.s, there).await;
        let pictures = (at.pictures(here).await, at.pictures(there).await);
        assert_eq!((pictures.0.len(), pictures.1.len()), (6, 6));
        let id: Uuid = sqlx::query_scalar("SELECT id FROM board_posts WHERE public_id = $1").bind(there).fetch_one(&at.s.db).await.unwrap();
        let old: Vec<(String, Value, Option<Uuid>)> = sqlx::query_as(
            "SELECT c.part, c.card, i.id FROM board_post_cards c
             LEFT JOIN chat_images i ON i.id = c.image_id AND i.posted_at IS NOT NULL AND NOT EXISTS (SELECT 1 FROM media_removed r WHERE r.id = i.id)
             WHERE c.post_id = $1 AND NOT c.hidden AND c.card IS NOT NULL",
        )
        .bind(id)
        .fetch_all(&at.s.db)
        .await
        .unwrap();
        let own = at.shown("kept", there).await;
        for (part, card, picture) in &old {
            serde_json::from_value::<crate::unfurl::Embed>(card.clone()).unwrap();
            if part == "card" || part == "still" {
                assert_eq!((&own[part]["url"], &own[part]["image"]["id"]), (&card["url"], &json!(picture)), "the two it knows are the same as before");
            } else {
                assert!(part.starts_with("link:") && own.get(part).is_none(), "{part} is no field of a post");
            }
        }
        assert_eq!(old.iter().filter(|(part, ..)| part == "card" || part == "still").count(), 2);

        delete_post(State(at.s.clone()), ops(), at.place("kept", here)).await.unwrap();
        sqlx::query("DELETE FROM board_posts WHERE public_id = $1").bind(there).execute(&at.s.db).await.unwrap();
        board_cards::tests::sweep_now(&at.s).await;
        for picture in pictures.0.iter().chain(&pictures.1) {
            assert!(!at.left(*picture).await, "all pictures go with the post");
        }
        let rows: i64 = sqlx::query_scalar("SELECT count(*) FROM board_post_cards WHERE post_id = $1").bind(id).fetch_one(&at.s.db).await.unwrap();
        assert_eq!(rows, 0);
        at.clear().await;
    }

    #[tokio::test]
    #[ignore]
    async fn db_many_links_take_nothing_from_the_first_ones_of_others() {
        let mut at = Carded::new("clm").await;
        let own = std::env::var("REDIS_URL").unwrap_or_else(|_| "redis://127.0.0.1:6379/15".into());
        at.s.redis = crate::connect_redis(&format!("{}/13", own.trim_end_matches(|c: char| c.is_ascii_digit()).trim_end_matches('/'))).await;
        let mut r = at.s.redis.clone();
        unfurl_minute_passes(&at.s).await;
        let tid = at.thread().await;
        let many = |tag: &str| (0..16).map(|i| if i == 5 { page(tag, i) } else { film(tag, i) }).collect::<Vec<_>>().join(" ");
        let (one, two, who) = (tag_of("m"), tag_of("n"), tag_of("who"));
        let first = at.say(tid, &who, &many(&one)).await;
        let second = at.say(tid, &who, &many(&two)).await;
        board_cards::tests::work_off(&at.s, first).await;
        assert_eq!(at.links(first).await.len(), 16, "one post of 16 links fits in a minute");
        board_cards::tests::work_off(&at.s, second).await;
        assert_eq!(ats(&at.links(second).await), [0, 1, 2, 3, 4, 5, 6, 7], "the first two, then what is left of a poster's 20");
        assert!((1..=60).contains(&board_cards::tests::tried_for(&at.s, second).await), "it may be tried again in a minute");
        assert_eq!(r.get::<_, i64>("rl:unfurl:boards").await.unwrap(), 4, "everybody's minute has lost the first two of each post only");

        r.set_ex::<_, _, ()>("rl:unfurl:boards:more", 60, 60).await.unwrap();
        let (tag, other) = (tag_of("k"), tag_of("other"));
        let post = at.say(tid, &other, &many(&tag)).await;
        board_cards::tests::work_off(&at.s, post).await;
        assert_eq!(ats(&at.links(post).await), [0, 5], "somebody else still gets a card and a still");
        unfurl_minute_passes(&at.s).await;
        board_cards::tests::minutes_pass(&at.s, post, 2).await;
        assert_eq!(board_cards::tests::read_again(&at.s, tid).await, 1);
        board_cards::tests::work_off(&at.s, post).await;
        assert_eq!(at.links(post).await.len(), 16, "the rest comes later");
        assert_eq!(crate::stand_in_sites::asked(&page(&tag, 5)), 1);
        at.clear().await;
    }

    #[tokio::test]
    #[ignore]
    async fn db_older_posts_get_the_links_they_miss() {
        let at = Carded::new("clp").await;
        let tid = at.thread().await;
        unfurl_minute_passes(&at.s).await;
        let tag = tag_of("p");
        let mut posts = Vec::new();
        for n in 0..4 {
            let (still, card) = (film(&tag, n * 10), page(&tag, n * 10 + 1));
            let post = at.say(tid, &format!("{tag}{n}"), &format!("{still} {card} {} {}", film(&tag, n * 10 + 2), page(&tag, n * 10 + 3))).await;
            for (part, url) in [("still", &still), ("card", &card)] {
                sqlx::query("INSERT INTO board_post_cards (post_id, part, card) SELECT id, $2, $3 FROM board_posts WHERE public_id = $1").bind(post).bind(part).bind(json!({ "url": url, "title": "from before" })).execute(&at.s.db).await.unwrap();
            }
            at.s.redis.clone().set_ex::<_, _, ()>(format!("unfurl:post:{post}"), 1, 86_400).await.unwrap();
            posts.push((post, still, card));
        }
        assert_eq!(board_cards::tests::read_at_once(&at.s, tid).await, 3);
        assert_eq!(board_cards::tests::read_at_once(&at.s, tid).await, 0, "not again within seconds");
        assert_eq!(board_cards::tests::read_again(&at.s, tid).await, 1);
        assert_eq!(board_cards::tests::read_again(&at.s, tid).await, 0);
        for (post, still, card) in &posts {
            board_cards::tests::queued(&at.s, *post).await;
            board_cards::tests::work_off(&at.s, *post).await;
            let links = at.links(*post).await;
            assert_eq!(ats(&links), [0, 1, 2, 3]);
            assert_eq!(links.iter().map(|link| link["title"] == json!("from before")).collect::<Vec<_>>(), [true, true, false, false]);
            assert_eq!((crate::stand_in_sites::asked(&still[17..]), crate::stand_in_sites::asked(card)), (0, 0), "what is there is not asked for again");
        }
        at.clear().await;
    }
}
