use std::collections::HashMap;
use std::sync::{Arc, Mutex, OnceLock};

use axum::extract::rejection::JsonRejection;
use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::routing::{get, post, put};
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::{json, Value};
use uuid::Uuid;

use crate::auth::Me;
use crate::automod::{self, Banned, Matcher, Settings, WordFault, MAX_WORDS, MAX_WORD_CHARS};
use crate::group_mod::{login, need, server, MODERATE};
use crate::{ApiError, ApiResult, AppState};

pub(crate) const NOT_ALLOWED: &str = "that word isn't allowed here";
const MAX_WARNS: i32 = 20;
const MAX_WINDOW_MINUTES: i32 = 1440;
const MIN_TIMEOUT_SECS: i32 = 10;
const MAX_TIMEOUT_SECS: i32 = 2_419_200;
const MAX_BAN_WARNS: i32 = 50;
const DEFAULTS: Settings = Settings { warns_before_timeout: 3, window_minutes: 10, timeout_seconds: 600, warns_before_ban: 0 };

pub(crate) fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/groups/{group}/automod", get(get_automod).put(put_automod))
        .route("/api/groups/{group}/automod/words", post(add_word))
        .route("/api/groups/{group}/automod/words/{normalized}", put(set_whole).delete(remove_word))
}

#[derive(Deserialize)]
struct SettingsIn {
    enabled: bool,
    warns_before_timeout: i32,
    window_minutes: i32,
    timeout_seconds: i32,
    warns_before_ban: i32,
}

fn yes() -> bool {
    true
}

#[derive(Deserialize)]
struct WordIn {
    word: String,
    #[serde(default = "yes")]
    whole_word: bool,
}

#[derive(Deserialize)]
struct WholeIn {
    whole_word: bool,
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
        "warns_before_timeout": st.warns_before_timeout,
        "window_minutes": st.window_minutes,
        "timeout_seconds": st.timeout_seconds,
        "warns_before_ban": st.warns_before_ban,
    })
}

fn word_json((word, normalized, whole_word, created_at): (String, String, bool, i64)) -> Value {
    json!({ "word": word, "normalized": normalized, "whole_word": whole_word, "created_at": created_at })
}

type SettingsRow = (bool, i32, i32, i32, i32, i64);

async fn settings_row(db: &sqlx::PgPool, group: &str) -> Result<(bool, Settings, i64), sqlx::Error> {
    let row: Option<SettingsRow> = sqlx::query_as(
        "SELECT enabled, warns_before_timeout, window_minutes, timeout_seconds, warns_before_ban, version FROM group_automod WHERE group_name = $1",
    )
    .bind(group)
    .fetch_optional(db)
    .await?;
    Ok(match row {
        Some((enabled, warns_before_timeout, window_minutes, timeout_seconds, warns_before_ban, version)) => {
            (enabled, Settings { warns_before_timeout, window_minutes, timeout_seconds, warns_before_ban }, version)
        }
        None => (false, DEFAULTS, 0),
    })
}

async fn words_of(db: &sqlx::PgPool, group: &str) -> Result<Vec<(String, String, bool, i64)>, sqlx::Error> {
    sqlx::query_as(
        "SELECT word, normalized, whole_word, (EXTRACT(EPOCH FROM created_at))::bigint FROM group_banned_words
         WHERE group_name = $1 ORDER BY created_at, normalized",
    )
    .bind(group)
    .fetch_all(db)
    .await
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
    let words: Vec<Value> = words_of(&s.db, &group).await?.into_iter().map(word_json).collect();
    let mut out = settings_json(enabled, &st);
    out["words"] = Value::Array(words);
    Ok(Json(out))
}

async fn put_automod(State(s): State<AppState>, Path(group): Path<String>, Me(me): Me, body: Result<Json<SettingsIn>, JsonRejection>) -> ApiResult {
    let (who, group) = moderator(&s, me, &group).await?;
    let Json(body) = body?;
    let st = settings_of(&body)?;
    sqlx::query(
        "INSERT INTO group_automod (group_name, enabled, warns_before_timeout, window_minutes, timeout_seconds, warns_before_ban, version)
         VALUES ($1, $2, $3, $4, $5, $6, 1)
         ON CONFLICT (group_name) DO UPDATE SET enabled = EXCLUDED.enabled, warns_before_timeout = EXCLUDED.warns_before_timeout,
             window_minutes = EXCLUDED.window_minutes, timeout_seconds = EXCLUDED.timeout_seconds,
             warns_before_ban = EXCLUDED.warns_before_ban, version = group_automod.version + 1",
    )
    .bind(&group)
    .bind(body.enabled)
    .bind(st.warns_before_timeout)
    .bind(st.window_minutes)
    .bind(st.timeout_seconds)
    .bind(st.warns_before_ban)
    .execute(&s.db)
    .await?;
    automod::forget(&group);
    log::info!("{}: automod in {group} is {}", who.name, if body.enabled { "on" } else { "off" });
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
    let made: Option<i64> = sqlx::query_scalar(
        "INSERT INTO group_banned_words (group_name, word, normalized, whole_word, created_by) VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (group_name, normalized) DO NOTHING
         RETURNING (EXTRACT(EPOCH FROM created_at))::bigint",
    )
    .bind(&group)
    .bind(&word)
    .bind(&normalized)
    .bind(body.whole_word)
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
    Ok((StatusCode::CREATED, Json(word_json((word, normalized, body.whole_word, created_at)))))
}

async fn set_whole(
    State(s): State<AppState>,
    Path((group, normalized)): Path<(String, String)>,
    Me(me): Me,
    body: Result<Json<WholeIn>, JsonRejection>,
) -> ApiResult {
    let (_, group) = moderator(&s, me, &group).await?;
    let Json(body) = body?;
    let mut tx = s.db.begin().await?;
    let row: Option<(String, String, bool, i64)> = sqlx::query_as(
        "UPDATE group_banned_words SET whole_word = $3 WHERE group_name = $1 AND normalized = $2
         RETURNING word, normalized, whole_word, (EXTRACT(EPOCH FROM created_at))::bigint",
    )
    .bind(&group)
    .bind(&normalized)
    .bind(body.whole_word)
    .fetch_optional(&mut *tx)
    .await?;
    let row = row.ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "no such word"))?;
    bump(&mut *tx, &group).await?;
    tx.commit().await?;
    automod::forget(&group);
    Ok(Json(word_json(row)))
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
    let words: Vec<Banned> =
        words_of(db, group).await?.into_iter().map(|(word, normalized, whole_word, _)| Banned { word, normalized, whole_word }).collect();
    let built = Arc::new(Matcher::new(&words, st, version));
    automod::keep(group, built.clone());
    Ok(built)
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
        SettingsIn { enabled: true, warns_before_timeout: t, window_minutes: w, timeout_seconds: secs, warns_before_ban: b }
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
        let st = Settings { warns_before_timeout: 3, window_minutes: 10, timeout_seconds: 600, warns_before_ban: 5 };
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

    #[test]
    fn the_refusal_counts_the_warns() {
        assert_eq!(warn_words(2, Some(3)), "that word isn't allowed here (warn 2/3)");
        assert_eq!(warn_words(1, None), NOT_ALLOWED);
        assert!(std::ptr::eq(warn_words(2, Some(3)), warn_words(2, Some(3))));
    }
}
