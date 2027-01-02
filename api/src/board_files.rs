use std::process::Command;
use std::sync::Arc;
use std::time::Duration;

use axum::body::Bytes;
use axum::extract::rejection::{BytesRejection, FailedToBufferBody};
use axum::extract::{OriginalUri, Path, RawQuery, Request, State};
use axum::http::{header, HeaderMap, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Redirect, Response};
use serde_json::json;
use uuid::Uuid;

use crate::arriving::{Arriving, Place};
use crate::auth::{self, Me};
use crate::automod::{self, Banned};
use crate::board_nsfw;
use crate::boards::{self, HeldFile, Poster};
use crate::chat_videos::{self, RunError, Scratch};
use crate::encoding::{sender, Line};
use crate::media::{self, Kind};
use crate::moderate::{self, Passed, UploadKind};
use crate::pictures::{self, WEBP};
use crate::post_text;
use crate::{chat_images, late, s3, ApiError, AppState};

pub(crate) const MAX_BYTES: usize = 25 * 1024 * 1024;
const TEXT_MAX_BYTES: usize = 64 * 1024;
const PDF_MAX_PAGES: i32 = 50;
const SERVE_CSP: &str = "default-src 'none'; sandbox";
const PDF_CSP: &str = "default-src 'none'; object-src 'self'; frame-ancestors 'self'";

const PDF: &str = "application/pdf";
const TEXT: &str = "text/plain";
const EMPTY: &str = "empty file";
const UNSUPPORTED: &str = "unsupported file type";
const TOO_BIG: &str = "file too big. 25 mb at most";
const TEXT_TOO_BIG: &str = "text too big. 64 kb at most";
const UNREADABLE_PDF: &str = "could not read that pdf";
const TOO_MANY_PAGES: &str = "pdf too long. 50 pages at most";
const SLOW_PDF: &str = "pdf took too long to read";
const PDF_CHECKS_DOWN: &str = "pdf checks are down, try again later";
const REFUSED: &str = "file was refused";
const BLOCKED: &str = "text has a blocked word";
const PDFINFO_TIMEOUT: Duration = Duration::from_secs(15);
const RENDER_TIMEOUT: Duration = Duration::from_secs(60);
const NAME_MAX: usize = 120;

pub(crate) static PDF_JOBS: Line = Line::of("pdf");

#[derive(Debug, PartialEq)]
enum Sniffed {
    Pdf,
    Video,
    Text,
}

fn sniff(bytes: &[u8]) -> Result<Sniffed, &'static str> {
    if bytes.is_empty() {
        return Err(EMPTY);
    }
    if bytes.len() > MAX_BYTES {
        return Err(TOO_BIG);
    }
    if bytes.starts_with(b"%PDF-") {
        return Ok(Sniffed::Pdf);
    }
    let video = chat_videos::probe(bytes);
    if video.is_ok() {
        return Ok(Sniffed::Video);
    }
    match std::str::from_utf8(bytes) {
        Ok(text) if text.chars().all(plain) => {
            if bytes.len() > TEXT_MAX_BYTES {
                Err(TEXT_TOO_BIG)
            } else {
                Ok(Sniffed::Text)
            }
        }
        _ => Err(match video {
            Err(why) if why != chat_videos::WRONG_TYPE => why,
            _ => UNSUPPORTED,
        }),
    }
}

fn plain(c: char) -> bool {
    !c.is_control() || matches!(c, '\t' | '\n' | '\r' | '\x0c')
}

fn sniff_status(why: &str) -> StatusCode {
    match why {
        TOO_BIG | TEXT_TOO_BIG => StatusCode::PAYLOAD_TOO_LARGE,
        UNSUPPORTED => StatusCode::UNSUPPORTED_MEDIA_TYPE,
        _ => StatusCode::BAD_REQUEST,
    }
}

fn clean_name(raw: Option<&str>, kind: &str, mime: &str) -> String {
    let base = raw.unwrap_or_default().rsplit(['/', '\\']).next().unwrap_or_default();
    let kept: String = base.chars().filter(|c| !c.is_control() && !post_text::reorders(*c) && !matches!(c, '"' | '\'' | '`')).collect();
    let name: String = kept.trim().chars().take(NAME_MAX).collect();
    let name = name.trim();
    if !post_text::blank(name) {
        return if mime == "video/mp4" { as_mp4(name) } else { name.to_owned() };
    }
    match (kind, mime) {
        ("pdf", _) => "file.pdf",
        ("text", _) => "file.txt",
        (_, "video/webm") => "video.webm",
        _ => "video.mp4",
    }
    .to_owned()
}

fn as_mp4(name: &str) -> String {
    match name.rsplit_once('.') {
        Some((stem, ext)) if !stem.is_empty() && ["mov", "qt", "webm", "m4v"].contains(&ext.to_ascii_lowercase().as_str()) => {
            format!("{stem}.mp4")
        }
        _ => name.to_owned(),
    }
}

fn name_of(headers: &HeaderMap, query: Option<&str>) -> Option<String> {
    headers
        .get("x-file-name")
        .and_then(|v| v.to_str().ok())
        .map(str::to_owned)
        .or_else(|| query.and_then(|q| url::form_urlencoded::parse(q.as_bytes()).find(|(k, _)| k == "name").map(|(_, v)| v.into_owned())))
}

pub(crate) fn key_of(id: Uuid, kind: &str) -> String {
    let ext = if kind == "pdf" { "pdf" } else { "txt" };
    format!("board-files/{id}.{ext}")
}

fn parse_pdfinfo_pages(stdout: &str) -> Option<i32> {
    stdout.lines().find_map(|line| line.strip_prefix("Pages:")).and_then(|n| n.trim().parse().ok())
}

enum PdfFault {
    Refused(&'static str),
    Unavailable(String),
}

struct PdfReady {
    pages: i32,
    frames: Vec<Vec<u8>>,
}

fn fault(why: RunError) -> PdfFault {
    match why {
        RunError::Spawn(e) => PdfFault::Unavailable(format!("could not start: {e}")),
        RunError::TimedOut | RunError::Left => PdfFault::Refused(SLOW_PDF),
        RunError::Exit(said) => {
            log::info!("board pdf: {said}");
            PdfFault::Refused(UNREADABLE_PDF)
        }
    }
}

fn pdf_prepare(bytes: &[u8], render_frames: bool) -> Result<PdfReady, PdfFault> {
    let scratch = Scratch::new().map_err(|e| PdfFault::Unavailable(format!("scratch dir: {e}")))?;
    let input = scratch.file("in.pdf");
    std::fs::write(&input, bytes).map_err(|e| PdfFault::Unavailable(format!("write the upload: {e}")))?;
    let info = scratch.file("info.txt");
    chat_videos::run(Command::new(chat_videos::bin("PDFINFO", "pdfinfo")).arg(&input), Some(&info), PDFINFO_TIMEOUT).map_err(fault)?;
    let said = std::fs::read(&info).map_err(|e| PdfFault::Unavailable(format!("read pdfinfo: {e}")))?;
    let pages = parse_pdfinfo_pages(&String::from_utf8_lossy(&said)).filter(|n| *n >= 1).ok_or(PdfFault::Refused(UNREADABLE_PDF))?;
    if pages > PDF_MAX_PAGES {
        return Err(PdfFault::Refused(TOO_MANY_PAGES));
    }
    if !render_frames {
        return Ok(PdfReady { pages, frames: Vec::new() });
    }
    let pages_dir = scratch.file("pages");
    std::fs::create_dir(&pages_dir).map_err(|e| PdfFault::Unavailable(format!("pages dir: {e}")))?;
    chat_videos::run(
        Command::new(chat_videos::bin("PDFTOPPM", "pdftoppm")).args(["-jpeg", "-r", "72", "-scale-to", "768"]).arg(&input).arg(pages_dir.join("page")),
        None,
        RENDER_TIMEOUT,
    )
    .map_err(fault)?;
    let mut paths: Vec<_> = std::fs::read_dir(&pages_dir)
        .map_err(|e| PdfFault::Unavailable(format!("read pages: {e}")))?
        .filter_map(|entry| entry.ok().map(|entry| entry.path()))
        .filter(|path| path.extension().is_some_and(|ext| ext == "jpg"))
        .collect();
    paths.sort();
    let frames = paths.iter().map(std::fs::read).collect::<Result<Vec<_>, _>>().map_err(|e| PdfFault::Unavailable(format!("read a page: {e}")))?;
    if frames.is_empty() {
        return Err(PdfFault::Refused(UNREADABLE_PDF));
    }
    Ok(PdfReady { pages, frames })
}

async fn pdf_ready(body: Bytes, render_frames: bool, sender: &str) -> Result<PdfReady, ApiError> {
    let down = || boards::coded(StatusCode::SERVICE_UNAVAILABLE, PDF_CHECKS_DOWN, "file_checks_down");
    let job = PDF_JOBS.place(sender, body.len()).await?;
    match crate::encoding::holding(job, move || pdf_prepare(&body, render_frames)).await {
        Ok(Ok(ready)) => Ok(ready),
        Ok(Err(PdfFault::Refused(why))) => Err(boards::coded(StatusCode::BAD_REQUEST, why, "bad_file")),
        Ok(Err(PdfFault::Unavailable(why))) => {
            log::warn!("board pdf: {why}");
            Err(down())
        }
        Err(e) => {
            log::warn!("board pdf thread: {e}");
            Err(down())
        }
    }
}

fn blocked_word_hit(text: &str, words: &[Banned]) -> Option<String> {
    automod::Matcher::new(words, automod::Settings::default(), 0).find(text).map(|hit| hit.word)
}

fn site_blocked_words() -> Vec<Banned> {
    std::env::var("BOARD_BLOCKED_WORDS")
        .unwrap_or_default()
        .split([',', '\n'])
        .filter_map(|raw| automod::check_word(raw).ok())
        .map(|(word, normalized)| Banned { word, normalized })
        .collect()
}

fn serve_headers(mime: &str, name: &str, download: bool, public: bool) -> HeaderMap {
    let mut out = HeaderMap::new();
    let content_type = if mime.starts_with("text/") { format!("{mime}; charset=utf-8") } else { mime.to_owned() };
    out.insert(header::CONTENT_TYPE, HeaderValue::from_str(&content_type).unwrap_or(HeaderValue::from_static("application/octet-stream")));
    out.insert(header::X_CONTENT_TYPE_OPTIONS, HeaderValue::from_static("nosniff"));
    out.insert(header::CONTENT_SECURITY_POLICY, HeaderValue::from_static(if !download && mime == PDF { PDF_CSP } else { SERVE_CSP }));
    let how = if download { "attachment" } else { "inline" };
    if let Ok(v) = HeaderValue::from_str(&format!("{how}; filename=\"{}\"; filename*=UTF-8''{}", ascii_name(name), encoded_name(name))) {
        out.insert(header::CONTENT_DISPOSITION, v);
    }
    out.insert(header::CACHE_CONTROL, HeaderValue::from_static(if public { media::CHAT_MEDIA_CACHE } else { media::PRIVATE_CACHE }));
    out
}

fn ascii_name(name: &str) -> String {
    name.chars().map(|c| if c == ' ' || (c.is_ascii_graphic() && !matches!(c, '"' | '\\' | ';')) { c } else { '_' }).collect()
}

fn encoded_name(name: &str) -> String {
    name.bytes().map(|b| if b.is_ascii_alphanumeric() || b"!#$&+-.^_`|~".contains(&b) { (b as char).to_string() } else { format!("%{b:02X}") }).collect()
}

struct Claim {
    poster: Poster,
    ip: String,
    net: Option<String>,
    name: Option<String>,
    place: Arc<Place<'static>>,
    nsfw: bool,
}

fn refused() -> ApiError {
    boards::coded(StatusCode::UNPROCESSABLE_ENTITY, REFUSED, "file_refused")
}

fn refuse_unless_taken(kind: UploadKind, passed: Passed) -> Result<(), ApiError> {
    if ((passed.nsfw || passed.graphic) && moderate::policy(kind).block_sexual) || (moderate::enabled() && !passed.checked) {
        return Err(refused());
    }
    Ok(())
}

fn not_saved(what: &str, e: String) -> ApiError {
    log::warn!("board file {what}: {e}");
    ApiError::new(StatusCode::BAD_GATEWAY, "could not save the file")
}

pub(crate) async fn upload(State(s): State<AppState>, headers: HeaderMap, Me(me): Me, req: Request) -> Result<Response, ApiError> {
    let ip = auth::client_ip(&headers);
    if me.is_none() {
        boards::gate_out(&s, &headers, &ip, boards::turnstile_header(&headers)).await?;
    }
    let poster = boards::poster_from(&headers, me.as_ref(), true)?.ok_or_else(|| boards::coded(StatusCode::SERVICE_UNAVAILABLE, "boards keys missing", "boards_unconfigured"))?;
    let name = name_of(&headers, req.uri().query());
    let nsfw = board_nsfw::named_board_takes(&s.db, req.uri().query()).await?;
    let (file, place) = Arriving(req).counted(&sender(poster.account, &ip)).await?;
    let body = match file.all().await {
        Ok(body) => body,
        Err(BytesRejection::FailedToBufferBody(FailedToBufferBody::LengthLimitError(_))) => return Err(boards::coded(StatusCode::PAYLOAD_TOO_LARGE, TOO_BIG, "file_too_big")),
        Err(_) => return Err(boards::coded(StatusCode::BAD_REQUEST, "bad body", "bad_body")),
    };
    boards::banned(&s, poster.account, &poster.hash, &ip).await?;
    auth::limit(&s, &format!("rl:board:file:who:{}", boards::hex_of(&poster.hash)), 600, 6, "slow down").await?;
    auth::limit(&s, &format!("rl:board:file:ip:{}", crate::ratelimit::counted_as(&ip)), 600, 6, "slow down").await?;
    let sniffed = sniff(&body).map_err(|why| boards::coded(sniff_status(why), why, "bad_file"))?;
    let net = crate::net_hash::net_hash(&s.db, &ip).await?;
    let mut head = HeaderMap::new();
    if let Some(cookie) = poster.set_cookie.as_deref().and_then(|c| HeaderValue::from_str(c).ok()) {
        head.insert(header::SET_COOKIE, cookie);
    }
    let claim = Claim { poster, ip, net, name, place, nsfw };
    Ok(late::answer(&headers, head, async move { stored(&s, claim, sniffed, body).await.into_response() }).await)
}

async fn stored(s: &AppState, claim: Claim, sniffed: Sniffed, body: Bytes) -> Result<Response, ApiError> {
    let file = match sniffed {
        Sniffed::Video => store_video(s, &claim, body).await?,
        Sniffed::Pdf => store_pdf(s, &claim, body).await?,
        Sniffed::Text => store_text(s, &claim, body).await?,
    };
    let mut out = boards::file_json(&file);
    out["src"] = json!(format!("/api/board-files/{}", file.id));
    if file.poster.is_some() {
        out["poster"] = json!(format!("/api/board-files/{}?poster=1", file.id));
    }
    Ok(boards::private_json(StatusCode::CREATED, out, claim.poster.set_cookie))
}

async fn insert_file(db: impl sqlx::PgExecutor<'_>, claim: &Claim, file: &HeldFile, sha: &str, key: Option<&str>) -> Result<(), sqlx::Error> {
    sqlx::query(
        "INSERT INTO board_post_files (id, kind, mime, name, bytes, sha256, s3_key, video_id, poster, width, height, pages, duration_ms, created_by, uploader_ip, claim_poster_hash, claim_net_hash, claim_expires_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, now() + make_interval(mins => $18))",
    )
    .bind(file.id)
    .bind(&file.kind)
    .bind(&file.mime)
    .bind(&file.name)
    .bind(file.bytes)
    .bind(sha)
    .bind(key)
    .bind(file.video_id)
    .bind(file.poster)
    .bind(file.width)
    .bind(file.height)
    .bind(file.pages)
    .bind(file.duration_ms)
    .bind(claim.poster.account)
    .bind(&claim.ip)
    .bind(&claim.poster.hash)
    .bind(&claim.net)
    .bind(boards::CLAIM_MINUTES)
    .execute(db)
    .await?;
    Ok(())
}

async fn put_and_record(s: &AppState, claim: &Claim, file: &HeldFile, sha: &str, key: &str, body: &Bytes) -> Result<(), ApiError> {
    s3::put_file(&s.s3, key, &claim.place.keeps(body.clone()), &file.mime).await.map_err(|e| not_saved(&file.kind, e))?;
    if let Err(e) = insert_file(&s.db, claim, file, sha, Some(key)).await {
        let _ = s3::delete(&s.s3, key).await;
        return Err(e.into());
    }
    Ok(())
}

async fn store_video(s: &AppState, claim: &Claim, body: Bytes) -> Result<HeldFile, ApiError> {
    let ready = chat_videos::process_board(s, body, &sender(claim.poster.account, &claim.ip)).await?;
    let video_sha = media::sha256_hex(&ready.video);
    let poster_sha = media::sha256_hex(&ready.poster);
    if moderate::known_bad(&s.db, &video_sha).await? || moderate::known_bad(&s.db, &poster_sha).await? {
        return Err(refused());
    }
    let kind = UploadKind::BoardVideo { nsfw: claim.nsfw };
    let up = moderate::Upload { kind, who: claim.poster.account, ip: Some(&claim.ip), mime: WEBP, key: None, sha: Some(&poster_sha) };
    let passed = moderate::check_frames(s, up, &ready.poster, ready.frames).await?;
    refuse_unless_taken(kind, passed)?;
    let cover = board_nsfw::cover_of(passed, &ready.poster).await;
    let positive = |n: u32| i32::try_from(n).ok().filter(|n| *n > 0);
    let poster_size = pictures::dimensions(&ready.poster);
    let (video_id, poster_id) = (boards::fresh_id(), boards::fresh_id());
    let file = HeldFile {
        id: boards::fresh_id(),
        kind: "video".into(),
        mime: ready.mime.into(),
        name: clean_name(claim.name.as_deref(), "video", ready.mime),
        bytes: ready.video.len() as i32,
        pages: None,
        video_id: Some(video_id),
        poster: Some(poster_id),
        width: ready.size.and_then(|(w, _)| positive(w)),
        height: ready.size.and_then(|(_, h)| positive(h)),
        duration_ms: i32::try_from(ready.duration_ms).ok().filter(|ms| *ms > 0),
        removed: false,
        cover,
    };
    let video = claim.place.keeps(Bytes::from(ready.video));
    let poster_key = chat_images::key_of(poster_id, WEBP);
    let video_key = chat_videos::key_of(video_id, ready.mime);
    let saved = async {
        s3::put(&s.s3, &poster_key, &ready.poster, WEBP).await.map_err(|e| not_saved("poster", e))?;
        s3::put_file(&s.s3, &video_key, &video, ready.mime).await.map_err(|e| not_saved("video", e))?;
        let mut tx = s.db.begin().await?;
        sqlx::query(
            "INSERT INTO chat_images (id, mime, created_by, sha256, uploader_ip, nsfw, graphic, moderated, width, height, bytes, cover)
             VALUES ($1, $2, NULL, $3, $4, $9, $10, $5, $6, $7, $8, $11)",
        )
        .bind(poster_id)
        .bind(WEBP)
        .bind(&poster_sha)
        .bind(&claim.ip)
        .bind(passed.checked)
        .bind(poster_size.and_then(|(w, _)| positive(w)))
        .bind(poster_size.and_then(|(_, h)| positive(h)))
        .bind(chat_images::weight_of(ready.poster.len()))
        .bind(passed.nsfw)
        .bind(passed.graphic)
        .bind(&file.cover)
        .execute(&mut *tx)
        .await?;
        sqlx::query(
            "INSERT INTO chat_videos (id, mime, bytes, duration_ms, poster, created_by, sha256, uploader_ip, width, height, intended_kind, claim_poster_hash, claim_net_hash, claim_expires_at)
             VALUES ($1, $2, $3, $4, $5, NULL, $6, $7, $8, $9, 'board', $10, $11, now() + make_interval(mins => $12))",
        )
        .bind(video_id)
        .bind(ready.mime)
        .bind(file.bytes)
        .bind(file.duration_ms.unwrap_or(0))
        .bind(poster_id)
        .bind(&video_sha)
        .bind(&claim.ip)
        .bind(file.width.unwrap_or(0))
        .bind(file.height.unwrap_or(0))
        .bind(&claim.poster.hash)
        .bind(&claim.net)
        .bind(boards::CLAIM_MINUTES)
        .execute(&mut *tx)
        .await?;
        insert_file(&mut *tx, claim, &file, &video_sha, None).await?;
        tx.commit().await?;
        Ok::<(), ApiError>(())
    }
    .await;
    if let Err(e) = saved {
        let _ = s3::delete(&s.s3, &poster_key).await;
        let _ = s3::delete(&s.s3, &video_key).await;
        return Err(e);
    }
    moderate::set_key(&s.db, passed.row, &poster_key).await;
    Ok(file)
}

async fn store_pdf(s: &AppState, claim: &Claim, body: Bytes) -> Result<HeldFile, ApiError> {
    let sha = media::sha256_hex(&body);
    if moderate::known_bad(&s.db, &sha).await? {
        return Err(refused());
    }
    let ready = pdf_ready(body.clone(), moderate::enabled(), &sender(claim.poster.account, &claim.ip)).await?;
    let up = moderate::Upload { kind: UploadKind::BoardPdf, who: claim.poster.account, ip: Some(&claim.ip), mime: PDF, key: None, sha: Some(&sha) };
    let passed = moderate::check_frames(s, up, &body, ready.frames).await?;
    refuse_unless_taken(UploadKind::BoardPdf, passed)?;
    let file = HeldFile {
        id: boards::fresh_id(),
        kind: "pdf".into(),
        mime: PDF.into(),
        name: clean_name(claim.name.as_deref(), "pdf", PDF),
        bytes: body.len() as i32,
        pages: Some(ready.pages),
        video_id: None,
        poster: None,
        width: None,
        height: None,
        duration_ms: None,
        removed: false,
        cover: None,
    };
    let key = key_of(file.id, &file.kind);
    put_and_record(s, claim, &file, &sha, &key, &body).await?;
    moderate::set_key(&s.db, passed.row, &key).await;
    Ok(file)
}

async fn store_text(s: &AppState, claim: &Claim, body: Bytes) -> Result<HeldFile, ApiError> {
    let sha = media::sha256_hex(&body);
    if moderate::known_bad(&s.db, &sha).await? {
        return Err(refused());
    }
    let text = std::str::from_utf8(&body).map_err(|_| boards::coded(StatusCode::UNSUPPORTED_MEDIA_TYPE, UNSUPPORTED, "bad_file"))?;
    if blocked_word_hit(text, &site_blocked_words()).is_some() {
        return Err(boards::coded(StatusCode::UNPROCESSABLE_ENTITY, BLOCKED, "blocked_word"));
    }
    let up = moderate::Upload { kind: UploadKind::BoardText, who: claim.poster.account, ip: Some(&claim.ip), mime: TEXT, key: None, sha: Some(&sha) };
    let passed = moderate::check_text(s, up, text).await?;
    let file = HeldFile {
        id: boards::fresh_id(),
        kind: "text".into(),
        mime: TEXT.into(),
        name: clean_name(claim.name.as_deref(), "text", TEXT),
        bytes: body.len() as i32,
        pages: None,
        video_id: None,
        poster: None,
        width: None,
        height: None,
        duration_ms: None,
        removed: false,
        cover: None,
    };
    let key = key_of(file.id, &file.kind);
    put_and_record(s, claim, &file, &sha, &key, &body).await?;
    moderate::set_key(&s.db, passed.row, &key).await;
    Ok(file)
}

pub(crate) async fn show(State(s): State<AppState>, headers: HeaderMap, Me(me): Me, OriginalUri(uri): OriginalUri, Path(id): Path<String>, RawQuery(query): RawQuery) -> Result<Response, ApiError> {
    let Ok(id) = Uuid::parse_str(id.trim()) else {
        return Err(boards::coded(StatusCode::BAD_REQUEST, "bad file", "bad_file"));
    };
    #[allow(clippy::type_complexity)]
    let row: Option<(String, String, String, i32, Option<String>, Option<Uuid>, Option<Uuid>, Option<Uuid>, Option<Vec<u8>>, bool, bool)> = sqlx::query_as(
        "SELECT f.kind, f.mime, f.name, f.bytes, f.s3_key, f.video_id, f.poster, f.created_by, f.claim_poster_hash, f.posted_at IS NOT NULL, COALESCE((SELECT c.nsfw OR c.graphic FROM chat_images c WHERE c.id = f.poster), false) FROM board_post_files f WHERE f.id = $1 AND NOT EXISTS (SELECT 1 FROM media_removed r WHERE r.id = f.id)",
    )
    .bind(id)
    .fetch_optional(&s.db)
    .await?;
    let Some((kind, mime, name, len, key, video, poster, by, claim, posted, flagged)) = row else {
        return Err(media::missing(&s.db, Kind::File, id).await);
    };
    if !posted {
        let viewer = me.as_ref().map(|m| m.id);
        let poster = boards::poster_from(&headers, me.as_ref(), false)?;
        let uploader = (viewer.is_some() && by == viewer) || poster.as_ref().is_some_and(|p| claim.as_deref() == Some(p.hash.as_slice()));
        let site_admin = viewer.is_some_and(|v| s.admins.iter().any(|a| a.id == v));
        if !uploader && !site_admin {
            return Err(match poster {
                Some(_) => boards::coded(StatusCode::FORBIDDEN, "not yours to see", "not_yours"),
                None => boards::coded(StatusCode::NOT_FOUND, "no such file", "not_found"),
            });
        }
    }
    let flag = |pair: &str| query.as_deref().is_some_and(|q| q.split('&').any(|p| p == pair));
    let covered = flagged && posted;
    let shown = flag("show=1");
    let public = !flagged && cache_public(posted, id, uri.path(), query.as_deref());
    let cache = HeaderValue::from_static(if public { media::CHAT_MEDIA_CACHE } else { media::PRIVATE_CACHE });
    if kind == "video" && flag("poster=1") {
        let Some(poster) = poster else {
            return Err(boards::coded(StatusCode::NOT_FOUND, "no such file", "not_found"));
        };
        if covered {
            let board = board_nsfw::of_picture(&s.db, poster).await?;
            if !board.open {
                return Ok(board.placeholder());
            }
            if !shown {
                return Err(ApiError::new(StatusCode::CONFLICT, chat_images::SENSITIVE));
            }
        }
        let file = fetch(&s, id, &chat_images::key_of(poster, WEBP), None, 0).await?;
        let mut out = HeaderMap::new();
        out.insert(header::CONTENT_TYPE, HeaderValue::from_static(WEBP));
        out.insert(header::X_CONTENT_TYPE_OPTIONS, HeaderValue::from_static("nosniff"));
        out.insert(header::CACHE_CONTROL, cache);
        return Ok((StatusCode::OK, out, file).into_response());
    }
    let len = len.max(0) as u64;
    match (kind.as_str(), video, key) {
        ("video", Some(video), _) if posted => Ok(Redirect::temporary(&format!("/api/chat-videos/{video}{}", if covered && shown { "?show=1" } else { "" })).into_response()),
        ("video", Some(video), _) => {
            let mut out = HeaderMap::new();
            out.insert(header::CONTENT_TYPE, HeaderValue::from_str(&mime).unwrap_or(HeaderValue::from_static("application/octet-stream")));
            out.insert(header::X_CONTENT_TYPE_OPTIONS, HeaderValue::from_static("nosniff"));
            out.insert(header::ACCEPT_RANGES, HeaderValue::from_static("bytes"));
            out.insert(header::CACHE_CONTROL, cache);
            let asked = headers.get(header::RANGE).and_then(|v| v.to_str().ok());
            let Ok(range) = chat_videos::range_of(asked, len) else {
                out.insert(header::CONTENT_RANGE, HeaderValue::from_str(&format!("bytes */{len}")).unwrap_or(HeaderValue::from_static("bytes */0")));
                return Ok((StatusCode::RANGE_NOT_SATISFIABLE, out).into_response());
            };
            let file = fetch(&s, id, &chat_videos::key_of(video, &mime), range, len).await?;
            let Some((start, _)) = range else {
                return Ok((StatusCode::OK, out, file).into_response());
            };
            let end = start + file.len().saturating_sub(1);
            if let Ok(v) = HeaderValue::from_str(&format!("bytes {start}-{end}/{len}")) {
                out.insert(header::CONTENT_RANGE, v);
            }
            Ok((StatusCode::PARTIAL_CONTENT, out, file).into_response())
        }
        (_, _, Some(key)) => {
            let file = fetch(&s, id, &key, None, len).await?;
            Ok((StatusCode::OK, serve_headers(&mime, &name, flag("download=1"), public), file).into_response())
        }
        _ => Err(boards::coded(StatusCode::NOT_FOUND, "no such file", "not_found")),
    }
}

fn cache_public(posted: bool, id: Uuid, path: &str, raw_query: Option<&str>) -> bool {
    posted && media::is_canonical_path(Kind::File, id, path) && matches!(raw_query, None | Some("download=1") | Some("poster=1"))
}

async fn fetch(s: &AppState, id: Uuid, key: &str, range: Option<(u64, u64)>, len: u64) -> Result<s3::Pieces, ApiError> {
    match s3::open(&s.s3, key, range, len).await {
        Ok(Some(file)) => Ok(file),
        Ok(None) => Err(boards::coded(StatusCode::NOT_FOUND, "no such file", "not_found")),
        Err(e) => {
            log::warn!("board file {id}: {e}");
            Err(ApiError::new(StatusCode::BAD_GATEWAY, "could not load the file"))
        }
    }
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

    pub(crate) fn mp4() -> Vec<u8> {
        let mut mvhd = vec![0u8; 20];
        mvhd[12..16].copy_from_slice(&1000u32.to_be_bytes());
        mvhd[16..20].copy_from_slice(&5000u32.to_be_bytes());
        let mut hdlr = vec![0u8; 8];
        hdlr.extend_from_slice(b"vide");
        let mut stsd = vec![0u8; 12];
        stsd.extend_from_slice(b"avc1");
        let stbl = mp4_box(b"stbl", &mp4_box(b"stsd", &stsd));
        let mdia = [mp4_box(b"hdlr", &hdlr), mp4_box(b"minf", &stbl)].concat();
        let moov = [mp4_box(b"mvhd", &mvhd), mp4_box(b"trak", &mp4_box(b"mdia", &mdia))].concat();
        [mp4_box(b"ftyp", b"isom\0\0\x02\0"), mp4_box(b"moov", &moov)].concat()
    }

    fn el(id: &[u8], inside: &[u8]) -> Vec<u8> {
        let mut out = id.to_vec();
        out.push(0x80 | inside.len() as u8);
        out.extend_from_slice(inside);
        out
    }

    fn webm() -> Vec<u8> {
        let header = el(&[0x1A, 0x45, 0xDF, 0xA3], &el(&[0x42, 0x82], b"webm"));
        let entry = el(&[0xAE], &[el(&[0x83], &[1]), el(&[0x86], b"V_VP8")].concat());
        let segment = el(&[0x18, 0x53, 0x80, 0x67], &el(&[0x16, 0x54, 0xAE, 0x6B], &entry));
        [header, segment].concat()
    }

    #[tokio::test]
    #[ignore]
    async fn db_insert_file_sets_a_claim_that_expires_in_claim_minutes() {
        let db = crate::auth::tests::test_db().await;
        let poster = Poster { hash: vec![7; 32], account: None, set_cookie: None };
        let claim = Claim { poster, ip: "203.0.113.9".into(), net: Some("net".into()), name: None, place: crate::arriving::tests::a_place(), nsfw: false };
        let file = HeldFile {
            id: Uuid::from_u128(rand::random()),
            kind: "pdf".into(),
            mime: "application/pdf".into(),
            name: "notes.pdf".into(),
            bytes: 2048,
            pages: Some(1),
            video_id: None,
            poster: None,
            width: None,
            height: None,
            duration_ms: None,
            removed: false,
            cover: None,
        };
        insert_file(&db, &claim, &file, "sha", Some("board-files/x.pdf")).await.unwrap();
        let minutes: f64 = sqlx::query_scalar("SELECT (EXTRACT(EPOCH FROM claim_expires_at - created_at) / 60)::float8 FROM board_post_files WHERE id = $1")
            .bind(file.id)
            .fetch_one(&db)
            .await
            .unwrap();
        assert!((minutes - f64::from(boards::CLAIM_MINUTES)).abs() < 1.0, "{minutes}");
        sqlx::query("DELETE FROM board_post_files WHERE id = $1").bind(file.id).execute(&db).await.unwrap();
    }

    #[test]
    fn the_real_bytes_decide_the_kind() {
        assert_eq!(sniff(b"%PDF-1.7\n%\xe2\xe3\xcf\xd3\n"), Ok(Sniffed::Pdf));
        assert_eq!(sniff(&mp4()), Ok(Sniffed::Video));
        assert_eq!(sniff(&webm()), Ok(Sniffed::Video));
        assert_eq!(sniff("hello\tworld\r\n\x0cpage two ünïcode ✓".as_bytes()), Ok(Sniffed::Text));
        assert_eq!(sniff(b""), Err(EMPTY));
    }

    #[test]
    fn text_that_mentions_ftyp_is_still_text() {
        assert_eq!(sniff(b"abcdftyp hello"), Ok(Sniffed::Text));
    }

    #[test]
    fn anything_else_is_refused() {
        assert_eq!(sniff(b"\xff\xfe\x00bad"), Err(UNSUPPORTED));
        assert_eq!(sniff(b"text with a \0 nul"), Err(UNSUPPORTED));
        assert_eq!(sniff(b"text with a \x1b[31m escape"), Err(UNSUPPORTED));
        assert_eq!(sniff(b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR"), Err(UNSUPPORTED));
        assert_eq!(sniff(b"PK\x03\x04\x14\0\0\0\x08\0"), Err(UNSUPPORTED));
        assert_eq!(sniff_status(UNSUPPORTED), StatusCode::UNSUPPORTED_MEDIA_TYPE);
        assert_eq!(sniff_status(EMPTY), StatusCode::BAD_REQUEST);
    }

    #[test]
    fn text_stops_at_64_kb() {
        assert_eq!(sniff(&vec![b'a'; TEXT_MAX_BYTES]), Ok(Sniffed::Text));
        assert_eq!(sniff(&vec![b'a'; TEXT_MAX_BYTES + 1]), Err(TEXT_TOO_BIG));
        assert_eq!(sniff_status(TEXT_TOO_BIG), StatusCode::PAYLOAD_TOO_LARGE);
        let mut pdf = b"%PDF-".to_vec();
        pdf.resize(MAX_BYTES + 1, b' ');
        assert_eq!(sniff(&pdf), Err(TOO_BIG));
    }

    #[test]
    fn names_lose_paths_quotes_and_controls() {
        assert_eq!(clean_name(Some("../../etc/passwd"), "text", TEXT), "passwd");
        assert_eq!(clean_name(Some("C:\\Users\\me\\notes.txt"), "text", TEXT), "notes.txt");
        assert_eq!(clean_name(Some("  \"my\" 'report'\n.pdf  "), "pdf", PDF), "my report.pdf");
        assert_eq!(clean_name(Some(&"a".repeat(300)), "pdf", PDF).chars().count(), NAME_MAX);
        assert_eq!(clean_name(None, "pdf", PDF), "file.pdf");
        assert_eq!(clean_name(Some("  "), "text", TEXT), "file.txt");
        assert_eq!(clean_name(Some("dir/"), "video", "video/mp4"), "video.mp4");
        assert_eq!(clean_name(None, "video", "video/webm"), "video.webm");
        assert_eq!(clean_name(Some("IMG_0042.MOV"), "video", "video/mp4"), "IMG_0042.mp4", "the name says what the file is now");
        assert_eq!(clean_name(Some("my.cat.mp4"), "video", "video/mp4"), "my.cat.mp4");
        assert_eq!(clean_name(Some(".mov"), "video", "video/mp4"), ".mov");
    }

    #[test]
    fn names_cannot_be_flipped_or_blank() {
        assert_eq!(clean_name(Some("report\u{202E}fdp.exe"), "text", TEXT), "reportfdp.exe");
        assert_eq!(clean_name(Some("\u{2067}\u{2066}.pdf\u{2069}\u{2066}photo.exe\u{2069}\u{2069}"), "text", TEXT), ".pdfphoto.exe");
        assert_eq!(clean_name(Some("\u{200B}\u{FEFF}"), "text", TEXT), "file.txt");
        for name in ["\u{05E9}\u{05DC}\u{05D5}\u{05DD}\u{200F} (1).pdf", "\u{0645}\u{06CC}\u{200C}\u{062E}.pdf", "\u{1F469}\u{200D}\u{1F467}.pdf", "Screenshot 3.39.02\u{202F}PM.pdf"] {
            assert_eq!(clean_name(Some(name), "pdf", PDF), name);
        }
    }

    #[test]
    fn keys_live_under_board_files() {
        let id = Uuid::from_u128(9);
        assert_eq!(key_of(id, "pdf"), format!("board-files/{id}.pdf"));
        assert_eq!(key_of(id, "text"), format!("board-files/{id}.txt"));
    }

    #[test]
    fn pdfinfo_says_how_many_pages() {
        let said = "Title:          a\nProducer:       x\nPages:          12\nEncrypted:      no\n";
        assert_eq!(parse_pdfinfo_pages(said), Some(12));
        assert_eq!(parse_pdfinfo_pages("Title: Pages: 3\n"), None);
        assert_eq!(parse_pdfinfo_pages("Pages:  lots\n"), None);
        assert_eq!(parse_pdfinfo_pages(""), None);
    }

    #[test]
    fn a_blocked_word_is_found() {
        let words: Vec<Banned> = ["badword", "worse"].iter().map(|w| automod::check_word(w).unwrap()).map(|(word, normalized)| Banned { word, normalized }).collect();
        assert_eq!(blocked_word_hit("this has a badword in it", &words), Some("badword".to_owned()));
        assert_eq!(blocked_word_hit("this is fine", &words), None);
        assert_eq!(blocked_word_hit("anything", &[]), None);
    }

    #[test]
    fn served_files_never_run() {
        let h = serve_headers(TEXT, "a \"b\"\u{e9}.txt", false, true);
        assert_eq!(h[header::CONTENT_TYPE], "text/plain; charset=utf-8");
        assert_eq!(h[header::X_CONTENT_TYPE_OPTIONS], "nosniff");
        assert_eq!(h[header::CONTENT_SECURITY_POLICY], SERVE_CSP);
        assert_eq!(h[header::CONTENT_DISPOSITION], "inline; filename=\"a _b__.txt\"; filename*=UTF-8''a%20%22b%22%C3%A9.txt");
        assert_eq!(h[header::CACHE_CONTROL], media::CHAT_MEDIA_CACHE);
        let h = serve_headers(PDF, "report.pdf", true, false);
        assert_eq!(h[header::CONTENT_TYPE], PDF);
        assert_eq!(h[header::CONTENT_SECURITY_POLICY], SERVE_CSP);
        assert_eq!(h[header::CONTENT_DISPOSITION], "attachment; filename=\"report.pdf\"; filename*=UTF-8''report.pdf");
        assert_eq!(h[header::CACHE_CONTROL], media::PRIVATE_CACHE);
        let h = serve_headers(PDF, "report.pdf", false, true);
        assert_eq!(h[header::CONTENT_SECURITY_POLICY], PDF_CSP);
        assert_eq!(h[header::CONTENT_DISPOSITION], "inline; filename=\"report.pdf\"; filename*=UTF-8''report.pdf");
    }

    #[test]
    fn only_purged_urls_cache_publicly() {
        let id = Uuid::from_u128(0xabcd_ef01_2345_6789_abcd_ef01_2345_6789);
        let path = format!("/api/board-files/{id}");
        let upper = format!("/api/board-files/{}", id.to_string().to_uppercase());
        assert!(cache_public(true, id, &path, None));
        assert!(cache_public(true, id, &path, Some("download=1")));
        assert!(cache_public(true, id, &path, Some("poster=1")));
        assert!(!cache_public(true, id, &path, Some("download=1&x=1")));
        assert!(!cache_public(true, id, &path, Some("foo")));
        assert!(!cache_public(true, id, &upper, None));
        assert!(!cache_public(false, id, &path, None));
    }
}
