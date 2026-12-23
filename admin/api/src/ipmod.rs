use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};

use axum::extract::{Path, Query, Request, State};
use axum::http::{header, HeaderMap, HeaderValue, StatusCode};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use axum::Json;
use chrono::{DateTime, Utc};
use serde::Deserialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use sqlx::Row as _;
use uuid::Uuid;

use crate::accounts::Level;
use crate::audit::line;
use crate::cap::unlogged;
use crate::shared::{holder, no_access, signed_out};
use crate::stats_github::Ticket;
use crate::{private, App, Refusal};

pub(crate) const CHANNEL: &str = "mod:allow";
pub(crate) const WRITES_PER_MINUTE: i64 = 30;
pub(crate) const MIN_V4: u8 = 16;
pub(crate) const MIN_V6: u8 = 32;
pub(crate) const VIEW_ONLY: &str = "view only";
pub(crate) const BAD_CIDR: &str = "not an ip or cidr";
pub(crate) const TOO_WIDE: &str = "range too wide";
pub(crate) const NO_USER: &str = "no such user";
pub(crate) const NEEDED: &str = "ip, cidr or account needed";
pub(crate) const ALREADY: &str = "already allowed";
pub(crate) const NOT_FOUND: &str = "not found";
pub(crate) const LIFTED: &str = "already lifted";
pub(crate) const TOO_MANY: &str = "too many changes, wait a bit";
pub(crate) const TICKET_PREFIX: &str = "stats-gh.";
pub(crate) const CALL_HEADER: &str = "x-stats-ticket-call";
const MAX_CALL_BODY: usize = 16 * 1024;
pub(crate) const TICKETS_PER_MINUTE: i64 = 240;
const MAX_NOTE: usize = 200;
const MAX_QUERY: usize = 64;
const SHOWN: i64 = 200;
const ALLOW_SHOWN: i64 = 500;

pub(crate) fn allowed(level: Level, write: bool) -> Result<(), Refusal> {
    match (level, write) {
        (Level::None, _) => Err(no_access()),
        (Level::View, true) => Err(Refusal(StatusCode::FORBIDDEN, VIEW_ONLY, "edit")),
        _ => Ok(()),
    }
}

fn bearer(headers: &HeaderMap) -> Option<&str> {
    headers.get(header::AUTHORIZATION)?.to_str().ok()?.strip_prefix("Bearer ").map(str::trim).filter(|t| !t.is_empty())
}

pub(crate) fn writes_key(id: Uuid) -> String {
    format!("adminsite:modwrites:{id}")
}

pub(crate) fn github_writes_key(id: u64) -> String {
    format!("adminsite:modwrites:gh:{id}")
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Mark {
    Account(Uuid),
    GitHub(u64),
}

#[derive(Debug)]
pub(crate) struct Caller {
    pub(crate) username: String,
    pub(crate) stats: Level,
    pub(crate) mark: Mark,
}

pub(crate) fn call_of(method: &str, path: &str, body: &[u8]) -> String {
    format!("{method} {path} {:x}", Sha256::digest(body))
}

pub(crate) async fn bind_call(req: Request, next: Next) -> Response {
    let (mut parts, body) = req.into_parts();
    parts.headers.remove(CALL_HEADER);
    if !bearer(&parts.headers).is_some_and(|t| t.starts_with(TICKET_PREFIX)) {
        return next.run(Request::from_parts(parts, body)).await;
    }
    let Ok(raw) = axum::body::to_bytes(body, MAX_CALL_BODY).await else {
        return Refusal(StatusCode::PAYLOAD_TOO_LARGE, "too big", "body").into_response();
    };
    let Ok(call) = HeaderValue::from_str(&call_of(parts.method.as_str(), parts.uri.path(), &raw)) else {
        return signed_out().into_response();
    };
    parts.headers.insert(CALL_HEADER, call);
    next.run(Request::from_parts(parts, axum::body::Body::from(raw))).await
}

async fn by_ticket(app: &App, headers: &HeaderMap, ticket: &str) -> Result<Caller, Refusal> {
    if ticket.len() != 64 || !ticket.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err(signed_out());
    }
    let Some(asked) = headers.get(CALL_HEADER).and_then(|v| v.to_str().ok()) else { return Err(signed_out()) };
    if app.kv.bump(&format!("adminsite:modtickets:{}", crate::auth::counted_ip(headers)), 60).await? > TICKETS_PER_MINUTE {
        return Err(Refusal(StatusCode::TOO_MANY_REQUESTS, TOO_MANY, "retry"));
    }
    match app.stats_github.redeem(ticket).await {
        Ticket::Held { call, .. } if call != asked => Err(signed_out()),
        Ticket::Held { id, .. } if !app.github.cfg.allows(id) => Err(no_access()),
        Ticket::Held { id, login, .. } => Ok(Caller { username: format!("gh:{login}"), stats: Level::Edit, mark: Mark::GitHub(id) }),
        Ticket::Refused => Err(signed_out()),
        Ticket::Down => Err(Refusal(StatusCode::SERVICE_UNAVAILABLE, "stats didn't answer", "retry")),
    }
}

async fn caller(app: &App, headers: &HeaderMap, write: bool) -> Result<Caller, Refusal> {
    let Some(token) = bearer(headers) else { return Err(signed_out()) };
    let who = match token.strip_prefix(TICKET_PREFIX) {
        Some(ticket) => by_ticket(app, headers, ticket).await?,
        None => {
            let row = holder(app, token).await?;
            Caller { username: row.username, stats: row.stats, mark: Mark::Account(row.id) }
        }
    };
    allowed(who.stats, write)?;
    let key = match who.mark {
        Mark::Account(id) => writes_key(id),
        Mark::GitHub(id) => github_writes_key(id),
    };
    if write && app.kv.bump(&key, 60).await? > WRITES_PER_MINUTE {
        return Err(Refusal(StatusCode::TOO_MANY_REQUESTS, TOO_MANY, "retry"));
    }
    Ok(who)
}

fn masked4(a: Ipv4Addr, bits: u8) -> Ipv4Addr {
    Ipv4Addr::from(u32::from(a) & u32::MAX.checked_shl(32 - u32::from(bits)).unwrap_or(0))
}

fn masked6(a: Ipv6Addr, bits: u8) -> Ipv6Addr {
    Ipv6Addr::from(u128::from(a) & u128::MAX.checked_shl(128 - u32::from(bits)).unwrap_or(0))
}

pub(crate) fn cidr(raw: &str) -> Result<String, &'static str> {
    let raw = raw.trim();
    let (addr, prefix) = match raw.split_once('/') {
        Some((a, p)) => (a, Some(p)),
        None => (raw, None),
    };
    let ip: IpAddr = addr.parse().map_err(|_| BAD_CIDR)?;
    let bits = match prefix {
        None => None,
        Some(p) if (1..=3).contains(&p.len()) && p.bytes().all(|b| b.is_ascii_digit()) => Some(p.parse::<u8>().map_err(|_| BAD_CIDR)?),
        Some(_) => return Err(BAD_CIDR),
    };
    let ip = match (ip, bits) {
        (IpAddr::V6(v6), None) => v6.to_ipv4_mapped().map(IpAddr::V4).unwrap_or(IpAddr::V6(v6)),
        (IpAddr::V6(v6), Some(b)) if b >= 96 => match v6.to_ipv4_mapped() {
            Some(v4) => return cidr(&format!("{v4}/{}", b - 96)),
            None => IpAddr::V6(v6),
        },
        (ip, _) => ip,
    };
    let (max, min) = if ip.is_ipv4() { (32, MIN_V4) } else { (128, MIN_V6) };
    let bits = bits.unwrap_or(max);
    if bits > max {
        return Err(BAD_CIDR);
    }
    if bits < min {
        return Err(TOO_WIDE);
    }
    let net = match ip {
        IpAddr::V4(a) => IpAddr::V4(masked4(a, bits)),
        IpAddr::V6(a) => IpAddr::V6(masked6(a, bits)),
    };
    Ok(format!("{net}/{bits}"))
}

#[derive(Debug, PartialEq, Eq)]
pub(crate) enum Who {
    Id(Uuid),
    Name(String),
}

#[derive(Debug, PartialEq, Eq)]
pub(crate) enum Target {
    Net(String),
    User(Who),
}

pub(crate) fn looks_like_ip(raw: &str) -> bool {
    raw.contains(['.', ':', '/']) && raw.chars().all(|c| c.is_ascii_hexdigit() || matches!(c, '.' | ':' | '/'))
}

pub(crate) fn who(raw: &str) -> Result<Who, &'static str> {
    let raw = raw.trim();
    if raw.is_empty() {
        return Err(NEEDED);
    }
    if let Ok(id) = Uuid::parse_str(raw) {
        return Ok(Who::Id(id));
    }
    let name = raw.strip_prefix('@').unwrap_or(raw).to_lowercase();
    let ok = (1..=32).contains(&name.len()) && name.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_' || b == b'-');
    if ok {
        Ok(Who::Name(name))
    } else {
        Err(NO_USER)
    }
}

#[derive(Deserialize, Default)]
pub(crate) struct AllowBody {
    #[serde(default)]
    entry: Option<String>,
    #[serde(default)]
    cidr: Option<String>,
    #[serde(default)]
    user: Option<String>,
    #[serde(default)]
    note: Option<String>,
}

#[cfg(test)]
pub(crate) fn allow_body(entry: Option<&str>, cidr: Option<&str>, user: Option<&str>, note: Option<&str>) -> AllowBody {
    AllowBody { entry: entry.map(str::to_owned), cidr: cidr.map(str::to_owned), user: user.map(str::to_owned), note: note.map(str::to_owned) }
}

fn filled(v: &Option<String>) -> Option<&str> {
    v.as_deref().map(str::trim).filter(|s| !s.is_empty())
}

pub(crate) fn target(body: &AllowBody) -> Result<Target, &'static str> {
    match (filled(&body.entry), filled(&body.cidr), filled(&body.user)) {
        (Some(e), None, None) if looks_like_ip(e) => cidr(e).map(Target::Net),
        (Some(e), None, None) => who(e).map(Target::User),
        (None, Some(c), None) => cidr(c).map(Target::Net),
        (None, None, Some(u)) => who(u).map(Target::User),
        _ => Err(NEEDED),
    }
}

pub(crate) fn clean_note(raw: Option<&str>) -> String {
    raw.unwrap_or("").chars().map(|c| if c.is_control() { ' ' } else { c }).collect::<String>().trim().chars().take(MAX_NOTE).collect()
}

fn bad(why: &'static str) -> Refusal {
    match why {
        NO_USER => Refusal(StatusCode::NOT_FOUND, why, "entry"),
        _ => Refusal(StatusCode::BAD_REQUEST, why, "entry"),
    }
}

async fn resolve(app: &App, who: &Who) -> Result<(Uuid, String), Refusal> {
    let row = match who {
        Who::Id(id) => sqlx::query("SELECT id, name FROM users WHERE id = $1").bind(id).fetch_optional(&app.db).await?,
        Who::Name(name) => sqlx::query("SELECT id, name FROM users WHERE name = $1").bind(name).fetch_optional(&app.db).await?,
    };
    row.map(|r| (r.get("id"), r.get("name"))).ok_or_else(|| bad(NO_USER))
}

async fn publish(app: &App, what: &'static str) {
    let mut redis = app.redis.clone();
    tokio::spawn(async move {
        let sent = tokio::time::timeout(std::time::Duration::from_secs(3), redis::cmd("PUBLISH").arg(CHANNEL).arg(what).query_async::<i64>(&mut redis)).await;
        match sent {
            Ok(Ok(_)) => {}
            Ok(Err(e)) => log::warn!("could not publish {CHANNEL}: {e}; the api reloads within 60 s"),
            Err(_) => log::warn!("publishing {CHANNEL} timed out; the api reloads within 60 s"),
        }
    });
}

fn stamp(entry: &mut Value, row: &Caller) {
    entry["site"] = json!("stats");
    match row.mark {
        Mark::Account(id) => entry["account_id"] = json!(id),
        Mark::GitHub(id) => entry["github_id"] = json!(id),
    }
}

pub(crate) async fn summary(State(app): State<App>, headers: HeaderMap) -> Result<Response, Refusal> {
    let row = caller(&app, &headers, false).await?;
    let counts = sqlx::query("SELECT (SELECT count(*) FROM ip_allow WHERE revoked_at IS NULL) AS allow, (SELECT count(*) FROM group_ip_bans WHERE lifted_at IS NULL AND expires_at > now()) AS bans")
        .fetch_one(&app.db)
        .await?;
    let blocks = sqlx::query(
        "SELECT kind, provider, count(*) FILTER (WHERE at > now() - interval '24 hours') AS day, count(*) AS week
         FROM ip_block_log WHERE at > now() - interval '7 days' GROUP BY kind, provider ORDER BY week DESC, kind, provider",
    )
    .fetch_all(&app.db)
    .await?;
    let blocks: Vec<Value> = blocks
        .iter()
        .map(|r| json!({ "kind": r.get::<String, _>("kind"), "provider": r.get::<Option<String>, _>("provider"), "day": r.get::<i64, _>("day"), "week": r.get::<i64, _>("week") }))
        .collect();
    let body = json!({
        "allow": counts.get::<i64, _>("allow"),
        "ip_bans": counts.get::<i64, _>("bans"),
        "blocks": blocks,
        "level": row.stats,
        "username": row.username,
    });
    Ok(private(Json(body).into_response()))
}

fn allow_row(r: &sqlx::postgres::PgRow) -> Value {
    json!({
        "id": r.get::<i64, _>("id"),
        "cidr": r.get::<Option<String>, _>("cidr"),
        "user_id": r.get::<Option<Uuid>, _>("user_id"),
        "user": r.get::<Option<String>, _>("user_name"),
        "note": r.get::<String, _>("note"),
        "added_by": r.get::<String, _>("added_by"),
        "added_at": r.get::<DateTime<Utc>, _>("added_at"),
    })
}

pub(crate) async fn allow_list(State(app): State<App>, headers: HeaderMap) -> Result<Response, Refusal> {
    caller(&app, &headers, false).await?;
    let rows = sqlx::query(
        "SELECT a.id, a.cidr::text AS cidr, a.user_id, s.name AS user_name, a.note, a.added_by, a.added_at
         FROM ip_allow a LEFT JOIN users s ON s.id = a.user_id
         WHERE a.revoked_at IS NULL ORDER BY a.added_at DESC, a.id DESC LIMIT $1",
    )
    .bind(ALLOW_SHOWN)
    .fetch_all(&app.db)
    .await?;
    Ok(private(Json(json!({ "rows": rows.iter().map(allow_row).collect::<Vec<_>>() })).into_response()))
}

pub(crate) async fn allow_add(State(app): State<App>, headers: HeaderMap, body: Option<Json<AllowBody>>) -> Result<Response, Refusal> {
    let row = caller(&app, &headers, true).await?;
    let Some(Json(body)) = body else { return Err(bad(NEEDED)) };
    let target = target(&body).map_err(bad)?;
    let note = clean_note(body.note.as_deref());
    let (net, user) = match &target {
        Target::Net(n) => (Some(n.clone()), None),
        Target::User(w) => (None, Some(resolve(&app, w).await?)),
    };
    let user_id = user.as_ref().map(|u| u.0);
    let mut tx = app.rw.begin().await?;
    let dupe = sqlx::query_scalar::<_, i64>("SELECT id FROM ip_allow WHERE revoked_at IS NULL AND (cidr = $1::cidr OR user_id = $2) LIMIT 1")
        .bind(&net)
        .bind(user_id)
        .fetch_optional(&mut *tx)
        .await?;
    if dupe.is_some() {
        return Err(Refusal(StatusCode::CONFLICT, ALREADY, "entry"));
    }
    let made = sqlx::query("INSERT INTO ip_allow (cidr, user_id, note, added_by) VALUES ($1::cidr, $2, $3, $4) RETURNING id, cidr::text AS cidr, added_at")
        .bind(&net)
        .bind(user_id)
        .bind(&note)
        .bind(&row.username)
        .fetch_one(&mut *tx)
        .await?;
    let id: i64 = made.get("id");
    let cidr: Option<String> = made.get("cidr");
    let mut entry = line(&row.username, &headers, "mod.allow.add");
    stamp(&mut entry, &row);
    entry["id"] = json!(id);
    entry["cidr"] = json!(cidr);
    entry["target_id"] = json!(user_id);
    entry["target_name"] = json!(user.as_ref().map(|u| u.1.clone()));
    entry["note"] = json!(note);
    if let Err(e) = app.audit.write(&entry).await {
        log::error!("audit: could not write {entry}, so the allow entry is not added: {e}");
        return Err(unlogged());
    }
    tx.commit().await?;
    publish(&app, "allow").await;
    let out = json!({
        "id": id,
        "cidr": cidr,
        "user_id": user_id,
        "user": user.map(|u| u.1),
        "note": note,
        "added_by": row.username,
        "added_at": made.get::<DateTime<Utc>, _>("added_at"),
    });
    Ok(private((StatusCode::CREATED, Json(out)).into_response()))
}

pub(crate) async fn allow_remove(State(app): State<App>, headers: HeaderMap, Path(id): Path<i64>) -> Result<Response, Refusal> {
    let row = caller(&app, &headers, true).await?;
    let mut tx = app.rw.begin().await?;
    let Some(gone) = sqlx::query("UPDATE ip_allow SET revoked_at = now(), revoked_by = $2 WHERE id = $1 AND revoked_at IS NULL RETURNING cidr::text AS cidr, user_id")
        .bind(id)
        .bind(&row.username)
        .fetch_optional(&mut *tx)
        .await?
    else {
        return Err(Refusal(StatusCode::NOT_FOUND, NOT_FOUND, "id"));
    };
    let mut entry = line(&row.username, &headers, "mod.allow.remove");
    stamp(&mut entry, &row);
    entry["id"] = json!(id);
    entry["cidr"] = json!(gone.get::<Option<String>, _>("cidr"));
    entry["target_id"] = json!(gone.get::<Option<Uuid>, _>("user_id"));
    if let Err(e) = app.audit.write(&entry).await {
        log::error!("audit: could not write {entry}, so the allow entry stays: {e}");
        return Err(unlogged());
    }
    tx.commit().await?;
    publish(&app, "allow").await;
    Ok(private(Json(json!({ "id": id, "removed": true })).into_response()))
}

pub(crate) fn search(raw: Option<&str>) -> Option<String> {
    let q: String = raw.unwrap_or("").trim().to_lowercase().chars().filter(|c| !c.is_control()).take(MAX_QUERY).collect();
    (!q.is_empty()).then_some(q)
}

fn like(q: &str) -> String {
    q.replace('\\', "\\\\").replace('%', "\\%").replace('_', "\\_")
}

#[derive(Deserialize, Default)]
pub(crate) struct BanQuery {
    #[serde(default)]
    q: Option<String>,
}

pub(crate) async fn ip_bans(State(app): State<App>, headers: HeaderMap, Query(query): Query<BanQuery>) -> Result<Response, Refusal> {
    caller(&app, &headers, false).await?;
    let q = search(query.q.as_deref());
    let pattern = q.as_deref().map(|q| format!("%{}%", like(q)));
    let prefix = q.as_deref().map(|q| format!("{}%", like(q)));
    let rows = sqlx::query(
        "SELECT b.id, b.group_name, b.user_id, s.name AS user_name, left(b.net_hash, 8) AS net, b.banned_at, b.expires_at, b.lifted_at, b.lifted_by,
                CASE WHEN b.lifted_at IS NOT NULL THEN 'lifted' WHEN b.expires_at <= now() THEN 'expired' ELSE 'active' END AS status
         FROM group_ip_bans b LEFT JOIN users s ON s.id = b.user_id
         WHERE $1::text IS NULL OR b.group_name ILIKE $1 OR s.name ILIKE $1 OR b.net_hash LIKE $2
         ORDER BY (b.lifted_at IS NULL AND b.expires_at > now()) DESC, b.banned_at DESC, b.id DESC LIMIT $3",
    )
    .bind(&pattern)
    .bind(&prefix)
    .bind(SHOWN)
    .fetch_all(&app.db)
    .await?;
    let rows: Vec<Value> = rows
        .iter()
        .map(|r| {
            json!({
                "id": r.get::<i64, _>("id"),
                "group": r.get::<String, _>("group_name"),
                "user_id": r.get::<Uuid, _>("user_id"),
                "user": r.get::<Option<String>, _>("user_name"),
                "net": r.get::<String, _>("net"),
                "banned_at": r.get::<DateTime<Utc>, _>("banned_at"),
                "expires_at": r.get::<DateTime<Utc>, _>("expires_at"),
                "lifted_at": r.get::<Option<DateTime<Utc>>, _>("lifted_at"),
                "lifted_by": r.get::<Option<String>, _>("lifted_by"),
                "status": r.get::<String, _>("status"),
            })
        })
        .collect();
    Ok(private(Json(json!({ "rows": rows, "q": q })).into_response()))
}

pub(crate) async fn ip_ban_lift(State(app): State<App>, headers: HeaderMap, Path(id): Path<i64>) -> Result<Response, Refusal> {
    let row = caller(&app, &headers, true).await?;
    let mut tx = app.rw.begin().await?;
    let lifted = sqlx::query("UPDATE group_ip_bans SET lifted_at = now(), lifted_by = $2 WHERE id = $1 AND lifted_at IS NULL RETURNING group_name, user_id")
        .bind(id)
        .bind(&row.username)
        .fetch_optional(&mut *tx)
        .await?;
    let Some(lifted) = lifted else {
        let known = sqlx::query_scalar::<_, i64>("SELECT id FROM group_ip_bans WHERE id = $1").bind(id).fetch_optional(&app.db).await?;
        return Err(match known {
            Some(_) => Refusal(StatusCode::CONFLICT, LIFTED, "id"),
            None => Refusal(StatusCode::NOT_FOUND, NOT_FOUND, "id"),
        });
    };
    let group: String = lifted.get("group_name");
    let user: Uuid = lifted.get("user_id");
    let mut entry = line(&row.username, &headers, "mod.ip_ban.lift");
    stamp(&mut entry, &row);
    entry["id"] = json!(id);
    entry["group"] = json!(group);
    entry["target_id"] = json!(user);
    if let Err(e) = app.audit.write(&entry).await {
        log::error!("audit: could not write {entry}, so the ip ban stays: {e}");
        return Err(unlogged());
    }
    tx.commit().await?;
    publish(&app, "ip_ban").await;
    Ok(private(Json(json!({ "id": id, "group": group, "lifted": true })).into_response()))
}

pub(crate) fn since_hours(raw: Option<&str>) -> Result<i32, Refusal> {
    match raw.map(str::trim).filter(|s| !s.is_empty()) {
        None | Some("7d") => Ok(168),
        Some("1h") => Ok(1),
        Some("24h") => Ok(24),
        Some("30d") => Ok(720),
        Some(_) => Err(Refusal(StatusCode::BAD_REQUEST, "since is 1h, 24h, 7d or 30d", "since")),
    }
}

pub(crate) fn kind_filter(raw: Option<&str>) -> Result<Option<String>, Refusal> {
    match raw.map(str::trim).filter(|s| !s.is_empty()) {
        None => Ok(None),
        Some(k) if k.len() <= 40 && k.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_' || b == b'-') => Ok(Some(k.to_owned())),
        Some(_) => Err(Refusal(StatusCode::BAD_REQUEST, "unknown kind", "kind")),
    }
}

#[derive(Deserialize, Default)]
pub(crate) struct BlockQuery {
    #[serde(default)]
    kind: Option<String>,
    #[serde(default)]
    since: Option<String>,
}

pub(crate) async fn blocks(State(app): State<App>, headers: HeaderMap, Query(query): Query<BlockQuery>) -> Result<Response, Refusal> {
    caller(&app, &headers, false).await?;
    let kind = kind_filter(query.kind.as_deref())?;
    let hours = since_hours(query.since.as_deref())?;
    let rows = sqlx::query(
        "SELECT l.id, l.at, l.kind, l.provider, l.route, l.group_name, left(l.net_hash, 8) AS net, l.user_id, s.name AS user_name
         FROM ip_block_log l LEFT JOIN users s ON s.id = l.user_id
         WHERE ($1::text IS NULL OR l.kind = $1) AND l.at > now() - ($2::int * interval '1 hour')
         ORDER BY l.at DESC, l.id DESC LIMIT $3",
    )
    .bind(&kind)
    .bind(hours)
    .bind(SHOWN)
    .fetch_all(&app.db)
    .await?;
    let rows: Vec<Value> = rows
        .iter()
        .map(|r| {
            json!({
                "id": r.get::<i64, _>("id"),
                "at": r.get::<DateTime<Utc>, _>("at"),
                "kind": r.get::<String, _>("kind"),
                "provider": r.get::<Option<String>, _>("provider"),
                "route": r.get::<String, _>("route"),
                "group": r.get::<Option<String>, _>("group_name"),
                "net": r.get::<Option<String>, _>("net"),
                "user_id": r.get::<Option<Uuid>, _>("user_id"),
                "user": r.get::<Option<String>, _>("user_name"),
            })
        })
        .collect();
    Ok(private(Json(json!({ "rows": rows, "kind": kind, "since_hours": hours })).into_response()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::accounts::tests::{add, owner};
    use crate::test_app;

    fn bearing(token: &str) -> HeaderMap {
        let mut h = HeaderMap::new();
        h.insert(header::AUTHORIZATION, format!("Bearer {token}").parse().unwrap());
        h.insert("x-forwarded-for", "198.51.100.40".parse().unwrap());
        h
    }

    async fn token_for(app: &App, name: &str, stats: Level) -> String {
        let billy = owner(app).await;
        let (id, _) = add(app, &billy, name, Some(&format!("{name}-password-1")), Level::None, stats).await.unwrap();
        crate::auth::open_shared(app, id, 0).await.unwrap()
    }

    #[test]
    fn levels_none_is_refused_view_reads_and_edit_writes() {
        assert_eq!(allowed(Level::None, false).unwrap_err().0, StatusCode::FORBIDDEN);
        assert_eq!(allowed(Level::None, true).unwrap_err().0, StatusCode::FORBIDDEN);
        assert!(allowed(Level::View, false).is_ok());
        let err = allowed(Level::View, true).unwrap_err();
        assert_eq!((err.0, err.1), (StatusCode::FORBIDDEN, VIEW_ONLY));
        assert!(allowed(Level::Edit, false).is_ok());
        assert!(allowed(Level::Edit, true).is_ok());
    }

    #[tokio::test]
    async fn the_routes_check_the_shared_token_and_its_stats_level() {
        let (app, dir) = test_app();
        let viewer = token_for(&app, "pl-mod-view", Level::View).await;
        let editor = token_for(&app, "pl-mod-edit", Level::Edit).await;
        let nobody = token_for(&app, "pl-mod-none", Level::None).await;

        let err = summary(State(app.clone()), HeaderMap::new()).await.unwrap_err();
        assert_eq!(err.0, StatusCode::UNAUTHORIZED, "no token");
        let err = summary(State(app.clone()), bearing(&crate::github::random_hex())).await.unwrap_err();
        assert_eq!(err.0, StatusCode::UNAUTHORIZED, "a token admin does not hold");
        let err = summary(State(app.clone()), bearing(&nobody)).await.unwrap_err();
        assert_eq!(err.0, StatusCode::UNAUTHORIZED, "stats none holds no stats session");

        let err = summary(State(app.clone()), bearing(&viewer)).await.unwrap_err();
        assert_eq!(err.0, StatusCode::SERVICE_UNAVAILABLE, "view reads: past the gate, it reached the (absent) database");
        let add_one = |t: &str| allow_add(State(app.clone()), bearing(t), Some(Json(allow_body(Some("203.0.113.9"), None, None, Some("office")))));
        let err = add_one(&viewer).await.unwrap_err();
        assert_eq!((err.0, err.1), (StatusCode::FORBIDDEN, VIEW_ONLY), "view can't write");
        let err = allow_remove(State(app.clone()), bearing(&viewer), Path(1)).await.unwrap_err();
        assert_eq!((err.0, err.1), (StatusCode::FORBIDDEN, VIEW_ONLY));
        let err = ip_ban_lift(State(app.clone()), bearing(&viewer), Path(1)).await.unwrap_err();
        assert_eq!((err.0, err.1), (StatusCode::FORBIDDEN, VIEW_ONLY));

        let err = add_one(&editor).await.unwrap_err();
        assert_eq!(err.0, StatusCode::SERVICE_UNAVAILABLE, "edit writes: past the gate, it reached the (absent) database");
        let err = allow_add(State(app.clone()), bearing(&editor), Some(Json(allow_body(Some("10.0.0.0/8"), None, None, None)))).await.unwrap_err();
        assert_eq!((err.0, err.1), (StatusCode::BAD_REQUEST, TOO_WIDE), "checked before the database");
        assert!(app.audit.find(&crate::audit::Filter::default()).await.unwrap().rows.iter().all(|l| !l["action"].as_str().unwrap().starts_with("mod.")), "nothing written, nothing logged");
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[tokio::test]
    async fn writes_are_limited_per_account() {
        let (app, dir) = test_app();
        let editor = token_for(&app, "pl-mod-busy", Level::Edit).await;
        let id = app.accounts.by_name("pl-mod-busy").await.unwrap().unwrap().id;
        for _ in 0..WRITES_PER_MINUTE - 1 {
            app.kv.bump(&writes_key(id), 60).await.unwrap();
        }
        for _ in 0..3 {
            assert_eq!(caller(&app, &bearing(&editor), false).await.unwrap().username, "pl-mod-busy", "reads are not counted");
        }
        assert!(caller(&app, &bearing(&editor), true).await.is_ok(), "the last write of the minute");
        let err = allow_remove(State(app.clone()), bearing(&editor), Path(7)).await.unwrap_err();
        assert_eq!((err.0, err.1), (StatusCode::TOO_MANY_REQUESTS, TOO_MANY));
        let err = ip_ban_lift(State(app.clone()), bearing(&editor), Path(7)).await.unwrap_err();
        assert_eq!(err.0, StatusCode::TOO_MANY_REQUESTS, "one budget for every write");
        std::fs::remove_dir_all(dir).unwrap();
    }

    type Held = std::sync::Arc<std::sync::Mutex<std::collections::HashMap<String, Value>>>;

    async fn fake_monitor(token: &'static str, held: Held) -> String {
        let route = move |h: HeaderMap, body: axum::body::Bytes| {
            let held = held.clone();
            async move {
                if h.get(header::AUTHORIZATION).and_then(|v| v.to_str().ok()) != Some(&format!("Bearer {token}")) {
                    return (StatusCode::UNAUTHORIZED, Json(json!({ "error": "token refused" }))).into_response();
                }
                let v: Value = serde_json::from_slice(&body).unwrap_or(Value::Null);
                match held.lock().unwrap().remove(v["ticket"].as_str().unwrap_or("")) {
                    Some(answer) => Json(answer).into_response(),
                    None => (StatusCode::UNAUTHORIZED, Json(json!({ "error": "signed out" }))).into_response(),
                }
            }
        };
        let monitor = axum::Router::new().route("/github-ticket", axum::routing::post(route));
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move { axum::serve(listener, monitor).await.unwrap() });
        format!("http://{addr}/github-ids")
    }

    async fn served(app: App) -> String {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let router = crate::router(app);
        tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
        format!("http://{addr}")
    }

    fn ticket(held: &Held, id: u64, login: &str, call: String) -> String {
        let t = crate::github::random_hex();
        held.lock().unwrap().insert(t.clone(), json!({ "id": id, "login": login, "call": call, "level": "edit" }));
        format!("{TICKET_PREFIX}{t}")
    }

    async fn error_of(res: reqwest::Response) -> (u16, String) {
        let status = res.status().as_u16();
        (status, res.json::<Value>().await.unwrap()["error"].as_str().unwrap_or("").to_owned())
    }

    #[tokio::test]
    async fn a_stats_github_ticket_is_redeemed_with_the_ops_token_bound_to_its_call_and_checked_against_admins_list() {
        let (mut app, dir) = test_app();
        let held: Held = Default::default();
        let ops = "pl-ops-token-0123456789";
        app.stats_github = crate::stats_github::Client::new(Some(fake_monitor(ops, held.clone()).await), ops);
        let kv = app.kv.clone();
        let base = served(app.clone()).await;
        let c = reqwest::Client::new();
        let summary = "/api/shared/mod/summary";
        let allow = "/api/shared/mod/allow";
        let entry = serde_json::to_vec(&json!({ "entry": "203.0.113.9", "note": "office" })).unwrap();
        let get = |path: &str, bearer: &str| c.get(format!("{base}{path}")).bearer_auth(bearer).send();
        let post = |path: &str, bearer: &str, body: Vec<u8>| c.post(format!("{base}{path}")).bearer_auth(bearer).header("content-type", "application/json").body(body).send();
        let past_the_gate = (503, "database is busy".to_owned());

        let t = ticket(&held, crate::BILLY, "ZeroNerodaHero", call_of("GET", summary, b""));
        assert_eq!(error_of(get(summary, &t).await.unwrap()).await, past_the_gate, "an id on admin's own list reads");
        assert_eq!(error_of(get(summary, &t).await.unwrap()).await, (401, "signed out".to_owned()), "a ticket is spent once");

        let t = ticket(&held, crate::BILLY, "ZeroNerodaHero", call_of("POST", allow, &entry));
        assert_eq!(error_of(post(allow, &t, entry.clone()).await.unwrap()).await, past_the_gate, "and writes");
        assert_eq!(kv.bump(&github_writes_key(crate::BILLY), 60).await.unwrap(), 2, "the write counted against the github id's own budget");

        let t = ticket(&held, crate::BILLY, "ZeroNerodaHero", call_of("GET", summary, b""));
        assert_eq!(error_of(post(allow, &t, entry.clone()).await.unwrap()).await, (401, "signed out".to_owned()), "a read's ticket can't write");
        let t = ticket(&held, crate::BILLY, "ZeroNerodaHero", call_of("POST", allow, &entry));
        let other = serde_json::to_vec(&json!({ "entry": "198.51.100.0/24" })).unwrap();
        assert_eq!(error_of(post(allow, &t, other.clone()).await.unwrap()).await, (401, "signed out".to_owned()), "another body");
        let t = ticket(&held, crate::BILLY, "ZeroNerodaHero", call_of("POST", "/api/shared/mod/allow/3/remove", b""));
        assert_eq!(error_of(post("/api/shared/mod/ip-bans/3/lift", &t, vec![]).await.unwrap()).await, (401, "signed out".to_owned()), "another path");
        let t = ticket(&held, crate::BILLY, "ZeroNerodaHero", call_of("POST", allow, &entry));
        let forged = c.post(format!("{base}{allow}")).bearer_auth(&t).header(CALL_HEADER, call_of("POST", allow, &entry)).header("content-type", "application/json").body(other).send().await.unwrap();
        assert_eq!(error_of(forged).await, (401, "signed out".to_owned()), "a call header from outside is replaced");

        let t = ticket(&held, 42, "pl-stranger", call_of("GET", summary, b""));
        assert_eq!(error_of(get(summary, &t).await.unwrap()).await, (403, crate::accounts::NO_ACCESS.to_owned()), "an id stats vouches for but admin's list lacks");
        let t = ticket(&held, 42, "pl-stranger", call_of("POST", allow, &entry));
        assert_eq!(error_of(post(allow, &t, entry.clone()).await.unwrap()).await.0, 403);

        let unknown = format!("{TICKET_PREFIX}{}", crate::github::random_hex());
        assert_eq!(error_of(get(summary, &unknown).await.unwrap()).await, (401, "signed out".to_owned()), "a ticket the monitor never made");
        assert_eq!(error_of(get(summary, &format!("{TICKET_PREFIX}abc")).await.unwrap()).await, (401, "signed out".to_owned()));
        assert_eq!(error_of(c.get(format!("{base}{summary}")).send().await.unwrap()).await, (401, "signed out".to_owned()), "no bearer");
        assert_eq!(error_of(get(summary, &crate::github::random_hex()).await.unwrap()).await, (401, "signed out".to_owned()), "an admin token admin does not hold");

        let t = ticket(&held, crate::BILLY, "bad login!", call_of("GET", summary, b""));
        assert_eq!(error_of(get(summary, &t).await.unwrap()).await, (503, "stats didn't answer".to_owned()), "a malformed answer is refused");

        for _ in 0..TICKETS_PER_MINUTE {
            kv.bump("adminsite:modtickets:198.51.100.99", 60).await.unwrap();
        }
        let t = ticket(&held, crate::BILLY, "ZeroNerodaHero", call_of("GET", summary, b""));
        let busy = c.get(format!("{base}{summary}")).bearer_auth(&t).header("x-forwarded-for", "198.51.100.99").send().await.unwrap();
        assert_eq!(error_of(busy).await, (429, TOO_MANY.to_owned()), "ticket redemptions are limited per address before the monitor is asked");
        assert!(held.lock().unwrap().values().any(|v| v["call"] == call_of("GET", summary, b"")), "the monitor was never asked");
        for host in 0..TICKETS_PER_MINUTE {
            let unknown = format!("{TICKET_PREFIX}{}", crate::github::random_hex());
            let res = c.get(format!("{base}{summary}")).bearer_auth(&unknown).header("x-forwarded-for", format!("2001:db8:1:2::{host:x}")).send().await.unwrap();
            assert_eq!(res.status(), 401);
        }
        for (ip, status) in [("2001:db8:1:2:ffff::1", 429), ("::ffff:198.51.100.99", 429), ("2001:db8:1:3::1", 401)] {
            let unknown = format!("{TICKET_PREFIX}{}", crate::github::random_hex());
            assert_eq!(c.get(format!("{base}{summary}")).bearer_auth(&unknown).header("x-forwarded-for", ip).send().await.unwrap().status(), status, "{ip}");
        }

        let mut wrong = app.clone();
        wrong.stats_github = crate::stats_github::Client::new(Some(fake_monitor(ops, held.clone()).await), "pl-wrong-token-0123456789");
        let wrong_base = served(wrong).await;
        let t = ticket(&held, crate::BILLY, "ZeroNerodaHero", call_of("POST", allow, &entry));
        let res = c.post(format!("{wrong_base}{allow}")).bearer_auth(&t).header("content-type", "application/json").body(entry.clone()).send().await.unwrap();
        assert_eq!(error_of(res).await, (503, "stats didn't answer".to_owned()), "the monitor refused admin's token: nothing passes");

        let mut down = app.clone();
        down.stats_github = crate::stats_github::Client::new(Some("http://127.0.0.1:1/github-ids".into()), ops);
        let down_base = served(down).await;
        let t = ticket(&held, crate::BILLY, "ZeroNerodaHero", call_of("GET", summary, b""));
        assert_eq!(error_of(c.get(format!("{down_base}{summary}")).bearer_auth(&t).send().await.unwrap()).await, (503, "stats didn't answer".to_owned()), "monitor down: refused");
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_github_write_is_stamped_with_its_id_and_never_an_account() {
        let gh = Caller { username: "gh:ZeroNerodaHero".into(), stats: Level::Edit, mark: Mark::GitHub(crate::BILLY) };
        let mut entry = line(&gh.username, &HeaderMap::new(), "mod.allow.add");
        stamp(&mut entry, &gh);
        assert_eq!((entry["actor"].clone(), entry["github_id"].clone(), entry["site"].clone()), (json!("gh:ZeroNerodaHero"), json!(crate::BILLY), json!("stats")));
        assert!(entry.get("account_id").is_none());
        assert!(crate::accounts::clean_name("gh:zeroneroda").is_err(), "no password account can be named like a github actor");
        assert_ne!(github_writes_key(1), writes_key(Uuid::from_u128(1)));
    }

    #[test]
    fn cidrs_are_parsed_and_normalized() {
        assert_eq!(cidr("203.0.113.7").unwrap(), "203.0.113.7/32");
        assert_eq!(cidr(" 203.0.113.7 ").unwrap(), "203.0.113.7/32");
        assert_eq!(cidr("203.0.113.7/24").unwrap(), "203.0.113.0/24");
        assert_eq!(cidr("198.51.0.0/16").unwrap(), "198.51.0.0/16");
        assert_eq!(cidr("2001:db8::1").unwrap(), "2001:db8::1/128");
        assert_eq!(cidr("2001:DB8:1:2:3:4:5:6/64").unwrap(), "2001:db8:1:2::/64");
        assert_eq!(cidr("2001:db8::/32").unwrap(), "2001:db8::/32");
        assert_eq!(cidr("::ffff:203.0.113.7").unwrap(), "203.0.113.7/32");
        assert_eq!(cidr("::ffff:203.0.113.7/120").unwrap(), "203.0.113.0/24");
        for wide in ["0.0.0.0/0", "10.0.0.0/8", "198.51.0.0/15", "2001::/16", "::/0"] {
            assert_eq!(cidr(wide), Err(TOO_WIDE), "{wide}");
        }
        for junk in ["", "1.2.3", "1.2.3.4/33", "1.2.3.4/", "1.2.3.4/x", "1.2.3.4/-1", "1.2.3.4/0024", "2001:db8::/129", "1.2.3.4:80", "[::1]", "256.1.1.1", "1.2.3.4/24/1", "example.com"] {
            assert_eq!(cidr(junk), Err(BAD_CIDR), "{junk}");
        }
    }

    #[test]
    fn one_entry_box_takes_an_ip_a_cidr_or_an_account() {
        let t = |e: &str| target(&allow_body(Some(e), None, None, None));
        assert_eq!(t("203.0.113.7"), Ok(Target::Net("203.0.113.7/32".into())));
        assert_eq!(t("2001:db8::/48"), Ok(Target::Net("2001:db8::/48".into())));
        assert_eq!(t("Billy"), Ok(Target::User(Who::Name("billy".into()))));
        assert_eq!(t("@pl-ann_2"), Ok(Target::User(Who::Name("pl-ann_2".into()))));
        assert_eq!(t("deadbeef"), Ok(Target::User(Who::Name("deadbeef".into()))), "hex with no dot or colon is a name");
        let id = Uuid::from_u128(42);
        assert_eq!(t(&id.to_string()), Ok(Target::User(Who::Id(id))));
        assert_eq!(t("1.2.3.999"), Err(BAD_CIDR), "ip shaped but wrong");
        assert_eq!(t("   "), Err(NEEDED));
        assert_eq!(target(&allow_body(None, Some("203.0.113.0/24"), None, None)), Ok(Target::Net("203.0.113.0/24".into())));
        assert_eq!(target(&allow_body(None, None, Some("billy"), None)), Ok(Target::User(Who::Name("billy".into()))));
        assert_eq!(target(&allow_body(None, Some("203.0.113.7"), Some("billy"), None)), Err(NEEDED), "never both");
        assert_eq!(target(&allow_body(None, None, None, Some("a note"))), Err(NEEDED));
    }

    #[test]
    fn user_names_that_cannot_exist_are_refused_before_asking() {
        assert_eq!(who(""), Err(NEEDED));
        assert_eq!(who("has space"), Err(NO_USER));
        assert_eq!(who("ünïcode"), Err(NO_USER));
        assert_eq!(who(&"a".repeat(33)), Err(NO_USER));
        assert_eq!(who("a.b"), Err(NO_USER));
        assert_eq!(who("@"), Err(NO_USER));
        assert_eq!(bad(NO_USER).0, StatusCode::NOT_FOUND);
        assert_eq!(bad(BAD_CIDR).0, StatusCode::BAD_REQUEST);
    }

    #[test]
    fn notes_queries_and_filters_are_cleaned() {
        assert_eq!(clean_note(Some("  office\nwifi\t ")), "office wifi");
        assert_eq!(clean_note(None), "");
        assert_eq!(clean_note(Some(&"x".repeat(500))).chars().count(), 200);
        assert_eq!(search(Some("  Pl-Group ")), Some("pl-group".into()));
        assert_eq!(search(Some("   ")), None);
        assert_eq!(search(Some(&"q".repeat(100))).unwrap().len(), 64);
        assert_eq!(like("50%_\\"), "50\\%\\_\\\\");
        assert_eq!(since_hours(None).unwrap(), 168);
        assert_eq!(since_hours(Some("24h")).unwrap(), 24);
        assert_eq!(since_hours(Some("1y")).unwrap_err().0, StatusCode::BAD_REQUEST);
        assert_eq!(kind_filter(Some("group_ip_ban")).unwrap().as_deref(), Some("group_ip_ban"));
        assert_eq!(kind_filter(Some("")).unwrap(), None);
        assert!(kind_filter(Some("x' OR 1=1")).is_err());
        for w in [VIEW_ONLY, BAD_CIDR, TOO_WIDE, NO_USER, NEEDED, ALREADY, NOT_FOUND, LIFTED, TOO_MANY] {
            assert_eq!(w, w.to_lowercase());
            assert!(w.split_whitespace().count() <= 8, "{w}");
        }
    }

    struct Local {
        app: App,
        owner: sqlx::PgPool,
        dir: std::path::PathBuf,
    }

    async fn local() -> Option<Local> {
        let url = |k: &str| std::env::var(k).ok().filter(|v| !v.is_empty());
        let one = url("TEST_DATABASE_URL");
        let (Some(owner), Some(ro), Some(rw)) = (url("ADMIN_TEST_OWNER_URL").or(one.clone()), url("ADMIN_TEST_RO_URL").or(one.clone()), url("ADMIN_TEST_RW_URL").or(one)) else {
            eprintln!("skipped: set ADMIN_TEST_OWNER_URL, ADMIN_TEST_RO_URL and ADMIN_TEST_RW_URL (or TEST_DATABASE_URL for all three) to run against a local database");
            return None;
        };
        let owner = sqlx::PgPool::connect(&owner).await.unwrap();
        let db = sqlx::PgPool::connect(&ro).await.unwrap();
        let rw = sqlx::PgPool::connect(&rw).await.unwrap();
        let (app, dir) = test_app();
        Some(Local { app: App { db, rw, ..app }, owner, dir })
    }

    async fn someone(owner: &sqlx::PgPool) -> (Uuid, String) {
        let id = Uuid::from_u128(rand::random());
        let name = format!("plmod{}", &id.simple().to_string()[..10]);
        sqlx::query("INSERT INTO users (id, name, password_hash) VALUES ($1, $2, 'x')").bind(id).bind(&name).execute(owner).await.unwrap();
        (id, name)
    }

    async fn body_of(res: Response) -> (StatusCode, Value) {
        crate::accounts::tests::body(res).await
    }

    #[tokio::test]
    async fn the_whitelist_adds_resolves_refuses_twice_and_removes_with_an_audit_line_each() {
        let Some(Local { app, owner, dir }) = local().await else { return };
        let editor = token_for(&app, "pl-mod-amy", Level::Edit).await;
        let (uid, name) = someone(&owner).await;
        let net = format!("198.18.{}.0/24", rand::random::<u8>());

        let add_one = |b: AllowBody| allow_add(State(app.clone()), bearing(&editor), Some(Json(b)));
        let (status, made) = body_of(add_one(allow_body(Some(&net.replace(".0/24", ".77/24")), None, None, Some("office"))).await.unwrap()).await;
        assert_eq!(status, StatusCode::CREATED);
        assert_eq!((made["cidr"].clone(), made["note"].clone(), made["added_by"].clone()), (json!(net), json!("office"), json!("pl-mod-amy")));
        let net_id = made["id"].as_i64().unwrap();
        let err = add_one(allow_body(Some(&net), None, None, None)).await.unwrap_err();
        assert_eq!((err.0, err.1), (StatusCode::CONFLICT, ALREADY));

        let (status, made) = body_of(add_one(allow_body(Some(&name.to_uppercase()), None, None, None)).await.unwrap()).await;
        assert_eq!(status, StatusCode::CREATED);
        assert_eq!((made["user_id"].clone(), made["user"].clone(), made["cidr"].clone()), (json!(uid), json!(name), Value::Null));
        let user_entry = made["id"].as_i64().unwrap();
        let err = add_one(allow_body(None, None, Some(&uid.to_string()), None)).await.unwrap_err();
        assert_eq!((err.0, err.1), (StatusCode::CONFLICT, ALREADY), "the same account by id");
        let err = add_one(allow_body(Some("plmod-nobody-here"), None, None, None)).await.unwrap_err();
        assert_eq!((err.0, err.1), (StatusCode::NOT_FOUND, NO_USER));
        let err = add_one(allow_body(None, None, Some(&Uuid::from_u128(rand::random()).to_string()), None)).await.unwrap_err();
        assert_eq!((err.0, err.1), (StatusCode::NOT_FOUND, NO_USER));

        let viewer = token_for(&app, "pl-mod-ben", Level::View).await;
        let (_, list) = body_of(allow_list(State(app.clone()), bearing(&viewer)).await.unwrap()).await;
        let ids: Vec<i64> = list["rows"].as_array().unwrap().iter().map(|r| r["id"].as_i64().unwrap()).collect();
        assert!(ids.contains(&net_id) && ids.contains(&user_entry));

        let (status, _) = body_of(allow_remove(State(app.clone()), bearing(&editor), Path(net_id)).await.unwrap()).await;
        assert_eq!(status, StatusCode::OK);
        let err = allow_remove(State(app.clone()), bearing(&editor), Path(net_id)).await.unwrap_err();
        assert_eq!((err.0, err.1), (StatusCode::NOT_FOUND, NOT_FOUND), "removed once");
        let kept: (Option<String>, Option<DateTime<Utc>>) = sqlx::query_as("SELECT revoked_by, revoked_at FROM ip_allow WHERE id = $1").bind(net_id).fetch_one(&owner).await.unwrap();
        assert_eq!(kept.0.as_deref(), Some("pl-mod-amy"));
        assert!(kept.1.is_some(), "the row is kept, revoked");
        allow_remove(State(app.clone()), bearing(&editor), Path(user_entry)).await.unwrap();

        let lines = app.audit.find(&crate::audit::Filter::default()).await.unwrap().rows;
        let mods: Vec<String> = lines.iter().rev().filter_map(|l| l["action"].as_str().filter(|a| a.starts_with("mod.")).map(str::to_owned)).collect();
        assert_eq!(mods, ["mod.allow.add", "mod.allow.add", "mod.allow.remove", "mod.allow.remove"]);
        assert!(lines.iter().filter(|l| l["action"].as_str().unwrap().starts_with("mod.")).all(|l| l["actor"] == "pl-mod-amy" && l["site"] == "stats" && l["ip"] == "198.51.100.40"));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[tokio::test]
    async fn ip_bans_list_with_a_hash_prefix_and_lift_once() {
        let Some(Local { app, owner, dir }) = local().await else { return };
        let editor = token_for(&app, "pl-mod-cy", Level::Edit).await;
        let (uid, name) = someone(&owner).await;
        let group = format!("{name}-g");
        sqlx::query("INSERT INTO groups (name, badge, color) VALUES ($1, 'MOD', '#ff8c3a')").bind(&group).execute(&owner).await.unwrap();
        let hash = format!("{:032x}", rand::random::<u128>());
        let id: i64 = sqlx::query_scalar("INSERT INTO group_ip_bans (group_name, net_hash, user_id, expires_at) VALUES ($1, $2, $3, now() + interval '30 days') RETURNING id")
            .bind(&group)
            .bind(&hash)
            .bind(uid)
            .fetch_one(&owner)
            .await
            .unwrap();
        sqlx::query("INSERT INTO ip_block_log (kind, net_hash, user_id, group_name, route, provider) VALUES ('group_ip_ban', $1, $2, $3, 'join', NULL), ('vpn', $1, $2, NULL, 'signup', 'pl-provider')")
            .bind(&hash)
            .bind(uid)
            .bind(&group)
            .execute(&owner)
            .await
            .unwrap();

        let ask = |q: &str| ip_bans(State(app.clone()), bearing(&editor), Query(BanQuery { q: Some(q.to_owned()) }));
        for q in [group.to_uppercase(), name.clone(), hash[..8].to_owned()] {
            let (_, got) = body_of(ask(&q).await.unwrap()).await;
            let row = got["rows"].as_array().unwrap().iter().find(|r| r["id"] == id).unwrap_or_else(|| panic!("{q} did not find it")).clone();
            assert_eq!((row["net"].clone(), row["status"].clone(), row["user"].clone()), (json!(&hash[..8]), json!("active"), json!(name)));
            assert!(!got.to_string().contains(&hash), "never the whole hash");
        }
        let (_, none) = body_of(ask("%").await.unwrap()).await;
        assert!(none["rows"].as_array().unwrap().iter().all(|r| r["id"] != id), "a % is a plain character");

        let (_, sum) = body_of(summary(State(app.clone()), bearing(&editor)).await.unwrap()).await;
        assert!(sum["ip_bans"].as_i64().unwrap() >= 1);
        assert!(sum["blocks"].as_array().unwrap().iter().any(|b| b["kind"] == "vpn" && b["provider"] == "pl-provider" && b["day"].as_i64().unwrap() >= 1));
        assert_eq!(sum["level"], "edit");
        let (_, blocks_seen) = body_of(blocks(State(app.clone()), bearing(&editor), Query(BlockQuery { kind: Some("vpn".into()), since: Some("24h".into()) })).await.unwrap()).await;
        let mine: Vec<&Value> = blocks_seen["rows"].as_array().unwrap().iter().filter(|r| r["user_id"] == json!(uid)).collect();
        assert_eq!(mine.len(), 1);
        assert_eq!((mine[0]["kind"].clone(), mine[0]["net"].clone(), mine[0]["user"].clone()), (json!("vpn"), json!(&hash[..8]), json!(name)));
        assert!(!blocks_seen.to_string().contains(&hash));

        let (status, _) = body_of(ip_ban_lift(State(app.clone()), bearing(&editor), Path(id)).await.unwrap()).await;
        assert_eq!(status, StatusCode::OK);
        let err = ip_ban_lift(State(app.clone()), bearing(&editor), Path(id)).await.unwrap_err();
        assert_eq!((err.0, err.1), (StatusCode::CONFLICT, LIFTED));
        let err = ip_ban_lift(State(app.clone()), bearing(&editor), Path(i64::MAX)).await.unwrap_err();
        assert_eq!((err.0, err.1), (StatusCode::NOT_FOUND, NOT_FOUND));
        let by: Option<String> = sqlx::query_scalar("SELECT lifted_by FROM group_ip_bans WHERE id = $1").bind(id).fetch_one(&owner).await.unwrap();
        assert_eq!(by.as_deref(), Some("pl-mod-cy"));
        let (_, got) = body_of(ask(&group).await.unwrap()).await;
        assert_eq!(got["rows"].as_array().unwrap().iter().find(|r| r["id"] == id).unwrap()["status"], "lifted");
        let lifted = app.audit.find(&crate::audit::Filter::default()).await.unwrap().rows.into_iter().find(|l| l["action"] == "mod.ip_ban.lift").unwrap();
        assert_eq!((lifted["group"].clone(), lifted["target_id"].clone()), (json!(group), json!(uid)));
        std::fs::remove_dir_all(dir).unwrap();
    }
}
