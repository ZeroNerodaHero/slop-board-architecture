use std::collections::HashMap;
use std::sync::{Arc, Mutex, OnceLock};

use axum::extract::rejection::JsonRejection;
use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use axum::routing::{delete, get};
use axum::{Json, Router};
use chrono::{DateTime, Utc};
use serde::Deserialize;
use serde_json::{json, Value};
use uuid::Uuid;

use crate::auth::Me;
use crate::automod::{self, Banned, Matcher, Mode, Settings, WordFault, MAX_WORDS, MAX_WORD_CHARS};
use crate::group_mod::{login, need, server, MODERATE};
use crate::mod_pages::{self, Cursor, ListQuery, Page};
use crate::{ApiError, ApiResult, AppState};

pub(crate) const NOT_ALLOWED: &str = "that word isn't allowed here";
const MAX_WARNS: i32 = 20;
const MAX_WINDOW_MINUTES: i32 = 1440;
const MIN_TIMEOUT_SECS: i32 = 10;
const MAX_TIMEOUT_SECS: i32 = 2_419_200;
const MAX_BAN_WARNS: i32 = 50;
const DEFAULTS: Settings = Settings { mode: Mode::Censor, warns_before_timeout: 3, window_minutes: 10, timeout_seconds: 600, warns_before_ban: 0 };

pub(crate) fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/groups/{group}/automod", get(get_automod).put(put_automod))
        .route("/api/groups/{group}/automod/words", get(list_words).post(add_word))
        .route("/api/groups/{group}/automod/words/{normalized}", delete(remove_word))
}

#[derive(Deserialize)]
struct SettingsIn {
    enabled: bool,
    #[serde(default)]
    mode: Option<Mode>,
    warns_before_timeout: i32,
    window_minutes: i32,
    timeout_seconds: i32,
    warns_before_ban: i32,
}

#[derive(Deserialize)]
struct WordIn {
    word: String,
}

fn bad(words: impl Into<String>) -> ApiError {
    ApiError::new(StatusCode::BAD_REQUEST, words)
}

fn settings_of(body: &SettingsIn) -> Result<Settings, ApiError> {
    if !(0..=MAX_WARNS).contains(&body.warns_before_timeout) {
        return Err(bad(format!("warns before timeout: 0 to {MAX_WARNS}")));
    }
    if !(1..=MAX_WINDOW_MINUTES).contains(&body.window_minutes) {
        return Err(bad(format!("window: 1 to {MAX_WINDOW_MINUTES} minutes")));
    }
    if !(MIN_TIMEOUT_SECS..=MAX_TIMEOUT_SECS).contains(&body.timeout_seconds) {
        return Err(bad(format!("timeout: {MIN_TIMEOUT_SECS} seconds to 28 days")));
    }
    if !(0..=MAX_BAN_WARNS).contains(&body.warns_before_ban) {
        return Err(bad(format!("warns before ban: 0 to {MAX_BAN_WARNS}")));
    }
    Ok(Settings {
        mode: body.mode.unwrap_or_default(),
        warns_before_timeout: body.warns_before_timeout,
        window_minutes: body.window_minutes,
        timeout_seconds: body.timeout_seconds,
        warns_before_ban: body.warns_before_ban,
    })
}

fn word_of(raw: &str) -> Result<(String, String), ApiError> {
    automod::check_word(&crate::chat::clean_text(raw)).map_err(|fault| match fault {
        WordFault::Empty => bad("that word has no letters"),
        WordFault::TooLong => bad(format!("a word is {MAX_WORD_CHARS} characters at most")),
    })
}

fn settings_json(enabled: bool, st: &Settings) -> Value {
    json!({
        "enabled": enabled,
        "mode": st.mode.as_str(),
        "warns_before_timeout": st.warns_before_timeout,
        "window_minutes": st.window_minutes,
        "timeout_seconds": st.timeout_seconds,
        "warns_before_ban": st.warns_before_ban,
    })
}

fn word_json(word: &str, normalized: &str, created_at: DateTime<Utc>, nq: Option<&str>) -> Value {
    let mut out = json!({ "word": word, "normalized": normalized, "created_at": created_at.timestamp() });
    if let Some((start, end)) = nq.and_then(|nq| automod::match_range(word, nq)) {
        out["match"] = json!([start, end]);
    }
    out
}

type SettingsRow = (bool, String, i32, i32, i32, i32, i64);

async fn settings_row(db: &sqlx::PgPool, group: &str) -> Result<(bool, Settings, i64), sqlx::Error> {
    let row: Option<SettingsRow> = sqlx::query_as(
        "SELECT enabled, mode, warns_before_timeout, window_minutes, timeout_seconds, warns_before_ban, version FROM group_automod WHERE group_name = $1",
    )
    .bind(group)
    .fetch_optional(db)
    .await?;
    Ok(match row {
        Some((enabled, mode, warns_before_timeout, window_minutes, timeout_seconds, warns_before_ban, version)) => {
            (enabled, Settings { mode: Mode::of(&mode), warns_before_timeout, window_minutes, timeout_seconds, warns_before_ban }, version)
        }
        None => (false, DEFAULTS, 0),
    })
}

async fn words_of(db: &sqlx::PgPool, group: &str) -> Result<Vec<(String, String)>, sqlx::Error> {
    sqlx::query_as("SELECT word, normalized FROM group_banned_words WHERE group_name = $1 ORDER BY created_at, normalized").bind(group).fetch_all(db).await
}

fn search_of(page: &Page) -> Option<String> {
    page.q.as_deref().map(automod::normalize).filter(|nq| !nq.is_empty())
}

async fn words_page(db: &sqlx::PgPool, group: &str, page: &Page) -> Result<Value, ApiError> {
    let nq = search_of(page);
    let pattern = nq.as_deref().map(mod_pages::like);
    let (at, key) = match &page.after {
        Some(c) => (Some(c.at()?), Some(c.k.clone())),
        None => (None, None),
    };
    let mut rows: Vec<(String, String, DateTime<Utc>)> = sqlx::query_as(
        "SELECT word, normalized, created_at FROM group_banned_words
         WHERE group_name = $1
           AND ($2::text IS NULL OR normalized LIKE $2 ESCAPE '\\')
           AND ($3::timestamptz IS NULL OR (created_at, normalized) < ($3, $4::text))
         ORDER BY created_at DESC, normalized DESC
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
        "SELECT count(*) FROM group_banned_words WHERE group_name = $1 AND ($2::text IS NULL OR normalized LIKE $2 ESCAPE '\\')",
    )
    .bind(group)
    .bind(&pattern)
    .fetch_one(db)
    .await?;
    let next = mod_pages::cut(&mut rows, page.limit, |(_, normalized, at)| Cursor::of(*at, normalized.clone()));
    let items = rows.iter().map(|(word, normalized, at)| word_json(word, normalized, *at, nq.as_deref())).collect();
    let mut out = mod_pages::reply(items, next, total);
    if let Some(nq) = nq {
        let exact: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM group_banned_words WHERE group_name = $1 AND normalized = $2)")
            .bind(group)
            .bind(&nq)
            .fetch_one(db)
            .await?;
        out["q_normalized"] = json!(nq);
        out["exact"] = json!(exact);
    }
    Ok(out)
}

async fn list_words(State(s): State<AppState>, Path(group): Path<String>, Query(q): Query<ListQuery>, Me(me): Me) -> ApiResult {
    let (_, group) = moderator(&s, me, &group).await?;
    let page = mod_pages::page(&q)?;
    Ok(Json(words_page(&s.db, &group, &page).await?))
}

async fn bump<'c, E: sqlx::PgExecutor<'c>>(db: E, group: &str) -> Result<(), sqlx::Error> {
    sqlx::query("INSERT INTO group_automod (group_name, version) VALUES ($1, 1) ON CONFLICT (group_name) DO UPDATE SET version = group_automod.version + 1")
        .bind(group)
        .execute(db)
        .await?;
    Ok(())
}

async fn moderator(s: &AppState, me: Option<crate::auth::Account>, group: &str) -> Result<(crate::auth::Account, String), ApiError> {
    let who = me.ok_or_else(login)?;
    let group = server(&s.db, group).await?;
    need(s, who.id, &group, MODERATE).await?;
    Ok((who, group))
}

async fn get_automod(State(s): State<AppState>, Path(group): Path<String>, Me(me): Me) -> ApiResult {
    let (_, group) = moderator(&s, me, &group).await?;
    let (enabled, st, _) = settings_row(&s.db, &group).await?;
    Ok(Json(settings_json(enabled, &st)))
}

async fn put_automod(State(s): State<AppState>, Path(group): Path<String>, Me(me): Me, body: Result<Json<SettingsIn>, JsonRejection>) -> ApiResult {
    let (who, group) = moderator(&s, me, &group).await?;
    let Json(body) = body?;
    let mut st = settings_of(&body)?;
    let mode: String = sqlx::query_scalar(
        "INSERT INTO group_automod (group_name, enabled, mode, warns_before_timeout, window_minutes, timeout_seconds, warns_before_ban, version)
         VALUES ($1, $2, COALESCE($3, 'censor'), $4, $5, $6, $7, 1)
         ON CONFLICT (group_name) DO UPDATE SET enabled = EXCLUDED.enabled, mode = COALESCE($3, group_automod.mode),
             warns_before_timeout = EXCLUDED.warns_before_timeout,
             window_minutes = EXCLUDED.window_minutes, timeout_seconds = EXCLUDED.timeout_seconds,
             warns_before_ban = EXCLUDED.warns_before_ban, version = group_automod.version + 1
         RETURNING mode",
    )
    .bind(&group)
    .bind(body.enabled)
    .bind(body.mode.map(Mode::as_str))
    .bind(st.warns_before_timeout)
    .bind(st.window_minutes)
    .bind(st.timeout_seconds)
    .bind(st.warns_before_ban)
    .fetch_one(&s.db)
    .await?;
    st.mode = Mode::of(&mode);
    automod::forget(&group);
    log::info!("{}: automod in {group} is {} ({})", who.name, if body.enabled { "on" } else { "off" }, st.mode.as_str());
    Ok(Json(settings_json(body.enabled, &st)))
}

async fn add_word(
    State(s): State<AppState>,
    Path(group): Path<String>,
    Me(me): Me,
    body: Result<Json<WordIn>, JsonRejection>,
) -> Result<(StatusCode, Json<Value>), ApiError> {
    let (who, group) = moderator(&s, me, &group).await?;
    let Json(body) = body?;
    let (word, normalized) = word_of(&body.word)?;
    let mut tx = s.db.begin().await?;
    let held: i64 = sqlx::query_scalar("SELECT count(*) FROM group_banned_words WHERE group_name = $1").bind(&group).fetch_one(&mut *tx).await?;
    if held >= MAX_WORDS {
        return Err(bad(format!("{MAX_WORDS} words at most")));
    }
    let made: Option<DateTime<Utc>> = sqlx::query_scalar(
        "INSERT INTO group_banned_words (group_name, word, normalized, created_by) VALUES ($1, $2, $3, $4)
         ON CONFLICT (group_name, normalized) DO NOTHING
         RETURNING created_at",
    )
    .bind(&group)
    .bind(&word)
    .bind(&normalized)
    .bind(who.id)
    .fetch_optional(&mut *tx)
    .await?;
    let Some(created_at) = made else {
        return Err(ApiError::new(StatusCode::CONFLICT, "that word is already on the list"));
    };
    bump(&mut *tx, &group).await?;
    tx.commit().await?;
    automod::forget(&group);
    log::info!("{}: banned a word in {group}", who.name);
    Ok((StatusCode::CREATED, Json(word_json(&word, &normalized, created_at, None))))
}

async fn remove_word(State(s): State<AppState>, Path((group, normalized)): Path<(String, String)>, Me(me): Me) -> Result<StatusCode, ApiError> {
    let (who, group) = moderator(&s, me, &group).await?;
    let mut tx = s.db.begin().await?;
    let gone = sqlx::query("DELETE FROM group_banned_words WHERE group_name = $1 AND normalized = $2").bind(&group).bind(&normalized).execute(&mut *tx).await?;
    if gone.rows_affected() > 0 {
        bump(&mut *tx, &group).await?;
        log::info!("{}: unbanned a word in {group}", who.name);
    }
    tx.commit().await?;
    automod::forget(&group);
    Ok(StatusCode::NO_CONTENT)
}

pub(crate) async fn matcher_for(db: &sqlx::PgPool, group: &str, version: i64) -> Result<Arc<Matcher>, sqlx::Error> {
    if let Some(found) = automod::cached(group, version) {
        return Ok(found);
    }
    let (_, st, version) = settings_row(db, group).await?;
    let words: Vec<Banned> = words_of(db, group).await?.into_iter().map(|(word, normalized)| Banned { word, normalized }).collect();
    let built = Arc::new(Matcher::new(&words, st, version));
    automod::keep(group, built.clone());
    Ok(built)
}

pub(crate) async fn matcher_now(db: &sqlx::PgPool, group: &str) -> Result<Arc<Matcher>, sqlx::Error> {
    let version: i64 = sqlx::query_scalar("SELECT COALESCE((SELECT version FROM group_automod WHERE group_name = $1), 0)").bind(group).fetch_one(db).await?;
    matcher_for(db, group, version).await
}

#[derive(Debug, PartialEq, Eq)]
pub(crate) enum Verdict {
    Warned { count: i64, of: Option<i64> },
    TimedOut(u64),
    Banned,
}

fn verdict(st: &Settings, count: i64) -> Verdict {
    let timeout = i64::from(st.warns_before_timeout);
    let ban = i64::from(st.warns_before_ban);
    if ban > 0 && count >= ban {
        return Verdict::Banned;
    }
    if timeout > 0 && count >= timeout {
        return Verdict::TimedOut(st.timeout_seconds as u64 * 1000);
    }
    let of = if timeout > 0 { Some(timeout) } else if ban > 0 { Some(ban) } else { None };
    Verdict::Warned { count, of }
}

pub(crate) async fn punish(db: &sqlx::PgPool, redis: &crate::timings::Redis, group: &str, user: Uuid, matcher: &Matcher, word: &str) -> Result<Verdict, sqlx::Error> {
    let st = matcher.settings;
    sqlx::query("DELETE FROM group_automod_warns WHERE group_name = $1 AND user_id = $2 AND at < now() - make_interval(mins => $3)")
        .bind(group)
        .bind(user)
        .bind(MAX_WINDOW_MINUTES)
        .execute(db)
        .await?;
    let count: i64 = sqlx::query_scalar(
        "WITH warned AS (INSERT INTO group_automod_warns (group_name, user_id, word) VALUES ($1, $2, $3) RETURNING 1)
         SELECT (SELECT count(*) FROM group_automod_warns WHERE group_name = $1 AND user_id = $2 AND at > now() - make_interval(mins => $4))
              + (SELECT count(*) FROM warned)",
    )
    .bind(group)
    .bind(user)
    .bind(word)
    .bind(st.window_minutes)
    .fetch_one(db)
    .await?;
    let out = verdict(&st, count);
    if matches!(out, Verdict::Warned { .. }) {
        log::info!("automod warned {user} in {group} ({count})");
        return Ok(out);
    }
    let name: String = sqlx::query_scalar("SELECT name FROM streamers WHERE id = $1").bind(user).fetch_one(db).await?;
    match out {
        Verdict::Banned => {
            crate::group_mod::put_ban(db, redis, group, (user, &name), None, "automod").await?;
            log::info!("automod banned {name} from {group} after {count} warns");
        }
        Verdict::TimedOut(_) => {
            crate::group_mod::time_out(db, redis, group, (user, &name), i64::from(st.timeout_seconds), None, &format!("automod: {count} warns")).await?;
            log::info!("automod timed {name} out of {group} after {count} warns");
        }
        Verdict::Warned { .. } => {}
    }
    Ok(out)
}

pub(crate) fn warn_words(count: i64, of: Option<i64>) -> &'static str {
    let Some(of) = of else { return NOT_ALLOWED };
    let count = count.clamp(1, of);
    static SAID: OnceLock<Mutex<HashMap<(i64, i64), &'static str>>> = OnceLock::new();
    let mut said = SAID.get_or_init(|| Mutex::new(HashMap::new())).lock().unwrap_or_else(|e| e.into_inner());
    said.entry((count, of)).or_insert_with(|| Box::leak(format!("{NOT_ALLOWED} (warn {count}/{of})").into_boxed_str()))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn body(t: i32, w: i32, secs: i32, b: i32) -> SettingsIn {
        SettingsIn { enabled: true, mode: None, warns_before_timeout: t, window_minutes: w, timeout_seconds: secs, warns_before_ban: b }
    }

    #[test]
    fn settings_hold_their_ranges() {
        assert!(settings_of(&body(3, 10, 600, 0)).is_ok());
        assert!(settings_of(&body(0, 1, 10, 50)).is_ok());
        assert!(settings_of(&body(20, 1440, 2_419_200, 0)).is_ok());
        assert!(settings_of(&body(21, 10, 600, 0)).is_err());
        assert!(settings_of(&body(-1, 10, 600, 0)).is_err());
        assert!(settings_of(&body(3, 0, 600, 0)).is_err());
        assert!(settings_of(&body(3, 1441, 600, 0)).is_err());
        assert!(settings_of(&body(3, 10, 9, 0)).is_err());
        assert!(settings_of(&body(3, 10, 2_419_201, 0)).is_err());
        assert!(settings_of(&body(3, 10, 600, 51)).is_err());
    }

    #[test]
    fn a_word_is_cleaned_and_checked() {
        assert_eq!(word_of("  N1gg3r ").unwrap(), ("N1gg3r".to_owned(), "nigger".to_owned()));
        assert_eq!(word_of("!!!").unwrap().1, "ii");
        assert_eq!(word_of(" .. ").unwrap_err().status(), StatusCode::BAD_REQUEST);
        assert_eq!(word_of(&"x".repeat(65)).unwrap_err().status(), StatusCode::BAD_REQUEST);
        assert!(word_of(&"x".repeat(64)).is_ok());
    }

    #[test]
    fn warns_climb_to_a_timeout_then_a_ban() {
        let st = Settings { mode: Mode::Block, warns_before_timeout: 3, window_minutes: 10, timeout_seconds: 600, warns_before_ban: 5 };
        assert_eq!(verdict(&st, 1), Verdict::Warned { count: 1, of: Some(3) });
        assert_eq!(verdict(&st, 2), Verdict::Warned { count: 2, of: Some(3) });
        assert_eq!(verdict(&st, 3), Verdict::TimedOut(600_000));
        assert_eq!(verdict(&st, 4), Verdict::TimedOut(600_000));
        assert_eq!(verdict(&st, 5), Verdict::Banned);
        let only_ban = Settings { warns_before_timeout: 0, warns_before_ban: 2, ..st };
        assert_eq!(verdict(&only_ban, 1), Verdict::Warned { count: 1, of: Some(2) });
        assert_eq!(verdict(&only_ban, 2), Verdict::Banned);
        let neither = Settings { warns_before_timeout: 0, warns_before_ban: 0, ..st };
        assert_eq!(verdict(&neither, 9), Verdict::Warned { count: 9, of: None });
    }

    #[tokio::test]
    #[ignore]
    async fn a_write_bumps_the_version_and_the_matcher_follows() {
        let pool = crate::auth::tests::test_db().await;
        let group = format!("am{}", std::process::id());
        sqlx::query("INSERT INTO groups (name, badge, color) VALUES ($1, 'AM', '#5865f2')").bind(&group).execute(&pool).await.unwrap();
        let (enabled, st, version) = settings_row(&pool, &group).await.unwrap();
        assert_eq!((enabled, st, version), (false, DEFAULTS, 0));
        sqlx::query("INSERT INTO group_banned_words (group_name, word, normalized) VALUES ($1, 'Ass', 'ass')").bind(&group).execute(&pool).await.unwrap();
        bump(&pool, &group).await.unwrap();
        let first = matcher_for(&pool, &group, 1).await.unwrap();
        assert_eq!(first.version, 1);
        assert_eq!(first.settings.mode, Mode::Censor, "a new group censors");
        assert!(first.find("my ass").is_some());
        assert!(Arc::ptr_eq(&first, &matcher_for(&pool, &group, 1).await.unwrap()));
        sqlx::query("DELETE FROM group_banned_words WHERE group_name = $1").bind(&group).execute(&pool).await.unwrap();
        bump(&pool, &group).await.unwrap();
        let second = matcher_for(&pool, &group, 2).await.unwrap();
        assert_eq!(second.version, 2);
        assert!(second.is_empty());
        sqlx::query("DELETE FROM groups WHERE name = $1").bind(&group).execute(&pool).await.unwrap();
        automod::forget(&group);
    }

    fn page_of(q: Option<&str>, cursor: Option<&str>, limit: i64) -> Page {
        mod_pages::page(&ListQuery { q: q.map(str::to_owned), cursor: cursor.map(str::to_owned), limit: Some(limit) }).unwrap()
    }

    fn words(v: &Value) -> Vec<String> {
        v["items"].as_array().unwrap().iter().map(|i| i["word"].as_str().unwrap().to_owned()).collect()
    }

    async fn fresh_group(pool: &sqlx::PgPool, tag: &str) -> String {
        let group = format!("{tag}{}", std::process::id());
        sqlx::query("DELETE FROM groups WHERE name = $1").bind(&group).execute(pool).await.unwrap();
        sqlx::query("INSERT INTO groups (name, badge, color) VALUES ($1, 'AW', '#5865f2')").bind(&group).execute(pool).await.unwrap();
        group
    }

    async fn ban_word(pool: &sqlx::PgPool, group: &str, word: &str, mins_ago: i32) {
        let (word, normalized) = word_of(word).unwrap();
        sqlx::query("INSERT INTO group_banned_words (group_name, word, normalized, created_at) VALUES ($1, $2, $3, now() - make_interval(mins => $4))")
            .bind(group)
            .bind(word)
            .bind(normalized)
            .bind(mins_ago)
            .execute(pool)
            .await
            .unwrap();
    }

    #[tokio::test]
    #[ignore]
    async fn words_page_newest_first_and_search_the_normalized_form() {
        let pool = crate::auth::tests::test_db().await;
        let group = fresh_group(&pool, "aw").await;
        let list = ["touch grass", "fr33 r0bux", "discord.gg", "copium", "ratio", "bot", "c.o.p.e", "50%_off"];
        for (i, w) in list.iter().enumerate() {
            ban_word(&pool, &group, w, i as i32 * 10).await;
        }
        sqlx::query("UPDATE group_banned_words SET created_at = (SELECT created_at FROM group_banned_words WHERE group_name = $1 AND word = 'ratio') WHERE group_name = $1 AND word = 'bot'")
            .bind(&group)
            .execute(&pool)
            .await
            .unwrap();
        let whole = words_page(&pool, &group, &page_of(None, None, 100)).await.unwrap();
        assert_eq!(whole["total"], 8);
        assert!(whole["next_cursor"].is_null());
        assert_eq!(words(&whole)[..4], ["touch grass", "fr33 r0bux", "discord.gg", "copium"]);
        assert_eq!(words(&whole)[4..6], ["ratio", "bot"], "a tie falls to the normalized form, descending");
        assert!(whole["items"][0].get("match").is_none(), "no match without a search");
        let mut seen = Vec::new();
        let mut cursor: Option<String> = None;
        loop {
            let v = words_page(&pool, &group, &page_of(None, cursor.as_deref(), 3)).await.unwrap();
            assert_eq!(v["total"], 8);
            seen.extend(words(&v));
            match v["next_cursor"].as_str() {
                Some(c) => cursor = Some(c.to_owned()),
                None => break,
            }
        }
        assert_eq!(seen, words(&whole), "the walk sees every word once, in order");

        let c0 = words_page(&pool, &group, &page_of(Some("c0"), None, 30)).await.unwrap();
        assert_eq!(words(&c0), ["discord.gg", "copium", "c.o.p.e"]);
        assert_eq!(c0["total"], 3);
        assert_eq!(c0["q_normalized"], "co");
        assert!(whole.get("q_normalized").is_none());
        assert_eq!(c0["items"][0]["match"], json!([3, 5]));
        assert_eq!(c0["items"][1]["match"], json!([0, 2]));
        assert_eq!(c0["items"][2]["match"], json!([0, 3]));
        assert_eq!(c0["exact"], false);
        assert!(whole.get("exact").is_none());
        let twin = words_page(&pool, &group, &page_of(Some("c0pium"), None, 30)).await.unwrap();
        assert_eq!((twin["q_normalized"].as_str(), twin["exact"].as_bool()), (Some("copium"), Some(true)));
        let robux = words_page(&pool, &group, &page_of(Some("robux"), None, 30)).await.unwrap();
        assert_eq!(words(&robux), ["fr33 r0bux"]);
        assert_eq!(robux["items"][0]["match"], json!([5, 10]));
        let leet = words_page(&pool, &group, &page_of(Some("fr3e"), None, 30)).await.unwrap();
        assert_eq!(leet["items"][0]["match"], json!([0, 4]));
        let odd = words_page(&pool, &group, &page_of(Some("%_"), None, 30)).await.unwrap();
        assert_eq!(odd["total"], 8, "a search with no letters is everything");
        let none = words_page(&pool, &group, &page_of(Some("zzz"), None, 30)).await.unwrap();
        assert_eq!((none["total"].as_i64(), words(&none).len()), (Some(0), 0));
        let two = words_page(&pool, &group, &page_of(Some("o"), None, 2)).await.unwrap();
        let rest = words_page(&pool, &group, &page_of(Some("o"), two["next_cursor"].as_str(), 30)).await.unwrap();
        assert_eq!(two["total"], rest["total"]);
        assert!(rest["next_cursor"].is_null());
        ban_word(&pool, &group, "copiums", -5).await;
        let far = words_page(&pool, &group, &page_of(Some("c0pium"), None, 1)).await.unwrap();
        assert_eq!(words(&far), ["copiums"]);
        assert_eq!(far["exact"], true, "the twin counts even past the first page");
        sqlx::query("DELETE FROM groups WHERE name = $1").bind(&group).execute(&pool).await.unwrap();
    }

    #[tokio::test]
    #[ignore]
    async fn the_migration_makes_every_word_whole_and_bumps_the_version() {
        let pool = crate::auth::tests::test_db().await;
        let (group, bare, quiet) = ("mw-one", "mw-bare", "mw-quiet");
        let mut conn = pool.acquire().await.unwrap();
        for sql in [
            "CREATE TEMP TABLE group_banned_words (LIKE public.group_banned_words INCLUDING DEFAULTS)",
            "CREATE TEMP TABLE group_automod (LIKE public.group_automod INCLUDING DEFAULTS INCLUDING CONSTRAINTS INCLUDING INDEXES)",
        ] {
            sqlx::query(sql).execute(&mut *conn).await.unwrap();
        }
        sqlx::query("INSERT INTO pg_temp.group_banned_words (group_name, word, normalized, whole_word) VALUES ($1, 'ass', 'ass', false), ($2, 'bot', 'bot', false), ($1, 'cope', 'cope', true)")
            .bind(group)
            .bind(bare)
            .execute(&mut *conn)
            .await
            .unwrap();
        sqlx::query("INSERT INTO pg_temp.group_automod (group_name, version) VALUES ($1, 4), ($2, 7)").bind(group).bind(quiet).execute(&mut *conn).await.unwrap();
        let sql = include_str!("../migrations/0053-mod-lists.sql");
        for stmt in sql.split(';').map(str::trim).filter(|s| s.starts_with("UPDATE") || s.starts_with("INSERT")) {
            sqlx::query(stmt).execute(&mut *conn).await.unwrap();
        }
        let parts: i64 = sqlx::query_scalar("SELECT count(*) FROM pg_temp.group_banned_words WHERE NOT whole_word").fetch_one(&mut *conn).await.unwrap();
        assert_eq!(parts, 0);
        let version = |g: &'static str| sqlx::query_scalar::<_, i64>("SELECT version FROM pg_temp.group_automod WHERE group_name = $1").bind(g);
        assert_eq!(version(group).fetch_one(&mut *conn).await.unwrap(), 5);
        assert_eq!(version(bare).fetch_one(&mut *conn).await.unwrap(), 1, "a group with words and no settings gets a version");
        assert_eq!(version(quiet).fetch_one(&mut *conn).await.unwrap(), 7, "a group with no words keeps its version");
        for sql in ["DROP TABLE pg_temp.group_banned_words", "DROP TABLE pg_temp.group_automod"] {
            sqlx::query(sql).execute(&mut *conn).await.unwrap();
        }
        drop(conn);
        let made: bool = sqlx::query_scalar("SELECT column_default IS NOT NULL FROM information_schema.columns WHERE table_name = 'timeouts' AND column_name = 'created_at'")
            .fetch_one(&pool)
            .await
            .unwrap();
        assert!(made);
        let indexes: i64 = sqlx::query_scalar(
            "SELECT count(*) FROM pg_indexes WHERE indexname IN ('timeouts_recent_idx', 'bans_recent_idx', 'group_banned_words_recent_idx')",
        )
        .fetch_one(&pool)
        .await
        .unwrap();
        assert_eq!(indexes, 3);
    }

    #[test]
    fn a_put_without_a_mode_keeps_the_mode() {
        let old: SettingsIn = serde_json::from_value(json!({ "enabled": true, "warns_before_timeout": 3, "window_minutes": 10, "timeout_seconds": 600, "warns_before_ban": 0 })).unwrap();
        assert_eq!(old.mode, None);
        assert_eq!(settings_of(&old).unwrap().mode, Mode::Censor);
        let block: SettingsIn = serde_json::from_value(json!({ "enabled": true, "mode": "block", "warns_before_timeout": 3, "window_minutes": 10, "timeout_seconds": 600, "warns_before_ban": 0 })).unwrap();
        assert_eq!(block.mode, Some(Mode::Block));
        assert!(serde_json::from_value::<SettingsIn>(json!({ "enabled": true, "mode": "mute", "warns_before_timeout": 3, "window_minutes": 10, "timeout_seconds": 600, "warns_before_ban": 0 })).is_err());
        assert_eq!(settings_json(true, &DEFAULTS)["mode"], "censor");
    }

    #[test]
    fn an_old_client_s_whole_word_is_ignored() {
        let body: WordIn = serde_json::from_value(json!({ "word": "copium", "whole_word": false })).unwrap();
        assert_eq!(body.word, "copium");
    }

    fn claimed(path: &str, method: fn(fn() -> std::future::Ready<StatusCode>) -> axum::routing::MethodRouter<AppState>) -> bool {
        let fresh: fn() -> std::future::Ready<StatusCode> = || std::future::ready(StatusCode::OK);
        std::panic::catch_unwind(|| routes().route(path, method(fresh))).is_err()
    }

    #[test]
    fn the_whole_word_switch_is_gone() {
        let one = "/api/groups/{group}/automod/words/{normalized}";
        let list = "/api/groups/{group}/automod/words";
        let hook = std::panic::take_hook();
        std::panic::set_hook(Box::new(|_| {}));
        let put_free = !claimed(one, axum::routing::put);
        let delete_kept = claimed(one, axum::routing::delete);
        let get_kept = claimed(list, axum::routing::get);
        let post_kept = claimed(list, axum::routing::post);
        std::panic::set_hook(hook);
        assert!(put_free, "nothing answers a put on a word, so it is a 405");
        assert!(delete_kept && get_kept && post_kept);
    }

    #[test]
    fn the_refusal_counts_the_warns() {
        assert_eq!(warn_words(2, Some(3)), "that word isn't allowed here (warn 2/3)");
        assert_eq!(warn_words(1, None), NOT_ALLOWED);
        assert!(std::ptr::eq(warn_words(2, Some(3)), warn_words(2, Some(3))));
    }
}
