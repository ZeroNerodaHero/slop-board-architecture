use std::future::Future;
use std::io::Cursor;
use std::sync::Arc;
use std::time::Duration;

use axum::body::Bytes;
use image::{DynamicImage, GenericImageView, ImageFormat, ImageReader};
use redis::AsyncCommands;
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use sqlx::PgPool;
use tokio::sync::Semaphore;
use url::Url;
use uuid::Uuid;

use crate::board_cards;
use crate::chat::Line;
use crate::media::{self, Kind, Place};
use crate::moderate::UploadKind;
use crate::oembed;
use crate::og::{self, Page, Poster};
use crate::ssrf::{self, Overflow, Want};
use crate::set_aside::{key_sql, named_sql, Held};
use crate::timings::Redis;
use crate::{ApiError, AppState};

const QUEUE: &str = "unfurl:jobs";
const QUEUE_KEEP: isize = 1000;
const QUEUE_TTL_SECS: i64 = 3600;
const JOB_MAX_AGE_MS: i64 = 120_000;
pub(crate) const JOB_TIMEOUT: Duration = Duration::from_secs(30);
const AT_ONCE: usize = 4;
const POP_SECS: f64 = 5.0;
const PAGE_TTL_SECS: u64 = 24 * 3600;
const MISS_TTL_SECS: u64 = 3600;
const PAGE_CAP: usize = 512 * 1024;
pub(crate) const IMAGE_CAP: usize = 4 * 1024 * 1024;
pub(crate) const STORED_CAP: usize = 256 * 1024;
const RATE_PER_WINDOW: i64 = 20;
const RATE_WINDOW_SECS: i64 = 60;
const MAX_SIDE: u32 = 864;
const SMALL_SIDE: u32 = 480;
const MIN_SIDE: u32 = 16;
const MAX_DECODE_SIDE: u32 = 8000;
const MAX_DECODE_BYTES: u64 = 128 * 1024 * 1024;
const MISS: &str = "-";
const HTML_TYPES: [&str; 2] = ["text/html", "application/xhtml+xml"];
const JSON_TYPES: [&str; 1] = ["application/json"];
const IMAGE_TYPES: [&str; 4] = ["image/png", "image/jpeg", "image/webp", "image/gif"];

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub(crate) struct Embed {
    pub(crate) url: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) site: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) title: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) description: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) image: Option<EmbedImage>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) color: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub(crate) struct EmbedImage {
    pub(crate) id: String,
    pub(crate) width: u32,
    pub(crate) height: u32,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub(crate) enum Job {
    Room { room: String, server: String, id: String, user: Uuid, url: String, at: i64 },
    Dm { id: i64, from: Uuid, to: Uuid, url: String, at: i64 },
}

pub(crate) fn enabled() -> bool {
    !matches!(std::env::var("UNFURL").ok().map(|v| v.trim().to_ascii_lowercase()).as_deref(), Some("0" | "off" | "false" | "no"))
}

pub(crate) fn wanted(text: &str) -> Option<String> {
    if !enabled() {
        return None;
    }
    let link = og::first_link(text)?;
    let url = ssrf::check_url(&link).ok()?;
    if og::plays_inline(&url) && og::poster(&url).is_none() {
        return None;
    }
    Some(url.to_string())
}

pub(crate) fn now_ms() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

pub(crate) async fn enqueue(r: &mut Redis, job: &Job) {
    let Ok(raw) = serde_json::to_string(job) else { return };
    let pushed: Result<(), redis::RedisError> = redis::pipe().lpush(QUEUE, raw).ignore().ltrim(QUEUE, 0, QUEUE_KEEP - 1).ignore().expire(QUEUE, QUEUE_TTL_SECS).ignore().query_async(r).await;
    if let Err(e) = pushed {
        log::warn!("unfurl: queue: {e}");
    }
}

pub(crate) fn spawn_worker(s: AppState, redis_url: String) {
    if !enabled() {
        log::info!("unfurl: off (UNFURL)");
        return;
    }
    tokio::spawn(work(s.clone(), redis_url.clone(), QUEUE, AT_ONCE, |s, job: Job| async move { run(&s, job).await }));
    tokio::spawn(work(s, redis_url, board_cards::QUEUE, board_cards::AT_ONCE, |s, job: board_cards::Job| async move { board_cards::run(&s, job).await }));
}

async fn work<J, F, R>(s: AppState, redis_url: String, list: &'static str, at_once: usize, run: F)
where
    J: DeserializeOwned + Send + 'static,
    F: Fn(AppState, J) -> R,
    R: Future<Output = ()> + Send + 'static,
{
    let client = match redis::Client::open(redis_url.as_str()) {
        Ok(client) => client,
        Err(e) => {
            log::warn!("unfurl: bad REDIS_URL: {e}");
            return;
        }
    };
    let config = crate::socket::blocking_config((POP_SECS * 1000.0) as usize);
    let slots = Arc::new(Semaphore::new(at_once));
    let mut con = None;
    loop {
        let Some(c) = con.as_mut() else {
            match client.get_multiplexed_async_connection_with_config(&config).await {
                Ok(c) => con = Some(c),
                Err(e) => {
                    log::warn!("unfurl: redis: {e}");
                    tokio::time::sleep(Duration::from_secs(2)).await;
                }
            }
            continue;
        };
        let Ok(slot) = slots.clone().acquire_owned().await else { return };
        if crate::socket::draining() {
            return;
        }
        let queue = crate::slots::key(list);
        let popped: Result<Option<(String, String)>, _> = c.brpop(queue.as_ref(), POP_SECS).await;
        let raw = match popped {
            Ok(Some((_, raw))) => raw,
            Ok(None) => continue,
            Err(e) => {
                log::warn!("unfurl: brpop: {e}");
                con = None;
                tokio::time::sleep(Duration::from_secs(1)).await;
                continue;
            }
        };
        let Ok(job) = serde_json::from_str::<J>(&raw) else { continue };
        let done = run(s.clone(), job);
        tokio::spawn(async move {
            let _slot = slot;
            if tokio::time::timeout(JOB_TIMEOUT, done).await.is_err() {
                log::info!("unfurl: a job ran out of time");
            }
        });
    }
}

pub(crate) fn fresh(at: i64) -> bool {
    now_ms() - at < JOB_MAX_AGE_MS
}

async fn run(s: &AppState, job: Job) {
    match job {
        Job::Room { room, server, id, user, url, at } => {
            if !fresh(at) {
                return;
            }
            let key = match crate::set_aside::key_of(&s.db, &room).await {
                Ok(Some(key)) => key,
                Ok(None) => return,
                Err(e) => return log::warn!("unfurl: {room} {id}: {e}"),
            };
            let place = Place::group(&key, &server);
            for _ in 0..CARD_TRIES {
                let Some(embed) = build(s, user, &url, &place).await else { return };
                match keep_line(s, (&room, &key), &id, &embed).await {
                    Ok(Card::PictureGone) => {}
                    Ok(Card::Settled) => return,
                    Err(e) => return log::warn!("unfurl: {room} {id}: {}", e.message()),
                }
            }
        }
        Job::Dm { id, from, to, url, at } => {
            if !fresh(at) {
                return;
            }
            let Some(embed) = build(s, from, &url, &Place::dm(from, to)).await else { return };
            if let Err(e) = keep_dm(s, id, &embed).await {
                log::warn!("unfurl: dm {id}: {e}");
            }
        }
    }
}

async fn build(s: &AppState, user: Uuid, raw: &str, place: &Place) -> Option<Embed> {
    let url = ssrf::check_url(raw).ok()?;
    if let Some(poster) = og::poster(&url) {
        return poster_of(&url, poster, s, user, place).await;
    }
    let page = page_for(s, user, &url).await?;
    embed_of(&url, page, s, user, place).await
}

async fn poster_of(url: &Url, poster: Poster, s: &AppState, user: Uuid, place: &Place) -> Option<Embed> {
    let raw = match poster {
        Poster::Picture(raw) if may_fetch(s, user).await => raw,
        Poster::Picture(_) => return None,
        Poster::Page => page_for(s, user, url).await?.image?,
    };
    let image = picture_for(s, user, &raw, place).await?;
    Some(Embed { url: url.to_string(), site: None, title: None, description: None, image: Some(image), color: None })
}

async fn embed_of(url: &Url, page: Page, s: &AppState, user: Uuid, place: &Place) -> Option<Embed> {
    if page.title.is_none() && page.description.is_none() {
        return None;
    }
    let image = match &page.image {
        Some(raw) => picture_for(s, user, raw, place).await,
        None => None,
    };
    Some(Embed { url: url.to_string(), site: page.site, title: page.title, description: page.description, image, color: page.color })
}

fn page_key(url: &Url) -> String {
    format!("unfurl:page:{}", media::sha256_hex(url.as_str().as_bytes()))
}

async fn cached<T: for<'de> Deserialize<'de>>(r: &mut Redis, key: &str) -> Option<Option<T>> {
    let raw: Option<String> = r.get(key).await.ok()?;
    let raw = raw?;
    if raw == MISS {
        return Some(None);
    }
    serde_json::from_str(&raw).ok().map(Some)
}

async fn remember<T: Serialize>(r: &mut Redis, key: &str, value: Option<&T>) {
    let (raw, ttl) = match value.and_then(|v| serde_json::to_string(v).ok()) {
        Some(raw) => (raw, PAGE_TTL_SECS),
        None => (MISS.to_owned(), MISS_TTL_SECS),
    };
    let set: Result<(), redis::RedisError> = r.set_ex(key, raw, ttl).await;
    if let Err(e) = set {
        log::warn!("unfurl: cache: {e}");
    }
}

pub(crate) async fn may_fetch(s: &AppState, user: Uuid) -> bool {
    match crate::ratelimit::hit(&s.redis, &format!("rl:unfurl:{user}"), RATE_WINDOW_SECS).await {
        Ok((n, _)) => n <= RATE_PER_WINDOW,
        Err(e) => {
            log::warn!("unfurl: rate: {e}");
            false
        }
    }
}

pub(crate) async fn page_for(s: &AppState, user: Uuid, url: &Url) -> Option<Page> {
    let mut r = s.redis.clone();
    let key = page_key(url);
    if let Some(hit) = cached::<Page>(&mut r, &key).await {
        return hit;
    }
    if !may_fetch(s, user).await {
        return None;
    }
    read_page(&mut r, &key, url).await
}

pub(crate) async fn page_counted(s: &AppState, url: &Url) -> Option<Page> {
    let mut r = s.redis.clone();
    let key = page_key(url);
    match cached::<Page>(&mut r, &key).await {
        Some(hit) => hit,
        None => read_page(&mut r, &key, url).await,
    }
}

pub(crate) async fn video_title(s: &AppState, url: &Url) -> Option<String> {
    let mut r = s.redis.clone();
    let key = page_key(url);
    let page = match cached::<Page>(&mut r, &key).await {
        Some(hit) => hit,
        None => {
            let page = json_page(oembed::of_a_video(url)?, oembed::parse).await;
            remember(&mut r, &key, page.as_ref()).await;
            page
        }
    };
    page?.title
}

#[cfg(test)]
pub(crate) async fn pretend_page(s: &AppState, url: &str, title: Option<&str>) {
    let page = title.map(|title| Page { title: Some(title.to_owned()), ..Page::default() });
    remember(&mut s.redis.clone(), &page_key(&Url::parse(url).unwrap()), page.as_ref()).await;
}

async fn read_page(r: &mut Redis, key: &str, url: &Url) -> Option<Page> {
    let mut page = match (crate::wiki::summary_url(url), oembed::address(url)) {
        (Some(api), _) => json_page(api, crate::wiki::parse_summary).await,
        (None, Some(api)) => json_page(api, oembed::parse).await,
        (None, None) => None,
    };
    if page.is_none() && !oembed::says_nothing(url) {
        page = html_page(url).await;
    }
    remember(r, key, page.as_ref()).await;
    page
}

async fn json_page(api: Url, parse: fn(&[u8], &Url) -> Option<Page>) -> Option<Page> {
    let want = Want { types: &JSON_TYPES, accept: "application/json", cap: PAGE_CAP, overflow: Overflow::Refuse };
    match ssrf::fetch(api, &want).await {
        Ok(got) => parse(&got.body, &got.url),
        Err(why) => {
            log::info!("unfurl: page data {why:?}");
            None
        }
    }
}

async fn html_page(url: &Url) -> Option<Page> {
    let want = Want { types: &HTML_TYPES, accept: "text/html,application/xhtml+xml;q=0.9", cap: PAGE_CAP, overflow: Overflow::Truncate };
    match ssrf::fetch(url.clone(), &want).await {
        Ok(got) => tokio::task::spawn_blocking(move || og::parse(&String::from_utf8_lossy(&got.body), &got.url)).await.ok(),
        Err(why) => {
            log::info!("unfurl: {} {why:?}", url.host_str().unwrap_or("?"));
            None
        }
    }
}

fn place_key(place: &Place) -> String {
    match place {
        Place::Group { key, .. } => format!("group:{key}"),
        Place::Dm { a, b } => format!("dm:{a}:{b}"),
    }
}

fn picture_key(raw: &str, place: &Place) -> String {
    format!("unfurl:img:{}:{}", place_key(place), media::sha256_hex(raw.as_bytes()))
}

async fn picture_for(s: &AppState, user: Uuid, raw: &str, place: &Place) -> Option<EmbedImage> {
    let mut r = s.redis.clone();
    let key = picture_key(raw, place);
    if let Some(hit) = cached::<EmbedImage>(&mut r, &key).await {
        match &hit {
            Some(image) if was_closed(&s.db, &image.id, place).await => {
                if !may_fetch(s, user).await {
                    return None;
                }
            }
            _ => return hit,
        }
    }
    let picture = fetch_picture(s, user, raw, place).await.ok()?;
    remember(&mut r, &key, picture.as_ref()).await;
    picture
}

async fn was_closed(db: &PgPool, id: &str, place: &Place) -> bool {
    let Ok(id) = Uuid::parse_str(id) else { return false };
    let key = match place {
        Place::Group { key, .. } => Some(key),
        Place::Dm { .. } => None,
    };
    let closed = sqlx::query_scalar(
        "SELECT NOT EXISTS (SELECT 1 FROM media_removed WHERE id = $1)
            AND NOT EXISTS (SELECT 1 FROM chat_images i WHERE i.id = $1 AND i.posted_at IS NOT NULL AND ($2::text IS NULL OR i.posted_channel = $2))",
    )
    .bind(id)
    .bind(key)
    .fetch_one(db)
    .await;
    closed.unwrap_or_else(|e| {
        log::warn!("unfurl: picture {id}: {e}");
        false
    })
}

pub(crate) async fn fetch_shrunk(raw: &str) -> Result<Option<Shrunk>, ApiError> {
    let Ok(url) = ssrf::check_url(raw) else { return Ok(None) };
    let host = url.host_str().unwrap_or("?").to_owned();
    let want = Want { types: &IMAGE_TYPES, accept: "image/webp,image/png,image/jpeg,image/gif;q=0.8", cap: IMAGE_CAP, overflow: Overflow::Refuse };
    let got = match ssrf::fetch(url, &want).await {
        Ok(got) => got,
        Err(why) => {
            log::info!("unfurl: picture {host} {}", refused_word(&why));
            return Ok(None);
        }
    };
    shrink_fetched(Bytes::from(got.body)).await.inspect_err(|e| log::warn!("unfurl: picture {host} not shrunk: {}", e.message()))
}

fn refused_word(why: &ssrf::Refused) -> String {
    match why {
        ssrf::Refused::Fetch(_) => "Fetch".to_owned(),
        other => format!("{other:?}"),
    }
}

async fn shrink_fetched(body: Bytes) -> Result<Option<Shrunk>, ApiError> {
    crate::encoding::run_aside(body, shrink).await
}

pub(crate) async fn shrink_upload(body: Bytes) -> Result<Option<Shrunk>, ApiError> {
    crate::encoding::run(body, shrink).await
}

async fn fetch_picture(s: &AppState, user: Uuid, raw: &str, place: &Place) -> Result<Option<EmbedImage>, ApiError> {
    match fetch_shrunk(raw).await? {
        Some(shrunk) => Ok(keep_picture(s, user, shrunk, place).await),
        None => Ok(None),
    }
}

async fn keep_picture(s: &AppState, user: Uuid, shrunk: Shrunk, place: &Place) -> Option<EmbedImage> {
    let name: Option<String> = sqlx::query_scalar("SELECT name FROM users WHERE id = $1").bind(user).fetch_optional(&s.db).await.ok()?;
    let account = crate::auth::Account { id: user, name: name? };
    let id = match crate::chat_images::store(s, &account, UploadKind::ChatImage, shrunk.mime, &shrunk.bytes, None, None).await {
        Ok(id) => id,
        Err(e) => {
            log::info!("unfurl: picture not kept: {}", e.message());
            return None;
        }
    };
    let facts: Option<(bool, bool, bool)> = sqlx::query_as("SELECT nsfw, graphic, moderated FROM chat_images WHERE id = $1").bind(id).fetch_optional(&s.db).await.ok()?;
    let (nsfw, graphic, moderated) = facts?;
    if nsfw || graphic || (crate::moderate::enabled() && !moderated) {
        crate::chat_images::discard(s, id, shrunk.mime).await;
        return None;
    }
    let id = id.to_string();
    if let Err(e) = media::mark_posted(&s.db, Kind::Image, &[id.as_str()], place).await {
        log::warn!("unfurl: posted: {e}");
        return None;
    }
    Some(EmbedImage { id, width: shrunk.width, height: shrunk.height })
}

pub(crate) struct Shrunk {
    pub(crate) bytes: Vec<u8>,
    pub(crate) mime: &'static str,
    pub(crate) width: u32,
    pub(crate) height: u32,
}

pub(crate) fn shrink(body: &[u8]) -> Option<Shrunk> {
    let format = image::guess_format(body).ok()?;
    if !matches!(format, ImageFormat::Png | ImageFormat::Jpeg | ImageFormat::WebP | ImageFormat::Gif) {
        return None;
    }
    let mut reader = ImageReader::with_format(Cursor::new(body), format);
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(MAX_DECODE_SIDE);
    limits.max_image_height = Some(MAX_DECODE_SIDE);
    limits.max_alloc = Some(MAX_DECODE_BYTES);
    reader.limits(limits);
    let picture = reader.decode().ok()?;
    let (w, h) = picture.dimensions();
    if w < MIN_SIDE || h < MIN_SIDE {
        return None;
    }
    let picture = fit(picture, MAX_SIDE);
    if see_through(&picture) {
        if let Some(bytes) = webp(&picture).filter(|b| b.len() <= STORED_CAP) {
            let (width, height) = picture.dimensions();
            return Some(Shrunk { bytes, mime: "image/webp", width, height });
        }
    }
    for (side, quality) in [(MAX_SIDE, 82), (MAX_SIDE, 68), (SMALL_SIDE, 70), (SMALL_SIDE, 50)] {
        let sized = fit(picture.clone(), side);
        let Some(bytes) = flat_webp(&sized, quality) else { continue };
        if bytes.len() <= STORED_CAP {
            let (width, height) = sized.dimensions();
            return Some(Shrunk { bytes, mime: crate::pictures::WEBP, width, height });
        }
    }
    None
}

fn fit(picture: DynamicImage, side: u32) -> DynamicImage {
    let (w, h) = picture.dimensions();
    if w <= side && h <= side {
        return picture;
    }
    picture.resize(side, side, image::imageops::FilterType::Triangle)
}

fn see_through(picture: &DynamicImage) -> bool {
    picture.color().has_alpha() && picture.to_rgba8().pixels().any(|p| p.0[3] < 255)
}

fn webp(picture: &DynamicImage) -> Option<Vec<u8>> {
    let rgba = picture.to_rgba8();
    let mut out = Vec::new();
    image::codecs::webp::WebPEncoder::new_lossless(&mut out).encode(&rgba, rgba.width(), rgba.height(), image::ExtendedColorType::Rgba8).ok()?;
    Some(out)
}

fn flat_webp(picture: &DynamicImage, quality: u8) -> Option<Vec<u8>> {
    let rgba = picture.to_rgba8();
    let mut rgb = image::RgbImage::new(rgba.width(), rgba.height());
    for (x, y, p) in rgba.enumerate_pixels() {
        let a = u16::from(p.0[3]);
        let over = |c: u8| ((u16::from(c) * a + 255 * (255 - a)) / 255) as u8;
        rgb.put_pixel(x, y, image::Rgb([over(p.0[0]), over(p.0[1]), over(p.0[2])]));
    }
    crate::webp::still_rgb(rgb.as_raw(), rgb.width(), rgb.height(), f32::from(quality))
}

const CARD_TRIES: usize = 2;

#[derive(Debug, PartialEq)]
enum Card {
    Settled,
    PictureGone,
}

fn picture_of(embed: &Embed) -> Option<Uuid> {
    embed.image.as_ref().and_then(|image| Uuid::parse_str(&image.id).ok())
}

async fn keep_line(s: &AppState, (room, key): (&str, &str), id: &str, embed: &Embed) -> Result<Card, crate::ApiError> {
    let value = serde_json::to_value(embed).map_err(|_| crate::ApiError::new(axum::http::StatusCode::INTERNAL_SERVER_ERROR, "embed"))?;
    let mut r = s.redis.clone();
    let mut tx = s.db.begin().await?;
    crate::reactions::lock_line(&mut tx, &format!("{key} {id}")).await?;
    if crate::history::line_at(&mut *tx, &mut r, room, id).await?.is_none() {
        let picture: Vec<(Kind, Uuid)> = picture_of(embed).map(|id| (Kind::Image, id)).into_iter().collect();
        let noted = crate::let_go::note_a_group_lines(&mut tx, &picture).await?;
        tx.commit().await?;
        crate::let_go::of_a_group_line(s, noted).await;
        return Ok(Card::Settled);
    }
    if crate::let_go::card_picture_gone(&mut tx, picture_of(embed)).await? {
        return Ok(Card::PictureGone);
    }
    let added = sqlx::query("INSERT INTO chat_embeds (channel, line_id, embed) VALUES ($1, $2, $3) ON CONFLICT (channel, line_id) DO NOTHING")
        .bind(key)
        .bind(id)
        .bind(value)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    if added.rows_affected() > 0 {
        crate::chat::publish_embed(&mut r, room, id, Some(embed)).await?;
    }
    Ok(Card::Settled)
}

async fn keep_dm(s: &AppState, id: i64, embed: &Embed) -> Result<(), sqlx::Error> {
    let value = serde_json::to_value(embed).unwrap_or(serde_json::Value::Null);
    let mut tx = s.db.begin().await?;
    if crate::let_go::card_picture_gone(&mut tx, picture_of(embed)).await? {
        return Ok(());
    }
    let names: Option<(String, String)> = sqlx::query_as(
        "UPDATE dms d SET embed = $2 FROM users f, users t
         WHERE d.id = $1 AND d.embed IS NULL AND NOT d.embed_hidden AND f.id = d.from_id AND t.id = d.to_id
         RETURNING f.name, t.name",
    )
    .bind(id)
    .bind(value)
    .fetch_optional(&mut *tx)
    .await?;
    tx.commit().await?;
    if let Some((from, to)) = names {
        publish_dm(&mut s.redis.clone(), &from, &to, id, Some(embed)).await;
    }
    Ok(())
}

pub(crate) async fn publish_dm(r: &mut Redis, from: &str, to: &str, id: i64, embed: Option<&Embed>) {
    let embed = embed.and_then(|e| serde_json::to_string(e).ok()).unwrap_or_default();
    crate::presence::publish(r, &[("type", "dm_embed".into()), ("name", to.into()), ("from", from.into()), ("id", id.to_string()), ("embed", embed)]).await;
}

pub(crate) fn parse_stored(raw: Option<&str>) -> Option<Embed> {
    raw.filter(|r| !r.is_empty()).and_then(|r| serde_json::from_str(r).ok())
}

pub(crate) fn from_row(embed: Option<serde_json::Value>, hidden: bool) -> Option<Embed> {
    if hidden {
        return None;
    }
    embed.and_then(|v| serde_json::from_value(v).ok())
}

pub(crate) async fn hide_line(Held { mut tx, room, key, slot, .. }: Held, r: &mut Redis, group: &str, id: &str) -> Result<(), crate::ApiError> {
    let picture: Option<String> = sqlx::query_scalar(
        "INSERT INTO chat_embeds (channel, line_id, embed, hidden) VALUES ($1, $2, NULL, true)
         ON CONFLICT (channel, line_id) DO UPDATE SET hidden = true
         RETURNING embed->'image'->>'id'",
    )
    .bind(&key)
    .bind(id)
    .fetch_one(&mut *tx)
    .await?;
    sqlx::query("UPDATE chat_embeds SET embed = NULL WHERE channel = $1 AND line_id = $2").bind(&key).bind(id).execute(&mut *tx).await?;
    if let Some(picture) = picture {
        crate::media::card_hidden(&mut tx, group, &key, &picture).await?;
    }
    tx.commit().await?;
    drop(slot);
    crate::chat::publish_embed(r, &room, id, None).await?;
    Ok(())
}

pub(crate) async fn with_embeds<'a>(db: &PgPool, lines: impl IntoIterator<Item = (&'a str, &'a mut Line)>) {
    let mut lines: Vec<(&str, &mut Line)> = lines.into_iter().collect();
    for (_, line) in lines.iter_mut() {
        line.embed = None;
    }
    if lines.is_empty() {
        return;
    }
    let rooms: Vec<String> = lines.iter().map(|(room, _)| (*room).to_owned()).collect();
    let ids: Vec<String> = lines.iter().map(|(_, line)| line.id.clone()).collect();
    let rows: Vec<(String, String, serde_json::Value)> = match tokio::time::timeout(
        Duration::from_secs(2),
        sqlx::query_as(concat!(
            "SELECT a.room, a.id, e.embed FROM (SELECT DISTINCT * FROM unnest($1::text[], $2::text[])) a(room, id)
             JOIN channels c ON ",
            named_sql!("c", "a.room"),
            " JOIN chat_embeds e ON e.channel = ",
            key_sql!("c"),
            " AND e.line_id = a.id WHERE NOT e.hidden AND e.embed IS NOT NULL"
        ))
        .bind(&rooms)
        .bind(&ids)
        .fetch_all(db),
    )
    .await
    {
        Ok(Ok(rows)) => rows,
        Ok(Err(e)) => {
            log::warn!("cannot read the embeds on {} lines: {e}", lines.len());
            return;
        }
        Err(_) => {
            log::warn!("reading the embeds on {} lines timed out", lines.len());
            return;
        }
    };
    for (room, line_id, embed) in rows {
        if let Some((_, line)) = lines.iter_mut().find(|(r, l)| *r == room && l.id == line_id) {
            line.embed = serde_json::from_value(embed).ok();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn encoded(picture: &DynamicImage, format: ImageFormat) -> Vec<u8> {
        let mut out = Cursor::new(Vec::new());
        picture.write_to(&mut out, format).unwrap();
        out.into_inner()
    }

    #[test]
    fn a_link_in_a_line_is_wanted_once_and_only_if_safe() {
        assert_eq!(wanted("look https://en.wikipedia.org/wiki/Anime#History and https://example.com").as_deref(), Some("https://en.wikipedia.org/wiki/Anime"));
        assert_eq!(wanted("http://169.254.169.254/latest/meta-data/"), None);
        assert_eq!(wanted("http://localhost:8080/admin"), None);
        assert_eq!(wanted("https://www.youtube.com/watch?v=dQw4w9WgXcQ").as_deref(), Some("https://www.youtube.com/watch?v=dQw4w9WgXcQ"));
        assert_eq!(wanted("https://www.youtube.com/@somebody"), None);
        for raw in ["https://www.twitch.tv/directory", "https://www.twitch.tv/settings", "https://clips.twitch.tv/has.a.dot", "https://streamable.com/hello_world"] {
            assert_eq!(wanted(raw), None, "{raw}");
        }
        for raw in ["https://www.twitch.tv/somebody", "https://www.twitch.tv/videos/123", "https://clips.twitch.tv/GoodClip", "https://streamable.com/moo"] {
            assert_eq!(wanted(raw).as_deref(), Some(raw));
        }
        assert_eq!(wanted("https://example.com/clip.mp4"), None);
        assert_eq!(wanted("just words"), None);
    }

    #[test]
    fn a_job_round_trips() {
        let job = Job::Room { room: "g/general".into(), server: "g".into(), id: "1-0".into(), user: Uuid::nil(), url: "https://example.com/".into(), at: 5 };
        let raw = serde_json::to_string(&job).unwrap();
        assert!(raw.contains(r#""kind":"room""#));
        assert_eq!(serde_json::from_str::<Job>(&raw).unwrap(), job);
        let dm = Job::Dm { id: 7, from: Uuid::nil(), to: Uuid::max(), url: "https://example.com/".into(), at: 5 };
        assert_eq!(serde_json::from_str::<Job>(&serde_json::to_string(&dm).unwrap()).unwrap(), dm);
    }

    #[test]
    fn an_old_job_is_dropped() {
        assert!(fresh(now_ms()));
        assert!(!fresh(now_ms() - JOB_MAX_AGE_MS - 1));
    }

    #[test]
    fn a_big_picture_is_shrunk_to_a_small_still() {
        let big = DynamicImage::ImageRgb8(image::RgbImage::from_fn(2000, 1000, |x, y| image::Rgb([(x % 256) as u8, (y % 256) as u8, ((x ^ y) % 256) as u8])));
        let out = shrink(&encoded(&big, ImageFormat::Png)).unwrap();
        assert_eq!(out.mime, "image/webp");
        assert!(out.bytes.len() <= STORED_CAP);
        assert_eq!((out.width, out.height), (MAX_SIDE, MAX_SIDE / 2));
        let back = image::load_from_memory(&out.bytes).unwrap();
        assert_eq!(back.dimensions(), (out.width, out.height));
    }

    #[test]
    fn a_see_through_picture_stays_see_through() {
        let logo = DynamicImage::ImageRgba8(image::RgbaImage::from_fn(64, 64, |x, _| image::Rgba([200, 30, 30, if x < 32 { 0 } else { 255 }])));
        let out = shrink(&encoded(&logo, ImageFormat::Png)).unwrap();
        assert_eq!(out.mime, "image/webp");
        assert_eq!((out.width, out.height), (64, 64));
    }

    #[test]
    fn garbage_tiny_and_unknown_pictures_are_refused() {
        assert!(shrink(b"<html>not a picture</html>").is_none());
        let tiny = DynamicImage::ImageRgb8(image::RgbImage::new(8, 8));
        assert!(shrink(&encoded(&tiny, ImageFormat::Png)).is_none());
        let bmp = DynamicImage::ImageRgb8(image::RgbImage::new(64, 64));
        let mut out = Cursor::new(Vec::new());
        if bmp.write_to(&mut out, ImageFormat::Bmp).is_ok() {
            assert!(shrink(&out.into_inner()).is_none());
        }
    }

    #[tokio::test]
    async fn a_preview_waits_its_turn_like_other_pictures() {
        let photo = DynamicImage::ImageRgb8(image::RgbImage::from_fn(90, 60, |x, y| image::Rgb([x as u8, y as u8, 7])));
        let sent = Bytes::from(encoded(&photo, ImageFormat::Png));
        let alone = shrink(&sent).unwrap().bytes;
        let uploaded = crate::encoding::tests::after_its_turn(shrink_upload(sent.clone())).await.unwrap().unwrap();
        let fetched = crate::encoding::tests::after_its_turn(shrink_fetched(sent)).await.unwrap().unwrap();
        assert_eq!((uploaded.bytes, fetched.bytes), (alone.clone(), alone));
        assert!(shrink_upload(Bytes::from_static(b"no picture")).await.unwrap().is_none());
    }

    #[test]
    fn a_hidden_or_missing_embed_is_none() {
        let embed = Embed { url: "https://example.com/".into(), site: None, title: Some("t".into()), description: None, image: None, color: None };
        let value = serde_json::to_value(&embed).unwrap();
        assert_eq!(from_row(Some(value.clone()), false), Some(embed.clone()));
        assert_eq!(from_row(Some(value), true), None);
        assert_eq!(from_row(None, false), None);
        assert_eq!(parse_stored(Some("")), None);
        assert_eq!(parse_stored(Some(&serde_json::to_string(&embed).unwrap())), Some(embed));
    }

    #[tokio::test]
    #[ignore]
    async fn an_api_that_stops_leaves_new_jobs_to_another() {
        if std::env::var_os("STOPPING_FRESH_PROCESS").is_none() {
            let name = "unfurl::tests::an_api_that_stops_leaves_new_jobs_to_another";
            let run = std::process::Command::new(std::env::current_exe().unwrap()).args(["--exact", name, "--ignored", "--nocapture"]).env("STOPPING_FRESH_PROCESS", "1").output().unwrap();
            let said = format!("{}{}", String::from_utf8_lossy(&run.stdout), String::from_utf8_lossy(&run.stderr));
            assert!(run.status.success() && said.contains("1 passed"), "{said}");
            return;
        }
        let s = crate::test_state(crate::auth::tests::test_db().await, crate::shield::Config::default()).await;
        let url = std::env::var("REDIS_URL").unwrap_or_else(|_| "redis://127.0.0.1:6379/15".into());
        let mut r = s.redis.clone();
        let list: &'static str = Box::leak(format!("unfurl:test-jobs:{}", std::process::id()).into_boxed_str());
        r.lpush::<_, _, ()>(list, 7).await.unwrap();
        crate::socket::start_drain();
        let ended = tokio::time::timeout(Duration::from_secs(3), work(s, url, list, 1, |_, _: i64| async {})).await;
        let left: i64 = r.llen(list).await.unwrap();
        r.del::<_, ()>(list).await.unwrap();
        assert_eq!((ended.is_ok(), left), (true, 1));
    }

    #[tokio::test]
    #[ignore]
    async fn a_user_gets_twenty_outbound_fetches_a_minute() {
        let s = crate::test_state(crate::auth::tests::test_db().await, crate::shield::Config::default()).await;
        let user = Uuid::from_bytes(rand::random());
        for n in 1..=RATE_PER_WINDOW {
            assert!(may_fetch(&s, user).await, "fetch {n}");
        }
        assert!(!may_fetch(&s, user).await, "one past the cap");
        assert!(may_fetch(&s, Uuid::from_bytes(rand::random())).await, "someone else is counted apart");
    }

    #[tokio::test]
    #[ignore]
    async fn a_card_never_names_a_deleted_picture_and_a_late_one_leaves_none() {
        let db = crate::auth::tests::test_db().await;
        let mut s = crate::test_state(db.clone(), crate::shield::Config::default()).await;
        let (bucket, store) = crate::s3::tests::Bucket::open().await;
        s.s3 = store;
        let mut r = s.redis.clone();
        let group = format!("clp{}", std::process::id());
        let channel = format!("{group}/general");
        let place = Place::group(&channel, &group);
        let user = crate::auth::tests::row(&db, &format!("{group}-u"), Some("h")).await;
        sqlx::query("INSERT INTO groups (name, badge, color, public) VALUES ($1, 'CLP', '#5865f2', true)").bind(&group).execute(&db).await.unwrap();
        sqlx::query("INSERT INTO channels (server, name, home) VALUES ($1, 'general', true)").bind(&group).execute(&db).await.unwrap();
        let line = "1729000000000-0";
        crate::history::store(&db, &channel, line, ("someone", Some(user)), "a link", None, (None, None), true, &[], None, &[]).await.unwrap();
        let picture = async || {
            let id: Uuid = sqlx::query_scalar("INSERT INTO chat_images (id, mime, created_by) VALUES (gen_random_uuid(), 'image/webp', $1) RETURNING id").bind(user).fetch_one(&db).await.unwrap();
            media::mark_posted(&db, Kind::Image, &[&id.to_string()], &place).await.unwrap();
            bucket.put(crate::chat_images::key_of(id, "image/webp"));
            id
        };
        let card = |id: Uuid| Embed { url: "https://example.com/".into(), site: None, title: Some("t".into()), description: None, image: Some(EmbedImage { id: id.to_string(), width: 7, height: 5 }), color: None };
        let cards = async || sqlx::query_scalar::<_, i64>("SELECT count(*) FROM chat_embeds WHERE channel = $1").bind(&channel).fetch_one(&db).await.unwrap();

        let old = picture().await;
        let raw = format!("http://127.0.0.1/{group}/old.png");
        remember(&mut r, &picture_key(&raw, &place), card(old).image.as_ref()).await;
        assert!(!was_closed(&db, &old.to_string(), &place).await);
        crate::let_go::files_now(&s, &[(Kind::Image, old)]).await;
        assert!(!bucket.holds(old));
        assert!(was_closed(&db, &old.to_string(), &place).await, "the kept copy of the link is not used again");
        assert_eq!(keep_line(&s, (&channel, &channel), line, &card(old)).await.ok().unwrap(), Card::PictureGone);
        assert_eq!(cards().await, 0);

        let shown = picture().await;
        assert_eq!(keep_line(&s, (&channel, &channel), line, &card(shown)).await.ok().unwrap(), Card::Settled);
        crate::let_go::files_now(&s, &[(Kind::Image, shown)]).await;
        assert!(bucket.holds(shown) && cards().await == 1, "a card keeps its picture");

        let late = picture().await;
        assert_eq!(keep_line(&s, (&channel, &channel), "1729000000001-0", &card(late)).await.ok().unwrap(), Card::Settled);
        assert!(!bucket.holds(late) && cards().await == 1, "its line was deleted first");
        for sql in ["DELETE FROM chat_embeds WHERE channel = $1", "DELETE FROM chat_lines WHERE channel = $1"] {
            sqlx::query(sql).bind(&channel).execute(&db).await.unwrap();
        }
        sqlx::query("DELETE FROM chat_images WHERE created_by = $1").bind(user).execute(&db).await.unwrap();
        sqlx::query("DELETE FROM groups WHERE name = $1").bind(&group).execute(&db).await.unwrap();
        sqlx::query("DELETE FROM users WHERE id = $1").bind(user).execute(&db).await.unwrap();
    }

    #[tokio::test]
    #[ignore]
    async fn a_picture_that_was_closed_goes_on_no_new_card() {
        let db = crate::auth::tests::test_db().await;
        let s = crate::test_state(db.clone(), crate::shield::Config::default()).await;
        let mut r = s.redis.clone();
        let group = format!("pcn{}", std::process::id());
        let channel = format!("{group}/general");
        let place = Place::group(&channel, &group);
        let user = crate::auth::tests::row(&db, &format!("{group}-u"), Some("h")).await;
        sqlx::query("INSERT INTO groups (name, badge, color, public) VALUES ($1, 'PCN', '#5865f2', true)").bind(&group).execute(&db).await.unwrap();
        let uid: Uuid = sqlx::query_scalar("INSERT INTO channels (server, name, home) VALUES ($1, 'general', true) RETURNING uid").bind(&group).fetch_one(&db).await.unwrap();
        let now = now_ms();
        for (n, (what, closed, used)) in
            [("left alone", false, true), ("deleted", true, false), ("hidden", true, false), ("deleted, and on another card", false, true), ("taken down", true, true)].into_iter().enumerate()
        {
            let raw = format!("http://127.0.0.1/{group}/{n}.png");
            let line = |of: usize| format!("{now}-{}", n * 10 + of);
            let id: Uuid = sqlx::query_scalar("INSERT INTO chat_images (id, mime, created_by) VALUES (gen_random_uuid(), 'image/webp', $1) RETURNING id").bind(user).fetch_one(&db).await.unwrap();
            media::mark_posted(&db, Kind::Image, &[&id.to_string()], &place).await.unwrap();
            let image = EmbedImage { id: id.to_string(), width: 700, height: 500 };
            remember(&mut r, &picture_key(&raw, &place), Some(&image)).await;
            let card = Embed { url: "https://example.com/".into(), site: None, title: Some("t".into()), description: None, image: Some(image.clone()), color: None };
            for of in 0..if what == "deleted, and on another card" { 2 } else { 1 } {
                sqlx::query("INSERT INTO chat_embeds (channel, line_id, embed) VALUES ($1, $2, $3)").bind(&channel).bind(line(of)).bind(serde_json::to_value(&card).unwrap()).execute(&db).await.unwrap();
            }
            assert_eq!(picture_for(&s, user, &raw, &place).await, Some(image.clone()), "{what}: before");
            match what {
                "hidden" => hide_line(crate::set_aside::hold(&db, uid).await.unwrap().expect("a channel"), &mut r, &group, &line(0)).await.unwrap(),
                "taken down" => assert_eq!(media::unlist(&db, Kind::Image, id, user).await.unwrap(), media::Unlisted::Gone),
                "left alone" => {}
                _ => {
                    let mut tx = db.begin().await.unwrap();
                    media::line_deleted(&mut tx, &group, &channel, &line(0), &[]).await.unwrap();
                    tx.commit().await.unwrap();
                }
            }
            assert_eq!(picture_for(&s, user, &raw, &place).await, used.then_some(image), "{what}: the link again");
            let open = media::access(&db, Kind::Image, id, None, false).await.unwrap() == Some(media::Access::Private);
            assert_eq!(open, !closed, "{what}: to a visitor");
            sqlx::query("DELETE FROM media_removed WHERE id = $1").bind(id).execute(&db).await.unwrap();
        }
        sqlx::query("DELETE FROM chat_embeds WHERE channel = $1").bind(&channel).execute(&db).await.unwrap();
        sqlx::query("DELETE FROM chat_images WHERE created_by = $1").bind(user).execute(&db).await.unwrap();
        sqlx::query("DELETE FROM groups WHERE name = $1").bind(&group).execute(&db).await.unwrap();
        sqlx::query("DELETE FROM users WHERE id = $1").bind(user).execute(&db).await.unwrap();
    }
}
