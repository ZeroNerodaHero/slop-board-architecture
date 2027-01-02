use axum::body::Bytes;
use axum::extract::rejection::{BytesRejection, FailedToBufferBody, JsonRejection};
use axum::extract::{DefaultBodyLimit, Path, Query, RawQuery, State};
use axum::http::{header, HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use chrono::{DateTime, Utc};
use image::imageops::FilterType;
use image::{ImageFormat, ImageReader, Limits};
use serde::Deserialize;
use serde_json::{json, Value};

use crate::arriving::Arriving;
use crate::auth::Me;
use crate::chat::clean_text;
use crate::groups;
use crate::mod_pages;
use crate::s3;
use crate::save_turns::{self, Turn, Way};
use crate::set_aside::To;
use crate::{ApiError, ApiResult, AppState};

pub(crate) const APPEARANCE: i32 = 1;
pub(crate) const ROLES: i32 = 2;
pub(crate) const CHANNELS: i32 = 4;
pub(crate) const KICK: i32 = 8;
pub(crate) const BAN: i32 = 16;
pub(crate) const VOICE: i32 = 32;
pub(crate) const EMOTES: i32 = 64;
pub(crate) const FILTER: i32 = 128;

const ALL: i32 = APPEARANCE | ROLES | CHANNELS | KICK | BAN | VOICE | EMOTES | FILTER;
const MAX_ROLES: i64 = 20;
const MAX_ICON: usize = 256 * 1024;
const MAX_BANNER: usize = 1024 * 1024;
const MAX_STORED_ANIMATED_ICON_BYTES: usize = 1024 * 1024;
const MAX_STORED_ANIMATED_BANNER_BYTES: usize = 2 * 1024 * 1024;
const ICON_SIDE: u32 = 256;
const ANIMATED_BANNER: (u32, u32) = (1280, 320);
const JPEG: [u8; 3] = [0xFF, 0xD8, 0xFF];
const BANNER_WIDTHS: [u32; 3] = [640, 1280, 1920];
const BANNER_SQUARES: [u32; 2] = [320, 640];
const BANNER_QUALITY: u8 = 80;
const BANNER_MAX_SOURCE_SIDE: u32 = 8192;

struct Held {
    owner: bool,
    perms: i32,
}

#[allow(clippy::too_many_arguments)]
fn bits_of(appearance: bool, roles: bool, channels: bool, kick: bool, ban: bool, voice: bool, emotes: bool, filter: bool) -> i32 {
    let mut bits = 0;
    if appearance {
        bits |= APPEARANCE;
    }
    if roles {
        bits |= ROLES;
    }
    if channels {
        bits |= CHANNELS;
    }
    if kick {
        bits |= KICK;
    }
    if ban {
        bits |= BAN;
    }
    if voice {
        bits |= VOICE;
    }
    if emotes {
        bits |= EMOTES;
    }
    if filter {
        bits |= FILTER;
    }
    bits
}

const POWERS: [(&str, i32); 8] = [
    ("appearance", APPEARANCE),
    ("roles", ROLES),
    ("channels", CHANNELS),
    ("kick", KICK),
    ("ban", BAN),
    ("voice", VOICE),
    ("emotes", EMOTES),
    ("filter", FILTER),
];

fn perms_json(bits: i32) -> Value {
    json!({
        "appearance": bits & APPEARANCE != 0,
        "roles": bits & ROLES != 0,
        "channels": bits & CHANNELS != 0,
        "kick": bits & KICK != 0,
        "ban": bits & BAN != 0,
        "voice": bits & VOICE != 0,
        "emotes": bits & EMOTES != 0,
        "filter": bits & FILTER != 0,
    })
}

struct Seat {
    mine: bool,
    favorite: bool,
    held: Held,
}

async fn seat_of<'e>(db: impl sqlx::PgExecutor<'e>, user: uuid::Uuid, group: &str) -> Result<Seat, sqlx::Error> {
    let row: Option<(bool, bool, i32)> = sqlx::query_as(
        "SELECT m.owner,
                EXISTS (SELECT 1 FROM user_group_favorites f WHERE f.user_id = m.user_id AND f.group_name = m.group_name),
                (SELECT COALESCE(bit_or(r.perms), 0)::int FROM role_members rm
                 JOIN roles r ON r.id = rm.role_id
                 WHERE rm.user_id = m.user_id AND r.group_name = m.group_name)
         FROM memberships m WHERE m.user_id = $1 AND m.group_name = $2",
    )
    .bind(user)
    .bind(group)
    .fetch_optional(db)
    .await?;
    Ok(row.map_or(NO_SEAT, |(owner, favorite, perms)| Seat { mine: true, favorite, held: Held { owner, perms } }))
}

const NO_SEAT: Seat = Seat { mine: false, favorite: false, held: Held { owner: false, perms: 0 } };

pub(crate) async fn allows(s: &AppState, user: uuid::Uuid, group: &str, bit: i32) -> Result<bool, sqlx::Error> {
    let held = held(&s.db, user, group).await?;
    let admin = s.admins.iter().any(|a| a.id == user);
    Ok(grants(held.owner, admin, held.perms, bit))
}

fn grants(owner: bool, admin: bool, perms: i32, bit: i32) -> bool {
    owner || admin || perms & bit != 0
}

async fn held<'e>(db: impl sqlx::PgExecutor<'e>, user: uuid::Uuid, group: &str) -> Result<Held, sqlx::Error> {
    let (owner, perms): (bool, i32) = sqlx::query_as(
        "SELECT EXISTS (SELECT 1 FROM memberships WHERE user_id = $1 AND group_name = $2 AND owner),
                (SELECT COALESCE(bit_or(r.perms), 0)::int FROM role_members rm
                 JOIN roles r ON r.id = rm.role_id
                 JOIN memberships hm ON hm.user_id = rm.user_id AND hm.group_name = r.group_name
                 WHERE rm.user_id = $1 AND r.group_name = $2)",
    )
    .bind(user)
    .bind(group)
    .fetch_one(db)
    .await?;
    Ok(Held { owner, perms })
}

async fn is_owner(db: &sqlx::PgPool, user: uuid::Uuid, group: &str) -> Result<bool, sqlx::Error> {
    sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM memberships WHERE user_id = $1 AND group_name = $2 AND owner)")
        .bind(user)
        .bind(group)
        .fetch_one(db)
        .await
}

async fn unseat_owner(db: &sqlx::PgPool, group: &str, user: uuid::Uuid) -> Result<bool, sqlx::Error> {
    let mut tx = db.begin().await?;
    sqlx::query("SELECT 1 FROM groups WHERE name = $1 FOR NO KEY UPDATE").bind(group).execute(&mut *tx).await?;
    let others: i64 = sqlx::query_scalar("SELECT count(*) FROM memberships WHERE group_name = $1 AND owner AND user_id <> $2")
        .bind(group)
        .bind(user)
        .fetch_one(&mut *tx)
        .await?;
    if others == 0 {
        return Ok(false);
    }
    sqlx::query("UPDATE memberships SET owner = false WHERE user_id = $1 AND group_name = $2").bind(user).bind(group).execute(&mut *tx).await?;
    tx.commit().await?;
    Ok(true)
}

struct Shaper {
    owner: bool,
    admin: bool,
    perms: i32,
}

impl Shaper {
    fn reaches(&self, bits: i32) -> bool {
        self.owner || self.admin || bits & !self.perms == 0
    }
}

async fn shaper(s: &AppState, who: uuid::Uuid, group: &str) -> Result<Shaper, ApiError> {
    shaper_in(&s.db, s, who, group).await
}

async fn shaper_in<'e>(db: impl sqlx::PgExecutor<'e>, s: &AppState, who: uuid::Uuid, group: &str) -> Result<Shaper, ApiError> {
    let held = held(db, who, group).await?;
    let admin = s.admins.iter().any(|a| a.id == who);
    if !(held.owner || admin || held.perms & ROLES != 0) {
        return Err(no_power());
    }
    Ok(Shaper { owner: held.owner, admin, perms: held.perms })
}

fn out_of_reach() -> ApiError {
    ApiError::new(StatusCode::FORBIDDEN, "that role carries a power you don't hold")
}

fn not_an_owner(me: &Shaper, target_is_owner: bool) -> Result<(), ApiError> {
    if target_is_owner && !me.owner {
        return Err(ApiError::new(StatusCode::FORBIDDEN, "a role can't touch an owner"));
    }
    Ok(())
}

async fn role_perms<'e>(db: impl sqlx::PgExecutor<'e>, group: &str, id: uuid::Uuid) -> Result<i32, ApiError> {
    let perms: Option<i32> = sqlx::query_scalar("SELECT perms FROM roles WHERE id = $1 AND group_name = $2").bind(id).bind(group).fetch_optional(db).await?;
    perms.ok_or_else(no_such_role)
}

fn name_taken() -> ApiError {
    ApiError::new(StatusCode::CONFLICT, "name taken")
}

fn no_such_role() -> ApiError {
    ApiError::new(StatusCode::NOT_FOUND, "no such role").code("role_gone")
}

async fn need_owner(s: &AppState, who: uuid::Uuid, group: &str) -> Result<(), ApiError> {
    if is_owner(&s.db, who, group).await? || s.admins.iter().any(|a| a.id == who) {
        Ok(())
    } else {
        Err(ApiError::new(StatusCode::FORBIDDEN, "only an owner changes the pictures"))
    }
}

pub(crate) fn login() -> ApiError {
    ApiError::new(StatusCode::UNAUTHORIZED, "not logged in")
}

fn missing() -> ApiError {
    ApiError::new(StatusCode::NOT_FOUND, "no such group")
}

fn no_power() -> ApiError {
    ApiError::new(StatusCode::FORBIDDEN, "you can't do that here")
}

pub(crate) async fn server(db: &sqlx::PgPool, raw: &str) -> Result<String, ApiError> {
    let name = groups::group_name(raw)?;
    groups::key_of(db, &name).await?.ok_or_else(missing)
}

async fn account(db: &sqlx::PgPool, name: &str) -> Result<uuid::Uuid, ApiError> {
    let id: Option<uuid::Uuid> = sqlx::query_scalar("SELECT id FROM users WHERE name = $1 AND password_hash IS NOT NULL")
        .bind(crate::askable(name))
        .fetch_optional(db)
        .await?;
    id.ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "no such account"))
}

async fn member_id(db: &sqlx::PgPool, group: &str, name: &str) -> Result<(uuid::Uuid, bool), ApiError> {
    let row: Option<(uuid::Uuid, bool)> = sqlx::query_as(
        "SELECT m.user_id, m.owner FROM memberships m JOIN users u ON u.id = m.user_id
         WHERE m.group_name = $1 AND u.name = $2",
    )
    .bind(group)
    .bind(crate::askable(name))
    .fetch_optional(db)
    .await?;
    row.ok_or_else(not_in_the_group)
}

fn not_in_the_group() -> ApiError {
    ApiError::new(StatusCode::NOT_FOUND, "they are not in the group")
}

fn an_owner_stays() -> ApiError {
    ApiError::new(StatusCode::FORBIDDEN, "an owner stays")
}

fn target_name(raw: &str) -> Result<String, ApiError> {
    let name = raw.trim().to_lowercase();
    if crate::valid_name(&name) {
        Ok(name)
    } else {
        Err(ApiError::bad_name())
    }
}

fn role_name(raw: &str) -> Result<String, ApiError> {
    let name: String = clean_text(raw).split_whitespace().collect::<Vec<_>>().join(" ");
    let n = name.chars().count();
    if !(1..=32).contains(&n) {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "role name: 1 to 32 characters"));
    }
    Ok(name)
}

async fn owner_role_of<'e>(db: impl sqlx::PgExecutor<'e>, group: &str) -> Result<String, sqlx::Error> {
    sqlx::query_scalar("SELECT owner_role FROM groups WHERE name = $1").bind(group).fetch_one(db).await
}

async fn not_the_owner_role(db: &sqlx::PgPool, group: &str, name: &str) -> Result<(), ApiError> {
    if owner_role_of(db, group).await?.eq_ignore_ascii_case(name) {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "that name is reserved"));
    }
    Ok(())
}

#[derive(Deserialize, Default)]
struct PermsIn {
    #[serde(default)]
    appearance: bool,
    #[serde(default)]
    roles: bool,
    #[serde(default)]
    channels: bool,
    #[serde(default)]
    kick: bool,
    #[serde(default)]
    ban: bool,
    #[serde(default)]
    voice: bool,
    #[serde(default)]
    emotes: bool,
    #[serde(default)]
    filter: bool,
}

impl PermsIn {
    fn bits(&self) -> i32 {
        bits_of(self.appearance, self.roles, self.channels, self.kick, self.ban, self.voice, self.emotes, self.filter) & ALL
    }
}

#[derive(Deserialize)]
struct RoleIn {
    name: String,
    color: String,
    #[serde(default)]
    perms: PermsIn,
    #[serde(default)]
    channels: Vec<String>,
    #[serde(default)]
    cooldown: i32,
    #[serde(default)]
    turn: Option<Turn>,
}

#[derive(Deserialize)]
struct RoleGone {
    #[serde(default)]
    turn: Option<Turn>,
}

#[derive(Deserialize, Default)]
struct PermsPart {
    appearance: Option<bool>,
    roles: Option<bool>,
    channels: Option<bool>,
    kick: Option<bool>,
    ban: Option<bool>,
    voice: Option<bool>,
    emotes: Option<bool>,
    filter: Option<bool>,
}

impl PermsPart {
    fn set_to(&self, on: bool) -> i32 {
        let is = |power: Option<bool>| power == Some(on);
        bits_of(is(self.appearance), is(self.roles), is(self.channels), is(self.kick), is(self.ban), is(self.voice), is(self.emotes), is(self.filter)) & ALL
    }
}

#[derive(Deserialize)]
struct RolePart {
    name: Option<String>,
    color: Option<String>,
    #[serde(default)]
    perms: PermsPart,
    cooldown: Option<i32>,
    #[serde(default)]
    turn: Option<Turn>,
}

struct RoleChange {
    name: Option<String>,
    color: Option<String>,
    given: i32,
    taken: i32,
    cooldown: Option<i32>,
    turn: Option<Turn>,
}

impl From<RoleIn> for RoleChange {
    fn from(all: RoleIn) -> Self {
        let given = all.perms.bits();
        Self { name: Some(all.name), color: Some(all.color), given, taken: !given, cooldown: Some(all.cooldown), turn: all.turn }
    }
}

impl From<RolePart> for RoleChange {
    fn from(part: RolePart) -> Self {
        Self { name: part.name, color: part.color, given: part.perms.set_to(true), taken: part.perms.set_to(false), cooldown: part.cooldown, turn: part.turn }
    }
}

const MAX_COOLDOWN_SECS: i32 = 3600;
const MIN_TIMEOUT_SECS: i64 = 10;
const MAX_TIMEOUT_SECS: i64 = 7 * 86400;

fn cooldown_of(raw: i32) -> Result<i32, ApiError> {
    if !(0..=MAX_COOLDOWN_SECS).contains(&raw) {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, format!("cooldown: 0 to {MAX_COOLDOWN_SECS} seconds")));
    }
    Ok(raw)
}

#[derive(Deserialize)]
struct ChannelRolesIn {
    roles: Vec<uuid::Uuid>,
    #[serde(default)]
    uid: Option<String>,
    add: Option<Vec<uuid::Uuid>>,
    remove: Option<Vec<uuid::Uuid>>,
    #[serde(default)]
    turn: Option<Turn>,
}

#[derive(Deserialize)]
struct TimeoutIn {
    name: String,
    seconds: i64,
    #[serde(default)]
    reason: String,
}

#[derive(Deserialize)]
struct NameIn {
    name: String,
}

#[derive(Deserialize)]
struct BanIn {
    name: String,
    #[serde(default)]
    reason: String,
    #[serde(default)]
    turn: Option<Turn>,
}

#[derive(Deserialize)]
struct AboutIn {
    #[serde(default)]
    about: String,
    #[serde(default)]
    turn: Option<Turn>,
}

#[derive(Deserialize)]
struct RenameIn {
    name: String,
    #[serde(default)]
    turn: Option<Turn>,
}

#[derive(Deserialize)]
struct BadgeIn {
    badge: String,
    #[serde(default)]
    turn: Option<Turn>,
}

#[derive(Deserialize)]
struct TabTitleIn {
    #[serde(default)]
    tab_title: String,
    #[serde(default)]
    turn: Option<Turn>,
}

#[derive(Deserialize)]
struct ColorIn {
    color: String,
    #[serde(default)]
    text_color: Option<String>,
    #[serde(default)]
    turn: Option<Turn>,
}

#[derive(Deserialize)]
struct OwnerRoleIn {
    name: String,
    #[serde(default)]
    turn: Option<Turn>,
}

#[derive(Deserialize)]
struct AccessIn {
    public: bool,
}

#[derive(Deserialize)]
struct AdultIn {
    adult: bool,
}

#[derive(Deserialize)]
struct OrderIn {
    order: String,
}

fn member_order(raw: &str) -> Result<&'static str, ApiError> {
    match raw.trim() {
        "newest" => Ok("newest"),
        "oldest" => Ok("oldest"),
        "name" => Ok("name"),
        _ => Err(ApiError::new(StatusCode::BAD_REQUEST, "order is name, newest, or oldest")),
    }
}

pub(crate) fn routes() -> Router<AppState> {
    let pictures = Router::new()
        .route("/api/groups/{group}/icon", get(get_icon).put(put_icon))
        .route("/api/groups/{group}/banner", get(get_banner).put(put_banner))
        .layer(DefaultBodyLimit::max(crate::pictures::MAX_ANIMATED_SOURCE_BYTES));
    Router::new()
        .route("/api/groups/{group}/about", axum::routing::put(put_about))
        .route("/api/groups/{group}/name", axum::routing::put(put_name))
        .route("/api/groups/{group}/badge", axum::routing::put(put_badge))
        .route("/api/groups/{group}/color", axum::routing::put(put_color))
        .route("/api/groups/{group}/tab-title", axum::routing::put(put_tab_title))
        .route("/api/groups/{group}/access", axum::routing::put(set_access))
        .route("/api/groups/{group}/adult", axum::routing::put(set_adult))
        .route("/api/groups/{group}/adult/lock", axum::routing::delete(lift_adult_lock))
        .route("/api/groups/{group}/order", axum::routing::put(set_order))
        .route("/api/groups/{group}/roles", get(list_roles).post(create_role))
        .route("/api/groups/{group}/roles/{id}", axum::routing::put(update_role).patch(change_role).delete(delete_role))
        .route("/api/groups/{group}/roles/{id}/members", post(give_role))
        .route("/api/groups/{group}/roles/{id}/members/{name}", axum::routing::delete(take_role))
        .route("/api/groups/{group}/channels/{channel}/roles", axum::routing::put(set_channel_roles))
        .route("/api/groups/{group}/owners", post(grant_owner))
        .route("/api/groups/{group}/owners/{name}", axum::routing::delete(revoke_owner))
        .route("/api/groups/{group}/owner-role", axum::routing::put(rename_owner_role))
        .route("/api/groups/{group}/transfer", post(transfer_ownership))
        .route("/api/groups/{group}/members", get(list_members))
        .route("/api/groups/{group}/members/{name}", get(one_member))
        .route("/api/groups/{group}/members/{name}/messages", get(member_messages))
        .route("/api/groups/{group}/channels/{channel}/messages/{id}", axum::routing::delete(delete_message))
        .route("/api/groups/{group}/channels/{channel}/messages/{id}/embed/hide", post(hide_embed))
        .route("/api/groups/{group}/kick", post(kick))
        .route("/api/groups/{group}/timeout", post(timeout))
        .route("/api/groups/{group}/timeout/{name}", axum::routing::delete(lift_timeout))
        .route("/api/groups/{group}/timeouts", get(list_timeouts))
        .route("/api/groups/{group}/ban", post(ban))
        .route("/api/groups/{group}/bans", get(list_bans))
        .route("/api/groups/{group}/bans/{name}", axum::routing::delete(unban))
        .merge(pictures)
}

#[derive(sqlx::FromRow)]
struct RoomRow {
    name: String,
    slug: String,
    badge: String,
    badge_changed_at: Option<i64>,
    color: String,
    text_color: Option<String>,
    about: String,
    members: i64,
    icon: Option<i64>,
    banner: Option<i64>,
    public: bool,
    title: Option<String>,
    tab_title: Option<String>,
    renamed_at: Option<i64>,
    tag: Option<i32>,
    member_order: String,
    owner_role: String,
    adult: bool,
    adult_locked: bool,
    save_seq: i64,
    #[sqlx(flatten)]
    shield: crate::shield_groups::ShieldColumns,
}

async fn room_row<'e>(db: impl sqlx::PgExecutor<'e>, slug: &str) -> Result<Option<RoomRow>, sqlx::Error> {
    sqlx::query_as(
        "SELECT g.name, COALESCE(g.slug, g.name) AS slug, g.badge, (EXTRACT(EPOCH FROM g.badge_changed_at))::bigint AS badge_changed_at,
                g.color, g.text_color, g.about,
                (SELECT count(*) FROM memberships m WHERE m.group_name = g.name) AS members,
                (EXTRACT(EPOCH FROM g.icon_at))::bigint AS icon,
                (EXTRACT(EPOCH FROM g.banner_at))::bigint AS banner,
                g.public, g.title, g.tab_title, (EXTRACT(EPOCH FROM g.renamed_at))::bigint AS renamed_at,
                g.tag, g.member_order, g.owner_role, g.adult_content AS adult, g.adult_locked_by IS NOT NULL AS adult_locked,
                COALESCE((g.save_turns->>'seq')::bigint, 0) AS save_seq,
                g.shield_id, g.shield_epoch, (EXTRACT(EPOCH FROM g.shield_rotate_since) * 1000)::bigint AS shield_rotate_since
         FROM groups g
         WHERE g.name = COALESCE((SELECT name FROM groups WHERE name = $1), (SELECT group_name FROM group_slugs WHERE slug = $1))",
    )
    .bind(slug)
    .fetch_optional(db)
    .await
}

pub(crate) async fn room(State(s): State<AppState>, Path(group): Path<String>, Query(q): Query<RoomQuery>, Me(me): Me) -> ApiResult {
    let user = me.as_ref().map(|a| a.id);
    let asked = groups::group_name(&group)?;
    let newest = crate::visit_mark::newest(&mut s.redis.clone()).await;
    let mut db = s.db.acquire().await?;
    let RoomRow {
        name: group, slug, badge, badge_changed_at, color, text_color, about, members, icon, banner, public, title, tab_title, renamed_at, tag, member_order, owner_role, adult, adult_locked, save_seq, shield,
    } = room_row(&mut *db, &asked).await?.ok_or_else(missing)?;
    let Seat { mine, favorite, held } = match user {
        Some(id) => seat_of(&mut *db, id, &group).await?,
        None => NO_SEAT,
    };
    let admin = user.is_some_and(|id| s.admins.iter().any(|a| a.id == id));
    let powers = if held.owner { ALL } else { held.perms | if admin { ALL } else { 0 } };
    let channels = groups::channels_of(&mut *db, &group, user, admin, powers & CHANNELS != 0).await?;
    let seen: Vec<String> = channels.iter().map(|c| c.name.clone()).collect();
    let roles = roles_of(&mut *db, &group, &seen).await?;
    let sees = crate::moderate::sees_group(public, adult, mine, admin);
    let muted = groups::muted_in(&mut *db, user, &group, &seen).await?;
    let pins = crate::pins::pinned_ids(&mut *db, &group, &seen).await?;
    let first = page_of(q.roster, None, None)?;
    let (roster, roster_next, holders) = if sees {
        let (mut list, next) = members_of(&mut db, &group, &member_order, first.as_ref()).await?;
        if powers & MODERATE != 0 {
            let names: Vec<String> = list.iter().filter_map(|m| m["name"].as_str().map(str::to_owned)).collect();
            crate::ip_bans::flag_alts(&mut list, &crate::ip_bans::possible_alts(&mut *db, &group, &names).await?);
        }
        (Some(list), next, Some(holders_of(&mut *db, &group).await?))
    } else {
        (None, None, None)
    };
    let bans = if powers & BAN != 0 { Some(ban_count(&mut *db, &group).await?) } else { None };
    let (shield, join) = crate::shield_groups::room_view(&mut db, &group, user, mine, shield.on()).await?;
    drop(db);
    let voice = if sees { voice_in(&s, &group, &seen).await } else { json!({}) };
    let mut room = json!({
        "name": group,
        "slug": slug,
        "badge": badge,
        "color": color,
        "text_color": text_color,
        "about": about,
        "members": members,
        "mine": mine,
        "favorite": favorite,
        "owner": held.owner,
        "owner_role": owner_role,
        "admin": admin,
        "public": public,
        "adult": adult,
        "adult_locked": adult_locked,
        "title": title,
        "tab_title": tab_title,
        "renamed_at": renamed_at,
        "badge_changed_at": badge_changed_at,
        "tag": tag,
        "member_order": member_order,
        "icon": icon,
        "banner": banner,
        "perms": perms_json(powers),
        "roles": roles,
        "channels": channels,
        "muted": muted,
        "pins": pins,
        "voice": voice,
        "roster": roster,
        "roster_next": roster_next,
        "holders": holders,
        "ban_count": bans,
        "shield": shield,
        "join": join,
        "told": newest.map(|newest| json!({ "id": newest.sealed(&group, user), "to": me.as_ref().map(|a| &a.name) })),
    });
    if powers != 0 {
        room["save_seq"] = json!(save_seq);
    }
    Ok(Json(room))
}

async fn voice_in(s: &AppState, group: &str, seen: &[String]) -> Value {
    let fields: Result<(std::collections::HashMap<String, String>, std::collections::HashSet<String>), redis::RedisError> = redis::pipe()
        .cmd("HGETALL")
        .arg(format!("voice:{group}"))
        .cmd("SMEMBERS")
        .arg(crate::voice::muted_key(group))
        .query_async(&mut s.redis.clone())
        .await;
    let (fields, muted) = match fields {
        Ok(read) => read,
        Err(e) => {
            log::warn!("voice in {group}: {e}");
            return json!({});
        }
    };
    let faces = match faces_of(&s.db, &fields).await {
        Ok(faces) => faces,
        Err(e) => {
            log::warn!("voice in {group}: the names are the seats' own: {e}");
            Faces::new()
        }
    };
    seated_by_channel(&fields, seen, &muted, &faces)
}

type Faces = std::collections::HashMap<String, (String, Option<i64>, Option<bool>)>;

async fn faces_of(db: &sqlx::PgPool, fields: &std::collections::HashMap<String, String>) -> Result<Faces, sqlx::Error> {
    let ids: Vec<uuid::Uuid> = fields.keys().filter_map(|uid| uuid::Uuid::parse_str(uid).ok()).collect();
    if ids.is_empty() {
        return Ok(Faces::new());
    }
    let rows: Vec<(uuid::Uuid, String, Option<i64>, bool)> = sqlx::query_as(concat!("SELECT u.id, u.name, (EXTRACT(EPOCH FROM u.avatar_at))::bigint, ", crate::about_blocks::has_page_sql!("u"), " FROM users u WHERE u.id = ANY($1)"))
        .bind(&ids)
        .fetch_all(db)
        .await?;
    Ok(rows.into_iter().map(|(id, name, avatar, has_page)| (id.to_string(), (name, avatar, Some(has_page)))).collect())
}

fn seated_by_channel(fields: &std::collections::HashMap<String, String>, seen: &[String], muted: &std::collections::HashSet<String>, faces: &Faces) -> Value {
    let mut by: std::collections::BTreeMap<&str, Vec<(i64, &str, String, Option<i64>, Option<bool>)>> = std::collections::BTreeMap::new();
    for (uid, raw) in fields {
        let Ok(v) = serde_json::from_str::<Value>(raw) else { continue };
        let (Some(channel), Some(name), Some(since)) = (v["channel"].as_str(), v["name"].as_str(), v["since"].as_i64()) else {
            continue;
        };
        let Some(channel) = seen.iter().find(|c| *c == channel) else { continue };
        let (name, avatar, has_page) = faces.get(uid).cloned().unwrap_or_else(|| (name.to_string(), None, None));
        by.entry(channel).or_default().push((since, uid, name, avatar, has_page));
    }
    let mut out = serde_json::Map::new();
    for (channel, mut people) in by {
        people.sort();
        let list = people
            .into_iter()
            .map(|(since, uid, name, avatar, has_page)| {
                let mut one = json!({ "name": name, "uid": uid, "since": since, "avatar": avatar });
                if let Some(has_page) = has_page {
                    one["has_page"] = json!(has_page);
                }
                if muted.contains(uid) {
                    one["muted"] = json!(true);
                }
                one
            })
            .collect();
        out.insert(channel.to_string(), Value::Array(list));
    }
    Value::Object(out)
}

pub(crate) async fn need(s: &AppState, who: uuid::Uuid, group: &str, bit: i32) -> Result<(), ApiError> {
    if allows(s, who, group, bit).await? {
        Ok(())
    } else {
        Err(no_power())
    }
}

async fn set_access(State(s): State<AppState>, Path(group): Path<String>, Me(me): Me, body: Result<Json<AccessIn>, JsonRejection>) -> ApiResult {
    let who = me.ok_or_else(login)?;
    let Json(body) = body?;
    let group = server(&s.db, &group).await?;
    need(&s, who.id, &group, APPEARANCE).await?;
    crate::shield_groups::refuse_public(&s.db, &group, body.public).await?;
    sqlx::query("UPDATE groups SET public = $2 WHERE name = $1 AND (shield_id IS NULL OR NOT $2)").bind(&group).bind(body.public).execute(&s.db).await?;
    groups::tell(&s, &group, "access", json!({ "public": body.public })).await;
    Ok(Json(json!({ "public": body.public })))
}

async fn set_adult(State(s): State<AppState>, Path(group): Path<String>, Me(me): Me, body: Result<Json<AdultIn>, JsonRejection>) -> ApiResult {
    let who = me.ok_or_else(login)?;
    let Json(body) = body?;
    let group = server(&s.db, &group).await?;
    let owner = is_owner(&s.db, who.id, &group).await?;
    let site_admin = s.admins.iter().any(|a| a.id == who.id);
    let locked: bool = sqlx::query_scalar("SELECT adult_locked_by IS NOT NULL FROM groups WHERE name = $1").bind(&group).fetch_one(&s.db).await?;
    let lock = crate::moderate::adult_change(body.adult, owner, site_admin, locked).map_err(|why| ApiError::new(StatusCode::FORBIDDEN, why))?;
    let Some(locked) = write_adult(&s.db, &group, body.adult, lock.then_some(who.id)).await? else {
        return Err(ApiError::new(StatusCode::FORBIDDEN, crate::moderate::ADULT_LOCKED));
    };
    log::info!("{}: adult content {} in {group}{}", who.name, if body.adult { "on" } else { "off" }, if lock { " (site admin, locked)" } else { "" });
    groups::tell(&s, &group, "adult", json!({ "adult": body.adult, "locked": locked })).await;
    Ok(Json(json!({ "adult": body.adult, "locked": locked })))
}

async fn write_adult(db: &sqlx::PgPool, group: &str, adult: bool, lock_by: Option<uuid::Uuid>) -> Result<Option<bool>, sqlx::Error> {
    sqlx::query_scalar(
        "UPDATE groups SET adult_content = $2, adult_locked_by = COALESCE($3, adult_locked_by)
         WHERE name = $1 AND (NOT $2 OR adult_locked_by IS NULL)
         RETURNING adult_locked_by IS NOT NULL",
    )
    .bind(group)
    .bind(adult)
    .bind(lock_by)
    .fetch_optional(db)
    .await
}

async fn unlock_adult(db: &sqlx::PgPool, group: &str) -> Result<bool, sqlx::Error> {
    sqlx::query_scalar("UPDATE groups SET adult_locked_by = NULL WHERE name = $1 RETURNING adult_content").bind(group).fetch_one(db).await
}

async fn lift_adult_lock(State(s): State<AppState>, Path(group): Path<String>, Me(me): Me) -> ApiResult {
    let who = me.ok_or_else(login)?;
    let group = server(&s.db, &group).await?;
    if !s.admins.iter().any(|a| a.id == who.id) {
        return Err(ApiError::new(StatusCode::FORBIDDEN, crate::moderate::ONLY_ADMIN_UNLOCKS));
    }
    let adult = unlock_adult(&s.db, &group).await?;
    log::info!("{}: lifted the adult content lock in {group}", who.name);
    groups::tell(&s, &group, "adult", json!({ "adult": adult, "locked": false })).await;
    Ok(Json(json!({ "adult": adult, "locked": false })))
}

async fn set_order(State(s): State<AppState>, Path(group): Path<String>, Me(me): Me, body: Result<Json<OrderIn>, JsonRejection>) -> ApiResult {
    let who = me.ok_or_else(login)?;
    let Json(body) = body?;
    let group = server(&s.db, &group).await?;
    need(&s, who.id, &group, APPEARANCE).await?;
    let order = member_order(&body.order)?;
    sqlx::query("UPDATE groups SET member_order = $2 WHERE name = $1").bind(&group).bind(order).execute(&s.db).await?;
    groups::tell(&s, &group, "order", json!({ "order": order })).await;
    Ok(Json(json!({ "order": order })))
}

async fn put_about(State(s): State<AppState>, Path(group): Path<String>, Me(me): Me, body: Result<Json<AboutIn>, JsonRejection>) -> ApiResult {
    let who = me.ok_or_else(login)?;
    let Json(body) = body?;
    let group = server(&s.db, &group).await?;
    need(&s, who.id, &group, APPEARANCE).await?;
    let about = groups::clean_about(&body.about);
    let done = json!({ "about": about });
    let mut tx = s.db.begin().await?;
    let mut book = save_turns::of_group(&mut tx, &group).await?;
    let now: Option<String> = sqlx::query_scalar("SELECT about FROM groups WHERE name = $1").bind(&group).fetch_optional(&mut *tx).await?;
    let way = book.asks("about", save_turns::by(who.id, &body.turn), save_turns::now_is(now.as_ref() == Some(&about)));
    if way == Way::Write {
        sqlx::query("UPDATE groups SET about = $2, save_turns = COALESCE($3, save_turns) WHERE name = $1").bind(&group).bind(&about).bind(book.changed()).execute(&mut *tx).await?;
    }
    end_turn(&s, tx, &group, book, way, "about", done).await
}

async fn put_name(State(s): State<AppState>, Path(group): Path<String>, Me(me): Me, body: Result<Json<RenameIn>, JsonRejection>) -> ApiResult {
    let who = me.ok_or_else(login)?;
    let Json(body) = body?;
    let group = server(&s.db, &group).await?;
    need(&s, who.id, &group, APPEARANCE).await?;
    let groups::Renamed { title, renamed_at, slug, seq } = groups::rename_group(&s.db, &group, &body.name, save_turns::by(who.id, &body.turn)).await?;
    log::info!("{}: renamed the group {group} to {title} at /groups/{slug}", who.name);
    groups::tell(&s, &group, "title", json!({ "title": title, "renamed_at": renamed_at, "slug": slug, "seq": seq })).await;
    Ok(Json(json!({ "title": title, "renamed_at": renamed_at, "slug": slug, "seq": seq })))
}

async fn put_badge(State(s): State<AppState>, Path(group): Path<String>, Me(me): Me, body: Result<Json<BadgeIn>, JsonRejection>) -> ApiResult {
    let who = me.ok_or_else(login)?;
    let Json(body) = body?;
    let group = server(&s.db, &group).await?;
    need(&s, who.id, &group, APPEARANCE).await?;
    let groups::Reticked { badge, badge_changed_at, seq } = groups::set_ticker(&s.db, &group, &body.badge, save_turns::by(who.id, &body.turn)).await?;
    log::info!("{}: set the badge of {group} to {badge}", who.name);
    groups::tell(&s, &group, "badge", json!({ "badge": badge, "badge_changed_at": badge_changed_at, "seq": seq })).await;
    Ok(Json(json!({ "badge": badge, "badge_changed_at": badge_changed_at, "seq": seq })))
}

async fn put_tab_title(State(s): State<AppState>, Path(group): Path<String>, Me(me): Me, body: Result<Json<TabTitleIn>, JsonRejection>) -> ApiResult {
    let who = me.ok_or_else(login)?;
    let Json(body) = body?;
    let group = server(&s.db, &group).await?;
    need(&s, who.id, &group, APPEARANCE).await?;
    let tab_title = groups::clean_tab_title(&body.tab_title)?;
    let done = json!({ "tab_title": tab_title });
    let mut tx = s.db.begin().await?;
    let mut book = save_turns::of_group(&mut tx, &group).await?;
    let now: Option<Option<String>> = sqlx::query_scalar("SELECT tab_title FROM groups WHERE name = $1").bind(&group).fetch_optional(&mut *tx).await?;
    let way = book.asks("tab_title", save_turns::by(who.id, &body.turn), save_turns::now_is(now.as_ref() == Some(&tab_title)));
    if way == Way::Write {
        sqlx::query("UPDATE groups SET tab_title = $2, save_turns = COALESCE($3, save_turns) WHERE name = $1").bind(&group).bind(&tab_title).bind(book.changed()).execute(&mut *tx).await?;
    }
    end_turn(&s, tx, &group, book, way, "tab_title", done).await
}

async fn put_color(State(s): State<AppState>, Path(group): Path<String>, Me(me): Me, body: Result<Json<ColorIn>, JsonRejection>) -> ApiResult {
    let who = me.ok_or_else(login)?;
    let Json(body) = body?;
    let group = server(&s.db, &group).await?;
    need(&s, who.id, &group, APPEARANCE).await?;
    let color = groups::clean_color(&body.color)?;
    let asked = body.text_color.as_deref().map(|raw| groups::clean_text_color(Some(raw))).transpose()?;
    let mut tx = s.db.begin().await?;
    let mut book = save_turns::of_group(&mut tx, &group).await?;
    let (was, was_text): (String, Option<String>) = sqlx::query_as("SELECT color, text_color FROM groups WHERE name = $1").bind(&group).fetch_one(&mut *tx).await?;
    let text_color = asked.clone().unwrap_or_else(|| was_text.clone());
    let way = book.asks("color", save_turns::by(who.id, &body.turn), save_turns::part_is(asked.is_none(), was == color && was_text == text_color));
    if way == Way::Write {
        sqlx::query("UPDATE groups SET color = $2, text_color = $3, save_turns = COALESCE($4, save_turns) WHERE name = $1").bind(&group).bind(&color).bind(&text_color).bind(book.changed()).execute(&mut *tx).await?;
    }
    end_turn(&s, tx, &group, book, way, "color", json!({ "color": color, "text_color": text_color })).await
}

async fn end_turn(s: &AppState, mut tx: sqlx::Transaction<'_, sqlx::Postgres>, group: &str, mut book: save_turns::Book, way: Way, what: &str, done: Value) -> ApiResult {
    book.keep_in_group(&mut tx, group).await?;
    tx.commit().await?;
    if way == Way::Left {
        return Err(save_turns::left());
    }
    let done = in_seq(done, book.seq());
    groups::tell(s, group, what, done.clone()).await;
    Ok(Json(done))
}

fn in_seq(mut fact: Value, seq: i64) -> Value {
    fact["seq"] = json!(seq);
    fact
}

fn role_json(id: uuid::Uuid, name: &str, color: &str, perms: i32, channels: &[String], cooldown: i32) -> Value {
    json!({ "id": id, "name": name, "color": color, "perms": perms_json(perms), "channels": channels, "cooldown": cooldown })
}

fn role_fact(id: uuid::Uuid, name: &str, color: &str, perms: i32, cooldown: i32, channels_changed: bool) -> Value {
    json!({
        "role": { "id": id, "name": name, "color": color, "perms": perms_json(perms), "cooldown": cooldown },
        "channels_changed": channels_changed,
    })
}

async fn roles_of<'e>(db: impl sqlx::PgExecutor<'e>, group: &str, seen: &[String]) -> Result<Vec<Value>, sqlx::Error> {
    let roles: Vec<(uuid::Uuid, String, String, i32, Vec<String>, i32)> = sqlx::query_as(
        "SELECT r.id, r.name, r.color, r.perms,
                COALESCE((SELECT array_agg(cr.channel ORDER BY cr.channel) FROM channel_roles cr WHERE cr.role_id = r.id AND cr.channel = ANY($2)), '{}'),
                r.cooldown
         FROM roles r WHERE r.group_name = $1 ORDER BY r.created_at, r.name",
    )
    .bind(group)
    .bind(seen)
    .fetch_all(db)
    .await?;
    Ok(roles.into_iter().map(|(id, name, color, perms, channels, cooldown)| role_json(id, &name, &color, perms, &channels, cooldown)).collect())
}

async fn holders_of<'e>(db: impl sqlx::PgExecutor<'e>, group: &str) -> Result<Value, sqlx::Error> {
    let rows: Vec<(uuid::Uuid, String)> = sqlx::query_as(
        "SELECT rm.role_id, u.name FROM role_members rm
         JOIN roles r ON r.id = rm.role_id
         JOIN memberships hm ON hm.user_id = rm.user_id AND hm.group_name = r.group_name
         JOIN users u ON u.id = rm.user_id
         WHERE r.group_name = $1 ORDER BY u.name",
    )
    .bind(group)
    .fetch_all(db)
    .await?;
    let mut holders: std::collections::BTreeMap<String, Vec<String>> = std::collections::BTreeMap::new();
    for (id, name) in rows {
        holders.entry(id.to_string()).or_default().push(name);
    }
    Ok(json!(holders))
}

fn channel_list(raw: &[String]) -> Result<Vec<String>, ApiError> {
    let mut channels: Vec<String> = Vec::new();
    for name in raw {
        let name = name.trim().to_lowercase();
        if !channels.contains(&name) {
            if channels.len() == groups::CHANNELS_PER_SERVER {
                return Err(ApiError::new(StatusCode::BAD_REQUEST, format!("{} channels at most", groups::CHANNELS_PER_SERVER)));
            }
            channels.push(name);
        }
    }
    Ok(channels)
}

async fn kept_channels<'e>(
    db: impl sqlx::PgExecutor<'e>,
    group: &str,
    me: &Shaper,
    who: uuid::Uuid,
    raw: &[String],
) -> Result<Vec<(String, uuid::Uuid)>, ApiError> {
    let channels = channel_list(raw)?;
    if channels.is_empty() {
        return Ok(Vec::new());
    }
    let sql = format!("SELECT c.name, c.uid, c.home, {} FROM channels c WHERE c.server = $1 AND c.name = ANY($4)", groups::sees_sql("$2", "$3"));
    let found: Vec<(String, uuid::Uuid, bool, bool)> = sqlx::query_as(&sql).bind(group).bind(who).bind(me.admin).bind(&channels).fetch_all(db).await?;
    let mut kept = Vec::with_capacity(channels.len());
    for name in channels {
        match found.iter().find(|(n, ..)| *n == name) {
            Some((_, _, true, _)) => return Err(ApiError::new(StatusCode::BAD_REQUEST, format!("#{name} is everyone's"))),
            Some((_, uid, false, true)) => kept.push((name, *uid)),
            _ => return Err(ApiError::new(StatusCode::NOT_FOUND, format!("no such channel: {name}"))),
        }
    }
    kept.sort();
    Ok(kept)
}

async fn hold_channels(tx: &mut sqlx::Transaction<'_, sqlx::Postgres>, group: &str, channels: &[(String, uuid::Uuid)]) -> Result<(), ApiError> {
    let uids: Vec<uuid::Uuid> = channels.iter().map(|(_, uid)| *uid).collect();
    let held: Vec<(String, uuid::Uuid)> =
        sqlx::query_as("SELECT name, uid FROM channels WHERE server = $1 AND uid = ANY($2) ORDER BY uid FOR NO KEY UPDATE").bind(group).bind(&uids).fetch_all(&mut **tx).await?;
    match channels.iter().find(|channel| !held.contains(channel)) {
        Some((name, _)) => Err(ApiError::new(StatusCode::NOT_FOUND, format!("no such channel: {name}"))),
        None => Ok(()),
    }
}

async fn write_hidden(tx: &mut sqlx::Transaction<'_, sqlx::Postgres>, channels: Vec<(uuid::Uuid, Value)>, hidden: bool, by: save_turns::By<'_>) -> Result<(), sqlx::Error> {
    let (uids, books): (Vec<uuid::Uuid>, Vec<Option<Value>>) = channels
        .into_iter()
        .map(|(uid, stored)| {
            let mut book = save_turns::Book::of(stored);
            book.seers_changed(by);
            (uid, book.changed())
        })
        .unzip();
    sqlx::query(
        "UPDATE channels c SET hidden = $3, save_turns = COALESCE(noted.book, c.save_turns)
         FROM unnest($1::uuid[], $2::jsonb[]) AS noted(uid, book) WHERE c.uid = noted.uid",
    )
    .bind(uids)
    .bind(books)
    .bind(hidden)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

async fn keep_channels(tx: &mut sqlx::Transaction<'_, sqlx::Postgres>, group: &str, id: uuid::Uuid, channels: &[String], by: save_turns::By<'_>) -> Result<(), sqlx::Error> {
    sqlx::query("INSERT INTO channel_roles (server, channel, role_id) SELECT $1, unnest($2::text[]), $3 ON CONFLICT DO NOTHING")
        .bind(group)
        .bind(channels)
        .bind(id)
        .execute(&mut **tx)
        .await?;
    let kept: Vec<(uuid::Uuid, Value)> = sqlx::query_as("SELECT uid, save_turns FROM channels WHERE server = $1 AND name = ANY($2)").bind(group).bind(channels).fetch_all(&mut **tx).await?;
    write_hidden(tx, kept, false, by).await
}

async fn hide_what_it_alone_keeps(tx: &mut sqlx::Transaction<'_, sqlx::Postgres>, id: uuid::Uuid, by: save_turns::By<'_>) -> Result<(), sqlx::Error> {
    sqlx::query(
        "SELECT 1 FROM channels WHERE uid = ANY(ARRAY(
             SELECT c.uid FROM channel_roles kept JOIN channels c ON c.server = kept.server AND c.name = kept.channel WHERE kept.role_id = $1
         )) ORDER BY uid FOR NO KEY UPDATE",
    )
    .bind(id)
    .execute(&mut **tx)
    .await?;
    let alone: Vec<(uuid::Uuid, Value)> = sqlx::query_as(
        "SELECT c.uid, c.save_turns FROM channel_roles kept JOIN channels c ON c.server = kept.server AND c.name = kept.channel
         WHERE kept.role_id = $1 AND NOT c.home AND NOT c.hidden
           AND NOT EXISTS (SELECT 1 FROM channel_roles other WHERE other.server = c.server AND other.channel = c.name AND other.role_id <> $1)",
    )
    .bind(id)
    .fetch_all(&mut **tx)
    .await?;
    write_hidden(tx, alone, true, by).await
}

async fn kept_and_seen(db: &sqlx::PgPool, id: uuid::Uuid, who: uuid::Uuid, admin: bool) -> Result<Vec<String>, sqlx::Error> {
    let sql = format!(
        "SELECT c.name FROM channel_roles kept JOIN channels c ON c.server = kept.server AND c.name = kept.channel WHERE kept.role_id = $1 AND {} ORDER BY c.name",
        groups::sees_sql("$2", "$3")
    );
    sqlx::query_scalar(&sql).bind(id).bind(who).bind(admin).fetch_all(db).await
}

pub(crate) async fn hold_keeps(tx: &mut sqlx::Transaction<'_, sqlx::Postgres>, group: &str) -> Result<(), sqlx::Error> {
    sqlx::query("SELECT 1 FROM groups WHERE name = $1 FOR NO KEY UPDATE").bind(group).execute(&mut **tx).await?;
    Ok(())
}

async fn alone_keeps_unseen(tx: &mut sqlx::Transaction<'_, sqlx::Postgres>, id: uuid::Uuid, who: uuid::Uuid, admin: bool) -> Result<bool, sqlx::Error> {
    let sql = format!(
        "SELECT EXISTS (SELECT 1 FROM channel_roles kept JOIN channels c ON c.server = kept.server AND c.name = kept.channel
         WHERE kept.role_id = $1
           AND NOT EXISTS (SELECT 1 FROM channel_roles other WHERE other.server = c.server AND other.channel = c.name AND other.role_id <> $1)
           AND NOT {})",
        groups::sees_sql("$2", "$3")
    );
    sqlx::query_scalar(&sql).bind(id).bind(who).bind(admin).fetch_one(&mut **tx).await
}

async fn keeps_unseen(tx: &mut sqlx::Transaction<'_, sqlx::Postgres>, id: uuid::Uuid, who: uuid::Uuid, admin: bool) -> Result<bool, sqlx::Error> {
    let sql = format!(
        "SELECT EXISTS (SELECT 1 FROM channel_roles kept JOIN channels c ON c.server = kept.server AND c.name = kept.channel WHERE kept.role_id = $1 AND NOT {})",
        groups::sees_sql("$2", "$3")
    );
    sqlx::query_scalar(&sql).bind(id).bind(who).bind(admin).fetch_one(&mut **tx).await
}

fn keeps_what_you_miss() -> ApiError {
    ApiError::new(StatusCode::FORBIDDEN, "this role keeps a channel you can't see")
}

async fn list_roles(State(s): State<AppState>, Path(group): Path<String>, Me(me): Me) -> ApiResult {
    let group = server(&s.db, &group).await?;
    let user = me.map(|a| a.id);
    let admin = user.is_some_and(|id| s.admins.iter().any(|a| a.id == id));
    let seen = groups::visible_channels(&s.db, &group, user, admin).await?;
    Ok(Json(Value::Array(roles_of(&s.db, &group, &seen).await?)))
}

async fn create_role(
    State(s): State<AppState>,
    Path(group): Path<String>,
    Me(me): Me,
    body: Result<Json<RoleIn>, JsonRejection>,
) -> Result<(StatusCode, Json<Value>), ApiError> {
    let who = me.ok_or_else(login)?;
    let Json(body) = body?;
    let group = server(&s.db, &group).await?;
    let me = shaper(&s, who.id, &group).await?;
    let name = role_name(&body.name)?;
    not_the_owner_role(&s.db, &group, &name).await?;
    let color = groups::clean_color(&body.color)?;
    let perms = body.perms.bits();
    let cooldown = cooldown_of(body.cooldown)?;
    if !me.reaches(perms) {
        return Err(out_of_reach());
    }
    let channels = kept_channels(&s.db, &group, &me, who.id, &body.channels).await?;
    let mut tx = s.db.begin().await?;
    let Some(id) = add_role(&mut tx, &group, &name, &color, perms, cooldown).await? else {
        return Err(name_taken());
    };
    hold_channels(&mut tx, &group, &channels).await?;
    let me = shaper_in(&mut *tx, &s, who.id, &group).await?;
    if !me.reaches(perms) {
        return Err(out_of_reach());
    }
    kept_channels(&mut *tx, &group, &me, who.id, &body.channels).await?;
    let channels: Vec<String> = channels.into_iter().map(|(name, _)| name).collect();
    keep_channels(&mut tx, &group, id, &channels, save_turns::by(who.id, &body.turn)).await?;
    let seq = save_turns::of_group(&mut tx, &group).await?.seq();
    tx.commit().await?;
    log::info!("{}: role {name} in {group}", who.name);
    let role = role_json(id, &name, &color, perms, &channels, cooldown);
    groups::tell(&s, &group, "role", in_seq(role_fact(id, &name, &color, perms, cooldown, !channels.is_empty()), seq)).await;
    if !channels.is_empty() {
        crate::voice::drop_unseeing(&s, &group, None).await;
    }
    Ok((StatusCode::CREATED, Json(role)))
}

async fn add_role(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    group: &str,
    name: &str,
    color: &str,
    perms: i32,
    cooldown: i32,
) -> Result<Option<uuid::Uuid>, ApiError> {
    sqlx::query("SELECT 1 FROM groups WHERE name = $1 FOR UPDATE").bind(group).execute(&mut **tx).await?;
    let taken: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM roles WHERE group_name = $1 AND lower(name) = lower($2))")
        .bind(group)
        .bind(name)
        .fetch_one(&mut **tx)
        .await?;
    if taken {
        return Ok(None);
    }
    let n: i64 = sqlx::query_scalar("SELECT count(*) FROM roles WHERE group_name = $1").bind(group).fetch_one(&mut **tx).await?;
    if n >= MAX_ROLES {
        return Err(ApiError::new(StatusCode::FORBIDDEN, format!("this group has {MAX_ROLES} roles already")));
    }
    Ok(sqlx::query_scalar("INSERT INTO roles (group_name, name, color, perms, cooldown) VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING RETURNING id")
        .bind(group)
        .bind(name)
        .bind(color)
        .bind(perms)
        .bind(cooldown)
        .fetch_optional(&mut **tx)
        .await?)
}

async fn update_role(
    State(s): State<AppState>,
    Path((group, id)): Path<(String, uuid::Uuid)>,
    Me(me): Me,
    body: Result<Json<RoleIn>, JsonRejection>,
) -> ApiResult {
    let who = me.ok_or_else(login)?;
    let Json(body) = body?;
    save_role(&s, &group, id, &who, body.into()).await
}

async fn change_role(
    State(s): State<AppState>,
    Path((group, id)): Path<(String, uuid::Uuid)>,
    Me(me): Me,
    body: Result<Json<RolePart>, JsonRejection>,
) -> ApiResult {
    let who = me.ok_or_else(login)?;
    let Json(body) = body?;
    save_role(&s, &group, id, &who, body.into()).await
}

async fn save_role(s: &AppState, group: &str, id: uuid::Uuid, who: &crate::auth::Account, change: RoleChange) -> ApiResult {
    let group = server(&s.db, group).await?;
    shaper(s, who.id, &group).await?;
    let name = change.name.as_deref().map(role_name).transpose()?;
    if let Some(name) = &name {
        not_the_owner_role(&s.db, &group, name).await?;
    }
    let color = change.color.as_deref().map(groups::clean_color).transpose()?;
    let cooldown = change.cooldown.map(cooldown_of).transpose()?;
    let mut tx = s.db.begin().await?;
    hold_keeps(&mut tx, &group).await?;
    let me = shaper_in(&mut *tx, s, who.id, &group).await?;
    let was: Option<(String, String, i32, i32)> =
        sqlx::query_as("SELECT name, color, cooldown, perms FROM roles WHERE id = $1 AND group_name = $2 FOR NO KEY UPDATE").bind(id).bind(&group).fetch_optional(&mut *tx).await?;
    let (was_name, was_color, was_cooldown, was) = was.ok_or_else(no_such_role)?;
    if !me.reaches(was) || !me.reaches((was & !change.taken) | change.given) {
        return Err(out_of_reach());
    }
    let mut book = save_turns::of_group(&mut tx, &group).await?;
    let mut left = Vec::new();
    let mut writes = |part: &'static str, same: bool| {
        let way = book.asks_part(&format!("role:{id}:{part}"), part, save_turns::by(who.id, &change.turn), save_turns::now_is(same));
        if way == Way::Left {
            left.push(part);
        }
        way == Way::Write
    };
    let name = name.filter(|name| writes("name", *name == was_name));
    let color = color.filter(|color| writes("color", *color == was_color));
    let cooldown = cooldown.filter(|cooldown| writes("cooldown", *cooldown == was_cooldown));
    let written: i32 = POWERS
        .iter()
        .filter(|(_, bit)| (change.given | change.taken) & ALL & bit != 0)
        .filter(|(part, bit)| writes(part, (was & bit != 0) == (change.given & bit != 0)))
        .map(|(_, bit)| bit)
        .sum();
    book.keep_in_group(&mut tx, &group).await?;
    if !left.is_empty() && written == 0 && name.is_none() && color.is_none() && cooldown.is_none() {
        tx.commit().await?;
        return Err(save_turns::left());
    }
    let perms = (was & !(change.taken & written)) | (change.given & written);
    let taken: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM roles WHERE group_name = $1 AND lower(name) = lower($2) AND id <> $3)")
        .bind(&group)
        .bind(&name)
        .bind(id)
        .fetch_one(&mut *tx)
        .await?;
    if taken {
        return Err(name_taken());
    }
    let done: Result<(String, String, i32), sqlx::Error> = sqlx::query_as(
        "UPDATE roles SET name = COALESCE($3, name), color = COALESCE($4, color), perms = $5, cooldown = COALESCE($6, cooldown)
         WHERE id = $1 AND group_name = $2 RETURNING name, color, cooldown",
    )
    .bind(id)
    .bind(&group)
    .bind(&name)
    .bind(&color)
    .bind(perms)
    .bind(cooldown)
    .fetch_one(&mut *tx)
    .await;
    let (name, color, cooldown) = match done {
        Err(e) if crate::unique_violation(&e) => return Err(name_taken()),
        done => done?,
    };
    tx.commit().await?;
    let channels = crate::db_pool::follow_up(|| kept_and_seen(&s.db, id, who.id, me.admin)).await?;
    let mut role = in_seq(role_json(id, &name, &color, perms, &channels, cooldown), book.seq());
    if !left.is_empty() {
        role["left"] = json!(left);
    }
    groups::tell(s, &group, "role", in_seq(role_fact(id, &name, &color, perms, cooldown, false), book.seq())).await;
    crate::voice::drop_unseeing(s, &group, None).await;
    Ok(Json(role))
}

async fn delete_role(
    State(s): State<AppState>,
    Path((group, id)): Path<(String, uuid::Uuid)>,
    Me(me): Me,
    body: Result<Option<Json<RoleGone>>, JsonRejection>,
) -> Result<StatusCode, ApiError> {
    let who = me.ok_or_else(login)?;
    let turn = body.ok().flatten().and_then(|Json(body)| body.turn);
    let group = server(&s.db, &group).await?;
    let me = shaper(&s, who.id, &group).await?;
    if !me.reaches(role_perms(&s.db, &group, id).await?) {
        return Err(out_of_reach());
    }
    let mut tx = s.db.begin().await?;
    hold_keeps(&mut tx, &group).await?;
    let me = shaper_in(&mut *tx, &s, who.id, &group).await?;
    if !me.reaches(role_perms(&mut *tx, &group, id).await?) {
        return Err(out_of_reach());
    }
    if alone_keeps_unseen(&mut tx, id, who.id, me.admin).await? {
        return Err(keeps_what_you_miss());
    }
    hide_what_it_alone_keeps(&mut tx, id, save_turns::by(who.id, &turn)).await?;
    let done: Option<bool> = sqlx::query_scalar("DELETE FROM roles WHERE id = $1 AND group_name = $2 RETURNING EXISTS (SELECT 1 FROM channel_roles cr WHERE cr.role_id = roles.id)")
        .bind(id)
        .bind(&group)
        .fetch_optional(&mut *tx)
        .await?;
    let Some(channels_changed) = done else {
        return Err(no_such_role());
    };
    tx.commit().await?;
    log::info!("{}: removed a role from {group}", who.name);
    groups::tell(&s, &group, "unrole", json!({ "id": id, "channels_changed": channels_changed })).await;
    crate::voice::drop_unseeing(&s, &group, None).await;
    Ok(StatusCode::NO_CONTENT)
}

fn changed_roles(was: &[uuid::Uuid], now: &[uuid::Uuid]) -> Vec<uuid::Uuid> {
    let mut changed: Vec<uuid::Uuid> = was.iter().filter(|id| !now.contains(id)).chain(now.iter().filter(|id| !was.contains(id))).copied().collect();
    changed.sort();
    changed.dedup();
    changed
}

async fn channel_keeper(db: &mut sqlx::PgConnection, s: &AppState, who: uuid::Uuid, group: &str) -> Result<Shaper, ApiError> {
    if owns(db, group, who).await?.is_none() {
        return Err(ApiError::new(StatusCode::FORBIDDEN, "join the group first"));
    }
    let held = held(db, who, group).await?;
    let admin = s.admins.iter().any(|a| a.id == who);
    if !grants(held.owner, admin, held.perms, CHANNELS) {
        return Err(ApiError::new(StatusCode::FORBIDDEN, "you can't say who sees a channel"));
    }
    Ok(Shaper { owner: held.owner, admin, perms: held.perms })
}

async fn set_channel_roles(
    State(s): State<AppState>,
    Path((group, channel)): Path<(String, String)>,
    Me(me): Me,
    body: Result<Json<ChannelRolesIn>, JsonRejection>,
) -> ApiResult {
    let who = me.ok_or_else(login)?;
    let Json(body) = body?;
    let uid = groups::meant(body.uid.as_deref());
    groups::by_uid(&s, who.id, &group, channel, uid, |channel| keep_channel(&s, &group, channel, &who, &body)).await
}

async fn keep_channel(s: &AppState, group: &str, channel: String, who: &crate::auth::Account, body: &ChannelRolesIn) -> ApiResult {
    let (group, channel) = groups::channel_names(group, &channel)?;
    let group = server(&s.db, &group).await?;
    let found: Option<(uuid::Uuid, bool)> =
        sqlx::query_as("SELECT uid, home FROM channels WHERE server = $1 AND name = $2").bind(&group).bind(&channel).fetch_optional(&s.db).await?;
    if found.is_some_and(|(_, home)| home) {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, format!("#{channel} is everyone's")));
    }
    channel_keeper(&mut *s.db.acquire().await?, &s, who.id, &group).await?;
    let no_such_channel = || ApiError::new(StatusCode::NOT_FOUND, "no such channel");
    let (uid, _) = found.ok_or_else(no_such_channel)?;
    if groups::meant(body.uid.as_deref()).is_some_and(|meant| meant != uid) {
        return Err(ApiError::new(StatusCode::CONFLICT, groups::CHANNEL_CHANGED).code(groups::CHANNEL_CHANGED_CODE));
    }
    let part = body.add.is_some() || body.remove.is_some();
    let for_all = body.roles.is_empty();
    let mut wanted = if part { body.add.clone().unwrap_or_default() } else { body.roles.clone() };
    wanted.sort();
    wanted.dedup();
    let let_go = body.remove.clone().unwrap_or_default();
    let mut tx = s.db.begin().await?;
    hold_keeps(&mut tx, &group).await?;
    let me = channel_keeper(&mut tx, &s, who.id, &group).await?;
    let there: Option<bool> = sqlx::query_scalar("SELECT hidden FROM channels WHERE uid = $1 AND server = $2 AND name = $3 FOR NO KEY UPDATE")
        .bind(uid)
        .bind(&group)
        .bind(&channel)
        .fetch_optional(&mut *tx)
        .await?;
    let was_hidden = there.ok_or_else(no_such_channel)?;
    let known: Vec<(uuid::Uuid, i32)> = sqlx::query_as("SELECT id, perms FROM roles WHERE group_name = $1 AND id = ANY($2)")
        .bind(&group)
        .bind(&wanted)
        .fetch_all(&mut *tx)
        .await?;
    if known.len() != wanted.len() {
        return Err(no_such_role());
    }
    let was: Vec<(uuid::Uuid, i32)> = sqlx::query_as(
        "SELECT cr.role_id, r.perms FROM channel_roles cr JOIN roles r ON r.id = cr.role_id WHERE cr.server = $1 AND cr.channel = $2",
    )
    .bind(&group)
    .bind(&channel)
    .fetch_all(&mut *tx)
    .await?;
    let had: Vec<uuid::Uuid> = was.iter().map(|(id, _)| *id).collect();
    let mut roles = wanted;
    if part {
        roles.extend(had.iter().filter(|id| !let_go.contains(id)));
        roles.sort();
        roles.dedup();
    }
    let hidden = part && roles.is_empty() && (was_hidden || !(had.is_empty() || for_all));
    let changed = changed_roles(&had, &roles);
    let reach = known.iter().chain(was.iter()).filter(|(id, _)| changed.contains(id)).all(|(_, perms)| me.reaches(*perms));
    if !reach {
        return Err(out_of_reach());
    }
    let (.., mut book) = save_turns::of_channel(&mut tx, uid).await?.ok_or_else(no_such_channel)?;
    let same = changed.is_empty() && hidden == was_hidden;
    let was_open = had.is_empty() && !was_hidden;
    let undoes = !part || roles.is_empty() || was_hidden || was_open;
    let now = if same || undoes { save_turns::part_is(part, same) } else { save_turns::Now::Beside };
    let way = book.asks("seers", save_turns::by(who.id, &body.turn), now);
    if way == Way::Left {
        book.keep_in_channel(&mut tx, uid).await?;
        tx.commit().await?;
        return Err(save_turns::left());
    }
    sqlx::query("DELETE FROM channel_roles WHERE server = $1 AND channel = $2").bind(&group).bind(&channel).execute(&mut *tx).await?;
    sqlx::query("INSERT INTO channel_roles (server, channel, role_id) SELECT $1, $2, unnest($3::uuid[]) ON CONFLICT DO NOTHING")
        .bind(&group)
        .bind(&channel)
        .bind(&roles)
        .execute(&mut *tx)
        .await?;
    if hidden != was_hidden {
        sqlx::query("UPDATE channels SET hidden = $2, save_turns = COALESCE($3, save_turns) WHERE uid = $1").bind(uid).bind(hidden).bind(book.changed()).execute(&mut *tx).await?;
    }
    book.keep_in_channel(&mut tx, uid).await?;
    tx.commit().await?;
    log::info!("{}: #{channel} in {group} is kept to {} role(s)", who.name, roles.len());
    crate::voice::drop_unseeing(&s, &group, Some((&channel, uid))).await;
    if !changed.is_empty() {
        let role: Option<(uuid::Uuid, String, String, i32, i32, i64)> = crate::db_pool::follow_up(|| {
            sqlx::query_as(
                "SELECT r.id, r.name, r.color, r.perms, r.cooldown, COALESCE((g.save_turns->>'seq')::bigint, 0)
                 FROM roles r JOIN groups g ON g.name = r.group_name WHERE r.group_name = $1 AND r.id = ANY($2) ORDER BY r.created_at, r.name LIMIT 1",
            )
            .bind(&group)
            .bind(&changed)
            .fetch_optional(&s.db)
        })
        .await?;
        if let Some((id, name, color, perms, cooldown, seq)) = role {
            groups::tell(&s, &group, "role", in_seq(role_fact(id, &name, &color, perms, cooldown, true), seq)).await;
        } else {
            groups::tell(&s, &group, "seers", json!({})).await;
        }
    } else if hidden != was_hidden {
        groups::tell(&s, &group, "seers", json!({})).await;
    }
    Ok(Json(json!({ "channel": channel, "roles": roles, "hidden": hidden, "seq": book.seq() })))
}

async fn give_role(
    State(s): State<AppState>,
    Path((group, id)): Path<(String, uuid::Uuid)>,
    Me(me): Me,
    body: Result<Json<NameIn>, JsonRejection>,
) -> Result<StatusCode, ApiError> {
    let who = me.ok_or_else(login)?;
    let Json(body) = body?;
    let group = server(&s.db, &group).await?;
    let me = shaper(&s, who.id, &group).await?;
    let name = target_name(&body.name)?;
    let (user, owner) = member_id(&s.db, &group, &name).await?;
    not_an_owner(&me, owner)?;
    let mut tx = s.db.begin().await?;
    hold_keeps(&mut tx, &group).await?;
    let me = shaper_in(&mut *tx, &s, who.id, &group).await?;
    let role: Option<(String, String, i32)> =
        sqlx::query_as("SELECT name, color, perms FROM roles WHERE id = $1 AND group_name = $2").bind(id).bind(&group).fetch_optional(&mut *tx).await?;
    let Some((role_name, color, perms)) = role else {
        return Err(no_such_role());
    };
    if !me.reaches(perms) {
        return Err(out_of_reach());
    }
    not_an_owner(&me, owns(&mut tx, &group, user).await?.ok_or_else(not_in_the_group)?)?;
    if keeps_unseen(&mut tx, id, who.id, me.admin).await? {
        return Err(keeps_what_you_miss());
    }
    let given = sqlx::query("INSERT INTO role_members (role_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING").bind(id).bind(user).execute(&mut *tx).await?;
    tx.commit().await?;
    if given.rows_affected() > 0 {
        groups::tell(&s, &group, "held", json!({ "who": name, "role": { "id": id, "name": role_name, "color": color } })).await;
    }
    Ok(StatusCode::NO_CONTENT)
}

async fn take_role(State(s): State<AppState>, Path((group, id, name)): Path<(String, uuid::Uuid, String)>, Me(me): Me) -> Result<StatusCode, ApiError> {
    let who = me.ok_or_else(login)?;
    let group = server(&s.db, &group).await?;
    let me = shaper(&s, who.id, &group).await?;
    let name = name.trim().to_lowercase();
    let (user, owner) = member_id(&s.db, &group, &name).await?;
    not_an_owner(&me, owner)?;
    if !me.reaches(role_perms(&s.db, &group, id).await?) {
        return Err(out_of_reach());
    }
    let taken = sqlx::query("DELETE FROM role_members WHERE role_id = $1 AND user_id = $2").bind(id).bind(user).execute(&s.db).await?;
    if taken.rows_affected() > 0 {
        groups::tell_also(&s, &group, "unheld", json!({ "who": name, "id": id }), std::slice::from_ref(&name)).await;
        crate::voice::drop_unseeing(&s, &group, None).await;
    }
    Ok(StatusCode::NO_CONTENT)
}

async fn grant_owner(
    State(s): State<AppState>,
    Path(group): Path<String>,
    Me(me): Me,
    body: Result<Json<NameIn>, JsonRejection>,
) -> Result<StatusCode, ApiError> {
    let who = me.ok_or_else(login)?;
    let Json(body) = body?;
    let group = server(&s.db, &group).await?;
    if !is_owner(&s.db, who.id, &group).await? {
        return Err(not_yours_to_name());
    }
    let name = target_name(&body.name)?;
    let (user, already) = member_id(&s.db, &group, &name).await?;
    if already {
        return Ok(StatusCode::NO_CONTENT);
    }
    let Some(freed) = name_owner(&s.db, &group, who.id, (user, &name), s.groups_per_owner).await? else {
        return Ok(StatusCode::NO_CONTENT);
    };
    log::info!("{}: named {name} an owner of {group}", who.name);
    groups::tell(&s, &group, "owner", json!({ "who": name, "owner": true })).await;
    if freed {
        tell_lifted(&s, &group, &name).await;
    }
    Ok(StatusCode::NO_CONTENT)
}

async fn owns(tx: &mut sqlx::PgConnection, group: &str, user: uuid::Uuid) -> Result<Option<bool>, sqlx::Error> {
    sqlx::query_scalar("SELECT owner FROM memberships WHERE user_id = $1 AND group_name = $2").bind(user).bind(group).fetch_optional(&mut *tx).await
}

fn owner_already(name: &str) -> ApiError {
    ApiError::new(StatusCode::CONFLICT, format!("{name} is an owner already"))
}

fn not_yours_to_hand_on() -> ApiError {
    ApiError::new(StatusCode::FORBIDDEN, "only an owner hands the group on")
}

fn not_yours_to_name() -> ApiError {
    ApiError::new(StatusCode::FORBIDDEN, "only an owner can name another owner")
}

async fn may_own_more(tx: &mut sqlx::PgConnection, (user, name): (uuid::Uuid, &str), per_owner: i64) -> Result<(), ApiError> {
    let cap = groups::owner_cap(&mut *tx, user, per_owner).await?;
    if groups::groups_owned(&mut *tx, user).await? >= cap {
        return Err(ApiError::new(StatusCode::FORBIDDEN, format!("{name} owns {}", groups::owned_cap_words(cap))));
    }
    Ok(())
}

async fn end_timeout(tx: &mut sqlx::PgConnection, group: &str, user: uuid::Uuid) -> Result<bool, sqlx::Error> {
    let ended = sqlx::query("DELETE FROM timeouts WHERE group_name = $1 AND user_id = $2 AND until > now()").bind(group).bind(user).execute(&mut *tx).await?;
    Ok(ended.rows_affected() > 0)
}

async fn tell_lifted(s: &AppState, group: &str, name: &str) {
    groups::tell(s, group, "timeout", json!({ "who": name, "until": Value::Null })).await;
}

async fn name_owner(db: &sqlx::PgPool, group: &str, by: uuid::Uuid, (user, name): (uuid::Uuid, &str), per_owner: i64) -> Result<Option<bool>, ApiError> {
    let mut tx = db.begin().await?;
    groups::hold_memberships(&mut tx, user).await?;
    hold_keeps(&mut tx, group).await?;
    if owns(&mut tx, group, by).await? != Some(true) {
        return Err(not_yours_to_name());
    }
    if owns(&mut tx, group, user).await?.ok_or_else(not_in_the_group)? {
        return Ok(None);
    }
    may_own_more(&mut tx, (user, name), per_owner).await?;
    let named = sqlx::query("UPDATE memberships SET owner = true WHERE user_id = $1 AND group_name = $2").bind(user).bind(group).execute(&mut *tx).await?;
    if named.rows_affected() == 0 {
        return Err(not_in_the_group());
    }
    let freed = end_timeout(&mut tx, group, user).await?;
    tx.commit().await?;
    Ok(Some(freed))
}

async fn hand_over(db: &sqlx::PgPool, group: &str, from: uuid::Uuid, (to, name): (uuid::Uuid, &str), per_owner: i64) -> Result<bool, ApiError> {
    let mut tx = db.begin().await?;
    groups::hold_memberships(&mut tx, to).await?;
    hold_keeps(&mut tx, group).await?;
    if owns(&mut tx, group, from).await? != Some(true) {
        return Err(not_yours_to_hand_on());
    }
    match owns(&mut tx, group, to).await? {
        None => return Err(not_in_the_group()),
        Some(true) => return Err(owner_already(name)),
        Some(false) => {}
    }
    may_own_more(&mut tx, (to, name), per_owner).await?;
    for (user, owner, gone) in [(to, true, not_in_the_group()), (from, false, not_yours_to_hand_on())] {
        let changed = sqlx::query("UPDATE memberships SET owner = $3 WHERE user_id = $1 AND group_name = $2").bind(user).bind(group).bind(owner).execute(&mut *tx).await?;
        if changed.rows_affected() == 0 {
            return Err(gone);
        }
    }
    let freed = end_timeout(&mut tx, group, to).await?;
    tx.commit().await?;
    Ok(freed)
}

async fn transfer_ownership(
    State(s): State<AppState>,
    Path(group): Path<String>,
    Me(me): Me,
    body: Result<Json<NameIn>, JsonRejection>,
) -> Result<StatusCode, ApiError> {
    let who = me.ok_or_else(login)?;
    let Json(body) = body?;
    let group = server(&s.db, &group).await?;
    if !is_owner(&s.db, who.id, &group).await? {
        return Err(not_yours_to_hand_on());
    }
    let name = target_name(&body.name)?;
    if name == who.name {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "that is you"));
    }
    let (user, already) = member_id(&s.db, &group, &name).await?;
    if already {
        return Err(owner_already(&name));
    }
    let freed = hand_over(&s.db, &group, who.id, (user, &name), s.groups_per_owner).await?;
    log::info!("{}: handed {group} on to {name}", who.name);
    groups::tell(&s, &group, "owner", json!({ "who": name, "owner": true })).await;
    groups::tell(&s, &group, "owner", json!({ "who": who.name, "owner": false })).await;
    if freed {
        tell_lifted(&s, &group, &name).await;
    }
    crate::voice::drop_unseeing(&s, &group, None).await;
    Ok(StatusCode::NO_CONTENT)
}

async fn rename_owner_role(State(s): State<AppState>, Path(group): Path<String>, Me(me): Me, body: Result<Json<OwnerRoleIn>, JsonRejection>) -> ApiResult {
    let who = me.ok_or_else(login)?;
    let Json(body) = body?;
    let group = server(&s.db, &group).await?;
    if !is_owner(&s.db, who.id, &group).await? && !s.admins.iter().any(|a| a.id == who.id) {
        return Err(ApiError::new(StatusCode::FORBIDDEN, "only an owner names the owner role"));
    }
    let name = role_name(&body.name)?;
    let taken: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM roles WHERE group_name = $1 AND lower(name) = lower($2))")
        .bind(&group)
        .bind(&name)
        .fetch_one(&s.db)
        .await?;
    if taken {
        return Err(name_taken());
    }
    let mut tx = s.db.begin().await?;
    let mut book = save_turns::of_group(&mut tx, &group).await?;
    let now = owner_role_of(&mut *tx, &group).await?;
    let way = book.asks("owner_role", save_turns::by(who.id, &body.turn), save_turns::now_is(now == name));
    if way == Way::Write {
        sqlx::query("UPDATE groups SET owner_role = $2, save_turns = COALESCE($3, save_turns) WHERE name = $1").bind(&group).bind(&name).bind(book.changed()).execute(&mut *tx).await?;
        log::info!("{}: the owner role of {group} is {name}", who.name);
    }
    end_turn(&s, tx, &group, book, way, "owner_role", json!({ "name": name })).await
}

async fn revoke_owner(State(s): State<AppState>, Path((group, name)): Path<(String, String)>, Me(me): Me) -> Result<StatusCode, ApiError> {
    let who = me.ok_or_else(login)?;
    let group = server(&s.db, &group).await?;
    if !is_owner(&s.db, who.id, &group).await? {
        return Err(ApiError::new(StatusCode::FORBIDDEN, "only an owner can name another owner"));
    }
    let name = name.trim().to_lowercase();
    let (user, owner) = member_id(&s.db, &group, &name).await?;
    if !owner {
        return Ok(StatusCode::NO_CONTENT);
    }
    if !unseat_owner(&s.db, &group, user).await? {
        return Err(ApiError::new(StatusCode::FORBIDDEN, "a group keeps one owner"));
    }
    log::info!("{}: {name} is no longer an owner of {group}", who.name);
    groups::tell(&s, &group, "owner", json!({ "who": name, "owner": false })).await;
    crate::voice::drop_unseeing(&s, &group, None).await;
    Ok(StatusCode::NO_CONTENT)
}

const MEMBERS_PAGE_MAX: i64 = 100;
const MEMBERS_PAGE_DEFAULT: i64 = 50;

struct Page {
    limit: i64,
    after: Option<Cursor>,
    q: Option<String>,
}

struct Cursor {
    owner: bool,
    joined: i64,
    name: String,
}

impl Cursor {
    fn text(&self) -> String {
        format!("{}.{}.{}", u8::from(self.owner), self.joined, self.name)
    }

    fn read(raw: &str) -> Result<Cursor, ApiError> {
        let bad = || ApiError::new(StatusCode::BAD_REQUEST, "bad cursor");
        let mut parts = raw.splitn(3, '.');
        let owner = match parts.next() {
            Some("1") => true,
            Some("0") => false,
            _ => return Err(bad()),
        };
        let joined = parts.next().and_then(|j| j.parse::<i64>().ok()).ok_or_else(bad)?;
        let name = parts.next().filter(|n| !n.is_empty()).ok_or_else(bad)?.to_owned();
        Ok(Cursor { owner, joined, name })
    }
}

#[derive(Deserialize)]
pub(crate) struct RoomQuery {
    roster: Option<i64>,
}

#[derive(Deserialize)]
struct MembersQuery {
    limit: Option<i64>,
    after: Option<String>,
    q: Option<String>,
}

fn page_of(limit: Option<i64>, after: Option<&str>, q: Option<&str>) -> Result<Option<Page>, ApiError> {
    let q = q.map(str::trim).filter(|w| !w.is_empty()).map(str::to_lowercase);
    if let Some(q) = &q {
        if q.chars().count() > crate::history::SEARCH_CHARS {
            return Err(ApiError::new(StatusCode::BAD_REQUEST, format!("search: {} characters at most", crate::history::SEARCH_CHARS)));
        }
        if q.chars().any(char::is_control) {
            return Err(ApiError::new(StatusCode::BAD_REQUEST, "bad search"));
        }
    }
    if limit.is_none() && after.is_none() && q.is_none() {
        return Ok(None);
    }
    let after = after.map(Cursor::read).transpose()?;
    Ok(Some(Page { limit: limit.unwrap_or(MEMBERS_PAGE_DEFAULT).clamp(1, MEMBERS_PAGE_MAX), after, q }))
}

fn like_pattern(words: &str) -> String {
    let mut out = String::from("%");
    for c in words.chars() {
        if matches!(c, '%' | '_' | '\\') {
            out.push('\\');
        }
        out.push(c);
    }
    out.push('%');
    out
}

async fn members_of(db: &mut sqlx::PgConnection, group: &str, order: &str, page: Option<&Page>) -> Result<(Vec<Value>, Option<String>), sqlx::Error> {
    members_where(db, group, order, page, None).await
}

macro_rules! member_rows_sql {
    ($columns:expr, $more:literal, $only:literal) => {
        concat!(
            "SELECT x.name, x.owner, x.avatar, x.joined, x.timeout, x.j",
            $columns,
            " FROM (
             SELECT u.name, m.owner, (EXTRACT(EPOCH FROM u.avatar_at))::bigint AS avatar, (EXTRACT(EPOCH FROM m.joined_at))::bigint AS joined,
                    (SELECT (EXTRACT(EPOCH FROM t.until))::bigint FROM timeouts t WHERE t.group_name = m.group_name AND t.user_id = m.user_id AND t.until > now()) AS timeout,
                    (EXTRACT(EPOCH FROM m.joined_at) * 1000000)::bigint AS j",
            $more,
            " FROM memberships m JOIN users u ON u.id = m.user_id
             WHERE m.group_name = $1
               AND ($9::text IS NULL OR ",
            $only,
            ")
               AND ($7::text IS NULL OR u.name ILIKE $7 OR EXISTS (
                    SELECT 1 FROM role_members rm JOIN roles r ON r.id = rm.role_id
                    WHERE rm.user_id = m.user_id AND r.group_name = m.group_name AND r.name ILIKE $7))
         ) x
         WHERE NOT $3 OR owner < $4 OR (owner = $4 AND CASE
                   WHEN $2 = 'newest' THEN j < $5 OR (j = $5 AND name > $6)
                   WHEN $2 = 'oldest' THEN j > $5 OR (j = $5 AND name > $6)
                   ELSE name > $6 END)
         ORDER BY owner DESC,
                  CASE WHEN $2 = 'newest' THEN j END DESC,
                  CASE WHEN $2 = 'oldest' THEN j END ASC,
                  name
         LIMIT $8"
        )
    };
}

const MEMBERS_PAGE: &str = concat!(
    "SELECT x.name, x.owner, x.avatar, x.joined, x.timeout, x.j, ",
    crate::about_blocks::has_page_sql!("u"),
    " FROM (",
    member_rows_sql!("", "", "u.name = $9"),
    ") x JOIN users u ON u.name = x.name
     ORDER BY x.owner DESC,
              CASE WHEN $2 = 'newest' THEN x.j END DESC,
              CASE WHEN $2 = 'oldest' THEN x.j END ASC,
              x.name",
);

const MEMBERS_ALL: &str = member_rows_sql!(
    concat!(", ", crate::about_blocks::has_page_sql!("x")),
    ", u.password_hash, u.about_published, u.socials",
    "m.user_id = (SELECT id FROM users WHERE name = $9)"
);

async fn members_where(db: &mut sqlx::PgConnection, group: &str, order: &str, page: Option<&Page>, only: Option<&str>) -> Result<(Vec<Value>, Option<String>), sqlx::Error> {
    let after = page.and_then(|p| p.after.as_ref());
    let sql = if page.is_some() { MEMBERS_PAGE } else { MEMBERS_ALL };
    #[allow(clippy::type_complexity)]
    let mut rows: Vec<(String, bool, Option<i64>, i64, Option<i64>, i64, bool)> = sqlx::query_as(sql)
        .bind(group)
        .bind(order)
        .bind(after.is_some())
        .bind(after.is_some_and(|c| c.owner))
        .bind(after.map_or(0, |c| c.joined))
        .bind(after.map_or("", |c| c.name.as_str()))
        .bind(page.and_then(|p| p.q.as_deref()).map(like_pattern))
        .bind(page.map_or(i64::MAX, |p| p.limit + 1))
        .bind(only)
        .fetch_all(&mut *db)
        .await?;
    let next = match page {
        Some(p) if rows.len() as i64 > p.limit => {
            rows.truncate(p.limit as usize);
            rows.last().map(|(name, owner, _, _, _, j, _)| Cursor { owner: *owner, joined: *j, name: name.clone() }.text())
        }
        _ => None,
    };
    let names: Vec<String> = rows.iter().map(|row| row.0.clone()).collect();
    let roles: Vec<(String, uuid::Uuid, String, String)> = sqlx::query_as(
        "SELECT u.name, r.id, r.name, r.color FROM role_members rm
         JOIN roles r ON r.id = rm.role_id
         JOIN users u ON u.id = rm.user_id
         WHERE r.group_name = $1 AND u.name = ANY($2) ORDER BY r.created_at, r.name",
    )
    .bind(group)
    .bind(&names)
    .fetch_all(&mut *db)
    .await?;
    let out = rows.into_iter().map(|(name, owner, avatar, joined, timeout, _, has_page)| {
        let mine: Vec<Value> = roles
            .iter()
            .filter(|(n, _, _, _)| n == &name)
            .map(|(_, id, role, color)| json!({ "id": id, "name": role, "color": color }))
            .collect();
        json!({ "name": name, "owner": owner, "avatar": avatar, "joined": joined, "roles": mine, "timeout": timeout, "has_page": has_page })
    });
    Ok((out.collect(), next))
}

async fn list_members(State(s): State<AppState>, Path(group): Path<String>, Query(q): Query<MembersQuery>, Me(me): Me) -> ApiResult {
    let group = server(&s.db, &group).await?;
    let page = page_of(q.limit, q.after.as_deref(), q.q.as_deref())?;
    let (public, adult, order): (bool, bool, String) =
        sqlx::query_as("SELECT public, adult_content, member_order FROM groups WHERE name = $1").bind(&group).fetch_one(&s.db).await?;
    if !crate::moderate::roster_public(public, adult) {
        let who = me.as_ref().ok_or_else(login)?;
        if !groups::member(&s.db, who.id, &group).await? && !s.admins.iter().any(|a| a.id == who.id) {
            return Err(ApiError::new(StatusCode::FORBIDDEN, "join the group first"));
        }
    }
    let (mut members, next) = members_of(&mut *s.db.acquire().await?, &group, &order, page.as_ref()).await?;
    let moderates = match &me {
        Some(who) => allows(&s, who.id, &group, MODERATE).await?,
        None => false,
    };
    let alts = if moderates {
        let names: Vec<String> = members.iter().filter_map(|m| m["name"].as_str().map(str::to_owned)).collect();
        crate::ip_bans::possible_alts(&s.db, &group, &names).await?
    } else {
        Default::default()
    };
    crate::ip_bans::flag_alts(&mut members, &alts);
    Ok(Json(match page {
        Some(_) => json!({ "members": members, "next": next }),
        None => Value::Array(members),
    }))
}

pub(crate) async fn drop_roles<'e>(db: impl sqlx::PgExecutor<'e>, group: &str, user: uuid::Uuid) -> Result<(), sqlx::Error> {
    sqlx::query("DELETE FROM role_members WHERE user_id = $1 AND role_id IN (SELECT id FROM roles WHERE group_name = $2)")
        .bind(user)
        .bind(group)
        .execute(db)
        .await?;
    Ok(())
}

type Removed = (bool, Option<i64>);

async fn put_out(db: &sqlx::PgPool, group: &str, user: uuid::Uuid, by: Option<uuid::Uuid>) -> Result<Option<Removed>, sqlx::Error> {
    let mut tx = db.begin().await?;
    hold_keeps(&mut tx, group).await?;
    let removed = put_out_in(&mut tx, group, user, by).await?;
    tx.commit().await?;
    Ok(removed)
}

async fn spares(tx: &mut sqlx::PgConnection, group: &str, user: uuid::Uuid, by: Option<uuid::Uuid>) -> Result<bool, sqlx::Error> {
    if owns(&mut *tx, group, user).await? != Some(true) {
        return Ok(false);
    }
    Ok(match by {
        Some(by) if by != user => owns(&mut *tx, group, by).await? != Some(true),
        _ => true,
    })
}

async fn put_out_in(tx: &mut sqlx::Transaction<'_, sqlx::Postgres>, group: &str, user: uuid::Uuid, by: Option<uuid::Uuid>) -> Result<Option<Removed>, sqlx::Error> {
    if spares(&mut *tx, group, user, by).await? {
        return Ok(None);
    }
    let removed = crate::shield_groups::remove_in(tx, user, group).await?;
    drop_roles(&mut **tx, group, user).await?;
    Ok(Some(removed))
}

async fn kick(State(s): State<AppState>, Path(group): Path<String>, Me(me): Me, body: Result<Json<NameIn>, JsonRejection>) -> Result<StatusCode, ApiError> {
    let who = me.ok_or_else(login)?;
    let Json(body) = body?;
    let group = server(&s.db, &group).await?;
    need(&s, who.id, &group, KICK).await?;
    let name = target_name(&body.name)?;
    if name == who.name {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "leave, instead of kicking yourself"));
    }
    let (user, owner) = member_id(&s.db, &group, &name).await?;
    if owner && !is_owner(&s.db, who.id, &group).await? {
        return Err(an_owner_stays());
    }
    let Some((gone, rotate)) = put_out(&s.db, &group, user, Some(who.id)).await? else { return Err(an_owner_stays()) };
    let members = groups::member_count(&s.db, &group).await?;
    let to = if gone { std::slice::from_ref(&name) } else { &[] };
    groups::tell_also(&s, &group, "left", json!({ "who": name, "by": "kick", "members": members }), to).await;
    crate::shield_groups::tell_rotate(&s, &group, "remove", rotate).await;
    crate::voice::drop_from_voice(&s, &group, user).await;
    if let Err(e) = crate::db_pool::follow_up(|| groups::delete_if_empty(&s, &group)).await {
        log::warn!("{group}: not deleted if it is empty: {e}");
    }
    log::info!("{}: kicked {name} from {group}", who.name);
    Ok(StatusCode::NO_CONTENT)
}

fn no_timeout_for_an_owner() -> ApiError {
    ApiError::new(StatusCode::FORBIDDEN, "an owner is not timed out by a role")
}

async fn timeout(State(s): State<AppState>, Path(group): Path<String>, Me(me): Me, body: Result<Json<TimeoutIn>, JsonRejection>) -> Result<StatusCode, ApiError> {
    let who = me.ok_or_else(login)?;
    let Json(body) = body?;
    let group = server(&s.db, &group).await?;
    need(&s, who.id, &group, KICK).await?;
    let name = target_name(&body.name)?;
    if name == who.name {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "you can't time yourself out"));
    }
    if !(MIN_TIMEOUT_SECS..=MAX_TIMEOUT_SECS).contains(&body.seconds) {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, format!("time out: {MIN_TIMEOUT_SECS} seconds to a week")));
    }
    let (user, owner) = member_id(&s.db, &group, &name).await?;
    if owner && !is_owner(&s.db, who.id, &group).await? {
        return Err(no_timeout_for_an_owner());
    }
    let reason = groups::clean_about(&body.reason);
    if time_out(&s.db, &s.redis, &group, (user, &name), body.seconds, Some(who.id), &reason).await?.is_none() {
        return Err(no_timeout_for_an_owner());
    }
    log::info!("{}: timed {name} out of {group} for {}s", who.name, body.seconds);
    crate::voice::drop_from_voice(&s, &group, user).await;
    Ok(StatusCode::NO_CONTENT)
}

pub(crate) async fn time_out(
    db: &sqlx::PgPool,
    redis: &crate::timings::Redis,
    group: &str,
    (user, name): (uuid::Uuid, &str),
    seconds: i64,
    by: Option<uuid::Uuid>,
    reason: &str,
) -> Result<Option<i64>, sqlx::Error> {
    sqlx::query("DELETE FROM timeouts WHERE group_name = $1 AND until < now()").bind(group).execute(db).await?;
    let mut tx = db.begin().await?;
    groups::hold_memberships(&mut tx, user).await?;
    hold_keeps(&mut tx, group).await?;
    sqlx::query("SELECT 1 FROM users WHERE id = $1 OR id = $2 ORDER BY id FOR KEY SHARE").bind(user).bind(by).execute(&mut *tx).await?;
    if spares(&mut tx, group, user, by).await? {
        return Ok(None);
    }
    let (until, wait): (i64, i64) = sqlx::query_as(
        "INSERT INTO timeouts (group_name, user_id, until, by_id, reason) VALUES ($1, $2, now() + make_interval(secs => $3), $4, $5)
         ON CONFLICT (group_name, user_id) DO UPDATE SET (until, by_id, reason) = (
             SELECT CASE WHEN held THEN timeouts.until ELSE EXCLUDED.until END,
                    CASE WHEN held THEN timeouts.by_id ELSE EXCLUDED.by_id END,
                    CASE WHEN held THEN timeouts.reason ELSE EXCLUDED.reason END
             FROM (SELECT $4::uuid IS NULL AND timeouts.until > EXCLUDED.until AS held) longer
         )
         RETURNING (EXTRACT(EPOCH FROM until))::bigint, (EXTRACT(EPOCH FROM until - now()) * 1000)::bigint",
    )
    .bind(group)
    .bind(user)
    .bind(seconds as f64)
    .bind(by)
    .bind(reason)
    .fetch_one(&mut *tx)
    .await?;
    tx.commit().await?;
    crate::presence::publish_group(&mut redis.clone(), group, "timeout", &json!({ "who": name, "until": until })).await;
    Ok(Some(wait))
}

async fn lift_timeout(State(s): State<AppState>, Path((group, name)): Path<(String, String)>, Me(me): Me) -> Result<StatusCode, ApiError> {
    let who = me.ok_or_else(login)?;
    let group = server(&s.db, &group).await?;
    need(&s, who.id, &group, KICK).await?;
    let name = name.trim().to_lowercase();
    let user = account(&s.db, &name).await?;
    if user == who.id {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "you can't lift your own timeout"));
    }
    let admin = s.admins.iter().any(|a| a.id == who.id);
    if !admin && is_owner(&s.db, user, &group).await? && !is_owner(&s.db, who.id, &group).await? {
        return Err(ApiError::new(StatusCode::FORBIDDEN, "only an owner lifts an owner's timeout"));
    }
    let lifted = sqlx::query("DELETE FROM timeouts WHERE group_name = $1 AND user_id = $2").bind(&group).bind(user).execute(&s.db).await?;
    if lifted.rows_affected() > 0 {
        log::info!("{}: lifted the timeout on {name} in {group}", who.name);
        tell_lifted(&s, &group, &name).await;
    }
    Ok(StatusCode::NO_CONTENT)
}

fn after_user(page: &mod_pages::Page) -> Result<(Option<DateTime<Utc>>, Option<uuid::Uuid>), ApiError> {
    match &page.after {
        Some(c) => Ok((Some(c.at()?), Some(c.user()?))),
        None => Ok((None, None)),
    }
}

async fn timeouts_page(db: &sqlx::PgPool, group: &str, page: &mod_pages::Page) -> Result<Value, ApiError> {
    let pattern = page.q.as_deref().map(mod_pages::like);
    let (at, key) = after_user(page)?;
    #[allow(clippy::type_complexity)]
    let mut rows: Vec<(String, Option<i64>, i64, String, Option<String>, bool, DateTime<Utc>, uuid::Uuid)> = sqlx::query_as(
        "SELECT u.name, (EXTRACT(EPOCH FROM u.avatar_at))::bigint, (EXTRACT(EPOCH FROM t.until))::bigint, t.reason, b.name,
                EXISTS (SELECT 1 FROM memberships m WHERE m.group_name = t.group_name AND m.user_id = t.user_id),
                t.created_at, t.user_id
         FROM timeouts t JOIN users u ON u.id = t.user_id LEFT JOIN users b ON b.id = t.by_id
         WHERE t.group_name = $1 AND t.until > now()
           AND ($2::text IS NULL OR u.name ILIKE $2 ESCAPE '\\')
           AND ($3::timestamptz IS NULL OR (t.created_at, t.user_id) < ($3, $4::uuid))
         ORDER BY t.created_at DESC, t.user_id DESC
         LIMIT $5",
    )
    .bind(group)
    .bind(&pattern)
    .bind(at)
    .bind(key)
    .bind(page.limit + 1)
    .fetch_all(db)
    .await?;
    let total: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM timeouts t JOIN users u ON u.id = t.user_id
         WHERE t.group_name = $1 AND t.until > now() AND ($2::text IS NULL OR u.name ILIKE $2 ESCAPE '\\')",
    )
    .bind(group)
    .bind(&pattern)
    .fetch_one(db)
    .await?;
    let next = mod_pages::cut(&mut rows, page.limit, |r| mod_pages::Cursor::of(r.6, r.7.to_string()));
    let items = rows
        .into_iter()
        .map(|(name, avatar, until, reason, by, member, created_at, _)| {
            json!({ "name": name, "avatar": avatar, "until": until, "reason": reason, "by": by, "member": member, "created_at": created_at.timestamp() })
        })
        .collect();
    Ok(mod_pages::reply(items, next, total))
}

async fn list_timeouts(State(s): State<AppState>, Path(group): Path<String>, Query(q): Query<mod_pages::ListQuery>, Me(me): Me) -> ApiResult {
    let who = me.ok_or_else(login)?;
    let group = server(&s.db, &group).await?;
    need(&s, who.id, &group, KICK).await?;
    let page = mod_pages::page(&q)?;
    Ok(Json(timeouts_page(&s.db, &group, &page).await?))
}

async fn ban(State(s): State<AppState>, Path(group): Path<String>, Me(me): Me, body: Result<Json<BanIn>, JsonRejection>) -> Result<StatusCode, ApiError> {
    let who = me.ok_or_else(login)?;
    let Json(body) = body?;
    let group = server(&s.db, &group).await?;
    need(&s, who.id, &group, BAN).await?;
    let name = target_name(&body.name)?;
    if name == who.name {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "you can't ban yourself"));
    }
    let user = account(&s.db, &name).await?;
    let owner = is_owner(&s.db, user, &group).await?;
    if owner && !is_owner(&s.db, who.id, &group).await? {
        return Err(an_owner_stays());
    }
    let reason = groups::clean_about(&body.reason);
    match put_ban_in_turn(&s.db, &s.redis, &group, (user, &name), Some(who.id), &reason, save_turns::by(who.id, &body.turn)).await? {
        Put::Banned => {}
        Put::Owner => return Err(an_owner_stays()),
        Put::Left => return Err(save_turns::left()),
    }
    crate::voice::drop_from_voice(&s, &group, user).await;
    if let Err(e) = crate::db_pool::follow_up(|| groups::delete_if_empty(&s, &group)).await {
        log::warn!("{group}: not deleted if it is empty: {e}");
    }
    log::info!("{}: banned {name} from {group}", who.name);
    Ok(StatusCode::NO_CONTENT)
}

pub(crate) async fn put_ban(
    db: &sqlx::PgPool,
    redis: &crate::timings::Redis,
    group: &str,
    (user, name): (uuid::Uuid, &str),
    by: Option<uuid::Uuid>,
    reason: &str,
) -> Result<bool, sqlx::Error> {
    Ok(put_ban_in_turn(db, redis, group, (user, name), by, reason, None).await? != Put::Owner)
}

#[derive(PartialEq, Eq)]
enum Put {
    Banned,
    Left,
    Owner,
}

async fn put_ban_in_turn(
    db: &sqlx::PgPool,
    redis: &crate::timings::Redis,
    group: &str,
    (user, name): (uuid::Uuid, &str),
    by: Option<uuid::Uuid>,
    reason: &str,
    turn: save_turns::By<'_>,
) -> Result<Put, sqlx::Error> {
    let mut tx = db.begin().await?;
    groups::hold_memberships(&mut tx, user).await?;
    hold_keeps(&mut tx, group).await?;
    let (mut seq, mut stored) = (None, false);
    if by.is_some() {
        let now: Option<String> = sqlx::query_scalar("SELECT reason FROM bans WHERE group_name = $1 AND user_id = $2").bind(group).bind(user).fetch_optional(&mut *tx).await?;
        let mut book = save_turns::of_group(&mut tx, group).await?;
        let way = book.asks(&ban_field(user), turn, save_turns::now_is(now.as_deref() == Some(reason)));
        book.keep_in_group(&mut tx, group).await?;
        if way == Way::Left {
            tx.commit().await?;
            return Ok(Put::Left);
        }
        stored = way == Way::Stored;
        seq = Some(book.seq());
    }
    sqlx::query("SELECT 1 FROM users WHERE id = $1 OR id = $2 ORDER BY id FOR KEY SHARE").bind(user).bind(by).execute(&mut *tx).await?;
    let Some((gone, rotate)) = put_out_in(&mut tx, group, user, by).await? else { return Ok(Put::Owner) };
    sqlx::query("DELETE FROM group_join_requests WHERE group_name = $1 AND user_id = $2").bind(group).bind(user).execute(&mut *tx).await?;
    if !stored {
        sqlx::query(
            "INSERT INTO bans (group_name, user_id, by_id, reason) VALUES ($1, $2, $3, $4)
             ON CONFLICT (group_name, user_id) DO UPDATE SET by_id = $3, reason = $4, banned_at = now()",
        )
        .bind(group)
        .bind(user)
        .bind(by)
        .bind(reason)
        .execute(&mut *tx)
        .await?;
        crate::ip_bans::ban_nets(&mut tx, group, user, by).await?;
    }
    tx.commit().await?;
    let members = groups::member_count(db, group).await?;
    let mut r = redis.clone();
    let to: Vec<String> = gone.then(|| name.to_owned()).into_iter().collect();
    let fact = json!({ "who": name, "reason": reason, "members": members });
    let fact = match seq {
        Some(seq) => in_seq(fact, seq),
        None => fact,
    };
    crate::presence::publish_group_and_tell(&mut r, group, "banned", &fact, &to).await;
    crate::shield_groups::tell_rotate_on(&mut r, group, "ban", rotate).await;
    Ok(Put::Banned)
}

fn ban_field(user: uuid::Uuid) -> String {
    format!("ban:{user}")
}

async fn ban_count<'e>(db: impl sqlx::PgExecutor<'e>, group: &str) -> Result<i64, sqlx::Error> {
    sqlx::query_scalar("SELECT count(*) FROM bans WHERE group_name = $1").bind(group).fetch_one(db).await
}

async fn bans_page(db: &sqlx::PgPool, group: &str, page: &mod_pages::Page) -> Result<Value, ApiError> {
    let pattern = page.q.as_deref().map(mod_pages::like);
    let (at, key) = after_user(page)?;
    #[allow(clippy::type_complexity)]
    let mut rows: Vec<(String, Option<i64>, String, DateTime<Utc>, Option<String>, uuid::Uuid)> = sqlx::query_as(
        "SELECT u.name, (EXTRACT(EPOCH FROM u.avatar_at))::bigint, b.reason, b.banned_at, w.name, b.user_id
         FROM bans b JOIN users u ON u.id = b.user_id LEFT JOIN users w ON w.id = b.by_id
         WHERE b.group_name = $1
           AND ($2::text IS NULL OR u.name ILIKE $2 ESCAPE '\\')
           AND ($3::timestamptz IS NULL OR (b.banned_at, b.user_id) < ($3, $4::uuid))
         ORDER BY b.banned_at DESC, b.user_id DESC
         LIMIT $5",
    )
    .bind(group)
    .bind(&pattern)
    .bind(at)
    .bind(key)
    .bind(page.limit + 1)
    .fetch_all(db)
    .await?;
    let total: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM bans b JOIN users u ON u.id = b.user_id
         WHERE b.group_name = $1 AND ($2::text IS NULL OR u.name ILIKE $2 ESCAPE '\\')",
    )
    .bind(group)
    .bind(&pattern)
    .fetch_one(db)
    .await?;
    let next = mod_pages::cut(&mut rows, page.limit, |r| mod_pages::Cursor::of(r.3, r.5.to_string()));
    let names: Vec<String> = rows.iter().map(|r| r.0.clone()).collect();
    let mut items: Vec<Value> = rows
        .into_iter()
        .map(|(name, avatar, reason, banned_at, by, _)| {
            json!({ "name": name, "avatar": avatar, "reason": reason, "banned_at": banned_at.timestamp(), "by": by })
        })
        .collect();
    crate::ip_bans::flag_alts(&mut items, &crate::ip_bans::possible_alts(db, group, &names).await?);
    Ok(mod_pages::reply(items, next, total))
}

async fn list_bans(State(s): State<AppState>, Path(group): Path<String>, Query(q): Query<mod_pages::ListQuery>, Me(me): Me) -> ApiResult {
    let who = me.ok_or_else(login)?;
    let group = server(&s.db, &group).await?;
    need(&s, who.id, &group, BAN).await?;
    let page = mod_pages::page(&q)?;
    Ok(Json(bans_page(&s.db, &group, &page).await?))
}

async fn unban(State(s): State<AppState>, Path((group, name)): Path<(String, String)>, Me(me): Me) -> Result<StatusCode, ApiError> {
    let who = me.ok_or_else(login)?;
    let group = server(&s.db, &group).await?;
    need(&s, who.id, &group, BAN).await?;
    let name = name.trim().to_lowercase();
    let user = account(&s.db, &name).await?;
    let mut tx = s.db.begin().await?;
    let mut book = save_turns::of_group(&mut tx, &group).await?;
    let lifted = sqlx::query("DELETE FROM bans WHERE group_name = $1 AND user_id = $2").bind(&group).bind(user).execute(&mut *tx).await?;
    crate::ip_bans::lift(&mut tx, &group, user, &who.name).await?;
    book.asks(&ban_field(user), None, save_turns::now_is(lifted.rows_affected() == 0));
    book.keep_in_group(&mut tx, &group).await?;
    tx.commit().await?;
    if lifted.rows_affected() > 0 {
        groups::tell(&s, &group, "unbanned", json!({ "who": name, "seq": book.seq() })).await;
    }
    Ok(StatusCode::NO_CONTENT)
}

pub(crate) async fn banned<'e>(db: impl sqlx::PgExecutor<'e>, user: uuid::Uuid, group: &str) -> Result<bool, sqlx::Error> {
    sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM bans WHERE group_name = $1 AND user_id = $2)").bind(group).bind(user).fetch_one(db).await
}

pub(crate) const MODERATE: i32 = KICK | BAN;
const ACTIONS_PER_MINUTE: i64 = 30;
const LOG_PAGE_MAX: i64 = 50;
const LOG_REDIS_SCAN: usize = 500;

pub(crate) fn may_touch(actor: uuid::Uuid, actor_owner: bool, target: uuid::Uuid, target_owner: bool) -> bool {
    actor != target && (!target_owner || actor_owner)
}

fn may_delete(actor: uuid::Uuid, actor_owner: bool, moderates: bool, author: Option<uuid::Uuid>, author_owner: bool) -> bool {
    match author {
        Some(a) if a == actor => true,
        Some(a) => moderates && may_touch(actor, actor_owner, a, author_owner),
        None => moderates,
    }
}

async fn paced(s: &AppState, who: uuid::Uuid) -> Result<(), ApiError> {
    crate::auth::limit(s, &format!("rl:groupmod:{who}"), 60, ACTIONS_PER_MINUTE, "slow down: too many moderation actions").await
}

pub(crate) async fn moderated(s: &AppState, who: &crate::auth::Account, group: &str, bits: i32, raw: &str) -> Result<(uuid::Uuid, String), ApiError> {
    need(s, who.id, group, bits).await?;
    let name = target_name(raw)?;
    if name == who.name {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "not yourself"));
    }
    let (user, owner) = member_id(&s.db, group, &name).await?;
    if !may_touch(who.id, is_owner(&s.db, who.id, group).await?, user, owner) {
        return Err(an_owner_stays());
    }
    paced(s, who.id).await?;
    Ok((user, name))
}

pub(crate) async fn sees_roster(s: &AppState, group: &str, me: Option<&crate::auth::Account>) -> Result<(), ApiError> {
    let (public, adult): (bool, bool) = sqlx::query_as("SELECT public, adult_content FROM groups WHERE name = $1").bind(group).fetch_one(&s.db).await?;
    if crate::moderate::roster_public(public, adult) {
        return Ok(());
    }
    let who = me.ok_or_else(login)?;
    if !groups::member(&s.db, who.id, group).await? && !s.admins.iter().any(|a| a.id == who.id) {
        return Err(ApiError::new(StatusCode::FORBIDDEN, "join the group first"));
    }
    Ok(())
}

async fn one_member(State(s): State<AppState>, Path((group, name)): Path<(String, String)>, Me(me): Me) -> ApiResult {
    let group = server(&s.db, &group).await?;
    sees_roster(&s, &group, me.as_ref()).await?;
    let name = target_name(&name)?;
    let (rows, _) = members_where(&mut *s.db.acquire().await?, &group, "name", None, Some(&name)).await?;
    rows.into_iter().next().map(Json).ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "they are not in the group"))
}

#[derive(Deserialize)]
struct LogQuery {
    before: Option<String>,
    limit: Option<i64>,
}

#[derive(Debug, PartialEq)]
struct LogCursor {
    ms: u64,
    seq: u64,
    channel: String,
}

impl LogCursor {
    fn text(&self) -> String {
        format!("{}-{}.{}", self.ms, self.seq, self.channel)
    }

    fn read(raw: &str) -> Result<LogCursor, ApiError> {
        let bad = || ApiError::new(StatusCode::BAD_REQUEST, "bad cursor");
        let (id, channel) = raw.split_once('.').ok_or_else(bad)?;
        crate::history::stream_id(id).map_err(|_| bad())?;
        if channel.is_empty() {
            return Err(bad());
        }
        let (ms, seq) = crate::socket::id_parts(id);
        Ok(LogCursor { ms, seq, channel: channel.to_owned() })
    }

    fn key(&self) -> (u64, u64, &str) {
        (self.ms, self.seq, self.channel.as_str())
    }
}

fn log_key<'a>(line: &crate::chat::Line, channel: &'a str) -> (u64, u64, &'a str) {
    let (ms, seq) = crate::socket::id_parts(&line.id);
    (ms, seq, channel)
}

fn merge_log(server: &str, found: Vec<(String, crate::chat::Line)>, limit: usize) -> (Vec<(String, crate::chat::Line)>, Option<String>) {
    let prefix = format!("{server}/");
    let mut seen = std::collections::HashSet::new();
    let mut lines: Vec<(String, crate::chat::Line)> = found
        .into_iter()
        .filter_map(|(room, line)| room.strip_prefix(&prefix).map(|c| (c.to_owned(), line)))
        .filter(|(channel, line)| seen.insert((channel.clone(), line.id.clone())))
        .collect();
    lines.sort_by(|(a_ch, a), (b_ch, b)| log_key(b, b_ch).cmp(&log_key(a, a_ch)));
    let next = if lines.len() > limit {
        lines.truncate(limit);
        lines.last().map(|(channel, line)| {
            let (ms, seq) = crate::socket::id_parts(&line.id);
            LogCursor { ms, seq, channel: channel.clone() }.text()
        })
    } else {
        None
    };
    (lines, next)
}

async fn member_messages(State(s): State<AppState>, Path((group, name)): Path<(String, String)>, Query(q): Query<LogQuery>, Me(me): Me) -> ApiResult {
    let who = me.ok_or_else(login)?;
    let group = server(&s.db, &group).await?;
    need(&s, who.id, &group, MODERATE).await?;
    let user = account(&s.db, &target_name(&name)?).await?;
    let limit = q.limit.unwrap_or(LOG_PAGE_MAX).clamp(1, LOG_PAGE_MAX);
    let before = q.before.as_deref().map(LogCursor::read).transpose()?;
    let admin = s.admins.iter().any(|a| a.id == who.id);
    let channels = groups::visible_text_channels(&s.db, &group, Some(who.id), admin).await?;
    let rooms: Vec<String> = channels.iter().map(|c| format!("{group}/{c}")).collect();
    let before_room = before.as_ref().map(|c| format!("{group}/{}", c.channel));
    let pg_before = before.as_ref().zip(before_room.as_deref()).map(|(c, room)| (c.ms as i64, c.seq as i64, room));
    let mut found = crate::history::by_account(&s.db, &rooms, user, pg_before, limit + 1).await?;
    let mut pipe = redis::pipe();
    for room in &rooms {
        pipe.cmd("XREVRANGE").arg(crate::chat::room_key(room)).arg("+").arg("-").arg("COUNT").arg(LOG_REDIS_SCAN);
    }
    let mut r = s.redis.clone();
    let tails: Vec<redis::streams::StreamRangeReply> = pipe.query_async(&mut r).await?;
    let tails = crate::chat::pages_from(&mut r, rooms.iter().map(String::as_str).zip(tails.into_iter().map(|tail| tail.ids)).collect()).await?;
    for ((room, channel), tail) in rooms.iter().zip(&channels).zip(tails) {
        for line in tail {
            if line.user_id != Some(user) || !line.verified {
                continue;
            }
            if before.as_ref().is_some_and(|c| log_key(&line, channel) >= c.key()) {
                continue;
            }
            found.push((room.clone(), line));
        }
    }
    let sealed = if before.is_none() { crate::shield_groups::member_sealed(&s.db, who.id, &group, &channels, user).await? } else { Vec::new() };
    let (mut lines, next) = merge_log(&group, found, limit as usize);
    crate::chat::with_faces(&s.db, lines.iter_mut().map(|(_, line)| line)).await;
    let out: Vec<Value> = lines
        .into_iter()
        .map(|(channel, line)| {
            let mut v = json!(line);
            v["channel"] = json!(channel);
            v
        })
        .collect();
    Ok(Json(json!({ "lines": out, "next": next, "sealed": sealed })))
}

struct Removable {
    group: String,
    channel: String,
    held: crate::set_aside::Held,
    id: String,
    line: crate::chat::Line,
}

async fn removable(s: &AppState, who: &crate::auth::Account, group: &str, channel: &str, id: &str, to: To) -> Result<Removable, ApiError> {
    let (group, channel) = groups::channel_names(group, channel)?;
    let group = server(&s.db, &group).await?;
    let admin = s.admins.iter().any(|a| a.id == who.id);
    let no_channel = || ApiError::new(StatusCode::NOT_FOUND, crate::rt::NO_SUCH_CHANNEL);
    let uid = groups::text_channel_seen(&s.db, &group, &channel, Some(who.id), admin).await?.ok_or_else(no_channel)?;
    let id = crate::history::stream_id(id)?;
    let mut room = format!("{group}/{channel}");
    let mut r = s.redis.clone();
    let line = match crate::history::line_at(&s.db, &mut r, &room, &id).await? {
        Some(line) => line,
        None => {
            let mut held = crate::set_aside::hold(&s.db, uid).await?.ok_or_else(no_channel)?;
            room.clone_from(&held.room);
            let line = crate::history::line_at(&mut *held.tx, &mut r, &room, &id).await?;
            line.ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, crate::chat::NO_SUCH_LINE))?
        }
    };
    if crate::slots::is_preview() && !crate::chat::in_stream(&mut r, &room, &id).await? {
        return Err(ApiError::new(StatusCode::CONFLICT, "only the live site can change this"));
    }
    let author = line.user_id.filter(|_| line.verified);
    let author_owner = match author {
        Some(a) => is_owner(&s.db, a, &group).await?,
        None => false,
    };
    let actor_owner = is_owner(&s.db, who.id, &group).await?;
    let moderates = allows(s, who.id, &group, KICK).await?;
    if !may_delete(who.id, actor_owner, moderates, author, author_owner) {
        return Err(no_power());
    }
    paced(s, who.id).await?;
    let held = crate::set_aside::hold_to(to, &s.db, uid).await?.ok_or_else(no_channel)?;
    let channel = held.room.split_once('/').map_or(channel, |(_, name)| name.to_owned());
    Ok(Removable { group, channel, held, id, line })
}

async fn sealed_touch(s: &AppState, who: &crate::auth::Account, group: &str, channel: &str, id: i64) -> Result<crate::shield_groups::SealedAt, ApiError> {
    let (at, author) = crate::shield_groups::may_touch_sealed(s, who, group, channel, id).await?;
    let author_owner = match author {
        Some(a) => is_owner(&s.db, a, &at.server).await?,
        None => false,
    };
    let actor_owner = is_owner(&s.db, who.id, &at.server).await?;
    let moderates = allows(s, who.id, &at.server, KICK).await?;
    if !may_delete(who.id, actor_owner, moderates, author, author_owner) {
        return Err(no_power());
    }
    paced(s, who.id).await?;
    Ok(at)
}

async fn hide_embed(State(s): State<AppState>, Path((group, channel, id)): Path<(String, String, String)>, Me(me): Me) -> Result<StatusCode, ApiError> {
    let who = me.ok_or_else(login)?;
    if let Some(n) = crate::shield_groups::sealed_id(&id) {
        let at = sealed_touch(&s, &who, &group, &channel, n).await?;
        crate::shield_groups::hide_sealed_embed(&s, &at).await?;
        log::info!("{}: hid the embed on sealed line {id} in #{} of {}", who.name, at.channel, at.server);
        return Ok(StatusCode::NO_CONTENT);
    }
    let Removable { group, channel, held, id, line } = removable(&s, &who, &group, &channel, &id, To::Write).await?;
    crate::unfurl::hide_line(held, &mut s.redis.clone(), &group, &id).await?;
    log::info!("{}: hid the embed on {}'s line {id} in #{channel} of {group}", who.name, line.from);
    Ok(StatusCode::NO_CONTENT)
}

pub(crate) async fn delete_message(State(s): State<AppState>, Path((group, channel, id)): Path<(String, String, String)>, Me(me): Me) -> Result<StatusCode, ApiError> {
    let who = me.ok_or_else(login)?;
    groups::even_if_hung_up(delete_line(s, who, group, channel, id)).await
}

async fn delete_line(s: AppState, who: crate::auth::Account, group: String, channel: String, id: String) -> Result<StatusCode, ApiError> {
    if let Some(n) = crate::shield_groups::sealed_id(&id) {
        let at = sealed_touch(&s, &who, &group, &channel, n).await?;
        crate::shield_groups::unsay(&s, &at).await?;
        log::info!("{}: deleted sealed line {id} in #{} of {}", who.name, at.channel, at.server);
        return Ok(StatusCode::NO_CONTENT);
    }
    let Removable { group, channel, mut held, id, line } = removable(&s, &who, &group, &channel, &id, To::Delete).await?;
    let mut r = s.redis.clone();
    let uid = held.uid;
    let unpinned = sqlx::query("DELETE FROM channel_pins WHERE server = $1 AND channel = $2 AND message_id = $3")
        .bind(&group)
        .bind(&channel)
        .bind(&id)
        .execute(&mut *held.tx)
        .await?;
    crate::reactions::lock_line(&mut held.tx, &format!("{} {id}", held.key)).await?;
    let files = crate::media::line_deleted(&mut held.tx, &group, &held.key, &id, &crate::chat::media_on(&line)).await?;
    let noted = crate::let_go::note_a_group_lines(&mut held.tx, &files).await?;
    let admins: Vec<uuid::Uuid> = s.admins.iter().map(|a| a.id).collect();
    let removed = crate::chat::remove_line(held, &mut r, &id, &admins).await;
    crate::let_go::of_a_group_line(&s, noted).await;
    removed?;
    if unpinned.rows_affected() > 0 {
        groups::tell_channel(&s, &group, uid, "unpin", json!({ "channel": channel, "id": id })).await;
    }
    log::info!("{}: deleted {}'s line {id} in #{channel} of {group}", who.name, line.from);
    Ok(StatusCode::NO_CONTENT)
}

pub(crate) async fn picture_bytes(s: &AppState, group: &str, banner: bool) -> Option<Vec<u8>> {
    let key = if banner { banner_key(group) } else { icon_key(group) };
    s3::get(&s.s3, &key).await.ok().flatten()
}

fn icon_key(group: &str) -> String {
    format!("groups/{group}/icon.jpg")
}

fn banner_key(group: &str) -> String {
    format!("groups/{group}/banner.jpg")
}

fn jpeg_in(body: Result<Bytes, BytesRejection>, max: usize) -> Result<Bytes, ApiError> {
    let body = match body {
        Ok(body) => body,
        Err(BytesRejection::FailedToBufferBody(FailedToBufferBody::LengthLimitError(_))) => {
            return Err(ApiError::new(StatusCode::PAYLOAD_TOO_LARGE, "picture too big"));
        }
        Err(_) => return Err(ApiError::new(StatusCode::BAD_REQUEST, "bad body")),
    };
    if body.len() > max {
        return Err(ApiError::new(StatusCode::PAYLOAD_TOO_LARGE, "picture too big"));
    }
    if !body.starts_with(&JPEG) {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "not a jpeg"));
    }
    Ok(body)
}

fn picture_out(bytes: impl Into<Bytes>) -> Response {
    let bytes = bytes.into();
    ([(header::CONTENT_TYPE, crate::pictures::mime_of(&bytes)), (header::CACHE_CONTROL, crate::media::PUBLIC_CACHE)], bytes).into_response()
}

async fn read_picture(s: &AppState, group: &str, key: &str, column: &str) -> Result<Response, ApiError> {
    let group = server(&s.db, group).await?;
    let set: bool = sqlx::query_scalar(&format!("SELECT {column} IS NOT NULL FROM groups WHERE name = $1")).bind(&group).fetch_one(&s.db).await?;
    if !set {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "no picture"));
    }
    match s3::get(&s.s3, key).await {
        Ok(Some(bytes)) => Ok(picture_out(bytes)),
        Ok(None) => Err(ApiError::new(StatusCode::NOT_FOUND, "no picture")),
        Err(e) => {
            log::error!("s3 group picture {group}: {e}");
            Err(ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, "could not load the picture"))
        }
    }
}

enum Picked {
    Still(Bytes),
    Animated(Bytes, crate::pictures::Fit, usize),
}

fn picked(body: Result<Bytes, BytesRejection>, max: usize, fit: crate::pictures::Fit, max_animated: usize) -> Result<Picked, ApiError> {
    match body {
        Ok(body) if crate::moderate::is_animated(&body) => Ok(Picked::Animated(body, fit, max_animated)),
        body => jpeg_in(body, max).map(Picked::Still),
    }
}

#[allow(clippy::too_many_arguments)]
async fn write_picture(s: &AppState, who: crate::auth::Account, headers: &HeaderMap, kind: crate::moderate::UploadKind, group: &str, key: &str, column: &str, body: Picked) -> Result<i64, ApiError> {
    let ip = crate::ratelimit::forwarded_ip(headers);
    let body = match body {
        Picked::Animated(body, fit, max) => crate::pictures::store_animation(body, fit, max).await?,
        Picked::Still(body) => crate::encoding::run(body, |body| crate::pictures::to_webp(body, crate::pictures::Fit::Keep)).await?.map_err(|why| ApiError::new(StatusCode::BAD_REQUEST, why))?.bytes,
    };
    crate::moderate::check(s, crate::moderate::Upload { kind, who: Some(who.id), ip: ip.as_deref(), mime: crate::pictures::WEBP, key: Some(key), sha: None }, &body).await?;
    if let Err(e) = s3::put(&s.s3, key, &body, crate::pictures::WEBP).await {
        log::error!("s3 group picture {group}: {e}");
        return Err(ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, "could not save the picture"));
    }
    let version: i64 = sqlx::query_scalar(&format!("UPDATE groups SET {column} = now() WHERE name = $1 RETURNING (EXTRACT(EPOCH FROM {column}))::bigint"))
        .bind(group)
        .fetch_one(&s.db)
        .await?;
    log::info!("{}: new {column} for {group}, {} bytes", who.name, body.len());
    Ok(version)
}

async fn get_icon(State(s): State<AppState>, Path(group): Path<String>, RawQuery(q): RawQuery) -> Result<Response, ApiError> {
    let group = server(&s.db, &group).await?;
    crate::media::versioned_cache(read_picture(&s, &group, &icon_key(&group), "icon_at").await, q.as_deref())
}

async fn owner_of(s: &AppState, me: Option<crate::auth::Account>, group: &str) -> Result<(crate::auth::Account, String), ApiError> {
    let who = me.ok_or_else(login)?;
    let group = server(&s.db, group).await?;
    need_owner(s, who.id, &group).await?;
    Ok((who, group))
}

async fn put_icon(State(s): State<AppState>, Path(group): Path<String>, Me(me): Me, headers: HeaderMap, mut file: Arriving) -> ApiResult {
    let (who, group) = file.once(owner_of(&s, me, &group)).await?;
    let (file, place) = file.counted(&who.id.to_string()).await?;
    let body = picked(file.all().await, MAX_ICON, crate::pictures::Fit::Square(ICON_SIDE), MAX_STORED_ANIMATED_ICON_BYTES)?;
    let version = write_picture(&s, who, &headers, crate::moderate::UploadKind::GroupIcon, &group, &icon_key(&group), "icon_at", body).await?;
    drop(place);
    groups::tell(&s, &group, "icon", json!({ "icon": version })).await;
    Ok(Json(json!({ "icon": version })))
}

#[derive(Clone, Copy, Debug, PartialEq)]
enum BannerCut {
    Wide(u32),
    Square(u32),
}

impl BannerCut {
    fn all() -> impl Iterator<Item = BannerCut> {
        BANNER_WIDTHS.into_iter().map(BannerCut::Wide).chain(BANNER_SQUARES.into_iter().map(BannerCut::Square))
    }

    fn from_query(q: Option<&str>) -> Result<Option<BannerCut>, ApiError> {
        let bad = || ApiError::new(StatusCode::BAD_REQUEST, "no such banner size");
        let mut cut = None;
        for (name, value) in q.unwrap_or("").split('&').filter_map(|pair| pair.split_once('=')) {
            let make = match name {
                "w" => BannerCut::Wide,
                "sq" => BannerCut::Square,
                _ => continue,
            };
            let wanted = make(value.parse().map_err(|_| bad())?);
            if cut.is_some() || !BannerCut::all().any(|known| known == wanted) {
                return Err(bad());
            }
            cut = Some(wanted);
        }
        Ok(cut)
    }

    fn key(self, group: &str, version: i64) -> String {
        match self {
            BannerCut::Wide(w) => format!("groups/{group}/banner-{version}-w{w}.jpg"),
            BannerCut::Square(side) => format!("groups/{group}/banner-{version}-sq{side}.jpg"),
        }
    }

    fn draw(self, bytes: &[u8]) -> Result<Vec<u8>, &'static str> {
        let format = match crate::pictures::format_of(bytes) {
            Some(crate::pictures::Format::WebP) => ImageFormat::WebP,
            Some(crate::pictures::Format::Jpeg) => ImageFormat::Jpeg,
            _ => return Err("not a picture"),
        };
        let mut reader = ImageReader::with_format(std::io::Cursor::new(bytes), format);
        let mut limits = Limits::default();
        limits.max_image_width = Some(BANNER_MAX_SOURCE_SIDE);
        limits.max_image_height = Some(BANNER_MAX_SOURCE_SIDE);
        limits.max_alloc = Some(256 * 1024 * 1024);
        reader.limits(limits);
        let img = reader.decode().map_err(|_| "not a picture")?;
        let (w, h) = (img.width(), img.height());
        if w == 0 || h == 0 {
            return Err("empty picture");
        }
        let drawn = match self {
            BannerCut::Wide(want) => {
                let width = want.min(w);
                let height = ((u64::from(h) * u64::from(width) + u64::from(w) / 2) / u64::from(w)).max(1) as u32;
                img.resize_exact(width, height, FilterType::Lanczos3)
            }
            BannerCut::Square(want) => {
                let side = w.min(h);
                img.crop_imm((w - side) / 2, (h - side) / 2, side, side).resize_exact(want.min(side), want.min(side), FilterType::Lanczos3)
            }
        };
        crate::webp::still_rgb(drawn.to_rgb8().as_raw(), drawn.width(), drawn.height(), f32::from(BANNER_QUALITY)).ok_or("could not encode")
    }
}

async fn banner_version(db: &sqlx::PgPool, group: &str) -> Result<Option<i64>, sqlx::Error> {
    sqlx::query_scalar("SELECT (EXTRACT(EPOCH FROM banner_at))::bigint FROM groups WHERE name = $1").bind(group).fetch_optional(db).await.map(Option::flatten)
}

async fn drop_banner_cuts(s: &AppState, group: &str, version: i64) {
    for cut in BannerCut::all() {
        let _ = s3::delete(&s.s3, &cut.key(group, version)).await;
    }
}

pub(crate) async fn drop_banner_files(s: &AppState, group: &str, version: Option<i64>) {
    if let Some(version) = version {
        drop_banner_cuts(s, group, version).await;
    }
    let _ = s3::delete(&s.s3, &banner_key(group)).await;
}

#[derive(Clone)]
enum Cut {
    Drawn(Bytes),
    Whole(Bytes),
    Busy(Bytes),
    Missing,
    Failed,
}

static CUTTING: crate::encoding::Together<Cut> = crate::encoding::Together::new();

async fn drawn_cut(original: Bytes, cut: BannerCut) -> Result<Result<Vec<u8>, &'static str>, ApiError> {
    crate::encoding::run_aside(original, move |bytes| cut.draw(bytes)).await
}

async fn new_cut<F>(store: &s3::Store, group: &str, key: &str, draw: impl FnOnce(Bytes) -> F) -> Cut
where
    F: std::future::Future<Output = Result<Result<Vec<u8>, &'static str>, ApiError>>,
{
    let original = match s3::get(store, &banner_key(group)).await {
        Ok(Some(bytes)) => Bytes::from(bytes),
        Ok(None) => return Cut::Missing,
        Err(e) => {
            log::error!("s3 group picture {group}: {e}");
            return Cut::Failed;
        }
    };
    if crate::moderate::is_animated(&original) {
        return Cut::Whole(original);
    }
    if let Ok(Some(bytes)) = s3::get(store, key).await {
        return Cut::Drawn(bytes.into());
    }
    match draw(original.clone()).await {
        Ok(Ok(bytes)) => {
            if let Err(e) = s3::put(store, key, &bytes, crate::pictures::WEBP).await {
                log::warn!("s3 banner cut {key}: {e}");
            }
            Cut::Drawn(bytes.into())
        }
        Ok(Err(why)) => {
            log::warn!("banner cut {key}: {why}");
            Cut::Whole(original)
        }
        Err(e) => {
            log::warn!("banner cut {key}: {}", e.message());
            Cut::Busy(original)
        }
    }
}

async fn cut_together(s: &AppState, group: &str, cut: BannerCut, version: i64, key: &str) -> Cut {
    let job = CUTTING.join(key, || {
        let (s, group, key) = (s.clone(), group.to_owned(), key.to_owned());
        async move {
            let made = new_cut(&s.s3, &group, &key, |original| drawn_cut(original, cut)).await;
            if matches!(made, Cut::Drawn(_)) && matches!(banner_version(&s.db, &group).await, Ok(now) if now != Some(version)) {
                let _ = s3::delete(&s.s3, &key).await;
            }
            made
        }
    });
    job.await
}

fn cut_out(made: Cut, q: Option<&str>) -> Result<Response, ApiError> {
    match made {
        Cut::Drawn(bytes) | Cut::Whole(bytes) => crate::media::versioned_cache(Ok(picture_out(bytes)), q),
        Cut::Busy(bytes) => {
            let mut out = picture_out(bytes);
            out.headers_mut().insert(header::CACHE_CONTROL, header::HeaderValue::from_static(crate::media::ANON_EDGE_CACHE));
            Ok(out)
        }
        Cut::Missing => Err(ApiError::new(StatusCode::NOT_FOUND, "no picture")),
        Cut::Failed => Err(ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, "could not load the picture")),
    }
}

async fn read_banner_cut(s: &AppState, group: &str, cut: BannerCut) -> Result<Cut, ApiError> {
    let Some(version) = banner_version(&s.db, group).await? else {
        return Ok(Cut::Missing);
    };
    let key = cut.key(group, version);
    match s3::get(&s.s3, &key).await {
        Ok(Some(bytes)) => return Ok(Cut::Drawn(bytes.into())),
        Ok(None) => {}
        Err(e) => log::warn!("s3 banner cut {key}: {e}"),
    }
    Ok(cut_together(s, group, cut, version, &key).await)
}

async fn get_banner(State(s): State<AppState>, Path(group): Path<String>, RawQuery(q): RawQuery) -> Result<Response, ApiError> {
    let group = server(&s.db, &group).await?;
    match BannerCut::from_query(q.as_deref())? {
        Some(cut) => cut_out(read_banner_cut(&s, &group, cut).await?, q.as_deref()),
        None => crate::media::versioned_cache(read_picture(&s, &group, &banner_key(&group), "banner_at").await, q.as_deref()),
    }
}

async fn put_banner(State(s): State<AppState>, Path(group): Path<String>, Me(me): Me, headers: HeaderMap, mut file: Arriving) -> ApiResult {
    let (who, group) = file.once(owner_of(&s, me, &group)).await?;
    let (file, place) = file.counted(&who.id.to_string()).await?;
    let body = picked(file.all().await, MAX_BANNER, crate::pictures::Fit::Cover(ANIMATED_BANNER.0, ANIMATED_BANNER.1), MAX_STORED_ANIMATED_BANNER_BYTES)?;
    let before = banner_version(&s.db, &group).await?;
    let version = write_picture(&s, who, &headers, crate::moderate::UploadKind::GroupBanner, &group, &banner_key(&group), "banner_at", body).await?;
    drop(place);
    for old in before.into_iter().chain([version]) {
        drop_banner_cuts(&s, &group, old).await;
    }
    groups::tell(&s, &group, "banner", json!({ "banner": version })).await;
    Ok(Json(json!({ "banner": version })))
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::codecs::jpeg::JpegEncoder;

    fn banner_jpeg(w: u32, h: u32) -> Vec<u8> {
        let img = image::RgbImage::from_fn(w, h, |x, y| image::Rgb([(x % 256) as u8, (y % 256) as u8, ((x ^ y) % 256) as u8]));
        let mut out = Vec::new();
        JpegEncoder::new_with_quality(&mut out, 80).encode_image(&img).unwrap();
        out
    }

    #[tokio::test]
    async fn a_missing_role_is_told_apart_from_a_missing_group() {
        let mut told = Vec::new();
        for err in [no_such_role(), missing()] {
            let res = err.into_response();
            assert_eq!(res.status(), StatusCode::NOT_FOUND);
            let body = axum::body::to_bytes(res.into_body(), usize::MAX).await.unwrap();
            told.push(serde_json::from_slice::<serde_json::Value>(&body).unwrap());
        }
        assert_eq!(told, [serde_json::json!({ "error": "no such role", "code": "role_gone" }), serde_json::json!({ "error": "no such group" })]);
    }

    #[test]
    fn a_banner_size_is_one_of_the_known_ones() {
        assert_eq!(BannerCut::from_query(None).unwrap(), None);
        assert_eq!(BannerCut::from_query(Some("v=17")).unwrap(), None);
        assert_eq!(BannerCut::from_query(Some("v=17&w=640")).unwrap(), Some(BannerCut::Wide(640)));
        assert_eq!(BannerCut::from_query(Some("sq=320&v=17")).unwrap(), Some(BannerCut::Square(320)));
        for bad in ["w=641", "w=", "w=abc", "sq=1280", "w=640&sq=320", "w=640&w=640"] {
            assert_eq!(BannerCut::from_query(Some(bad)).unwrap_err().into_response().status(), StatusCode::BAD_REQUEST, "{bad}");
        }
    }

    #[test]
    fn each_version_has_its_own_cut() {
        assert_eq!(BannerCut::Wide(1280).key("vips", 1_700_000_000), "groups/vips/banner-1700000000-w1280.jpg");
        assert_eq!(BannerCut::Square(320).key("vips", 1_700_000_001), "groups/vips/banner-1700000001-sq320.jpg");
        assert_ne!(BannerCut::Wide(640).key("vips", 1), BannerCut::Wide(640).key("vips", 2));
    }

    #[test]
    fn a_banner_shrinks_to_its_box() {
        let original = banner_jpeg(2560, 640);
        for (cut, w, h) in [
            (BannerCut::Wide(640), 640, 160),
            (BannerCut::Wide(1920), 1920, 480),
            (BannerCut::Square(320), 320, 320),
            (BannerCut::Square(640), 640, 640),
        ] {
            let drawn = cut.draw(&original).unwrap();
            assert_eq!(crate::pictures::mime_of(&drawn), crate::pictures::WEBP);
            assert!(drawn.len() < original.len(), "{cut:?}");
            let back = image::load_from_memory_with_format(&drawn, ImageFormat::WebP).unwrap();
            assert_eq!((back.width(), back.height()), (w, h), "{cut:?}");
        }
    }

    #[test]
    fn an_old_jpeg_banner_and_a_new_webp_one_both_cut_and_serve() {
        let old = banner_jpeg(1280, 320);
        let new = crate::pictures::to_webp(&old, crate::pictures::Fit::Keep).unwrap().bytes;
        for original in [&old, &new] {
            let back = image::load_from_memory(&BannerCut::Wide(640).draw(original).unwrap()).unwrap();
            assert_eq!((back.width(), back.height()), (640, 160));
        }
        assert_eq!(picture_out(old).headers()[header::CONTENT_TYPE], "image/jpeg");
        assert_eq!(picture_out(new).headers()[header::CONTENT_TYPE], "image/webp");
        assert_eq!(icon_key("vips"), "groups/vips/icon.jpg");
    }

    #[test]
    fn an_animated_picture_skips_the_jpeg_rule_and_a_still_keeps_it() {
        let gif = crate::pictures::tests::gif(&[[255, 0, 0], [0, 255, 0]], 64, 64);
        let fit = crate::pictures::Fit::Square(ICON_SIDE);
        assert!(matches!(picked(Ok(Bytes::from(gif)), MAX_ICON, fit, MAX_STORED_ANIMATED_ICON_BYTES), Ok(Picked::Animated(_, _, MAX_STORED_ANIMATED_ICON_BYTES))));
        let still = crate::pictures::tests::gif(&[[255, 0, 0]], 64, 64);
        assert_eq!(picked(Ok(Bytes::from(still)), MAX_ICON, fit, MAX_STORED_ANIMATED_ICON_BYTES).err().unwrap().0, StatusCode::BAD_REQUEST);
        assert_eq!(picked(Ok(Bytes::from(vec![0xff; MAX_ICON + 1])), MAX_ICON, fit, MAX_STORED_ANIMATED_ICON_BYTES).err().unwrap().0, StatusCode::PAYLOAD_TOO_LARGE);
    }

    #[tokio::test]
    #[ignore]
    async fn pages_of_members_say_the_same_as_the_whole_list() {
        let db = crate::auth::tests::test_db().await;
        let run = std::process::id();
        let group = format!("pg{run}");
        sqlx::query("INSERT INTO groups (name, badge, color) VALUES ($1, 'PG', '#ffffff')").bind(&group).execute(&db).await.unwrap();
        let mut ids = Vec::new();
        for n in 0..9_i64 {
            let name = format!("pg{run}-{n}");
            let id = crate::auth::tests::row(&db, &name, (n != 4).then_some("h")).await;
            let page = match n % 3 {
                0 => json!({ "cols": 16, "blocks": [{ "kind": "text", "md": "hi" }] }),
                1 => json!({ "cols": 16, "blocks": [{ "kind": "text", "md": "word ".repeat(900) }] }),
                _ => json!({ "cols": 16, "blocks": [] }),
            };
            sqlx::query("UPDATE users SET about_published = $2 WHERE id = $1").bind(id).bind(page).execute(&db).await.unwrap();
            sqlx::query("INSERT INTO memberships (name, group_name, user_id, joined_at, owner) VALUES ($1, $2, $3, now() - $4 * interval '1 minute', $5)")
                .bind(&name)
                .bind(&group)
                .bind(id)
                .bind((n * 5 % 9 / 2) as f64)
                .bind(n == 7)
                .execute(&db)
                .await
                .unwrap();
            ids.push(id);
        }
        for order in ["name", "newest", "oldest"] {
            let (whole, _) = members_of(&mut *db.acquire().await.unwrap(), &group, order, None).await.unwrap();
            assert_eq!(whole.len(), 9, "{order}");
            assert_eq!(whole[0]["name"], format!("pg{run}-7"), "{order}: the owner first");
            for member in &whole {
                let n: i64 = member["name"].as_str().unwrap().rsplit('-').next().unwrap().parse().unwrap();
                assert_eq!(member["has_page"], n % 3 != 2 && n != 4, "{order}: {member}");
                let (one, _) = members_where(&mut *db.acquire().await.unwrap(), &group, "name", None, member["name"].as_str()).await.unwrap();
                assert_eq!(&one, std::slice::from_ref(member), "{order}");
            }
            let mut paged = Vec::new();
            let mut after = None;
            loop {
                let page = Page { limit: 2, after: after.take(), q: None };
                let (rows, next) = members_of(&mut *db.acquire().await.unwrap(), &group, order, Some(&page)).await.unwrap();
                paged.extend(rows);
                let Some(next) = next else { break };
                after = Some(Cursor::read(&next).unwrap_or_else(|_| panic!("a cursor")));
            }
            assert_eq!(paged, whole, "{order}");
        }
        sqlx::query("DELETE FROM groups WHERE name = $1").bind(&group).execute(&db).await.unwrap();
        sqlx::query("DELETE FROM users WHERE id = ANY($1)").bind(&ids).execute(&db).await.unwrap();
    }

    #[tokio::test]
    async fn an_animated_banner_is_cropped_wide_and_keeps_its_frames() {
        let gif = crate::pictures::tests::gif(&[[255, 0, 0], [0, 255, 0], [0, 0, 255]], 1600, 900);
        let stored = crate::pictures::store_animation(Bytes::from(gif), crate::pictures::Fit::Cover(ANIMATED_BANNER.0, ANIMATED_BANNER.1), MAX_STORED_ANIMATED_BANNER_BYTES).await.unwrap();
        assert_eq!(crate::pictures::tests::frames_in_webp(&stored).len(), 3);
        assert_eq!({ let i = image::load_from_memory(&stored).unwrap(); (i.width(), i.height()) }, ANIMATED_BANNER);
        assert!(crate::moderate::is_animated(&stored));
    }

    type Kept = std::sync::Arc<std::sync::Mutex<std::collections::HashMap<String, Bytes>>>;

    async fn a_store() -> (s3::Store, Kept, std::sync::Arc<std::sync::Mutex<Vec<String>>>) {
        let kept = Kept::default();
        let puts = std::sync::Arc::new(std::sync::Mutex::new(Vec::new()));
        let (files, saved) = (kept.clone(), puts.clone());
        let answer = move |method: axum::http::Method, uri: axum::http::Uri, body: Bytes| {
            let key = uri.path().splitn(3, '/').nth(2).unwrap_or("").to_owned();
            let mut files = files.lock().unwrap();
            let out = match method {
                axum::http::Method::PUT => {
                    saved.lock().unwrap().push(key.clone());
                    files.insert(key, body);
                    StatusCode::OK.into_response()
                }
                _ if key.is_empty() => StatusCode::OK.into_response(),
                _ => match files.get(&key) {
                    Some(bytes) => bytes.clone().into_response(),
                    None => (StatusCode::NOT_FOUND, "<Error><Code>NoSuchKey</Code></Error>").into_response(),
                },
            };
            async move { out }
        };
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let mut store = s3::from_env().unwrap();
        store.endpoint = format!("http://{}", listener.local_addr().unwrap());
        tokio::spawn(async move { axum::serve(listener, axum::Router::new().fallback(answer)).await.unwrap() });
        assert!(s3::ready(&store).await);
        (store, kept, puts)
    }

    #[tokio::test]
    async fn a_banner_cut_waits_its_turn_like_other_pictures() {
        let (store, kept, puts) = a_store().await;
        let original = banner_jpeg(320, 80);
        kept.lock().unwrap().insert(banner_key("turns"), Bytes::from(original.clone()));
        let (cut, key) = (BannerCut::Square(320), BannerCut::Square(320).key("turns", 5));
        let asked = key.clone();
        let made = crate::encoding::tests::after_its_turn(async move { new_cut(&store, "turns", &asked, |original| drawn_cut(original, cut)).await }).await;
        let Cut::Drawn(made) = made else { panic!("no cut was drawn") };
        assert_eq!(made, cut.draw(&original).unwrap());
        assert_eq!(kept.lock().unwrap()[&key], made);
        assert_eq!(*puts.lock().unwrap(), [key]);
    }

    #[tokio::test]
    async fn a_banner_that_gets_no_turn_is_shown_whole_for_a_minute() {
        let (store, kept, puts) = a_store().await;
        let original = banner_jpeg(320, 80);
        kept.lock().unwrap().insert(banner_key("busy"), Bytes::from(original.clone()));
        let key = BannerCut::Wide(640).key("busy", 5);
        let full = |_: Bytes| std::future::ready(Err(ApiError::new(StatusCode::SERVICE_UNAVAILABLE, "no turn")));
        let made = new_cut(&store, "busy", &key, full).await;
        assert!(matches!(made, Cut::Busy(_)));
        let out = cut_out(made, Some("w=640&v=5")).unwrap();
        assert_eq!((out.status(), &out.headers()[header::CONTENT_TYPE]), (StatusCode::OK, &header::HeaderValue::from_static("image/jpeg")));
        assert_eq!(out.headers()[header::CACHE_CONTROL], crate::media::ANON_EDGE_CACHE);
        assert_eq!(axum::body::to_bytes(out.into_body(), MAX_BANNER).await.unwrap(), original);
        assert!(puts.lock().unwrap().is_empty());

        kept.lock().unwrap().insert(banner_key("busy"), Bytes::from_static(b"no picture"));
        let odd = new_cut(&store, "busy", &key, |original| drawn_cut(original, BannerCut::Wide(640))).await;
        let out = cut_out(odd, Some("w=640&v=5")).unwrap();
        assert_eq!(out.headers()[header::CACHE_CONTROL], crate::media::VERSIONED_CACHE);
        assert_eq!(cut_out(new_cut(&store, "none", &key, full).await, None).unwrap_err().status(), StatusCode::NOT_FOUND);
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore]
    async fn a_new_banner_is_cut_once_for_all_who_ask_at_once() {
        let mut s = crate::test_state(crate::auth::tests::test_db().await, crate::shield::Config::from_vars(|_| None)).await;
        let (store, kept, puts) = a_store().await;
        s.s3 = store;
        let db = s.db.clone();
        let name = format!("cut{}{}", std::process::id(), rand::random::<u16>());
        sqlx::query("INSERT INTO groups (name, badge, color, banner_at) VALUES ($1, 'CU', '#5865f2', now())").bind(&name).execute(&db).await.unwrap();
        let version = banner_version(&db, &name).await.unwrap().unwrap();
        let original = banner_jpeg(1600, 400);
        kept.lock().unwrap().insert(banner_key(&name), Bytes::from(original.clone()));
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move { axum::serve(listener, routes().with_state(s)).await.unwrap() });
        let url = format!("http://{addr}/api/groups/{name}/banner?w=640&v={version}");
        let asks: Vec<_> = (0..20).map(|_| tokio::spawn(reqwest::get(url.clone()))).collect();
        let mut seen = Vec::new();
        for ask in asks {
            let got = ask.await.unwrap().unwrap();
            seen.push((got.status().as_u16(), got.headers()["cache-control"].to_str().unwrap().to_owned(), got.bytes().await.unwrap()));
        }
        sqlx::query("DELETE FROM groups WHERE name = $1").bind(&name).execute(&db).await.unwrap();
        let drawn = Bytes::from(BannerCut::Wide(640).draw(&original).unwrap());
        assert!(seen.iter().all(|one| *one == (200, crate::media::VERSIONED_CACHE.to_owned(), drawn.clone())));
        assert_eq!(*puts.lock().unwrap(), [BannerCut::Wide(640).key(&name, version)]);
    }

    #[test]
    fn a_small_banner_is_never_blown_up() {
        let original = banner_jpeg(800, 200);
        let wide = image::load_from_memory(&BannerCut::Wide(1920).draw(&original).unwrap()).unwrap();
        assert_eq!((wide.width(), wide.height()), (800, 200));
        let square = image::load_from_memory(&BannerCut::Square(640).draw(&original).unwrap()).unwrap();
        assert_eq!((square.width(), square.height()), (200, 200));
        assert!(BannerCut::Wide(640).draw(b"not a jpeg").is_err());
    }

    #[test]
    fn a_cursor_reads_back_what_it_wrote() {
        let c = Cursor { owner: true, joined: 1_763_500_000_123_456, name: "a.b".to_owned() };
        let back = Cursor::read(&c.text()).unwrap();
        assert!(back.owner);
        assert_eq!(back.joined, 1_763_500_000_123_456);
        assert_eq!(back.name, "a.b");
        for bad in ["", "2.1.x", "1.x.x", "1.5", "1.5.", "0..x"] {
            assert!(Cursor::read(bad).is_err(), "{bad:?} read as a cursor");
        }
    }

    #[test]
    fn a_page_is_asked_for_by_any_of_its_words() {
        assert!(page_of(None, None, None).unwrap().is_none(), "bare is the whole roster");
        assert!(page_of(None, None, Some("  ")).unwrap().is_none(), "blank words ask nothing");
        assert_eq!(page_of(Some(0), None, None).unwrap().unwrap().limit, 1);
        assert_eq!(page_of(Some(10_000), None, None).unwrap().unwrap().limit, MEMBERS_PAGE_MAX);
        let q = page_of(None, None, Some(" Mod ")).unwrap().unwrap();
        assert_eq!((q.limit, q.q.as_deref()), (MEMBERS_PAGE_DEFAULT, Some("mod")));
        assert!(page_of(Some(5), Some("nope"), None).is_err());
    }

    #[test]
    fn a_roster_search_has_the_boxs_cap_and_no_control_characters() {
        let cap = crate::history::SEARCH_CHARS;
        assert!(page_of(None, None, Some(&"é".repeat(cap))).is_ok());
        let long = page_of(None, None, Some(&"x".repeat(cap + 1))).err().unwrap();
        assert_eq!((long.0, long.1.as_str()), (StatusCode::BAD_REQUEST, "search: 200 characters at most"));
        assert_eq!(page_of(None, None, Some("a\u{0}b")).err().unwrap().1, "bad search");
    }

    #[test]
    fn a_member_named_in_a_body_follows_the_name_rule() {
        assert_eq!(target_name("  Alice_1 ").unwrap(), "alice_1");
        for bad in ["", "   ", "al ice", "alice!", "a\u{0}", &"a".repeat(33)] {
            let e = target_name(bad).unwrap_err();
            assert_eq!(e.0, StatusCode::BAD_REQUEST, "{bad:?}");
        }
    }

    #[test]
    fn like_means_the_words() {
        assert_eq!(like_pattern("bob"), "%bob%");
        assert_eq!(like_pattern("50%_\\"), "%50\\%\\_\\\\%");
    }

    #[test]
    fn powers_pack() {
        assert_eq!(bits_of(true, false, true, false, false, false, false, false), APPEARANCE | CHANNELS);
        assert_eq!(bits_of(false, false, false, false, false, true, false, false), VOICE);
        assert_eq!(bits_of(false, false, false, false, false, false, true, false), EMOTES);
        assert_eq!(perms_json(EMOTES)["emotes"], json!(true));
        assert_eq!(PermsIn { kick: true, ban: true, ..PermsIn::default() }.bits(), KICK | BAN);
        assert_eq!(perms_json(ROLES)["roles"], json!(true));
        assert_eq!(perms_json(ROLES)["kick"], json!(false));
        assert_eq!(perms_json(ROLES)["voice"], json!(false));
    }

    #[test]
    fn the_emotes_power_is_the_owners_and_a_role_s_that_has_it() {
        assert!(grants(true, false, 0, EMOTES), "an owner always manages emotes");
        assert!(grants(false, true, 0, EMOTES), "a site admin too");
        assert!(!grants(false, false, 0, EMOTES), "a plain member does not");
        assert!(!grants(false, false, ALL & !EMOTES, EMOTES), "every other power is not the emotes power");
        assert!(grants(false, false, EMOTES, EMOTES), "a role with the power has it");
        assert!(grants(false, false, KICK | EMOTES, EMOTES));
        assert_eq!(PermsIn::default().bits() & EMOTES, 0, "a new role starts without it");
        let old: PermsIn = serde_json::from_value(json!({ "kick": true, "ban": true })).unwrap();
        assert_eq!(old.bits() & EMOTES, 0, "a body that leaves it out gives none");
        assert_eq!(perms_json(ALL)["emotes"], json!(true));
    }

    #[test]
    fn the_filter_bypass_is_its_own_bit_and_off_by_default() {
        assert_eq!(FILTER, 128);
        assert_eq!(bits_of(false, false, false, false, false, false, false, true), FILTER);
        assert_eq!(ALL & FILTER, FILTER);
        assert_eq!(perms_json(FILTER)["filter"], json!(true));
        assert_eq!(perms_json(FILTER)["kick"], json!(false));
        assert_eq!(perms_json(ALL & !FILTER)["filter"], json!(false));
        assert_eq!(perms_json(ALL)["filter"], json!(true));
        assert_eq!(PermsIn::default().bits() & FILTER, 0, "a new role starts without it");
        let old: PermsIn = serde_json::from_value(json!({ "kick": true, "ban": true, "emotes": true })).unwrap();
        assert_eq!(old.bits() & FILTER, 0, "a body that leaves it out gives none");
        let on: PermsIn = serde_json::from_value(json!({ "filter": true })).unwrap();
        assert_eq!(on.bits(), FILTER);
        let back: PermsIn = serde_json::from_value(perms_json(FILTER | KICK)).unwrap();
        assert_eq!(back.bits(), FILTER | KICK);
        assert_eq!(MODERATE & FILTER, 0, "bypassing the filter is no moderation power");
    }

    #[test]
    fn handing_out_the_filter_bypass_needs_it() {
        let kicker = Shaper { owner: false, admin: false, perms: KICK | BAN | ROLES };
        assert!(!kicker.reaches(FILTER));
        assert!(!kicker.reaches(KICK | FILTER));
        let holder = Shaper { owner: false, admin: false, perms: ROLES | FILTER };
        assert!(holder.reaches(FILTER));
        assert!(Shaper { owner: true, admin: false, perms: 0 }.reaches(FILTER));
    }

    #[test]
    fn voice_goes_round() {
        let back = |bits: i32| {
            let p: PermsIn = serde_json::from_value(perms_json(bits)).unwrap();
            p.bits()
        };
        assert_eq!(back(VOICE), VOICE);
        assert_eq!(back(VOICE | KICK), VOICE | KICK);
        assert_eq!(back(ALL), ALL);
        assert_eq!(perms_json(VOICE)["voice"], json!(true));
        assert_eq!(perms_json(VOICE)["ban"], json!(false));
        let old: PermsIn = serde_json::from_value(json!({ "kick": true })).unwrap();
        assert_eq!(old.bits(), KICK);
    }

    #[test]
    fn voice_shows_only_the_seen_channels() {
        let mut fields = std::collections::HashMap::new();
        let seat = |name: &str, channel: &str, since: i64| {
            json!({ "name": name, "channel": channel, "seat": 0, "since": since, "beat": since, "session": 1 }).to_string()
        };
        fields.insert("u1".to_string(), seat("bo", "lounge", 20));
        fields.insert("u2".to_string(), seat("al", "lounge", 10));
        fields.insert("u3".to_string(), seat("cy", "secret", 5));
        fields.insert("u4".to_string(), "not json".to_string());
        let seen = vec!["general".to_string(), "lounge".to_string()];
        let none = std::collections::HashSet::new();
        let nobody = Faces::new();
        assert_eq!(
            seated_by_channel(&fields, &seen, &none, &nobody),
            json!({ "lounge": [{ "name": "al", "uid": "u2", "since": 10, "avatar": null }, { "name": "bo", "uid": "u1", "since": 20, "avatar": null }] })
        );
        assert_eq!(seated_by_channel(&fields, &[], &none, &nobody), json!({}));
        let muted: std::collections::HashSet<String> = ["u1".to_string(), "u3".to_string()].into();
        assert_eq!(
            seated_by_channel(&fields, &seen, &muted, &nobody),
            json!({ "lounge": [{ "name": "al", "uid": "u2", "since": 10, "avatar": null }, { "name": "bo", "uid": "u1", "since": 20, "avatar": null, "muted": true }] })
        );
    }

    #[test]
    fn a_voice_row_has_the_name_and_face_the_account_has_now() {
        let mut fields = std::collections::HashMap::new();
        let seat = |name: &str, since: i64| json!({ "name": name, "channel": "lounge", "seat": 0, "since": since, "beat": since, "session": 1 }).to_string();
        fields.insert("u1".to_string(), seat("alice", 10));
        fields.insert("u2".to_string(), seat("bo", 20));
        let seen = vec!["lounge".to_string()];
        let faces: Faces = [("u1".to_string(), ("alicia".to_string(), Some(1_700_000_000), Some(true)))].into();
        assert_eq!(
            seated_by_channel(&fields, &seen, &std::collections::HashSet::new(), &faces),
            json!({ "lounge": [
                { "name": "alicia", "uid": "u1", "since": 10, "avatar": 1_700_000_000, "has_page": true },
                { "name": "bo", "uid": "u2", "since": 20, "avatar": null }
            ] }),
            "a seat the database does not name keeps the name it sat with"
        );
    }

    #[tokio::test]
    #[ignore]
    async fn voice_rows_read_names_and_faces_by_id_in_one_query() {
        use crate::auth::tests::{row, test_db};
        let pool = test_db().await;
        let run = std::process::id();
        let (was, now) = (format!("vf{run}-a"), format!("vf{run}-b"));
        let renamed = row(&pool, &was, Some("h")).await;
        let plain = row(&pool, &format!("vf{run}-c"), Some("h")).await;
        sqlx::query("UPDATE users SET name = $2, avatar_at = to_timestamp(1700000000) WHERE id = $1").bind(renamed).bind(&now).execute(&pool).await.unwrap();
        let mut fields = std::collections::HashMap::new();
        fields.insert(renamed.to_string(), json!({ "name": was, "channel": "lounge", "since": 10 }).to_string());
        fields.insert(plain.to_string(), json!({ "name": "c", "channel": "lounge", "since": 20 }).to_string());
        fields.insert("not a uuid".to_string(), "not json".to_string());
        fields.insert(uuid::Uuid::from_u128(1).to_string(), json!({ "name": "gone", "channel": "lounge", "since": 30 }).to_string());

        let faces = faces_of(&pool, &fields).await.unwrap();
        assert_eq!(faces.len(), 2);
        assert_eq!(faces[&renamed.to_string()], (now.clone(), Some(1_700_000_000), Some(false)));
        assert_eq!(faces[&plain.to_string()], (format!("vf{run}-c"), None, Some(false)));
        let voice = seated_by_channel(&fields, &["lounge".to_string()], &std::collections::HashSet::new(), &faces);
        assert_eq!(voice["lounge"][0], json!({ "name": now, "uid": renamed.to_string(), "since": 10, "avatar": 1_700_000_000, "has_page": false }));
        assert_eq!(voice["lounge"][2]["name"], "gone");
        assert!(faces_of(&pool, &std::collections::HashMap::new()).await.unwrap().is_empty());

        sqlx::query("DELETE FROM users WHERE id = ANY($1)").bind([renamed, plain]).execute(&pool).await.unwrap();
    }

    fn names(v: &Value) -> Vec<String> {
        v["items"].as_array().unwrap().iter().map(|i| i["name"].as_str().unwrap().to_owned()).collect()
    }

    fn query(q: Option<&str>, cursor: Option<&str>, limit: i64) -> mod_pages::Page {
        mod_pages::page(&mod_pages::ListQuery { q: q.map(str::to_owned), cursor: cursor.map(str::to_owned), limit: Some(limit) }).unwrap()
    }

    #[tokio::test]
    #[ignore]
    async fn timeouts_and_bans_page_newest_first_and_search_names() {
        use crate::auth::tests::{row, test_db};
        let pool = test_db().await;
        let run = std::process::id();
        let group = format!("ml{run}");
        sqlx::query("INSERT INTO groups (name, badge, color) VALUES ($1, 'ML', '#5865f2')").bind(&group).execute(&pool).await.unwrap();
        let tails = ["a%b", "a_b", "axb", "a\\b", "zed", "mo"];
        let mut ids = Vec::new();
        for t in tails {
            ids.push(row(&pool, &format!("ml{run}{t}"), Some("h")).await);
        }
        let gone = row(&pool, &format!("ml{run}gone"), Some("h")).await;
        for (i, id) in ids.iter().enumerate() {
            let ago = if i == 4 { 3 } else { i as i32 };
            sqlx::query("INSERT INTO timeouts (group_name, user_id, until, created_at) VALUES ($1, $2, now() + interval '1 hour', now() - make_interval(mins => $3))")
                .bind(&group)
                .bind(id)
                .bind(ago)
                .execute(&pool)
                .await
                .unwrap();
            sqlx::query("INSERT INTO bans (group_name, user_id, reason, banned_at) VALUES ($1, $2, 'r', now() - make_interval(mins => $3))")
                .bind(&group)
                .bind(id)
                .bind(ago)
                .execute(&pool)
                .await
                .unwrap();
        }
        sqlx::query("INSERT INTO timeouts (group_name, user_id, until) VALUES ($1, $2, now() - interval '1 minute')").bind(&group).bind(gone).execute(&pool).await.unwrap();
        sqlx::query("UPDATE timeouts SET created_at = (SELECT created_at FROM timeouts WHERE user_id = $2 AND group_name = $1) WHERE group_name = $1 AND user_id = $3")
            .bind(&group)
            .bind(ids[3])
            .bind(ids[4])
            .execute(&pool)
            .await
            .unwrap();
        let full: Vec<String> = names(&timeouts_page(&pool, &group, &query(None, None, 100)).await.unwrap());
        assert_eq!(full.len(), 6, "the expired timeout is not listed");
        assert_eq!(full[0], format!("ml{run}a%b"), "newest first");
        assert_eq!(full[5], format!("ml{run}mo"));
        for (lister, label) in [(0, "timeouts"), (1, "bans")] {
            let mut seen = Vec::new();
            let mut cursor: Option<String> = None;
            loop {
                let p = query(None, cursor.as_deref(), 2);
                let v = if lister == 0 { timeouts_page(&pool, &group, &p).await.unwrap() } else { bans_page(&pool, &group, &p).await.unwrap() };
                assert_eq!(v["total"], 6, "{label}: total ignores the cursor");
                seen.extend(names(&v));
                match v["next_cursor"].as_str() {
                    Some(c) => cursor = Some(c.to_owned()),
                    None => break,
                }
            }
            let mut once = seen.clone();
            once.sort();
            once.dedup();
            assert_eq!(once.len(), 6, "{label}: every row once: {seen:?}");
            assert_eq!(seen.len(), 6, "{label}: {seen:?}");
            if lister == 1 {
                let whole = names(&bans_page(&pool, &group, &query(None, None, 100)).await.unwrap());
                assert_eq!(seen, whole, "bans walk in the same order as one page");
            } else {
                assert_eq!(seen, full, "timeouts walk in the same order as one page");
            }
        }
        for (q, want) in [("a%b", "a%b"), ("a_b", "a_b"), ("a\\b", "a\\b"), ("ZED", "zed")] {
            let q = format!("{run}{q}");
            for v in [timeouts_page(&pool, &group, &query(Some(&q), None, 30)).await.unwrap(), bans_page(&pool, &group, &query(Some(&q), None, 30)).await.unwrap()] {
                assert_eq!(names(&v), vec![format!("ml{run}{want}")], "{q}");
                assert_eq!(v["total"], 1);
            }
        }
        let a = bans_page(&pool, &group, &query(Some(&format!("{run}a")), None, 2)).await.unwrap();
        assert_eq!(a["total"], 4);
        assert_eq!(a["items"].as_array().unwrap().len(), 2);
        assert!(a["next_cursor"].is_string());
        let none = timeouts_page(&pool, &group, &query(Some("nobody-at-all"), None, 30)).await.unwrap();
        assert_eq!((none["total"].as_i64(), none["next_cursor"].is_null(), names(&none).len()), (Some(0), true, 0));
        let item = &bans_page(&pool, &group, &query(Some(&format!("{run}mo")), None, 30)).await.unwrap()["items"][0];
        assert_eq!(item["reason"], "r");
        assert!(item["banned_at"].is_i64() && item.get("by").is_some() && item.get("avatar").is_some());
        let item = &timeouts_page(&pool, &group, &query(Some(&format!("{run}mo")), None, 30)).await.unwrap()["items"][0];
        assert!(item["created_at"].is_i64() && item["until"].is_i64() && item["member"] == false);
        assert_eq!(ban_count(&pool, &group).await.unwrap(), 6);
        sqlx::query("DELETE FROM groups WHERE name = $1").bind(&group).execute(&pool).await.unwrap();
        let mut all = ids.clone();
        all.push(gone);
        sqlx::query("DELETE FROM users WHERE id = ANY($1)").bind(&all).execute(&pool).await.unwrap();
    }

    #[test]
    fn a_role_reaches_what_its_shaper_holds() {
        let shaper = Shaper { owner: false, admin: false, perms: ROLES | KICK };
        assert!(shaper.reaches(0));
        assert!(shaper.reaches(ROLES));
        assert!(shaper.reaches(ROLES | KICK));
        assert!(!shaper.reaches(BAN));
        assert!(!shaper.reaches(VOICE));
        assert!(!shaper.reaches(ROLES | KICK | APPEARANCE));
        assert!(Shaper { owner: true, admin: false, perms: 0 }.reaches(ALL));
        assert!(Shaper { owner: false, admin: true, perms: 0 }.reaches(ALL));
    }

    #[test]
    fn nobody_acts_on_themselves_and_only_an_owner_on_an_owner() {
        let [me, them] = [uuid::Uuid::from_u128(1), uuid::Uuid::from_u128(2)];
        assert!(may_touch(me, false, them, false));
        assert!(!may_touch(me, false, me, false), "not yourself");
        assert!(!may_touch(me, true, me, true), "not even an owner on themselves");
        assert!(!may_touch(me, false, them, true), "a role does not touch an owner");
        assert!(may_touch(me, true, them, true), "an owner may another owner");
    }

    #[test]
    fn a_line_is_its_authors_to_delete_and_the_kick_powers() {
        let [me, them] = [uuid::Uuid::from_u128(1), uuid::Uuid::from_u128(2)];
        assert!(may_delete(me, false, false, Some(me), false));
        assert!(!may_delete(me, false, false, Some(them), false));
        assert!(may_delete(me, false, true, Some(them), false));
        assert!(!may_delete(me, false, true, Some(them), true));
        assert!(may_delete(me, true, true, Some(them), true));
        assert!(!may_delete(me, false, false, None, false));
        assert!(may_delete(me, false, true, None, false));
    }

    #[test]
    fn the_moderation_powers_are_kick_and_ban() {
        assert_eq!(MODERATE, KICK | BAN);
        assert_eq!(MODERATE & (APPEARANCE | ROLES | CHANNELS | VOICE), 0);
    }

    #[test]
    fn a_log_cursor_reads_back_what_it_wrote() {
        let c = LogCursor { ms: 1_729_000_000_123, seq: 4, channel: "general".to_owned() };
        assert_eq!(c.text(), "1729000000123-4.general");
        assert_eq!(LogCursor::read(&c.text()).unwrap(), c);
        for bad in ["", "1-0", "1-0.", "x-0.general", "1.general", "1-0-0.general", ".general"] {
            let e = LogCursor::read(bad).unwrap_err();
            assert_eq!((e.0, e.1.as_str()), (StatusCode::BAD_REQUEST, "bad cursor"), "{bad:?}");
        }
    }

    fn line(id: &str, text: &str) -> crate::chat::Line {
        serde_json::from_value(json!({
            "id": id, "from": "al", "text": text, "verified": true, "groups": [],
            "avatar": null, "oauth_verified": false, "at": 0
        }))
        .unwrap()
    }

    #[test]
    fn a_members_log_is_newest_first_once_each_and_paged() {
        let found = vec![
            ("g/general".to_owned(), line("100-0", "a")),
            ("g/clips".to_owned(), line("300-0", "b")),
            ("g/clips".to_owned(), line("300-0", "b")),
            ("g/general".to_owned(), line("300-0", "c")),
            ("g/general".to_owned(), line("200-1", "d")),
            ("other/general".to_owned(), line("900-0", "e")),
        ];
        let (page, next) = merge_log("g", found.clone(), 3);
        let got: Vec<(&str, &str)> = page.iter().map(|(c, l)| (c.as_str(), l.text.as_str())).collect();
        assert_eq!(got, vec![("general", "c"), ("clips", "b"), ("general", "d")]);
        assert_eq!(next.as_deref(), Some("200-1.general"));
        let after = LogCursor::read(next.as_deref().unwrap()).unwrap();
        let rest: Vec<&str> = found.iter().filter(|(room, l)| room.starts_with("g/") && log_key(l, &room[2..]) < after.key()).map(|(_, l)| l.text.as_str()).collect();
        assert_eq!(rest, vec!["a"]);
        let (whole, end) = merge_log("g", found, 50);
        assert_eq!(whole.len(), 4);
        assert_eq!(end, None, "the last page says there is no next");
    }

    #[test]
    fn a_channel_save_touches_the_roles_kept_or_let_go() {
        let [a, b, c] = [uuid::Uuid::from_u128(1), uuid::Uuid::from_u128(2), uuid::Uuid::from_u128(3)];
        assert_eq!(changed_roles(&[a, b], &[b, c]), vec![a, c]);
        assert_eq!(changed_roles(&[a], &[a]), Vec::<uuid::Uuid>::new());
        assert_eq!(changed_roles(&[], &[c, a]), vec![a, c]);
        assert_eq!(changed_roles(&[b], &[]), vec![b]);
    }

    #[test]
    fn every_route_that_can_take_sight_drops_the_unseeing() {
        let src = include_str!("group_mod.rs");
        let body_of = |name: &str| {
            let from = src.find(&format!("\nasync fn {name}(")).unwrap_or_else(|| panic!("{name}"));
            let body = &src[from..];
            &body[..body.find("\n}\n").unwrap()]
        };
        for route in ["create_role", "save_role", "delete_role", "take_role", "set_channel_roles", "transfer_ownership", "revoke_owner"] {
            let mut body = body_of(route);
            if route == "set_channel_roles" {
                assert!(body.contains("|channel| keep_channel(&s, &group, channel, &who, &body)).await"), "{route}");
                body = body_of("keep_channel");
            }
            assert!(["&s", "s"].iter().any(|s| body.contains(&format!("crate::voice::drop_unseeing({s}, &group, "))), "{route}");
        }
        let made = &src[src.find("\nasync fn create_role(").unwrap()..];
        assert!(made[..made.find("\n}\n").unwrap()].contains("if !channels.is_empty() {\n        crate::voice::drop_unseeing"));
    }

    #[tokio::test]
    #[ignore]
    async fn handing_the_group_on_or_a_new_role_keeping_a_channel_takes_sight() {
        use crate::auth::tests::{row, test_db};
        let pool = test_db().await;
        let run = std::process::id();
        let group = format!("hog{run}");
        sqlx::query("INSERT INTO groups (name, badge, color) VALUES ($1, 'HOG', '#5865f2')").bind(&group).execute(&pool).await.unwrap();
        sqlx::query("INSERT INTO channels (server, name, kind) VALUES ($1, 'staff', 'voice'), ($1, 'lounge', 'voice')").bind(&group).execute(&pool).await.unwrap();
        let staff: uuid::Uuid = sqlx::query_scalar("INSERT INTO roles (group_name, name, color) VALUES ($1, 'staff', '#ffffff') RETURNING id").bind(&group).fetch_one(&pool).await.unwrap();
        sqlx::query("INSERT INTO channel_roles (server, channel, role_id) VALUES ($1, 'staff', $2)").bind(&group).bind(staff).execute(&pool).await.unwrap();
        let al = row(&pool, &format!("hog{run}-al"), Some("h")).await;
        let bo = row(&pool, &format!("hog{run}-bo"), Some("h")).await;
        for user in [al, bo] {
            sqlx::query("INSERT INTO memberships (name, group_name, user_id, owner) SELECT name, $1, id, id = $3 FROM users WHERE id = $2")
                .bind(&group)
                .bind(user)
                .bind(al)
                .execute(&pool)
                .await
                .unwrap();
        }
        assert!(groups::may_see(&pool, &group, "staff", Some(al), false).await.unwrap(), "an owner sees a kept channel");
        sqlx::query("UPDATE memberships SET owner = (user_id = $2) WHERE group_name = $1").bind(&group).bind(bo).execute(&pool).await.unwrap();
        assert!(!groups::may_see(&pool, &group, "staff", Some(al), false).await.unwrap(), "handed on, the old owner is a member who holds no role of it");
        assert!(groups::may_see(&pool, &group, "lounge", Some(al), false).await.unwrap());

        let fresh: uuid::Uuid = sqlx::query_scalar("INSERT INTO roles (group_name, name, color) VALUES ($1, 'fresh', '#ffffff') RETURNING id").bind(&group).fetch_one(&pool).await.unwrap();
        let mut tx = pool.begin().await.unwrap();
        keep_channels(&mut tx, &group, fresh, &["lounge".to_string()], None).await.unwrap();
        tx.commit().await.unwrap();
        assert!(!groups::may_see(&pool, &group, "lounge", Some(al), false).await.unwrap(), "a new role nobody holds keeps the channel from the members in it");

        sqlx::query("DELETE FROM groups WHERE name = $1").bind(&group).execute(&pool).await.unwrap();
        sqlx::query("DELETE FROM users WHERE id = ANY($1)").bind(vec![al, bo]).execute(&pool).await.unwrap();
    }

    struct Keeps {
        db: sqlx::PgPool,
        redis: crate::timings::Redis,
        group: String,
        base: String,
        roles: std::collections::HashMap<&'static str, uuid::Uuid>,
        people: Vec<(&'static str, uuid::Uuid, String)>,
        server: tokio::task::JoinHandle<()>,
        since: String,
    }

    async fn keeps(tag: &str) -> Keeps {
        crate::auth::tests::test_db().await;
        keeps_in(tag, std::env::var("TEST_DATABASE_URL").unwrap().parse().unwrap()).await
    }

    async fn keeps_in(tag: &str, at: sqlx::postgres::PgConnectOptions) -> Keeps {
        keeps_on(tag, sqlx::postgres::PgPoolOptions::new().max_connections(8).connect_with(at).await.unwrap()).await
    }

    async fn keeps_on(tag: &str, db: sqlx::PgPool) -> Keeps {
        use crate::auth::tests::row;
        let mut s = crate::test_state(db.clone(), crate::shield::Config::from_vars(|_| None)).await;
        let redis = s.redis.clone();
        let run = std::process::id();
        let group = format!("{tag}{run}");
        sqlx::query("INSERT INTO groups (name, badge, color) VALUES ($1, 'RCS', '#5865f2')").bind(&group).execute(&db).await.unwrap();
        sqlx::query("INSERT INTO channels (server, name, home) VALUES ($1, 'general', true), ($1, 'staff', false), ($1, 'both', false)").bind(&group).execute(&db).await.unwrap();
        let mut roles = std::collections::HashMap::new();
        for (name, perms) in [("staff", 0), ("helpers", 0), ("shapers", ROLES), ("keepers", CHANNELS)] {
            let id: uuid::Uuid = sqlx::query_scalar("INSERT INTO roles (group_name, name, color, perms) VALUES ($1, $2, '#ffffff', $3) RETURNING id")
                .bind(&group)
                .bind(name)
                .bind(perms)
                .fetch_one(&db)
                .await
                .unwrap();
            roles.insert(name, id);
        }
        for (channel, role) in [("staff", "staff"), ("both", "staff"), ("both", "helpers")] {
            sqlx::query("INSERT INTO channel_roles (server, channel, role_id) VALUES ($1, $2, $3)").bind(&group).bind(channel).bind(roles[role]).execute(&db).await.unwrap();
        }
        let mut people = Vec::new();
        for (who, role) in [("owner", None), ("holder", Some("staff")), ("helper", Some("helpers")), ("shaper", Some("shapers")), ("keeper", Some("keepers")), ("member", None), ("admin", None), ("stranger", None)] {
            let name = format!("{tag}{run}-{who}");
            let id = row(&db, &name, Some("h")).await;
            let token = format!("{0}{0}", id.simple());
            sqlx::query("INSERT INTO logins (token_hash, user_id, name, expires_at) VALUES (sha256(convert_to($1, 'UTF8')), $2, $3, now() + interval '1 day')").bind(&token).bind(id).bind(&name).execute(&db).await.unwrap();
            if !matches!(who, "admin" | "stranger") {
                sqlx::query("INSERT INTO memberships (name, group_name, user_id, owner) VALUES ($1, $2, $3, $4)").bind(&name).bind(&group).bind(id).bind(who == "owner").execute(&db).await.unwrap();
            }
            if who == "admin" {
                s.admins = vec![crate::auth::Account { id, name }];
            }
            people.push((who, id, token));
            if let Some(role) = role {
                sqlx::query("INSERT INTO role_members (role_id, user_id) VALUES ($1, $2)").bind(roles[role]).bind(id).execute(&db).await.unwrap();
            }
        }
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}/api/groups/{group}", listener.local_addr().unwrap());
        let server = tokio::spawn(async move { axum::serve(listener, crate::router(s)).await.unwrap() });
        let mut k = Keeps { db, redis, group, base, roles, people, server, since: "0-0".to_owned() };
        k.facts().await;
        k
    }

    async fn behind(db: &sqlx::PgPool, holder: i32) -> i64 {
        sqlx::query_scalar(
            "WITH RECURSIVE behind AS (
                 SELECT $1 AS pid UNION SELECT a.pid FROM pg_stat_activity a JOIN behind b ON b.pid = ANY(pg_blocking_pids(a.pid))
             ) SELECT count(*) - 1 FROM behind",
        )
        .bind(holder)
        .fetch_one(db)
        .await
        .unwrap()
    }

    async fn waiting(db: &sqlx::PgPool, holder: i32, n: i64) {
        for _ in 0..200 {
            if behind(db, holder).await >= n {
                return;
            }
            tokio::time::sleep(std::time::Duration::from_millis(20)).await;
        }
        panic!("{n} should wait");
    }

    impl Keeps {
        fn ask(&self, method: &str, who: &str, path: &str) -> reqwest::RequestBuilder {
            let cookie = self.people.iter().find(|p| p.0 == who).map(|p| format!("login={}", p.2)).unwrap_or_default();
            reqwest::Client::new().request(method.parse().unwrap(), format!("{}{path}", self.base)).header("cookie", cookie)
        }

        async fn send(&self, method: &str, who: &str, path: &str, body: Value) -> (StatusCode, Value) {
            let res = self.ask(method, who, path).json(&body).send().await.unwrap();
            (res.status(), res.json().await.unwrap_or_default())
        }

        async fn hold(&self, who: &str, role: uuid::Uuid) {
            let id = self.people.iter().find(|p| p.0 == who).unwrap().1;
            sqlx::query("INSERT INTO role_members (role_id, user_id) VALUES ($1, $2)").bind(role).bind(id).execute(&self.db).await.unwrap();
        }

        async fn all_kept(&self) -> Vec<(String, uuid::Uuid)> {
            sqlx::query_as("SELECT channel, role_id FROM channel_roles WHERE server = $1 ORDER BY channel, role_id").bind(&self.group).fetch_all(&self.db).await.unwrap()
        }

        async fn facts(&mut self) -> Vec<(String, Value)> {
            self.every_fact().await.into_iter().filter(|(what, _)| what == "role" || what == "unrole").collect()
        }

        async fn every_fact(&mut self) -> Vec<(String, Value)> {
            let after: redis::streams::StreamRangeReply = redis::AsyncCommands::xrange(&mut self.redis, crate::presence::EVENTS_KEY, format!("({}", self.since), "+").await.unwrap();
            if let Some(last) = after.ids.last() {
                self.since = last.id.clone();
            }
            after
                .ids
                .iter()
                .filter(|e| e.get::<String>("name").as_deref() == Some(self.group.as_str()))
                .map(|e| (e.get::<String>("what").unwrap(), serde_json::from_str(&e.get::<String>("data").unwrap()).unwrap()))
                .collect()
        }

        async fn behind(&self, holder: i32) -> i64 {
            behind(&self.db, holder).await
        }

        async fn waiting(&self, holder: i32, n: i64) {
            waiting(&self.db, holder, n).await
        }

        async fn one_then_the_other(&self, mut hold: sqlx::Transaction<'_, sqlx::Postgres>, path: &str, first: Value, second: Value) -> [(StatusCode, Value); 2] {
            let holder: i32 = sqlx::query_scalar("SELECT pg_backend_pid()").fetch_one(&mut *hold).await.unwrap();
            let answered = std::sync::atomic::AtomicBool::new(false);
            let late = async {
                self.waiting(holder, 1).await;
                let said = self.send("PUT", "keeper", path, second).await;
                answered.store(true, std::sync::atomic::Ordering::SeqCst);
                said
            };
            let release = async {
                while !answered.load(std::sync::atomic::Ordering::SeqCst) && self.behind(holder).await < 2 {
                    tokio::time::sleep(std::time::Duration::from_millis(20)).await;
                }
                hold.commit().await.unwrap();
            };
            let (one, two, ()) = tokio::join!(self.send("PUT", "owner", path, first), late, release);
            [one, two]
        }

        async fn swapped_under(&self, lock: &str, who: &str, path: &str, body: Value, [taken, taker]: [&str; 2]) -> StatusCode {
            let mut hold = self.db.begin().await.unwrap();
            sqlx::query(&format!("LOCK TABLE {lock} MODE")).execute(&mut *hold).await.unwrap();
            let holder: i32 = sqlx::query_scalar("SELECT pg_backend_pid()").fetch_one(&mut *hold).await.unwrap();
            let swap = async {
                self.waiting(holder, 1).await;
                for (from, to) in [(taken, format!("{taken}-old")), (taker, taken.to_owned())] {
                    sqlx::query("UPDATE channels SET name = $3 WHERE server = $1 AND name = $2").bind(&self.group).bind(from).bind(to).execute(&mut *hold).await.unwrap();
                }
                hold.commit().await.unwrap();
            };
            tokio::join!(self.send("PUT", who, path, body), swap).0.0
        }

        async fn done(self) {
            self.server.abort();
            sqlx::query("DELETE FROM groups WHERE name = $1").bind(&self.group).execute(&self.db).await.unwrap();
            sqlx::query("DELETE FROM users WHERE id = ANY($1)").bind(self.people.iter().map(|p| p.1).collect::<Vec<_>>()).execute(&self.db).await.unwrap();
        }
    }

    struct Saved {
        what: &'static str,
        method: &'static str,
        path: String,
        body: Box<dyn Fn(usize) -> Value + Sync>,
        read: String,
        lane: Option<String>,
    }

    impl Saved {
        fn turn(&self, value: usize, turn: Value) -> Value {
            let mut body = (self.body)(value);
            body["turn"] = turn;
            body
        }
    }

    async fn saves_of(k: &Keeps) -> Vec<Saved> {
        sqlx::query("UPDATE memberships SET owner = true WHERE group_name = $1 AND name LIKE '%-helper'").bind(&k.group).execute(&k.db).await.unwrap();
        let staff = k.roles["staff"];
        let ids = [k.roles["helpers"], k.roles["shapers"], k.roles["keepers"]];
        let member = k.people.iter().find(|p| p.0 == "member").unwrap().1;
        let named: String = sqlx::query_scalar("SELECT name FROM users WHERE id = $1").bind(member).fetch_one(&k.db).await.unwrap();
        let of_group = |column: &str| format!("SELECT COALESCE({column}::text, '') FROM groups WHERE name = $1");
        let of_role = |column: &str| format!("SELECT {column}::text FROM roles WHERE group_name = $1 AND id = '{staff}'");
        let room: uuid::Uuid = sqlx::query_scalar("SELECT uid FROM channels WHERE server = $1 AND name = 'staff'").bind(&k.group).fetch_one(&k.db).await.unwrap();
        let words = ["one", "two", "three"];
        let colors = ["#111111", "#222222", "#333333"];
        let badges = ["ONE", "TWO", "TRE"];
        let save = |what, method, path: &str, lane: Option<&str>, read, body: Box<dyn Fn(usize) -> Value + Sync>| Saved { what, method, path: path.to_owned(), body, read, lane: lane.map(str::to_owned) };
        let title = k.group.clone();
        vec![
            save("about", "PUT", "/about", None, of_group("about"), Box::new(move |i| json!({ "about": words[i] }))),
            save("tab title", "PUT", "/tab-title", None, of_group("tab_title"), Box::new(move |i| json!({ "tab_title": words[i] }))),
            save("color", "PUT", "/color", None, of_group("color || COALESCE(text_color, '')"), Box::new(move |i| json!({ "color": colors[i], "text_color": colors[2 - i] }))),
            save("name", "PUT", "/name", None, of_group("title"), Box::new(move |i| json!({ "name": format!("{title}{}", words[i]) }))),
            save("badge", "PUT", "/badge", None, of_group("badge"), Box::new(move |i| json!({ "badge": badges[i] }))),
            save("owner role", "PUT", "/owner-role", None, of_group("owner_role"), Box::new(move |i| json!({ "name": words[i] }))),
            save("role name", "PATCH", &format!("/roles/{staff}"), None, of_role("name"), Box::new(move |i| json!({ "name": format!("role {}", words[i]) }))),
            save("role color", "PATCH", &format!("/roles/{staff}"), None, of_role("color"), Box::new(move |i| json!({ "color": colors[i] }))),
            save("role cooldown", "PATCH", &format!("/roles/{staff}"), None, of_role("cooldown"), Box::new(|i| json!({ "cooldown": 10 * (i + 1) }))),
            save("role powers", "PATCH", &format!("/roles/{staff}"), None, of_role("perms"), Box::new(|i| json!({ "perms": { "kick": i == 0, "ban": i == 1 } }))),
            save("whole role", "PUT", &format!("/roles/{staff}"), None, of_role("name || cooldown"), Box::new(move |i| json!({ "name": format!("whole {}", words[i]), "color": colors[i], "cooldown": i }))),
            save("channel cooldown", "PUT", "/channels/staff/cooldown", Some("staff"), "SELECT cooldown::text FROM channels WHERE server = $1 AND name = 'staff'".to_owned(), Box::new(|i| json!({ "seconds": 10 * (i + 1) }))),
            save(
                "channel seers",
                "PUT",
                "/channels/both/roles",
                Some("both"),
                "SELECT COALESCE(string_agg(role_id::text, ' ' ORDER BY role_id), '') FROM channel_roles WHERE server = $1 AND channel = 'both'".to_owned(),
                Box::new(move |i| json!({ "roles": [ids[i]] })),
            ),
            save(
                "ban",
                "POST",
                "/ban",
                None,
                format!("SELECT COALESCE((SELECT reason FROM bans WHERE group_name = $1 AND user_id = '{member}'), '')"),
                Box::new(move |i| json!({ "name": named, "reason": words[i] })),
            ),
            save("channel about", "PUT", "/channels/staff", Some("staff"), "SELECT about FROM channels WHERE server = $1 AND name = 'staff'".to_owned(), Box::new(move |i| json!({ "about": words[i] }))),
            save("channel name", "PUT", "/channels/staff", Some(&room.to_string()), format!("SELECT name FROM channels WHERE server = $1 AND uid = '{room}'"), Box::new(move |i| json!({ "name": format!("room-{}", words[i]), "uid": room }))),
        ]
    }

    impl Keeps {
        async fn value(&self, save: &Saved) -> String {
            sqlx::query("UPDATE groups SET renamed_at = NULL, badge_changed_at = NULL WHERE name = $1").bind(&self.group).execute(&self.db).await.unwrap();
            sqlx::query_scalar(&save.read).bind(&self.group).fetch_one(&self.db).await.unwrap()
        }

        async fn says(&self, who: &str, save: &Saved, value: usize, turn: Option<Value>) -> (StatusCode, Value) {
            let body = turn.map_or_else(|| (save.body)(value), |turn| save.turn(value, turn));
            let said = self.send(save.method, who, &save.path, body).await;
            assert!(said.1["turn"].is_null(), "{}: an answer names no turn: {}", save.what, said.1);
            said
        }

        async fn seen(&self, who: &str, channel: Option<&str>) -> Value {
            let room = self.send("GET", who, "", json!({})).await.1;
            match channel {
                Some(channel) => room["channels"].as_array().unwrap().iter().find(|c| c["name"] == channel || c["uid"] == channel).unwrap()["save_seq"].clone(),
                None => room["save_seq"].clone(),
            }
        }
    }

    impl Keeps {
        async fn heard(&mut self) -> usize {
            let after: redis::streams::StreamRangeReply = redis::AsyncCommands::xrange(&mut self.redis, crate::presence::EVENTS_KEY, format!("({}", self.since), "+").await.unwrap();
            if let Some(last) = after.ids.last() {
                self.since = last.id.clone();
            }
            after.ids.iter().filter(|e| e.get::<String>("name").as_deref() == Some(self.group.as_str())).count()
        }
    }

    const PASSED: StatusCode = StatusCode::CONFLICT;

    fn is_left((status, body): (StatusCode, Value)) -> bool {
        let some_parts = status == StatusCode::OK && body["left"].as_array().is_some_and(|left| !left.is_empty());
        some_parts || status == PASSED && body == json!({ "error": "changed somewhere else", "code": "save_left" })
    }

    #[tokio::test]
    #[ignore]
    async fn an_older_save_that_comes_last_is_not_written() {
        let k = keeps("svo").await;
        for save in saves_of(&k).await {
            let what = save.what;
            assert!(k.says("owner", &save, 1, Some(json!({ "page": what, "n": 2 }))).await.0.is_success(), "{what}");
            let newest = k.value(&save).await;
            assert!(is_left(k.says("owner", &save, 0, Some(json!({ "page": what, "n": 1 }))).await), "{what}: the older press is told apart");
            assert_eq!(k.value(&save).await, newest, "{what}: the newer press stands");
            assert!(k.says("owner", &save, 1, Some(json!({ "page": what, "n": 2 }))).await.0.is_success(), "{what}: a press that is stored is stored");
            assert!(k.says("owner", &save, 1, Some(json!({ "page": what, "n": 4 }))).await.0.is_success(), "{what}: the same words again");
            assert!(is_left(k.says("owner", &save, 0, Some(json!({ "page": what, "n": 3 }))).await), "{what}: words put back by a newer press stay too");
            assert_eq!(k.value(&save).await, newest, "{what}");
            assert!(k.says("owner", &save, 0, Some(json!({ "page": what, "n": 5 }))).await.0.is_success(), "{what}");
            assert_ne!(k.value(&save).await, newest, "{what}: the next press is written");
        }
        k.done().await;
    }

    #[tokio::test]
    #[ignore]
    async fn a_stored_press_that_comes_once_more_is_told_again() {
        let mut k = keeps("svy").await;
        for save in saves_of(&k).await {
            let what = save.what;
            let press = || Some(json!({ "page": what, "n": 1 }));
            assert!(k.says("owner", &save, 1, press()).await.0.is_success(), "{what}");
            let banned = "SELECT max(banned_at)::text FROM bans WHERE group_name = $1";
            let since: Option<String> = sqlx::query_scalar(banned).bind(&k.group).fetch_one(&k.db).await.unwrap();
            assert!(k.heard().await > 0, "{what}: told once");
            assert!(k.says("owner", &save, 1, press()).await.0.is_success(), "{what}");
            assert_eq!(k.heard().await > 0, !["channel seers", "channel about", "channel name"].contains(&what), "{what}: told again, for whoever missed it");
            assert_eq!(since, sqlx::query_scalar::<_, Option<String>>(banned).bind(&k.group).fetch_one(&k.db).await.unwrap(), "a ban is not made anew");
        }
        k.done().await;
    }

    #[tokio::test]
    #[ignore]
    async fn a_save_sent_once_more_leaves_what_somebody_else_changed() {
        let k = keeps("svr").await;
        for save in saves_of(&k).await {
            let what = save.what;
            let press = |n: i64, seen: &Value| Some(json!({ "page": what, "n": n, "seen": seen }));
            let seen = k.seen("owner", save.lane.as_deref()).await;
            assert!(k.says("owner", &save, 0, press(1, &seen)).await.0.is_success(), "{what}");
            let mine = k.value(&save).await;
            assert!(k.says("helper", &save, 1, None).await.0.is_success(), "{what}");
            let theirs = k.value(&save).await;
            assert_ne!(mine, theirs, "{what}");
            assert!(is_left(k.says("owner", &save, 0, press(1, &seen)).await), "{what}: a stored press comes once more");
            assert!(is_left(k.says("owner", &save, 0, press(2, &seen)).await), "{what}: a press that never came, sent late");
            assert!(is_left(k.says("owner", &save, 0, Some(json!({ "page": what, "n": 2 }))).await), "{what}: the first try of it, later still");
            assert_eq!(k.value(&save).await, theirs, "{what}: the other change stands");
            let seen = k.seen("owner", save.lane.as_deref()).await;
            assert!(k.says("owner", &save, 0, press(3, &seen)).await.0.is_success(), "{what}: a change that was seen before the press is written over");
            assert_eq!(k.value(&save).await, mine, "{what}");
            let seen = k.seen("owner", save.lane.as_deref()).await;
            for value in [1, 0] {
                k.value(&save).await;
                assert!(k.says("helper", &save, value, None).await.0.is_success(), "{what}");
            }
            assert!(is_left(k.says("owner", &save, 2, press(4, &seen)).await), "{what}: changed and changed back");
            assert_eq!(k.value(&save).await, mine, "{what}");
            assert!(k.says("owner", &save, 2, Some(json!({ "page": what, "n": 5 }))).await.0.is_success(), "{what}: a first try is written as ever");
            assert_ne!(k.value(&save).await, mine, "{what}");
        }
        k.done().await;
    }

    #[tokio::test]
    #[ignore]
    async fn a_late_first_save_hides_no_change_of_who_sees_a_channel_and_the_other_fields_end_as_before() {
        let k = keeps("svh").await;
        for save in saves_of(&k).await {
            let what = save.what;
            let seen = k.seen("owner", save.lane.as_deref()).await;
            for value in [0, 1] {
                assert!(k.says("helper", &save, value, Some(json!({ "page": what, "n": value + 1 }))).await.0.is_success(), "{what}");
                k.value(&save).await;
            }
            let theirs = k.value(&save).await;
            let written = |said: &(StatusCode, Value)| said.0.is_success() && said.1["left"].is_null();
            assert!(written(&k.says("owner", &save, 0, Some(json!({ "page": what, "n": 1 }))).await), "{what}: a first try is written as ever");
            let mine = k.value(&save).await;
            assert_ne!(mine, theirs, "{what}");
            let late = k.says("owner", &save, 2, Some(json!({ "page": what, "n": 2, "seen": seen }))).await;
            if what == "channel seers" {
                assert!(is_left(late), "{what}: pressed before the other change was seen");
                let reloaded = json!({ "page": format!("new {what}"), "n": 1, "seen": seen, "after": [[what, 2]] });
                assert!(is_left(k.says("owner", &save, 2, Some(reloaded)).await), "{what}: after a reload too");
                assert_eq!(k.value(&save).await, mine, "{what}");
            } else {
                assert!(written(&late), "{what}: {}", late.1);
                assert_ne!(k.value(&save).await, mine, "{what}");
            }
        }
        k.done().await;
    }

    #[tokio::test]
    #[ignore]
    async fn late_saves_of_one_page_in_a_row_are_all_written() {
        let k = keeps("svc").await;
        for save in saves_of(&k).await {
            let what = save.what;
            assert!(k.says("helper", &save, 2, Some(json!({ "page": what, "n": 1 }))).await.0.is_success(), "{what}");
            let seen = k.seen("owner", save.lane.as_deref()).await;
            k.value(&save).await;
            assert!(k.says("owner", &save, 0, Some(json!({ "page": what, "n": 1 }))).await.0.is_success(), "{what}");
            let new = format!("new {what}");
            for (n, page, value) in [(2, what, 1), (3, what, 2), (1, new.as_str(), 0), (2, new.as_str(), 1)] {
                let before = k.value(&save).await;
                let after = if page == new { json!([[what, 3]]) } else { json!([]) };
                let said = k.says("owner", &save, value, Some(json!({ "page": page, "n": n, "seen": seen, "after": after }))).await;
                assert!(said.0.is_success() && said.1["left"].is_null(), "{what}: press {n} of {page}: {}", said.1);
                assert_ne!(k.value(&save).await, before, "{what}: press {n} of {page}");
            }
        }
        k.done().await;
    }

    #[tokio::test]
    #[ignore]
    async fn a_late_first_role_opens_no_channel_that_somebody_else_closed() {
        let k = keeps("svx").await;
        let (red, blue) = (k.roles["staff"], k.roles["helpers"]);
        saves_of(&k).await;
        let path = "/channels/both/roles";
        let (everyone, takes_red_off) = (json!({ "roles": [] }), json!({ "roles": [], "add": [], "remove": [red] }));
        let yellow = async || k.send("POST", "owner", "/roles", json!({ "name": "yellow", "color": "#ffff00" })).await.1["id"].clone();
        let hides = json!({ "roles": [blue], "add": [], "remove": [blue] });
        let orders = [
            ("blue kept, then everyone", vec![json!({ "roles": [blue] })], false, everyone, vec![red, blue]),
            ("hidden, then red off", vec![json!({ "roles": [blue] }), hides], false, takes_red_off.clone(), vec![red]),
            ("its only role deleted, then red off", vec![json!({ "roles": [] })], true, takes_red_off, vec![red]),
        ];
        let both_ways = orders.into_iter().enumerate().flat_map(|(i, order)| [(i, true, order.clone()), (i, false, order)]);
        for (i, his_turn, (order, his, deletes, next, want)) in both_ways {
            let turned = |mut body: Value, turn: Value| {
                body["turn"] = turn;
                body
            };
            let page = format!("page {i} {his_turn}");
            let order = format!("{order}, his saves with a turn {his_turn}");
            assert!(k.send("PUT", "owner", path, json!({ "roles": [] })).await.0.is_success(), "{order}");
            let seen = k.seen("owner", Some("both")).await;
            let role = if deletes { yellow().await } else { Value::Null };
            for (n, mut body) in his.into_iter().enumerate() {
                if deletes {
                    body["roles"] = json!([role]);
                }
                let body = if his_turn { turned(body, json!({ "page": page, "n": n + 1 })) } else { body };
                let said = k.send("PUT", "helper", path, body).await;
                assert!(said.0.is_success(), "{order}: {}", said.1);
            }
            if deletes {
                let gone = k.ask("DELETE", "helper", &format!("/roles/{}", role.as_str().unwrap())).send().await.unwrap();
                assert!(gone.status().is_success(), "{order}");
            }
            let hidden: bool = sqlx::query_scalar("SELECT hidden FROM channels WHERE server = $1 AND name = 'both'").bind(&k.group).fetch_one(&k.db).await.unwrap();
            assert_eq!(hidden, i > 0, "{order}");
            let first = k.send("PUT", "owner", path, turned(json!({ "roles": [red], "add": [red], "remove": [] }), json!({ "page": page, "n": 1 }))).await;
            assert!(first.0.is_success(), "{order}: {}", first.1);
            let late = k.send("PUT", "owner", path, turned(next, json!({ "page": page, "n": 2, "seen": seen }))).await;
            assert!(is_left(late), "{order}");
            let mut sees: Vec<uuid::Uuid> = k.all_kept().await.into_iter().filter(|(channel, _)| channel == "both").map(|(_, role)| role).collect();
            let mut want = want;
            sees.sort();
            want.sort();
            assert_eq!(sees, want, "{order}");
            let hidden: bool = sqlx::query_scalar("SELECT hidden FROM channels WHERE server = $1 AND name = 'both'").bind(&k.group).fetch_one(&k.db).await.unwrap();
            assert!(!hidden, "{order}: her first role was written over it");
        }
        k.done().await;
    }

    #[tokio::test]
    #[ignore]
    async fn a_slow_first_save_of_who_sees_a_channel_undoes_nothing_somebody_else_changed_meanwhile() {
        let k = keeps("sxa").await;
        saves_of(&k).await;
        let [red, blue, green] = ["staff", "helpers", "shapers"].map(|name| k.roles[name]);
        let save = async |who: &str, mut body: Value, turn: Value| {
            body["turn"] = turn;
            k.send("PUT", who, "/channels/both/roles", body).await
        };
        let sees = async || {
            let kept: Vec<uuid::Uuid> = k.all_kept().await.into_iter().filter(|(channel, _)| channel == "both").map(|(_, role)| role).collect();
            let hidden: bool = sqlx::query_scalar("SELECT hidden FROM channels WHERE server = $1 AND name = 'both'").bind(&k.group).fetch_one(&k.db).await.unwrap();
            (kept, hidden)
        };
        let kept_to = |role: uuid::Uuid| json!({ "roles": [role] });
        let everyone = || json!({ "roles": [] });
        let adds_red = || json!({ "roles": [red], "add": [red], "remove": [] });
        let hides = || json!({ "roles": [green], "add": [], "remove": [green] });
        let adds_blue = || json!({ "roles": [green, blue], "add": [blue], "remove": [] });
        let lets_red_go = || json!({ "roles": [green], "add": [], "remove": [red] });
        let pair = |one: uuid::Uuid, two: uuid::Uuid| json!({ "roles": [one, two] });
        let undone = [
            ("everyone, then red alone, while he keeps it to blue", kept_to(green), kept_to(blue), vec![everyone(), kept_to(red)], (vec![blue], false)),
            ("red, while he hides it", kept_to(green), hides(), vec![adds_red()], (vec![], true)),
            ("red, while he opens it", kept_to(green), everyone(), vec![adds_red()], (vec![], false)),
            ("red off, while he takes the other one off", pair(red, green), hides(), vec![lets_red_go()], (vec![red], false)),
            ("both off for everyone, while he takes green off", pair(red, green), kept_to(red), vec![json!({ "roles": [], "add": [], "remove": [red, green] })], (vec![red], false)),
        ];
        let beside = [
            ("red, while he adds blue", kept_to(green), adds_blue(), adds_red(), vec![green, blue, red]),
            ("red, while he keeps everyone's channel to blue", everyone(), kept_to(blue), adds_red(), vec![blue, red]),
            ("red off, while he adds blue", pair(red, green), adds_blue(), lets_red_go(), vec![green, blue]),
        ];
        let sorted = |mut roles: Vec<uuid::Uuid>| {
            roles.sort();
            roles
        };
        let began = async |order: &str, page: &str, start: Value, his: Value| {
            assert!(k.send("PUT", "helper", "/channels/both/roles", start).await.0.is_success(), "{order}");
            let seen = k.seen("owner", Some("both")).await;
            assert!(save("helper", his, json!({ "page": page, "n": 1 })).await.0.is_success(), "{order}");
            seen
        };
        for (i, (order, start, his, hers, want)) in undone.into_iter().enumerate() {
            let page = format!("page {i}");
            let seen = began(order, &page, start, his).await;
            assert_eq!(sees().await, want, "{order}: his change is stored");
            for (n, body) in hers.into_iter().enumerate() {
                assert!(is_left(save("owner", body, json!({ "page": page, "n": n + 1, "seen": seen })).await), "{order}: her save {}", n + 1);
                assert_eq!(sees().await, want, "{order}: after her save {}", n + 1);
            }
            let now = k.seen("owner", Some("both")).await;
            assert!(save("owner", kept_to(red), json!({ "page": page, "n": 9, "seen": now })).await.0.is_success(), "{order}: pressed again over what she can see");
            assert_eq!(sees().await, (vec![red], false), "{order}");
        }
        for (i, (order, start, his, hers, want)) in beside.into_iter().enumerate() {
            let page = format!("beside {i}");
            let seen = began(order, &page, start, his).await;
            let said = save("owner", hers, json!({ "page": page, "n": 1, "seen": seen })).await;
            assert!(said.0.is_success(), "{order}: {}", said.1);
            let (kept, hidden) = sees().await;
            assert_eq!((sorted(kept), hidden), (sorted(want), false), "{order}: both stay");
        }
        k.done().await;
    }

    #[tokio::test]
    #[ignore]
    async fn a_first_save_that_says_what_it_had_seen_is_written_when_nobody_else_changed_the_channel() {
        let k = keeps("sxb").await;
        saves_of(&k).await;
        let [red, blue] = ["staff", "helpers"].map(|name| json!([k.roles[name]]));
        let save = async |who: &str, roles: &Value, turn: Value| k.send("PUT", who, "/channels/both/roles", json!({ "roles": roles, "turn": turn })).await;
        let sees = async || json!(k.all_kept().await.into_iter().filter(|(channel, _)| channel == "both").map(|(_, role)| role).collect::<Vec<_>>());
        let seen = k.seen("owner", Some("both")).await;
        assert!(k.send("PUT", "helper", "/channels/both/cooldown", json!({ "seconds": 30 })).await.0.is_success());
        assert!(k.send("PUT", "helper", "/channels/staff/roles", json!({ "roles": blue })).await.0.is_success());
        for (page, n, roles, after) in [("p", 1, &red, json!([])), ("p", 2, &blue, json!([])), ("new", 1, &red, json!([["p", 2]])), ("new", 2, &blue, json!([["p", 2]]))] {
            let said = save("owner", roles, json!({ "page": page, "n": n, "seen": seen, "after": after })).await;
            assert!(said.0.is_success(), "press {n} of {page}: {}", said.1);
            assert_eq!(&sees().await, roles, "press {n} of {page}");
        }
        assert!(save("helper", &red, json!({ "page": "h", "n": 1 })).await.0.is_success());
        let told = [json!({ "page": "m", "n": 1 }), json!({ "page": "m", "n": 2, "seen": seen }), json!({ "page": "m", "n": 3, "seen": i64::MAX })];
        for turn in told {
            let said = save("member", &blue, turn).await;
            assert_eq!(said, (StatusCode::FORBIDDEN, json!({ "error": "you can't say who sees a channel" })), "who may not change it is told nothing else");
        }
        assert_eq!(sees().await, red);
        k.done().await;
    }

    #[tokio::test]
    #[ignore]
    async fn everyone_that_waited_opens_no_channel_its_deleted_role_hid() {
        after_a_deleted_yellow("gyd", "everyone").await;
    }

    #[tokio::test]
    #[ignore]
    async fn everyone_behind_a_slow_red_opens_no_channel_a_deleted_role_hid() {
        after_a_deleted_yellow("gyl", "red, then everyone").await;
    }

    #[tokio::test]
    #[ignore]
    async fn red_taken_off_in_a_list_that_still_has_the_deleted_role_hides_nothing() {
        after_a_deleted_yellow("gyt", "red, then red off").await;
    }

    #[tokio::test]
    #[ignore]
    async fn a_lone_slow_everyone_opens_a_channel_its_deleted_role_hid_only_when_it_says_nothing_it_had_seen() {
        after_a_deleted_yellow("gyw", "a lone everyone").await;
    }

    async fn after_a_deleted_yellow(tag: &str, order: &str) {
        let k = keeps(tag).await;
        saves_of(&k).await;
        let red = k.roles["staff"];
        let path = "/channels/both/roles";
        let save = async |who: &str, mut body: Value, turn: Value| {
            body["turn"] = turn;
            k.send("PUT", who, path, body).await
        };
        let yellow = async || k.send("POST", "owner", "/roles", json!({ "name": "yellow", "color": "#ffff00" })).await.1["id"].as_str().unwrap().parse::<uuid::Uuid>().unwrap();
        let everyone = || json!({ "roles": [] });
        let sees = async || -> (Vec<uuid::Uuid>, bool) {
            let hidden = sqlx::query_scalar("SELECT hidden FROM channels WHERE server = $1 AND name = 'both'").bind(&k.group).fetch_one(&k.db).await.unwrap();
            (k.all_kept().await.into_iter().filter(|(channel, _)| channel == "both").map(|(_, role)| role).collect(), hidden)
        };
        for (i, (named, older_before, older_after)) in [(true, false, false), (false, false, false), (true, true, false), (false, false, true), (true, false, true)].into_iter().enumerate() {
            let what = format!("his page is named {named}, an older api wrote before {older_before}, after {older_after}");
            let older = async |writes: bool| {
                if writes {
                    sqlx::query("UPDATE channels SET save_turns = save_turns #- '{fields,seers,rest}' #- '{fields,seers,made}' WHERE server = $1").bind(&k.group).execute(&k.db).await.unwrap();
                }
            };
            let kept_then_deleted = async || {
                let role = yellow().await;
                assert!(k.send("PUT", "helper", path, json!({ "roles": [role] })).await.0.is_success(), "{what}");
                older(older_before).await;
                let seen = k.seen("owner", Some("both")).await;
                let gone = k.ask("DELETE", "helper", &format!("/roles/{role}"));
                let gone = if named { gone.json(&json!({ "turn": { "page": format!("his {i}"), "n": 1 } })) } else { gone };
                assert_eq!(gone.send().await.unwrap().status(), StatusCode::NO_CONTENT, "{what}");
                older(older_after).await;
                assert_eq!(sees().await, (vec![], true), "{what}");
                (role, seen)
            };
            let page = format!("hers {i}");

            let (role, seen) = kept_then_deleted().await;
            if order == "a lone everyone" {
                assert!(is_left(save("owner", everyone(), json!({ "page": format!("seeing {page}"), "n": 1, "seen": seen })).await), "{what}: it had not seen the delete");
                assert_eq!(sees().await, (vec![], true), "{what}: it stays hidden");
                assert!(save("owner", everyone(), json!({ "page": page, "n": 1 })).await.0.is_success(), "{what}: it names nothing it had seen");
                assert_eq!(sees().await, (vec![], false), "{what}");
                continue;
            }
            if order == "everyone" {
                assert!(is_left(save("owner", everyone(), json!({ "page": page, "n": 1, "seen": seen })).await), "{what}");
                assert!(is_left(save("owner", everyone(), json!({ "page": format!("new {page}"), "n": 1, "seen": seen, "after": [[page, 1]] })).await), "{what}: after a reload too");
                let off = save("owner", json!({ "roles": [], "add": [], "remove": [role] }), json!({ "page": page, "n": 2, "seen": seen })).await;
                assert_eq!((off.0, &off.1["hidden"]), (StatusCode::OK, &json!(true)), "{what}: yellow off is what is stored");
                assert_eq!(save("owner", json!({ "roles": [role] }), json!({ "page": page, "n": 3, "seen": seen })).await.0, StatusCode::NOT_FOUND, "{what}: the role is gone");
                assert_eq!(sees().await, (vec![], true), "{what}: it stays hidden");
                let seen = k.seen("owner", Some("both")).await;
                assert!(save("owner", everyone(), json!({ "page": page, "n": 4, "seen": seen })).await.0.is_success(), "{what}");
                assert_eq!(sees().await, (vec![], false), "{what}: who has seen it hidden opens it");
                continue;
            }
            let first = save("owner", json!({ "roles": [role, red], "add": [red], "remove": [] }), json!({ "page": page, "n": 1 })).await;
            assert!(first.0.is_success(), "{what}: a first save is written whenever it comes");
            let next = if order == "red, then everyone" { everyone() } else { json!({ "roles": [role], "add": [], "remove": [red] }) };
            assert!(is_left(save("owner", next, json!({ "page": page, "n": 2, "seen": seen })).await), "{what}");
            assert_eq!(sees().await, (vec![red], false), "{what}: kept to red");
        }
        k.done().await;
    }

    #[tokio::test]
    #[ignore]
    async fn her_own_deleted_role_holds_back_her_other_tab_and_not_her_own_page() {
        let k = keeps("gyo").await;
        saves_of(&k).await;
        let path = "/channels/both/roles";
        let blue = k.roles["helpers"];
        let yellow = async || k.send("POST", "owner", "/roles", json!({ "name": "yellow", "color": "#ffff00" })).await.1["id"].as_str().unwrap().parse::<uuid::Uuid>().unwrap();
        let save = async |who: &str, roles: &[uuid::Uuid], turn: Value| k.send("PUT", who, path, json!({ "roles": roles, "turn": turn })).await;
        for (i, (his, names, [waiting, next, reloaded, tab])) in [
            (false, true, [true, true, true, false]),
            (false, false, [false, false, false, false]),
            (true, true, [false, false, false, false]),
        ]
        .into_iter()
        .enumerate()
        {
            for (case, written) in [("waiting", waiting), ("next", next), ("reloaded", reloaded), ("tab", tab)] {
                let what = format!("{case}, moss changed it before {his}, her page is named {names}");
                let page = format!("{case} {i}");
                let role = yellow().await;
                assert!(save("owner", &[role], json!({ "page": page, "n": 1 })).await.0.is_success(), "{what}");
                let seen = k.seen("owner", Some("both")).await;
                if his {
                    assert!(save("helper", &[blue], json!({ "page": page, "n": 1 })).await.0.is_success(), "{what}");
                    assert!(save("helper", &[role], json!({ "page": page, "n": 2 })).await.0.is_success(), "{what}");
                }
                let gone = if names { json!({ "turn": { "page": page, "n": 3 } }) } else { json!({}) };
                assert_eq!(k.send("DELETE", "owner", &format!("/roles/{role}"), gone).await.0, StatusCode::NO_CONTENT, "{what}");
                let turn = match case {
                    "waiting" => json!({ "page": page, "n": 2, "seen": seen }),
                    "next" => json!({ "page": page, "n": 4, "seen": seen }),
                    "reloaded" => json!({ "page": format!("new {page}"), "n": 1, "seen": seen, "after": [[page, 3]] }),
                    _ => json!({ "page": format!("tab {page}"), "n": 9, "seen": seen }),
                };
                let said = save("owner", &[], turn).await;
                assert_eq!((said.0.is_success(), is_left(said.clone())), (written, !written), "{what}: {}", said.1);
                let hidden: bool = sqlx::query_scalar("SELECT hidden FROM channels WHERE server = $1 AND name = 'both'").bind(&k.group).fetch_one(&k.db).await.unwrap();
                assert_eq!(hidden, !written, "{what}");
            }
        }
        k.done().await;
    }

    #[tokio::test]
    #[ignore]
    async fn her_own_deleted_role_is_still_hers_an_hour_later_when_she_loads_the_page_again() {
        let k = keeps("gyh").await;
        saves_of(&k).await;
        let path = "/channels/both/roles";
        for (i, (case, written)) in [("reloaded", true), ("tab", false)].into_iter().enumerate() {
            let role = k.send("POST", "owner", "/roles", json!({ "name": "yellow", "color": "#ffff00" })).await.1["id"].as_str().unwrap().to_owned();
            let page = format!("{case} {i}");
            let seen = k.seen("owner", Some("both")).await;
            assert!(k.send("PUT", "owner", path, json!({ "roles": [role], "turn": { "page": page, "n": 1, "seen": seen } })).await.0.is_success(), "{case}");
            let seen = k.seen("owner", Some("both")).await;
            assert_eq!(k.send("DELETE", "owner", &format!("/roles/{role}"), json!({ "turn": { "page": page, "n": 2 } })).await.0, StatusCode::NO_CONTENT, "{case}");
            let mut book: Value = sqlx::query_scalar("SELECT save_turns FROM channels WHERE server = $1 AND name = 'both'").bind(&k.group).fetch_one(&k.db).await.unwrap();
            for field in book["fields"].as_object_mut().unwrap().values_mut() {
                field["secs"] = json!(field["secs"].as_i64().unwrap() - 3700);
                for press in field.get_mut("pages").and_then(Value::as_object_mut).into_iter().flat_map(|pages| pages.values_mut()) {
                    press[1] = json!(press[1].as_i64().unwrap() - 3700);
                }
            }
            sqlx::query("UPDATE channels SET save_turns = $2 WHERE server = $1 AND name = 'both'").bind(&k.group).bind(book).execute(&k.db).await.unwrap();
            assert!(k.send("PUT", "helper", "/channels/both/cooldown", json!({ "seconds": 5 + i, "turn": { "page": "his", "n": i + 1 } })).await.0.is_success(), "{case}: a save an hour later forgets what is old");
            let after = if case == "reloaded" { json!([[page, 2]]) } else { json!([]) };
            let said = k.send("PUT", "owner", path, json!({ "roles": [], "turn": { "page": format!("new {page}"), "n": 1, "seen": seen, "after": after } })).await;
            assert_eq!((said.0.is_success(), is_left(said.clone())), (written, !written), "{case}: {}", said.1);
            let hidden: bool = sqlx::query_scalar("SELECT hidden FROM channels WHERE server = $1 AND name = 'both'").bind(&k.group).fetch_one(&k.db).await.unwrap();
            assert_eq!(hidden, !written, "{case}");
        }
        k.done().await;
    }

    #[tokio::test]
    #[ignore]
    async fn a_role_added_beside_one_that_was_made_with_the_channel_is_stored() {
        let k = keeps("gyb").await;
        saves_of(&k).await;
        let [red, blue] = ["staff", "helpers"].map(|name| k.roles[name]);
        for (i, starts) in [vec![red], vec![]].into_iter().enumerate() {
            let page = format!("page {i}");
            assert!(k.send("PUT", "owner", "/channels/both/roles", json!({ "roles": starts, "turn": { "page": page, "n": 1 } })).await.0.is_success());
            let seen = k.seen("owner", Some("both")).await;
            let (status, made) = k.send("POST", "helper", "/roles", json!({ "name": format!("green {i}"), "color": "#00ff00", "channels": ["both"], "turn": { "page": "his", "n": i + 1 } })).await;
            assert_eq!(status, StatusCode::CREATED, "{made}");
            let asked: Vec<uuid::Uuid> = starts.iter().copied().chain([blue]).collect();
            let said = k.send("PUT", "owner", "/channels/both/roles", json!({ "roles": asked, "add": [blue], "remove": [], "turn": { "page": page, "n": 2, "seen": seen } })).await;
            assert_eq!(said.0, StatusCode::OK, "{}", said.1);
            let mut want: Vec<uuid::Uuid> = asked.into_iter().chain([made["id"].as_str().unwrap().parse().unwrap()]).collect();
            let mut kept: Vec<uuid::Uuid> = k.all_kept().await.into_iter().filter(|(channel, _)| channel == "both").map(|(_, role)| role).collect();
            want.sort();
            kept.sort();
            assert_eq!(kept, want, "blue beside the roles already there");
        }
        k.done().await;
    }

    #[tokio::test]
    #[ignore]
    async fn a_deleted_role_that_hides_nothing_is_no_change_of_who_sees_a_channel() {
        let k = keeps("gyn").await;
        saves_of(&k).await;
        let books = async || -> Vec<Value> { sqlx::query_scalar("SELECT save_turns FROM channels WHERE server = $1 ORDER BY name").bind(&k.group).fetch_all(&k.db).await.unwrap() };
        let before = books().await;
        let seen = k.seen("owner", Some("both")).await;
        let turn = json!({ "turn": { "page": "h", "n": 1 } });
        for role in ["helpers", "shapers"] {
            assert_eq!(k.send("DELETE", "helper", &format!("/roles/{}", k.roles[role]), turn.clone()).await.0, StatusCode::NO_CONTENT);
        }
        assert_eq!(books().await, before, "red still keeps it");
        for (who, status) in [("member", StatusCode::FORBIDDEN), ("nobody", StatusCode::UNAUTHORIZED)] {
            for body in [turn.clone(), json!({ "turn": 7 })] {
                assert_eq!(k.send("DELETE", who, &format!("/roles/{}", k.roles["staff"]), body).await.0, status, "{who}");
            }
        }
        assert_eq!(books().await, before, "who may not delete a role counts nothing");
        let waited = k.send("PUT", "owner", "/channels/both/roles", json!({ "roles": [], "turn": { "page": "p", "n": 1, "seen": seen } })).await;
        assert!(waited.0.is_success(), "{}", waited.1);
        assert!(!k.all_kept().await.iter().any(|(channel, _)| channel == "both"), "everyone is written over red");
        assert_eq!(k.send("DELETE", "helper", &format!("/roles/{}", k.roles["staff"]), json!({ "turn": 7 })).await.0, StatusCode::NO_CONTENT, "a turn that cannot be read holds no delete back");
        k.done().await;
    }

    #[tokio::test]
    #[ignore]
    async fn a_new_role_that_keeps_a_channel_is_a_change_of_who_sees_it() {
        let k = keeps("gyk").await;
        saves_of(&k).await;
        let path = "/channels/both/roles";
        let everyone = async |who: &str, turn: Value| k.send("PUT", who, path, json!({ "roles": [], "turn": turn })).await;
        for (i, (was_hidden, named)) in [(false, true), (false, false), (true, true), (true, false)].into_iter().enumerate() {
            let what = format!("hidden before {was_hidden}, the page is named {named}");
            for (case, written) in [("hers", false), ("his page", named), ("his other tab", false)] {
                sqlx::query("DELETE FROM channel_roles WHERE server = $1 AND channel = 'both'").bind(&k.group).execute(&k.db).await.unwrap();
                sqlx::query("UPDATE channels SET hidden = $2 WHERE server = $1 AND name = 'both'").bind(&k.group).bind(was_hidden).execute(&k.db).await.unwrap();
                let seen = k.seen("owner", Some("both")).await;
                let page = format!("{case} {i}");
                let mut body = json!({ "name": format!("green {i} {case}"), "color": "#00ff00", "channels": ["both"] });
                if named {
                    body["turn"] = json!({ "page": page, "n": 2 });
                }
                let (status, made) = k.send("POST", "helper", "/roles", body).await;
                assert_eq!(status, StatusCode::CREATED, "{what}: {made}");
                assert!(made["turn"].is_null() && made["seq"].is_null(), "{what}: the answer is as before");
                let (who, from) = match case {
                    "hers" => ("owner", page.clone()),
                    "his page" => ("helper", page.clone()),
                    _ => ("helper", format!("tab {page}")),
                };
                let said = everyone(who, json!({ "page": from, "n": 1, "seen": seen })).await;
                assert_eq!((said.0.is_success(), is_left(said.clone())), (written, !written), "{what}, {case}: {}", said.1);
                assert_eq!(k.all_kept().await.iter().any(|(channel, _)| channel == "both"), !written, "{what}, {case}");
                assert_eq!(k.send("DELETE", "helper", &format!("/roles/{}", made["id"].as_str().unwrap()), json!({})).await.0, StatusCode::NO_CONTENT);
            }
        }
        let books = async || -> Vec<Value> { sqlx::query_scalar("SELECT save_turns FROM channels WHERE server = $1 ORDER BY name").bind(&k.group).fetch_all(&k.db).await.unwrap() };
        let before = books().await;
        assert_eq!(k.send("POST", "helper", "/roles", json!({ "name": "bare", "color": "#00ff00", "turn": { "page": "h", "n": 1 } })).await.0, StatusCode::CREATED);
        assert_eq!(books().await, before, "one that keeps none changes none");
        k.done().await;
    }

    type Arrived = ((StatusCode, Value), (Vec<uuid::Uuid>, bool));

    fn left_and_hidden() -> Arrived {
        ((StatusCode::CONFLICT, json!({ "error": "changed somewhere else", "code": "save_left" })), (vec![], true))
    }

    async fn who_sees_both(k: &Keeps) -> (Vec<uuid::Uuid>, bool) {
        let hidden = sqlx::query_scalar("SELECT hidden FROM channels WHERE server = $1 AND name = 'both'").bind(&k.group).fetch_one(&k.db).await.unwrap();
        (k.all_kept().await.into_iter().filter(|(channel, _)| channel == "both").map(|(_, role)| role).collect(), hidden)
    }

    async fn yellow_alone_keeps_both(k: &Keeps, who: &str, turn: Value) -> (uuid::Uuid, Value) {
        let (status, made) = k.send("POST", "owner", "/roles", json!({ "name": "yellow", "color": "#ffff00" })).await;
        assert_eq!(status, StatusCode::CREATED, "{made}");
        let yellow = made["id"].as_str().unwrap().parse().unwrap();
        let (status, said) = k.send("PUT", who, "/channels/both/roles", json!({ "roles": [yellow], "turn": turn })).await;
        assert_eq!(status, StatusCode::OK, "{said}");
        assert_eq!(who_sees_both(k).await, (vec![yellow], false));
        (yellow, k.seen("owner", Some("both")).await)
    }

    async fn deletes_yellow(k: &Keeps, who: &str, yellow: uuid::Uuid, turn: Option<Value>) {
        let gone = k.ask("DELETE", who, &format!("/roles/{yellow}"));
        let gone = if let Some(turn) = turn { gone.json(&json!({ "turn": turn })) } else { gone };
        assert_eq!(gone.send().await.unwrap().status(), StatusCode::NO_CONTENT, "{who} deletes yellow");
        assert_eq!(who_sees_both(k).await, (vec![], true), "the delete hides the channel");
    }

    async fn hers_arrives(k: &Keeps, mut body: Value, turn: Value) -> Arrived {
        body["turn"] = turn;
        let said = k.send("PUT", "owner", "/channels/both/roles", body).await;
        (said, who_sees_both(k).await)
    }

    #[tokio::test]
    #[ignore]
    async fn everyone_that_waited_is_left_when_someone_with_only_the_power_over_roles_deleted_the_only_role() {
        let k = keeps("gya").await;
        saves_of(&k).await;
        let mut ends = Vec::new();
        for (what, turn) in [("cat's page sends its turn", Some(json!({ "page": "cat's", "n": 1 }))), ("cat's page sends no body", None)] {
            let (yellow, seen) = yellow_alone_keeps_both(&k, "helper", Value::Null).await;
            k.hold("shaper", yellow).await;
            deletes_yellow(&k, "shaper", yellow, turn).await;
            ends.push((what, hers_arrives(&k, json!({ "roles": [] }), json!({ "page": format!("hers, {what}"), "n": 2, "seen": seen })).await));
        }
        let want: Vec<_> = ends.iter().map(|(what, _)| (*what, left_and_hidden())).collect();
        assert_eq!(ends, want, "her page had not heard the delete when it sent everyone");
        k.done().await;
    }

    #[tokio::test]
    #[ignore]
    async fn everyone_of_the_page_she_loaded_away_is_left_when_she_deleted_the_only_role_on_the_new_one() {
        let k = keeps("gyc").await;
        saves_of(&k).await;
        let (yellow, seen) = yellow_alone_keeps_both(&k, "owner", json!({ "page": "old", "n": 1 })).await;
        deletes_yellow(&k, "owner", yellow, Some(json!({ "page": "new", "n": 1 }))).await;
        let end = hers_arrives(&k, json!({ "roles": [] }), json!({ "page": "old", "n": 2, "seen": seen })).await;
        assert_eq!(end, left_and_hidden(), "the old page is gone, so nobody reads this answer");
        k.done().await;
    }

    #[tokio::test]
    #[ignore]
    async fn everyone_that_answers_the_question_is_left_when_it_was_pressed_before_the_only_role_was_deleted() {
        let k = keeps("gye").await;
        saves_of(&k).await;
        let (yellow, seen) = yellow_alone_keeps_both(&k, "helper", Value::Null).await;
        deletes_yellow(&k, "helper", yellow, Some(json!({ "page": "his", "n": 1 }))).await;
        let end = hers_arrives(&k, json!({ "roles": [] }), json!({ "page": "hers", "n": 2, "seen": seen })).await;
        assert_eq!(end, left_and_hidden(), "her press 1 never arrived, and she pressed everyone before the delete");
        k.done().await;
    }

    #[tokio::test]
    #[ignore]
    async fn everyone_sent_as_she_left_the_page_is_left_when_the_only_role_was_deleted_on_its_way() {
        let k = keeps("gyf").await;
        saves_of(&k).await;
        let (yellow, seen) = yellow_alone_keeps_both(&k, "helper", Value::Null).await;
        let (status, said) = k.send("PUT", "owner", "/channels/both/cooldown", json!({ "seconds": 30, "turn": { "page": "hers", "n": 1 } })).await;
        assert!(status.is_success(), "the cooldown everyone waits behind: {said}");
        deletes_yellow(&k, "helper", yellow, Some(json!({ "page": "his", "n": 1 }))).await;
        let end = hers_arrives(&k, json!({ "roles": [] }), json!({ "page": "hers", "n": 2, "seen": seen })).await;
        assert_eq!(end, left_and_hidden(), "her page was gone before it heard the delete, so nobody reads this answer");
        k.done().await;
    }

    #[tokio::test]
    #[ignore]
    async fn a_tick_that_waited_and_says_what_it_had_seen_is_left_when_the_only_role_was_deleted() {
        let k = keeps("gyg").await;
        saves_of(&k).await;
        let blue = k.roles["helpers"];
        let (yellow, seen) = yellow_alone_keeps_both(&k, "helper", Value::Null).await;
        deletes_yellow(&k, "helper", yellow, Some(json!({ "page": "his", "n": 1 }))).await;
        let tick = json!({ "roles": [yellow, blue], "add": [blue], "remove": [] });
        let end = hers_arrives(&k, tick, json!({ "page": "hers", "n": 2, "seen": seen })).await;
        assert_eq!(end, left_and_hidden(), "her page had not heard the delete when it sent blue, and blue is not stored");
        k.done().await;
    }

    #[tokio::test]
    #[ignore]
    async fn waiting_saves_of_who_sees_a_channel_are_held_against_what_others_changed_alone() {
        let k = keeps("svg").await;
        saves_of(&k).await;
        let [red, blue, green] = ["staff", "helpers", "shapers"].map(|name| json!([k.roles[name]]));
        let save = async |who: &str, roles: &Value, turn: Option<Value>| {
            let mut body = json!({ "roles": roles });
            if let Some(turn) = turn {
                body["turn"] = turn;
            }
            k.send("PUT", who, "/channels/both/roles", body).await
        };
        let sees = async || json!(k.all_kept().await.into_iter().filter(|(channel, _)| channel == "both").map(|(_, role)| role).collect::<Vec<_>>());
        for theirs_before in [false, true] {
            sqlx::query("UPDATE channels SET save_turns = '{}' WHERE server = $1").bind(&k.group).execute(&k.db).await.unwrap();
            if theirs_before {
                assert!(save("helper", &green, Some(json!({ "page": "h", "n": 1 }))).await.0.is_success());
            }
            let seen = k.seen("owner", Some("both")).await;
            assert!(save("owner", &red, Some(json!({ "page": "p", "n": 1 }))).await.0.is_success());
            let next = save("owner", &blue, Some(json!({ "page": "p", "n": 2, "seen": seen }))).await;
            assert!(next.0.is_success(), "two saves in a row, he changed it before she looked {theirs_before}: {}", next.1);
            assert_eq!(sees().await, blue);

            assert!(save("owner", &green, Some(json!({ "page": "r", "n": 1 }))).await.0.is_success(), "the first save after a reload");
            assert!(save("owner", &red, Some(json!({ "page": "p", "n": 3 }))).await.0.is_success(), "a slow one of the page before it");
            let after = json!([["p", 3]]);
            let waited = save("owner", &blue, Some(json!({ "page": "r", "n": 2, "seen": seen, "after": after }))).await;
            assert!(waited.0.is_success(), "all of it is hers: {}", waited.1);
            assert_eq!(sees().await, blue);

            let seen = k.seen("owner", Some("both")).await;
            assert!(save("owner", &red, Some(json!({ "page": "r", "n": 3 }))).await.0.is_success());
            assert!(save("helper", &green, None).await.0.is_success());
            assert!(is_left(save("owner", &blue, Some(json!({ "page": "r", "n": 4, "seen": seen, "after": after }))).await), "he saves without a turn between her two");
            assert_eq!(sees().await, green);

            let unheard = k.seen("owner", Some("both")).await;
            assert!(save("helper", &red, Some(json!({ "page": "h", "n": 2 }))).await.0.is_success());
            assert!(save("owner", &blue, Some(json!({ "page": "r", "n": 5 }))).await.0.is_success(), "pressed after his change, which her page has not heard");
            assert!(is_left(save("owner", &green, Some(json!({ "page": "r", "n": 6, "seen": unheard, "after": after }))).await), "his change came before her first press");
            assert_eq!(sees().await, blue);
        }
        k.done().await;
    }

    #[tokio::test]
    #[ignore]
    async fn an_order_number_orders_one_page_of_one_account_only() {
        let k = keeps("svp").await;
        for save in saves_of(&k).await {
            let what = save.what;
            assert!(k.says("owner", &save, 0, Some(json!({ "page": what, "n": i64::MAX }))).await.0.is_success(), "{what}");
            let far = k.value(&save).await;
            assert!(k.says("helper", &save, 1, Some(json!({ "page": what, "n": 1 }))).await.0.is_success(), "{what}: the same page name of another account");
            let theirs = k.value(&save).await;
            assert_ne!(theirs, far, "{what}: a number far ahead holds nobody else back");
            assert!(k.says("owner", &save, 2, Some(json!({ "page": "q".to_owned() + what, "n": 1 }))).await.0.is_success(), "{what}: another page of the same account");
            assert_ne!(k.value(&save).await, theirs, "{what}");
            assert!(k.says("owner", &save, 0, None).await.0.is_success(), "{what}: a page that sends no number");
            assert_eq!(k.value(&save).await, far, "{what}");
            assert!(k.says("helper", &save, 1, Some(json!({ "page": what, "n": 2, "seen": i64::MAX }))).await.0.is_success(), "{what}: a page may say it saw everything");
            assert_eq!(k.value(&save).await, theirs, "{what}");
            assert!(k.says("owner", &save, 0, Some(json!({ "page": "r".to_owned() + what, "n": 1, "seen": -1 }))).await.0 == PASSED, "{what}: one that says it saw nothing loses its own save");
            assert_eq!(k.value(&save).await, theirs, "{what}");
        }
        k.done().await;
    }

    #[tokio::test]
    #[ignore]
    async fn two_saves_that_arrive_together_end_with_the_newer_press() {
        let k = keeps("svt").await;
        for save in saves_of(&k).await {
            let what = save.what;
            for (round, first) in [(0, 1), (1, 0)] {
                let n = 10 * (round + 1);
                assert!(k.says("owner", &save, 2, Some(json!({ "page": what, "n": n }))).await.0.is_success(), "{what}");
                assert_ne!(k.value(&save).await, "");
                let mut hold = k.db.begin().await.unwrap();
                sqlx::query("SELECT 1 FROM groups WHERE name = $1 FOR UPDATE").bind(&k.group).execute(&mut *hold).await.unwrap();
                sqlx::query("SELECT 1 FROM channels WHERE server = $1 FOR UPDATE").bind(&k.group).execute(&mut *hold).await.unwrap();
                let holder: i32 = sqlx::query_scalar("SELECT pg_backend_pid()").fetch_one(&mut *hold).await.unwrap();
                let press = |value: usize| k.says("owner", &save, value, Some(json!({ "page": what, "n": n + 1 + value as i64 })));
                let later = async {
                    k.waiting(holder, 1).await;
                    let (second, ()) = tokio::join!(press(1 - first), async {
                        k.waiting(holder, 2).await;
                        hold.commit().await.unwrap();
                    });
                    second
                };
                let (one, two) = tokio::join!(press(first), later);
                let (older, newer) = if first == 0 { (one, two) } else { (two, one) };
                if first == 0 && ["name", "badge"].contains(&what) {
                    assert!(older.0.is_success() && newer.1["code"] == "rename_cooldown", "{what}: one change in 180 days, as ever: {newer:?}");
                    k.value(&save).await;
                    continue;
                }
                assert!(newer.0.is_success(), "{what}: the newer press is written: {newer:?}");
                assert!(older.0.is_success() || is_left(older), "{what}");
                let stored = k.value(&save).await;
                assert!(k.says("owner", &save, 1, None).await.0.is_success(), "{what}");
                assert_eq!(k.value(&save).await, stored, "{what}: the newer press stands, {first} first");
            }
        }
        k.done().await;
    }

    #[tokio::test]
    #[ignore]
    async fn pairs_sent_a_moment_apart_end_with_the_newer_press() {
        let k = keeps("svm").await;
        let uid: uuid::Uuid = sqlx::query_scalar("SELECT uid FROM channels WHERE server = $1 AND name = 'staff'").bind(&k.group).fetch_one(&k.db).await.unwrap();
        let mut saves = saves_of(&k).await;
        saves.retain(|save| !["name", "badge"].contains(&save.what));
        let (mut pairs, mut wrong) = (0, Vec::new());
        for save in &saves {
            let mut stored = Vec::new();
            for value in 0..2 {
                assert!(k.says("owner", save, value, None).await.0.is_success(), "{}", save.what);
                stored.push(k.value(save).await);
            }
            for round in 0..80 {
                let (gap, newer_first, newer) = (round as u64 % 2, round / 2 % 2 == 1, round / 4 % 2);
                let n = 10 * (round as i64 + 1);
                let after = async |ms: u64, value: usize, n: i64| {
                    tokio::time::sleep(std::time::Duration::from_millis(ms)).await;
                    k.says("owner", save, value, Some(json!({ "page": save.what, "n": n }))).await
                };
                let (older, last) = if newer_first {
                    let (last, older) = tokio::join!(after(0, newer, n + 1), after(gap, 1 - newer, n));
                    (older, last)
                } else {
                    tokio::join!(after(0, 1 - newer, n), after(gap, newer, n + 1))
                };
                pairs += 1;
                let now = k.value(save).await;
                if now != stored[newer] || !last.0.is_success() || !(older.0.is_success() || is_left(older)) {
                    wrong.push(format!("{} round {round}, {gap} ms apart, newer first {newer_first}: {} and {now}, not {}", save.what, last.0, stored[newer]));
                }
            }
        }
        k.done().await;
        println!("{} of {pairs} pairs in the wrong order", wrong.len());
        assert!(pairs >= 720 && wrong.is_empty(), "{} of {pairs}: {}", wrong.len(), wrong.join("\n"));
    }

    #[tokio::test]
    #[ignore]
    async fn a_press_after_a_reload_wins_over_the_page_before_it() {
        let k = keeps("svb").await;
        for save in saves_of(&k).await {
            let what = save.what;
            let says = async |who: &str, value: usize, turn: Value| {
                k.value(&save).await;
                k.says(who, &save, value, Some(turn)).await
            };
            sqlx::query("UPDATE groups SET save_turns = '{}' WHERE name = $1").bind(&k.group).execute(&k.db).await.unwrap();
            let written = |said: (StatusCode, Value)| said.0.is_success() && said.1["left"].is_null();
            let old = format!("old {what}");
            assert!(written(says("owner", 2, json!({ "page": old, "n": 1 })).await), "{what}");
            let seen = k.seen("owner", save.lane.as_deref()).await;
            assert!(written(says("owner", 0, json!({ "page": old, "n": 2, "seen": seen })).await), "{what}");
            let after = json!([["another", 4], [old, 2]]);
            let late = json!({ "page": "new", "n": 1, "seen": seen, "after": after });
            assert!(written(says("owner", 1, late.clone()).await), "{what}: pressed after the reload, so it is newer");
            let newest = k.value(&save).await;
            assert!(is_left(says("owner", 0, json!({ "page": old, "n": 2, "seen": seen })).await), "{what}: the older press comes once more");
            assert_eq!(k.value(&save).await, newest, "{what}");

            assert!(written(says("owner", 0, json!({ "page": old, "n": 3 })).await), "{what}: the older page lives on");
            let lives = k.value(&save).await;
            assert!(is_left(says("owner", 1, json!({ "page": "new", "n": 2, "seen": seen, "after": after })).await), "{what}: a press the later page did not know of stands");
            assert!(is_left(says("owner", 1, json!({ "page": "third", "n": 1, "seen": seen })).await), "{what}: a page that names none before it");
            assert_eq!(k.value(&save).await, lives, "{what}");

            assert!(written(says("helper", 1, json!({ "page": old, "n": 1 })).await), "{what}");
            let theirs = k.value(&save).await;
            assert_ne!(theirs, lives, "{what}");
            assert!(is_left(says("owner", 0, json!({ "page": "new", "n": 3, "seen": seen, "after": [[old, 9]] })).await), "{what}: the same word of another account is somebody else");
            assert_eq!(k.value(&save).await, theirs, "{what}");
        }
        k.done().await;
    }

    #[tokio::test]
    #[ignore]
    async fn what_a_row_has_forgotten_holds_back_who_had_not_seen_it() {
        let k = keeps("svf").await;
        let forget = async |counter: i64| {
            for of in ["groups SET save_turns = $2 WHERE name = $1", "channels SET save_turns = $2 WHERE server = $1"] {
                sqlx::query(&format!("UPDATE {of}")).bind(&k.group).bind(json!({ "seq": counter, "gone": counter })).execute(&k.db).await.unwrap();
            }
        };
        for save in saves_of(&k).await {
            let what = save.what;
            let written = |said: &(StatusCode, Value)| said.0.is_success() && said.1["left"].is_null();
            assert!(written(&k.says("owner", &save, 0, None).await), "{what}");
            let stored = k.value(&save).await;
            forget(5).await;
            for page in ["a", "b"] {
                assert!(is_left(k.says("owner", &save, 2, Some(json!({ "page": page, "n": 1, "seen": 4 }))).await), "{what}: page {page}");
                assert_eq!(k.value(&save).await, stored, "{what}: page {page}");
            }
            forget(11).await;
            let same = k.says("owner", &save, 0, Some(json!({ "page": "c", "n": 1 }))).await;
            assert!(written(&same), "{what}: {}", same.1);
            assert_eq!(k.value(&save).await, stored, "{what}");
            assert!(is_left(k.says("helper", &save, 2, Some(json!({ "page": "d", "n": 1, "seen": 10 }))).await), "{what}: somebody else");
            assert_eq!(k.value(&save).await, stored, "{what}");
            let next = k.says("owner", &save, 1, Some(json!({ "page": "c", "n": 2, "seen": 10 }))).await;
            assert!(written(&next), "{what}: the next save of the page that was answered: {}", next.1);
            assert_ne!(k.value(&save).await, stored, "{what}");
        }
        let (helpers, shapers) = (k.roles["helpers"], k.roles["shapers"]);
        let adds = async |role: uuid::Uuid, turn: Value| k.send("PUT", "owner", "/channels/both/roles", json!({ "roles": [], "add": [role], "remove": [], "turn": turn })).await;
        assert!(k.send("PUT", "owner", "/channels/both/roles", json!({ "roles": [helpers] })).await.0.is_success());
        forget(11).await;
        assert!(adds(helpers, json!({ "page": "e", "n": 1 })).await.0.is_success(), "a role that is there already");
        assert!(is_left(adds(shapers, json!({ "page": "e", "n": 2, "seen": 10 })).await), "it said nothing of the other role");
        let sees: Vec<uuid::Uuid> = k.all_kept().await.into_iter().filter(|(channel, _)| channel == "both").map(|(_, role)| role).collect();
        assert_eq!(sees, [helpers]);
        k.done().await;
    }

    #[tokio::test]
    #[ignore]
    async fn a_save_waits_for_no_other_row_than_its_own() {
        let k = keeps("svk").await;
        let mut saves = saves_of(&k).await;
        saves.retain(|save| !save.what.starts_with("ban"));
        let uid: uuid::Uuid = sqlx::query_scalar("SELECT uid FROM channels WHERE server = $1 AND name = 'staff'").bind(&k.group).fetch_one(&k.db).await.unwrap();
        let maker = k.people.iter().find(|p| p.0 == "stranger").unwrap().1;
        sqlx::query("UPDATE groups SET created_by_id = $2, created_by = (SELECT name FROM users WHERE id = $2) WHERE name = $1").bind(&k.group).bind(maker).execute(&k.db).await.unwrap();
        sqlx::query("UPDATE channels SET created_by_id = $2 WHERE server = $1").bind(&k.group).bind(maker).execute(&k.db).await.unwrap();
        for save in &saves {
            let what = save.what;
            k.value(save).await;
            let of_channel = ["channel name", "channel about", "channel cooldown"].contains(&what);
            let mut hold = k.db.begin().await.unwrap();
            sqlx::query("SELECT 1 FROM users WHERE id = $1 FOR UPDATE").bind(maker).execute(&mut *hold).await.unwrap();
            if of_channel {
                sqlx::query("SELECT 1 FROM groups WHERE name = $1 FOR UPDATE").bind(&k.group).execute(&mut *hold).await.unwrap();
            }
            let said = tokio::time::timeout(std::time::Duration::from_secs(4), k.says("owner", save, 1, Some(json!({ "page": what, "n": 1 })))).await;
            hold.rollback().await.unwrap();
            assert!(said.is_ok_and(|said| said.0.is_success()), "{what}: it waited for a row it does not change");
        }
        assert!(saves.iter().filter(|save| save.what.starts_with("channel")).count() >= 3);
        k.done().await;
    }

    #[tokio::test]
    #[ignore]
    async fn a_channel_save_and_a_new_channel_of_its_name_never_block_each_other() {
        let k = keeps("svd").await;
        saves_of(&k).await;
        let mut broke = Vec::new();
        for round in 0..120 {
            let (name, next, renames) = (format!("a{round}"), format!("b{round}"), round % 2 == 1);
            let made = k.send("POST", "owner", "/channels", json!({ "name": name })).await;
            assert_eq!(made.0, StatusCode::CREATED, "{made:?}");
            let uid = made.1["uid"].clone();
            let turn = json!({ "page": "p", "n": round + 1 });
            let (path, body, add) = if renames {
                (format!("/channels/{name}"), json!({ "name": next, "uid": uid, "turn": turn }), &next)
            } else {
                (format!("/channels/{name}/cooldown"), json!({ "seconds": 5, "uid": uid, "turn": turn }), &name)
            };
            let gap = |ms: u64| tokio::time::sleep(std::time::Duration::from_millis(ms));
            let (saved, added) = tokio::join!(
                async {
                    gap(round as u64 / 2 % 3).await;
                    k.send("PUT", "owner", &path, body).await
                },
                async {
                    gap(round as u64 / 6 % 3).await;
                    k.send("POST", "helper", "/channels", json!({ "name": add })).await
                }
            );
            for (what, (status, said)) in [("save", saved), ("new channel", added)] {
                if status.is_server_error() {
                    broke.push(format!("{round} {what}: {status} {said}"));
                }
            }
            sqlx::query("DELETE FROM channels WHERE server = $1 AND (name LIKE 'a%' OR name LIKE 'b%') AND name <> 'both'").bind(&k.group).execute(&k.db).await.unwrap();
        }
        k.done().await;
        assert!(broke.is_empty(), "{} of 120: {}", broke.len(), broke.join("\n"));
    }

    #[tokio::test]
    #[ignore]
    async fn a_role_save_loses_only_the_parts_that_are_newer() {
        let k = keeps("svl").await;
        saves_of(&k).await;
        let path = format!("/roles/{}", k.roles["staff"]);
        let row = async || -> (String, String, i32, i32) { sqlx::query_as("SELECT name, color, cooldown, perms FROM roles WHERE id = $1").bind(k.roles["staff"]).fetch_one(&k.db).await.unwrap() };
        let seen = k.seen("owner", None).await;
        assert_eq!(k.send("PATCH", "helper", &path, json!({ "cooldown": 60, "perms": { "ban": true } })).await.0, StatusCode::OK);
        let part = json!({ "name": "crew", "cooldown": 5, "perms": { "ban": false, "kick": true }, "turn": { "page": "p", "n": 1, "seen": seen } });
        let (status, said) = k.send("PATCH", "owner", &path, part.clone()).await;
        assert_eq!((status, &said["left"], &said["cooldown"], &said["perms"]["ban"], &said["perms"]["kick"]), (StatusCode::OK, &json!(["cooldown", "ban"]), &json!(60), &json!(true), &json!(true)));
        assert_eq!(row().await, ("crew".to_owned(), "#ffffff".to_owned(), 60, BAN | KICK));
        let now = k.seen("owner", None).await;
        let parts = json!({ "name": "late", "cooldown": 7, "turn": { "page": "p", "n": 3, "seen": now, "parts": { "cooldown": { "n": 2, "seen": seen } } } });
        assert_eq!(k.send("PATCH", "owner", &path, parts).await.1["left"], json!(["cooldown"]), "a part may name an older press");
        assert_eq!(row().await, ("late".to_owned(), "#ffffff".to_owned(), 60, BAN | KICK));
        let whole = k.send("PATCH", "owner", &path, json!({ "color": "#123456" })).await;
        assert_eq!((whole.0, whole.1["left"].is_null()), (StatusCode::OK, true), "a save without a turn says nothing new");
        k.done().await;
    }

    #[tokio::test]
    #[ignore]
    async fn the_answer_of_a_save_and_its_news_name_the_same_change() {
        let mut k = keeps("svj").await;
        saves_of(&k).await;
        let role = format!("/roles/{}", k.roles["staff"]);
        let uid: uuid::Uuid = sqlx::query_scalar("SELECT uid FROM channels WHERE server = $1 AND name = 'staff'").bind(&k.group).fetch_one(&k.db).await.unwrap();
        let of_group = [
            ("PUT", "/about", "about", json!({ "about": "counted" })),
            ("PUT", "/tab-title", "tab_title", json!({ "tab_title": "counted" })),
            ("PUT", "/color", "color", json!({ "color": "#123456", "text_color": "auto" })),
            ("PUT", "/name", "title", json!({ "name": "counted" })),
            ("PUT", "/badge", "badge", json!({ "badge": "CT" })),
            ("PUT", "/owner-role", "owner_role", json!({ "name": "counted" })),
            ("PATCH", role.as_str(), "role", json!({ "color": "#654321" })),
        ];
        sqlx::query("UPDATE groups SET renamed_at = NULL, badge_changed_at = NULL WHERE name = $1").bind(&k.group).execute(&k.db).await.unwrap();
        for (method, path, what, body) in of_group {
            let before = k.seen("owner", None).await.as_i64().unwrap();
            for _ in 0..2 {
                let (status, said) = k.send(method, "owner", path, body.clone()).await;
                let news = k.every_fact().await.into_iter().rfind(|fact| fact.0 == what).unwrap().1;
                assert_eq!((status, &said["seq"], &news["seq"]), (StatusCode::OK, &json!(before + 1), &json!(before + 1)), "{what}");
            }
            assert_eq!(k.seen("owner", None).await, json!(before + 1), "{what}");
        }
        let (_, said) = k.send("PUT", "owner", "/channels/staff/cooldown", json!({ "seconds": 30 })).await;
        let news = k.every_fact().await.into_iter().rfind(|fact| fact.0 == "channel_cooldown").unwrap().1;
        assert_eq!((&said["seq"], &news["uid"]), (&news["seq"], &json!(uid)));
        let (_, said) = k.send("PUT", "owner", "/channels/staff", json!({ "name": "counted" })).await;
        let news = k.every_fact().await.into_iter().rfind(|fact| fact.0 == "channel_renamed").unwrap().1;
        assert_eq!((&said["save_seq"], &news["seq"]), (&k.seen("owner", Some("counted")).await, &said["save_seq"]));
        let (_, said) = k.send("PUT", "owner", "/channels/counted/roles", json!({ "roles": [] })).await;
        assert_eq!(said["seq"], k.seen("owner", Some("counted")).await);
        let news = k.every_fact().await.into_iter().rfind(|fact| fact.0 == "role").unwrap().1;
        assert_eq!((&news["channels_changed"], &news["seq"]), (&json!(true), &k.seen("owner", None).await));
        let member = k.people.iter().find(|p| p.0 == "member").unwrap().1;
        sqlx::query("UPDATE channels SET created_by_id = $2 WHERE uid = $1").bind(uid).bind(member).execute(&k.db).await.unwrap();
        for (body, told) in [(json!({ "name": "mine" }), true), (json!({ "name": "mine", "uid": uid }), false), (json!({ "about": "words" }), false)] {
            let (status, said) = k.send("PUT", "member", if told { "/channels/counted" } else { "/channels/mine" }, body.clone()).await;
            assert_eq!((status, said["save_seq"].is_i64()), (StatusCode::OK, told), "who made a channel hears its number with a rename only, as everybody does: {body}");
        }
        k.done().await;
    }

    #[tokio::test]
    #[ignore]
    async fn a_channel_name_put_back_by_a_newer_press_stays() {
        let k = keeps("svn").await;
        saves_of(&k).await;
        let uid: uuid::Uuid = sqlx::query_scalar("SELECT uid FROM channels WHERE server = $1 AND name = 'staff'").bind(&k.group).fetch_one(&k.db).await.unwrap();
        let name = async || -> String { sqlx::query_scalar("SELECT name FROM channels WHERE uid = $1").bind(uid).fetch_one(&k.db).await.unwrap() };
        let save = async |who: &str, to: &str, turn: Value| k.send("PUT", who, "/channels/staff", json!({ "name": to, "uid": uid, "turn": turn })).await;
        assert_eq!(save("owner", "staff", json!({ "page": "p", "n": 2 })).await.0, StatusCode::OK);
        assert!(is_left(save("owner", "between", json!({ "page": "p", "n": 1 })).await));
        assert_eq!(name().await, "staff");
        let seen = k.seen("owner", Some("staff")).await;
        assert_eq!(save("owner", "mine", json!({ "page": "p", "n": 3, "seen": seen })).await.0, StatusCode::OK);
        assert_eq!(save("owner", "mine", json!({ "page": "p", "n": 3, "seen": seen })).await.0, StatusCode::OK, "stored is stored");
        assert_eq!(k.send("PUT", "helper", "/channels/mine", json!({ "name": "theirs" })).await.0, StatusCode::OK);
        assert!(is_left(save("owner", "mine", json!({ "page": "p", "n": 3, "seen": seen })).await));
        assert!(is_left(save("owner", "other", json!({ "page": "p", "n": 4, "seen": seen })).await));
        assert_eq!(name().await, "theirs");
        assert_eq!(save("helper", "last", json!({ "page": "p", "n": 1 })).await.0, StatusCode::OK, "another account counts for itself");
        assert_eq!(save("owner", "far", json!({ "page": "q", "n": i64::MAX })).await.0, StatusCode::OK);
        assert_eq!(k.send("PUT", "helper", "/channels/far", json!({ "name": "staff" })).await.0, StatusCode::OK);
        let mut hold = k.db.begin().await.unwrap();
        sqlx::query("SELECT 1 FROM channels WHERE uid = $1 FOR UPDATE").bind(uid).execute(&mut *hold).await.unwrap();
        let holder: i32 = sqlx::query_scalar("SELECT pg_backend_pid()").fetch_one(&mut *hold).await.unwrap();
        let later = async {
            k.waiting(holder, 1).await;
            tokio::join!(save("owner", "newer", json!({ "page": "p", "n": 6 })), async {
                k.waiting(holder, 2).await;
                hold.commit().await.unwrap();
            })
            .0
        };
        let (older, newer) = tokio::join!(save("owner", "older", json!({ "page": "p", "n": 5 })), later);
        assert!(older.0.is_success() || is_left(older));
        assert_eq!((newer.0, name().await), (StatusCode::OK, "newer".to_owned()));
        k.done().await;
    }

    #[tokio::test]
    #[ignore]
    async fn a_channel_about_put_back_by_a_newer_press_stays() {
        let mut k = keeps("sva").await;
        saves_of(&k).await;
        let uid: uuid::Uuid = sqlx::query_scalar("SELECT uid FROM channels WHERE server = $1 AND name = 'staff'").bind(&k.group).fetch_one(&k.db).await.unwrap();
        let now = async || -> (String, String) { sqlx::query_as("SELECT name, about FROM channels WHERE uid = $1").bind(uid).fetch_one(&k.db).await.unwrap() };
        let send = async |who: &str, mut body: Value, turn: Value| {
            body["uid"] = json!(uid);
            body["turn"] = turn;
            k.send("PUT", who, "/channels/staff", body).await
        };
        let about = async || now().await.1;
        assert_eq!(send("owner", json!({ "about": "first" }), json!({ "page": "p", "n": 1 })).await.0, StatusCode::OK);
        assert_eq!(send("owner", json!({ "about": "first" }), json!({ "page": "p", "n": 3 })).await.0, StatusCode::OK);
        assert!(is_left(send("owner", json!({ "about": "between" }), json!({ "page": "p", "n": 2 })).await));
        assert_eq!(about().await, "first");
        let seen = k.seen("owner", Some("staff")).await;
        assert_eq!(send("owner", json!({ "about": "mine" }), json!({ "page": "p", "n": 4, "seen": seen })).await.0, StatusCode::OK);
        assert_eq!(send("owner", json!({ "about": "mine" }), json!({ "page": "p", "n": 4, "seen": seen })).await.0, StatusCode::OK, "stored is stored");
        assert_eq!(k.send("PUT", "helper", "/channels/staff", json!({ "about": "theirs" })).await.0, StatusCode::OK);
        assert!(is_left(send("owner", json!({ "about": "mine" }), json!({ "page": "p", "n": 4, "seen": seen })).await));
        assert!(is_left(send("owner", json!({ "about": "other" }), json!({ "page": "p", "n": 5, "seen": seen })).await));
        assert_eq!(about().await, "theirs");

        let both = json!({ "name": "mine", "about": "both" });
        let (status, said) = send("owner", both.clone(), json!({ "page": "p", "n": 6, "seen": seen })).await;
        assert_eq!((status, &said["left"], &said["name"], &said["about"]), (StatusCode::OK, &json!(["about"]), &json!("mine"), &json!("theirs")), "the name is written, the about is somebody else's");
        assert_eq!(now().await, ("mine".to_owned(), "theirs".to_owned()));
        let seen = k.seen("owner", Some("mine")).await;
        assert_eq!(k.send("PUT", "helper", "/channels/mine", json!({ "name": "staff" })).await.0, StatusCode::OK);
        let (status, said) = send("owner", json!({ "name": "ours", "about": "both" }), json!({ "page": "p", "n": 7, "seen": seen })).await;
        assert_eq!((status, &said["left"], &said["name"], &said["about"]), (StatusCode::OK, &json!(["name"]), &json!("staff"), &json!("both")), "the about is written, the name is somebody else's");
        assert_eq!(now().await, ("staff".to_owned(), "both".to_owned()));
        let (status, said) = send("owner", json!({ "name": "staff", "about": "late" }), json!({ "page": "p", "n": 6 })).await;
        assert_eq!((status, &said["left"], now().await), (StatusCode::OK, &json!(["about"]), ("staff".to_owned(), "both".to_owned())), "the name is stored already, so only the about is told as left");
        let parts = json!({ "page": "p", "n": 8, "seen": -1, "parts": { "name": { "n": 8, "seen": i64::MAX }, "about": { "n": 8, "seen": seen } } });
        let (status, said) = send("owner", json!({ "name": "part", "about": "late" }), parts).await;
        assert_eq!((status, &said["left"], now().await), (StatusCode::OK, &json!(null), ("part".to_owned(), "late".to_owned())), "each part names what it saw");
        assert_eq!(send("helper", json!({ "about": "last" }), json!({ "page": "p", "n": 1 })).await.0, StatusCode::OK, "another account counts for itself");
        assert_eq!(about().await, "last");
        let seen = k.seen("owner", Some("part")).await;
        let news = k.every_fact().await.into_iter().rfind(|fact| fact.0 == "channel_about").unwrap().1;
        assert_eq!((&news["uid"], &news["seq"]), (&json!(uid), &seen));
        k.done().await;
    }

    #[tokio::test]
    #[ignore]
    async fn a_name_and_about_sent_twice_leave_an_about_changed_in_between() {
        let k = keeps("svz").await;
        saves_of(&k).await;
        let uid: uuid::Uuid = sqlx::query_scalar("SELECT uid FROM channels WHERE server = $1 AND name = 'staff'").bind(&k.group).fetch_one(&k.db).await.unwrap();
        let now = async || -> (String, String) { sqlx::query_as("SELECT name, about FROM channels WHERE uid = $1").bind(uid).fetch_one(&k.db).await.unwrap() };
        let press = json!({ "name": "crew", "about": "mine", "uid": uid, "turn": { "page": "p", "n": 1 } });
        assert_eq!(k.send("PUT", "owner", "/channels/staff", press.clone()).await.0, StatusCode::OK);
        assert_eq!(now().await, ("crew".to_owned(), "mine".to_owned()));
        assert_eq!(k.send("PUT", "helper", "/channels/crew", json!({ "about": "theirs", "uid": uid })).await.0, StatusCode::OK);
        let (status, said) = k.send("PUT", "owner", "/channels/crew", press).await;
        assert_eq!(now().await, ("crew".to_owned(), "theirs".to_owned()), "the number of the press is spent for its about too");
        assert_eq!((status, &said["name"], &said["about"], &said["left"]), (StatusCode::OK, &json!("crew"), &json!("theirs"), &json!(["about"])));
        k.done().await;
    }

    #[tokio::test]
    #[ignore]
    async fn words_and_the_filter_keep_the_newest_press() {
        let k = keeps("svw").await;
        saves_of(&k).await;
        let words = async || -> i64 { sqlx::query_scalar("SELECT count(*) FROM group_banned_words WHERE group_name = $1").bind(&k.group).fetch_one(&k.db).await.unwrap() };
        let add = async |n: i64| k.send("POST", "owner", "/automod/words", json!({ "word": "moss", "turn": { "page": "p", "n": n } })).await;
        assert_eq!(add(1).await.0, StatusCode::CREATED);
        assert_eq!(add(1).await.1["error"], json!("that word is already on the list"));
        let before = k.seen("owner", None).await;
        assert_eq!(k.ask("DELETE", "helper", "/automod/words/moss").send().await.unwrap().status(), StatusCode::NO_CONTENT);
        assert!(is_left(add(1).await), "a word somebody took off the list stays off it");
        assert_eq!(words().await, 0);
        assert_eq!(add(2).await.0, StatusCode::CREATED);
        let filter = async |n: i64, part: Value| {
            let mut body = part;
            body["turn"] = json!({ "page": "p", "n": n });
            k.send("PATCH", "owner", "/automod", body).await
        };
        assert_eq!(filter(4, json!({ "window_minutes": 7 })).await.1["window_minutes"], json!(7));
        let (status, now) = filter(3, json!({ "window_minutes": 5, "warns_before_ban": 9 })).await;
        assert_eq!((status, &now["window_minutes"], &now["warns_before_ban"]), (StatusCode::OK, &json!(7), &json!(9)), "each part has its own order");
        assert_eq!(k.send("PATCH", "helper", "/automod", json!({ "window_minutes": 11 })).await.1["window_minutes"], json!(11));
        let leaves = json!({ "window_minutes": 7, "warns_before_ban": 8, "turn": { "page": "p", "n": 5, "parts": { "window_minutes": { "n": 4 }, "warns_before_ban": { "n": 5 } } } });
        let (status, now) = k.send("PATCH", "owner", "/automod", leaves).await;
        assert_eq!((status, &now["window_minutes"], &now["warns_before_ban"]), (StatusCode::OK, &json!(11), &json!(8)), "a press sent once more has its own number, so what the helper changed after it stays");
        assert_eq!(k.seen("owner", None).await, before, "nothing about words or the filter shows in what a member may read");
        k.done().await;
    }

    #[tokio::test]
    #[ignore]
    async fn the_order_of_saves_shows_only_to_those_who_save() {
        let mut k = keeps("svs").await;
        for who in ["member", "stranger", "nobody"] {
            let room = k.send("GET", who, "", json!({})).await.1;
            assert!(room["save_seq"].is_null() && room["channels"].as_array().unwrap().iter().all(|c| c["save_seq"].is_null()), "{who}");
        }
        assert_eq!(k.seen("owner", None).await, json!(0));
        let member = k.people.iter().find(|p| p.0 == "member").unwrap().1;
        sqlx::query("UPDATE channels SET created_by_id = $2 WHERE server = $1 AND home").bind(&k.group).bind(member).execute(&k.db).await.unwrap();
        let room = k.send("GET", "member", "", json!({})).await.1;
        assert_eq!((&room["channels"][0]["can_edit"], &room["channels"][0]["save_seq"]), (&json!(true), &Value::Null), "who made a channel is not told when its roles change");
        let role = k.send("PATCH", "shaper", &format!("/roles/{}", k.roles["staff"]), json!({ "color": "#111111" })).await;
        assert_eq!(role.0, StatusCode::OK);
        let told = k.facts().await;
        assert_eq!(told.last().unwrap().1["seq"], k.seen("shaper", None).await, "news and the room name the same change");
        for (path, body) in [("/about", json!({ "about": "x" })), ("/channels/staff/cooldown", json!({ "seconds": 5 })), ("/channels/staff", json!({ "name": "y" }))] {
            let plain = k.send("PUT", "member", path, body.clone()).await;
            let mut asked = body;
            asked["turn"] = json!({ "page": "p", "n": 1, "seen": -1 });
            assert_eq!(k.send("PUT", "member", path, asked).await, plain, "{path}: the same answer with a number");
        }
        let kept: Value = sqlx::query_scalar("SELECT save_turns FROM channels WHERE server = $1 AND name = 'staff'").bind(&k.group).fetch_one(&k.db).await.unwrap();
        assert_eq!(kept, json!({}), "a refused caller leaves nothing behind");
        k.done().await;
    }

    #[tokio::test]
    #[ignore]
    async fn who_made_a_channel_reads_the_number_of_its_name_alone() {
        let k = keeps("svq").await;
        let member = k.people.iter().find(|p| p.0 == "member").unwrap().1;
        sqlx::query("UPDATE channels SET created_by_id = $2 WHERE server = $1 AND home").bind(&k.group).bind(member).execute(&k.db).await.unwrap();
        let numbers = async |who: &str| k.send("GET", who, "", json!({})).await.1["channels"].as_array().unwrap().iter().map(|c| c["name_seq"].clone()).collect::<Vec<_>>();
        let changes = async |who: &str, path: &str, body: Value| {
            let (status, said) = k.send("PUT", who, path, body).await;
            assert!(status.is_success(), "{path}: {said}");
            said["save_seq"].clone()
        };
        assert_eq!(numbers("member").await, [json!(0)]);
        changes("owner", "/channels/general/cooldown", json!({ "seconds": 30 })).await;
        changes("owner", "/channels/general", json!({ "about": "words" })).await;
        assert_eq!(numbers("member").await, [json!(0)], "the cooldown and the about do not move it");
        let named = changes("owner", "/channels/general", json!({ "name": "garden" })).await;
        assert!(named.as_i64() > Some(0));
        changes("owner", "/channels/garden/cooldown", json!({ "seconds": 5 })).await;
        assert_eq!(numbers("member").await, [named.clone()], "it is the number the rename was answered with");
        for who in ["owner", "keeper", "admin", "holder", "stranger", "nobody"] {
            assert!(numbers(who).await.iter().all(Value::is_null), "{who}");
        }
        let seen = named.as_i64().unwrap();
        let late = k.send("PUT", "member", "/channels/garden", json!({ "name": "moss", "turn": { "page": "p", "n": 1, "seen": seen - 1 } })).await;
        assert!(is_left(late), "a rename from before it is left");
        changes("member", "/channels/garden", json!({ "name": "moss", "turn": { "page": "p", "n": 2, "seen": seen } })).await;
        for (book, number) in [(json!({}), 0), (json!({ "gone": 7 }), 7), (json!({ "gone": 7, "name_gone": 3 }), 3), (json!({ "gone": 7, "name_gone": 3, "fields": { "name": { "at": 0 } } }), 3), (json!({ "gone": 7, "name_gone": 3, "fields": { "name": { "at": 5 } } }), 5)] {
            sqlx::query("UPDATE channels SET save_turns = $2 WHERE server = $1").bind(&k.group).bind(&book).execute(&k.db).await.unwrap();
            assert_eq!(numbers("member").await, [json!(number)], "{book}");
        }
        k.done().await;
    }

    fn listed(v: &Value) -> Vec<&str> {
        v.as_array().into_iter().flatten().filter_map(Value::as_str).collect()
    }

    fn told(facts: &[(String, Value)]) -> Vec<(&str, Option<bool>)> {
        assert!(facts.iter().all(|(_, data)| data["role"]["channels"].is_null()), "a fact names no channel: {facts:?}");
        facts.iter().map(|(what, data)| (what.as_str(), data["channels_changed"].as_bool())).collect()
    }

    #[tokio::test]
    #[ignore]
    async fn who_sees_a_channel_is_changed_where_it_was_opened_or_nowhere() {
        let k = keeps("rcu").await;
        let uid_of = async |channel: &str| sqlx::query_scalar::<_, uuid::Uuid>("SELECT uid FROM channels WHERE server = $1 AND name = $2").bind(&k.group).bind(channel).fetch_one(&k.db).await.unwrap();
        let (staff, both) = (uid_of("staff").await, uid_of("both").await);
        for (from, to) in [("both", "crew"), ("staff", "both")] {
            assert_eq!(k.send("PUT", "owner", &format!("/channels/{from}"), json!({ "name": to })).await.0, StatusCode::OK);
        }
        let was = k.all_kept().await;
        let open_to_all = async |uid: Value| k.send("PUT", "keeper", "/channels/both/roles", json!({ "roles": [], "uid": uid })).await;

        let refused = [open_to_all(json!(both)).await, open_to_all(json!(uuid::Uuid::from_u128(7))).await, open_to_all(json!("' OR 1=1")).await];
        let kept = k.all_kept().await;
        let unasked = k.send("PUT", "member", "/channels/both/roles", json!({ "roles": [], "uid": both })).await.0;
        let same = open_to_all(json!(staff)).await.0;
        let opened = k.all_kept().await;
        let old_page = k.send("PUT", "keeper", "/channels/crew/roles", json!({ "roles": [] })).await.0;
        let none = k.all_kept().await;
        k.done().await;

        for (status, body) in refused {
            assert_eq!((status, &body["code"]), (StatusCode::CONFLICT, &json!("channel_changed")), "{body}");
        }
        assert_eq!(kept, was, "a refused change opens nothing");
        assert_eq!((unasked, same, old_page), (StatusCode::FORBIDDEN, StatusCode::OK, StatusCode::OK));
        assert!(opened.len() == 2 && opened.iter().all(|(channel, _)| channel == "crew"), "{opened:?}");
        assert_eq!(none, vec![]);
    }

    #[tokio::test]
    #[ignore]
    async fn a_role_lists_the_channels_you_can_see() {
        let mut k = keeps("rcs").await;
        let role = |list: &Value, id: uuid::Uuid| list.as_array().unwrap().iter().find(|r| r["id"] == json!(id)).cloned().unwrap();
        let mut wrong = Vec::new();
        for (who, staff, helpers) in [
            ("owner", vec!["both", "staff"], vec!["both"]),
            ("admin", vec!["both", "staff"], vec!["both"]),
            ("keeper", vec!["both", "staff"], vec!["both"]),
            ("holder", vec!["both", "staff"], vec!["both"]),
            ("helper", vec!["both"], vec!["both"]),
            ("shaper", vec![], vec![]),
            ("member", vec![], vec![]),
            ("stranger", vec![], vec![]),
            ("nobody", vec![], vec![]),
        ] {
            let room: Value = k.ask("GET", who, "").send().await.unwrap().json().await.unwrap();
            let list: Value = k.ask("GET", who, "/roles").send().await.unwrap().json().await.unwrap();
            for (from, list) in [("room", &room["roles"]), ("roles", &list)] {
                assert_eq!(list.as_array().unwrap().len(), k.roles.len(), "{who} {from}: every role is listed");
                for (name, want) in [("staff", &staff), ("helpers", &helpers)] {
                    let role = role(list, k.roles[name]);
                    let got = listed(&role["channels"]);
                    if &got != want {
                        wrong.push(format!("{who} {from}: {name} lists {got:?}, not {want:?}"));
                    }
                }
            }
        }
        assert!(wrong.is_empty(), "{}", wrong.join("\n"));

        assert_eq!(k.send("PUT", "owner", "/channels/staff/roles", json!({ "roles": [] })).await.0, StatusCode::OK);
        for role in ["helpers", "shapers"] {
            assert_eq!(k.send("DELETE", "owner", &format!("/roles/{}", k.roles[role]), json!({})).await.0, StatusCode::NO_CONTENT);
        }
        assert_eq!(told(&k.facts().await), [("role", Some(true)), ("unrole", Some(true)), ("unrole", Some(false))]);
        k.done().await;
    }

    #[tokio::test]
    #[ignore]
    async fn one_save_of_who_sees_a_channel_is_told_once() {
        let mut k = keeps("sco").await;
        let [staff, helpers, keepers] = ["staff", "helpers", "keepers"].map(|role| k.roles[role]);
        let saves = [
            ("kept to three", json!({ "roles": [staff, helpers, keepers] }), 1),
            ("the same again", json!({ "roles": [staff, helpers, keepers] }), 0),
            ("opened to all", json!({ "roles": [] }), 1),
            ("kept to two", json!({ "roles": [staff, helpers] }), 1),
            ("two let go, one added", json!({ "roles": [keepers], "add": [keepers], "remove": [staff, helpers] }), 1),
        ];
        k.every_fact().await;
        let mut wrong = Vec::new();
        for (what, body, want) in saves {
            assert_eq!(k.send("PUT", "owner", "/channels/staff/roles", body).await.0, StatusCode::OK, "{what}");
            let facts = k.every_fact().await;
            if facts.len() != want {
                wrong.push(format!("{what}: {} news, not {want}", facts.len()));
            }
            for (fact, data) in facts {
                assert!(crate::chat_access::may_end_access(&fact), "{what}: open chats look again who sees the channel after {fact}");
                assert_eq!(data["channels_changed"], json!(true), "{what}: open pages read the group again");
                assert!(data["channel"].is_null() && data["role"]["channels"].is_null(), "{what}: no channel is named: {data}");
            }
        }
        k.done().await;
        assert!(wrong.is_empty(), "{}", wrong.join("\n"));
    }

    async fn counting_line(to: String) -> (u16, std::sync::Arc<std::sync::atomic::AtomicUsize>) {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let asked = std::sync::Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let count = asked.clone();
        tokio::spawn(async move {
            while let Ok((page, _)) = listener.accept().await {
                let (mut said, mut answers) = page.into_split();
                let (mut back, mut on) = tokio::net::TcpStream::connect(&to).await.unwrap().into_split();
                let count = count.clone();
                tokio::spawn(async move { tokio::io::copy(&mut back, &mut answers).await });
                tokio::spawn(async move {
                    let mut hello = true;
                    loop {
                        let mut head = vec![0; if hello { 4 } else { 5 }];
                        if said.read_exact(&mut head).await.is_err() {
                            return;
                        }
                        if !hello && matches!(head[0], b'E' | b'Q') {
                            count.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                        }
                        let size = u32::from_be_bytes(head[head.len() - 4..].try_into().unwrap()) as usize;
                        hello = false;
                        let from = head.len();
                        head.resize(from + size - 4, 0);
                        if said.read_exact(&mut head[from..]).await.is_err() || on.write_all(&head).await.is_err() {
                            return;
                        }
                    }
                });
            }
        });
        (port, asked)
    }

    #[tokio::test]
    #[ignore]
    async fn a_visit_to_a_group_asks_the_database_for_each_thing_once_over_one_connection() {
        let k = keeps("rvq").await;
        let at = std::env::var("TEST_DATABASE_URL").unwrap().parse::<sqlx::postgres::PgConnectOptions>().unwrap();
        let (port, asked) = counting_line(format!("{}:{}", at.get_host(), at.get_port())).await;
        let line = at.host("127.0.0.1").port(port).ssl_mode(sqlx::postgres::PgSslMode::Disable);
        let one = crate::db_pool::options().max_connections(1).acquire_timeout(std::time::Duration::from_secs(5)).connect_with(line).await.unwrap();
        let mut s = crate::test_state(one, crate::shield::Config::from_vars(|_| None)).await;
        let name = |who: &str| format!("{}-{who}", k.group);
        let account = |who: &str| k.people.iter().find(|p| p.0 == who).map(|p| crate::auth::Account { id: p.1, name: name(who) });
        s.admins = vec![account("admin").unwrap()];
        for id in [account("owner").unwrap().id, account("member").unwrap().id] {
            sqlx::query("INSERT INTO group_keepers (group_name, user_id) VALUES ($1, $2)").bind(&k.group).bind(id).execute(&k.db).await.unwrap();
        }
        let mut wrong = Vec::new();
        for (kind, change, most) in [
            ("public", "public = true", [("owner", 12), ("admin", 12), ("holder", 10), ("member", 10), ("stranger", 10), ("nobody", 8)]),
            ("private", "public = false", [("owner", 12), ("admin", 12), ("holder", 10), ("member", 10), ("stranger", 7), ("nobody", 5)]),
            ("encrypted", "shield_id = gen_random_uuid(), shield_epoch = 1", [("owner", 15), ("admin", 13), ("holder", 12), ("member", 13), ("stranger", 8), ("nobody", 5)]),
        ] {
            sqlx::query(&format!("UPDATE groups SET {change} WHERE name = $1")).bind(&k.group).execute(&k.db).await.unwrap();
            for (who, most) in most {
                let mut took = 0;
                for _ in 0..2 {
                    let before = asked.load(std::sync::atomic::Ordering::SeqCst);
                    let Json(got) = room(State(s.clone()), Path(k.group.clone()), Query(RoomQuery { roster: Some(57) }), Me(account(who))).await.unwrap();
                    took = asked.load(std::sync::atomic::Ordering::SeqCst) - before;
                    let inside = !matches!(who, "admin" | "stranger" | "nobody");
                    assert_eq!((&got["name"], got["mine"] == json!(true), got["roster"].is_array()), (&json!(k.group), inside, kind == "public" || inside || who == "admin"), "{kind} {who}");
                }
                if took > most {
                    wrong.push(format!("{kind}, {who}: {took} questions, not {most}"));
                }
            }
        }
        s.db.close().await;
        k.done().await;
        assert!(wrong.is_empty(), "{}", wrong.join("\n"));
    }

    #[tokio::test]
    #[ignore]
    async fn the_mark_of_a_visit_is_opaque_and_new_in_every_answer() {
        let k = keeps("mrk").await;
        let mut wrong = Vec::new();
        for who in ["member", "nobody"] {
            let mark = async || k.ask("GET", who, "").send().await.unwrap().json::<Value>().await.unwrap()["told"]["id"].as_str().unwrap().to_owned();
            let happens = async || crate::presence::publish(&mut k.redis.clone(), &[("type", "seen".into()), ("name", "someone".into()), ("here", "1".into())]).await;
            happens().await;
            let first = [mark().await, mark().await];
            happens().await;
            let later = [mark().await, mark().await];
            let all: Vec<&String> = first.iter().chain(&later).collect();
            if all.iter().collect::<std::collections::HashSet<_>>().len() != all.len() {
                wrong.push(format!("{who}: two answers carry the same mark: {all:?}"));
            }
            if all.iter().any(|one| one.len() != all[0].len()) {
                wrong.push(format!("{who}: not all as long: {all:?}"));
            }
            let raw: Vec<Vec<u8>> = all.iter().map(|one| base64::Engine::decode(&base64::engine::general_purpose::URL_SAFE_NO_PAD, one).unwrap_or_default()).collect();
            let alike = |a: &[u8], b: &[u8]| a.windows(4).any(|part| b.windows(4).any(|other| part == other));
            if raw.iter().enumerate().any(|(n, a)| a.is_empty() || raw[n + 1..].iter().any(|b| alike(a, b))) {
                wrong.push(format!("{who}: the marks have a part in common, or are plain text: {all:?}"));
            }
            let clock = &crate::presence::now_ms().to_string()[..7];
            if all.iter().any(|one| one.contains(clock)) {
                wrong.push(format!("{who}: the mark can be read: {all:?}"));
            }
        }
        k.done().await;
        assert!(wrong.is_empty(), "{}", wrong.join("\n"));
    }

    #[tokio::test]
    #[ignore]
    async fn a_role_counts_only_while_its_holder_is_in_the_group() {
        let k = keeps("rcg").await;
        let (_, id, token) = k.people.iter().find(|p| p.0 == "stranger").unwrap();
        let name: String = sqlx::query_scalar("SELECT name FROM users WHERE id = $1").bind(id).fetch_one(&k.db).await.unwrap();
        let explore = k.base.replace(&format!("/groups/{}", k.group), "/explore");
        let mut wrong = Vec::new();
        for (role, perms, opens, manages) in [("staff", 0, vec!["both", "general", "staff"], false), ("keepers", CHANNELS, vec!["both", "general", "staff"], true)] {
            k.hold("stranger", k.roles[role]).await;
            for inside in [false, true] {
                if inside {
                    sqlx::query("INSERT INTO memberships (name, group_name, user_id) VALUES ($1, $2, $3)").bind(&name).bind(&k.group).bind(id).execute(&k.db).await.unwrap();
                }
                let room: Value = k.ask("GET", "stranger", "").send().await.unwrap().json().await.unwrap();
                let all: Value = reqwest::Client::new().get(&explore).header("cookie", format!("login={token}")).send().await.unwrap().json().await.unwrap();
                let listing = ["yours", "discover"].iter().flat_map(|part| all[part].as_array().unwrap()).find(|g| g["name"] == json!(k.group)).unwrap();
                let names = |channels: &Value| {
                    let mut names: Vec<String> = channels.as_array().unwrap().iter().map(|c| c["name"].as_str().unwrap().to_owned()).collect();
                    names.sort();
                    names
                };
                let edits = |channels: &Value| channels.as_array().unwrap().iter().all(|c| c["can_edit"] == json!(true));
                let (want_perms, want_opens, want_manages) = if inside { (perms, opens.clone(), manages) } else { (0, vec!["general"], false) };
                let mut check = |what: &str, got: Value, want: Value| {
                    if got != want {
                        wrong.push(format!("{role}, in the group {inside}: {what} is {got}, not {want}"));
                    }
                };
                check("held", json!(held(&k.db, *id, &k.group).await.unwrap().perms), json!(want_perms));
                check("the room's perms", room["perms"].clone(), perms_json(want_perms));
                check("the room's channels", json!(names(&room["channels"])), json!(want_opens));
                check("the room's can_edit", json!(edits(&room["channels"])), json!(want_manages));
                check("the list's channels", json!(names(&listing["channels"])), json!(want_opens));
                check("the list's can_channels", listing["can_channels"].clone(), json!(want_manages));
                check("the list's can_edit", json!(edits(&listing["channels"])), json!(want_manages));
                check("may_see", json!(groups::may_see(&k.db, &k.group, "staff", Some(*id), false).await.unwrap()), json!(inside));
                check("the holders", json!(listed(&room["holders"][k.roles[role].to_string()]).contains(&name.as_str())), json!(inside));
            }
            sqlx::query("DELETE FROM memberships WHERE user_id = $1").bind(id).execute(&k.db).await.unwrap();
            sqlx::query("DELETE FROM role_members WHERE user_id = $1").bind(id).execute(&k.db).await.unwrap();
        }
        assert!(wrong.is_empty(), "{}", wrong.join("\n"));
        k.done().await;
    }

    #[tokio::test]
    #[ignore]
    async fn a_role_save_leaves_its_channels_as_they_are() {
        let mut k = keeps("rsl").await;
        let staff = format!("/roles/{}", k.roles["staff"]);
        let kept = k.all_kept().await;
        let lists = [json!([]), json!(["both"]), json!(["staff", "general", "nosuch"]), Value::Null];
        for (who, seen) in [("owner", vec!["both", "staff"]), ("shaper", vec![]), ("shaper", vec!["both"])] {
            if who == "shaper" && !seen.is_empty() {
                k.hold("shaper", k.roles["helpers"]).await;
            }
            for (i, channels) in lists.iter().enumerate() {
                let color = format!("#00000{i}");
                let mut body = json!({ "name": "crew", "color": color, "cooldown": i });
                if !channels.is_null() {
                    body["channels"] = channels.clone();
                }
                let (status, saved) = k.send("PUT", who, &staff, body).await;
                assert_eq!(status, StatusCode::OK, "{who} {channels}: {saved}");
                assert_eq!((listed(&saved["channels"]), &saved["color"], &saved["cooldown"]), (seen.clone(), &json!(color), &json!(i)), "{who} {channels}");
                assert_eq!(k.all_kept().await, kept, "{who} {channels}");
                assert_eq!(told(&k.facts().await), [("role", Some(false))], "{who} {channels}");
            }
        }

        let (status, made) = k.send("POST", "owner", "/roles", json!({ "name": "made", "color": "#ffffff", "channels": [" Staff ", "both"] })).await;
        assert_eq!((status, listed(&made["channels"])), (StatusCode::CREATED, vec!["both", "staff"]));
        let id: uuid::Uuid = serde_json::from_value(made["id"].clone()).unwrap();
        let of_made: Vec<String> = k.all_kept().await.into_iter().filter(|(_, role)| *role == id).map(|(channel, _)| channel).collect();
        assert_eq!(of_made, ["both", "staff"]);
        assert_eq!(k.send("POST", "owner", "/roles", json!({ "name": "bare", "color": "#ffffff" })).await.0, StatusCode::CREATED);
        assert_eq!(k.send("POST", "owner", "/roles", json!({ "name": "nope", "color": "#ffffff", "channels": ["nosuch"] })).await.0, StatusCode::NOT_FOUND);
        assert_eq!(told(&k.facts().await), [("role", Some(true)), ("role", Some(false))]);
        k.done().await;
    }

    impl Keeps {
        async fn role(&self, name: &'static str) -> (String, String, i32, i32) {
            sqlx::query_as("SELECT name, color, perms, cooldown FROM roles WHERE id = $1").bind(self.roles[name]).fetch_one(&self.db).await.unwrap()
        }

        async fn seers(&self, channel: &str) -> (Vec<uuid::Uuid>, bool) {
            let ids = self.all_kept().await.into_iter().filter(|(kept, _)| kept == channel).map(|(_, id)| id).collect();
            let hidden = sqlx::query_scalar("SELECT hidden FROM channels WHERE server = $1 AND name = $2").bind(&self.group).bind(channel).fetch_one(&self.db).await.unwrap();
            (ids, hidden)
        }

        async fn at_once(&self, asks: [(&str, &str, &str, Value); 2]) -> [StatusCode; 2] {
            let mut hold = self.db.begin().await.unwrap();
            hold_keeps(&mut hold, &self.group).await.unwrap();
            let holder: i32 = sqlx::query_scalar("SELECT pg_backend_pid()").fetch_one(&mut *hold).await.unwrap();
            let release = async {
                self.waiting(holder, 2).await;
                hold.commit().await.unwrap();
            };
            let [a, b] = asks;
            let (a, b, ()) = tokio::join!(self.send(a.0, a.1, a.2, a.3), self.send(b.0, b.1, b.2, b.3), release);
            [a.0, b.0]
        }
    }

    #[tokio::test]
    #[ignore]
    async fn a_role_save_with_some_fields_leaves_the_others_as_they_are() {
        let mut k = keeps("rsp").await;
        let path = format!("/roles/{}", k.roles["staff"]);
        let all = json!({ "name": "staff", "color": "#ffffff", "perms": { "kick": true, "ban": true }, "cooldown": 5 });
        let of = |name: &str, color: &str, perms: i32, cooldown: i32| (name.to_owned(), color.to_owned(), perms, cooldown);
        let mut wrong = Vec::new();
        for (part, want) in [
            (json!({}), of("staff", "#ffffff", KICK | BAN, 5)),
            (json!({ "name": " Crew " }), of("Crew", "#ffffff", KICK | BAN, 5)),
            (json!({ "color": "#ABCDEF" }), of("staff", "#abcdef", KICK | BAN, 5)),
            (json!({ "cooldown": 0 }), of("staff", "#ffffff", KICK | BAN, 0)),
            (json!({ "perms": {} }), of("staff", "#ffffff", KICK | BAN, 5)),
            (json!({ "perms": { "kick": false } }), of("staff", "#ffffff", BAN, 5)),
            (json!({ "perms": { "kick": true, "filter": true } }), of("staff", "#ffffff", KICK | BAN | FILTER, 5)),
            (json!({ "perms": { "ban": false, "emotes": true }, "name": "crew", "cooldown": 60 }), of("crew", "#ffffff", KICK | EMOTES, 60)),
        ] {
            assert_eq!(k.send("PUT", "owner", &path, all.clone()).await.0, StatusCode::OK);
            k.facts().await;
            let (status, saved) = k.send("PATCH", "owner", &path, part.clone()).await;
            let now = k.role("staff").await;
            let facts = k.facts().await;
            let told = &facts.first().unwrap().1["role"];
            let same = |role: &Value| (&role["name"], &role["color"], &role["perms"], &role["cooldown"]) == (&json!(want.0), &json!(want.1), &perms_json(want.2), &json!(want.3));
            if status != StatusCode::OK || now != want || facts.len() != 1 || !same(&saved) || !same(told) {
                wrong.push(format!("{part}: {status} {saved}, kept {now:?}, told {facts:?}"));
            }
        }
        for (part, want) in [
            (json!({ "name": "" }), StatusCode::BAD_REQUEST),
            (json!({ "name": "owner" }), StatusCode::BAD_REQUEST),
            (json!({ "name": "HELPERS" }), StatusCode::CONFLICT),
            (json!({ "color": "red" }), StatusCode::BAD_REQUEST),
            (json!({ "cooldown": 3601 }), StatusCode::BAD_REQUEST),
            (json!({ "perms": { "kick": "no" } }), StatusCode::BAD_REQUEST),
        ] {
            let was = k.role("staff").await;
            let (status, said) = k.send("PATCH", "owner", &path, part.clone()).await;
            if status != want || k.role("staff").await != was {
                wrong.push(format!("{part}: {status} {said}"));
            }
        }
        let nobody = k.send("PATCH", "nobody", &path, json!({ "cooldown": 1 })).await.0;
        let member = k.send("PATCH", "member", &path, json!({ "cooldown": 1 })).await.0;
        let gone = k.send("PATCH", "owner", &format!("/roles/{}", uuid::Uuid::nil()), json!({ "cooldown": 1 })).await.0;
        let mut names = Vec::new();
        for part in [json!({ "name": "Crew" }), json!({ "cooldown": 2 }), json!({ "color": "#000000" }), json!({ "perms": { "emotes": false } }), json!({ "perms": { "ban": true } })] {
            names.push(k.send("PATCH", "shaper", &path, part).await.0);
        }
        k.done().await;
        assert!(wrong.is_empty(), "{}", wrong.join("\n"));
        assert_eq!((nobody, member, gone), (StatusCode::UNAUTHORIZED, StatusCode::FORBIDDEN, StatusCode::NOT_FOUND));
        assert_eq!(names, [StatusCode::FORBIDDEN; 5], "each part goes by the rule of the whole");
    }

    #[tokio::test]
    #[ignore]
    async fn two_saves_of_a_role_at_once_keep_both_changes() {
        let k = keeps("rst").await;
        let path = format!("/roles/{}", k.roles["staff"]);
        let all = json!({ "name": "staff", "color": "#ffffff", "perms": { "kick": true }, "cooldown": 5 });
        let mut wrong = Vec::new();
        for (one, other, want) in [
            (json!({ "name": "crew" }), json!({ "perms": { "kick": false }, "cooldown": 60 }), ("crew", 0, 60)),
            (json!({ "perms": { "ban": true } }), json!({ "perms": { "kick": false } }), ("staff", BAN, 5)),
        ] {
            assert_eq!(k.send("PUT", "owner", &path, all.clone()).await.0, StatusCode::OK);
            let done = k.at_once([("PATCH", "owner", &path, one.clone()), ("PATCH", "admin", &path, other.clone())]).await;
            let (name, _, perms, cooldown) = k.role("staff").await;
            if done != [StatusCode::OK; 2] || (name.as_str(), perms, cooldown) != want {
                wrong.push(format!("{one} and {other}: {done:?}, kept {name} {perms} {cooldown}"));
            }
        }
        k.done().await;
        assert!(wrong.is_empty(), "{}", wrong.join("\n"));
    }

    #[tokio::test]
    #[ignore]
    async fn who_sees_a_channel_is_saved_by_what_was_added_and_taken_away() {
        let mut k = keeps("rcp").await;
        let [staff, helpers, shapers] = ["staff", "helpers", "shapers"].map(|name| k.roles[name]);
        sqlx::query("UPDATE roles SET perms = perms | $2 WHERE id = $1").bind(shapers).bind(KICK).execute(&k.db).await.unwrap();
        let sorted = |mut ids: Vec<uuid::Uuid>| {
            ids.sort();
            ids
        };
        let mut wrong = Vec::new();
        for (who, had, was_hidden, body, status, want, hidden) in [
            ("owner", vec![staff, helpers], false, json!({ "roles": [], "add": [], "remove": [staff] }), StatusCode::OK, vec![helpers], false),
            ("owner", vec![helpers], false, json!({ "roles": [staff], "add": [staff], "remove": [] }), StatusCode::OK, vec![staff, helpers], false),
            ("owner", vec![staff, helpers], false, json!({ "roles": [helpers], "add": [helpers], "remove": [staff] }), StatusCode::OK, vec![helpers], false),
            ("owner", vec![staff], false, json!({ "roles": [], "add": [], "remove": [staff] }), StatusCode::OK, vec![], false),
            ("owner", vec![staff], false, json!({ "roles": [helpers], "add": [], "remove": [staff] }), StatusCode::OK, vec![], true),
            ("owner", vec![], true, json!({ "roles": [], "add": [], "remove": [staff] }), StatusCode::OK, vec![], true),
            ("owner", vec![], true, json!({ "roles": [staff], "add": [staff], "remove": [] }), StatusCode::OK, vec![staff], false),
            ("owner", vec![], false, json!({ "roles": [], "add": [], "remove": [uuid::Uuid::nil()] }), StatusCode::OK, vec![], false),
            ("owner", vec![staff], false, json!({ "roles": [], "add": [uuid::Uuid::nil()], "remove": [staff] }), StatusCode::NOT_FOUND, vec![staff], false),
            ("owner", vec![staff], false, json!({ "roles": [], "add": ["x"], "remove": [] }), StatusCode::BAD_REQUEST, vec![staff], false),
            ("owner", vec![staff, helpers], false, json!({ "roles": [] }), StatusCode::OK, vec![], false),
            ("owner", vec![], true, json!({ "roles": [] }), StatusCode::OK, vec![], false),
            ("keeper", vec![shapers, staff], false, json!({ "roles": [], "add": [], "remove": [staff] }), StatusCode::OK, vec![shapers], false),
            ("keeper", vec![shapers, staff], false, json!({ "roles": [staff], "add": [], "remove": [shapers] }), StatusCode::FORBIDDEN, vec![shapers, staff], false),
            ("keeper", vec![staff], false, json!({ "roles": [staff], "add": [shapers], "remove": [] }), StatusCode::FORBIDDEN, vec![staff], false),
        ] {
            sqlx::query("DELETE FROM channel_roles WHERE server = $1 AND channel = 'both'").bind(&k.group).execute(&k.db).await.unwrap();
            sqlx::query("INSERT INTO channel_roles (server, channel, role_id) SELECT $1, 'both', unnest($2::uuid[])").bind(&k.group).bind(&had).execute(&k.db).await.unwrap();
            sqlx::query("UPDATE channels SET hidden = $2 WHERE server = $1 AND name = 'both'").bind(&k.group).bind(was_hidden).execute(&k.db).await.unwrap();
            k.facts().await;
            let (got, said) = k.send("PUT", who, "/channels/both/roles", body.clone()).await;
            let (ids, is_hidden) = k.seers("both").await;
            let told = k.facts().await.len();
            let news = usize::from(!changed_roles(&had, &ids).is_empty());
            let answered = got != StatusCode::OK || (said["hidden"] == json!(hidden) && said["roles"] == json!(sorted(want.clone())));
            if got != status || (sorted(ids.clone()), is_hidden) != (sorted(want), hidden) || told != news || !answered {
                wrong.push(format!("{who} {body} on {had:?}: {got} {said}, kept to {ids:?}, hidden {is_hidden}, {told} told"));
            }
        }
        k.done().await;
        assert!(wrong.is_empty(), "{}", wrong.join("\n"));
    }

    #[tokio::test]
    #[ignore]
    async fn two_saves_of_who_sees_a_channel_at_once_keep_both_changes() {
        let k = keeps("rcq").await;
        let [staff, helpers, keepers] = ["staff", "helpers", "keepers"].map(|name| k.roles[name]);
        let path = "/channels/both/roles";
        let first = k.at_once([
            ("PUT", "owner", path, json!({ "roles": [staff, helpers, keepers], "add": [keepers], "remove": [] })),
            ("PUT", "keeper", path, json!({ "roles": [helpers], "add": [], "remove": [staff] })),
        ]);
        let first = first.await;
        let both = k.seers("both").await;
        let then = k.at_once([
            ("PUT", "owner", path, json!({ "roles": [helpers], "add": [], "remove": [keepers] })),
            ("PUT", "keeper", path, json!({ "roles": [keepers], "add": [], "remove": [helpers] })),
        ]);
        let then = then.await;
        let none = k.seers("both").await;
        k.done().await;
        let mut want = vec![helpers, keepers];
        want.sort();
        assert_eq!((first, both), ([StatusCode::OK; 2], (want, false)));
        assert_eq!((then, none), ([StatusCode::OK; 2], (vec![], true)), "nobody picked everyone");
    }

    #[tokio::test]
    #[ignore]
    async fn a_filter_save_with_some_fields_leaves_the_others_as_they_are() {
        let k = keeps("rfp").await;
        let start = k.send("PATCH", "owner", "/automod", json!({ "enabled": true })).await;
        let mut want = json!({ "enabled": true, "mode": "censor", "warns_before_timeout": 3, "window_minutes": 10, "timeout_seconds": 600, "warns_before_ban": 0 });
        let mut wrong = Vec::new();
        if start != (StatusCode::OK, want.clone()) {
            wrong.push(format!("the first save: {start:?}"));
        }
        for (field, value) in [("mode", json!("block")), ("warns_before_timeout", json!(4)), ("window_minutes", json!(20)), ("timeout_seconds", json!(60)), ("warns_before_ban", json!(7)), ("enabled", json!(false))] {
            want[field] = value.clone();
            let said = k.send("PATCH", "owner", "/automod", json!({ field: value })).await;
            let kept: Value = k.ask("GET", "owner", "/automod").send().await.unwrap().json().await.unwrap();
            if said != (StatusCode::OK, want.clone()) || kept != want {
                wrong.push(format!("{field}: {said:?}, kept {kept}"));
            }
        }
        for (field, value) in [("mode", json!("loud")), ("warns_before_timeout", json!(21)), ("window_minutes", json!(0)), ("timeout_seconds", json!(9)), ("warns_before_ban", json!(51))] {
            let status = k.send("PATCH", "owner", "/automod", json!({ field: value })).await.0;
            if !status.is_client_error() {
                wrong.push(format!("{field} {value}: {status}"));
            }
        }
        let member = k.send("PATCH", "member", "/automod", json!({ "enabled": true })).await.0;
        let kept: Value = k.ask("GET", "owner", "/automod").send().await.unwrap().json().await.unwrap();
        let done = k.at_once([("PATCH", "owner", "/automod", json!({ "enabled": true })), ("PATCH", "admin", "/automod", json!({ "mode": "censor", "warns_before_ban": 9 }))]).await;
        let both: Value = k.ask("GET", "owner", "/automod").send().await.unwrap().json().await.unwrap();
        let words = k.at_once([("POST", "owner", "/automod/words", json!({ "word": "ratio" })), ("POST", "admin", "/automod/words", json!({ "word": "copium" }))]).await;
        let count: i64 = sqlx::query_scalar("SELECT count(*) FROM group_banned_words WHERE group_name = $1").bind(&k.group).fetch_one(&k.db).await.unwrap();
        let version: i64 = sqlx::query_scalar("SELECT version FROM group_automod WHERE group_name = $1").bind(&k.group).fetch_one(&k.db).await.unwrap();
        k.done().await;
        assert!(wrong.is_empty(), "{}", wrong.join("\n"));
        assert_eq!((member, kept), (StatusCode::FORBIDDEN, want));
        assert_eq!((done, &both["enabled"], &both["mode"], &both["warns_before_ban"], &both["window_minutes"]), ([StatusCode::OK; 2], &json!(true), &json!("censor"), &json!(9), &json!(20)));
        assert_eq!((words, count, version), ([StatusCode::CREATED; 2], 2, 11));
    }

    #[tokio::test]
    #[ignore]
    async fn a_role_that_alone_keeps_a_channel_goes_by_someone_who_sees_it() {
        let mut k = keeps("rdk").await;
        k.hold("keeper", k.roles["shapers"]).await;
        let staff = k.roles["staff"];
        let held = "SELECT count(*) FROM role_members rm JOIN roles r ON r.id = rm.role_id WHERE r.group_name = $1";
        let kept = k.all_kept().await;
        let holders: i64 = sqlx::query_scalar(held).bind(&k.group).fetch_one(&k.db).await.unwrap();
        let (status, said) = k.send("DELETE", "shaper", &format!("/roles/{staff}"), json!({})).await;
        assert_eq!((status, said["error"].as_str()), (StatusCode::FORBIDDEN, Some("this role keeps a channel you can't see")));
        assert_eq!(k.all_kept().await, kept);
        assert_eq!(sqlx::query_scalar::<_, i64>(held).bind(&k.group).fetch_one(&k.db).await.unwrap(), holders);
        assert_eq!(told(&k.facts().await), []);

        assert_eq!(k.send("DELETE", "shaper", &format!("/roles/{}", k.roles["helpers"]), json!({})).await.0, StatusCode::NO_CONTENT, "another role keeps its channel");
        assert_eq!(k.all_kept().await, [("both".to_owned(), staff), ("staff".to_owned(), staff)]);
        assert_eq!(told(&k.facts().await), [("unrole", Some(true))]);

        for who in ["owner", "admin", "keeper", "shaper"] {
            let (status, made) = k.send("POST", "owner", "/roles", json!({ "name": "alone", "color": "#ffffff" })).await;
            assert_eq!(status, StatusCode::CREATED);
            let id: uuid::Uuid = serde_json::from_value(made["id"].clone()).unwrap();
            assert_eq!(k.send("PUT", "owner", "/channels/both/roles", json!({ "roles": [id] })).await.0, StatusCode::OK);
            if who == "shaper" {
                k.hold("shaper", id).await;
            }
            assert_eq!(k.send("DELETE", who, &format!("/roles/{id}"), json!({})).await.0, StatusCode::NO_CONTENT, "{who} sees it");
            assert_eq!(k.all_kept().await, [("staff".to_owned(), staff)], "{who}");
        }
        k.done().await;
    }

    #[tokio::test]
    #[ignore]
    async fn giving_a_role_follows_the_same_checks_as_making_one() {
        let k = keeps("rgv").await;
        k.hold("keeper", k.roles["shapers"]).await;
        let name = |who: &str| format!("{}-{who}", k.group);
        let unseen = (StatusCode::FORBIDDEN, Some("this role keeps a channel you can't see"));
        let done = (StatusCode::NO_CONTENT, None);
        let mut wrong = Vec::new();
        for (sees_both, giver, role, to, want) in [
            (false, "shaper", "staff", "shaper", unseen),
            (false, "shaper", "staff", "member", unseen),
            (false, "shaper", "helpers", "shaper", unseen),
            (false, "shaper", "helpers", "member", unseen),
            (false, "shaper", "shapers", "member", done),
            (true, "shaper", "staff", "shaper", unseen),
            (true, "shaper", "staff", "member", unseen),
            (true, "shaper", "helpers", "member", done),
            (true, "holder", "staff", "member", (StatusCode::FORBIDDEN, Some("you can't do that here"))),
            (true, "owner", "staff", "member", done),
            (true, "admin", "staff", "member", done),
            (true, "keeper", "staff", "member", done),
            (true, "keeper", "staff", "keeper", done),
        ] {
            let id = |who: &str| k.people.iter().find(|p| p.0 == who).unwrap().1;
            sqlx::query("DELETE FROM role_members WHERE user_id = $1").bind(id("member")).execute(&k.db).await.unwrap();
            if sees_both {
                sqlx::query("INSERT INTO role_members (role_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING").bind(k.roles["helpers"]).bind(id("shaper")).execute(&k.db).await.unwrap();
            }
            let before = groups::visible_channels(&k.db, &k.group, Some(id(to)), false).await.unwrap();
            let (status, said) = k.send("POST", giver, &format!("/roles/{}/members", k.roles[role]), json!({ "name": name(to) })).await;
            let holds: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM role_members WHERE role_id = $1 AND user_id = $2)").bind(k.roles[role]).bind(id(to)).fetch_one(&k.db).await.unwrap();
            let after = groups::visible_channels(&k.db, &k.group, Some(id(to)), false).await.unwrap();
            if (status, said["error"].as_str()) != want || holds != (want == done) || (want != done && before != after) {
                wrong.push(format!("{giver} gives {role} to {to}, sees both {sees_both}: {status} {}, holds it {holds}, {before:?} then {after:?}", said["error"]));
            }
        }
        sqlx::query("DELETE FROM role_members WHERE role_id = $1 AND user_id IN (SELECT user_id FROM memberships WHERE group_name = $2 AND name LIKE '%-shaper')")
            .bind(k.roles["helpers"])
            .bind(&k.group)
            .execute(&k.db)
            .await
            .unwrap();
        let kept = k.all_kept().await;
        for (method, path, body, want) in [
            ("PUT", "/channels/staff/roles".to_owned(), json!({ "roles": [k.roles["shapers"]] }), StatusCode::FORBIDDEN),
            ("PUT", "/channels".to_owned(), json!({ "order": ["general"] }), StatusCode::FORBIDDEN),
            ("DELETE", format!("/roles/{}/members/{}", k.roles["staff"], name("holder")), json!({}), StatusCode::NO_CONTENT),
        ] {
            let status = k.send(method, "shaper", &path, body).await.0;
            let room: Value = k.ask("GET", "shaper", "").send().await.unwrap().json().await.unwrap();
            let seen: Vec<&str> = room["channels"].as_array().unwrap().iter().map(|c| c["name"].as_str().unwrap()).collect();
            if status != want || seen != ["general"] || k.all_kept().await != kept {
                wrong.push(format!("{method} {path}: {status}, sees {seen:?}"));
            }
        }
        k.done().await;
        assert!(wrong.is_empty(), "{}", wrong.join("\n"));
    }

    #[tokio::test]
    #[ignore]
    async fn nobody_lifts_their_own_timeout() {
        let k = keeps("own").await;
        let id = |who: &str| k.people.iter().find(|p| p.0 == who).unwrap().1;
        let name = |who: &str| format!("{}-{who}", k.group);
        let role = |word: &'static str, perms: i32| sqlx::query_scalar::<_, uuid::Uuid>("INSERT INTO roles (group_name, name, color, perms) VALUES ($1, $2, '#ffffff', $3) RETURNING id").bind(&k.group).bind(word).bind(perms).fetch_one(&k.db);
        let (kickers, chiefs) = (role("kickers", KICK).await.unwrap(), role("chiefs", KICK | ROLES).await.unwrap());
        k.hold("holder", kickers).await;
        k.hold("member", kickers).await;
        k.hold("helper", chiefs).await;
        sqlx::query("INSERT INTO memberships (name, group_name, user_id) VALUES ($1, $2, $3)").bind(name("admin")).bind(&k.group).bind(id("admin")).execute(&k.db).await.unwrap();
        let left = |who: &'static str| {
            sqlx::query_scalar::<_, i64>("SELECT COALESCE((SELECT EXTRACT(EPOCH FROM until - now())::bigint FROM timeouts WHERE group_name = $1 AND user_id = $2), 0)").bind(&k.group).bind(id(who)).fetch_one(&k.db)
        };
        let week = 7 * 24 * 60 * 60;
        let mut wrong = Vec::new();

        for who in ["holder", "helper", "owner", "admin"] {
            sqlx::query("INSERT INTO timeouts (group_name, user_id, until, by_id) VALUES ($1, $2, now() + make_interval(secs => $3), $4)").bind(&k.group).bind(id(who)).bind(week as f64).bind(id("member")).execute(&k.db).await.unwrap();
            for (what, method, path, body) in [
                ("lifts it", "DELETE", format!("/timeout/{}", name(who)), Value::Null),
                ("lifts it in capitals", "DELETE", format!("/timeout/{}", name(who).to_uppercase()), Value::Null),
                ("makes it shorter", "POST", "/timeout".to_owned(), json!({ "name": name(who), "seconds": 10 })),
            ] {
                let (status, said) = k.send(method, who, &path, body).await;
                let left = left(who).await.unwrap();
                if status != StatusCode::BAD_REQUEST || left < week - 60 {
                    wrong.push(format!("{who} {what}: {status} {}, {left}s left", said["error"]));
                }
            }
        }

        let given = k.send("POST", "helper", &format!("/roles/{kickers}/members"), json!({ "name": name("helper") })).await.0;
        let lifted = k.send("DELETE", "helper", &format!("/timeout/{}", name("helper")), Value::Null).await.0;
        if given != StatusCode::NO_CONTENT || lifted != StatusCode::BAD_REQUEST || left("helper").await.unwrap() < week - 60 {
            wrong.push(format!("helper takes one more role ({given}) and lifts it: {lifted}"));
        }

        let gone = k.send("POST", "holder", "/leave", Value::Null).await.0;
        let outside = k.send("DELETE", "holder", &format!("/timeout/{}", name("holder")), Value::Null).await.0;
        let back = k.send("POST", "holder", "/join", Value::Null).await.0;
        let plain = k.send("DELETE", "holder", &format!("/timeout/{}", name("holder")), Value::Null).await.0;
        let again = k.send("POST", "owner", &format!("/roles/{kickers}/members"), json!({ "name": name("holder") })).await.0;
        let lifted = k.send("DELETE", "holder", &format!("/timeout/{}", name("holder")), Value::Null).await.0;
        let steps = [gone, outside, back, plain, again, lifted].map(|s| s.as_u16());
        if steps != [204, 403, 204, 403, 204, 400] || left("holder").await.unwrap() < week - 60 {
            wrong.push(format!("holder leaves, joins again and gets the role back: {steps:?}"));
        }

        for who in ["holder", "helper", "owner", "admin"] {
            let by = if who == "owner" { "admin" } else { "member" };
            let status = k.send("DELETE", by, &format!("/timeout/{}", name(who)), Value::Null).await.0;
            let left = left(who).await.unwrap();
            if status != StatusCode::NO_CONTENT || left != 0 {
                wrong.push(format!("{by} lifts it for {who}: {status}, {left}s left"));
            }
        }
        k.done().await;
        assert!(wrong.is_empty(), "{}", wrong.join("\n"));
    }

    #[tokio::test]
    #[ignore]
    async fn an_owner_is_handled_by_an_owner_only() {
        let k = keeps("oow").await;
        let id = |who: &str| k.people.iter().find(|p| p.0 == who).unwrap().1;
        let name = |who: &str| format!("{}-{who}", k.group);
        let every = APPEARANCE | ROLES | CHANNELS | KICK | BAN | VOICE | EMOTES | FILTER;
        let role: uuid::Uuid = sqlx::query_scalar("INSERT INTO roles (group_name, name, color, perms) VALUES ($1, 'deputies', '#ffffff', $2) RETURNING id").bind(&k.group).bind(every).fetch_one(&k.db).await.unwrap();
        k.hold("holder", role).await;
        k.hold("owner", role).await;
        sqlx::query("UPDATE memberships SET owner = true WHERE group_name = $1 AND user_id = $2").bind(&k.group).bind(id("keeper")).execute(&k.db).await.unwrap();
        let standing = |who: &'static str| {
            sqlx::query_as::<_, (i64, bool, bool, bool)>(
                "SELECT COALESCE((SELECT EXTRACT(EPOCH FROM until - now())::bigint FROM timeouts WHERE group_name = $1 AND user_id = $2), 0),
                        EXISTS (SELECT 1 FROM memberships WHERE group_name = $1 AND user_id = $2 AND owner),
                        EXISTS (SELECT 1 FROM bans WHERE group_name = $1 AND user_id = $2),
                        EXISTS (SELECT 1 FROM role_members WHERE role_id = $3 AND user_id = $2)",
            )
            .bind(&k.group)
            .bind(id(who))
            .bind(role)
            .fetch_one(&k.db)
        };
        let time_out = |who: &'static str| {
            let name = name(who);
            let (db, redis, group, user, by) = (k.db.clone(), k.redis.clone(), k.group.clone(), id(who), id("keeper"));
            async move { crate::group_mod::time_out(&db, &redis, &group, (user, &name), 3600, Some(by), "").await.unwrap().unwrap() }
        };
        let lift = format!("/timeout/{}", name("owner"));
        let mut wrong = Vec::new();

        for (what, method, path, body) in [
            ("lift", "DELETE", lift.clone(), Value::Null),
            ("shorten", "POST", "/timeout".to_owned(), json!({ "name": name("owner"), "seconds": 10 })),
            ("kick", "POST", "/kick".to_owned(), json!({ "name": name("owner") })),
            ("ban", "POST", "/ban".to_owned(), json!({ "name": name("owner") })),
            ("mute", "POST", "/voice-mute".to_owned(), json!({ "name": name("owner"), "muted": true })),
            ("unmute", "POST", "/voice-mute".to_owned(), json!({ "name": name("owner"), "muted": false })),
            ("disconnect", "POST", "/voice-disconnect".to_owned(), json!({ "name": name("owner") })),
            ("give a role", "POST", format!("/roles/{}/members", k.roles["helpers"]), json!({ "name": name("owner") })),
            ("take a role", "DELETE", format!("/roles/{role}/members/{}", name("owner")), Value::Null),
            ("unseat", "DELETE", format!("/owners/{}", name("owner")), Value::Null),
        ] {
            time_out("owner").await;
            let (status, said) = k.send(method, "holder", &path, body).await;
            let now = standing("owner").await.unwrap();
            if status != StatusCode::FORBIDDEN || now.0 < 3500 || (now.1, now.2, now.3) != (true, false, true) {
                wrong.push(format!("a role may {what}: {status} {}, {now:?}", said["error"]));
            }
        }

        for (by, who) in [("keeper", "owner"), ("admin", "owner"), ("holder", "member")] {
            time_out(who).await;
            let status = k.send("DELETE", by, &format!("/timeout/{}", name(who)), Value::Null).await.0;
            let left = standing(who).await.unwrap().0;
            if status != StatusCode::NO_CONTENT || left != 0 {
                wrong.push(format!("{by} lifts it for {who}: {status}, {left}s left"));
            }
        }

        let banned = k.send("POST", "keeper", "/ban", json!({ "name": name("owner") })).await.0;
        let after = standing("owner").await.unwrap();
        let unbanned = k.send("DELETE", "holder", &format!("/bans/{}", name("owner")), Value::Null).await.0;
        if [banned, unbanned] != [StatusCode::NO_CONTENT; 2] || (after.1, after.2) != (false, true) {
            wrong.push(format!("a ban ends owning, so a role may lift it: {banned} {after:?} {unbanned}"));
        }
        k.done().await;
        assert!(wrong.is_empty(), "{}", wrong.join("\n"));
    }

    fn filter_after_one() -> crate::automod::Matcher {
        use crate::automod::{Banned, Matcher, Mode, Settings};
        let st = Settings { mode: Mode::Block, warns_before_timeout: 1, window_minutes: 10, timeout_seconds: 3600, warns_before_ban: 0 };
        Matcher::new(&[Banned { word: "badword".into(), normalized: "badword".into() }], st, 1)
    }

    async fn silent(k: &Keeps, who: uuid::Uuid) -> bool {
        sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM timeouts WHERE group_name = $1 AND user_id = $2 AND until > now())").bind(&k.group).bind(who).fetch_one(&k.db).await.unwrap()
    }

    async fn timeout_facts(k: &Keeps) -> Vec<Value> {
        let news: redis::streams::StreamRangeReply = redis::AsyncCommands::xrange_all(&mut k.redis.clone(), crate::presence::EVENTS_KEY).await.unwrap();
        news.ids
            .iter()
            .filter(|e| e.get::<String>("name").as_deref() == Some(k.group.as_str()) && e.get::<String>("what").as_deref() == Some("timeout"))
            .map(|e| serde_json::from_str(&e.get::<String>("data").unwrap()).unwrap())
            .collect()
    }

    #[tokio::test]
    #[ignore]
    async fn becoming_an_owner_ends_a_running_timeout() {
        let k = keeps("beo").await;
        let id = |who: &str| k.people.iter().find(|p| p.0 == who).unwrap().1;
        let name = format!("{}-member", k.group);
        let (member, owner) = (id("member"), id("owner"));
        let kickers: uuid::Uuid = sqlx::query_scalar("INSERT INTO roles (group_name, name, color, perms) VALUES ($1, 'kickers', '#ffffff', $2) RETURNING id").bind(&k.group).bind(KICK).fetch_one(&k.db).await.unwrap();
        k.hold("holder", kickers).await;
        let mut wrong = Vec::new();

        for way in ["/owners", "/transfer"] {
            for given in ["a role", "the filter", "nobody", "one that ended"] {
                sqlx::query("UPDATE memberships SET owner = (user_id = $2) WHERE group_name = $1").bind(&k.group).bind(owner).execute(&k.db).await.unwrap();
                sqlx::query("DELETE FROM timeouts WHERE group_name = $1").bind(&k.group).execute(&k.db).await.unwrap();
                match given {
                    "a role" => assert_eq!(k.send("POST", "holder", "/timeout", json!({ "name": name, "seconds": 3600 })).await.0, StatusCode::NO_CONTENT),
                    "the filter" => assert!(matches!(crate::group_automod::punish(&k.db, &k.redis, &k.group, member, &filter_after_one(), "badword").await.unwrap(), crate::group_automod::Verdict::TimedOut(_))),
                    "nobody" => {}
                    _ => {
                        sqlx::query("INSERT INTO timeouts (group_name, user_id, until) VALUES ($1, $2, now() - interval '1 minute')").bind(&k.group).bind(member).execute(&k.db).await.unwrap();
                    }
                }
                let ran = silent(&k, member).await;
                let before = timeout_facts(&k).await.len();
                let status = k.send("POST", "owner", way, json!({ "name": name })).await.0;
                let still = silent(&k, member).await;
                let told = timeout_facts(&k).await.split_off(before);
                let want = if ran { vec![json!({ "who": name, "until": Value::Null })] } else { vec![] };
                if status != StatusCode::NO_CONTENT || still || told != want {
                    wrong.push(format!("{way} after a timeout by {given}: {status}, still silent {still}, told {told:?}"));
                }
            }
        }

        sqlx::query("UPDATE memberships SET owner = (user_id = $2) WHERE group_name = $1").bind(&k.group).bind(owner).execute(&k.db).await.unwrap();
        sqlx::query("DELETE FROM timeouts WHERE group_name = $1").bind(&k.group).execute(&k.db).await.unwrap();
        for who in ["member", "stranger"] {
            sqlx::query("INSERT INTO timeouts (group_name, user_id, until) VALUES ($1, $2, now() + interval '1 hour')").bind(&k.group).bind(id(who)).execute(&k.db).await.unwrap();
        }
        let before = timeout_facts(&k).await.len();
        let capped = [name_owner(&k.db, &k.group, owner, (member, &name), 0).await.is_err(), hand_over(&k.db, &k.group, owner, (member, &name), 0).await.is_err()];
        let not_by_an_owner = name_owner(&k.db, &k.group, id("holder"), (member, &name), 5).await.is_err();
        let mut outside = Vec::new();
        for way in ["/owners", "/transfer"] {
            outside.push(k.send("POST", "owner", way, json!({ "name": format!("{}-stranger", k.group) })).await.0.as_u16());
        }
        if capped != [true; 2] || !not_by_an_owner || outside != [404, 404] || !silent(&k, member).await || !silent(&k, id("stranger")).await {
            wrong.push(format!("refused, the timeout stays: capped {capped:?}, not by an owner {not_by_an_owner}, outside {outside:?}"));
        }
        sqlx::query("UPDATE memberships SET owner = true WHERE group_name = $1 AND user_id = $2").bind(&k.group).bind(member).execute(&k.db).await.unwrap();
        let mut already = Vec::new();
        for way in ["/owners", "/transfer"] {
            already.push(k.send("POST", "owner", way, json!({ "name": name })).await.0.as_u16());
        }
        let _ = name_owner(&k.db, &k.group, owner, (member, &name), 5).await;
        let _ = hand_over(&k.db, &k.group, owner, (member, &name), 5).await;
        if already != [204, 409] || !silent(&k, member).await || timeout_facts(&k).await.len() != before {
            wrong.push(format!("an owner already, the timeout stays: {already:?}"));
        }
        k.done().await;
        assert!(wrong.is_empty(), "{}", wrong.join("\n"));
    }

    #[tokio::test]
    #[ignore]
    async fn a_timeout_racing_a_promotion_never_lands_on_the_new_owner() {
        let k = keeps("rtp").await;
        let id = |who: &str| k.people.iter().find(|p| p.0 == who).unwrap().1;
        let name = format!("{}-member", k.group);
        let (member, owner) = (id("member"), id("owner"));
        let kickers: uuid::Uuid = sqlx::query_scalar("INSERT INTO roles (group_name, name, color, perms) VALUES ($1, 'kickers', '#ffffff', $2) RETURNING id").bind(&k.group).bind(KICK).fetch_one(&k.db).await.unwrap();
        k.hold("holder", kickers).await;
        let mut wrong = Vec::new();

        for by in ["holder", "the filter", "owner"] {
            sqlx::query("UPDATE memberships SET owner = (user_id = $2) WHERE group_name = $1").bind(&k.group).bind(owner).execute(&k.db).await.unwrap();
            sqlx::query("DELETE FROM timeouts WHERE group_name = $1").bind(&k.group).execute(&k.db).await.unwrap();
            let before = timeout_facts(&k).await.len();
            let mut hold = k.db.begin().await.unwrap();
            let holder: i32 = sqlx::query_scalar("SELECT pg_backend_pid()").fetch_one(&mut *hold).await.unwrap();
            groups::hold_memberships(&mut hold, member).await.unwrap();
            hold_keeps(&mut hold, &k.group).await.unwrap();
            sqlx::query("UPDATE memberships SET owner = true WHERE group_name = $1 AND user_id = $2").bind(&k.group).bind(member).execute(&mut *hold).await.unwrap();
            let write = async {
                match by {
                    "the filter" => format!("{:?}", crate::group_automod::punish(&k.db, &k.redis, &k.group, member, &filter_after_one(), "badword").await.unwrap()),
                    _ => k.send("POST", by, "/timeout", json!({ "name": name, "seconds": 3600 })).await.0.as_u16().to_string(),
                }
            };
            let promote = async {
                for _ in 0..100 {
                    if sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid)))").bind(holder).fetch_one(&k.db).await.unwrap() {
                        break;
                    }
                    tokio::time::sleep(std::time::Duration::from_millis(20)).await;
                }
                hold.commit().await.unwrap();
            };
            let (said, ()) = tokio::join!(write, promote);
            let landed = silent(&k, member).await;
            let told = timeout_facts(&k).await.len() - before;
            let want = match by {
                "holder" => ("403", false, 0),
                "the filter" => ("Warned { count: 1, of: None }", false, 0),
                _ => ("204", true, 1),
            };
            if (said.as_str(), landed, told) != want {
                wrong.push(format!("by {by}: answered {said}, silent {landed}, {told} told"));
            }
        }
        k.done().await;
        assert!(wrong.is_empty(), "{}", wrong.join("\n"));
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore]
    async fn timeouts_bans_and_promotions_at_once_never_deadlock_or_silence_an_owner() {
        let k = keeps("tbp").await;
        let id = |who: &str| k.people.iter().find(|p| p.0 == who).unwrap().1;
        let named = |who: &str| format!("{}-{who}", k.group);
        let (member, helper, owner) = (id("member"), id("helper"), id("owner"));
        let kickers: uuid::Uuid = sqlx::query_scalar("INSERT INTO roles (group_name, name, color, perms) VALUES ($1, 'kickers', '#ffffff', $2) RETURNING id").bind(&k.group).bind(KICK | BAN).fetch_one(&k.db).await.unwrap();
        k.hold("holder", kickers).await;
        k.hold("helper", kickers).await;
        let filter = filter_after_one();
        let mut wrong = Vec::new();
        for round in 0..60 {
            sqlx::query("DELETE FROM bans WHERE group_name = $1").bind(&k.group).execute(&k.db).await.unwrap();
            sqlx::query("INSERT INTO memberships (name, group_name, user_id) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING").bind(named("member")).bind(&k.group).bind(member).execute(&k.db).await.unwrap();
            sqlx::query("UPDATE memberships SET owner = (user_id = $2) WHERE group_name = $1").bind(&k.group).bind(owner).execute(&k.db).await.unwrap();
            sqlx::query("DELETE FROM timeouts WHERE group_name = $1").bind(&k.group).execute(&k.db).await.unwrap();
            let way = ["/owners", "/transfer"][round % 2];
            let (at_member, at_helper) = (json!({ "name": named("member"), "seconds": 3600 }), json!({ "name": named("helper"), "seconds": 3600 }));
            let ban = async {
                if round % 3 == 0 {
                    put_ban(&k.db, &k.redis, &k.group, (member, &named("member")), Some(helper), "").await.map(|_| ())
                } else {
                    Ok(())
                }
            };
            let (made, one, two, filtered, banned) = tokio::join!(
                k.send("POST", "owner", way, json!({ "name": named("member") })),
                k.send("POST", "holder", "/timeout", at_member),
                k.send("POST", "holder", "/timeout", at_helper),
                crate::group_automod::punish(&k.db, &k.redis, &k.group, member, &filter, "badword"),
                ban,
            );
            let broke = [&made, &one, &two].iter().any(|r| r.0.is_server_error()) || filtered.is_err() || banned.is_err();
            let silenced: i64 = sqlx::query_scalar("SELECT count(*) FROM timeouts t JOIN memberships m USING (group_name, user_id) WHERE t.group_name = $1 AND m.owner AND t.until > now()").bind(&k.group).fetch_one(&k.db).await.unwrap();
            if broke || silenced > 0 {
                wrong.push(format!("round {round}: {way} {}, timeouts {} {}, filter {filtered:?}, ban {banned:?}, {silenced} owners silent", made.0, one.0, two.0));
            }
        }
        k.done().await;
        assert!(wrong.is_empty(), "{} rounds wrong:\n{}", wrong.len(), wrong.join("\n"));
    }

    #[tokio::test]
    #[ignore]
    async fn the_word_filter_never_cuts_a_longer_timeout_short() {
        use crate::automod::{Banned, Matcher, Mode, Settings};
        use crate::group_automod::Verdict;
        let k = keeps("lng").await;
        let id = |who: &str| k.people.iter().find(|p| p.0 == who).unwrap().1;
        let (member, name) = (id("member"), format!("{}-member", k.group));
        let week = 7 * 24 * 60 * 60;
        let filter = |timeout_seconds| {
            let st = Settings { mode: Mode::Block, warns_before_timeout: 1, window_minutes: 10, timeout_seconds, warns_before_ban: 0 };
            let matcher = Matcher::new(&[Banned { word: "badword".into(), normalized: "badword".into() }], st, 1);
            let (db, redis, group) = (k.db.clone(), k.redis.clone(), k.group.clone());
            async move {
                match crate::group_automod::punish(&db, &redis, &group, member, &matcher, "badword").await.unwrap() {
                    Verdict::TimedOut(ms) => ms as i64 / 1000,
                    other => panic!("{other:?}"),
                }
            }
        };
        let kept = || async {
            let (left, until, by, reason): (i64, i64, Option<uuid::Uuid>, String) =
                sqlx::query_as("SELECT EXTRACT(EPOCH FROM until - now())::bigint, EXTRACT(EPOCH FROM until)::bigint, by_id, reason FROM timeouts WHERE group_name = $1 AND user_id = $2")
                    .bind(&k.group)
                    .bind(member)
                    .fetch_one(&k.db)
                    .await
                    .unwrap();
            let news: redis::streams::StreamRangeReply = redis::AsyncCommands::xrange_all(&mut k.redis.clone(), crate::presence::EVENTS_KEY).await.unwrap();
            let told = news.ids.iter().rev().find(|e| e.get::<String>("name").as_deref() == Some(k.group.as_str())).unwrap();
            let told: Value = serde_json::from_str(&told.get::<String>("data").unwrap()).unwrap();
            (left, by, reason, told["until"] == json!(until))
        };
        let near = |left: i64, want: i64| (want - 30..=want).contains(&left);
        let mut wrong = Vec::new();
        let mut check = |what: &str, waits: Option<i64>, (left, by, reason, told): (i64, Option<uuid::Uuid>, String, bool), want: (i64, Option<uuid::Uuid>, &str)| {
            if !near(left, want.0) || waits.is_some_and(|w| !near(w, want.0)) || (by, reason.as_str()) != (want.1, want.2) || !told {
                wrong.push(format!("{what}: {left}s left, the sender waits {waits:?}, by {by:?}, {reason:?}, pages told the kept end {told}"));
            }
        };
        let by_hand = |seconds: i64, reason: &'static str| k.send("POST", "owner", "/timeout", json!({ "name": name, "seconds": seconds, "reason": reason }));

        assert_eq!(by_hand(week, "spam").await.0, StatusCode::NO_CONTENT);
        let waits = filter(60).await;
        check("a week by hand, then the filter's minute", Some(waits), kept().await, (week, Some(id("owner")), "spam"));

        assert_eq!(by_hand(600, "calmer").await.0, StatusCode::NO_CONTENT);
        check("a moderator shortens it", None, kept().await, (600, Some(id("owner")), "calmer"));

        let waits = filter(3600).await;
        check("the filter's hour is longer", Some(waits), kept().await, (3600, None, "automod: 2 warns"));
        let waits = filter(60).await;
        check("the filter's own hour, then its minute", Some(waits), kept().await, (3600, None, "automod: 2 warns"));

        assert_eq!(by_hand(60, "enough").await.0, StatusCode::NO_CONTENT);
        check("a moderator shortens the filter's", None, kept().await, (60, Some(id("owner")), "enough"));

        sqlx::query("DELETE FROM timeouts WHERE group_name = $1").bind(&k.group).execute(&k.db).await.unwrap();
        let mut hold = k.db.begin().await.unwrap();
        let holder: i32 = sqlx::query_scalar("SELECT pg_backend_pid()").fetch_one(&mut *hold).await.unwrap();
        sqlx::query("INSERT INTO timeouts (group_name, user_id, until, by_id, reason) VALUES ($1, $2, now() + make_interval(secs => $3), $4, 'raid')")
            .bind(&k.group)
            .bind(member)
            .bind(week as f64)
            .bind(id("owner"))
            .execute(&mut *hold)
            .await
            .unwrap();
        let save = async {
            k.waiting(holder, 1).await;
            hold.commit().await.unwrap();
        };
        let (waits, ()) = tokio::join!(filter(60), save);
        check("both at the same moment", Some(waits), kept().await, (week, Some(id("owner")), "raid"));

        sqlx::query("UPDATE timeouts SET until = now() - interval '1 second' WHERE group_name = $1").bind(&k.group).execute(&k.db).await.unwrap();
        let waits = filter(60).await;
        check("an ended timeout holds nothing", Some(waits), kept().await, (60, None, "automod: 5 warns"));

        k.done().await;
        assert!(wrong.is_empty(), "{}", wrong.join("\n"));
    }

    const SEES_ALL: [&str; 3] = ["owner", "keeper", "admin"];

    impl Keeps {
        async fn opened(&self, who: &str, picture: uuid::Uuid) -> Vec<(&'static str, bool)> {
            let get = |url: String| {
                let cookie = self.people.iter().find(|p| p.0 == who).map(|p| format!("login={}", p.2)).unwrap_or_default();
                async move {
                    let res = reqwest::Client::new().get(url).header("cookie", cookie).send().await.unwrap();
                    (res.status(), res.json::<Value>().await.unwrap_or_default())
                }
            };
            let site = self.base.replace(&format!("/groups/{}", self.group), "");
            let named = |channels: &Value| channels.as_array().into_iter().flatten().any(|c| c["name"] == "staff");
            let (_, room) = get(self.base.clone()).await;
            let (_, all) = get(format!("{site}/explore")).await;
            let listing = ["yours", "discover"].iter().flat_map(|part| all[part].as_array().into_iter().flatten()).find(|g| g["name"] == json!(self.group)).cloned().unwrap_or_default();
            let (_, inbox) = get(format!("{site}/notifications")).await;
            let (lines, _) = get(format!("{}/messages?channel=staff", self.base)).await;
            let (_, every) = get(format!("{}/messages", self.base)).await;
            let (pins, _) = get(format!("{}/channels/staff/pins", self.base)).await;
            let (voice, _) = self.send("POST", who, "/voice/den/join", json!({})).await;
            let id = self.people.iter().find(|p| p.0 == who).map(|p| p.1);
            let picture = crate::media::access(&self.db, crate::media::Kind::Image, picture, id, who == "admin").await.unwrap().unwrap();
            vec![
                ("the list", named(&room["channels"])),
                ("the explorer", named(&listing["channels"])),
                ("the lines", lines == StatusCode::OK),
                ("every channel's lines", every.get("staff").is_some()),
                ("the pins", pins == StatusCode::OK),
                ("voice", !matches!(voice, StatusCode::NOT_FOUND | StatusCode::FORBIDDEN | StatusCode::UNAUTHORIZED)),
                ("a picture", picture == crate::media::Access::Private),
                ("the inbox", inbox["items"].as_array().into_iter().flatten().any(|n| n["channel"] == json!(format!("{}/staff", self.group)))),
            ]
        }

        async fn seen_by(&self, when: &str, public: bool, picture: uuid::Uuid, extra: Option<&[&str]>) -> Vec<String> {
            let mut wrong = Vec::new();
            for who in ["owner", "holder", "helper", "shaper", "keeper", "member", "admin", "stranger", "nobody"] {
                let sees = SEES_ALL.contains(&who) || extra.is_none_or(|extra| extra.contains(&who));
                let inside = !matches!(who, "admin" | "stranger" | "nobody");
                for (what, open) in self.opened(who, picture).await {
                    let want = sees
                        && match what {
                            "the list" => true,
                            "the explorer" | "a picture" => public || inside,
                            "voice" => inside,
                            "the inbox" => who != "nobody" && (public || inside || who == "admin"),
                            _ => public || inside || who == "admin",
                        };
                    if open != want {
                        wrong.push(format!("{when}, public {public}: {what} is open to {who}: {open}"));
                    }
                }
            }
            wrong
        }

        async fn hidden(&self) -> Vec<String> {
            sqlx::query_scalar("SELECT name FROM channels WHERE server = $1 AND hidden ORDER BY name").bind(&self.group).fetch_all(&self.db).await.unwrap()
        }

        async fn told_since(&self, since: &str) -> Vec<(String, Option<Vec<uuid::Uuid>>)> {
            let after: redis::streams::StreamRangeReply = redis::AsyncCommands::xrange(&mut self.redis.clone(), crate::presence::EVENTS_KEY, format!("({since}"), "+").await.unwrap();
            after
                .ids
                .iter()
                .filter(|e| e.get::<String>("name").as_deref() == Some(self.group.as_str()))
                .map(|e| (e.get::<String>("what").unwrap(), e.get::<String>("only").map(|ids| serde_json::from_str(&ids).unwrap())))
                .collect()
        }
    }

    #[tokio::test]
    #[ignore]
    async fn a_kept_channels_news_is_told_to_its_audience() {
        let k = keeps("aud").await;
        sqlx::query("INSERT INTO chat_lines (channel, id, at, seq, speaker, text, verified) VALUES ($1, '1-0', now(), 0, 'someone', 'words', false)").bind(format!("{}/staff", k.group)).execute(&k.db).await.unwrap();
        let steps = [
            ("POST", "/channels/staff/pins/1-0", json!({}), "pin"),
            ("DELETE", "/channels/staff/pins/1-0", json!({}), "unpin"),
            ("POST", "/channels/staff/pins/1-0", json!({}), "pin"),
            ("DELETE", "/channels/staff/messages/1-0", json!({}), "unpin"),
            ("PUT", "/channels/staff/cooldown", json!({ "seconds": 5 }), "channel_cooldown"),
            ("PUT", "/channels/staff", json!({ "about": "words" }), "channel_about"),
            ("PUT", "/channels/staff", json!({ "name": "crew" }), "channel_renamed"),
        ];
        let named = steps.each_ref().map(|step| step.3);
        for (method, path, body, _) in steps {
            let (status, said) = k.send(method, "owner", path, body).await;
            assert!(status.is_success(), "{method} {path}: {status} {said}");
        }
        let again = k.send("DELETE", "owner", "/channels/crew/pins/1-0", json!({})).await.0;
        let told: Vec<_> = k.told_since(&k.since).await.into_iter().filter(|(what, _)| named.contains(&what.as_str())).collect();
        let mut audience: Vec<uuid::Uuid> = k.people.iter().filter(|p| SEES_ALL.contains(&p.0) || p.0 == "holder").map(|p| p.1).collect();
        audience.sort();
        k.done().await;
        assert_eq!(again, StatusCode::NO_CONTENT, "a pin that is not there");
        assert_eq!(told, named.map(|what| (what.to_owned(), Some(audience.clone()))));
    }

    #[tokio::test]
    #[ignore]
    async fn a_channel_that_opens_is_told_also_when_its_role_is_deleted_meanwhile() {
        use crate::auth::tests::{test_db, Change, Gap};
        let gap = Gap::default();
        let mut k = keeps_on("rgo", gap.pool().await).await;
        let db = test_db().await;
        let other = crate::test_state(db.clone(), crate::shield::Config::from_vars(|_| None)).await;
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}/api/groups/{}", listener.local_addr().unwrap(), k.group);
        let second = tokio::spawn(async move { axum::serve(listener, crate::router(other)).await.unwrap() });
        let cookie = format!("login={}", k.people.iter().find(|p| p.0 == "owner").unwrap().2);
        let mut wrong = Vec::new();
        let mut after_the_save = 0;
        for query in 1.. {
            let role: uuid::Uuid = sqlx::query_scalar("INSERT INTO roles (group_name, name, color, perms) VALUES ($1, $2, '#ffffff', 0) RETURNING id").bind(&k.group).bind(format!("r{query}")).fetch_one(&db).await.unwrap();
            sqlx::query("DELETE FROM channel_roles WHERE server = $1 AND channel = 'staff'").bind(&k.group).execute(&db).await.unwrap();
            sqlx::query("INSERT INTO channel_roles (server, channel, role_id) VALUES ($1, 'staff', $2)").bind(&k.group).bind(role).execute(&db).await.unwrap();
            let change: Change = {
                let (path, cookie) = (format!("{base}/roles/{role}"), cookie.clone());
                std::sync::Arc::new(move || {
                    let (path, cookie) = (path.clone(), cookie.clone());
                    Box::pin(async move {
                        let gone = reqwest::Client::new().delete(path).header("cookie", cookie).send().await.unwrap();
                        assert_eq!(gone.status(), StatusCode::NO_CONTENT);
                    })
                })
            };
            k.every_fact().await;
            gap.before(query, change);
            let (status, said) = k.send("PUT", "owner", "/channels/staff/roles", json!({ "roles": [] })).await;
            let unreached = gap.unreached();
            let facts = k.every_fact().await;
            let news = told(&facts);
            let right = if unreached {
                news == [("role", Some(true))]
            } else {
                after_the_save += usize::from(news.first() == Some(&("unrole", Some(false))));
                matches!(news[..], [("unrole", Some(_)), ("seers", None)]) && facts[1].1 == json!({})
            };
            if status != StatusCode::OK || said["roles"] != json!([]) || said["hidden"] != json!(false) || !right {
                wrong.push(format!("the role deleted before query {query}, unreached {unreached}: {status} {said}, told {news:?}"));
            }
            if unreached {
                break;
            }
        }
        second.abort();
        k.done().await;
        assert!(wrong.is_empty(), "{}", wrong.join("\n"));
        assert_eq!(after_the_save, 1, "the role is deleted once between the save and its news");
    }

    #[tokio::test]
    #[ignore]
    async fn a_pin_goes_with_its_channel() {
        use crate::auth::tests::{test_db, Change, Gap};
        let gap = Gap::default();
        let k = keeps_on("pgc", gap.pool().await).await;
        let db = test_db().await;
        let mut wrong = Vec::new();
        let sight = 4;
        for (how, method) in [("renamed", "POST"), ("taken", "POST"), ("renamed", "DELETE"), ("taken", "DELETE")] {
            for query in 1.. {
                let (old, new) = (format!("o{query}"), format!("n{query}"));
                let uid: uuid::Uuid = sqlx::query_scalar("INSERT INTO channels (server, name) VALUES ($1, $2) RETURNING uid").bind(&k.group).bind(&old).fetch_one(&db).await.unwrap();
                sqlx::query("INSERT INTO chat_lines (channel, id, at, seq, speaker, text, verified) VALUES ($1, '1-0', now(), 0, 'someone', 'words', false)").bind(format!("{}/{old}", k.group)).execute(&db).await.unwrap();
                if method == "DELETE" {
                    sqlx::query("INSERT INTO channel_pins (server, channel, message_id, line) VALUES ($1, $2, '1-0', '{}')").bind(&k.group).bind(&old).execute(&db).await.unwrap();
                }
                let change: Change = {
                    let (db, group, old, new) = (db.clone(), k.group.clone(), old.clone(), new.clone());
                    std::sync::Arc::new(move || {
                        let (db, group, old, new) = (db.clone(), group.clone(), old.clone(), new.clone());
                        Box::pin(async move {
                            sqlx::query(&format!("UPDATE channels SET name = $3, {} WHERE server = $1 AND name = $2", crate::set_aside::RENAME_KEEPS_KEY)).bind(&group).bind(&old).bind(&new).execute(&db).await.unwrap();
                            if how == "taken" {
                                sqlx::query("INSERT INTO channels (server, name, lines_key) VALUES ($1, $2, $3)").bind(&group).bind(&old).bind(format!("{group}/{old}~")).execute(&db).await.unwrap();
                            }
                        })
                    })
                };
                gap.before(query, change);
                let status = k.send(method, "owner", &format!("/channels/{old}/pins/1-0"), json!({})).await.0;
                let unreached = gap.unreached();
                let pins: Vec<uuid::Uuid> = sqlx::query_scalar("SELECT c.uid FROM channel_pins p JOIN channels c ON c.server = p.server AND c.name = p.channel WHERE p.server = $1").bind(&k.group).fetch_all(&db).await.unwrap();
                let done = query > sight || unreached;
                let pinned = (method == "POST") == done;
                if status.is_server_error() || (done && !status.is_success()) || pins != if pinned { vec![uid] } else { vec![] } {
                    wrong.push(format!("{method}, {how}, before query {query}: {status}, {} pins, in its own channel {}", pins.len(), pins == [uid]));
                }
                sqlx::query("DELETE FROM channels WHERE server = $1 AND name IN ($2, $3)").bind(&k.group).bind(&old).bind(&new).execute(&db).await.unwrap();
                sqlx::query("DELETE FROM chat_lines WHERE channel = $1").bind(format!("{}/{old}", k.group)).execute(&db).await.unwrap();
                if unreached {
                    assert!(query > sight, "{query}");
                    break;
                }
            }
        }
        k.done().await;
        assert!(wrong.is_empty(), "{}", wrong.join("\n"));
    }

    async fn a_channel_loses_its_last_role(public: bool) {
        let mut k = keeps(if public { "rlo" } else { "rlp" }).await;
        let id = |k: &Keeps, who: &str| k.people.iter().find(|p| p.0 == who).unwrap().1;
        let (owner, staff, helpers) = (id(&k, "owner"), k.roles["staff"], k.roles["helpers"]);
        sqlx::query("UPDATE groups SET public = $2 WHERE name = $1").bind(&k.group).bind(public).execute(&k.db).await.unwrap();
        sqlx::query("INSERT INTO channels (server, name, kind) VALUES ($1, 'den', 'voice')").bind(&k.group).execute(&k.db).await.unwrap();
        sqlx::query("INSERT INTO channel_roles (server, channel, role_id) VALUES ($1, 'den', $2)").bind(&k.group).bind(staff).execute(&k.db).await.unwrap();
        let picture: uuid::Uuid = sqlx::query_scalar("INSERT INTO chat_images (id, mime, created_by) VALUES (gen_random_uuid(), 'image/webp', $1) RETURNING id").bind(owner).fetch_one(&k.db).await.unwrap();
        let room = format!("{}/staff", k.group);
        crate::media::mark_posted(&k.db, crate::media::Kind::Image, &[&picture.to_string()], &crate::media::Place::group(&room, &k.group)).await.unwrap();
        for (_, user, _) in &k.people {
            sqlx::query("INSERT INTO notifications (user_id, kind, actor_id, text, channel) VALUES ($1, 'mention', $2, 'psst', $3)").bind(user).bind(owner).bind(&room).execute(&k.db).await.unwrap();
        }
        let mut wrong = k.seen_by("kept to a role", public, picture, Some(&["holder"])).await;
        let marks = |room: &Value| room["channels"].as_array().unwrap().iter().filter(|c| c["hidden"] == json!(true)).map(|c| c["name"].as_str().unwrap().to_owned()).collect::<Vec<_>>();
        let of_room = |k: &Keeps, who: &'static str| k.ask("GET", who, "").send();
        assert_eq!(marks(&of_room(&k, "owner").await.unwrap().json().await.unwrap()), Vec::<String>::new());

        assert_eq!(k.send("DELETE", "owner", &format!("/roles/{staff}"), json!({})).await.0, StatusCode::NO_CONTENT);
        assert_eq!(k.hidden().await, ["den", "staff"], "both keeps its other role");
        assert_eq!(told(&k.facts().await), [("unrole", Some(true))]);
        assert_eq!(k.all_kept().await, [("both".to_owned(), helpers)]);
        wrong.extend(k.seen_by("its last role is deleted", public, picture, Some(&[])).await);
        assert_eq!(marks(&of_room(&k, "owner").await.unwrap().json().await.unwrap()), ["staff", "den"]);

        for who in ["holder", "shaper", "member", "stranger", "nobody"] {
            for path in ["/channels/staff/roles", "/channels/den/roles"] {
                assert!(k.send("PUT", who, path, json!({ "roles": [] })).await.0.is_client_error(), "{who} opens nothing");
            }
        }
        let (status, _) = k.send("POST", "shaper", "/roles", json!({ "name": "sly", "color": "#ffffff", "channels": ["staff"] })).await;
        assert_eq!(status, StatusCode::NOT_FOUND, "a role maker who does not see it cannot take it");
        assert_eq!(k.hidden().await, ["den", "staff"]);

        for channel in ["staff", "den"] {
            let since = k.since.clone();
            assert_eq!(k.send("PUT", "keeper", &format!("/channels/{channel}/roles"), json!({ "roles": [] })).await.0, StatusCode::OK);
            assert_eq!(k.told_since(&since).await, [("seers".to_owned(), None)], "the rooms open ask again, and nothing names the channel");
            k.since = redis::AsyncCommands::xrevrange_count::<_, _, _, _, redis::streams::StreamRangeReply>(&mut k.redis.clone(), crate::presence::EVENTS_KEY, "+", "-", 1).await.unwrap().ids[0].id.clone();
        }
        assert_eq!(k.hidden().await, Vec::<String>::new());
        wrong.extend(k.seen_by("opened to everyone", public, picture, None).await);

        for channel in ["staff", "den"] {
            assert_eq!(k.send("PUT", "owner", &format!("/channels/{channel}/roles"), json!({ "roles": [helpers] })).await.0, StatusCode::OK);
        }
        assert_eq!(k.send("DELETE", "owner", &format!("/roles/{helpers}"), json!({})).await.0, StatusCode::NO_CONTENT);
        assert_eq!(k.hidden().await, ["both", "den", "staff"]);
        let (status, made) = k.send("POST", "owner", "/roles", json!({ "name": "fresh", "color": "#ffffff", "channels": ["staff"] })).await;
        assert_eq!(status, StatusCode::CREATED);
        let fresh: uuid::Uuid = serde_json::from_value(made["id"].clone()).unwrap();
        assert_eq!(k.send("PUT", "owner", "/channels/den/roles", json!({ "roles": [fresh] })).await.0, StatusCode::OK);
        assert_eq!(k.hidden().await, ["both"], "a new role ends it, made with the channel or picked for it");
        k.hold("member", fresh).await;
        wrong.extend(k.seen_by("kept to a new role", public, picture, Some(&["member"])).await);

        assert_eq!(k.send("DELETE", "owner", &format!("/roles/{fresh}"), json!({})).await.0, StatusCode::NO_CONTENT);
        let since = redis::AsyncCommands::xrevrange_count::<_, _, _, _, redis::streams::StreamRangeReply>(&mut k.redis.clone(), crate::presence::EVENTS_KEY, "+", "-", 1).await.unwrap().ids[0].id.clone();
        assert_eq!(k.send("DELETE", "owner", "/channels/staff", json!({})).await.0, StatusCode::NO_CONTENT);
        let gone: Vec<_> = k.told_since(&since).await.into_iter().filter(|(what, _)| what == "unchannel").collect();
        let mut only = gone[0].1.clone().expect("not told to everyone");
        only.sort();
        let mut want = SEES_ALL.map(|who| id(&k, who)).to_vec();
        want.sort();
        assert_eq!((gone.len(), only), (1, want));
        let had: bool = sqlx::query_scalar("SELECT had_roles FROM deleted_channels WHERE server = $1").bind(&k.group).fetch_one(&k.db).await.unwrap();
        assert!(had, "deleted while hidden, it stays closed");
        for who in ["holder", "member", "stranger", "nobody"] {
            let viewer = k.people.iter().find(|p| p.0 == who).map(|p| p.1);
            let got = crate::media::access(&k.db, crate::media::Kind::Image, picture, viewer, false).await.unwrap().unwrap();
            if got == crate::media::Access::Private {
                wrong.push(format!("the channel is deleted, public {public}: a picture is open to {who}"));
            }
        }
        sqlx::query("DELETE FROM chat_images WHERE id = $1").bind(picture).execute(&k.db).await.unwrap();
        k.done().await;
        assert!(wrong.is_empty(), "{}", wrong.join("\n"));
    }

    #[tokio::test]
    #[ignore]
    async fn a_public_groups_channel_stays_hidden_when_its_last_role_goes() {
        a_channel_loses_its_last_role(true).await;
    }

    #[tokio::test]
    #[ignore]
    async fn a_private_groups_channel_stays_hidden_when_its_last_role_goes() {
        a_channel_loses_its_last_role(false).await;
    }

    #[tokio::test]
    #[ignore]
    async fn a_channel_renamed_as_its_last_role_goes_stays_hidden() {
        let k = keeps("rlr").await;
        let mut hold = k.db.begin().await.unwrap();
        let holder: i32 = sqlx::query_scalar("SELECT pg_backend_pid()").fetch_one(&mut *hold).await.unwrap();
        sqlx::query("UPDATE channels SET name = 'moved' WHERE server = $1 AND name = 'staff'").bind(&k.group).execute(&mut *hold).await.unwrap();
        let path = format!("/roles/{}", k.roles["staff"]);
        let release = async {
            k.waiting(holder, 1).await;
            hold.commit().await.unwrap();
        };
        let (deleted, ()) = tokio::join!(k.send("DELETE", "owner", &path, json!({})), release);
        assert_eq!((deleted.0, k.hidden().await), (StatusCode::NO_CONTENT, vec!["moved".to_owned()]));
        k.done().await;
    }

    #[tokio::test]
    #[ignore]
    async fn a_role_going_and_a_channel_kept_at_once_take_turns() {
        let k = keeps("rdt").await;
        let [staff, helpers] = [k.roles["staff"], k.roles["helpers"]];
        let only_helpers = json!({ "roles": [helpers] });
        let gone = format!("/roles/{helpers}");
        for (first, want) in [("keep", (StatusCode::OK, StatusCode::FORBIDDEN)), ("delete", (StatusCode::NOT_FOUND, StatusCode::NO_CONTENT))] {
            sqlx::query("INSERT INTO channel_roles (server, channel, role_id) VALUES ($1, 'both', $2), ($1, 'both', $3) ON CONFLICT DO NOTHING").bind(&k.group).bind(staff).bind(helpers).execute(&k.db).await.unwrap();
            let mut hold = k.db.begin().await.unwrap();
            hold_keeps(&mut hold, &k.group).await.unwrap();
            let holder: i32 = sqlx::query_scalar("SELECT pg_backend_pid()").fetch_one(&mut *hold).await.unwrap();
            let keep = async {
                if first == "delete" {
                    k.waiting(holder, 1).await;
                }
                k.send("PUT", "owner", "/channels/both/roles", only_helpers.clone()).await.0
            };
            let delete = async {
                if first == "keep" {
                    k.waiting(holder, 1).await;
                }
                k.send("DELETE", "shaper", &gone, json!({})).await.0
            };
            let release = async {
                k.waiting(holder, 2).await;
                hold.commit().await.unwrap();
            };
            let (kept, deleted, ()) = tokio::join!(keep, delete, release);
            assert_eq!((kept, deleted), want, "{first} first");
            let left: Vec<uuid::Uuid> = k.all_kept().await.into_iter().filter(|(channel, _)| channel == "both").map(|(_, role)| role).collect();
            assert_eq!(left, [if first == "keep" { helpers } else { staff }], "{first} first");
        }
        k.done().await;
    }

    #[tokio::test]
    #[ignore]
    async fn a_channels_roles_its_rename_and_its_delete_take_turns() {
        let k = keeps("rct").await;
        let [staff, helpers] = [k.roles["staff"], k.roles["helpers"]];
        let mut wrong = Vec::new();
        for (first, second, want, left) in [
            ("keep", "rename", (StatusCode::OK, StatusCode::OK), Some(("moved", helpers))),
            ("keep", "delete", (StatusCode::OK, StatusCode::NO_CONTENT), None),
            ("rename", "keep", (StatusCode::OK, StatusCode::NOT_FOUND), Some(("moved", staff))),
            ("rename", "delete", (StatusCode::OK, StatusCode::NOT_FOUND), Some(("moved", staff))),
            ("delete", "keep", (StatusCode::NO_CONTENT, StatusCode::NOT_FOUND), None),
            ("delete", "rename", (StatusCode::NO_CONTENT, StatusCode::NOT_FOUND), None),
        ] {
            sqlx::query("DELETE FROM channels WHERE server = $1 AND name IN ('staff', 'moved')").bind(&k.group).execute(&k.db).await.unwrap();
            sqlx::query("INSERT INTO channels (server, name) VALUES ($1, 'staff')").bind(&k.group).execute(&k.db).await.unwrap();
            sqlx::query("INSERT INTO channel_roles (server, channel, role_id) VALUES ($1, 'staff', $2)").bind(&k.group).bind(staff).execute(&k.db).await.unwrap();
            let mut hold = k.db.begin().await.unwrap();
            let holder: i32 =
                sqlx::query_scalar("SELECT pg_backend_pid() FROM channel_roles WHERE server = $1 AND channel = 'staff' FOR UPDATE").bind(&k.group).fetch_one(&mut *hold).await.unwrap();
            let ask = |what: &'static str| {
                let k = &k;
                async move {
                    match what {
                        "keep" => k.send("PUT", "owner", "/channels/staff/roles", json!({ "roles": [helpers] })).await.0,
                        "rename" => k.send("PUT", "owner", "/channels/staff", json!({ "name": "moved" })).await.0,
                        _ => k.send("DELETE", "owner", "/channels/staff", json!({})).await.0,
                    }
                }
            };
            let late = async {
                k.waiting(holder, 1).await;
                ask(second).await
            };
            let release = async {
                k.waiting(holder, 2).await;
                hold.commit().await.unwrap();
            };
            let (one, two, ()) = tokio::join!(ask(first), late, release);
            let there: Vec<String> = sqlx::query_scalar("SELECT name FROM channels WHERE server = $1 AND name IN ('staff', 'moved')").bind(&k.group).fetch_all(&k.db).await.unwrap();
            let kept: Vec<(String, uuid::Uuid)> = k.all_kept().await.into_iter().filter(|(channel, _)| channel != "both").collect();
            let left: Vec<(String, uuid::Uuid)> = left.into_iter().map(|(channel, role)| (channel.to_owned(), role)).collect();
            if (one, two) != want || kept != left || there.len() != left.len() {
                wrong.push(format!("{first} then {second}: {one} and {two}, channels {there:?}, kept {kept:?}"));
            }
        }
        k.done().await;
        assert!(wrong.is_empty(), "{}", wrong.join("\n"));
    }

    #[tokio::test]
    #[ignore]
    async fn a_save_that_names_the_channel_by_its_uid_follows_a_rename() {
        let k = keeps("ucr").await;
        let helpers = k.roles["helpers"];
        let uid: uuid::Uuid = sqlx::query_scalar("SELECT uid FROM channels WHERE server = $1 AND name = 'staff'").bind(&k.group).fetch_one(&k.db).await.unwrap();
        let now = async || -> (String, i32, Vec<uuid::Uuid>) {
            let (name, cooldown): (String, i32) = sqlx::query_as("SELECT name, cooldown FROM channels WHERE uid = $1").bind(uid).fetch_one(&k.db).await.unwrap();
            let kept = k.all_kept().await.into_iter().filter(|(channel, _)| *channel == name).map(|(_, role)| role).collect();
            (name, cooldown, kept)
        };
        let saves = [("/roles", json!({ "roles": [helpers], "uid": uid })), ("/cooldown", json!({ "seconds": 30, "uid": uid })), ("", json!({ "name": "last", "uid": uid }))];

        let mut hold = k.db.begin().await.unwrap();
        let holder: i32 = sqlx::query_scalar("SELECT pg_backend_pid()").fetch_one(&mut *hold).await.unwrap();
        sqlx::query("UPDATE channels SET name = 'moved' WHERE uid = $1").bind(uid).execute(&mut *hold).await.unwrap();
        let send = |i: usize| {
            let (path, body) = saves[i].clone();
            let k = &k;
            async move { k.send("PUT", "owner", &format!("/channels/staff{path}"), body).await.0 }
        };
        let release = async {
            k.waiting(holder, 3).await;
            hold.commit().await.unwrap();
        };
        let (roles, cooldown, name, ()) = tokio::join!(send(0), send(1), send(2), release);
        assert_eq!((roles, cooldown, name), (StatusCode::OK, StatusCode::OK, StatusCode::OK));
        assert_eq!(now().await, ("last".to_owned(), 30, vec![helpers]), "a rename that was still running when they came");

        let mut hold = k.db.begin().await.unwrap();
        let holder: i32 = sqlx::query_scalar("SELECT pg_backend_pid()").fetch_one(&mut *hold).await.unwrap();
        sqlx::query("UPDATE channels SET name = 'other' WHERE uid = $1").bind(uid).execute(&mut *hold).await.unwrap();
        let back = k.send("PUT", "owner", "/channels/last", json!({ "name": "last", "uid": uid }));
        let release = async {
            k.waiting(holder, 1).await;
            hold.commit().await.unwrap();
        };
        let ((back, _), ()) = tokio::join!(back, release);
        assert_eq!((back, now().await.0), (StatusCode::OK, "last".to_owned()), "back to the name it had before that rename");

        let late = k.send("PUT", "owner", "/channels/staff", json!({ "name": "late" })).await.0;
        let nobodys = k.send("PUT", "owner", "/channels/staff/cooldown", json!({ "seconds": 60, "uid": uuid::Uuid::nil() })).await.0;
        let gone = k.send("PUT", "owner", "/channels/last", json!({ "name": "wrong", "uid": uuid::Uuid::nil() })).await.0;
        assert_eq!(gone, StatusCode::NOT_FOUND, "a channel that took the name of one that is gone");
        assert_eq!((late, nobodys, now().await), (StatusCode::NOT_FOUND, StatusCode::NOT_FOUND, ("last".to_owned(), 30, vec![helpers])), "without the uid only the name counts");
        k.done().await;
    }

    #[tokio::test]
    #[ignore]
    async fn the_later_of_two_saves_at_once_decides_the_channel() {
        let k = keeps("rcb").await;
        let mut wrong = Vec::new();
        let (away, back) = (json!({ "name": "away" }), json!({ "name": "here" }));
        for (what, held, first, second, want) in [
            ("a rename, then the old name", "the name", away.clone(), back.clone(), ["here", "old"]),
            ("a rename, then the old name", "the channel", away.clone(), back.clone(), ["here", "old"]),
            ("a rename, then the old name and a new about", "the name", away.clone(), json!({ "name": "here", "about": "new" }), ["here", "new"]),
            ("the old name, then a rename", "the channel", back.clone(), away.clone(), ["away", "old"]),
            ("a rename, then another", "the name", away.clone(), json!({ "name": "last" }), ["last", "old"]),
            ("a rename, then another", "the channel", away.clone(), json!({ "name": "last" }), ["last", "old"]),
            ("a new about, then the old one", "the channel", json!({ "about": "new" }), json!({ "about": "old" }), ["here", "old"]),
            ("a rename, then the old about", "the name", away.clone(), json!({ "about": "old" }), ["away", "old"]),
        ] {
            sqlx::query("DELETE FROM channels WHERE server = $1 AND NOT home").bind(&k.group).execute(&k.db).await.unwrap();
            let [low, uid] = [0, 0xff].map(|first| {
                let mut id = *uuid::Uuid::from_u128(rand::random()).as_bytes();
                id[0] = first;
                uuid::Uuid::from_bytes(id)
            });
            sqlx::query("INSERT INTO channels (server, name, about, uid) VALUES ($1, 'away', '', $2), ($1, 'here', 'old', $3)").bind(&k.group).bind(low).bind(uid).execute(&k.db).await.unwrap();
            let mut hold = k.db.begin().await.unwrap();
            let gives_way = if held == "the name" { "UPDATE channels SET name = 'elsewhere' WHERE uid = $1" } else { "UPDATE channels SET position = 7 WHERE uid = $1" };
            if held == "the channel" {
                sqlx::query("DELETE FROM channels WHERE uid = $1").bind(low).execute(&k.db).await.unwrap();
            }
            sqlx::query(gives_way).bind(if held == "the name" { low } else { uid }).execute(&mut *hold).await.unwrap();
            let [first, second] = [first, second].map(|mut save| {
                save["uid"] = json!(uid);
                save
            });
            let [one, two] = k.one_then_the_other(hold, "/channels/here", first, second).await;
            let now: (String, String) = sqlx::query_as("SELECT name, about FROM channels WHERE uid = $1").bind(uid).fetch_one(&k.db).await.unwrap();
            let said = (two.1["name"].as_str().unwrap_or_default(), two.1["about"].as_str().unwrap_or_default());
            if (one.0, two.0) != (StatusCode::OK, StatusCode::OK) || [now.0.as_str(), now.1.as_str()] != want || said != (want[0], want[1]) {
                wrong.push(format!("{what}, {held} held: {} and {}, stored {now:?}, answered {said:?}, not {want:?}", one.0, two.0));
            }
        }
        k.done().await;
        assert!(wrong.is_empty(), "{}", wrong.join("\n"));
    }

    #[tokio::test]
    #[ignore]
    async fn a_save_waiting_for_its_turn_holds_up_no_line_and_is_not_joined_by_who_may_not() {
        let k = keeps("rcw").await;
        for (i, save) in [json!({ "about": "new" }), json!({ "name": "away", "about": "new" })].into_iter().enumerate() {
            let here = format!("here{i}");
            let uid: uuid::Uuid = sqlx::query_scalar("INSERT INTO channels (server, name) VALUES ($1, $2) RETURNING uid").bind(&k.group).bind(&here).fetch_one(&k.db).await.unwrap();
            let mut hold = k.db.begin().await.unwrap();
            let holder: i32 = sqlx::query_scalar("SELECT pg_backend_pid() FROM channels WHERE uid = $1 FOR NO KEY UPDATE").bind(uid).fetch_one(&mut *hold).await.unwrap();
            let path = format!("/channels/{here}");
            let with_uid = |mut save: Value| {
                save["uid"] = json!(uid);
                save
            };
            let meanwhile = async {
                k.waiting(holder, 1).await;
                chat_goes_on(&k).await;
                let mut refused = Vec::new();
                for who in ["member", "stranger", "nobody"] {
                    refused.push(k.send("PUT", who, &path, with_uid(json!({ "name": "mine" }))).await.0.as_u16());
                }
                let behind = k.behind(holder).await;
                hold.commit().await.unwrap();
                (refused, behind)
            };
            let ((saved, _), (refused, behind)) = tokio::join!(k.send("PUT", "owner", &path, with_uid(save)), meanwhile);
            assert_eq!((saved, refused, behind), (StatusCode::OK, vec![403, 403, 401], 1));
        }
        k.done().await;
    }

    #[tokio::test]
    #[ignore]
    async fn eight_saves_of_a_channel_that_is_held_up_leave_the_database_to_others() {
        let others = crate::auth::tests::test_db().await;
        let at = crate::db_pool::with_limit(std::env::var("TEST_DATABASE_URL").unwrap().parse().unwrap());
        let longest = std::time::Duration::from_secs(5);
        let k = keeps_on("rch", crate::db_pool::options().max_connections(8).acquire_timeout(longest).connect_with(at).await.unwrap()).await;
        let uid: uuid::Uuid = sqlx::query_scalar("SELECT uid FROM channels WHERE server = $1 AND name = 'staff'").bind(&k.group).fetch_one(&k.db).await.unwrap();
        let profile = k.base.replace(&format!("/groups/{}", k.group), &format!("/users/{}-owner", k.group));
        for what in ["about", "name"] {
            let mut hold = others.begin().await.unwrap();
            let holder: i32 = sqlx::query_scalar("SELECT pg_backend_pid() FROM channels WHERE uid = $1 FOR UPDATE").bind(uid).fetch_one(&mut *hold).await.unwrap();
            let began = std::time::Instant::now();
            let save = async |i: usize| {
                let said = k.send("PUT", "owner", "/channels/staff", json!({ what: format!("new{i}"), "uid": uid })).await;
                (said.0.as_u16(), said.1, began.elapsed())
            };
            let read = async || {
                waiting(&others, holder, 8).await;
                let asked = std::time::Instant::now();
                (reqwest::get(&profile).await.unwrap().status().as_u16(), asked.elapsed())
            };
            let (saves, reads) = tokio::join!(futures_util::future::join_all((0..8).map(save)), futures_util::future::join_all((0..4).map(|_| read())));
            assert!(reads.iter().all(|read| read.0 == 200), "{what}: profiles read meanwhile {reads:?}, saves {saves:?}");
            assert!(saves.iter().all(|save| (save.0, &save.1) == (500, &json!({ "error": "database error" })) && save.2 < std::time::Duration::from_secs(7)), "{what}: {saves:?}");
            hold.rollback().await.unwrap();
            assert_eq!(k.send("PUT", "owner", "/channels/staff", json!({ what: "staff", "uid": uid })).await.0, StatusCode::OK);
        }
        k.done().await;
    }

    #[tokio::test]
    #[ignore]
    async fn a_voice_channels_roles_and_name_saved_at_once_put_out_only_who_may_not_stay() {
        crate::voice::tests::voice_ear();
        let k = keeps("rcv").await;
        let [staff, helpers] = [k.roles["staff"], k.roles["helpers"]];
        let [stays, goes] = ["holder", "helper"].map(|who| k.people.iter().find(|p| p.0 == who).unwrap().1);
        let mut crowd = vec![stays];
        for n in 0..14 {
            let user = crate::auth::tests::row(&k.db, &format!("{}-crowd{n}", k.group), None).await;
            sqlx::query("INSERT INTO memberships (name, group_name, user_id, owner) SELECT name, $1, id, false FROM users WHERE id = $2").bind(&k.group).bind(user).execute(&k.db).await.unwrap();
            sqlx::query("INSERT INTO role_members (role_id, user_id) VALUES ($1, $2)").bind(staff).bind(user).execute(&k.db).await.unwrap();
            crowd.push(user);
        }
        let mut wrong = Vec::new();
        let rounds = std::env::var("VOICE_ROUNDS").ok().and_then(|n| n.parse().ok()).unwrap_or(24);
        for round in 0..rounds {
            sqlx::query("DELETE FROM channels WHERE server = $1 AND NOT home").bind(&k.group).execute(&k.db).await.unwrap();
            let uid: uuid::Uuid = sqlx::query_scalar("INSERT INTO channels (server, name, kind) VALUES ($1, 'den', 'voice') RETURNING uid").bind(&k.group).fetch_one(&k.db).await.unwrap();
            sqlx::query("INSERT INTO channel_roles (server, channel, role_id) VALUES ($1, 'den', $2), ($1, 'den', $3)").bind(&k.group).bind(staff).bind(helpers).execute(&k.db).await.unwrap();
            for user in crowd.iter().chain([&goes]) {
                crate::voice::tests::seat(&k.redis, &k.group, "den", Some(uid), *user).await;
            }
            let after = async |ms: u64, path: &str, body: Value| {
                tokio::time::sleep(std::time::Duration::from_millis(ms)).await;
                k.send("PUT", "owner", path, body).await.0
            };
            let lag = round / 2 % 12;
            let (roles_after, name_after) = if round % 2 == 0 { (0, lag) } else { (lag, 0) };
            let (roles, name) = tokio::join!(
                after(roles_after, "/channels/den/roles", json!({ "roles": [staff], "uid": uid })),
                after(name_after, "/channels/den", json!({ "name": "nook", "uid": uid }))
            );
            let mut left = crate::voice::tests::seats(&k.redis, &k.group).await;
            for _ in 0..60 {
                if !left.contains_key(&goes) {
                    break;
                }
                tokio::time::sleep(std::time::Duration::from_millis(50)).await;
                left = crate::voice::tests::seats(&k.redis, &k.group).await;
            }
            let want: std::collections::HashMap<uuid::Uuid, String> = crowd.iter().map(|user| (*user, "nook".to_owned())).collect();
            if (roles, name) != (StatusCode::OK, StatusCode::OK) || left != want {
                let moved = left.values().filter(|channel| *channel == "nook").count();
                wrong.push(format!("round {round}: roles {roles} after {roles_after} ms, name {name} after {name_after} ms, {} of {} sit, {moved} under the new name, who lost it sits {}", left.len(), crowd.len(), left.contains_key(&goes)));
            }
        }
        for user in crowd.iter().chain([&goes]) {
            crate::voice::tests::unseat(&k.redis, &k.group, *user).await;
        }
        let (db, seated) = (k.db.clone(), crowd);
        k.done().await;
        sqlx::query("DELETE FROM users WHERE id = ANY($1)").bind(&seated).execute(&db).await.unwrap();
        assert!(wrong.is_empty(), "{} of {rounds} rounds\n{}", wrong.len(), wrong.join("\n"));
    }

    #[tokio::test]
    #[ignore]
    async fn a_uid_says_nothing_about_a_channel_to_those_who_do_not_see_it() {
        let (k, other) = (keeps("rcn").await, keeps("rco").await);
        let uid_of = async |k: &Keeps, name: &str| -> uuid::Uuid { sqlx::query_scalar("SELECT uid FROM channels WHERE server = $1 AND name = $2").bind(&k.group).bind(name).fetch_one(&k.db).await.unwrap() };
        sqlx::query("INSERT INTO channel_roles (server, channel, role_id) VALUES ($1, 'staff', $2) ON CONFLICT DO NOTHING").bind(&k.group).bind(k.roles["staff"]).execute(&k.db).await.unwrap();
        sqlx::query("UPDATE groups SET public = false WHERE name = $1").bind(&k.group).execute(&k.db).await.unwrap();
        let (kept, home, open, foreign) = (uid_of(&k, "staff").await, uid_of(&k, "general").await, uid_of(&k, "both").await, uid_of(&other, "both").await);
        let rows = async |k: &Keeps| -> Vec<(String, String, i32, bool)> { sqlx::query_as("SELECT name, about, cooldown, hidden FROM channels WHERE server = $1 ORDER BY name").bind(&k.group).fetch_all(&k.db).await.unwrap() };
        let before = (rows(&k).await, k.all_kept().await, rows(&other).await, other.all_kept().await);
        let mut wrong = Vec::new();
        for (who, unseen) in [("member", vec![kept, foreign]), ("shaper", vec![kept, foreign]), ("stranger", vec![kept, home, open, foreign]), ("nobody", vec![kept, home, open, foreign]), ("owner", vec![foreign])] {
            for at in ["nowhere", "both", "general"] {
                for (path, body) in [("", json!({ "name": "taken" })), ("", json!({ "about": "read" })), ("/cooldown", json!({ "seconds": 45 })), ("/roles", json!({ "roles": [k.roles["helpers"]] }))] {
                    let answer = async |uid: uuid::Uuid| {
                        let mut body = body.clone();
                        body["uid"] = json!(uid);
                        k.send("PUT", who, &format!("/channels/{at}{path}"), body).await
                    };
                    let unknown = answer(uuid::Uuid::from_u128(7)).await;
                    for uid in &unseen {
                        let got = answer(*uid).await;
                        if got != unknown || got.0.is_success() {
                            wrong.push(format!("{who} {at}{path} {body}: {got:?}, a uid of nothing {unknown:?}"));
                        }
                    }
                }
            }
        }
        let after = (rows(&k).await, k.all_kept().await, rows(&other).await, other.all_kept().await);
        k.done().await;
        other.done().await;
        assert!(wrong.is_empty(), "{}", wrong.join("\n"));
        assert_eq!(after, before);
    }

    #[tokio::test]
    #[ignore]
    async fn a_channel_that_takes_the_name_first_keeps_its_own_roles() {
        let k = keeps("nct").await;
        let kept = k.all_kept().await.into_iter().filter(|(channel, _)| channel == "both").map(|(_, role)| role).collect::<Vec<_>>();
        let mut hold = k.db.begin().await.unwrap();
        hold_keeps(&mut hold, &k.group).await.unwrap();
        let holder: i32 = sqlx::query_scalar("SELECT pg_backend_pid()").fetch_one(&mut *hold).await.unwrap();
        let swap = async {
            k.waiting(holder, 1).await;
            for (from, to) in [("staff", "old"), ("both", "staff")] {
                sqlx::query("UPDATE channels SET name = $3 WHERE server = $1 AND name = $2").bind(&k.group).bind(from).bind(to).execute(&k.db).await.unwrap();
            }
            hold.commit().await.unwrap();
        };
        let ((status, _), ()) = tokio::join!(k.send("PUT", "owner", "/channels/staff/roles", json!({ "roles": [] })), swap);
        let now = k.all_kept().await.into_iter().filter(|(channel, _)| channel == "staff").map(|(_, role)| role).collect::<Vec<_>>();
        k.done().await;
        assert_eq!((status, now), (StatusCode::NOT_FOUND, kept));
    }

    #[tokio::test]
    #[ignore]
    async fn a_new_role_keeps_only_the_channel_it_was_made_for() {
        let k = keeps("rnc").await;
        let known: Vec<uuid::Uuid> = k.roles.values().copied().collect();
        let mut wrong = Vec::new();
        for (what, group_held, changes) in [
            ("renamed", false, vec!["UPDATE channels SET name = 'moved' WHERE server = $1 AND name = 'staff'"]),
            ("deleted", false, vec!["DELETE FROM channels WHERE server = $1 AND name = 'staff'"]),
            ("renamed before the group is free", true, vec!["UPDATE channels SET name = 'moved' WHERE server = $1 AND name = 'staff'"]),
            ("deleted before the group is free", true, vec!["DELETE FROM channels WHERE server = $1 AND name = 'staff'"]),
            ("replaced by a new one", true, vec!["DELETE FROM channels WHERE server = $1 AND name = 'staff'", "INSERT INTO channels (server, name) VALUES ($1, 'staff')"]),
            (
                "replaced by another one",
                true,
                vec!["UPDATE channels SET name = 'moved' WHERE server = $1 AND name = 'staff'", "UPDATE channels SET name = 'staff' WHERE server = $1 AND name = 'both'"],
            ),
        ] {
            sqlx::query("DELETE FROM channels WHERE server = $1 AND NOT home").bind(&k.group).execute(&k.db).await.unwrap();
            sqlx::query("DELETE FROM roles WHERE group_name = $1 AND name = 'made'").bind(&k.group).execute(&k.db).await.unwrap();
            sqlx::query("INSERT INTO channels (server, name) VALUES ($1, 'staff'), ($1, 'both')").bind(&k.group).execute(&k.db).await.unwrap();
            sqlx::query("INSERT INTO channel_roles (server, channel, role_id) VALUES ($1, 'staff', $2), ($1, 'both', $2)").bind(&k.group).bind(k.roles["staff"]).execute(&k.db).await.unwrap();
            let mut hold = k.db.begin().await.unwrap();
            let holder: i32 = sqlx::query_scalar("SELECT pg_backend_pid()").fetch_one(&mut *hold).await.unwrap();
            if group_held {
                hold_keeps(&mut hold, &k.group).await.unwrap();
            }
            for change in changes {
                sqlx::query(change).bind(&k.group).execute(&mut *hold).await.unwrap();
            }
            let release = async {
                k.waiting(holder, 1).await;
                hold.commit().await.unwrap();
            };
            let ((status, said), ()) = tokio::join!(k.send("POST", "owner", "/roles", json!({ "name": "made", "color": "#ffffff", "channels": ["staff"] })), release);
            let made: i64 = sqlx::query_scalar("SELECT count(*) FROM roles WHERE group_name = $1 AND name = 'made'").bind(&k.group).fetch_one(&k.db).await.unwrap();
            let strays: Vec<String> = k.all_kept().await.into_iter().filter(|(_, role)| !known.contains(role)).map(|(channel, _)| channel).collect();
            if (status, said["error"].as_str(), made) != (StatusCode::NOT_FOUND, Some("no such channel: staff"), 0) || !strays.is_empty() {
                wrong.push(format!("{what}: {status} {}, {made} made, kept on {strays:?}", said["error"]));
            }
        }
        k.done().await;
        assert!(wrong.is_empty(), "{}", wrong.join("\n"));
    }

    #[tokio::test]
    #[ignore]
    async fn an_about_saved_while_the_channel_is_renamed_is_kept() {
        let k = keeps("rca").await;
        let mut wrong = Vec::new();
        for (i, (kind, saved, sent, want)) in
            [("text", "new", None, "new"), ("text", "", None, ""), ("text", "new", Some("mine"), "mine"), ("text", "new", Some(""), ""), ("voice", "new", None, "new")].into_iter().enumerate()
        {
            let (from, to) = (format!("from{i}"), format!("to{i}"));
            sqlx::query("INSERT INTO channels (server, name, kind, about) VALUES ($1, $2, $3, 'old')").bind(&k.group).bind(&from).bind(kind).execute(&k.db).await.unwrap();
            let path = format!("/channels/{from}");
            let mut rename = json!({ "name": to });
            if let Some(about) = sent {
                rename["about"] = json!(about);
            }
            let mut hold = k.db.begin().await.unwrap();
            let holder: i32 = sqlx::query_scalar("SELECT pg_backend_pid() FROM channels WHERE server = $1 AND name = $2 FOR UPDATE").bind(&k.group).bind(&from).fetch_one(&mut *hold).await.unwrap();
            let late = async {
                k.waiting(holder, 1).await;
                k.send("PUT", "keeper", &path, rename).await
            };
            let release = async {
                k.waiting(holder, 2).await;
                hold.commit().await.unwrap();
            };
            let ((one, _), (two, told), ()) = tokio::join!(k.send("PUT", "owner", &path, json!({ "about": saved })), late, release);
            let now: Option<String> = sqlx::query_scalar("SELECT about FROM channels WHERE server = $1 AND name = $2").bind(&k.group).bind(&to).fetch_optional(&k.db).await.unwrap();
            if (one, two, now.as_deref(), told["about"].as_str()) != (StatusCode::OK, StatusCode::OK, Some(want), Some(want)) {
                wrong.push(format!("{kind}, about {saved:?} saved, then renamed with {sent:?}: {one} and {two}, the about is {now:?}, the rename answered {}", told["about"]));
            }
        }
        k.done().await;
        assert!(wrong.is_empty(), "{}", wrong.join("\n"));
    }

    async fn chat_goes_on(k: &Keeps) {
        let mut line = k.db.begin().await.unwrap();
        sqlx::query("SELECT 1 FROM groups WHERE name = $1 FOR KEY SHARE NOWAIT").bind(&k.group).execute(&mut *line).await.expect("a join or a warn does not wait for the group");
        sqlx::query("SELECT 1 FROM channels WHERE server = $1 FOR KEY SHARE NOWAIT").bind(&k.group).execute(&mut *line).await.expect("a line does not wait for its channel");
        line.rollback().await.unwrap();
    }

    #[tokio::test]
    #[ignore]
    async fn two_who_move_the_channels_at_once_take_turns() {
        crate::auth::tests::test_db().await;
        let at = std::env::var("TEST_DATABASE_URL").unwrap().parse::<sqlx::postgres::PgConnectOptions>().unwrap();
        let k = keeps_in("rmo", at.options([("enable_hashjoin", "off"), ("enable_mergejoin", "off"), ("enable_seqscan", "off")])).await;
        let down = ["general", "staff", "both"];
        let up = ["both", "staff", "general"];
        let mut hold = k.db.begin().await.unwrap();
        let holder: i32 =
            sqlx::query_scalar("SELECT pg_backend_pid() FROM channels WHERE server = $1 AND name = 'staff' FOR NO KEY UPDATE").bind(&k.group).fetch_one(&mut *hold).await.unwrap();
        let late = async {
            k.waiting(holder, 1).await;
            k.send("PUT", "keeper", "/channels", json!({ "order": up })).await
        };
        let release = async {
            k.waiting(holder, 2).await;
            chat_goes_on(&k).await;
            hold.commit().await.unwrap();
        };
        let ((one, _), (two, told), ()) = tokio::join!(k.send("PUT", "owner", "/channels", json!({ "order": down })), late, release);
        let now: Vec<String> = sqlx::query_scalar("SELECT name FROM channels WHERE server = $1 ORDER BY position").bind(&k.group).fetch_all(&k.db).await.unwrap();
        k.done().await;
        assert_eq!((one, two, listed(&told["order"])), (StatusCode::OK, StatusCode::OK, up.to_vec()));
        assert_eq!(now, up);
    }

    #[tokio::test]
    #[ignore]
    async fn two_who_delete_the_last_voice_channels_at_once_leave_one() {
        let k = keeps("rlv").await;
        let (gone, refused) = ((StatusCode::NO_CONTENT, None), (StatusCode::FORBIDDEN, Some("the last voice channel stays".to_owned())));
        let mut wrong = Vec::new();
        for (kind, more, second, left) in [("voice", vec![], refused, vec!["two"]), ("voice", vec!["three"], gone.clone(), vec!["three"]), ("text", vec![], gone.clone(), vec![])] {
            sqlx::query("DELETE FROM channels WHERE server = $1 AND NOT home").bind(&k.group).execute(&k.db).await.unwrap();
            let names = [vec!["one", "two"], more].concat();
            sqlx::query("INSERT INTO channels (server, name, kind) SELECT $1, unnest($2::text[]), $3").bind(&k.group).bind(&names).bind(kind).execute(&k.db).await.unwrap();
            let muter = k.people.iter().find(|p| p.0 == "member").unwrap().1;
            sqlx::query("INSERT INTO channel_mutes (user_id, server, channel) VALUES ($1, $2, 'one'), ($1, $2, 'two')").bind(muter).bind(&k.group).execute(&k.db).await.unwrap();
            let mut hold = k.db.begin().await.unwrap();
            let holder: i32 = sqlx::query_scalar("SELECT pg_backend_pid()").fetch_one(&mut *hold).await.unwrap();
            sqlx::query("SELECT 1 FROM channel_mutes WHERE server = $1 FOR UPDATE").bind(&k.group).execute(&mut *hold).await.unwrap();
            let late = async {
                k.waiting(holder, 1).await;
                k.send("DELETE", "keeper", "/channels/two", json!({})).await
            };
            let release = async {
                k.waiting(holder, 2).await;
                hold.commit().await.unwrap();
            };
            let (one, two, ()) = tokio::join!(k.send("DELETE", "owner", "/channels/one", json!({})), late, release);
            let said = [one, two].map(|(status, body)| (status, body["error"].as_str().map(str::to_owned)));
            let now: Vec<String> = sqlx::query_scalar("SELECT name FROM channels WHERE server = $1 AND NOT home ORDER BY name").bind(&k.group).fetch_all(&k.db).await.unwrap();
            if said != [gone.clone(), second] || now != left {
                wrong.push(format!("{kind}, one and two of {names:?} deleted at once: {said:?}, and {now:?} stay, not {left:?}"));
            }
        }
        k.done().await;
        assert!(wrong.is_empty(), "{}", wrong.join("\n"));
    }

    #[tokio::test]
    #[ignore]
    async fn a_text_channel_being_deleted_or_renamed_keeps_no_one_waiting_for_the_group() {
        for (tag, method, change, done) in [("rtd", "DELETE", json!({}), StatusCode::NO_CONTENT), ("rtn", "PUT", json!({ "name": "moved" }), StatusCode::OK)] {
            let k = keeps(tag).await;
            sqlx::query("INSERT INTO channels (server, name) VALUES ($1, 'long')").bind(&k.group).execute(&k.db).await.unwrap();
            let muter = k.people.iter().find(|p| p.0 == "stranger").unwrap().1;
            sqlx::query("INSERT INTO channel_mutes (user_id, server, channel) VALUES ($1, $2, 'long')").bind(muter).bind(&k.group).execute(&k.db).await.unwrap();
            let mut hold = k.db.begin().await.unwrap();
            let holder: i32 = sqlx::query_scalar("SELECT pg_backend_pid()").fetch_one(&mut *hold).await.unwrap();
            sqlx::query("SELECT 1 FROM channel_mutes WHERE server = $1 FOR UPDATE").bind(&k.group).execute(&mut *hold).await.unwrap();
            let member = format!("{}-member", k.group);
            let writes = async {
                k.waiting(holder, 1).await;
                let mut waited = Vec::new();
                for (what, method, who, path, body, want) in [
                    ("a role given", "POST", "owner", format!("/roles/{}/members", k.roles["helpers"]), json!({ "name": member }), StatusCode::NO_CONTENT),
                    ("a new channel", "POST", "owner", "/channels".to_owned(), json!({ "name": "fresh" }), StatusCode::CREATED),
                    ("a kick", "POST", "owner", "/kick".to_owned(), json!({ "name": member }), StatusCode::NO_CONTENT),
                    ("a leave", "POST", "helper", "/leave".to_owned(), json!({}), StatusCode::NO_CONTENT),
                ] {
                    match tokio::time::timeout(std::time::Duration::from_secs(5), k.send(method, who, &path, body)).await {
                        Ok((status, _)) if status == want => {}
                        Ok((status, said)) => waited.push(format!("{what}: {status} {said}")),
                        Err(_) => waited.push(format!("{what} waits for it")),
                    }
                }
                k.waiting(holder, 1).await;
                hold.commit().await.unwrap();
                waited
            };
            let ((status, _), waited) = tokio::join!(k.send(method, "owner", "/channels/long", change), writes);
            k.done().await;
            assert!(waited.is_empty(), "{method}: {}", waited.join("\n"));
            assert_eq!(status, done, "{method}");
        }
    }

    #[tokio::test]
    #[ignore]
    async fn the_first_filter_settings_and_a_word_added_at_once_are_both_kept() {
        let k = keeps("raw").await;
        let adder = k.people.iter().find(|p| p.0 == "owner").unwrap().1;
        let settings = json!({ "enabled": true, "mode": "block", "warns_before_timeout": 4, "window_minutes": 10, "timeout_seconds": 600, "warns_before_ban": 0 });
        let mut hold = k.db.begin().await.unwrap();
        let holder: i32 = sqlx::query_scalar("SELECT pg_backend_pid() FROM users WHERE id = $1 FOR UPDATE").bind(adder).fetch_one(&mut *hold).await.unwrap();
        let late = async {
            k.waiting(holder, 1).await;
            k.send("PUT", "admin", "/automod", settings).await.0
        };
        let release = async {
            k.waiting(holder, 2).await;
            hold.commit().await.unwrap();
        };
        let ((word, _), saved, ()) = tokio::join!(k.send("POST", "owner", "/automod/words", json!({ "word": "ratio" })), late, release);
        let words: i64 = sqlx::query_scalar("SELECT count(*) FROM group_banned_words WHERE group_name = $1").bind(&k.group).fetch_one(&k.db).await.unwrap();
        let filter: Option<(bool, String, i32, i64)> =
            sqlx::query_as("SELECT enabled, mode, warns_before_timeout, version FROM group_automod WHERE group_name = $1").bind(&k.group).fetch_optional(&k.db).await.unwrap();
        k.done().await;
        assert_eq!((word, saved, words, filter), (StatusCode::CREATED, StatusCode::OK, 1, Some((true, "block".to_owned(), 4, 2))));
    }

    #[tokio::test]
    #[ignore]
    async fn a_channel_that_takes_the_name_first_is_not_changed_for_the_one_that_had_it() {
        let shared = crate::auth::tests::test_db().await;
        let own = format!("rcu{}", std::process::id());
        sqlx::query(&format!("CREATE DATABASE {own}")).execute(&shared).await.unwrap();
        let at = std::env::var("TEST_DATABASE_URL").unwrap().parse::<sqlx::postgres::PgConnectOptions>().unwrap().database(&own);
        let fresh = sqlx::PgPool::connect_with(at.clone()).await.unwrap();
        crate::schema::ensure(&fresh).await.unwrap();
        let mut k = keeps_in("rcu", at).await;
        let maker = k.people.iter().find(|p| p.0 == "member").unwrap().1;
        let mut wrong = Vec::new();
        for (i, (kind, body)) in [("text", json!({ "name": "moved" })), ("text", json!({ "about": "mine" })), ("voice", json!({ "name": "moved" })), ("voice", json!({ "about": "mine" }))].into_iter().enumerate() {
            let (taken, taker) = (format!("mine{i}"), format!("theirs{i}"));
            sqlx::query("INSERT INTO channels (server, name, kind, about, created_by_id) VALUES ($1, $2, $4, 'old', $5), ($1, $3, $4, 'theirs', NULL)")
                .bind(&k.group)
                .bind(&taken)
                .bind(&taker)
                .bind(kind)
                .bind(maker)
                .execute(&k.db)
                .await
                .unwrap();
            let theirs: uuid::Uuid = sqlx::query_scalar("SELECT uid FROM channels WHERE server = $1 AND name = $2").bind(&k.group).bind(&taker).fetch_one(&k.db).await.unwrap();
            let room = format!("{}/{taken}", k.group);
            sqlx::query("INSERT INTO chat_lines (channel, id, at, seq, speaker, text, verified) VALUES ($1, '1-0', now(), 0, 'someone', 'words', false)").bind(&room).execute(&k.db).await.unwrap();
            let _: String = redis::cmd("XADD").arg(format!("chat:{room}")).arg("1-0").arg("text").arg("words").query_async(&mut k.redis).await.unwrap();

            let status = k.swapped_under("channels IN EXCLUSIVE", "member", &format!("/channels/{taken}"), body.clone(), [&taken, &taker]).await;

            let now: (String, String) = sqlx::query_as("SELECT name, about FROM channels WHERE uid = $1").bind(theirs).fetch_one(&k.db).await.unwrap();
            let lines: i64 = sqlx::query_scalar("SELECT count(*) FROM chat_lines WHERE channel = $1").bind(&room).fetch_one(&k.db).await.unwrap();
            let stream: i64 = redis::cmd("XLEN").arg(format!("chat:{room}")).query_async(&mut k.redis).await.unwrap();
            if (status, now.0.as_str(), now.1.as_str(), lines, stream) != (StatusCode::NOT_FOUND, taken.as_str(), "theirs", 1, 1) {
                wrong.push(format!("{kind} {body}: {status}, the other channel is {now:?}, {lines} kept line(s) and {stream} in the stream stayed"));
            }
            sqlx::query("DELETE FROM channels WHERE server = $1 AND name IN ($2, $3, 'moved')").bind(&k.group).bind(&taken).bind(format!("{taken}-old")).execute(&k.db).await.unwrap();
            sqlx::query("DELETE FROM chat_lines WHERE starts_with(channel, $1 || '/')").bind(&k.group).execute(&k.db).await.unwrap();
            let _: i64 = redis::cmd("DEL").arg(format!("chat:{room}")).arg(format!("chat:{}/moved", k.group)).query_async(&mut k.redis).await.unwrap();
        }

        let status = k.swapped_under("memberships IN ACCESS EXCLUSIVE", "owner", "/channels/staff/roles", json!({ "roles": [k.roles["helpers"]] }), ["staff", "general"]).await;
        let kept: Vec<_> = k.all_kept().await.into_iter().filter(|(channel, _)| channel == "staff").collect();
        if status != StatusCode::NOT_FOUND || !kept.is_empty() {
            wrong.push(format!("the home channel: {status}, kept to {kept:?}"));
        }
        k.done().await;
        sqlx::query(&format!("DROP DATABASE {own} WITH (FORCE)")).execute(&shared).await.unwrap();
        assert!(wrong.is_empty(), "{}", wrong.join("\n"));
    }

    #[tokio::test]
    #[ignore]
    async fn the_one_put_out_hears_of_it_and_a_stranger_never_hears_of_a_private_group() {
        let mut k = keeps("tko").await;
        sqlx::query("UPDATE groups SET public = false WHERE name = $1").bind(&k.group).execute(&k.db).await.unwrap();
        let name = |who: &str| format!("{}-{who}", k.group);
        let kicked = k.send("POST", "owner", "/kick", json!({ "name": name("helper") })).await.0;
        let mut banned = Vec::new();
        for who in ["member", "member", "stranger"] {
            banned.push(k.send("POST", "owner", "/ban", json!({ "name": name(who), "reason": "spam" })).await.0);
        }
        let news: redis::streams::StreamRangeReply = redis::cmd("XRANGE").arg(crate::presence::EVENTS_KEY).arg("-").arg("+").query_async(&mut k.redis).await.unwrap();
        let heard: Vec<(String, String, Option<String>)> = news
            .ids
            .iter()
            .filter(|e| e.get::<String>("name").as_deref() == Some(k.group.as_str()))
            .filter_map(|e| Some((e.get::<String>("what")?, serde_json::from_str::<Value>(&e.get::<String>("data")?).ok()?["who"].as_str()?.to_owned(), e.get::<String>("to"))))
            .collect();
        let told = |who: &str| Some(json!([name(who)]).to_string());
        let want = [
            ("left".to_owned(), name("helper"), told("helper")),
            ("banned".to_owned(), name("member"), told("member")),
            ("banned".to_owned(), name("member"), None),
            ("banned".to_owned(), name("stranger"), None),
        ];
        k.done().await;
        assert_eq!((kicked, banned), (StatusCode::NO_CONTENT, vec![StatusCode::NO_CONTENT; 3]));
        assert_eq!(heard, want);
    }

    #[tokio::test]
    #[ignore]
    async fn making_a_role_checks_its_channels_under_the_lock() {
        const LET_GO: &str = "DELETE FROM role_members rm USING roles r, users u WHERE r.id = rm.role_id AND u.id = rm.user_id AND r.group_name = $1 AND r.name IN ('shapers', 'keepers') AND u.name LIKE '%-shaper'";
        const GONE: &str = "DELETE FROM memberships WHERE group_name = $1 AND name LIKE '%-shaper'";
        const LESS: &str = "UPDATE roles SET perms = perms & ~8 WHERE group_name = $1 AND name = 'shapers'";
        let no_power = (StatusCode::FORBIDDEN, "you can't do that here");
        let past_reach = (StatusCode::FORBIDDEN, "that role carries a power you don't hold");
        let mut wrong = Vec::new();
        for (i, (what, change, want)) in [
            ("make", "UPDATE channel_roles cr SET role_id = r.id FROM roles r WHERE cr.server = $1 AND cr.channel = 'staff' AND r.group_name = $1 AND r.name = 'helpers'", (StatusCode::NOT_FOUND, "no such channel: staff")),
            ("make open", "INSERT INTO channel_roles (server, channel, role_id) SELECT $1, 'open', id FROM roles WHERE group_name = $1 AND name = 'helpers'", (StatusCode::NOT_FOUND, "no such channel: open")),
            ("make", LET_GO, no_power),
            ("make", GONE, no_power),
            ("make", LESS, past_reach),
            ("give", LET_GO, no_power),
            ("give", "INSERT INTO channel_roles (server, channel, role_id) SELECT $1, 'open', id FROM roles WHERE group_name = $1 AND name = 'helpers'", (StatusCode::FORBIDDEN, "this role keeps a channel you can't see")),
            ("give", GONE, no_power),
            ("give", LESS, past_reach),
            ("give", "UPDATE memberships SET owner = true WHERE group_name = $1 AND name LIKE '%-member'", (StatusCode::FORBIDDEN, "a role can't touch an owner")),
            ("delete", LET_GO, no_power),
            ("delete", GONE, no_power),
            ("delete", LESS, past_reach),
            ("save", LET_GO, no_power),
            ("save", GONE, no_power),
            ("save", LESS, past_reach),
            ("save name", LESS, past_reach),
            ("save name", "UPDATE roles SET perms = perms | 16 WHERE group_name = $1 AND name = 'helpers'", past_reach),
            ("save name", "UPDATE roles SET name = 'Crew' WHERE group_name = $1 AND name = 'keepers'", (StatusCode::CONFLICT, "name taken")),
            ("save whole", LESS, past_reach),
            ("save whole", "UPDATE roles SET perms = perms | 16 WHERE group_name = $1 AND name = 'helpers'", past_reach),
            ("keep", LET_GO, (StatusCode::FORBIDDEN, "you can't say who sees a channel")),
            ("keep", GONE, (StatusCode::FORBIDDEN, "join the group first")),
            ("keep", LESS, past_reach),
        ]
        .into_iter()
        .enumerate()
        {
            let k = keeps(&format!("rul{i}x")).await;
            k.hold("shaper", k.roles["staff"]).await;
            if what == "keep" {
                k.hold("shaper", k.roles["keepers"]).await;
            }
            sqlx::query("UPDATE roles SET perms = perms | $2 WHERE group_name = $1 AND name IN ('shapers', 'helpers')").bind(&k.group).bind(KICK).execute(&k.db).await.unwrap();
            sqlx::query("INSERT INTO channels (server, name) VALUES ($1, 'open')").bind(&k.group).execute(&k.db).await.unwrap();
            let state = "SELECT jsonb_build_array(
                (SELECT jsonb_agg(to_jsonb(r) ORDER BY r.id) FROM roles r WHERE r.group_name = $1),
                (SELECT jsonb_agg(to_jsonb(cr) ORDER BY cr.channel, cr.role_id) FROM channel_roles cr WHERE cr.server = $1),
                (SELECT jsonb_agg(to_jsonb(rm) - 'at' ORDER BY rm.role_id, rm.user_id) FROM role_members rm JOIN roles r ON r.id = rm.role_id WHERE r.group_name = $1))::text";
            let mut hold = k.db.begin().await.unwrap();
            hold_keeps(&mut hold, &k.group).await.unwrap();
            let holder: i32 = sqlx::query_scalar("SELECT pg_backend_pid()").fetch_one(&mut *hold).await.unwrap();
            let changed = sqlx::query(change).bind(&k.group).execute(&mut *hold).await.unwrap().rows_affected();
            assert!(changed > 0, "{what}: {change}");
            let before: String = sqlx::query_scalar(state).bind(&k.group).fetch_one(&mut *hold).await.unwrap();
            let helpers = k.roles["helpers"];
            let make = |channel: &str| json!({ "name": "made", "color": "#ffffff", "perms": { "kick": true }, "channels": [channel] });
            let member = k.group.clone() + "-member";
            let ask = async {
                match what {
                    "make" => k.send("POST", "shaper", "/roles", make("staff")).await,
                    "make open" => k.send("POST", "shaper", "/roles", make("open")).await,
                    "give" => k.send("POST", "shaper", &format!("/roles/{helpers}/members"), json!({ "name": member })).await,
                    "delete" => k.send("DELETE", "shaper", &format!("/roles/{helpers}"), json!({})).await,
                    "save" => k.send("PATCH", "shaper", &format!("/roles/{helpers}"), json!({ "perms": { "kick": true } })).await,
                    "save name" => k.send("PATCH", "shaper", &format!("/roles/{helpers}"), json!({ "name": "crew" })).await,
                    "save whole" => k.send("PUT", "shaper", &format!("/roles/{helpers}"), json!({ "name": "crew", "color": "#ffffff", "perms": { "kick": true } })).await,
                    _ => k.send("PUT", "shaper", "/channels/staff/roles", json!({ "roles": [helpers] })).await,
                }
            };
            let release = async {
                k.waiting(holder, 1).await;
                hold.commit().await.unwrap();
            };
            let ((status, said), ()) = tokio::join!(ask, release);
            let after: String = sqlx::query_scalar(state).bind(&k.group).fetch_one(&k.db).await.unwrap();
            if (status, said["error"].as_str()) != (want.0, Some(want.1)) || after != before {
                wrong.push(format!("{i} {what}: {status} {}, not {want:?}, unchanged {}", said["error"], after == before));
            }
            k.done().await;
        }
        assert!(wrong.is_empty(), "{}", wrong.join("\n"));
    }

    #[tokio::test]
    #[ignore]
    async fn the_adult_lock_holds_and_hides_old_pictures() {
        let pool = crate::auth::tests::test_db().await;
        let run = std::process::id();
        let owner = crate::auth::tests::row(&pool, &format!("adult-owner-{run}"), Some("hash")).await;
        let admin = crate::auth::tests::row(&pool, &format!("adult-admin-{run}"), Some("hash")).await;
        let group = format!("adult-{run}");
        sqlx::query("INSERT INTO groups (name, badge, color, created_by_id) VALUES ($1, 'A', '#ffffff', $2)").bind(&group).bind(owner).execute(&pool).await.unwrap();
        let picture: uuid::Uuid = sqlx::query_scalar("SELECT gen_random_uuid()").fetch_one(&pool).await.unwrap();
        sqlx::query("INSERT INTO chat_images (id, mime, created_by, nsfw, posted_kind, posted_group) VALUES ($1, 'image/png', $2, true, 'group', $3)")
            .bind(picture)
            .bind(owner)
            .bind(&group)
            .execute(&pool)
            .await
            .unwrap();
        let hidden_to = |facts: crate::chat_images::ShownFacts, viewer: uuid::Uuid| {
            let (_, nsfw, _, by, in_group, adult_now, _) = facts;
            crate::moderate::hidden(nsfw, in_group, adult_now.unwrap_or(false), by == Some(viewer) || viewer == admin)
        };
        let stranger = uuid::Uuid::from_u128(1);

        assert_eq!(write_adult(&pool, &group, true, None).await.unwrap(), Some(false));
        let facts = crate::chat_images::shown_facts(&pool, picture).await.unwrap().unwrap();
        assert!(!hidden_to(facts, stranger));

        assert_eq!(write_adult(&pool, &group, false, Some(admin)).await.unwrap(), Some(true));
        let facts = crate::chat_images::shown_facts(&pool, picture).await.unwrap().unwrap();
        assert!(hidden_to(facts.clone(), stranger));
        assert!(!hidden_to(facts.clone(), owner));
        assert!(!hidden_to(facts, admin));
        let by: Option<uuid::Uuid> = sqlx::query_scalar("SELECT adult_locked_by FROM groups WHERE name = $1").bind(&group).fetch_one(&pool).await.unwrap();
        assert_eq!(by, Some(admin));

        assert_eq!(write_adult(&pool, &group, true, None).await.unwrap(), None);
        assert_eq!(write_adult(&pool, &group, false, None).await.unwrap(), Some(true));
        let adult: bool = sqlx::query_scalar("SELECT adult_content FROM groups WHERE name = $1").bind(&group).fetch_one(&pool).await.unwrap();
        assert!(!adult);

        assert!(!unlock_adult(&pool, &group).await.unwrap());
        assert_eq!(write_adult(&pool, &group, true, None).await.unwrap(), Some(false));
        let facts = crate::chat_images::shown_facts(&pool, picture).await.unwrap().unwrap();
        assert!(!hidden_to(facts, stranger));

        sqlx::query("DELETE FROM groups WHERE name = $1").bind(&group).execute(&pool).await.unwrap();
        let facts = crate::chat_images::shown_facts(&pool, picture).await.unwrap().unwrap();
        assert!(hidden_to(facts, stranger));

        sqlx::query("DELETE FROM chat_images WHERE id = $1").bind(picture).execute(&pool).await.unwrap();
        sqlx::query("DELETE FROM users WHERE id = ANY($1)").bind(vec![owner, admin]).execute(&pool).await.unwrap();
    }

    #[test]
    fn a_roles_channels_are_cleaned_once_each_and_capped() {
        let raw = |names: &[&str]| names.iter().map(|n| n.to_string()).collect::<Vec<_>>();
        assert_eq!(channel_list(&raw(&[" Staff ", "staff", "lounge", "STAFF"])).unwrap(), vec!["staff".to_string(), "lounge".to_string()]);
        assert!(channel_list(&[]).unwrap().is_empty());
        let many: Vec<String> = (0..groups::CHANNELS_PER_SERVER).map(|i| format!("c{i}")).collect();
        assert_eq!(channel_list(&many).unwrap().len(), groups::CHANNELS_PER_SERVER);
        let repeated: Vec<String> = many.iter().chain(many.iter()).map(|n| n.to_uppercase()).collect();
        assert_eq!(channel_list(&repeated).unwrap().len(), groups::CHANNELS_PER_SERVER);
        let over: Vec<String> = (0..=groups::CHANNELS_PER_SERVER).map(|i| format!("c{i}")).collect();
        assert_eq!(channel_list(&over).unwrap_err().status(), StatusCode::BAD_REQUEST);
    }

    async fn two_owner_group(pool: &sqlx::PgPool, group: &str, users: [uuid::Uuid; 2]) {
        sqlx::query("INSERT INTO groups (name, badge, color) VALUES ($1, 'OWN', '#5865f2')").bind(group).execute(pool).await.unwrap();
        for user in users {
            sqlx::query("INSERT INTO memberships (name, group_name, user_id, owner) SELECT name, $1, id, true FROM users WHERE id = $2")
                .bind(group)
                .bind(user)
                .execute(pool)
                .await
                .unwrap();
        }
    }

    #[tokio::test]
    #[ignore]
    async fn two_owners_unseating_each_other_at_once_leave_one() {
        use crate::auth::tests::{row, test_db};
        let pool = test_db().await;
        let url = std::env::var("TEST_DATABASE_URL").unwrap();
        let wide = sqlx::postgres::PgPoolOptions::new().max_connections(8).connect(&url).await.unwrap();
        let run = std::process::id();
        let al = row(&pool, &format!("uns{run}-al"), Some("h")).await;
        let bo = row(&pool, &format!("uns{run}-bo"), Some("h")).await;
        for round in 0..10 {
            let group = format!("uns{run}-{round}");
            two_owner_group(&pool, &group, [al, bo]).await;
            let mut set = tokio::task::JoinSet::new();
            for user in [al, bo] {
                let db = wide.clone();
                let group = group.clone();
                set.spawn(async move { unseat_owner(&db, &group, user).await.unwrap() });
            }
            let mut unseated = 0;
            while let Some(done) = set.join_next().await {
                if done.unwrap() {
                    unseated += 1;
                }
            }
            assert_eq!(unseated, 1, "round {round}");
            let owners: i64 = sqlx::query_scalar("SELECT count(*) FROM memberships WHERE group_name = $1 AND owner").bind(&group).fetch_one(&pool).await.unwrap();
            assert_eq!(owners, 1, "round {round}");
            assert!(!unseat_owner(&pool, &group, al).await.unwrap() || !unseat_owner(&pool, &group, bo).await.unwrap());
            sqlx::query("DELETE FROM groups WHERE name = $1").bind(&group).execute(&pool).await.unwrap();
        }
        sqlx::query("DELETE FROM users WHERE id = ANY($1)").bind(vec![al, bo]).execute(&pool).await.unwrap();
    }

    #[tokio::test]
    #[ignore]
    async fn concurrent_new_roles_cannot_pass_the_cap() {
        let pool = crate::auth::tests::test_db().await;
        let url = std::env::var("TEST_DATABASE_URL").unwrap();
        let wide = sqlx::postgres::PgPoolOptions::new().max_connections(16).connect(&url).await.unwrap();
        let group = format!("rolecap{}", std::process::id());
        sqlx::query("INSERT INTO groups (name, badge, color) VALUES ($1, 'RC', '#5865f2')").bind(&group).execute(&pool).await.unwrap();
        sqlx::query("INSERT INTO roles (group_name, name, color) SELECT $1, 'r' || i, '#ffffff' FROM generate_series(1, $2) i")
            .bind(&group)
            .bind(MAX_ROLES as i32 - 2)
            .execute(&pool)
            .await
            .unwrap();
        let mut set = tokio::task::JoinSet::new();
        for i in 0..10 {
            let db = wide.clone();
            let group = group.clone();
            set.spawn(async move {
                let mut tx = db.begin().await.unwrap();
                let made = add_role(&mut tx, &group, &format!("new{i}"), "#ffffff", 0, 0).await;
                tx.commit().await.unwrap();
                made
            });
        }
        let (mut made, mut refused) = (0, 0);
        while let Some(done) = set.join_next().await {
            match done.unwrap() {
                Ok(Some(_)) => made += 1,
                Ok(None) => panic!("names differ"),
                Err(err) => {
                    assert_eq!(err.status(), StatusCode::FORBIDDEN);
                    refused += 1;
                }
            }
        }
        assert_eq!((made, refused), (2, 8));
        let n: i64 = sqlx::query_scalar("SELECT count(*) FROM roles WHERE group_name = $1").bind(&group).fetch_one(&pool).await.unwrap();
        assert_eq!(n, MAX_ROLES);
        sqlx::query("DELETE FROM groups WHERE name = $1").bind(&group).execute(&pool).await.unwrap();
    }

    #[tokio::test]
    #[ignore]
    async fn renaming_a_role_onto_a_taken_name_is_a_conflict() {
        let k = keeps("rlt").await;
        let body = |name: &str| json!({ "name": name, "color": "#000000" });
        let staff = format!("/roles/{}", k.roles["staff"]);
        let taken = k.send("PUT", "owner", &staff, body("Helpers")).await;
        let kept = k.role("staff").await.0;
        let nowhere = k.send("PUT", "owner", &format!("/roles/{}", uuid::Uuid::nil()), body("x")).await.0;
        let moved = k.send("PUT", "owner", &staff, body("stars")).await.0;
        let now = k.role("staff").await;
        k.done().await;
        assert_eq!((taken.0, taken.1["error"].as_str(), kept.as_str()), (StatusCode::CONFLICT, Some("name taken"), "staff"));
        assert_eq!((nowhere, moved, now), (StatusCode::NOT_FOUND, StatusCode::OK, ("stars".to_owned(), "#000000".to_owned(), 0, 0)));
    }

    async fn owners_of(pool: &sqlx::PgPool, group: &str) -> i64 {
        sqlx::query_scalar("SELECT count(*) FROM memberships WHERE group_name = $1 AND owner").bind(group).fetch_one(pool).await.unwrap()
    }

    #[tokio::test]
    #[ignore]
    async fn two_owners_kicking_one_owner_of_a_shielded_group_at_once_do_not_deadlock() {
        use crate::auth::tests::{row, test_db};
        let pool = test_db().await;
        let url = std::env::var("TEST_DATABASE_URL").unwrap();
        let wide = sqlx::postgres::PgPoolOptions::new().max_connections(8).connect(&url).await.unwrap();
        let run = std::process::id();
        let al = row(&pool, &format!("kdl{run}-al"), Some("h")).await;
        let bo = row(&pool, &format!("kdl{run}-bo"), Some("h")).await;
        let cy = row(&pool, &format!("kdl{run}-cy"), Some("h")).await;
        for round in 0..20 {
            let group = format!("kdl{run}-{round}");
            two_owner_group(&pool, &group, [al, bo]).await;
            sqlx::query("UPDATE groups SET public = false, shield_id = gen_random_uuid(), shield_epoch = 1 WHERE name = $1").bind(&group).execute(&pool).await.unwrap();
            sqlx::query("INSERT INTO memberships (name, group_name, user_id, owner) SELECT name, $1, id, true FROM users WHERE id = $2")
                .bind(&group)
                .bind(cy)
                .execute(&pool)
                .await
                .unwrap();
            let mut set = tokio::task::JoinSet::new();
            for by in [al, bo] {
                let db = wide.clone();
                let group = group.clone();
                set.spawn(async move { put_out(&db, &group, cy, Some(by)).await });
            }
            while let Some(done) = set.join_next().await {
                assert!(done.unwrap().unwrap_or_else(|e| panic!("round {round}: {e}")).is_some(), "round {round}");
            }
            assert!(!groups::member(&pool, cy, &group).await.unwrap(), "round {round}");
            assert_eq!(owners_of(&pool, &group).await, 2, "round {round}");
            sqlx::query("DELETE FROM groups WHERE name = $1").bind(&group).execute(&pool).await.unwrap();
        }
        sqlx::query("DELETE FROM users WHERE id = ANY($1)").bind(vec![al, bo, cy]).execute(&pool).await.unwrap();
    }

    #[tokio::test]
    #[ignore]
    async fn an_owner_leaving_while_the_other_is_unseated_leaves_one_owner() {
        use crate::auth::tests::{row, test_db};
        let pool = test_db().await;
        let url = std::env::var("TEST_DATABASE_URL").unwrap();
        let wide = sqlx::postgres::PgPoolOptions::new().max_connections(8).connect(&url).await.unwrap();
        let run = std::process::id();
        let al = row(&pool, &format!("lvr{run}-al"), Some("h")).await;
        let bo = row(&pool, &format!("lvr{run}-bo"), Some("h")).await;
        let cy = row(&pool, &format!("lvr{run}-cy"), Some("h")).await;
        for round in 0..20 {
            let group = format!("lvr{run}-{round}");
            two_owner_group(&pool, &group, [al, bo]).await;
            sqlx::query("INSERT INTO memberships (name, group_name, user_id) SELECT name, $1, id FROM users WHERE id = $2").bind(&group).bind(cy).execute(&pool).await.unwrap();
            let (left, unseated) = tokio::join!(groups::leave_group(&wide, al, &group), unseat_owner(&wide, &group, bo));
            let left = match left {
                Ok(left) => left.gone,
                Err(e) => {
                    assert_eq!((e.status(), e.message()), (StatusCode::FORBIDDEN, "name another owner first"), "round {round}");
                    false
                }
            };
            let unseated = unseated.unwrap();
            assert!(left != unseated, "round {round}: exactly one goes through");
            assert_eq!(owners_of(&pool, &group).await, 1, "round {round}");
            sqlx::query("DELETE FROM groups WHERE name = $1").bind(&group).execute(&pool).await.unwrap();
        }
        sqlx::query("DELETE FROM users WHERE id = ANY($1)").bind(vec![al, bo, cy]).execute(&pool).await.unwrap();
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore]
    async fn handing_a_group_to_someone_on_their_way_out_never_leaves_it_ownerless() {
        use crate::auth::tests::{row, test_db};
        use crate::auth::Account;
        let pool = test_db().await;
        let wide = sqlx::postgres::PgPoolOptions::new().max_connections(12).connect(&std::env::var("TEST_DATABASE_URL").unwrap()).await.unwrap();
        let s = crate::test_state(wide, crate::shield::Config::from_vars(|_| None)).await;
        let run = std::process::id();
        let mut people = Vec::new();
        for who in ["old", "new", "mod"] {
            let name = format!("hnd{run}-{who}");
            people.push(Account { id: row(&pool, &name, Some("h")).await, name });
        }
        let [old, new, moderator] = <[Account; 3]>::try_from(people).ok().unwrap();
        let mut bad: Vec<String> = Vec::new();
        let (mut handed, mut refused) = (0, 0);
        for round in 0..120u64 {
            let way_out = ["leave", "kick", "ban"][round as usize % 3];
            let group = format!("hnd{run}-{round}");
            sqlx::query("INSERT INTO groups (name, badge, color) VALUES ($1, 'HND', '#5865f2')").bind(&group).execute(&pool).await.unwrap();
            for who in [&old, &new, &moderator] {
                sqlx::query("INSERT INTO memberships (name, group_name, user_id, owner) VALUES ($1, $2, $3, $4)").bind(&who.name).bind(&group).bind(who.id).bind(who.id == old.id).execute(&pool).await.unwrap();
            }
            sqlx::query("WITH r AS (INSERT INTO roles (group_name, name, color, perms) VALUES ($1, 'mod', '#ffffff', $3) RETURNING id) INSERT INTO role_members (role_id, user_id) SELECT id, $2 FROM r")
                .bind(&group)
                .bind(moderator.id)
                .bind(KICK | BAN)
                .execute(&pool)
                .await
                .unwrap();
            let hand = {
                let (s, group, old, name) = (s.clone(), group.clone(), old.clone(), new.name.clone());
                tokio::spawn(async move {
                    std::thread::sleep(std::time::Duration::from_micros(round / 3 * 50));
                    transfer_ownership(State(s), Path(group), Me(Some(old)), Ok(Json(NameIn { name }))).await
                })
            };
            let out = {
                let (s, group, new, moderator) = (s.clone(), group.clone(), new.clone(), moderator.clone());
                tokio::spawn(async move {
                    match way_out {
                        "leave" => groups::leave_group(&s.db, new.id, &group).await.map(|_| StatusCode::NO_CONTENT),
                        "kick" => kick(State(s), Path(group), Me(Some(moderator)), Ok(Json(NameIn { name: new.name }))).await,
                        _ => ban(State(s), Path(group), Me(Some(moderator)), Ok(Json(BanIn { name: new.name, reason: String::new(), turn: None }))).await,
                    }
                })
            };
            let (hand, out) = (hand.await.unwrap(), out.await.unwrap());
            let owners: Vec<uuid::Uuid> = sqlx::query_scalar("SELECT user_id FROM memberships WHERE group_name = $1 AND owner").bind(&group).fetch_all(&pool).await.unwrap();
            let roles_kept: i64 = sqlx::query_scalar("SELECT count(*) FROM role_members rm JOIN roles r ON r.id = rm.role_id WHERE r.group_name = $1").bind(&group).fetch_one(&pool).await.unwrap();
            let fits = match (&hand, &out) {
                (Ok(_), Err(e)) => owners == [new.id] && e.status() == StatusCode::FORBIDDEN && ["name another owner first", "an owner stays"].contains(&e.message()),
                (Err(e), Ok(_)) => owners == [old.id] && (e.status(), e.message()) == (StatusCode::NOT_FOUND, "they are not in the group"),
                _ => false,
            };
            if !fits || roles_kept != 1 {
                bad.push(format!("{way_out}: handover {:?}, way out {:?}, {} owners", hand.as_ref().map_err(|e| e.message()), out.as_ref().map_err(|e| e.message()), owners.len()));
            }
            if hand.is_ok() {
                handed += 1;
            } else {
                refused += 1;
            }
            sqlx::query("DELETE FROM groups WHERE name = $1").bind(&group).execute(&pool).await.unwrap();
        }
        sqlx::query("DELETE FROM users WHERE id = ANY($1)").bind(vec![old.id, new.id, moderator.id]).execute(&pool).await.unwrap();
        let first = bad.first().cloned();
        assert_eq!(bad.len(), 0, "of 120 rounds, {handed} handed over and {refused} refused; first wrong: {first:?}");
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore]
    async fn a_role_given_to_someone_on_their_way_out_goes_with_them() {
        use crate::auth::tests::{row, test_db};
        use crate::auth::Account;
        let pool = test_db().await;
        let wide = sqlx::postgres::PgPoolOptions::new().max_connections(8).connect(&std::env::var("TEST_DATABASE_URL").unwrap()).await.unwrap();
        let s = crate::test_state(wide, crate::shield::Config::from_vars(|_| None)).await;
        let run = std::process::id();
        let mut people = Vec::new();
        for who in ["own", "out"] {
            let name = format!("gvr{run}-{who}");
            people.push(Account { id: row(&pool, &name, Some("h")).await, name });
        }
        let [owner, goer] = <[Account; 2]>::try_from(people).ok().unwrap();
        let mut bad: Vec<String> = Vec::new();
        for way_out in ["leave", "kick", "ban"] {
            let group = format!("gvr{run}-{way_out}");
            sqlx::query("INSERT INTO groups (name, badge, color) VALUES ($1, 'GVR', '#5865f2')").bind(&group).execute(&pool).await.unwrap();
            for who in [&owner, &goer] {
                sqlx::query("INSERT INTO memberships (name, group_name, user_id, owner) VALUES ($1, $2, $3, $4)").bind(&who.name).bind(&group).bind(who.id).bind(who.id == owner.id).execute(&pool).await.unwrap();
            }
            let role: uuid::Uuid =
                sqlx::query_scalar("INSERT INTO roles (group_name, name, color, perms) VALUES ($1, 'mod', '#ffffff', $2) RETURNING id").bind(&group).bind(KICK).fetch_one(&pool).await.unwrap();
            let mut held_open = pool.begin().await.unwrap();
            let holder: i32 = sqlx::query_scalar("SELECT pg_backend_pid() FROM roles WHERE id = $1 FOR UPDATE").bind(role).fetch_one(&mut *held_open).await.unwrap();
            let give = {
                let (s, group, owner, name) = (s.clone(), group.clone(), owner.clone(), goer.name.clone());
                tokio::spawn(async move { give_role(State(s), Path((group, role)), Me(Some(owner)), Ok(Json(NameIn { name }))).await })
            };
            let mut waits = false;
            for _ in 0..500 {
                waits = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid)))").bind(holder).fetch_one(&pool).await.unwrap();
                if waits {
                    break;
                }
                tokio::time::sleep(std::time::Duration::from_millis(10)).await;
            }
            assert!(waits, "{way_out}: the role is about to be written");
            let mut out = {
                let (s, group, owner, goer) = (s.clone(), group.clone(), owner.clone(), goer.clone());
                tokio::spawn(async move {
                    match way_out {
                        "leave" => groups::leave(State(s), Path(group), Me(Some(goer))).await,
                        "kick" => kick(State(s), Path(group), Me(Some(owner)), Ok(Json(NameIn { name: goer.name }))).await,
                        _ => ban(State(s), Path(group), Me(Some(owner)), Ok(Json(BanIn { name: goer.name, reason: String::new(), turn: None }))).await,
                    }
                })
            };
            let early = tokio::time::timeout(std::time::Duration::from_secs(1), &mut out).await.ok();
            held_open.commit().await.unwrap();
            let give = give.await.unwrap().map_err(|e| e.message().to_owned());
            let out = match early {
                Some(done) => done,
                None => out.await,
            };
            let out = out.unwrap().map_err(|e| e.message().to_owned());
            assert!(!groups::member(&pool, goer.id, &group).await.unwrap(), "{way_out}");
            let kept: i64 = sqlx::query_scalar("SELECT count(*) FROM role_members WHERE role_id = $1").bind(role).fetch_one(&pool).await.unwrap();
            let fits = give == Ok(StatusCode::NO_CONTENT) && out == Ok(StatusCode::NO_CONTENT) && kept == 0;
            if !fits || allows(&s, goer.id, &group, KICK).await.unwrap() {
                bad.push(format!("{way_out}: role {give:?}, way out {out:?}, {kept} kept"));
            }
            let late = give_role(State(s.clone()), Path((group.clone(), role)), Me(Some(owner.clone())), Ok(Json(NameIn { name: goer.name.clone() }))).await.unwrap_err();
            assert_eq!((late.status(), late.message()), (StatusCode::NOT_FOUND, "they are not in the group"));
            sqlx::query("DELETE FROM groups WHERE name = $1").bind(&group).execute(&pool).await.unwrap();
        }
        sqlx::query("DELETE FROM users WHERE id = ANY($1)").bind(vec![owner.id, goer.id]).execute(&pool).await.unwrap();
        assert!(bad.is_empty(), "{bad:#?}");
    }

    #[tokio::test]
    #[ignore]
    async fn joining_starts_without_old_roles_and_keeps_those_elsewhere() {
        use crate::auth::tests::{row, test_db};
        let pool = test_db().await;
        let run = std::process::id();
        let name = format!("jnr{run}");
        let who = row(&pool, &name, Some("h")).await;
        let groups: Vec<String> = ["back", "other"].iter().map(|end| format!("jnr{run}-{end}")).collect();
        for group in &groups {
            sqlx::query("INSERT INTO groups (name, badge, color) VALUES ($1, 'JNR', '#5865f2')").bind(group).execute(&pool).await.unwrap();
            sqlx::query("WITH r AS (INSERT INTO roles (group_name, name, color, perms) VALUES ($1, 'mod', '#ffffff', $3) RETURNING id) INSERT INTO role_members (role_id, user_id) SELECT id, $2 FROM r")
                .bind(group)
                .bind(who)
                .bind(KICK)
                .execute(&pool)
                .await
                .unwrap();
        }
        sqlx::query("INSERT INTO memberships (name, group_name, user_id) VALUES ($1, $2, $3)").bind(&name).bind(&groups[1]).bind(who).execute(&pool).await.unwrap();
        assert!(groups::add_member(&pool, who, &groups[0]).await.unwrap().joined);
        assert_eq!(held(&pool, who, &groups[0]).await.unwrap().perms, 0);
        assert_eq!(held(&pool, who, &groups[1]).await.unwrap().perms, KICK);
        sqlx::query("INSERT INTO role_members (role_id, user_id) SELECT id, $2 FROM roles WHERE group_name = $1").bind(&groups[0]).bind(who).execute(&pool).await.unwrap();
        assert!(!groups::add_member(&pool, who, &groups[0]).await.unwrap().joined);
        assert_eq!(held(&pool, who, &groups[0]).await.unwrap().perms, KICK, "joining again while in it takes nothing");
        sqlx::query("DELETE FROM groups WHERE name = ANY($1)").bind(&groups).execute(&pool).await.unwrap();
        sqlx::query("DELETE FROM users WHERE id = $1").bind(who).execute(&pool).await.unwrap();
    }

    #[tokio::test]
    #[ignore]
    async fn an_automod_ban_spares_someone_who_just_became_the_owner() {
        use crate::auth::tests::{row, test_db};
        let pool = test_db().await;
        let s = crate::test_state(pool.clone(), crate::shield::Config::from_vars(|_| None)).await;
        let run = std::process::id();
        let group = format!("amo{run}");
        let name = format!("amo{run}-al");
        let al = row(&pool, &name, Some("h")).await;
        let bo = row(&pool, &format!("amo{run}-bo"), Some("h")).await;
        two_owner_group(&pool, &group, [al, bo]).await;
        hand_back(&pool, &group, bo).await;
        assert!(!put_ban(&pool, &s.redis, &group, (al, &name), None, "automod").await.unwrap());
        assert_eq!(owners_of(&pool, &group).await, 1);
        assert!(!banned(&pool, al, &group).await.unwrap());
        hand_back(&pool, &group, al).await;
        assert!(put_ban(&pool, &s.redis, &group, (al, &name), None, "automod").await.unwrap());
        assert!(banned(&pool, al, &group).await.unwrap() && !groups::member(&pool, al, &group).await.unwrap());
        sqlx::query("DELETE FROM groups WHERE name = $1").bind(&group).execute(&pool).await.unwrap();
        sqlx::query("DELETE FROM users WHERE id = ANY($1)").bind(vec![al, bo]).execute(&pool).await.unwrap();
    }

    async fn hand_back(pool: &sqlx::PgPool, group: &str, plain: uuid::Uuid) {
        sqlx::query("UPDATE memberships SET owner = (user_id <> $2) WHERE group_name = $1").bind(group).bind(plain).execute(pool).await.unwrap();
    }

    #[tokio::test]
    #[ignore]
    async fn naming_an_owner_takes_turns_with_leaving_and_with_the_cap() {
        use crate::auth::tests::{row, test_db};
        let pool = test_db().await;
        let wide = crate::db_pool::options().max_connections(4).connect(&std::env::var("TEST_DATABASE_URL").unwrap()).await.unwrap();
        let run = std::process::id();
        let al = row(&pool, &format!("nam{run}-al"), Some("h")).await;
        let bo = row(&pool, &format!("nam{run}-bo"), Some("h")).await;
        let made: Vec<String> = (0..3).map(|n| format!("nam{run}-{n}")).collect();
        for group in &made {
            two_owner_group(&pool, group, [al, bo]).await;
            hand_back(&pool, group, bo).await;
        }
        let (one, two) = tokio::join!(name_owner(&wide, &made[0], al, (bo, "bo"), 1), hand_over(&wide, &made[1], al, (bo, "bo"), 1));
        let owned = groups::groups_owned(&pool, bo).await.unwrap();
        let both = [one.is_ok(), two.is_ok()];

        let mut leaving = pool.begin().await.unwrap();
        hold_keeps(&mut leaving, &made[2]).await.unwrap();
        sqlx::query("DELETE FROM memberships WHERE user_id = $1 AND group_name = $2").bind(bo).bind(&made[2]).execute(&mut *leaving).await.unwrap();
        let naming = {
            let (db, group) = (wide.clone(), made[2].clone());
            tokio::spawn(async move { name_owner(&db, &group, al, (bo, "bo"), 5).await })
        };
        tokio::time::sleep(std::time::Duration::from_millis(300)).await;
        leaving.commit().await.unwrap();
        let late = naming.await.unwrap().map_err(|e| e.message().to_owned());
        let stranger = name_owner(&wide, &made[2], bo, (al, "al"), 5).await.map_err(|e| e.message().to_owned());

        sqlx::query("DELETE FROM groups WHERE name = ANY($1)").bind(&made).execute(&pool).await.unwrap();
        sqlx::query("DELETE FROM users WHERE id = ANY($1)").bind(vec![al, bo]).execute(&pool).await.unwrap();
        assert_eq!(owned, 1);
        assert_eq!(both.iter().filter(|ok| **ok).count(), 1);
        assert_eq!(late, Err("they are not in the group".to_owned()));
        assert_eq!(stranger, Err("only an owner can name another owner".to_owned()));
    }

    #[tokio::test]
    #[ignore]
    async fn an_owner_is_never_put_out_by_their_own_hand() {
        use crate::auth::tests::{row, test_db};
        let pool = test_db().await;
        let run = std::process::id();
        let group = format!("ownhand{run}");
        let al = row(&pool, &format!("ownhand{run}-al"), Some("h")).await;
        let bo = row(&pool, &format!("ownhand{run}-bo"), Some("h")).await;
        two_owner_group(&pool, &group, [al, bo]).await;
        hand_back(&pool, &group, bo).await;
        assert!(put_out(&pool, &group, al, Some(al)).await.unwrap().is_none());
        assert_eq!(owners_of(&pool, &group).await, 1);
        sqlx::query("DELETE FROM groups WHERE name = $1").bind(&group).execute(&pool).await.unwrap();
        sqlx::query("DELETE FROM users WHERE id = ANY($1)").bind(vec![al, bo]).execute(&pool).await.unwrap();
    }

    #[tokio::test]
    #[ignore]
    async fn an_account_vanishing_mid_handover_or_mid_kick_keeps_the_owner_and_does_not_deadlock() {
        use crate::auth::tests::{row, test_db};
        let pool = test_db().await;
        let wide = sqlx::postgres::PgPoolOptions::new().max_connections(4).connect(&std::env::var("TEST_DATABASE_URL").unwrap()).await.unwrap();
        let run = std::process::id();
        let al = row(&pool, &format!("van{run}-al"), Some("h")).await;
        for kicked in [false, true] {
            let group = format!("van{run}-{kicked}");
            let bo = row(&pool, &format!("van{run}-bo"), None).await;
            two_owner_group(&pool, &group, [al, bo]).await;
            hand_back(&pool, &group, bo).await;
            sqlx::query("WITH r AS (INSERT INTO roles (group_name, name, color, perms) VALUES ($1, 'mod', '#ffffff', 0) RETURNING id) INSERT INTO role_members (role_id, user_id) SELECT id, $2 FROM r")
                .bind(&group)
                .bind(bo)
                .execute(&pool)
                .await
                .unwrap();
            let mut tx = pool.begin().await.unwrap();
            sqlx::query("DELETE FROM memberships WHERE user_id = $1").bind(bo).execute(&mut *tx).await.unwrap();
            let acting = {
                let (db, group) = (wide.clone(), group.clone());
                tokio::spawn(async move {
                    if kicked {
                        return put_out(&db, &group, bo, Some(al)).await.map(|out| assert_eq!(out, Some((false, None)))).map_err(ApiError::from);
                    }
                    hand_over(&db, &group, al, (bo, "bo"), 5).await.map(|_| ())
                })
            };
            tokio::time::sleep(std::time::Duration::from_millis(400)).await;
            sqlx::query("DELETE FROM users WHERE id = $1").bind(bo).execute(&mut *tx).await.unwrap();
            sqlx::query("UPDATE memberships SET name = name WHERE user_id = $1").bind(al).execute(&mut *tx).await.unwrap();
            tx.commit().await.unwrap();
            let acted = acting.await.unwrap().map_err(|e| e.message().to_owned());
            assert_eq!(acted, if kicked { Ok(()) } else { Err("they are not in the group".to_owned()) });
            assert_eq!(owners_of(&pool, &group).await, 1);
            sqlx::query("DELETE FROM groups WHERE name = $1").bind(&group).execute(&pool).await.unwrap();
        }
        sqlx::query("DELETE FROM users WHERE id = $1").bind(al).execute(&pool).await.unwrap();
    }

    async fn waits_on(pool: &sqlx::PgPool, holder: i32) -> bool {
        for _ in 0..500 {
            if sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid)))").bind(holder).fetch_one(pool).await.unwrap() {
                return true;
            }
            tokio::time::sleep(std::time::Duration::from_millis(10)).await;
        }
        false
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore]
    async fn banning_and_joining_a_group_take_turns() {
        use crate::auth::tests::{row, test_db};
        use crate::auth::Account;
        use crate::shield_groups::{approve_core, approve_open, redeem_core, Fail, WrapsBody};
        let pool = test_db().await;
        let wide = sqlx::postgres::PgPoolOptions::new().max_connections(8).connect(&std::env::var("TEST_DATABASE_URL").unwrap()).await.unwrap();
        let s = crate::test_state(wide, crate::shield::Config::from_vars(|_| None)).await;
        let run = std::process::id();
        let mut people = Vec::new();
        for who in ["own", "new"] {
            let name = format!("btt{run}-{who}");
            people.push(Account { id: row(&pool, &name, Some("h")).await, name });
        }
        let [owner, comer] = <[Account; 2]>::try_from(people).ok().unwrap();
        let mut bad: Vec<String> = Vec::new();
        for (i, (way_in, first, automod)) in ["join", "invite", "request", "appeal"]
            .into_iter()
            .flat_map(|way| ["ban", "join"].map(|first| (way, first)))
            .flat_map(|(way, first)| [false, true].map(|automod| (way, first, automod)))
            .enumerate()
        {
            let case = format!("{way_in}, {first} first, automod {automod}");
            let group = format!("btt{run}-{i}");
            let sealed = matches!(way_in, "invite" | "request");
            sqlx::query("INSERT INTO groups (name, badge, color, public, shield_id, shield_epoch) VALUES ($1, 'BTT', '#5865f2', $2, $3, $4)")
                .bind(&group)
                .bind(!sealed)
                .bind(sealed.then(|| uuid::Uuid::from_u128(rand::random())))
                .bind(sealed.then_some(1))
                .execute(&pool)
                .await
                .unwrap();
            sqlx::query("INSERT INTO memberships (name, group_name, user_id, owner) VALUES ($1, $2, $3, true)").bind(&owner.name).bind(&group).bind(owner.id).execute(&pool).await.unwrap();
            let code = format!("{:022}", u64::from(run) * 100 + i as u64);
            if way_in == "invite" {
                sqlx::query("INSERT INTO group_invites (code, group_name, created_by) VALUES ($1, $2, $3)").bind(&code).bind(&group).bind(owner.id).execute(&pool).await.unwrap();
            }
            if matches!(way_in, "request" | "appeal") {
                sqlx::query("INSERT INTO group_join_requests (group_name, user_id, ip_banned) VALUES ($1, $2, $3)").bind(&group).bind(comer.id).bind(!sealed).execute(&pool).await.unwrap();
            }
            let mut held_open = pool.begin().await.unwrap();
            let holder: i32 = sqlx::query_scalar("SELECT pg_backend_pid()").fetch_one(&mut *held_open).await.unwrap();
            let hold = match first {
                "ban" => "INSERT INTO bans (group_name, user_id) SELECT $1, id FROM users WHERE id = $2",
                _ => "INSERT INTO memberships (name, group_name, user_id) SELECT name, $1, id FROM users WHERE id = $2",
            };
            sqlx::query(hold).bind(&group).bind(comer.id).execute(&mut *held_open).await.unwrap();
            let banning = {
                let (s, group, owner, comer) = (s.clone(), group.clone(), owner.clone(), comer.clone());
                async move {
                    if automod {
                        return put_ban(&s.db, &s.redis, &group, (comer.id, &comer.name), None, "automod").await.map(|done| assert!(done)).map_err(ApiError::from);
                    }
                    ban(State(s), Path(group), Me(Some(owner)), Ok(Json(BanIn { name: comer.name, reason: String::new(), turn: None }))).await.map(|_| ())
                }
            };
            let joining = {
                let (s, group, owner, comer) = (s.clone(), group.clone(), owner.clone(), comer.clone());
                async move {
                    let done = match way_in {
                        "join" => return groups::join(State(s), Path(group), Me(Some(comer)), HeaderMap::new()).await.map(|_| ()),
                        "invite" => redeem_core(&s.db, &code, &comer, "?", 500).await.map(|_| ()),
                        "request" => approve_core(&s.db, &group, owner.id, &comer.name, &WrapsBody { wraps: Vec::new() }, 500).await.map(|_| ()),
                        _ => approve_open(&s.db, &group, owner.id, &comer.name).await.map(|_| ()),
                    };
                    done.map_err(|e| match e {
                        Fail::Api(e) => e,
                        Fail::No(r) => panic!("{r:?}"),
                    })
                }
            };
            let (banned_now, joined) = if first == "ban" {
                let banning = tokio::spawn(banning);
                assert!(waits_on(&pool, holder).await, "{case}: the ban is about to be written");
                let joining = tokio::spawn(joining);
                tokio::time::sleep(std::time::Duration::from_millis(400)).await;
                held_open.rollback().await.unwrap();
                (banning.await.unwrap(), joining.await.unwrap())
            } else {
                let joining = tokio::spawn(joining);
                assert!(waits_on(&pool, holder).await, "{case}: the join is about to be written");
                let banning = tokio::spawn(banning);
                tokio::time::sleep(std::time::Duration::from_millis(400)).await;
                held_open.rollback().await.unwrap();
                (banning.await.unwrap(), joining.await.unwrap())
            };
            let banned_now = banned_now.map_err(|e| e.message().to_owned());
            let joined = joined.map_err(|e| (e.status(), e.message().to_owned()));
            let words = if matches!(way_in, "join" | "invite") { "you are banned" } else { "they are banned" };
            let fits = if first == "ban" { Err((StatusCode::FORBIDDEN, words.to_owned())) } else { Ok(()) };
            let left: i64 = sqlx::query_scalar("SELECT count(*) FROM group_join_requests WHERE group_name = $1").bind(&group).fetch_one(&pool).await.unwrap();
            let (on_the_list, member) = (banned(&pool, comer.id, &group).await.unwrap(), groups::member(&pool, comer.id, &group).await.unwrap());
            if banned_now != Ok(()) || joined != fits || left != 0 || !on_the_list || member {
                bad.push(format!("{case}: ban {banned_now:?}, join {joined:?}, {left} requests, banned {on_the_list}, member {member}"));
            }
            sqlx::query("DELETE FROM groups WHERE name = $1").bind(&group).execute(&pool).await.unwrap();
        }
        sqlx::query("DELETE FROM users WHERE id = ANY($1)").bind(vec![owner.id, comer.id]).execute(&pool).await.unwrap();
        assert!(bad.is_empty(), "{bad:#?}");
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore]
    async fn banning_someone_who_is_renaming_does_not_deadlock() {
        use crate::auth::tests::{row, test_db};
        let pool = test_db().await;
        let wide = sqlx::postgres::PgPoolOptions::new().max_connections(4).connect(&std::env::var("TEST_DATABASE_URL").unwrap()).await.unwrap();
        let s = crate::test_state(wide, crate::shield::Config::from_vars(|_| None)).await;
        let run = std::process::id();
        let group = format!("brn{run}");
        let name = format!("brn{run}-al");
        let al = row(&pool, &name, Some("h")).await;
        let bo = row(&pool, &format!("brn{run}-bo"), Some("h")).await;
        two_owner_group(&pool, &group, [al, bo]).await;
        hand_back(&pool, &group, al).await;
        let mut renaming = pool.begin().await.unwrap();
        let holder: i32 = sqlx::query_scalar("SELECT pg_backend_pid() FROM users WHERE id = $1 FOR UPDATE").bind(al).fetch_one(&mut *renaming).await.unwrap();
        let banning = {
            let (s, group, name) = (s.clone(), group.clone(), name.clone());
            tokio::spawn(async move { put_ban(&s.db, &s.redis, &group, (al, &name), Some(bo), "").await })
        };
        assert!(waits_on(&pool, holder).await);
        let renamed = sqlx::query("UPDATE users SET name = $2 WHERE id = $1").bind(al).bind(format!("{name}2")).execute(&mut *renaming).await.map(|_| ());
        let kept = renaming.commit().await;
        let done = banning.await.unwrap();
        let after = (banned(&pool, al, &group).await.unwrap(), groups::member(&pool, al, &group).await.unwrap());
        sqlx::query("DELETE FROM groups WHERE name = $1").bind(&group).execute(&pool).await.unwrap();
        sqlx::query("DELETE FROM users WHERE id = ANY($1)").bind(vec![al, bo]).execute(&pool).await.unwrap();
        assert!(renamed.is_ok() && kept.is_ok(), "{renamed:?}");
        assert!(matches!(done, Ok(true)), "{done:?}");
        assert_eq!(after, (true, false));
    }
}
