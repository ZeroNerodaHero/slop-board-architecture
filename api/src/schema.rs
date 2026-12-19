use sqlx::postgres::PgPool;
use sqlx::{Connection, Executor};

const MIGRATIONS: &[(&str, &str)] = &[
    ("0001-baseline", include_str!("../migrations/0001-baseline.sql")),
    ("0002-missing-indexes", include_str!("../migrations/0002-missing-indexes.sql")),
    ("0003-dms-pair-index", include_str!("../migrations/0003-dms-pair-index.sql")),
    ("0004-board-category", include_str!("../migrations/0004-board-category.sql")),
];

pub(crate) async fn ensure(db: &PgPool) -> anyhow::Result<()> {
    let mut conn = db.acquire().await?;
    conn.execute("SELECT pg_advisory_lock(839201)").await?;
    let applied = apply(&mut conn).await;
    let unlocked = conn.execute("SELECT pg_advisory_unlock(839201)").await;
    applied?;
    unlocked?;
    Ok(())
}

pub(crate) const WAIT_FOR_MIGRATIONS: std::time::Duration = std::time::Duration::from_secs(60);
const WAIT_STEP: std::time::Duration = std::time::Duration::from_secs(1);

fn missing(done: &[String]) -> Vec<&'static str> {
    MIGRATIONS.iter().map(|(name, _)| *name).filter(|name| !done.iter().any(|d| d == name)).collect()
}

pub(crate) async fn wait_for_migrations(db: &PgPool, limit: std::time::Duration) -> bool {
    let deadline = tokio::time::Instant::now() + limit;
    let mut told = false;
    loop {
        let left = match sqlx::query_scalar::<_, String>("SELECT name FROM schema_migrations").fetch_all(db).await {
            Ok(done) => missing(&done),
            Err(_) => MIGRATIONS.iter().map(|(name, _)| *name).collect(),
        };
        if left.is_empty() {
            if told {
                log::info!("every migration this build knows is applied");
            }
            return true;
        }
        if tokio::time::Instant::now() >= deadline {
            log::warn!("starting anyway after {}s: the database is still missing migration(s) {}. an api on this build applies them", limit.as_secs(), left.join(", "));
            return false;
        }
        if !told {
            log::info!("waiting up to {}s for an api to apply migration(s) {}", limit.as_secs(), left.join(", "));
            told = true;
        }
        tokio::time::sleep(WAIT_STEP).await;
    }
}

async fn apply(conn: &mut sqlx::PgConnection) -> anyhow::Result<()> {
    conn.execute(
        "CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz DEFAULT now() NOT NULL)",
    )
    .await?;
    let done: Vec<String> = sqlx::query_scalar("SELECT name FROM schema_migrations").fetch_all(&mut *conn).await?;
    for (name, sql) in MIGRATIONS {
        if done.iter().any(|d| d == name) {
            continue;
        }
        let mut tx = conn.begin().await?;
        tx.execute(*sql).await.map_err(|e| anyhow::anyhow!("migration {name}: {e}"))?;
        sqlx::query("INSERT INTO schema_migrations (name) VALUES ($1)").bind(*name).execute(&mut *tx).await?;
        tx.commit().await?;
        log::info!("migration {name} applied");
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn missing_names_what_the_database_has_not_applied() {
        let all: Vec<String> = MIGRATIONS.iter().map(|(n, _)| (*n).to_owned()).collect();
        assert!(missing(&all).is_empty());
        let mut extra = all.clone();
        extra.push("9999-from-a-newer-build".into());
        assert!(missing(&extra).is_empty(), "a migration this build doesn't know is no reason to wait");
        let last = MIGRATIONS.last().unwrap().0;
        assert_eq!(missing(&all[..all.len() - 1]), vec![last]);
        assert_eq!(missing(&[]).len(), MIGRATIONS.len());
    }

    #[tokio::test]
    #[ignore]
    async fn a_migrated_database_is_waited_for_not_at_all() {
        let pool = crate::auth::tests::test_db().await;
        let started = std::time::Instant::now();
        assert!(wait_for_migrations(&pool, std::time::Duration::from_secs(5)).await);
        assert!(started.elapsed() < std::time::Duration::from_secs(1));
    }

    async fn plan(pool: &PgPool, sql: &str) -> String {
        let mut tx = pool.begin().await.unwrap();
        tx.execute("SET LOCAL enable_seqscan = off").await.unwrap();
        let rows: Vec<String> = sqlx::query_scalar(&format!("EXPLAIN {sql}")).fetch_all(&mut *tx).await.unwrap();
        tx.rollback().await.unwrap();
        rows.join("\n")
    }

    #[tokio::test]
    #[ignore]
    async fn anon_lists_and_the_blob_sweep_read_an_index() {
        let pool = crate::auth::tests::test_db().await;
        let asks = plan(&pool, "SELECT r.id FROM board_anon_requests r WHERE r.from_hash = '\\x01'::bytea OR r.to_hash = '\\x01'::bytea ORDER BY r.created_at DESC LIMIT 50").await;
        assert!(asks.contains("board_anon_requests_from_idx") && asks.contains("board_anon_requests_to_idx"), "{asks}");
        let chats = plan(&pool, "SELECT chat_id FROM board_anon_members WHERE poster_hash = '\\x01'::bytea").await;
        assert!(chats.contains("board_anon_members_poster_idx"), "{chats}");
        let sweep = plan(&pool, "SELECT id FROM shield_blobs WHERE posted_at IS NOT NULL AND dm_id IS NULL AND line_id IS NULL ORDER BY posted_at LIMIT 100").await;
        assert!(sweep.contains("shield_blobs_orphan_idx"), "{sweep}");
    }

    #[test]
    fn migrations_are_numbered_in_order_and_named_once() {
        let names: Vec<&str> = MIGRATIONS.iter().map(|(n, _)| *n).collect();
        let mut sorted = names.clone();
        sorted.sort();
        sorted.dedup();
        assert_eq!(names, sorted, "MIGRATIONS must be in name order with no repeats");
        for n in names {
            assert!(n.len() > 5 && n[..4].bytes().all(|b| b.is_ascii_digit()) && &n[4..5] == "-", "{n}: NNNN-what");
        }
    }
}
