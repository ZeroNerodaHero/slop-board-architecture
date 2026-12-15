use std::time::{Duration, Instant};

use axum::extract::rejection::JsonRejection;
use axum::extract::{Path, State};
use axum::http::{HeaderMap, StatusCode};
use axum::routing::{get, post};
use axum::{Json, Router};
use chrono::{DateTime, Utc};
use rand::rngs::OsRng;
use rand::RngCore;
use serde::Deserialize;
use serde_json::{json, Value};
use uuid::Uuid;

use crate::auth::{Account, Me};
use crate::media::{self, Kind, Place};
use crate::moderate;
use crate::{ApiError, ApiResult, AppState};

const SUBJECT_MAX: usize = 80;
const THREAD_WAIT_DAYS: i64 = 3;
const THREADS_PER_WINDOW: i64 = 4;
const REPLIES_PER_WINDOW: i64 = 20;
const WINDOW_SECS: i64 = 600;
const FEED_LIMIT: i64 = 40;
const NEWS_KEEP: usize = 4;
const NEWS_TTL: Duration = Duration::from_secs(60);
const BLOG_FALLBACK: &str = "https://blog.nodentity.xyz";

pub(crate) fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/boards", get(list))
        .route("/api/boards/feed", get(feed))
        .route("/api/boards/news", get(news))
        .route("/api/boards/{slug}", get(board))
        .route("/api/boards/{slug}/archive", get(archive))
        .route("/api/boards/{slug}/threads", post(open_thread))
        .route("/api/boards/{slug}/threads/{thread}", get(thread))
        .route("/api/boards/{slug}/threads/{thread}/replies", post(reply))
}

fn off() -> ApiError {
    ApiError::new(StatusCode::NOT_FOUND, "no such route")
}

fn on(s: &AppState) -> Result<(), ApiError> {
    if s.boards_enabled {
        Ok(())
    } else {
        Err(off())
    }
}

pub(crate) fn old_enough(created: DateTime<Utc>, now: DateTime<Utc>) -> bool {
    now.signed_duration_since(created) >= chrono::Duration::days(THREAD_WAIT_DAYS)
}

pub(crate) fn bumps(count: i32, limit: i32) -> bool {
    count < limit
}

pub(crate) fn closes_at_end(auto_archive: bool, count: i32, limit: i32) -> bool {
    auto_archive && count >= limit
}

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
        if out.len() >= 40 {
            break;
        }
    }
    let out = out.trim_matches('-').to_owned();
    if out.is_empty() {
        "thread".to_owned()
    } else {
        out
    }
}

fn suffix() -> String {
    let mut bytes = [0u8; 4];
    OsRng.fill_bytes(&mut bytes);
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn clean_line(
    raw: &str,
    max: usize,
    empty: &'static str,
    long: &'static str,
) -> Result<String, ApiError> {
    let text: String = raw
        .chars()
        .filter(|c| !c.is_control())
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    if text.is_empty() {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, empty));
    }
    if text.chars().count() > max {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, long));
    }
    Ok(text)
}

fn clean_body(raw: &str, max: usize) -> Result<String, ApiError> {
    let text = raw
        .replace('\r', "")
        .chars()
        .filter(|c| *c == '\n' || !c.is_control())
        .collect::<String>();
    let text = text.trim().to_owned();
    if text.is_empty() {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "post is empty"));
    }
    if text.chars().count() > max {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "post is too long"));
    }
    Ok(text)
}

struct BoardRow {
    id: Uuid,
    slug: String,
    name: String,
    description: String,
    belong: String,
    dont: String,
    note: String,
    slot_cap: i32,
    bump_limit: i32,
    post_max: i32,
    images: bool,
    strict_sfw: bool,
    auto_archive: bool,
    site_mods_only: bool,
}

fn board_json(b: &BoardRow, threads: i64, archived: i64) -> Value {
    json!({
        "slug": b.slug,
        "name": b.name,
        "description": b.description,
        "belong": b.belong,
        "dont": b.dont,
        "note": b.note,
        "slots": b.slot_cap,
        "bump_limit": b.bump_limit,
        "post_max": b.post_max,
        "images": b.images,
        "strict_sfw": b.strict_sfw,
        "auto_archive": b.auto_archive,
        "site_mods_only": b.site_mods_only,
        "threads": threads,
        "archived": archived,
    })
}

async fn load_board(db: &sqlx::PgPool, slug: &str) -> Result<BoardRow, ApiError> {
    let slug = slug.trim().to_ascii_lowercase();
    let row: Option<(Uuid, String, String, String, String, String, String, i32, i32, i32, bool, bool, bool, bool)> = sqlx::query_as(
        "SELECT id, slug, name, description, belong, dont, note, slot_cap, bump_limit, post_max, images, strict_sfw, auto_archive, site_mods_only
         FROM boards WHERE slug = $1",
    )
    .bind(&slug)
    .fetch_optional(db)
    .await?;
    let Some(row) = row else {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "no such board"));
    };
    Ok(BoardRow {
        id: row.0,
        slug: row.1,
        name: row.2,
        description: row.3,
        belong: row.4,
        dont: row.5,
        note: row.6,
        slot_cap: row.7,
        bump_limit: row.8,
        post_max: row.9,
        images: row.10,
        strict_sfw: row.11,
        auto_archive: row.12,
        site_mods_only: row.13,
    })
}

async fn counts(db: &sqlx::PgPool, id: Uuid) -> Result<(i64, i64), sqlx::Error> {
    let live: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM board_threads t WHERE t.board_id = $1 AND NOT EXISTS (SELECT 1 FROM board_archive a WHERE a.thread_id = t.id)",
    )
    .bind(id)
    .fetch_one(db)
    .await?;
    let archived: i64 =
        sqlx::query_scalar("SELECT count(*) FROM board_archive WHERE board_id = $1")
            .bind(id)
            .fetch_one(db)
            .await?;
    Ok((live, archived))
}

async fn me_flags(db: &sqlx::PgPool, me: Option<&Account>) -> Result<Value, sqlx::Error> {
    let Some(me) = me else {
        return Ok(Value::Null);
    };
    let created: Option<DateTime<Utc>> =
        sqlx::query_scalar("SELECT created_at FROM streamers WHERE id = $1")
            .bind(me.id)
            .fetch_optional(db)
            .await?;
    let can_thread = created.is_some_and(|t| old_enough(t, Utc::now()));
    Ok(json!({ "can_thread": can_thread, "can_reply": true }))
}

async fn list(State(s): State<AppState>, Me(me): Me) -> ApiResult {
    on(&s)?;
    let rows: Vec<(Uuid, String, String, String, String, String, String, i32, i32, i32, bool, bool, bool, bool)> = sqlx::query_as(
        "SELECT id, slug, name, description, belong, dont, note, slot_cap, bump_limit, post_max, images, strict_sfw, auto_archive, site_mods_only
         FROM boards ORDER BY position, slug",
    )
    .fetch_all(&s.db)
    .await?;
    let mut boards = Vec::with_capacity(rows.len());
    for row in rows {
        let b = BoardRow {
            id: row.0,
            slug: row.1,
            name: row.2,
            description: row.3,
            belong: row.4,
            dont: row.5,
            note: row.6,
            slot_cap: row.7,
            bump_limit: row.8,
            post_max: row.9,
            images: row.10,
            strict_sfw: row.11,
            auto_archive: row.12,
            site_mods_only: row.13,
        };
        let (live, archived) = counts(&s.db, b.id).await?;
        boards.push(board_json(&b, live, archived));
    }
    Ok(Json(
        json!({ "boards": boards, "me": me_flags(&s.db, me.as_ref()).await? }),
    ))
}

async fn board(State(s): State<AppState>, Path(slug): Path<String>, Me(me): Me) -> ApiResult {
    on(&s)?;
    let b = load_board(&s.db, &slug).await?;
    let (live, archived) = counts(&s.db, b.id).await?;
    let threads = thread_cards(&s.db, b.id, false).await?;
    Ok(Json(
        json!({ "board": board_json(&b, live, archived), "threads": threads, "me": me_flags(&s.db, me.as_ref()).await? }),
    ))
}

async fn archive(State(s): State<AppState>, Path(slug): Path<String>, Me(me): Me) -> ApiResult {
    on(&s)?;
    let b = load_board(&s.db, &slug).await?;
    let (live, archived) = counts(&s.db, b.id).await?;
    let threads = thread_cards(&s.db, b.id, true).await?;
    Ok(Json(
        json!({ "board": board_json(&b, live, archived), "threads": threads, "me": me_flags(&s.db, me.as_ref()).await? }),
    ))
}

async fn thread_cards(
    db: &sqlx::PgPool,
    board: Uuid,
    archived: bool,
) -> Result<Vec<Value>, sqlx::Error> {
    let rows: Vec<(Uuid, String, String, DateTime<Utc>, DateTime<Utc>, i32, i32, String, String, Option<Uuid>, i32)> = sqlx::query_as(
        "SELECT t.id, t.slug, t.subject, t.bumped_at, t.created_at, t.reply_count, t.bump_count, p.anon, p.body, p.image_id, p.no
         FROM board_threads t
         JOIN board_posts p ON p.thread_id = t.id AND p.no = 1
         WHERE t.board_id = $1
           AND (EXISTS (SELECT 1 FROM board_archive a WHERE a.thread_id = t.id)) = $2
         ORDER BY CASE WHEN $2 THEN (SELECT a.archived_at FROM board_archive a WHERE a.thread_id = t.id) ELSE t.bumped_at END DESC
         LIMIT 300",
    )
    .bind(board)
    .bind(archived)
    .fetch_all(db)
    .await?;
    let mut out = Vec::with_capacity(rows.len());
    for (id, slug, subject, bumped, created, replies, bumps, anon, body, image, no) in rows {
        let continued = links_of(db, id).await?;
        out.push(json!({
            "id": id,
            "slug": slug,
            "subject": subject,
            "bumped_at": bumped,
            "created_at": created,
            "replies": replies,
            "bumps": bumps,
            "closed": archived,
            "op": { "anon": anon, "body": body, "image": image, "no": no },
            "from": continued.0,
            "into": continued.1,
        }));
    }
    Ok(out)
}

async fn links_of(db: &sqlx::PgPool, id: Uuid) -> Result<(Vec<Value>, Vec<Value>), sqlx::Error> {
    let from = link_rows(
        db,
        "SELECT b.slug, t.slug, t.subject FROM board_continuations c
         JOIN board_threads t ON t.id = c.from_id JOIN boards b ON b.id = t.board_id
         WHERE c.to_id = $1",
        id,
    )
    .await?;
    let into = link_rows(
        db,
        "SELECT b.slug, t.slug, t.subject FROM board_continuations c
         JOIN board_threads t ON t.id = c.to_id JOIN boards b ON b.id = t.board_id
         WHERE c.from_id = $1 ORDER BY t.created_at",
        id,
    )
    .await?;
    Ok((from, into))
}

async fn link_rows(db: &sqlx::PgPool, sql: &str, id: Uuid) -> Result<Vec<Value>, sqlx::Error> {
    let rows: Vec<(String, String, String)> = sqlx::query_as(sql).bind(id).fetch_all(db).await?;
    Ok(rows
        .into_iter()
        .map(|(board, slug, subject)| json!({ "board": board, "slug": slug, "subject": subject }))
        .collect())
}

async fn thread(
    State(s): State<AppState>,
    Path((slug, thread_slug)): Path<(String, String)>,
    Me(me): Me,
) -> ApiResult {
    on(&s)?;
    let b = load_board(&s.db, &slug).await?;
    let found = find_thread(&s.db, b.id, &thread_slug).await?;
    let Some((id, subject, slug, bumped, replies, bump_count, closed)) = found else {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "no such thread"));
    };
    let posts = posts_of(&s.db, id, me.as_ref().map(|a| a.id)).await?;
    let (from, into) = links_of(&s.db, id).await?;
    Ok(Json(json!({
        "board": { "slug": b.slug, "name": b.name, "post_max": b.post_max, "images": b.images, "bump_limit": b.bump_limit },
        "thread": {
            "id": id, "slug": slug, "subject": subject, "bumped_at": bumped, "replies": replies, "bumps": bump_count,
            "closed": closed, "from": from, "into": into,
        },
        "posts": posts,
        "me": me_flags(&s.db, me.as_ref()).await?,
    })))
}

async fn find_thread(
    db: &sqlx::PgPool,
    board: Uuid,
    slug: &str,
) -> Result<Option<(Uuid, String, String, DateTime<Utc>, i32, i32, bool)>, sqlx::Error> {
    sqlx::query_as(
        "SELECT t.id, t.subject, t.slug, t.bumped_at, t.reply_count, t.bump_count,
                EXISTS (SELECT 1 FROM board_archive a WHERE a.thread_id = t.id)
         FROM board_threads t WHERE t.board_id = $1 AND t.slug = $2",
    )
    .bind(board)
    .bind(slug.trim().to_ascii_lowercase())
    .fetch_optional(db)
    .await
}

async fn posts_of(
    db: &sqlx::PgPool,
    thread: Uuid,
    me: Option<Uuid>,
) -> Result<Vec<Value>, sqlx::Error> {
    let rows: Vec<(i32, String, String, Option<Uuid>, DateTime<Utc>, Uuid)> = sqlx::query_as(
        "SELECT no, anon, body, image_id, created_at, author_id FROM board_posts WHERE thread_id = $1 ORDER BY no",
    )
    .bind(thread)
    .fetch_all(db)
    .await?;
    let yours: Vec<i32> = rows
        .iter()
        .filter(|r| Some(r.5) == me)
        .map(|r| r.0)
        .collect();
    Ok(rows
        .into_iter()
        .map(|(no, anon, body, image, at, author)| {
            let mine = Some(author) == me;
            let to_you = !mine && quotes_in(&body).iter().any(|n| yours.contains(n));
            json!({ "no": no, "anon": anon, "body": body, "image": image, "at": at, "yours": mine, "to_you": to_you })
        })
        .collect())
}

pub(crate) fn quotes_in(body: &str) -> Vec<i32> {
    let bytes = body.as_bytes();
    let mut out = Vec::new();
    let mut i = 0;
    while i + 2 < bytes.len() {
        if bytes[i] == b'>' && bytes[i + 1] == b'>' {
            let start = i + 2;
            let mut j = start;
            while j < bytes.len() && bytes[j].is_ascii_digit() {
                j += 1;
            }
            if j > start {
                if let Ok(n) = body[start..j].parse::<i32>() {
                    if !out.contains(&n) {
                        out.push(n);
                    }
                }
            }
            i = j;
        } else {
            i += 1;
        }
    }
    out
}

async fn feed(State(s): State<AppState>) -> ApiResult {
    on(&s)?;
    let rows: Vec<(
        String,
        String,
        String,
        String,
        String,
        i32,
        Option<Uuid>,
        DateTime<Utc>,
    )> = sqlx::query_as(
        "SELECT b.slug, t.slug, t.subject, p.anon, p.body, p.no, p.image_id, p.created_at
         FROM board_posts p
         JOIN board_threads t ON t.id = p.thread_id
         JOIN boards b ON b.id = t.board_id
         ORDER BY p.created_at DESC
         LIMIT $1",
    )
    .bind(FEED_LIMIT)
    .fetch_all(&s.db)
    .await?;
    let posts: Vec<Value> = rows
        .into_iter()
        .rev()
        .map(|(board, thread, subject, anon, body, no, image, at)| {
            json!({ "board": board, "thread": thread, "subject": subject, "anon": anon, "body": body, "no": no, "image": image, "at": at })
        })
        .collect();
    Ok(Json(json!({ "posts": posts })))
}

async fn news(State(s): State<AppState>) -> ApiResult {
    on(&s)?;
    Ok(Json(json!({ "posts": news_posts(&s.http).await })))
}

async fn news_posts(http: &reqwest::Client) -> Value {
    if let Some(hit) = news_hit() {
        return hit;
    }
    let base = std::env::var("BLOG_PUBLIC_URL")
        .ok()
        .map(|v| v.trim().trim_end_matches('/').to_owned())
        .filter(|v| v.starts_with("https://"));
    let base = base.unwrap_or_else(|| BLOG_FALLBACK.to_owned());
    let posts = match http
        .get(format!("{base}/api/posts"))
        .timeout(Duration::from_secs(3))
        .send()
        .await
    {
        Ok(res) if res.status().is_success() => res.json::<Value>().await.unwrap_or(Value::Null),
        _ => Value::Null,
    };
    let slim = slim_news(&posts, &base);
    store_news(slim.clone());
    slim
}

fn news_hit() -> Option<Value> {
    let guard = NEWS.lock().ok()?;
    let hit = guard.as_ref()?;
    (hit.at.elapsed() < NEWS_TTL).then(|| hit.posts.clone())
}

fn store_news(posts: Value) {
    if let Ok(mut guard) = NEWS.lock() {
        *guard = Some(NewsCache {
            at: Instant::now(),
            posts,
        });
    }
}

fn slim_news(body: &Value, base: &str) -> Value {
    let Some(rows) = body.as_array() else {
        return json!([]);
    };
    let posts: Vec<Value> = rows.iter().take(NEWS_KEEP).filter_map(|row| {
        let slug = row.get("slug")?.as_str()?.to_owned();
        let title = row.get("title")?.as_str()?.to_owned();
        let description = row.get("description").and_then(|v| v.as_str()).unwrap_or("").chars().take(180).collect::<String>();
        let published_at = row.get("published_at").cloned().unwrap_or(Value::Null);
        Some(json!({ "slug": slug, "title": title, "description": description, "published_at": published_at, "url": format!("{base}/{slug}") }))
    }).collect();
    Value::Array(posts)
}

struct NewsCache {
    at: Instant,
    posts: Value,
}

static NEWS: std::sync::Mutex<Option<NewsCache>> = std::sync::Mutex::new(None);

#[derive(Deserialize)]
struct NewThread {
    subject: String,
    body: String,
    #[serde(default)]
    image: Option<String>,
    #[serde(default)]
    continues: Option<String>,
}

#[derive(Deserialize)]
struct NewReply {
    body: String,
    #[serde(default)]
    image: Option<String>,
}

async fn open_thread(
    State(s): State<AppState>,
    Path(slug): Path<String>,
    Me(me): Me,
    headers: HeaderMap,
    body: Result<Json<NewThread>, JsonRejection>,
) -> ApiResult {
    on(&s)?;
    let me = me.ok_or_else(|| ApiError::new(StatusCode::UNAUTHORIZED, "log in to post"))?;
    let Json(body) = body.map_err(|_| ApiError::new(StatusCode::BAD_REQUEST, "bad post"))?;
    let created: Option<DateTime<Utc>> =
        sqlx::query_scalar("SELECT created_at FROM streamers WHERE id = $1")
            .bind(me.id)
            .fetch_optional(&s.db)
            .await?;
    if !created.is_some_and(|t| old_enough(t, Utc::now())) {
        return Err(ApiError::new(StatusCode::FORBIDDEN, "too new to start"));
    }
    crate::auth::limit(
        &s,
        &format!("rl:board:thread:{}", me.id),
        WINDOW_SECS,
        THREADS_PER_WINDOW,
        "slow down",
    )
    .await?;
    let b = load_board(&s.db, &slug).await?;
    let subject = clean_line(
        &body.subject,
        SUBJECT_MAX,
        "subject is empty",
        "subject is too long",
    )?;
    let text = clean_body(&body.body, b.post_max as usize)?;
    let image = take_image(&s, &me, &headers, &b, body.image.as_deref()).await?;
    let parent = match body
        .continues
        .as_deref()
        .map(str::trim)
        .filter(|v| !v.is_empty())
    {
        Some(raw) => Some(resolve_ref(&s.db, &b, raw).await?),
        None => None,
    };
    let thread_slug = format!("{}-{}", slugify(&subject), suffix());
    let mut tx = s.db.begin().await?;
    sqlx::query("SELECT id FROM boards WHERE id = $1 FOR UPDATE")
        .bind(b.id)
        .execute(&mut *tx)
        .await?;
    let id: Uuid = sqlx::query_scalar(
        "INSERT INTO board_threads (board_id, slug, subject, author_id) VALUES ($1, $2, $3, $4) RETURNING id",
    )
    .bind(b.id)
    .bind(&thread_slug)
    .bind(&subject)
    .bind(me.id)
    .fetch_one(&mut *tx)
    .await?;
    let anon = anon_for(&mut *tx, id, me.id).await?;
    sqlx::query("INSERT INTO board_posts (thread_id, author_id, anon, no, body, image_id) VALUES ($1, $2, $3, 1, $4, $5)")
        .bind(id)
        .bind(me.id)
        .bind(&anon)
        .bind(&text)
        .bind(image)
        .execute(&mut *tx)
        .await?;
    if let Some(parent) = parent {
        sqlx::query("INSERT INTO board_continuations (from_id, to_id) VALUES ($1, $2) ON CONFLICT DO NOTHING")
            .bind(parent)
            .bind(id)
            .execute(&mut *tx)
            .await?;
    }
    prune(&mut *tx, b.id, b.slot_cap, b.auto_archive).await?;
    tx.commit().await?;
    if let Some(image) = image {
        let key = image.to_string();
        let _ = media::mark_posted(
            &s.db,
            Kind::Image,
            &[&key],
            &Place::Stream {
                room: format!("board/{}", b.slug),
            },
        )
        .await;
    }
    publish_post(
        &s,
        &b.slug,
        &thread_slug,
        &subject,
        &anon,
        &text,
        1,
        image,
        true,
        false,
    )
    .await;
    Ok(Json(json!({ "slug": thread_slug, "no": 1, "anon": anon })))
}

async fn reply(
    State(s): State<AppState>,
    Path((slug, thread_slug)): Path<(String, String)>,
    Me(me): Me,
    headers: HeaderMap,
    body: Result<Json<NewReply>, JsonRejection>,
) -> ApiResult {
    on(&s)?;
    let me = me.ok_or_else(|| ApiError::new(StatusCode::UNAUTHORIZED, "log in to post"))?;
    let Json(body) = body.map_err(|_| ApiError::new(StatusCode::BAD_REQUEST, "bad post"))?;
    crate::auth::limit(
        &s,
        &format!("rl:board:reply:{}", me.id),
        WINDOW_SECS,
        REPLIES_PER_WINDOW,
        "slow down",
    )
    .await?;
    let b = load_board(&s.db, &slug).await?;
    let text = clean_body(&body.body, b.post_max as usize)?;
    let image = take_image(&s, &me, &headers, &b, body.image.as_deref()).await?;
    let mut tx = s.db.begin().await?;
    let found: Option<(Uuid, String, i32, bool)> = sqlx::query_as(
        "SELECT t.id, t.subject, t.bump_count, EXISTS (SELECT 1 FROM board_archive a WHERE a.thread_id = t.id)
         FROM board_threads t WHERE t.board_id = $1 AND t.slug = $2 FOR UPDATE",
    )
    .bind(b.id)
    .bind(thread_slug.trim().to_ascii_lowercase())
    .fetch_optional(&mut *tx)
    .await?;
    let Some((id, subject, bump_count, closed)) = found else {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "no such thread"));
    };
    if closed {
        return Err(ApiError::new(StatusCode::FORBIDDEN, "comments closed"));
    }
    let anon = anon_for(&mut *tx, id, me.id).await?;
    let no: i32 =
        sqlx::query_scalar("SELECT COALESCE(MAX(no), 0) + 1 FROM board_posts WHERE thread_id = $1")
            .bind(id)
            .fetch_one(&mut *tx)
            .await?;
    sqlx::query("INSERT INTO board_posts (thread_id, author_id, anon, no, body, image_id) VALUES ($1, $2, $3, $4, $5, $6)")
        .bind(id)
        .bind(me.id)
        .bind(&anon)
        .bind(no)
        .bind(&text)
        .bind(image)
        .execute(&mut *tx)
        .await?;
    let rising = bumps(bump_count, b.bump_limit);
    let next_bumps = if rising { bump_count + 1 } else { bump_count };
    if rising {
        sqlx::query("UPDATE board_threads SET bumped_at = now(), reply_count = reply_count + 1, bump_count = bump_count + 1 WHERE id = $1")
            .bind(id)
            .execute(&mut *tx)
            .await?;
    } else {
        sqlx::query("UPDATE board_threads SET reply_count = reply_count + 1 WHERE id = $1")
            .bind(id)
            .execute(&mut *tx)
            .await?;
    }
    let closed_now = closes_at_end(b.auto_archive, next_bumps, b.bump_limit);
    if closed_now {
        sqlx::query(
            "INSERT INTO board_archive (thread_id, board_id, bumped_at, reason)
             SELECT id, board_id, bumped_at, 'end' FROM board_threads WHERE id = $1
             ON CONFLICT (thread_id) DO NOTHING",
        )
        .bind(id)
        .execute(&mut *tx)
        .await?;
    }
    tx.commit().await?;
    if let Some(image) = image {
        let key = image.to_string();
        let _ = media::mark_posted(
            &s.db,
            Kind::Image,
            &[&key],
            &Place::Stream {
                room: format!("board/{}", b.slug),
            },
        )
        .await;
    }
    publish_post(
        &s,
        &b.slug,
        thread_slug.trim(),
        &subject,
        &anon,
        &text,
        no,
        image,
        rising,
        closed_now,
    )
    .await;
    Ok(Json(
        json!({ "no": no, "anon": anon, "closed": closed_now }),
    ))
}

async fn anon_for(
    tx: &mut sqlx::PgConnection,
    thread: Uuid,
    user: Uuid,
) -> Result<String, ApiError> {
    let existing: Option<String> =
        sqlx::query_scalar("SELECT anon FROM board_anons WHERE thread_id = $1 AND user_id = $2")
            .bind(thread)
            .bind(user)
            .fetch_optional(&mut *tx)
            .await?;
    if let Some(anon) = existing {
        return Ok(anon);
    }
    for _ in 0..6 {
        let anon = suffix();
        let inserted = sqlx::query("INSERT INTO board_anons (thread_id, user_id, anon) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING")
            .bind(thread)
            .bind(user)
            .bind(&anon)
            .execute(&mut *tx)
            .await?;
        if inserted.rows_affected() == 1 {
            return Ok(anon);
        }
        let won: Option<String> = sqlx::query_scalar(
            "SELECT anon FROM board_anons WHERE thread_id = $1 AND user_id = $2",
        )
        .bind(thread)
        .bind(user)
        .fetch_optional(&mut *tx)
        .await?;
        if let Some(anon) = won {
            return Ok(anon);
        }
    }
    Err(ApiError::new(
        StatusCode::INTERNAL_SERVER_ERROR,
        "could not post",
    ))
}

async fn prune(
    tx: &mut sqlx::PgConnection,
    board: Uuid,
    cap: i32,
    auto_archive: bool,
) -> Result<(), sqlx::Error> {
    if !auto_archive {
        return Ok(());
    }
    for _ in 0..8 {
        let live: i64 = sqlx::query_scalar(
            "SELECT count(*) FROM board_threads t WHERE t.board_id = $1 AND NOT EXISTS (SELECT 1 FROM board_archive a WHERE a.thread_id = t.id)",
        )
        .bind(board)
        .fetch_one(&mut *tx)
        .await?;
        if live <= i64::from(cap) {
            break;
        }
        let victim: Option<Uuid> = sqlx::query_scalar(
            "SELECT t.id FROM board_threads t
             WHERE t.board_id = $1 AND NOT EXISTS (SELECT 1 FROM board_archive a WHERE a.thread_id = t.id)
             ORDER BY t.bumped_at ASC, t.created_at ASC LIMIT 1",
        )
        .bind(board)
        .fetch_optional(&mut *tx)
        .await?;
        let Some(id) = victim else { break };
        sqlx::query(
            "INSERT INTO board_archive (thread_id, board_id, bumped_at, reason)
             SELECT id, board_id, bumped_at, 'cap' FROM board_threads WHERE id = $1
             ON CONFLICT (thread_id) DO NOTHING",
        )
        .bind(id)
        .execute(&mut *tx)
        .await?;
    }
    Ok(())
}

enum ThreadRef {
    Id(Uuid),
    Pair(String, String),
    Only(String),
}

fn parse_ref(raw: &str) -> ThreadRef {
    let raw = raw.trim().trim_matches('/');
    let raw = raw.strip_prefix("board/").unwrap_or(raw);
    if let Ok(id) = Uuid::parse_str(raw) {
        return ThreadRef::Id(id);
    }
    if let Some((board, slug)) = raw.split_once('/') {
        return ThreadRef::Pair(board.to_ascii_lowercase(), slug.to_ascii_lowercase());
    }
    ThreadRef::Only(raw.to_ascii_lowercase())
}

async fn resolve_ref(db: &sqlx::PgPool, here: &BoardRow, raw: &str) -> Result<Uuid, ApiError> {
    let id: Option<Uuid> = match parse_ref(raw) {
        ThreadRef::Id(id) => sqlx::query_scalar("SELECT id FROM board_threads WHERE id = $1").bind(id).fetch_optional(db).await?,
        ThreadRef::Pair(board, slug) => {
            sqlx::query_scalar("SELECT t.id FROM board_threads t JOIN boards b ON b.id = t.board_id WHERE b.slug = $1 AND t.slug = $2")
                .bind(board)
                .bind(slug)
                .fetch_optional(db)
                .await?
        }
        ThreadRef::Only(slug) => {
            sqlx::query_scalar("SELECT id FROM board_threads WHERE board_id = $1 AND slug = $2").bind(here.id).bind(&slug).fetch_optional(db).await?
        }
    };
    id.ok_or_else(|| ApiError::new(StatusCode::BAD_REQUEST, "no such thread"))
}

async fn take_image(
    s: &AppState,
    me: &Account,
    headers: &HeaderMap,
    board: &BoardRow,
    raw: Option<&str>,
) -> Result<Option<Uuid>, ApiError> {
    let Some(raw) = raw.map(str::trim).filter(|v| !v.is_empty()) else {
        return Ok(None);
    };
    if !board.images {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "images are off"));
    }
    let id =
        Uuid::parse_str(raw).map_err(|_| ApiError::new(StatusCode::BAD_REQUEST, "bad image"))?;
    let _ = headers;
    let row: Option<(Option<Uuid>, bool, bool, bool, Option<String>, Option<String>)> = sqlx::query_as(
        "SELECT created_by, nsfw, graphic, moderated, posted_kind, sha256 FROM chat_images WHERE id = $1",
    )
    .bind(id)
    .fetch_optional(&s.db)
    .await?;
    let Some((by, nsfw, graphic, moderated, posted, sha)) = row else {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "no such image"));
    };
    if by != Some(me.id) {
        return Err(ApiError::new(StatusCode::FORBIDDEN, "not your image"));
    }
    if posted.is_some() {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "image already used"));
    }
    if nsfw || graphic || (board.strict_sfw && !moderated && moderate::enabled()) {
        return Err(ApiError::new(
            StatusCode::UNPROCESSABLE_ENTITY,
            "image was refused",
        ));
    }
    if moderate::enabled() && !moderated {
        return Err(ApiError::new(
            StatusCode::UNPROCESSABLE_ENTITY,
            "image was not checked",
        ));
    }
    if let Some(sha) = sha.as_deref() {
        if moderate::known_bad(&s.db, sha).await? {
            return Err(ApiError::new(
                StatusCode::UNPROCESSABLE_ENTITY,
                "image was refused",
            ));
        }
        let minors: bool = sqlx::query_scalar(
            "SELECT EXISTS (SELECT 1 FROM uploads WHERE sha256 = $1 AND COALESCE((categories->>'sexual/minors')::boolean, false))",
        )
        .bind(sha)
        .fetch_one(&s.db)
        .await?;
        if minors {
            return Err(ApiError::new(
                StatusCode::UNPROCESSABLE_ENTITY,
                "image was refused",
            ));
        }
    }
    Ok(Some(id))
}

async fn publish_post(
    s: &AppState,
    board: &str,
    thread: &str,
    subject: &str,
    anon: &str,
    body: &str,
    no: i32,
    image: Option<Uuid>,
    bump: bool,
    closed: bool,
) {
    let snippet: String = body.chars().take(240).collect();
    let at = Utc::now().timestamp_millis().to_string();
    crate::presence::publish(
        &mut s.redis.clone(),
        &[
            ("type", "board".into()),
            ("name", board.into()),
            ("thread", thread.into()),
            ("subject", subject.into()),
            ("anon", anon.into()),
            ("body", snippet),
            ("no", no.to_string()),
            ("at", at),
            ("bump", if bump { "1" } else { "0" }.into()),
            ("closed", if closed { "1" } else { "0" }.into()),
            ("image", image.map(|id| id.to_string()).unwrap_or_default()),
        ],
    )
    .await;
}

#[cfg(test)]
mod tests {
    use chrono::TimeZone;

    use super::*;

    #[test]
    fn a_new_account_can_reply_but_not_start() {
        let now = Utc.with_ymd_and_hms(2026, 6, 4, 0, 0, 0).unwrap();
        let young = now - chrono::Duration::days(2);
        let old = now - chrono::Duration::days(3);
        assert!(!old_enough(young, now));
        assert!(old_enough(old, now));
    }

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
    }

    #[test]
    fn quotes_are_the_post_numbers() {
        assert_eq!(quotes_in("see >>12 and >>3, not >> and >4"), vec![12, 3]);
        assert!(quotes_in("no quotes").is_empty());
    }

    #[test]
    fn the_seed_lists_eight_boards() {
        let sql = include_str!("../migrations/0061-boards.sql");
        for slug in [
            "meta", "random", "tech", "games", "auto", "anime", "music", "soc",
        ] {
            assert!(sql.contains(&format!("'{slug}'")), "{slug}");
        }
        assert!(sql.contains("1000"));
        assert!(sql.contains("4000"));
        assert!(sql.contains("auto_archive"));
    }
}
