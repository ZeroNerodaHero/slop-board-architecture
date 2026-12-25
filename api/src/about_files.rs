use axum::body::Bytes;
use axum::extract::rejection::{BytesRejection, FailedToBufferBody, QueryRejection};
use axum::extract::{DefaultBodyLimit, Path, Query, State};
use axum::http::{header, HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, put};
use axum::{Json, Router};
use rand::rngs::OsRng;
use rand::RngCore;
use serde::Deserialize;
use serde_json::json;
use sqlx::{PgConnection, PgPool};
use unicode_segmentation::UnicodeSegmentation;

use crate::about_blocks::locked;
use crate::arriving::Arriving;
use crate::auth::Me;
use crate::s3;
use crate::{valid_name, ApiError, ApiResult, AppState, Name};

const TEXT_MAX: usize = 10_000;
const LETTER_BYTES_MAX: usize = 200;
pub(crate) const BLOCKS_MAX: usize = 60;
pub(crate) const PAGE_HTML_MAX: usize = 300_000;
pub(crate) const TEXT_HTML_LEAST: usize = 10_000;
pub(crate) const FILES_MAX: usize = 60;
const FILES_STORED_MAX: i64 = 4 * FILES_MAX as i64;
const MAX_IMAGE: usize = 2 * 1024 * 1024;
const MAX_VIDEO: usize = 12 * 1024 * 1024;
const FILE_CACHE: &str = "public, max-age=31536000, immutable";

#[derive(Deserialize)]
struct FileQuery {
    #[serde(rename = "type")]
    kind: String,
}

pub(crate) fn about_key(row: uuid::Uuid, id: i64, ext: &str) -> String {
    format!("about/{row}/{id}.{ext}")
}

pub(crate) fn file_src(name: &str, id: i64) -> String {
    format!("/api/users/{name}/about-file/{id}")
}

pub(crate) fn routes() -> Router<AppState> {
    Router::new()
        .route(
            "/api/users/{name}/about-file",
            put(put_file).layer(DefaultBodyLimit::max(MAX_VIDEO)),
        )
        .route("/api/users/{name}/about-file/{id}", get(get_file))
}

struct FileRow {
    row: uuid::Uuid,
    mime: String,
}

async fn file_row(db: &PgPool, name: &str, id: i64) -> Result<Option<FileRow>, sqlx::Error> {
    let row: Option<(uuid::Uuid, String)> = sqlx::query_as(
        "SELECT u.id, a.mime FROM about_files a JOIN users u ON u.name = a.name WHERE a.name = $1 AND a.id = $2",
    )
    .bind(name)
    .bind(id)
    .fetch_optional(db)
    .await?;
    Ok(row.map(|(row, mime)| FileRow { row, mime }))
}

fn too_many() -> ApiError {
    ApiError::new(StatusCode::CONFLICT, format!("{FILES_MAX} files at most. remove one first"))
}

async fn room_for_one(conn: &mut PgConnection, name: &str) -> Result<(), ApiError> {
    let kept: Vec<i64> = crate::about_blocks::kept_by_blocks(&mut *conn, name).await?.into_iter().collect();
    let (counted, stored): (i64, i64) = sqlx::query_as(
        "SELECT count(*) FILTER (WHERE id = ANY($2) OR (last_used_at = created_at AND created_at > now() - interval '1 hour')), count(*)
         FROM about_files WHERE name = $1",
    )
    .bind(name)
    .bind(&kept)
    .fetch_one(&mut *conn)
    .await?;
    if counted >= FILES_MAX as i64 {
        return Err(too_many());
    }
    if stored >= FILES_STORED_MAX {
        return Err(ApiError::new(StatusCode::CONFLICT, "too many new files today. try again tomorrow"));
    }
    Ok(())
}

async fn add_row(conn: &mut PgConnection, name: &str, id: i64, kind: &str, mime: &str, bytes: usize) -> Result<bool, ApiError> {
    room_for_one(&mut *conn, name).await?;
    let added = sqlx::query("INSERT INTO about_files (name, id, kind, mime, bytes) VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING")
        .bind(name)
        .bind(id)
        .bind(kind)
        .bind(mime)
        .bind(bytes as i32)
        .execute(&mut *conn)
        .await?;
    Ok(added.rows_affected() == 1)
}

async fn put_file(
    State(s): State<AppState>,
    Name(name): Name,
    me: Me,
    q: Result<Query<FileQuery>, QueryRejection>,
    headers: HeaderMap,
    mut file: Arriving,
) -> ApiResult {
    let allowed = async {
        let q = q.map_err(|_| ApiError::new(StatusCode::BAD_REQUEST, "bad type. one of image, video"))?.0;
        let row = crate::auth::may_act_as(&name, &me)?.id;
        room_for_one(&mut *s.db.acquire().await?, &name).await?;
        Ok((q, row))
    };
    let (q, row) = file.once(allowed).await?;
    let (file, place) = file.counted(&row.to_string()).await?;
    let body = match file.all().await {
        Ok(body) => body,
        Err(BytesRejection::FailedToBufferBody(FailedToBufferBody::LengthLimitError(_))) => {
            return Err(ApiError::new(StatusCode::PAYLOAD_TOO_LARGE, "file too big"));
        }
        Err(_) => return Err(ApiError::new(StatusCode::BAD_REQUEST, "bad body")),
    };
    let kind = sniffed(&q.kind, &body)?;
    let (body, kind) = if kind.kind == "image" { (stored_image(body).await?, Sniffed { kind: "image", mime: crate::pictures::WEBP, ext: "webp" }) } else { (body, kind) };
    let ip = crate::ratelimit::forwarded_ip(&headers);
    let up = crate::moderate::Upload { kind: crate::moderate::UploadKind::AboutFile, who: Some(row), ip: ip.as_deref(), mime: kind.mime, key: None, sha: None };
    let looked = match kind.kind {
        "image" => crate::moderate::check(&s, up, &body).await?,
        "video" if crate::moderate::enabled() => {
            let frames = crate::chat_videos::sample_upload(body.clone(), kind.mime, &row.to_string()).await?;
            crate::moderate::check_frames(&s, up, &body, frames).await?
        }
        _ => crate::moderate::Passed::default(),
    };
    let body = place.keeps(body);
    for _ in 0..2 {
        let id = ((OsRng.next_u64() >> 11) as i64).max(1);
        let (who, mime, bytes) = (name.clone(), kind.mime, body.len());
        let added = locked(&s.db, &name, move |conn| Box::pin(async move { add_row(conn, &who, id, kind.kind, mime, bytes).await })).await?;
        if !added {
            continue;
        }
        if let Err(e) = s3::put_file(&s.s3, &about_key(row, id, kind.ext), &body, kind.mime).await {
            if let Err(drop) = sqlx::query("DELETE FROM about_files WHERE name = $1 AND id = $2")
                .bind(&name)
                .bind(id)
                .execute(&s.db)
                .await
            {
                log::warn!("postgres: {name}'s about file {id} did not reach the bucket, and the row stayed: {drop}");
            }
            log::error!("s3 about {name}: {e}");
            return Err(ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, "could not save the file"));
        }
        crate::moderate::set_key(&s.db, looked.row, &about_key(row, id, kind.ext)).await;
        log::info!("{name}: about {} {id}, {} bytes", kind.kind, body.len());
        return Ok(Json(json!({ "id": id, "type": kind.kind, "src": file_src(&name, id) })));
    }
    Err(ApiError::new(StatusCode::CONFLICT, "try again"))
}

async fn get_file(State(s): State<AppState>, Path((raw, id)): Path<(String, i64)>) -> Result<Response, ApiError> {
    let name = raw.trim().to_lowercase();
    if !valid_name(&name) {
        return Err(ApiError::bad_name());
    }
    if id <= 0 {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "bad file"));
    }
    let Some(file) = file_row(&s.db, &name, id).await? else {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "no such file"));
    };
    let ext = ext_of(&file.mime);
    match s3::get(&s.s3, &about_key(file.row, id, ext)).await {
        Ok(Some(bytes)) => {
            Ok((
                [
                    (header::CONTENT_TYPE, file.mime),
                    (header::CACHE_CONTROL, FILE_CACHE.to_owned()),
                    (header::X_CONTENT_TYPE_OPTIONS, "nosniff".to_owned()),
                ],
                bytes,
            )
                .into_response())
        }
        Ok(None) => Err(ApiError::new(StatusCode::NOT_FOUND, "no such file")),
        Err(e) => {
            log::error!("s3 about {name}: {e}");
            Err(ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, "could not load the file"))
        }
    }
}

pub(crate) async fn stored_image(body: Bytes) -> Result<Bytes, ApiError> {
    let stored = crate::encoding::run(body, |body| crate::pictures::to_webp(body, crate::pictures::Fit::Keep)).await?.map_err(|why| ApiError::new(StatusCode::BAD_REQUEST, why))?;
    if stored.bytes.len() > MAX_IMAGE {
        return Err(ApiError::new(StatusCode::PAYLOAD_TOO_LARGE, "picture too big. 2 mb at most"));
    }
    Ok(Bytes::from(stored.bytes))
}

#[derive(Debug)]
struct Sniffed {
    kind: &'static str,
    mime: &'static str,
    ext: &'static str,
}

fn sniffed(asked: &str, body: &[u8]) -> Result<Sniffed, ApiError> {
    let found = sniff_file(body);
    match asked {
        "image" => match found {
            Some(s) if s.kind == "image" => {
                if body.len() > MAX_IMAGE {
                    return Err(ApiError::new(StatusCode::PAYLOAD_TOO_LARGE, "picture too big. 2 mb at most"));
                }
                Ok(s)
            }
            _ => Err(ApiError::new(StatusCode::BAD_REQUEST, crate::pictures::unknown(body))),
        },
        "video" => match found {
            Some(s) if s.kind == "video" => {
                if body.len() > MAX_VIDEO {
                    return Err(ApiError::new(StatusCode::PAYLOAD_TOO_LARGE, "video too big. 12 mb at most"));
                }
                Ok(s)
            }
            _ => Err(ApiError::new(StatusCode::BAD_REQUEST, "not an mp4 or webm")),
        },
        _ => Err(ApiError::new(StatusCode::BAD_REQUEST, "bad type. one of image, video")),
    }
}

fn sniff_file(b: &[u8]) -> Option<Sniffed> {
    if b.starts_with(&[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A]) {
        return Some(Sniffed { kind: "image", mime: "image/png", ext: "png" });
    }
    if b.starts_with(&[0xFF, 0xD8, 0xFF]) {
        return Some(Sniffed { kind: "image", mime: "image/jpeg", ext: "jpg" });
    }
    if b.starts_with(b"GIF87a") || b.starts_with(b"GIF89a") {
        return Some(Sniffed { kind: "image", mime: "image/gif", ext: "gif" });
    }
    if b.len() >= 12 && b.starts_with(b"RIFF") && &b[8..12] == b"WEBP" {
        return Some(Sniffed { kind: "image", mime: "image/webp", ext: "webp" });
    }
    if b.len() >= 12 && &b[4..8] == b"ftyp" {
        let brand = &b[8..12];
        if brand == b"M4A " || brand == b"M4B " {
            return None;
        }
        return Some(Sniffed { kind: "video", mime: "video/mp4", ext: "mp4" });
    }
    if b.starts_with(&[0x1A, 0x45, 0xDF, 0xA3]) {
        return Some(Sniffed { kind: "video", mime: "video/webm", ext: "webm" });
    }
    None
}

pub(crate) fn ext_of(mime: &str) -> &'static str {
    match mime {
        "image/png" => "png",
        "image/jpeg" => "jpg",
        "image/gif" => "gif",
        "image/webp" => "webp",
        "video/mp4" => "mp4",
        "video/webm" => "webm",
        _ => "bin",
    }
}

pub(crate) struct Cleaned {
    pub(crate) html: String,
    pub(crate) cut: bool,
}

struct Run {
    out: String,
    stack: Vec<&'static str>,
    letters: usize,
    stopped: bool,
    last: (usize, Vec<&'static str>),
}

pub(crate) fn sanitize_within(raw: &str, bytes_max: usize) -> Cleaned {
    let run = cleaned(raw, TEXT_MAX, bytes_max);
    if !run.stopped || run.letters == cleaned(raw, usize::MAX, usize::MAX).letters {
        return Cleaned { html: closed(run.out, run.stack), cut: false };
    }
    let mut run = run;
    if run.last.0 == 0 {
        run = cleaned(&without_links(raw), TEXT_MAX, bytes_max);
    }
    let (end, stack) = run.last;
    let mut html = run.out;
    html.truncate(end);
    html.push('…');
    Cleaned { html: closed(html, stack), cut: true }
}

fn without_links(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    let mut rest = raw;
    while let Some(at) = rest.find('<') {
        out.push_str(&rest[..at]);
        rest = &rest[at..];
        let end = rest.find('>').map_or(rest.len(), |end| end + 1);
        if !rest.starts_with("<a ") && !rest.starts_with("</a>") {
            out.push_str(&rest[..end]);
        }
        rest = &rest[end..];
    }
    out + rest
}

fn closed(mut out: String, mut stack: Vec<&'static str>) -> String {
    while let Some(tag) = stack.pop() {
        if tag.is_empty() {
            continue;
        }
        out.push_str("</");
        out.push_str(tag);
        out.push('>');
    }
    out
}

fn cleaned(raw: &str, letters_max: usize, bytes_max: usize) -> Run {
    let mut out = String::new();
    let mut budget = letters_max;
    let mut i = 0;
    let mut stack: Vec<&'static str> = Vec::new();
    let mut spans = 0;
    let mut letters = 0;
    let mut stopped = false;
    let mut last = (0, Vec::new());
    let mut linked = false;
    while i < raw.len() && !stopped {
        if budget == 0 || out.len() >= bytes_max {
            stopped = true;
            break;
        }
        let rest = &raw[i..];
        let mut text = "";
        match rest.find('<') {
            None => text = rest,
            Some(0) => {
                let n = eat_tag(rest, &mut out, &mut stack, &mut spans);
                if n == 0 {
                    text = "<";
                } else {
                    i += n;
                }
            }
            Some(rel) => text = &rest[..rel],
        }
        let in_link = stack.contains(&"a");
        if !text.is_empty() {
            i += text.len();
            let put = push_text(&mut out, text, &mut budget, bytes_max);
            letters += put.letters;
            stopped = put.stopped;
            if let Some(end) = put.last {
                linked = in_link;
                if !in_link {
                    last = (end, stack.clone());
                }
            }
        } else if linked && !in_link {
            linked = false;
            last = (out.len(), stack.clone());
        }
    }
    Run { out, stack, letters, stopped, last }
}

fn eat_tag(s: &str, out: &mut String, stack: &mut Vec<&'static str>, spans: &mut usize) -> usize {
    if !s.starts_with('<') {
        return 0;
    }
    if s.starts_with("<!--") {
        return s.find("-->").map(|n| n + 3).unwrap_or(s.len());
    }
    let close = s.as_bytes().get(1) == Some(&b'/');
    let name_at = if close { 2 } else { 1 };
    let bytes = s.as_bytes();
    if name_at >= bytes.len() || !bytes[name_at].is_ascii_alphabetic() {
        return 0;
    }
    let mut j = name_at + 1;
    while j < bytes.len() && bytes[j].is_ascii_alphanumeric() {
        j += 1;
    }
    let name = s[name_at..j].to_ascii_lowercase();
    let mut k = j;
    let mut quote: Option<u8> = None;
    let end = loop {
        if k >= bytes.len() {
            return s.len();
        }
        let c = bytes[k];
        if let Some(q) = quote {
            if c == q {
                quote = None;
            }
        } else if c == b'"' || c == b'\'' {
            quote = Some(c);
        } else if c == b'>' {
            break k;
        }
        k += 1;
    };
    let consumed = end + 1;
    let attrs = &s[j..end];
    if dropped(&name) {
        if close {
            return consumed;
        }
        return consumed + skip_body(&name, &s[consumed..]);
    }
    let Some(tag) = canon(&name) else {
        return consumed;
    };
    if close {
        if let Some(at) = stack.iter().rposition(|open| *open == tag || (tag == "span" && open.is_empty())) {
            while stack.len() > at {
                let open = stack.pop().unwrap();
                if open.is_empty() {
                    continue;
                }
                out.push_str("</");
                out.push_str(open);
                out.push('>');
            }
        }
        return consumed;
    }
    if tag == "br" || attrs.trim_end().ends_with('/') {
        if tag == "br" {
            out.push_str("<br>");
        }
        return consumed;
    }
    if tag == "span" {
        match size_of(attrs).filter(|_| *spans < SPAN_MAX) {
            Some(size) => {
                *spans += 1;
                out.push_str("<span data-size=\"");
                out.push_str(size);
                out.push_str("\">");
                stack.push(tag);
            }
            None => stack.push(""),
        }
        return consumed;
    }
    if tag == "a" {
        let Some(href) = href_of(attrs).and_then(|h| http_url(&unescaped(&h))) else {
            return consumed;
        };
        out.push_str("<a href=\"");
        push_attr(out, &href);
        out.push_str("\">");
        stack.push(tag);
        return consumed;
    }
    out.push('<');
    out.push_str(tag);
    out.push('>');
    stack.push(tag);
    consumed
}

fn skip_body(name: &str, s: &str) -> usize {
    let mut depth = 1usize;
    let mut i = 0;
    while i < s.len() && depth > 0 {
        let Some(rel) = s[i..].find('<') else { return s.len() };
        i += rel;
        let tag = &s[i..];
        let close = tag.as_bytes().get(1) == Some(&b'/');
        let at = if close { 2 } else { 1 };
        if tag.len() > at && tag.as_bytes()[at].is_ascii_alphabetic() {
            let mut j = at + 1;
            let bytes = tag.as_bytes();
            while j < bytes.len() && bytes[j].is_ascii_alphanumeric() {
                j += 1;
            }
            if tag[at..j].eq_ignore_ascii_case(name) {
                depth = if close { depth.saturating_sub(1) } else { depth + 1 };
            }
        }
        let Some(gt) = s[i..].find('>') else { return s.len() };
        i += gt + 1;
    }
    i
}

fn dropped(name: &str) -> bool {
    matches!(
        name,
        "script" | "style" | "iframe" | "object" | "embed" | "svg" | "math" | "noscript" | "template" | "textarea" | "title" | "head" | "link" | "meta" | "base" | "form"
    )
}

fn canon(name: &str) -> Option<&'static str> {
    Some(match name {
        "p" | "div" => "p",
        "br" => "br",
        "b" => "b",
        "strong" => "strong",
        "i" => "i",
        "em" => "em",
        "u" => "u",
        "s" => "s",
        "a" => "a",
        "ul" => "ul",
        "ol" => "ol",
        "li" => "li",
        "h2" => "h2",
        "h3" => "h3",
        "blockquote" => "blockquote",
        "span" => "span",
        _ => return None,
    })
}

pub(crate) const SIZES: [&str; 5] = ["xs", "sm", "lg", "xl", "2xl"];
pub(crate) const SPAN_MAX: usize = 200;

fn size_of(attrs: &str) -> Option<&'static str> {
    let raw = attr_of(attrs, "data-size")?;
    SIZES.iter().copied().find(|size| raw == *size)
}

fn href_of(attrs: &str) -> Option<String> {
    attr_of(attrs, "href")
}

fn attr_of(attrs: &str, key: &str) -> Option<String> {
    let lower = attrs.to_ascii_lowercase();
    let mut i = 0;
    while let Some(rel) = lower[i..].find(key) {
        let start = i + rel;
        let before_ok = start == 0 || !lower.as_bytes()[start - 1].is_ascii_alphanumeric();
        let after = start + key.len();
        if !before_ok || after > attrs.len() {
            i = after;
            continue;
        }
        let rest = attrs[after..].trim_start();
        if !rest.starts_with('=') {
            i = after;
            continue;
        }
        let rest = rest[1..].trim_start();
        let value = if let Some(q) = rest.chars().next().filter(|c| *c == '"' || *c == '\'') {
            let end = rest[1..].find(q)?;
            rest[1..1 + end].to_owned()
        } else {
            let end = rest.find(|c: char| c.is_whitespace() || c == '>').unwrap_or(rest.len());
            rest[..end].to_owned()
        };
        return Some(value);
    }
    None
}

fn unescaped(value: &str) -> String {
    value.replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", "\"").replace("&amp;", "&")
}

pub(crate) fn http_url(raw: &str) -> Option<String> {
    let raw = raw.trim();
    if raw.is_empty() || raw.chars().count() > 500 {
        return None;
    }
    let url = url::Url::parse(raw).ok()?;
    if !matches!(url.scheme(), "http" | "https") || url.host_str().is_none() {
        return None;
    }
    if !url.username().is_empty() || url.password().is_some() {
        return None;
    }
    let kept = String::from(url);
    (kept.chars().count() <= 500).then_some(kept)
}

fn push_attr(out: &mut String, value: &str) {
    for c in value.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '"' => out.push_str("&quot;"),
            '<' => out.push_str("&lt;"),
            _ => out.push(c),
        }
    }
}

struct Put {
    letters: usize,
    stopped: bool,
    last: Option<usize>,
}

fn push_text(out: &mut String, text: &str, budget: &mut usize, bytes_max: usize) -> Put {
    let text = decode_entities(text);
    let start = out.len();
    let mut put = Put { letters: 0, stopped: false, last: None };
    for (at, ch) in text.char_indices() {
        if *budget == 0 || out.len() >= bytes_max {
            put.stopped = true;
            out.truncate(start);
            put.last = None;
            for ch in text[..whole_letters(&text, at)].chars() {
                push_letter(out, ch, &mut put.last);
            }
            break;
        }
        if push_letter(out, ch, &mut put.last) {
            *budget -= 1;
            put.letters += usize::from(!ch.is_whitespace());
        }
    }
    put
}

fn push_letter(out: &mut String, ch: char, last: &mut Option<usize>) -> bool {
    match ch {
        '<' => out.push_str("&lt;"),
        '>' => out.push_str("&gt;"),
        '&' => out.push_str("&amp;"),
        '\n' | '\t' => out.push(ch),
        c if c.is_control() => return false,
        c => out.push(c),
    }
    if !ch.is_whitespace() {
        *last = Some(out.len());
    }
    true
}

fn whole_letters(text: &str, at: usize) -> usize {
    let end = text.grapheme_indices(true).map(|(end, _)| end).take_while(|end| *end <= at).last().unwrap_or(0);
    if at - end > LETTER_BYTES_MAX {
        at
    } else {
        end
    }
}

fn decode_entities(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut rest = s;
    while let Some(amp) = rest.find('&') {
        out.push_str(&rest[..amp]);
        rest = &rest[amp..];
        let Some(end) = rest.find(';') else {
            out.push('&');
            rest = &rest[1..];
            continue;
        };
        if end == 0 || end > 12 {
            out.push('&');
            rest = &rest[1..];
            continue;
        }
        let body = &rest[1..end];
        if let Some(ch) = entity(body) {
            out.push(ch);
            rest = &rest[end + 1..];
        } else {
            out.push('&');
            rest = &rest[1..];
        }
    }
    out.push_str(rest);
    out
}

fn entity(body: &str) -> Option<char> {
    let ch = match body {
        "amp" => '&',
        "lt" => '<',
        "gt" => '>',
        "quot" => '"',
        "apos" => '\'',
        "nbsp" => '\u{00a0}',
        _ if body.starts_with('#') => {
            let n = if let Some(hex) = body.strip_prefix("#x").or_else(|| body.strip_prefix("#X")) {
                u32::from_str_radix(hex, 16).ok()?
            } else {
                body[1..].parse().ok()?
            };
            char::from_u32(n)?
        }
        _ => return None,
    };
    Some(ch)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sanitize_html(raw: &str) -> String {
        sanitize_within(raw, PAGE_HTML_MAX).html
    }

    #[test]
    fn a_cut_text_ends_in_dots_after_its_last_whole_letter() {
        let cut = |raw: &str, max: usize| {
            let got = sanitize_within(raw, max);
            assert!(got.cut, "{raw} {max}");
            got.html
        };
        assert_eq!(cut("<p>one two</p>", 6), "<p>one…</p>");
        assert_eq!(cut("<p>one two</p>", 7), "<p>one…</p>");
        assert_eq!(cut("<p>one two</p>", 8), "<p>one t…</p>");
        assert_eq!(cut("<p>one<br>two</p>", 9), "<p>one…</p>");
        assert_eq!(cut("<p>one</p><p>two</p>", 11), "<p>one…</p>");
        assert_eq!(cut("<ul><li>a</li><li><strong>bcd</strong></li></ul>", 28), "<ul><li>a</li><li><strong>bc…</strong></li></ul>");
        assert_eq!(cut("<p>a &amp; b</p>", 6), "<p>a &amp;…</p>");
        assert_eq!(cut("<p>x👨‍👩‍👧y</p>", 15), "<p>x…</p>");
        assert_eq!(cut("<p>xe\u{301}y</p>", 5), "<p>x…</p>");
        assert_eq!(cut("<p>कहिए</p>", 7), "<p>क…</p>");
        let link = "<a href=\"https://x.example/a\">word</a>";
        let kept = format!("<p>see {link} more words</p>");
        for max in 8..kept.find("</a>").unwrap() {
            assert_eq!(cut(&kept, max), "<p>see…</p>", "{max}");
        }
        assert_eq!(cut(&kept, kept.find("</a>").unwrap() + 4), format!("<p>see {link}…</p>"));
        assert_eq!(cut(&format!("<p>{link}</p>"), 34), "<p>word…</p>");
        assert_eq!(cut(&format!("<p><em>{link}</em></p>"), 9), "<p><em>wo…</em></p>");
    }

    #[test]
    fn a_text_that_ends_at_the_limit_has_no_dots() {
        for raw in ["<p>one</p>", "<p>one</p><p>two</p>", "<ul><li><em>ab</em></li></ul>", "<p>字</p>", "<p>👨‍👩‍👧</p>"] {
            let whole = sanitize_within(raw, PAGE_HTML_MAX);
            assert_eq!((whole.html.as_str(), whole.cut), (raw, false));
        }
        let at = sanitize_within("<p>one</p>", 6);
        assert_eq!((at.html.as_str(), at.cut), ("<p>one</p>", false));
        for letter in ["a", "字", "я", "🐺"] {
            for (n, cut) in [(TEXT_MAX - 1, false), (TEXT_MAX, false), (TEXT_MAX + 1, true)] {
                let got = sanitize_within(&format!("<p>{}</p>", letter.repeat(n)), PAGE_HTML_MAX);
                assert_eq!(got.cut, cut, "{letter} {n}");
                assert_eq!(got.html, format!("<p>{}{}</p>", letter.repeat(n.min(TEXT_MAX)), if cut { "…" } else { "" }));
            }
        }
    }

    #[test]
    fn a_letter_without_end_is_still_cut() {
        let got = sanitize_within(&format!("<p>a{}</p>", "\u{301}".repeat(9_000)), 5_000);
        assert!(got.cut && got.html.len() > 4_900 && got.html.len() < 5_010, "{}", got.html.len());
    }

    #[test]
    fn text_keeps_a_paragraph_and_drops_a_script() {
        assert_eq!(sanitize_html("<p>hi</p>"), "<p>hi</p>");
        assert_eq!(sanitize_html("<script>alert(1)</script><p>ok</p>"), "<p>ok</p>");
        assert_eq!(sanitize_html("<p onclick=\"alert(1)\">hi</p>"), "<p>hi</p>");
        assert_eq!(sanitize_html("<div>one</div><div>two</div>"), "<p>one</p><p>two</p>");
        assert_eq!(sanitize_html("a < b & c"), "a &lt; b &amp; c");
        assert_eq!(sanitize_html("<p>a &amp; b</p>"), "<p>a &amp; b</p>");
    }

    #[test]
    fn an_about_card_comes_back_as_it_was_sent() {
        let cards = [
            "<h3>my &lt;rules&gt; &amp; \"stuff\"</h3><p>1. be nice\n2. no spoilers\t&lt;3 &amp; &amp;amp; &gt;\n\n🐺 café\u{a0}ok</p><blockquote>https://example.com/a?b=1&amp;c=2#x</blockquote>",
            "<h3>about me</h3><p></p>",
            "<p></p>",
        ];
        for html in cards {
            assert_eq!(sanitize_html(html), html);
        }
        let wolves = format!("<p>{}</p>", "&amp;🐺".repeat(1110));
        assert_eq!(wolves.len(), TEXT_MAX - 3);
        assert_eq!(sanitize_html(&wolves), wolves);
        let edge = format!("<p>{}</p>", "a".repeat(TEXT_MAX - 8));
        assert_eq!(edge.len(), TEXT_MAX - 1);
        assert_eq!(sanitize_html(&edge), edge);
    }

    #[test]
    fn a_link_is_http_or_it_is_not_a_link() {
        assert_eq!(
            sanitize_html("<a href=\"https://example.com/a\">x</a>"),
            "<a href=\"https://example.com/a\">x</a>"
        );
        assert_eq!(sanitize_html("<a href=\"javascript:alert(1)\">x</a>"), "x");
        assert_eq!(sanitize_html("<a href=\"https://user:pw@evil.example/\">x</a>"), "x");
    }

    #[test]
    fn a_link_keeps_its_address() {
        let https = |rest: &str| format!("<a href=\"https://x.example/{rest}\">x</a>");
        for kept in ["?a=1&amp;b=2&amp;c=3", "?a=1&amp;amp;b=2", "?a=1&amp;lt;b", "?a=1&amp;quot;b", "?a=1&amp;#106;b", "?a=1&amp;copy=2"] {
            assert_eq!(sanitize_html(&https(kept)), https(kept));
        }
        assert_eq!(sanitize_html(&https("?a=&quot;&lt;b&gt;")), https("?a=%22%3Cb%3E"));
        let start = "https://x.example/?".len();
        let full = format!("?{}", "&amp;".repeat(500 - start));
        assert_eq!(sanitize_html(&https(&full)), https(&full));
        assert_eq!(sanitize_html(&https(&format!("{full}&amp;"))), "x");
    }

    #[test]
    fn a_hostile_address_is_refused_after_decoding() {
        let schemes = ["javascript:", "JavaScript:", "data:text/html,", "vbscript:", "blob:https://x.example/", "file:///", "//x.example/", "/", "?", "\\\\x.example/", ""];
        let written = |scheme: &str| {
            [
                scheme.to_owned(),
                scheme.replace(':', "&#58;"),
                scheme.replace(':', "&colon;"),
                scheme.replace(':', "&amp;colon;"),
                scheme.replacen('a', "&#97;", 1),
                scheme.replacen('a', "&#x61;", 1),
                scheme.replacen('a', "&amp;#97;", 1),
                scheme.replacen('a', "&amp;amp;#97;", 1),
                scheme.replacen('a', "a\t", 1),
                scheme.replacen('a', "a\n", 1),
                scheme.replacen('a', "a&#9;", 1),
                scheme.replacen('a', "a&Tab;", 1),
                scheme.replacen('a', "a\u{200b}", 1),
                scheme.replacen(':', "&amp;:", 1),
                scheme.replacen(':', "&quot;:", 1),
                scheme.replacen(':', "&lt;:", 1),
                format!("&quot;{scheme}"),
                format!("&amp;{scheme}"),
                format!("\u{1}{scheme}"),
            ]
        };
        for scheme in schemes {
            for scheme in written(scheme) {
                let html = format!("<a href=\"{scheme}alert(1)&amp;b=2\">x</a>");
                assert_eq!(sanitize_html(&html), "x", "{html}");
            }
        }
        for address in [
            "https://ann@x.example/?a&amp;b",
            "https://ann:pw@x.example/?a&amp;b",
            "https://x.example&amp;@y.example/",
            "https://x.example&amp;amp;@y.example/",
            "https://x.example&lt;.y.example/",
            "https://x y.example/?a&amp;b",
            "h&#116;tps://x.example/",
            "h&amp;#116;tps://x.example/",
            "h&#9;ttps://x.example/",
            "https&#58;//x.example/",
            "https&amp;://x.example/",
        ] {
            assert_eq!(sanitize_html(&format!("<a href=\"{address}\">x</a>")), "x", "{address}");
        }
        assert_eq!(sanitize_html("<a href=\"https://x&quot;y.example/\">x</a>"), "<a href=\"https://x&quot;y.example/\">x</a>");
        assert_eq!(
            sanitize_html("<a href=\"https://x.example/?a&quot; onclick=&quot;alert(1)&amp;b c\">x</a>"),
            "<a href=\"https://x.example/?a%22%20onclick=%22alert(1)&amp;b%20c\">x</a>"
        );
    }

    #[test]
    fn text_stops_at_ten_thousand_characters() {
        let long = "a".repeat(10_050);
        let kept = sanitize_html(&long);
        assert_eq!(kept, "a".repeat(TEXT_MAX) + "…");
    }

    #[test]
    fn a_file_is_what_its_first_bytes_say() {
        assert_eq!(sniff_file(&[0xFF, 0xD8, 0xFF, 0xE0]).map(|s| s.kind), Some("image"));
        assert_eq!(sniff_file(b"\x00\x00\x00\x18ftypisom").map(|s| s.mime), Some("video/mp4"));
        assert!(sniff_file(b"\x00\x00\x00\x18ftypM4A ").is_none());
        assert_eq!(sniff_file(&[0x1A, 0x45, 0xDF, 0xA3]).map(|s| s.mime), Some("video/webm"));
        assert!(sniff_file(b"ID3\x03").is_none());
        assert!(sniff_file(b"<svg></svg>").is_none());
        assert_eq!(sniffed("image", b"<svg></svg>").unwrap_err().message(), "not a png, jpeg, gif or webp");
        assert_eq!(sniffed("video", &[0xFF, 0xD8, 0xFF]).unwrap_err().message(), "not an mp4 or webm");
    }

    #[test]
    fn about_sizes_keep_only_the_whitelisted_data_size() {
        assert_eq!(sanitize_html("<p><span data-size=\"lg\">big</span></p>"), "<p><span data-size=\"lg\">big</span></p>");
        assert_eq!(sanitize_html("<span data-size='2xl' style=\"color:red\" onclick=\"x()\">a</span>"), "<span data-size=\"2xl\">a</span>");
        assert_eq!(sanitize_html("<span data-size=\"huge\">a</span>b"), "ab");
        assert_eq!(sanitize_html("<span data-size=\"LG\">a</span>"), "a");
        assert_eq!(sanitize_html("<span style=\"font-size:90px\" onclick=\"x()\">a</span>"), "a");
        assert_eq!(sanitize_html("<span data-size=\"lg\">a<span>b</span>c</span>d"), "<span data-size=\"lg\">abc</span>d");
        assert_eq!(sanitize_html("<b><span data-size=\"sm\">x</b>y"), "<b><span data-size=\"sm\">x</span></b>y");
        assert_eq!(sanitize_html("<span data-size=\"xl\">open"), "<span data-size=\"xl\">open</span>");
    }

    #[test]
    fn about_sizes_stop_at_the_span_cap() {
        let html = "<span data-size=\"lg\">w</span>".repeat(SPAN_MAX + 5);
        let kept = sanitize_html(&html);
        assert_eq!(kept.matches("<span").count(), SPAN_MAX);
        assert_eq!(kept.matches("</span>").count(), SPAN_MAX);
        assert_eq!(kept.matches('w').count(), SPAN_MAX + 5);
        assert!(kept.ends_with("</span>wwwww"));
    }

    #[tokio::test]
    #[ignore]
    async fn a_full_about_page_refuses_before_converting_the_file() {
        use crate::auth::tests::{row, test_db};

        let pool = test_db().await;
        let mut conn = pool.acquire().await.unwrap();
        let name = format!("abfull{}", std::process::id());
        row(&pool, &name, Some("h")).await;
        assert!(room_for_one(&mut conn, &name).await.is_ok());
        for id in 1..=FILES_MAX as i64 {
            assert!(add_row(&mut conn, &name, id, "image", "image/webp", 1).await.unwrap());
        }
        let full = room_for_one(&mut conn, &name).await.unwrap_err();
        assert_eq!(full.0, StatusCode::CONFLICT);
        assert_eq!(full.1, format!("{FILES_MAX} files at most. remove one first"));
        assert_eq!(add_row(&mut conn, &name, 99, "image", "image/webp", 1).await.unwrap_err().1, full.1);
        sqlx::query("DELETE FROM about_files WHERE name = $1").bind(&name).execute(&pool).await.unwrap();
        sqlx::query("DELETE FROM users WHERE name = $1").bind(&name).execute(&pool).await.unwrap();
    }

    #[tokio::test]
    #[ignore]
    async fn files_no_page_uses_leave_the_sixty_free() {
        use crate::auth::tests::{row, test_db};

        let pool = test_db().await;
        let mut conn = pool.acquire().await.unwrap();
        let name = format!("abspare{}", std::process::id());
        row(&pool, &name, Some("h")).await;
        let blocks: Vec<_> = (1..FILES_MAX as i64).map(|id| json!({ "id": format!("b{id}"), "kind": "image", "file": id })).collect();
        sqlx::query("UPDATE users SET about_published = $2 WHERE name = $1").bind(&name).bind(json!({ "cols": 16, "blocks": blocks })).execute(&pool).await.unwrap();
        let fill = "INSERT INTO about_files (name, id, kind, mime, bytes, created_at, last_used_at) SELECT $1, n, 'image', 'image/webp', 1, now() - interval '2 minutes', now() FROM generate_series($2::bigint, $3::bigint) n";
        sqlx::query(fill).bind(&name).bind(1i64).bind(FILES_STORED_MAX - 2).execute(&pool).await.unwrap();
        assert!(add_row(&mut conn, &name, 1000, "image", "image/webp", 1).await.unwrap(), "59 in use and the rest unused leaves room for one");
        assert_eq!(add_row(&mut conn, &name, 1001, "image", "image/webp", 1).await.unwrap_err().1, too_many().1, "a new upload counts before its page is saved");
        sqlx::query("UPDATE users SET about_published = NULL WHERE name = $1").bind(&name).execute(&pool).await.unwrap();
        assert!(add_row(&mut conn, &name, 1001, "image", "image/webp", 1).await.unwrap());
        assert_eq!(room_for_one(&mut conn, &name).await.unwrap_err().1, "too many new files today. try again tomorrow");
        sqlx::query("DELETE FROM about_files WHERE name = $1").bind(&name).execute(&pool).await.unwrap();
        sqlx::query("DELETE FROM users WHERE name = $1").bind(&name).execute(&pool).await.unwrap();
    }
}
