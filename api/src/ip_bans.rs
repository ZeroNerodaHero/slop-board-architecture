use std::collections::HashSet;
use std::time::Duration;

use axum::extract::{Path, State};
use axum::http::{HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::post;
use axum::{Json, Router};
use serde_json::json;
use sqlx::{PgConnection, PgPool};
use uuid::Uuid;

use crate::auth::Me;
use crate::timings::Redis;
use crate::{ApiError, AppState};

pub(crate) const IP_BANNED: &str = "ip_banned";
pub(crate) const IP_BANNED_WORDS: &str = "this network is banned here";
pub(crate) const KEEP_DAYS: i32 = 30;
pub(crate) const BAN_DAYS: i32 = 30;
pub(crate) const NETS_PER_BAN: i64 = 5;
const REBANNED: &str = "rebanned";
const SEEN_SECS: u64 = 3600;
const SWEEP_EVERY: Duration = Duration::from_secs(3600);
const SWEEP_LEASE: &str = "ipbans:sweep";
const SWEEP_LEASE_SECS: u64 = 3300;
const APPEALS_PER_HOUR: i64 = 5;
const HOUR_SECS: i64 = 3600;
const KIND_GROUP: &str = "group_ip_ban";

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(crate) struct Standing {
    pub(crate) net_banned: bool,
    pub(crate) exempt: bool,
    pub(crate) allowed: bool,
}

impl Standing {
    pub(crate) fn refused(self) -> bool {
        self.net_banned && !self.exempt && !self.allowed
    }
}

pub(crate) fn refusal() -> ApiError {
    ApiError::new(StatusCode::FORBIDDEN, IP_BANNED_WORDS).code(IP_BANNED)
}

pub(crate) fn inet_of(ip: &str) -> Option<String> {
    let ip: std::net::IpAddr = ip.trim().parse().ok()?;
    Some(match ip {
        std::net::IpAddr::V6(v6) => v6.to_ipv4_mapped().map_or_else(|| v6.to_string(), |v4| v4.to_string()),
        std::net::IpAddr::V4(v4) => v4.to_string(),
    })
}

fn seen_key(user: Uuid, net: &str) -> String {
    format!("netseen:{user}:{net}")
}

pub(crate) const RECORD_SQL: &str = "INSERT INTO account_nets (user_id, net_hash) VALUES ($1, $2)
     ON CONFLICT (user_id, net_hash) DO UPDATE SET last_seen = now()";

pub(crate) async fn record_net(db: &PgPool, redis: &Redis, user: Uuid, ip: &str) -> anyhow::Result<bool> {
    let Some(net) = crate::net_hash::net_hash(db, ip).await? else { return Ok(false) };
    let key = seen_key(user, &net);
    let fresh: Option<String> = redis::cmd("SET").arg(&key).arg("1").arg("NX").arg("EX").arg(SEEN_SECS).query_async(&mut redis.clone()).await?;
    if fresh.is_none() {
        return Ok(false);
    }
    if let Err(e) = sqlx::query(RECORD_SQL).bind(user).bind(&net).execute(db).await {
        let _: Result<(), _> = redis::cmd("DEL").arg(&key).query_async(&mut redis.clone()).await;
        return Err(e.into());
    }
    Ok(true)
}

pub(crate) fn seen(db: &PgPool, redis: &Redis, user: Uuid, ip: &str) {
    let (db, redis, ip) = (db.clone(), redis.clone(), ip.to_owned());
    tokio::spawn(async move {
        if let Err(e) = record_net(&db, &redis, user, &ip).await {
            log::warn!("account nets: {e}");
        }
    });
}

pub(crate) const STANDING_SQL: &str = "SELECT
         EXISTS (SELECT 1 FROM group_ip_bans WHERE group_name = $1 AND net_hash = $2 AND lifted_at IS NULL AND expires_at > now()),
         EXISTS (SELECT 1 FROM group_ip_exempt WHERE group_name = $1 AND user_id = $3),
         EXISTS (SELECT 1 FROM ip_allow WHERE revoked_at IS NULL AND (user_id = $3 OR ($4::text IS NOT NULL AND cidr IS NOT NULL AND $4::inet <<= cidr)))";

pub(crate) async fn standing(db: &PgPool, group: &str, user: Uuid, ip: &str) -> Result<(Standing, Option<String>), sqlx::Error> {
    let Some(net) = crate::net_hash::net_hash(db, ip).await? else { return Ok((Standing::default(), None)) };
    let (net_banned, exempt, allowed): (bool, bool, bool) = sqlx::query_as(STANDING_SQL).bind(group).bind(&net).bind(user).bind(inet_of(ip)).fetch_one(db).await?;
    Ok((Standing { net_banned, exempt, allowed }, Some(net)))
}

pub(crate) async fn gate(db: &PgPool, group: &str, user: Uuid, ip: &str, route: &str) -> Result<(), ApiError> {
    let (standing, net) = standing(db, group, user, ip).await?;
    if !standing.refused() {
        return Ok(());
    }
    let logged = sqlx::query("INSERT INTO ip_block_log (kind, net_hash, user_id, group_name, route) VALUES ($1, $2, $3, $4, $5)")
        .bind(KIND_GROUP)
        .bind(&net)
        .bind(user)
        .bind(group)
        .bind(route)
        .execute(db)
        .await;
    if let Err(e) = logged {
        log::warn!("ip block log: {e}");
    }
    Err(refusal())
}

pub(crate) const BAN_NETS_SQL: &str = "INSERT INTO group_ip_bans (group_name, net_hash, user_id, by_id, expires_at)
     SELECT $1, net_hash, $2, $3, now() + make_interval(days => $4) FROM account_nets
     WHERE user_id = $2 AND last_seen > now() - make_interval(days => $5)
     ORDER BY last_seen DESC LIMIT $6";

pub(crate) const LIFT_SQL: &str = "UPDATE group_ip_bans SET lifted_at = now(), lifted_by = $3 WHERE group_name = $1 AND user_id = $2 AND lifted_at IS NULL";

pub(crate) async fn ban_nets(conn: &mut PgConnection, group: &str, user: Uuid, by: Option<Uuid>) -> Result<u64, sqlx::Error> {
    lift(&mut *conn, group, user, REBANNED).await?;
    let made = sqlx::query(BAN_NETS_SQL).bind(group).bind(user).bind(by).bind(BAN_DAYS).bind(KEEP_DAYS).bind(NETS_PER_BAN).execute(&mut *conn).await?;
    Ok(made.rows_affected())
}

pub(crate) async fn lift(conn: &mut PgConnection, group: &str, user: Uuid, by: &str) -> Result<u64, sqlx::Error> {
    Ok(sqlx::query(LIFT_SQL).bind(group).bind(user).bind(by).execute(conn).await?.rows_affected())
}

pub(crate) const ALTS_SQL: &str = "SELECT DISTINCT s.name FROM streamers s
     JOIN account_nets n ON n.user_id = s.id
     JOIN group_ip_bans b ON b.net_hash = n.net_hash AND b.group_name = $1
     WHERE s.name = ANY($2) AND b.user_id <> s.id AND b.lifted_at IS NULL AND b.expires_at > now()
       AND n.last_seen > now() - make_interval(days => $3)";

pub(crate) async fn possible_alts(db: &PgPool, group: &str, names: &[String]) -> Result<HashSet<String>, sqlx::Error> {
    if names.is_empty() {
        return Ok(HashSet::new());
    }
    let found: Vec<String> = sqlx::query_scalar(ALTS_SQL).bind(group).bind(names).bind(KEEP_DAYS).fetch_all(db).await?;
    Ok(found.into_iter().collect())
}

pub(crate) fn flag_alts(rows: &mut [serde_json::Value], alts: &HashSet<String>) {
    for row in rows {
        let alt = row.get("name").and_then(|n| n.as_str()).is_some_and(|n| alts.contains(n));
        if let Some(map) = row.as_object_mut() {
            map.insert("possible_alt".into(), json!(alt));
        }
    }
}

pub(crate) async fn exempt(conn: &mut PgConnection, group: &str, user: Uuid, by: Uuid) -> Result<(), sqlx::Error> {
    sqlx::query("INSERT INTO group_ip_exempt (group_name, user_id, by_id) VALUES ($1, $2, $3) ON CONFLICT (group_name, user_id) DO UPDATE SET by_id = $3, at = now()")
        .bind(group)
        .bind(user)
        .bind(by)
        .execute(conn)
        .await?;
    Ok(())
}

pub(crate) const APPEAL_SQL: &str = "INSERT INTO group_join_requests (group_name, user_id, note, ip_banned) VALUES ($1, $2, '', true)
     ON CONFLICT (group_name, user_id) DO UPDATE SET ip_banned = true WHERE NOT group_join_requests.ip_banned
     RETURNING true";

pub(crate) async fn file_appeal(db: &PgPool, group: &str, user: Uuid) -> Result<bool, sqlx::Error> {
    let fresh: Option<bool> = sqlx::query_scalar(APPEAL_SQL).bind(group).bind(user).fetch_optional(db).await?;
    Ok(fresh.is_some())
}

async fn appeal(State(s): State<AppState>, Path(group): Path<String>, Me(me): Me, headers: HeaderMap) -> Result<Response, ApiError> {
    let me = me.ok_or_else(crate::group_mod::login)?;
    let group = crate::group_mod::server(&s.db, &group).await?;
    crate::auth::limit(&s, &format!("rl:ipappeal:{}", me.id), HOUR_SECS, APPEALS_PER_HOUR, "too many asks. try later").await?;
    if crate::groups::member(&s.db, me.id, &group).await? {
        return Ok(StatusCode::NO_CONTENT.into_response());
    }
    if crate::group_mod::banned(&s.db, me.id, &group).await? {
        return Err(ApiError::new(StatusCode::FORBIDDEN, "you are banned"));
    }
    let (standing, _) = standing(&s.db, &group, me.id, &crate::auth::client_ip(&headers)).await?;
    if !standing.refused() {
        return Err(ApiError::new(StatusCode::CONFLICT, "this network is not banned here"));
    }
    if crate::shield_groups::at_cap(&s.db, me.id).await? {
        return Err(ApiError::new(StatusCode::CONFLICT, format!("you can be in up to {} groups", crate::groups::GROUPS_PER_MEMBER)).code("group_limit"));
    }
    if file_appeal(&s.db, &group, me.id).await? {
        log::info!("{}: asked the keepers of {group} past an ip ban", me.name);
        crate::shield_groups::tell_keepers(&s, &group, "join_request", json!({ "name": me.name, "ip_banned": true }), None).await;
    }
    Ok((StatusCode::ACCEPTED, Json(json!({ "pending": true }))).into_response())
}

pub(crate) fn routes() -> Router<AppState> {
    Router::new().route("/api/groups/{group}/ip-appeal", post(appeal))
}

pub(crate) const SWEEP_NETS_SQL: &str = "DELETE FROM account_nets WHERE last_seen < now() - make_interval(days => $1)";
pub(crate) const SWEEP_LOG_SQL: &str = "DELETE FROM ip_block_log WHERE at < now() - make_interval(days => $1)";

pub(crate) async fn sweep(s: AppState) {
    let start = tokio::time::Instant::now() + SWEEP_EVERY;
    let mut tick = tokio::time::interval_at(start, SWEEP_EVERY);
    tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
    loop {
        tick.tick().await;
        if !lease(&s).await {
            continue;
        }
        match sweep_once(&s.db).await {
            Ok((0, 0)) => {}
            Ok((nets, logs)) => log::info!("ip sweep: {nets} account nets, {logs} block log rows"),
            Err(e) => log::warn!("ip sweep: {e}"),
        }
    }
}

async fn lease(s: &AppState) -> bool {
    let got: Result<Option<String>, _> = redis::cmd("SET")
        .arg(SWEEP_LEASE)
        .arg(Uuid::from_u128(rand::random()).simple().to_string())
        .arg("NX")
        .arg("EX")
        .arg(SWEEP_LEASE_SECS)
        .query_async(&mut s.redis.clone())
        .await;
    match got {
        Ok(got) => got.is_some(),
        Err(e) => {
            log::warn!("ip sweep: {e}");
            false
        }
    }
}

pub(crate) async fn sweep_once(db: &PgPool) -> Result<(u64, u64), sqlx::Error> {
    let nets = sqlx::query(SWEEP_NETS_SQL).bind(KEEP_DAYS).execute(db).await?.rows_affected();
    let logs = sqlx::query(SWEEP_LOG_SQL).bind(KEEP_DAYS).execute(db).await?.rows_affected();
    Ok((nets, logs))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_banned_net_is_refused_unless_exempt_or_allowed() {
        let banned = Standing { net_banned: true, exempt: false, allowed: false };
        assert!(banned.refused());
        assert!(!Standing { exempt: true, ..banned }.refused(), "a keeper let them in");
        assert!(!Standing { allowed: true, ..banned }.refused(), "whitelisted ip or account");
        assert!(!Standing::default().refused(), "no live ban on this net");
        assert!(!Standing { net_banned: false, exempt: false, allowed: true }.refused());
    }

    #[test]
    fn the_refusal_is_a_403_with_the_ip_banned_code() {
        let e = refusal();
        assert_eq!(e.status(), StatusCode::FORBIDDEN);
        assert_eq!(e.message(), IP_BANNED_WORDS);
        let res = e.into_response();
        assert_eq!(res.status(), StatusCode::FORBIDDEN);
    }

    #[tokio::test]
    async fn the_refusal_body_carries_the_code() {
        let res = refusal().into_response();
        let body = axum::body::to_bytes(res.into_body(), 4096).await.unwrap();
        let said: serde_json::Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(said, json!({ "error": IP_BANNED_WORDS, "code": "ip_banned" }));
    }

    #[test]
    fn an_inet_is_the_plain_ip_and_a_mapped_ipv6_is_its_ipv4() {
        assert_eq!(inet_of("203.0.113.7").as_deref(), Some("203.0.113.7"));
        assert_eq!(inet_of(" ::ffff:203.0.113.7 ").as_deref(), Some("203.0.113.7"));
        assert_eq!(inet_of("2001:db8::1").as_deref(), Some("2001:db8::1"));
        assert_eq!(inet_of("?"), None);
        assert_eq!(inet_of(""), None);
        assert_eq!(inet_of("10.0.0.0/8"), None);
    }

    #[test]
    fn the_seen_key_holds_the_net_hash_not_the_ip() {
        let user = Uuid::from_u128(7);
        let net = crate::net_hash::net_hash_with(&[3; 32], "203.0.113.7").unwrap();
        let key = seen_key(user, &net);
        assert!(key.starts_with("netseen:"));
        assert!(key.ends_with(&net));
        assert!(!key.contains("203.0.113.7"));
    }

    #[test]
    fn the_standing_query_checks_live_unexpired_bans_exempts_and_the_whitelist() {
        assert!(STANDING_SQL.contains("lifted_at IS NULL AND expires_at > now()"));
        assert!(STANDING_SQL.contains("FROM group_ip_exempt WHERE group_name = $1 AND user_id = $3"));
        assert!(STANDING_SQL.contains("revoked_at IS NULL"));
        assert!(STANDING_SQL.contains("$4::inet <<= cidr"));
        assert!(STANDING_SQL.contains("user_id = $3 OR"));
    }

    #[test]
    fn a_ban_takes_the_five_newest_nets_of_the_last_thirty_days_for_thirty_days() {
        assert!(BAN_NETS_SQL.contains("ORDER BY last_seen DESC LIMIT $6"));
        assert!(BAN_NETS_SQL.contains("last_seen > now() - make_interval(days => $5)"));
        assert!(BAN_NETS_SQL.contains("now() + make_interval(days => $4)"));
        assert_eq!((NETS_PER_BAN, BAN_DAYS, KEEP_DAYS), (5, 30, 30));
        assert!(LIFT_SQL.contains("lifted_at IS NULL"));
    }

    #[test]
    fn an_alt_is_someone_else_on_a_live_banned_net() {
        assert!(ALTS_SQL.contains("b.user_id <> s.id"), "the banned account is not its own alt");
        assert!(ALTS_SQL.contains("b.lifted_at IS NULL AND b.expires_at > now()"));
        assert!(ALTS_SQL.contains("s.name = ANY($2)"), "one query per page");
        assert!(ALTS_SQL.contains("n.last_seen > now() - make_interval(days => $3)"));
    }

    #[test]
    fn alts_are_flagged_on_every_row_and_nobody_is_dropped() {
        let mut rows = vec![json!({ "name": "al" }), json!({ "name": "bo" }), json!({ "name": "cy" })];
        let alts: HashSet<String> = ["bo".to_owned()].into_iter().collect();
        flag_alts(&mut rows, &alts);
        assert_eq!(rows.len(), 3);
        assert_eq!(rows.iter().map(|r| r["possible_alt"].as_bool().unwrap()).collect::<Vec<_>>(), vec![false, true, false]);
    }

    #[test]
    fn an_appeal_files_one_ip_banned_request() {
        assert!(APPEAL_SQL.contains("ip_banned) VALUES ($1, $2, '', true)"));
        assert!(APPEAL_SQL.contains("WHERE NOT group_join_requests.ip_banned"), "asking twice tells the keepers once");
    }

    #[test]
    fn the_sweep_drops_thirty_day_old_nets_and_log_rows() {
        assert!(SWEEP_NETS_SQL.starts_with("DELETE FROM account_nets WHERE last_seen <"));
        assert!(SWEEP_LOG_SQL.starts_with("DELETE FROM ip_block_log WHERE at <"));
    }

    async fn rig(pool: &PgPool, tag: &str) -> (String, Uuid, Uuid, Uuid) {
        use crate::auth::tests::row;
        let run = std::process::id();
        let group = format!("ipb{tag}{run}");
        sqlx::query("INSERT INTO groups (name, badge, color) VALUES ($1, 'IP', '#5865f2')").bind(&group).execute(pool).await.unwrap();
        let banned = row(pool, &format!("ipb{tag}{run}-x"), Some("h")).await;
        let alt = row(pool, &format!("ipb{tag}{run}-y"), Some("h")).await;
        let keeper = row(pool, &format!("ipb{tag}{run}-k"), Some("h")).await;
        (group, banned, alt, keeper)
    }

    async fn seen_on(pool: &PgPool, user: Uuid, ip: &str) {
        let net = crate::net_hash::net_hash(pool, ip).await.unwrap().unwrap();
        sqlx::query(RECORD_SQL).bind(user).bind(&net).execute(pool).await.unwrap();
    }

    async fn ban(pool: &PgPool, group: &str, user: Uuid, by: Uuid) -> u64 {
        let mut conn = pool.acquire().await.unwrap();
        ban_nets(&mut conn, group, user, Some(by)).await.unwrap()
    }

    #[tokio::test]
    #[ignore]
    async fn a_banned_net_cannot_join_and_its_ipv6_neighbour_cannot_either() {
        let pool = crate::auth::tests::test_db().await;
        let (group, banned, alt, keeper) = rig(&pool, "a").await;
        seen_on(&pool, banned, "2001:db8:aa:1::5").await;
        assert_eq!(ban(&pool, &group, banned, keeper).await, 1);
        let refused = gate(&pool, &group, alt, "2001:db8:aa:1::99", "test").await.unwrap_err();
        assert_eq!((refused.status(), refused.message()), (StatusCode::FORBIDDEN, IP_BANNED_WORDS));
        assert!(gate(&pool, &group, alt, "2001:db8:aa:2::5", "test").await.is_ok(), "another /64");
        assert!(gate(&pool, &group, alt, "?", "test").await.is_ok(), "no ip, no net");
        let logged: i64 = sqlx::query_scalar("SELECT count(*) FROM ip_block_log WHERE group_name = $1 AND user_id = $2").bind(&group).bind(alt).fetch_one(&pool).await.unwrap();
        assert_eq!(logged, 1);
        let raw: i64 = sqlx::query_scalar("SELECT count(*) FROM ip_block_log WHERE group_name = $1 AND net_hash LIKE '%2001%'").bind(&group).fetch_one(&pool).await.unwrap();
        assert_eq!(raw, 0, "no raw ip is kept");
    }

    #[tokio::test]
    #[ignore]
    async fn a_whitelisted_ip_or_account_and_an_exempt_account_get_in() {
        let pool = crate::auth::tests::test_db().await;
        let (group, banned, alt, keeper) = rig(&pool, "w").await;
        seen_on(&pool, banned, "198.51.100.20").await;
        ban(&pool, &group, banned, keeper).await;
        assert!(gate(&pool, &group, alt, "198.51.100.20", "test").await.is_err());
        let allow: i64 = sqlx::query_scalar("INSERT INTO ip_allow (cidr, added_by) VALUES ('198.51.100.0/24', 'test') RETURNING id").fetch_one(&pool).await.unwrap();
        assert!(gate(&pool, &group, alt, "198.51.100.20", "test").await.is_ok(), "inside the allowed cidr");
        assert!(gate(&pool, &group, alt, "::ffff:198.51.100.20", "test").await.is_ok(), "mapped ipv6 too");
        sqlx::query("UPDATE ip_allow SET revoked_at = now(), revoked_by = 'test' WHERE id = $1").bind(allow).execute(&pool).await.unwrap();
        assert!(gate(&pool, &group, alt, "198.51.100.20", "test").await.is_err(), "a revoked allow is gone");
        let mine: i64 = sqlx::query_scalar("INSERT INTO ip_allow (user_id, added_by) VALUES ($1, 'test') RETURNING id").bind(alt).fetch_one(&pool).await.unwrap();
        assert!(gate(&pool, &group, alt, "198.51.100.20", "test").await.is_ok(), "the account is allowed");
        sqlx::query("UPDATE ip_allow SET revoked_at = now() WHERE id = $1").bind(mine).execute(&pool).await.unwrap();
        let mut conn = pool.acquire().await.unwrap();
        exempt(&mut conn, &group, alt, keeper).await.unwrap();
        assert!(gate(&pool, &group, alt, "198.51.100.20", "test").await.is_ok(), "a keeper let them in");
        sqlx::query("DELETE FROM ip_allow WHERE id IN ($1, $2)").bind(allow).bind(mine).execute(&pool).await.unwrap();
    }

    #[tokio::test]
    #[ignore]
    async fn an_unban_or_the_expiry_lifts_the_net() {
        let pool = crate::auth::tests::test_db().await;
        let (group, banned, alt, keeper) = rig(&pool, "u").await;
        seen_on(&pool, banned, "192.0.2.44").await;
        ban(&pool, &group, banned, keeper).await;
        assert!(gate(&pool, &group, alt, "192.0.2.44", "test").await.is_err());
        let mut conn = pool.acquire().await.unwrap();
        assert_eq!(lift(&mut conn, &group, banned, "keeper").await.unwrap(), 1);
        assert!(gate(&pool, &group, alt, "192.0.2.44", "test").await.is_ok(), "unban lifts");
        ban(&pool, &group, banned, keeper).await;
        assert!(gate(&pool, &group, alt, "192.0.2.44", "test").await.is_err());
        sqlx::query("UPDATE group_ip_bans SET expires_at = now() - interval '1 second' WHERE group_name = $1 AND lifted_at IS NULL").bind(&group).execute(&pool).await.unwrap();
        assert!(gate(&pool, &group, alt, "192.0.2.44", "test").await.is_ok(), "expiry lifts");
    }

    #[tokio::test]
    #[ignore]
    async fn an_alt_is_flagged_not_kicked() {
        let pool = crate::auth::tests::test_db().await;
        let (group, banned, alt, keeper) = rig(&pool, "f").await;
        sqlx::query("INSERT INTO memberships (name, group_name, user_id) SELECT name, $1, id FROM streamers WHERE id = $2").bind(&group).bind(alt).execute(&pool).await.unwrap();
        seen_on(&pool, banned, "192.0.2.77").await;
        seen_on(&pool, alt, "192.0.2.77").await;
        ban(&pool, &group, banned, keeper).await;
        let names: Vec<String> = sqlx::query_scalar("SELECT name FROM streamers WHERE id = ANY($1)").bind(vec![banned, alt, keeper]).fetch_all(&pool).await.unwrap();
        let alts = possible_alts(&pool, &group, &names).await.unwrap();
        let alt_name: String = sqlx::query_scalar("SELECT name FROM streamers WHERE id = $1").bind(alt).fetch_one(&pool).await.unwrap();
        assert_eq!(alts, [alt_name].into_iter().collect::<HashSet<_>>(), "the banned account and the keeper are not alts");
        assert!(crate::groups::member(&pool, alt, &group).await.unwrap(), "still in");
    }
}
