use std::collections::{BTreeMap, HashMap};
use std::sync::{Mutex, PoisonError};
use std::time::Duration;

use axum::body::Bytes;
use axum::extract::rejection::{BytesRejection, FailedToBufferBody};
use axum::extract::{DefaultBodyLimit, OriginalUri, Path, Query, RawQuery, Request, State};
use axum::http::{header, HeaderMap, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use futures_util::{stream, StreamExt};
use serde::Deserialize;
use serde_json::json;
use tokio::sync::{watch, Semaphore};
use tokio::time::Instant;
use uuid::Uuid;

use crate::arriving::Arriving;
use crate::auth::Me;
use crate::board_nsfw::{self, OnBoard};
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
const THUMBS_WAITING_KB: usize = 64 * 1024;
const OVERDUE_WAIT: Duration = Duration::from_secs(2);
const UNSEEN_SHIFT: f64 = 1.0 / 64.0 / 600.0;
static THUMBS: Semaphore = Semaphore::const_new(2);
static THUMBS_OVERDUE: Semaphore = Semaphore::const_new(1);
static THUMBS_WAITING: Semaphore = Semaphore::const_new(THUMBS_WAITING_KB);
static MAKING: Mutex<BTreeMap<(Whose, u32), Making>> = Mutex::new(BTreeMap::new());
static LAST_ASKED: Mutex<Option<Instant>> = Mutex::new(None);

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
        "INSERT INTO chat_images (id, mime, created_by, sha256, uploader_ip, nsfw, graphic, moderated, width, height, intended_kind, bytes) VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id",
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
    .bind(weight_of(body.len()))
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

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub(crate) enum Whose {
    Chat(Uuid),
    About { row: Uuid, file: i64 },
}

impl Whose {
    pub(crate) fn small_key(self, side: u32) -> String {
        match self {
            Whose::Chat(id) => thumb_key(id, side),
            Whose::About { row, file } => format!("about/{row}/{file}-t{side}.webp"),
        }
    }

    fn small_size(self, w: u32, h: u32, side: u32) -> Option<(u32, u32)> {
        match self {
            Whose::Chat(_) => thumb_size(w, h, side),
            Whose::About { .. } => true_size(w, h, side),
        }
    }

    async fn still_there(self, db: &sqlx::PgPool) -> bool {
        let found: Result<bool, _> = match self {
            Whose::Chat(id) => sqlx::query_scalar(&media::posted_picture_sql()).bind(id).fetch_one(db).await,
            Whose::About { row, file } => sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM about_files a JOIN users u ON u.name = a.name WHERE u.id = $1 AND a.id = $2)").bind(row).bind(file).fetch_one(db).await,
        };
        found.unwrap_or(false)
    }
}

#[derive(Deserialize, Default)]
struct ShowQuery {
    show: Option<String>,
}

pub(crate) fn thumb_asked(raw: Option<&str>) -> Result<(Option<u32>, bool), ApiError> {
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

fn thumb_etag(id: Uuid, side: u32) -> HeaderValue {
    media::etag_of(&format!("{} small", thumb_key(id, side)))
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

fn true_size(w: u32, h: u32, side: u32) -> Option<(u32, u32)> {
    let (short, long) = (w.min(h), w.max(h));
    if short <= side {
        return None;
    }
    let ratio = f64::from(long) / f64::from(short);
    let long_at = |s: u32| (f64::from(s) * ratio).round();
    let off = |s: u32| (long_at(s) / f64::from(s) / ratio - 1.0).abs();
    let sides = side..=(side + side / 4).min(short);
    let s = sides.clone().find(|s| off(*s) <= UNSEEN_SHIFT).or_else(|| sides.min_by(|a, b| off(*a).total_cmp(&off(*b))))?;
    let l = long_at(s) as u32;
    Some(if w <= h { (s, l) } else { (l, s) })
}

pub(crate) fn thumb_plan(bytes: &[u8], side: u32) -> Option<(u32, u32)> {
    if moderate::is_animated(bytes) {
        return None;
    }
    let (w, h) = pictures::dimensions(bytes)?;
    thumb_size(w, h, side)
}

fn draw_thumb(whose: Whose, bytes: &[u8], side: u32) -> Result<Option<Vec<u8>>, &'static str> {
    let format = pictures::format_of(bytes).ok_or(pictures::NOT_A_PICTURE)?;
    if thumb_plan(bytes, side).is_none() {
        return Ok(None);
    }
    let img = pictures::decode_still(bytes, format)?;
    let Some((w, h)) = whose.small_size(img.width(), img.height(), side) else { return Ok(Some(bytes.to_vec())) };
    let small = pictures::shrunk(img, w, h);
    let drawn = pictures::in_colours_of(pictures::encode_still_at(&small, THUMB_QUALITY)?, bytes, format, w, h);
    Ok(Some(if drawn.len() < bytes.len() { drawn } else { bytes.to_vec() }))
}

pub(crate) async fn stored_thumb(s: &AppState, whose: Whose, side: u32) -> Option<Vec<u8>> {
    let key = whose.small_key(side);
    match s3::get(&s.s3, &key).await {
        Ok(found) => found,
        Err(e) => {
            log::warn!("small picture {key}: {e}");
            None
        }
    }
}

pub(crate) async fn card_still(s: &AppState, id: Uuid) -> Option<Vec<u8>> {
    if let Some(bytes) = stored_thumb(s, Whose::Chat(id), SHARE_SIDE).await {
        return Some(bytes);
    }
    let mime: String = sqlx::query_scalar("SELECT mime FROM chat_images WHERE id = $1").bind(id).fetch_optional(&s.db).await.ok()??;
    s3::get(&s.s3, &key_of(id, &mime)).await.ok().flatten()
}

#[derive(Clone)]
pub(crate) enum Small {
    Drawn(Bytes),
    Never,
    Late,
}

#[derive(Clone)]
enum Step {
    Waiting,
    Drawing,
    Done(Small),
}

#[derive(Clone)]
struct Making {
    asked: Instant,
    step: watch::Receiver<Step>,
}

struct Listed((Whose, u32));

impl Drop for Listed {
    fn drop(&mut self) {
        MAKING.lock().unwrap_or_else(PoisonError::into_inner).remove(&self.0);
    }
}

pub(crate) async fn new_thumb(s: &AppState, whose: Whose, original: &Bytes, side: u32) -> Small {
    if thumb_plan(original, side).is_none() {
        return Small::Never;
    }
    let Some(Making { asked, mut step }) = making(s, whose, original, side) else { return Small::Late };
    let begun = tokio::time::timeout_at(asked + THUMB_WAIT, step.wait_for(|step| !matches!(step, Step::Waiting))).await.is_ok_and(|begun| begun.is_ok());
    if !begun {
        return Small::Late;
    }
    let done = step.wait_for(|step| matches!(step, Step::Done(_))).await.map(|step| step.clone());
    if let Ok(Step::Done(small)) = done { small } else { Small::Late }
}

fn making(s: &AppState, whose: Whose, original: &Bytes, side: u32) -> Option<Making> {
    let mut all = MAKING.lock().unwrap_or_else(PoisonError::into_inner);
    if let Some(making) = all.get(&(whose, side)) {
        return Some(making.clone());
    }
    let held = THUMBS_WAITING.try_acquire_many(u32::try_from(original.len().div_ceil(1024)).ok()?).ok()?;
    let (tell, step) = watch::channel(Step::Waiting);
    let asked = Instant::now();
    let making = Making { asked, step };
    *LAST_ASKED.lock().unwrap_or_else(PoisonError::into_inner) = Some(asked);
    all.insert((whose, side), making.clone());
    drop(all);
    let (s, original, listed) = (s.clone(), original.clone(), Listed((whose, side)));
    tokio::spawn(async move {
        let small = make_thumb(&s, whose, original, side, asked, &tell).await;
        tell.send_replace(Step::Done(small));
        drop((held, listed));
    });
    Some(making)
}

async fn nobody_asks() {
    loop {
        let last = *LAST_ASKED.lock().unwrap_or_else(PoisonError::into_inner);
        match last.map(|last| last + THUMB_WAIT) {
            Some(quiet) if quiet > Instant::now() => tokio::time::sleep_until(quiet).await,
            _ => return,
        }
    }
}

async fn make_thumb(s: &AppState, whose: Whose, original: Bytes, side: u32, asked: Instant, tell: &watch::Sender<Step>) -> Small {
    let key = whose.small_key(side);
    let (turn, overdue) = match tokio::time::timeout_at(asked + THUMB_WAIT, THUMBS.acquire()).await {
        Ok(Ok(turn)) => (turn, false),
        _ => {
            let Ok(_first_overdue) = THUMBS_OVERDUE.acquire().await else { return Small::Late };
            let _ = tokio::time::timeout(OVERDUE_WAIT, nobody_asks()).await;
            let Ok(turn) = THUMBS.acquire().await else { return Small::Late };
            (turn, true)
        }
    };
    tell.send_replace(Step::Drawing);
    if overdue {
        if !whose.still_there(&s.db).await {
            return Small::Late;
        }
        if let Some(bytes) = stored_thumb(s, whose, side).await {
            return Small::Drawn(bytes.into());
        }
    }
    let drawn: Bytes = match crate::encoding::holding(turn, move || draw_thumb(whose, &original, side)).await {
        Ok(Ok(Some(drawn))) => drawn.into(),
        Ok(Ok(None)) => return Small::Never,
        Ok(Err(why)) => {
            log::warn!("small picture {key}: {why}");
            return Small::Never;
        }
        Err(e) => {
            log::warn!("small picture {key}: {e}");
            return Small::Never;
        }
    };
    if let Err(e) = s3::put(&s.s3, &key, &drawn, pictures::mime_of(&drawn)).await {
        log::warn!("small picture {key}: {e}");
        return Small::Drawn(drawn);
    }
    if !whose.still_there(&s.db).await {
        if let Err(e) = s3::delete(&s.s3, &key).await {
            log::warn!("small picture {key}: {e}");
        }
    }
    Small::Drawn(drawn)
}

pub(crate) const SENSITIVE: &str = "sensitive";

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

struct Seen {
    access: media::Access,
    mime: String,
    nsfw: bool,
    graphic: bool,
    in_group: bool,
    adult_now: bool,
    no_size: bool,
    off: Option<OnBoard>,
}

async fn seen(s: &AppState, id: Uuid, viewer: Option<Uuid>, shown: bool) -> Result<Seen, ApiError> {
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
    let adult_now = adult_now.unwrap_or(false);
    let uploader = viewer.is_some() && by == viewer;
    if moderate::hidden(nsfw, in_group, adult_now, uploader || site_admin) {
        return Err(ApiError::new(StatusCode::FORBIDDEN, moderate::HIDDEN));
    }
    let on_a_board = access == media::Access::Public && (nsfw || graphic);
    let board = if on_a_board { Some(board_nsfw::of_picture(&s.db, id).await?) } else { None };
    let off = board.filter(|board| !board.open);
    if off.is_none() && (nsfw || graphic) && !shown && (on_a_board || !uploader) {
        return Err(ApiError::new(StatusCode::CONFLICT, SENSITIVE));
    }
    Ok(Seen { access, mime, nsfw, graphic, in_group, adult_now, no_size, off })
}

async fn show(State(s): State<AppState>, asked: HeaderMap, Me(me): Me, OriginalUri(uri): OriginalUri, Path(id): Path<String>, RawQuery(raw): RawQuery, q: Result<Query<ShowQuery>, axum::extract::rejection::QueryRejection>) -> Result<Response, ApiError> {
    let Ok(id) = Uuid::parse_str(id.trim()) else {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "bad picture"));
    };
    let viewer = me.map(|m| m.id);
    let shown = q.ok().and_then(|Query(q)| q.show).is_some_and(|v| v == "1");
    let first = seen(&s, id, viewer, shown).await?;
    if let Some(board) = &first.off {
        return Ok(board.placeholder());
    }
    let (thumb, extra_query) = thumb_asked(raw.as_deref())?;
    let whose = Whose::Chat(id);
    let key = key_of(id, &first.mime);
    let canonical_path = media::is_canonical_path(Kind::Image, id, uri.path());
    let headers_of = |seen: &Seen| {
        let mut out = HeaderMap::new();
        media::headers(
            &mut out,
            media::CacheFacts {
                access_public: seen.access == media::Access::Public,
                nsfw: seen.nsfw,
                graphic: seen.graphic,
                shown,
                in_group: seen.in_group,
                adult_context: seen.adult_now,
                extra_query,
                canonical_path,
            },
        );
        out
    };
    let mut out = headers_of(&first);
    let etag = thumb.map_or_else(|| media::etag_of(&key), |side| thumb_etag(id, side));
    if media::already_has(&asked, &etag) && !first.no_size {
        return Ok(media::not_modified(etag, out[header::CACHE_CONTROL].clone()));
    }
    let cut = match thumb {
        Some(side) => stored_thumb(&s, whose, side).await,
        None => None,
    };
    let mut late = false;
    let (bytes, mime) = match cut {
        Some(bytes) => {
            let mime = pictures::mime_of(&bytes).to_owned();
            (Bytes::from(bytes), mime)
        }
        None => {
            let bytes = match s3::get(&s.s3, &key).await {
                Ok(Some(bytes)) => Bytes::from(bytes),
                Ok(None) => return Err(ApiError::new(StatusCode::NOT_FOUND, "no such picture")),
                Err(e) => {
                    log::warn!("chat picture {id}: {e}");
                    return Err(ApiError::new(StatusCode::BAD_GATEWAY, "could not load the picture"));
                }
            };
            if first.no_size {
                backfill_size(&s.db, id, &bytes);
            }
            let small = match thumb {
                Some(side) if first.access == media::Access::Public || whose.still_there(&s.db).await => new_thumb(&s, whose, &bytes, side).await,
                Some(_) => Small::Late,
                None => Small::Never,
            };
            if thumb.is_some_and(|side| thumb_plan(&bytes, side).is_some()) {
                let again = seen(&s, id, viewer, shown).await?;
                if let Some(board) = &again.off {
                    return Ok(board.placeholder());
                }
                out = headers_of(&again);
            }
            late = matches!(small, Small::Late);
            match small {
                Small::Drawn(drawn) => {
                    let mime = pictures::mime_of(&drawn).to_owned();
                    (drawn, mime)
                }
                Small::Never | Small::Late => (bytes, first.mime),
            }
        }
    };
    out.insert(header::CONTENT_TYPE, HeaderValue::from_str(&mime).unwrap_or(HeaderValue::from_static("application/octet-stream")));
    if late {
        let kept_at_the_edge = out[header::CACHE_CONTROL] == media::CHAT_MEDIA_CACHE;
        out.insert(header::CACHE_CONTROL, HeaderValue::from_static(if kept_at_the_edge { media::ANON_EDGE_CACHE } else { media::PRIVATE_CACHE }));
    } else {
        out.insert(header::ETAG, etag);
    }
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
    let open: Option<bool> = sqlx::query_scalar("SELECT COALESCE(posted_kind = 'public', false) OR EXISTS (SELECT 1 FROM site_news_images WHERE image_id = id) FROM chat_images WHERE id = $1").bind(id).fetch_optional(&s.db).await?;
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
    if open == Some(true) {
        media::purge(Kind::Image, id);
        crate::boards::tell_removed(s, &[id]).await;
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

pub(crate) fn stored_size((w, h): (u32, u32)) -> Option<(i32, i32)> {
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

const WEIGHTS_AT_ONCE: usize = 4;
static WEIGHING: Semaphore = Semaphore::const_new(WEIGHTS_AT_ONCE);

pub(crate) fn weight_of(len: usize) -> Option<i32> {
    i32::try_from(len).ok().filter(|len| *len > 0)
}

pub(crate) async fn weigh(db: &sqlx::PgPool, store: &s3::Store, pictures: Vec<(Uuid, String)>, wait: Duration) -> HashMap<Uuid, i32> {
    let (tell, mut told) = tokio::sync::mpsc::unbounded_channel();
    let (db, store) = (db.clone(), store.clone());
    tokio::spawn(async move {
        stream::iter(pictures)
            .for_each_concurrent(WEIGHTS_AT_ONCE, |(id, mime)| {
                let (db, store, tell) = (&db, &store, &tell);
                async move {
                    let Ok(_turn) = WEIGHING.acquire().await else { return };
                    let weight = match s3::length(store, &key_of(id, &mime)).await {
                        Ok(len) => len.and_then(|len| weight_of(usize::try_from(len).ok()?)),
                        Err(e) => {
                            log::warn!("chat picture {id}: bytes: {e}");
                            None
                        }
                    };
                    let Some(weight) = weight else { return };
                    if let Err(e) = sqlx::query("UPDATE chat_images SET bytes = $2 WHERE id = $1 AND bytes IS NULL").bind(id).bind(weight).execute(db).await {
                        log::warn!("chat picture {id}: bytes: {e}");
                    }
                    let _ = tell.send((id, weight));
                }
            })
            .await;
    });
    let mut known = HashMap::new();
    let until = Instant::now() + wait;
    while let Ok(Some((id, weight))) = tokio::time::timeout_at(until, told.recv()).await {
        known.insert(id, weight);
    }
    known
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
        let drawn = draw_thumb(Whose::Chat(Uuid::nil()), &bytes, 160).unwrap().unwrap();
        assert!(drawn.len() < bytes.len());
        assert_eq!(pictures::dimensions(&drawn), Some((200, 160)));
        let small = pictures::encode_still(&image::DynamicImage::new_rgb8(120, 90)).unwrap();
        assert_eq!(draw_thumb(Whose::Chat(Uuid::nil()), &small, 160).unwrap(), None);
    }

    #[test]
    fn a_small_about_picture_has_the_shape_of_the_whole_one() {
        let usual = [(1600, 1200), (1200, 1600), (4032, 3024), (1920, 1080), (1206, 2622), (1080, 1350)];
        for (w, h) in usual.into_iter().chain([(3000, 1999), (1021, 4093), (4096, 818), (817, 817), (2000, 1301)]) {
            for side in THUMB_SIDES {
                let (a, b) = true_size(w, h, side).unwrap();
                assert!(a.min(b) >= side && a.min(b) <= side + side / 4 && a <= w && b <= h, "{w} x {h} at {side}: {a} x {b}");
                let taller = 600.0 * (f64::from(b) / f64::from(a) * f64::from(w) / f64::from(h) - 1.0).abs();
                let most = if side >= 320 && usual.contains(&(w, h)) { 1.0 / 64.0 } else { 80.0 / f64::from(side) };
                assert!(taller <= most, "{w} x {h} at {side}: {a} x {b} is {taller} off in a box 600 high");
            }
        }
        assert_eq!(true_size(816, 1000, 816), None);
    }

    #[test]
    fn a_see_through_picture_gets_no_dark_rim() {
        let drawn = image::RgbaImage::from_fn(900, 900, |x, y| if (x / 150 + y / 150) % 2 == 0 { image::Rgba([250, 240, 200, 255]) } else { image::Rgba([0, 0, 0, 0]) });
        let small = pictures::shrunk(image::DynamicImage::ImageRgba8(drawn), 320, 320).into_rgba8();
        let rim: Vec<_> = small.pixels().filter(|p| p.0[3] > 20 && p.0[3] < 255).collect();
        assert!(!rim.is_empty() && rim.iter().all(|p| p.0[0] > 235 && p.0[1] > 225 && p.0[2] > 185), "{:?}", rim.iter().min_by_key(|p| p.0[0]));
    }

    #[test]
    fn a_small_picture_keeps_the_colours_of_a_wide_profile() {
        let mut profile = vec![0u8; 132];
        profile[16..20].copy_from_slice(b"RGB ");
        let plain = photo();
        let (w, h) = pictures::dimensions(&plain).unwrap();
        let wide = pictures::with_profile(&plain, &profile, w, h);
        let small = draw_thumb(Whose::Chat(Uuid::nil()), &wide, 320).unwrap().unwrap();
        let has = |bytes: &[u8]| bytes.windows(4).any(|part| part == b"ICCP");
        assert!(has(&small) && pictures::decode_still(&small, pictures::Format::WebP).is_ok());
        assert!(!has(&draw_thumb(Whose::Chat(Uuid::nil()), &plain, 320).unwrap().unwrap()));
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

    #[derive(Clone, Default)]
    struct Shelf(std::sync::Arc<std::sync::Mutex<ShelfFacts>>, std::sync::Arc<tokio::sync::RwLock<()>>);

    #[derive(Default)]
    struct ShelfFacts {
        kept: BTreeMap<String, Vec<u8>>,
        written: Vec<String>,
        held: Option<String>,
        reached: bool,
    }

    impl Shelf {
        async fn open() -> (Shelf, s3::Store) {
            let shelf = Shelf::default();
            let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
            let store = s3::tests::local_store(listener.local_addr().unwrap().port());
            let seen = shelf.clone();
            let app = Router::new().fallback(move |method: axum::http::Method, uri: axum::http::Uri, body: Bytes| {
                let seen = seen.clone();
                async move {
                    if seen.holds_back(&method, uri.path()) {
                        drop(seen.1.read().await);
                    }
                    seen.answer(&method, uri.path(), &body)
                }
            });
            tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
            (shelf, store)
        }

        fn holds_back(&self, method: &axum::http::Method, path: &str) -> bool {
            let mut facts = self.0.lock().unwrap();
            let held = facts.held.as_deref() == Some(format!("{method} {}", path.trim_start_matches("/nodentity/")).as_str());
            facts.reached |= held;
            held
        }

        async fn hold(&self, what: String) -> tokio::sync::OwnedRwLockWriteGuard<()> {
            let shut = self.1.clone().write_owned().await;
            let mut facts = self.0.lock().unwrap();
            facts.held = Some(what);
            facts.reached = false;
            shut
        }

        async fn reached(&self) {
            let there = async {
                while !self.0.lock().unwrap().reached {
                    tokio::time::sleep(Duration::from_millis(5)).await;
                }
            };
            tokio::time::timeout(SOON, there).await.expect("the store is asked");
        }

        fn answer(&self, method: &axum::http::Method, path: &str, body: &[u8]) -> Result<Vec<u8>, StatusCode> {
            let key = path.trim_start_matches("/nodentity/").to_owned();
            let mut facts = self.0.lock().unwrap();
            match method.as_str() {
                "PUT" => {
                    facts.written.push(key.clone());
                    facts.kept.insert(key, body.to_vec());
                    Ok(Vec::new())
                }
                "DELETE" => {
                    facts.kept.remove(&key);
                    Ok(Vec::new())
                }
                _ => facts.kept.get(&key).cloned().ok_or(StatusCode::NOT_FOUND),
            }
        }

        fn put(&self, id: Uuid, bytes: &[u8]) {
            self.0.lock().unwrap().kept.insert(key_of(id, pictures::WEBP), bytes.to_vec());
        }

        fn keep(&self, key: &str, bytes: &[u8]) {
            self.0.lock().unwrap().kept.insert(key.to_owned(), bytes.to_vec());
        }

        fn keeps(&self, key: &str) -> bool {
            self.0.lock().unwrap().kept.contains_key(key)
        }

        fn written(&self, id: Uuid, side: u32) -> usize {
            self.0.lock().unwrap().written.iter().filter(|key| **key == thumb_key(id, side)).count()
        }

        fn holds_small(&self, id: Uuid, side: u32) -> bool {
            self.0.lock().unwrap().kept.contains_key(&thumb_key(id, side))
        }
    }

    static ONE_AT_A_TIME: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
    const SOON: Duration = Duration::from_secs(20);

    #[derive(Debug)]
    struct Told {
        status: u16,
        cache: String,
        etag: Option<String>,
        bytes: Bytes,
    }

    struct Site {
        db: sqlx::PgPool,
        state: AppState,
        base: String,
        shelf: Shelf,
        people: Vec<Uuid>,
        cookies: Vec<String>,
        pictures: std::sync::Mutex<Vec<Uuid>>,
        _one: tokio::sync::MutexGuard<'static, ()>,
    }

    impl Site {
        async fn open() -> Site {
            let one = ONE_AT_A_TIME.lock().await;
            let db = crate::auth::tests::test_db().await;
            let mut s = crate::test_state(db.clone(), crate::shield::Config::from_vars(|_| None)).await;
            let (shelf, store) = Shelf::open().await;
            s.s3 = store;
            let (mut people, mut cookies) = (Vec::new(), Vec::new());
            for who in ["poster", "friend"] {
                let name = format!("small-{who}-{}", &Uuid::from_u128(rand::random()).simple().to_string()[..8]);
                let id = crate::auth::tests::row(&db, &name, None).await;
                cookies.push(format!("login={}", crate::auth::open_login(&db, &crate::auth::Account { id, name }).await.unwrap()));
                people.push(id);
            }
            let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
            let base = format!("http://{}", listener.local_addr().unwrap());
            let state = s.clone();
            tokio::spawn(async move { axum::serve(listener, routes().merge(crate::about_files::routes()).merge(crate::about_blocks::routes()).with_state(s)).await });
            Site { db, state, base, shelf, people, cookies, pictures: std::sync::Mutex::default(), _one: one }
        }

        async fn picture(&self, bytes: &[u8]) -> Uuid {
            let id: Uuid = sqlx::query_scalar("INSERT INTO chat_images (id, mime, created_by, posted_kind, posted_at, width, height) VALUES (gen_random_uuid(), 'image/webp', $1, 'public', now(), 1, 1) RETURNING id")
                .bind(self.people[0])
                .fetch_one(&self.db)
                .await
                .unwrap();
            self.shelf.put(id, bytes);
            self.pictures.lock().unwrap().push(id);
            id
        }

        async fn on_a_board(&self, picture: Uuid) -> Uuid {
            let board: Uuid = sqlx::query_scalar("INSERT INTO boards (slug, name, hue, slot_cap, bump_limit, post_max, position, nsfw) VALUES (left(md5($1::uuid::text), 12), 'shapes', 1, 50, 50, 500, 1, true) RETURNING id")
                .bind(picture)
                .fetch_one(&self.db)
                .await
                .unwrap();
            let thread: Uuid = sqlx::query_scalar("INSERT INTO board_threads (board_id, slug, subject, poster_hash, bump_limit, auto_archive) VALUES ($1, 'shapes', 'shapes', '\x01', 50, true) RETURNING id")
                .bind(board)
                .fetch_one(&self.db)
                .await
                .unwrap();
            sqlx::query("INSERT INTO board_anons (thread_id, poster_hash, anon) VALUES ($1, '\x01', 'a1')").bind(thread).execute(&self.db).await.unwrap();
            let post: Uuid = sqlx::query_scalar("INSERT INTO board_posts (thread_id, poster_hash, anon, is_op, image_id) VALUES ($1, '\x01', 'a1', true, $2) RETURNING id")
                .bind(thread)
                .bind(picture)
                .fetch_one(&self.db)
                .await
                .unwrap();
            sqlx::query("INSERT INTO board_post_images (post_id, image_id, position) VALUES ($1, $2, 0)").bind(post).bind(picture).execute(&self.db).await.unwrap();
            board
        }

        async fn off_the_board(&self, picture: Uuid, board: Uuid) {
            for gone in [
                "DELETE FROM board_post_images WHERE image_id = $2 AND $1::uuid IS NOT NULL",
                "DELETE FROM board_posts WHERE image_id = $2 AND $1::uuid IS NOT NULL",
                "DELETE FROM board_anons a USING board_threads t WHERE t.id = a.thread_id AND t.board_id = $1 AND $2::uuid IS NOT NULL",
                "DELETE FROM board_threads WHERE board_id = $1 AND $2::uuid IS NOT NULL",
                "DELETE FROM boards WHERE id = $1 AND $2::uuid IS NOT NULL",
            ] {
                sqlx::query(gone).bind(board).bind(picture).execute(&self.db).await.unwrap();
            }
        }

        async fn set(&self, id: Uuid, what: &str) {
            sqlx::query(&format!("UPDATE chat_images SET {what} WHERE id = $1")).bind(id).execute(&self.db).await.unwrap();
        }

        async fn account(&self, at: usize) -> (Uuid, String) {
            (self.people[at], sqlx::query_scalar("SELECT name FROM users WHERE id = $1").bind(self.people[at]).fetch_one(&self.db).await.unwrap())
        }

        async fn asked(&self, path: String, cookie: &str, has: Option<&str>) -> Told {
            self.asked_at(format!("/api/chat-images/{path}"), cookie, has).await
        }

        async fn asked_at(&self, path: String, cookie: &str, has: Option<&str>) -> Told {
            let mut ask = reqwest::Client::builder().no_proxy().build().unwrap().get(format!("{}{path}", self.base)).header(header::COOKIE, cookie);
            if let Some(has) = has {
                ask = ask.header(header::IF_NONE_MATCH, has);
            }
            let res = tokio::time::timeout(SOON, ask.send()).await.expect("an answer").unwrap();
            let read = |name| res.headers().get(name).map(|v: &HeaderValue| v.to_str().unwrap().to_owned());
            let (status, cache, etag) = (res.status().as_u16(), read(header::CACHE_CONTROL).unwrap_or_default(), read(header::ETAG));
            Told { status, cache, etag, bytes: res.bytes().await.unwrap() }
        }

        async fn small(&self, id: Uuid, side: u32) -> Told {
            self.asked(format!("{id}?thumb={side}"), "", None).await
        }

        async fn meanwhile(&self, held: String, path: String, change: impl std::future::Future<Output = ()>) -> Told {
            let shut = self.shelf.hold(held).await;
            let (told, ()) = tokio::join!(self.asked_at(path, "", None), async {
                self.shelf.reached().await;
                change.await;
                drop(shut);
            });
            told
        }

        async fn stored(&self, id: Uuid, side: u32) {
            let there = async {
                while !self.shelf.holds_small(id, side) {
                    tokio::time::sleep(Duration::from_millis(10)).await;
                }
            };
            tokio::time::timeout(SOON, there).await.expect("the small picture is made though nobody asks again");
        }

        async fn done(self) {
            let pictures = self.pictures.lock().unwrap().clone();
            sqlx::query("DELETE FROM media_removed WHERE id = ANY($1)").bind(&pictures).execute(&self.db).await.unwrap();
            sqlx::query("DELETE FROM chat_images WHERE id = ANY($1)").bind(&pictures).execute(&self.db).await.unwrap();
            sqlx::query("DELETE FROM users WHERE id = ANY($1)").bind(&self.people).execute(&self.db).await.unwrap();
        }
    }

    async fn no_turn_free() -> tokio::sync::SemaphorePermit<'static> {
        THUMBS.acquire_many(2).await.unwrap()
    }

    async fn nothing_waits() {
        let all_made = async {
            while !MAKING.lock().unwrap().is_empty() {
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
        };
        tokio::time::timeout(SOON, all_made).await.expect("every small picture asked for is made or given up");
    }

    fn photo() -> Vec<u8> {
        let most = THUMB_SIDES.into_iter().max().unwrap();
        let drawn = image::RgbImage::from_fn(most * 2, most * 3 / 2, |x, y| image::Rgb([(x % 251) as u8, (y % 241) as u8, ((x * y) % 239) as u8]));
        pictures::encode_still(&image::DynamicImage::ImageRgb8(drawn)).unwrap()
    }

    #[tokio::test]
    #[ignore]
    async fn a_full_picture_sent_for_a_small_one_is_kept_by_no_browser_and_a_minute_at_the_edge() {
        let site = Site::open().await;
        let whole = photo();
        for side in THUMB_SIDES {
            let id = site.picture(&whole).await;
            let busy = no_turn_free().await;
            let late = site.small(id, side).await;
            assert_eq!((late.status, late.bytes.len()), (200, whole.len()), "{side}: shown at once, whole");
            assert_eq!(late.cache, "public, max-age=0, s-maxage=60", "{side}: a full picture is kept under the small one's address");
            assert_eq!(late.etag, None, "{side}: a full picture carries the small one's mark");
            drop(busy);
            let small = site.small(id, side).await;
            assert_eq!(pictures::dimensions(&small.bytes).map(|(w, h)| w.min(h)), Some(side), "the next one asked is small");
            assert_eq!(small.cache, media::CHAT_MEDIA_CACHE, "{side}: the small one is kept");
            let mark = small.etag.expect("a mark");
            let again = site.asked(format!("{id}?thumb={side}"), "", Some(&mark)).await;
            assert_eq!((again.status, again.cache.as_str()), (304, media::CHAT_MEDIA_CACHE), "{side}: and still right afterwards");
        }
        site.done().await;
    }

    #[tokio::test]
    #[ignore]
    async fn a_full_picture_kept_before_under_the_small_ones_mark_is_replaced() {
        let site = Site::open().await;
        for side in THUMB_SIDES {
            let id = site.picture(&photo()).await;
            let before = media::etag_of(&thumb_key(id, side));
            let told = site.asked(format!("{id}?thumb={side}"), "", Some(before.to_str().unwrap())).await;
            assert_eq!(told.status, 200, "{side}: told that its full picture is still right");
            assert_eq!(pictures::dimensions(&told.bytes).map(|(w, h)| w.min(h)), Some(side));
        }
        site.done().await;
    }

    #[tokio::test]
    #[ignore]
    async fn a_picture_that_never_gets_a_small_one_is_kept_as_before() {
        let site = Site::open().await;
        let still = |w, h| pictures::encode_still(&image::DynamicImage::new_rgb8(w, h)).unwrap();
        let moving = crate::pictures::tests::gif(&[[255, 0, 0], [0, 255, 0]], 800, 800);
        let mut broken = photo();
        broken.truncate(broken.len() / 3);
        assert!(thumb_plan(&broken, 160).is_some() && draw_thumb(Whose::Chat(Uuid::nil()), &broken, 160).is_err(), "broken past its header");
        for side in THUMB_SIDES {
            for (what, bytes, turn_needed) in [("too small", still(side, side + 40), false), ("moving", moving.clone(), false), ("not a picture", b"nope".to_vec(), false), ("broken", broken.clone(), true)] {
                let id = site.picture(&bytes).await;
                let busy = if turn_needed { None } else { Some(no_turn_free().await) };
                let told = site.small(id, side).await;
                assert_eq!((told.status, told.bytes.as_ref()), (200, bytes.as_slice()), "{what} at {side}");
                assert_eq!(told.cache, media::CHAT_MEDIA_CACHE, "{what} at {side} is fetched whole on every visit");
                let mark = told.etag.unwrap_or_else(|| panic!("{what} at {side} has no mark"));
                assert_eq!(site.asked(format!("{id}?thumb={side}"), "", Some(&mark)).await.status, 304, "{what} at {side}");
                drop(busy);
            }
        }
        site.done().await;
    }

    #[tokio::test]
    #[ignore]
    async fn a_covered_or_private_picture_is_kept_by_nobody_small_or_whole() {
        let site = Site::open().await;
        let whole = photo();
        let [poster, friend] = [site.cookies[0].clone(), site.cookies[1].clone()];
        let covered = site.picture(&whole).await;
        site.set(covered, "graphic = true").await;
        let board = site.on_a_board(covered).await;
        let private = site.picture(&whole).await;
        site.set(private, &format!("posted_kind = 'dm', posted_dm_a = '{}', posted_dm_b = '{}'", site.people[0].min(site.people[1]), site.people[0].max(site.people[1]))).await;
        for side in THUMB_SIDES {
            let busy = no_turn_free().await;
            for (id, who, status) in [(covered, "", 409), (covered, friend.as_str(), 409), (covered, poster.as_str(), 409), (private, "", 401), (private, friend.as_str(), 200), (private, poster.as_str(), 200)] {
                let told = site.asked(format!("{id}?thumb={side}"), who, None).await;
                assert_eq!(told.status, status, "{side}");
                assert!(status != 200 || told.cache == media::PRIVATE_CACHE, "{side}: {}", told.cache);
                assert!(!told.cache.contains("public"), "{side}: {}", told.cache);
            }
            let pressed = site.asked(format!("{covered}?thumb={side}&show=1"), "", None).await;
            assert_eq!((pressed.status, pressed.cache.as_str()), (200, media::PRIVATE_CACHE), "{side}");
            drop(busy);
            site.stored(covered, side).await;
            let small = site.asked(format!("{covered}?thumb={side}&show=1"), "", None).await;
            assert_eq!((small.status, small.cache.as_str()), (200, media::PRIVATE_CACHE), "{side}");
            assert_eq!(pictures::dimensions(&small.bytes).map(|(w, h)| w.min(h)), Some(side));
            assert_eq!(site.asked(format!("{covered}?thumb={side}"), "", None).await.status, 409, "{side}: the small one is covered too");
            site.stored(private, side).await;
            for who in [&poster, &friend] {
                let small = site.asked(format!("{private}?thumb={side}"), who, None).await;
                assert_eq!((small.status, small.cache.as_str()), (200, media::PRIVATE_CACHE), "{side}");
                assert_eq!(pictures::dimensions(&small.bytes).map(|(w, h)| w.min(h)), Some(side));
            }
            assert_eq!(site.asked(format!("{private}?thumb={side}"), "", None).await.status, 401, "{side}: the small one is as private");
        }
        site.set(private, &format!("created_by = '{}', posted_dm_a = '{}', posted_dm_b = '{}'", site.people[0], site.people[0], site.people[0])).await;
        for side in THUMB_SIDES {
            assert_eq!(site.asked(format!("{private}?thumb={side}"), &friend, None).await.status, 403, "{side}: nor for somebody who may not see it any more");
        }
        site.off_the_board(covered, board).await;
        site.done().await;
    }

    #[tokio::test]
    #[ignore]
    async fn a_picture_not_sent_yet_gets_no_small_one() {
        let site = Site::open().await;
        let whole = photo();
        let side = THUMB_SIDES[2];
        let id = site.picture(&whole).await;
        site.set(id, "posted_kind = NULL, posted_at = NULL").await;
        let told = site.asked(format!("{id}?thumb={side}"), &site.cookies[0].clone(), None).await;
        assert_eq!((told.status, told.bytes.len(), told.cache.as_str(), told.etag), (200, whole.len(), media::PRIVATE_CACHE, None));
        site.set(id, "posted_kind = 'public'").await;
        assert_ne!(site.small(id, side).await.status, 200, "a picture on its way out is shown to nobody");
        nothing_waits().await;
        assert!(!site.shelf.holds_small(id, side), "a small copy nothing would delete");
        site.done().await;
    }

    #[tokio::test]
    #[ignore]
    async fn an_about_picture_has_small_ones_seen_and_deleted_like_the_whole_one() {
        let site = Site::open().await;
        let (row, name) = site.account(0).await;
        let (still, moving, clip) = (photo(), crate::pictures::tests::gif(&[[255, 0, 0], [0, 255, 0]], 900, 900), b"clip".to_vec());
        for (id, mime, bytes) in [(1, "image/webp", &still), (2, "image/gif", &moving), (3, "video/mp4", &clip)] {
            sqlx::query("INSERT INTO about_files (name, id, kind, mime, bytes) VALUES ($1, $2, split_part($3, '/', 1), $3, $4)").bind(&name).bind(id).bind(mime).bind(bytes.len() as i32).execute(&site.db).await.unwrap();
            site.shelf.keep(&crate::about_files::about_keys(row, id, mime)[0], bytes);
        }
        let ask = |id: i64, query: String| site.asked_at(format!("/api/users/{name}/about-file/{id}{query}"), "", None);
        for side in THUMB_SIDES {
            let busy = no_turn_free().await;
            let late = ask(1, format!("?thumb={side}")).await;
            assert_eq!((late.status, late.bytes.len(), late.cache.as_str()), (200, still.len(), media::ANON_EDGE_CACHE), "{side}: whole at once, and kept by no browser");
            drop(busy);
            nothing_waits().await;
            let small = ask(1, format!("?thumb={side}")).await;
            let (w, h) = pictures::dimensions(&small.bytes).unwrap();
            assert!(small.bytes.len() < still.len() && (side..=side * 11 / 10).contains(&w.min(h)), "{side}: {w} x {h}");
            assert_eq!(small.cache, "public, max-age=31536000, immutable");
            assert_eq!(ask(2, format!("?thumb={side}")).await.bytes.as_ref(), moving.as_slice(), "a moving one stays as it is");
            assert_eq!(ask(3, format!("?thumb={side}")).await.bytes.as_ref(), clip.as_slice());
        }
        assert_eq!(ask(1, String::new()).await.bytes.as_ref(), still.as_slice(), "the whole one is still there");
        assert_eq!(ask(1, "?thumb=5".into()).await.status, 400);
        let keys = crate::about_files::about_keys(row, 1, "image/webp");
        assert!(keys.len() == 4 && keys.iter().all(|key| site.shelf.keeps(key)), "{keys:?}");
        sqlx::query("DELETE FROM about_files WHERE name = $1").bind(&name).execute(&site.db).await.unwrap();
        for side in THUMB_SIDES {
            assert_eq!(ask(1, format!("?thumb={side}")).await.status, 404, "{side}: gone with the whole one");
        }
        site.done().await;
    }

    #[tokio::test]
    #[ignore]
    async fn an_about_page_tells_the_size_of_its_pictures() {
        let site = Site::open().await;
        let (row, name) = site.account(0).await;
        let (still, turned) = (photo(), pictures::tests::noted_webp(6, 40, 30));
        let whole = pictures::dimensions(&still).unwrap();
        for (id, bytes) in [(1, Some(&still)), (2, Some(&turned)), (3, None), (4, Some(&still))] {
            sqlx::query("INSERT INTO about_files (name, id, kind, mime, bytes) VALUES ($1, $2, 'image', 'image/webp', 1)").bind(&name).bind(id).execute(&site.db).await.unwrap();
            if let Some(bytes) = bytes {
                site.shelf.keep(&crate::about_files::about_keys(row, id, "image/webp")[0], bytes);
            }
        }
        let put = reqwest::Client::builder().no_proxy().build().unwrap().put(format!("{}/api/users/{name}/about-file?type=image", site.base)).header(header::COOKIE, &site.cookies[0]).body(still.clone()).send().await.unwrap();
        let sent: serde_json::Value = serde_json::from_slice(&put.bytes().await.unwrap()).unwrap();
        let sent = sent["id"].as_i64().unwrap_or_else(|| panic!("{sent}"));
        let blocks: Vec<_> = [1, 2, 3, sent].iter().enumerate().map(|(at, file)| serde_json::json!({ "id": format!("b{at}"), "kind": "image", "file": file, "col": 1, "row": 1 + at * 3, "w": 4, "h": 3 })).collect();
        sqlx::query("UPDATE users SET about_published = $2, password_hash = 'h' WHERE id = $1").bind(row).bind(serde_json::json!({ "cols": 16, "blocks": blocks })).execute(&site.db).await.unwrap();
        let told = || async {
            let page: serde_json::Value = serde_json::from_slice(&site.asked_at(format!("/api/users/{name}/about-blocks"), "", None).await.bytes).unwrap();
            page["sizes"].clone()
        };
        let sizes = told().await;
        assert_eq!(sizes, serde_json::json!({ "1": [whole.0, whole.1], sent.to_string(): [whole.0, whole.1] }), "a turned one keeps quiet, and so does one that is not there");
        let known: Vec<(i64, Option<i32>, Option<i32>)> = sqlx::query_as("SELECT id, width, height FROM about_files WHERE name = $1 AND id < 5 ORDER BY id").bind(&name).fetch_all(&site.db).await.unwrap();
        assert_eq!(known, [(1, Some(whole.0 as i32), Some(whole.1 as i32)), (2, Some(0), Some(0)), (3, None, None), (4, None, None)], "only what the page shows is measured, and only once");
        sqlx::query("UPDATE about_files SET width = NULL, height = NULL WHERE name = $1 AND id = 1").bind(&name).execute(&site.db).await.unwrap();
        let shut = site.shelf.hold(format!("GET {}", crate::about_files::about_keys(row, 1, "image/webp")[0])).await;
        assert_eq!(told().await, serde_json::json!({ sent.to_string(): [whole.0, whole.1] }), "a slow store holds the page up only for a moment");
        drop(shut);
        let until = Instant::now() + SOON;
        while told().await != sizes {
            assert!(Instant::now() < until, "measured in the end");
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        sqlx::query("DELETE FROM about_files WHERE name = $1").bind(&name).execute(&site.db).await.unwrap();
        site.done().await;
    }

    #[tokio::test]
    #[ignore]
    async fn a_small_about_picture_made_while_the_file_was_deleted_does_not_stay() {
        let site = Site::open().await;
        let (row, name) = site.account(0).await;
        let whole = Bytes::from(photo());
        let whose = Whose::About { row, file: 9 };
        let (tell, _heard) = watch::channel(Step::Waiting);
        assert!(!whose.still_there(&site.db).await);
        assert!(matches!(make_thumb(&site.state, whose, whole.clone(), 320, Instant::now(), &tell).await, Small::Drawn(_)));
        assert!(!site.shelf.keeps(&whose.small_key(320)), "{name}: nothing is left to delete it later");
        site.done().await;
    }

    #[tokio::test]
    #[ignore]
    async fn a_small_picture_follows_the_rules_of_its_whole_one() {
        let site = Site::open().await;
        let whole = photo();
        let side = THUMB_SIDES[1];
        let path = |id: Uuid| format!("/api/chat-images/{id}?thumb={side}");
        let news: Uuid = sqlx::query_scalar("INSERT INTO site_news (slug, title, published_at, actor) VALUES ($1, 'small', now(), 'small') RETURNING id").bind(format!("small-{}", Uuid::from_u128(rand::random()).simple())).fetch_one(&site.db).await.unwrap();
        let mut wrong = Vec::new();
        for turn_free in [true, false] {
            let at = if turn_free { "a small one" } else { "a whole one in its place" };
            let held = |id: Uuid| if turn_free { format!("PUT {}", thumb_key(id, side)) } else { format!("GET {}", key_of(id, pictures::WEBP)) };
            for (what, status) in [("same", 200), ("marked", 410), ("no row", 404), ("covered", 409), ("held back", 200), ("news", 401)] {
                let id = site.picture(&whole).await;
                let board = if what == "covered" { Some(site.on_a_board(id).await) } else { None };
                if what == "news" {
                    site.set(id, "posted_kind = NULL").await;
                    sqlx::query("UPDATE site_news SET published_at = now() WHERE id = $1").bind(news).execute(&site.db).await.unwrap();
                    sqlx::query("INSERT INTO site_news_images (image_id, news_id) VALUES ($1, $2)").bind(id).bind(news).execute(&site.db).await.unwrap();
                }
                let busy = if turn_free { None } else { Some(no_turn_free().await) };
                let change = async {
                    match what {
                        "marked" => media::remember_removed(&site.db, Kind::Image, id, None).await.unwrap(),
                        "no row" => drop(sqlx::query("DELETE FROM chat_images WHERE id = $1").bind(id).execute(&site.db).await.unwrap()),
                        "covered" | "held back" => site.set(id, "graphic = true").await,
                        "news" => drop(sqlx::query("UPDATE site_news SET published_at = NULL WHERE id = $1").bind(news).execute(&site.db).await.unwrap()),
                        _ => {}
                    }
                };
                let told = site.meanwhile(held(id), path(id), change).await;
                drop(busy);
                nothing_waits().await;
                if let Some(board) = board {
                    site.off_the_board(id, board).await;
                }
                let placeholder = String::from_utf8_lossy(&told.bytes).contains(board_nsfw::OOPS);
                if (told.status, told.cache.contains("public"), placeholder) != (status, what == "same", what == "held back") {
                    wrong.push(format!("{at}, {what}: {} {}", told.status, told.cache));
                }
                if what == "same" {
                    let small = site.small(id, side).await;
                    assert_eq!((small.status, small.cache.as_str()), (200, media::CHAT_MEDIA_CACHE), "{at}");
                    assert!(small.bytes.len() < whole.len());
                    let mark = small.etag.expect("a mark");
                    assert_eq!(mark, thumb_etag(id, side).to_str().unwrap());
                    let again = site.asked_at(path(id), "", Some(&mark)).await;
                    assert_eq!((again.status, again.cache.as_str()), (304, media::CHAT_MEDIA_CACHE), "{at}");
                }
            }
        }
        sqlx::query("DELETE FROM site_news WHERE id = $1").bind(news).execute(&site.db).await.unwrap();
        site.done().await;
        assert!(wrong.is_empty(), "{wrong:#?}");
    }

    #[tokio::test]
    #[ignore]
    async fn a_small_about_picture_follows_the_rules_of_its_whole_one() {
        let site = Site::open().await;
        let (row, name) = site.account(0).await;
        let (whole, side) = (photo(), THUMB_SIDES[1]);
        for (file, stays) in [(1, true), (2, false)] {
            sqlx::query("INSERT INTO about_files (name, id, kind, mime, bytes) VALUES ($1, $2, 'image', 'image/webp', $3)").bind(&name).bind(file).bind(whole.len() as i32).execute(&site.db).await.unwrap();
            site.shelf.keep(&crate::about_files::about_keys(row, file, "image/webp")[0], &whole);
            let change = async {
                if !stays {
                    sqlx::query("DELETE FROM about_files WHERE name = $1 AND id = $2").bind(&name).bind(file).execute(&site.db).await.unwrap();
                }
            };
            let held = format!("PUT {}", Whose::About { row, file }.small_key(side));
            let told = site.meanwhile(held, format!("/api/users/{name}/about-file/{file}?thumb={side}"), change).await;
            nothing_waits().await;
            let want = if stays { (200, "public, max-age=31536000, immutable") } else { (404, "") };
            assert_eq!((told.status, told.cache.as_str()), want, "{file}");
        }
        sqlx::query("DELETE FROM about_files WHERE name = $1").bind(&name).execute(&site.db).await.unwrap();
        site.done().await;
    }

    #[tokio::test]
    #[ignore]
    async fn a_rush_for_a_new_picture_makes_its_small_one_once_and_nobody_waits_for_a_turn_twice() {
        let site = Site::open().await;
        let whole = photo();
        let side = THUMB_SIDES[0];
        let id = site.picture(&whole).await;
        let busy = no_turn_free().await;
        let told = futures_util::future::join_all((0..12).map(|_| site.small(id, side))).await;
        assert!(told.iter().all(|t| t.status == 200 && t.bytes.len() == whole.len() && t.cache == media::ANON_EDGE_CACHE));
        let from = std::time::Instant::now();
        for _ in 0..4 {
            assert_eq!(site.small(id, side).await.bytes.len(), whole.len());
        }
        assert!(from.elapsed() < THUMB_WAIT * 3, "the later ones waited again: {:?}", from.elapsed());
        drop(busy);
        site.stored(id, side).await;
        let told = futures_util::future::join_all((0..12).map(|_| site.small(id, side))).await;
        assert!(told.iter().all(|t| t.bytes.len() < whole.len() && t.cache == media::CHAT_MEDIA_CACHE));
        assert_eq!(site.shelf.written(id, side), 1, "drawn once for everybody");
        site.done().await;
    }

    #[tokio::test]
    #[ignore]
    async fn a_small_picture_somebody_waits_for_is_drawn_before_the_overdue_ones() {
        let site = Site::open().await;
        let whole = photo();
        let side = THUMB_SIDES[0];
        let busy = no_turn_free().await;
        let mut overdue = Vec::new();
        for _ in 0..4 {
            let id = site.picture(&whole).await;
            assert_eq!(site.small(id, side).await.bytes.len(), whole.len());
            overdue.push(id);
        }
        let wanted = site.picture(&whole).await;
        let free = async {
            while !MAKING.lock().unwrap().contains_key(&(Whose::Chat(wanted), side)) {
                tokio::time::sleep(Duration::from_millis(2)).await;
            }
            drop(busy);
        };
        let (told, ()) = tokio::join!(site.small(wanted, side), free);
        assert!(told.bytes.len() < whole.len(), "the one asked now is sent whole, behind ones nobody waits for");
        nothing_waits().await;
        let written = site.shelf.0.lock().unwrap().written.clone();
        let at = |id: Uuid| written.iter().position(|key| *key == thumb_key(id, side)).expect("made in the end");
        assert!(overdue.iter().filter(|id| at(**id) < at(wanted)).count() <= 2, "{written:?}");
        site.done().await;
    }

    #[tokio::test]
    #[ignore]
    async fn a_waiting_small_picture_is_not_drawn_again_after_another_copy_made_it_nor_after_a_take_down() {
        let site = Site::open().await;
        let whole = photo();
        let side = THUMB_SIDES[0];
        let (elsewhere, removed, after) = (site.picture(&whole).await, site.picture(&whole).await, site.picture(&whole).await);
        let busy = no_turn_free().await;
        for id in [elsewhere, removed, after] {
            assert_eq!(site.small(id, side).await.bytes.len(), whole.len());
        }
        site.shelf.0.lock().unwrap().kept.insert(thumb_key(elsewhere, side), b"made by another copy".to_vec());
        media::remember_removed(&site.db, Kind::Image, removed, None).await.unwrap();
        drop(busy);
        site.stored(after, side).await;
        nothing_waits().await;
        assert_eq!(site.shelf.written(elsewhere, side), 0, "made twice");
        assert_eq!(site.shelf.written(removed, side), 0, "a small copy of a picture taken down");
        assert_eq!(site.small(elsewhere, side).await.bytes.as_ref(), b"made by another copy");
        site.done().await;
    }

    #[test]
    fn old_jpeg_pictures_keep_their_key_and_new_ones_are_webp() {
        let id = Uuid::nil();
        assert_eq!(key_of(id, "image/jpeg"), format!("chat/{id}.jpg"));
        assert_eq!(key_of(id, pictures::WEBP), format!("chat/{id}.webp"));
    }
}
