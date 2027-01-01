use std::future::Future;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use sqlx::pool::PoolConnection;
use sqlx::postgres::{PgConnectOptions, PgConnection, PgPool, PgPoolOptions};
use sqlx::{Connection, Executor, Postgres};

pub(crate) const LONGEST_STATEMENT: Duration = Duration::from_secs(3);
const LONGEST_BIG_CHANGE: Duration = Duration::from_secs(300);
const LONGEST_BIG_WAIT: Duration = Duration::from_secs(8);
const LONGEST_TURN_WAIT: Duration = Duration::from_secs(2);
const LONGEST_STILL: Duration = Duration::from_secs(10);
const LONGEST_IDLE: Duration = Duration::from_secs(60);
const FOLLOW_UP_TRIES: u32 = 10;

static LAST_TAKEN: Mutex<Option<Instant>> = Mutex::new(None);

pub(crate) fn options() -> PgPoolOptions {
    PgPoolOptions::new().idle_timeout(LONGEST_IDLE).test_before_acquire(false).before_acquire(|conn, _| Box::pin(leave_clean(conn)))
}

pub(crate) fn watched() -> PgPoolOptions {
    options()
        .before_acquire(|conn, _| {
            Box::pin(async move {
                let clean = leave_clean(conn).await;
                if matches!(clean, Ok(true)) {
                    taken();
                }
                clean
            })
        })
        .after_connect(|_, _| {
            Box::pin(async {
                taken();
                Ok(())
            })
        })
}

fn taken() {
    *LAST_TAKEN.lock().unwrap_or_else(|e| e.into_inner()) = Some(Instant::now());
}

pub(crate) fn moves(db: &PgPool, now: Instant) -> bool {
    let all_out = db.size() >= db.options().get_max_connections() && db.num_idle() == 0;
    let last = *LAST_TAKEN.lock().unwrap_or_else(|e| e.into_inner());
    !all_out || last.is_none_or(|last| now.saturating_duration_since(last) < LONGEST_STILL)
}

pub(crate) fn with_limit(connect: PgConnectOptions) -> PgConnectOptions {
    connect.options([("statement_timeout", LONGEST_STATEMENT.as_millis())])
}

pub(crate) fn apart(db: &PgPool) -> PgPool {
    options().max_connections(2).acquire_timeout(db.options().get_acquire_timeout()).connect_lazy_with(db.connect_options().as_ref().clone())
}

pub(crate) async fn without_limit(db: &PgPool) -> Result<PoolConnection<Postgres>, sqlx::Error> {
    let mut conn = follow_up(|| db.acquire()).await?;
    conn.close_on_drop();
    conn.execute("SET statement_timeout = 0").await?;
    Ok(conn)
}

pub(crate) async fn allow_big_change(tx: &mut PgConnection) -> Result<(), sqlx::Error> {
    let (whole, wait) = (LONGEST_BIG_CHANGE.as_millis(), LONGEST_BIG_WAIT.as_millis());
    tx.execute(format!("SET LOCAL statement_timeout = {whole}; SET LOCAL lock_timeout = {wait}").as_str()).await.map(|_| ())
}

pub(crate) async fn wait_shortly(tx: &mut PgConnection) -> Result<(), sqlx::Error> {
    tx.execute(format!("SET LOCAL lock_timeout = {}", LONGEST_TURN_WAIT.as_millis()).as_str()).await.map(|_| ())
}

pub(crate) trait Cut {
    fn cut(&self) -> bool;
}

impl Cut for sqlx::Error {
    fn cut(&self) -> bool {
        matches!(self, sqlx::Error::PoolTimedOut) || self.as_database_error().and_then(|e| e.code()).is_some_and(|code| matches!(code.as_ref(), "57014" | "55P03"))
    }
}

impl Cut for crate::ApiError {
    fn cut(&self) -> bool {
        self.status() == axum::http::StatusCode::INTERNAL_SERVER_ERROR
    }
}

pub(crate) async fn follow_up<T, E: Cut, R: Future<Output = Result<T, E>>>(ask: impl Fn() -> R) -> Result<T, E> {
    for _ in 1..FOLLOW_UP_TRIES {
        match ask().await {
            Err(e) if e.cut() => log::warn!("the database did not answer in time, it is asked again"),
            done => return done,
        }
    }
    ask().await
}

async fn leave_clean(conn: &mut PgConnection) -> Result<bool, sqlx::Error> {
    match conn.begin_with("SELECT 1").await {
        Err(sqlx::Error::BeginFailed) => Ok(true),
        Ok(open) => open.rollback().await.map(|()| true),
        Err(e) => Err(e),
    }
}

#[cfg(test)]
mod tests {
    use std::time::Duration;

    use sqlx::postgres::PgPool;
    use sqlx::Executor;

    fn url() -> String {
        std::env::var("TEST_DATABASE_URL").expect("TEST_DATABASE_URL: the postgres to run this against")
    }

    async fn pid(pool: &PgPool) -> i32 {
        sqlx::query_scalar("SELECT pg_backend_pid()").fetch_one(pool).await.unwrap()
    }

    #[test]
    fn every_pool_is_made_here() {
        let mut folders = vec![std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src")];
        let mut files = Vec::new();
        while let Some(folder) = folders.pop() {
            for entry in std::fs::read_dir(folder).unwrap() {
                let path = entry.unwrap().path();
                if path.is_dir() {
                    folders.push(path);
                } else if path.extension().is_some_and(|e| e == "rs") && !path.ends_with("src/db_pool.rs") {
                    files.push(path);
                }
            }
        }
        let mut elsewhere = Vec::new();
        for path in files {
            let fine = ["self.big.try_acquire()", "self.running.try_acquire()", "MEASURING.try_acquire()", "try_acquire_many", "try_acquire_owned", "begin_with(format!(\"BEGIN; SET LOCAL statement_timeout = {left}\"))"];
            let text = fine.iter().fold(std::fs::read_to_string(&path).unwrap(), |text, fine| text.replace(fine, ""));
            let (before, tests) = text.split_once("mod tests {").unwrap_or((&text, ""));
            let after = tests.split_once("\n}\n").map_or("", |(_, after)| after);
            let ways = ["PoolOptions", "Pool::connect", "Postgres>::connect", "PgListener", "after_release", "before_acquire", "try_acquire", "try_begin", "begin_with", "PgPool as "];
            if ways.iter().any(|way| before.contains(way) || after.contains(way)) {
                elsewhere.push(path);
            }
        }
        assert!(elsewhere.is_empty(), "make a pool with db_pool::options() and take from it with acquire or begin, not in {elsewhere:?}");
    }

    #[test]
    fn one_question_a_minute_does_not_keep_a_whole_pool_open() {
        assert!(super::options().get_idle_timeout().is_some_and(|idle| idle <= crate::vpn::ALLOW_EVERY));
    }

    #[tokio::test]
    #[ignore]
    async fn a_connection_always_goes_back_clean() {
        let pool = super::options().max_connections(1).acquire_timeout(Duration::from_secs(5)).connect(&url()).await.unwrap();
        let eye = super::options().max_connections(1).connect(&url()).await.unwrap();
        let first = pid(&pool).await;
        for left in ["BEGIN", "BEGIN; SET LOCAL statement_timeout = 60000", "BEGIN; SELECT pg_advisory_xact_lock(839203)"] {
            pool.acquire().await.unwrap().execute(left).await.unwrap();
            let next = pool.acquire().await.unwrap();
            let (state, locks): (String, i64) = sqlx::query_as("SELECT state, (SELECT count(*) FROM pg_locks WHERE locktype = 'advisory' AND pid = $1) FROM pg_stat_activity WHERE pid = $1").bind(first).fetch_one(&eye).await.unwrap();
            drop(next);
            assert_eq!((state.as_str(), locks), ("idle", 0), "{left}");
            let limit: String = sqlx::query_scalar("SHOW statement_timeout").fetch_one(&pool).await.unwrap();
            assert_eq!(limit, "0", "{left}");
            assert_eq!(pid(&pool).await, first, "{left}");
        }
        let mut conn = pool.acquire().await.unwrap();
        conn.execute("BEGIN").await.unwrap();
        conn.execute("SELECT 1 / 0").await.unwrap_err();
        drop(conn);
        pool.begin().await.unwrap().commit().await.unwrap();
        assert_eq!(pool.size(), 1);
    }

    #[tokio::test]
    #[ignore]
    async fn a_finished_transaction_stays_and_an_unfinished_one_does_not() {
        let pool = super::options().max_connections(1).acquire_timeout(Duration::from_secs(5)).connect(&url()).await.unwrap();
        let first = pid(&pool).await;
        let table = format!("db_pool_{}", std::process::id());
        pool.execute(format!("CREATE TABLE {table} (n int)").as_str()).await.unwrap();
        let add = |n: i32| format!("INSERT INTO {table} VALUES ({n})");
        let mut tx = pool.begin().await.unwrap();
        tx.execute(add(1).as_str()).await.unwrap();
        tx.commit().await.unwrap();
        let mut tx = pool.begin().await.unwrap();
        tx.execute(add(2).as_str()).await.unwrap();
        drop(tx);
        let mut conn = pool.acquire().await.unwrap();
        conn.execute("BEGIN").await.unwrap();
        conn.execute(add(3).as_str()).await.unwrap();
        drop(conn);
        pool.execute(add(4).as_str()).await.unwrap();
        let second = super::options().max_connections(1).connect(&url()).await.unwrap();
        let kept: Vec<i32> = sqlx::query_scalar(&format!("SELECT n FROM {table} ORDER BY n")).fetch_all(&second).await.unwrap();
        let last = pid(&pool).await;
        pool.execute(format!("DROP TABLE {table}").as_str()).await.unwrap();
        assert_eq!(kept, [1, 4]);
        assert_eq!(last, first);
    }
}
