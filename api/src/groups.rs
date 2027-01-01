use std::collections::{HashMap, HashSet};

use axum::extract::rejection::JsonRejection;
use axum::extract::{Path, Query, State};
use axum::http::{HeaderMap, HeaderName, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post, put};
use axum::{Json, Router};
use redis::streams::StreamRangeReply;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use sqlx::PgPool;
use uuid::Uuid;

use crate::auth::{Account, Me};
use crate::chat::{clean_text, pages_from, room_key, with_faces, Line};
use crate::notify;
use crate::presence;
use crate::save_turns::{self, By, Turn, Way, NAME_SEQ_SQL};
use crate::send_once::{self, Saved};
use crate::set_aside::{free_streams, move_stream, move_stream_back, RENAME_KEEPS_KEY};
use crate::timings::Redis;
use crate::{valid_name, ApiError, ApiResult, AppState};

const JOIN_SEGMENT: &str = "join";
const TRENDING_SEGMENT: &str = "trending";

fn reserved_group(name: &str) -> bool {
    name == JOIN_SEGMENT || name == TRENDING_SEGMENT
}
const MAX_BADGE_CHARS: usize = 12;
const MAX_TICKER_CHARS: usize = 4;
const MAX_ABOUT_CHARS: usize = 200;
pub(crate) const MAX_TAB_TITLE_CHARS: usize = 60;
pub(crate) const RENAME_DAYS: i32 = 180;
pub(crate) const GROUPS_PER_MEMBER: i64 = 100;
const MEMBERSHIP_LOCK: i32 = 839_202;
const SLUG_LOCK: i64 = 839_203;
const CHANNEL_SAVE_LOCK: i32 = 839_204;
pub(crate) const DEFAULT_GROUPS_PER_OWNER: i64 = 2;
const TEXT_CHANNELS_PER_SERVER: i64 = 20;
const VOICE_CHANNELS_PER_SERVER: i64 = 4;
pub(crate) const CHANNELS_PER_SERVER: usize = (TEXT_CHANNELS_PER_SERVER + VOICE_CHANNELS_PER_SERVER) as usize;
const MESSAGES_PER_CHANNEL: usize = 100;
pub(crate) const GENERAL: &str = "general";
const VOICE_CHANNEL: &str = "voice";
const CHANNEL_KINDS: [&str; 2] = ["text", "voice"];
const RESERVED_CHANNELS: &[&str] = &["before", "search", "by", "around"];
const MAX_CHANNEL_COOLDOWN_SECS: i32 = 3600;

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub(crate) struct Badge {
    pub(crate) name: String,
    pub(crate) badge: String,
    pub(crate) color: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) icon: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) about: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) members: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) banner: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) title: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) text_color: Option<String>,
}

type BadgeRow = (String, String, String, Option<i64>, String, i64, Option<i64>, Option<String>, Option<String>);

const BADGE_COLUMNS: &str = "g.name, g.badge, g.color, (EXTRACT(EPOCH FROM g.icon_at))::bigint, g.about,
        (SELECT count(*) FROM memberships c WHERE c.group_name = g.name),
        (EXTRACT(EPOCH FROM g.banner_at))::bigint, g.title, g.text_color";

pub(crate) const BADGE_GROUP: &str = "SELECT p.group_name FROM memberships p JOIN groups pg ON pg.name = p.group_name
     WHERE p.user_id = $1 AND NOT pg.adult_content
     ORDER BY p.is_primary DESC, p.joined_at LIMIT 1";

impl From<BadgeRow> for Badge {
    fn from((name, badge, color, icon, about, members, banner, title, text_color): BadgeRow) -> Self {
        let about = Some(about).filter(|a| !a.is_empty());
        let title = title.filter(|t| !t.is_empty());
        Badge { name, badge, color, icon, about, members: Some(members), banner, title, text_color }
    }
}

pub(crate) async fn badges_of(db: &PgPool, user: Uuid) -> Result<Vec<Badge>, sqlx::Error> {
    let rows: Vec<BadgeRow> = sqlx::query_as(&format!(
        "SELECT {BADGE_COLUMNS} FROM groups g
         LEFT JOIN memberships m ON m.group_name = g.name AND m.user_id = $1
         WHERE g.name = ({BADGE_GROUP})"
    ))
    .bind(user)
    .fetch_all(db)
    .await?;
    Ok(rows.into_iter().map(Badge::from).collect())
}

pub(crate) async fn badges_by_id(db: &PgPool, users: &[Uuid]) -> Result<HashMap<Uuid, Badge>, sqlx::Error> {
    if users.is_empty() {
        return Ok(HashMap::new());
    }
    #[allow(clippy::type_complexity)]
    let rows: Vec<(Uuid, String, String, String, Option<i64>, String, i64, Option<i64>, Option<String>, Option<String>)> = sqlx::query_as(&format!(
        "SELECT DISTINCT ON (m.user_id) m.user_id, {BADGE_COLUMNS} FROM memberships m
         JOIN groups g ON g.name = m.group_name
         WHERE m.user_id = ANY($1) AND NOT g.adult_content
         ORDER BY m.user_id, m.is_primary DESC, m.joined_at"
    ))
    .bind(users)
    .fetch_all(db)
    .await?;
    Ok(rows
        .into_iter()
        .map(|(who, name, badge, color, icon, about, members, banner, title, text_color)| (who, Badge::from((name, badge, color, icon, about, members, banner, title, text_color))))
        .collect())
}

pub(crate) async fn badge_of(db: &PgPool, name: &str) -> Result<Option<Badge>, sqlx::Error> {
    Ok(badges_by_name(db, &[name.to_owned()]).await?.remove(name))
}

pub(crate) async fn badges_by_name(db: &PgPool, names: &[String]) -> Result<HashMap<String, Badge>, sqlx::Error> {
    #[allow(clippy::type_complexity)]
    let rows: Vec<(String, String, String, String, Option<i64>, String, i64, Option<i64>, Option<String>, Option<String>)> = sqlx::query_as(&format!(
        "SELECT DISTINCT ON (st.name) st.name, {BADGE_COLUMNS} FROM users st
         JOIN memberships m ON m.user_id = st.id
         JOIN groups g ON g.name = m.group_name
         WHERE st.name = ANY($1) AND st.password_hash IS NOT NULL AND NOT g.adult_content
         ORDER BY st.name, m.is_primary DESC, m.joined_at"
    ))
    .bind(names)
    .fetch_all(db)
    .await?;
    Ok(rows
        .into_iter()
        .map(|(who, name, badge, color, icon, about, members, banner, title, text_color)| (who, Badge::from((name, badge, color, icon, about, members, banner, title, text_color))))
        .collect())
}

pub(crate) async fn badges_named(db: &PgPool, names: &[String]) -> Result<Vec<Badge>, sqlx::Error> {
    if names.is_empty() {
        return Ok(Vec::new());
    }
    let rows: Vec<BadgeRow> = sqlx::query_as(&format!("SELECT {BADGE_COLUMNS} FROM groups g WHERE g.name = ANY($1)")).bind(names).fetch_all(db).await?;
    Ok(rows.into_iter().map(Badge::from).collect())
}

fn not_logged_in() -> ApiError {
    ApiError::new(StatusCode::UNAUTHORIZED, "not logged in")
}

pub(crate) fn no_such_group() -> ApiError {
    ApiError::new(StatusCode::NOT_FOUND, "no such group")
}

pub(crate) fn group_name(raw: &str) -> Result<String, ApiError> {
    let name = raw.trim().to_lowercase();
    if valid_name(&name) {
        Ok(name)
    } else {
        Err(ApiError::bad_name())
    }
}

fn tagged(title: &str, tag: i32) -> String {
    let suffix = format!("-{tag:04}");
    let keep = 32usize.saturating_sub(suffix.len());
    let head: String = title.chars().take(keep).collect();
    format!("{head}{suffix}")
}

fn random_tag() -> i32 {
    let mut buf = [0u8; 2];
    rand::RngCore::fill_bytes(&mut rand::rngs::OsRng, &mut buf);
    i32::from(u16::from_le_bytes(buf) % 10_000)
}

fn clean_badge(raw: &str) -> Result<String, ApiError> {
    let badge: String = clean_text(raw).split_whitespace().collect::<Vec<_>>().join(" ");
    if (1..=MAX_BADGE_CHARS).contains(&badge.chars().count()) {
        Ok(badge)
    } else {
        Err(ApiError::new(StatusCode::BAD_REQUEST, "badge: 1 to 12 characters"))
    }
}

pub(crate) fn clean_color(raw: &str) -> Result<String, ApiError> {
    let color = raw.trim().to_lowercase();
    let hex = color.strip_prefix('#').unwrap_or("");
    if hex.len() == 6 && hex.bytes().all(|b| b.is_ascii_hexdigit()) {
        Ok(color)
    } else {
        Err(ApiError::new(StatusCode::BAD_REQUEST, "color: #rrggbb"))
    }
}

pub(crate) fn clean_text_color(raw: Option<&str>) -> Result<Option<String>, ApiError> {
    match raw.map(str::trim) {
        None | Some("" | "auto") => Ok(None),
        Some(hex) => clean_color(hex).map(Some).map_err(|_| ApiError::new(StatusCode::BAD_REQUEST, "text color: #rrggbb or auto")),
    }
}

pub(crate) fn clean_about(raw: &str) -> String {
    clean_text(raw).chars().take(MAX_ABOUT_CHARS).collect()
}

pub(crate) fn clean_tab_title(raw: &str) -> Result<Option<String>, ApiError> {
    let title = clean_text(raw).split_whitespace().collect::<Vec<_>>().join(" ");
    match title.chars().count() {
        0 => Ok(None),
        n if n <= MAX_TAB_TITLE_CHARS => Ok(Some(title)),
        _ => Err(ApiError::new(StatusCode::BAD_REQUEST, format!("tab title: {MAX_TAB_TITLE_CHARS} characters at most"))),
    }
}

fn shown_title(name: &str, title: Option<&str>) -> String {
    match title.filter(|t| !t.is_empty()) {
        Some(t) => t.to_string(),
        None => {
            let bare = name.trim_end_matches(|c: char| c.is_ascii_digit());
            match bare.strip_suffix('-') {
                Some(head) if !head.is_empty() && bare.len() < name.len() => head.to_string(),
                _ => name.to_string(),
            }
        }
    }
}

fn rename_wait(what: &str, days: i64) -> ApiError {
    ApiError::new(StatusCode::CONFLICT, format!("{what} in {days}d")).code("rename_cooldown")
}

pub(crate) struct Renamed {
    pub(crate) title: String,
    pub(crate) renamed_at: Option<i64>,
    pub(crate) slug: String,
    pub(crate) seq: i64,
}

pub(crate) struct Reticked {
    pub(crate) badge: String,
    pub(crate) badge_changed_at: Option<i64>,
    pub(crate) seq: i64,
}

pub(crate) fn clean_ticker(raw: &str, banned: &crate::automod::Matcher) -> Result<String, ApiError> {
    let ticker = raw.trim().to_ascii_uppercase();
    let shaped = (1..=MAX_TICKER_CHARS).contains(&ticker.chars().count()) && ticker.bytes().all(|b| b.is_ascii_uppercase() || b.is_ascii_digit());
    if !shaped {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, format!("badge: 1 to {MAX_TICKER_CHARS} letters or numbers")));
    }
    if banned.find(&ticker).is_some() {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, format!("badge: {}", crate::group_automod::NOT_ALLOWED)));
    }
    Ok(ticker)
}

pub(crate) async fn set_ticker(db: &PgPool, group: &str, raw: &str, by: By<'_>) -> Result<Reticked, ApiError> {
    let banned = crate::group_automod::matcher_now(db, group).await?;
    let badge = clean_ticker(raw, &banned)?;
    let mut tx = db.begin().await?;
    let (now, at, wait): (String, Option<i64>, Option<i64>) = sqlx::query_as(
        "SELECT badge, (EXTRACT(EPOCH FROM badge_changed_at))::bigint,
                CASE WHEN badge_changed_at > now() - make_interval(days => $2)
                     THEN GREATEST(1, ceil(EXTRACT(EPOCH FROM (badge_changed_at + make_interval(days => $2) - now())) / 86400))::bigint END
         FROM groups WHERE name = $1 FOR UPDATE",
    )
    .bind(group)
    .bind(RENAME_DAYS)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(no_such_group)?;
    let mut book = save_turns::of_group(&mut tx, group).await?;
    let way = book.asks("badge", by, save_turns::now_is(now == badge));
    if now == badge || way == Way::Left {
        book.keep_in_group(&mut tx, group).await?;
        tx.commit().await?;
        return if way == Way::Left { Err(save_turns::left()) } else { Ok(Reticked { badge, badge_changed_at: at, seq: book.seq() }) };
    }
    if let Some(days) = wait {
        return Err(rename_wait("badge", days));
    }
    let at: i64 = sqlx::query_scalar("UPDATE groups SET badge = $2, badge_changed_at = now(), save_turns = COALESCE($3, save_turns) WHERE name = $1 RETURNING (EXTRACT(EPOCH FROM badge_changed_at))::bigint")
        .bind(group)
        .bind(&badge)
        .bind(book.changed())
        .fetch_one(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(Reticked { badge, badge_changed_at: Some(at), seq: book.seq() })
}

pub(crate) fn slug_for(title: &str, tag: Option<i32>) -> String {
    match tag {
        Some(tag) => tagged(title, tag),
        None => title.to_string(),
    }
}

async fn lock_slugs(tx: &mut sqlx::PgConnection) -> Result<(), sqlx::Error> {
    sqlx::query("SELECT pg_advisory_xact_lock($1)").bind(SLUG_LOCK).execute(&mut *tx).await.map(|_| ())
}

pub(crate) async fn key_of(db: &PgPool, slug: &str) -> Result<Option<String>, sqlx::Error> {
    sqlx::query_scalar("SELECT name FROM groups WHERE name = $1 UNION ALL SELECT group_name FROM group_slugs WHERE slug = $1 LIMIT 1").bind(slug).fetch_optional(db).await
}

pub(crate) async fn alias_of(db: &PgPool, slug: &str) -> Result<Option<String>, sqlx::Error> {
    sqlx::query_scalar("SELECT group_name FROM group_slugs WHERE slug = $1 AND group_name <> $1").bind(slug).fetch_optional(db).await
}

pub(crate) async fn slug_of(db: &PgPool, group: &str) -> Result<Option<String>, sqlx::Error> {
    sqlx::query_scalar("SELECT COALESCE(slug, name) FROM groups WHERE name = $1").bind(group).fetch_optional(db).await
}

pub(crate) fn group_segment(path: &str) -> Option<(&str, &str)> {
    let rest = path.strip_prefix("/api/groups/")?;
    let (slug, tail) = rest.find('/').map_or((rest, ""), |i| rest.split_at(i));
    (valid_name(slug) && !reserved_group(slug)).then_some((slug, tail))
}

pub(crate) async fn alias_paths(State(s): State<AppState>, mut req: axum::extract::Request, next: axum::middleware::Next) -> axum::response::Response {
    if let Some((slug, tail)) = group_segment(req.uri().path()) {
        let key = match alias_of(&s.db, slug).await {
            Ok(key) => key,
            Err(e) => return ApiError::from(e).into_response(),
        };
        if let Some(key) = key {
            let query = req.uri().query().map(|q| format!("?{q}")).unwrap_or_default();
            if let Ok(uri) = format!("/api/groups/{key}{tail}{query}").parse() {
                *req.uri_mut() = uri;
            }
        }
    }
    next.run(req).await
}

pub(crate) async fn rename_group(db: &PgPool, group: &str, raw: &str, by: By<'_>) -> Result<Renamed, ApiError> {
    let title = group_name(raw)?;
    if reserved_group(&title) {
        return Err(ApiError::new(StatusCode::CONFLICT, "name taken"));
    }
    let mut tx = db.begin().await?;
    lock_slugs(&mut tx).await?;
    let (now, tag, slug, at, wait): (Option<String>, Option<i32>, String, Option<i64>, Option<i64>) = sqlx::query_as(
        "SELECT title, tag, COALESCE(slug, name), (EXTRACT(EPOCH FROM renamed_at))::bigint,
                CASE WHEN renamed_at > now() - make_interval(days => $2)
                     THEN GREATEST(1, ceil(EXTRACT(EPOCH FROM (renamed_at + make_interval(days => $2) - now())) / 86400))::bigint END
         FROM groups WHERE name = $1 FOR UPDATE",
    )
    .bind(group)
    .bind(RENAME_DAYS)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(no_such_group)?;
    let same = shown_title(group, now.as_deref()) == title;
    let mut book = save_turns::of_group(&mut tx, group).await?;
    let way = book.asks("name", by, save_turns::now_is(same));
    if same || way == Way::Left {
        book.keep_in_group(&mut tx, group).await?;
        tx.commit().await?;
        return if way == Way::Left { Err(save_turns::left()) } else { Ok(Renamed { title, renamed_at: at, slug, seq: book.seq() }) };
    }
    if let Some(days) = wait {
        return Err(rename_wait("rename", days));
    }
    let next = slug_for(&title, tag);
    if next != group {
        let taken: bool = sqlx::query_scalar(
            "SELECT EXISTS (SELECT 1 FROM groups WHERE name = $1) OR EXISTS (SELECT 1 FROM group_slugs WHERE slug = $1 AND group_name <> $2)",
        )
        .bind(&next)
        .bind(group)
        .fetch_one(&mut *tx)
        .await?;
        if taken || reserved_group(&next) {
            return Err(ApiError::new(StatusCode::CONFLICT, "name taken"));
        }
        sqlx::query("INSERT INTO group_slugs (slug, group_name) VALUES ($1, $2) ON CONFLICT (slug) DO NOTHING").bind(&next).bind(group).execute(&mut *tx).await?;
    }
    let at: i64 = sqlx::query_scalar("UPDATE groups SET title = $2, renamed_at = now(), slug = NULLIF($3, name), save_turns = COALESCE($4, save_turns) WHERE name = $1 RETURNING (EXTRACT(EPOCH FROM renamed_at))::bigint")
        .bind(group)
        .bind(&title)
        .bind(&next)
        .bind(book.changed())
        .fetch_one(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(Renamed { title, renamed_at: Some(at), slug: next, seq: book.seq() })
}

pub(crate) async fn hold_memberships(tx: &mut sqlx::PgConnection, user: Uuid) -> Result<(), sqlx::Error> {
    sqlx::query("SELECT pg_advisory_xact_lock($1, hashtext($2::text))").bind(MEMBERSHIP_LOCK).bind(user).execute(&mut *tx).await?;
    Ok(())
}

async fn held_memberships(tx: &mut sqlx::PgConnection, user: Uuid) -> Result<i64, sqlx::Error> {
    hold_memberships(&mut *tx, user).await?;
    sqlx::query_scalar("SELECT count(*) FROM memberships WHERE user_id = $1").bind(user).fetch_one(&mut *tx).await
}

fn you_are_banned() -> ApiError {
    ApiError::new(StatusCode::FORBIDDEN, "you are banned")
}

fn too_many_groups() -> ApiError {
    ApiError::new(StatusCode::CONFLICT, format!("you can be in up to {GROUPS_PER_MEMBER} groups")).code("group_limit")
}

pub(crate) async fn hold_to_ask(tx: &mut sqlx::PgConnection, user: Uuid, group: &str) -> Result<bool, ApiError> {
    hold_memberships(&mut *tx, user).await?;
    hold_group(&mut *tx, group).await?;
    if member(&mut *tx, user, group).await? {
        return Ok(false);
    }
    if crate::group_mod::banned(&mut *tx, user, group).await? {
        return Err(you_are_banned());
    }
    Ok(true)
}

async fn hold_group(tx: &mut sqlx::PgConnection, group: &str) -> Result<(), ApiError> {
    let there: Option<i32> = sqlx::query_scalar("SELECT 1 FROM groups WHERE name = $1 FOR KEY SHARE").bind(group).fetch_optional(&mut *tx).await?;
    there.map(|_| ()).ok_or_else(no_such_group)
}

#[derive(Debug)]
pub(crate) struct Added {
    pub(crate) name: String,
    pub(crate) joined: bool,
    pub(crate) had_asked: bool,
}

pub(crate) async fn add_member(db: &PgPool, user: Uuid, group: &str) -> Result<Added, ApiError> {
    let mut tx = db.begin().await?;
    let added = add_member_in(&mut tx, user, group).await?;
    tx.commit().await?;
    Ok(added)
}

pub(crate) async fn add_member_in(tx: &mut sqlx::PgConnection, user: Uuid, group: &str) -> Result<Added, ApiError> {
    let held = held_memberships(&mut *tx, user).await?;
    let name: Option<String> = sqlx::query_scalar("SELECT name FROM users WHERE id = $1").bind(user).fetch_optional(&mut *tx).await?;
    let name = name.ok_or_else(not_logged_in)?;
    hold_group(&mut *tx, group).await?;
    if member(&mut *tx, user, group).await? {
        return Ok(Added { name, joined: false, had_asked: clear_ask(&mut *tx, user, group).await? });
    }
    if held >= GROUPS_PER_MEMBER {
        return Err(too_many_groups());
    }
    if crate::group_mod::banned(&mut *tx, user, group).await? {
        return Err(you_are_banned());
    }
    let done = sqlx::query("INSERT INTO memberships (name, group_name, user_id) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING")
        .bind(&name)
        .bind(group)
        .bind(user)
        .execute(&mut *tx)
        .await?;
    let joined = done.rows_affected() > 0;
    if joined {
        crate::group_mod::drop_roles(&mut *tx, group, user).await?;
    }
    Ok(Added { name, joined, had_asked: clear_ask(&mut *tx, user, group).await? })
}

async fn clear_ask(tx: &mut sqlx::PgConnection, user: Uuid, group: &str) -> Result<bool, sqlx::Error> {
    let gone = sqlx::query("DELETE FROM group_join_requests WHERE group_name = $1 AND user_id = $2").bind(group).bind(user).execute(&mut *tx).await?;
    Ok(gone.rows_affected() > 0)
}

async fn may_favorite(db: &PgPool, user: Uuid, group: &str) -> Result<(), ApiError> {
    let exists: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM groups WHERE name = $1)").bind(group).fetch_one(db).await?;
    if !exists {
        return Err(no_such_group());
    }
    if !member(db, user, group).await? {
        return Err(ApiError::new(StatusCode::FORBIDDEN, "join it first"));
    }
    Ok(())
}

pub(crate) async fn set_favorite(db: &PgPool, user: Uuid, group: &str, on: bool) -> Result<(), ApiError> {
    may_favorite(db, user, group).await?;
    if on {
        let kept = sqlx::query(
            "INSERT INTO user_group_favorites (user_id, group_name)
             SELECT user_id, group_name FROM memberships WHERE user_id = $1 AND group_name = $2
             ON CONFLICT DO NOTHING",
        )
        .bind(user)
        .bind(group)
        .execute(db)
        .await;
        if kept.as_ref().is_err_and(|e| crate::refused_by(e) == Some("user_group_favorites_user_id_group_name_fkey")) {
            may_favorite(db, user, group).await?;
        }
        kept?;
    } else {
        sqlx::query("DELETE FROM user_group_favorites WHERE user_id = $1 AND group_name = $2").bind(user).bind(group).execute(db).await?;
    }
    Ok(())
}

async fn favorite(State(s): State<AppState>, Path(group): Path<String>, Me(me): Me) -> Result<StatusCode, ApiError> {
    let me = me.ok_or_else(not_logged_in)?;
    let group = group_name(&group)?;
    set_favorite(&s.db, me.id, &group, true).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn unfavorite(State(s): State<AppState>, Path(group): Path<String>, Me(me): Me) -> Result<StatusCode, ApiError> {
    let me = me.ok_or_else(not_logged_in)?;
    let group = group_name(&group)?;
    set_favorite(&s.db, me.id, &group, false).await?;
    Ok(StatusCode::NO_CONTENT)
}

pub(crate) fn groups_per_owner_from_env() -> i64 {
    groups_per_owner_from(std::env::var("GROUPS_PER_OWNER").ok().as_deref())
}

fn groups_per_owner_from(raw: Option<&str>) -> i64 {
    let Some(raw) = raw.map(str::trim).filter(|v| !v.is_empty()) else {
        return DEFAULT_GROUPS_PER_OWNER;
    };
    match raw.parse::<i64>() {
        Ok(n) if n > GROUPS_PER_MEMBER => {
            log::warn!("GROUPS_PER_OWNER={raw:?} is more than the {GROUPS_PER_MEMBER} groups a login may be in, using {GROUPS_PER_MEMBER}");
            GROUPS_PER_MEMBER
        }
        Ok(n) if n >= 1 => n,
        _ => {
            log::warn!("GROUPS_PER_OWNER={raw:?} is not a count of 1 or more, using {DEFAULT_GROUPS_PER_OWNER}");
            DEFAULT_GROUPS_PER_OWNER
        }
    }
}

pub(crate) async fn owner_cap<'e>(db: impl sqlx::PgExecutor<'e>, user: Uuid, default: i64) -> Result<i64, sqlx::Error> {
    sqlx::query_scalar("SELECT COALESCE((SELECT groups_cap::bigint FROM users WHERE id = $1), $2)").bind(user).bind(default).fetch_one(db).await
}

pub(crate) async fn groups_owned<'e>(db: impl sqlx::PgExecutor<'e>, user: Uuid) -> Result<i64, sqlx::Error> {
    sqlx::query_scalar("SELECT count(*) FROM memberships WHERE user_id = $1 AND owner").bind(user).fetch_one(db).await
}

pub(crate) fn owned_cap_words(cap: i64) -> String {
    if cap == 1 {
        "a group already. one each".into()
    } else {
        format!("{cap} groups already. that is the cap")
    }
}

pub(crate) async fn member_count(db: &PgPool, group: &str) -> Result<i64, sqlx::Error> {
    crate::db_pool::follow_up(|| sqlx::query_scalar("SELECT count(*) FROM memberships WHERE group_name = $1").bind(group).fetch_one(db)).await
}

pub(crate) async fn tell(s: &AppState, group: &str, what: &str, data: Value) {
    presence::publish_group(&mut s.redis.clone(), group, what, &data).await;
}

pub(crate) async fn tell_also(s: &AppState, group: &str, what: &str, data: Value, to: &[String]) {
    presence::publish_group_and_tell(&mut s.redis.clone(), group, what, &data, to).await;
}

pub(crate) async fn tell_channel(s: &AppState, server: &str, uid: Uuid, what: &str, data: Value) {
    tell_channel_also(s, server, uid, what, data, &[]).await;
}

async fn tell_channel_also(s: &AppState, server: &str, uid: Uuid, what: &str, data: Value, to: &[String]) {
    let only = crate::voice::seers_of(s, server, crate::voice::Which::Uid(uid), None).await;
    tell_only(s, server, what, data, only, to).await;
}

async fn tell_only(s: &AppState, server: &str, what: &str, data: Value, only: Result<Option<Vec<Uuid>>, sqlx::Error>, to: &[String]) {
    let only = only.unwrap_or_else(|e| {
        log::warn!("{server}: cannot read who hears of {what}: {e}");
        Some(Vec::new())
    });
    match only {
        Some(only) => {
            let mut fact = crate::voice::kept_fact(server, what, &data, &only).to_vec();
            if !to.is_empty() {
                fact.push(("to", json!(to).to_string()));
            }
            presence::publish(&mut s.redis.clone(), &fact).await;
        }
        None => tell_also(s, server, what, data, to).await,
    }
}

async fn seers_by_role(s: &AppState, server: &str, kept: bool, roles: &[Uuid]) -> Result<Option<Vec<Uuid>>, sqlx::Error> {
    if !kept {
        return Ok(None);
    }
    let mut seers: Vec<Uuid> = sqlx::query_scalar(
        "SELECT m.user_id FROM memberships m WHERE m.group_name = $1 AND (m.owner OR EXISTS (
           SELECT 1 FROM role_members rm JOIN roles r ON r.id = rm.role_id
           WHERE r.group_name = $1 AND rm.user_id = m.user_id AND (r.id = ANY($2) OR (r.perms & $3) <> 0)))",
    )
    .bind(server)
    .bind(roles)
    .bind(crate::group_mod::CHANNELS)
    .fetch_all(&s.db)
    .await?;
    seers.extend(s.admins.iter().map(|a| a.id));
    Ok(Some(seers))
}

const ORDERS_TOLD: usize = 64;

struct Orders {
    open: Vec<String>,
    seers: Vec<Uuid>,
    kept: Vec<(Vec<String>, Vec<Uuid>)>,
}

fn orders_of(order: &[String], open: &HashSet<String>, seen: Vec<(Uuid, Vec<String>)>, admins: &[Uuid]) -> Orders {
    let part = |sees: &dyn Fn(&String) -> bool| order.iter().filter(|c| open.contains(*c) || sees(c)).cloned().collect::<Vec<_>>();
    let open = part(&|_| false);
    let mut by_order: HashMap<Vec<String>, Vec<Uuid>> = HashMap::new();
    for (user, channels) in seen.into_iter().filter(|(user, _)| !admins.contains(user)) {
        by_order.entry(part(&|c| channels.contains(c))).or_default().push(user);
    }
    if !admins.is_empty() {
        by_order.entry(order.to_vec()).or_default().extend(admins);
    }
    by_order.remove(&open);
    let mut kept: Vec<_> = by_order.into_iter().collect();
    kept.sort_by(|a, b| b.1.len().cmp(&a.1.len()).then_with(|| a.0.cmp(&b.0)));
    let seers = kept.iter().flat_map(|(_, users)| users).copied().collect();
    kept.truncate(ORDERS_TOLD);
    Orders { open, seers, kept }
}

async fn tell_order(s: &AppState, server: &str, order: &[String]) -> Result<(), sqlx::Error> {
    let sql = format!(
        "SELECT NULL::uuid, COALESCE(array_agg(c.name), '{{}}') FROM channels c WHERE c.server = $1 AND NOT {KEPT}
         UNION ALL
         SELECT m.user_id, array_agg(c.name) FROM memberships m JOIN channels c ON c.server = m.group_name
         WHERE m.group_name = $1 AND {KEPT} AND {}
         GROUP BY m.user_id",
        member_sees_sql("m.user_id", "false")
    );
    let rows: Vec<(Option<Uuid>, Vec<String>)> = sqlx::query_as(&sql).bind(server).fetch_all(&s.db).await?;
    let mut open = HashSet::new();
    let mut seen = Vec::new();
    for (user, channels) in rows {
        match user {
            Some(user) => seen.push((user, channels)),
            None => open.extend(channels),
        }
    }
    if order.iter().all(|c| open.contains(c)) {
        tell(s, server, "channel_order", json!({ "order": order })).await;
        return Ok(());
    }
    let admins: Vec<Uuid> = s.admins.iter().map(|a| a.id).collect();
    let Orders { open, seers, kept } = orders_of(order, &open, seen, &admins);
    let fact = |order: &[String], field: &'static str, who: &[Uuid]| {
        vec![("type", "group".to_owned()), ("name", server.to_owned()), ("what", "channel_order".to_owned()), ("data", json!({ "order": order }).to_string()), (field, json!(who).to_string())]
    };
    let mut facts = vec![fact(&open, "except", &seers)];
    facts.extend(kept.iter().map(|(order, users)| fact(order, "only", users)));
    presence::publish_together(&mut s.redis.clone(), &facts).await;
    Ok(())
}

type GroupRow = (String, String, String, String, Option<String>, i64, bool, bool, Option<String>, Option<i32>, Option<i64>, Option<i64>, bool, bool, Option<String>, String);

fn group_json((name, badge, color, about, made_by, members, mine, public, title, tag, icon, banner, primary, favorite, text_color, slug): GroupRow) -> Value {
    json!({
        "name": name,
        "slug": slug,
        "badge": badge,
        "color": color,
        "text_color": text_color,
        "about": about,
        "made_by": made_by,
        "members": members,
        "mine": mine,
        "public": public,
        "title": title,
        "tag": tag,
        "icon": icon,
        "banner": banner,
        "primary": primary,
        "favorite": favorite,
    })
}

async fn list(State(s): State<AppState>, Me(me): Me) -> ApiResult {
    let rows = listed(&s.db, me.as_ref().map(|a| a.id)).await?;
    Ok(Json(Value::Array(rows.into_iter().map(group_json).collect())))
}

async fn listed(db: &PgPool, me: Option<Uuid>) -> Result<Vec<GroupRow>, sqlx::Error> {
    sqlx::query_as(
        "SELECT g.name, g.badge, g.color, g.about, maker.name,
                (SELECT count(*) FROM memberships m WHERE m.group_name = g.name),
                EXISTS (SELECT 1 FROM memberships m WHERE m.group_name = g.name AND m.user_id = $1),
                g.public, g.title, g.tag, (EXTRACT(EPOCH FROM g.icon_at))::bigint, (EXTRACT(EPOCH FROM g.banner_at))::bigint,
                EXISTS (SELECT 1 FROM memberships m WHERE m.group_name = g.name AND m.user_id = $1 AND m.is_primary),
                EXISTS (SELECT 1 FROM user_group_favorites f WHERE f.group_name = g.name AND f.user_id = $1),
                g.text_color, COALESCE(g.slug, g.name)
         FROM groups g
         LEFT JOIN users maker ON maker.id = g.created_by_id
         WHERE (g.public AND NOT g.adult_content)
            OR EXISTS (SELECT 1 FROM memberships m WHERE m.group_name = g.name AND m.user_id = $1)
         ORDER BY g.created_at, g.name",
    )
    .bind(me)
    .fetch_all(db)
    .await
}

#[derive(Deserialize)]
struct NewGroup {
    name: String,
    badge: String,
    color: String,
    #[serde(default)]
    text_color: Option<String>,
    #[serde(default)]
    about: String,
    #[serde(default = "default_public")]
    public: bool,
}

fn default_public() -> bool {
    true
}

#[allow(clippy::too_many_arguments)]
pub(crate) async fn make_group(
    db: &PgPool,
    redis: &Redis,
    maker: Uuid,
    maker_name: &str,
    title: &str,
    badge: &str,
    color: &str,
    text_color: Option<&str>,
    about: &str,
    public: bool,
    per_owner: i64,
) -> Result<(String, i32), ApiError> {
    let mut tx = db.begin().await?;
    let held = held_memberships(&mut tx, maker).await?;
    let owned: i64 = sqlx::query_scalar("SELECT count(*) FROM memberships WHERE user_id = $1 AND owner").bind(maker).fetch_one(&mut *tx).await?;
    let per_owner = owner_cap(&mut *tx, maker, per_owner).await?;
    if owned >= per_owner {
        let one = per_owner == 1;
        return Err(ApiError::new(
            StatusCode::FORBIDDEN,
            format!("you own {}: delete {}, or name another owner and step down first", owned_cap_words(per_owner), if one { "it" } else { "one" }),
        ));
    }
    if held >= GROUPS_PER_MEMBER {
        return Err(too_many_groups());
    }
    lock_slugs(&mut tx).await?;
    for _ in 0..8 {
        let tag = random_tag();
        let slug = tagged(title, tag);
        let made: Option<String> = sqlx::query_scalar(
            "WITH g AS (
                INSERT INTO groups (name, badge, color, about, created_by, created_by_id, public, title, tag, text_color)
                SELECT $1, $2, $3, $4, $5, $6, $7, $8, $9, $12
                WHERE NOT EXISTS (SELECT 1 FROM group_slugs WHERE slug = $1)
                ON CONFLICT (name) DO NOTHING RETURNING name
             ),
             c AS (
                INSERT INTO channels (server, name, about, created_by_id, home, uid, lines_key)
                SELECT g.name, $11::text, '', $6, true, u.id, g.name || '/' || $11::text || '~' || u.id FROM g, gen_random_uuid() u(id) RETURNING server
             ),
             v AS (
                INSERT INTO channels (server, name, about, created_by_id, position, kind, uid, lines_key)
                SELECT g.name, $10::text, '', $6, 1, 'voice', u.id, g.name || '/' || $10::text || '~' || u.id FROM g, gen_random_uuid() u(id)
             )
             INSERT INTO memberships (name, group_name, user_id, owner)
             SELECT $5, g.name, $6, true FROM g JOIN c ON c.server = g.name RETURNING group_name",
        )
        .bind(&slug)
        .bind(badge)
        .bind(color)
        .bind(about)
        .bind(maker_name)
        .bind(maker)
        .bind(public)
        .bind(title)
        .bind(tag)
        .bind(VOICE_CHANNEL)
        .bind(GENERAL)
        .bind(text_color)
        .fetch_optional(&mut *tx)
        .await?;
        if made.is_some() {
            for channel in [GENERAL, VOICE_CHANNEL] {
                free_streams(redis, &format!("{slug}/{channel}")).await?;
            }
            tx.commit().await?;
            return Ok((slug, tag));
        }
    }
    Err(ApiError::new(StatusCode::CONFLICT, "name taken"))
}

async fn create(State(s): State<AppState>, Me(me): Me, headers: HeaderMap, body: Result<Json<NewGroup>, JsonRejection>) -> Result<(StatusCode, Json<Value>), ApiError> {
    let maker = me.as_ref().map(|m| m.id);
    let key = send_once::key_of(maker, "group", send_once::header(&headers)?.as_deref());
    let db = s.db.clone();
    let find = move |made| made_group(db.clone(), maker, made);
    send_once::once(&s.redis, key, find, |saved| new_group(s.clone(), me, body, saved)).await
}

async fn made_group(db: PgPool, maker: Option<Uuid>, made: Value) -> Result<Option<(StatusCode, Json<Value>)>, ApiError> {
    let made = listed(&db, maker).await?.into_iter().find(|group| made.as_str() == Some(group.0.as_str()));
    Ok(made.map(|group| (StatusCode::CREATED, Json(group_json(group)))))
}

async fn new_group(s: AppState, me: Option<Account>, body: Result<Json<NewGroup>, JsonRejection>, saved: Saved) -> Result<(StatusCode, Json<Value>), ApiError> {
    let maker = me.ok_or_else(not_logged_in)?;
    let Json(body) = body?;
    let title = group_name(&body.name)?;
    let badge = clean_badge(&body.badge)?;
    let color = clean_color(&body.color)?;
    let text_color = clean_text_color(body.text_color.as_deref())?;
    let about = clean_about(&body.about);
    if reserved_group(&title) {
        return Err(ApiError::new(StatusCode::CONFLICT, "name taken"));
    }
    let (slug, tag) = make_group(&s.db, &s.redis, maker.id, &maker.name, &title, &badge, &color, text_color.as_deref(), &about, body.public, s.groups_per_owner).await?;
    saved.keep(&json!(slug)).await;
    log::info!("{}: made the group {slug} ({badge})", maker.name);
    tell_also(&s, &slug, "joined", json!({ "who": maker.name, "members": 1 }), std::slice::from_ref(&maker.name)).await;
    Ok((StatusCode::CREATED, Json(group_json((slug.clone(), badge, color, about, Some(maker.name.clone()), 1, true, body.public, Some(title), Some(tag), None, None, false, false, text_color, slug)))))
}

pub(crate) async fn join(State(s): State<AppState>, Path(group): Path<String>, Me(me): Me, headers: axum::http::HeaderMap) -> Result<axum::response::Response, ApiError> {
    let me = me.ok_or_else(not_logged_in)?;
    let group = group_name(&group)?;
    let exists: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM groups WHERE name = $1)").bind(&group).fetch_one(&s.db).await?;
    if !exists {
        return Err(no_such_group());
    }
    let already: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM memberships WHERE user_id = $1 AND group_name = $2)")
        .bind(me.id)
        .bind(&group)
        .fetch_one(&s.db)
        .await?;
    if already {
        return Ok(StatusCode::NO_CONTENT.into_response());
    }
    if crate::group_mod::banned(&s.db, me.id, &group).await? {
        return Err(you_are_banned());
    }
    crate::ip_bans::gate(&s.db, &group, me.id, &crate::auth::client_ip(&headers), "join").await?;
    if let Some(asked) = crate::shield_groups::join_instead(&s, &me, &group).await? {
        return Ok(asked);
    }
    let Added { name, joined: true, .. } = add_member(&s.db, me.id, &group).await? else {
        return Ok(StatusCode::NO_CONTENT.into_response());
    };
    log::info!("{name}: joined {group}");
    crate::trending::bump(&s.redis, &group, crate::trending::Event::Join);
    let row: Option<(Option<i64>, i64, bool)> = crate::db_pool::follow_up(|| {
        sqlx::query_as(concat!(
            "SELECT (EXTRACT(EPOCH FROM st.avatar_at))::bigint, (EXTRACT(EPOCH FROM m.joined_at))::bigint, ",
            crate::about_blocks::has_page_sql!("st"),
            " FROM memberships m JOIN users st ON st.id = m.user_id WHERE m.user_id = $1 AND m.group_name = $2",
        ))
        .bind(me.id)
        .bind(&group)
        .fetch_optional(&s.db)
    })
    .await?;
    let (avatar, joined, has_page) = row.map_or((None, 0, None), |(avatar, joined, has_page)| (avatar, joined, Some(has_page)));
    let members = member_count(&s.db, &group).await?;
    tell_also(&s, &group, "joined", json!({ "who": name, "avatar": avatar, "joined": joined, "members": members, "has_page": has_page }), std::slice::from_ref(&name)).await;
    Ok(StatusCode::NO_CONTENT.into_response())
}

pub(crate) struct Left {
    pub(crate) gone: bool,
    rotate: Option<i64>,
    emptied: Option<Emptied>,
}

async fn leave_locked(db: &PgPool, user: Uuid, group: &str, may_empty: bool) -> Result<Option<Left>, ApiError> {
    let mut tx = db.begin().await?;
    let lock = if may_empty { "UPDATE" } else { "NO KEY UPDATE" };
    sqlx::query(&format!("SELECT 1 FROM groups WHERE name = $1 FOR {lock}")).bind(group).execute(&mut *tx).await?;
    let (owner, owners, members): (bool, i64, i64) = sqlx::query_as(
        "SELECT EXISTS (SELECT 1 FROM memberships WHERE user_id = $1 AND group_name = $2 AND owner),
                (SELECT count(*) FROM memberships WHERE group_name = $2 AND owner),
                (SELECT count(*) FROM memberships WHERE group_name = $2)",
    )
    .bind(user)
    .bind(group)
    .fetch_one(&mut *tx)
    .await?;
    if !may_empty && members <= 1 {
        tx.rollback().await?;
        return Ok(None);
    }
    if owner && owners <= 1 && members > 1 {
        return Err(ApiError::new(StatusCode::FORBIDDEN, "name another owner first"));
    }
    let (gone, rotate) = crate::shield_groups::remove_in(&mut tx, user, group).await?;
    crate::group_mod::drop_roles(&mut *tx, group, user).await?;
    let emptied = if may_empty { delete_empty_in(&mut tx, group).await? } else { None };
    tx.commit().await?;
    Ok(Some(Left { gone, rotate, emptied }))
}

pub(crate) async fn leave_group(db: &PgPool, user: Uuid, group: &str) -> Result<Left, ApiError> {
    if let Some(left) = leave_locked(db, user, group, false).await? {
        return Ok(left);
    }
    leave_locked(db, user, group, true).await?.ok_or_else(no_such_group)
}

pub(crate) async fn even_if_hung_up<T: Send + 'static>(work: impl std::future::Future<Output = T> + Send + 'static) -> T {
    tokio::spawn(work).await.expect("a group task panicked")
}

pub(crate) async fn leave(State(s): State<AppState>, Path(group): Path<String>, Me(me): Me) -> Result<StatusCode, ApiError> {
    let me = me.ok_or_else(not_logged_in)?;
    let group = group_name(&group)?;
    even_if_hung_up(leave_and_tell(s, group, me)).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn leave_and_tell(s: AppState, group: String, me: crate::auth::Account) -> Result<(), ApiError> {
    let Left { gone, rotate, emptied } = leave_group(&s.db, me.id, &group).await?;
    if gone {
        log::info!("{}: left {group}", me.name);
        crate::voice::drop_from_voice(&s, &group, me.id).await;
    }
    if let Some(emptied) = emptied {
        tell_deleted_by_leaving(&s, &group, gone.then_some(me.name.as_str()), emptied.open).await;
        clear_deleted(&s, &group, &emptied).await;
        return Ok(());
    }
    if gone {
        let members = member_count(&s.db, &group).await?;
        tell_also(&s, &group, "left", json!({ "who": me.name, "by": "leave", "members": members }), std::slice::from_ref(&me.name)).await;
        crate::shield_groups::tell_rotate(&s, &group, "leave", rotate).await;
    }
    Ok(())
}

async fn set_primary(State(s): State<AppState>, Path(group): Path<String>, Me(me): Me) -> Result<StatusCode, ApiError> {
    let me = me.ok_or_else(not_logged_in)?;
    let group = group_name(&group)?;
    if !pick_primary(&s.db, me.id, &group).await? {
        return Err(ApiError::new(StatusCode::FORBIDDEN, "join it first"));
    }
    log::info!("{}: primary group {group}", me.name);
    Ok(StatusCode::NO_CONTENT)
}

pub(crate) async fn pick_primary(db: &PgPool, user: Uuid, group: &str) -> Result<bool, sqlx::Error> {
    let mut tx = db.begin().await?;
    let mine: Vec<String> = sqlx::query_scalar("SELECT group_name FROM memberships WHERE user_id = $1 FOR UPDATE").bind(user).fetch_all(&mut *tx).await?;
    if !mine.iter().any(|g| g == group) {
        return Ok(false);
    }
    sqlx::query("UPDATE memberships SET is_primary = false WHERE user_id = $1 AND is_primary AND group_name <> $2")
        .bind(user)
        .bind(group)
        .execute(&mut *tx)
        .await?;
    sqlx::query("UPDATE memberships SET is_primary = true WHERE user_id = $1 AND group_name = $2 AND NOT is_primary")
        .bind(user)
        .bind(group)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(true)
}

async fn clear_primary(State(s): State<AppState>, Path(group): Path<String>, Me(me): Me) -> Result<StatusCode, ApiError> {
    let me = me.ok_or_else(not_logged_in)?;
    let group = group_name(&group)?;
    sqlx::query("UPDATE memberships SET is_primary = false WHERE user_id = $1 AND group_name = $2 AND is_primary")
        .bind(me.id)
        .bind(&group)
        .execute(&s.db)
        .await?;
    Ok(StatusCode::NO_CONTENT)
}

pub(crate) struct Emptied {
    members: Vec<String>,
    emotes: Vec<(Uuid, String)>,
    banner: Option<i64>,
    open: bool,
    gone: notify::Gone,
}

async fn delete_empty_in(tx: &mut sqlx::PgConnection, group: &str) -> Result<Option<Emptied>, sqlx::Error> {
    delete_in(tx, group, true).await
}

pub(crate) async fn delete_in(tx: &mut sqlx::PgConnection, group: &str, only_empty: bool) -> Result<Option<Emptied>, sqlx::Error> {
    crate::db_pool::allow_big_change(tx).await?;
    let found: Option<(bool, bool, Option<i64>)> =
        sqlx::query_as("SELECT public, adult_content, (EXTRACT(EPOCH FROM banner_at))::bigint FROM groups WHERE name = $1 FOR UPDATE").bind(group).fetch_optional(&mut *tx).await?;
    let Some((public, adult, banner)) = found else { return Ok(None) };
    let members: Vec<String> = sqlx::query_scalar("SELECT u.name FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.group_name = $1").bind(group).fetch_all(&mut *tx).await?;
    if only_empty && !members.is_empty() {
        return Ok(None);
    }
    let emotes = sqlx::query_as("SELECT id, key FROM group_emotes WHERE group_name = $1").bind(group).fetch_all(&mut *tx).await?;
    let channels: Vec<String> = sqlx::query_scalar("SELECT name FROM channels WHERE server = $1 ORDER BY uid FOR UPDATE").bind(group).fetch_all(&mut *tx).await?;
    sqlx::query("DELETE FROM groups WHERE name = $1").bind(group).execute(&mut *tx).await?;
    crate::set_aside::group_deleted(&mut *tx, group).await?;
    let rooms: Vec<String> = channels.iter().map(|channel| notify::room_of(group, channel)).collect();
    let gone = notify::drop_rooms(&mut *tx, &rooms).await?;
    Ok(Some(Emptied { members, emotes, banner, open: crate::moderate::roster_public(public, adult), gone }))
}

async fn clear_deleted(s: &AppState, group: &str, emptied: &Emptied) {
    notify::tell_gone(&s.redis, &emptied.gone).await;
    crate::emotes::drop_files(s, &emptied.emotes).await;
    let _ = crate::s3::delete(&s.s3, &format!("groups/{group}/icon.jpg")).await;
    crate::group_mod::drop_banner_files(s, group, emptied.banner).await;
    crate::voice::forget_group(s, group).await;
    log::info!("deleted {group}");
}

async fn tell_deleted_by_leaving(s: &AppState, group: &str, leaver: Option<&str>, open: bool) {
    if open {
        let to: Vec<String> = leaver.into_iter().map(str::to_owned).collect();
        return tell_also(s, group, "deleted", json!({}), &to).await;
    }
    let mut r = s.redis.clone();
    if let Some(who) = leaver {
        presence::publish_group_tell(&mut r, group, "left", &json!({ "who": who, "by": "leave", "members": 0 }), &[who.to_owned()]).await;
    }
    let admins: Vec<Uuid> = s.admins.iter().map(|a| a.id).collect();
    presence::publish(&mut r, &crate::voice::kept_fact(group, "deleted", &json!({}), &admins)).await;
}

pub(crate) async fn delete_if_empty(s: &AppState, group: &str) -> Result<(), sqlx::Error> {
    let (s, group) = (s.clone(), group.to_owned());
    even_if_hung_up(async move {
        let mut tx = s.db.begin().await?;
        let emptied = delete_empty_in(&mut tx, &group).await?;
        tx.commit().await?;
        if let Some(emptied) = emptied {
            tell(&s, &group, "deleted", json!({})).await;
            clear_deleted(&s, &group, &emptied).await;
        }
        Ok(())
    })
    .await
}

async fn may_delete(db: &PgPool, group: &str, who: Uuid) -> Result<Option<bool>, sqlx::Error> {
    let row: Option<(bool, bool, bool)> = sqlx::query_as(
        "SELECT g.created_by_id IS NOT DISTINCT FROM $2,
                EXISTS (SELECT 1 FROM memberships m WHERE m.group_name = g.name AND m.user_id = $2 AND m.owner),
                EXISTS (SELECT 1 FROM memberships m WHERE m.group_name = g.name AND m.owner)
                OR NOT EXISTS (SELECT 1 FROM memberships m WHERE m.group_name = g.name AND m.user_id = $2)
         FROM groups g WHERE g.name = $1",
    )
    .bind(group)
    .bind(who)
    .fetch_optional(db)
    .await?;
    Ok(row.map(|(made_it, owner, kept_from_maker)| owner || (made_it && !kept_from_maker)))
}

async fn remove(State(s): State<AppState>, Path(group): Path<String>, Me(me): Me) -> Result<StatusCode, ApiError> {
    let who = me.ok_or_else(not_logged_in)?;
    let group = group_name(&group)?;
    let Some(mine) = may_delete(&s.db, &group, who.id).await? else { return Err(no_such_group()) };
    if !mine && !s.admins.iter().any(|a| a.id == who.id) {
        return Err(ApiError::new(StatusCode::FORBIDDEN, "not your group"));
    }
    even_if_hung_up(delete_and_tell(s, group, who.name)).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn delete_and_tell(s: AppState, group: String, by: String) -> Result<(), ApiError> {
    let mut tx = s.db.begin().await?;
    let emptied = delete_in(&mut tx, &group, false).await?.ok_or_else(no_such_group)?;
    tx.commit().await?;
    log::info!("{by}: deleted the group {group}");
    tell_also(&s, &group, "deleted", json!({}), &emptied.members).await;
    clear_deleted(&s, &group, &emptied).await;
    Ok(())
}

pub(crate) fn channel_names(server: &str, channel: &str) -> Result<(String, String), ApiError> {
    let server = group_name(server)?;
    let channel = group_name(channel)?;
    if RESERVED_CHANNELS.contains(&channel.as_str()) {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "that name is reserved"));
    }
    Ok((server, channel))
}

pub(crate) async fn channel_room(db: &PgPool, server: &str, channel: &str) -> Result<(String, String), ApiError> {
    let (server, channel) = channel_names(server, channel)?;
    let exists: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM channels WHERE server = $1 AND name = $2)")
        .bind(&server)
        .bind(&channel)
        .fetch_one(db)
        .await?;
    if !exists {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "no such channel"));
    }
    let room = format!("{server}/{channel}");
    Ok((server, room))
}

pub(crate) async fn member<'e>(db: impl sqlx::PgExecutor<'e>, user: Uuid, group: &str) -> Result<bool, sqlx::Error> {
    sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM memberships WHERE user_id = $1 AND group_name = $2)")
        .bind(user)
        .bind(group)
        .fetch_one(db)
        .await
}

pub(crate) const KEPT: &str = "(c.hidden OR EXISTS (SELECT 1 FROM channel_roles k WHERE k.server = c.server AND k.channel = c.name))";

pub(crate) fn sees_sql(user: &str, admin: &str) -> String {
    sees_with(user, admin, "JOIN memberships hm ON hm.user_id = rm.user_id AND hm.group_name = c.server")
}

pub(crate) fn member_sees_sql(user: &str, admin: &str) -> String {
    sees_with(user, admin, "")
}

fn sees_with(user: &str, admin: &str, in_group: &str) -> String {
    let channels_bit = crate::group_mod::CHANNELS;
    format!(
        "({admin}
          OR EXISTS (SELECT 1 FROM memberships om WHERE om.group_name = c.server AND om.user_id = {user} AND om.owner)
          OR EXISTS (SELECT 1 FROM role_members rm JOIN roles r ON r.id = rm.role_id {in_group}
                     WHERE r.group_name = c.server AND rm.user_id = {user} AND (r.perms & {channels_bit}) <> 0)
          OR NOT {KEPT}
          OR EXISTS (SELECT 1 FROM channel_roles cr JOIN role_members rm ON rm.role_id = cr.role_id {in_group}
                     WHERE cr.server = c.server AND cr.channel = c.name AND rm.user_id = {user}))"
    )
}

pub(crate) async fn visible_channels(db: &PgPool, server: &str, user: Option<Uuid>, admin: bool) -> Result<Vec<String>, sqlx::Error> {
    let sql = format!("SELECT c.name FROM channels c WHERE c.server = $1 AND {} ORDER BY c.position, c.created_at, c.name", sees_sql("$2", "$3"));
    sqlx::query_scalar(&sql).bind(server).bind(user).bind(admin).fetch_all(db).await
}

pub(crate) async fn may_see(db: &PgPool, server: &str, channel: &str, user: Option<Uuid>, admin: bool) -> Result<bool, sqlx::Error> {
    let sql = format!("SELECT EXISTS (SELECT 1 FROM channels c WHERE c.server = $1 AND c.name = $4 AND {})", sees_sql("$2", "$3"));
    sqlx::query_scalar(&sql).bind(server).bind(user).bind(admin).bind(channel).fetch_one(db).await
}

pub(crate) async fn seat_sees(db: &PgPool, server: &str, (channel, uid): (&str, Option<Uuid>), user: Uuid, admin: bool) -> Result<Option<bool>, sqlx::Error> {
    let sql = format!("SELECT {} FROM channels c WHERE c.server = $1 AND CASE WHEN $5::uuid IS NULL THEN c.name = $4 ELSE c.uid = $5 END", sees_sql("$2", "$3"));
    sqlx::query_scalar(&sql).bind(server).bind(user).bind(admin).bind(channel).bind(uid).fetch_optional(db).await
}

pub(crate) async fn name_of(db: &PgPool, server: &str, uid: Uuid) -> Result<Option<String>, sqlx::Error> {
    sqlx::query_scalar("SELECT name FROM channels WHERE server = $1 AND uid = $2").bind(server).bind(uid).fetch_optional(db).await
}

pub(crate) async fn visible_text_channels(db: &PgPool, server: &str, user: Option<Uuid>, admin: bool) -> Result<Vec<String>, sqlx::Error> {
    let sql = format!(
        "SELECT c.name FROM channels c WHERE c.server = $1 AND c.kind = 'text' AND {} AND {} ORDER BY c.position, c.created_at, c.name",
        sees_sql("$2", "$3"),
        shield_sql("$2", "$3")
    );
    sqlx::query_scalar(&sql).bind(server).bind(user).bind(admin).fetch_all(db).await
}

pub(crate) async fn text_channels_seen_by(
    db: &PgPool,
    server: &str,
    people: &[crate::chat_access::Person],
) -> Result<HashMap<crate::chat_access::Person, crate::chat_access::Seen>, sqlx::Error> {
    let sql = format!(
        "SELECT p.n, c.name FROM unnest($2::uuid[], $3::bool[]) WITH ORDINALITY AS p(uid, admin, n)
         JOIN channels c ON c.server = $1 AND c.kind = 'text' WHERE {} AND {}",
        sees_sql("p.uid", "p.admin"),
        shield_sql("p.uid", "p.admin")
    );
    let ids: Vec<Option<Uuid>> = people.iter().map(|(id, _)| *id).collect();
    let admins: Vec<bool> = people.iter().map(|(_, admin)| *admin).collect();
    let rows: Vec<(i64, String)> = sqlx::query_as(&sql).bind(server).bind(ids).bind(admins).fetch_all(db).await?;
    let mut seen = vec![HashSet::new(); people.len()];
    for (n, channel) in rows {
        if let Some(channels) = usize::try_from(n - 1).ok().and_then(|n| seen.get_mut(n)) {
            channels.insert(channel);
        }
    }
    Ok(people.iter().copied().zip(seen.into_iter().map(std::sync::Arc::new)).collect())
}

pub(crate) fn shield_sql(user: &str, admin: &str) -> String {
    format!(
        "({admin}
          OR NOT EXISTS (SELECT 1 FROM groups sg WHERE sg.name = c.server AND NOT sg.public)
          OR EXISTS (SELECT 1 FROM memberships sm WHERE sm.group_name = c.server AND sm.user_id = {user}))"
    )
}

pub(crate) async fn may_see_text(db: &PgPool, server: &str, channel: &str, user: Option<Uuid>, admin: bool) -> Result<bool, sqlx::Error> {
    Ok(text_channel_seen(db, server, channel, user, admin).await?.is_some())
}

pub(crate) async fn text_channel_seen(db: &PgPool, server: &str, channel: &str, user: Option<Uuid>, admin: bool) -> Result<Option<Uuid>, sqlx::Error> {
    let sql = format!("SELECT c.uid FROM channels c WHERE c.server = $1 AND c.name = $4 AND c.kind = 'text' AND {} AND {}", sees_sql("$2", "$3"), shield_sql("$2", "$3"));
    sqlx::query_scalar(&sql).bind(server).bind(user).bind(admin).bind(channel).fetch_optional(db).await
}

#[derive(Serialize)]
pub(crate) struct ChannelView {
    pub(crate) name: String,
    about: String,
    home: bool,
    can_delete: bool,
    can_edit: bool,
    made_by: Option<String>,
    cooldown: i32,
    kind: String,
    user_limit: i32,
    #[serde(skip_serializing_if = "Option::is_none")]
    uid: Option<Uuid>,
    #[serde(skip_serializing_if = "Option::is_none")]
    hidden: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    save_seq: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    name_seq: Option<i64>,
}

type ChannelRow = (String, String, Option<Uuid>, Option<String>, i32, String, i32, bool, Uuid, bool);
type ChannelRowInTurn = (String, String, Option<Uuid>, Option<String>, i32, String, i32, bool, Uuid, bool, i64, i64);

pub(crate) async fn channels_of<'e>(db: impl sqlx::PgExecutor<'e>, server: &str, user: Option<Uuid>, admin: bool, may_manage: bool) -> Result<Vec<ChannelView>, sqlx::Error> {
    let sql = format!(
        "SELECT c.name, c.about, c.created_by_id, maker.name, c.cooldown, c.kind, c.user_limit, c.home, c.uid, c.hidden, COALESCE((c.save_turns->>'seq')::bigint, 0), {NAME_SEQ_SQL} FROM channels c
         LEFT JOIN users maker ON maker.id = c.created_by_id
         WHERE c.server = $1 AND {} ORDER BY c.position, c.created_at, c.name",
        sees_sql("$2", "$3")
    );
    let rows: Vec<ChannelRowInTurn> = sqlx::query_as(&sql).bind(server).bind(user).bind(admin).fetch_all(db).await?;
    Ok(rows
        .into_iter()
        .map(|(name, about, made_by_id, made_by, cooldown, kind, user_limit, home, uid, hidden, seq, name_seq)| {
            let mine = user.is_some() && made_by_id == user;
            let counts = may_manage || admin;
            let can_edit = mine || counts;
            let can_delete = !home && can_edit;
            ChannelView { home, can_delete, can_edit, made_by: made_by.filter(|_| !home), name, about, cooldown, kind, user_limit, uid: Some(uid), hidden: Some(hidden), save_seq: counts.then_some(seq), name_seq: (mine && !counts).then_some(name_seq) }
        })
        .collect())
}

#[derive(Serialize)]
struct ServerView {
    name: String,
    slug: String,
    badge: String,
    color: String,
    text_color: Option<String>,
    about: String,
    members: i64,
    mine: bool,
    owner: bool,
    public: bool,
    title: Option<String>,
    tag: Option<i32>,
    icon: Option<i64>,
    banner: Option<i64>,
    can_channels: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    joined_at: Option<i64>,
    created_at: i64,
    favorite: bool,
    adult: bool,
    channels: Vec<ChannelView>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    muted: Vec<String>,
}

struct ExploreRow {
    name: String,
    slug: String,
    badge: String,
    color: String,
    text_color: Option<String>,
    about: String,
    members: i64,
    mine: bool,
    public: bool,
    title: Option<String>,
    tag: Option<i32>,
    icon: Option<i64>,
    banner: Option<i64>,
    can_channels: bool,
    joined_at: Option<i64>,
    created_at: i64,
    favorite: bool,
    adult: bool,
    channel: Option<String>,
    channel_about: Option<String>,
    can_edit: bool,
    home: Option<bool>,
    made_by: Option<String>,
    cooldown: Option<i32>,
    kind: Option<String>,
    user_limit: Option<i32>,
}

impl<'r> sqlx::FromRow<'r, sqlx::postgres::PgRow> for ExploreRow {
    fn from_row(row: &'r sqlx::postgres::PgRow) -> Result<Self, sqlx::Error> {
        use sqlx::Row;
        Ok(Self {
            name: row.try_get("name")?,
            slug: row.try_get("slug")?,
            badge: row.try_get("badge")?,
            color: row.try_get("color")?,
            text_color: row.try_get("text_color")?,
            about: row.try_get("about")?,
            members: row.try_get("members")?,
            mine: row.try_get("mine")?,
            public: row.try_get("public")?,
            title: row.try_get("title")?,
            tag: row.try_get("tag")?,
            icon: row.try_get("icon")?,
            banner: row.try_get("banner")?,
            can_channels: row.try_get("can_channels")?,
            joined_at: row.try_get("joined_at")?,
            created_at: row.try_get("created_at")?,
            favorite: row.try_get("favorite")?,
            adult: row.try_get("adult")?,
            channel: row.try_get("channel")?,
            channel_about: row.try_get("channel_about")?,
            can_edit: row.try_get("can_edit")?,
            home: row.try_get("home")?,
            made_by: row.try_get("made_by")?,
            cooldown: row.try_get("cooldown")?,
            kind: row.try_get("kind")?,
            user_limit: row.try_get("user_limit")?,
        })
    }
}

fn favorites_first(mut servers: Vec<ServerView>) -> Vec<ServerView> {
    servers.sort_by(|a, b| b.favorite.cmp(&a.favorite));
    servers
}

async fn explore_rows(db: &PgPool, user: Option<Uuid>, admin: bool) -> Result<Vec<ExploreRow>, sqlx::Error> {
    let sql = format!(
        "SELECT g.name, COALESCE(g.slug, g.name) AS slug, g.badge, g.color, g.text_color, g.about,
                (SELECT count(*) FROM memberships m WHERE m.group_name = g.name) AS members,
                EXISTS (SELECT 1 FROM memberships m WHERE m.group_name = g.name AND m.user_id = $1) AS mine,
                g.public, g.title, g.tag,
                (EXTRACT(EPOCH FROM g.icon_at))::bigint AS icon,
                (EXTRACT(EPOCH FROM g.banner_at))::bigint AS banner,
                (
                    EXISTS (SELECT 1 FROM memberships om WHERE om.group_name = g.name AND om.user_id = $1 AND om.owner)
                    OR $2
                    OR EXISTS (
                        SELECT 1 FROM role_members rm JOIN roles r ON r.id = rm.role_id
                        JOIN memberships hm ON hm.user_id = rm.user_id AND hm.group_name = r.group_name
                        WHERE r.group_name = g.name AND rm.user_id = $1 AND (r.perms & 4) <> 0
                    )
                ) AS can_channels,
                (EXTRACT(EPOCH FROM (SELECT jm.joined_at FROM memberships jm WHERE jm.group_name = g.name AND jm.user_id = $1)))::bigint AS joined_at,
                (EXTRACT(EPOCH FROM g.created_at))::bigint AS created_at,
                EXISTS (SELECT 1 FROM user_group_favorites f WHERE f.group_name = g.name AND f.user_id = $1) AS favorite,
                g.adult_content AS adult,
                c.name AS channel, c.about AS channel_about,
                COALESCE(c.name IS NOT NULL AND (
                    c.created_by_id = $1 OR $2
                    OR EXISTS (SELECT 1 FROM memberships om WHERE om.group_name = g.name AND om.user_id = $1 AND om.owner)
                    OR EXISTS (
                        SELECT 1 FROM role_members rm JOIN roles r ON r.id = rm.role_id
                        JOIN memberships hm ON hm.user_id = rm.user_id AND hm.group_name = r.group_name
                        WHERE r.group_name = g.name AND rm.user_id = $1 AND (r.perms & 4) <> 0
                    )
                ), false) AS can_edit,
                c.home, cm.name AS made_by, c.cooldown, c.kind, c.user_limit
         FROM groups g
         LEFT JOIN channels c ON c.server = g.name AND {}
         LEFT JOIN users cm ON cm.id = c.created_by_id
         WHERE (g.public AND NOT g.adult_content) OR EXISTS (SELECT 1 FROM memberships m WHERE m.group_name = g.name AND m.user_id = $1)
         ORDER BY g.created_at, g.name, c.position NULLS LAST, c.created_at, c.name",
        sees_sql("$1", "$2")
    );
    sqlx::query_as(&sql).bind(user).bind(admin).fetch_all(db).await
}

async fn explore(State(s): State<AppState>, Me(me): Me) -> ApiResult {
    let user = me.as_ref().map(|a| a.id);
    let admin = me.as_ref().is_some_and(|a| s.admins.iter().any(|admin| admin.id == a.id));
    let owned: Vec<String> = sqlx::query_scalar("SELECT group_name FROM memberships WHERE user_id = $1 AND owner").bind(user).fetch_all(&s.db).await?;
    let rows = explore_rows(&s.db, user, admin).await?;
    let cap = match user {
        Some(id) => owner_cap(&s.db, id, s.groups_per_owner).await?,
        None => s.groups_per_owner,
    };
    let mut mutes = mutes_of(&s.db, user).await?;
    let mut servers: Vec<ServerView> = Vec::new();
    for row in rows {
        if servers.last().is_none_or(|server| server.name != row.name) {
            let owner = owned.contains(&row.name);
            let muted = if row.mine { mutes.remove(&row.name).unwrap_or_default() } else { Vec::new() };
            servers.push(ServerView {
                name: row.name,
                slug: row.slug,
                badge: row.badge,
                color: row.color,
                text_color: row.text_color,
                about: row.about,
                members: row.members,
                mine: row.mine,
                owner,
                public: row.public,
                title: row.title,
                tag: row.tag,
                icon: row.icon,
                banner: row.banner,
                can_channels: row.can_channels,
                joined_at: row.joined_at,
                created_at: row.created_at,
                favorite: row.favorite,
                adult: row.adult,
                channels: Vec::new(),
                muted
            });
        }
        if let Some(name) = row.channel {
            let home = row.home.unwrap_or(false);
            let made_by = row.made_by.filter(|_| !home);
            servers.last_mut().unwrap().channels.push(ChannelView {
                name,
                about: row.channel_about.unwrap_or_default(),
                home,
                can_delete: !home && row.can_edit,
                can_edit: row.can_edit,
                made_by,
                cooldown: row.cooldown.unwrap_or(0),
                kind: row.kind.unwrap_or_else(|| "text".into()),
                user_limit: row.user_limit.unwrap_or(0),
                uid: None,
                hidden: None,
                save_seq: None,
                name_seq: None,
            });
        }
    }
    for server in &mut servers {
        server.muted.retain(|muted| server.channels.iter().any(|c| c.name == *muted));
    }
    let (yours, discover): (Vec<ServerView>, Vec<ServerView>) = servers.into_iter().partition(|server| server.mine);
    Ok(Json(json!({ "yours": favorites_first(yours), "discover": discover, "groups_per_owner": cap })))
}

#[derive(Deserialize)]
struct NewChannel {
    name: String,
    #[serde(default)]
    about: String,
    #[serde(default)]
    kind: Option<String>,
}

fn channel_kind(raw: Option<&str>) -> Result<&'static str, ApiError> {
    match raw {
        None => Ok(CHANNEL_KINDS[0]),
        Some(kind) => CHANNEL_KINDS
            .into_iter()
            .find(|k| *k == kind)
            .ok_or_else(|| ApiError::new(StatusCode::BAD_REQUEST, "kind is text or voice")),
    }
}

async fn create_channel(
    State(s): State<AppState>,
    Path(group): Path<String>,
    Me(me): Me,
    body: Result<Json<NewChannel>, JsonRejection>,
) -> Result<(StatusCode, Json<Value>), ApiError> {
    let who = me.ok_or_else(not_logged_in)?;
    let Json(body) = body?;
    let (server, channel) = channel_names(&group, &body.name)?;
    let about = clean_about(&body.about);
    let kind = channel_kind(body.kind.as_deref())?;
    let exists: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM groups WHERE name = $1)").bind(&server).fetch_one(&s.db).await?;
    if !exists {
        return Err(no_such_group());
    }
    if !member(&s.db, who.id, &server).await? {
        return Err(ApiError::new(StatusCode::FORBIDDEN, "join the group first"));
    }
    if !crate::group_mod::allows(&s, who.id, &server, crate::group_mod::CHANNELS).await? {
        return Err(ApiError::new(StatusCode::FORBIDDEN, "you can't add a channel"));
    }
    let uid = add_channel(&s.db, &s.redis, &server, &channel, &about, who.id, kind).await?;
    log::info!("{}: added {kind} #{channel} to {server}", who.name);
    tell(&s, &server, "channel", json!({ "channel": { "name": channel, "about": about, "made_by": who.name, "cooldown": 0, "kind": kind, "user_limit": 0, "home": false, "uid": uid } })).await;
    Ok((
        StatusCode::CREATED,
        Json(json!({ "name": channel, "about": about, "home": false, "can_delete": true, "can_edit": true, "made_by": who.name, "cooldown": 0, "kind": kind, "user_limit": 0, "uid": uid })),
    ))
}

fn channels_cap(kind: &str) -> i64 {
    if kind == CHANNEL_KINDS[1] {
        VOICE_CHANNELS_PER_SERVER
    } else {
        TEXT_CHANNELS_PER_SERVER
    }
}

fn channels_full(kind: &str, n: i64) -> Option<String> {
    let cap = channels_cap(kind);
    (n >= cap).then(|| format!("{kind} channels: {cap} at most"))
}

async fn add_channel(db: &PgPool, redis: &Redis, server: &str, channel: &str, about: &str, by: Uuid, kind: &str) -> Result<Uuid, ApiError> {
    let mut tx = db.begin().await?;
    sqlx::query("SELECT 1 FROM groups WHERE name = $1 FOR UPDATE").bind(server).execute(&mut *tx).await?;
    let n: i64 = sqlx::query_scalar("SELECT count(*) FROM channels WHERE server = $1 AND kind = $2").bind(server).bind(kind).fetch_one(&mut *tx).await?;
    if let Some(full) = channels_full(kind, n) {
        return Err(ApiError::new(StatusCode::FORBIDDEN, full));
    }
    let added: Option<Uuid> = sqlx::query_scalar(
        "INSERT INTO channels (server, name, about, created_by_id, position, kind, uid, lines_key)
         SELECT $1, $2, $3, $4, (SELECT COALESCE(max(position), -1) + 1 FROM channels WHERE server = $1), $5, u.id, $1::text || '/' || $2::text || '~' || u.id
         FROM gen_random_uuid() u(id)
         ON CONFLICT DO NOTHING RETURNING uid",
    )
    .bind(server)
    .bind(channel)
    .bind(about)
    .bind(by)
    .bind(kind)
    .fetch_optional(&mut *tx)
    .await?;
    let Some(uid) = added else {
        return Err(ApiError::new(StatusCode::CONFLICT, "name taken"));
    };
    let room = format!("{server}/{channel}");
    let gone = notify::drop_rooms(&mut tx, std::slice::from_ref(&room)).await?;
    free_streams(redis, &room).await?;
    tx.commit().await?;
    notify::tell_gone(redis, &gone).await;
    Ok(uid)
}

#[derive(Deserialize)]
struct ChannelCooldown {
    seconds: i32,
    #[serde(default)]
    uid: Option<String>,
    #[serde(default)]
    turn: Option<Turn>,
}

async fn set_channel_cooldown(
    State(s): State<AppState>,
    Path((group, channel)): Path<(String, String)>,
    Me(me): Me,
    body: Result<Json<ChannelCooldown>, JsonRejection>,
) -> ApiResult {
    let who = me.ok_or_else(not_logged_in)?;
    let Json(body) = body?;
    let uid = meant(body.uid.as_deref());
    let (server, channel) = channel_names(&group, &channel)?;
    if !(0..=MAX_CHANNEL_COOLDOWN_SECS).contains(&body.seconds) {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, format!("cooldown: 0 to {MAX_CHANNEL_COOLDOWN_SECS} seconds")));
    }
    let server = crate::group_mod::server(&s.db, &server).await?;
    if !member(&s.db, who.id, &server).await? {
        return Err(ApiError::new(StatusCode::FORBIDDEN, "join the group first"));
    }
    if !crate::group_mod::allows(&s, who.id, &server, crate::group_mod::CHANNELS).await? {
        return Err(ApiError::new(StatusCode::FORBIDDEN, "you can't set a channel's cooldown"));
    }
    let no_such_channel = || ApiError::new(StatusCode::NOT_FOUND, "no such channel");
    let mut tx = s.db.begin().await?;
    let held: Option<Uuid> = sqlx::query_scalar("SELECT uid FROM channels WHERE server = $1 AND CASE WHEN $3::uuid IS NULL THEN name = $2 ELSE uid = $3 END FOR NO KEY UPDATE")
        .bind(&server)
        .bind(&channel)
        .bind(uid)
        .fetch_optional(&mut *tx)
        .await?;
    let held = held.ok_or_else(no_such_channel)?;
    let (channel, now, mut book) = save_turns::of_channel(&mut tx, held).await?.ok_or_else(no_such_channel)?;
    let way = book.asks("cooldown", save_turns::by(who.id, &body.turn), save_turns::now_is(now == body.seconds));
    if way == Way::Write {
        sqlx::query("UPDATE channels SET cooldown = $2, save_turns = COALESCE($3, save_turns) WHERE uid = $1").bind(held).bind(body.seconds).bind(book.changed()).execute(&mut *tx).await?;
    }
    book.keep_in_channel(&mut tx, held).await?;
    tx.commit().await?;
    if way == Way::Left {
        return Err(save_turns::left());
    }
    log::info!("{}: the cooldown of #{channel} in {server} is {}s", who.name, body.seconds);
    tell_channel(&s, &server, held, "channel_cooldown", json!({ "channel": channel, "cooldown": body.seconds, "uid": held, "seq": book.seq() })).await;
    Ok(Json(json!({ "cooldown": body.seconds, "seq": book.seq() })))
}

#[derive(Deserialize)]
struct ChannelOrder {
    order: Vec<String>,
}

async fn take_turn(tx: &mut sqlx::Transaction<'_, sqlx::Postgres>, server: &str, uid: Uuid, name: Option<&str>) -> Result<(), sqlx::Error> {
    crate::db_pool::wait_shortly(tx).await?;
    sqlx::query("SELECT pg_advisory_xact_lock($1, hashtext($2::text))").bind(CHANNEL_SAVE_LOCK).bind(uid).execute(&mut **tx).await?;
    sqlx::query("SELECT 1 FROM channels WHERE server = $1 AND (uid = $2 OR name = $3) ORDER BY uid FOR NO KEY UPDATE").bind(server).bind(uid).bind(name).execute(&mut **tx).await?;
    crate::db_pool::allow_big_change(tx).await
}

async fn reorder_channels(State(s): State<AppState>, Path(group): Path<String>, Me(me): Me, body: Result<Json<ChannelOrder>, JsonRejection>) -> ApiResult {
    let who = me.ok_or_else(not_logged_in)?;
    let Json(body) = body?;
    let server = group_name(&group)?;
    let exists: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM groups WHERE name = $1)").bind(&server).fetch_one(&s.db).await?;
    if !exists {
        return Err(no_such_group());
    }
    if !member(&s.db, who.id, &server).await? {
        return Err(ApiError::new(StatusCode::FORBIDDEN, "join the group first"));
    }
    if !crate::group_mod::allows(&s, who.id, &server, crate::group_mod::CHANNELS).await? {
        return Err(ApiError::new(StatusCode::FORBIDDEN, "you can't move the channels"));
    }
    let known: HashMap<String, Uuid> = sqlx::query_as("SELECT name, uid FROM channels WHERE server = $1").bind(&server).fetch_all(&s.db).await?.into_iter().collect();
    let mut asked: Vec<Uuid> = Vec::with_capacity(known.len());
    for raw in &body.order {
        let name = raw.trim().to_lowercase();
        let Some(uid) = known.get(&name) else {
            return Err(ApiError::new(StatusCode::BAD_REQUEST, format!("no such channel: {raw}")));
        };
        if asked.contains(uid) {
            return Err(ApiError::new(StatusCode::BAD_REQUEST, format!("{name} is named twice")));
        }
        asked.push(*uid);
    }
    let mut tx = s.db.begin().await?;
    crate::group_mod::hold_keeps(&mut tx, &server).await?;
    sqlx::query("SELECT 1 FROM channels WHERE server = $1 ORDER BY uid FOR NO KEY UPDATE").bind(&server).execute(&mut *tx).await?;
    let mut current: Vec<(Uuid, String)> =
        sqlx::query_as("SELECT uid, name FROM channels WHERE server = $1 ORDER BY position, created_at, name").bind(&server).fetch_all(&mut *tx).await?;
    current.sort_by_key(|(uid, _)| asked.iter().position(|a| a == uid).unwrap_or(asked.len()));
    let (uids, order): (Vec<Uuid>, Vec<String>) = current.into_iter().unzip();
    let positions: Vec<i32> = (0..uids.len() as i32).collect();
    sqlx::query("UPDATE channels c SET position = o.position FROM unnest($1::uuid[], $2::int[]) AS o(uid, position) WHERE c.uid = o.uid")
        .bind(&uids)
        .bind(&positions)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    log::info!("{}: put the channels of {server} in order: {}", who.name, order.join(", "));
    if let Err(e) = tell_order(&s, &server, &order).await {
        log::warn!("{server}: cannot read who hears of channel_order: {e}");
    }
    Ok(Json(json!({ "order": order })))
}

#[derive(Deserialize)]
struct ChannelEdit {
    #[serde(default)]
    uid: Option<String>,
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    about: Option<String>,
    #[serde(default)]
    turn: Option<Turn>,
}

async fn reaches_channel(db: &PgPool, who: Uuid, server: &str, channel: &str, admin: bool) -> Result<String, ApiError> {
    let server = crate::group_mod::server(db, server).await?;
    if !admin && !member(db, who, &server).await? {
        return Err(ApiError::new(StatusCode::FORBIDDEN, "join the group first"));
    }
    if !may_see(db, &server, channel, Some(who), admin).await? {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "no such channel"));
    }
    Ok(server)
}

async fn edit_channel(State(s): State<AppState>, Path((group, channel)): Path<(String, String)>, Me(me): Me, body: Result<Json<ChannelEdit>, JsonRejection>) -> ApiResult {
    let who = me.ok_or_else(not_logged_in)?;
    let Json(body) = body?;
    even_if_hung_up(async move {
        let uid = meant(body.uid.as_deref());
        let channel = named_now(&s, who.id, &group, uid).await?.unwrap_or(channel);
        by_uid(&s, who.id, &group, channel, uid, |channel| change_channel(&s, &group, channel, &who, &body)).await
    })
    .await
}

async fn named_now(s: &AppState, who: Uuid, server: &str, uid: Option<Uuid>) -> Result<Option<String>, ApiError> {
    let Some(uid) = uid else { return Ok(None) };
    let server = crate::group_mod::server(&s.db, &group_name(server)?).await?;
    let admin = s.admins.iter().any(|a| a.id == who);
    Ok(name_seen(&s.db, who, admin, &server, uid).await?)
}

async fn channel_named(s: &AppState, who: Uuid, server: &str, uid: Option<Uuid>) -> Result<Option<String>, ApiError> {
    let (Some(seen), Some(uid)) = (named_now(s, who, server, uid).await?, uid) else { return Ok(None) };
    if let Err(e) = rename_over(&s.db, uid).await {
        log::warn!("#{seen}: a rename still runs: {e}");
    }
    named_now(s, who, server, Some(uid)).await
}

async fn name_seen(db: &PgPool, who: Uuid, admin: bool, server: &str, uid: Uuid) -> Result<Option<String>, sqlx::Error> {
    let sql = format!(
        "SELECT c.name FROM channels c WHERE c.server = $1 AND c.uid = $4
         AND ($3 OR EXISTS (SELECT 1 FROM memberships m WHERE m.group_name = c.server AND m.user_id = $2)) AND {}",
        sees_sql("$2", "$3")
    );
    sqlx::query_scalar(&sql).bind(server).bind(who).bind(admin).bind(uid).fetch_optional(db).await
}

async fn rename_over(db: &PgPool, uid: Uuid) -> Result<(), sqlx::Error> {
    sqlx::query("SELECT 1 FROM channels WHERE uid = $1 FOR SHARE").bind(uid).execute(db).await?;
    Ok(())
}

const RENAMES_FOLLOWED: usize = 3;

pub(crate) async fn by_uid<F: std::future::Future<Output = ApiResult>>(s: &AppState, who: Uuid, server: &str, mut channel: String, uid: Option<Uuid>, work: impl Fn(String) -> F) -> ApiResult {
    for _ in 0..RENAMES_FOLLOWED {
        match work(channel.clone()).await {
            Err(e) if e.status() == StatusCode::NOT_FOUND => match channel_named(s, who, server, uid).await? {
                Some(now) if now != channel => channel = now,
                _ => return Err(e),
            },
            done => return done,
        }
    }
    work(channel).await
}

async fn channel_row<'e>(db: impl sqlx::PgExecutor<'e>, server: &str, channel: &str, uid: Option<Uuid>) -> Result<Option<ChannelRow>, sqlx::Error> {
    sqlx::query_as(
        "SELECT c.name, c.about, c.created_by_id, maker.name, c.cooldown, c.kind, c.user_limit, c.home, c.uid, c.hidden FROM channels c
         LEFT JOIN users maker ON maker.id = c.created_by_id
         WHERE c.server = $1 AND CASE WHEN $3::uuid IS NULL THEN c.name = $2 ELSE c.uid = $3 END",
    )
    .bind(server)
    .bind(channel)
    .bind(uid)
    .fetch_optional(db)
    .await
}

fn edited((name, about, _, made_by, cooldown, kind, user_limit, home, uid, hidden): ChannelRow, seq: Option<i64>) -> Json<Value> {
    Json(json!(ChannelView {
        name,
        about,
        home,
        can_delete: !home,
        can_edit: true,
        made_by: made_by.filter(|_| !home),
        cooldown,
        kind,
        user_limit,
        uid: Some(uid),
        hidden: Some(hidden),
        save_seq: seq,
        name_seq: None,
    }))
}

fn naming(Json(mut channel): Json<Value>, left: &[&str]) -> Json<Value> {
    if !left.is_empty() {
        channel["left"] = json!(left);
    }
    Json(channel)
}

async fn change_channel(s: &AppState, group: &str, channel: String, who: &Account, body: &ChannelEdit) -> ApiResult {
    let (server, channel) = channel_names(&group, &channel)?;
    let server = reaches_channel(&s.db, who.id, &server, &channel, s.admins.iter().any(|a| a.id == who.id)).await?;
    if body.name.is_none() && body.about.is_none() {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "a name or an about"));
    }
    let wanted = body.name.as_deref().map(|raw| channel_names(&server, raw)).transpose()?.map(|(_, name)| name);
    let no_such_channel = || ApiError::new(StatusCode::NOT_FOUND, "no such channel");
    let row = channel_row(&s.db, &server, &channel, None).await?.ok_or_else(no_such_channel)?;
    let (made_by_id, uid) = (row.2, row.8);
    let meant = meant(body.uid.as_deref());
    if meant.is_some_and(|meant| meant != uid) {
        return Err(no_such_channel());
    }
    let manages = crate::group_mod::allows(&s, who.id, &server, crate::group_mod::CHANNELS).await?;
    if made_by_id != Some(who.id) && !manages {
        return Err(ApiError::new(StatusCode::FORBIDDEN, "not your channel"));
    }
    let reworded = body.about.as_deref().map(clean_about);
    let stored = |row: &ChannelRow| wanted.as_ref().is_none_or(|name| *name == row.0) && reworded.as_ref().is_none_or(|about| *about == row.1);
    let by = save_turns::by(who.id, &body.turn);
    if meant.is_none() && by.is_none() && stored(&row) {
        return Ok(edited(row, None));
    }
    let mut tx = s.db.begin().await?;
    take_turn(&mut tx, &server, uid, wanted.as_deref()).await?;
    let row = channel_row(&mut *tx, &server, &channel, Some(uid)).await?.filter(|row| meant.is_some() || row.0 == channel).ok_or_else(no_such_channel)?;
    let (.., mut book) = save_turns::of_channel(&mut tx, uid).await?.ok_or_else(no_such_channel)?;
    let asked = usize::from(wanted.is_some()) + usize::from(reworded.is_some());
    let mut left = Vec::new();
    let mut writes = |part: &'static str, same: bool| {
        let way = book.asks_part(part, part, by, save_turns::now_is(same));
        if way == Way::Left {
            left.push(part);
        }
        way == Way::Write
    };
    let wanted = wanted.filter(|name| writes("name", *name == row.0));
    let reworded = reworded.filter(|about| writes("about", *about == row.1));
    let as_it_was = wanted.as_ref().is_none_or(|name| *name == row.0) && reworded.as_ref().is_none_or(|about| *about == row.1);
    if as_it_was {
        book.keep_in_channel(&mut tx, uid).await?;
        tx.commit().await?;
        return if left.len() == asked { Err(save_turns::left()) } else { Ok(naming(edited(row, manages.then(|| book.seq())), &left)) };
    }
    let (channel, was_about, kind) = (row.0.clone(), row.1.clone(), row.5.clone());
    let name = wanted.unwrap_or_else(|| channel.clone());
    let renaming = name != channel;
    let old_room = format!("{server}/{channel}");
    let new_room = format!("{server}/{name}");
    let done: Result<Option<String>, sqlx::Error> =
        sqlx::query_scalar(&format!("UPDATE channels SET name = $3, about = COALESCE($4, about), save_turns = COALESCE($6, save_turns){} WHERE server = $1 AND name = $2 AND uid = $5 RETURNING about", if renaming { format!(", {RENAME_KEEPS_KEY}") } else { String::new() }))
            .bind(&server)
            .bind(&channel)
            .bind(&name)
            .bind(&reworded)
            .bind(uid)
            .bind(book.changed())
            .fetch_optional(&mut *tx)
            .await;
    let now_about = match done {
        Ok(Some(about)) => about,
        Ok(None) => return Err(no_such_channel()),
        Err(e) if crate::unique_violation(&e) => return Err(ApiError::new(StatusCode::CONFLICT, "name taken")),
        Err(e) => return Err(e.into()),
    };
    let (mut gone, mut holders) = (notify::Gone::new(), Vec::new());
    if renaming {
        let admins: Vec<Uuid> = s.admins.iter().map(|a| a.id).collect();
        (gone, holders) = notify::rename_room(&mut tx, &old_room, &new_room, &admins).await?;
        free_streams(&s.redis, &new_room).await?;
    }
    let voice = renaming && kind == CHANNEL_KINDS[1];
    if voice {
        crate::voice::rename_room(&s, &server, (&channel, uid), &name).await?;
    } else if renaming {
        if let Err(e) = move_stream(&s.redis, &old_room, &new_room).await {
            move_stream_back(&s.redis, &new_room, &old_room).await;
            return Err(e);
        }
    }
    if let Err(e) = tx.commit().await {
        if voice {
            crate::voice::unrename_room(&s, &server, (&channel, uid), &name).await;
        } else if renaming {
            move_stream_back(&s.redis, &new_room, &old_room).await;
        }
        return Err(e.into());
    }
    if renaming {
        notify::tell_gone(&s.redis, &gone).await;
        if voice {
            if let Err(e) = crate::voice::follow_rename(&s, &server, (&channel, uid), &name).await {
                log::warn!("{old_room}: the seats were not moved to {new_room}: {}", e.message());
            }
        }
        log::info!("{}: renamed #{channel} in {server} to #{name}", who.name);
        tell_channel_also(&s, &server, uid, "channel_renamed", json!({ "channel": channel, "name": name, "uid": uid, "seq": book.seq() }), &holders).await;
    }
    if let Some(about) = reworded.filter(|about| *about != was_about) {
        log::info!("{}: changed the about of #{name} in {server}", who.name);
        tell_channel(&s, &server, uid, "channel_about", json!({ "channel": name, "about": about, "uid": uid, "seq": book.seq() })).await;
    }
    Ok(naming(edited((name, now_about, row.2, row.3, row.4, kind, row.6, row.7, uid, row.9), (manages || renaming).then(|| book.seq())), &left))
}

pub(crate) const CHANNEL_CHANGED: &str = "that channel has changed";
pub(crate) const CHANNEL_CHANGED_CODE: &str = "channel_changed";

#[derive(Default, Deserialize)]
struct Meant {
    uid: Option<String>,
}

pub(crate) fn meant(uid: Option<&str>) -> Option<Uuid> {
    uid.map(|uid| Uuid::parse_str(uid).unwrap_or_default())
}

async fn delete_channel(State(s): State<AppState>, Path((group, channel)): Path<(String, String)>, Query(asked): Query<Meant>, Me(me): Me) -> Result<StatusCode, ApiError> {
    let who = me.ok_or_else(not_logged_in)?;
    let (server, channel) = channel_names(&group, &channel)?;
    let server = reaches_channel(&s.db, who.id, &server, &channel, s.admins.iter().any(|a| a.id == who.id)).await?;
    let row: Option<(Option<Uuid>, bool, Uuid, String)> = sqlx::query_as("SELECT created_by_id, home, uid, kind FROM channels WHERE server = $1 AND name = $2")
        .bind(&server)
        .bind(&channel)
        .fetch_optional(&s.db)
        .await?;
    let Some((made_channel, home, uid, kind)) = row else {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "no such channel"));
    };
    if meant(asked.uid.as_deref()).is_some_and(|meant| meant != uid) {
        return Err(ApiError::new(StatusCode::CONFLICT, CHANNEL_CHANGED).code(CHANNEL_CHANGED_CODE));
    }
    if home {
        return Err(ApiError::new(StatusCode::FORBIDDEN, "the home channel stays"));
    }
    if made_channel != Some(who.id) && !crate::group_mod::allows(&s, who.id, &server, crate::group_mod::CHANNELS).await? {
        return Err(ApiError::new(StatusCode::FORBIDDEN, "not your channel"));
    }
    even_if_hung_up(delete_channel_and_tell(s, server, channel, (uid, kind), who.name)).await?;
    Ok(StatusCode::NO_CONTENT)
}

pub(crate) async fn delete_channel_and_tell(s: AppState, server: String, channel: String, (uid, kind): (Uuid, String), by: String) -> Result<(), ApiError> {
    let mut tx = s.db.begin().await?;
    crate::db_pool::allow_big_change(&mut tx).await?;
    if kind == CHANNEL_KINDS[1] {
        crate::group_mod::hold_keeps(&mut tx, &server).await?;
    }
    let there: Option<i32> = sqlx::query_scalar("SELECT 1 FROM channels WHERE uid = $1 AND server = $2 AND name = $3 FOR UPDATE")
        .bind(uid)
        .bind(&server)
        .bind(&channel)
        .fetch_optional(&mut *tx)
        .await?;
    if there.is_none() {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "no such channel"));
    }
    let kept: bool = sqlx::query_scalar(&format!("SELECT {KEPT} FROM channels c WHERE c.uid = $1")).bind(uid).fetch_one(&mut *tx).await?;
    let roles: Vec<Uuid> = sqlx::query_scalar("DELETE FROM channel_roles WHERE server = $1 AND channel = $2 RETURNING role_id").bind(&server).bind(&channel).fetch_all(&mut *tx).await?;
    let deleted: Option<(Uuid, String)> = sqlx::query_as(concat!(
        "DELETE FROM channels c WHERE c.server = $1 AND c.name = $2
         AND (c.kind <> 'voice' OR EXISTS (SELECT 1 FROM channels o WHERE o.server = $1 AND o.name <> $2 AND o.kind = 'voice'))
         RETURNING c.uid, ",
        crate::set_aside::key_sql!("c"),
    ))
    .bind(&server)
    .bind(&channel)
    .fetch_optional(&mut *tx)
    .await?;
    let Some((uid, key)) = deleted else {
        return Err(ApiError::new(StatusCode::FORBIDDEN, "the last voice channel stays"));
    };
    crate::set_aside::channel_deleted(&mut tx, &server, &key, kept).await?;
    let room = format!("{server}/{channel}");
    let gone = notify::drop_rooms(&mut tx, std::slice::from_ref(&room)).await?;
    tx.commit().await?;
    notify::tell_gone(&s.redis, &gone).await;
    log::info!("{by}: removed #{channel} from {server}");
    crate::voice::drop_channel_from_voice(&s, &server, Some((&channel, uid))).await;
    let only = seers_by_role(&s, &server, kept, &roles).await;
    tell_only(&s, &server, "unchannel", json!({ "channel": channel, "uid": uid }), only, &[]).await;
    Ok(())
}

pub(crate) async fn muted_in<'e>(db: impl sqlx::PgExecutor<'e>, user: Option<Uuid>, server: &str, seen: &[String]) -> Result<Vec<String>, sqlx::Error> {
    let Some(user) = user else { return Ok(Vec::new()) };
    sqlx::query_scalar("SELECT channel FROM channel_mutes WHERE user_id = $1 AND server = $2 AND channel = ANY($3) ORDER BY channel")
        .bind(user)
        .bind(server)
        .bind(seen)
        .fetch_all(db)
        .await
}

pub(crate) async fn mutes_of(db: &PgPool, user: Option<Uuid>) -> Result<HashMap<String, Vec<String>>, sqlx::Error> {
    let Some(user) = user else { return Ok(HashMap::new()) };
    let rows: Vec<(String, String)> = sqlx::query_as("SELECT server, channel FROM channel_mutes WHERE user_id = $1 ORDER BY server, channel").bind(user).fetch_all(db).await?;
    Ok(mutes_by_server(rows))
}

fn mutes_by_server(rows: Vec<(String, String)>) -> HashMap<String, Vec<String>> {
    let mut by_server: HashMap<String, Vec<String>> = HashMap::new();
    for (server, channel) in rows {
        by_server.entry(server).or_default().push(channel);
    }
    by_server
}

async fn channel_to_mute(s: &AppState, me: Uuid, group: &str, channel: &str) -> Result<(String, String), ApiError> {
    let (server, channel) = channel_names(group, channel)?;
    if !may_see(&s.db, &server, &channel, Some(me), s.admins.iter().any(|a| a.id == me)).await? {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "no such channel"));
    }
    Ok((server, channel))
}

async fn mute_channel(State(s): State<AppState>, Path((group, channel)): Path<(String, String)>, Me(me): Me) -> Result<StatusCode, ApiError> {
    let me = me.ok_or_else(not_logged_in)?;
    let (server, channel) = channel_to_mute(&s, me.id, &group, &channel).await?;
    sqlx::query("INSERT INTO channel_mutes (user_id, server, channel) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING")
        .bind(me.id)
        .bind(&server)
        .bind(&channel)
        .execute(&s.db)
        .await?;
    log::info!("{}: muted #{channel} in {server}", me.name);
    Ok(StatusCode::NO_CONTENT)
}

async fn unmute_channel(State(s): State<AppState>, Path((group, channel)): Path<(String, String)>, Me(me): Me) -> Result<StatusCode, ApiError> {
    let me = me.ok_or_else(not_logged_in)?;
    let (server, channel) = channel_to_mute(&s, me.id, &group, &channel).await?;
    let lifted = sqlx::query("DELETE FROM channel_mutes WHERE user_id = $1 AND server = $2 AND channel = $3")
        .bind(me.id)
        .bind(&server)
        .bind(&channel)
        .execute(&s.db)
        .await?;
    if lifted.rows_affected() > 0 {
        log::info!("{}: unmuted #{channel} in {server}", me.name);
    }
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize)]
struct ReadBody {
    id: i64,
    #[serde(default)]
    uid: Option<String>,
}

async fn read_channel(State(s): State<AppState>, Path((group, channel)): Path<(String, String)>, Me(me): Me, body: Result<Option<Json<ReadBody>>, JsonRejection>) -> Result<StatusCode, ApiError> {
    let me = me.ok_or_else(not_logged_in)?;
    let (server, mut channel) = channel_names(&group, &channel)?;
    let admin = s.admins.iter().any(|a| a.id == me.id);
    let body = body?.map(|Json(body)| body);
    let upto = body.as_ref().map(|body| body.id);
    let meant = meant(body.and_then(|body| body.uid).as_deref());
    if let Some(uid) = meant {
        let now: Option<String> = sqlx::query_scalar("SELECT name FROM channels WHERE uid = $1 AND server = $2").bind(uid).bind(&server).fetch_optional(&s.db).await?;
        let Some(now) = now else { return Ok(StatusCode::NO_CONTENT) };
        if now != channel && !may_see(&s.db, &server, &now, Some(me.id), admin).await? {
            return Ok(StatusCode::NO_CONTENT);
        }
        channel = now;
    }
    let room = notify::room_of(&server, &channel);
    let changed = notify::channel_read(&s.db, me.id, admin, &room, meant, upto).await?;
    if changed || upto.is_some() {
        presence::publish_chat_read(&mut s.redis.clone(), &me.name, &room, upto).await;
    }
    Ok(StatusCode::NO_CONTENT)
}

const LINES_TAG: HeaderName = HeaderName::from_static("x-lines-tag");

fn lines_tag(pages: &[(String, Vec<Line>)], limit: usize) -> String {
    let mut hash = Sha256::new();
    for (channel, lines) in pages {
        hash.update(json!([channel, lines[lines.len().saturating_sub(limit)..]]).to_string());
    }
    format!("{limit}-{}", crate::fleet_sign::hex(&hash.finalize()[..16]))
}

fn same_lines(pages: &[(String, Vec<Line>)], seen: &str) -> bool {
    let limit = seen.split_once('-').and_then(|(limit, _)| limit.parse().ok());
    limit.is_some_and(|limit| lines_tag(pages, limit) == seen)
}

async fn messages(State(s): State<AppState>, Path(group): Path<String>, Query(q): Query<MessagesQuery>, Me(me): Me) -> Result<Response, ApiError> {
    let server = group_name(&group)?;
    let limit = q.limit.unwrap_or(MESSAGES_PER_CHANNEL).clamp(1, MESSAGES_PER_CHANNEL);
    let before = match (&q.before, &q.channel) {
        (Some(_), None) => return Err(ApiError::new(StatusCode::BAD_REQUEST, "before needs a channel")),
        (Some(id), Some(_)) => Some(crate::history::stream_id(id)?),
        (None, _) => None,
    };
    let user = me.as_ref().map(|a| a.id);
    let admin = me.as_ref().is_some_and(|a| s.admins.iter().any(|admin| admin.id == a.id));
    let mut channels = visible_text_channels(&s.db, &server, user, admin).await?;
    if channels.is_empty() {
        return Err(no_such_group());
    }
    if let Some(one) = &q.channel {
        if !channels.contains(one) {
            return Err(ApiError::new(StatusCode::NOT_FOUND, "no such channel"));
        }
        channels = vec![one.clone()];
    }
    let top = before.as_ref().map_or_else(|| "+".to_owned(), |id| format!("({id}"));
    let mut pipe = redis::pipe();
    for channel in &channels {
        pipe.cmd("XREVRANGE").arg(room_key(&format!("{server}/{channel}"))).arg(&top).arg("-").arg("COUNT").arg(limit);
    }
    let mut r = s.redis.clone();
    let replies: Vec<StreamRangeReply> = pipe.query_async(&mut r).await?;
    let rooms: Vec<String> = channels.iter().map(|channel| format!("{server}/{channel}")).collect();
    let found = pages_from(&mut r, rooms.iter().map(String::as_str).zip(replies.into_iter().map(|reply| reply.ids)).collect()).await?;
    let mut pages: Vec<(String, Vec<Line>)> = rooms
        .into_iter()
        .zip(found)
        .map(|(room, mut lines)| {
            lines.reverse();
            (room, lines)
        })
        .collect();
    if crate::history::enabled() {
        crate::history::fill_pages(&s.db, &mut pages, before.as_deref(), limit).await?;
    }
    let mut pages: Vec<(String, Vec<Line>)> = channels.into_iter().zip(pages.into_iter().map(|(_, lines)| lines)).collect();
    with_faces(&s.db, pages.iter_mut().flat_map(|(_, lines)| lines.iter_mut())).await;
    let rooms: Vec<String> = pages.iter().map(|(channel, _)| format!("{server}/{channel}")).collect();
    let mut all: Vec<(&str, &mut Line)> = Vec::new();
    for (room, (_, lines)) in rooms.iter().zip(pages.iter_mut()) {
        all.extend(lines.iter_mut().map(|l| (room.as_str(), l)));
    }
    crate::reactions::with_reactions(&s.db, user, all).await;
    let mut all: Vec<(&str, &mut Line)> = Vec::new();
    for (room, (_, lines)) in rooms.iter().zip(pages.iter_mut()) {
        all.extend(lines.iter_mut().map(|l| (room.as_str(), l)));
    }
    crate::unfurl::with_embeds(&s.db, all).await;
    if q.seen.is_some_and(|seen| same_lines(&pages, &seen)) {
        return Ok(StatusCode::NO_CONTENT.into_response());
    }
    let tag = lines_tag(&pages, limit);
    let out: serde_json::Map<String, Value> = pages.into_iter().map(|(channel, lines)| (channel, json!(lines))).collect();
    Ok(([(LINES_TAG, tag)], Json(Value::Object(out))).into_response())
}

#[derive(Deserialize)]
struct MessagesQuery {
    limit: Option<usize>,
    channel: Option<String>,
    before: Option<String>,
    seen: Option<String>,
}

pub(crate) fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/explore", get(explore).layer(axum::middleware::from_fn(crate::media::anon_public)))
        .route("/api/groups", get(list).layer(axum::middleware::from_fn(crate::media::anon_public)).post(create))
        .route("/api/groups/{group}", get(crate::group_mod::room).layer(axum::middleware::from_fn(crate::media::anon_public)).delete(remove))
        .route("/api/groups/{group}/join", post(join))
        .route("/api/groups/{group}/leave", post(leave))
        .route("/api/groups/{group}/primary", put(set_primary).delete(clear_primary))
        .route("/api/groups/{group}/favorite", post(favorite).delete(unfavorite))
        .route("/api/groups/{group}/channels", post(create_channel).put(reorder_channels))
        .route("/api/groups/{group}/channels/{channel}", put(edit_channel).delete(delete_channel))
        .route("/api/groups/{group}/channels/{channel}/cooldown", put(set_channel_cooldown))
        .route("/api/groups/{group}/channels/{channel}/mute", put(mute_channel).delete(unmute_channel))
        .route("/api/groups/{group}/channels/{channel}/read", put(read_channel))
        .route("/api/groups/{group}/messages", get(messages))
}

#[cfg(test)]
mod tests {
    use super::*;

    async fn test_redis() -> Redis {
        crate::connect_redis(&std::env::var("REDIS_URL").unwrap_or_else(|_| "redis://127.0.0.1:6379/15".into())).await
    }

    #[allow(clippy::too_many_arguments)]
    async fn make_group(db: &PgPool, maker: Uuid, name: &str, title: &str, badge: &str, color: &str, about: &str, public: bool, per_owner: i64) -> Result<(String, i32), ApiError> {
        super::make_group(db, &test_redis().await, maker, name, title, badge, color, None, about, public, per_owner).await
    }

    async fn add_channel(db: &PgPool, server: &str, channel: &str, about: &str, by: Uuid, kind: &str) -> Result<Uuid, ApiError> {
        super::add_channel(db, &test_redis().await, server, channel, about, by, kind).await
    }

    fn said(id: u64) -> Line {
        serde_json::from_value(json!({
            "id": format!("{id}-0"), "from": "ann", "text": format!("line {id}"), "verified": true, "groups": [], "avatar": null, "oauth_verified": false, "at": id
        }))
        .unwrap()
    }

    #[test]
    fn lines_are_the_same_only_while_every_line_seen_is_there_and_nothing_came() {
        let page = |ids: std::ops::RangeInclusive<u64>| ids.map(said).collect::<Vec<_>>();
        let all = |talk: Vec<Line>| vec![("general".to_owned(), page(1..=3)), ("talk".to_owned(), talk)];
        let seen = lines_tag(&all(page(19..=100)), 82);
        assert!(same_lines(&all(page(1..=100)), &seen), "older lines the page never had do not count");
        assert!(!same_lines(&all(page(1..=101)), &seen), "a new line");
        for gone in [19, 50, 100] {
            let left = page(1..=100).into_iter().filter(|l| l.id != format!("{gone}-0")).collect();
            assert!(!same_lines(&all(left), &seen), "line {gone} deleted");
        }
        let swapped = page(1..=101).into_iter().filter(|l| l.id != "19-0").collect();
        assert!(!same_lines(&all(swapped), &seen), "one deleted and one new");
        let mut worn = page(1..=100);
        worn[60].reactions.push(crate::reactions::Reaction { emoji: "🔥".into(), count: 1, who: vec!["bob".into()], me: false });
        assert!(!same_lines(&all(worn), &seen), "a reaction");
        assert!(!same_lines(&all(Vec::new()), &seen), "every line deleted");
        assert!(!same_lines(&all(page(1..=100))[..1], &seen), "a channel this login no longer sees");
        let renamed = vec![("general".to_owned(), page(1..=3)), ("chat".to_owned(), page(1..=100))];
        assert!(!same_lines(&renamed, &seen), "a channel renamed");
        for bad in ["", "82", "82-", "-", "x-1", "0-", "99999999999999999999999-1"] {
            assert!(!same_lines(&all(page(1..=100)), bad), "{bad}");
        }
    }

    #[tokio::test]
    #[ignore]
    async fn the_lines_are_answered_again_only_when_something_in_them_changed() {
        let db = crate::auth::tests::test_db().await;
        let s = crate::test_state(db.clone(), crate::shield::Config::from_vars(|_| None)).await;
        let tail = &crate::github_gate::random_hex()[..8];
        let name = format!("ann{tail}");
        let ann = crate::auth::tests::row(&db, &name, None).await;
        let (server, _) = make_group(&db, ann, &name, &format!("tag{tail}"), "TAG", "#f2cc60", "", true, 5).await.unwrap();
        let room = room_key(&format!("{server}/{GENERAL}"));
        for id in 1..=100 {
            redis::cmd("XADD").arg(&room).arg(format!("{id}-0")).arg(&["from", "ann", "text", "hi", "v", "1"]).exec_async(&mut s.redis.clone()).await.unwrap();
        }
        let ask = async |limit: Option<usize>, seen: Option<String>| {
            let q = MessagesQuery { limit, channel: None, before: None, seen };
            let res = messages(State(s.clone()), Path(server.clone()), Query(q), Me(None)).await.ok().expect("an answer");
            let tag = res.headers().get(LINES_TAG).map(|tag| tag.to_str().unwrap().to_owned());
            let status = res.status();
            let body = axum::body::to_bytes(res.into_body(), usize::MAX).await.unwrap();
            let lines = serde_json::from_slice::<Value>(&body).ok().map(|v| v[GENERAL].as_array().unwrap().len());
            (status, tag, lines)
        };
        let (status, tag, lines) = ask(Some(82), None).await;
        assert_eq!((status, lines), (StatusCode::OK, Some(82)));
        assert_eq!(ask(None, tag.clone()).await, (StatusCode::NO_CONTENT, None, None), "nothing changed: no body");
        let mut redis = s.redis.clone();
        redis::cmd("XDEL").arg(&room).arg("19-0").exec_async(&mut redis).await.unwrap();
        let (status, whole, lines) = ask(None, tag.clone()).await;
        assert_eq!((status, lines), (StatusCode::OK, Some(99)), "the oldest line seen is deleted: every line again");
        assert_ne!(whole, tag);
        assert_eq!(ask(None, whole).await.0, StatusCode::NO_CONTENT);
        redis::cmd("DEL").arg(&room).exec_async(&mut redis).await.unwrap();
        sqlx::query("DELETE FROM groups WHERE name = $1").bind(&server).execute(&db).await.unwrap();
        sqlx::query("DELETE FROM users WHERE id = $1").bind(ann).execute(&db).await.unwrap();
    }

    #[test]
    fn everyone_is_told_the_order_of_the_channels_they_see_and_no_other() {
        let names = |list: &str| list.split_whitespace().map(str::to_owned).collect::<Vec<_>>();
        let [crew, mate, lead, plain, admin] = std::array::from_fn(|n| Uuid::from_u128(n as u128));
        let order = names("vault general den talk");
        let open: HashSet<String> = names("general talk").into_iter().collect();
        let seen = vec![(crew, names("den")), (mate, names("den")), (lead, names("den vault")), (plain, names("elsewhere")), (admin, names("den"))];
        let told = orders_of(&order, &open, seen, &[admin]);
        assert_eq!(told.open, names("general talk"));
        let heard = |who: Uuid| {
            let own: Vec<_> = told.kept.iter().filter(|(_, users)| users.contains(&who)).map(|(order, _)| order.clone()).collect();
            assert!(own.len() < 2, "nobody is told two orders");
            assert_eq!(own.is_empty(), !told.seers.contains(&who), "whoever is left out of the open order has their own");
            own.into_iter().next().unwrap_or_else(|| told.open.clone())
        };
        assert_eq!(heard(crew), names("general den talk"));
        assert_eq!(heard(mate), names("general den talk"));
        assert_eq!(heard(lead), order);
        assert_eq!(heard(admin), order);
        assert_eq!(heard(plain), names("general talk"));
        assert_eq!(told.kept.len(), 2, "people who see the same channels share one message");

        let many: Vec<String> = (0..ORDERS_TOLD + 9).map(|n| format!("c{n}")).collect();
        let seen = many.iter().enumerate().map(|(n, c)| (Uuid::from_u128(n as u128), vec![c.clone()])).collect();
        let told = orders_of(&many, &HashSet::new(), seen, &[]);
        assert_eq!((told.kept.len(), told.seers.len()), (ORDERS_TOLD, many.len()));
    }

    #[test]
    fn the_open_order_names_only_channels_known_to_be_open() {
        let names = |list: &str| list.split_whitespace().map(str::to_owned).collect::<Vec<_>>();
        let [crew, admin] = std::array::from_fn(|n| Uuid::from_u128(n as u128));
        let order = names("before general den talk");
        let open: HashSet<String> = names("general talk after").into_iter().collect();
        let told = orders_of(&order, &open, vec![(crew, names("den"))], &[admin]);
        assert_eq!(told.open, names("general talk"));
        let mut kept = told.kept;
        kept.sort();
        assert_eq!(kept, [(order, vec![admin]), (names("general den talk"), vec![crew])]);

        let told = orders_of(&names("before general"), &open, Vec::new(), &[]);
        assert_eq!((told.open, told.seers.len(), told.kept.len()), (names("general"), 0, 0));
    }

    #[test]
    fn mutes_group_by_server() {
        let rows = vec![("a".to_string(), "general".to_string()), ("a".to_string(), "memes".to_string()), ("b".to_string(), "clips".to_string())];
        let by = mutes_by_server(rows);
        assert_eq!(by.len(), 2);
        assert_eq!(by["a"], vec!["general".to_string(), "memes".to_string()]);
        assert_eq!(by["b"], vec!["clips".to_string()]);
        assert!(mutes_by_server(Vec::new()).is_empty());
    }

    #[test]
    fn listed_group_carries_banner() {
        let row = |banner| -> GroupRow {
            ("club-0042".into(), "CLB".into(), "#ff0000".into(), "".into(), None, 3, true, true, Some("club".into()), Some(42), Some(7), banner, false, false, None, "club-0042".into())
        };
        let shown = group_json(row(Some(1_700_000_000)));
        assert_eq!(shown["banner"], json!(1_700_000_000));
        assert_eq!(shown["icon"], json!(7));
        assert!(group_json(row(None))["banner"].is_null());
    }

    #[tokio::test]
    async fn nobody_has_no_mutes() {
        let pool = PgPool::connect_lazy("postgres://nobody@127.0.0.1:1/none").unwrap();
        assert!(mutes_of(&pool, None).await.unwrap().is_empty());
    }

    #[tokio::test]
    #[ignore]
    async fn mutes_are_only_the_callers() {
        use crate::auth::tests::{row, test_db};
        let pool = test_db().await;
        let run = std::process::id();
        let group = format!("mut{run}");
        sqlx::query("INSERT INTO groups (name, badge, color) VALUES ($1, 'MUT', '#5865f2')").bind(&group).execute(&pool).await.unwrap();
        sqlx::query("INSERT INTO channels (server, name) VALUES ($1, 'loud'), ($1, 'quiet')").bind(&group).execute(&pool).await.unwrap();
        let me = row(&pool, &format!("mu{run}-me"), Some("h")).await;
        let other = row(&pool, &format!("mu{run}-o"), Some("h")).await;
        sqlx::query("INSERT INTO channel_mutes (user_id, server, channel) VALUES ($1, $3, 'quiet'), ($2, $3, 'loud')").bind(me).bind(other).bind(&group).execute(&pool).await.unwrap();
        let mine = mutes_of(&pool, Some(me)).await.unwrap();
        assert_eq!(mine.get(&group), Some(&vec!["quiet".to_string()]));
        let theirs = mutes_of(&pool, Some(other)).await.unwrap();
        assert_eq!(theirs.get(&group), Some(&vec!["loud".to_string()]));
        sqlx::query("DELETE FROM groups WHERE name = $1").bind(&group).execute(&pool).await.unwrap();
        sqlx::query("DELETE FROM users WHERE id = ANY($1)").bind(vec![me, other]).execute(&pool).await.unwrap();
    }

    #[tokio::test]
    #[ignore]
    async fn a_channel_is_edited_or_deleted_only_by_a_member_who_sees_it() {
        use crate::auth::tests::{row, test_db};
        let pool = test_db().await;
        let run = std::process::id();
        let group = format!("ced{run}");
        sqlx::query("INSERT INTO groups (name, badge, color) VALUES ($1, 'RCH', '#5865f2')").bind(&group).execute(&pool).await.unwrap();
        let gone = row(&pool, &format!("ced{run}-gone"), Some("h")).await;
        let plain = row(&pool, &format!("ced{run}-plain"), Some("h")).await;
        let owner = row(&pool, &format!("ced{run}-own"), Some("h")).await;
        let admin = row(&pool, &format!("ced{run}-adm"), Some("h")).await;
        sqlx::query("INSERT INTO channels (server, name, kind, created_by_id) VALUES ($1, 'lounge', 'voice', $2), ($1, 'staff', 'voice', $3)")
            .bind(&group)
            .bind(gone)
            .bind(plain)
            .execute(&pool)
            .await
            .unwrap();
        let staff: Uuid = sqlx::query_scalar("INSERT INTO roles (group_name, name, color) VALUES ($1, 'staff', '#ffffff') RETURNING id").bind(&group).fetch_one(&pool).await.unwrap();
        sqlx::query("INSERT INTO channel_roles (server, channel, role_id) VALUES ($1, 'staff', $2)").bind(&group).bind(staff).execute(&pool).await.unwrap();
        for user in [plain, owner] {
            sqlx::query("INSERT INTO memberships (name, group_name, user_id, owner) SELECT name, $1, id, id = $3 FROM users WHERE id = $2")
                .bind(&group)
                .bind(user)
                .bind(owner)
                .execute(&pool)
                .await
                .unwrap();
        }

        let left = reaches_channel(&pool, gone, &group, "lounge", false).await.unwrap_err();
        assert_eq!((left.status(), left.message()), (StatusCode::FORBIDDEN, "join the group first"), "its maker, once out of the group");
        let unseen = reaches_channel(&pool, plain, &group, "staff", false).await.unwrap_err();
        assert_eq!((unseen.status(), unseen.message()), (StatusCode::NOT_FOUND, "no such channel"), "its maker, once it is kept from them");
        assert_eq!(reaches_channel(&pool, plain, &group, "nope", false).await.unwrap_err().status(), StatusCode::NOT_FOUND);
        assert!(reaches_channel(&pool, plain, &group, "lounge", false).await.is_ok());
        assert!(reaches_channel(&pool, owner, &group, "staff", false).await.is_ok());
        assert!(reaches_channel(&pool, admin, &group, "staff", true).await.is_ok(), "a site admin needs no membership");

        sqlx::query("DELETE FROM groups WHERE name = $1").bind(&group).execute(&pool).await.unwrap();
        sqlx::query("DELETE FROM users WHERE id = ANY($1)").bind(vec![gone, plain, owner, admin]).execute(&pool).await.unwrap();
    }

    #[tokio::test]
    #[ignore]
    async fn only_an_owner_deletes_and_the_maker_only_of_an_ownerless_group_they_are_in() {
        use crate::auth::tests::{row, test_db};
        let pool = test_db().await;
        let run = std::process::id();
        let group = format!("del{run}");
        let maker = row(&pool, &format!("del{run}-mk"), Some("h")).await;
        let owner = row(&pool, &format!("del{run}-own"), Some("h")).await;
        let plain = row(&pool, &format!("del{run}-pl"), Some("h")).await;
        sqlx::query("INSERT INTO groups (name, badge, color, created_by_id) VALUES ($1, 'DEL', '#5865f2', $2)").bind(&group).bind(maker).execute(&pool).await.unwrap();
        for user in [maker, owner, plain] {
            sqlx::query("INSERT INTO memberships (name, group_name, user_id, owner) SELECT name, $1, id, id = $3 FROM users WHERE id = $2")
                .bind(&group)
                .bind(user)
                .bind(owner)
                .execute(&pool)
                .await
                .unwrap();
        }
        assert_eq!(may_delete(&pool, &group, owner).await.unwrap(), Some(true));
        assert_eq!(may_delete(&pool, &group, maker).await.unwrap(), Some(false), "the maker who handed it on");
        assert_eq!(may_delete(&pool, &group, plain).await.unwrap(), Some(false));
        assert_eq!(may_delete(&pool, &format!("nope{run}"), owner).await.unwrap(), None);

        sqlx::query("UPDATE memberships SET owner = false WHERE group_name = $1").bind(&group).execute(&pool).await.unwrap();
        assert_eq!(may_delete(&pool, &group, maker).await.unwrap(), Some(true), "nobody owns it, so its maker still can");
        assert_eq!(may_delete(&pool, &group, plain).await.unwrap(), Some(false));
        sqlx::query("DELETE FROM memberships WHERE group_name = $1 AND user_id = $2").bind(&group).bind(maker).execute(&pool).await.unwrap();
        assert_eq!(may_delete(&pool, &group, maker).await.unwrap(), Some(false), "a kicked or banned maker");

        sqlx::query("DELETE FROM groups WHERE name = $1").bind(&group).execute(&pool).await.unwrap();
        sqlx::query("DELETE FROM users WHERE id = ANY($1)").bind(vec![maker, owner, plain]).execute(&pool).await.unwrap();
    }

    #[tokio::test]
    #[ignore]
    async fn deleting_a_group_or_a_channel_finishes_after_the_caller_hangs_up() {
        use crate::auth::tests::{row, test_db};
        let pool = test_db().await;
        let run = std::process::id();
        let (group, name) = (format!("hung{run}"), format!("hung{run}-own"));
        let owner = row(&pool, &name, Some("h")).await;
        let s = crate::test_state(pool.clone(), crate::shield::Config::from_vars(|_| None)).await;
        let me = || Me(Some(crate::auth::Account { id: owner, name: name.clone() }));
        sqlx::query("INSERT INTO groups (name, badge, color, created_by_id) VALUES ($1, 'HNG', '#5865f2', $2)").bind(&group).bind(owner).execute(&pool).await.unwrap();
        sqlx::query("INSERT INTO memberships (name, group_name, user_id, owner) VALUES ($1, $2, $3, true)").bind(&name).bind(&group).bind(owner).execute(&pool).await.unwrap();
        sqlx::query("INSERT INTO channels (server, name, home, created_by_id) VALUES ($1, 'extra', false, $2)").bind(&group).bind(owner).execute(&pool).await.unwrap();

        async fn told(s: &AppState, group: &str, what: &str) -> bool {
            for _ in 0..50 {
                let news: redis::streams::StreamRangeReply = redis::cmd("XREVRANGE").arg(presence::EVENTS_KEY).arg("+").arg("-").arg("COUNT").arg(500).query_async(&mut s.redis.clone()).await.unwrap();
                if news.ids.iter().any(|e| e.get::<String>("name").as_deref() == Some(group) && e.get::<String>("what").as_deref() == Some(what)) {
                    return true;
                }
                tokio::time::sleep(std::time::Duration::from_millis(100)).await;
            }
            false
        }

        let wait = std::time::Duration::from_millis(400);
        let mut held = pool.begin().await.unwrap();
        sqlx::query("SELECT 1 FROM channels WHERE server = $1 FOR UPDATE").bind(&group).execute(&mut *held).await.unwrap();
        let cut = tokio::time::timeout(wait, delete_channel(State(s.clone()), Path((group.clone(), "extra".into())), Query(Meant::default()), me())).await.is_err();
        held.commit().await.unwrap();
        let channel = told(&s, &group, "unchannel").await;

        let mut held = pool.begin().await.unwrap();
        sqlx::query("SELECT 1 FROM groups WHERE name = $1 FOR UPDATE").bind(&group).execute(&mut *held).await.unwrap();
        let cut_too = tokio::time::timeout(wait, remove(State(s.clone()), Path(group.clone()), me())).await.is_err();
        held.commit().await.unwrap();
        let whole = told(&s, &group, "deleted").await;
        let again = remove(State(s.clone()), Path(group.clone()), me()).await.unwrap_err();

        sqlx::query("DELETE FROM groups WHERE name = $1").bind(&group).execute(&pool).await.unwrap();
        sqlx::query("DELETE FROM users WHERE id = $1").bind(owner).execute(&pool).await.unwrap();
        assert_eq!((cut, channel, cut_too, whole), (true, true, true, true));
        assert_eq!(again.status(), StatusCode::NOT_FOUND);
    }

    struct Inbox {
        s: AppState,
        group: String,
        owner: Account,
        friend: Account,
        gone: Account,
    }

    impl Inbox {
        async fn new(tag: &str) -> Self {
            crate::auth::tests::test_db().await;
            Self::new_in(tag, std::env::var("TEST_DATABASE_URL").unwrap().parse().unwrap()).await
        }

        async fn new_in(tag: &str, at: sqlx::postgres::PgConnectOptions) -> Self {
            use crate::auth::tests::row;
            let wide = sqlx::postgres::PgPoolOptions::new().max_connections(8).connect_with(at).await.unwrap();
            let s = crate::test_state(wide, crate::shield::Config::from_vars(|_| None)).await;
            let group = format!("{tag}{}", std::process::id());
            let mut people = Vec::new();
            for who in ["own", "fr", "gone"] {
                let name = format!("{group}-{who}");
                people.push(Account { id: row(&s.db, &name, Some("h")).await, name });
            }
            let [owner, friend, gone] = <[Account; 3]>::try_from(people).ok().unwrap();
            sqlx::query("INSERT INTO groups (name, badge, color, created_by_id) VALUES ($1, 'INB', '#5865f2', $2)").bind(&group).bind(owner.id).execute(&s.db).await.unwrap();
            for who in [&owner, &friend, &gone] {
                sqlx::query("INSERT INTO memberships (name, group_name, user_id, owner) VALUES ($1, $2, $3, $4)").bind(&who.name).bind(&group).bind(who.id).bind(who.id == owner.id).execute(&s.db).await.unwrap();
            }
            sqlx::query("INSERT INTO channels (server, name, home) VALUES ($1, 'general', true)").bind(&group).execute(&s.db).await.unwrap();
            let it = Inbox { s, group, owner, friend, gone };
            it.adds("memes").await;
            it
        }

        fn me(&self) -> Me {
            Me(Some(self.owner.clone()))
        }

        async fn adds(&self, channel: &str) {
            super::add_channel(&self.s.db, &self.s.redis, &self.group, channel, "", self.owner.id, "text").await.ok().unwrap();
        }

        async fn line(&self, channel: &str) -> notify::Line {
            let uid = sqlx::query_scalar("SELECT uid FROM channels WHERE server = $1 AND name = $2").bind(&self.group).bind(channel).fetch_one(&self.s.db).await.unwrap();
            notify::Line::Said { channel: uid, id: format!("{}-0", rand::random::<u32>()) }
        }

        async fn says(&self, channel: &str, text: &str) {
            notify::channel_line(&self.s.db, &self.s.redis, &self.line(channel).await, self.owner.id, text, &[], &[]).await;
        }

        async fn names(&self, channel: &str, who: &Account) -> Vec<Uuid> {
            let _: i64 = redis::cmd("DEL").arg(format!("rl:mention:{}:{}", self.owner.id, who.id)).query_async(&mut self.s.redis.clone()).await.unwrap();
            notify::mentioned(&self.s.db, &self.s.redis, &self.line(channel).await, self.owner.id, "hey you", &[who.name.clone()], &[]).await
        }

        async fn old_row(&self, channel: &str) -> i64 {
            sqlx::query_scalar("INSERT INTO notifications (user_id, kind, actor_id, text, channel) VALUES ($1, 'chat', $2, 'old words', $3) RETURNING id")
                .bind(self.friend.id)
                .bind(self.owner.id)
                .bind(notify::room_of(&self.group, channel))
                .fetch_one(&self.s.db)
                .await
                .unwrap()
        }

        async fn deletes(&self, channel: &str) {
            delete_channel(State(self.s.clone()), Path((self.group.clone(), channel.into())), Query(Meant::default()), self.me()).await.ok().unwrap();
        }

        async fn renames(&self, from: &str, to: &str) {
            let edit = ChannelEdit { uid: None, name: Some(to.into()), about: None, turn: None };
            let _ = edit_channel(State(self.s.clone()), Path((self.group.clone(), from.into())), self.me(), Ok(Json(edit))).await.ok().unwrap();
        }

        async fn rows(&self, who: &Account) -> Vec<(String, String)> {
            sqlx::query_as("SELECT split_part(channel, '/', 2), kind FROM notifications WHERE user_id = $1 ORDER BY id").bind(who.id).fetch_all(&self.s.db).await.unwrap()
        }

        async fn told_gone(&self) -> HashMap<String, Vec<i64>> {
            let news: redis::streams::StreamRangeReply = redis::cmd("XREVRANGE").arg(presence::EVENTS_KEY).arg("+").arg("-").arg("COUNT").arg(500).query_async(&mut self.s.redis.clone()).await.unwrap();
            let mut told: HashMap<String, Vec<i64>> = HashMap::new();
            for entry in news.ids.iter().filter(|e| e.get::<String>("type").as_deref() == Some("notify_removed")) {
                let Some(to) = entry.get::<String>("to") else { continue };
                for (name, ids) in serde_json::from_str::<HashMap<String, Vec<i64>>>(&to).unwrap() {
                    if name.starts_with(&self.group) {
                        told.entry(name).or_default().extend(ids);
                    }
                }
            }
            told.values_mut().for_each(|ids| ids.sort());
            told
        }

        async fn said(&self, who: &Account, text: &str, told: &[Uuid]) -> String {
            static SEQ: std::sync::atomic::AtomicI64 = std::sync::atomic::AtomicI64::new(0);
            let id = format!("{}-{}", presence::now_ms(), SEQ.fetch_add(1, std::sync::atomic::Ordering::Relaxed));
            let notify::Line::Said { channel, .. } = self.line("memes").await else { unreachable!() };
            crate::history::store(&self.s.db, &self.key().await, &id, (&who.name, Some(who.id)), text, None, (None, None), true, &[], None, &[]).await.unwrap();
            notify::channel_line(&self.s.db, &self.s.redis, &notify::Line::Said { channel, id: id.clone() }, who.id, text, &[], told).await;
            id
        }

        async fn sends(&self, who: &Account, text: &str) -> String {
            let fields = [("from", who.name.clone()), ("text", text.to_owned()), ("v", "1".into()), ("uid", who.id.to_string())];
            redis::AsyncCommands::xadd(&mut self.s.redis.clone(), crate::chat::room_key(&notify::room_of(&self.group, "memes")), "*", &fields).await.unwrap()
        }

        async fn saves(&self, who: &Account, id: &str, text: &str) {
            crate::history::store(&self.s.db, &self.key().await, id, (&who.name, Some(who.id)), text, None, (None, None), true, &[], None, &[]).await.unwrap();
        }

        async fn rings(&self, who: &Account, id: &str, text: &str) {
            let notify::Line::Said { channel, .. } = self.line("memes").await else { unreachable!() };
            notify::channel_line(&self.s.db, &self.s.redis, &notify::Line::Said { channel, id: id.to_owned() }, who.id, text, &[], &[]).await;
        }

        async fn key(&self) -> String {
            crate::set_aside::key_of(&self.s.db, &notify::room_of(&self.group, "memes")).await.unwrap().unwrap()
        }

        async fn sealed(&self, who: &Account) -> i64 {
            let id = sqlx::query_scalar("INSERT INTO sealed_lines (server, channel, from_id, epoch, v, env, mid) VALUES ($1, 'memes', $2, 1, 1, '{}', uuid_send(gen_random_uuid())) RETURNING id")
                .bind(&self.group)
                .bind(who.id)
                .fetch_one(&self.s.db)
                .await
                .unwrap();
            let notify::Line::Said { channel, .. } = self.line("memes").await else { unreachable!() };
            notify::channel_line(&self.s.db, &self.s.redis, &notify::Line::Sealed { channel, id }, who.id, "", &[], &[]).await;
            id
        }

        async fn takes(&self, id: &str) {
            let notify::Line::Said { channel, .. } = self.line("memes").await else { unreachable!() };
            let held = crate::set_aside::hold_to(crate::set_aside::To::Delete, &self.s.db, channel).await.ok().unwrap().unwrap();
            crate::chat::remove_line(held, &mut self.s.redis.clone(), id, &[]).await.ok().unwrap();
        }

        async fn unsays(&self, id: i64) {
            let notify::Line::Said { channel: uid, .. } = self.line("memes").await else { unreachable!() };
            let at = crate::shield_groups::SealedAt { server: self.group.clone(), channel: "memes".into(), uid, id };
            crate::shield_groups::unsay(&self.s, &at).await.ok().unwrap();
        }

        async fn run(&self, sql: &str, who: &Account) {
            sqlx::query(sql).bind(who.id).bind(&self.group).execute(&self.s.db).await.unwrap();
        }

        async fn unread(&self, who: &Account) -> Vec<(i64, String, String, Uuid, bool, bool)> {
            sqlx::query_as(
                "SELECT n.id, n.kind, n.text, n.actor_id, n.sealed, n.at = COALESCE((SELECT l.at FROM chat_lines l WHERE l.channel = $2 AND l.id = n.line_id), n.at)
                 FROM notifications n WHERE n.user_id = $1 AND n.read_at IS NULL ORDER BY n.id",
            )
            .bind(who.id)
            .bind(self.key().await)
            .fetch_all(&self.s.db)
            .await
            .unwrap()
        }

        async fn words(&self, who: &Account) -> Vec<(String, String)> {
            self.unread(who).await.into_iter().map(|r| (r.1, r.2)).collect()
        }

        async fn end(self) {
            let _: () = redis::AsyncCommands::del(&mut self.s.redis.clone(), crate::chat::room_key(&notify::room_of(&self.group, "memes"))).await.unwrap();
            sqlx::query(concat!("DELETE FROM chat_lines WHERE channel IN (SELECT ", crate::set_aside::key_sql!("c"), " FROM channels c WHERE c.server = $1)")).bind(&self.group).execute(&self.s.db).await.unwrap();
            sqlx::query("DELETE FROM groups WHERE name = $1").bind(&self.group).execute(&self.s.db).await.unwrap();
            sqlx::query("DELETE FROM users WHERE id = ANY($1)").bind(vec![self.owner.id, self.friend.id, self.gone.id]).execute(&self.s.db).await.unwrap();
        }
    }

    fn rows_of(rows: &[(&str, &str)]) -> Vec<(String, String)> {
        rows.iter().map(|(channel, kind)| ((*channel).to_owned(), (*kind).to_owned())).collect()
    }

    #[tokio::test]
    #[ignore]
    async fn the_inbox_lists_a_groups_rows_for_who_the_chat_answers() {
        let mut wrong: Vec<String> = Vec::new();
        for public in [false, true] {
            let it = Inbox::new(if public { "irp" } else { "irq" }).await;
            sqlx::query("UPDATE groups SET public = $2 WHERE name = $1").bind(&it.group).bind(public).execute(&it.s.db).await.unwrap();
            let role: Uuid = sqlx::query_scalar("INSERT INTO roles (group_name, name, color) VALUES ($1, 'crew', '#ffffff') RETURNING id").bind(&it.group).fetch_one(&it.s.db).await.unwrap();
            for who in [&it.friend, &it.gone] {
                sqlx::query("INSERT INTO follows (follower_id, followed_id) VALUES ($1, $2)").bind(it.owner.id).bind(who.id).execute(&it.s.db).await.unwrap();
                sqlx::query("INSERT INTO notifications (user_id, kind, actor_id) VALUES ($1, 'follow', $2)").bind(who.id).bind(it.owner.id).execute(&it.s.db).await.unwrap();
            }
            it.says("general", "hello").await;
            it.says("memes", "hello").await;
            for who in [&it.friend, &it.gone] {
                it.names("general", who).await;
            }
            let rows = async |who: &Account, only: &str| -> Vec<i64> {
                sqlx::query_scalar(&format!("SELECT id FROM notifications WHERE user_id = $1 AND {only} ORDER BY id DESC")).bind(who.id).fetch_all(&it.s.db).await.unwrap()
            };
            let check = async |step: &str, who: &Account, rooms: &[&str]| {
                let mut seen = Vec::new();
                for channel in ["general", "memes"] {
                    if may_see_text(&it.s.db, &it.group, channel, Some(who.id), false).await.unwrap() {
                        seen.push(channel);
                    }
                }
                let kept: Vec<String> = seen.iter().map(|channel| format!("'{}/{channel}'", it.group)).collect();
                let want = rows(who, &format!("(channel IS NULL OR channel IN ({}))", if kept.is_empty() { "''".to_owned() } else { kept.join(", ") })).await;
                let got = notify::ids_shown(&it.s.db, who.id).await;
                (seen != rooms || got != want).then(|| format!("public {public}, {step}: the chat answers {seen:?}, listed {got:?}, not {want:?}"))
            };
            let both: &[&str] = &["general", "memes"];
            let outside: &[&str] = if public { both } else { &[] };
            wrong.extend(check("a member", &it.friend, both).await);

            sqlx::query("INSERT INTO channel_roles (server, channel, role_id) VALUES ($1, 'memes', $2)").bind(&it.group).bind(role).execute(&it.s.db).await.unwrap();
            wrong.extend(check("a channel kept to a role", &it.friend, &["general"]).await);
            sqlx::query("INSERT INTO role_members (role_id, user_id) VALUES ($1, $2)").bind(role).bind(it.friend.id).execute(&it.s.db).await.unwrap();
            wrong.extend(check("with that role", &it.friend, both).await);
            sqlx::query("DELETE FROM roles WHERE id = $1").bind(role).execute(&it.s.db).await.unwrap();

            leave(State(it.s.clone()), Path(it.group.clone()), Me(Some(it.friend.clone()))).await.ok().unwrap();
            wrong.extend(check("after leaving", &it.friend, outside).await);
            assert!(crate::group_mod::put_ban(&it.s.db, &it.s.redis, &it.group, (it.gone.id, &it.gone.name), None, "").await.unwrap());
            wrong.extend(check("after a ban", &it.gone, outside).await);
            let all = rows(&it.friend, "true").await;
            if notify::item_ids(&it.s.db, it.friend.id, true).await != all {
                wrong.push(format!("public {public}: a site admin misses some"));
            }

            notify::reads_all(&it.s, &it.friend, all[0]).await;
            let unread = rows(&it.friend, "read_at IS NULL").await;
            sqlx::query("INSERT INTO memberships (name, group_name, user_id) VALUES ($1, $2, $3)").bind(&it.friend.name).bind(&it.group).bind(it.friend.id).execute(&it.s.db).await.unwrap();
            wrong.extend(check("back again", &it.friend, both).await);
            let hidden = if public { Vec::new() } else { rows(&it.friend, "channel IS NOT NULL").await };
            if unread != hidden {
                wrong.push(format!("public {public}: read all leaves {unread:?} unread, not {hidden:?}"));
            }
            notify::reads_all(&it.s, &it.friend, all[0]).await;
            let unread = rows(&it.friend, "read_at IS NULL").await;
            if !unread.is_empty() {
                wrong.push(format!("public {public}: read all by a member leaves {unread:?}"));
            }
            it.end().await;
        }
        assert!(wrong.is_empty(), "{}", wrong.join("\n"));
    }

    #[tokio::test]
    #[ignore]
    async fn a_channel_is_read_up_to_the_newest_line_the_page_has_shown() {
        let it = Inbox::new("inu").await;
        let mut ears = crate::events::tests::Ears::of(&[&it.friend.name]).await;
        it.names("memes", &it.friend).await;
        it.says("memes", "came later").await;
        let ids: Vec<i64> = sqlx::query_scalar("SELECT id FROM notifications WHERE user_id = $1 ORDER BY id").bind(it.friend.id).fetch_all(&it.s.db).await.unwrap();
        let read = async |body: Option<i64>| {
            let place = Path((it.group.clone(), "memes".to_owned()));
            let status = read_channel(State(it.s.clone()), place, Me(Some(it.friend.clone())), Ok(body.map(|id| Json(ReadBody { id, uid: None })))).await.ok().unwrap();
            assert_eq!(status, StatusCode::NO_CONTENT);
            sqlx::query_scalar::<_, i64>("SELECT id FROM notifications WHERE user_id = $1 AND read_at IS NULL ORDER BY id").bind(it.friend.id).fetch_all(&it.s.db).await.unwrap()
        };
        let mut told = async || ears.heard("chat_read").await[0].iter().map(|f| f["id"].as_i64()).collect::<Vec<_>>();
        told().await;
        let shown = (read(Some(ids[0])).await, told().await);
        sqlx::query("DELETE FROM notifications WHERE id = $1").bind(ids[0]).execute(&it.s.db).await.unwrap();
        let replaced = (read(Some(ids[0])).await, told().await);
        let all = (read(None).await, told().await);
        it.end().await;
        assert_eq!(ids.len(), 2);
        assert_eq!(shown, (vec![ids[1]], vec![Some(ids[0])]), "the line that came later stays unread");
        assert_eq!(replaced, (vec![ids[1]], vec![Some(ids[0])]), "in a busy channel a newer line has taken the row's place, and the other pages still hear how far it was read");
        assert_eq!(all, (vec![], vec![None]), "a page from before reads the whole channel");
    }

    #[tokio::test]
    #[ignore]
    async fn a_read_mark_and_a_delete_go_by_the_uid_when_the_name_moved() {
        let it = Inbox::new("inm").await;
        it.adds("side").await;
        let uid_of = async |server: &str, channel: &str| notify::channel_uid(&it.s.db, (server, channel)).await.unwrap().unwrap().to_string();
        let mine = uid_of(&it.group, "memes").await;
        let away = format!("{}x", it.group);
        sqlx::query("INSERT INTO groups (name, badge, color) VALUES ($1, 'INX', '#5865f2')").bind(&away).execute(&it.s.db).await.unwrap();
        sqlx::query("INSERT INTO channels (server, name) VALUES ($1, 'memes')").bind(&away).execute(&it.s.db).await.unwrap();
        let foreign = uid_of(&away, "memes").await;
        it.says("side", "not looked at").await;
        it.says("memes", "looked at").await;
        it.renames("memes", "fresh").await;
        it.renames("side", "memes").await;
        let newest: i64 = sqlx::query_scalar("SELECT max(id) FROM notifications WHERE user_id = $1").bind(it.friend.id).fetch_one(&it.s.db).await.unwrap();
        let read = async |uid: Option<&str>| {
            let body = Json(ReadBody { id: newest, uid: uid.map(str::to_owned) });
            let status = read_channel(State(it.s.clone()), Path((it.group.clone(), "memes".to_owned())), Me(Some(it.friend.clone())), Ok(Some(body))).await.ok().unwrap();
            assert_eq!(status, StatusCode::NO_CONTENT);
            sqlx::query_scalar::<_, String>("SELECT split_part(channel, '/', 2) FROM notifications WHERE user_id = $1 AND read_at IS NULL ORDER BY id").bind(it.friend.id).fetch_all(&it.s.db).await.unwrap()
        };
        let mut ears = crate::events::tests::Ears::of(&[&it.friend.name]).await;
        ears.heard("chat_read").await;
        let nobodys = [read(Some(&foreign)).await, read(Some("nonsense")).await];
        let role: Uuid = sqlx::query_scalar("INSERT INTO roles (group_name, name, color) VALUES ($1, 'few', '#5865f2') RETURNING id").bind(&it.group).fetch_one(&it.s.db).await.unwrap();
        sqlx::query("INSERT INTO channel_roles (server, channel, role_id) VALUES ($1, 'fresh', $2)").bind(&it.group).bind(role).execute(&it.s.db).await.unwrap();
        let hidden = read(Some(&mine)).await;
        let quiet = ears.heard("chat_read").await[0].len();
        sqlx::query("DELETE FROM channel_roles WHERE role_id = $1").bind(role).execute(&it.s.db).await.unwrap();
        let moved = read(Some(&mine)).await;
        let by_name = read(None).await;

        let delete = async |channel: &str, uid: Option<&str>| {
            let asked = Query(Meant { uid: uid.map(str::to_owned) });
            match delete_channel(State(it.s.clone()), Path((it.group.clone(), channel.to_owned())), asked, it.me()).await {
                Ok(status) => (status, String::new()),
                Err(e) => (e.status(), e.message().to_owned()),
            }
        };
        let refused = [delete("memes", Some(&mine)).await, delete("memes", Some(&foreign)).await, delete("memes", Some("nonsense")).await];
        let there: i64 = sqlx::query_scalar("SELECT count(*) FROM channels WHERE server = $1 AND name IN ('memes', 'fresh')").bind(&it.group).fetch_one(&it.s.db).await.unwrap();
        let gone = (delete("fresh", Some(&mine)).await.0, delete("memes", None).await.0);
        sqlx::query("DELETE FROM groups WHERE name = $1").bind(&away).execute(&it.s.db).await.unwrap();
        it.end().await;

        let both = vec!["memes".to_owned(), "fresh".to_owned()];
        assert_eq!((nobodys, hidden, quiet), ([both.clone(), both.clone()], both, 0));
        assert_eq!((moved, by_name), (vec!["memes".to_owned()], vec![]));
        assert_eq!(refused, [(); 3].map(|()| (StatusCode::CONFLICT, CHANNEL_CHANGED.to_owned())));
        assert_eq!((there, gone), (2, (StatusCode::NO_CONTENT, StatusCode::NO_CONTENT)));
    }

    #[tokio::test]
    #[ignore]
    async fn a_deleted_channel_leaves_no_inbox_row_and_a_new_one_starts_clean() {
        let it = Inbox::new("inb").await;
        it.says("memes", "first").await;
        notify::channel_read(&it.s.db, it.friend.id, false, &notify::room_of(&it.group, "memes"), None, None).await.unwrap();
        it.says("memes", "old words").await;
        it.says("general", "stays").await;
        assert_eq!(it.names("memes", &it.friend).await, vec![it.friend.id]);
        sqlx::query("DELETE FROM memberships WHERE user_id = $1").bind(it.gone.id).execute(&it.s.db).await.unwrap();
        let before = it.rows(&it.friend).await;
        let ids = |who: Uuid| sqlx::query_scalar::<_, i64>("SELECT id FROM notifications WHERE user_id = $1 AND channel LIKE '%/memes' ORDER BY id").bind(who).fetch_all(&it.s.db);
        let (friends, gones) = (ids(it.friend.id).await.unwrap(), ids(it.gone.id).await.unwrap());

        it.deletes("memes").await;
        let after = (it.rows(&it.friend).await, it.rows(&it.gone).await);
        let told = it.told_gone().await;
        it.adds("memes").await;
        let fresh = it.rows(&it.friend).await;
        it.says("memes", "new words").await;
        let new = it.rows(&it.friend).await;

        let want = HashMap::from([(it.friend.name.clone(), friends), (it.gone.name.clone(), gones)]);
        it.end().await;
        assert_eq!(before, rows_of(&[("memes", "chat"), ("memes", "chat"), ("general", "chat"), ("memes", "mention")]));
        assert_eq!(after, (rows_of(&[("general", "chat")]), rows_of(&[("general", "chat")])));
        assert_eq!(fresh, rows_of(&[("general", "chat")]));
        assert_eq!(new, rows_of(&[("general", "chat"), ("memes", "chat")]));
        assert_eq!(told, want, "open pages hear which rows are gone");
    }

    #[tokio::test]
    #[ignore]
    async fn a_channel_row_falls_back_to_the_newest_older_line_that_is_unread() {
        let it = Inbox::new("ifb").await;
        it.said(&it.gone, "first", &[]).await;
        it.said(&it.friend, "my own", &[]).await;
        let third = it.said(&it.gone, "third", &[]).await;
        let fourth = it.said(&it.owner, "fourth", &[]).await;
        let mut ears = crate::events::tests::Ears::of(&[&it.friend.name]).await;
        let kinds = ["notification", "notify_removed", "notify_back"];
        ears.heard_all(&kinds).await;
        let row = it.unread(&it.friend).await;
        it.takes(&fourth).await;
        let after = (it.unread(&it.friend).await, ears.heard_all(&kinds).await.remove(0));
        let owners = it.words(&it.owner).await;
        it.takes(&third).await;
        let next = (it.words(&it.friend).await, it.words(&it.owner).await);
        ears.heard_all(&kinds).await;
        let first: String = sqlx::query_scalar("SELECT line_id FROM notifications WHERE user_id = $1 AND read_at IS NULL").bind(it.friend.id).fetch_one(&it.s.db).await.unwrap();
        it.takes(&first).await;
        let last = (it.words(&it.friend).await, ears.heard_all(&kinds).await.remove(0));
        let (friend, gone) = (it.friend.clone(), it.gone.id);
        it.end().await;
        let id = row[0].0;
        assert_eq!(row.len(), 1);
        assert_eq!(after, (vec![(id, "chat".into(), "third".into(), gone, false, true)], vec![("notify_back".to_owned(), id)]), "the same row, with the older line's words, writer and time, without a ring");
        assert_eq!(owners, [("chat".to_owned(), "third".to_owned())]);
        assert_eq!(next, (rows_of(&[("chat", "first")]), rows_of(&[("chat", "my own")])), "each member's own line is passed over: {}", friend.name);
        assert_eq!(last, (vec![], vec![("notify_removed".to_owned(), id)]), "with nothing left the row goes");
    }

    #[tokio::test]
    #[ignore]
    async fn a_channel_row_falls_back_to_nothing_a_member_has_read_cleared_or_kept_silent() {
        const MUTE: &str = "INSERT INTO channel_mutes (user_id, server, channel) VALUES ($1, $2, 'memes')";
        const UNMUTE: &str = "DELETE FROM channel_mutes WHERE user_id = $1 AND server = $2";
        const OFF: &str = "UPDATE users SET notify = '{\"chat\": false}' WHERE id = $1 AND $2 <> ''";
        const KEPT: &str = "WITH r AS (INSERT INTO roles (group_name, name, color) SELECT $2, 'crew', '#ffffff' WHERE $1 IS NOT NULL RETURNING id)
                            INSERT INTO channel_roles (server, channel, role_id) SELECT $2, 'memes', id FROM r";
        const LEFT: &str = "DELETE FROM memberships WHERE user_id = $1 AND group_name = $2";
        const READ: &str = "UPDATE notifications SET read_at = now() WHERE user_id = $1 AND $2 <> ''";
        const CLEARED: &str = "DELETE FROM notifications WHERE user_id = $1 AND $2 <> ''";
        const OLD: &str = "UPDATE notifications SET since_line = NULL WHERE user_id = $1 AND $2 <> ''";
        let cases: [(&str, &[&str], &[&str]); 9] = [
            ("nothing", &[], &[]),
            ("muted", &[], &[MUTE]),
            ("switched off", &[], &[OFF]),
            ("kept to a role", &[], &[KEPT]),
            ("left", &[], &[LEFT]),
            ("read", &[READ], &[]),
            ("cleared", &[CLEARED], &[]),
            ("a row from before", &[], &[OLD]),
            ("muted for one line", &[MUTE, "a line", UNMUTE], &[]),
        ];
        let mut got = Vec::new();
        for (n, (name, between, after)) in cases.into_iter().enumerate() {
            let it = Inbox::new(&format!("ifs{n}")).await;
            it.said(&it.owner, "older", &[]).await;
            for step in between {
                if *step == "a line" {
                    it.said(&it.owner, "unheard", &[]).await;
                } else {
                    it.run(step, &it.friend).await;
                }
            }
            let newest = it.said(&it.owner, "newest", &[]).await;
            for step in after {
                it.run(step, &it.friend).await;
            }
            it.takes(&newest).await;
            got.push((name, it.words(&it.friend).await, it.words(&it.gone).await));
            it.end().await;
        }
        let other = |name: &str| if name == "muted for one line" { rows_of(&[("chat", "unheard")]) } else { rows_of(&[("chat", "older")]) };
        let want: Vec<_> = cases.iter().map(|(name, ..)| (*name, if *name == "nothing" { other(name) } else { vec![] }, if *name == "kept to a role" { vec![] } else { other(name) })).collect();
        assert_eq!(got, want);
    }

    #[tokio::test]
    #[ignore]
    async fn a_channel_row_falls_back_to_an_older_line_that_is_not_saved_yet() {
        let mut got = Vec::new();
        for (tag, late) in [("ifu", false), ("ifv", true)] {
            let it = Inbox::new(tag).await;
            let older = it.sends(&it.gone, "older").await;
            if !late {
                it.saves(&it.gone, &older, "older").await;
            }
            it.rings(&it.gone, &older, "older").await;
            let own = it.sends(&it.friend, "my own").await;
            it.rings(&it.friend, &own, "my own").await;
            let newest = it.said(&it.owner, "newest", &[]).await;
            it.takes(&newest).await;
            let fell = (it.words(&it.friend).await, it.words(&it.gone).await);
            if late {
                it.saves(&it.gone, &older, "older").await;
            }
            let same_time = it.unread(&it.friend).await.iter().all(|row| row.5);
            it.takes(&own).await;
            it.takes(&older).await;
            let last = (it.words(&it.friend).await, it.words(&it.gone).await);
            it.end().await;
            got.push((tag, fell, same_time, last));
        }
        let want = |tag| (tag, (rows_of(&[("chat", "older")]), rows_of(&[("chat", "my own")])), true, (vec![], vec![]));
        assert_eq!(got, [want("ifu"), want("ifv")]);
    }

    #[tokio::test]
    #[ignore]
    async fn a_line_not_saved_yet_comes_back_only_where_a_saved_one_would() {
        const MUTE: &str = "INSERT INTO channel_mutes (user_id, server, channel) VALUES ($1, $2, 'memes')";
        const READ: &str = "UPDATE notifications SET read_at = now() WHERE user_id = $1 AND $2 <> ''";
        const CLEARED: &str = "DELETE FROM notifications WHERE user_id = $1 AND $2 <> ''";
        const LEFT: &str = "DELETE FROM memberships WHERE user_id = $1 AND group_name = $2";
        const KEPT: &str = "WITH r AS (INSERT INTO roles (group_name, name, color) SELECT $2, 'crew', '#ffffff' WHERE $1 IS NOT NULL RETURNING id)
                            INSERT INTO channel_roles (server, channel, role_id) SELECT $2, 'memes', id FROM r";
        let cases = [("read", READ, true), ("cleared", CLEARED, true), ("muted", MUTE, false), ("left", LEFT, false), ("kept to a role", KEPT, false), ("deleted", "", true), ("writer gone", "", true)];
        let mut got = Vec::new();
        for (n, (name, step, before)) in cases.into_iter().enumerate() {
            let it = Inbox::new(&format!("ifw{n}")).await;
            it.said(&it.owner, "saved", &[]).await;
            let writer = if name == "writer gone" { &it.gone } else { &it.owner };
            let older = it.sends(writer, "older").await;
            it.rings(writer, &older, "older").await;
            if before && !step.is_empty() {
                it.run(step, &it.friend).await;
            }
            let newest = it.said(&it.owner, "newest", &[]).await;
            if !before {
                it.run(step, &it.friend).await;
            }
            match name {
                "deleted" => it.takes(&older).await,
                "writer gone" => it.run("DELETE FROM users WHERE id = $1 AND $2 <> ''", &it.gone).await,
                _ => {}
            }
            it.takes(&newest).await;
            got.push((name, it.words(&it.friend).await));
            it.end().await;
        }
        let want = cases.map(|(name, ..)| (name, if matches!(name, "deleted" | "writer gone") { rows_of(&[("chat", "saved")]) } else { vec![] }));
        assert_eq!(got, want);
    }

    #[tokio::test]
    #[ignore]
    async fn a_locked_line_gives_way_to_a_plain_one_that_is_not_saved_yet() {
        let it = Inbox::new("ifx").await;
        let plain = it.sends(&it.gone, "plain").await;
        it.rings(&it.gone, &plain, "plain").await;
        let locked = it.sealed(&it.owner).await;
        it.unsays(locked).await;
        let left = it.words(&it.friend).await;
        it.end().await;
        assert_eq!(left, rows_of(&[("chat", "plain")]));
    }

    #[tokio::test]
    #[ignore]
    async fn a_line_that_named_a_member_never_comes_back_as_a_channel_row() {
        let mut got = Vec::new();
        for cleared in [false, true] {
            let it = Inbox::new(if cleared { "ifn" } else { "ifm" }).await;
            it.said(&it.owner, "older", &[]).await;
            let named = it.said(&it.owner, "hey you", &[it.friend.id]).await;
            let sql = "INSERT INTO notifications (user_id, kind, actor_id, text, channel, line_id) VALUES ($1, 'mention', $1, 'hey you', $2, $3)";
            sqlx::query(sql).bind(it.friend.id).bind(notify::room_of(&it.group, "memes")).bind(&named).execute(&it.s.db).await.unwrap();
            if cleared {
                it.run("DELETE FROM notifications WHERE user_id = $1 AND kind = 'mention' AND $2 <> ''", &it.friend).await;
            }
            let newest = it.said(&it.owner, "newest", &[]).await;
            it.takes(&newest).await;
            let fell = (it.words(&it.friend).await, it.words(&it.gone).await);
            it.takes(&named).await;
            got.push((fell, (it.words(&it.friend).await, it.words(&it.gone).await)));
            it.end().await;
        }
        let (older, hey) = (rows_of(&[("chat", "older")]), rows_of(&[("chat", "hey you")]));
        let both = rows_of(&[("mention", "hey you"), ("chat", "older")]);
        assert_eq!(got, [((both, hey.clone()), (older.clone(), older.clone())), ((older.clone(), hey), (older.clone(), older))]);
    }

    #[tokio::test]
    #[ignore]
    async fn a_locked_line_comes_back_without_words() {
        let it = Inbox::new("ifl").await;
        it.said(&it.owner, "plain", &[]).await;
        let first = it.sealed(&it.gone).await;
        let second = it.sealed(&it.owner).await;
        let seen = async || it.unread(&it.friend).await.into_iter().map(|r| (r.2, r.3, r.4)).collect::<Vec<_>>();
        it.unsays(second).await;
        let locked = seen().await;
        it.unsays(first).await;
        let plain = seen().await;
        let (owner, gone) = (it.owner.id, it.gone.id);
        it.end().await;
        assert_eq!(locked, [(String::new(), gone, true)]);
        assert_eq!(plain, [("plain".to_owned(), owner, false)]);
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore]
    async fn a_fall_back_that_can_not_finish_drops_the_row() {
        let it = Inbox::new("ift").await;
        it.said(&it.gone, "older", &[]).await;
        let newest = it.said(&it.owner, "newest", &[]).await;
        let mut held = it.s.db.begin().await.unwrap();
        sqlx::query("SELECT 1 FROM users WHERE id = $1 FOR UPDATE").bind(it.gone.id).execute(&mut *held).await.unwrap();
        let went = tokio::time::timeout(std::time::Duration::from_secs(10), it.takes(&newest)).await.is_ok();
        held.rollback().await.unwrap();
        let left = it.words(&it.friend).await;
        let there: i64 = sqlx::query_scalar("SELECT count(*) FROM chat_lines WHERE id = $1 AND channel = $2").bind(&newest).bind(it.key().await).fetch_one(&it.s.db).await.unwrap();
        it.end().await;
        assert_eq!((went, left, there), (true, vec![], 0));
    }

    async fn turned_away_or_two_seconds(channel: Uuid) -> bool {
        for _ in 0..400 {
            if crate::set_aside::testing::turned_away(channel) > 0 {
                return true;
            }
            tokio::time::sleep(std::time::Duration::from_millis(5)).await;
        }
        false
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore]
    async fn a_delete_waiting_on_another_leaves_the_chat_hold_free() {
        const TRIES: usize = 4;
        let mut seen = Vec::new();
        for n in 0..TRIES {
            let it = Inbox::new(&format!("ifh{n}")).await;
            let oldest = it.said(&it.owner, "oldest", &[]).await;
            it.said(&it.gone, "older", &[]).await;
            let newest = it.said(&it.owner, "newest", &[]).await;
            let notify::Line::Said { channel, .. } = it.line("memes").await else { unreachable!() };
            let notify::Line::Said { channel: other, .. } = it.line("general").await else { unreachable!() };
            let deletes = |id: String| tokio::spawn(crate::group_mod::delete_message(State(it.s.clone()), Path((it.group.clone(), "memes".into(), id)), it.me()));
            let mut held = it.s.db.begin().await.unwrap();
            let pid: i32 = sqlx::query_scalar("SELECT pg_backend_pid() FROM users WHERE id = $1 FOR UPDATE").bind(it.gone.id).fetch_one(&mut *held).await.unwrap();
            let first = deletes(newest);
            crate::auth::tests::until_waiting_on(&it.s.db, pid).await;
            let second = deletes(oldest);
            let waits = turned_away_or_two_seconds(channel).await;
            let post = tokio::time::timeout(std::time::Duration::from_secs(1), crate::set_aside::hold(&it.s.db, other)).await.is_ok_and(|held| held.is_ok_and(|held| held.is_some()));
            let meanwhile = (!first.is_finished(), !second.is_finished());
            held.rollback().await.unwrap();
            let ends = [first.await.unwrap(), second.await.unwrap()].map(|end| end.map_err(|e| e.message().to_owned()));
            let left = it.words(&it.friend).await;
            it.end().await;
            seen.push((waits, post, meanwhile, ends, left));
            if seen[n] == (true, true, (true, true), [Ok(StatusCode::NO_CONTENT), Ok(StatusCode::NO_CONTENT)], rows_of(&[("chat", "older")])) {
                return;
            }
        }
        panic!("no post in another channel while one delete is in its fall back and one waits, in {TRIES} tries: {seen:?}");
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore]
    async fn a_sealed_delete_waiting_on_another_leaves_the_last_connection_free() {
        let it = Inbox::new("ifc").await;
        let oldest = it.sealed(&it.owner).await;
        it.sealed(&it.gone).await;
        let newest = it.sealed(&it.owner).await;
        let notify::Line::Said { channel, .. } = it.line("memes").await else { unreachable!() };
        let few = sqlx::postgres::PgPoolOptions::new().max_connections(2).connect(&std::env::var("TEST_DATABASE_URL").unwrap()).await.unwrap();
        let s = AppState { db: few.clone(), ..it.s.clone() };
        let unsays = |id: i64| {
            let (s, at) = (s.clone(), crate::shield_groups::SealedAt { server: it.group.clone(), channel: "memes".into(), uid: channel, id });
            tokio::spawn(async move { crate::shield_groups::unsay(&s, &at).await.map_err(|e| e.message().to_owned()) })
        };
        let mut held = it.s.db.begin().await.unwrap();
        let pid: i32 = sqlx::query_scalar("SELECT pg_backend_pid() FROM users WHERE id = $1 FOR UPDATE").bind(it.gone.id).fetch_one(&mut *held).await.unwrap();
        let first = unsays(newest);
        crate::auth::tests::until_waiting_on(&it.s.db, pid).await;
        let second = unsays(oldest);
        let waits = turned_away_or_two_seconds(channel).await;
        let begun = tokio::time::timeout(std::time::Duration::from_secs(1), few.begin()).await.is_ok_and(|tx| tx.is_ok());
        let meanwhile = (!first.is_finished(), !second.is_finished());
        held.rollback().await.unwrap();
        let ends = [first.await.unwrap(), second.await.unwrap()];
        let left = it.unread(&it.friend).await.into_iter().map(|r| (r.3, r.4)).collect::<Vec<_>>();
        let gone = it.gone.id;
        it.end().await;
        assert_eq!((waits, begun, meanwhile), (true, true, (true, true)), "another begin, while one delete is in its fall back and one waits");
        assert_eq!(ends, [Ok(()), Ok(())]);
        assert_eq!(left, [(gone, true)]);
    }

    #[derive(Clone, Copy, Debug)]
    enum Meanwhile {
        Renamed,
        NameTaken,
        Deleted,
    }

    impl Inbox {
        async fn asks_to_delete(&self, s: &AppState, id: &str) -> Result<StatusCode, (StatusCode, String)> {
            let place = Path((self.group.clone(), "memes".into(), id.to_owned()));
            crate::group_mod::delete_message(State(s.clone()), place, self.me()).await.map_err(|e| (e.status(), e.message().to_owned()))
        }

        async fn changes(&self, tx: &mut sqlx::PgConnection, what: Meanwhile) {
            let channel = "WHERE server = $1 AND name = 'memes'";
            let change = match what {
                Meanwhile::Deleted => format!("DELETE FROM channels {channel}"),
                Meanwhile::Renamed | Meanwhile::NameTaken => format!("UPDATE channels SET name = 'jokes', {RENAME_KEEPS_KEY} {channel}"),
            };
            sqlx::query(&change).bind(&self.group).execute(&mut *tx).await.unwrap();
            if matches!(what, Meanwhile::NameTaken) {
                sqlx::query("INSERT INTO channels (server, name, lines_key) VALUES ($1, 'memes', gen_random_uuid()::text)").bind(&self.group).execute(&mut *tx).await.unwrap();
            }
        }

        async fn deletes_while(&self, id: &str, table: &str, what: Meanwhile, first: impl std::future::Future<Output = ()>) -> Result<StatusCode, (StatusCode, String)> {
            let asker = self.s.db.connect_options().as_ref().clone().application_name(&self.group);
            let db = sqlx::postgres::PgPoolOptions::new().max_connections(2).connect_with(asker).await.unwrap();
            let s = AppState { db, ..self.s.clone() };
            let mut held = self.s.db.begin().await.unwrap();
            sqlx::query(&format!("LOCK TABLE {table} IN ACCESS EXCLUSIVE MODE")).execute(&mut *held).await.unwrap();
            let change = async {
                self.until_blocked().await;
                first.await;
                self.changes(&mut held, what).await;
                held.commit().await.unwrap();
            };
            tokio::join!(self.asks_to_delete(&s, id), change).0
        }

        async fn until_blocked(&self) {
            for _ in 0..1000 {
                let blocked: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE application_name = $1 AND cardinality(pg_blocking_pids(pid)) > 0)")
                    .bind(&self.group)
                    .fetch_one(&self.s.db)
                    .await
                    .unwrap();
                if blocked {
                    return;
                }
                tokio::time::sleep(std::time::Duration::from_millis(10)).await;
            }
            panic!("the delete never looked for its line");
        }

        async fn has_line(&self, id: &str) -> bool {
            sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM chat_lines WHERE id = $1) OR EXISTS (SELECT 1 FROM sealed_lines WHERE 's' || id = $1 AND server = $2)")
                .bind(id)
                .bind(&self.group)
                .fetch_one(&self.s.db)
                .await
                .unwrap()
        }
    }

    struct OwnDatabase {
        shared: PgPool,
        name: String,
        at: sqlx::postgres::PgConnectOptions,
    }

    impl OwnDatabase {
        async fn new(tag: &str) -> Self {
            let shared = crate::auth::tests::test_db().await;
            let name = format!("{tag}{}", std::process::id());
            sqlx::query(&format!("CREATE DATABASE {name}")).execute(&shared).await.unwrap();
            let at = std::env::var("TEST_DATABASE_URL").unwrap().parse::<sqlx::postgres::PgConnectOptions>().unwrap().database(&name);
            let fresh = PgPool::connect_with(at.clone()).await.unwrap();
            crate::schema::ensure(&fresh).await.unwrap();
            fresh.close().await;
            OwnDatabase { shared, name, at }
        }

        async fn end(self) {
            sqlx::query(&format!("DROP DATABASE {} WITH (FORCE)", self.name)).execute(&self.shared).await.unwrap();
        }
    }

    fn gone_as(what: &str) -> Result<StatusCode, (StatusCode, String)> {
        Err((StatusCode::NOT_FOUND, what.to_owned()))
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore]
    async fn a_delete_finds_its_line_when_the_channel_is_renamed_or_deleted_meanwhile() {
        let own = OwnDatabase::new("idr").await;
        let mut wrong = Vec::new();
        for (n, what) in [Meanwhile::Renamed, Meanwhile::NameTaken, Meanwhile::Deleted].into_iter().enumerate() {
            for sealed in [false, true] {
                let it = Inbox::new_in(&format!("idr{n}{}", u8::from(sealed)), own.at.clone()).await;
                let (id, table) = if sealed { (format!("s{}", it.sealed(&it.owner).await), "sealed_lines") } else { (it.said(&it.owner, "words", &[]).await, "chat_lines") };
                let first = it.deletes_while(&id, table, what, std::future::ready(())).await;
                let there = it.has_line(&id).await;
                let channel_gone = matches!(what, Meanwhile::Deleted);
                let want = if channel_gone { gone_as("no such channel") } else { Ok(StatusCode::NO_CONTENT) };
                let kept = channel_gone && !sealed;
                if first != want || there != kept {
                    wrong.push(format!("{what:?}, sealed {sealed}: {first:?}, still there {there}"));
                }
                sqlx::query("DELETE FROM chat_lines WHERE id = $1").bind(&id).execute(&it.s.db).await.unwrap();
                it.end().await;
            }
        }
        own.end().await;
        assert!(wrong.is_empty(), "{}", wrong.join("\n"));
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore]
    async fn a_delete_held_at_its_line_takes_no_row_from_a_channel_of_another_test() {
        let own = OwnDatabase::new("idh").await;
        let (it, other) = (Inbox::new("idhs").await, Inbox::new_in("idho", own.at.clone()).await);
        it.said(&it.owner, "older", &[]).await;
        let newest = it.said(&it.owner, "newest", &[]).await;
        let line = format!("s{}", other.sealed(&other.owner).await);
        let mut reading = it.s.db.begin().await.unwrap();
        let _: i64 = sqlx::query_scalar("SELECT count(*) FROM sealed_lines WHERE server = $1").bind(&it.group).fetch_one(&mut *reading).await.unwrap();
        let locked = async || -> bool {
            let sql = "SELECT EXISTS (SELECT 1 FROM pg_locks WHERE locktype = 'relation' AND mode = 'AccessExclusiveLock' AND relation = 'sealed_lines'::regclass AND database = (SELECT oid FROM pg_database WHERE datname = current_database()))";
            sqlx::query_scalar(sql).fetch_one(&other.s.db).await.unwrap()
        };
        let (done, fell_back) = tokio::sync::oneshot::channel();
        let taken = async {
            for _ in 0..1000 {
                if locked().await {
                    break;
                }
                tokio::time::sleep(std::time::Duration::from_millis(10)).await;
            }
            let before = locked().await;
            it.takes(&newest).await;
            let after = locked().await;
            reading.rollback().await.unwrap();
            done.send(()).unwrap();
            (before, after)
        };
        let (answer, held) = tokio::join!(other.deletes_while(&line, "sealed_lines", Meanwhile::Renamed, async { fell_back.await.unwrap() }), taken);
        let left = (it.words(&it.friend).await, it.words(&it.gone).await);
        it.end().await;
        other.end().await;
        own.end().await;
        let older = rows_of(&[("chat", "older")]);
        assert_eq!(held, (true, true), "the table is locked before and after the other channel's fall back");
        assert_eq!((answer, left), (Ok(StatusCode::NO_CONTENT), (older.clone(), older)));
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore]
    async fn a_delete_waits_for_a_rename_that_has_moved_a_line_not_saved_yet() {
        let mut seen = Vec::new();
        for goes_through in [true, false] {
            let it = Inbox::new(if goes_through { "idm" } else { "idn" }).await;
            let notify::Line::Said { channel, .. } = it.line("memes").await else { unreachable!() };
            let (old, new) = (notify::room_of(&it.group, "memes"), notify::room_of(&it.group, "jokes"));
            let fields = [("from", it.owner.name.clone()), ("text", "words".into()), ("v", "1".into()), ("uid", it.owner.id.to_string())];
            let id: String = redis::AsyncCommands::xadd(&mut it.s.redis.clone(), crate::chat::room_key(&old), "*", &fields).await.unwrap();
            let mut held = it.s.db.begin().await.unwrap();
            it.changes(&mut held, Meanwhile::Renamed).await;
            move_stream(&it.s.redis, &old, &new).await.ok().unwrap();
            let rename = async {
                turned_away_or_two_seconds(channel).await;
                if goes_through {
                    held.commit().await.unwrap();
                } else {
                    move_stream_back(&it.s.redis, &new, &old).await;
                    held.rollback().await.unwrap();
                }
            };
            let answer = tokio::join!(it.asks_to_delete(&it.s, &id), rename).0;
            let room = if goes_through { &new } else { &old };
            let left: i64 = redis::AsyncCommands::xlen(&mut it.s.redis.clone(), crate::chat::room_key(room)).await.unwrap();
            it.end().await;
            seen.push((answer, left));
        }
        assert_eq!(seen, [(Ok(StatusCode::NO_CONTENT), 0), (Ok(StatusCode::NO_CONTENT), 0)]);
    }

    #[tokio::test]
    #[ignore]
    async fn a_sealed_delete_follows_its_channel_after_it_was_allowed() {
        let mut seen = Vec::new();
        for (n, what) in [Meanwhile::Renamed, Meanwhile::NameTaken, Meanwhile::Deleted].into_iter().enumerate() {
            let it = Inbox::new(&format!("ids{n}")).await;
            let id = it.sealed(&it.owner).await;
            let (at, _) = crate::shield_groups::may_touch_sealed(&it.s, &it.owner, &it.group, "memes", id).await.ok().unwrap();
            it.changes(&mut it.s.db.acquire().await.unwrap(), what).await;
            let answer = crate::shield_groups::unsay(&it.s, &at).await.map_err(|e| (e.status(), e.message().to_owned()));
            seen.push((answer, it.has_line(&format!("s{id}")).await));
            it.end().await;
        }
        let no_channel = Err((StatusCode::NOT_FOUND, "no such channel".to_owned()));
        assert_eq!(seen, [(Ok(()), false), (Ok(()), false), (no_channel, false)]);
    }

    #[tokio::test]
    #[ignore]
    async fn a_line_already_deleted_is_no_such_line_and_a_stranger_hears_of_no_channel() {
        let it = Inbox::new("ida").await;
        let ids = [it.said(&it.owner, "words", &[]).await, format!("s{}", it.sealed(&it.owner).await)];
        sqlx::query("UPDATE groups SET public = false WHERE name = $1").bind(&it.group).execute(&it.s.db).await.unwrap();
        it.run("DELETE FROM memberships WHERE user_id = $1 AND group_name = $2", &it.gone).await;
        let ask = async |who: &Account, id: &str| {
            let place = Path((it.group.clone(), "memes".into(), id.to_owned()));
            crate::group_mod::delete_message(State(it.s.clone()), place, Me(Some(who.clone()))).await.map_err(|e| (e.status(), e.message().to_owned()))
        };
        let mut seen = Vec::new();
        for id in &ids {
            seen.push([ask(&it.gone, id).await, ask(&it.owner, id).await, ask(&it.owner, id).await, ask(&it.gone, id).await]);
        }
        it.end().await;
        let want = [gone_as("no such channel"), Ok(StatusCode::NO_CONTENT), gone_as("no such line"), gone_as("no such channel")];
        assert_eq!(seen, [want.clone(), want]);
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore]
    async fn deletes_lines_and_reads_at_once_leave_one_row_about_a_line_that_is_there() {
        let it = std::sync::Arc::new(Inbox::new("ifr").await);
        let mut wrong = Vec::new();
        let mut kept = 0;
        for round in 0..24 {
            let mut lines = Vec::new();
            for n in 0..4 {
                lines.push(it.said(&it.owner, &format!("{round} line {n}"), &[]).await);
            }
            let upto: i64 = sqlx::query_scalar("SELECT max(id) FROM notifications WHERE user_id = $1").bind(it.friend.id).fetch_one(&it.s.db).await.unwrap();
            let mut going = Vec::new();
            for id in [lines[3].clone(), lines[2].clone()] {
                let it = it.clone();
                going.push(tokio::spawn(async move { it.takes(&id).await }));
            }
            if round % 3 == 1 {
                let it = it.clone();
                going.push(tokio::spawn(async move {
                    it.said(&it.owner, "new", &[]).await;
                }));
            }
            if round % 3 == 2 {
                let it = it.clone();
                going.push(tokio::spawn(async move {
                    notify::channel_read(&it.s.db, it.friend.id, false, &notify::room_of(&it.group, "memes"), None, Some(upto)).await.unwrap();
                }));
            }
            for one in going {
                one.await.unwrap();
            }
            for who in [&it.friend, &it.gone] {
                let there: Vec<(String, bool)> = sqlx::query_as(
                    "SELECT n.text, EXISTS (SELECT 1 FROM chat_lines l WHERE l.channel = $2 AND l.id = n.line_id) FROM notifications n WHERE n.user_id = $1 AND n.read_at IS NULL",
                )
                .bind(who.id)
                .bind(it.key().await)
                .fetch_all(&it.s.db)
                .await
                .unwrap();
                let read = round % 3 == 2 && who.id == it.friend.id;
                let text = if round % 3 == 1 { "new".to_owned() } else { format!("{round} line 1") };
                let want = if read { vec![] } else { vec![(text, true)] };
                kept += there.len();
                if there != want {
                    wrong.push(format!("round {round}, {}: {there:?}, not {want:?}", who.name));
                }
            }
            it.run("DELETE FROM notifications WHERE user_id = $1 OR channel = $2 || '/memes'", &it.friend).await;
        }
        std::sync::Arc::into_inner(it).unwrap().end().await;
        assert!(wrong.is_empty(), "{}", wrong.join("\n"));
        assert_eq!(kept, 40);
    }

    #[tokio::test]
    #[ignore]
    async fn a_rename_is_told_to_whoever_has_a_waiting_row_and_may_see_the_channel() {
        let it = Inbox::new("inw").await;
        it.adds("plans").await;
        it.says("memes", "one").await;
        it.run("DELETE FROM notifications WHERE user_id = $1 AND split_part(channel, '/', 1) = $2", &it.gone).await;
        let mut ears = crate::events::tests::Ears::of(&[&it.owner.name, &it.friend.name, &it.gone.name]).await;
        let mut heard = async || -> Vec<Vec<String>> {
            let short = |f: &Value| format!("{} {}>{}", f["what"].as_str().unwrap(), f["channel"].as_str().unwrap(), f["name"].as_str().unwrap());
            ears.heard("group").await.iter().map(|frames| frames.iter().map(short).collect()).collect()
        };
        it.renames("memes", "jokes").await;
        let open = heard().await;
        it.says("plans", "two").await;
        for (from, to) in [("jokes", "spare"), ("plans", "jokes"), ("spare", "plans")] {
            it.renames(from, to).await;
        }
        let swapped = heard().await;
        it.run("DELETE FROM notifications WHERE user_id = $1 AND channel = $2 || '/jokes'", &it.friend).await;
        sqlx::query("UPDATE channels SET hidden = true WHERE server = $1 AND name = 'plans'").bind(&it.group).execute(&it.s.db).await.unwrap();
        it.renames("plans", "secret").await;
        let hidden = heard().await;
        it.run("UPDATE memberships SET owner = true WHERE user_id = $1 AND group_name = $2", &it.friend).await;
        it.renames("secret", "shown").await;
        let sees = heard().await;
        it.end().await;
        let friend = |told: &[&str]| vec![vec![], told.iter().map(|t| format!("channel_renamed {t}")).collect::<Vec<_>>(), vec![]];
        assert_eq!(open, friend(&["memes>jokes"]), "one row waits, for one person");
        assert_eq!(swapped[1], friend(&["jokes>spare", "plans>jokes", "spare>plans"])[1], "each step of a swap, in order");
        assert_eq!(swapped[2], friend(&["plans>jokes"])[1], "only the channel with a row of their own");
        assert_eq!(hidden, friend(&[]), "a hidden channel's name goes to nobody who may not see it");
        assert_eq!(sees, friend(&["secret>shown"]), "whoever sees it hears of it");
    }

    #[tokio::test]
    #[ignore]
    async fn a_channel_taking_a_name_does_not_take_the_rows_an_older_one_left() {
        let it = Inbox::new("inl").await;
        let made = it.old_row("fresh").await;
        let renamed = it.old_row("jokes").await;
        it.says("memes", "moves along").await;
        it.adds("fresh").await;
        it.renames("memes", "jokes").await;
        let rows = it.rows(&it.friend).await;
        let told = it.told_gone().await;
        let want = HashMap::from([(it.friend.name.clone(), vec![made, renamed])]);
        it.end().await;
        assert_eq!(rows, rows_of(&[("jokes", "chat")]));
        assert_eq!(told, want);
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore]
    async fn a_mention_landing_while_its_channel_goes_or_moves_leaves_no_stray_row() {
        use crate::auth::tests::until_waiting_on;
        let it = std::sync::Arc::new(Inbox::new("ing").await);
        let mut left = Vec::new();
        for sql in ["DELETE FROM channels WHERE server = $1 AND name = 'memes'", "UPDATE channels SET name = 'jokes' WHERE server = $1 AND name = 'memes'"] {
            sqlx::query("INSERT INTO channels (server, name) VALUES ($1, 'memes') ON CONFLICT DO NOTHING").bind(&it.group).execute(&it.s.db).await.unwrap();
            let mut going = it.s.db.begin().await.unwrap();
            let pid: i32 = sqlx::query_scalar("SELECT pg_backend_pid()").fetch_one(&mut *going).await.unwrap();
            sqlx::query(sql).bind(&it.group).execute(&mut *going).await.unwrap();
            let naming = {
                let it = it.clone();
                tokio::spawn(async move { it.names("memes", &it.friend).await.len() })
            };
            let _ = tokio::time::timeout(std::time::Duration::from_secs(2), until_waiting_on(&it.s.db, pid)).await;
            going.commit().await.unwrap();
            let told = naming.await.unwrap();
            left.push((told, it.rows(&it.friend).await));
            sqlx::query("DELETE FROM notifications WHERE user_id = $1").bind(it.friend.id).execute(&it.s.db).await.unwrap();
        }
        std::sync::Arc::into_inner(it).unwrap().end().await;
        assert_eq!(left, [(0, vec![]), (1, rows_of(&[("jokes", "mention")]))]);
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore]
    async fn deleting_or_renaming_a_channel_and_reading_the_inbox_take_turns() {
        use crate::auth::tests::until_waiting_on;
        let it = std::sync::Arc::new(Inbox::new("ind").await);
        let mut done = Vec::new();
        for way in ["delete", "rename"] {
            for read_first in [true, false] {
                for whole in [true, false] {
                    sqlx::query("INSERT INTO channels (server, name, lines_key) VALUES ($1, 'memes', $1 || '/memes~' || gen_random_uuid()) ON CONFLICT DO NOTHING").bind(&it.group).execute(&it.s.db).await.unwrap();
                    let (low, high) = (it.old_row("memes").await, it.old_row("memes").await);
                    sqlx::query("WITH gone AS (DELETE FROM notifications WHERE id = $1 RETURNING *) INSERT INTO notifications SELECT * FROM gone").bind(low).execute(&it.s.db).await.unwrap();
                    let mut held = it.s.db.begin().await.unwrap();
                    let pid: i32 = sqlx::query_scalar("SELECT pg_backend_pid() FROM notifications WHERE id = $1 FOR UPDATE").bind(low).fetch_one(&mut *held).await.unwrap();
                    let reads = || {
                        let it = it.clone();
                        tokio::spawn(async move {
                            let room = notify::room_of(&it.group, "memes");
                            if whole { notify::inbox_read(&it.s.db, it.friend.id, false, high).await } else { notify::channel_read(&it.s.db, it.friend.id, false, &room, None, None).await }.map(|_| ()).map_err(|e| e.to_string())
                        })
                    };
                    let goes = || {
                        let it = it.clone();
                        tokio::spawn(async move {
                            let at = Path((it.group.clone(), "memes".to_owned()));
                            match way {
                                "delete" => delete_channel(State(it.s.clone()), at, Query(Meant::default()), it.me()).await.map(|_| ()),
                                _ => edit_channel(State(it.s.clone()), at, it.me(), Ok(Json(ChannelEdit { uid: None, name: Some(format!("jokes{}", low)), about: None, turn: None }))).await.map(|_| ()),
                            }
                            .map_err(|e| e.message().to_owned())
                        })
                    };
                    let first = if read_first { reads() } else { goes() };
                    until_waiting_on(&it.s.db, pid).await;
                    let second = if read_first { goes() } else { reads() };
                    tokio::time::sleep(std::time::Duration::from_millis(200)).await;
                    held.rollback().await.unwrap();
                    let both = (first.await.unwrap(), second.await.unwrap());
                    if both != (Ok(()), Ok(())) {
                        done.push(format!("{way}, read first {read_first}, whole inbox {whole}: {both:?}"));
                    }
                    sqlx::query("DELETE FROM notifications WHERE user_id = $1").bind(it.friend.id).execute(&it.s.db).await.unwrap();
                }
            }
        }
        std::sync::Arc::into_inner(it).unwrap().end().await;
        assert!(done.is_empty(), "{done:#?}");
    }

    #[tokio::test]
    #[ignore]
    async fn a_save_that_has_its_turn_may_take_as_long_as_a_big_change() {
        let it = Inbox::new("itl").await;
        let uid: Uuid = sqlx::query_scalar("SELECT uid FROM channels WHERE server = $1 AND name = 'memes'").bind(&it.group).fetch_one(&it.s.db).await.unwrap();
        let limits = "SELECT current_setting('statement_timeout'), current_setting('lock_timeout')";
        let mut big = it.s.db.begin().await.unwrap();
        crate::db_pool::allow_big_change(&mut big).await.unwrap();
        let want: (String, String) = sqlx::query_as(limits).fetch_one(&mut *big).await.unwrap();
        big.rollback().await.unwrap();
        let mut tx = it.s.db.begin().await.unwrap();
        take_turn(&mut tx, &it.group, uid, Some("jokes")).await.unwrap();
        let have: (String, String) = sqlx::query_as(limits).fetch_one(&mut *tx).await.unwrap();
        tx.rollback().await.unwrap();
        it.end().await;
        assert_eq!(have, want);
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore]
    async fn renaming_a_channel_and_reordering_the_channels_take_turns() {
        use crate::auth::tests::until_waiting_on;
        let mut wrong = Vec::new();
        for (i, (reorder_first, to)) in [(true, "jokes"), (false, "jokes"), (true, "moved"), (false, "moved")].into_iter().enumerate() {
            let it = std::sync::Arc::new(Inbox::new(&format!("iro{i}x")).await);
            sqlx::query("DELETE FROM channels WHERE server = $1 AND name = 'memes'").bind(&it.group).execute(&it.s.db).await.unwrap();
            for channel in ["jokes", "slow", "memes"] {
                it.adds(channel).await;
            }
            let mut held = it.s.db.begin().await.unwrap();
            let pid: i32 = sqlx::query_scalar("SELECT pg_backend_pid() FROM channels WHERE server = $1 AND name = $2 FOR UPDATE").bind(&it.group).bind(if reorder_first { "slow" } else { "memes" }).fetch_one(&mut *held).await.unwrap();
            let reorders = || {
                let it = it.clone();
                tokio::spawn(async move {
                    let order = ["jokes", "slow", "memes", "general"].map(str::to_owned).to_vec();
                    let done = reorder_channels(State(it.s.clone()), Path(it.group.clone()), it.me(), Ok(Json(ChannelOrder { order }))).await;
                    done.map(|Json(said)| said["order"].clone()).map_err(|e| (e.status().as_u16(), e.message().to_owned()))
                })
            };
            let renames = || {
                let it = it.clone();
                tokio::spawn(async move {
                    let edit = ChannelEdit { uid: None, name: Some(to.into()), about: None, turn: None };
                    let done = edit_channel(State(it.s.clone()), Path((it.group.clone(), "memes".into())), it.me(), Ok(Json(edit))).await;
                    done.map(|_| ()).map_err(|e| (e.status().as_u16(), e.message().to_owned()))
                })
            };
            let early = if reorder_first { (Some(reorders()), None) } else { (None, Some(renames())) };
            until_waiting_on(&it.s.db, pid).await;
            let first_pid: i32 = sqlx::query_scalar("SELECT pid FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))").bind(pid).fetch_one(&it.s.db).await.unwrap();
            let (reordering, renaming) = (early.0.unwrap_or_else(reorders), early.1.unwrap_or_else(renames));
            let _ = tokio::time::timeout(std::time::Duration::from_secs(2), until_waiting_on(&it.s.db, first_pid)).await;
            held.rollback().await.unwrap();
            let (reordered, renamed) = (reordering.await.unwrap(), renaming.await.unwrap());
            let names: Vec<String> = sqlx::query_scalar("SELECT name FROM channels WHERE server = $1 ORDER BY position, created_at, name").bind(&it.group).fetch_all(&it.s.db).await.unwrap();
            let taken = to == "jokes";
            let answer = if taken { Err((409, "name taken".to_owned())) } else { Ok(()) };
            let asked = |last: &str| ["jokes", "slow", last, "general"].map(str::to_owned).to_vec();
            let want = asked(if taken { "memes" } else { to });
            let said = reordered.as_ref().is_ok_and(|said| *said == json!(want) || (reorder_first && *said == json!(asked("memes"))));
            if !said || renamed != answer || names != want {
                wrong.push(format!("reorder first {reorder_first}, to {to}: reorder {reordered:?}, rename {renamed:?}, channels {names:?}"));
            }
            std::sync::Arc::into_inner(it).unwrap().end().await;
        }
        assert!(wrong.is_empty(), "{wrong:#?}");
    }

    #[tokio::test]
    #[ignore]
    async fn a_deleted_group_leaves_no_inbox_row_and_open_pages_hear_of_it() {
        for (way, tag, elsewhere) in [("deleted", "igd", "ige"), ("left by the last one", "igl", "igk")] {
            let (it, other) = (Inbox::new(tag).await, Inbox::new(elsewhere).await);
            it.adds("jokes").await;
            it.says("memes", "first").await;
            it.says("jokes", "second").await;
            assert_eq!(it.names("general", &it.friend).await, vec![it.friend.id]);
            other.says("memes", "stays").await;
            let stays: i64 = sqlx::query_scalar("INSERT INTO notifications (user_id, kind, actor_id, text, channel) VALUES ($1, 'chat', $2, 'elsewhere', $3) RETURNING id")
                .bind(it.friend.id)
                .bind(it.owner.id)
                .bind(notify::room_of(&other.group, "memes"))
                .fetch_one(&it.s.db)
                .await
                .unwrap();
            let ids = |who: Uuid| sqlx::query_scalar::<_, i64>("SELECT id FROM notifications WHERE user_id = $1 AND starts_with(channel, $2 || '/') ORDER BY id").bind(who).bind(&it.group).fetch_all(&it.s.db);
            let want = HashMap::from([(it.friend.name.clone(), ids(it.friend.id).await.unwrap()), (it.gone.name.clone(), ids(it.gone.id).await.unwrap())]);

            if way == "deleted" {
                remove(State(it.s.clone()), Path(it.group.clone()), it.me()).await.ok().unwrap();
            } else {
                sqlx::query("DELETE FROM memberships WHERE group_name = $1 AND user_id <> $2").bind(&it.group).bind(it.owner.id).execute(&it.s.db).await.unwrap();
                leave(State(it.s.clone()), Path(it.group.clone()), it.me()).await.ok().unwrap();
            }

            let left = sqlx::query_scalar::<_, i64>("SELECT id FROM notifications WHERE user_id = ANY($1) ORDER BY id").bind(vec![it.friend.id, it.gone.id]).fetch_all(&it.s.db).await.unwrap();
            let told = it.told_gone().await;
            let others = other.rows(&other.friend).await;
            it.end().await;
            other.end().await;
            assert_eq!((want.values().map(Vec::len).sum::<usize>(), others), (5, rows_of(&[("memes", "chat")])), "{way}");
            assert_eq!(left, vec![stays], "{way}: only the other group's row stays");
            assert_eq!(told, want, "{way}: open pages hear which rows are gone");
        }
    }

    async fn told_people(s: &AppState, group: &str) -> Vec<(String, Vec<String>)> {
        let news: redis::streams::StreamRangeReply = redis::cmd("XREVRANGE").arg(presence::EVENTS_KEY).arg("+").arg("-").arg("COUNT").arg(500).query_async(&mut s.redis.clone()).await.unwrap();
        let of_group = news.ids.iter().rev().filter(|e| e.get::<String>("name").as_deref() == Some(group) && e.get::<String>("type").as_deref() == Some("group"));
        of_group
            .filter_map(|e| {
                let mut to: Vec<String> = e.get::<String>("to").map(|to| serde_json::from_str(&to).unwrap()).unwrap_or_default();
                to.sort();
                Some((e.get::<String>("what")?, to))
            })
            .filter(|(what, _)| ["joined", "left", "deleted"].contains(&what.as_str()))
            .collect()
    }

    #[tokio::test]
    #[ignore]
    async fn whoever_makes_joins_or_leaves_a_group_hears_of_it_on_every_page() {
        let it = Inbox::new("mem").await;
        let me = |who: &Account| Me(Some(who.clone()));
        leave(State(it.s.clone()), Path(it.group.clone()), me(&it.friend)).await.ok().unwrap();
        leave(State(it.s.clone()), Path(it.group.clone()), me(&it.friend)).await.ok().unwrap();
        join(State(it.s.clone()), Path(it.group.clone()), me(&it.friend), Default::default()).await.ok().unwrap();
        join(State(it.s.clone()), Path(it.group.clone()), me(&it.friend), Default::default()).await.ok().unwrap();
        let body: NewGroup = serde_json::from_value(json!({ "name": format!("{}made", it.group), "badge": "MEM", "color": "#5865f2" })).unwrap();
        let (_, Json(made)) = create(State(it.s.clone()), me(&it.friend), Default::default(), Ok(Json(body))).await.ok().unwrap();
        let made = made["name"].as_str().unwrap().to_owned();
        let heard = told_people(&it.s, &it.group).await;
        let on_making = told_people(&it.s, &made).await;
        leave(State(it.s.clone()), Path(made.clone()), me(&it.friend)).await.ok().unwrap();
        let on_emptying = told_people(&it.s, &made).await;
        let friend = vec![it.friend.name.clone()];
        it.end().await;
        assert_eq!(heard, [("left".to_owned(), friend.clone()), ("joined".to_owned(), friend.clone())]);
        assert_eq!(on_making, [("joined".to_owned(), friend.clone())]);
        assert_eq!(on_emptying.last(), Some(&("deleted".to_owned(), friend)));
    }

    #[tokio::test]
    #[ignore]
    async fn a_deleted_group_is_told_to_everyone_who_was_in_it_and_no_one_else() {
        let it = Inbox::new("dea").await;
        leave(State(it.s.clone()), Path(it.group.clone()), Me(Some(it.gone.clone()))).await.ok().unwrap();
        remove(State(it.s.clone()), Path(it.group.clone()), it.me()).await.ok().unwrap();
        let heard = told_people(&it.s, &it.group).await;
        let mut members = vec![it.owner.name.clone(), it.friend.name.clone()];
        members.sort();
        it.end().await;
        assert_eq!(heard.last(), Some(&("deleted".to_owned(), members)));
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore]
    async fn a_mention_or_a_rename_landing_while_its_group_goes_leaves_no_row() {
        use crate::auth::tests::until_waiting_on;
        let mut wrong = Vec::new();
        for (tag, change) in [("igm", "SELECT 1 FROM channels WHERE server = $1 AND name = 'memes' FOR KEY SHARE"), ("igr", "UPDATE channels SET name = 'jokes' WHERE server = $1 AND name = 'memes'")] {
            let it = std::sync::Arc::new(Inbox::new(tag).await);
            let mut landing = it.s.db.begin().await.unwrap();
            let pid: i32 = sqlx::query_scalar("SELECT pg_backend_pid()").fetch_one(&mut *landing).await.unwrap();
            sqlx::query(change).bind(&it.group).execute(&mut *landing).await.unwrap();
            let deleting = {
                let it = it.clone();
                tokio::spawn(async move { remove(State(it.s.clone()), Path(it.group.clone()), it.me()).await.map_err(|e| e.message().to_owned()) })
            };
            until_waiting_on(&it.s.db, pid).await;
            let name = if tag == "igm" { "memes" } else { "jokes" };
            sqlx::query("INSERT INTO notifications (user_id, kind, actor_id, text, channel) VALUES ($1, 'mention', $2, 'hey', $3)")
                .bind(it.friend.id)
                .bind(it.owner.id)
                .bind(notify::room_of(&it.group, name))
                .execute(&mut *landing)
                .await
                .unwrap();
            landing.commit().await.unwrap();
            let done = deleting.await.unwrap();
            let left = it.rows(&it.friend).await;
            if done != Ok(StatusCode::NO_CONTENT) || !left.is_empty() {
                wrong.push(format!("{name}: {done:?}, left {left:?}"));
            }
            std::sync::Arc::into_inner(it).unwrap().end().await;
        }
        assert!(wrong.is_empty(), "{wrong:#?}");
    }

    #[tokio::test]
    #[ignore]
    async fn a_channel_of_a_missing_group_is_not_found() {
        use crate::auth::tests::{row, test_db};
        let pool = test_db().await;
        let run = std::process::id();
        let who = row(&pool, &format!("miss{run}"), Some("h")).await;
        let gone = format!("miss{run}");
        let s = crate::test_state(pool.clone(), crate::shield::Config::from_vars(|_| None)).await;
        let me = || Me(Some(crate::auth::Account { id: who, name: format!("miss{run}") }));
        let err = reaches_channel(&pool, who, &gone, "general", false).await.unwrap_err();
        assert_eq!((err.status(), err.message()), (StatusCode::NOT_FOUND, "no such group"));
        let err = set_channel_cooldown(State(s.clone()), Path((gone.clone(), "general".into())), me(), Ok(Json(ChannelCooldown { seconds: 5, uid: None, turn: None }))).await.unwrap_err();
        assert_eq!((err.status(), err.message()), (StatusCode::NOT_FOUND, "no such group"));
        let err = delete_channel(State(s.clone()), Path((gone.clone(), "general".into())), Query(Meant::default()), me()).await.unwrap_err();
        assert_eq!(err.status(), StatusCode::NOT_FOUND);
        sqlx::query("DELETE FROM users WHERE id = $1").bind(who).execute(&pool).await.unwrap();
    }

    #[tokio::test]
    #[ignore]
    async fn a_private_groups_channels_are_read_by_its_members_alone() {
        use crate::auth::tests::{row, test_db};
        let pool = test_db().await;
        let run = std::process::id();
        let group = format!("prv{run}");
        sqlx::query("INSERT INTO groups (name, badge, color, public) VALUES ($1, 'PV', '#5865f2', true)").bind(&group).execute(&pool).await.unwrap();
        sqlx::query("INSERT INTO channels (server, name, home) VALUES ($1, 'general', true)").bind(&group).execute(&pool).await.unwrap();
        let member = row(&pool, &format!("pvm{run}"), Some("h")).await;
        let stranger = row(&pool, &format!("pvs{run}"), Some("h")).await;
        assert!(add_member(&pool, member, &group).await.unwrap().joined);
        for public in [true, false] {
            sqlx::query("UPDATE groups SET public = $2 WHERE name = $1").bind(&group).bind(public).execute(&pool).await.unwrap();
            let people = [((None, false), public), ((Some(stranger), false), public), ((Some(member), false), true), ((Some(stranger), true), true)];
            let seen = text_channels_seen_by(&pool, &group, &people.map(|(person, _)| person)).await.unwrap();
            for (person, reads) in people {
                let (user, admin) = person;
                assert_eq!(may_see_text(&pool, &group, "general", user, admin).await.unwrap(), reads, "public {public} {person:?}");
                assert_eq!(visible_text_channels(&pool, &group, user, admin).await.unwrap().len(), usize::from(reads), "public {public} {person:?}");
                assert_eq!(seen[&person].contains("general"), reads, "public {public} {person:?}");
            }
        }
        sqlx::query("DELETE FROM groups WHERE name = $1").bind(&group).execute(&pool).await.unwrap();
        sqlx::query("DELETE FROM users WHERE id = ANY($1)").bind(vec![member, stranger]).execute(&pool).await.unwrap();
    }

    #[tokio::test]
    #[ignore]
    async fn an_nsfw_group_is_off_every_list_but_opens_and_joins_by_its_address() {
        use crate::auth::tests::{row, test_db};
        let pool = test_db().await;
        let run = std::process::id();
        let nsfw = format!("nsfw{run}");
        let plain = format!("plain{run}");
        sqlx::query("INSERT INTO groups (name, badge, color, public, adult_content) VALUES ($1, 'NS', '#5865f2', true, true), ($2, 'PL', '#5865f2', true, false)")
            .bind(&nsfw)
            .bind(&plain)
            .execute(&pool)
            .await
            .unwrap();
        let member = row(&pool, &format!("nsm{run}"), Some("h")).await;
        let stranger = row(&pool, &format!("nss{run}"), Some("h")).await;
        assert!(add_member(&pool, member, &nsfw).await.unwrap().joined);
        let names = |rows: Vec<GroupRow>| rows.into_iter().map(|r| r.0).collect::<Vec<_>>();
        for who in [None, Some(stranger)] {
            let listed = names(listed(&pool, who).await.unwrap());
            assert!(listed.contains(&plain), "{who:?}");
            assert!(!listed.contains(&nsfw), "{who:?}");
            for admin in [false, true] {
                let explored: Vec<String> = explore_rows(&pool, who, admin).await.unwrap().into_iter().map(|r| r.name).collect();
                assert!(explored.contains(&plain), "{who:?} {admin}");
                assert!(!explored.contains(&nsfw), "{who:?} {admin}");
            }
        }
        let mine = explore_rows(&pool, Some(member), false).await.unwrap();
        assert!(mine.iter().any(|r| r.name == nsfw && r.mine && r.adult), "a member keeps it in yours, marked");
        assert!(listed(&pool, Some(member)).await.unwrap().iter().any(|r| r.0 == nsfw && r.6));
        let s = crate::test_state(pool.clone(), crate::shield::Config::from_vars(|_| None)).await;
        for (who, list, group, adult) in [(Some(member), "yours", &nsfw, true), (Some(member), "discover", &plain, false), (Some(stranger), "discover", &plain, false), (None, "discover", &plain, false)] {
            let me = Me(who.map(|id| Account { id, name: String::new() }));
            let Json(answer) = explore(State(s.clone()), me).await.ok().unwrap();
            let row = answer[list].as_array().unwrap().iter().find(|row| row["name"] == **group).unwrap();
            assert_eq!(row.get("adult"), Some(&json!(adult)), "{who:?} {group}");
            assert!(who == Some(member) || !answer.to_string().contains(&nsfw), "{who:?}");
        }
        assert_eq!(crate::group_mod::server(&pool, &nsfw).await.unwrap(), nsfw, "the address opens it");
        assert!(add_member(&pool, stranger, &nsfw).await.unwrap().joined, "anyone with the address joins");
        assert!(member_count(&pool, &nsfw).await.unwrap() == 2);
        sqlx::query("DELETE FROM groups WHERE name = ANY($1)").bind(vec![nsfw, plain]).execute(&pool).await.unwrap();
        sqlx::query("DELETE FROM users WHERE id = ANY($1)").bind(vec![member, stranger]).execute(&pool).await.unwrap();
    }

    #[test]
    fn badges() {
        assert_eq!(clean_badge(" vip ").unwrap(), "vip");
        assert_eq!(clean_badge("og\nfan").unwrap(), "og fan");
        assert_eq!(clean_badge("\u{200B}x\u{7}").unwrap(), "x");
        assert!(clean_badge("").is_err());
        assert!(clean_badge("   ").is_err());
        assert!(clean_badge(&"x".repeat(13)).is_err());
        assert_eq!(clean_badge("\u{1F916}").unwrap(), "\u{1F916}");
    }

    #[test]
    fn colors() {
        assert_eq!(clean_color("#5865F2").unwrap(), "#5865f2");
        assert_eq!(clean_color(" #abcdef ").unwrap(), "#abcdef");
        assert!(clean_color("5865f2").is_err());
        assert!(clean_color("#fff").is_err());
        assert!(clean_color("#12345g").is_err());
        assert!(clean_color("").is_err());
    }

    #[test]
    fn a_tab_title_is_trimmed_capped_and_blank_means_the_default() {
        assert_eq!(clean_tab_title("").unwrap(), None);
        assert_eq!(clean_tab_title("  \u{200b} \n ").unwrap(), None);
        assert_eq!(clean_tab_title("  #{channel}   /\n{group} ").unwrap().as_deref(), Some("#{channel} / {group}"));
        assert_eq!(clean_tab_title(&"é".repeat(MAX_TAB_TITLE_CHARS)).unwrap().map(|t| t.chars().count()), Some(MAX_TAB_TITLE_CHARS));
        assert_eq!(clean_tab_title(&"x".repeat(MAX_TAB_TITLE_CHARS + 1)).unwrap_err().status(), StatusCode::BAD_REQUEST);
    }

    #[test]
    fn text_colors_are_hex_or_auto() {
        assert_eq!(clean_text_color(None).unwrap(), None);
        assert_eq!(clean_text_color(Some("")).unwrap(), None);
        assert_eq!(clean_text_color(Some(" auto ")).unwrap(), None);
        assert_eq!(clean_text_color(Some("#FFFFFF")).unwrap().as_deref(), Some("#ffffff"));
        assert_eq!(clean_text_color(Some("#000000")).unwrap().as_deref(), Some("#000000"));
        for bad in ["white", "#fff", "000000", "#12345g", "#ffffff\" onload=\"x"] {
            assert_eq!(clean_text_color(Some(bad)).unwrap_err().status(), StatusCode::BAD_REQUEST, "{bad}");
        }
    }

    #[test]
    fn group_names_follow_the_name_rule() {
        assert_eq!(group_name(" VIP ").unwrap(), "vip");
        assert!(group_name("").is_err());
        assert!(group_name("a b").is_err());
        assert!(group_name(&"a".repeat(33)).is_err());
    }

    #[test]
    fn the_digits_fit_the_name() {
        assert_eq!(tagged("gaming", 42), "gaming-0042");
        let slug = tagged(&"a".repeat(32), 7);
        assert_eq!(slug.len(), 32);
        assert!(slug.ends_with("-0007"));
        assert!(valid_name(&slug));
    }

    #[test]
    fn the_cap_on_owning_is_said_by_its_size() {
        assert_eq!(owned_cap_words(1), "a group already. one each");
        assert_eq!(owned_cap_words(2), "2 groups already. that is the cap");
        assert_eq!(owned_cap_words(5), "5 groups already. that is the cap");
    }

    #[test]
    fn the_cap_on_owning_stays_within_the_cap_on_being_in() {
        assert_eq!(groups_per_owner_from(Some("1000")), GROUPS_PER_MEMBER);
        assert_eq!(groups_per_owner_from(Some("10")), 10);
        assert_eq!(groups_per_owner_from(Some("8")), 8);
        assert_eq!(groups_per_owner_from(Some("2")), 2);
        assert_eq!(groups_per_owner_from(Some("1")), 1);
        assert_eq!(groups_per_owner_from(Some(" 3 ")), 3);
        for raw in [None, Some(""), Some("  "), Some("0"), Some("-3"), Some("x")] {
            assert_eq!(groups_per_owner_from(raw), DEFAULT_GROUPS_PER_OWNER, "{raw:?}");
        }
    }

    #[test]
    fn about_is_capped() {
        assert_eq!(clean_about("  hi  "), "hi");
        assert_eq!(clean_about(&"x".repeat(300)).chars().count(), MAX_ABOUT_CHARS);
    }

    #[test]
    fn channel_names_keep_the_history_words_free() {
        assert!(channel_names("vip", "before").is_err());
        assert!(channel_names("vip", "search").is_err());
        assert!(channel_names("vip", "by").is_err());
        assert!(channel_names("vip", "around").is_err());
        assert_eq!(channel_names("VIP", "General").unwrap(), ("vip".into(), "general".into()));
    }

    #[test]
    fn a_channel_is_text_unless_it_asks_for_voice() {
        assert_eq!(channel_kind(None).unwrap(), "text");
        assert_eq!(channel_kind(Some("text")).unwrap(), "text");
        assert_eq!(channel_kind(Some("voice")).unwrap(), "voice");
        assert!(channel_kind(Some("video")).is_err());
        assert!(channel_kind(Some("Voice")).is_err());
        assert!(channel_kind(Some("")).is_err());
    }

    #[test]
    fn each_kind_has_its_own_cap() {
        assert_eq!(channels_full("voice", 3), None);
        assert_eq!(channels_full("voice", 4).as_deref(), Some("voice channels: 4 at most"));
        assert_eq!(channels_full("voice", 6).as_deref(), Some("voice channels: 4 at most"));
        assert_eq!(channels_full("text", 19), None);
        assert_eq!(channels_full("text", 20).as_deref(), Some("text channels: 20 at most"));
    }

    async fn group_with(pool: &PgPool, who: Uuid, name: &str, text: usize, voice: usize) {
        sqlx::query("INSERT INTO groups (name, badge, color, created_by_id) VALUES ($1, 'T', '#ffffff', $2)").bind(name).bind(who).execute(pool).await.unwrap();
        let kinds = std::iter::repeat("text").take(text).chain(std::iter::repeat("voice").take(voice));
        for (i, kind) in kinds.enumerate() {
            let channel = if i == 0 { GENERAL.to_string() } else { format!("{kind}-{i}") };
            sqlx::query("INSERT INTO channels (server, name, created_by_id, position, kind, home) VALUES ($1, $2, $3, $4, $5, $6)")
                .bind(name)
                .bind(&channel)
                .bind(who)
                .bind(i as i32)
                .bind(kind)
                .bind(i == 0)
                .execute(pool)
                .await
                .unwrap();
        }
    }

    async fn count_of(pool: &PgPool, server: &str, kind: &str) -> i64 {
        sqlx::query_scalar("SELECT count(*) FROM channels WHERE server = $1 AND kind = $2").bind(server).bind(kind).fetch_one(pool).await.unwrap()
    }

    #[tokio::test]
    #[ignore]
    async fn a_new_channel_is_told_with_its_stored_uid() {
        use crate::auth::tests::{row, test_db};
        let pool = test_db().await;
        let run = std::process::id();
        let (group, name) = (format!("cuid{run}"), format!("cuid{run}-own"));
        let owner = row(&pool, &name, Some("h")).await;
        group_with(&pool, owner, &group, 1, 1).await;
        sqlx::query("INSERT INTO memberships (name, group_name, user_id, owner) VALUES ($1, $2, $3, true)").bind(&name).bind(&group).bind(owner).execute(&pool).await.unwrap();
        let s = crate::test_state(pool.clone(), crate::shield::Config::from_vars(|_| None)).await;
        let mut redis = s.redis.clone();
        let last: redis::streams::StreamRangeReply = redis::AsyncCommands::xrevrange_count(&mut redis, crate::presence::EVENTS_KEY, "+", "-", 1).await.unwrap();
        let since = last.ids.first().map_or_else(|| "0-0".to_owned(), |e| e.id.clone());

        let mut stored = Vec::new();
        for (channel, kind) in [("clips", "text"), ("talk", "voice"), ("clips", "text")] {
            sqlx::query("DELETE FROM channels WHERE server = $1 AND name = $2").bind(&group).bind(channel).execute(&pool).await.unwrap();
            let body = NewChannel { name: channel.into(), about: String::new(), kind: Some(kind.into()) };
            let me = Me(Some(crate::auth::Account { id: owner, name: name.clone() }));
            let (status, Json(made)) = create_channel(State(s.clone()), Path(group.clone()), me, Ok(Json(body))).await.expect("made");
            assert_eq!(status, StatusCode::CREATED);
            let uid: Uuid = sqlx::query_scalar("SELECT uid FROM channels WHERE server = $1 AND name = $2").bind(&group).bind(channel).fetch_one(&pool).await.unwrap();
            assert_eq!((&made["name"], &made["uid"]), (&json!(channel), &json!(uid)));
            stored.push((json!(channel), json!(uid)));
        }

        let after: redis::streams::StreamRangeReply = redis::AsyncCommands::xrange(&mut redis, crate::presence::EVENTS_KEY, format!("({since}"), "+").await.unwrap();
        let told: Vec<(Value, Value)> = after
            .ids
            .iter()
            .filter(|e| e.get::<String>("name").as_deref() == Some(group.as_str()) && e.get::<String>("what").as_deref() == Some("channel"))
            .map(|e| serde_json::from_str::<Value>(&e.get::<String>("data").unwrap()).unwrap()["channel"].clone())
            .map(|c| (c["name"].clone(), c["uid"].clone()))
            .collect();
        sqlx::query("DELETE FROM groups WHERE name = $1").bind(&group).execute(&pool).await.unwrap();
        sqlx::query("DELETE FROM users WHERE id = $1").bind(owner).execute(&pool).await.unwrap();
        assert_eq!(told, stored);
        assert_ne!(stored[0].1, stored[2].1, "made again is another channel");
    }

    #[tokio::test]
    #[ignore]
    async fn voice_channels_stop_at_four() {
        use axum::response::IntoResponse;
        let pool = crate::auth::tests::test_db().await;
        let run = std::process::id();
        let who = crate::auth::tests::row(&pool, &format!("vcap-{run}"), Some("hash")).await;

        let fresh = format!("vcap-new-{run}");
        group_with(&pool, who, &fresh, 1, 1).await;
        for i in 2..=4 {
            add_channel(&pool, &fresh, &format!("talk-{i}"), "", who, "voice").await.expect("under the cap");
        }
        let err = add_channel(&pool, &fresh, "talk-5", "", who, "voice").await.expect_err("past the cap");
        assert_eq!(err.message(), "voice channels: 4 at most");
        assert_eq!(err.into_response().status(), StatusCode::FORBIDDEN);
        assert_eq!(count_of(&pool, &fresh, "voice").await, 4);
        add_channel(&pool, &fresh, "clips", "", who, "text").await.expect("text is counted alone");
        let last: String = sqlx::query_scalar("SELECT name FROM channels WHERE server = $1 ORDER BY position DESC LIMIT 1").bind(&fresh).fetch_one(&pool).await.unwrap();
        assert_eq!(last, "clips");

        let old = format!("vcap-old-{run}");
        group_with(&pool, who, &old, 1, 6).await;
        let err = add_channel(&pool, &old, "talk-7", "", who, "voice").await.expect_err("over the cap already");
        assert_eq!(err.message(), "voice channels: 4 at most");
        assert_eq!(count_of(&pool, &old, "voice").await, 6, "nothing is deleted");

        let text = format!("vcap-text-{run}");
        group_with(&pool, who, &text, 19, 4).await;
        add_channel(&pool, &text, "twentieth", "", who, "text").await.expect("the 20th text channel");
        let err = add_channel(&pool, &text, "one-more", "", who, "text").await.expect_err("past 20 text");
        assert_eq!(err.message(), "text channels: 20 at most");
        assert_eq!(count_of(&pool, &text, "text").await, 20);

        let err = add_channel(&pool, &old, GENERAL, "", who, "text").await.expect_err("taken");
        assert_eq!(err.into_response().status(), StatusCode::CONFLICT);

        sqlx::query("DELETE FROM groups WHERE name = ANY($1)").bind(vec![fresh, old, text]).execute(&pool).await.unwrap();
        sqlx::query("DELETE FROM users WHERE id = $1").bind(who).execute(&pool).await.unwrap();
    }

    #[test]
    fn the_shown_title_falls_back_to_the_bare_slug() {
        assert_eq!(shown_title("t4t-7236", None), "t4t");
        assert_eq!(shown_title("t4t-7236", Some("")), "t4t");
        assert_eq!(shown_title("t4t-7236", Some("bunni")), "bunni");
        assert_eq!(shown_title("bunni", None), "bunni");
        assert_eq!(shown_title("123", None), "123");
        assert_eq!(shown_title("-0001", None), "-0001");
    }

    #[test]
    fn tickers() {
        let none = crate::automod::Matcher::new(&[], crate::automod::Settings::default(), 0);
        assert_eq!(clean_ticker("t4t", &none).unwrap(), "T4T");
        assert_eq!(clean_ticker(" gay ", &none).unwrap(), "GAY");
        assert_eq!(clean_ticker("ab12", &none).unwrap(), "AB12");
        assert_eq!(clean_ticker("7", &none).unwrap(), "7");
        for bad in ["", "   ", "abcde", "a-b", "a.b", "#1", "a b", "\u{1F916}", "\u{1F916}a", "ß", "é", "\u{200B}ab"] {
            let err = clean_ticker(bad, &none).err().unwrap_or_else(|| panic!("{bad:?} should be refused"));
            assert_eq!((err.status(), err.message()), (StatusCode::BAD_REQUEST, "badge: 1 to 4 letters or numbers"));
        }
        let list = [crate::automod::Banned { word: "ass".into(), normalized: crate::automod::normalize("ass") }];
        let banned = crate::automod::Matcher::new(&list, crate::automod::Settings::default(), 0);
        let err = clean_ticker("ass", &banned).expect_err("a banned word is refused");
        assert_eq!((err.status(), err.message()), (StatusCode::BAD_REQUEST, "badge: that word isn't allowed here"));
        assert!(clean_ticker("a55", &banned).is_err());
        assert_eq!(clean_ticker("t4t", &banned).unwrap(), "T4T");
    }

    #[test]
    fn a_rename_wait_says_the_days_left() {
        use axum::response::IntoResponse;
        let err = rename_wait("rename", 142);
        assert_eq!(err.message(), "rename in 142d");
        assert_eq!(err.3, Some("rename_cooldown"));
        assert_eq!(err.into_response().status(), StatusCode::CONFLICT);
        let badge = rename_wait("badge", 3);
        assert_eq!(badge.message(), "badge in 3d");
        assert_eq!(badge.3, Some("rename_cooldown"));
        assert_eq!(badge.into_response().status(), StatusCode::CONFLICT);
    }

    #[test]
    fn only_a_group_path_names_a_segment() {
        assert_eq!(group_segment("/api/groups/t4t-7236"), Some(("t4t-7236", "")));
        assert_eq!(group_segment("/api/groups/t4t-7236/channels/general"), Some(("t4t-7236", "/channels/general")));
        assert_eq!(group_segment("/api/groups/join/AbC123"), None);
        assert!(reserved_group("join") && reserved_group("trending") && !reserved_group("joiners"));
        assert_eq!(group_segment("/api/groups/"), None);
        assert_eq!(group_segment("/api/groups/A%20B"), None);
        assert_eq!(group_segment("/api/groupsx/a"), None);
        assert_eq!(group_segment("/api/explore"), None);
    }

    #[test]
    fn a_slug_keeps_the_tag() {
        assert_eq!(slug_for("gay", Some(7236)), "gay-7236");
        assert_eq!(slug_for("gay", Some(7)), "gay-0007");
        assert_eq!(slug_for("bunni", None), "bunni");
        assert_eq!(slug_for(&"x".repeat(32), Some(1)).len(), 32);
    }

    #[tokio::test]
    #[ignore]
    async fn a_group_renames_once_per_180_days() {
        let pool = crate::auth::tests::test_db().await;
        let run = std::process::id();
        let prefix = format!("ren{run}-");
        let name = format!("ren{run}");
        let who = crate::auth::tests::row(&pool, &name, Some("hash")).await;
        let (slug, tag) = make_group(&pool, who, &name, &format!("{prefix}old"), "T", "#ffffff", "", true, 2).await.expect("made");
        let (other, _) = make_group(&pool, who, &name, &format!("{prefix}new"), "T", "#ffffff", "", true, 2).await.expect("made another");
        assert_eq!(rename_group(&pool, &slug, "BAD NAME!", None).await.err().unwrap().status(), StatusCode::BAD_REQUEST);
        assert_eq!(rename_group(&pool, &slug, &"x".repeat(33), None).await.err().unwrap().status(), StatusCode::BAD_REQUEST);
        assert_eq!(rename_group(&pool, &slug, "", None).await.err().unwrap().status(), StatusCode::BAD_REQUEST);
        assert_eq!(rename_group(&pool, &slug, "trending", None).await.err().unwrap().status(), StatusCode::CONFLICT);
        assert_eq!(rename_group(&pool, &format!("{prefix}none"), "fine", None).await.err().unwrap().status(), StatusCode::NOT_FOUND);
        let same = rename_group(&pool, &slug, &format!("{prefix}old"), None).await.expect("same name is a no-op");
        assert_eq!((same.title.as_str(), same.renamed_at, same.slug.as_str()), (format!("{prefix}old").as_str(), None, slug.as_str()));
        let first = rename_group(&pool, &slug, &format!(" {}New ", prefix.to_uppercase()), None).await.expect("first rename");
        assert_eq!(first.title, format!("{prefix}new"));
        assert!(first.renamed_at.is_some());
        assert_eq!(first.slug, tagged(&format!("{prefix}new"), tag));
        let stored: (String, Option<String>, Option<String>) = sqlx::query_as("SELECT name, title, slug FROM groups WHERE name = $1").bind(&slug).fetch_one(&pool).await.unwrap();
        assert_eq!(stored, (slug.clone(), Some(format!("{prefix}new")), Some(first.slug.clone())));
        assert!(member(&pool, who, &slug).await.unwrap());
        assert_eq!(key_of(&pool, &first.slug).await.unwrap().as_deref(), Some(slug.as_str()));
        assert_eq!(key_of(&pool, &slug).await.unwrap().as_deref(), Some(slug.as_str()));
        assert_eq!(alias_of(&pool, &first.slug).await.unwrap().as_deref(), Some(slug.as_str()));
        assert_eq!(alias_of(&pool, &slug).await.unwrap(), None);
        assert_eq!(slug_of(&pool, &slug).await.unwrap().as_deref(), Some(first.slug.as_str()));
        assert_eq!(crate::group_mod::server(&pool, &first.slug).await.unwrap(), slug);
        assert_eq!(badges_named(&pool, std::slice::from_ref(&slug)).await.unwrap()[0].title.as_deref(), Some(format!("{prefix}new").as_str()));
        let err = rename_group(&pool, &slug, &format!("{prefix}again"), None).await.err().expect("second rename too soon");
        assert_eq!(err.status(), StatusCode::CONFLICT);
        assert_eq!(err.message(), "rename in 180d");
        sqlx::query("UPDATE groups SET renamed_at = now() - interval '179 days' WHERE name = $1").bind(&slug).execute(&pool).await.unwrap();
        assert_eq!(rename_group(&pool, &slug, &format!("{prefix}again"), None).await.err().expect("a day short").message(), "rename in 1d");
        sqlx::query("UPDATE groups SET renamed_at = now() - interval '180 days' WHERE name = $1").bind(&slug).execute(&pool).await.unwrap();
        let again = rename_group(&pool, &slug, &format!("{prefix}again"), None).await.expect("after 180 days");
        assert_eq!(again.title, format!("{prefix}again"));
        for old in [&slug, &first.slug, &again.slug] {
            assert_eq!(key_of(&pool, old).await.unwrap().as_deref(), Some(slug.as_str()), "{old} still opens the group");
        }
        assert_eq!(slug_of(&pool, &slug).await.unwrap().as_deref(), Some(again.slug.as_str()));
        sqlx::query("UPDATE groups SET renamed_at = now() - interval '200 days' WHERE name = $1").bind(&other).execute(&pool).await.unwrap();
        let other_tag: i32 = sqlx::query_scalar("SELECT tag FROM groups WHERE name = $1").bind(&other).fetch_one(&pool).await.unwrap();
        if other_tag != tag {
            let shared = rename_group(&pool, &other, &format!("{prefix}again"), None).await.expect("titles are not unique, slugs are");
            assert_ne!(shared.slug, again.slug);
        }
        sqlx::query("UPDATE groups SET tag = $2, title = 'placeholder', renamed_at = now() - interval '200 days' WHERE name = $1").bind(&other).bind(tag).execute(&pool).await.unwrap();
        assert_eq!(rename_group(&pool, &other, &format!("{prefix}new"), None).await.err().expect("an old slug is kept").message(), "name taken");
        assert_eq!(rename_group(&pool, &other, &format!("{prefix}again"), None).await.err().expect("a live slug is kept").message(), "name taken");
        sqlx::query("UPDATE groups SET renamed_at = now() - interval '200 days' WHERE name = $1").bind(&slug).execute(&pool).await.unwrap();
        let back = rename_group(&pool, &slug, &format!("{prefix}old"), None).await.expect("back to the first name");
        assert_eq!(back.slug, slug);
        let col: Option<String> = sqlx::query_scalar("SELECT slug FROM groups WHERE name = $1").bind(&slug).fetch_one(&pool).await.unwrap();
        assert_eq!(col, None);
        assert_eq!(key_of(&pool, &again.slug).await.unwrap().as_deref(), Some(slug.as_str()));
        let held: i64 = sqlx::query_scalar("SELECT count(*) FROM group_slugs WHERE group_name = $1").bind(&slug).fetch_one(&pool).await.unwrap();
        assert_eq!(held, 2);
        clean_up(&pool, &prefix, who).await;
        let left: i64 = sqlx::query_scalar("SELECT count(*) FROM group_slugs WHERE slug LIKE $1").bind(format!("{prefix}%")).fetch_one(&pool).await.unwrap();
        assert_eq!(left, 0);
    }

    #[tokio::test]
    #[ignore]
    async fn a_badge_changes_once_per_180_days_apart_from_the_name() {
        let pool = crate::auth::tests::test_db().await;
        let run = std::process::id();
        let prefix = format!("tk{run}-");
        let name = format!("tk{run}");
        let who = crate::auth::tests::row(&pool, &name, Some("hash")).await;
        let (slug, _) = make_group(&pool, who, &name, &format!("{prefix}t4t"), "T4T", "#ffffff", "", true, 2).await.expect("made");
        let (other, _) = make_group(&pool, who, &name, &format!("{prefix}b"), "B", "#ffffff", "", true, 2).await.expect("made another");
        assert_eq!(set_ticker(&pool, &slug, "toolong", None).await.err().unwrap().status(), StatusCode::BAD_REQUEST);
        assert_eq!(set_ticker(&pool, &format!("{prefix}none"), "gay", None).await.err().unwrap().status(), StatusCode::NOT_FOUND);
        let same = set_ticker(&pool, &slug, "t4t", None).await.expect("same badge is a no-op");
        assert_eq!((same.badge.as_str(), same.badge_changed_at), ("T4T", None));
        let first = set_ticker(&pool, &slug, " gay ", None).await.expect("first change");
        assert_eq!(first.badge, "GAY");
        assert!(first.badge_changed_at.is_some());
        assert_eq!(badge_of(&pool, &name).await.unwrap().unwrap().badge, "GAY");
        let again = set_ticker(&pool, &slug, "gay", None).await.expect("same badge is still a no-op");
        assert_eq!(again.badge_changed_at, first.badge_changed_at);
        let err = set_ticker(&pool, &slug, "q", None).await.err().expect("second change too soon");
        assert_eq!(err.status(), StatusCode::CONFLICT);
        assert_eq!(err.message(), "badge in 180d");
        sqlx::query("UPDATE groups SET badge_changed_at = now() - interval '179 days' WHERE name = $1").bind(&slug).execute(&pool).await.unwrap();
        assert_eq!(set_ticker(&pool, &slug, "q", None).await.err().expect("a day short").message(), "badge in 1d");
        let renamed = rename_group(&pool, &slug, &format!("{prefix}gay"), None).await.expect("a badge change does not lock the name");
        assert!(renamed.renamed_at.is_some());
        sqlx::query("UPDATE groups SET badge_changed_at = now() - interval '180 days' WHERE name = $1").bind(&slug).execute(&pool).await.unwrap();
        assert_eq!(set_ticker(&pool, &slug, "q", None).await.expect("after 180 days").badge, "Q");
        rename_group(&pool, &other, &format!("{prefix}c"), None).await.expect("rename the other group");
        assert_eq!(set_ticker(&pool, &other, "c", None).await.expect("a rename does not lock the badge").badge, "C");
        assert_eq!(rename_group(&pool, &other, &format!("{prefix}d"), None).await.err().expect("the name is still locked").message(), "rename in 180d");
        clean_up(&pool, &prefix, who).await;
    }

    #[tokio::test]
    #[ignore]
    async fn a_new_group_never_takes_an_old_slug() {
        let pool = crate::auth::tests::test_db().await;
        let run = std::process::id();
        let prefix = format!("cl{run}-");
        let name = format!("cl{run}");
        let who = crate::auth::tests::row(&pool, &name, Some("hash")).await;
        let (slug, _) = make_group(&pool, who, &name, &format!("{prefix}a"), "T", "#ffffff", "", true, 2).await.expect("made");
        let taken: Vec<String> = (0..10_000).map(|t| tagged(&format!("{prefix}b"), t)).collect();
        sqlx::query("INSERT INTO group_slugs (slug, group_name) SELECT s, $2 FROM unnest($1::text[]) AS s").bind(&taken).bind(&slug).execute(&pool).await.unwrap();
        let err = make_group(&pool, who, &name, &format!("{prefix}b"), "T", "#ffffff", "", true, 2).await.expect_err("every slug for it is kept");
        assert_eq!(err.message(), "name taken");
        clean_up(&pool, &prefix, who).await;
    }

    async fn bare_groups(pool: &PgPool, prefix: &str, count: usize) -> Vec<String> {
        let names: Vec<String> = (0..count).map(|i| format!("{prefix}{i}")).collect();
        sqlx::query("INSERT INTO groups (name, badge, color) SELECT n, 'T', '#ffffff' FROM unnest($1::text[]) AS n").bind(&names).execute(pool).await.unwrap();
        names
    }

    async fn memberships_of(pool: &PgPool, user: Uuid) -> i64 {
        sqlx::query_scalar("SELECT count(*) FROM memberships WHERE user_id = $1").bind(user).fetch_one(pool).await.unwrap()
    }

    async fn clean_up(pool: &PgPool, prefix: &str, user: Uuid) {
        sqlx::query("DELETE FROM groups WHERE name LIKE $1").bind(format!("{prefix}%")).execute(pool).await.unwrap();
        sqlx::query("DELETE FROM users WHERE id = $1").bind(user).execute(pool).await.unwrap();
    }

    fn is_group_limit(err: ApiError) {
        use axum::response::IntoResponse;
        assert_eq!(err.message(), "you can be in up to 100 groups");
        assert_eq!(err.3, Some("group_limit"));
        assert_eq!(err.into_response().status(), StatusCode::CONFLICT);
    }

    #[tokio::test]
    #[ignore]
    async fn the_hundredth_group_fits_and_the_next_is_refused() {
        let pool = crate::auth::tests::test_db().await;
        let run = std::process::id();
        let prefix = format!("cap{run}-");
        let name = format!("cap{run}");
        let who = crate::auth::tests::row(&pool, &name, Some("hash")).await;
        let groups = bare_groups(&pool, &prefix, 101).await;
        for group in &groups[..99] {
            assert!(add_member(&pool, who, group).await.unwrap().joined);
        }
        assert!(add_member(&pool, who, &groups[99]).await.expect("the 100th").joined);
        assert_eq!(memberships_of(&pool, who).await, 100);
        assert!(!add_member(&pool, who, &groups[0]).await.expect("already in it").joined);
        is_group_limit(add_member(&pool, who, &groups[100]).await.expect_err("the 101st"));
        is_group_limit(make_group(&pool, who, &name, &format!("{prefix}made"), "T", "#ffffff", "", true, 2).await.expect_err("making one is joining one"));
        assert_eq!(memberships_of(&pool, who).await, 100);
        assert!(crate::shield_groups::remove(&pool, who, &groups[0]).await.unwrap().0);
        let (slug, _) = make_group(&pool, who, &name, &format!("{prefix}made"), "T", "#ffffff", "", true, 2).await.expect("room again after leaving");
        assert!(slug.starts_with(&prefix));
        assert_eq!(memberships_of(&pool, who).await, 100);
        clean_up(&pool, &prefix, who).await;
    }

    #[tokio::test]
    #[ignore]
    async fn the_owner_cap_still_holds_under_the_member_cap() {
        let pool = crate::auth::tests::test_db().await;
        let run = std::process::id();
        let prefix = format!("own{run}-");
        let name = format!("own{run}");
        let who = crate::auth::tests::row(&pool, &name, Some("hash")).await;
        make_group(&pool, who, &name, &format!("{prefix}a"), "T", "#ffffff", "", true, 2).await.expect("first");
        make_group(&pool, who, &name, &format!("{prefix}b"), "T", "#ffffff", "", true, 2).await.expect("second");
        let err = make_group(&pool, who, &name, &format!("{prefix}c"), "T", "#ffffff", "", true, 2).await.expect_err("third");
        assert_eq!(err.status(), StatusCode::FORBIDDEN);
        assert_eq!(memberships_of(&pool, who).await, 2);
        clean_up(&pool, &prefix, who).await;
    }

    #[tokio::test]
    #[ignore]
    async fn a_per_user_cap_overrides_the_default_and_null_goes_back() {
        let pool = crate::auth::tests::test_db().await;
        let run = std::process::id();
        let prefix = format!("ovr{run}-");
        let name = format!("ovr{run}");
        let who = crate::auth::tests::row(&pool, &name, Some("hash")).await;
        assert_eq!(owner_cap(&pool, who, 2).await.unwrap(), 2);
        sqlx::query("UPDATE users SET groups_cap = 3 WHERE id = $1").bind(who).execute(&pool).await.unwrap();
        assert_eq!(owner_cap(&pool, who, 2).await.unwrap(), 3);
        make_group(&pool, who, &name, &format!("{prefix}a"), "T", "#ffffff", "", true, 2).await.expect("first");
        make_group(&pool, who, &name, &format!("{prefix}b"), "T", "#ffffff", "", true, 2).await.expect("second");
        make_group(&pool, who, &name, &format!("{prefix}c"), "T", "#ffffff", "", true, 2).await.expect("third fits the override");
        let err = make_group(&pool, who, &name, &format!("{prefix}d"), "T", "#ffffff", "", true, 2).await.expect_err("fourth");
        assert_eq!(err.status(), StatusCode::FORBIDDEN);
        assert!(err.message().contains("3 groups already"));
        sqlx::query("UPDATE users SET groups_cap = NULL WHERE id = $1").bind(who).execute(&pool).await.unwrap();
        assert_eq!(owner_cap(&pool, who, 2).await.unwrap(), 2);
        let err = make_group(&pool, who, &name, &format!("{prefix}e"), "T", "#ffffff", "", true, 2).await.expect_err("back to the default");
        assert_eq!(err.status(), StatusCode::FORBIDDEN);
        assert!(sqlx::query("UPDATE users SET groups_cap = 0 WHERE id = $1").bind(who).execute(&pool).await.is_err());
        assert!(sqlx::query("UPDATE users SET groups_cap = 101 WHERE id = $1").bind(who).execute(&pool).await.is_err());
        assert_eq!(memberships_of(&pool, who).await, 3);
        clean_up(&pool, &prefix, who).await;
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore]
    async fn concurrent_joins_cannot_pass_the_cap() {
        let pool = crate::auth::tests::test_db().await;
        let url = std::env::var("TEST_DATABASE_URL").unwrap();
        let wide = sqlx::postgres::PgPoolOptions::new().max_connections(16).connect(&url).await.unwrap();
        let run = std::process::id();
        let prefix = format!("race{run}-");
        let name = format!("race{run}");
        let who = crate::auth::tests::row(&pool, &name, Some("hash")).await;
        let groups = bare_groups(&pool, &prefix, 120).await;
        for group in &groups[..95] {
            add_member(&pool, who, group).await.unwrap();
        }
        let mut set = tokio::task::JoinSet::new();
        for group in groups[95..].iter().cloned() {
            let db = wide.clone();
            set.spawn(async move { add_member(&db, who, &group).await });
        }
        let (mut joined, mut refused) = (0, 0);
        while let Some(done) = set.join_next().await {
            match done.unwrap() {
                Ok(Added { joined: true, .. }) => joined += 1,
                Ok(_) => panic!("not in these yet"),
                Err(err) => {
                    is_group_limit(err);
                    refused += 1;
                }
            }
        }
        assert_eq!((joined, refused), (5, 20));
        assert_eq!(memberships_of(&pool, who).await, 100);
        clean_up(&pool, &prefix, who).await;
    }

    #[tokio::test]
    #[ignore]
    async fn only_members_favorite_and_leaving_drops_it() {
        let pool = crate::auth::tests::test_db().await;
        let run = std::process::id();
        let prefix = format!("fav{run}-");
        let name = format!("fav{run}");
        let who = crate::auth::tests::row(&pool, &name, Some("hash")).await;
        let groups = bare_groups(&pool, &prefix, 2).await;
        let favorites = |group: String| {
            let pool = pool.clone();
            async move {
                sqlx::query_scalar::<_, i64>("SELECT count(*) FROM user_group_favorites WHERE user_id = $1 AND group_name = $2")
                    .bind(who)
                    .bind(group)
                    .fetch_one(&pool)
                    .await
                    .unwrap()
            }
        };
        let err = set_favorite(&pool, who, &groups[0], true).await.expect_err("not a member");
        assert_eq!(err.status(), StatusCode::FORBIDDEN);
        assert_eq!(set_favorite(&pool, who, &format!("{prefix}none"), true).await.expect_err("no group").status(), StatusCode::NOT_FOUND);
        assert_eq!(favorites(groups[0].clone()).await, 0);
        add_member(&pool, who, &groups[0]).await.unwrap();
        add_member(&pool, who, &groups[1]).await.unwrap();
        set_favorite(&pool, who, &groups[0], true).await.expect("a member");
        set_favorite(&pool, who, &groups[0], true).await.expect("twice is once");
        assert_eq!(favorites(groups[0].clone()).await, 1);
        set_favorite(&pool, who, &groups[1], true).await.unwrap();
        set_favorite(&pool, who, &groups[1], false).await.expect("unfavorite");
        assert_eq!(favorites(groups[1].clone()).await, 0);
        assert!(crate::shield_groups::remove(&pool, who, &groups[0]).await.unwrap().0);
        assert_eq!(favorites(groups[0].clone()).await, 0, "leaving drops the favorite");
        assert_eq!(set_favorite(&pool, who, &groups[0], true).await.expect_err("left").status(), StatusCode::FORBIDDEN);
        add_member(&pool, who, &groups[0]).await.unwrap();
        assert_eq!(favorites(groups[0].clone()).await, 0, "rejoining starts unstarred");
        clean_up(&pool, &prefix, who).await;
    }

    #[tokio::test]
    #[ignore]
    async fn the_primary_moves_to_a_group_joined_earlier() {
        let pool = crate::auth::tests::test_db().await;
        let run = std::process::id();
        let prefix = format!("prim{run}-");
        let name = format!("prim{run}");
        let who = crate::auth::tests::row(&pool, &name, Some("hash")).await;
        let groups = bare_groups(&pool, &prefix, 4).await;
        for group in &groups {
            add_member(&pool, who, group).await.unwrap();
        }
        let primary = || {
            let pool = pool.clone();
            async move {
                sqlx::query_scalar::<_, String>("SELECT group_name FROM memberships WHERE user_id = $1 AND is_primary")
                    .bind(who)
                    .fetch_all(&pool)
                    .await
                    .unwrap()
            }
        };
        for pick in [2, 0, 3, 1, 1, 0] {
            assert!(pick_primary(&pool, who, &groups[pick]).await.expect("no unique clash"), "a member picks it");
            assert_eq!(primary().await, vec![groups[pick].clone()]);
        }
        assert!(!pick_primary(&pool, who, &format!("{prefix}none")).await.unwrap(), "not a member");
        assert_eq!(primary().await, vec![groups[0].clone()], "a refused pick keeps the old one");
        clean_up(&pool, &prefix, who).await;
    }

    #[test]
    fn a_badge_serialises_plainly() {
        let b = Badge { name: "cats".into(), badge: "CAT".into(), color: "#5865f2".into(), icon: None, about: None, members: None, banner: None, title: None, text_color: None };
        let text = serde_json::to_string(&vec![b.clone()]).unwrap();
        assert_eq!(text, r##"[{"name":"cats","badge":"CAT","color":"#5865f2"}]"##);
        assert_eq!(serde_json::from_str::<Vec<Badge>>(&text).unwrap(), vec![b]);
        let vip = Badge { name: "vip".into(), badge: "VIP".into(), color: "#ff00aa".into(), icon: Some(1_700_000_000), about: None, members: None, banner: None, title: None, text_color: None };
        let text = serde_json::to_string(&vip).unwrap();
        assert_eq!(text, r##"{"name":"vip","badge":"VIP","color":"#ff00aa","icon":1700000000}"##);
        assert_eq!(serde_json::from_str::<Badge>(&text).unwrap(), vip);
        let card = Badge { about: Some("the vips".into()), members: Some(12), banner: Some(1_700_000_001), ..vip };
        let text = serde_json::to_string(&card).unwrap();
        assert_eq!(text, r##"{"name":"vip","badge":"VIP","color":"#ff00aa","icon":1700000000,"about":"the vips","members":12,"banner":1700000001}"##);
        assert_eq!(serde_json::from_str::<Badge>(&text).unwrap(), card);
        let row: BadgeRow = ("x".into(), "X".into(), "#000000".into(), None, String::new(), 3, None, Some(String::new()), None);
        assert_eq!(Badge::from(row).about, None);
        assert_eq!(Badge::from(("t4t-7236".into(), "T4T".into(), "#000000".into(), None, String::new(), 1, None, None, None)).title, None);
        let titled = Badge { title: Some("t4t".into()), ..card };
        let text = serde_json::to_string(&titled).unwrap();
        assert!(text.ends_with(r##""banner":1700000001,"title":"t4t"}"##));
        assert_eq!(serde_json::from_str::<Badge>(&text).unwrap(), titled);
        let inked = Badge { text_color: Some("#000000".into()), ..titled };
        let text = serde_json::to_string(&inked).unwrap();
        assert!(text.ends_with(r##""title":"t4t","text_color":"#000000"}"##));
        assert_eq!(serde_json::from_str::<Badge>(&text).unwrap(), inked);
        let row: BadgeRow = ("x".into(), "X".into(), "#000000".into(), None, String::new(), 3, None, None, Some("#ffeb3b".into()));
        assert_eq!(Badge::from(row).text_color.as_deref(), Some("#ffeb3b"));
    }

    async fn wide_pool() -> PgPool {
        sqlx::postgres::PgPoolOptions::new().max_connections(12).connect(&std::env::var("TEST_DATABASE_URL").unwrap()).await.unwrap()
    }

    async fn standing_of(pool: &PgPool, group: &str) -> (bool, i64, i64) {
        sqlx::query_as(
            "SELECT EXISTS (SELECT 1 FROM groups WHERE name = $1),
                    (SELECT count(*) FROM memberships WHERE group_name = $1),
                    (SELECT count(*) FROM memberships WHERE group_name = $1 AND owner)",
        )
        .bind(group)
        .fetch_one(pool)
        .await
        .unwrap()
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore]
    async fn the_only_owner_leaving_while_others_join_never_leaves_an_ownerless_group() {
        let pool = crate::auth::tests::test_db().await;
        let s = crate::test_state(wide_pool().await, crate::shield::Config::from_vars(|_| None)).await;
        let run = std::process::id();
        let prefix = format!("lvj{run}-");
        let mut people = Vec::new();
        for i in 0..3 {
            let name = format!("lvj{run}-p{i}");
            people.push(crate::auth::Account { id: crate::auth::tests::row(&pool, &name, Some("hash")).await, name });
        }
        let (mut deleted, mut kept, mut ownerless) = (0, 0, 0);
        let mut odd: Vec<String> = Vec::new();
        for round in 0..60u64 {
            let (group, _) = make_group(&pool, people[0].id, &people[0].name, &format!("{prefix}{round}"), "T", "#ffffff", "", true, 5).await.expect("made");
            let mut set = tokio::task::JoinSet::new();
            for (i, who) in people.iter().cloned().enumerate() {
                let (s, group) = (s.clone(), group.clone());
                set.spawn(async move {
                    if i > 0 {
                        tokio::time::sleep(std::time::Duration::from_micros(round * 100)).await;
                    }
                    let done = if i == 0 { leave(State(s), Path(group), Me(Some(who))).await.map(|_| ()) } else { join(State(s), Path(group), Me(Some(who)), Default::default()).await.map(|_| ()) };
                    (i, done)
                });
            }
            while let Some(done) = set.join_next().await {
                let (i, done) = done.unwrap();
                if let Err(e) = done {
                    let words = if i == 0 { (StatusCode::FORBIDDEN, "name another owner first") } else { (StatusCode::NOT_FOUND, "no such group") };
                    if (e.status(), e.message()) != words {
                        odd.push(format!("round {round}, person {i}: {} {}", e.status(), e.message()));
                    }
                }
            }
            match standing_of(&pool, &group).await {
                (false, 0, 0) => deleted += 1,
                (true, _, 1) => kept += 1,
                (true, _, 0) => ownerless += 1,
                other => panic!("round {round}: {other:?}"),
            }
            sqlx::query("DELETE FROM groups WHERE name = $1").bind(&group).execute(&pool).await.unwrap();
        }
        for who in &people {
            clean_up(&pool, &prefix, who.id).await;
        }
        assert_eq!(ownerless, 0, "{deleted} deleted, {kept} kept their owner, {ownerless} left with members and no owner");
        assert!(odd.is_empty(), "{odd:?}");
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore]
    async fn a_group_is_not_deleted_under_someone_whose_join_is_not_done_yet() {
        let pool = crate::auth::tests::test_db().await;
        let s = crate::test_state(wide_pool().await, crate::shield::Config::from_vars(|_| None)).await;
        let run = std::process::id();
        let prefix = format!("ndl{run}-");
        let (mine, theirs) = (format!("ndl{run}-a"), format!("ndl{run}-b"));
        let owner = crate::auth::tests::row(&pool, &mine, Some("hash")).await;
        let late = crate::auth::tests::row(&pool, &theirs, Some("hash")).await;
        let (group, _) = make_group(&pool, owner, &mine, &format!("{prefix}g"), "T", "#ffffff", "", true, 5).await.expect("made");
        sqlx::query("DELETE FROM memberships WHERE group_name = $1").bind(&group).execute(&pool).await.unwrap();
        let mut joining = pool.begin().await.unwrap();
        sqlx::query("INSERT INTO memberships (name, group_name, user_id) VALUES ($1, $2, $3)").bind(&theirs).bind(&group).bind(late).execute(&mut *joining).await.unwrap();
        let sweeping = {
            let (s, group) = (s.clone(), group.clone());
            tokio::spawn(async move { delete_if_empty(&s, &group).await })
        };
        tokio::time::sleep(std::time::Duration::from_millis(300)).await;
        joining.commit().await.unwrap();
        sweeping.await.unwrap().unwrap();
        let after = standing_of(&pool, &group).await;
        clean_up(&pool, &prefix, owner).await;
        clean_up(&pool, &prefix, late).await;
        assert_eq!(after, (true, 1, 0), "the group and the one who joined are still there");
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore]
    async fn leaving_a_group_with_others_in_it_does_not_deadlock_with_an_approval() {
        let pool = crate::auth::tests::test_db().await;
        let wide = wide_pool().await;
        let run = std::process::id();
        let prefix = format!("lap{run}-");
        let (mine, theirs) = (format!("lap{run}-a"), format!("lap{run}-b"));
        let owner = crate::auth::tests::row(&pool, &mine, Some("hash")).await;
        let guest = crate::auth::tests::row(&pool, &theirs, Some("hash")).await;
        let (group, _) = make_group(&pool, owner, &mine, &format!("{prefix}g"), "T", "#ffffff", "", true, 5).await.expect("made");
        assert!(add_member(&pool, guest, &group).await.unwrap().joined);
        let mut approving = pool.begin().await.unwrap();
        sqlx::query("SELECT 1 FROM memberships WHERE user_id = $1 AND group_name = $2 FOR KEY SHARE").bind(guest).bind(&group).execute(&mut *approving).await.unwrap();
        let leaving = {
            let (wide, group) = (wide.clone(), group.clone());
            tokio::spawn(async move { leave_group(&wide, guest, &group).await })
        };
        tokio::time::sleep(std::time::Duration::from_millis(300)).await;
        let exempted = crate::ip_bans::exempt(&mut approving, &group, guest, owner).await;
        assert!(exempted.is_ok(), "{exempted:?}");
        approving.commit().await.unwrap();
        assert!(leaving.await.unwrap().expect("left").gone);
        let after = standing_of(&pool, &group).await;
        clean_up(&pool, &prefix, owner).await;
        clean_up(&pool, &prefix, guest).await;
        assert_eq!(after, (true, 1, 1));
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore]
    async fn the_last_member_leaving_does_not_deadlock_with_its_maker_renaming_and_rejoining() {
        let pool = crate::auth::tests::test_db().await;
        let wide = wide_pool().await;
        let run = std::process::id();
        let prefix = format!("lrn{run}-");
        let (maker_name, last_name) = (format!("lrn{run}-m"), format!("lrn{run}-l"));
        let maker = crate::auth::tests::row(&pool, &maker_name, Some("hash")).await;
        let last = crate::auth::tests::row(&pool, &last_name, Some("hash")).await;
        let (group, _) = make_group(&pool, maker, &maker_name, &format!("{prefix}g"), "T", "#ffffff", "", true, 5).await.expect("made");
        sqlx::query("DELETE FROM memberships WHERE group_name = $1").bind(&group).execute(&pool).await.unwrap();
        assert!(add_member(&pool, last, &group).await.unwrap().joined);
        let mut renaming = pool.begin().await.unwrap();
        sqlx::query("SELECT 1 FROM users WHERE id = $1 FOR UPDATE").bind(maker).execute(&mut *renaming).await.unwrap();
        let joining = {
            let (wide, group) = (wide.clone(), group.clone());
            tokio::spawn(async move { add_member(&wide, maker, &group).await })
        };
        tokio::time::sleep(std::time::Duration::from_millis(300)).await;
        let leaving = {
            let (wide, group) = (wide.clone(), group.clone());
            tokio::spawn(async move { leave_group(&wide, last, &group).await })
        };
        tokio::time::sleep(std::time::Duration::from_millis(300)).await;
        let renamed = sqlx::query("UPDATE users SET name = $2 WHERE id = $1").bind(maker).bind(format!("{maker_name}2")).execute(&mut *renaming).await;
        assert!(renamed.is_ok(), "{renamed:?}");
        renaming.rollback().await.unwrap();
        assert!(joining.await.unwrap().expect("joined").joined);
        assert!(leaving.await.unwrap().expect("left").gone);
        let after = standing_of(&pool, &group).await;
        clean_up(&pool, &prefix, maker).await;
        clean_up(&pool, &prefix, last).await;
        assert_eq!((after.0, after.1), (true, 1));
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore]
    async fn send_again_making_a_group_with_its_key_makes_one() {
        let url = std::env::var("TEST_DATABASE_URL").unwrap();
        let mut s = crate::test_state(crate::auth::tests::test_db().await, crate::shield::Config::from_vars(|_| None)).await;
        s.db = sqlx::postgres::PgPoolOptions::new().max_connections(8).connect(&url).await.unwrap();
        let pool = s.db.clone();
        let mut people = Vec::new();
        for side in ["a", "b"] {
            let name = format!("mg{side}{}{}", std::process::id(), rand::random::<u16>());
            let id = crate::auth::tests::row(&pool, &name, Some("h")).await;
            let login = crate::auth::open_login(&pool, &crate::auth::Account { id, name }).await.unwrap();
            people.push((id, format!("login={login}")));
        }
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move { axum::serve(listener, routes().with_state(s)).await.unwrap() });
        let make = |who: usize, key: Option<String>| {
            let ask = reqwest::Client::new().post(format!("http://{addr}/api/groups")).header("cookie", people[who].1.clone());
            let ask = key.into_iter().fold(ask, |ask, key| ask.header("idempotency-key", key));
            async move {
                let made: Value = ask.json(&json!({ "name": "sendkey", "badge": "SK", "color": "#5865f2", "text_color": "#ffffff", "about": "hi", "public": false })).send().await.unwrap().json().await.unwrap();
                made
            }
        };
        let owned = |who: usize| sqlx::query_scalar::<_, i64>("SELECT count(*) FROM memberships WHERE user_id = $1 AND owner").bind(people[who].0).fetch_one(&pool);
        let key = Uuid::from_u128(rand::random()).to_string();
        let (a, b) = tokio::join!(make(0, Some(key.clone())), make(0, Some(key.clone())));
        let again = make(0, Some(key.clone())).await;
        let once = owned(0).await.unwrap();
        let one_step: bool = sqlx::query_scalar("SELECT g.xmin = m.xmin FROM groups g JOIN memberships m ON m.group_name = g.name AND m.owner WHERE g.name = $1")
            .bind(a["name"].as_str())
            .fetch_one(&pool)
            .await
            .unwrap();
        let theirs = make(1, Some(key.clone())).await;
        make(1, None).await;
        let old_page = owned(1).await.unwrap();
        sqlx::query("DELETE FROM groups WHERE name = $1").bind(a["name"].as_str()).execute(&pool).await.unwrap();
        let after_delete = make(0, Some(key)).await;
        let ids = vec![people[0].0, people[1].0];
        sqlx::query("DELETE FROM groups WHERE created_by_id = ANY($1)").bind(&ids).execute(&pool).await.unwrap();
        sqlx::query("DELETE FROM users WHERE id = ANY($1)").bind(&ids).execute(&pool).await.unwrap();

        assert_eq!(once, 1, "groups after making it again: {a} {b} {again}");
        assert!(a["name"].is_string() && a["name"] == b["name"] && a["name"] == again["name"]);
        for part in ["title", "tag", "badge", "color", "text_color", "about", "made_by", "public", "mine", "members"] {
            assert_eq!([&a[part], &b[part]], [&again[part]; 2], "{part}");
        }
        assert_eq!(again["text_color"], "#ffffff");
        assert!(one_step, "a group is there only with its text colour");
        assert_ne!(theirs["name"], a["name"], "one key is one person's");
        assert_eq!(old_page, 2, "a page with no key makes each group");
        assert!(after_delete["name"].is_string() && after_delete["name"] != a["name"], "a deleted group can be made again: {after_delete}");
    }

    #[tokio::test]
    #[ignore]
    async fn a_new_groups_first_channels_start_empty() {
        let pool = crate::auth::tests::test_db().await;
        let title = format!("nge{}", std::process::id());
        let maker = crate::auth::tests::row(&pool, &title, Some("h")).await;
        for channel in [GENERAL, VOICE_CHANNEL] {
            let rooms: Vec<String> = (0..10_000).map(|tag| format!("{}/{channel}", tagged(&title, tag))).collect();
            sqlx::query("INSERT INTO chat_lines (channel, id, at, seq, speaker, text, verified) SELECT r, '1-0', now(), 0, 'someone', 'words', false FROM unnest($1::text[]) r").bind(&rooms).execute(&pool).await.unwrap();
        }
        let (slug, _) = make_group(&pool, maker, &title, &title, "T", "#ffffff", "", true, 5).await.expect("made");
        let count = |sql: &'static str| sqlx::query_scalar::<_, i64>(sql).bind(&slug).fetch_one(&pool);
        let open = count(concat!("SELECT count(*) FROM channels c JOIN chat_lines l ON l.channel = ", crate::set_aside::key_sql!("c"), " WHERE c.server = $1")).await.unwrap();
        let kept = count("SELECT count(*) FROM chat_lines WHERE starts_with(channel, $1 || '/')").await.unwrap();
        sqlx::query("DELETE FROM groups WHERE name = $1").bind(&slug).execute(&pool).await.unwrap();
        sqlx::query("DELETE FROM users WHERE id = $1").bind(maker).execute(&pool).await.unwrap();
        sqlx::query("DELETE FROM chat_lines WHERE starts_with(channel, $1)").bind(&title).execute(&pool).await.unwrap();
        assert_eq!((open, kept), (0, 2));
    }

    #[tokio::test]
    #[ignore]
    async fn a_channel_change_is_told_to_those_who_see_the_channel() {
        use crate::auth::tests::{row, test_db};
        let mut s = crate::test_state(test_db().await, crate::shield::Config::from_vars(|_| None)).await;
        let db = s.db.clone();
        let mut redis = s.redis.clone();
        let run = std::process::id();
        let group = format!("cct{run}");
        sqlx::query("INSERT INTO groups (name, badge, color) VALUES ($1, 'CCT', '#5865f2')").bind(&group).execute(&db).await.unwrap();
        for (at, channel) in ["general", "staff", "open", "crew", "last"].into_iter().enumerate() {
            sqlx::query("INSERT INTO channels (server, name, home, position) VALUES ($1, $2, $2 = 'general', $3)").bind(&group).bind(channel).bind(at as i32).execute(&db).await.unwrap();
        }
        let mut roles = HashMap::new();
        for (name, perms) in [("staff", 0), ("crew", 0), ("keepers", crate::group_mod::CHANNELS)] {
            let id: Uuid = sqlx::query_scalar("INSERT INTO roles (group_name, name, color, perms) VALUES ($1, $2, '#ffffff', $3) RETURNING id").bind(&group).bind(name).bind(perms).fetch_one(&db).await.unwrap();
            roles.insert(name, id);
        }
        for name in ["staff", "crew"] {
            sqlx::query("INSERT INTO channel_roles (server, channel, role_id) VALUES ($1, $2, $3)").bind(&group).bind(name).bind(roles[name]).execute(&db).await.unwrap();
        }
        let mut people: Vec<(&str, Option<Uuid>, String)> = vec![("nobody", None, String::new())];
        for (who, held) in [("owner", vec![]), ("staffer", vec!["staff"]), ("crewer", vec!["crew"]), ("twice", vec!["staff", "crew"]), ("keeper", vec!["keepers"]), ("member", vec![]), ("admin", vec![])] {
            let name = format!("cct{run}-{who}");
            let id = row(&db, &name, Some("h")).await;
            let token = format!("{:064x}", (u64::from(run) << 8) + 128 + people.len() as u64);
            sqlx::query("INSERT INTO logins (token_hash, user_id, name, expires_at) VALUES (sha256(convert_to($1, 'UTF8')), $2, $3, now() + interval '1 day')").bind(&token).bind(id).bind(&name).execute(&db).await.unwrap();
            if who == "admin" {
                s.admins = vec![crate::auth::Account { id, name }];
            } else {
                sqlx::query("INSERT INTO memberships (name, group_name, user_id, owner) VALUES ($1, $2, $3, $4)").bind(&name).bind(&group).bind(id).bind(who == "owner").execute(&db).await.unwrap();
            }
            for role in held {
                sqlx::query("INSERT INTO role_members (role_id, user_id) VALUES ($1, $2)").bind(roles[role]).bind(id).execute(&db).await.unwrap();
            }
            people.push((who, Some(id), format!("login={token}")));
        }
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}/api/groups/{group}", listener.local_addr().unwrap());
        let server = tokio::spawn(async move { axum::serve(listener, crate::router(s)).await.unwrap() });
        let http = reqwest::Client::new();
        let owner = people[1].2.clone();
        let last: redis::streams::StreamRangeReply = redis::AsyncCommands::xrevrange_count(&mut redis, crate::presence::EVENTS_KEY, "+", "-", 1).await.unwrap();
        let since = last.ids.first().map_or_else(|| "0-0".to_owned(), |e| e.id.clone());

        let put = |path: &str, body: Value| http.put(format!("{base}/{path}")).header("cookie", owner.clone()).json(&body).send();
        assert_eq!(put("channels", json!({ "order": ["last", "crew", "general", "staff", "open"] })).await.unwrap().status(), StatusCode::OK);
        let mut orders = HashMap::new();
        for (who, _, cookie) in &people {
            let room: Value = http.get(&base).header("cookie", cookie).send().await.unwrap().json().await.unwrap();
            orders.insert(*who, room["channels"].as_array().unwrap().iter().map(|c| c["name"].clone()).collect::<Vec<Value>>());
        }
        let uids: HashMap<String, Uuid> = sqlx::query_as("SELECT name, uid FROM channels WHERE server = $1").bind(&group).fetch_all(&db).await.unwrap().into_iter().collect();
        for (from, to) in [("staff", "quiet"), ("open", "wide")] {
            for id in ["1-0", "2-0"] {
                sqlx::query("INSERT INTO channel_pins (server, channel, message_id, line) VALUES ($1, $2, $3, '{}')").bind(&group).bind(from).bind(id).execute(&db).await.unwrap();
            }
            assert_eq!(put(&format!("channels/{from}/cooldown"), json!({ "seconds": 5 })).await.unwrap().status(), StatusCode::OK);
            assert_eq!(http.delete(format!("{base}/channels/{from}/pins/1-0")).header("cookie", owner.clone()).send().await.unwrap().status(), StatusCode::NO_CONTENT);
            assert_eq!(put(&format!("channels/{from}"), json!({ "name": to, "about": "words" })).await.unwrap().status(), StatusCode::OK);
            assert_eq!(http.delete(format!("{base}/channels/{to}")).header("cookie", owner.clone()).send().await.unwrap().status(), StatusCode::NO_CONTENT);
        }
        server.abort();

        let after: redis::streams::StreamRangeReply = redis::AsyncCommands::xrange(&mut redis, crate::presence::EVENTS_KEY, format!("({since}"), "+").await.unwrap();
        let mut heard: HashMap<&str, Vec<(String, Value)>> = HashMap::new();
        for e in after.ids.iter().filter(|e| e.get::<String>("name").as_deref() == Some(group.as_str())) {
            let ids = |field: &str| e.get::<String>(field).map(|ids| serde_json::from_str::<Vec<Uuid>>(&ids).unwrap());
            let (only, except) = (ids("only"), ids("except").unwrap_or_default());
            let fact = (e.get::<String>("what").unwrap(), serde_json::from_str::<Value>(&e.get::<String>("data").unwrap()).unwrap());
            for (who, id, _) in &people {
                if only.as_ref().is_none_or(|only| id.is_some_and(|id| only.contains(&id))) && !id.is_some_and(|id| except.contains(&id)) {
                    heard.entry(who).or_default().push(fact.clone());
                }
            }
        }
        sqlx::query("DELETE FROM groups WHERE name = $1").bind(&group).execute(&db).await.unwrap();
        sqlx::query("DELETE FROM users WHERE id = ANY($1)").bind(people.iter().filter_map(|p| p.1).collect::<Vec<_>>()).execute(&db).await.unwrap();

        let mut wrong = Vec::new();
        for (who, _, _) in &people {
            let of = |channels: [&str; 2]| heard[who].iter().filter(|(_, d)| d["channel"].as_str().is_some_and(|c| channels.contains(&c))).map(|(what, _)| what.as_str()).collect::<Vec<_>>();
            let every = ["channel_cooldown", "unpin", "channel_renamed", "channel_about", "unchannel"];
            let want: &[&str] = if matches!(*who, "nobody" | "member" | "crewer") { &[] } else { &every };
            if of(["staff", "quiet"]) != want {
                wrong.push(format!("{who} hears {:?} of the kept channel, not {want:?}", of(["staff", "quiet"])));
            }
            if of(["open", "wide"]) != every {
                wrong.push(format!("{who} hears {:?} of the open channel", of(["open", "wide"])));
            }
            let told: Vec<&Value> = heard[who].iter().filter(|(what, _)| what == "channel_order").map(|(_, d)| &d["order"]).collect();
            if told != [&json!(orders[who])] {
                wrong.push(format!("{who} hears the orders {told:?}, not one of {:?}", orders[who]));
            }
        }
        for (from, to) in [("staff", "quiet"), ("open", "wide")] {
            for (what, channel) in [("channel_renamed", from), ("unchannel", to)] {
                let told = heard["owner"].iter().find(|(kind, d)| kind == what && d["channel"] == channel).map(|(_, d)| &d["uid"]);
                if told != Some(&json!(uids[from])) {
                    wrong.push(format!("{what} of {channel} names {told:?}, not the channel's own uid"));
                }
            }
        }
        assert!(wrong.is_empty(), "{}", wrong.join("\n"));
    }

    #[tokio::test]
    #[ignore]
    async fn the_told_order_follows_the_channels_as_they_stand() {
        use crate::auth::tests::{row, test_db};
        let mut s = crate::test_state(test_db().await, crate::shield::Config::from_vars(|_| None)).await;
        let db = s.db.clone();
        let run = std::process::id();
        let admin = row(&db, &format!("tos{run}-admin"), Some("h")).await;
        let crewer = row(&db, &format!("tos{run}-crewer"), Some("h")).await;
        s.admins = vec![crate::auth::Account { id: admin, name: format!("tos{run}-admin") }];
        let read = ["staff", "general", "crew", "talk"].map(str::to_owned);
        let rename = "UPDATE channels SET name = 'quiet' WHERE server = $1 AND name = 'staff'";
        let delete = "DELETE FROM channels WHERE server = $1 AND name = 'staff'";
        type Case<'a> = (&'a str, &'a str, &'a [&'a str], &'a [&'a str], Option<&'a [&'a str]>);
        let cases: [Case; 5] = [
            ("renamed", rename, &["staff", "crew"], &["general", "talk"], Some(&["general", "crew", "talk"])),
            ("deleted", delete, &["staff", "crew"], &["general", "talk"], Some(&["general", "crew", "talk"])),
            ("lastgone", delete, &["staff"], &["general", "crew", "talk"], None),
            ("opened", "DELETE FROM channel_roles WHERE server = $1", &["staff", "crew"], &["staff", "general", "crew", "talk"], None),
            ("added", "INSERT INTO channels (server, name) VALUES ($1, 'new')", &[], &["staff", "general", "crew", "talk"], None),
        ];
        let mut wrong = Vec::new();
        for (case, change, kept, open, crew) in cases {
            let group = format!("tos{run}{case}");
            sqlx::query("INSERT INTO groups (name, badge, color) VALUES ($1, 'TOS', '#5865f2')").bind(&group).execute(&db).await.unwrap();
            sqlx::query("INSERT INTO channels (server, name) SELECT $1, unnest($2::text[])").bind(&group).bind(&read[..]).execute(&db).await.unwrap();
            sqlx::query("INSERT INTO memberships (name, group_name, user_id) SELECT name, $1, id FROM users WHERE id = $2").bind(&group).bind(crewer).execute(&db).await.unwrap();
            for channel in kept {
                let role: Uuid = sqlx::query_scalar("INSERT INTO roles (group_name, name, color) VALUES ($1, $2, '#ffffff') RETURNING id").bind(&group).bind(channel).fetch_one(&db).await.unwrap();
                sqlx::query("INSERT INTO channel_roles (server, channel, role_id) VALUES ($1, $2, $3)").bind(&group).bind(channel).bind(role).execute(&db).await.unwrap();
                if *channel == "crew" {
                    sqlx::query("INSERT INTO role_members (role_id, user_id) VALUES ($1, $2)").bind(role).bind(crewer).execute(&db).await.unwrap();
                }
            }
            sqlx::query(change).bind(&group).execute(&db).await.unwrap();
            tell_order(&s, &group, &read).await.unwrap();

            let all: redis::streams::StreamRangeReply = redis::AsyncCommands::xrange(&mut s.redis.clone(), crate::presence::EVENTS_KEY, "-", "+").await.unwrap();
            let told: Vec<_> = all.ids.iter().filter(|e| e.get::<String>("name").as_deref() == Some(group.as_str())).collect();
            let order = |e: &redis::streams::StreamId| serde_json::from_str::<Value>(&e.get::<String>("data").unwrap()).unwrap()["order"].clone();
            let ids = |e: &redis::streams::StreamId, field: &str| e.get::<String>(field).map(|ids| serde_json::from_str::<Vec<Uuid>>(&ids).unwrap());
            let to_all: Vec<Value> = told.iter().filter(|e| ids(e, "only").is_none()).map(|e| order(e)).collect();
            if to_all != [json!(open)] {
                wrong.push(format!("{case}: the open order is {to_all:?}, not {open:?}"));
            }
            let own: Vec<Value> = told.iter().filter(|e| ids(e, "only").is_some_and(|only| only.contains(&crewer))).map(|e| order(e)).collect();
            if own != crew.iter().map(|crew| json!(crew)).collect::<Vec<_>>() {
                wrong.push(format!("{case}: the crew hears {own:?}, not {crew:?}"));
            }
            let plain = told.len() == 1 && ids(told[0], "except").is_none();
            if plain != (open.len() == read.len()) {
                wrong.push(format!("{case}: {} entries, plain {plain}", told.len()));
            }
            sqlx::query("DELETE FROM groups WHERE name = $1").bind(&group).execute(&db).await.unwrap();
        }
        sqlx::query("DELETE FROM users WHERE id = ANY($1)").bind(vec![admin, crewer]).execute(&db).await.unwrap();
        assert!(wrong.is_empty(), "{}", wrong.join("\n"));
    }
}
