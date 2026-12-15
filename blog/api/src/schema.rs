use sqlx::postgres::PgPool;
use sqlx::{Connection, Executor};

const MIGRATIONS: &[(&str, &str)] = &[("0001-posts", include_str!("../migrations/0001-posts.sql")), ("0002-tags", include_str!("../migrations/0002-tags.sql"))];

pub async fn ensure(db: &PgPool) -> anyhow::Result<()> {
    let mut conn = db.acquire().await?;
    conn.execute("SELECT pg_advisory_lock(839202)").await?;
    let applied = apply(&mut conn).await;
    let unlocked = conn.execute("SELECT pg_advisory_unlock(839202)").await;
    applied?;
    unlocked?;
    Ok(())
}

async fn apply(conn: &mut sqlx::pool::PoolConnection<sqlx::Postgres>) -> anyhow::Result<()> {
    conn.execute(
        "CREATE TABLE IF NOT EXISTS blog_schema_migrations (
            name TEXT PRIMARY KEY,
            applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )",
    )
    .await?;
    let done: Vec<String> = sqlx::query_scalar("SELECT name FROM blog_schema_migrations")
        .fetch_all(&mut **conn)
        .await?;
    for (name, sql) in MIGRATIONS {
        if done.iter().any(|d| d == name) {
            continue;
        }
        conn.execute(*sql).await?;
        sqlx::query("INSERT INTO blog_schema_migrations (name) VALUES ($1)")
            .bind(name)
            .execute(&mut **conn)
            .await?;
        log::info!("blog migration {name}");
    }
    Ok(())
}