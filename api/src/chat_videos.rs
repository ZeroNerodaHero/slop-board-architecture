use std::fs::File;
use std::io::Read as _;
use std::os::unix::fs::{MetadataExt as _, OpenOptionsExt as _, PermissionsExt as _};
use std::path::{Path as FsPath, PathBuf};
use std::process::{Command, Stdio};
use std::sync::Arc;
use std::time::{Duration, Instant, SystemTime};

use axum::body::Bytes;
use axum::extract::rejection::{BytesRejection, FailedToBufferBody};
use axum::extract::{DefaultBodyLimit, OriginalUri, Path, RawQuery, Request, State};
use axum::http::{header, HeaderMap, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::json;
use sqlx::PgPool;
use uuid::Uuid;

use crate::arriving::{Arriving, Place};
use crate::auth::{Account, Me};
use crate::encoding::{Line, AT_ONCE, TRY_AGAIN};
use crate::finish::Caller;
use crate::media::{self, Kind};
use crate::pictures::WEBP;
use crate::video_convert::{self, KIND, NO_VIDEO, SOUND};
use crate::{chat_images, late, machine_turn, s3};
use crate::{ApiError, ApiResult, AppState};

#[derive(Clone, Copy)]
pub(crate) struct Limits {
    pub(crate) max_bytes: usize,
    pub(crate) max_ms: u64,
    pub(crate) too_big: &'static str,
    pub(crate) too_long: &'static str,
}

const CHAT_LIMITS: Limits = Limits { max_bytes: 10 * 1024 * 1024, max_ms: 30_000, too_big: "video too big. 10 mb at most", too_long: "video too long. 30 seconds at most" };
pub(crate) const BOARD_LIMITS: Limits = Limits { max_bytes: 25 * 1024 * 1024, max_ms: 120_000, too_big: "video too big. 25 mb at most", too_long: "video too long. 2 minutes at most" };
const SLACK_MS: u64 = 500;
const RATE_PER_WINDOW: i64 = 5;
const RATE_WINDOW_SECS: i64 = 600;
pub(crate) static JOBS: Line = Line::of("video");
pub(crate) static CONVERTS: Line = Line::patient("video", LONGEST_WAIT);
const LONGEST_WAIT: Duration = Duration::from_secs(600);

pub(crate) fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/chat-videos", post(upload).layer(DefaultBodyLimit::max(CHAT_LIMITS.max_bytes)))
        .route("/api/chat-videos/{id}", get(show).delete(take_down))
}

pub(crate) async fn video_of(db: &PgPool, id: &str) -> Result<Option<crate::chat::Video>, sqlx::Error> {
    let Ok(id) = Uuid::parse_str(id) else { return Ok(None) };
    let row: Option<(Option<Uuid>, i32, i32, i32, i32)> =
        sqlx::query_as("SELECT poster, duration_ms, width, height, bytes FROM chat_videos WHERE id = $1").bind(id).fetch_optional(db).await?;
    Ok(row.and_then(|(poster, duration_ms, width, height, bytes)| Some(video_row(id, poster?, duration_ms, width, height, bytes))))
}

pub(crate) fn video_row(id: Uuid, poster: Uuid, duration_ms: i32, width: i32, height: i32, bytes: i32) -> crate::chat::Video {
    let positive = |n: i32| u32::try_from(n).ok().filter(|n| *n > 0);
    crate::chat::Video {
        id: id.to_string(),
        poster: poster.to_string(),
        duration_ms: positive(duration_ms).map(u64::from),
        width: positive(width),
        height: positive(height),
        bytes: positive(bytes).map(u64::from),
    }
}

async fn upload(State(s): State<AppState>, Me(me): Me, RawQuery(query): RawQuery, headers: HeaderMap, req: Request) -> Result<Response, ApiError> {
    let me = me.ok_or_else(|| ApiError::new(StatusCode::UNAUTHORIZED, "log in to send a video"))?;
    let kind = crate::vpn::upload_kind(query.as_deref());
    crate::vpn::upload(&s, me.id, &headers, kind, "chat video upload").await?;
    let (file, place) = Arriving(req).counted(&me.id.to_string()).await?;
    let body = match file.all().await {
        Ok(body) => body,
        Err(BytesRejection::FailedToBufferBody(FailedToBufferBody::LengthLimitError(_))) => return Err(too_big(CHAT_LIMITS)),
        Err(_) => return Err(ApiError::new(StatusCode::BAD_REQUEST, "bad body")),
    };
    let ip = crate::ratelimit::forwarded_ip(&headers);
    Ok(late::answer(&headers, HeaderMap::new(), async move { store(&s, &me, kind, ip, body, place).await.into_response() }).await)
}

async fn store(s: &AppState, me: &Account, kind: Option<&'static str>, ip: Option<String>, body: Bytes, place: Arc<Place<'static>>) -> ApiResult {
    let ready = processed(s, me, body).await?;
    let sha = media::sha256_hex(&ready.poster);
    let up = crate::moderate::Upload { kind: crate::moderate::UploadKind::VideoPoster, who: Some(me.id), ip: ip.as_deref(), mime: WEBP, key: None, sha: Some(&sha) };
    let passed = crate::moderate::check_frames(s, up, &ready.poster, ready.frames).await?;
    let poster = chat_images::store_checked(s, me, WEBP, &ready.poster, &sha, (ip.as_deref(), kind), passed).await?;
    let id: Uuid = match sqlx::query_scalar(
        "INSERT INTO chat_videos (id, mime, bytes, duration_ms, poster, created_by, sha256, uploader_ip, width, height, intended_kind)
         VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id",
    )
    .bind(ready.mime)
    .bind(ready.video.len() as i32)
    .bind(ready.duration_ms as i32)
    .bind(poster)
    .bind(me.id)
    .bind(media::sha256_hex(&ready.video))
    .bind(ip.as_deref())
    .bind(ready.size.map_or(0, |(w, _)| w as i32))
    .bind(ready.size.map_or(0, |(_, h)| h as i32))
    .bind(kind)
    .fetch_one(&s.db)
    .await
    {
        Ok(id) => id,
        Err(e) => {
            chat_images::discard(s, poster, WEBP).await;
            log::warn!("{}: chat video row: {e}", me.name);
            return Err(ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, "could not save the video"));
        }
    };
    let video = place.keeps(Bytes::from(ready.video));
    if let Err(e) = s3::put_file(&s.s3, &key_of(id, ready.mime), &video, ready.mime).await {
        let _ = sqlx::query("DELETE FROM chat_videos WHERE id = $1").bind(id).execute(&s.db).await;
        chat_images::discard(s, poster, WEBP).await;
        log::warn!("{}: chat video: {e}", me.name);
        return Err(ApiError::new(StatusCode::BAD_GATEWAY, "could not save the video"));
    }
    log::info!("{}: chat video {id} ({} bytes in, {} kept, {} ms, {}, {})", me.name, ready.bytes_in, video.len(), ready.duration_ms, ready.mime, ready.how);
    Ok(Json(json!({
        "id": id,
        "poster": poster,
        "duration_ms": ready.duration_ms,
        "width": ready.size.map(|(w, _)| w),
        "height": ready.size.map(|(_, h)| h),
        "bytes": video.len()
    })))
}

pub(crate) async fn processed(s: &AppState, me: &Account, body: Bytes) -> Result<Ready, ApiError> {
    let mime = checked(&body, CHAT_LIMITS)?;
    crate::auth::limit(s, &format!("rl:chatvid:{}", me.id), RATE_WINDOW_SECS, RATE_PER_WINDOW, "slow down").await?;
    finish(s, body, mime, CHAT_LIMITS, &me.name, &me.id.to_string()).await
}

pub(crate) async fn process_board(s: &AppState, body: Bytes, sender: &str) -> Result<Ready, ApiError> {
    let mime = checked(&body, BOARD_LIMITS)?;
    finish(s, body, mime, BOARD_LIMITS, "board", sender).await
}

fn checked(body: &[u8], limits: Limits) -> Result<&'static str, ApiError> {
    if body.is_empty() {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "empty video"));
    }
    if body.len() > limits.max_bytes {
        return Err(too_big(limits));
    }
    let probe = probe(body).map_err(|why| ApiError::new(StatusCode::BAD_REQUEST, why))?;
    if probe.duration_ms.is_some_and(|ms| ms > limits.max_ms + SLACK_MS) {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, limits.too_long));
    }
    Ok(probe.mime)
}

async fn finish(s: &AppState, body: Bytes, mime: &'static str, limits: Limits, who: &str, sender: &str) -> Result<Ready, ApiError> {
    let ready = {
        let place = CONVERTS.place(sender, body.len()).await?;
        let turn = machine_turn::of(&s.redis, "video", AT_ONCE, LONGEST_WAIT).await.ok_or_else(|| ApiError::new(StatusCode::SERVICE_UNAVAILABLE, TRY_AGAIN))?;
        let caller = Caller::now();
        match crate::encoding::holding((place, turn), move || prepare(&body, mime, limits, &caller)).await {
            Ok(ready) => ready,
            Err(e) => Err(Failed::Broken(format!("the ffmpeg thread: {e}"))),
        }
    };
    let ready = match ready {
        Ok(ready) => ready,
        Err(Failed::Refused(why)) => return Err(ApiError::new(StatusCode::BAD_REQUEST, why)),
        Err(Failed::Broken(why)) => {
            log::warn!("{who}: video: {why}");
            return Err(ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, "could not read that video"));
        }
    };
    if ready.video.len() > limits.max_bytes {
        return Err(too_big(limits));
    }
    Ok(ready)
}

fn too_big(limits: Limits) -> ApiError {
    ApiError::new(StatusCode::PAYLOAD_TOO_LARGE, limits.too_big)
}

async fn show(State(s): State<AppState>, Me(me): Me, OriginalUri(uri): OriginalUri, Path(id): Path<String>, RawQuery(raw): RawQuery, headers: HeaderMap) -> Result<Response, ApiError> {
    let Ok(id) = Uuid::parse_str(id.trim()) else {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "bad video"));
    };
    let viewer = me.map(|m| m.id);
    let site_admin = viewer.is_some_and(|v| s.admins.iter().any(|a| a.id == v));
    let Some(access) = media::access(&s.db, Kind::Video, id, viewer, site_admin).await? else {
        return Err(media::missing(&s.db, Kind::Video, id).await);
    };
    if let Some(no) = media::refused(&access) {
        return Err(no);
    }
    #[allow(clippy::type_complexity)]
    let row: Option<(String, i32, Option<Uuid>, bool, bool, bool, bool, Option<bool>, Option<Uuid>)> = sqlx::query_as(
        "SELECT v.mime, v.bytes, v.created_by, p.id IS NOT NULL, COALESCE(p.nsfw, false), COALESCE(p.graphic, false), v.posted_kind IS NOT DISTINCT FROM 'group',
                (SELECT g.adult_content FROM groups g WHERE g.name = v.posted_group), v.poster
         FROM chat_videos v LEFT JOIN chat_images p ON p.id = v.poster WHERE v.id = $1 AND NOT EXISTS (SELECT 1 FROM media_removed r WHERE r.id = v.id)",
    )
    .bind(id)
    .fetch_optional(&s.db)
    .await?;
    let Some((mime, len, by, poster_present, nsfw, graphic, in_group, adult_now, poster)) = row else {
        return Err(media::missing(&s.db, Kind::Video, id).await);
    };
    let (nsfw, graphic) = poster_flags(poster_present, nsfw, graphic);
    let uploader = viewer.is_some() && by == viewer;
    let exempt = uploader || site_admin;
    if crate::moderate::hidden(nsfw, in_group, adult_now.unwrap_or(false), exempt) {
        return Err(ApiError::new(StatusCode::FORBIDDEN, crate::moderate::HIDDEN));
    }
    let shown = raw.as_deref().is_some_and(|q| q.split('&').any(|pair| pair == "show=1"));
    if let Some(poster) = poster.filter(|_| access == media::Access::Public) {
        if !poster_present {
            let gone: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM media_removed WHERE id = $1)").bind(poster).fetch_one(&s.db).await?;
            if gone {
                return Err(media::missing(&s.db, Kind::Image, poster).await);
            }
        } else if nsfw || graphic {
            if !crate::board_nsfw::of_picture(&s.db, poster).await?.open {
                return Err(ApiError::new(StatusCode::FORBIDDEN, crate::moderate::HIDDEN));
            }
            if !shown {
                return Err(ApiError::new(StatusCode::CONFLICT, chat_images::SENSITIVE));
            }
        }
    }
    let len = len.max(0) as u64;
    let key = key_of(id, &mime);
    let mut out = HeaderMap::new();
    out.insert(header::CONTENT_TYPE, HeaderValue::from_str(&mime).unwrap_or(HeaderValue::from_static("application/octet-stream")));
    out.insert(header::ACCEPT_RANGES, HeaderValue::from_static("bytes"));
    media::headers(
        &mut out,
        media::CacheFacts {
            access_public: access == media::Access::Public,
            nsfw,
            graphic,
            shown,
            in_group,
            adult_context: adult_now.unwrap_or(false),
            extra_query: raw.is_some(),
            canonical_path: media::is_canonical_path(Kind::Video, id, uri.path()),
        },
    );
    let asked = headers.get(header::RANGE).and_then(|v| v.to_str().ok());
    let range = match range_of(asked, len) {
        Ok(range) => range,
        Err(()) => {
            out.insert(header::CONTENT_RANGE, HeaderValue::from_str(&format!("bytes */{len}")).unwrap_or(HeaderValue::from_static("bytes */0")));
            out.insert(header::CACHE_CONTROL, HeaderValue::from_static(media::PRIVATE_CACHE));
            return Ok((StatusCode::RANGE_NOT_SATISFIABLE, out).into_response());
        }
    };
    let file = match s3::open(&s.s3, &key, range, len).await {
        Ok(Some(file)) => file,
        Ok(None) => return Err(ApiError::new(StatusCode::NOT_FOUND, "no such video")),
        Err(e) => {
            log::warn!("chat video {id}: {e}");
            return Err(ApiError::new(StatusCode::BAD_GATEWAY, "could not load the video"));
        }
    };
    match range {
        Some((start, _)) => {
            let end = start + file.len().saturating_sub(1);
            if let Ok(v) = HeaderValue::from_str(&format!("bytes {start}-{end}/{len}")) {
                out.insert(header::CONTENT_RANGE, v);
            }
            Ok((StatusCode::PARTIAL_CONTENT, out, file).into_response())
        }
        None => Ok((StatusCode::OK, out, file).into_response()),
    }
}

async fn take_down(State(s): State<AppState>, Me(me): Me, Path(id): Path<String>) -> Result<StatusCode, ApiError> {
    let me = chat_images::admin(&s, me)?;
    let Ok(id) = Uuid::parse_str(id.trim()) else {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "bad video"));
    };
    let row: Option<(String, Option<Uuid>, Option<String>)> =
        sqlx::query_as("SELECT mime, poster, posted_kind FROM chat_videos WHERE id = $1").bind(id).fetch_optional(&s.db).await?;
    let Some((mime, poster, posted)) = row else {
        return Err(media::missing(&s.db, Kind::Video, id).await);
    };
    remove_without_poster(&s, &me, id, &mime, posted.as_deref()).await?;
    if let Some(poster) = poster {
        let mime: Option<String> = crate::db_pool::follow_up(|| sqlx::query_scalar("SELECT mime FROM chat_images WHERE id = $1").bind(poster).fetch_optional(&s.db)).await?;
        if let Some(mime) = mime {
            crate::db_pool::follow_up(|| chat_images::remove(&s, &me, poster, &mime)).await?;
        }
    }
    log::info!("{}: took down chat video {id}", me.name);
    Ok(StatusCode::NO_CONTENT)
}

pub(crate) async fn remove_without_poster(s: &AppState, me: &crate::auth::Account, id: Uuid, mime: &str, posted: Option<&str>) -> Result<(), ApiError> {
    if let Err(e) = s3::delete(&s.s3, &key_of(id, mime)).await {
        log::warn!("{}: take down chat video {id}: {e}", me.name);
        return Err(ApiError::new(StatusCode::BAD_GATEWAY, "could not delete the video"));
    }
    let mut tx = s.db.begin().await?;
    let file: Option<Uuid> = sqlx::query_scalar("SELECT id FROM board_post_files WHERE video_id = $1 FOR UPDATE").bind(id).fetch_optional(&mut *tx).await?;
    if let Some(file) = file {
        media::remember_removed(&mut *tx, Kind::File, file, Some(me.id)).await?;
        sqlx::query("DELETE FROM board_post_files WHERE id = $1").bind(file).execute(&mut *tx).await?;
    }
    media::remember_removed(&mut *tx, Kind::Video, id, Some(me.id)).await?;
    sqlx::query("DELETE FROM chat_videos WHERE id = $1").bind(id).execute(&mut *tx).await?;
    tx.commit().await?;
    if posted == Some("public") {
        media::purge(Kind::Video, id);
    }
    if let Some(file) = file {
        media::purge(Kind::File, file);
    }
    Ok(())
}

fn poster_flags(poster_present: bool, nsfw: bool, graphic: bool) -> (bool, bool) {
    (!poster_present || nsfw, !poster_present || graphic)
}

pub(crate) fn range_of(asked: Option<&str>, len: u64) -> Result<Option<(u64, u64)>, ()> {
    let Some(spec) = asked.and_then(|a| a.trim().strip_prefix("bytes=")) else { return Ok(None) };
    if spec.contains(',') || len == 0 {
        return Ok(None);
    }
    let Some((a, b)) = spec.trim().split_once('-') else { return Ok(None) };
    let (a, b) = (a.trim(), b.trim());
    if a.is_empty() {
        let Ok(n) = b.parse::<u64>() else { return Ok(None) };
        if n == 0 {
            return Err(());
        }
        return Ok(Some((len - n.min(len), len - 1)));
    }
    let Ok(start) = a.parse::<u64>() else { return Ok(None) };
    let end = if b.is_empty() {
        len - 1
    } else {
        match b.parse::<u64>() {
            Ok(end) if end >= start => end.min(len - 1),
            _ => return Ok(None),
        }
    };
    if start >= len {
        return Err(());
    }
    Ok(Some((start, end)))
}

pub(crate) fn key_of(id: Uuid, mime: &str) -> String {
    let ext = if mime == "video/webm" { "webm" } else { "mp4" };
    format!("chat-videos/{id}.{ext}")
}

#[derive(Debug)]
pub(crate) struct Ready {
    pub(crate) mime: &'static str,
    pub(crate) video: Vec<u8>,
    pub(crate) poster: Vec<u8>,
    pub(crate) frames: Vec<Vec<u8>>,
    pub(crate) duration_ms: u64,
    pub(crate) size: Option<(u32, u32)>,
    pub(crate) bytes_in: usize,
    pub(crate) how: &'static str,
}

#[derive(Debug, PartialEq)]
pub(crate) enum Failed {
    Refused(&'static str),
    Broken(String),
}

const STOPPED: &str = "upload stopped";
const UNKNOWN_LENGTH: &str = "could not tell how long that video is";
pub(crate) const UNREADABLE: &str = "could not read that video";

pub(crate) const PROBE_TIMEOUT: Duration = Duration::from_secs(15);
pub(crate) const COPY_TIMEOUT: Duration = Duration::from_secs(30);
const POSTER_TIMEOUT: Duration = Duration::from_secs(15);
const SAMPLE_TIMEOUT: Duration = Duration::from_secs(60);
const MIN_SAMPLE_STEP_SECS: f64 = 0.25;
const SCENE_CUT: f64 = 0.3;
pub(crate) const MAX_PROBE_OUTPUT: u64 = 16 * 1024 * 1024;
const MAX_POSTER_BYTES: usize = 256 * 1024;

pub(crate) fn bin(var: &str, name: &str) -> String {
    std::env::var(var).ok().filter(|v| !v.is_empty()).unwrap_or_else(|| name.to_owned())
}

const SCRATCH: &str = "chat-video-";
const HELD: &str = "held";
const LEFT_AFTER: Duration = Duration::from_secs(3600);

pub(crate) struct Scratch {
    dir: PathBuf,
    _held: Option<File>,
}

impl Scratch {
    pub(crate) fn new() -> std::io::Result<Scratch> {
        Scratch::under(&std::env::temp_dir())
    }

    fn under(root: &FsPath) -> std::io::Result<Scratch> {
        let dir = root.join(format!("{SCRATCH}{}", Uuid::from_u128(rand::random())));
        std::fs::create_dir(&dir)?;
        std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o700))?;
        let held = File::create_new(dir.join(HELD)).ok().filter(|held| held.try_lock().is_ok());
        Ok(Scratch { dir, _held: held })
    }

    pub(crate) fn file(&self, name: &str) -> PathBuf {
        self.dir.join(name)
    }
}

impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}

pub(crate) fn clear_left() {
    let cleared = clear_left_in(&std::env::temp_dir(), SystemTime::now());
    if cleared > 0 {
        log::info!("removed {cleared} video folders an api left when it was stopped");
    }
}

fn clear_left_in(root: &FsPath, now: SystemTime) -> usize {
    let Ok(entries) = std::fs::read_dir(root) else { return 0 };
    entries
        .flatten()
        .filter(|entry| entry.file_name().to_str().is_some_and(is_scratch))
        .filter(|entry| left_behind(&entry.path(), now).is_some_and(|_held| std::fs::remove_dir_all(entry.path()).is_ok()))
        .count()
}

fn is_scratch(name: &str) -> bool {
    name.strip_prefix(SCRATCH).is_some_and(|id| Uuid::parse_str(id).is_ok_and(|uuid| uuid.to_string() == id))
}

fn left_behind(dir: &FsPath, now: SystemTime) -> Option<File> {
    let made = std::fs::symlink_metadata(dir).ok()?;
    if !made.is_dir() || made.uid() != unsafe { libc::geteuid() } {
        return None;
    }
    let mut newest = made.modified().ok()?;
    for entry in std::fs::read_dir(dir).ok()? {
        newest = newest.max(entry.ok()?.metadata().ok()?.modified().ok()?);
    }
    if now.duration_since(newest).ok()? < LEFT_AFTER {
        return None;
    }
    let held = File::options().read(true).custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK).open(dir.join(HELD)).ok()?;
    if !held.metadata().ok()?.is_file() {
        return None;
    }
    held.try_lock().ok()?;
    Some(held)
}

fn prepare(body: &[u8], mime: &'static str, limits: Limits, caller: &Caller) -> Result<Ready, Failed> {
    let begun = Instant::now();
    let demuxer = demuxer_of(mime);
    let scratch = Scratch::new().map_err(|e| Failed::Broken(format!("scratch dir: {e}")))?;
    let input = scratch.file("in");
    std::fs::write(&input, body).map_err(|e| Failed::Broken(format!("write the upload: {e}")))?;

    let look = video_convert::look(&scratch, &input, demuxer)?;
    let packets = video_convert::packets(&scratch, &input, demuxer, &look.picked)?;
    let duration_ms = length_of(look.duration_ms, packets.end_ms, limits)?;
    let max_ms = limits.max_ms + SLACK_MS;
    let job = video_convert::Job { scratch: &scratch, input: &input, demuxer, picked: &look.picked, packets: &packets, duration_ms, max_ms, max_bytes: limits.max_bytes, caller };
    let kept = video_convert::keep(&job)?;

    let size = size_of(&scratch, &kept.file, MP4);
    let poster = poster(&scratch, &kept.file, MP4)?;
    let poster = crate::pictures::to_webp(&poster, crate::pictures::Fit::Keep).map_err(|why| Failed::Broken(format!("poster webp: {why}")))?.bytes;
    let frames = if crate::moderate::enabled() { sample_frames(&scratch, &kept.file, MP4, duration_ms)? } else { Vec::new() };
    let video = std::fs::read(&kept.file).map_err(|e| Failed::Broken(format!("read the copy: {e}")))?;
    if video.is_empty() {
        return Err(Failed::Broken("ffmpeg wrote nothing".to_owned()));
    }
    log::info!("video {} in {} ms: {} ms long, {} bytes in, {} kept", kept.how, begun.elapsed().as_millis(), duration_ms, body.len(), video.len());
    Ok(Ready { mime: "video/mp4", video, poster, frames, duration_ms: duration_ms.min(max_ms), size, bytes_in: body.len(), how: kept.how })
}

const MP4: &str = "mov";

fn demuxer_of(mime: &str) -> &'static str {
    if mime == "video/webm" { "matroska" } else { MP4 }
}

pub(crate) fn sample_step_secs(duration_ms: u64) -> f64 {
    (duration_ms as f64 / 1000.0 / crate::pictures::PERIODIC as f64).max(MIN_SAMPLE_STEP_SECS)
}

fn sample_frames(scratch: &Scratch, video: &FsPath, demuxer: &str, duration_ms: u64) -> Result<Vec<Vec<u8>>, Failed> {
    let step = sample_step_secs(duration_ms);
    let side = crate::pictures::SAMPLE_SIDE;
    let graph = format!(
        "[0:v:0]scale=w='min({side},iw)':h='min({side},ih)':force_original_aspect_ratio=decrease,split=2[a][b];\
         [a]select='isnan(prev_selected_t)+gte(t-prev_selected_t\\,{step:.3})'[p];[b]select='eq(n\\,0)+gt(scene\\,{SCENE_CUT})'[s]"
    );
    let mut cmd = ffmpeg_reading(video, demuxer);
    cmd.args(["-threads", "2", "-filter_complex", &graph]);
    for (label, prefix, most) in [("[p]", "p", crate::pictures::PERIODIC), ("[s]", "s", crate::pictures::SCENES + 1)] {
        cmd.args(["-map", label, "-fps_mode", "passthrough", "-frames:v", &most.to_string(), "-c:v", "mjpeg", "-q:v", "4", "-f", "image2"]);
        cmd.arg(scratch.file(&format!("{prefix}%02d.jpg")));
    }
    run(&mut cmd, None, SAMPLE_TIMEOUT).map_err(|why| refused_or_broken(why, UNREADABLE))?;
    let mut frames = Vec::new();
    for (prefix, first, last) in [("p", 1, crate::pictures::PERIODIC), ("s", 2, crate::pictures::SCENES + 1)] {
        for n in first..=last {
            let Ok(jpeg) = std::fs::read(scratch.file(&format!("{prefix}{n:02}.jpg"))) else { break };
            if jpeg.len() < 3 || jpeg[..3] != [0xFF, 0xD8, 0xFF] || jpeg.len() > MAX_POSTER_BYTES {
                return Err(Failed::Refused(UNREADABLE));
            }
            frames.push(jpeg);
        }
    }
    if frames.is_empty() {
        return Err(Failed::Refused(UNREADABLE));
    }
    Ok(frames)
}

pub(crate) async fn sample_upload(body: Bytes, mime: &str, sender: &str) -> Result<Vec<Vec<u8>>, ApiError> {
    let demuxer = demuxer_of(mime);
    let sampled = {
        let job = JOBS.place(sender, body.len()).await?;
        crate::encoding::holding(job, move || -> Result<Vec<Vec<u8>>, Failed> {
            let scratch = Scratch::new().map_err(|e| Failed::Broken(format!("scratch dir: {e}")))?;
            let input = scratch.file("in");
            std::fs::write(&input, &body).map_err(|e| Failed::Broken(format!("write the upload: {e}")))?;
            let ms = match header_ms(&scratch, &input, demuxer)? {
                Some(ms) if ms > 0 => ms,
                _ => packets_end_ms(&scratch, &input, demuxer)?.ok_or(Failed::Refused(UNKNOWN_LENGTH))?,
            };
            sample_frames(&scratch, &input, demuxer, ms)
        })
        .await
    };
    match sampled {
        Ok(Ok(frames)) => Ok(frames),
        Ok(Err(Failed::Refused(why))) => Err(ApiError::new(StatusCode::UNPROCESSABLE_ENTITY, why)),
        Ok(Err(Failed::Broken(why))) => {
            log::warn!("video frames: {why}");
            Err(ApiError::new(StatusCode::SERVICE_UNAVAILABLE, crate::moderate::IMAGE_CHECKS_DOWN))
        }
        Err(e) => {
            log::warn!("video frames thread: {e}");
            Err(ApiError::new(StatusCode::SERVICE_UNAVAILABLE, crate::moderate::IMAGE_CHECKS_DOWN))
        }
    }
}

fn length_of(header_ms: Option<u64>, packets_ms: Option<u64>, limits: Limits) -> Result<u64, Failed> {
    let ms = match (header_ms.filter(|ms| *ms > 0), packets_ms.filter(|ms| *ms > 0)) {
        (None, None) => return Err(Failed::Refused(UNKNOWN_LENGTH)),
        (a, b) => a.unwrap_or(0).max(b.unwrap_or(0)),
    };
    if ms > limits.max_ms + SLACK_MS {
        return Err(Failed::Refused(limits.too_long));
    }
    Ok(ms)
}

fn header_ms(scratch: &Scratch, input: &FsPath, demuxer: &str) -> Result<Option<u64>, Failed> {
    let out = scratch.file("length.txt");
    let mut cmd = Command::new(bin("FFPROBE", "ffprobe"));
    cmd.args(["-v", "error", "-protocol_whitelist", "file", "-f", demuxer, "-show_entries", "format=duration", "-of", "csv=p=0"]).arg(input);
    run(&mut cmd, Some(&out), PROBE_TIMEOUT).map_err(|why| refused_or_broken(why, UNREADABLE))?;
    Ok(seconds_ms(&String::from_utf8_lossy(&read_capped(&out, MAX_PROBE_OUTPUT)?)))
}

#[derive(Deserialize)]
struct SizeJson {
    #[serde(default)]
    streams: Vec<SizeStream>,
}

#[derive(Deserialize)]
struct SizeStream {
    #[serde(default)]
    width: Option<u32>,
    #[serde(default)]
    height: Option<u32>,
    #[serde(default)]
    side_data_list: Vec<SizeSideData>,
    #[serde(default)]
    tags: Option<SizeTags>,
}

#[derive(Deserialize)]
struct SizeSideData {
    #[serde(default)]
    rotation: Option<serde_json::Value>,
}

#[derive(Deserialize)]
struct SizeTags {
    #[serde(default)]
    rotate: Option<String>,
}

fn size_of(scratch: &Scratch, video: &FsPath, demuxer: &str) -> Option<(u32, u32)> {
    let out = scratch.file("size.json");
    let mut cmd = Command::new(bin("FFPROBE", "ffprobe"));
    cmd.args(["-v", "error", "-protocol_whitelist", "file", "-f", demuxer, "-select_streams", "v:0"])
        .args(["-show_entries", "stream=width,height:stream_tags=rotate:stream_side_data=rotation", "-of", "json"])
        .arg(video);
    if let Err(why) = run(&mut cmd, Some(&out), PROBE_TIMEOUT) {
        log::info!("chat video: no size ({why})");
        return None;
    }
    let raw = read_capped(&out, MAX_PROBE_OUTPUT).ok()?;
    shown_size(&raw)
}

pub(crate) fn shown_size(raw: &[u8]) -> Option<(u32, u32)> {
    let parsed: SizeJson = serde_json::from_slice(raw).ok()?;
    let stream = parsed.streams.into_iter().next()?;
    let (w, h) = (stream.width.filter(|w| *w > 0)?, stream.height.filter(|h| *h > 0)?);
    let turn = stream
        .side_data_list
        .iter()
        .find_map(|d| d.rotation.as_ref().and_then(|r| r.as_f64().or_else(|| r.as_str().and_then(|s| s.trim().parse().ok()))))
        .or_else(|| stream.tags.and_then(|t| t.rotate).and_then(|r| r.trim().parse::<f64>().ok()))
        .unwrap_or(0.0);
    let quarter = (turn / 90.0).round() as i64;
    Some(if quarter.rem_euclid(2) == 1 { (h, w) } else { (w, h) })
}

fn packets_end_ms(scratch: &Scratch, input: &FsPath, demuxer: &str) -> Result<Option<u64>, Failed> {
    let out = scratch.file("packets.csv");
    let mut cmd = Command::new(bin("FFPROBE", "ffprobe"));
    cmd.args(["-v", "error", "-protocol_whitelist", "file", "-f", demuxer, "-show_entries", "packet=pts_time,duration_time", "-of", "csv=p=0"]).arg(input);
    run(&mut cmd, Some(&out), PROBE_TIMEOUT).map_err(|why| refused_or_broken(why, UNREADABLE))?;
    let raw = read_capped(&out, MAX_PROBE_OUTPUT)?;
    Ok(last_packet_ms(&String::from_utf8_lossy(&raw)))
}

pub(crate) fn last_packet_ms(csv: &str) -> Option<u64> {
    csv.lines()
        .filter_map(|line| {
            let mut fields = line.split(',');
            let pts = fields.next().and_then(|f| f.trim().parse::<f64>().ok())?;
            let dur = fields.next().and_then(|f| f.trim().parse::<f64>().ok()).unwrap_or(0.0);
            let end = pts + dur.max(0.0);
            end.is_finite().then_some(end)
        })
        .fold(None, |most: Option<f64>, end| Some(most.map_or(end, |m| m.max(end))))
        .filter(|end| *end > 0.0)
        .map(|end| (end * 1000.0).round() as u64)
}

pub(crate) fn seconds_ms(raw: &str) -> Option<u64> {
    raw.trim().parse::<f64>().ok().filter(|s| s.is_finite() && *s > 0.0).map(|s| (s * 1000.0).round() as u64)
}

fn poster(scratch: &Scratch, video: &FsPath, demuxer: &str) -> Result<Vec<u8>, Failed> {
    let out = scratch.file("poster.jpg");
    for at in [Some("1"), None] {
        let _ = std::fs::remove_file(&out);
        let mut cmd = Command::new(bin("FFMPEG", "ffmpeg"));
        cmd.args(["-nostdin", "-v", "error", "-y", "-protocol_whitelist", "file"]);
        if let Some(at) = at {
            cmd.args(["-ss", at]);
        }
        cmd.args(["-f", demuxer, "-i"]).arg(video);
        cmd.args(["-map", "0:v:0", "-frames:v", "1", "-vf", "scale=w='min(640,iw)':h='min(640,ih)':force_original_aspect_ratio=decrease"])
            .args(["-map_metadata", "-1", "-fflags", "+bitexact", "-c:v", "mjpeg", "-q:v", "5", "-f", "image2"])
            .arg(&out);
        if let Err(why) = run(&mut cmd, None, POSTER_TIMEOUT) {
            if matches!(why, RunError::TimedOut | RunError::Spawn(_)) {
                return Err(Failed::Broken(format!("poster: {why}")));
            }
            continue;
        }
        if let Ok(jpeg) = std::fs::read(&out) {
            if jpeg.len() >= 3 && jpeg[..3] == [0xFF, 0xD8, 0xFF] && jpeg.len() <= MAX_POSTER_BYTES {
                return Ok(jpeg);
            }
        }
    }
    Err(Failed::Refused("no picture in that video"))
}

fn ffmpeg_reading(input: &FsPath, demuxer: &str) -> Command {
    let mut cmd = Command::new(bin("FFMPEG", "ffmpeg"));
    cmd.args(["-nostdin", "-v", "error", "-y", "-protocol_whitelist", "file", "-f", demuxer, "-i"]).arg(input);
    cmd
}

pub(crate) fn strip(cmd: &mut Command) {
    cmd.args(["-map_metadata", "-1", "-map_metadata:s:v", "-1", "-map_metadata:s:a", "-1", "-map_chapters", "-1", "-fflags", "+bitexact"]);
}

#[derive(Debug)]
pub(crate) enum RunError {
    Spawn(std::io::Error),
    TimedOut,
    Left,
    Exit(String),
}

impl std::fmt::Display for RunError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            RunError::Spawn(e) => write!(f, "could not start: {e}"),
            RunError::TimedOut => write!(f, "timed out"),
            RunError::Left => write!(f, "the visitor left"),
            RunError::Exit(why) => write!(f, "{why}"),
        }
    }
}

pub(crate) fn refused_or_broken(why: RunError, words: &'static str) -> Failed {
    match why {
        RunError::Exit(said) => {
            log::info!("chat video: {said}");
            Failed::Refused(words)
        }
        RunError::Left => Failed::Refused(STOPPED),
        other => Failed::Broken(other.to_string()),
    }
}

pub(crate) fn read_capped(path: &FsPath, cap: u64) -> Result<Vec<u8>, Failed> {
    let file = std::fs::File::open(path).map_err(|e| Failed::Broken(format!("read {}: {e}", path.display())))?;
    let mut raw = Vec::new();
    file.take(cap + 1).read_to_end(&mut raw).map_err(|e| Failed::Broken(format!("read {}: {e}", path.display())))?;
    if raw.len() as u64 > cap {
        return Err(Failed::Refused(UNREADABLE));
    }
    Ok(raw)
}

struct Caps {
    cpu_secs: u64,
    memory: u64,
    nice: i32,
}

const LIGHT: Caps = Caps { cpu_secs: 180, memory: 2 << 30, nice: 10 };

pub(crate) fn run(cmd: &mut Command, stdout: Option<&FsPath>, timeout: Duration) -> Result<(), RunError> {
    run_within(cmd, stdout, timeout, LIGHT, || false)
}

pub(crate) fn run_heavy(cmd: &mut Command, timeout: Duration, caller: &Caller) -> Result<(), RunError> {
    run_within(cmd, None, timeout, Caps { cpu_secs: timeout.as_secs() * 4, memory: 4 << 30, nice: 19 }, || caller.left())
}

fn run_within(cmd: &mut Command, stdout: Option<&FsPath>, timeout: Duration, caps: Caps, left: impl Fn() -> bool) -> Result<(), RunError> {
    let dir = stdout.and_then(FsPath::parent).map(FsPath::to_path_buf).unwrap_or_else(std::env::temp_dir);
    let err_path = dir.join(format!("stderr-{}", Uuid::from_u128(rand::random())));
    let err_file = std::fs::File::create(&err_path).map_err(RunError::Spawn)?;
    cmd.stdin(Stdio::null()).stderr(Stdio::from(err_file));
    match stdout {
        Some(path) => cmd.stdout(Stdio::from(std::fs::File::create(path).map_err(RunError::Spawn)?)),
        None => cmd.stdout(Stdio::null()),
    };
    limit(cmd, caps);
    let mut child = cmd.spawn().map_err(RunError::Spawn)?;
    let deadline = Instant::now() + timeout;
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) if Instant::now() >= deadline => {
                let _ = child.kill();
                let _ = child.wait();
                let _ = std::fs::remove_file(&err_path);
                return Err(RunError::TimedOut);
            }
            Ok(None) if left() => {
                let _ = child.kill();
                let _ = child.wait();
                let _ = std::fs::remove_file(&err_path);
                return Err(RunError::Left);
            }
            Ok(None) => std::thread::sleep(Duration::from_millis(20)),
            Err(e) => {
                let _ = child.kill();
                let _ = std::fs::remove_file(&err_path);
                return Err(RunError::Spawn(e));
            }
        }
    };
    let said = std::fs::read(&err_path).unwrap_or_default();
    let _ = std::fs::remove_file(&err_path);
    if status.success() {
        return Ok(());
    }
    let said = String::from_utf8_lossy(&said[..said.len().min(400)]).trim().replace('\n', " | ");
    Err(RunError::Exit(format!("{status}: {said}")))
}

#[cfg(target_os = "linux")]
fn limit(cmd: &mut Command, caps: Caps) {
    use std::os::unix::process::CommandExt as _;
    unsafe {
        cmd.pre_exec(move || {
            let cap = |what, n: libc::rlim_t| {
                let lim = libc::rlimit { rlim_cur: n, rlim_max: n };
                libc::setrlimit(what, &lim);
            };
            cap(libc::RLIMIT_AS, caps.memory);
            cap(libc::RLIMIT_CPU, caps.cpu_secs);
            cap(libc::RLIMIT_FSIZE, 64 << 20);
            libc::setpriority(libc::PRIO_PROCESS, 0, caps.nice);
            Ok(())
        });
    }
}

#[cfg(not(target_os = "linux"))]
fn limit(_: &mut Command, _: Caps) {}

#[derive(Debug, PartialEq)]
pub(crate) struct Probe {
    mime: &'static str,
    duration_ms: Option<u64>,
}

pub(crate) const WRONG_TYPE: &str = "not an mp4, mov or webm";
const ELSEWHERE: &str = "that video needs another file";

pub(crate) fn probe(b: &[u8]) -> Result<Probe, &'static str> {
    if b.len() >= 12 && &b[4..8] == b"ftyp" {
        let brand = &b[8..12];
        if brand == b"M4A " || brand == b"M4B " {
            return Err(WRONG_TYPE);
        }
        return probe_mp4(b);
    }
    if b.starts_with(&[0x1A, 0x45, 0xDF, 0xA3]) {
        return probe_webm(b);
    }
    Err(WRONG_TYPE)
}

pub(crate) fn boxes(mut b: &[u8]) -> Vec<([u8; 4], &[u8])> {
    let mut out = Vec::new();
    while b.len() >= 8 {
        let mut size = u32::from_be_bytes([b[0], b[1], b[2], b[3]]) as u64;
        let kind = [b[4], b[5], b[6], b[7]];
        let mut head = 8usize;
        if size == 1 {
            if b.len() < 16 {
                break;
            }
            size = u64::from_be_bytes([b[8], b[9], b[10], b[11], b[12], b[13], b[14], b[15]]);
            head = 16;
        } else if size == 0 {
            size = b.len() as u64;
        }
        if size < head as u64 || size > b.len() as u64 {
            out.push((kind, &b[head.min(b.len())..]));
            break;
        }
        let size = size as usize;
        out.push((kind, &b[head..size]));
        b = &b[size..];
    }
    out
}

pub(crate) fn child<'a>(b: &'a [u8], kind: &[u8; 4]) -> Option<&'a [u8]> {
    boxes(b).into_iter().find(|(k, _)| k == kind).map(|(_, inside)| inside)
}

pub(crate) fn be32(b: &[u8], at: usize) -> Option<u32> {
    b.get(at..at + 4).map(|s| u32::from_be_bytes([s[0], s[1], s[2], s[3]]))
}

pub(crate) fn be64(b: &[u8], at: usize) -> Option<u64> {
    b.get(at..at + 8).map(|s| u64::from_be_bytes([s[0], s[1], s[2], s[3], s[4], s[5], s[6], s[7]]))
}

fn probe_mp4(b: &[u8]) -> Result<Probe, &'static str> {
    let moov = child(b, b"moov").ok_or(WRONG_TYPE)?;
    let duration_ms = child(moov, b"mvhd").and_then(|mvhd| {
        let (scale, duration) = if mvhd.first() == Some(&1) {
            (be32(mvhd, 20)? as u64, be64(mvhd, 24)?)
        } else {
            (be32(mvhd, 12)? as u64, be32(mvhd, 16)? as u64)
        };
        if scale == 0 || duration == 0 || duration == u32::MAX as u64 || duration == u64::MAX {
            return None;
        }
        Some(duration.saturating_mul(1000) / scale)
    });
    let mut video = false;
    for (kind, trak) in boxes(moov) {
        if &kind != b"trak" {
            continue;
        }
        let Some(mdia) = child(trak, b"mdia") else { continue };
        let Some(handler) = child(mdia, b"hdlr").and_then(|h| h.get(8..12)) else { continue };
        let Some(minf) = child(mdia, b"minf") else { continue };
        let entry = child(minf, b"stbl").and_then(|s| child(s, b"stsd")).and_then(|stsd| stsd.get(12..16));
        match handler {
            b"vide" => {
                if !matches!(entry, Some(b"avc1") | Some(b"avc3") | Some(b"hvc1") | Some(b"hev1")) {
                    return Err(KIND);
                }
                video = true;
            }
            b"soun" => {
                if !matches!(entry, Some(b"mp4a") | Some(b"alac") | Some(b"lpcm") | Some(b"sowt") | Some(b"twos") | Some(b"in24") | Some(b"in32") | Some(b"fl32") | Some(b"apac")) {
                    return Err(SOUND);
                }
            }
            _ => continue,
        }
        if points_elsewhere(minf) {
            return Err(ELSEWHERE);
        }
    }
    if !video {
        return Err(NO_VIDEO);
    }
    Ok(Probe { mime: "video/mp4", duration_ms })
}

fn points_elsewhere(minf: &[u8]) -> bool {
    let Some(entries) = child(minf, b"dinf").and_then(|dinf| child(dinf, b"dref")).and_then(|dref| dref.get(8..)) else { return false };
    boxes(entries).iter().any(|(_, entry)| entry.get(3).is_some_and(|flags| flags & 1 == 0) && entry.len() > 4)
}

fn vint(b: &[u8], id: bool) -> Option<(Option<u64>, usize)> {
    let first = *b.first()?;
    let len = first.leading_zeros() as usize + 1;
    if len > 8 || b.len() < len {
        return None;
    }
    let mut value = if id { first as u64 } else { (first as u64) & (0xFF >> len) };
    for &byte in &b[1..len] {
        value = (value << 8) | byte as u64;
    }
    let all_ones = !id && value == (1u64 << (7 * len)) - 1;
    Some((if all_ones { None } else { Some(value) }, len))
}

pub(crate) fn elements(mut b: &[u8]) -> Vec<(u64, &[u8])> {
    let mut out = Vec::new();
    while !b.is_empty() {
        let Some((Some(id), id_len)) = vint(b, true) else { break };
        let Some((size, size_len)) = vint(&b[id_len..], false) else { break };
        let head = id_len + size_len;
        match size {
            Some(size) if (size as usize) <= b.len() - head => {
                let end = head + size as usize;
                out.push((id, &b[head..end]));
                b = &b[end..];
            }
            _ => {
                out.push((id, &b[head..]));
                break;
            }
        }
    }
    out
}

pub(crate) const EBML: u64 = 0x1A45DFA3;
pub(crate) const DOC_TYPE: u64 = 0x4282;
pub(crate) const SEGMENT: u64 = 0x18538067;
pub(crate) const INFO: u64 = 0x1549A966;
pub(crate) const TIMECODE_SCALE: u64 = 0x2AD7B1;
pub(crate) const DURATION: u64 = 0x4489;
pub(crate) const TRACKS: u64 = 0x1654AE6B;
pub(crate) const TRACK_ENTRY: u64 = 0xAE;
pub(crate) const TRACK_TYPE: u64 = 0x83;
pub(crate) const CODEC_ID: u64 = 0x86;
pub(crate) const CLUSTER: u64 = 0x1F43B675;

pub(crate) fn uint(b: &[u8]) -> u64 {
    b.iter().take(8).fold(0, |n, &byte| (n << 8) | byte as u64)
}

fn probe_webm(b: &[u8]) -> Result<Probe, &'static str> {
    let top = elements(b);
    let header = top.iter().find(|(id, _)| *id == EBML).ok_or(WRONG_TYPE)?.1;
    let doc = elements(header).into_iter().find(|(id, _)| *id == DOC_TYPE).map(|(_, v)| v);
    if doc != Some(b"webm".as_slice()) {
        return Err(WRONG_TYPE);
    }
    let segment = top.iter().find(|(id, _)| *id == SEGMENT).ok_or(WRONG_TYPE)?.1;
    let mut duration_ms = None;
    let mut video = false;
    for (id, inside) in elements(segment) {
        match id {
            INFO => {
                let fields = elements(inside);
                let scale = fields.iter().find(|(id, _)| *id == TIMECODE_SCALE).map(|(_, v)| uint(v)).filter(|s| *s > 0).unwrap_or(1_000_000);
                let ticks = fields.iter().find(|(id, _)| *id == DURATION).and_then(|(_, v)| match v.len() {
                    4 => Some(f32::from_be_bytes([v[0], v[1], v[2], v[3]]) as f64),
                    8 => Some(f64::from_be_bytes([v[0], v[1], v[2], v[3], v[4], v[5], v[6], v[7]])),
                    _ => None,
                });
                duration_ms = ticks.filter(|t| t.is_finite() && *t > 0.0).map(|t| (t * scale as f64 / 1_000_000.0).round() as u64);
            }
            TRACKS => {
                for (id, entry) in elements(inside) {
                    if id != TRACK_ENTRY {
                        continue;
                    }
                    let fields = elements(entry);
                    let kind = fields.iter().find(|(id, _)| *id == TRACK_TYPE).map(|(_, v)| uint(v));
                    let codec = fields.iter().find(|(id, _)| *id == CODEC_ID).map(|(_, v)| *v);
                    match kind {
                        Some(1) => {
                            if !matches!(codec, Some(b"V_VP8") | Some(b"V_VP9")) {
                                return Err(KIND);
                            }
                            video = true;
                        }
                        Some(2) => {
                            if codec != Some(b"A_OPUS".as_slice()) {
                                return Err(SOUND);
                            }
                        }
                        _ => {}
                    }
                }
            }
            CLUSTER => break,
            _ => {}
        }
    }
    if !video {
        return Err(NO_VIDEO);
    }
    Ok(Probe { mime: "video/webm", duration_ms })
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    fn mp4_box(kind: &[u8; 4], inside: &[u8]) -> Vec<u8> {
        let mut out = ((inside.len() + 8) as u32).to_be_bytes().to_vec();
        out.extend_from_slice(kind);
        out.extend_from_slice(inside);
        out
    }

    fn trak(handler: &[u8; 4], entry: &[u8; 4]) -> Vec<u8> {
        let mut hdlr = vec![0u8; 8];
        hdlr.extend_from_slice(handler);
        hdlr.extend_from_slice(&[0u8; 12]);
        let mut stsd = vec![0, 0, 0, 0, 0, 0, 0, 1];
        stsd.extend_from_slice(&mp4_box(entry, &[0u8; 8]));
        let stbl = mp4_box(b"stbl", &mp4_box(b"stsd", &stsd));
        let minf = mp4_box(b"minf", &stbl);
        let mut mdia = mp4_box(b"hdlr", &hdlr);
        mdia.extend_from_slice(&minf);
        mp4_box(b"trak", &mp4_box(b"mdia", &mdia))
    }

    fn mp4(brand: &[u8; 4], seconds: u32, traks: &[Vec<u8>]) -> Vec<u8> {
        let mut out = mp4_box(b"ftyp", &[brand.as_slice(), &[0, 0, 2, 0], b"isomavc1"].concat());
        let mut mvhd = vec![0u8; 12];
        mvhd.extend_from_slice(&1000u32.to_be_bytes());
        mvhd.extend_from_slice(&(seconds * 1000).to_be_bytes());
        mvhd.extend_from_slice(&[0u8; 80]);
        let mut moov = mp4_box(b"mvhd", &mvhd);
        for t in traks {
            moov.extend_from_slice(t);
        }
        out.extend_from_slice(&mp4_box(b"moov", &moov));
        out.extend_from_slice(&mp4_box(b"mdat", &[0u8; 32]));
        out
    }

    struct Root(PathBuf);

    impl Root {
        fn new() -> Root {
            let dir = std::env::temp_dir().join(format!("scratch-root-{}", Uuid::from_u128(rand::random())));
            std::fs::create_dir(&dir).unwrap();
            Root(dir)
        }

        fn named(&self) -> PathBuf {
            self.0.join(format!("{SCRATCH}{}", Uuid::from_u128(rand::random())))
        }

        fn stopped(&self) -> PathBuf {
            let mut scratch = Scratch::under(&self.0).unwrap();
            std::fs::write(scratch.file("in"), b"a video").unwrap();
            scratch._held.take().expect("a lock").unlock().unwrap();
            std::mem::ManuallyDrop::new(scratch).dir.clone()
        }
    }

    impl Drop for Root {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    fn in_hours(hours: u64) -> SystemTime {
        SystemTime::now() + Duration::from_secs(hours * 3600)
    }

    #[test]
    fn a_folder_of_an_api_that_was_killed_goes_after_an_hour() {
        let root = Root::new();
        let (one, two) = (root.stopped(), root.stopped());
        std::fs::create_dir(one.join("pages")).unwrap();
        std::fs::write(one.join("pages/page-1.jpg"), b"a page").unwrap();
        assert_eq!(clear_left_in(&root.0, SystemTime::now()), 0, "too new");
        assert!(one.exists() && two.exists());
        assert_eq!(clear_left_in(&root.0, in_hours(2)), 2);
        assert!(!one.exists() && !two.exists());
    }

    #[test]
    fn a_folder_still_written_to_is_not_old() {
        let root = Root::new();
        let dir = root.stopped();
        File::options().write(true).open(dir.join("in")).unwrap().set_modified(in_hours(2)).unwrap();
        assert_eq!(clear_left_in(&root.0, in_hours(2)), 0);
        assert!(dir.exists());
        assert_eq!(clear_left_in(&root.0, in_hours(4)), 1);
    }

    #[test]
    fn a_folder_in_use_stays_however_old_it_is() {
        let root = Root::new();
        let scratch = Scratch::under(&root.0).unwrap();
        std::fs::write(scratch.file("in"), b"a video").unwrap();
        assert_eq!(clear_left_in(&root.0, in_hours(48)), 0);
        assert!(scratch.file("in").exists());
        let dir = scratch.dir.clone();
        drop(scratch);
        assert!(!dir.exists());
    }

    #[test]
    fn what_the_api_did_not_make_stays() {
        let root = Root::new();
        let other = root.0.join("other");
        std::fs::create_dir(&other).unwrap();
        std::fs::write(other.join(HELD), b"").unwrap();
        std::fs::write(other.join("kept"), b"kept").unwrap();
        let link = root.named();
        std::os::unix::fs::symlink(&other, &link).unwrap();
        let bare = root.named();
        std::fs::create_dir(&bare).unwrap();
        let linked = root.named();
        std::fs::create_dir(&linked).unwrap();
        std::os::unix::fs::symlink(other.join(HELD), linked.join(HELD)).unwrap();
        let file = root.named();
        std::fs::write(&file, b"").unwrap();
        let mine = root.stopped();
        let named: Vec<_> = ["x".to_owned(), Uuid::nil().simple().to_string(), format!("{}-2", Uuid::nil())].map(|id| root.0.join(format!("{SCRATCH}{id}"))).into();
        for name in &named {
            std::fs::create_dir(name).unwrap();
            std::fs::write(name.join(HELD), b"").unwrap();
        }
        std::os::unix::fs::symlink(&other, mine.join("out")).unwrap();
        assert_eq!(clear_left_in(&root.0, in_hours(48)), 1);
        assert!(!mine.exists());
        assert!(std::fs::symlink_metadata(&link).unwrap().is_symlink());
        assert!(named.iter().chain([&bare, &linked, &file]).all(|path| path.exists()));
        assert_eq!(std::fs::read(other.join("kept")).unwrap(), b"kept");
    }

    #[test]
    fn an_h264_mp4_reads_its_length_and_codecs() {
        let file = mp4(b"isom", 12, &[trak(b"vide", b"avc1"), trak(b"soun", b"mp4a")]);
        assert_eq!(probe(&file), Ok(Probe { mime: "video/mp4", duration_ms: Some(12_000) }));
        assert_eq!(probe(&mp4(b"mp42", 3, &[trak(b"vide", b"avc3")])).map(|p| p.duration_ms), Ok(Some(3_000)));
    }

    #[test]
    fn other_mp4s_are_refused() {
        assert_eq!(probe(&mp4(b"isom", 5, &[trak(b"vide", b"av01")])), Err(KIND));
        assert_eq!(probe(&mp4(b"qt  ", 5, &[trak(b"vide", b"ap4h")])), Err(KIND));
        assert_eq!(probe(&mp4(b"isom", 5, &[trak(b"vide", b"avc1"), trak(b"soun", b"Opus")])), Err(SOUND));
        assert_eq!(probe(&mp4(b"isom", 5, &[trak(b"soun", b"mp4a")])), Err(NO_VIDEO));
        assert_eq!(probe(&mp4(b"M4A ", 5, &[trak(b"soun", b"mp4a")])), Err(WRONG_TYPE));
        assert_eq!(probe(&mp4(b"isom", 31, &[trak(b"vide", b"avc1")])).unwrap().duration_ms, Some(31_000));
    }

    #[test]
    fn an_iphone_file_passes_the_header() {
        let sounds = [b"mp4a", b"alac", b"lpcm", b"sowt", b"twos", b"in24", b"in32", b"fl32", b"apac"];
        for (picture, sound) in [b"avc1", b"hvc1", b"hev1"].into_iter().flat_map(|v| sounds.map(|a| (v, a))) {
            let file = mp4(b"qt  ", 5, &[trak(b"vide", picture), trak(b"soun", sound), trak(b"meta", b"mebx")]);
            assert_eq!(probe(&file), Ok(Probe { mime: "video/mp4", duration_ms: Some(5_000) }));
        }
    }

    #[test]
    fn a_video_that_points_at_another_file_is_refused() {
        let with = |entry: &[u8]| {
            let dref = [&[0u8, 0, 0, 0, 0, 0, 0, 1], entry].concat();
            let stsd = [&[0u8, 0, 0, 0, 0, 0, 0, 1], mp4_box(b"hvc1", &[0u8; 8]).as_slice()].concat();
            let minf = [mp4_box(b"dinf", &mp4_box(b"dref", &dref)), mp4_box(b"stbl", &mp4_box(b"stsd", &stsd))].concat();
            let hdlr = [&[0u8; 8], b"vide".as_slice(), &[0u8; 12]].concat();
            let mdia = [mp4_box(b"hdlr", &hdlr), mp4_box(b"minf", &minf)].concat();
            probe(&mp4(b"qt  ", 5, &[mp4_box(b"trak", &mp4_box(b"mdia", &mdia))])).map(|_| ())
        };
        assert_eq!(with(&mp4_box(b"url ", &[0, 0, 0, 1])), Ok(()), "the picture is in the file itself");
        assert_eq!(with(&mp4_box(b"alis", &[0, 0, 0, 1])), Ok(()));
        assert_eq!(with(&mp4_box(b"url ", b"\0\0\0\0file:///etc/passwd\0")), Err(ELSEWHERE));
        assert_eq!(with(&mp4_box(b"alis", b"\0\0\0\0somewhere")), Err(ELSEWHERE));
    }

    fn el(id: &[u8], inside: &[u8]) -> Vec<u8> {
        let mut out = id.to_vec();
        out.extend_from_slice(&[0x01, 0, 0, 0, 0, 0, 0, 0]);
        out[id.len() + 7] = inside.len() as u8;
        out.extend_from_slice(inside);
        out
    }

    fn track(kind: u8, codec: &[u8]) -> Vec<u8> {
        el(&[0xAE], &[el(&[0x83], &[kind]), el(&[0x86], codec)].concat())
    }

    fn webm(duration: Option<f64>, tracks: &[Vec<u8>], unknown_size: bool) -> Vec<u8> {
        let mut out = el(&[0x1A, 0x45, 0xDF, 0xA3], &el(&[0x42, 0x82], b"webm"));
        let mut info = el(&[0x2A, 0xD7, 0xB1], &[0x0F, 0x42, 0x40]);
        if let Some(ms) = duration {
            info.extend_from_slice(&el(&[0x44, 0x89], &ms.to_be_bytes()));
        }
        let mut segment = el(&[0x15, 0x49, 0xA9, 0x66], &info);
        segment.extend_from_slice(&el(&[0x16, 0x54, 0xAE, 0x6B], &tracks.concat()));
        segment.extend_from_slice(&[0x1F, 0x43, 0xB6, 0x75, 0xFF, 0xE7, 0x81, 0x00]);
        if unknown_size {
            out.extend_from_slice(&[0x18, 0x53, 0x80, 0x67, 0x01, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF]);
            out.extend_from_slice(&segment);
        } else {
            let mut sized = vec![0x18, 0x53, 0x80, 0x67, 0x01];
            sized.extend_from_slice(&(segment.len() as u64).to_be_bytes()[1..]);
            out.extend_from_slice(&sized);
            out.extend_from_slice(&segment);
        }
        out
    }

    #[test]
    fn a_vp9_webm_reads_its_length_and_codecs() {
        let file = webm(Some(9_500.0), &[track(1, b"V_VP9"), track(2, b"A_OPUS")], false);
        assert_eq!(probe(&file), Ok(Probe { mime: "video/webm", duration_ms: Some(9_500) }));
        let file = webm(None, &[track(1, b"V_VP8"), track(2, b"A_OPUS")], true);
        assert_eq!(probe(&file), Ok(Probe { mime: "video/webm", duration_ms: None }));
    }

    #[test]
    fn other_webms_are_refused() {
        assert_eq!(probe(&webm(None, &[track(1, b"V_AV1")], false)), Err(KIND));
        assert_eq!(probe(&webm(None, &[track(1, b"V_VP8"), track(2, b"A_VORBIS")], false)), Err(SOUND));
        assert_eq!(probe(&webm(None, &[track(2, b"A_OPUS")], false)), Err(NO_VIDEO));
        let mut mkv = webm(None, &[track(1, b"V_VP8")], false);
        let at = mkv.windows(4).position(|w| w == b"webm").unwrap();
        mkv[at..at + 4].copy_from_slice(b"mkv!");
        assert_eq!(probe(&mkv), Err(WRONG_TYPE));
    }

    #[test]
    fn anything_else_is_the_wrong_type() {
        assert_eq!(probe(&[0xFF, 0xD8, 0xFF, 0xE0]), Err(WRONG_TYPE));
        assert_eq!(probe(b"RIFF\0\0\0\0WEBPVP8 "), Err(WRONG_TYPE));
        assert_eq!(probe(b""), Err(WRONG_TYPE));
        assert_eq!(probe(b"\x00\x00\x00\x10ftypisom\x00\x00\x02\x00"), Err(WRONG_TYPE));
    }

    #[test]
    fn the_length_is_the_longer_reading_and_must_be_known() {
        assert_eq!(length_of(Some(12_000), None, CHAT_LIMITS), Ok(12_000));
        assert_eq!(length_of(None, Some(9_000), CHAT_LIMITS), Ok(9_000));
        assert_eq!(length_of(Some(5_000), Some(45_000), CHAT_LIMITS), Err(Failed::Refused(CHAT_LIMITS.too_long)));
        assert_eq!(length_of(Some(31_000), Some(2_000), CHAT_LIMITS), Err(Failed::Refused(CHAT_LIMITS.too_long)));
        assert_eq!(length_of(Some(30_400), None, CHAT_LIMITS), Ok(30_400), "the container's rounding");
        assert_eq!(length_of(None, None, CHAT_LIMITS), Err(Failed::Refused(UNKNOWN_LENGTH)));
        assert_eq!(length_of(Some(0), Some(0), CHAT_LIMITS), Err(Failed::Refused(UNKNOWN_LENGTH)));
    }

    #[test]
    fn a_board_video_runs_two_minutes() {
        assert_eq!(length_of(Some(90_000), None, BOARD_LIMITS), Ok(90_000));
        assert_eq!(length_of(None, Some(121_000), BOARD_LIMITS), Err(Failed::Refused(BOARD_LIMITS.too_long)));
        assert_eq!(length_of(Some(90_000), None, CHAT_LIMITS), Err(Failed::Refused(CHAT_LIMITS.too_long)));
        assert_eq!(BOARD_LIMITS.max_bytes, 25 * 1024 * 1024);
        assert_eq!(BOARD_LIMITS.too_big, "video too big. 25 mb at most");
    }

    #[test]
    fn the_packets_say_where_the_file_ends() {
        assert_eq!(last_packet_ms("0.000000,0.200000\n3.954000,0.020000\n3.994000,0.007000,\n1.0,0.5\n"), Some(4_001));
        assert_eq!(last_packet_ms("N/A,N/A\n2.5,N/A\n"), Some(2_500));
        assert_eq!(last_packet_ms(""), None);
        assert_eq!(last_packet_ms("N/A,0.04\n"), None);
    }

    #[test]
    fn the_size_is_the_shown_one_after_rotation() {
        let probe = |json: &str| shown_size(json.as_bytes());
        assert_eq!(probe(r#"{"streams":[{"width":1920,"height":1080}]}"#), Some((1920, 1080)));
        assert_eq!(probe(r#"{"streams":[{"width":1920,"height":1080,"side_data_list":[{"rotation":-90}]}]}"#), Some((1080, 1920)), "a phone clip held upright");
        assert_eq!(probe(r#"{"streams":[{"width":1920,"height":1080,"side_data_list":[{"rotation":90}]}]}"#), Some((1080, 1920)));
        assert_eq!(probe(r#"{"streams":[{"width":1920,"height":1080,"side_data_list":[{"rotation":180}]}]}"#), Some((1920, 1080)));
        assert_eq!(probe(r#"{"streams":[{"width":1920,"height":1080,"side_data_list":[{"rotation":"270"}]}]}"#), Some((1080, 1920)));
        assert_eq!(probe(r#"{"streams":[{"width":1280,"height":720,"tags":{"rotate":"90"}}]}"#), Some((720, 1280)), "the old rotate tag");
        assert_eq!(probe(r#"{"streams":[{"width":0,"height":720}]}"#), None);
        assert_eq!(probe(r#"{"streams":[]}"#), None);
        assert_eq!(probe("not json"), None);
    }

    #[test]
    fn a_video_row_turns_zeros_into_unknowns() {
        let (id, poster) = (Uuid::from_u128(1), Uuid::from_u128(2));
        let v = video_row(id, poster, 14_200, 720, 1280, 2_411_724);
        assert_eq!((v.duration_ms, v.width, v.height, v.bytes), (Some(14_200), Some(720), Some(1280), Some(2_411_724)));
        assert_eq!(v.id, id.to_string());
        assert_eq!(v.poster, poster.to_string());
        let old = video_row(id, poster, 9_000, 0, 0, 512);
        assert_eq!((old.duration_ms, old.width, old.height, old.bytes), (Some(9_000), None, None, Some(512)), "rows from before the size column");
        assert_eq!(video_row(id, poster, -1, -5, 0, 0).width, None);
    }

    pub(crate) fn have_ffmpeg() -> bool {
        if std::env::var("FFMPEG_TESTS").as_deref() == Ok("off") {
            return false;
        }
        let ok = |name: &str| Command::new(name).arg("-version").stdout(Stdio::null()).stderr(Stdio::null()).status().is_ok_and(|s| s.success());
        let have = ok(&bin("FFMPEG", "ffmpeg")) && ok(&bin("FFPROBE", "ffprobe"));
        if !have {
            eprintln!("no ffmpeg/ffprobe here: the ffmpeg tests are skipped");
        }
        have
    }

    pub(crate) fn clip(scratch: &Scratch, seconds: u32, webm: bool) -> Vec<u8> {
        let out = scratch.file(if webm { "clip.webm" } else { "clip.mp4" });
        let mut cmd = Command::new(bin("FFMPEG", "ffmpeg"));
        cmd.args(["-nostdin", "-v", "error", "-y", "-f", "lavfi", "-i", "testsrc=size=64x48:rate=5", "-f", "lavfi", "-i", "sine=frequency=440"])
            .args(["-t", &seconds.to_string(), "-metadata", "title=SECRET-TITLE"]);
        if webm {
            cmd.args(["-c:v", "libvpx", "-deadline", "realtime", "-b:v", "50k", "-c:a", "libopus", "-f", "webm", "-live", "1"]);
        } else {
            cmd.args(["-c:v", "libx264", "-preset", "ultrafast", "-c:a", "aac", "-f", "mp4"]);
        }
        let status = cmd.arg(&out).status().expect("ffmpeg");
        assert!(status.success(), "ffmpeg made no clip");
        std::fs::read(&out).unwrap()
    }

    pub(crate) fn made(body: &[u8], mime: &'static str, limits: Limits) -> Result<Ready, Failed> {
        prepare(body, mime, limits, &Caller::now())
    }

    #[test]
    fn a_board_video_over_30_seconds_is_kept_whole() {
        if !have_ffmpeg() {
            return;
        }
        let scratch = Scratch::new().unwrap();
        let ready = made(&clip(&scratch, 45, true), "video/webm", BOARD_LIMITS).expect("45s is fine on a board");
        assert_eq!(ready.how, "converted");
        let file = scratch.file("kept.mp4");
        std::fs::write(&file, &ready.video).unwrap();
        let long = packets_end_ms(&scratch, &file, MP4).unwrap().unwrap();
        assert!((44_500..=45_600).contains(&long), "{long}");
        assert!((44_500..=45_600).contains(&ready.duration_ms), "{}", ready.duration_ms);
    }

    #[test]
    fn a_short_clip_is_kept_bare_with_a_poster() {
        if !have_ffmpeg() {
            return;
        }
        let scratch = Scratch::new().unwrap();
        let mp4 = clip(&scratch, 3, false);
        let ready = made(&mp4, "video/mp4", CHAT_LIMITS).expect("a 3s mp4 is fine");
        assert_eq!(ready.mime, "video/mp4");
        assert!((2_900..=3_200).contains(&ready.duration_ms), "{}", ready.duration_ms);
        assert_eq!(ready.size, Some((64, 48)), "the size comes from the kept copy");
        assert!(!ready.video.windows(12).any(|w| w == b"SECRET-TITLE"), "the copy keeps no metadata");
        assert!(mp4.windows(12).any(|w| w == b"SECRET-TITLE"), "the clip did have it");
        assert_eq!(crate::pictures::mime_of(&ready.poster), crate::pictures::WEBP, "the poster is a webp");
        let moov = ready.video.windows(4).position(|w| w == b"moov").unwrap();
        let mdat = ready.video.windows(4).position(|w| w == b"mdat").unwrap();
        assert!(moov < mdat, "moov first");

        let webm = clip(&scratch, 3, true);
        assert_eq!(probe(&webm).unwrap().duration_ms, None);
        let ready = made(&webm, "video/webm", CHAT_LIMITS).expect("a 3s recorder webm is fine");
        assert_eq!((ready.mime, ready.how), ("video/mp4", "converted"), "a webm does not play on every phone");
        assert_eq!(probe(&ready.video).map(|p| p.mime), Ok("video/mp4"));
        assert!((2_900..=3_200).contains(&ready.duration_ms), "{}", ready.duration_ms);
        assert_eq!(ready.size, Some((64, 48)));
        assert!(!ready.video.windows(12).any(|w| w == b"SECRET-TITLE"));
    }

    #[test]
    fn a_long_clip_is_refused() {
        if !have_ffmpeg() {
            return;
        }
        let scratch = Scratch::new().unwrap();
        assert_eq!(made(&clip(&scratch, 32, false), "video/mp4", CHAT_LIMITS).unwrap_err(), Failed::Refused(CHAT_LIMITS.too_long));
        let webm = clip(&scratch, 33, true);
        assert_eq!(probe(&webm).unwrap().duration_ms, None);
        assert_eq!(made(&webm, "video/webm", CHAT_LIMITS).unwrap_err(), Failed::Refused(CHAT_LIMITS.too_long));
    }

    #[test]
    fn a_clip_of_unknown_length_is_refused() {
        if !have_ffmpeg() {
            return;
        }
        let scratch = Scratch::new().unwrap();
        let webm = clip(&scratch, 3, true);
        let cluster = webm.windows(4).position(|w| w == [0x1F, 0x43, 0xB6, 0x75]).unwrap();
        let mut bare = webm[..cluster].to_vec();
        bare.extend_from_slice(&[0x1F, 0x43, 0xB6, 0x75, 0x83, 0xE7, 0x81, 0x00]);
        assert_eq!(probe(&bare).map(|p| p.duration_ms), Ok(None), "the header walk is happy with it");
        assert_eq!(made(&bare, "video/webm", CHAT_LIMITS).unwrap_err(), Failed::Refused(UNKNOWN_LENGTH));
        assert_eq!(made(&webm[..cluster], "video/webm", CHAT_LIMITS).unwrap_err(), Failed::Refused(UNREADABLE));
    }

    fn flash_clip(scratch: &Scratch, seconds: u32, flash_at: u32) -> PathBuf {
        let out = scratch.file("flash.mp4");
        let status = Command::new(bin("FFMPEG", "ffmpeg"))
            .args(["-nostdin", "-v", "error", "-y", "-f", "lavfi", "-i", &format!("testsrc=size=160x120:rate=10:duration={seconds}")])
            .args(["-f", "lavfi", "-i", &format!("color=c=red:s=160x120:r=10:d={seconds}")])
            .args(["-filter_complex", &format!("[0:v][1:v]overlay=enable='between(t,{flash_at},{flash_at}.4)'")])
            .args(["-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-f", "mp4"])
            .arg(&out)
            .status()
            .expect("ffmpeg");
        assert!(status.success(), "ffmpeg made no clip");
        out
    }

    fn red(jpeg: &[u8]) -> bool {
        let img = image::load_from_memory(jpeg).unwrap().to_rgb8();
        let n = u64::from(img.width() * img.height());
        let (r, g, b) = img.pixels().fold((0u64, 0u64, 0u64), |(r, g, b), p| (r + u64::from(p.0[0]), g + u64::from(p.0[1]), b + u64::from(p.0[2])));
        r / n > 180 && g / n < 60 && b / n < 60
    }

    #[test]
    fn the_sample_step_spreads_over_the_clip() {
        assert!((sample_step_secs(30_000) - 3.75).abs() < 1e-9);
        assert!((sample_step_secs(1_000) - MIN_SAMPLE_STEP_SECS).abs() < 1e-9);
    }

    #[test]
    fn a_clip_is_sampled_across_its_length_and_a_short_flash_is_caught() {
        if !have_ffmpeg() {
            return;
        }
        let scratch = Scratch::new().unwrap();
        let clip = flash_clip(&scratch, 30, 17);
        let frames = sample_frames(&scratch, &clip, "mov", 30_000).expect("frames");
        assert!(frames.len() >= crate::pictures::PERIODIC, "{}", frames.len());
        assert!(frames.len() <= crate::pictures::MAX_SAMPLES, "{}", frames.len());
        assert!(frames.iter().all(|f| f.starts_with(&[0xFF, 0xD8, 0xFF])));
        assert!(frames.iter().any(|f| red(f)), "the flash between two periodic frames was missed");
    }

    #[test]
    fn a_short_clip_gives_a_few_frames() {
        if !have_ffmpeg() {
            return;
        }
        let scratch = Scratch::new().unwrap();
        let clip = flash_clip(&scratch, 1, 5);
        let frames = sample_frames(&scratch, &clip, "mov", 1_000).expect("frames");
        assert!((1..=crate::pictures::PERIODIC).contains(&frames.len()), "{}", frames.len());
    }

    #[test]
    fn a_video_that_will_not_decode_fails_closed() {
        if !have_ffmpeg() {
            return;
        }
        let scratch = Scratch::new().unwrap();
        let junk = scratch.file("junk.mp4");
        std::fs::write(&junk, b"\0\0\0\x18ftypisom not really a video at all").unwrap();
        assert_eq!(sample_frames(&scratch, &junk, "mov", 3_000).unwrap_err(), Failed::Refused(UNREADABLE));
    }

    #[test]
    fn a_run_past_its_timeout_is_killed() {
        let mut cmd = Command::new("sleep");
        cmd.arg("5");
        let started = Instant::now();
        assert!(matches!(run(&mut cmd, None, Duration::from_millis(200)), Err(RunError::TimedOut)));
        assert!(started.elapsed() < Duration::from_secs(2));
    }

    #[test]
    fn a_video_whose_poster_is_gone_counts_as_nsfw_and_graphic() {
        for (present, nsfw, graphic, want) in [
            (true, false, false, (false, false)),
            (true, true, false, (true, false)),
            (true, false, true, (false, true)),
            (true, true, true, (true, true)),
            (false, false, false, (true, true)),
            (false, true, false, (true, true)),
            (false, false, true, (true, true)),
        ] {
            assert_eq!(poster_flags(present, nsfw, graphic), want, "{present} {nsfw} {graphic}");
        }
    }

    #[test]
    fn ranges() {
        assert_eq!(range_of(None, 100), Ok(None));
        assert_eq!(range_of(Some("bytes=0-"), 100), Ok(Some((0, 99))));
        assert_eq!(range_of(Some("bytes=0-1"), 100), Ok(Some((0, 1))));
        assert_eq!(range_of(Some("bytes=10-500"), 100), Ok(Some((10, 99))));
        assert_eq!(range_of(Some("bytes=-10"), 100), Ok(Some((90, 99))));
        assert_eq!(range_of(Some("bytes=-500"), 100), Ok(Some((0, 99))));
        assert_eq!(range_of(Some("bytes=100-"), 100), Err(()));
        assert_eq!(range_of(Some("bytes=-0"), 100), Err(()));
        assert_eq!(range_of(Some("bytes=0-1,5-6"), 100), Ok(None));
        assert_eq!(range_of(Some("bytes=5-1"), 100), Ok(None));
        assert_eq!(range_of(Some("items=0-1"), 100), Ok(None));
        assert_eq!(range_of(Some("bytes=x-1"), 100), Ok(None));
    }

    #[tokio::test]
    #[ignore]
    async fn large_files_on_their_way() {
        use crate::heap::counted::in_use;
        use tokio::io::{AsyncReadExt, AsyncWriteExt};

        if std::env::var_os("HEAP_FRESH_PROCESS").is_none() {
            let name = "chat_videos::tests::large_files_on_their_way";
            let run = Command::new(std::env::current_exe().unwrap()).args(["--exact", name, "--ignored", "--nocapture"]).env("HEAP_FRESH_PROCESS", "1").output().unwrap();
            let said = format!("{}{}", String::from_utf8_lossy(&run.stdout), String::from_utf8_lossy(&run.stderr));
            assert!(run.status.success() && said.contains("1 passed"), "{said}");
            return;
        }
        const LEN: usize = 20 * 1024 * 1024;
        let mut s = crate::test_state(crate::auth::tests::test_db().await, crate::shield::Config::from_vars(|_| None)).await;
        let (store, _serving) = s3::tests::holds(Bytes::from(vec![7; LEN]), true).await;
        s.s3 = store;
        let video: Uuid = sqlx::query_scalar(
            "WITH p AS (INSERT INTO chat_images (id, mime) VALUES (gen_random_uuid(), 'image/webp') RETURNING id)
             INSERT INTO chat_videos (id, mime, bytes, duration_ms, poster, posted_kind, posted_at) SELECT gen_random_uuid(), 'video/mp4', $1, 1000, p.id, 'public', now() FROM p RETURNING id",
        )
        .bind(LEN as i32)
        .fetch_one(&s.db)
        .await
        .unwrap();
        let audio: Uuid = sqlx::query_scalar("INSERT INTO chat_audio (id, mime, bytes, duration_ms, posted_kind, posted_at) VALUES (gen_random_uuid(), 'audio/webm', $1, 1000, 'public', now()) RETURNING id")
            .bind(LEN as i32)
            .fetch_one(&s.db)
            .await
            .unwrap();
        let file: Uuid = sqlx::query_scalar("INSERT INTO board_post_files (kind, mime, name, bytes, s3_key, posted_at) VALUES ('pdf', 'application/pdf', 'a.pdf', $1, 'board-files/a.pdf', now()) RETURNING id")
            .bind(LEN as i32)
            .fetch_one(&s.db)
            .await
            .unwrap();
        let name = format!("f{}", &video.simple().to_string()[..12]);
        let owner = crate::auth::tests::row(&s.db, &name, None).await;
        let friend = crate::auth::tests::row(&s.db, &format!("{name}b"), None).await;
        let login = crate::auth::open_login(&s.db, &crate::auth::Account { id: owner, name: name.clone() }).await.unwrap();
        sqlx::query("INSERT INTO about_files (name, id, kind, mime, bytes) VALUES ($1, 7, 'video', 'video/mp4', $2)").bind(&name).bind(LEN as i32).execute(&s.db).await.unwrap();
        let sealed: Uuid = sqlx::query_scalar("INSERT INTO shield_blobs (id, kind, bytes, created_by, token_id, place_kind, place_dm_a, place_dm_b) VALUES (gen_random_uuid(), 'video', $1, $2, gen_random_uuid()::text, 'dm', least($2, $3), greatest($2, $3)) RETURNING id")
            .bind(LEN as i32)
            .bind(owner)
            .bind(friend)
            .fetch_one(&s.db)
            .await
            .unwrap();
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let app = crate::router(s.clone());
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        let mut took = Vec::new();
        for path in [format!("/api/chat-videos/{video}"), format!("/api/chat-audio/{audio}"), format!("/api/board-files/{file}"), format!("/api/users/{name}/about-file/7"), format!("/api/shield/blobs/{sealed}")] {
            let mut open = Vec::new();
            let mut before = 0;
            for n in 0..=5 {
                let mut reader = tokio::net::TcpStream::connect(addr).await.unwrap();
                reader.write_all(format!("GET {path} HTTP/1.1\r\nhost: here\r\ncookie: login={login}\r\n\r\n").as_bytes()).await.unwrap();
                let mut head = Vec::new();
                while !head.ends_with(b"\r\n\r\n") {
                    head.push(reader.read_u8().await.unwrap());
                }
                let head = String::from_utf8(head).unwrap();
                assert!(head.starts_with("HTTP/1.1 200") && head.contains(&format!("content-length: {LEN}\r\n")), "{head}");
                tokio::time::sleep(Duration::from_millis(300)).await;
                if n == 0 {
                    drop(reader);
                    tokio::time::sleep(Duration::from_millis(300)).await;
                    before = in_use();
                } else {
                    open.push(reader);
                }
            }
            took.push((in_use().saturating_sub(before) >> 10, path));
        }
        println!("KB for five at once: {took:?}");
        sqlx::query("DELETE FROM about_files WHERE name = $1").bind(&name).execute(&s.db).await.unwrap();
        for (table, id) in [("chat_videos", video), ("chat_audio", audio), ("board_post_files", file), ("shield_blobs", sealed), ("users", owner), ("users", friend)] {
            sqlx::query(&format!("DELETE FROM {table} WHERE id = $1")).bind(id).execute(&s.db).await.unwrap();
        }
        assert!(took.iter().all(|(kb, _)| *kb < 10 * 1024), "KB for five at once: {took:?}");
    }
}
