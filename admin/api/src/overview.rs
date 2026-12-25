use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant};

use axum::extract::{Query, State};
use axum::http::{HeaderMap, StatusCode};
use axum::response::Response;
use chrono::Utc;
use serde::Deserialize;
use serde_json::{json, Map, Value};
use tokio::sync::{Semaphore, SemaphorePermit};

use crate::cache::Ttl;
use crate::group::{line_ms, KEEP_LINES};
use crate::search::private;
use crate::{signed_in, App, Refusal};

const MAX_TZ_MINUTES: i64 = 14 * 60;
const MAX_CHANNELS: usize = 2000;
const CACHE_FOR: Duration = Duration::from_secs(30);
const CACHE_KEYS: usize = 32;

static DB_SLOTS: Semaphore = Semaphore::const_new(3);
static CACHED: LazyLock<Mutex<Ttl<Window, Value>>> = LazyLock::new(|| Mutex::new(Ttl::new(CACHE_FOR, CACHE_KEYS)));

async fn db_slot() -> Option<SemaphorePermit<'static>> {
    DB_SLOTS.acquire().await.ok()
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub(crate) struct Window {
    pub(crate) start: i64,
    pub(crate) step: i64,
    pub(crate) n: i64,
}

pub(crate) fn window(range: &str, now: i64, tz_minutes: i64) -> Option<Window> {
    let (step, n) = match range {
        "24h" => (3600, 24),
        "7d" => (6 * 3600, 28),
        "30d" => (86400, 30),
        _ => return None,
    };
    let off = tz_minutes.clamp(-MAX_TZ_MINUTES, MAX_TZ_MINUTES) * 60;
    let end = (now + off).div_euclid(step) * step + step - off;
    Some(Window { start: end - n * step, step, n })
}

pub(crate) fn fill(n: i64, rows: &[(i32, i64)]) -> Vec<i64> {
    let mut out = vec![0; n.max(0) as usize];
    for &(i, c) in rows {
        if let Some(slot) = usize::try_from(i).ok().and_then(|i| out.get_mut(i)) {
            *slot += c;
        }
    }
    out
}

pub(crate) fn running(base: i64, per: &[i64]) -> Vec<i64> {
    per.iter()
        .scan(base, |acc, c| {
            *acc += c;
            Some(*acc)
        })
        .collect()
}

struct Counted {
    key: &'static str,
    table: &'static str,
    column: &'static str,
    cumulative: bool,
}

const COUNTED: [Counted; 8] = [
    Counted { key: "signups", table: "users", column: "created_at", cumulative: true },
    Counted { key: "groups", table: "groups", column: "created_at", cumulative: true },
    Counted { key: "joins", table: "memberships", column: "joined_at", cumulative: true },
    Counted { key: "follows", table: "follows", column: "followed_at", cumulative: true },
    Counted { key: "links", table: "oauth_identities", column: "created_at", cumulative: false },
    Counted { key: "channels", table: "channels", column: "created_at", cumulative: true },
    Counted { key: "emotes", table: "group_emotes", column: "created_at", cumulative: true },
    Counted { key: "bans", table: "bans", column: "banned_at", cumulative: false },
];

async fn per_bucket(app: &App, w: Window, table: &str, column: &str) -> Result<Vec<i64>, sqlx::Error> {
    let sql = format!(
        "SELECT floor((EXTRACT(EPOCH FROM {column}) - $1) / $2)::int, count(*)
         FROM {table}
         WHERE {column} >= to_timestamp($1) AND {column} < to_timestamp($1 + $2 * $3)
         GROUP BY 1"
    );
    let rows: Vec<(i32, i64)> = sqlx::query_as(&sql).bind(w.start as f64).bind(w.step as f64).bind(w.n as f64).fetch_all(&app.db).await?;
    Ok(fill(w.n, &rows))
}

async fn before(app: &App, w: Window, table: &str, column: &str) -> Result<i64, sqlx::Error> {
    let sql = format!("SELECT count(*) FROM {table} WHERE {column} < to_timestamp($1)");
    sqlx::query_scalar(&sql).bind(w.start as f64).fetch_one(&app.db).await
}

async fn table_counts(app: &App, w: Window, c: &Counted) -> Result<(Vec<i64>, Option<i64>), sqlx::Error> {
    let per = async {
        let _slot = db_slot().await;
        per_bucket(app, w, c.table, c.column).await
    };
    let base = async {
        if !c.cumulative {
            return Ok(None);
        }
        let _slot = db_slot().await;
        before(app, w, c.table, c.column).await.map(Some)
    };
    tokio::try_join!(per, base)
}

pub(crate) fn bucket_of(w: Window, ms: i64) -> Option<i32> {
    let i = (ms.div_euclid(1000) - w.start).div_euclid(w.step);
    (0..w.n).contains(&i).then_some(i as i32)
}

async fn chat_channels(app: &App) -> Result<Vec<String>, redis::RedisError> {
    let mut r = app.redis.clone();
    let mut cursor: u64 = 0;
    let mut keys = Vec::new();
    loop {
        let (next, got): (u64, Vec<String>) = redis::cmd("SCAN").arg(cursor).arg("MATCH").arg("chat:*").arg("COUNT").arg(1000).arg("TYPE").arg("stream").query_async(&mut r).await?;
        keys.extend(got);
        cursor = next;
        if cursor == 0 || keys.len() >= MAX_CHANNELS {
            break;
        }
    }
    keys.sort();
    keys.dedup();
    keys.truncate(MAX_CHANNELS);
    Ok(keys)
}

type Lines = Vec<(String, Vec<String>)>;

async fn messages(app: &App, w: Window) -> Result<Value, redis::RedisError> {
    let channels = chat_channels(app).await?;
    if channels.is_empty() {
        return Ok(json!({ "per": vec![0; w.n as usize], "channels": 0, "floor": false }));
    }
    let mut pipe = redis::pipe();
    for k in &channels {
        pipe.cmd("XREVRANGE").arg(k).arg("+").arg(w.start * 1000).arg("COUNT").arg(KEEP_LINES);
        pipe.cmd("XRANGE").arg(k).arg("-").arg("+").arg("COUNT").arg(1);
        pipe.cmd("XLEN").arg(k);
    }
    let got: Vec<redis::Value> = pipe.query_async(&mut app.redis.clone()).await?;
    let mut rows: Vec<(i32, i64)> = Vec::new();
    let mut floor = false;
    for chunk in got.chunks(3) {
        let [recent, oldest, len] = chunk else { continue };
        let recent: Lines = redis::from_redis_value(recent.clone()).unwrap_or_default();
        let oldest: Lines = redis::from_redis_value(oldest.clone()).unwrap_or_default();
        let len: i64 = redis::from_redis_value(len.clone()).unwrap_or(0);
        let first = oldest.first().and_then(|(id, _)| line_ms(id));
        if len >= KEEP_LINES && first.is_some_and(|ms| ms > w.start * 1000) {
            floor = true;
        }
        rows.extend(recent.iter().filter_map(|(id, _)| bucket_of(w, line_ms(id)?)).map(|i| (i, 1)));
    }
    Ok(json!({ "per": fill(w.n, &rows), "channels": channels.len(), "floor": floor }))
}

type Totals = (i64, i64, i64, i64, i64, i64, i64, i64, i64, i64);

async fn totals(app: &App) -> Result<Value, sqlx::Error> {
    let t: Totals = sqlx::query_as(
        "SELECT
            (SELECT count(*) FROM users),
            (SELECT count(*) FROM groups),
            (SELECT count(*) FROM memberships),
            (SELECT count(*) FROM follows),
            (SELECT count(*) FROM dms),
            (SELECT count(*) FROM chat_lines),
            (SELECT count(DISTINCT user_id) FROM logins WHERE last_seen > now() - interval '24 hours'),
            (SELECT count(DISTINCT user_id) FROM logins WHERE last_seen > now() - interval '7 days'),
            (SELECT count(*) FROM channels),
            (SELECT count(*) FROM group_emotes)",
    )
    .fetch_one(&app.db)
    .await?;
    Ok(json!({
        "users": t.0, "groups": t.1, "joins": t.2, "follows": t.3, "dms": t.4, "messages": t.5,
        "active_24h": t.6, "active_7d": t.7, "channels": t.8, "emotes": t.9
    }))
}

#[derive(Deserialize)]
pub(crate) struct OverviewQuery {
    range: Option<String>,
    tz: Option<i64>,
}

pub(crate) async fn overview(State(app): State<App>, headers: HeaderMap, Query(q): Query<OverviewQuery>) -> Result<Response, Refusal> {
    signed_in(&app, &headers).await?;
    let range = q.range.unwrap_or_else(|| "7d".into());
    let Some(w) = window(&range, Utc::now().timestamp(), q.tz.unwrap_or(0)) else {
        return Err(Refusal(StatusCode::BAD_REQUEST, "range: 24h, 7d or 30d", "range"));
    };
    if let Some(hit) = CACHED.lock().ok().and_then(|c| c.get(&w, Instant::now())) {
        return Ok(private(hit));
    }
    let body = build(&app, w, &range).await?;
    if !body["messages"].is_null() {
        if let Ok(mut c) = CACHED.lock() {
            c.put(w, body.clone(), Instant::now());
        }
    }
    Ok(private(body))
}

async fn build(app: &App, w: Window, range: &str) -> Result<Value, Refusal> {
    let t = |i: usize| table_counts(app, w, &COUNTED[i]);
    let sums = async {
        let _slot = db_slot().await;
        totals(app).await
    };
    let (db, chat) = tokio::join!(
        async { tokio::try_join!(t(0), t(1), t(2), t(3), t(4), t(5), t(6), t(7), sums) },
        messages(app, w)
    );
    let (a, b, c, d, e, f, g, h, totals) = db?;
    let mut series = Map::new();
    let mut cumulative = Map::new();
    for (c, (per, base)) in COUNTED.iter().zip([a, b, c, d, e, f, g, h]) {
        if let Some(base) = base {
            cumulative.insert(c.key.into(), json!(running(base, &per)));
        }
        series.insert(c.key.into(), json!(per));
    }
    let chat = match chat {
        Ok(v) => v,
        Err(e) => {
            log::warn!("overview chat counts: {e}");
            Value::Null
        }
    };
    Ok(json!({
        "range": range,
        "start": w.start,
        "step": w.step,
        "n": w.n,
        "series": series,
        "cumulative": cumulative,
        "messages": chat,
        "totals": totals,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn day_buckets_line_up_with_local_midnight() {
        let now = 1_765_260_000;
        let w = window("30d", now, -360).unwrap();
        assert_eq!(w.step, 86400);
        assert_eq!(w.n, 30);
        assert_eq!((w.start - 6 * 3600).rem_euclid(86400), 0);
        let end = w.start + w.n * w.step;
        assert!(end > now && end - now <= 86400);
    }

    #[test]
    fn hour_buckets_end_after_now() {
        let w = window("24h", 7200 + 5, 0).unwrap();
        assert_eq!(w, Window { start: 7200 + 3600 - 24 * 3600, step: 3600, n: 24 });
    }

    #[test]
    fn unknown_ranges_and_wild_offsets_are_handled() {
        assert!(window("1y", 0, 0).is_none());
        assert_eq!(window("7d", 0, 99_999), window("7d", 0, MAX_TZ_MINUTES));
    }

    #[test]
    fn lines_land_in_their_bucket() {
        let w = Window { start: 1000, step: 100, n: 3 };
        assert_eq!(bucket_of(w, 1_000_000), Some(0));
        assert_eq!(bucket_of(w, 1_299_999), Some(2));
        assert_eq!(bucket_of(w, 1_300_000), None);
        assert_eq!(bucket_of(w, 999_999), None);
    }

    #[test]
    fn fill_drops_out_of_range_buckets() {
        assert_eq!(fill(3, &[(0, 2), (2, 1), (5, 9), (-1, 4)]), vec![2, 0, 1]);
    }

    #[test]
    fn cached_answers_are_kept_per_range_and_zone() {
        let now = 1_765_260_000;
        let t0 = Instant::now();
        let mut c: Ttl<Window, Value> = Ttl::new(CACHE_FOR, CACHE_KEYS);
        c.put(window("30d", now, 0).unwrap(), json!("utc month"), t0);
        assert_eq!(c.get(&window("30d", now, 0).unwrap(), t0), Some(json!("utc month")));
        assert_eq!(c.get(&window("30d", now, -360).unwrap(), t0), None);
        assert_eq!(c.get(&window("7d", now, 0).unwrap(), t0), None);
        assert_eq!(c.get(&window("30d", now + 86400, 0).unwrap(), t0), None);
        assert_eq!(c.get(&window("30d", now, 0).unwrap(), t0 + CACHE_FOR), None);
    }

    #[test]
    fn running_totals_start_from_the_base() {
        assert_eq!(running(10, &[0, 2, 1]), vec![10, 12, 13]);
    }

    #[tokio::test]
    #[ignore]
    async fn a_busy_channel_counts_its_newest_lines() {
        let (mut app, dir) = crate::test_app();
        let url = std::env::var("ADMIN_TEST_REDIS_URL").unwrap();
        app.redis = redis::aio::ConnectionManager::new(redis::Client::open(url).unwrap()).await.unwrap();
        let w = window("24h", Utc::now().timestamp(), 0).unwrap();
        let key = format!("chat:pl-{}/general", crate::github::random_hex());
        let mut pipe = redis::pipe();
        for i in 0..560 {
            let hour = if i < 500 { 1 } else { 20 };
            pipe.cmd("XADD").arg(&key).arg(format!("{}-0", (w.start + hour * 3600) * 1000 + i)).arg("uid").arg("u").ignore();
        }
        let _: () = pipe.query_async(&mut app.redis.clone()).await.unwrap();
        let got = messages(&app, w).await.unwrap();
        let _: () = redis::cmd("DEL").arg(&key).query_async(&mut app.redis.clone()).await.unwrap();
        assert_eq!((got["per"][1].as_i64(), got["per"][20].as_i64()), (Some(440), Some(60)));
        std::fs::remove_dir_all(dir).unwrap();
    }
}
