use std::collections::HashMap;

use axum::extract::rejection::QueryRejection;
use axum::extract::{Query, State};
use axum::http::{HeaderMap, StatusCode};
use axum::routing::{get, post};
use axum::{Json, Router};
use chrono::{DateTime, Utc};
use serde::Deserialize;
use serde_json::{json, Value};
use sqlx::{Connection, PgConnection, PgPool};
use uuid::Uuid;

use crate::auth::{self, counted_ip, Me};
use crate::notify;
use crate::presence::{self, Presence, Status, SEEN_WINDOW_MS};
use crate::{ApiError, ApiResult, AppState, Name};

pub(crate) const FOLLOWS_PER_LOGIN: i64 = 500;
const CHURN_PER_HOUR: i64 = 120;
const CHURN_WINDOW_SECS: i64 = 3600;
const SEARCH_LIMIT: i64 = 20;
const SEARCH_ANYWHERE_FROM: usize = 3;
pub(crate) const SEARCH_PER_MINUTE: i64 = 180;
pub(crate) const SEARCH_WINDOW_SECS: i64 = 60;
const PEOPLE_SCAN: i64 = 300;
const PEOPLE_LIMIT: usize = 100;
const PAGE_HEADER: &str = "x-page";

fn not_logged_in() -> ApiError {
    ApiError::new(StatusCode::UNAUTHORIZED, "not logged in")
}

fn that_is_you() -> ApiError {
    ApiError::new(StatusCode::BAD_REQUEST, "that is you")
}

pub(crate) async fn friends(db: &PgPool, a: Uuid, b: Uuid) -> Result<bool, sqlx::Error> {
    sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM follows WHERE follower_id = $1 AND followed_id = $2)
            AND EXISTS (SELECT 1 FROM follows WHERE follower_id = $2 AND followed_id = $1)",
    )
    .bind(a)
    .bind(b)
    .fetch_one(db)
    .await
}

#[derive(Debug, PartialEq, Eq)]
pub(crate) struct Stats {
    pub(crate) followers: i64,
    pub(crate) following: bool,
    pub(crate) follows_you: bool,
}

pub(crate) async fn stats(db: &PgPool, name: &str, me: Option<Uuid>) -> Result<Stats, sqlx::Error> {
    let (followers, following, follows_you) = sqlx::query_as(
        "SELECT (SELECT count(*) FROM follows f JOIN users u ON u.id = f.followed_id WHERE u.name = $1),
                EXISTS (SELECT 1 FROM follows f JOIN users u ON u.id = f.followed_id WHERE u.name = $1 AND f.follower_id = $2),
                EXISTS (SELECT 1 FROM follows f JOIN users u ON u.id = f.follower_id WHERE u.name = $1 AND f.followed_id = $2)",
    )
    .bind(name)
    .bind(me)
    .fetch_one(db)
    .await?;
    Ok(Stats { followers, following, follows_you })
}

pub(crate) async fn words(s: &AppState, people: &[(String, Status)]) -> Result<HashMap<String, Presence>, ApiError> {
    let mut out = HashMap::new();
    if people.is_empty() {
        return Ok(out);
    }
    let mut r = s.redis.clone();
    let floor = presence::now_ms() - SEEN_WINDOW_MS;
    let mut pipe = redis::pipe();
    for (name, _) in people {
        pipe.zcount(presence::seen_key(name), floor, "+inf");
    }
    let here: Vec<i64> = pipe.query_async(&mut r).await?;
    for (i, (name, status)) in people.iter().enumerate() {
        let is_here = here.get(i).copied().unwrap_or(0) > 0;
        out.insert(name.clone(), presence::derive(is_here, *status));
    }
    Ok(out)
}

pub(crate) fn choice(name: &str, raw: &str) -> (String, Status) {
    (name.to_owned(), Status::parse(raw).unwrap_or_default())
}

fn rank(word: Presence) -> u8 {
    match word {
        Presence::Online => 0,
        Presence::Dnd => 1,
        Presence::Offline => 2,
    }
}

type FollowedRow = (String, bool, Option<i64>, String, DateTime<Utc>, bool, String, bool, bool);

async fn tell_own_pages(s: &AppState, me: &auth::Account, headers: &HeaderMap) {
    let page = headers.get(PAGE_HEADER).and_then(|page| page.to_str().ok()).and_then(|page| page.parse().ok());
    presence::publish_follows_changed(&mut s.redis.clone(), &me.name, page).await;
}

async fn follow(State(s): State<AppState>, Name(name): Name, Me(me): Me, headers: HeaderMap) -> Result<StatusCode, ApiError> {
    let me = me.ok_or_else(not_logged_in)?;
    crate::auth::limit(&s, &format!("rl:follow:name:{}", me.name), CHURN_WINDOW_SECS, CHURN_PER_HOUR, "too many changes. wait an hour").await?;
    if let Some((followed, followed_name)) = follow_as(&s.db, me.id, &me.name, name).await? {
        notify::followed(&s, followed, &followed_name, &me).await;
        tell_own_pages(&s, &me, &headers).await;
    }
    Ok(StatusCode::NO_CONTENT)
}

async fn account_named(conn: &mut PgConnection, mut name: String) -> Result<(Uuid, String), sqlx::Error> {
    loop {
        name = auth::renamed_to(&mut *conn, &name).await?.unwrap_or(name);
        let there: Option<Uuid> = sqlx::query_scalar("SELECT id FROM users WHERE name = $1 FOR KEY SHARE").bind(&name).fetch_optional(&mut *conn).await?;
        if let Some(id) = there {
            return Ok((id, name));
        }
        let mut fresh = conn.begin().await?;
        let made: Option<Uuid> = sqlx::query_scalar("INSERT INTO users (name) VALUES ($1) ON CONFLICT (name) DO NOTHING RETURNING id")
            .bind(&name)
            .fetch_optional(&mut *fresh)
            .await?;
        if let Some(id) = made {
            if !auth::is_held(&mut *fresh, &name, None).await? {
                fresh.commit().await?;
                return Ok((id, name));
            }
        }
        fresh.rollback().await?;
    }
}

pub(crate) async fn follow_as(db: &PgPool, me_id: Uuid, me_name: &str, name: String) -> Result<Option<(Uuid, String)>, ApiError> {
    let name = auth::renamed_to(db, &name).await?.unwrap_or(name);
    if name == me_name {
        return Err(that_is_you());
    }
    if stats(db, &name, Some(me_id)).await?.following {
        return Ok(None);
    }
    let mut tx = db.begin().await?;
    sqlx::query("SELECT 1 FROM users WHERE id = $1 FOR NO KEY UPDATE").bind(me_id).execute(&mut *tx).await?;
    room_for_one(&mut tx, me_id).await?;
    let (followed, name) = account_named(&mut tx, name).await?;
    if followed == me_id {
        return Err(that_is_you());
    }
    let made = add_follow(&mut tx, me_id, followed).await?;
    tx.commit().await?;
    if made {
        log::info!("{me_name}: follows {name}");
    }
    Ok(made.then_some((followed, name)))
}

async fn room_for_one(tx: &mut PgConnection, me: Uuid) -> Result<(), ApiError> {
    let count: i64 = sqlx::query_scalar("SELECT count(*) FROM follows WHERE follower_id = $1").bind(me).fetch_one(tx).await?;
    if count >= FOLLOWS_PER_LOGIN {
        return Err(ApiError::new(StatusCode::FORBIDDEN, format!("{FOLLOWS_PER_LOGIN} is the max. remove one")));
    }
    Ok(())
}

async fn add_follow(tx: &mut PgConnection, me: Uuid, followed: Uuid) -> Result<bool, sqlx::Error> {
    let done = sqlx::query("INSERT INTO follows (follower_id, followed_id) VALUES ($1, $2) ON CONFLICT DO NOTHING").bind(me).bind(followed).execute(&mut *tx).await?;
    let made = done.rows_affected() > 0;
    if made {
        notify::follow_marks(tx, followed, &[me]).await?;
    }
    Ok(made)
}

async fn follow_once(tx: &mut PgConnection, me: Uuid, them: Uuid) -> Result<bool, ApiError> {
    let there: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM follows WHERE follower_id = $1 AND followed_id = $2)").bind(me).bind(them).fetch_one(&mut *tx).await?;
    if there {
        return Ok(false);
    }
    room_for_one(tx, me).await?;
    Ok(add_follow(tx, me, them).await?)
}

pub(crate) async fn befriend(tx: &mut PgConnection, a: Uuid, b: Uuid) -> Result<(bool, bool), ApiError> {
    Ok((follow_once(tx, a, b).await?, follow_once(tx, b, a).await?))
}

async fn unfollow(State(s): State<AppState>, Name(name): Name, Me(me): Me, headers: HeaderMap) -> Result<StatusCode, ApiError> {
    let me = me.ok_or_else(not_logged_in)?;
    crate::auth::limit(&s, &format!("rl:follow:name:{}", me.name), CHURN_WINDOW_SECS, CHURN_PER_HOUR, "too many changes. wait an hour").await?;
    let mut gone = unfollow_named(&s.db, me.id, &name).await?;
    if gone.is_none() {
        let now = auth::renamed_to(&s.db, &name).await?.unwrap_or(name);
        gone = unfollow_named(&s.db, me.id, &now).await?;
    }
    if let Some((them, name)) = gone {
        log::info!("{}: unfollows {name}", me.name);
        notify::unfollowed(&s, me.id, them).await;
        tell_own_pages(&s, &me, &headers).await;
    }
    Ok(StatusCode::NO_CONTENT)
}

async fn unfollow_named(db: &PgPool, me: Uuid, name: &str) -> Result<Option<(Uuid, String)>, sqlx::Error> {
    sqlx::query_as("DELETE FROM follows f USING users u WHERE u.id = f.followed_id AND f.follower_id = $1 AND u.name = $2 RETURNING u.id, u.name")
        .bind(me)
        .bind(name)
        .fetch_optional(db)
        .await
}

fn followed_json((name, verified, avatar, bio, followed_at, mutual, _, oauth_verified, has_page): &FollowedRow, word: Presence) -> Value {
    json!({ "name": name, "verified": verified, "oauth_verified": oauth_verified, "avatar": avatar, "bio": bio, "presence": word, "followed_at": followed_at, "mutual": mutual, "has_page": has_page })
}

async fn following_rows(db: &PgPool, me: Uuid) -> Result<Vec<FollowedRow>, sqlx::Error> {
    sqlx::query_as(concat!(
        "SELECT u.name, u.password_hash IS NOT NULL, (EXTRACT(EPOCH FROM u.avatar_at))::bigint, u.bio, f.followed_at,
                EXISTS (SELECT 1 FROM follows b WHERE b.follower_id = u.id AND b.followed_id = $1), u.status, ",
        crate::oauth::linked_sql!("u"),
        ", ",
        crate::about_blocks::has_page_sql!("u"),
        " FROM follows f JOIN users u ON u.id = f.followed_id
         WHERE f.follower_id = $1
         ORDER BY f.followed_at DESC",
    ))
    .bind(me)
    .fetch_all(db)
    .await
}

async fn following(State(s): State<AppState>, Me(me): Me) -> ApiResult {
    let me = me.ok_or_else(not_logged_in)?;
    let rows = following_rows(&s.db, me.id).await?;
    let people: Vec<(String, Status)> = rows.iter().map(|r| choice(&r.0, &r.6)).collect();
    let words = words(&s, &people).await?;
    let mut list: Vec<(u8, usize, Value)> = rows
        .iter()
        .enumerate()
        .map(|(i, row)| {
            let word = words.get(&row.0).copied().unwrap_or(Presence::Offline);
            (rank(word), i, followed_json(row, word))
        })
        .collect();
    list.sort_by_key(|(r, i, _)| (*r, *i));
    Ok(Json(Value::Array(list.into_iter().map(|(_, _, v)| v).collect())))
}

#[derive(Deserialize, Default)]
struct SearchQuery {
    #[serde(default)]
    q: String,
}

pub(crate) fn clean_query(raw: &str) -> String {
    raw.trim().to_lowercase().chars().filter(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || *c == '_' || *c == '-').take(32).collect()
}

fn search_pattern(q: &str) -> String {
    let letters = q.replace('_', "\\_");
    if q.len() < SEARCH_ANYWHERE_FROM {
        format!("{letters}%")
    } else {
        format!("%{letters}%")
    }
}

type PersonRow = (String, bool, Option<i64>, String, bool, String, bool, bool);

#[derive(sqlx::FromRow)]
pub(crate) struct HitRow {
    pub(crate) name: String,
    pub(crate) verified: bool,
    pub(crate) avatar: Option<i64>,
    pub(crate) bio: String,
    pub(crate) following: bool,
    pub(crate) added_you: bool,
    pub(crate) status: String,
    pub(crate) oauth_verified: bool,
    pub(crate) has_page: bool,
    pub(crate) total: i64,
}

pub(crate) async fn search_rows(db: impl sqlx::PgExecutor<'_>, q: &str, me: Option<Uuid>, limit: i64) -> Result<Vec<HitRow>, sqlx::Error> {
    sqlx::query_as(concat!(
        "SELECT u.name, u.password_hash IS NOT NULL AS verified, (EXTRACT(EPOCH FROM u.avatar_at))::bigint AS avatar, u.bio,
                EXISTS (SELECT 1 FROM follows f WHERE f.follower_id = $2 AND f.followed_id = u.id) AS following,
                EXISTS (SELECT 1 FROM follows f WHERE f.follower_id = u.id AND f.followed_id = $2) AS added_you, u.status, ",
        crate::oauth::linked_sql!("u"),
        " AS oauth_verified, ",
        crate::about_blocks::has_page_sql!("u"),
        " AS has_page, hit.total
         FROM (SELECT u.id, count(*) OVER () AS total FROM users u
               WHERE u.name LIKE $4
               ORDER BY u.name = $1 DESC, starts_with(u.name, $1) DESC, (u.password_hash IS NOT NULL) DESC, u.name
               LIMIT $3) hit
         JOIN users u ON u.id = hit.id
         ORDER BY u.name = $1 DESC, starts_with(u.name, $1) DESC, (u.password_hash IS NOT NULL) DESC, u.name",
    ))
    .bind(q)
    .bind(me)
    .bind(limit)
    .bind(search_pattern(q))
    .fetch_all(db)
    .await
}

async fn people_rows(db: &PgPool, me: Option<Uuid>) -> Result<Vec<PersonRow>, sqlx::Error> {
    sqlx::query_as(concat!(
        "SELECT u.name, u.password_hash IS NOT NULL, (EXTRACT(EPOCH FROM u.avatar_at))::bigint, u.bio,
                EXISTS (SELECT 1 FROM follows f WHERE f.follower_id = $1 AND f.followed_id = u.id), u.status, ",
        crate::oauth::linked_sql!("u"),
        ", ",
        crate::about_blocks::has_page_sql!("u"),
        " FROM users u
         ORDER BY (u.password_hash IS NOT NULL) DESC, u.updated_at DESC
         LIMIT $2",
    ))
    .bind(me)
    .bind(PEOPLE_SCAN)
    .fetch_all(db)
    .await
}

async fn search(State(s): State<AppState>, Me(me): Me, headers: HeaderMap, q: Result<Query<SearchQuery>, QueryRejection>) -> ApiResult {
    let Query(q) = q?;
    let q = clean_query(&q.q);
    if q.is_empty() {
        return Ok(Json(json!([])));
    }
    crate::auth::limit(&s, &format!("rl:search:ip:{}", counted_ip(&headers)), SEARCH_WINDOW_SECS, SEARCH_PER_MINUTE, "too many searches. wait a minute").await?;
    let rows = search_rows(&s.db, &q, me.as_ref().map(|a| a.id), SEARCH_LIMIT).await?;
    let people: Vec<(String, Status)> = rows.iter().map(|r| choice(&r.name, &r.status)).collect();
    let words = words(&s, &people).await?;
    let out = rows.into_iter().map(|r| {
        let word = words.get(&r.name).copied().unwrap_or(Presence::Offline);
        json!({ "name": r.name, "verified": r.verified, "oauth_verified": r.oauth_verified, "avatar": r.avatar, "bio": r.bio, "presence": word, "following": r.following, "has_page": r.has_page })
    });
    Ok(Json(Value::Array(out.collect())))
}

async fn people(State(s): State<AppState>, Me(me): Me) -> ApiResult {
    let rows = people_rows(&s.db, me.as_ref().map(|a| a.id)).await?;
    let people: Vec<(String, Status)> = rows.iter().map(|r| choice(&r.0, &r.5)).collect();
    let words = words(&s, &people).await?;
    let mut list: Vec<(u8, usize, Value)> = rows
        .into_iter()
        .enumerate()
        .map(|(i, (name, verified, avatar, bio, following, _, oauth_verified, has_page))| {
            let word = words.get(&name).copied().unwrap_or(Presence::Offline);
            (rank(word), i, json!({ "name": name, "verified": verified, "oauth_verified": oauth_verified, "avatar": avatar, "bio": bio, "presence": word, "following": following, "has_page": has_page }))
        })
        .collect();
    list.sort_by_key(|(r, i, _)| (*r, *i));
    list.truncate(PEOPLE_LIMIT);
    Ok(Json(Value::Array(list.into_iter().map(|(_, _, v)| v).collect())))
}

pub(crate) fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/users/{name}/follow", post(follow))
        .route("/api/users/{name}/unfollow", post(unfollow))
        .route("/api/following", get(following))
        .route("/api/search", get(search))
        .route("/api/people", get(people))
}

#[cfg(test)]
mod tests {
    use axum::response::IntoResponse;

    use super::*;
    use crate::auth::tests::{edges_of, rename_unfinished, row, rows_named, test_db, until_waiting_on};

    #[tokio::test]
    #[ignore]
    async fn a_member_of_an_nsfw_group_stays_findable() {
        let pool = test_db().await;
        let run = std::process::id();
        let group = format!("nsfwf{run}");
        let name = format!("nsf{run}");
        sqlx::query("INSERT INTO groups (name, badge, color, public, adult_content) VALUES ($1, 'NS', '#5865f2', true, true)").bind(&group).execute(&pool).await.unwrap();
        let member = row(&pool, &name, Some("h")).await;
        let fan = row(&pool, &format!("nsfan{run}"), Some("h")).await;
        assert!(crate::groups::add_member(&pool, member, &group).await.unwrap().joined);
        let found = search_rows(&pool, &name, Some(fan), SEARCH_LIMIT).await.unwrap();
        assert!(found.iter().any(|r| r.name == name), "user search still finds them");
        let people = people_rows(&pool, Some(fan)).await.unwrap();
        assert!(people.iter().any(|r| r.0 == name), "the people list still lists them");
        sqlx::query("INSERT INTO follows (follower_id, followed_id) VALUES ($1, $2)").bind(fan).bind(member).execute(&pool).await.unwrap();
        let followed = search_rows(&pool, &name, Some(fan), SEARCH_LIMIT).await.unwrap();
        assert!(followed.iter().any(|r| r.name == name && r.following), "following them still works");
        assert!(crate::groups::badge_of(&pool, &name).await.unwrap().is_none(), "only the nsfw group's badge stays off their card");
        sqlx::query("DELETE FROM groups WHERE name = $1").bind(&group).execute(&pool).await.unwrap();
        sqlx::query("DELETE FROM users WHERE id = ANY($1)").bind(vec![member, fan]).execute(&pool).await.unwrap();
    }

    #[tokio::test]
    #[ignore]
    async fn following_a_held_name_follows_the_account_that_holds_it() {
        let pool = test_db().await;
        let run = std::process::id();
        let old = format!("alice4-{run}");
        let new = format!("nova4-{run}");
        let alice = row(&pool, &old, Some("alice-hash")).await;
        let fan_name = format!("fan4-{run}");
        let fan = row(&pool, &fan_name, Some("fan-hash")).await;
        let other_name = format!("other4-{run}");
        let other = row(&pool, &other_name, Some("other-hash")).await;
        sqlx::query("UPDATE users SET name = $2, renamed_at = now() WHERE id = $1").bind(alice).bind(&new).execute(&pool).await.unwrap();
        sqlx::query("INSERT INTO held_names (name, user_id, until) VALUES ($1, $2, now() + interval '30 days')")
            .bind(&old)
            .bind(alice)
            .execute(&pool)
            .await
            .unwrap();

        follow_as(&pool, fan, &fan_name, old.clone()).await.expect("a follow");
        let followed: Vec<Uuid> = edges_of(&pool, fan).await.into_iter().map(|(id, _)| id).collect();
        assert_eq!(followed, vec![alice], "the edge points at the account, not a row under the held name");
        let ghosts: i64 = sqlx::query_scalar("SELECT count(*) FROM users WHERE name = $1").bind(&old).fetch_one(&pool).await.unwrap();
        assert_eq!(ghosts, 0, "no bare row under a held name");
        assert_eq!(stats(&pool, &new, Some(fan)).await.unwrap(), Stats { followers: 1, following: true, follows_you: false });

        let err = follow_as(&pool, alice, &new, old.clone()).await.expect_err("that is you");
        assert_eq!(err.message(), "that is you");
        assert_eq!(err.into_response().status(), StatusCode::BAD_REQUEST);
        assert_eq!(edges_of(&pool, alice).await, vec![]);

        sqlx::query("UPDATE held_names SET until = now() - interval '1 second' WHERE name = $1").bind(&old).execute(&pool).await.unwrap();
        follow_as(&pool, other, &other_name, old.clone()).await.expect("a follow");
        let bare: Uuid = sqlx::query_scalar("SELECT id FROM users WHERE name = $1 AND password_hash IS NULL")
            .bind(&old)
            .fetch_one(&pool)
            .await
            .expect("a bare row under the free name");
        assert_ne!(bare, alice);
        let followed: Vec<Uuid> = edges_of(&pool, other).await.into_iter().map(|(id, _)| id).collect();
        assert_eq!(followed, vec![bare]);
        assert_eq!(stats(&pool, &new, Some(other)).await.unwrap(), Stats { followers: 1, following: false, follows_you: false });
    }

    #[tokio::test]
    #[ignore]
    async fn following_a_name_during_its_rename_follows_the_renamed_account() {
        let pool = test_db().await;
        let watch = test_db().await;
        let run = std::process::id();
        let old = format!("midold7-{run}");
        let new = format!("midnew7-{run}");
        let alice = row(&pool, &old, Some("alice-hash")).await;
        let fan_name = format!("midfan7-{run}");
        let fan = row(&pool, &fan_name, Some("fan-hash")).await;
        let (rename, pid) = rename_unfinished(&watch, alice, &old, &new).await;
        let (db, name) = (pool.clone(), old.clone());
        let asked = tokio::spawn(async move { follow_as(&db, fan, &fan_name, name).await });
        until_waiting_on(&watch, pid).await;
        rename.commit().await.unwrap();
        let made = asked.await.unwrap().expect("a follow");
        assert_eq!(rows_named(&pool, &old).await, 0, "no leftover account under the old name");
        assert_eq!(made, Some((alice, new)));
        let followed: Vec<Uuid> = edges_of(&pool, fan).await.into_iter().map(|(id, _)| id).collect();
        assert_eq!(followed, vec![alice]);
    }

    #[tokio::test]
    #[ignore]
    async fn a_leftover_under_a_held_name_can_be_unfollowed() {
        let pool = test_db().await;
        let run = std::process::id();
        let old = format!("midold8-{run}");
        let alice = row(&pool, &old, Some("alice-hash")).await;
        let fan_name = format!("midfan8-{run}");
        let fan = row(&pool, &fan_name, Some("fan-hash")).await;
        let (rename, _) = rename_unfinished(&pool, alice, &old, &format!("midnew8-{run}")).await;
        rename.commit().await.unwrap();
        let leftover = row(&pool, &old, None).await;
        for followed in [alice, leftover] {
            sqlx::query("INSERT INTO follows (follower_id, followed_id) VALUES ($1, $2)").bind(fan).bind(followed).execute(&pool).await.unwrap();
        }
        let s = crate::test_state(pool.clone(), crate::shield::Config::from_vars(|_| None)).await;
        let me = || Me(Some(auth::Account { id: fan, name: fan_name.clone() }));

        assert_eq!(unfollow(State(s.clone()), Name(old.clone()), me(), HeaderMap::new()).await.expect("an unfollow"), StatusCode::NO_CONTENT);
        let followed: Vec<Uuid> = edges_of(&pool, fan).await.into_iter().map(|(id, _)| id).collect();
        assert_eq!(followed, vec![alice], "the leftover goes and the real follow stays");

        assert_eq!(unfollow(State(s), Name(old), me(), HeaderMap::new()).await.expect("an unfollow"), StatusCode::NO_CONTENT);
        assert_eq!(edges_of(&pool, fan).await, vec![], "with no leftover the old name still means the renamed account");
    }

    #[tokio::test]
    #[ignore]
    async fn a_follow_is_told_once_whether_or_not_a_notice_is_made() {
        let s = crate::test_state(test_db().await, crate::shield::Config::from_vars(|_| None)).await;
        let run = std::process::id();
        let fan = auth::Account { id: row(&s.db, &format!("ftell{run}-fan"), Some("h")).await, name: format!("ftell{run}-fan") };
        let star = format!("ftell{run}-star");
        let star_id = row(&s.db, &star, Some("h")).await;
        let last: redis::streams::StreamRangeReply = redis::AsyncCommands::xrevrange_count(&mut s.redis.clone(), presence::EVENTS_KEY, "+", "-", 1).await.unwrap();
        let since = last.ids.first().map_or("0-0".to_owned(), |e| e.id.clone());
        let told = || async {
            let after: redis::streams::StreamRangeReply = redis::AsyncCommands::xrange(&mut s.redis.clone(), presence::EVENTS_KEY, format!("({since}"), "+").await.unwrap();
            let count = |kind: &str| after.ids.iter().filter(|e| e.get::<String>("type").as_deref() == Some(kind) && e.map.values().any(|v| redis::from_redis_value_ref::<String>(v).is_ok_and(|v| v.contains(&star)))).count();
            (count("follows_changed"), count("notify"))
        };
        let press = || follow(State(s.clone()), Name(star.clone()), Me(Some(fan.clone())), HeaderMap::new());
        press().await.unwrap();
        let first = told().await;
        press().await.unwrap();
        let again = told().await;
        assert!(unfollow_named(&s.db, fan.id, &star).await.unwrap().is_some());
        press().await.unwrap();
        let older_notice = told().await;
        assert!(unfollow_named(&s.db, fan.id, &star).await.unwrap().is_some());
        sqlx::query("DELETE FROM notifications WHERE user_id = $1").bind(star_id).execute(&s.db).await.unwrap();
        sqlx::query("UPDATE users SET notify = '{\"follow\": false}' WHERE id = $1").bind(star_id).execute(&s.db).await.unwrap();
        press().await.unwrap();
        let switched_off = told().await;
        let rows: i64 = sqlx::query_scalar("SELECT count(*) FROM notifications WHERE user_id = $1").bind(star_id).fetch_one(&s.db).await.unwrap();
        sqlx::query("DELETE FROM users WHERE id = ANY($1)").bind(vec![fan.id, star_id]).execute(&s.db).await.unwrap();
        assert_eq!([first, again, older_notice, switched_off], [(1, 1), (1, 1), (2, 1), (3, 1)]);
        assert_eq!(rows, 0);
    }

    #[tokio::test]
    #[ignore]
    async fn a_cancelled_friend_request_leaves_the_bell_and_asking_again_never_rings() {
        let s = crate::test_state(test_db().await, crate::shield::Config::from_vars(|_| None)).await;
        let run = std::process::id();
        let [fan, star] = ["fan", "star"].map(|who| format!("fgone{run}-{who}"));
        let fan = auth::Account { id: row(&s.db, &fan, Some("h")).await, name: fan };
        let star = auth::Account { id: row(&s.db, &star, Some("h")).await, name: star };
        let mut since = "$".to_owned();
        let mut heard = async || -> Vec<(String, i64)> {
            let last: redis::streams::StreamRangeReply = redis::AsyncCommands::xrevrange_count(&mut s.redis.clone(), presence::EVENTS_KEY, "+", "-", 1).await.unwrap();
            let before = std::mem::replace(&mut since, last.ids.first().map_or("0-0".to_owned(), |e| e.id.clone()));
            if before == "$" {
                return Vec::new();
            }
            let after: redis::streams::StreamRangeReply = redis::AsyncCommands::xrange(&mut s.redis.clone(), presence::EVENTS_KEY, format!("({before}"), &since).await.unwrap();
            let of_star = after.ids.iter().filter_map(|e| {
                let field = |key: &str| e.get::<String>(key).unwrap_or_default();
                match field("type").as_str() {
                    "notify" => serde_json::from_str::<Value>(&field("to")).unwrap()[&star.name].as_i64().map(|id| ("rings".to_owned(), id)),
                    what @ ("notify_removed" | "notify_back") if field("name") == star.name => Some((what.to_owned(), field("id").parse().unwrap())),
                    _ => None,
                }
            });
            of_star.collect()
        };
        let bell = async || -> Vec<(i64, bool)> {
            let Json(list) = notify::list(State(s.clone()), HeaderMap::new(), Me(Some(star.clone()))).await.unwrap();
            list["items"].as_array().unwrap().iter().map(|n| (n["id"].as_i64().unwrap(), n["read"].as_bool().unwrap())).collect()
        };
        let press = |from: &auth::Account, to: &auth::Account| follow(State(s.clone()), Name(to.name.clone()), Me(Some(from.clone())), HeaderMap::new());
        let undo = |from: &auth::Account, to: &auth::Account| unfollow(State(s.clone()), Name(to.name.clone()), Me(Some(from.clone())), HeaderMap::new());
        let told = |what: &str, id: i64| vec![(what.to_owned(), id)];

        let mut ears = crate::events::tests::Ears::of(&[&star.name, &fan.name]).await;
        heard().await;
        press(&fan, &star).await.unwrap();
        let [(id, false)] = bell().await[..] else { panic!("one new row") };
        assert_eq!(heard().await, told("rings", id));

        undo(&fan, &star).await.unwrap();
        assert_eq!((bell().await, heard().await), (vec![], told("notify_removed", id)), "the row goes with the request");
        assert!(!notify::inbox_read(&s.db, star.id, false, i64::MAX).await.unwrap(), "a row nobody can see is not read");

        press(&fan, &star).await.unwrap();
        assert_eq!((bell().await, heard().await), (vec![(id, false)], told("notify_back", id)), "asked again: the same row, still new, without a ring");
        assert_eq!(ears.heard("notify_back").await, [vec![json!({ "type": "notify_back", "name": star.name, "id": id })], vec![]], "only the one who was asked hears it");
        assert!(notify::inbox_read(&s.db, star.id, false, i64::MAX).await.unwrap());

        for round in 0..5 {
            undo(&fan, &star).await.unwrap();
            assert_eq!((bell().await, heard().await), (vec![], told("notify_removed", id)), "round {round}");
            press(&fan, &star).await.unwrap();
            assert_eq!((bell().await, heard().await), (vec![(id, true)], told("notify_back", id)), "round {round}: read stays read");
        }

        press(&star, &fan).await.unwrap();
        undo(&fan, &star).await.unwrap();
        assert_eq!((bell().await, heard().await), (vec![(id, true)], vec![]), "a friend who leaves is not told");
        undo(&star, &fan).await.unwrap();
        assert_eq!((bell().await, heard().await), (vec![], told("notify_removed", id)), "nobody asks for anything any more");

        sqlx::query("DELETE FROM users WHERE id = ANY($1)").bind(vec![fan.id, star.id]).execute(&s.db).await.unwrap();
    }

    #[tokio::test]
    #[ignore]
    async fn a_friend_request_taken_back_stays_over_when_the_one_asked_adds_them() {
        let s = crate::test_state(test_db().await, crate::shield::Config::from_vars(|_| None)).await;
        let run = std::process::id();
        let [fan, star] = ["fan", "star"].map(|who| format!("fback{run}-{who}"));
        let fan = auth::Account { id: row(&s.db, &fan, Some("h")).await, name: fan };
        let star = auth::Account { id: row(&s.db, &star, Some("h")).await, name: star };
        let bell = async |of: &auth::Account| -> Vec<(i64, bool)> {
            let Json(list) = notify::list(State(s.clone()), HeaderMap::new(), Me(Some(of.clone()))).await.unwrap();
            list["items"].as_array().unwrap().iter().map(|n| (n["id"].as_i64().unwrap(), n["read"].as_bool().unwrap())).collect()
        };
        let press = |from: &auth::Account, to: &auth::Account| follow(State(s.clone()), Name(to.name.clone()), Me(Some(from.clone())), HeaderMap::new());
        let undo = |from: &auth::Account, to: &auth::Account| unfollow(State(s.clone()), Name(to.name.clone()), Me(Some(from.clone())), HeaderMap::new());

        press(&fan, &star).await.unwrap();
        let [(id, false)] = bell(&star).await[..] else { panic!("one new row") };
        undo(&fan, &star).await.unwrap();
        assert_eq!(bell(&star).await, vec![], "the row goes with the request");

        for round in 0..2 {
            press(&star, &fan).await.unwrap();
            assert_eq!(bell(&star).await, vec![], "round {round}: only star added somebody");
            assert_eq!(bell(&fan).await.len(), 1, "round {round}: fan was added");
            assert!(!notify::inbox_read(&s.db, star.id, false, i64::MAX).await.unwrap(), "round {round}: a row nobody can see is not read");
            undo(&star, &fan).await.unwrap();
            assert_eq!((bell(&star).await, bell(&fan).await), (vec![], vec![]), "round {round}");
        }

        press(&star, &fan).await.unwrap();
        press(&fan, &star).await.unwrap();
        assert_eq!(bell(&star).await, vec![(id, false)], "fan added star again: the same row, without a second one");
        undo(&fan, &star).await.unwrap();
        assert_eq!(bell(&star).await, vec![(id, false)], "a friend who leaves is not told, the row stays");
        undo(&star, &fan).await.unwrap();
        press(&star, &fan).await.unwrap();
        assert_eq!(bell(&star).await, vec![], "both were gone, and only star came back");

        sqlx::query("DELETE FROM users WHERE id = ANY($1)").bind(vec![fan.id, star.id]).execute(&s.db).await.unwrap();
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore]
    async fn two_who_add_each_other_at_once_both_keep_the_notice() {
        let pool = test_db().await;
        let url = std::env::var("TEST_DATABASE_URL").unwrap();
        let wide = sqlx::postgres::PgPoolOptions::new().max_connections(8).connect(&url).await.unwrap();
        let run = std::process::id();
        let [a_name, b_name] = ["a", "b"].map(|who| format!("fboth{run}-{who}"));
        let (a, b) = (row(&pool, &a_name, Some("h")).await, row(&pool, &b_name, Some("h")).await);
        sqlx::query("INSERT INTO notifications (user_id, kind, actor_id) VALUES ($1, 'follow', $2), ($2, 'follow', $1)").bind(a).bind(b).execute(&pool).await.unwrap();
        for round in 0..60 {
            sqlx::query("DELETE FROM follows WHERE follower_id = ANY($1)").bind(vec![a, b]).execute(&pool).await.unwrap();
            let (one, two) = tokio::join!(follow_as(&wide, a, &a_name, b_name.clone()), follow_as(&wide, b, &b_name, a_name.clone()));
            assert!(one.unwrap().is_some() && two.unwrap().is_some(), "round {round}");
            for (left, stays) in [(a, b), (b, a)] {
                sqlx::query("DELETE FROM follows WHERE follower_id = $1").bind(left).execute(&pool).await.unwrap();
                assert_eq!(notify::ids_shown(&pool, stays).await.len(), 1, "round {round}: a friend who left was a friend");
                sqlx::query("INSERT INTO follows (follower_id, followed_id) VALUES ($1, $2)").bind(left).bind(stays).execute(&pool).await.unwrap();
            }
        }
        sqlx::query("DELETE FROM users WHERE id = ANY($1)").bind(vec![a, b]).execute(&pool).await.unwrap();
    }

    #[tokio::test]
    #[ignore]
    async fn a_follow_and_an_unfollow_are_told_to_the_followers_own_pages() {
        let s = crate::test_state(test_db().await, crate::shield::Config::from_vars(|_| None)).await;
        let run = std::process::id();
        let ann = auth::Account { id: row(&s.db, &format!("fown{run}-ann"), Some("h")).await, name: format!("fown{run}-ann") };
        let ben = format!("fown{run}-ben");
        let ben_id = row(&s.db, &ben, Some("h")).await;
        let cookie = format!("login={}", auth::open_login(&s.db, &ann).await.unwrap());
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let app = crate::router(s.clone());
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        let last = || async {
            let last: redis::streams::StreamRangeReply = redis::AsyncCommands::xrevrange_count(&mut s.redis.clone(), presence::EVENTS_KEY, "+", "-", 1).await.unwrap();
            last.ids.first().map_or("0-0".to_owned(), |e| e.id.clone())
        };
        let mut told = Vec::new();
        for (what, page) in [("follow", Some("7")), ("follow", Some("7")), ("unfollow", Some("7")), ("unfollow", Some("7")), ("follow", None), ("unfollow", Some("not a page"))] {
            let since = last().await;
            let ask = reqwest::Client::new().post(format!("{base}/api/users/{ben}/{what}")).header("cookie", &cookie).header("x-forwarded-for", format!("test-{run}"));
            let res = page.map_or(ask.try_clone().unwrap(), |page| ask.header("x-page", page)).send().await.unwrap();
            assert_eq!(res.status().as_u16(), 204);
            let after: redis::streams::StreamRangeReply = redis::AsyncCommands::xrange(&mut s.redis.clone(), presence::EVENTS_KEY, format!("({since}"), "+").await.unwrap();
            let changed = after.ids.iter().filter(|e| e.get::<String>("type").as_deref() == Some("follows_changed"));
            let mine = changed.filter_map(|e| {
                let name: String = e.get("name")?;
                let who = if name == ann.name { "ann" } else if name == ben { "ben" } else { return None };
                Some((who, e.get::<u64>("by")))
            });
            told.push(mine.collect::<Vec<_>>());
        }
        sqlx::query("DELETE FROM notifications WHERE user_id = $1").bind(ben_id).execute(&s.db).await.unwrap();
        sqlx::query("DELETE FROM logins WHERE user_id = $1").bind(ann.id).execute(&s.db).await.unwrap();
        sqlx::query("DELETE FROM users WHERE id = ANY($1)").bind(vec![ann.id, ben_id]).execute(&s.db).await.unwrap();
        assert_eq!(told, [vec![("ben", None), ("ann", Some(7))], vec![], vec![("ann", Some(7))], vec![], vec![("ben", None), ("ann", None)], vec![("ann", None)]]);
    }

    #[test]
    fn queries_keep_the_name_letters() {
        assert_eq!(clean_query(" Ali ce! "), "alice");
        assert_eq!(clean_query("a_b-c"), "a_b-c");
        assert_eq!(clean_query("%"), "");
        assert_eq!(clean_query("a\\b"), "ab");
        assert_eq!(clean_query(&"x".repeat(40)).len(), 32);
    }

    #[test]
    fn few_letters_start_a_name_and_more_are_anywhere_in_it() {
        assert_eq!(search_pattern("a"), "a%");
        assert_eq!(search_pattern("al"), "al%");
        assert_eq!(search_pattern("ali"), "%ali%");
        assert_eq!(search_pattern("a_"), "a\\_%");
        assert_eq!(search_pattern("a_b_"), "%a\\_b\\_%");
    }

    #[test]
    fn online_sorts_first() {
        assert!(rank(Presence::Online) < rank(Presence::Dnd));
        assert!(rank(Presence::Dnd) < rank(Presence::Offline));
    }

    #[tokio::test]
    #[ignore]
    async fn concurrent_follows_cannot_pass_the_cap_and_mutual_follows_finish() {
        let pool = test_db().await;
        let url = std::env::var("TEST_DATABASE_URL").unwrap();
        let wide = sqlx::postgres::PgPoolOptions::new().max_connections(16).connect(&url).await.unwrap();
        let run = std::process::id();
        let prefix = format!("fcap{run}-");
        let fan_name = format!("{prefix}fan");
        let fan = row(&pool, &fan_name, Some("h")).await;
        sqlx::query(
            "WITH made AS (INSERT INTO users (name) SELECT $2 || 'old' || i FROM generate_series(1, $3) i RETURNING id)
             INSERT INTO follows (follower_id, followed_id) SELECT $1, id FROM made",
        )
        .bind(fan)
        .bind(&prefix)
        .bind(FOLLOWS_PER_LOGIN as i32 - 5)
        .execute(&pool)
        .await
        .unwrap();
        let mut set = tokio::task::JoinSet::new();
        for i in 0..20 {
            let db = wide.clone();
            let (fan_name, name) = (fan_name.clone(), format!("{prefix}new{i}"));
            set.spawn(async move { follow_as(&db, fan, &fan_name, name).await });
        }
        let (mut made, mut refused) = (0, 0);
        while let Some(done) = set.join_next().await {
            match done.unwrap() {
                Ok(Some(_)) => made += 1,
                Ok(None) => panic!("not followed yet"),
                Err(err) => {
                    assert_eq!(err.into_response().status(), StatusCode::FORBIDDEN);
                    refused += 1;
                }
            }
        }
        assert_eq!((made, refused), (5, 15));
        assert_eq!(edges_of(&pool, fan).await.len() as i64, FOLLOWS_PER_LOGIN);

        let a_name = format!("{prefix}a");
        let b_name = format!("{prefix}b");
        let a = row(&pool, &a_name, Some("h")).await;
        let b = row(&pool, &b_name, Some("h")).await;
        for _ in 0..10 {
            sqlx::query("DELETE FROM follows WHERE follower_id = ANY($1)").bind(vec![a, b]).execute(&pool).await.unwrap();
            let (one, two) = tokio::join!(follow_as(&wide, a, &a_name, b_name.clone()), follow_as(&wide, b, &b_name, a_name.clone()));
            assert!(one.unwrap().is_some());
            assert!(two.unwrap().is_some());
        }

        sqlx::query("DELETE FROM users WHERE name LIKE $1").bind(format!("{prefix}%")).execute(&pool).await.unwrap();
    }
}
