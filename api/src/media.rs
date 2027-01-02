use axum::http::{header, HeaderMap, HeaderValue, StatusCode};
use axum::response::Response;
use sha2::{Digest, Sha256};
use sqlx::PgPool;
use uuid::Uuid;

use crate::ApiError;

pub(crate) const PUBLIC_CACHE: &str = "public, max-age=86400";
pub(crate) const PRIVATE_CACHE: &str = "private, no-store";
pub(crate) const VERSIONED_CACHE: &str = "public, max-age=31536000, immutable";
pub(crate) const CHAT_MEDIA_CACHE: &str = "public, max-age=3600, s-maxage=3600";

pub(crate) fn is_versioned(query: Option<&str>) -> bool {
    query.is_some_and(|q| q.split('&').any(|pair| pair.strip_prefix("v=").is_some_and(|v| !v.is_empty())))
}

pub(crate) fn versioned_cache(res: Result<Response, ApiError>, query: Option<&str>) -> Result<Response, ApiError> {
    let mut res = res?;
    if is_versioned(query) {
        res.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static(VERSIONED_CACHE));
    }
    Ok(res)
}

pub(crate) fn etag_of(stable: &str) -> HeaderValue {
    HeaderValue::from_str(&format!("\"{}\"", &sha256_hex(stable.as_bytes())[..32])).unwrap_or(HeaderValue::from_static("\"0\""))
}

pub(crate) fn already_has(asked: &HeaderMap, etag: &HeaderValue) -> bool {
    let Ok(want) = etag.to_str() else { return false };
    let want = want.trim_start_matches("W/");
    asked.get_all(header::IF_NONE_MATCH).iter().filter_map(|v| v.to_str().ok()).flat_map(|line| line.split(',')).map(str::trim).any(|tag| tag == "*" || tag.trim_start_matches("W/") == want)
}

pub(crate) fn not_modified(etag: HeaderValue, cache: HeaderValue) -> Response {
    let mut res = Response::new(axum::body::Body::empty());
    *res.status_mut() = StatusCode::NOT_MODIFIED;
    res.headers_mut().insert(header::ETAG, etag);
    res.headers_mut().insert(header::CACHE_CONTROL, cache);
    res
}

pub(crate) const PROVIDERS_CACHE: &str = "public, max-age=300";
pub(crate) const TURNSTILE_CONFIG_CACHE: &str = "public, max-age=0, s-maxage=30";
pub(crate) const EMOTE_LOOKUP_CACHE: &str = "public, max-age=60";

pub(crate) fn public_cache(value: &'static str) -> impl FnMut(Response) -> std::future::Ready<Response> + Clone + Send + 'static {
    move |mut res: Response| {
        if res.status().is_success() {
            res.headers_mut().entry(header::CACHE_CONTROL).or_insert(HeaderValue::from_static(value));
        }
        std::future::ready(res)
    }
}

pub(crate) const ANON_EDGE_CACHE: &str = "public, max-age=0, s-maxage=60";

pub(crate) fn signed_in(headers: &HeaderMap) -> bool {
    headers.contains_key(header::AUTHORIZATION)
        || headers.get_all(header::COOKIE).iter().filter_map(|v| v.to_str().ok()).flat_map(|line| line.split(';')).any(|kv| kv.trim().starts_with("login="))
}

pub(crate) async fn anon_public(req: axum::extract::Request, next: axum::middleware::Next) -> Response {
    let anon = matches!(*req.method(), axum::http::Method::GET | axum::http::Method::HEAD) && !signed_in(req.headers());
    let mut res = next.run(req).await;
    if anon && res.status() == StatusCode::OK && !res.headers().contains_key(header::SET_COOKIE) && !res.headers().contains_key(header::CACHE_CONTROL) {
        res.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static(ANON_EDGE_CACHE));
        res.headers_mut().append(header::VARY, HeaderValue::from_static("Cookie"));
    }
    res
}

pub(crate) async fn no_store_by_default(mut res: Response) -> Response {
    res.headers_mut().entry(header::CACHE_CONTROL).or_insert(HeaderValue::from_static(PRIVATE_CACHE));
    res
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) enum Kind {
    Image,
    Video,
    Audio,
    File,
}

impl Kind {
    pub(crate) fn table(self) -> &'static str {
        match self {
            Kind::Image => "chat_images",
            Kind::Video => "chat_videos",
            Kind::Audio => "chat_audio",
            Kind::File => "board_post_files",
        }
    }

    pub(crate) fn of_word(word: &str) -> Option<Kind> {
        [Kind::Image, Kind::Video, Kind::Audio, Kind::File].into_iter().find(|kind| kind.word() == word)
    }

    pub(crate) fn word(self) -> &'static str {
        match self {
            Kind::Image => "image",
            Kind::Video => "video",
            Kind::Audio => "audio",
            Kind::File => "file",
        }
    }

    fn route(self) -> &'static str {
        match self {
            Kind::Image => "chat-images",
            Kind::Video => "chat-videos",
            Kind::Audio => "chat-audio",
            Kind::File => "board-files",
        }
    }
}

pub(crate) fn purge_paths(kind: Kind, id: Uuid) -> Vec<String> {
    let base = format!("/api/{}/{id}", kind.route());
    match kind {
        Kind::File => vec![base.clone(), format!("{base}?download=1"), format!("{base}?poster=1")],
        Kind::Image => [base.clone(), format!("{base}?show=1")].into_iter().chain(crate::chat_images::THUMB_SIDES.map(|side| format!("{base}?thumb={side}"))).collect(),
        _ => vec![base.clone(), format!("{base}?show=1")],
    }
}

pub(crate) fn is_canonical_path(kind: Kind, id: Uuid, path: &str) -> bool {
    path == format!("/api/{}/{}", kind.route(), id.hyphenated())
}

pub(crate) fn purge(kind: Kind, id: Uuid) {
    crate::cf_purge::purge(purge_paths(kind, id));
}

#[derive(Clone, Debug, PartialEq)]
pub(crate) enum Place {
    Group { key: String, group: String },
    Dm { a: Uuid, b: Uuid },
}

impl Place {
    pub(crate) fn group(key: &str, group: &str) -> Place {
        Place::Group { key: key.to_owned(), group: group.to_owned() }
    }

    pub(crate) fn dm(x: Uuid, y: Uuid) -> Place {
        Place::Dm { a: x.min(y), b: x.max(y) }
    }

    fn columns(&self) -> (&'static str, Option<&str>, Option<&str>, Option<Uuid>, Option<Uuid>) {
        match self {
            Place::Group { key, group } => ("group", Some(key), Some(group), None, None),
            Place::Dm { a, b } => ("dm", None, None, Some(*a), Some(*b)),
        }
    }
}

#[derive(Debug, PartialEq)]
pub(crate) enum Refusal {
    Missing,
    NotYours,
}

pub(crate) async fn check(db: &PgPool, kind: Kind, id: &str, who: Option<Uuid>) -> Result<Result<(), Refusal>, sqlx::Error> {
    let Ok(id) = Uuid::parse_str(id) else { return Ok(Err(Refusal::Missing)) };
    let sql = format!("SELECT created_by FROM {} WHERE id = $1", kind.table());
    let row: Option<(Option<Uuid>,)> = sqlx::query_as(&sql).bind(id).fetch_optional(db).await?;
    Ok(match row {
        None => Err(Refusal::Missing),
        Some((by,)) if by.is_some() && by == who => Ok(()),
        Some(_) => Err(Refusal::NotYours),
    })
}

pub(crate) async fn mark_posted(db: &PgPool, kind: Kind, ids: &[&str], place: &Place) -> Result<(), sqlx::Error> {
    let ids: Vec<Uuid> = ids.iter().filter_map(|id| Uuid::parse_str(id).ok()).collect();
    if ids.is_empty() {
        return Ok(());
    }
    let (posted, room, group, a, b) = place.columns();
    let sql = format!(
        "UPDATE {} SET posted_kind = $2, posted_channel = $3, posted_group = $4, posted_dm_a = $5, posted_dm_b = $6, posted_at = now()
         WHERE id = ANY($1) AND posted_kind IS NULL",
        kind.table()
    );
    sqlx::query(&sql).bind(&ids).bind(posted).bind(room).bind(group).bind(a).bind(b).execute(db).await?;
    Ok(())
}

#[derive(Debug, PartialEq)]
pub(crate) enum Access {
    Public,
    Private,
    LogIn,
    Banned,
    Adult,
    Refused,
}

#[derive(sqlx::FromRow)]
struct AccessRow {
    posted_kind: Option<String>,
    created_by: Option<Uuid>,
    belongs: Option<bool>,
    readable: Option<bool>,
    banned: Option<bool>,
    adult: Option<bool>,
}

const KEY: &str = crate::set_aside::key_sql!("c");
const FIRST_KEY: &str = "x.posted_channel";
const KEY_SET_ASIDE: &str = "regexp_replace(x.posted_channel, '~[0-9a-f-]{36}$', '')";
const NEAR: &str = "BETWEEN x.posted_at - interval '1 minute' AND x.posted_at + interval '5 minutes'";
const LINE_NAMES: &str = "strpos(concat_ws(',', l.image, l.video, l.audio), x.id::text) > 0";
const PIN_NAMES: &str = "strpos(concat_ws(',', p.line->>'image', p.line->>'images', p.line->'video'->>'id', p.line->'video'->>'poster', p.line->'audio'->>'id'), x.id::text) > 0";
const CARD_NAMES: &str = "NOT e.hidden AND e.embed->'image'->>'id' = x.id::text";
const THIS_ONE: &str = "x.id = $1 AND (x.posted_at IS NOT NULL OR x.posted_kind IS NULL)";
const ON_PUBLISHED_NEWS: &str = "EXISTS (SELECT 1 FROM site_news_images p JOIN site_news n ON n.id = p.news_id WHERE p.image_id = x.id AND n.published_at IS NOT NULL)";

fn channel_with(key: &str) -> String {
    format!("FROM channels c WHERE c.server = x.posted_group AND {KEY} = {key} AND c.created_at <= x.posted_at")
}

fn deleted_with(key: &str) -> String {
    format!("FROM deleted_channels d WHERE d.server = x.posted_group AND d.lines_key = {key}")
}

fn shown_sql(kind: Kind, sees: &str) -> String {
    let seen = format!("c.server = x.posted_group AND c.kind = 'text' AND {sees}");
    let has_some = match kind {
        Kind::Image => "(l.image IS NOT NULL OR l.video IS NOT NULL)",
        Kind::Video => "l.video IS NOT NULL",
        _ => "l.audio IS NOT NULL",
    };
    let on_a_line = |when: &str| format!("EXISTS (SELECT 1 FROM channels c JOIN chat_lines l ON l.channel = {KEY} WHERE {seen} AND {has_some} AND {when} AND {LINE_NAMES})");
    let since = "x.created_at - interval '1 minute'";
    let on_a_card = match kind {
        Kind::Image => format!("OR EXISTS (SELECT 1 FROM channels c JOIN chat_embeds e ON e.channel = {KEY} WHERE {seen} AND e.created_at >= {since} AND {CARD_NAMES})"),
        _ => String::new(),
    };
    format!(
        "({} {on_a_card}
          OR EXISTS (SELECT 1 FROM channels c JOIN channel_pins p ON p.server = c.server AND p.channel = c.name WHERE {seen} AND {PIN_NAMES})
          OR {})",
        on_a_line(&format!("l.at {NEAR}")),
        on_a_line(&format!("l.at >= {since}"))
    )
}

fn access_sql(kind: Kind) -> String {
    let sees = crate::groups::sees_sql("$2", "$3");
    let posted_in = format!("c.server = x.posted_group AND {KEY} = x.posted_channel AND c.kind = 'text' AND c.created_at <= x.posted_at");
    let moved_embed = match kind {
        Kind::Image => format!(
            "OR EXISTS (SELECT 1 FROM channels c JOIN chat_embeds e ON e.channel = {KEY}
                        WHERE c.server = x.posted_group AND c.kind = 'text' AND e.created_at {NEAR} AND e.embed->'image'->>'id' = x.id::text AND {sees})"
        ),
        _ => String::new(),
    };
    let (channel, channel_aside) = (channel_with(FIRST_KEY), channel_with(KEY_SET_ASIDE));
    let (deleted, deleted_aside) = (deleted_with(FIRST_KEY), deleted_with(KEY_SET_ASIDE));
    let shown = shown_sql(kind, &sees);
    format!(
        "SELECT x.posted_kind, x.created_by,
                (x.posted_kind = 'dm' AND $2::uuid IN (x.posted_dm_a, x.posted_dm_b))
                 OR (x.posted_kind = 'group' AND EXISTS (SELECT 1 FROM memberships m WHERE m.user_id = $2 AND m.group_name = x.posted_group)
                     AND COALESCE((SELECT {sees} {channel}), (SELECT NOT d.had_roles {deleted}),
                                  (SELECT {sees} {channel_aside}), (SELECT NOT d.had_roles {deleted_aside}), {shown})) AS belongs,
                x.posted_kind = 'group' AND EXISTS (SELECT 1 FROM groups g WHERE g.name = x.posted_group AND g.public)
                 AND (EXISTS (SELECT 1 FROM channels c WHERE {posted_in} AND {sees})
                      OR (strpos(x.posted_channel, '~') = 0 AND NOT EXISTS (SELECT 1 FROM channels c WHERE {posted_in})
                          AND NOT EXISTS (SELECT 1 {deleted} AND d.had_roles)
                          AND (EXISTS (SELECT 1 FROM channels c JOIN chat_lines l ON l.channel = {KEY}
                                       WHERE c.server = x.posted_group AND c.kind = 'text' AND l.at {NEAR}
                                         AND {LINE_NAMES} AND {sees})
                               {moved_embed}))) AS readable,
                x.posted_kind = 'group' AND EXISTS (SELECT 1 FROM bans b WHERE b.group_name = x.posted_group AND b.user_id = $2) AS banned,
                x.posted_kind = 'group' AND EXISTS (SELECT 1 FROM groups g WHERE g.name = x.posted_group AND g.adult_content) AS adult
         FROM {} x WHERE {THIS_ONE}",
        kind.table()
    )
}

fn public_sql(kind: Kind) -> String {
    let on_news = if kind == Kind::Image { format!(" OR {ON_PUBLISHED_NEWS}") } else { String::new() };
    format!("SELECT x.posted_kind IS NOT DISTINCT FROM 'public'{on_news} FROM {} x WHERE {THIS_ONE}", kind.table())
}

pub(crate) fn posted_picture_sql() -> String {
    format!("SELECT EXISTS (SELECT 1 FROM chat_images x WHERE {THIS_ONE} AND (x.posted_kind IS NOT NULL OR {ON_PUBLISHED_NEWS}) AND NOT EXISTS (SELECT 1 FROM media_removed r WHERE r.id = x.id))")
}

pub(crate) async fn access(db: &PgPool, kind: Kind, id: Uuid, viewer: Option<Uuid>, site_admin: bool) -> Result<Option<Access>, sqlx::Error> {
    match sqlx::query_scalar(&public_sql(kind)).bind(id).fetch_optional(db).await? {
        None => return Ok(None),
        Some(true) => return Ok(Some(Access::Public)),
        Some(false) => {}
    }
    let row: Option<AccessRow> = sqlx::query_as(&access_sql(kind)).bind(id).bind(viewer).bind(site_admin).fetch_optional(db).await?;
    let Some(row) = row else { return Ok(None) };
    let is = |fact: Option<bool>| fact == Some(true);
    if row.posted_kind.as_deref() == Some("public") {
        return Ok(Some(Access::Public));
    }
    if (viewer.is_some() && row.created_by == viewer) || is(row.belongs) {
        return Ok(Some(Access::Private));
    }
    if is(row.readable) {
        return Ok(Some(if is(row.banned) {
            Access::Banned
        } else if is(row.adult) && !site_admin {
            Access::Adult
        } else {
            Access::Private
        }));
    }
    Ok(Some(if viewer.is_some() { Access::Refused } else { Access::LogIn }))
}

fn set_aside_sql(kind: Kind) -> String {
    let visitor = crate::groups::sees_sql("NULL::uuid", "false");
    let open = format!("c.server = $2 AND c.kind = 'text' AND ({visitor} OR {KEY} = x.posted_channel)");
    let since = "x.created_at - interval '1 minute'";
    let on_a_kept_card = match kind {
        Kind::Image => format!(
            "AND NOT EXISTS (SELECT 1 FROM channels c JOIN chat_embeds e ON e.channel = {KEY}
                             WHERE {open} AND (e.channel, e.line_id) IS DISTINCT FROM ($4, $5) AND e.created_at >= {since} AND {CARD_NAMES})"
        ),
        _ => String::new(),
    };
    let known = |key: &str| format!("EXISTS (SELECT 1 {}) OR EXISTS (SELECT 1 {})", channel_with(key), deleted_with(key));
    format!(
        "UPDATE {} x SET posted_channel = CASE WHEN {} THEN x.posted_channel || $3 WHEN {} THEN x.posted_channel ELSE $4 || $3 END
         WHERE x.id = $1 AND x.posted_kind = 'group' AND x.posted_group = $2
         AND NOT EXISTS (SELECT 1 FROM channels c JOIN chat_lines l ON l.channel = {KEY}
                         WHERE {open} AND (l.channel, l.id) IS DISTINCT FROM ($4, $5) AND l.at >= {since} AND {LINE_NAMES})
         {on_a_kept_card}",
        kind.table(),
        known(FIRST_KEY),
        known(KEY_SET_ASIDE)
    )
}

async fn set_aside(tx: &mut sqlx::PgConnection, group: &str, key: &str, deleted: Option<&str>, media: impl Iterator<Item = (Kind, &str)>) -> Result<(), sqlx::Error> {
    let gone = crate::set_aside::aside("", Uuid::from_u128(rand::random()));
    let mut media: Vec<(Kind, Uuid)> = media.filter_map(|(kind, id)| Some((kind, Uuid::parse_str(id).ok()?))).collect();
    media.sort_by_key(|(kind, id)| (kind.table(), *id));
    media.dedup();
    for (kind, id) in media {
        sqlx::query(&format!("SELECT 1 FROM {} WHERE id = $1 FOR NO KEY UPDATE", kind.table())).bind(id).execute(&mut *tx).await?;
        sqlx::query(&set_aside_sql(kind)).bind(id).bind(group).bind(&gone).bind(key).bind(deleted).execute(&mut *tx).await?;
    }
    Ok(())
}

pub(crate) async fn line_deleted(tx: &mut sqlx::PgConnection, group: &str, key: &str, line: &str, media: &[(Kind, &str)]) -> Result<Vec<(Kind, Uuid)>, sqlx::Error> {
    let card: Option<String> = sqlx::query_scalar("SELECT embed->'image'->>'id' FROM chat_embeds WHERE channel = $1 AND line_id = $2 FOR UPDATE").bind(key).bind(line).fetch_optional(&mut *tx).await?.flatten();
    let files = || media.iter().copied().chain(card.as_deref().map(|id| (Kind::Image, id)));
    set_aside(tx, group, key, Some(line), files()).await?;
    Ok(crate::let_go::parsed(files()))
}

pub(crate) async fn card_hidden(tx: &mut sqlx::PgConnection, group: &str, key: &str, picture: &str) -> Result<(), sqlx::Error> {
    set_aside(tx, group, key, None, std::iter::once((Kind::Image, picture))).await
}

pub(crate) async fn missing(db: &PgPool, kind: Kind, id: Uuid) -> ApiError {
    let removed: bool = match sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM media_removed WHERE id = $1)").bind(id).fetch_one(db).await {
        Ok(removed) => removed,
        Err(e) => return e.into(),
    };
    if removed {
        ApiError::new(StatusCode::GONE, "removed")
    } else {
        ApiError::new(
            StatusCode::NOT_FOUND,
            match kind {
                Kind::Image => "no such picture",
                Kind::Video => "no such video",
                Kind::Audio => "no such voice message",
                Kind::File => "no such file",
            },
        )
    }
}

pub(crate) fn refused(access: &Access) -> Option<ApiError> {
    match access {
        Access::LogIn => Some(ApiError::new(StatusCode::UNAUTHORIZED, "log in to see this")),
        Access::Banned => Some(ApiError::new(StatusCode::FORBIDDEN, "you are banned")),
        Access::Adult => Some(ApiError::new(StatusCode::FORBIDDEN, "nsfw. join to see")),
        Access::Refused => Some(ApiError::new(StatusCode::FORBIDDEN, "not yours to see")),
        Access::Public | Access::Private => None,
    }
}

#[derive(Clone, Copy, Debug, Default)]
pub(crate) struct CacheFacts {
    pub(crate) access_public: bool,
    pub(crate) nsfw: bool,
    pub(crate) graphic: bool,
    pub(crate) shown: bool,
    pub(crate) in_group: bool,
    pub(crate) adult_context: bool,
    pub(crate) extra_query: bool,
    pub(crate) canonical_path: bool,
}

pub(crate) fn chat_media_cache(f: CacheFacts) -> &'static str {
    let private = !f.access_public || !f.canonical_path || f.nsfw || f.graphic || f.shown || f.in_group || f.adult_context || f.extra_query;
    if private {
        PRIVATE_CACHE
    } else {
        CHAT_MEDIA_CACHE
    }
}

pub(crate) fn headers(out: &mut HeaderMap, facts: CacheFacts) {
    out.insert(header::X_CONTENT_TYPE_OPTIONS, HeaderValue::from_static("nosniff"));
    out.insert(header::CACHE_CONTROL, HeaderValue::from_static(chat_media_cache(facts)));
}

pub(crate) fn sha256_hex(bytes: &[u8]) -> String {
    Sha256::digest(bytes).iter().map(|b| format!("{b:02x}")).collect()
}

pub(crate) async fn remember_removed(db: impl sqlx::PgExecutor<'_>, kind: Kind, id: Uuid, by: Option<Uuid>) -> Result<(), sqlx::Error> {
    sqlx::query("INSERT INTO media_removed (id, kind, removed_by) VALUES ($1, $2, $3) ON CONFLICT (id) DO NOTHING")
        .bind(id)
        .bind(kind.word())
        .bind(by)
        .execute(db)
        .await?;
    Ok(())
}

#[derive(Debug, PartialEq)]
pub(crate) enum Unlisted {
    Gone,
    KeptForABoard,
}

pub(crate) async fn on_a_board(db: impl sqlx::PgExecutor<'_>, kind: Kind, id: Uuid) -> Result<bool, sqlx::Error> {
    let sql = match kind {
        Kind::Image => "SELECT EXISTS (SELECT 1 FROM board_posts WHERE image_id = $1) OR EXISTS (SELECT 1 FROM board_post_images WHERE image_id = $1) OR EXISTS (SELECT 1 FROM board_post_cards WHERE image_id = $1)",
        Kind::Audio => "SELECT EXISTS (SELECT 1 FROM board_posts WHERE audio_id = $1)",
        Kind::Video | Kind::File => return Ok(false),
    };
    sqlx::query_scalar(sql).bind(id).fetch_one(db).await
}

pub(crate) async fn unlist(db: &PgPool, kind: Kind, id: Uuid, by: Uuid) -> Result<Unlisted, sqlx::Error> {
    let mut tx = db.begin().await?;
    sqlx::query(&format!("SELECT 1 FROM {} WHERE id = $1 FOR UPDATE", kind.table())).bind(id).execute(&mut *tx).await?;
    remember_removed(&mut *tx, kind, id, Some(by)).await?;
    let kept = on_a_board(&mut *tx, kind, id).await?;
    if !kept {
        sqlx::query(&format!("DELETE FROM {} WHERE id = $1", kind.table())).bind(id).execute(&mut *tx).await?;
    }
    tx.commit().await?;
    Ok(if kept { Unlisted::KeptForABoard } else { Unlisted::Gone })
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::response::IntoResponse;

    #[test]
    fn a_thread_is_the_same_either_way_round() {
        let (x, y) = (Uuid::from_u128(rand::random()), Uuid::from_u128(rand::random()));
        assert_eq!(Place::dm(x, y), Place::dm(y, x));
    }

    #[test]
    fn the_hash_is_hex() {
        assert_eq!(sha256_hex(b"abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    }

    #[test]
    fn media_headers() {
        let mut h = HeaderMap::new();
        headers(&mut h, CacheFacts::default());
        assert_eq!(h[header::X_CONTENT_TYPE_OPTIONS], "nosniff");
        assert_eq!(h[header::CACHE_CONTROL], PRIVATE_CACHE);
        headers(&mut h, CacheFacts { access_public: true, canonical_path: true, ..CacheFacts::default() });
        assert_eq!(h[header::X_CONTENT_TYPE_OPTIONS], "nosniff");
        assert_eq!(h[header::CACHE_CONTROL], CHAT_MEDIA_CACHE);
    }

    #[test]
    fn only_plain_public_chat_media_is_shared() {
        let public = CacheFacts { access_public: true, canonical_path: true, ..CacheFacts::default() };
        let cases = [
            ("plain public", public, CHAT_MEDIA_CACHE),
            ("nsfw", CacheFacts { nsfw: true, ..public }, PRIVATE_CACHE),
            ("graphic", CacheFacts { graphic: true, ..public }, PRIVATE_CACHE),
            ("nsfw shown", CacheFacts { nsfw: true, shown: true, extra_query: true, ..public }, PRIVATE_CACHE),
            ("shown alone", CacheFacts { shown: true, ..public }, PRIVATE_CACHE),
            ("not public", CacheFacts { access_public: false, ..public }, PRIVATE_CACHE),
            ("in a group", CacheFacts { in_group: true, ..public }, PRIVATE_CACHE),
            ("adult group", CacheFacts { adult_context: true, ..public }, PRIVATE_CACHE),
            ("a query", CacheFacts { extra_query: true, ..public }, PRIVATE_CACHE),
            ("another spelling of the id", CacheFacts { canonical_path: false, ..public }, PRIVATE_CACHE),
        ];
        for (case, facts, want) in cases {
            assert_eq!(chat_media_cache(facts), want, "{case}");
        }
        assert_eq!(PUBLIC_CACHE, "public, max-age=86400");
        assert!(!CHAT_MEDIA_CACHE.contains("immutable"));
    }

    #[test]
    fn the_etag_is_quoted_and_follows_the_key() {
        let a = etag_of("chat/1.webp");
        assert_eq!(a, etag_of("chat/1.webp"));
        assert_ne!(a, etag_of("chat/2.webp"));
        let text = a.to_str().unwrap();
        assert!(text.starts_with('"') && text.ends_with('"') && text.len() == 34, "{text}");
    }

    #[test]
    fn if_none_match_is_read_the_way_browsers_and_proxies_send_it() {
        let tag = etag_of("emotes/g/1.webp");
        let plain = tag.to_str().unwrap().to_owned();
        let asked = |values: &[&str]| {
            let mut h = HeaderMap::new();
            for v in values {
                h.append(header::IF_NONE_MATCH, HeaderValue::from_str(v).unwrap());
            }
            h
        };
        assert!(already_has(&asked(&[&plain]), &tag));
        assert!(already_has(&asked(&[&format!("W/{plain}")]), &tag));
        assert!(already_has(&asked(&[&format!("\"other\", {plain}")]), &tag));
        assert!(already_has(&asked(&["\"other\"", &plain]), &tag));
        assert!(already_has(&asked(&["*"]), &tag));
        assert!(!already_has(&asked(&[]), &tag));
        assert!(!already_has(&asked(&["\"other\""]), &tag));
        assert!(!already_has(&asked(&[plain.trim_matches('"')]), &tag));
    }

    #[test]
    fn a_not_modified_answer_keeps_the_tag_and_the_cache_rule() {
        let tag = etag_of("chat/1.webp");
        let res = not_modified(tag.clone(), HeaderValue::from_static(CHAT_MEDIA_CACHE));
        assert_eq!(res.status(), StatusCode::NOT_MODIFIED);
        assert_eq!(res.headers()[header::ETAG], tag);
        assert_eq!(res.headers()[header::CACHE_CONTROL], CHAT_MEDIA_CACHE);
        assert!(res.headers().get(header::CONTENT_TYPE).is_none());
    }

    #[test]
    fn a_take_down_purges_both_ways_of_asking() {
        let id = Uuid::from_u128(7);
        assert_eq!(
            purge_paths(Kind::Image, id),
            vec![
                format!("/api/chat-images/{id}"),
                format!("/api/chat-images/{id}?show=1"),
                format!("/api/chat-images/{id}?thumb=160"),
                format!("/api/chat-images/{id}?thumb=320"),
                format!("/api/chat-images/{id}?thumb=816")
            ]
        );
        assert_eq!(
            purge_paths(Kind::Video, id),
            vec![format!("/api/chat-videos/{id}"), format!("/api/chat-videos/{id}?show=1")]
        );
        assert_eq!(
            purge_paths(Kind::Audio, id),
            vec![format!("/api/chat-audio/{id}"), format!("/api/chat-audio/{id}?show=1")]
        );
        assert_eq!(
            purge_paths(Kind::File, id),
            vec![format!("/api/board-files/{id}"), format!("/api/board-files/{id}?download=1"), format!("/api/board-files/{id}?poster=1")]
        );
    }

    #[test]
    fn only_the_lowercase_hyphenated_path_is_canonical() {
        let id = Uuid::parse_str("6f9619ff-8b86-d011-b42d-00c04fc964ff").unwrap();
        let upper = id.hyphenated().to_string().to_uppercase();
        for kind in [Kind::Image, Kind::Video] {
            let base = format!("/api/{}", kind.route());
            let other = format!("/api/{}", if kind == Kind::Image { "chat-videos" } else { "chat-images" });
            let cases = [
                ("canonical", format!("{base}/{id}"), true),
                ("uppercase", format!("{base}/{upper}"), false),
                ("simple", format!("{base}/{}", id.simple()), false),
                ("braced", format!("{base}/{}", id.braced()), false),
                ("urn", format!("{base}/{}", id.urn()), false),
                ("percent-encoded", format!("{base}/{}", id.to_string().replace('-', "%2D")), false),
                ("percent-encoded letter", format!("{base}/%36{}", &id.to_string()[1..]), false),
                ("trailing slash", format!("{base}/{id}/"), false),
                ("leading space", format!("{base}/ {id}"), false),
                ("trailing space", format!("{base}/{id} "), false),
                ("encoded spaces", format!("{base}/%20{id}%20"), false),
                ("other kind", format!("{other}/{id}"), false),
                ("nested", format!("/x{base}/{id}"), false),
            ];
            for (case, path, want) in cases {
                assert_eq!(is_canonical_path(kind, id, &path), want, "{kind:?} {case}: {path}");
            }
        }
    }

    async fn upload(pool: &PgPool, kind: Kind, by: Uuid) -> Uuid {
        let sql = match kind {
            Kind::Image => "INSERT INTO chat_images (id, mime, created_by) VALUES (gen_random_uuid(), 'image/webp', $1) RETURNING id",
            Kind::Video => {
                "WITH p AS (INSERT INTO chat_images (id, mime, created_by) VALUES (gen_random_uuid(), 'image/jpeg', $1) RETURNING id)
                 INSERT INTO chat_videos (id, mime, bytes, duration_ms, poster, created_by)
                 SELECT gen_random_uuid(), 'video/mp4', 1, 1000, p.id, $1 FROM p RETURNING id"
            }
            Kind::Audio => "INSERT INTO chat_audio (id, mime, bytes, duration_ms, created_by) VALUES (gen_random_uuid(), 'audio/webm', 1, 1000, $1) RETURNING id",
            Kind::File => unreachable!(),
        };
        sqlx::query_scalar(sql).bind(by).fetch_one(pool).await.expect("an upload")
    }

    #[tokio::test]
    #[ignore]
    async fn only_the_uploader_attaches_and_the_first_place_sticks() {
        use crate::auth::tests::{row, test_db};

        let pool = test_db().await;
        let run = std::process::id();
        let alice = row(&pool, &format!("alice-m{run}"), Some("h")).await;
        let bob = row(&pool, &format!("bob-m{run}"), Some("h")).await;
        for kind in [Kind::Image, Kind::Video, Kind::Audio] {
            let id = upload(&pool, kind, alice).await;
            let sid = id.to_string();
            assert_eq!(check(&pool, kind, &sid, Some(alice)).await.unwrap(), Ok(()));
            assert_eq!(check(&pool, kind, &sid, Some(bob)).await.unwrap(), Err(Refusal::NotYours), "bob may not post alice's {kind:?}");
            assert_eq!(check(&pool, kind, &sid, None).await.unwrap(), Err(Refusal::NotYours), "nor may a logged-out user");
            let other = Uuid::from_u128(rand::random()).to_string();
            assert_eq!(check(&pool, kind, &other, Some(alice)).await.unwrap(), Err(Refusal::Missing));
            assert_eq!(check(&pool, kind, "not-an-id", Some(alice)).await.unwrap(), Err(Refusal::Missing));

            mark_posted(&pool, kind, &[&sid], &Place::dm(bob, alice)).await.unwrap();
            mark_posted(&pool, kind, &[&sid], &Place::group("somewhere/general", "somewhere")).await.unwrap();
            let sql = format!("SELECT posted_kind, posted_dm_a, posted_dm_b FROM {} WHERE id = $1", kind.table());
            let (posted, a, b): (Option<String>, Option<Uuid>, Option<Uuid>) = sqlx::query_as(&sql).bind(id).fetch_one(&pool).await.unwrap();
            assert_eq!(posted.as_deref(), Some("dm"));
            assert_eq!((a, b), (Some(alice.min(bob)), Some(alice.max(bob))));
        }
    }

    const KINDS: [Kind; 3] = [Kind::Image, Kind::Video, Kind::Audio];

    struct Town {
        db: PgPool,
        group: String,
        people: std::collections::HashMap<&'static str, Uuid>,
    }

    async fn town(tag: &str) -> Town {
        use crate::auth::tests::{row, test_db};

        let db = test_db().await;
        let group = format!("{tag}{}", std::process::id());
        let mut people = std::collections::HashMap::new();
        for who in ["poster", "member", "staff", "stranger", "banned", "admin"] {
            people.insert(who, row(&db, &format!("{group}-{who}"), Some("h")).await);
        }
        sqlx::query("INSERT INTO groups (name, badge, color, public) VALUES ($1, 'TWN', '#5865f2', true)").bind(&group).execute(&db).await.unwrap();
        for channel in ["general", "clips", "staff"] {
            sqlx::query("INSERT INTO channels (server, name, home) VALUES ($1, $2, $2 = 'general')").bind(&group).bind(channel).execute(&db).await.unwrap();
        }
        let role: Uuid = sqlx::query_scalar("INSERT INTO roles (group_name, name, color, perms) VALUES ($1, 'staff', '#ffffff', 0) RETURNING id").bind(&group).fetch_one(&db).await.unwrap();
        sqlx::query("INSERT INTO role_members (role_id, user_id) VALUES ($1, $2)").bind(role).bind(people["staff"]).execute(&db).await.unwrap();
        for who in ["poster", "member", "staff"] {
            sqlx::query("INSERT INTO memberships (name, group_name, user_id) SELECT name, $1, id FROM users WHERE id = $2").bind(&group).bind(people[who]).execute(&db).await.unwrap();
        }
        sqlx::query("INSERT INTO bans (group_name, user_id) VALUES ($1, $2)").bind(&group).bind(people["banned"]).execute(&db).await.unwrap();
        let town = Town { db, group, people };
        town.keep_to_staff("staff").await;
        town
    }

    impl Town {
        async fn run(&self, sql: &str) {
            sqlx::query(sql).bind(&self.group).execute(&self.db).await.unwrap();
        }

        async fn keep_to_staff(&self, channel: &str) {
            sqlx::query("INSERT INTO channel_roles (server, channel, role_id) SELECT $1, $2, id FROM roles WHERE group_name = $1").bind(&self.group).bind(channel).execute(&self.db).await.unwrap();
        }

        async fn key(&self, channel: &str) -> String {
            let room = format!("{}/{channel}", self.group);
            crate::set_aside::key_of(&self.db, &room).await.unwrap().unwrap_or(room)
        }

        async fn posted(&self, kind: Kind, channel: &str) -> Uuid {
            let id = upload(&self.db, kind, self.people["poster"]).await;
            mark_posted(&self.db, kind, &[&id.to_string()], &Place::group(&self.key(channel).await, &self.group)).await.unwrap();
            id
        }

        async fn line(&self, channel: &str, line: &str, kind: Kind, id: Uuid) {
            let id = id.to_string();
            let (video, audio) = (format!("{id},{}", Uuid::nil()), format!("{id},1000"));
            let (image, video, audio) = match kind {
                Kind::Image => (Some(id.as_str()), None, None),
                Kind::Video => (None, Some(video.as_str()), None),
                _ => (None, None, Some(audio.as_str())),
            };
            crate::history::store(&self.db, &self.key(channel).await, line, ("x", None), "hi", image, (video, audio), false, &[], None, &[]).await.unwrap();
        }

        async fn card(&self, channel: &str, line: &str, picture: Uuid) {
            sqlx::query("INSERT INTO chat_embeds (channel, line_id, embed) VALUES ($1, $2, $3)")
                .bind(self.key(channel).await)
                .bind(line)
                .bind(serde_json::json!({ "url": "https://example.com", "image": { "id": picture.to_string(), "width": 1, "height": 1 } }))
                .execute(&self.db)
                .await
                .unwrap();
        }

        async fn delete(&self, channel: &str, line: &str, media: &[(Kind, &str)]) {
            let room = self.key(channel).await;
            let mut tx = self.db.begin().await.unwrap();
            line_deleted(&mut tx, &self.group, &room, line, media).await.unwrap();
            sqlx::query("DELETE FROM chat_lines WHERE channel = $1 AND id = $2").bind(&room).bind(line).execute(&mut *tx).await.unwrap();
            sqlx::query("DELETE FROM chat_embeds WHERE channel = $1 AND line_id = $2").bind(&room).bind(line).execute(&mut *tx).await.unwrap();
            tx.commit().await.unwrap();
        }

        async fn delete_channel(&self, channel: &str) {
            let s = crate::test_state(self.db.clone(), crate::shield::Config::from_vars(|_| None)).await;
            let found: (Uuid, String) = sqlx::query_as("SELECT uid, kind FROM channels WHERE server = $1 AND name = $2").bind(&self.group).bind(channel).fetch_one(&self.db).await.unwrap();
            crate::groups::delete_channel_and_tell(s, self.group.clone(), channel.to_owned(), found, "x".into()).await.unwrap();
        }

        async fn deleted(&self, kind: Kind, channel: &str, line: &str) -> Uuid {
            let id = self.posted(kind, channel).await;
            self.line(channel, line, kind, id).await;
            self.delete(channel, line, &[(kind, &id.to_string())]).await;
            id
        }

        async fn hide(&self, redis: &mut crate::timings::Redis, channel: &str, line: &str) {
            let uid: Uuid = sqlx::query_scalar("SELECT uid FROM channels WHERE server = $1 AND name = $2").bind(&self.group).bind(channel).fetch_one(&self.db).await.unwrap();
            let held = crate::set_aside::hold(&self.db, uid).await.unwrap().expect("a channel");
            crate::unfurl::hide_line(held, redis, &self.group, line).await.unwrap();
        }

        async fn see(&self, kind: Kind, id: Uuid, who: &str) -> Access {
            access(&self.db, kind, id, self.people.get(who).copied(), who == "admin").await.unwrap().expect("a row")
        }

        async fn check(&self, when: &str, kind: Kind, id: Uuid, want: [(&str, Access); 7]) {
            for (who, want) in want {
                assert_eq!(self.see(kind, id, who).await, want, "{when}: {kind:?} to {who}");
            }
        }

        async fn done(self) {
            for table in ["chat_videos", "chat_audio", "chat_images"] {
                sqlx::query(&format!("DELETE FROM {table} WHERE created_by = $1")).bind(self.people["poster"]).execute(&self.db).await.unwrap();
            }
            self.run("DELETE FROM chat_lines WHERE starts_with(channel, $1 || '/')").await;
            self.run("DELETE FROM chat_embeds WHERE starts_with(channel, $1 || '/')").await;
            self.run("DELETE FROM groups WHERE name = $1").await;
            sqlx::query("DELETE FROM users WHERE id = ANY($1)").bind(self.people.values().copied().collect::<Vec<_>>()).execute(&self.db).await.unwrap();
        }
    }

    fn to_all(outside: Access, nobody: Access, banned: Access) -> [(&'static str, Access); 7] {
        [
            ("poster", Access::Private),
            ("member", Access::Private),
            ("staff", Access::Private),
            ("admin", Access::Private),
            ("stranger", outside),
            ("nobody", nobody),
            ("banned", banned),
        ]
    }

    fn to_members() -> [(&'static str, Access); 7] {
        let mut out = to_all(Access::Refused, Access::LogIn, Access::Refused);
        out[3].1 = Access::Refused;
        out
    }

    fn to_the_role() -> [(&'static str, Access); 7] {
        let mut out = to_all(Access::Refused, Access::LogIn, Access::Refused);
        out[1].1 = Access::Refused;
        out
    }

    fn to_the_role_inside() -> [(&'static str, Access); 7] {
        let mut out = to_the_role();
        out[3].1 = Access::Refused;
        out
    }

    fn to_the_uploader() -> [(&'static str, Access); 7] {
        let mut out = to_the_role_inside();
        out[2].1 = Access::Refused;
        out
    }

    fn to_everyone() -> [(&'static str, Access); 7] {
        to_all(Access::Private, Access::Private, Access::Banned)
    }

    #[tokio::test]
    #[ignore]
    async fn whoever_reads_a_line_sees_what_is_in_it() {
        let t = town("rln").await;
        for kind in KINDS {
            let waiting = upload(&t.db, kind, t.people["poster"]).await;
            let mut only_the_uploader = to_members();
            only_the_uploader[1].1 = Access::Refused;
            only_the_uploader[2].1 = Access::Refused;
            t.check("not posted yet", kind, waiting, only_the_uploader).await;

            let id = t.posted(kind, "clips").await;
            t.check("a public group", kind, id, to_everyone()).await;
            t.check("a channel kept to a role", kind, t.posted(kind, "staff").await, to_the_role()).await;

            t.keep_to_staff("clips").await;
            t.check("the channel is limited later", kind, id, to_the_role()).await;
            t.run("DELETE FROM channel_roles WHERE server = $1 AND channel = 'clips'").await;
            t.check("and opened again", kind, id, to_everyone()).await;

            t.run("UPDATE groups SET public = false WHERE name = $1").await;
            t.check("the group turned private", kind, id, to_members()).await;
            t.run("UPDATE groups SET public = true WHERE name = $1").await;
            t.check("and public again", kind, id, to_everyone()).await;

            t.run("UPDATE groups SET adult_content = true WHERE name = $1").await;
            t.check("adult content is on", kind, id, to_all(Access::Adult, Access::Adult, Access::Banned)).await;
            t.run("UPDATE groups SET adult_content = false WHERE name = $1").await;

            let dm = upload(&t.db, kind, t.people["poster"]).await;
            mark_posted(&t.db, kind, &[&dm.to_string()], &Place::dm(t.people["poster"], t.people["member"])).await.unwrap();
            let mut the_two = to_members();
            the_two[2].1 = Access::Refused;
            t.check("a direct message", kind, dm, the_two).await;

            let board = upload(&t.db, kind, t.people["poster"]).await;
            sqlx::query(&format!("UPDATE {} SET posted_kind = 'public', posted_at = now() WHERE id = $1", kind.table())).bind(board).execute(&t.db).await.unwrap();
            assert_eq!(t.see(kind, board, "nobody").await, Access::Public);
            assert_eq!(access(&t.db, kind, Uuid::from_u128(rand::random()), None, false).await.unwrap(), None);
        }
        t.done().await;
    }

    #[tokio::test]
    #[ignore]
    async fn media_follow_their_channel_and_their_line() {
        let t = town("fcl").await;
        for kind in KINDS {
            let id = t.posted(kind, "clips").await;
            t.run(&format!("UPDATE channels SET name = 'shots', {} WHERE server = $1 AND name = 'clips'", crate::set_aside::RENAME_KEEPS_KEY)).await;
            t.check("the channel is renamed", kind, id, to_everyone()).await;
            t.keep_to_staff("shots").await;
            t.run("INSERT INTO channels (server, name, lines_key) VALUES ($1, 'clips', $1 || '/clips~' || gen_random_uuid())").await;
            t.check("renamed, limited, and its old name is used again", kind, id, to_the_role()).await;
            t.run("DELETE FROM channel_roles WHERE server = $1 AND channel = 'shots'").await;

            let deleted = t.posted(kind, "shots").await;
            let mut tx = t.db.begin().await.unwrap();
            line_deleted(&mut tx, &t.group, &t.key("shots").await, "1-0", &[(kind, &deleted.to_string())]).await.unwrap();
            tx.commit().await.unwrap();
            t.check("its line is deleted", kind, deleted, to_members()).await;
            t.check("another line is not", kind, id, to_everyone()).await;

            t.delete_channel("shots").await;
            t.check("the channel is deleted", kind, id, to_members()).await;
        }
        t.done().await;
    }

    #[tokio::test]
    #[ignore]
    async fn deleting_a_line_closes_its_link_card_picture() {
        let t = town("dlc").await;
        t.card("clips", "1-0", t.posted(Kind::Image, "clips").await).await;
        let card = t.posted(Kind::Image, "clips").await;
        t.card("clips", "2-0", card).await;
        t.check("a link card", Kind::Image, card, to_everyone()).await;
        t.delete("clips", "2-0", &[]).await;
        t.check("the line of the link card is deleted", Kind::Image, card, to_members()).await;

        let shared = t.posted(Kind::Image, "clips").await;
        t.card("clips", "3-0", shared).await;
        t.card("general", "4-0", shared).await;
        t.delete("clips", "3-0", &[]).await;
        t.check("another link card names it", Kind::Image, shared, to_everyone()).await;
        t.delete("general", "4-0", &[]).await;
        t.check("no link card names it", Kind::Image, shared, to_members()).await;

        let hidden = t.posted(Kind::Image, "clips").await;
        t.card("clips", "5-0", hidden).await;
        t.card(&crate::set_aside::aside("clips", Uuid::from_u128(1)), "6-0", hidden).await;
        t.delete("clips", "5-0", &[]).await;
        t.check("only a link card set aside names it", Kind::Image, hidden, to_members()).await;
        t.done().await;
    }

    #[tokio::test]
    #[ignore]
    async fn deleting_one_of_two_lines_leaves_what_they_share_open() {
        let t = town("two").await;
        let now = chrono::Utc::now().timestamp_millis();
        for (i, kind) in KINDS.into_iter().enumerate() {
            let id = t.posted(kind, "clips").await;
            let line = |n: usize| format!("{now}-{}", i * 10 + n);
            t.line("clips", &line(0), kind, id).await;
            t.line("clips", &line(1), kind, id).await;
            t.line(&crate::set_aside::aside("clips", Uuid::from_u128(1)), &line(2), kind, id).await;
            t.delete("clips", &line(0), &[(kind, &id.to_string())]).await;
            t.check("the other line names it", kind, id, to_everyone()).await;
            t.delete("clips", &line(1), &[(kind, &id.to_string())]).await;
            t.check("only a line set aside names it", kind, id, to_members()).await;
        }
        let both = t.posted(Kind::Image, "clips").await;
        let (line, card) = (format!("{now}-90"), format!("{now}-91"));
        t.line("clips", &line, Kind::Image, both).await;
        t.card("clips", &card, both).await;
        t.delete("clips", &card, &[]).await;
        t.check("a line names what a deleted link card did", Kind::Image, both, to_everyone()).await;
        t.card("clips", &card, both).await;
        t.delete("clips", &line, &[(Kind::Image, &both.to_string())]).await;
        t.check("a link card names what a deleted line did", Kind::Image, both, to_everyone()).await;
        t.done().await;
    }

    #[tokio::test]
    #[ignore]
    async fn deleting_both_lines_at_once_closes_what_they_share() {
        let t = town("bth").await;
        let shared = t.posted(Kind::Image, "clips").await;
        t.card("clips", "1-0", shared).await;
        t.card("clips", "2-0", shared).await;
        let room = format!("{}/clips", t.group);
        let mut first = t.db.begin().await.unwrap();
        line_deleted(&mut first, &t.group, &room, "1-0", &[]).await.unwrap();
        let second = t.delete("clips", "2-0", &[]);
        let finish = async {
            tokio::time::sleep(std::time::Duration::from_millis(300)).await;
            sqlx::query("DELETE FROM chat_embeds WHERE channel = $1 AND line_id = '1-0'").bind(&room).execute(&mut *first).await.unwrap();
            first.commit().await.unwrap();
        };
        tokio::join!(second, finish);
        t.check("both are deleted", Kind::Image, shared, to_members()).await;
        t.done().await;
    }

    #[tokio::test]
    #[ignore]
    async fn hiding_a_link_card_closes_its_picture() {
        let t = town("hlc").await;
        let mut redis = crate::test_state(t.db.clone(), crate::shield::Config::from_vars(|_| None)).await.redis;
        let now = chrono::Utc::now().timestamp_millis();
        let line = |n: usize| format!("{now}-{n}");

        let card = t.posted(Kind::Image, "clips").await;
        t.card("clips", &line(1), card).await;
        t.check("a link card", Kind::Image, card, to_everyone()).await;
        t.hide(&mut redis, "clips", &line(1)).await;
        t.check("the link card is hidden", Kind::Image, card, to_members()).await;
        let row: (Option<serde_json::Value>, bool) = sqlx::query_as("SELECT embed, hidden FROM chat_embeds WHERE channel = $1 AND line_id = $2").bind(format!("{}/clips", t.group)).bind(line(1)).fetch_one(&t.db).await.unwrap();
        assert_eq!(row, (None, true), "the card stays hidden and empty");
        t.hide(&mut redis, "clips", &line(1)).await;
        t.hide(&mut redis, "clips", &line(2)).await;

        let shared = t.posted(Kind::Image, "clips").await;
        t.card("clips", &line(3), shared).await;
        t.card("general", &line(4), shared).await;
        t.hide(&mut redis, "clips", &line(3)).await;
        t.check("another link card shows it", Kind::Image, shared, to_everyone()).await;
        t.hide(&mut redis, "general", &line(4)).await;
        t.check("both link cards are hidden", Kind::Image, shared, to_members()).await;

        let covered = t.posted(Kind::Image, "clips").await;
        t.card("clips", &line(5), covered).await;
        t.card("clips", &line(6), covered).await;
        sqlx::query("UPDATE chat_embeds SET hidden = true WHERE channel = $1 AND line_id = $2").bind(format!("{}/clips", t.group)).bind(line(6)).execute(&t.db).await.unwrap();
        t.hide(&mut redis, "clips", &line(5)).await;
        t.check("a hidden link card does not show it", Kind::Image, covered, to_members()).await;

        let own = t.posted(Kind::Image, "clips").await;
        t.line("clips", &line(7), Kind::Image, own).await;
        t.card("clips", &line(7), own).await;
        t.hide(&mut redis, "clips", &line(7)).await;
        t.check("the line of the hidden link card shows it itself", Kind::Image, own, to_everyone()).await;

        let limited = t.posted(Kind::Image, "clips").await;
        t.card("clips", &line(8), limited).await;
        t.card("staff", &line(9), limited).await;
        t.hide(&mut redis, "clips", &line(8)).await;
        t.check("the other link card is kept to a role", Kind::Image, limited, to_members()).await;
        t.done().await;
    }

    #[tokio::test]
    #[ignore]
    async fn a_copy_kept_to_a_role_leaves_nothing_open() {
        let t = town("cpr").await;
        let now = chrono::Utc::now().timestamp_millis();
        for (i, kind) in KINDS.into_iter().enumerate() {
            let line = |n: usize| format!("{now}-{}", i * 10 + n);
            let id = t.posted(kind, "clips").await;
            t.line("clips", &line(0), kind, id).await;
            t.line("general", &line(1), kind, id).await;
            t.line("staff", &line(2), kind, id).await;
            t.delete("clips", &line(0), &[(kind, &id.to_string())]).await;
            t.check("a line everyone reads names it", kind, id, to_everyone()).await;
            t.delete("general", &line(1), &[(kind, &id.to_string())]).await;
            t.check("only a line kept to a role names it", kind, id, to_members()).await;

            let inside = t.posted(kind, "staff").await;
            t.line("staff", &line(3), kind, inside).await;
            t.line("staff", &line(4), kind, inside).await;
            t.delete("staff", &line(3), &[(kind, &inside.to_string())]).await;
            t.check("posted to a role and still on a line there", kind, inside, to_the_role()).await;
        }
        let id = t.posted(Kind::Image, "clips").await;
        t.card("clips", "1-0", id).await;
        t.card("staff", "2-0", id).await;
        t.delete("clips", "1-0", &[]).await;
        t.run("DELETE FROM channel_roles WHERE server = $1 AND channel = 'staff'").await;
        t.check("the channel kept to a role is opened later", Kind::Image, id, to_members()).await;
        t.done().await;
    }

    #[tokio::test]
    #[ignore]
    async fn media_set_aside_keep_the_rule_of_their_channel() {
        let t = town("sak").await;
        let now = chrono::Utc::now().timestamp_millis();
        for (i, kind) in KINDS.into_iter().enumerate() {
            let line = |n: usize| format!("{now}-{}", i * 10 + n);
            let kept = t.deleted(kind, "staff", &line(0)).await;
            t.check("a line of a channel kept to a role is deleted", kind, kept, to_the_role_inside()).await;
            let open = t.deleted(kind, "clips", &line(1)).await;
            t.check("a line of an open channel is deleted", kind, open, to_members()).await;

            sqlx::query("DELETE FROM role_members WHERE user_id = $1").bind(t.people["staff"]).execute(&t.db).await.unwrap();
            t.check("the role is taken away", kind, kept, to_the_uploader()).await;
            sqlx::query("INSERT INTO role_members (role_id, user_id) SELECT id, $2 FROM roles WHERE group_name = $1").bind(&t.group).bind(t.people["staff"]).execute(&t.db).await.unwrap();
            t.check("and given back", kind, kept, to_the_role_inside()).await;

            t.keep_to_staff("clips").await;
            t.check("the open channel is limited later", kind, open, to_the_role_inside()).await;
            t.run("DELETE FROM channel_roles WHERE server = $1 AND channel = 'clips'").await;
            t.check("and opened again", kind, open, to_members()).await;
            t.run("DELETE FROM channel_roles WHERE server = $1 AND channel = 'staff'").await;
            t.check("the limited channel is opened later", kind, kept, to_members()).await;
            t.keep_to_staff("staff").await;
            t.check("and limited again", kind, kept, to_the_role_inside()).await;

            t.run(&format!("UPDATE channels SET name = 'crew', {} WHERE server = $1 AND name = 'staff'", crate::set_aside::RENAME_KEEPS_KEY)).await;
            t.run("INSERT INTO channels (server, name, lines_key) VALUES ($1, 'staff', $1 || '/staff~' || gen_random_uuid())").await;
            t.check("the channel is renamed and its old name is used again", kind, kept, to_the_role_inside()).await;
            let after = t.deleted(kind, "crew", &line(2)).await;
            t.check("a line of the renamed channel is deleted", kind, after, to_the_role_inside()).await;
            let newer = t.deleted(kind, "staff", &line(3)).await;
            t.check("a line of the channel with the old name is deleted", kind, newer, to_members()).await;
            let there = t.posted(kind, "staff").await;
            t.delete_channel("staff").await;
            t.check("the open channel with the old name is deleted", kind, newer, to_members()).await;
            t.check("with a line it still had", kind, there, to_members()).await;
            t.run(&format!("UPDATE channels SET name = 'staff', {} WHERE server = $1 AND name = 'crew'", crate::set_aside::RENAME_KEEPS_KEY)).await;
            t.check("the first channel has its name back", kind, kept, to_the_role_inside()).await;
        }
        t.done().await;
    }

    #[tokio::test]
    #[ignore]
    async fn media_of_a_deleted_channel_keep_its_last_rule() {
        let t = town("dcr").await;
        let now = chrono::Utc::now().timestamp_millis();
        for (i, kind) in KINDS.into_iter().enumerate() {
            let line = |n: usize| format!("{now}-{}", i * 10 + n);
            for (n, own_key) in [false, true].into_iter().enumerate() {
                let when = |what: &str| format!("{what}, own key {own_key}");
                for channel in ["den", "yard", "late"] {
                    sqlx::query("INSERT INTO channels (server, name, lines_key) VALUES ($1, $2, CASE WHEN $3 THEN $1 || '/' || $2 || '~' || gen_random_uuid() END)")
                        .bind(&t.group)
                        .bind(channel)
                        .bind(own_key)
                        .execute(&t.db)
                        .await
                        .unwrap();
                }
                t.keep_to_staff("den").await;
                t.keep_to_staff("late").await;
                let (den, den_gone) = (t.posted(kind, "den").await, t.deleted(kind, "den", &line(n * 3)).await);
                let (yard, yard_gone) = (t.posted(kind, "yard").await, t.deleted(kind, "yard", &line(n * 3 + 1)).await);
                let (late, late_gone) = (t.posted(kind, "late").await, t.deleted(kind, "late", &line(n * 3 + 2)).await);
                t.line("general", &format!("{now}-9{i}{n}"), kind, den).await;
                t.check(&when("another line names what a role had first"), kind, den, to_the_role()).await;
                t.run("DELETE FROM channel_roles WHERE server = $1 AND channel = 'late'").await;
                for channel in ["den", "yard", "late"] {
                    t.delete_channel(channel).await;
                }
                for (what, id, want) in [
                    ("a channel kept to a role", den, to_the_uploader()),
                    ("a line deleted before it", den_gone, to_the_uploader()),
                    ("an open channel", yard, to_members()),
                    ("a line deleted before that one", yard_gone, to_members()),
                    ("a channel opened before it went", late, to_members()),
                    ("a line deleted while it was limited", late_gone, to_members()),
                ] {
                    t.check(&when(what), kind, id, want).await;
                }
            }
        }
        t.done().await;
    }

    #[tokio::test]
    #[ignore]
    async fn media_set_aside_go_by_the_channel_they_were_first_posted_in() {
        let t = town("fpi").await;
        let mut redis = crate::test_state(t.db.clone(), crate::shield::Config::from_vars(|_| None)).await.redis;
        let now = chrono::Utc::now().timestamp_millis();
        for (i, kind) in KINDS.into_iter().enumerate() {
            let line = |n: usize| format!("{now}-{}", i * 10 + n);
            for (n, order) in [["staff", "clips"], ["clips", "staff"]].into_iter().enumerate() {
                for (m, (first, want)) in [("staff", to_the_role_inside as fn() -> _), ("clips", to_members)].into_iter().enumerate() {
                    let id = t.posted(kind, first).await;
                    let named = line(n * 2 + m);
                    for channel in order {
                        t.line(channel, &named, kind, id).await;
                    }
                    for channel in order {
                        t.delete(channel, &named, &[(kind, &id.to_string())]).await;
                    }
                    t.check(&format!("first in {first}, deleted in {order:?}"), kind, id, want()).await;
                }
            }
        }
        let card = t.posted(Kind::Image, "staff").await;
        t.card("staff", "1-0", card).await;
        t.delete("staff", "1-0", &[]).await;
        t.check("the line of a link card kept to a role is deleted", Kind::Image, card, to_the_role_inside()).await;
        let hidden = t.posted(Kind::Image, "staff").await;
        t.card("staff", &format!("{now}-80"), hidden).await;
        t.hide(&mut redis, "staff", &format!("{now}-80")).await;
        t.check("a link card kept to a role is hidden", Kind::Image, hidden, to_the_role_inside()).await;
        t.done().await;
    }

    #[tokio::test]
    #[ignore]
    async fn media_of_a_channel_renamed_before_this_are_found_by_their_line() {
        let t = town("frn").await;
        let now = chrono::Utc::now().timestamp_millis();
        for (i, kind) in KINDS.into_iter().enumerate() {
            let id = t.posted(kind, "clips").await;
            let lost = t.posted(kind, "clips").await;
            let old = format!("old{i}");
            t.run("DELETE FROM channels WHERE server = $1 AND name = 'clips'").await;
            t.run(&format!("INSERT INTO channels (server, name) VALUES ($1, '{old}')")).await;
            let named = format!("{},{id},1000", Uuid::nil());
            let (image, video, audio) = match kind {
                Kind::Image => (None, Some(named.as_str()), None),
                Kind::Video => (None, Some(named.as_str()), None),
                _ => (None, None, Some(named.as_str())),
            };
            crate::history::store(&t.db, &format!("{}/{old}", t.group), &format!("{now}-{i}"), ("x", None), "hi", image, (video, audio), false, &[], None, &[]).await.unwrap();
            t.check("a line of the renamed channel names it", kind, id, to_everyone()).await;
            t.check("no line names it", kind, lost, to_the_uploader()).await;
            t.run("UPDATE groups SET public = false WHERE name = $1").await;
            t.check("the group is private", kind, id, to_members()).await;
            t.run("UPDATE groups SET public = true WHERE name = $1").await;
            t.keep_to_staff(&old).await;
            t.check("the renamed channel is limited", kind, id, to_the_role()).await;
            t.run("INSERT INTO channels (server, name, created_at) VALUES ($1, 'clips', now() + interval '1 second')").await;
            t.check("a newer channel has the old name", kind, lost, to_the_uploader()).await;
            t.run("DELETE FROM channels WHERE server = $1 AND name = 'clips'").await;
            t.run("INSERT INTO channels (server, name, created_at) VALUES ($1, 'clips', now() - interval '1 hour')").await;
        }
        let card = t.posted(Kind::Image, "gone").await;
        t.check("no card names it", Kind::Image, card, to_the_uploader()).await;
        sqlx::query("INSERT INTO chat_embeds (channel, line_id, embed) VALUES ($1, '1-0', $2)")
            .bind(format!("{}/general", t.group))
            .bind(serde_json::json!({ "url": "https://example.com", "image": { "id": card.to_string() } }))
            .execute(&t.db)
            .await
            .unwrap();
        t.check("a link card names it", Kind::Image, card, to_everyone()).await;
        t.done().await;
    }

    #[tokio::test]
    #[ignore]
    async fn media_with_no_channel_known_go_by_what_still_shows_them() {
        let t = town("nck").await;
        let now = chrono::Utc::now().timestamp_millis();
        let later = now + 86_400_000;
        for (i, kind) in KINDS.into_iter().enumerate() {
            let line = |at: i64, n: usize| format!("{at}-{}", i * 10 + n);
            t.run("INSERT INTO channels (server, name, lines_key) VALUES ($1, 'lost', $1 || '/lost~' || gen_random_uuid())").await;
            let bare = t.posted(kind, "lost").await;
            let aside = t.deleted(kind, "lost", &line(now, 0)).await;
            let shown = t.posted(kind, "lost").await;
            let inside = t.posted(kind, "lost").await;
            let pinned = t.posted(kind, "lost").await;
            t.run("DELETE FROM channels WHERE server = $1 AND name = 'lost'").await;
            t.check("nothing shows it", kind, bare, to_the_uploader()).await;
            t.check("nor what was set aside", kind, aside, to_the_uploader()).await;

            t.line("general", &line(later, 1), kind, shown).await;
            t.check("a line shows it", kind, shown, to_members()).await;
            t.line("staff", &line(later, 2), kind, inside).await;
            t.check("a line kept to a role shows it", kind, inside, to_the_role_inside()).await;
            t.delete("general", &line(later, 1), &[(kind, &shown.to_string())]).await;
            t.check("that line is deleted", kind, shown, to_members()).await;
            t.delete("staff", &line(later, 2), &[(kind, &inside.to_string())]).await;
            t.check("and the one kept to a role", kind, inside, to_the_role_inside()).await;

            t.line("general", &line(later, 3), kind, pinned).await;
            let key = t.key("general").await;
            let kept = crate::history::line_at(&t.db, &mut crate::test_state(t.db.clone(), crate::shield::Config::from_vars(|_| None)).await.redis, &key, &line(later, 3)).await.unwrap().expect("a line");
            sqlx::query("INSERT INTO channel_pins (server, channel, message_id, line) VALUES ($1, 'general', $2, $3)").bind(&t.group).bind(line(later, 3)).bind(serde_json::to_value(&kept).unwrap()).execute(&t.db).await.unwrap();
            sqlx::query("DELETE FROM chat_lines WHERE channel = $1 AND id = $2").bind(&key).bind(line(later, 3)).execute(&t.db).await.unwrap();
            t.check("only a pin shows it", kind, pinned, to_members()).await;
            t.run("DELETE FROM channel_pins WHERE server = $1").await;
            t.check("the pin is gone", kind, pinned, to_the_uploader()).await;
        }
        let card = t.posted(Kind::Image, "nowhere").await;
        t.card("general", "1-0", card).await;
        sqlx::query("UPDATE chat_embeds SET created_at = now() + interval '1 day' WHERE channel = $1").bind(t.key("general").await).execute(&t.db).await.unwrap();
        t.check("a link card shows it", Kind::Image, card, to_members()).await;
        sqlx::query("UPDATE chat_embeds SET hidden = true WHERE channel = $1").bind(t.key("general").await).execute(&t.db).await.unwrap();
        t.check("a hidden link card does not", Kind::Image, card, to_the_uploader()).await;
        t.done().await;
    }

    #[tokio::test]
    #[ignore]
    async fn a_new_group_under_an_old_name_starts_with_no_media() {
        let t = town("ngo").await;
        for kind in KINDS {
            let gone = t.posted(kind, "clips").await;
            t.delete_channel("clips").await;
            let there = t.posted(kind, "general").await;
            t.check("a deleted open channel", kind, gone, to_members()).await;
            let mut tx = t.db.begin().await.unwrap();
            assert!(crate::groups::delete_in(&mut tx, &t.group, false).await.unwrap().is_some());
            tx.commit().await.unwrap();
            t.run("INSERT INTO groups (name, badge, color, public) VALUES ($1, 'TWN', '#5865f2', true)").await;
            for channel in ["general", "clips"] {
                sqlx::query("INSERT INTO channels (server, name, home, lines_key) VALUES ($1, $2, $2 = 'general', $1 || '/' || $2 || '~' || gen_random_uuid())").bind(&t.group).bind(channel).execute(&t.db).await.unwrap();
            }
            for who in ["poster", "member", "staff"] {
                sqlx::query("INSERT INTO memberships (name, group_name, user_id) SELECT name, $1, id FROM users WHERE id = $2").bind(&t.group).bind(t.people[who]).execute(&t.db).await.unwrap();
            }
            t.check("a group with the old name, a channel deleted before", kind, gone, to_the_uploader()).await;
            t.check("and one that went with the group", kind, there, to_the_uploader()).await;
        }
        t.done().await;
    }

    #[tokio::test]
    #[ignore]
    async fn a_visitors_answer_is_never_kept_and_the_content_rules_hold() {
        let t = town("ans").await;
        let s = crate::test_state(t.db.clone(), crate::shield::Config::from_vars(|_| None)).await;
        let app = axum::Router::new().merge(crate::chat_images::routes()).merge(crate::chat_videos::routes()).merge(crate::chat_audio::routes()).with_state(s);
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        tokio::spawn(async move { axum::serve(listener, app).await });
        let ask = |kind: Kind, id: Uuid, query: &'static str| {
            let url = format!("{base}/api/{}/{id}{query}", kind.route());
            async move {
                let res = reqwest::Client::new().get(url).header(header::IF_NONE_MATCH, "*").header(header::RANGE, "bytes=999999-").send().await.unwrap();
                let cache = res.headers().get(header::CACHE_CONTROL).map(|v| v.to_str().unwrap().to_owned()).unwrap_or_default();
                (res.status().as_u16(), cache, res.text().await.unwrap())
            }
        };
        for kind in KINDS {
            let id = t.posted(kind, "general").await;
            if kind == Kind::Image {
                sqlx::query("UPDATE chat_images SET width = 1, height = 1 WHERE id = $1").bind(id).execute(&t.db).await.unwrap();
            }
            let (status, cache, _) = ask(kind, id, "").await;
            assert_eq!((status, cache.as_str()), (if kind == Kind::Image { 304 } else { 416 }, PRIVATE_CACHE), "{kind:?} got past every rule");
            t.run("UPDATE groups SET public = false WHERE name = $1").await;
            assert_eq!(ask(kind, id, "").await.0, 401, "{kind:?} closes at once");
            t.run("UPDATE groups SET public = true WHERE name = $1").await;
            remember_removed(&t.db, kind, id, None).await.unwrap();
            assert_eq!(ask(kind, id, "").await.0, 410, "{kind:?} taken down");
            sqlx::query("DELETE FROM media_removed WHERE id = $1").bind(id).execute(&t.db).await.unwrap();
        }
        let id = t.posted(Kind::Image, "general").await;
        sqlx::query("UPDATE chat_images SET graphic = true, width = 1, height = 1 WHERE id = $1").bind(id).execute(&t.db).await.unwrap();
        assert_eq!(ask(Kind::Image, id, "").await.0, 409, "graphic is covered first");
        assert_eq!(ask(Kind::Image, id, "?show=1").await.0, 304);
        sqlx::query("UPDATE chat_images SET graphic = false, nsfw = true WHERE id = $1").bind(id).execute(&t.db).await.unwrap();
        let (status, _, said) = ask(Kind::Image, id, "?show=1").await;
        assert!(status == 403 && said.contains("hidden"), "{status} {said}");
        t.run("UPDATE groups SET adult_content = true WHERE name = $1").await;
        let (status, _, said) = ask(Kind::Image, id, "?show=1").await;
        assert!(status == 403 && said.contains("nsfw. join to see"), "{status} {said}");
        t.done().await;
    }

    #[tokio::test]
    #[ignore]
    async fn a_picture_everybody_may_see_is_kept_the_same_for_all_and_no_other_is_kept_for_anybody() {
        let t = town("kpt").await;
        let mut s = crate::test_state(t.db.clone(), crate::shield::Config::from_vars(|_| None)).await;
        let account = |who: &str| crate::auth::Account { id: t.people[who], name: format!("{}-{who}", t.group) };
        s.admins = vec![account("admin")];
        let mut cookies = vec![("visitor", String::new())];
        for who in ["member", "poster", "admin"] {
            cookies.push((who, format!("login={}", crate::auth::open_login(&t.db, &account(who)).await.unwrap())));
        }
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        tokio::spawn(async move { axum::serve(listener, crate::chat_images::routes().with_state(s)).await });
        let all = |path: String| {
            let (base, cookies) = (base.clone(), cookies.clone());
            async move {
                let mut out = Vec::new();
                for (who, cookie) in cookies {
                    let res = reqwest::Client::new().get(format!("{base}/api/chat-images/{path}")).header(header::COOKIE, cookie).header(header::IF_NONE_MATCH, "*").send().await.unwrap();
                    let kept = res.headers().get(header::CACHE_CONTROL).is_some_and(|v| v == CHAT_MEDIA_CACHE);
                    assert!(kept || res.headers().get(header::CACHE_CONTROL).is_none_or(|v| v == PRIVATE_CACHE), "{who}: {:?}", res.headers());
                    out.push((who, res.status().as_u16(), kept));
                }
                out
            }
        };
        let everybody = |status: u16, kept: bool| vec![("visitor", status, kept), ("member", status, kept), ("poster", status, kept), ("admin", status, kept)];
        let sized = |id: Uuid| sqlx::query("UPDATE chat_images SET width = 1, height = 1 WHERE id = $1").bind(id).execute(&t.db);
        let set = |id: Uuid, what: &'static str| {
            let db = t.db.clone();
            async move { sqlx::query(&format!("UPDATE chat_images SET {what} WHERE id = $1")).bind(id).execute(&db).await.unwrap() }
        };

        let id = upload(&t.db, Kind::Image, t.people["poster"]).await;
        sized(id).await.unwrap();
        assert_eq!(all(id.to_string()).await, [("visitor", 401, false), ("member", 403, false), ("poster", 304, false), ("admin", 403, false)], "not posted yet");

        set(id, "posted_kind = 'public', posted_at = now()").await;
        assert_eq!(all(id.to_string()).await, everybody(304, true), "on a board");
        for side in crate::chat_images::THUMB_SIDES {
            assert_eq!(all(format!("{id}?thumb={side}")).await, everybody(304, true), "its small picture {side}");
        }
        assert_eq!(all(format!("{id}?show=1")).await, everybody(304, false), "asked with the cover off");
        assert_eq!(all(format!("{id}?x=1")).await, everybody(304, false), "another address of it");
        assert_eq!(all(id.simple().to_string()).await, everybody(304, false), "another spelling of the id");

        for covered in ["graphic", "nsfw"] {
            set(id, if covered == "nsfw" { "nsfw = true, graphic = false" } else { "graphic = true" }).await;
            for asked in [id.to_string(), format!("{id}?show=1"), format!("{id}?thumb=160"), format!("{id}?thumb=816&show=1")] {
                assert_eq!(all(asked.clone()).await, everybody(200, false), "{covered} on no board that takes it: {asked}");
            }
        }
        set(id, "nsfw = false").await;
        assert_eq!(all(id.to_string()).await, everybody(304, true), "plain again");

        remember_removed(&t.db, Kind::Image, id, None).await.unwrap();
        for path in [id.to_string(), format!("{id}?thumb=160"), format!("{id}?thumb=816"), format!("{id}?show=1")] {
            assert_eq!(all(path).await, everybody(410, false), "taken down");
        }
        sqlx::query("DELETE FROM media_removed WHERE id = $1").bind(id).execute(&t.db).await.unwrap();

        let open = t.posted(Kind::Image, "general").await;
        sized(open).await.unwrap();
        assert_eq!(all(open.to_string()).await, everybody(304, false), "a public group");
        set(open, "nsfw = true").await;
        assert_eq!(all(format!("{open}?show=1")).await, [("visitor", 403, false), ("member", 403, false), ("poster", 304, false), ("admin", 304, false)], "hidden in a group");
        t.run("UPDATE groups SET public = false WHERE name = $1").await;
        let private = t.posted(Kind::Image, "general").await;
        sized(private).await.unwrap();
        assert_eq!(all(private.to_string()).await, [("visitor", 401, false), ("member", 304, false), ("poster", 304, false), ("admin", 403, false)], "a private group");

        let dm = upload(&t.db, Kind::Image, t.people["poster"]).await;
        sized(dm).await.unwrap();
        mark_posted(&t.db, Kind::Image, &[&dm.to_string()], &Place::dm(t.people["poster"], t.people["member"])).await.unwrap();
        assert_eq!(all(dm.to_string()).await, [("visitor", 401, false), ("member", 304, false), ("poster", 304, false), ("admin", 403, false)], "a direct message");
        t.done().await;
    }

    #[tokio::test]
    #[ignore]
    async fn a_public_file_is_answered_by_one_short_question() {
        let t = town("one").await;
        for kind in KINDS {
            let id = upload(&t.db, kind, t.people["poster"]).await;
            sqlx::query(&format!("UPDATE {} SET posted_kind = 'public', posted_at = now() WHERE id = $1", kind.table())).bind(id).execute(&t.db).await.unwrap();
            let line = crate::db_pool::options().max_connections(1).connect(&std::env::var("TEST_DATABASE_URL").unwrap()).await.unwrap();
            for (who, admin) in [(None, false), (Some(t.people["stranger"]), false), (Some(t.people["admin"]), true)] {
                assert_eq!(access(&line, kind, id, who, admin).await.unwrap(), Some(Access::Public), "{kind:?}");
            }
            let asked: Vec<(String, i64)> = sqlx::query_as("SELECT statement, generic_plans + custom_plans FROM pg_prepared_statements WHERE strpos(statement, 'pg_prepared_statements') = 0").fetch_all(&line).await.unwrap();
            assert_eq!(asked.iter().map(|(_, times)| times).sum::<i64>(), 3, "{kind:?}: one question for each of three visits");
            for (sql, _) in asked {
                assert!(sql.len() < 300 && !sql.contains("memberships"), "{kind:?}: the long question of {} letters was asked", sql.len());
            }
            line.close().await;
        }
        t.done().await;
    }

    #[tokio::test]
    #[ignore]
    async fn every_file_answers_every_visitor_by_the_same_rule() {
        const WHO: [&str; 9] = ["nobody", "stranger", "former", "banned", "member", "staff", "owner", "poster", "admin"];
        const SEEN: (u16, &str, &str) = (200, "", PRIVATE_CACHE);
        const KEPT: (u16, &str, &str) = (200, "", CHAT_MEDIA_CACHE);
        const LOG_IN: (u16, &str, &str) = (401, "log in to see this", "");
        const NOT_YOURS: (u16, &str, &str) = (403, "not yours to see", "");
        const BANNED: (u16, &str, &str) = (403, "you are banned", "");
        const ADULT: (u16, &str, &str) = (403, "nsfw. join to see", "");
        const REMOVED: (u16, &str, &str) = (410, "removed", "");

        let mut t = town("tbl").await;
        for who in ["former", "owner"] {
            let id = crate::auth::tests::row(&t.db, &format!("{}-{who}", t.group), Some("h")).await;
            t.people.insert(who, id);
            sqlx::query("INSERT INTO memberships (name, group_name, user_id, owner) SELECT name, $1, id, $3 FROM users WHERE id = $2").bind(&t.group).bind(id).bind(who == "owner").execute(&t.db).await.unwrap();
        }
        sqlx::query("INSERT INTO role_members (role_id, user_id) SELECT id, $2 FROM roles WHERE group_name = $1").bind(&t.group).bind(t.people["former"]).execute(&t.db).await.unwrap();
        sqlx::query("DELETE FROM memberships WHERE user_id = $1").bind(t.people["former"]).execute(&t.db).await.unwrap();

        let account = |who: &str| crate::auth::Account { id: t.people[who], name: format!("{}-{who}", t.group) };
        let mut s = crate::test_state(t.db.clone(), crate::shield::Config::from_vars(|_| None)).await;
        s.admins = vec![account("admin")];
        let mut cookies = std::collections::HashMap::from([("nobody", String::new())]);
        for who in &WHO[1..] {
            cookies.insert(*who, format!("login={}", crate::auth::open_login(&t.db, &account(who)).await.unwrap()));
        }
        let app = axum::Router::new().merge(crate::chat_images::routes()).merge(crate::chat_videos::routes()).merge(crate::chat_audio::routes()).with_state(s);
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        tokio::spawn(async move { axum::serve(listener, app).await });
        let http = reqwest::Client::new();
        let check = |when: &'static str, kind: Kind, id: Uuid, want: [(u16, &'static str, &'static str); 9]| {
            let (base, http, cookies) = (base.clone(), http.clone(), cookies.clone());
            async move {
                for (who, (status, body, cache)) in WHO.into_iter().zip(want) {
                    let at = format!("{when}: {kind:?} to {who}");
                    let res = http.get(format!("{base}/api/{}/{id}", kind.route())).header(header::COOKIE, &cookies[who]).header(header::IF_NONE_MATCH, "*").header(header::RANGE, "bytes=999999-").send().await.unwrap();
                    let text = |name: header::HeaderName| res.headers().get(name).map(|v| v.to_str().unwrap().to_owned()).unwrap_or_default();
                    let (tag, kept, range) = (text(header::ETAG), text(header::CACHE_CONTROL), text(header::CONTENT_RANGE));
                    let got = res.status().as_u16();
                    let said = res.text().await.unwrap();
                    if status != 200 {
                        assert_eq!((got, kept.as_str(), tag.as_str()), (status, cache, ""), "{at}");
                        assert!(said.contains(body), "{at}: {said}");
                    } else if kind == Kind::Image {
                        let want = etag_of(&crate::chat_images::key_of(id, "image/webp"));
                        assert_eq!((got, kept.as_str(), tag.as_str(), said.as_str()), (304, cache, want.to_str().unwrap(), ""), "{at}");
                    } else {
                        assert_eq!((got, kept.as_str(), range.as_str(), said.as_str()), (416, PRIVATE_CACHE, "bytes */1", ""), "{at}");
                    }
                }
            }
        };
        let run = |sql: String, id: Uuid| {
            let db = t.db.clone();
            async move { sqlx::query(&sql).bind(id).execute(&db).await.unwrap() }
        };

        for kind in KINDS {
            let table = kind.table();
            let missing = match kind {
                Kind::Image => "no such picture",
                Kind::Video => "no such video",
                _ => "no such voice message",
            };
            let plain = async || {
                let id = upload(&t.db, kind, t.people["poster"]).await;
                if kind == Kind::Image {
                    run("UPDATE chat_images SET width = 1, height = 1 WHERE id = $1".into(), id).await;
                }
                id
            };
            let in_channel = async |channel: &str| {
                let id = plain().await;
                mark_posted(&t.db, kind, &[&id.to_string()], &Place::group(&t.key(channel).await, &t.group)).await.unwrap();
                id
            };
            let missing = [(404, missing, ""); 9];

            let public = plain().await;
            check("not posted", kind, public, [LOG_IN, NOT_YOURS, NOT_YOURS, NOT_YOURS, NOT_YOURS, NOT_YOURS, NOT_YOURS, SEEN, NOT_YOURS]).await;
            run(format!("UPDATE {table} SET posted_kind = 'public', posted_at = now() WHERE id = $1"), public).await;
            check("public", kind, public, [KEPT; 9]).await;
            if kind == Kind::Image {
                run("UPDATE chat_images SET graphic = true WHERE id = $1".into(), public).await;
                for who in WHO {
                    let res = http.get(format!("{base}/api/chat-images/{public}")).header(header::COOKIE, &cookies[who]).header(header::IF_NONE_MATCH, "*").send().await.unwrap();
                    let (got, kept, tag) = (res.status().as_u16(), res.headers()[header::CACHE_CONTROL].clone(), res.headers().get(header::ETAG).cloned());
                    assert_eq!((got, kept.to_str().unwrap(), tag), (200, PRIVATE_CACHE, None), "flagged, on no board: {who}");
                    assert!(res.text().await.unwrap().contains(crate::board_nsfw::OOPS), "flagged, on no board: {who}");
                }
                run("UPDATE chat_images SET graphic = false WHERE id = $1".into(), public).await;
            }
            run(format!("UPDATE {table} SET posted_at = NULL WHERE id = $1"), public).await;
            check("public, not to be shown", kind, public, missing).await;
            run(format!("UPDATE {table} SET posted_at = now() WHERE id = $1"), public).await;
            remember_removed(&t.db, kind, public, None).await.unwrap();
            check("public, removed", kind, public, [REMOVED; 9]).await;
            run(format!("DELETE FROM {table} WHERE id = $1"), public).await;
            check("removed, its row gone", kind, public, [REMOVED; 9]).await;
            run("DELETE FROM media_removed WHERE id = $1".into(), public).await;
            check("missing", kind, public, missing).await;

            let (open, role) = (in_channel("general").await, in_channel("staff").await);
            let to_the_role = [LOG_IN, NOT_YOURS, NOT_YOURS, NOT_YOURS, NOT_YOURS, SEEN, SEEN, SEEN];
            let with_admin = |admin| {
                let mut all = [admin; 9];
                all[..8].copy_from_slice(&to_the_role);
                all
            };
            check("an open group", kind, open, [SEEN, SEEN, SEEN, BANNED, SEEN, SEEN, SEEN, SEEN, SEEN]).await;
            check("a channel of a role", kind, role, with_admin(SEEN)).await;
            t.run("UPDATE groups SET adult_content = true WHERE name = $1").await;
            check("an adult group", kind, open, [ADULT, ADULT, ADULT, BANNED, SEEN, SEEN, SEEN, SEEN, SEEN]).await;
            t.run("UPDATE groups SET adult_content = false, public = false WHERE name = $1").await;
            let to_members = [LOG_IN, NOT_YOURS, NOT_YOURS, NOT_YOURS, SEEN, SEEN, SEEN, SEEN, NOT_YOURS];
            check("a private group", kind, open, to_members).await;
            check("a channel of a role in a private group", kind, role, with_admin(NOT_YOURS)).await;
            remember_removed(&t.db, kind, open, None).await.unwrap();
            check("removed in a private group", kind, open, to_members.map(|a| if a == SEEN { REMOVED } else { a })).await;
            run("DELETE FROM media_removed WHERE id = $1".into(), open).await;
            run(format!("UPDATE {table} SET posted_at = NULL WHERE id = $1"), open).await;
            check("a group, not to be shown", kind, open, missing).await;
            t.run("UPDATE groups SET public = true WHERE name = $1").await;

            let dm = plain().await;
            mark_posted(&t.db, kind, &[&dm.to_string()], &Place::dm(t.people["poster"], t.people["member"])).await.unwrap();
            check("a direct message", kind, dm, [LOG_IN, NOT_YOURS, NOT_YOURS, NOT_YOURS, SEEN, NOT_YOURS, NOT_YOURS, SEEN, NOT_YOURS]).await;
        }
        t.done().await;
    }

    #[tokio::test]
    #[ignore]
    async fn a_file_that_changes_while_it_is_asked_for_goes_by_the_new_rule() {
        use crate::auth::tests::{test_db, until_waiting_on};

        let t = town("chg").await;
        let other = test_db().await;
        for kind in KINDS {
            let table = kind.table();
            let public = format!("UPDATE {table} SET posted_kind = 'public', posted_at = now() WHERE id = $1 AND $2 <> ''");
            let posted = format!("UPDATE {table} SET posted_kind = 'group', posted_group = $2, posted_channel = $2 || '/staff', posted_at = now() WHERE id = $1");
            let put_away = format!("UPDATE {table} SET posted_at = NULL WHERE id = $1 AND $2 <> ''");
            let gone = format!("DELETE FROM {table} WHERE id = $1 AND $2 <> ''");
            let closed = "UPDATE groups SET public = false WHERE name = $2 AND $1 <> gen_random_uuid()";
            let kept = "INSERT INTO channel_roles (server, channel, role_id) SELECT $2, 'general', id FROM roles WHERE group_name = $2 AND $1 <> gen_random_uuid()";
            let cases: [(&str, bool, &str, &str, Option<Access>); 9] = [
                ("put on a board", false, &public, "nobody", Some(Access::Public)),
                ("posted for a role", false, &posted, "nobody", Some(Access::LogIn)),
                ("posted for a role", false, &posted, "member", Some(Access::Refused)),
                ("posted for a role", false, &posted, "staff", Some(Access::Private)),
                ("put away", true, &put_away, "member", None),
                ("deleted", true, &gone, "member", None),
                ("its group closed", true, closed, "nobody", Some(Access::LogIn)),
                ("its group closed", true, closed, "stranger", Some(Access::Refused)),
                ("its channel kept to a role", true, kept, "member", Some(Access::Refused)),
            ];
            for (what, in_group, change, who, want) in cases {
                let id = if in_group { t.posted(kind, "general").await } else { upload(&t.db, kind, t.people["poster"]).await };
                let mut held = other.begin().await.unwrap();
                let pid: i32 = sqlx::query_scalar("SELECT pg_backend_pid()").fetch_one(&mut *held).await.unwrap();
                sqlx::query("LOCK TABLE deleted_channels IN ACCESS EXCLUSIVE MODE").execute(&mut *held).await.unwrap();
                let (got, ()) = tokio::join!(access(&t.db, kind, id, t.people.get(who).copied(), false), async {
                    until_waiting_on(&other, pid).await;
                    let changed = sqlx::query(change).bind(id).bind(&t.group).execute(&mut *held).await.unwrap().rows_affected();
                    assert_eq!(changed, 1, "{what}: {kind:?}");
                    held.commit().await.unwrap();
                });
                assert_eq!(got.unwrap(), want, "{what}: {kind:?} to {who}");
                t.run("UPDATE groups SET public = true WHERE name = $1").await;
                t.run("DELETE FROM channel_roles WHERE server = $1 AND channel = 'general'").await;
            }
        }
        t.done().await;
    }

    #[tokio::test]
    #[ignore]
    async fn a_poster_taken_down_leaves_its_video_without_one() {
        use crate::auth::tests::{row, test_db};

        let pool = test_db().await;
        let alice = row(&pool, &format!("alice-v{}", std::process::id()), Some("h")).await;
        let video = upload(&pool, Kind::Video, alice).await;
        let poster: Uuid = sqlx::query_scalar("SELECT poster FROM chat_videos WHERE id = $1").bind(video).fetch_one(&pool).await.unwrap();
        remember_removed(&pool, Kind::Image, poster, Some(alice)).await.unwrap();
        sqlx::query("DELETE FROM chat_images WHERE id = $1").bind(poster).execute(&pool).await.unwrap();
        let left: Option<Uuid> = sqlx::query_scalar("SELECT poster FROM chat_videos WHERE id = $1").bind(video).fetch_one(&pool).await.unwrap();
        assert_eq!(left, None);
        assert_eq!(missing(&pool, Kind::Image, poster).await.0, StatusCode::GONE);
        assert_eq!(missing(&pool, Kind::Image, Uuid::from_u128(rand::random())).await.0, StatusCode::NOT_FOUND);
        assert_eq!(crate::chat_videos::video_of(&pool, &video.to_string()).await.unwrap(), None, "a video with no poster cannot go on a line");

        let sized = upload(&pool, Kind::Video, alice).await;
        sqlx::query("UPDATE chat_videos SET width = 720, height = 1280 WHERE id = $1").bind(sized).execute(&pool).await.unwrap();
        let got = crate::chat_videos::video_of(&pool, &sized.to_string()).await.unwrap().expect("a video with a poster");
        assert_eq!((got.duration_ms, got.width, got.height, got.bytes), (Some(1000), Some(720), Some(1280), Some(1)));
        let plain = upload(&pool, Kind::Video, alice).await;
        let got = crate::chat_videos::video_of(&pool, &plain.to_string()).await.unwrap().expect("a video with a poster");
        assert_eq!((got.width, got.height), (None, None), "an old row has no size");
    }

    #[tokio::test]
    #[ignore]
    async fn a_take_down_of_a_thread_lead_marks_it_removed_and_unlists_loose_media() {
        use crate::auth::tests::{row, test_db};

        let pool = test_db().await;
        let run = std::process::id();
        let who = row(&pool, &format!("unlist{run}"), None).await;
        let board: Uuid = sqlx::query_scalar("INSERT INTO boards (slug, name, hue, slot_cap, bump_limit, post_max, position) VALUES ($1, $1, 1, 10, 10, 100, 991) RETURNING id")
            .bind(format!("ul{run}"))
            .fetch_one(&pool)
            .await
            .unwrap();
        let thread: Uuid = sqlx::query_scalar("INSERT INTO board_threads (board_id, slug, subject, poster_hash, bump_limit, auto_archive) VALUES ($1, 'kept', 'kept', '\x01', 10, true) RETURNING id")
            .bind(board)
            .fetch_one(&pool)
            .await
            .unwrap();
        sqlx::query("INSERT INTO board_anons (thread_id, poster_hash, anon) VALUES ($1, '\x01', 'a1')").bind(thread).execute(&pool).await.unwrap();
        let first = upload(&pool, Kind::Image, who).await;
        let second = upload(&pool, Kind::Image, who).await;
        let audio = upload(&pool, Kind::Audio, who).await;
        let post: Uuid = sqlx::query_scalar("INSERT INTO board_posts (thread_id, author_id, poster_hash, anon, is_op, body, image_id, audio_id) VALUES ($1, $2, '\x01', 'a1', true, 'kept', $3, $4) RETURNING id")
            .bind(thread)
            .bind(who)
            .bind(first)
            .bind(audio)
            .fetch_one(&pool)
            .await
            .unwrap();
        for (position, image) in [first, second].into_iter().enumerate() {
            sqlx::query("INSERT INTO board_post_images (post_id, image_id, position) VALUES ($1, $2, $3)").bind(post).bind(image).bind(position as i16).execute(&pool).await.unwrap();
        }
        let removed = |id: Uuid| {
            let pool = pool.clone();
            async move { sqlx::query_scalar::<_, bool>("SELECT EXISTS (SELECT 1 FROM media_removed WHERE id = $1)").bind(id).fetch_one(&pool).await.unwrap() }
        };
        let there = |table: &'static str, id: Uuid| {
            let pool = pool.clone();
            async move { sqlx::query_scalar::<_, bool>(&format!("SELECT EXISTS (SELECT 1 FROM {table} WHERE id = $1)")).bind(id).fetch_one(&pool).await.unwrap() }
        };

        assert!(crate::chat_images::shown_facts(&pool, first).await.unwrap().is_some());
        for (kind, id) in [(Kind::Image, first), (Kind::Image, second), (Kind::Audio, audio)] {
            assert!(on_a_board(&pool, kind, id).await.unwrap(), "{kind:?}");
            assert_eq!(unlist(&pool, kind, id, who).await.unwrap(), Unlisted::KeptForABoard, "{kind:?}");
            assert!(there(kind.table(), id).await, "{kind:?} row stays for the post");
            assert!(removed(id).await, "{kind:?} marked removed");
            assert_eq!(missing(&pool, kind, id).await.0, StatusCode::GONE);
            assert_eq!(unlist(&pool, kind, id, who).await.unwrap(), Unlisted::KeptForABoard, "{kind:?} twice is fine");
        }
        assert!(crate::chat_images::shown_facts(&pool, first).await.unwrap().is_none(), "a removed lead picture is not served");
        assert!(crate::chat_images::shown_facts(&pool, second).await.unwrap().is_none());
        let still: (Option<Uuid>, Option<Uuid>, bool) = sqlx::query_as("SELECT image_id, audio_id, is_op FROM board_posts WHERE id = $1").bind(post).fetch_one(&pool).await.unwrap();
        assert_eq!(still, (Some(first), Some(audio), true), "the thread's first post is left whole");

        let loose_image = upload(&pool, Kind::Image, who).await;
        let loose_audio = upload(&pool, Kind::Audio, who).await;
        for (kind, id) in [(Kind::Image, loose_image), (Kind::Audio, loose_audio)] {
            assert!(!on_a_board(&pool, kind, id).await.unwrap());
            assert_eq!(unlist(&pool, kind, id, who).await.unwrap(), Unlisted::Gone);
            assert!(!there(kind.table(), id).await, "{kind:?} gone");
            assert!(removed(id).await, "{kind:?} marked removed");
        }

        sqlx::query("DELETE FROM board_post_images WHERE post_id = $1").bind(post).execute(&pool).await.unwrap();
        sqlx::query("DELETE FROM board_posts WHERE id = $1").bind(post).execute(&pool).await.unwrap();
        sqlx::query("DELETE FROM board_anons WHERE thread_id = $1").bind(thread).execute(&pool).await.unwrap();
        sqlx::query("DELETE FROM board_threads WHERE id = $1").bind(thread).execute(&pool).await.unwrap();
        sqlx::query("DELETE FROM boards WHERE id = $1").bind(board).execute(&pool).await.unwrap();
        sqlx::query("DELETE FROM chat_images WHERE id = ANY($1)").bind(vec![first, second]).execute(&pool).await.unwrap();
        sqlx::query("DELETE FROM chat_audio WHERE id = $1").bind(audio).execute(&pool).await.unwrap();
        sqlx::query("DELETE FROM media_removed WHERE id = ANY($1)").bind(vec![loose_image, loose_audio, first, second, audio]).execute(&pool).await.unwrap();
        sqlx::query("DELETE FROM users WHERE id = $1").bind(who).execute(&pool).await.unwrap();
    }
    #[test]
    fn only_a_nonempty_v_is_a_version() {
        assert!(is_versioned(Some("v=1795128838")));
        assert!(is_versioned(Some("x=1&v=7")));
        assert!(!is_versioned(Some("v=")));
        assert!(!is_versioned(Some("vv=1")));
        assert!(!is_versioned(None));
    }

    #[test]
    fn a_versioned_picture_is_immutable_and_an_unversioned_one_keeps_a_day() {
        let picture = || Ok(([(header::CACHE_CONTROL, PUBLIC_CACHE)], "jpeg").into_response());
        assert_eq!(versioned_cache(picture(), Some("v=3")).unwrap().headers()[header::CACHE_CONTROL], VERSIONED_CACHE);
        assert_eq!(versioned_cache(picture(), None).unwrap().headers()[header::CACHE_CONTROL], PUBLIC_CACHE);
        let missing = versioned_cache(Err(ApiError::new(StatusCode::NOT_FOUND, "no picture")), Some("v=3")).unwrap_err().into_response();
        assert_eq!(missing.status(), StatusCode::NOT_FOUND);
        assert!(missing.headers().get(header::CACHE_CONTROL).is_none());
    }

    #[tokio::test]
    async fn only_signed_out_reads_are_marked_for_the_edge_cache() {
        use axum::middleware::{from_fn, map_response};
        use axum::routing::get;
        let app = axum::Router::new()
            .route("/profile", get(|| async { "profile" }).post(|| async { "posted" }).layer(from_fn(anon_public)))
            .route("/gone", get(|| async { StatusCode::NOT_FOUND }).layer(from_fn(anon_public)))
            .route("/cookie", get(|| async { ([(header::SET_COOKIE, "x=1")], "hi") }).layer(from_fn(anon_public)))
            .layer(map_response(no_store_by_default));
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        let http = reqwest::Client::new();
        let cc = |r: &reqwest::Response| r.headers()[header::CACHE_CONTROL].to_str().unwrap().to_owned();
        let anon = http.get(format!("http://{addr}/profile")).send().await.unwrap();
        assert_eq!(cc(&anon), ANON_EDGE_CACHE);
        assert_eq!(anon.headers()[header::VARY], "Cookie");
        let mine = http.get(format!("http://{addr}/profile")).header(header::COOKIE, "theme=dark; login=abc").send().await.unwrap();
        assert_eq!(cc(&mine), PRIVATE_CACHE);
        let bearer = http.get(format!("http://{addr}/profile")).header(header::AUTHORIZATION, "Bearer x").send().await.unwrap();
        assert_eq!(cc(&bearer), PRIVATE_CACHE);
        let other_cookie = http.get(format!("http://{addr}/profile")).header(header::COOKIE, "theme=dark").send().await.unwrap();
        assert_eq!(cc(&other_cookie), ANON_EDGE_CACHE);
        let posted = http.post(format!("http://{addr}/profile")).send().await.unwrap();
        assert_eq!(cc(&posted), PRIVATE_CACHE);
        let gone = http.get(format!("http://{addr}/gone")).send().await.unwrap();
        assert_eq!(cc(&gone), PRIVATE_CACHE);
        let cookie = http.get(format!("http://{addr}/cookie")).send().await.unwrap();
        assert_eq!(cc(&cookie), PRIVATE_CACHE);
    }

    #[tokio::test]
    async fn private_is_the_default_and_public_is_said_by_the_route() {
        use axum::middleware::map_response;
        use axum::routing::get;
        let app = axum::Router::new()
            .route("/private", get(|| async { "mine" }))
            .route("/public", get(|| async { "everyone's" }).layer(map_response(public_cache(EMOTE_LOOKUP_CACHE))))
            .route("/public-fails", get(|| async { StatusCode::BAD_REQUEST }).layer(map_response(public_cache(EMOTE_LOOKUP_CACHE))))
            .route("/picture", get(|| async { ([(header::CACHE_CONTROL, PUBLIC_CACHE)], "jpeg") }))
            .fallback(|| async { StatusCode::NOT_FOUND })
            .layer(map_response(no_store_by_default));
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        let http = reqwest::Client::new();
        for (path, want) in [
            ("/private", PRIVATE_CACHE),
            ("/public", EMOTE_LOOKUP_CACHE),
            ("/public-fails", PRIVATE_CACHE),
            ("/picture", PUBLIC_CACHE),
            ("/nowhere", PRIVATE_CACHE),
        ] {
            let res = http.get(format!("http://{addr}{path}")).send().await.unwrap();
            assert_eq!(res.headers()[header::CACHE_CONTROL], want, "{path}");
        }
        let posted = http.post(format!("http://{addr}/private")).send().await.unwrap();
        assert_eq!(posted.headers()[header::CACHE_CONTROL], PRIVATE_CACHE);
    }
}
