use std::collections::BTreeMap;
use std::time::Duration;

use axum::body::Bytes;
use axum::extract::rejection::{BytesRejection, FailedToBufferBody};
use axum::extract::{DefaultBodyLimit, OriginalUri, Path, Query, RawQuery, Request, State};
use axum::http::{header, HeaderMap, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::json;
use tokio::sync::Semaphore;
use uuid::Uuid;

use crate::arriving::Arriving;
use crate::auth::Me;
use crate::media::{self, Kind};
use crate::moderate::{self, UploadKind};
use crate::pictures::{self, Fit};
use crate::s3;
use crate::{ApiError, ApiResult, AppState};

const MAX_BYTES: usize = 1024 * 1024;
pub(crate) const MAX_SOURCE_BYTES: usize = 10 * 1024 * 1024;
const STILL_QUALITIES: [f32; 4] = [82.0, 70.0, 55.0, 40.0];
const STILL_TOO_BIG: &str = "picture too big. 10 mb at most";
const STILL_STORED_TOO_BIG: &str = "picture too big. 1 mb at most once it is a webp";
const MAX_ANIMATED_BYTES: usize = 4 * 1024 * 1024;
const MAX_STORED_ANIMATED_BYTES: usize = 1024 * 1024;
const FIT: Fit = Fit::Within(640, 240);
const RATE_PER_WINDOW: i64 = 30;
const RATE_WINDOW_SECS: i64 = 600;
pub(crate) const THUMB_SIDES: [u32; 3] = [160, SHARE_SIDE, 816];
const SHARE_SIDE: u32 = 320;
const THUMB_QUALITY: f32 = 75.0;
const THUMB_WAIT: Duration = Duration::from_millis(250);
static THUMBS: Semaphore = Semaphore::const_new(2);

pub(crate) fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/chat-images", post(upload))
        .route("/api/chat-images/{id}", get(show).delete(take_down))
        .layer(DefaultBodyLimit::max(MAX_SOURCE_BYTES.max(MAX_ANIMATED_BYTES)))
}

async fn upload(State(s): State<AppState>, Me(me): Me, RawQuery(query): RawQuery, headers: HeaderMap, req: Request) -> ApiResult {
    let me = me.ok_or_else(|| ApiError::new(StatusCode::UNAUTHORIZED, "log in to send a picture"))?;
    let kind = crate::vpn::upload_kind(query.as_deref());
    crate::vpn::upload(&s, me.id, &headers, kind, "chat image upload").await?;
    let (file, _place) = Arriving(req).counted(&me.id.to_string()).await?;
    let body = match file.all().await {
        Ok(body) => body,
        Err(BytesRejection::FailedToBufferBody(FailedToBufferBody::LengthLimitError(_))) => {
            return Err(ApiError::new(StatusCode::PAYLOAD_TOO_LARGE, STILL_TOO_BIG));
        }
        Err(_) => return Err(ApiError::new(StatusCode::BAD_REQUEST, "bad body")),
    };
    let stored = processed(&s, &me.id.to_string(), body).await?;
    let id = store(&s, &me, UploadKind::ChatImage, pictures::WEBP, &stored.bytes, crate::ratelimit::forwarded_ip(&headers).as_deref(), kind).await?;
    let size = pictures::dimensions(&stored.bytes);
    Ok(Json(json!({ "id": id, "width": size.map(|(w, _)| w), "height": size.map(|(_, h)| h) })))
}

pub(crate) async fn processed(s: &AppState, rate_key: &str, body: Bytes) -> Result<pictures::Stored, ApiError> {
    if body.is_empty() {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "empty picture"));
    }
    if pictures::format_of(&body).is_none() {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, if pictures::is_heic(&body) { pictures::HEIC } else { "not a picture" }));
    }
    let animated = moderate::is_animated(&body);
    too_big(animated, body.len())?;
    crate::auth::limit(s, &format!("rl:chatimg:{rate_key}"), RATE_WINDOW_SECS, RATE_PER_WINDOW, "slow down").await?;
    prepare(body).await
}

pub(crate) async fn prepare(body: Bytes) -> Result<pictures::Stored, ApiError> {
    if body.is_empty() {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "empty picture"));
    }
    if pictures::format_of(&body).is_none() {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, if pictures::is_heic(&body) { pictures::HEIC } else { "not a picture" }));
    }
    let animated = moderate::is_animated(&body);
    too_big(animated, body.len())?;
    let stored = match crate::encoding::run(body, move |body| if animated { pictures::to_webp(body, FIT).map(Ok) } else { still_webp(body) }).await? {
        Ok(Ok(stored)) => stored,
        Ok(Err(())) => return Err(ApiError::new(StatusCode::PAYLOAD_TOO_LARGE, STILL_STORED_TOO_BIG)),
        Err(why) => return Err(ApiError::new(StatusCode::BAD_REQUEST, why)),
    };
    if stored.animated && stored.bytes.len() > MAX_STORED_ANIMATED_BYTES {
        return Err(ApiError::new(StatusCode::PAYLOAD_TOO_LARGE, "animation too big. 1 mb at most once it is a webp"));
    }
    Ok(stored)
}

fn still_webp(body: &[u8]) -> Result<Result<pictures::Stored, ()>, &'static str> {
    let format = pictures::format_of(body).ok_or(pictures::NOT_A_PICTURE)?;
    if format == pictures::Format::WebP && pictures::is_cut_webp(body) {
        return Err(pictures::NOT_A_PICTURE);
    }
    let img = pictures::decode_still(body, format)?;
    let turned = pictures::is_turned_webp(body);
    if format == pictures::Format::WebP && !turned && body.len() <= MAX_BYTES {
        return Ok(Ok(pictures::Stored { bytes: pictures::bare_webp(body), animated: false }));
    }
    for quality in STILL_QUALITIES {
        let bytes = if turned { pictures::encode_upright(&img, body, quality)? } else { pictures::encode_still_at(&img, quality)? };
        if fits_stored(bytes.len()) {
            return Ok(Ok(pictures::Stored { bytes, animated: false }));
        }
    }
    Ok(Err(()))
}

fn fits_stored(len: usize) -> bool {
    len <= MAX_BYTES
}

fn too_big(animated: bool, len: usize) -> Result<(), ApiError> {
    match (animated, len) {
        (false, n) if n > MAX_SOURCE_BYTES => Err(ApiError::new(StatusCode::PAYLOAD_TOO_LARGE, STILL_TOO_BIG)),
        (true, n) if n > MAX_ANIMATED_BYTES => Err(ApiError::new(StatusCode::PAYLOAD_TOO_LARGE, "animation too big. 4 mb at most")),
        _ => Ok(()),
    }
}

pub(crate) async fn store(s: &AppState, me: &crate::auth::Account, kind: UploadKind, mime: &str, body: &[u8], ip: Option<&str>, intended: Option<&str>) -> Result<Uuid, ApiError> {
    let sha = media::sha256_hex(body);
    let passed = moderate::check(s, moderate::Upload { kind, who: Some(me.id), ip, mime, key: None, sha: Some(&sha) }, body).await?;
    store_checked(s, me, mime, body, &sha, (ip, intended), passed).await
}

pub(crate) async fn store_checked(s: &AppState, me: &crate::auth::Account, mime: &str, body: &[u8], sha: &str, (ip, intended): (Option<&str>, Option<&str>), passed: moderate::Passed) -> Result<Uuid, ApiError> {
    let size = pictures::dimensions(body).and_then(stored_size);
    let id: Uuid = match sqlx::query_scalar(
        "INSERT INTO chat_images (id, mime, created_by, sha256, uploader_ip, nsfw, graphic, moderated, width, height, intended_kind) VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id",
    )
    .bind(mime)
    .bind(me.id)
    .bind(sha)
    .bind(ip)
    .bind(passed.nsfw)
    .bind(passed.graphic)
    .bind(passed.checked)
    .bind(size.map(|(w, _)| w))
    .bind(size.map(|(_, h)| h))
    .bind(intended)
    .fetch_one(&s.db)
    .await
    {
        Ok(id) => id,
        Err(e) => {
            log::warn!("{}: chat picture row: {e}", me.name);
            return Err(ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, "could not save the picture"));
        }
    };
    if let Err(e) = s3::put(&s.s3, &key_of(id, mime), body, mime).await {
        let _ = sqlx::query("DELETE FROM chat_images WHERE id = $1").bind(id).execute(&s.db).await;
        log::warn!("{}: chat picture: {e}", me.name);
        return Err(ApiError::new(StatusCode::BAD_GATEWAY, "could not save the picture"));
    }
    moderate::set_key(&s.db, passed.row, &key_of(id, mime)).await;
    Ok(id)
}

#[derive(Deserialize, Default)]
struct ShowQuery {
    show: Option<String>,
}

fn thumb_asked(raw: Option<&str>) -> Result<(Option<u32>, bool), ApiError> {
    let Some(raw) = raw else { return Ok((None, false)) };
    if let Some(side) = THUMB_SIDES.into_iter().find(|side| raw == format!("thumb={side}")) {
        return Ok((Some(side), false));
    }
    if raw.split('&').any(|pair| pair.split_once('=').map_or(pair, |(name, _)| name) == "thumb") {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "no such thumbnail size"));
    }
    Ok((None, true))
}

pub(crate) fn thumb_key(id: Uuid, side: u32) -> String {
    format!("chat/{id}-t{side}.webp")
}

pub(crate) async fn delete_stored(store: &s3::Store, id: Uuid, mime: &str) -> Result<(), String> {
    s3::delete(store, &key_of(id, mime)).await?;
    for side in THUMB_SIDES {
        let key = thumb_key(id, side);
        if let Err(e) = s3::delete(store, &key).await {
            log::warn!("chat picture thumbnail {key}: {e}");
        }
    }
    Ok(())
}

fn thumb_size(w: u32, h: u32, side: u32) -> Option<(u32, u32)> {
    let short = w.min(h);
    if short <= side {
        return None;
    }
    let scale = f64::from(side) / f64::from(short);
    Some((((f64::from(w) * scale).round() as u32).max(1), ((f64::from(h) * scale).round() as u32).max(1)))
}

fn thumb_plan(bytes: &[u8], side: u32) -> Option<(u32, u32)> {
    if moderate::is_animated(bytes) {
        return None;
    }
    let (w, h) = pictures::dimensions(bytes)?;
    thumb_size(w, h, side)
}

fn draw_thumb(bytes: &[u8], side: u32) -> Result<Option<Vec<u8>>, &'static str> {
    let format = pictures::format_of(bytes).ok_or(pictures::NOT_A_PICTURE)?;
    if thumb_plan(bytes, side).is_none() {
        return Ok(None);
    }
    let img = pictures::decode_still(bytes, format)?;
    let Some((w, h)) = thumb_size(img.width(), img.height(), side) else { return Ok(Some(bytes.to_vec())) };
    let small = img.resize_exact(w, h, image::imageops::FilterType::CatmullRom);
    let drawn = pictures::encode_still_at(&small, THUMB_QUALITY)?;
    Ok(Some(if drawn.len() < bytes.len() { drawn } else { bytes.to_vec() }))
}

async fn stored_thumb(s: &AppState, id: Uuid, side: u32) -> Option<Vec<u8>> {
    let key = thumb_key(id, side);
    match s3::get(&s.s3, &key).await {
        Ok(found) => found,
        Err(e) => {
            log::warn!("chat picture thumbnail {key}: {e}");
            None
        }
    }
}

pub(crate) async fn card_still(s: &AppState, id: Uuid) -> Option<Vec<u8>> {
    if let Some(bytes) = stored_thumb(s, id, SHARE_SIDE).await {
        return Some(bytes);
    }
    let mime: String = sqlx::query_scalar("SELECT mime FROM chat_images WHERE id = $1").bind(id).fetch_optional(&s.db).await.ok()??;
    s3::get(&s.s3, &key_of(id, &mime)).await.ok().flatten()
}

async fn new_thumb(s: &AppState, id: Uuid, original: &[u8], side: u32) -> Option<Vec<u8>> {
    thumb_plan(original, side)?;
    let key = thumb_key(id, side);
    let Ok(Ok(turn)) = tokio::time::timeout(THUMB_WAIT, THUMBS.acquire()).await else { return None };
    let source = original.to_vec();
    let drawn = crate::encoding::holding(turn, move || draw_thumb(&source, side)).await;
    let drawn = match drawn {
        Ok(Ok(drawn)) => drawn?,
        Ok(Err(why)) => {
            log::warn!("chat picture thumbnail {key}: {why}");
            return None;
        }
        Err(_) => return None,
    };
    if let Err(e) = s3::put(&s.s3, &key, &drawn, pictures::mime_of(&drawn)).await {
        log::warn!("chat picture thumbnail {key}: {e}");
        return Some(drawn);
    }
    if !matches!(media::access(&s.db, Kind::Image, id, None, false).await, Ok(Some(media::Access::Public))) {
        if let Err(e) = s3::delete(&s.s3, &key).await {
            log::warn!("chat picture thumbnail {key}: {e}");
        }
    }
    Some(drawn)
}

const SENSITIVE: &str = "sensitive";

pub(crate) type ShownFacts = (String, bool, bool, Option<Uuid>, bool, Option<bool>, bool);

pub(crate) async fn shown_facts(db: &sqlx::PgPool, id: Uuid) -> Result<Option<ShownFacts>, sqlx::Error> {
    sqlx::query_as(
        "SELECT i.mime, i.nsfw, i.graphic, i.created_by, i.posted_kind IS NOT DISTINCT FROM 'group',
                (SELECT g.adult_content FROM groups g WHERE g.name = i.posted_group),
                i.width IS NULL OR i.height IS NULL
         FROM chat_images i WHERE i.id = $1 AND NOT EXISTS (SELECT 1 FROM media_removed r WHERE r.id = i.id)",
    )
    .bind(id)
    .fetch_optional(db)
    .await
}

async fn show(State(s): State<AppState>, asked: HeaderMap, Me(me): Me, OriginalUri(uri): OriginalUri, Path(id): Path<String>, RawQuery(raw): RawQuery, q: Result<Query<ShowQuery>, axum::extract::rejection::QueryRejection>) -> Result<Response, ApiError> {
    let Ok(id) = Uuid::parse_str(id.trim()) else {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "bad picture"));
    };
    let viewer = me.map(|m| m.id);
    let site_admin = viewer.is_some_and(|v| s.admins.iter().any(|a| a.id == v));
    let Some(access) = media::access(&s.db, Kind::Image, id, viewer, site_admin).await? else {
        return Err(media::missing(&s.db, Kind::Image, id).await);
    };
    if let Some(no) = media::refused(&access) {
        return Err(no);
    }
    let Some((mime, nsfw, graphic, by, in_group, adult_now, no_size)) = shown_facts(&s.db, id).await? else {
        return Err(media::missing(&s.db, Kind::Image, id).await);
    };
    let uploader = viewer.is_some() && by == viewer;
    if moderate::hidden(nsfw, in_group, adult_now.unwrap_or(false), uploader || site_admin) {
        return Err(ApiError::new(StatusCode::FORBIDDEN, moderate::HIDDEN));
    }
    let shown = q.ok().and_then(|Query(q)| q.show).is_some_and(|v| v == "1");
    if (nsfw || graphic) && !shown && !uploader {
        return Err(ApiError::new(StatusCode::CONFLICT, SENSITIVE));
    }
    let (thumb, extra_query) = thumb_asked(raw.as_deref())?;
    let thumb = thumb.filter(|_| access == media::Access::Public);
    let key = key_of(id, &mime);
    let answered = thumb.map_or_else(|| key.clone(), |side| thumb_key(id, side));
    let mut out = HeaderMap::new();
    media::headers(
        &mut out,
        media::CacheFacts {
            access_public: access == media::Access::Public,
            nsfw,
            graphic,
            shown,
            in_group,
            adult_context: adult_now.unwrap_or(false),
            extra_query,
            canonical_path: media::is_canonical_path(Kind::Image, id, uri.path()),
        },
    );
    let etag = media::etag_of(&answered);
    if media::already_has(&asked, &etag) && !no_size {
        return Ok(media::not_modified(etag, out[header::CACHE_CONTROL].clone()));
    }
    let cut = match thumb {
        Some(side) => stored_thumb(&s, id, side).await,
        None => None,
    };
    let (bytes, mime) = match cut {
        Some(bytes) => {
            let mime = pictures::mime_of(&bytes).to_owned();
            (bytes, mime)
        }
        None => {
            let bytes = match s3::get(&s.s3, &key).await {
                Ok(Some(bytes)) => bytes,
                Ok(None) => return Err(ApiError::new(StatusCode::NOT_FOUND, "no such picture")),
                Err(e) => {
                    log::warn!("chat picture {id}: {e}");
                    return Err(ApiError::new(StatusCode::BAD_GATEWAY, "could not load the picture"));
                }
            };
            if no_size {
                backfill_size(&s.db, id, &bytes);
            }
            match thumb {
                Some(side) => match new_thumb(&s, id, &bytes, side).await {
                    Some(drawn) => {
                        let mime = pictures::mime_of(&drawn).to_owned();
                        (drawn, mime)
                    }
                    None => (bytes, mime),
                },
                None => (bytes, mime),
            }
        }
    };
    out.insert(header::CONTENT_TYPE, HeaderValue::from_str(&mime).unwrap_or(HeaderValue::from_static("application/octet-stream")));
    out.insert(header::ETAG, etag);
    Ok((out, bytes).into_response())
}

async fn take_down(State(s): State<AppState>, Me(me): Me, Path(id): Path<String>) -> Result<StatusCode, ApiError> {
    let me = admin(&s, me)?;
    let Ok(id) = Uuid::parse_str(id.trim()) else {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "bad picture"));
    };
    let mime: Option<String> = sqlx::query_scalar("SELECT mime FROM chat_images WHERE id = $1").bind(id).fetch_optional(&s.db).await?;
    let Some(mime) = mime else {
        return Err(media::missing(&s.db, Kind::Image, id).await);
    };
    remove(&s, &me, id, &mime).await?;
    log::info!("{}: took down chat picture {id}", me.name);
    Ok(StatusCode::NO_CONTENT)
}

pub(crate) async fn remove(s: &AppState, me: &crate::auth::Account, id: Uuid, mime: &str) -> Result<(), ApiError> {
    let posted: Option<String> = sqlx::query_scalar("SELECT posted_kind FROM chat_images WHERE id = $1").bind(id).fetch_optional(&s.db).await?.flatten();
    let videos: Vec<(Uuid, String, Option<String>)> =
        sqlx::query_as("SELECT id, mime, posted_kind FROM chat_videos WHERE poster = $1").bind(id).fetch_all(&s.db).await?;
    for (video, video_mime, video_posted) in videos {
        crate::chat_videos::remove_without_poster(s, me, video, &video_mime, video_posted.as_deref()).await?;
        log::info!("{}: took down chat video {video} with its poster {id}", me.name);
    }
    if media::unlist(&s.db, Kind::Image, id, me.id).await? == media::Unlisted::KeptForABoard {
        log::info!("{}: chat picture {id} stays listed for its board post", me.name);
    }
    if let Err(e) = delete_stored(&s.s3, id, mime).await {
        log::warn!("{}: take down chat picture {id}: marked removed but the object stays: {e}", me.name);
    }
    if posted.as_deref() == Some("public") {
        media::purge(Kind::Image, id);
    }
    Ok(())
}

pub(crate) async fn discard(s: &AppState, id: Uuid, mime: &str) {
    if let Err(e) = delete_stored(&s.s3, id, mime).await {
        log::warn!("discard chat picture {id}: {e}");
    }
    let _ = sqlx::query("DELETE FROM chat_images WHERE id = $1").bind(id).execute(&s.db).await;
}

pub(crate) fn admin(s: &AppState, me: Option<crate::auth::Account>) -> Result<crate::auth::Account, ApiError> {
    let me = me.ok_or_else(|| ApiError::new(StatusCode::UNAUTHORIZED, "not logged in"))?;
    if s.admins.iter().any(|a| a.id == me.id) {
        Ok(me)
    } else {
        Err(ApiError::new(StatusCode::FORBIDDEN, "admins only"))
    }
}

pub(crate) type Sizes = BTreeMap<String, [u32; 2]>;

const SIZES_TIMEOUT: Duration = Duration::from_secs(2);

fn stored_size((w, h): (u32, u32)) -> Option<(i32, i32)> {
    let w = i32::try_from(w).ok().filter(|w| *w > 0)?;
    let h = i32::try_from(h).ok().filter(|h| *h > 0)?;
    Some((w, h))
}

fn backfill_size(db: &sqlx::PgPool, id: Uuid, bytes: &[u8]) {
    let Some((w, h)) = pictures::dimensions(bytes).and_then(stored_size) else { return };
    let db = db.clone();
    tokio::spawn(async move {
        if let Err(e) = sqlx::query("UPDATE chat_images SET width = $2, height = $3 WHERE id = $1 AND (width IS NULL OR height IS NULL)").bind(id).bind(w).bind(h).execute(&db).await {
            log::warn!("chat picture {id}: size backfill: {e}");
        }
    });
}

pub(crate) async fn sizes(db: &sqlx::PgPool, ids: &[&str]) -> Sizes {
    let mut uuids: Vec<Uuid> = ids.iter().filter_map(|id| Uuid::parse_str(id).ok()).collect();
    uuids.sort_unstable();
    uuids.dedup();
    if uuids.is_empty() {
        return Sizes::new();
    }
    let rows: Vec<(Uuid, i32, i32)> = match tokio::time::timeout(
        SIZES_TIMEOUT,
        sqlx::query_as("SELECT id, width, height FROM chat_images WHERE id = ANY($1::uuid[]) AND width IS NOT NULL AND height IS NOT NULL").bind(&uuids).fetch_all(db),
    )
    .await
    {
        Ok(Ok(rows)) => rows,
        Ok(Err(e)) => {
            log::warn!("cannot read the sizes of {} pictures: {e}", uuids.len());
            return Sizes::new();
        }
        Err(_) => {
            log::warn!("reading the sizes of {} pictures timed out", uuids.len());
            return Sizes::new();
        }
    };
    sizes_of(ids, rows)
}

fn sizes_of(ids: &[&str], rows: Vec<(Uuid, i32, i32)>) -> Sizes {
    let mut out = Sizes::new();
    for (id, w, h) in rows {
        let (Ok(w), Ok(h)) = (u32::try_from(w), u32::try_from(h)) else { continue };
        if w == 0 || h == 0 {
            continue;
        }
        for asked in ids.iter().filter(|asked| Uuid::parse_str(asked).ok() == Some(id)) {
            out.insert((*asked).to_owned(), [w, h]);
        }
    }
    out
}

pub(crate) fn some_stored_sql() -> String {
    let side = |than: &str| {
        format!(
            "(SELECT i.id, i.mime FROM chat_images i
              WHERE i.id {than} $1 AND i.posted_at IS NOT NULL AND (SELECT r.id FROM media_removed r WHERE r.id = i.id) IS NULL
              ORDER BY i.id LIMIT $2)"
        )
    };
    format!("{} UNION ALL {} LIMIT $2", side(">="), side("<"))
}

pub(crate) async fn some_stored(db: &mut sqlx::PgConnection, most: usize) -> Result<Vec<String>, sqlx::Error> {
    let rows: Vec<(Uuid, String)> = sqlx::query_as(&some_stored_sql()).bind(Uuid::from_u128(rand::random())).bind(most as i64).fetch_all(db).await?;
    Ok(rows.into_iter().map(|(id, mime)| key_of(id, &mime)).collect())
}

pub(crate) fn key_of(id: Uuid, mime: &str) -> String {
    let ext = if mime == "image/webp" { "webp" } else { "jpg" };
    format!("chat/{id}.{ext}")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_stored_size_needs_two_positive_sides_that_fit_a_column() {
        assert_eq!(stored_size((640, 240)), Some((640, 240)));
        assert_eq!(stored_size((0, 240)), None);
        assert_eq!(stored_size((640, 0)), None);
        assert_eq!(stored_size((u32::MAX, 10)), None);
    }

    #[test]
    fn sizes_are_keyed_by_the_id_as_the_line_wrote_it() {
        let a = Uuid::from_u128(1);
        let b = Uuid::from_u128(2);
        let upper = a.to_string().to_uppercase();
        let ids = [upper.as_str(), "not a uuid"];
        let found = sizes_of(&ids, vec![(a, 640, 240), (b, 10, 10)]);
        assert_eq!(found.len(), 1);
        assert_eq!(found.get(&upper), Some(&[640, 240]));
        assert!(sizes_of(&[a.to_string().as_str()], vec![(a, 0, 5), (a, -3, 5)]).is_empty(), "a bad row gives no size");
    }

    #[test]
    fn the_stored_webp_reports_its_own_size() {
        let img = image::DynamicImage::new_rgb8(64, 24);
        let bytes = pictures::encode_still(&img).unwrap();
        assert_eq!(pictures::dimensions(&bytes), Some((64, 24)));
        assert_eq!(pictures::dimensions(b"nope"), None);
    }

    #[test]
    fn stills_may_be_sent_up_to_ten_mb_and_animations_up_to_four() {
        assert_eq!(MAX_SOURCE_BYTES, 10 * 1024 * 1024);
        assert!(too_big(false, MAX_SOURCE_BYTES).is_ok());
        assert_eq!(too_big(false, MAX_SOURCE_BYTES + 1).unwrap_err().0, StatusCode::PAYLOAD_TOO_LARGE);
        assert!(too_big(true, MAX_BYTES + 1).is_ok());
        assert!(too_big(true, MAX_ANIMATED_BYTES).is_ok());
        assert_eq!(too_big(true, MAX_ANIMATED_BYTES + 1).unwrap_err().0, StatusCode::PAYLOAD_TOO_LARGE);
    }

    #[test]
    fn a_still_is_kept_up_to_one_mb_once_it_is_a_webp() {
        assert_eq!(MAX_BYTES, 1024 * 1024);
        assert!(fits_stored(MAX_BYTES));
        assert!(!fits_stored(MAX_BYTES + 1));
    }

    #[test]
    fn a_small_webp_still_is_kept_as_sent() {
        let img = image::DynamicImage::new_rgb8(64, 48);
        let webp = pictures::encode_still(&img).unwrap();
        assert_eq!(still_webp(&webp).unwrap().unwrap().bytes, webp);
    }

    #[test]
    fn a_turned_webp_still_is_sent_back_upright() {
        for (orientation, size) in [(1, (80, 40)), (3, (80, 40)), (6, (40, 80)), (8, (40, 80))] {
            let sent = pictures::tests::noted_webp(orientation, 80, 40);
            let stored = still_webp(&sent).unwrap().unwrap().bytes;
            assert_eq!(pictures::dimensions(&stored), Some(size), "orientation {orientation}");
            assert!(!stored.windows(4).any(|c| c == b"EXIF"), "orientation {orientation}");
        }
    }

    #[test]
    fn a_still_keeps_its_full_size() {
        let img = image::DynamicImage::new_rgb8(3000, 2000);
        let mut png = Vec::new();
        img.write_to(&mut std::io::Cursor::new(&mut png), image::ImageFormat::Png).unwrap();
        let stored = still_webp(&png).unwrap().unwrap();
        let back = pictures::decode_still(&stored.bytes, pictures::Format::WebP).unwrap();
        assert_eq!((back.width(), back.height()), (3000, 2000));
        assert!(!stored.animated);
    }

    #[test]
    fn a_thumbnail_is_asked_by_a_known_side_only() {
        assert_eq!(thumb_asked(None).unwrap(), (None, false));
        assert_eq!(thumb_asked(Some("thumb=160")).unwrap(), (Some(160), false));
        assert_eq!(thumb_asked(Some("thumb=320")).unwrap(), (Some(320), false));
        assert_eq!(thumb_asked(Some("thumb=816")).unwrap(), (Some(816), false));
        assert_eq!(thumb_asked(Some("show=1")).unwrap(), (None, true));
        assert_eq!(thumb_asked(Some("")).unwrap(), (None, true));
        assert_eq!(thumb_asked(Some("v=3")).unwrap(), (None, true));
        for bad in [
            "thumb=161",
            "thumb=720",
            "thumb=",
            "thumb",
            "thumb=abc",
            "thumb=+160",
            "thumb=0160",
            "thumb=160&",
            "&thumb=160",
            "thumb=160&thumb=160",
            "show=1&thumb=160",
            "thumb=160&v=1",
            "thumb=4096",
        ] {
            assert_eq!(thumb_asked(Some(bad)).unwrap_err().0, StatusCode::BAD_REQUEST, "{bad}");
        }
    }

    #[test]
    fn only_the_purged_thumbnail_queries_are_cacheable() {
        let id = Uuid::nil();
        let purged = media::purge_paths(Kind::Image, id);
        for side in THUMB_SIDES {
            let query = format!("thumb={side}");
            assert_eq!(thumb_asked(Some(&query)).unwrap(), (Some(side), false));
            assert!(purged.contains(&format!("/api/chat-images/{id}?{query}")));
        }
    }

    #[test]
    fn a_thumbnail_plan_reads_only_the_header() {
        let big = pictures::encode_still(&image::DynamicImage::new_rgb8(800, 600)).unwrap();
        assert_eq!(thumb_plan(&big, 160), Some((213, 160)));
        let small = pictures::encode_still(&image::DynamicImage::new_rgb8(120, 90)).unwrap();
        assert_eq!(thumb_plan(&small, 160), None);
        assert_eq!(thumb_plan(b"nope", 160), None);
        let gif = crate::pictures::tests::gif(&[[255, 0, 0], [0, 255, 0]], 400, 400);
        assert_eq!(thumb_plan(&gif, 160), None);
    }

    #[test]
    fn a_thumbnail_shrinks_the_short_side_and_never_grows() {
        assert_eq!(thumb_size(1000, 1000, 160), Some((160, 160)));
        assert_eq!(thumb_size(1920, 1080, 320), Some((569, 320)));
        assert_eq!(thumb_size(600, 2400, 160), Some((160, 640)));
        assert_eq!(thumb_size(1920, 1080, 816), Some((1451, 816)));
        assert_eq!(thumb_size(3024, 4032, 816), Some((816, 1088)));
        assert_eq!(thumb_size(1280, 720, 816), None);
        assert_eq!(thumb_size(320, 2000, 320), None);
        assert_eq!(thumb_size(100, 80, 160), None);
    }

    #[test]
    fn a_big_still_draws_a_smaller_webp_and_a_small_one_is_left_alone() {
        let big = image::DynamicImage::ImageRgb8(image::RgbImage::from_fn(1000, 800, |x, y| image::Rgb([(x % 251) as u8, (y % 241) as u8, ((x * y) % 239) as u8])));
        let bytes = pictures::encode_still(&big).unwrap();
        let drawn = draw_thumb(&bytes, 160).unwrap().unwrap();
        assert!(drawn.len() < bytes.len());
        assert_eq!(pictures::dimensions(&drawn), Some((200, 160)));
        let small = pictures::encode_still(&image::DynamicImage::new_rgb8(120, 90)).unwrap();
        assert_eq!(draw_thumb(&small, 160).unwrap(), None);
    }

    #[test]
    fn thumbnails_sit_beside_the_original() {
        let id = Uuid::nil();
        assert_eq!(thumb_key(id, 160), format!("chat/{id}-t160.webp"));
        assert_ne!(thumb_key(id, 160), key_of(id, pictures::WEBP));
        assert_ne!(media::etag_of(&thumb_key(id, 160)), media::etag_of(&key_of(id, pictures::WEBP)));
        assert_ne!(media::etag_of(&thumb_key(id, 160)), media::etag_of(&thumb_key(id, 320)));
        assert_ne!(media::etag_of(&thumb_key(id, 816)), media::etag_of(&thumb_key(id, 320)));
    }

    #[test]
    fn old_jpeg_pictures_keep_their_key_and_new_ones_are_webp() {
        let id = Uuid::nil();
        assert_eq!(key_of(id, "image/jpeg"), format!("chat/{id}.jpg"));
        assert_eq!(key_of(id, pictures::WEBP), format!("chat/{id}.webp"));
    }
}
