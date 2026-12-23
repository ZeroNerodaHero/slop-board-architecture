use std::collections::{HashMap, HashSet};
use std::sync::{Arc, RwLock};
use std::time::Duration;

use axum::extract::rejection::QueryRejection;
use axum::extract::{Query, State};
use axum::routing::get;
use axum::{Json, Router};
use chrono::{NaiveDate, Utc};
use redis::AsyncCommands;
use serde::{Deserialize, Serialize};
use sqlx::PgPool;
use uuid::Uuid;

use crate::auth::Me;
use crate::timings::Redis;
use crate::{ApiResult, AppState};

const WINDOW_DAYS: i64 = 7;
const DAY_TTL_SECS: i64 = 8 * 24 * 3600;
pub(crate) const TOP: usize = 100;
const REFRESH_EVERY: Duration = Duration::from_secs(300);
const STALE_SECS: i64 = 2 * 300;
const TOP_KEY: &str = "trending:top100";
const TOP_TTL_SECS: u64 = 3600;
const SWAP: &str = "if redis.call('GET', KEYS[1]) == ARGV[1] then redis.call('SET', KEYS[1], ARGV[2], 'KEEPTTL') return 1 end return 0";

pub(crate) type Cache = Arc<RwLock<Arc<Top>>>;

#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) enum Event {
    Line,
    Reaction,
    Join,
    VoiceMinutes(i64),
}

impl Event {
    fn points(self) -> i64 {
        match self {
            Event::Line | Event::Reaction | Event::Join => 1,
            Event::VoiceMinutes(minutes) => minutes.max(0),
        }
    }
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
pub(crate) struct Group {
    pub(crate) name: String,
    pub(crate) slug: String,
    pub(crate) title: Option<String>,
    pub(crate) tag: Option<i32>,
    pub(crate) badge: String,
    pub(crate) color: String,
    pub(crate) text_color: Option<String>,
    pub(crate) about: String,
    pub(crate) icon: Option<i64>,
    pub(crate) banner: Option<i64>,
    pub(crate) public: bool,
    pub(crate) members: i64,
    pub(crate) created_at: i64,
    pub(crate) score: i64,
}

#[derive(Clone, Debug)]
pub(crate) struct Candidate {
    pub(crate) group: Group,
    pub(crate) adult: bool,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub(crate) struct Top {
    pub(crate) updated_at: i64,
    pub(crate) groups: Vec<Group>,
}

#[derive(Serialize)]
struct Shown<'a> {
    #[serde(flatten)]
    group: &'a Group,
    mine: bool,
}

#[derive(Serialize)]
struct Answer<'a> {
    updated_at: i64,
    groups: Vec<Shown<'a>>,
}

#[derive(Deserialize)]
struct TrendingQuery {
    limit: Option<i64>,
}

fn day_key(day: NaiveDate) -> String {
    format!("trending:{}", day.format("%Y%m%d"))
}

fn window(today: NaiveDate) -> Vec<NaiveDate> {
    (0..WINDOW_DAYS).map(|back| today - chrono::Duration::days(back)).collect()
}

pub(crate) fn sum_window(today: NaiveDate, days: &[(NaiveDate, HashMap<String, i64>)]) -> HashMap<String, i64> {
    let kept = window(today);
    let mut scores: HashMap<String, i64> = HashMap::new();
    for (day, counts) in days {
        if !kept.contains(day) {
            continue;
        }
        for (group, n) in counts {
            *scores.entry(group.clone()).or_default() += n;
        }
    }
    scores
}

fn listed(c: &Candidate) -> bool {
    c.group.public && !c.adult
}

pub(crate) fn rank(candidates: Vec<Candidate>, scores: &HashMap<String, i64>, limit: usize) -> Vec<Group> {
    let mut groups: Vec<Group> = candidates
        .into_iter()
        .filter(listed)
        .map(|c| Group { score: scores.get(&c.group.name).copied().unwrap_or(0).max(0), ..c.group })
        .collect();
    groups.sort_by(|a, b| {
        b.score
            .cmp(&a.score)
            .then(b.members.cmp(&a.members))
            .then(a.created_at.cmp(&b.created_at))
            .then(a.name.cmp(&b.name))
    });
    groups.truncate(limit.min(TOP));
    groups
}

fn cap(limit: Option<i64>) -> usize {
    limit.unwrap_or(TOP as i64).clamp(1, TOP as i64) as usize
}

fn mark_mine<'a>(groups: &'a [Group], mine: &HashSet<String>, limit: usize) -> Vec<Shown<'a>> {
    groups.iter().take(limit).map(|group| Shown { group, mine: mine.contains(&group.name) }).collect()
}

fn without(top: &Top, gone: &HashSet<String>) -> Option<Top> {
    let groups: Vec<Group> = top.groups.iter().filter(|g| !gone.contains(&g.name)).cloned().collect();
    (groups.len() < top.groups.len()).then_some(Top { updated_at: top.updated_at, groups })
}

async fn add(redis: &mut Redis, group: &str, n: i64) {
    let key = day_key(Utc::now().date_naive());
    let done: Result<(i64, bool), redis::RedisError> = redis::pipe().hincr(&key, group, n).expire(&key, DAY_TTL_SECS).query_async(redis).await;
    if let Err(e) = done {
        log::debug!("trending {group}: {e}");
    }
}

pub(crate) fn bump(redis: &Redis, group: &str, event: Event) {
    let n = event.points();
    if n <= 0 || group.is_empty() {
        return;
    }
    let mut redis = redis.clone();
    let group = group.to_owned();
    tokio::spawn(async move { add(&mut redis, &group, n).await });
}

async fn window_scores(redis: &Redis) -> Result<HashMap<String, i64>, redis::RedisError> {
    let today = Utc::now().date_naive();
    let days = window(today);
    let mut pipe = redis::pipe();
    for day in &days {
        pipe.hgetall(day_key(*day));
    }
    let hashes: Vec<HashMap<String, i64>> = pipe.query_async(&mut redis.clone()).await?;
    Ok(sum_window(today, &days.into_iter().zip(hashes).collect::<Vec<_>>()))
}

type CandidateRow = (String, String, Option<String>, Option<i32>, String, String, Option<String>, String, Option<i64>, Option<i64>, bool, bool, i64, i64);

async fn candidates(db: &PgPool) -> Result<Vec<Candidate>, sqlx::Error> {
    let rows: Vec<CandidateRow> = sqlx::query_as(
        "SELECT g.name, COALESCE(g.slug, g.name), g.title, g.tag, g.badge, g.color, g.text_color, g.about,
                (EXTRACT(EPOCH FROM g.icon_at))::bigint, (EXTRACT(EPOCH FROM g.banner_at))::bigint,
                g.public, g.adult_content,
                (SELECT count(*) FROM memberships m WHERE m.group_name = g.name),
                (EXTRACT(EPOCH FROM g.created_at))::bigint
         FROM groups g
         WHERE g.public AND NOT g.adult_content",
    )
    .fetch_all(db)
    .await?;
    Ok(rows
        .into_iter()
        .map(|(name, slug, title, tag, badge, color, text_color, about, icon, banner, public, adult, members, created_at)| Candidate {
            group: Group { name, slug, title, tag, badge, color, text_color, about, icon, banner, public, members, created_at, score: 0 },
            adult,
        })
        .collect())
}

async fn compute(s: &AppState) -> Result<Top, sqlx::Error> {
    let scores = window_scores(&s.redis).await.unwrap_or_else(|e| {
        log::debug!("trending scores: {e}");
        HashMap::new()
    });
    let groups = rank(candidates(&s.db).await?, &scores, TOP);
    Ok(Top { updated_at: Utc::now().timestamp(), groups })
}

fn keep(s: &AppState, top: Arc<Top>) {
    *s.trending.write().unwrap_or_else(|e| e.into_inner()) = top;
}

fn held(s: &AppState) -> Arc<Top> {
    s.trending.read().unwrap_or_else(|e| e.into_inner()).clone()
}

async fn share(s: &AppState, top: &Top) {
    let Ok(body) = serde_json::to_string(top) else { return };
    let done: Result<(), redis::RedisError> = s.redis.clone().set_ex(TOP_KEY, body, TOP_TTL_SECS).await;
    if let Err(e) = done {
        log::debug!("trending share: {e}");
    }
}

async fn shared_body(s: &AppState) -> Option<String> {
    s.redis.clone().get(TOP_KEY).await.map_err(|e| log::debug!("trending shared: {e}")).ok()?
}

async fn shared(s: &AppState) -> Option<Top> {
    serde_json::from_str(&shared_body(s).await?).ok()
}

async fn unshare(s: &AppState, gone: &HashSet<String>) {
    let Some(body) = shared_body(s).await else { return };
    let Some(top) = serde_json::from_str::<Top>(&body).ok().and_then(|top| without(&top, gone)) else { return };
    let Ok(next) = serde_json::to_string(&top) else { return };
    let done: Result<i64, redis::RedisError> = redis::cmd("EVAL").arg(SWAP).arg(1).arg(TOP_KEY).arg(body).arg(next).query_async(&mut s.redis.clone()).await;
    if let Err(e) = done {
        log::debug!("trending unshare: {e}");
    }
}

async fn still_listed(db: &PgPool, groups: &[Group], me: Option<Uuid>) -> Result<HashMap<String, bool>, sqlx::Error> {
    let names: Vec<&str> = groups.iter().map(|g| g.name.as_str()).collect();
    let rows: Vec<(String, bool)> = sqlx::query_as(
        "SELECT g.name, EXISTS (SELECT 1 FROM memberships m WHERE m.group_name = g.name AND m.user_id = $2)
         FROM groups g
         WHERE g.name = ANY($1) AND g.public AND NOT g.adult_content",
    )
    .bind(names)
    .bind(me)
    .fetch_all(db)
    .await?;
    Ok(rows.into_iter().collect())
}

async fn drop_gone(s: &AppState, have: Arc<Top>, listed: &HashMap<String, bool>) -> Arc<Top> {
    let gone: HashSet<String> = have.groups.iter().filter(|g| !listed.contains_key(&g.name)).map(|g| g.name.clone()).collect();
    let Some(top) = without(&have, &gone).map(Arc::new) else { return have };
    {
        let mut kept = s.trending.write().unwrap_or_else(|e| e.into_inner());
        if Arc::ptr_eq(&kept, &have) {
            *kept = top.clone();
        }
    }
    unshare(s, &gone).await;
    top
}

async fn refresh(s: &AppState) -> Option<Arc<Top>> {
    match compute(s).await {
        Ok(top) => {
            share(s, &top).await;
            let top = Arc::new(top);
            keep(s, top.clone());
            Some(top)
        }
        Err(e) => {
            log::warn!("trending: {e}");
            None
        }
    }
}

pub(crate) async fn refresh_loop(s: AppState) {
    let mut tick = tokio::time::interval(REFRESH_EVERY);
    tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
    loop {
        tick.tick().await;
        refresh(&s).await;
    }
}

async fn current(s: &AppState) -> Arc<Top> {
    let have = held(s);
    if have.updated_at + STALE_SECS > Utc::now().timestamp() {
        return have;
    }
    if let Some(top) = shared(s).await.filter(|top| top.updated_at > have.updated_at) {
        let top = Arc::new(top);
        keep(s, top.clone());
        return top;
    }
    if have.updated_at > 0 {
        return have;
    }
    refresh(s).await.unwrap_or(have)
}

async fn trending(State(s): State<AppState>, Me(me): Me, q: Result<Query<TrendingQuery>, QueryRejection>) -> ApiResult {
    let Query(q) = q?;
    let limit = cap(q.limit);
    let top = current(&s).await;
    let (top, mine) = match still_listed(&s.db, &top.groups, me.as_ref().map(|a| a.id)).await {
        Ok(listed) => (drop_gone(&s, top, &listed).await, listed.into_iter().filter(|(_, mine)| *mine).map(|(name, _)| name).collect()),
        Err(e) if me.is_none() => {
            log::warn!("trending listed: {e}");
            (top, HashSet::new())
        }
        Err(e) => return Err(e.into()),
    };
    let answer = Answer { updated_at: top.updated_at, groups: mark_mine(&top.groups, &mine, limit) };
    Ok(Json(serde_json::to_value(answer).unwrap_or_default()))
}

pub(crate) fn routes() -> Router<AppState> {
    Router::new().route("/api/groups/trending", get(trending).layer(axum::middleware::from_fn(crate::media::anon_public)))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn day(y: i32, m: u32, d: u32) -> NaiveDate {
        NaiveDate::from_ymd_opt(y, m, d).unwrap()
    }

    fn counts(pairs: &[(&str, i64)]) -> HashMap<String, i64> {
        pairs.iter().map(|(g, n)| (g.to_string(), *n)).collect()
    }

    fn candidate(name: &str, members: i64, created_at: i64) -> Candidate {
        Candidate {
            group: Group { name: name.into(), slug: name.into(), badge: "B".into(), color: "#fff".into(), public: true, members, created_at, ..Group::default() },
            adult: false,
        }
    }

    fn names(groups: &[Group]) -> Vec<&str> {
        groups.iter().map(|g| g.name.as_str()).collect()
    }

    #[test]
    fn the_window_is_today_and_six_days_back() {
        let today = day(2026, 3, 8);
        let days: Vec<(NaiveDate, HashMap<String, i64>)> = (0..8).map(|back| (today - chrono::Duration::days(back), counts(&[("a", 1 << back)]))).collect();
        let scores = sum_window(today, &days);
        assert_eq!(scores["a"], (0..7).map(|back| 1i64 << back).sum::<i64>());
        assert_eq!(window(today).len(), 7);
        assert_eq!(window(today)[6], day(2026, 3, 2));
        assert!(!window(today).contains(&day(2026, 3, 1)));
        assert!(sum_window(today, &[(day(2026, 3, 1), counts(&[("old", 50)]))]).is_empty());
        assert!(sum_window(today, &[(day(2026, 3, 9), counts(&[("future", 50)]))]).is_empty());
        assert_eq!(day_key(day(2026, 3, 2)), "trending:20260302");
    }

    #[test]
    fn adult_and_private_groups_never_trend() {
        let mut adult = candidate("adult", 50, 1);
        adult.adult = true;
        let mut private = candidate("private", 50, 1);
        private.group.public = false;
        let plain = candidate("plain", 1, 1);
        let scores = counts(&[("adult", 900), ("private", 900), ("plain", 1)]);
        assert_eq!(names(&rank(vec![adult, private, plain], &scores, TOP)), vec!["plain"]);
    }

    #[test]
    fn at_most_a_hundred() {
        let many: Vec<Candidate> = (0..150).map(|i| candidate(&format!("g{i}"), i, i)).collect();
        assert_eq!(rank(many.clone(), &HashMap::new(), 500).len(), 100);
        assert_eq!(rank(many, &HashMap::new(), 7).len(), 7);
        assert_eq!(cap(None), 100);
        assert_eq!(cap(Some(500)), 100);
        assert_eq!(cap(Some(0)), 1);
        assert_eq!(cap(Some(-3)), 1);
        assert_eq!(cap(Some(12)), 12);
    }

    #[test]
    fn anyone_signed_out_owns_nothing() {
        let groups = rank(vec![candidate("a", 3, 1), candidate("b", 2, 1)], &HashMap::new(), TOP);
        assert!(mark_mine(&groups, &HashSet::new(), TOP).iter().all(|g| !g.mine));
        let mine: HashSet<String> = ["b".to_string()].into();
        let marked: Vec<(&str, bool)> = mark_mine(&groups, &mine, TOP).iter().map(|g| (g.group.name.as_str(), g.mine)).collect();
        assert_eq!(marked, vec![("a", false), ("b", true)]);
        assert_eq!(mark_mine(&groups, &mine, 1).len(), 1);
        let json = serde_json::to_value(&mark_mine(&groups, &HashSet::new(), TOP)[0]).unwrap();
        assert_eq!(json["mine"], false);
        assert_eq!(json["name"], "a");
    }

    #[test]
    fn no_activity_falls_back_to_members() {
        let groups = vec![candidate("small", 2, 1), candidate("big", 40, 3), candidate("mid", 10, 2), candidate("older_mid", 10, 1)];
        let ranked = rank(groups.clone(), &HashMap::new(), TOP);
        assert_eq!(names(&ranked), vec!["big", "older_mid", "mid", "small"]);
        assert!(ranked.iter().all(|g| g.score == 0));
        assert_eq!(names(&rank(groups, &counts(&[("small", 0)]), TOP)), vec!["big", "older_mid", "mid", "small"]);
    }

    #[test]
    fn each_event_has_its_points() {
        assert_eq!(Event::Line.points(), 1);
        assert_eq!(Event::Reaction.points(), 1);
        assert_eq!(Event::Join.points(), 1);
        assert_eq!(Event::VoiceMinutes(7).points(), 7);
        assert_eq!(Event::VoiceMinutes(-2).points(), 0);
        let scores = counts(&[("talked", Event::VoiceMinutes(10).points()), ("chatty", 9 * Event::Line.points())]);
        let ranked = rank(vec![candidate("chatty", 99, 1), candidate("talked", 1, 1)], &scores, TOP);
        assert_eq!(names(&ranked), vec!["talked", "chatty"]);
        assert_eq!(ranked[0].score, 10);
    }

    struct Site {
        s: AppState,
        base: String,
        server: tokio::task::JoinHandle<()>,
    }

    async fn site(db: &PgPool) -> Site {
        let s = crate::test_state(db.clone(), crate::shield::Config::from_vars(|_| None)).await;
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let app = crate::router(s.clone());
        let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        Site { s, base, server }
    }

    impl Site {
        async fn ask(&self, method: &str, path: &str, token: Option<&str>, body: serde_json::Value) -> (u16, serde_json::Value) {
            let mut ask = reqwest::Client::new().request(method.parse().unwrap(), format!("{}{path}", self.base));
            if let Some(token) = token {
                ask = ask.header("cookie", format!("login={token}"));
            }
            if !body.is_null() {
                ask = ask.json(&body);
            }
            let res = ask.send().await.unwrap();
            (res.status().as_u16(), res.json().await.unwrap_or_default())
        }

        async fn shown(&self, token: Option<&str>) -> (i64, Vec<(String, bool)>) {
            let (status, answer) = self.ask("GET", "/api/groups/trending", token, serde_json::Value::Null).await;
            assert_eq!(status, 200, "{answer}");
            let groups = answer["groups"].as_array().unwrap().iter().map(|g| (g["name"].as_str().unwrap().to_owned(), g["mine"].as_bool().unwrap())).collect();
            (answer["updated_at"].as_i64().unwrap(), groups)
        }
    }

    #[tokio::test]
    #[ignore]
    async fn a_deleted_or_changed_group_leaves_trending_at_once_on_every_instance() {
        let db = crate::auth::tests::test_db().await;
        let run = std::process::id();
        let made: Vec<String> = ["one", "two", "three", "stays"].iter().map(|what| format!("tr-{what}-{run}")).collect();
        let owner_name = format!("tr-owner-{run}");
        let owner = crate::auth::tests::row(&db, &owner_name, Some("h")).await;
        let token = format!("{:064x}", rand::random::<u128>());
        sqlx::query("INSERT INTO logins (token_hash, user_id, name, expires_at) VALUES (sha256(convert_to($1, 'UTF8')), $2, $3, now() + interval '1 day')")
            .bind(&token)
            .bind(owner)
            .bind(&owner_name)
            .execute(&db)
            .await
            .unwrap();
        let sites = [site(&db).await, site(&db).await, site(&db).await];
        for (i, group) in made.iter().enumerate() {
            sqlx::query("INSERT INTO groups (name, badge, color, public, created_by_id) VALUES ($1, 'TR', '#5865f2', true, $2)").bind(group).bind(owner).execute(&db).await.unwrap();
            sqlx::query("INSERT INTO memberships (name, group_name, user_id, owner) VALUES ($1, $2, $3, true)").bind(&owner_name).bind(group).bind(owner).execute(&db).await.unwrap();
            add(&mut sites[0].s.redis.clone(), group, 1_000_000 - i as i64).await;
        }
        let top = refresh(&sites[0].s).await.expect("a list");
        let ours = |groups: &[(String, bool)]| groups.iter().filter(|(name, _)| made.contains(name)).cloned().collect::<Vec<_>>();
        let kept = |top: &Top| top.groups.iter().map(|g| g.name.clone()).filter(|name| made.contains(name)).collect::<Vec<_>>();
        let (at, _) = sites[0].shown(None).await;
        for one in &sites {
            assert_eq!(ours(&one.shown(None).await.1), made.iter().map(|name| (name.clone(), false)).collect::<Vec<_>>());
            assert_eq!(ours(&one.shown(Some(&token)).await.1), made.iter().map(|name| (name.clone(), true)).collect::<Vec<_>>());
            let (_, answer) = one.ask("GET", &format!("/api/groups/trending?limit={}", made.len()), None, serde_json::Value::Null).await;
            let whole = Answer { updated_at: top.updated_at, groups: mark_mine(&top.groups, &HashSet::new(), made.len()) };
            assert_eq!(answer, serde_json::to_value(whole).unwrap(), "nothing else in the answer changes");
        }

        let mut left = made.clone();
        for (method, path, body) in [
            ("DELETE", format!("/api/groups/{}", made[0]), serde_json::Value::Null),
            ("PUT", format!("/api/groups/{}/adult", made[1]), serde_json::json!({ "adult": true })),
            ("PUT", format!("/api/groups/{}/access", made[2]), serde_json::json!({ "public": false })),
        ] {
            let (status, said) = sites[0].ask(method, &path, Some(&token), body).await;
            assert!((200..300).contains(&status), "{method} {path}: {status} {said}");
            left.remove(0);
            for (i, one) in sites.iter().enumerate() {
                for (who, mine) in [(None, false), (Some(token.as_str()), true)] {
                    let (updated_at, groups) = one.shown(who).await;
                    assert_eq!(ours(&groups), left.iter().map(|name| (name.clone(), mine)).collect::<Vec<_>>(), "instance {i} after {method} {path}");
                    assert_eq!(updated_at, at, "the list is not built again");
                }
                assert_eq!(kept(&held(&one.s)), left, "kept by instance {i}");
            }
            assert_eq!(kept(&shared(&sites[0].s).await.expect("the shared list")), left, "the shared list");
        }

        for one in &sites {
            one.server.abort();
        }
        let _: i64 = sites[0].s.redis.clone().hdel(day_key(Utc::now().date_naive()), &made).await.unwrap();
        let _: i64 = sites[0].s.redis.clone().del(TOP_KEY).await.unwrap();
        sqlx::query("DELETE FROM groups WHERE name = ANY($1)").bind(&made).execute(&db).await.unwrap();
        sqlx::query("DELETE FROM users WHERE id = $1").bind(owner).execute(&db).await.unwrap();
    }

    #[tokio::test]
    #[ignore]
    async fn signed_out_people_keep_the_last_list_while_the_database_is_away() {
        let one = site(&crate::auth::tests::test_db().await).await;
        keep(&one.s, Arc::new(Top { updated_at: Utc::now().timestamp(), groups: vec![candidate("kept", 1, 1).group] }));
        one.s.db.close().await;
        assert_eq!(one.shown(None).await.1, vec![("kept".to_owned(), false)]);
        one.server.abort();
    }
}
