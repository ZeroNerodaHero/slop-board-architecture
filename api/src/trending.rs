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

use crate::auth::Me;
use crate::groups::BOT_GROUP;
use crate::timings::Redis;
use crate::{ApiResult, AppState};

const WINDOW_DAYS: i64 = 7;
const DAY_TTL_SECS: i64 = 8 * 24 * 3600;
pub(crate) const TOP: usize = 100;
const REFRESH_EVERY: Duration = Duration::from_secs(300);
const STALE_SECS: i64 = 2 * 300;
const TOP_KEY: &str = "trending:top100";
const TOP_TTL_SECS: u64 = 3600;
const STREAM_WEIGHT: i64 = 10;

pub(crate) type Cache = Arc<RwLock<Arc<Top>>>;

#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) enum Event {
    Line,
    Reaction,
    Join,
    VoiceMinutes(i64),
    StreamStart,
}

impl Event {
    fn points(self) -> i64 {
        match self {
            Event::Line | Event::Reaction | Event::Join => 1,
            Event::VoiceMinutes(minutes) => minutes.max(0),
            Event::StreamStart => STREAM_WEIGHT,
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
    pub(crate) live: Vec<String>,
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
    c.group.public && !c.adult && c.group.name != BOT_GROUP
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

pub(crate) fn stream_started(s: &AppState, streamer: &str) {
    let (db, mut redis, streamer) = (s.db.clone(), s.redis.clone(), streamer.to_owned());
    tokio::spawn(async move {
        let groups: Result<Vec<String>, sqlx::Error> = sqlx::query_scalar(
            "SELECT m.group_name FROM memberships m
             JOIN streamers s ON s.id = m.user_id
             WHERE s.name = $1 AND m.group_name <> $2",
        )
        .bind(&streamer)
        .bind(BOT_GROUP)
        .fetch_all(&db)
        .await;
        match groups {
            Ok(groups) => {
                for group in groups {
                    add(&mut redis, &group, Event::StreamStart.points()).await;
                }
            }
            Err(e) => log::debug!("trending {streamer} went live: {e}"),
        }
    });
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
         WHERE g.public AND NOT g.adult_content AND g.name <> $1",
    )
    .bind(BOT_GROUP)
    .fetch_all(db)
    .await?;
    Ok(rows
        .into_iter()
        .map(|(name, slug, title, tag, badge, color, text_color, about, icon, banner, public, adult, members, created_at)| Candidate {
            group: Group { name, slug, title, tag, badge, color, text_color, about, icon, banner, public, members, created_at, live: Vec::new(), score: 0 },
            adult,
        })
        .collect())
}

async fn live_by_group(s: &AppState) -> Option<HashMap<String, Vec<String>>> {
    let names: Vec<String> = match crate::live_set(s).await {
        Ok(set) => set.iter().cloned().collect(),
        Err(e) => {
            log::debug!("trending live: {}", e.message());
            return None;
        }
    };
    match crate::groups::live_members(&s.db, &names).await {
        Ok(by_group) => Some(by_group),
        Err(e) => {
            log::debug!("trending live members: {e}");
            None
        }
    }
}

fn attach_live(groups: &mut [Group], mut living: HashMap<String, Vec<String>>) {
    for group in groups {
        group.live = living.remove(&group.name).unwrap_or_default();
    }
}

async fn compute(s: &AppState) -> Result<Top, sqlx::Error> {
    let scores = window_scores(&s.redis).await.unwrap_or_else(|e| {
        log::debug!("trending scores: {e}");
        HashMap::new()
    });
    let mut groups = rank(candidates(&s.db).await?, &scores, TOP);
    if let Some(living) = live_by_group(s).await {
        attach_live(&mut groups, living);
    }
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

async fn shared(s: &AppState) -> Option<Top> {
    let body: Option<String> = s.redis.clone().get(TOP_KEY).await.map_err(|e| log::debug!("trending shared: {e}")).ok()?;
    serde_json::from_str(&body?).ok()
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
    let mine: HashSet<String> = match &me {
        Some(account) => sqlx::query_scalar("SELECT group_name FROM memberships WHERE user_id = $1").bind(account.id).fetch_all(&s.db).await?.into_iter().collect(),
        None => HashSet::new(),
    };
    let mut groups: Vec<Group> = top.groups.iter().take(limit).cloned().collect();
    if let Some(living) = live_by_group(&s).await {
        attach_live(&mut groups, living);
    }
    let answer = Answer { updated_at: top.updated_at, groups: mark_mine(&groups, &mine, limit) };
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
    fn adult_private_and_bot_groups_never_trend() {
        let mut adult = candidate("adult", 50, 1);
        adult.adult = true;
        let mut private = candidate("private", 50, 1);
        private.group.public = false;
        let bot = candidate(BOT_GROUP, 50, 1);
        let plain = candidate("plain", 1, 1);
        let scores = counts(&[("adult", 900), ("private", 900), (BOT_GROUP, 900), ("plain", 1)]);
        assert_eq!(names(&rank(vec![adult, private, bot, plain], &scores, TOP)), vec!["plain"]);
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
        assert!(json["live"].is_array());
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
    fn a_stream_start_is_worth_ten() {
        assert_eq!(Event::StreamStart.points(), 10);
        assert_eq!(Event::Line.points(), 1);
        assert_eq!(Event::Reaction.points(), 1);
        assert_eq!(Event::Join.points(), 1);
        assert_eq!(Event::VoiceMinutes(7).points(), 7);
        assert_eq!(Event::VoiceMinutes(-2).points(), 0);
        let scores = counts(&[("streamed", Event::StreamStart.points()), ("chatty", 9 * Event::Line.points())]);
        let ranked = rank(vec![candidate("chatty", 99, 1), candidate("streamed", 1, 1)], &scores, TOP);
        assert_eq!(names(&ranked), vec!["streamed", "chatty"]);
        assert_eq!(ranked[0].score, 10);
    }
}
