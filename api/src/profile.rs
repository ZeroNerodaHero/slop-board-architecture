use std::env;
use std::io::Cursor;
use std::sync::OnceLock;

use axum::body::Bytes;
use axum::extract::rejection::{BytesRejection, FailedToBufferBody, JsonRejection};
use axum::extract::{DefaultBodyLimit, RawQuery, State};
use axum::http::{header, HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, put};
use axum::{Json, Router};
use chrono::{DateTime, Utc};
use image::imageops::FilterType;
use image::metadata::Orientation;
use image::{DynamicImage, ImageDecoder, ImageFormat, ImageReader, Limits};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::PgPool;
use uuid::Uuid;

use crate::arriving::Arriving;
use crate::auth::{self, Me};
use crate::chat::clean_text;
use crate::moderate::{self, UploadKind};
use crate::pictures;
use crate::s3;
use crate::{ApiError, ApiResult, AppState, Name};

const MAX_AVATAR_BYTES: usize = 256 * 1024;
const AVATAR_CACHE: &str = "public, max-age=86400";
const JPEG_MAGIC: [u8; 3] = [0xFF, 0xD8, 0xFF];
const AVATAR_SIDE: u32 = 96;
const MAX_STORED_ANIMATED_AVATAR_BYTES: usize = 512 * 1024;
const AVATAR_MAX_SOURCE_SIDE: u32 = 8192;
const NOT_A_JPEG: &str = "not a jpeg";

pub(crate) struct Profile {
    pub(crate) name: String,
    pub(crate) bio: String,
    pub(crate) avatar: Option<i64>,
    pub(crate) verified: bool,
    pub(crate) oauth_verified: bool,
    pub(crate) has_page: bool,
    pub(crate) joined: Option<DateTime<Utc>>,
    pub(crate) socials: Socials,
    pub(crate) rev: i64,
}

type ProfileRow = (String, Option<i64>, bool, Option<DateTime<Utc>>, Value, i64, bool, bool);

pub(crate) async fn load_profile(db: &PgPool, name: &str) -> Result<Option<Profile>, sqlx::Error> {
    let row: Option<ProfileRow> = sqlx::query_as(concat!(
        "SELECT bio, (EXTRACT(EPOCH FROM avatar_at))::bigint, password_hash IS NOT NULL,
                CASE WHEN password_hash IS NOT NULL THEN created_at END, socials, profile_rev, ",
        crate::oauth::linked_sql!("users"),
        ", ",
        crate::about_blocks::has_page_sql!("users"),
        " FROM users WHERE name = $1",
    ))
    .bind(name)
    .fetch_optional(db)
    .await?;
    let Some((bio, avatar, verified, joined, socials, rev, oauth_verified, has_page)) = row.filter(|r| r.2) else {
        return Ok(None);
    };
    let socials = serde_json::from_value(socials).unwrap_or_default();
    let oauth_verified = oauth_verified && verified;
    Ok(Some(Profile { name: name.to_owned(), bio, avatar, verified, oauth_verified, has_page, joined, socials, rev }))
}

fn avatar_key(id: Uuid) -> String {
    format!("avatars/{id}.jpg")
}

fn picture(bytes: Vec<u8>) -> Response {
    ([(header::CONTENT_TYPE, pictures::mime_of(&bytes)), (header::CACHE_CONTROL, AVATAR_CACHE)], bytes).into_response()
}

fn no_picture() -> ApiError {
    ApiError::new(StatusCode::NOT_FOUND, "no picture")
}

fn picture_failed(name: &str, what: &str, err: String) -> ApiError {
    log::error!("s3 avatar {name}: {err}");
    ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, what)
}

async fn get_avatar(State(s): State<AppState>, Name(name): Name, RawQuery(q): RawQuery) -> Result<Response, ApiError> {
    crate::media::versioned_cache(avatar(&s, name).await, q.as_deref())
}

async fn avatar(s: &AppState, name: String) -> Result<Response, ApiError> {
    let name = auth::renamed_to(&s.db, &name).await?.unwrap_or(name);
    let id: Option<Uuid> = sqlx::query_scalar("SELECT id FROM users WHERE name = $1 AND (avatar_at IS NOT NULL OR custom_avatar_at IS NOT NULL)")
        .bind(&name)
        .fetch_optional(&s.db)
        .await?;
    let Some(id) = id else {
        return Err(no_picture());
    };
    match s3::get(&s.s3, &avatar_key(id)).await {
        Ok(Some(bytes)) => Ok(picture(bytes)),
        Ok(None) => Err(no_picture()),
        Err(e) => Err(picture_failed(&name, "could not load the picture", e)),
    }
}

pub(crate) fn picture_keys(id: Uuid) -> Vec<String> {
    vec![avatar_key(id)]
}

pub(crate) async fn drop_pictures(s: &AppState, keys: &[String]) {
    for key in keys {
        if let Err(e) = s3::delete(&s.s3, key).await {
            log::warn!("s3: could not drop {key}: {e}");
        }
    }
}

fn too_big() -> ApiError {
    ApiError::new(StatusCode::PAYLOAD_TOO_LARGE, "picture too big. 256 kb at most")
}

fn jpeg_body(body: Result<Bytes, BytesRejection>, max: usize, too_big: fn() -> ApiError) -> Result<Bytes, ApiError> {
    let body = match body {
        Ok(body) => body,
        Err(BytesRejection::FailedToBufferBody(FailedToBufferBody::LengthLimitError(_))) => return Err(too_big()),
        Err(_) => return Err(ApiError::new(StatusCode::BAD_REQUEST, "bad body")),
    };
    if body.len() > max {
        return Err(too_big());
    }
    if !body.starts_with(&JPEG_MAGIC) {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "not a jpeg"));
    }
    Ok(body)
}

fn shrink_avatar(bytes: &[u8]) -> Result<Vec<u8>, &'static str> {
    let mut reader = ImageReader::with_format(Cursor::new(bytes), ImageFormat::Jpeg);
    let mut limits = Limits::default();
    limits.max_image_width = Some(AVATAR_MAX_SOURCE_SIDE);
    limits.max_image_height = Some(AVATAR_MAX_SOURCE_SIDE);
    limits.max_alloc = Some(128 * 1024 * 1024);
    reader.limits(limits);
    let mut decoder = reader.into_decoder().map_err(|_| NOT_A_JPEG)?;
    let orientation = decoder.orientation().unwrap_or(Orientation::NoTransforms);
    let mut img = DynamicImage::from_decoder(decoder).map_err(|_| NOT_A_JPEG)?;
    img.apply_orientation(orientation);
    let (w, h) = (img.width(), img.height());
    if w == 0 || h == 0 {
        return Err(NOT_A_JPEG);
    }
    let side = w.min(h);
    let square = img.crop_imm((w - side) / 2, (h - side) / 2, side, side);
    let drawn = DynamicImage::ImageRgb8(square.resize_exact(AVATAR_SIDE, AVATAR_SIDE, FilterType::Lanczos3).to_rgb8());
    pictures::encode_still(&drawn).map_err(|_| NOT_A_JPEG)
}

async fn stored_avatar(body: Bytes) -> Result<Vec<u8>, ApiError> {
    crate::encoding::run(body, shrink_avatar).await?.map_err(|why| ApiError::new(StatusCode::BAD_REQUEST, why))
}

async fn put_avatar(
    State(s): State<AppState>,
    Name(name): Name,
    me: Me,
    headers: HeaderMap,
    mut file: Arriving,
) -> ApiResult {
    let id = file.once(async { Ok(auth::may_act_as(&name, &me)?.id) }).await?;
    let (file, _place) = file.counted(&id.to_string()).await?;
    let body = match file.all().await {
        Ok(body) if moderate::is_animated(&body) => pictures::store_animation(body, pictures::Fit::Square(AVATAR_SIDE), MAX_STORED_ANIMATED_AVATAR_BYTES).await?,
        body => {
            let body = jpeg_body(body, MAX_AVATAR_BYTES, too_big)?;
            stored_avatar(body).await?
        }
    };
    let ip = crate::ratelimit::forwarded_ip(&headers);
    let key = avatar_key(id);
    moderate::check(&s, moderate::Upload { kind: UploadKind::Avatar, who: Some(id), ip: ip.as_deref(), mime: pictures::WEBP, key: Some(&key), sha: None }, &body).await?;
    if let Err(e) = s3::put(&s.s3, &avatar_key(id), &body, pictures::WEBP).await {
        return Err(picture_failed(&name, "could not save the picture", e));
    }
    let (version, rev) = stamp_avatar(&s.db, id).await?;
    log::info!("{name}: new picture, {} bytes", body.len());
    Ok(Json(json!({ "name": name, "avatar": version, "rev": rev })))
}

async fn delete_avatar(
    State(s): State<AppState>,
    Name(name): Name,
    me: Me,
) -> Result<StatusCode, ApiError> {
    let id = auth::may_act_as(&name, &me)?.id;
    let version: Option<i64> = sqlx::query_scalar("SELECT (EXTRACT(EPOCH FROM COALESCE(avatar_at, custom_avatar_at)))::bigint FROM users WHERE name = $1")
        .bind(&name)
        .fetch_optional(&s.db)
        .await?
        .flatten();
    if let Err(e) = s3::delete(&s.s3, &avatar_key(id)).await {
        return Err(picture_failed(&name, "could not remove the picture", e));
    }
    sqlx::query("UPDATE users SET avatar_at = NULL, custom_avatar_at = NULL, profile_rev = profile_rev + 1, updated_at = now() WHERE id = $1")
        .bind(id)
        .execute(&s.db)
        .await?;
    let bare = format!("/api/users/{name}/avatar");
    let mut paths = vec![bare.clone()];
    paths.extend(version.map(|v| format!("{bare}?v={v}")));
    crate::cf_purge::purge(paths);
    Ok(StatusCode::NO_CONTENT)
}

async fn stamp_avatar(db: &PgPool, id: Uuid) -> Result<(i64, i64), sqlx::Error> {
    sqlx::query_as(
        "UPDATE users SET avatar_at = now(), custom_avatar_at = NULL, profile_rev = profile_rev + 1, updated_at = now() WHERE id = $1
         RETURNING (EXTRACT(EPOCH FROM avatar_at))::bigint, profile_rev",
    )
    .bind(id)
    .fetch_one(db)
    .await
}

#[derive(Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub(crate) enum AvatarUse {
    Generated,
    Custom,
}

#[derive(Deserialize)]
struct AvatarUseBody {
    #[serde(rename = "use")]
    pick: AvatarUse,
}

#[derive(Serialize, Debug, PartialEq, Eq)]
pub(crate) struct AvatarInUse {
    avatar: Option<i64>,
    custom_avatar: Option<i64>,
    avatar_generated: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    rev: Option<i64>,
}

pub(crate) async fn avatar_in_use(db: &PgPool, name: &str) -> Result<AvatarInUse, sqlx::Error> {
    let row: Option<(Option<i64>, Option<i64>, i64)> = sqlx::query_as(
        "SELECT (EXTRACT(EPOCH FROM avatar_at))::bigint, (EXTRACT(EPOCH FROM custom_avatar_at))::bigint, profile_rev FROM users WHERE name = $1",
    )
    .bind(name)
    .fetch_optional(db)
    .await?;
    let (avatar, kept, rev) = row.map_or((None, None, None), |(avatar, kept, rev)| (avatar, kept, Some(rev)));
    Ok(AvatarInUse { avatar, custom_avatar: avatar.or(kept), avatar_generated: kept.is_some(), rev })
}

pub(crate) async fn use_avatar(db: &PgPool, name: &str, pick: AvatarUse) -> Result<AvatarInUse, ApiError> {
    match pick {
        AvatarUse::Generated => {
            sqlx::query(
                "UPDATE users SET custom_avatar_at = avatar_at, avatar_at = NULL, profile_rev = profile_rev + 1, updated_at = now()
                 WHERE name = $1 AND avatar_at IS NOT NULL",
            )
            .bind(name)
            .execute(db)
            .await?;
        }
        AvatarUse::Custom => {
            sqlx::query(
                "UPDATE users SET avatar_at = custom_avatar_at, custom_avatar_at = NULL, profile_rev = profile_rev + 1, updated_at = now()
                 WHERE name = $1 AND custom_avatar_at IS NOT NULL",
            )
            .bind(name)
            .execute(db)
            .await?;
        }
    }
    let now = crate::db_pool::follow_up(|| avatar_in_use(db, name)).await?;
    if pick == AvatarUse::Custom && now.avatar.is_none() {
        return Err(ApiError::new(StatusCode::CONFLICT, "no picture to use. upload one first"));
    }
    Ok(now)
}

fn no_store(body: AvatarInUse) -> Response {
    ([(header::CACHE_CONTROL, "private, no-store")], Json(body)).into_response()
}

async fn get_avatar_use(State(s): State<AppState>, Name(name): Name, me: Me) -> Result<Response, ApiError> {
    auth::may_act_as(&name, &me)?;
    Ok(no_store(avatar_in_use(&s.db, &name).await?))
}

async fn put_avatar_use(
    State(s): State<AppState>,
    Name(name): Name,
    me: Me,
    body: Result<Json<AvatarUseBody>, JsonRejection>,
) -> Result<Response, ApiError> {
    auth::may_act_as(&name, &me)?;
    let Json(body) = body?;
    let now = use_avatar(&s.db, &name, body.pick).await?;
    log::info!("{name}: picture in use is {:?}", body.pick);
    Ok(no_store(now))
}

const MAX_LINKS: usize = 20;
const MAX_URL_CHARS: usize = 500;
const MAX_LABEL_CHARS: usize = 40;
const MAX_SOCIALS_BYTES: usize = 32 * 1024;

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Default)]
#[serde(rename_all = "lowercase")]
pub(crate) enum Layout {
    #[default]
    Row,
    Grid,
}

impl Layout {
    fn parse(raw: &str) -> Option<Layout> {
        match raw {
            "row" => Some(Layout::Row),
            "grid" => Some(Layout::Grid),
            _ => None,
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Default)]
#[serde(rename_all = "lowercase")]
pub(crate) enum Size {
    Small,
    #[default]
    Medium,
    Large,
}

impl Size {
    fn parse(raw: &str) -> Option<Size> {
        match raw {
            "small" => Some(Size::Small),
            "medium" => Some(Size::Medium),
            "large" => Some(Size::Large),
            _ => None,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Platform {
    Tiktok,
    Youtube,
    Twitch,
    Kick,
    Discord,
    Instagram,
    X,
    Threads,
    Bluesky,
    Facebook,
    Snapchat,
    Reddit,
    Github,
    Spotify,
    Soundcloud,
    Patreon,
    Telegram,
    Steam,
    Web,
}

const PLATFORMS: &[(Platform, &str)] = &[
    (Platform::Tiktok, "tiktok"),
    (Platform::Youtube, "youtube"),
    (Platform::Twitch, "twitch"),
    (Platform::Kick, "kick"),
    (Platform::Discord, "discord"),
    (Platform::Instagram, "instagram"),
    (Platform::X, "x"),
    (Platform::Threads, "threads"),
    (Platform::Bluesky, "bluesky"),
    (Platform::Facebook, "facebook"),
    (Platform::Snapchat, "snapchat"),
    (Platform::Reddit, "reddit"),
    (Platform::Github, "github"),
    (Platform::Spotify, "spotify"),
    (Platform::Soundcloud, "soundcloud"),
    (Platform::Patreon, "patreon"),
    (Platform::Telegram, "telegram"),
    (Platform::Steam, "steam"),
    (Platform::Web, "web"),
];

impl Platform {
    pub(crate) fn parse(raw: &str) -> Option<Platform> {
        PLATFORMS.iter().find(|(_, word)| *word == raw).map(|(kind, _)| *kind)
    }
    fn word(self) -> &'static str {
        PLATFORMS.iter().find(|(kind, _)| *kind == self).map(|(_, word)| *word).unwrap_or("web")
    }
}

impl Serialize for Platform {
    fn serialize<S: serde::Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        s.serialize_str(self.word())
    }
}

impl<'de> Deserialize<'de> for Platform {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<Platform, D::Error> {
        let word = String::deserialize(d)?;
        Ok(Platform::parse(&word).unwrap_or(Platform::Web))
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
pub(crate) struct SocialLink {
    pub(crate) kind: Platform,
    pub(crate) url: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub(crate) label: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, Default)]
pub(crate) struct Socials {
    pub(crate) layout: Layout,
    pub(crate) size: Size,
    pub(crate) links: Vec<SocialLink>,
}

#[derive(Deserialize)]
struct SocialsBody {
    #[serde(default)]
    layout: Option<String>,
    #[serde(default)]
    size: Option<String>,
    #[serde(default)]
    links: Vec<LinkBody>,
}

#[derive(Deserialize)]
struct LinkBody {
    kind: String,
    url: String,
    #[serde(default)]
    label: String,
}

fn bad_url() -> ApiError {
    ApiError::new(StatusCode::BAD_REQUEST, "bad url")
}

fn clean_url(raw: &str) -> Option<String> {
    let raw = raw.trim();
    if raw.is_empty() || raw.chars().count() > MAX_URL_CHARS {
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
    (kept.chars().count() <= MAX_URL_CHARS).then_some(kept)
}

fn clean_label(raw: &str) -> String {
    clean_text(raw).split_whitespace().collect::<Vec<_>>().join(" ").chars().take(MAX_LABEL_CHARS).collect()
}

fn clean_socials(body: SocialsBody) -> Result<Socials, ApiError> {
    let layout = match body.layout.as_deref().map(str::trim) {
        None | Some("") => Layout::Row,
        Some(raw) => Layout::parse(raw).ok_or_else(|| ApiError::new(StatusCode::BAD_REQUEST, "bad layout"))?,
    };
    let size = match body.size.as_deref().map(str::trim) {
        None | Some("") => Size::Medium,
        Some(raw) => Size::parse(raw).ok_or_else(|| ApiError::new(StatusCode::BAD_REQUEST, "bad size"))?,
    };
    if body.links.len() > MAX_LINKS {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "too many links, 20 max"));
    }
    let mut links = Vec::with_capacity(body.links.len());
    for link in body.links {
        let kind = Platform::parse(&link.kind.trim().to_lowercase()).ok_or_else(|| ApiError::new(StatusCode::BAD_REQUEST, "bad kind"))?;
        let url = clean_url(&link.url).ok_or_else(bad_url)?;
        links.push(SocialLink { kind, url, label: clean_label(&link.label) });
    }
    Ok(Socials { layout, size, links })
}

async fn put_socials(
    State(s): State<AppState>,
    Name(name): Name,
    me: Me,
    body: Result<Json<SocialsBody>, JsonRejection>,
) -> ApiResult {
    let me = auth::may_act_as(&name, &me)?;
    let Json(body) = body?;
    let socials = clean_socials(body)?;
    let rev: i64 = sqlx::query_scalar("UPDATE users SET socials = $2, profile_rev = profile_rev + 1, updated_at = now() WHERE id = $1 RETURNING profile_rev")
    .bind(me.id)
    .bind(serde_json::to_value(&socials).unwrap_or_else(|_| json!({})))
    .fetch_one(&s.db)
    .await?;
    log::info!("{name}: {} links", socials.links.len());
    Ok(Json(json!({ "name": name, "socials": socials, "rev": rev })))
}

pub(crate) fn public_url() -> Option<&'static str> {
    static PUBLIC_URL: OnceLock<Option<String>> = OnceLock::new();
    PUBLIC_URL.get_or_init(|| env::var("PUBLIC_URL").ok().and_then(|v| clean_origin(&v))).as_deref()
}

fn clean_origin(raw: &str) -> Option<String> {
    let trimmed = raw.trim().trim_end_matches('/');
    (!trimmed.is_empty()).then(|| trimmed.to_owned())
}

pub(crate) fn origin(public_url: Option<&str>, headers: &HeaderMap) -> String {
    if let Some(url) = public_url {
        return url.to_owned();
    }
    let proto = headers.get("x-forwarded-proto").and_then(|v| v.to_str().ok()).unwrap_or("https");
    let host = headers.get(header::HOST).and_then(|v| v.to_str().ok()).unwrap_or("localhost");
    format!("{proto}://{host}")
}

pub(crate) async fn avatar_bytes(s: &AppState, name: &str) -> Option<Vec<u8>> {
    body_of(avatar(s, name.to_owned()).await).await
}

async fn body_of(res: Result<Response, ApiError>) -> Option<Vec<u8>> {
    let res = res.ok()?;
    if !res.status().is_success() {
        return None;
    }
    axum::body::to_bytes(res.into_body(), 16 << 20).await.ok().map(|b| b.to_vec())
}

pub(crate) fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/users/{name}/avatar", get(get_avatar).put(put_avatar).delete(delete_avatar).layer(DefaultBodyLimit::max(pictures::MAX_ANIMATED_SOURCE_BYTES)))
        .route("/api/users/{name}/avatar/use", get(get_avatar_use).put(put_avatar_use))
        .route("/api/users/{name}/socials", put(put_socials).layer(DefaultBodyLimit::max(MAX_SOCIALS_BYTES)))
}

#[cfg(test)]
mod tests {
    use rand::rngs::OsRng;
    use rand::RngCore;

    use super::*;

    async fn broken<T: serde::de::DeserializeOwned>() -> JsonRejection {
        use axum::extract::FromRequest;
        let req = axum::http::Request::builder().header("content-type", "application/json").body(axum::body::Body::from("{")).unwrap();
        Json::<T>::from_request(req, &()).await.err().expect("a broken body is refused")
    }

    #[tokio::test]
    #[ignore]
    async fn links_and_picture_choice_ask_who_you_are_before_reading_the_body() {
        let s = crate::test_state(crate::auth::tests::test_db().await, crate::shield::Config::from_vars(|_| None)).await;
        let someone = auth::Account { id: Uuid::nil(), name: "someone".into() };
        for (me, want) in [(Me(None), StatusCode::UNAUTHORIZED), (Me(Some(someone)), StatusCode::FORBIDDEN)] {
            let links = put_socials(State(s.clone()), Name("billy".into()), Me(me.0.clone()), Err(broken::<SocialsBody>().await)).await.err().expect("refused");
            assert_eq!(links.status(), want);
            let picture = put_avatar_use(State(s.clone()), Name("billy".into()), me, Err(broken::<AvatarUseBody>().await)).await.err().expect("refused");
            assert_eq!(picture.status(), want);
        }
    }

    #[tokio::test]
    #[ignore]
    async fn generated_keeps_the_upload_and_custom_brings_it_back() {
        let pool = crate::auth::tests::test_db().await;
        let name = format!("keep-{}-{}", std::process::id(), OsRng.next_u32());
        let id = crate::auth::tests::row(&pool, &name, Some("h")).await;
        assert_eq!(use_avatar(&pool, &name, AvatarUse::Custom).await.err().map(|e| e.0), Some(StatusCode::CONFLICT));
        assert_eq!(use_avatar(&pool, &name, AvatarUse::Generated).await.unwrap(), AvatarInUse { avatar: None, custom_avatar: None, avatar_generated: false, rev: Some(0) });

        let (v, rev) = stamp_avatar(&pool, id).await.unwrap();
        assert_eq!(rev, 1);
        assert_eq!(avatar_in_use(&pool, &name).await.unwrap(), AvatarInUse { avatar: Some(v), custom_avatar: Some(v), avatar_generated: false, rev: Some(1) });

        let generated = AvatarInUse { avatar: None, custom_avatar: Some(v), avatar_generated: true, rev: Some(2) };
        assert_eq!(use_avatar(&pool, &name, AvatarUse::Generated).await.unwrap(), generated);
        assert_eq!(use_avatar(&pool, &name, AvatarUse::Generated).await.unwrap(), generated, "twice is the same as once");
        assert_eq!(load_profile(&pool, &name).await.unwrap().expect("an account").avatar, None, "the public profile shows the generated face");
        let public: Option<i64> = sqlx::query_scalar("SELECT (EXTRACT(EPOCH FROM avatar_at))::bigint FROM users WHERE id = $1").bind(id).fetch_one(&pool).await.unwrap();
        assert_eq!(public, None, "every read of avatar_at sends no picture");

        assert_eq!(use_avatar(&pool, &name, AvatarUse::Custom).await.unwrap(), AvatarInUse { avatar: Some(v), custom_avatar: Some(v), avatar_generated: false, rev: Some(3) });
        assert_eq!(load_profile(&pool, &name).await.unwrap().expect("an account").avatar, Some(v));

        use_avatar(&pool, &name, AvatarUse::Generated).await.unwrap();
        let (fresh, _) = stamp_avatar(&pool, id).await.unwrap();
        assert_eq!(avatar_in_use(&pool, &name).await.unwrap(), AvatarInUse { avatar: Some(fresh), custom_avatar: Some(fresh), avatar_generated: false, rev: Some(5) }, "a new upload is in use");
    }

    async fn answered(res: impl IntoResponse) -> Value {
        let res = res.into_response();
        assert_eq!(res.status(), StatusCode::OK);
        serde_json::from_slice(&axum::body::to_bytes(res.into_body(), 1 << 20).await.unwrap()).unwrap()
    }

    #[tokio::test]
    #[ignore]
    async fn every_change_of_status_picture_and_links_raises_the_stamp_and_every_answer_carries_it() {
        let s = crate::test_state(crate::auth::tests::test_db().await, crate::shield::Config::from_vars(|_| None)).await;
        let name = format!("rev-{}-{}", std::process::id(), OsRng.next_u32());
        let id = crate::auth::tests::row(&s.db, &name, Some("h")).await;
        let me = || Me(Some(auth::Account { id, name: name.clone() }));
        let at = || Name(name.clone());
        let read = || async { answered(crate::get_user(State(s.clone()), at(), me(), HeaderMap::new()).await.ok().unwrap()).await };
        assert_eq!(read().await["rev"], json!(0), "an account that never changed anything");

        let bio = answered(crate::put_user(State(s.clone()), at(), me(), Ok(Json(crate::BioBody { bio: "words".into() }))).await.ok().unwrap()).await;
        assert_eq!((&bio["bio"], &bio["rev"]), (&json!("words"), &json!(1)));
        let links = SocialsBody { layout: None, size: None, links: vec![LinkBody { kind: "web".into(), url: "https://shop.example/".into(), label: "shop".into() }] };
        let links = answered(put_socials(State(s.clone()), at(), me(), Ok(Json(links))).await.ok().unwrap()).await;
        assert_eq!(links["rev"], json!(2));
        assert_eq!(stamp_avatar(&s.db, id).await.unwrap().1, 3);
        let used = answered(put_avatar_use(State(s.clone()), at(), me(), Ok(Json(AvatarUseBody { pick: AvatarUse::Generated }))).await.ok().unwrap()).await;
        assert_eq!(used["rev"], json!(4));
        assert_eq!(answered(get_avatar_use(State(s.clone()), at(), me()).await.ok().unwrap()).await["rev"], json!(4));
        let card = read().await;
        assert_eq!((&card["rev"], &card["bio"], &card["socials"]), (&json!(4), &json!("words"), &links["socials"]));

        sqlx::query("UPDATE users SET status = 'dnd', notify = '{}' WHERE id = $1").bind(id).execute(&s.db).await.unwrap();
        assert_eq!(read().await["rev"], json!(4), "another setting is no change of the profile");
        sqlx::query("UPDATE users SET bio = 'by an older build', updated_at = now() WHERE id = $1").bind(id).execute(&s.db).await.unwrap();
        let older = read().await;
        assert_eq!((&older["rev"], &older["bio"]), (&json!(4), &json!("by an older build")), "an older build leaves the stamp as it is, the page asks once more then");
        sqlx::query("DELETE FROM users WHERE id = $1").bind(id).execute(&s.db).await.unwrap();
    }

    #[tokio::test]
    #[ignore]
    async fn the_stamp_grows_across_two_overlapping_changes() {
        let pool = crate::auth::tests::test_db().await;
        let name = format!("rev2-{}-{}", std::process::id(), OsRng.next_u32());
        let id = crate::auth::tests::row(&pool, &name, Some("h")).await;
        let mut first = pool.begin().await.unwrap();
        sqlx::query("SELECT now()").execute(&mut *first).await.unwrap();
        let (_, second) = stamp_avatar(&pool, id).await.unwrap();
        let third: i64 = sqlx::query_scalar("UPDATE users SET bio = 'late', profile_rev = profile_rev + 1, updated_at = now() WHERE id = $1 RETURNING profile_rev").bind(id).fetch_one(&mut *first).await.unwrap();
        let other = pool.clone();
        let waits = tokio::spawn(async move { stamp_avatar(&other, id).await.unwrap().1 });
        tokio::time::sleep(std::time::Duration::from_millis(200)).await;
        assert!(!waits.is_finished(), "the row is held by the change that is still open");
        first.commit().await.unwrap();
        assert_eq!((second, third, waits.await.unwrap()), (1, 2, 3));
        sqlx::query("DELETE FROM users WHERE id = $1").bind(id).execute(&pool).await.unwrap();
    }

    fn sources(dir: &std::path::Path, found: &mut Vec<std::path::PathBuf>) {
        for entry in std::fs::read_dir(dir).unwrap() {
            let path = entry.unwrap().path();
            if path.is_dir() {
                sources(&path, found);
            } else if path.extension().is_some_and(|e| e == "rs") {
                found.push(path);
            }
        }
    }

    fn profile_changes(source: &str) -> Vec<String> {
        let plain = source.to_lowercase().replace(['\\', '\n'], " ").replace('=', " = ").replace(',', " , ");
        let words = plain.split_whitespace().collect::<Vec<_>>().join(" ").replace("public.users", "users");
        let ends = |text: &str| text.split('"').next().unwrap().split(" where ").next().unwrap().to_owned();
        let updates = words.split("update users ").skip(1).map(ends);
        let upserts = words.split("insert into users ").skip(1).filter_map(|text| text.split('"').next().unwrap().split_once("do update set ").map(|(_, set)| ends(set)));
        updates.chain(upserts).filter(|set| [" bio = ", " avatar_at = ", " custom_avatar_at = ", " socials = "].iter().any(|column| format!(" {set}").contains(column))).collect()
    }

    #[test]
    fn no_change_of_a_profile_forgets_the_stamp() {
        for (sql, seen) in [
            ("\"UPDATE users SET bio = $2 WHERE id = $1\"", 1),
            ("\"update public.users u\n   set socials=$2\"", 1),
            ("\"INSERT INTO users (name) VALUES ($1) ON CONFLICT (name) DO UPDATE SET bio = ''\"", 1),
            ("\"UPDATE users SET custom_avatar_at = NULL WHERE id = $1\"", 1),
            ("\"UPDATE users SET notify = $2 WHERE bio = ''\"", 0),
        ] {
            assert_eq!(profile_changes(sql).len(), seen, "{sql}");
        }
        let mut files = vec![];
        sources(std::path::Path::new(concat!(env!("CARGO_MANIFEST_DIR"), "/src")), &mut files);
        let mut checked = 0;
        for path in files {
            let source = std::fs::read_to_string(&path).unwrap();
            for set in profile_changes(source.split("#[cfg(test)]\nmod tests").next().unwrap()) {
                checked += 1;
                assert!(set.contains("profile_rev = profile_rev + 1"), "{}: {set}", path.display());
            }
        }
        assert_eq!(checked, 6, "every statement that changes a status, a picture or links is seen");
    }

    #[test]
    fn the_use_body_is_generated_or_custom() {
        let pick = |raw: &str| serde_json::from_str::<AvatarUseBody>(raw).map(|b| b.pick).ok();
        assert_eq!(pick(r#"{"use":"generated"}"#), Some(AvatarUse::Generated));
        assert_eq!(pick(r#"{"use":"custom"}"#), Some(AvatarUse::Custom));
        assert_eq!(pick(r#"{"use":"mine"}"#), None);
        assert_eq!(pick("{}"), None);
    }

    #[test]
    fn picture_keys_are_under_the_id() {
        let id = Uuid::parse_str("7f3a1b2c-0000-4000-8000-000000000001").unwrap();
        assert_eq!(avatar_key(id), "avatars/7f3a1b2c-0000-4000-8000-000000000001.jpg");
        assert_eq!(picture_keys(id), vec![avatar_key(id)]);
    }

    #[tokio::test]
    async fn an_animated_avatar_stays_animated_as_a_small_square() {
        let gif = pictures::tests::gif(&[[255, 0, 0], [0, 255, 0], [0, 0, 255], [9, 9, 9]], 400, 300);
        let stored = pictures::store_animation(Bytes::from(gif), pictures::Fit::Square(AVATAR_SIDE), MAX_STORED_ANIMATED_AVATAR_BYTES).await.unwrap();
        assert_eq!(pictures::tests::frames_in_webp(&stored).len(), 4);
        assert_eq!({ let i = image::load_from_memory(&stored).unwrap(); (i.width(), i.height()) }, (AVATAR_SIDE, AVATAR_SIDE));
        assert!(stored.len() <= MAX_STORED_ANIMATED_AVATAR_BYTES);
    }

    #[test]
    fn an_avatar_is_kept_as_a_small_square_webp() {
        let img = image::RgbImage::from_fn(400, 240, |x, y| image::Rgb([(x % 256) as u8, (y % 256) as u8, 90]));
        let mut jpeg = Vec::new();
        DynamicImage::ImageRgb8(img).write_to(&mut Cursor::new(&mut jpeg), ImageFormat::Jpeg).unwrap();
        let small = shrink_avatar(&jpeg).unwrap();
        assert_eq!(pictures::mime_of(&small), pictures::WEBP);
        let back = image::load_from_memory_with_format(&small, ImageFormat::WebP).unwrap();
        assert_eq!((back.width(), back.height()), (AVATAR_SIDE, AVATAR_SIDE));
        assert_eq!(shrink_avatar(&[0xFF, 0xD8, 0xFF, 0x00]), Err(NOT_A_JPEG));
    }

    #[tokio::test]
    async fn an_avatar_waits_its_turn_like_other_pictures() {
        let mut jpeg = Vec::new();
        DynamicImage::ImageRgb8(image::RgbImage::from_pixel(64, 48, image::Rgb([40, 90, 200]))).write_to(&mut Cursor::new(&mut jpeg), ImageFormat::Jpeg).unwrap();
        let alone = shrink_avatar(&jpeg).unwrap();
        let stored = crate::encoding::tests::after_its_turn(stored_avatar(Bytes::from(jpeg))).await.unwrap();
        assert_eq!(stored, alone);
        let refused = stored_avatar(Bytes::from_static(&[0xFF, 0xD8, 0xFF, 0x00])).await.unwrap_err();
        assert_eq!((refused.status(), refused.message()), (StatusCode::BAD_REQUEST, NOT_A_JPEG));
    }

    #[test]
    fn old_jpegs_and_new_webps_under_the_same_key_are_served_as_what_they_are() {
        let old = vec![0xFF, 0xD8, 0xFF, 0xE0, 0, 0x10];
        assert_eq!(picture(old.clone()).headers()[header::CONTENT_TYPE], "image/jpeg");
        let img = DynamicImage::ImageRgb8(image::RgbImage::from_pixel(20, 10, image::Rgb([1, 2, 3])));
        let mut jpeg = Vec::new();
        img.write_to(&mut Cursor::new(&mut jpeg), ImageFormat::Jpeg).unwrap();
        let new = pictures::to_webp(&jpeg, pictures::Fit::Keep).unwrap().bytes;
        let res = picture(new);
        assert_eq!(res.headers()[header::CONTENT_TYPE], "image/webp");
        assert_eq!(res.headers()[header::CACHE_CONTROL], AVATAR_CACHE);
    }

    #[test]
    fn a_link_is_http_with_a_host_and_nothing_else() {
        assert_eq!(clean_url(" https://twitch.tv/bob ").as_deref(), Some("https://twitch.tv/bob"));
        assert_eq!(clean_url("HTTP://Example.COM").as_deref(), Some("http://example.com/"));
        for bad in ["javascript:alert(1)", "data:text/html,hi", "twitch.tv/bob", "/relative/path", "https://", "ftp://x.com/a", "https://twitch.tv@evil.example/", "https://bob:pw@x.com/", ""] {
            assert!(clean_url(bad).is_none(), "{bad:?} got through");
        }
        assert!(clean_url(&format!("https://x.com/{}", "a".repeat(MAX_URL_CHARS))).is_none());
    }

    #[test]
    fn the_document_is_checked_at_the_door() {
        let link = |kind: &str, url: &str, label: &str| LinkBody { kind: kind.into(), url: url.into(), label: label.into() };
        let body = |links: Vec<LinkBody>| SocialsBody { layout: None, size: None, links };
        let doc = clean_socials(SocialsBody {
            layout: Some("grid".into()),
            size: Some("large".into()),
            links: vec![link("youtube", "https://youtube.com/@bob", "  my\u{200b}   channel "), link("WEB", "https://example.com", "")],
        })
        .unwrap();
        assert_eq!((doc.layout, doc.size), (Layout::Grid, Size::Large));
        assert_eq!(doc.links[0].label, "my channel");
        assert_eq!(doc.links[1].kind, Platform::Web);
        assert_eq!(doc.links[1].url, "https://example.com/");
        let empty = clean_socials(body(vec![])).unwrap();
        assert_eq!(empty, Socials::default());
        assert_eq!((empty.layout, empty.size), (Layout::Row, Size::Medium));
        assert_eq!(clean_socials(body(vec![link("myspace", "https://x.com", "")])).unwrap_err().message(), "bad kind");
        assert_eq!(clean_socials(body(vec![link("web", "javascript:alert(1)", "")])).unwrap_err().message(), "bad url");
        assert_eq!(clean_socials(body((0..=MAX_LINKS).map(|_| link("web", "https://x.com", "")).collect())).unwrap_err().message(), "too many links, 20 max");
        assert_eq!(clean_socials(SocialsBody { layout: Some("spiral".into()), size: None, links: vec![] }).unwrap_err().message(), "bad layout");
        assert_eq!(clean_socials(SocialsBody { layout: None, size: Some("huge".into()), links: vec![] }).unwrap_err().message(), "bad size");
        assert_eq!(clean_label(&"y".repeat(100)).chars().count(), MAX_LABEL_CHARS);
        let json = serde_json::to_value(&doc).unwrap();
        assert!(json["links"][1].get("label").is_none());
        assert_eq!(serde_json::from_value::<Socials>(json).unwrap(), doc);
        let odd: Socials = serde_json::from_value(json!({ "layout": "row", "size": "small", "links": [{ "kind": "myspace", "url": "https://x.com/" }] })).unwrap();
        assert_eq!((odd.links[0].kind, odd.links[0].label.as_str(), odd.size), (Platform::Web, "", Size::Small));
        assert_eq!(serde_json::from_value::<Socials>(Value::Null).unwrap_or_default(), Socials::default());
    }

    #[test]
    fn the_origin_is_public_url_when_set() {
        let mut headers = HeaderMap::new();
        headers.insert(header::HOST, "evil.example".parse().unwrap());
        headers.insert("x-forwarded-proto", "http".parse().unwrap());
        let public = clean_origin(" https://nodentity.xyz/ ");
        assert_eq!(public.as_deref(), Some("https://nodentity.xyz"));
        assert_eq!(origin(public.as_deref(), &headers), "https://nodentity.xyz");
        assert_eq!(clean_origin("  "), None);
        assert_eq!(origin(None, &headers), "http://evil.example");
        assert_eq!(origin(None, &HeaderMap::new()), "https://localhost");
    }
}
