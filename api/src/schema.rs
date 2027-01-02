use sqlx::postgres::PgPool;
use sqlx::{Connection, Executor};

const MIGRATIONS: &[(&str, &str)] = &[
    ("0001-baseline", include_str!("../migrations/0001-baseline.sql")),
    ("0002-missing-indexes", include_str!("../migrations/0002-missing-indexes.sql")),
    ("0003-dms-pair-index", include_str!("../migrations/0003-dms-pair-index.sql")),
    ("0004-board-category", include_str!("../migrations/0004-board-category.sql")),
    ("0005-board-file-position", include_str!("../migrations/0005-board-file-position.sql")),
    ("0006-about-file-last-used", include_str!("../migrations/0006-about-file-last-used.sql")),
    ("0007-ask-and-voice-indexes", include_str!("../migrations/0007-ask-and-voice-indexes.sql")),
    ("0008-board-file-after-ten-pictures", include_str!("../migrations/0008-board-file-after-ten-pictures.sql")),
    ("0009-notifications-channel-index", include_str!("../migrations/0009-notifications-channel-index.sql")),
    ("0010-about-draft-stamp", include_str!("../migrations/0010-about-draft-stamp.sql")),
    ("0011-ask-posts", include_str!("../migrations/0011-ask-posts.sql")),
    ("0012-search-indexes", include_str!("../migrations/0012-search-indexes.sql")),
    ("0013-channel-lines-key", include_str!("../migrations/0013-channel-lines-key.sql")),
    ("0014-chat-lines-speaker-index", include_str!("../migrations/0014-chat-lines-speaker-index.sql")),
    ("0015-notification-line", include_str!("../migrations/0015-notification-line.sql")),
    ("0016-deleted-channels", include_str!("../migrations/0016-deleted-channels.sql")),
    ("0017-hidden-channels", include_str!("../migrations/0017-hidden-channels.sql")),
    ("0018-notification-since", include_str!("../migrations/0018-notification-since.sql")),
    ("0019-files-to-let-go", include_str!("../migrations/0019-files-to-let-go.sql")),
    ("0020-notification-passed", include_str!("../migrations/0020-notification-passed.sql")),
    ("0021-profile-rev", include_str!("../migrations/0021-profile-rev.sql")),
    ("0022-group-save-turns", include_str!("../migrations/0022-group-save-turns.sql")),
    ("0023-channel-save-turns", include_str!("../migrations/0023-channel-save-turns.sql")),
    ("0024-board-post-cards", include_str!("../migrations/0024-board-post-cards.sql")),
    ("0025-picture-bytes", include_str!("../migrations/0025-picture-bytes.sql")),
    ("0026-site-news-images", include_str!("../migrations/0026-site-news-images.sql")),
    ("0027-about-file-sizes", include_str!("../migrations/0027-about-file-sizes.sql")),
    ("0028-board-nsfw", include_str!("../migrations/0028-board-nsfw.sql")),
    ("0029-picture-cover", include_str!("../migrations/0029-picture-cover.sql")),
];

const GIVES_UP_ON_A_BUSY_TABLE: &[&str] = &[
    "0009-notifications-channel-index",
    "0010-about-draft-stamp",
    "0011-ask-posts",
    "0012-search-indexes",
    "0013-channel-lines-key",
    "0014-chat-lines-speaker-index",
    "0015-notification-line",
    "0017-hidden-channels",
    "0018-notification-since",
    "0020-notification-passed",
    "0021-profile-rev",
    "0022-group-save-turns",
    "0023-channel-save-turns",
    "0025-picture-bytes",
    "0026-site-news-images",
    "0027-about-file-sizes",
    "0028-board-nsfw",
    "0029-picture-cover",
];

const BUSY_TABLE_WAIT: std::time::Duration = std::time::Duration::from_secs(3);
const BUSY_TABLE_LIMIT: std::time::Duration = std::time::Duration::from_secs(40);
const SHORT_TRY: std::time::Duration = std::time::Duration::from_millis(2500);

#[derive(Debug)]
struct BusyTable(String);

impl std::fmt::Display for BusyTable {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}

impl std::error::Error for BusyTable {}

pub(crate) async fn ensure(db: &PgPool) -> anyhow::Result<()> {
    locked(db, MIGRATIONS, false).await.map(|_| ())
}

pub(crate) async fn ensure_additive(db: &PgPool) -> anyhow::Result<Vec<&'static str>> {
    until_free(db, MIGRATIONS, BUSY_TABLE_WAIT, BUSY_TABLE_LIMIT).await
}

async fn until_free<'a>(db: &PgPool, list: &[(&'a str, &'a str)], wait: std::time::Duration, limit: std::time::Duration) -> anyhow::Result<Vec<&'a str>> {
    let started = std::time::Instant::now();
    let mut applied = vec![];
    loop {
        match locked_into(db, list, true, &mut applied).await {
            Err(e) if e.is::<BusyTable>() && started.elapsed() + wait < limit => log::warn!("{e}. its table is busy, the next try is in {}s", wait.as_secs_f32()),
            done => return done.map(|()| applied),
        }
        tokio::time::sleep(wait).await;
    }
}

async fn locked<'a>(db: &PgPool, list: &[(&'a str, &'a str)], additive_only: bool) -> anyhow::Result<Vec<&'a str>> {
    let mut applied = vec![];
    locked_into(db, list, additive_only, &mut applied).await?;
    Ok(applied)
}

async fn locked_into<'a>(db: &PgPool, list: &[(&'a str, &'a str)], additive_only: bool, applied: &mut Vec<&'a str>) -> anyhow::Result<()> {
    let mut conn = crate::db_pool::without_limit(db).await?;
    conn.execute("SELECT pg_advisory_lock(839201)").await?;
    let done = apply(&mut conn, list, additive_only, applied).await;
    let unlocked = conn.execute("SELECT pg_advisory_unlock(839201)").await;
    done?;
    unlocked?;
    Ok(())
}

fn failed(name: &str, e: sqlx::Error, took: std::time::Duration) -> anyhow::Error {
    let said = format!("migration {name}: {e}");
    let busy = e.as_database_error().and_then(|e| e.code()).is_some_and(|code| code == "55P03");
    if busy && took < SHORT_TRY && GIVES_UP_ON_A_BUSY_TABLE.contains(&name) {
        return BusyTable(said).into();
    }
    anyhow::anyhow!(said)
}

fn refused(pending: &[(&str, &str)]) -> Option<String> {
    pending.iter().find_map(|(name, sql)| crate::live_follow::not_additive(sql).map(|what| format!("{name} is not additive ({what}), nothing applied")))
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

async fn apply<'a>(conn: &mut sqlx::PgConnection, list: &[(&'a str, &'a str)], additive_only: bool, applied: &mut Vec<&'a str>) -> anyhow::Result<()> {
    conn.execute(
        "CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz DEFAULT now() NOT NULL)",
    )
    .await?;
    let done: Vec<String> = sqlx::query_scalar("SELECT name FROM schema_migrations").fetch_all(&mut *conn).await?;
    let pending: Vec<(&str, &str)> = list.iter().copied().filter(|(name, _)| !done.iter().any(|d| d == name)).collect();
    if additive_only {
        if let Some(why) = refused(&pending) {
            anyhow::bail!(why);
        }
    }
    for (name, sql) in pending {
        let mut tx = conn.begin().await?;
        let started = std::time::Instant::now();
        if GIVES_UP_ON_A_BUSY_TABLE.contains(&name) {
            tx.execute("SET LOCAL lock_timeout = '1200ms'").await?;
        }
        tx.execute(sql).await.map_err(|e| failed(name, e, started.elapsed()))?;
        sqlx::query("INSERT INTO schema_migrations (name) VALUES ($1)").bind(name).execute(&mut *tx).await?;
        tx.commit().await?;
        log::info!("migration {name} applied");
        applied.push(name);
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

    #[tokio::test]
    #[ignore]
    async fn a_start_finds_stored_pictures_by_their_key() {
        let pool = crate::auth::tests::test_db().await;
        let mut tx = pool.begin().await.unwrap();
        tx.execute(
            "WITH made AS (INSERT INTO chat_images (id, mime, posted_kind, posted_at) SELECT gen_random_uuid(), 'image/webp', 'public', now() FROM generate_series(1, 20000) RETURNING id)
             INSERT INTO media_removed (id, kind) SELECT id, 'image' FROM made LIMIT 2000",
        )
        .await
        .unwrap();
        tx.execute("ANALYZE chat_images; ANALYZE media_removed").await.unwrap();
        for from in ["00000000", "7a3f0000", "ffffffff"] {
            let sql = crate::chat_images::some_stored_sql().replace("$1", &format!("'{from}-0000-4000-8000-000000000000'::uuid")).replace("$2", "4");
            let rows: Vec<String> = sqlx::query_scalar(&format!("EXPLAIN {sql}")).fetch_all(&mut *tx).await.unwrap();
            let plan = rows.join("\n");
            assert!(plan.contains("chat_images_pkey") && plan.contains("media_removed_pkey") && !plan.contains("Seq Scan") && !plan.contains("Sort"), "{from}: {plan}");
        }
        tx.rollback().await.unwrap();
    }

    #[tokio::test]
    #[ignore]
    async fn friend_asks_and_channel_moves_read_an_index() {
        let pool = crate::auth::tests::test_db().await;
        let nil = "'00000000-0000-0000-0000-000000000000'::uuid";
        let asks = plan(&pool, &format!("SELECT r.id FROM board_anon_requests r WHERE r.from_hash = '\\x01'::bytea OR (r.to_user IS NULL AND r.to_hash = '\\x01'::bytea) OR r.from_user = {nil} OR r.to_user = {nil} ORDER BY r.created_at DESC LIMIT 50")).await;
        assert!(asks.contains("board_anon_requests_from_user_idx") && asks.contains("board_anon_requests_to_user_idx"), "{asks}");
        let done = plan(&pool, "DELETE FROM notifications n USING users u WHERE u.id = n.user_id AND n.kind = 'friend_ask' AND n.text = 'x' RETURNING n.id").await;
        assert!(done.contains("notifications_friend_ask_idx"), "{done}");
        let seats = plan(&pool, "DELETE FROM voice_sessions WHERE server = 's' AND channel = 'c'").await;
        assert!(seats.contains("voice_sessions_channel_idx"), "{seats}");
    }

    #[tokio::test]
    #[ignore]
    async fn an_inbox_is_trimmed_and_listed_by_an_index() {
        let pool = crate::auth::tests::test_db().await;
        let mut tx = pool.begin().await.unwrap();
        tx.execute("INSERT INTO users (name) SELECT 'itl' || n FROM generate_series(1, 1000) n").await.unwrap();
        tx.execute("INSERT INTO notifications (user_id, kind, actor_id, text, channel) SELECT u.id, 'mention', u.id, repeat('words ', 20), 'itl/general' FROM users u, generate_series(1, 31) WHERE u.name LIKE 'itl%'").await.unwrap();
        tx.execute("ANALYZE notifications").await.unwrap();
        let mut full = vec![];
        for (what, sql, who) in [
            ("trim", crate::notify::clip_sql(), "ARRAY(SELECT id FROM users WHERE name IN ('itl1', 'itl2'))"),
            ("list", crate::notify::item_sql(), "(SELECT id FROM users WHERE name = 'itl1')"),
        ] {
            let (three, four) = if what == "trim" { ("'{}'::uuid[]", "14") } else { ("14", "false") };
            let sql = sql.replace("$1", who).replace("$2", "30").replace("$3", three).replace("$4", four);
            let rows: Vec<String> = sqlx::query_scalar(&format!("EXPLAIN {sql}")).fetch_all(&mut *tx).await.unwrap();
            let plan = rows.join("\n");
            if plan.contains("Seq Scan on notifications") || !plan.contains("notifications_user_idx") {
                full.push(format!("{what}:\n{plan}"));
            }
        }
        tx.rollback().await.unwrap();
        assert!(full.is_empty(), "{}", full.join("\n\n"));
    }

    #[tokio::test]
    #[ignore]
    async fn channel_changes_find_their_notifications_by_an_index() {
        let pool = crate::auth::tests::test_db().await;
        let mut tx = pool.begin().await.unwrap();
        tx.execute("INSERT INTO users (name) SELECT 'nci' || n FROM generate_series(1, 20) n").await.unwrap();
        tx.execute(
            "INSERT INTO notifications (user_id, kind, actor_id, text, channel)
             SELECT u.id, CASE n % 3 WHEN 0 THEN 'follow' WHEN 1 THEN 'chat' ELSE 'mention' END, u.id, repeat('words ', 80), CASE WHEN n % 3 > 0 THEN 'nci' || n % 100 || '/room' || n % 1000 END
             FROM users u, generate_series(1, 2000) n WHERE u.name LIKE 'nci%'",
        )
        .await
        .unwrap();
        tx.execute("ANALYZE notifications").await.unwrap();
        let mut full = vec![];
        for (what, sql) in [
            ("create and delete", "WITH held AS (SELECT id FROM notifications WHERE kind IN ('chat', 'mention') AND channel = ANY(ARRAY['nci1/room1']) ORDER BY id FOR UPDATE) DELETE FROM notifications n USING held, users u WHERE n.id = held.id AND u.id = n.user_id RETURNING u.name, n.id"),
            ("rename, hold", "SELECT 1 FROM notifications WHERE kind IN ('chat', 'mention') AND channel IN ('nci1/room1', 'nci2/room2') ORDER BY id FOR UPDATE"),
            ("rename, clear", "WITH held AS (SELECT id FROM notifications WHERE kind IN ('chat', 'mention') AND channel = ANY(ARRAY['nci2/room2']) ORDER BY id FOR UPDATE) DELETE FROM notifications n USING held, users u WHERE n.id = held.id AND u.id = n.user_id RETURNING u.name, n.id"),
            ("rename, move", "UPDATE notifications SET channel = 'nci2/room2' WHERE kind IN ('chat', 'mention') AND channel = 'nci1/room1'"),
            ("rename, who hears", &crate::notify::holders_sql().replace("$1", "'nci2/room2'").replace("$2", "'{}'::uuid[]")),
        ] {
            let rows: Vec<String> = sqlx::query_scalar(&format!("EXPLAIN {sql}")).fetch_all(&mut *tx).await.unwrap();
            let plan = rows.join("\n");
            if plan.contains("Seq Scan on notifications") || !plan.contains("notifications_channel_idx") {
                full.push(format!("{what}:\n{plan}"));
            }
        }
        assert!(full.is_empty(), "{}", full.join("\n\n"));
        tx.execute("SET LOCAL plan_cache_mode = force_generic_plan").await.unwrap();
        let reads = "SELECT seq_scan FROM pg_stat_xact_user_tables WHERE relid = 'public.notifications'::regclass";
        let before: i64 = sqlx::query_scalar(reads).fetch_one(&mut *tx).await.unwrap();
        let of = |gone: crate::notify::Gone| gone.values().map(Vec::len).sum::<usize>();
        assert_eq!(of(crate::notify::rename_room(&mut tx, "nci1/room1", "nci2/room2", &[]).await.unwrap().0), 20);
        assert_eq!(of(crate::notify::drop_rooms(&mut tx, &["nci2/room2".to_owned(), "nci4/room4".to_owned()]).await.unwrap()), 80);
        let after: i64 = sqlx::query_scalar(reads).fetch_one(&mut *tx).await.unwrap();
        assert_eq!(after, before, "the real statements read the whole table");
        tx.rollback().await.unwrap();
    }

    #[tokio::test]
    #[ignore]
    async fn a_slot_applies_additive_migrations_into_the_same_table_and_refuses_the_rest() {
        let pool = crate::auth::tests::test_db().await;
        assert!(ensure_additive(&pool).await.unwrap().is_empty(), "a migrated database has nothing to apply");
        let n = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos();
        let (a, b) = (format!("9001-slot-a-{n}"), format!("9002-slot-b-{n}"));
        let table = format!("slot_mig_{n}");
        let create = format!("CREATE TABLE {table} (id bigint);");
        let fill = format!("ALTER TABLE {table} ADD COLUMN n int DEFAULT 0;\nUPDATE {table} SET n = 1;");
        let drop = format!("ALTER TABLE {table} DROP COLUMN n;");
        let names = |pool: PgPool| async move { sqlx::query_scalar::<_, String>("SELECT name FROM schema_migrations").fetch_all(&pool).await.unwrap() };
        let held = locked(&pool, &[(&a, &create), (&b, &drop)], true).await.unwrap_err().to_string();
        assert!(held.contains("is not additive (alter table"), "{held}");
        assert!(!names(pool.clone()).await.contains(&a), "a refused set applies none of it");
        assert_eq!(locked(&pool, &[(&a, &create), (&b, &fill)], true).await.unwrap(), vec![a.as_str(), b.as_str()]);
        let done = names(pool.clone()).await;
        assert!(done.contains(&a) && done.contains(&b), "the live api sees them as applied");
        assert!(locked(&pool, &[(&a, &create), (&b, &fill)], false).await.unwrap().is_empty());
        sqlx::query("DELETE FROM schema_migrations WHERE name = $1 OR name = $2").bind(&a).bind(&b).execute(&pool).await.unwrap();
        sqlx::query(&format!("DROP TABLE {table}")).execute(&pool).await.unwrap();
    }

    #[tokio::test]
    #[ignore]
    async fn the_board_file_place_limit_can_be_loosened_twice_and_gives_up_behind_a_long_reader() {
        let pool = crate::auth::tests::test_db().await;
        let (_, sql) = MIGRATIONS.iter().find(|(n, _)| *n == "0008-board-file-after-ten-pictures").unwrap();
        let limit = "SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid = 'public.board_post_files'::regclass AND conname = 'board_post_files_position_check' AND convalidated";
        let before: Vec<String> = sqlx::query_scalar(limit).fetch_all(&pool).await.unwrap();
        assert!(before.len() == 1 && before[0].contains("<= 10"), "{before:?}");
        let mut tx = pool.begin().await.unwrap();
        tx.execute(*sql).await.unwrap();
        tx.commit().await.unwrap();
        let mut reader = pool.begin().await.unwrap();
        reader.execute("SELECT 1 FROM board_post_files LIMIT 1").await.unwrap();
        let started = std::time::Instant::now();
        let mut tx = pool.begin().await.unwrap();
        let blocked = tx.execute(*sql).await.unwrap_err().to_string();
        tx.rollback().await.unwrap();
        reader.rollback().await.unwrap();
        assert!(blocked.contains("lock timeout"), "{blocked}");
        assert!(started.elapsed() < std::time::Duration::from_secs(10), "{:?}", started.elapsed());
        assert_eq!(sqlx::query_scalar::<_, String>(limit).fetch_all(&pool).await.unwrap(), before);
    }

    #[tokio::test]
    #[ignore]
    async fn the_notifications_index_gives_up_behind_a_long_writer_and_lands_after_it() {
        let shared = crate::auth::tests::test_db().await;
        let own = format!("schema_nci_{}", &crate::github_gate::random_hex()[..16]);
        sqlx::query(&format!("CREATE DATABASE {own}")).execute(&shared).await.unwrap();
        let url = std::env::var("TEST_DATABASE_URL").unwrap();
        let options = url.parse::<sqlx::postgres::PgConnectOptions>().unwrap().database(&own);
        let pool = crate::db_pool::options().max_connections(2).connect_with(options).await.unwrap();
        let at = MIGRATIONS.iter().position(|(n, _)| *n == "0009-notifications-channel-index").unwrap();
        locked(&pool, &MIGRATIONS[..at], false).await.unwrap();
        let channels = &MIGRATIONS[at..=at];
        let mut writer = pool.begin().await.unwrap();
        writer.execute("LOCK TABLE notifications IN ROW EXCLUSIVE MODE").await.unwrap();
        let started = std::time::Instant::now();
        let blocked = locked(&pool, channels, true).await.unwrap_err().to_string();
        let took = started.elapsed();
        writer.rollback().await.unwrap();
        assert!(blocked.contains("0009-notifications-channel-index") && blocked.contains("lock timeout"), "{blocked}");
        assert!(took < std::time::Duration::from_secs(10), "{took:?}");
        assert_eq!(locked(&pool, channels, true).await.unwrap(), vec!["0009-notifications-channel-index"], "the next try lands it");
        let limit: String = sqlx::query_scalar("SHOW lock_timeout").fetch_one(&pool).await.unwrap();
        assert_eq!(limit, "0", "the limit ends with the migration");
        assert!(locked(&pool, channels, true).await.unwrap().is_empty());
        pool.close().await;
        sqlx::query(&format!("DROP DATABASE {own} WITH (FORCE)")).execute(&shared).await.unwrap();
    }

    async fn own_db(what: &str) -> (PgPool, String, PgPool) {
        let shared = crate::auth::tests::test_db().await;
        let own = format!("schema_{what}_{}", &crate::github_gate::random_hex()[..16]);
        sqlx::query(&format!("CREATE DATABASE {own}")).execute(&shared).await.unwrap();
        let options = std::env::var("TEST_DATABASE_URL").unwrap().parse::<sqlx::postgres::PgConnectOptions>().unwrap().database(&own);
        let pool = crate::db_pool::options().max_connections(4).connect_with(options).await.unwrap();
        (shared, own, pool)
    }

    async fn drop_own_db(shared: PgPool, own: String, pool: PgPool) {
        pool.close().await;
        sqlx::query(&format!("DROP DATABASE {own} WITH (FORCE)")).execute(&shared).await.unwrap();
    }

    #[tokio::test]
    #[ignore]
    async fn a_slot_change_lands_when_its_table_is_busy_for_three_seconds() {
        let (shared, own, pool) = own_db("busy").await;
        ensure(&pool).await.unwrap();
        let stamps = "0010-about-draft-stamp";
        sqlx::query("DELETE FROM schema_migrations WHERE name = $1").bind(stamps).execute(&pool).await.unwrap();
        let mut reader = pool.begin().await.unwrap();
        reader.execute("SELECT count(*) FROM users").await.unwrap();
        let reading = tokio::spawn(async move {
            tokio::time::sleep(std::time::Duration::from_secs(3)).await;
            reader.rollback().await.unwrap();
        });
        let landed = ensure_additive(&pool).await.map_err(|e| e.to_string());
        reading.await.unwrap();
        assert_eq!(landed, Ok(vec![stamps]));
        let rows: i64 = sqlx::query_scalar("SELECT count(*) FROM schema_migrations WHERE name = $1").bind(stamps).fetch_one(&pool).await.unwrap();
        assert_eq!(rows, 1);
        drop_own_db(shared, own, pool).await;
    }

    const SOON: std::time::Duration = std::time::Duration::from_millis(100);

    fn listed(name: &str) -> (&'static str, &'static str) {
        *MIGRATIONS.iter().find(|(n, _)| *n == name).unwrap()
    }

    #[tokio::test]
    #[ignore]
    async fn a_table_that_stays_busy_ends_a_slot_change_with_the_same_error() {
        let (shared, own, pool) = own_db("held").await;
        ensure(&pool).await.unwrap();
        let stamps = listed("0010-about-draft-stamp");
        sqlx::query("DELETE FROM schema_migrations WHERE name = $1").bind(stamps.0).execute(&pool).await.unwrap();
        let mut reader = pool.begin().await.unwrap();
        reader.execute("SELECT count(*) FROM users").await.unwrap();
        let started = std::time::Instant::now();
        let one = ensure(&pool).await.unwrap_err().to_string();
        assert!(started.elapsed() < std::time::Duration::from_secs(3), "a start tries once, {:?}", started.elapsed());
        let started = std::time::Instant::now();
        let many = until_free(&pool, &[("9001-first", "CREATE TABLE first_of_two (n int);"), stamps], SOON, std::time::Duration::from_millis(2500)).await.unwrap_err().to_string();
        let took = started.elapsed();
        assert_eq!(many, one);
        assert!(many.starts_with("migration 0010-about-draft-stamp: ") && many.ends_with("canceling statement due to lock timeout"), "{many}");
        assert!(took >= std::time::Duration::from_secs(2) && took < std::time::Duration::from_secs(5), "{took:?}");
        reader.rollback().await.unwrap();
        let there: Vec<String> = sqlx::query_scalar("SELECT name FROM schema_migrations WHERE name = $1 OR name = '9001-first'").bind(stamps.0).fetch_all(&pool).await.unwrap();
        assert_eq!(there, ["9001-first"], "what landed before the busy table stays");
        drop_own_db(shared, own, pool).await;
    }

    #[tokio::test]
    #[ignore]
    async fn nothing_is_held_between_two_tries_and_a_change_someone_else_made_is_not_made_twice() {
        let (shared, own, pool) = own_db("between").await;
        let index = "0009-notifications-channel-index";
        let rest: Vec<_> = MIGRATIONS.iter().copied().filter(|(n, _)| *n != index).collect();
        locked(&pool, &rest, false).await.unwrap();
        let mut writer = pool.begin().await.unwrap();
        writer.execute("LOCK TABLE notifications IN ROW EXCLUSIVE MODE").await.unwrap();
        let trying = tokio::spawn({
            let pool = pool.clone();
            async move { until_free(&pool, &[("9001-first", "CREATE TABLE first_of_two (n int);"), listed(index)], std::time::Duration::from_secs(4), std::time::Duration::from_secs(30)).await.map_err(|e| e.to_string()) }
        });
        let waits = "SELECT count(*) FROM pg_locks WHERE NOT granted AND relation = 'public.notifications'::regclass";
        let eye = look_into(&own).await;
        for there in [1, 0] {
            while sqlx::query_scalar::<_, i64>(waits).fetch_one(&eye).await.unwrap() != there {
                tokio::time::sleep(std::time::Duration::from_millis(20)).await;
            }
        }
        tokio::time::sleep(std::time::Duration::from_millis(200)).await;
        let held: Vec<String> = sqlx::query_scalar("SELECT l.locktype || ' ' || l.mode FROM pg_locks l JOIN pg_database d ON d.oid = l.database JOIN pg_stat_activity a ON a.pid = l.pid WHERE d.datname = current_database() AND a.backend_type = 'client backend' AND l.pid <> pg_backend_pid()").fetch_all(&eye).await.unwrap();
        assert_eq!(held, ["relation RowExclusiveLock"], "only the writer holds something");
        let open: i64 = sqlx::query_scalar("SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() AND backend_type = 'client backend' AND pid <> pg_backend_pid() AND xact_start IS NOT NULL").fetch_one(&eye).await.unwrap();
        assert_eq!(open, 1, "only the writer has a transaction open");
        assert!(!trying.is_finished());
        writer.rollback().await.unwrap();
        let started = std::time::Instant::now();
        assert_eq!(locked(&pool, &[listed(index)], false).await.unwrap(), vec![index], "another api that starts meanwhile is not held up");
        assert!(started.elapsed() < std::time::Duration::from_secs(2), "{:?}", started.elapsed());
        assert_eq!(trying.await.unwrap(), Ok(vec!["9001-first"]));
        drop_own_db(shared, own, pool).await;
    }

    #[tokio::test]
    #[ignore]
    async fn a_listed_change_waits_until_an_automatic_vacuum_is_told_to_give_way() {
        let (shared, own, pool) = own_db("vacuum").await;
        let name = "0021-profile-rev";
        let sql = "CREATE TABLE waited AS SELECT setting::bigint AS ms FROM pg_settings WHERE name = 'lock_timeout';";
        locked(&pool, &[(name, sql)], true).await.unwrap();
        let limit: i64 = sqlx::query_scalar("SELECT ms FROM waited").fetch_one(&pool).await.unwrap();
        let told: i64 = sqlx::query_scalar("SELECT boot_val::bigint FROM pg_settings WHERE name = 'deadlock_timeout'").fetch_one(&pool).await.unwrap();
        assert!(limit >= told + 200, "postgres tells a vacuum to give way after {told} ms, the change waits only {limit} ms");
        assert!(2 * limit < SHORT_TRY.as_millis() as i64, "a try that waits {limit} ms for each of two tables is too long to be made again");
        drop_own_db(shared, own, pool).await;
    }

    async fn look_into(own: &str) -> PgPool {
        let options = std::env::var("TEST_DATABASE_URL").unwrap().parse::<sqlx::postgres::PgConnectOptions>().unwrap().database(own);
        crate::db_pool::options().max_connections(1).connect_with(options).await.unwrap()
    }

    #[tokio::test]
    #[ignore]
    async fn only_a_busy_table_of_a_listed_change_is_tried_again() {
        let (shared, own, pool) = own_db("other").await;
        ensure(&pool).await.unwrap();
        let long = std::time::Duration::from_secs(60);
        let started = std::time::Instant::now();
        sqlx::query("DELETE FROM schema_migrations WHERE name = '0009-notifications-channel-index'").execute(&pool).await.unwrap();
        let broken = until_free(&pool, &[("0009-notifications-channel-index", "CREATE TABLE public.users (id int);")], long, long * 2).await;
        assert!(broken.unwrap_err().to_string().ends_with("already exists"));
        assert!(started.elapsed() < std::time::Duration::from_secs(5), "{:?}", started.elapsed());
        let mut reader = pool.begin().await.unwrap();
        reader.execute("SELECT count(*) FROM users").await.unwrap();
        let sql = "SET LOCAL lock_timeout = '100ms'; LOCK TABLE users;";
        for (name, again) in [("9001-not-listed", false), ("0021-profile-rev", true)] {
            sqlx::query("DELETE FROM schema_migrations WHERE name = $1").bind(name).execute(&pool).await.unwrap();
            let busy = locked(&pool, &[(name, sql)], false).await.unwrap_err();
            assert!(busy.to_string().ends_with("canceling statement due to lock timeout"), "{busy}");
            assert_eq!(busy.is::<BusyTable>(), again, "{name}");
        }
        let slow = "CREATE TABLE built_first AS SELECT pg_sleep(1.5)::text AS slept; ALTER TABLE users ADD COLUMN IF NOT EXISTS about_stamp text;";
        let started = std::time::Instant::now();
        let busy = until_free(&pool, &[("0021-profile-rev", slow)], long, long * 2).await.unwrap_err().to_string();
        assert!(busy.ends_with("canceling statement due to lock timeout"), "{busy}");
        assert!(started.elapsed() < std::time::Duration::from_secs(10), "a try that did long work first is not repeated, {:?}", started.elapsed());
        reader.rollback().await.unwrap();
        drop_own_db(shared, own, pool).await;
    }

    #[tokio::test]
    #[ignore]
    async fn a_migration_takes_the_time_it_needs() {
        let shared = crate::auth::tests::test_db().await;
        let own = format!("schema_time_{}", &crate::github_gate::random_hex()[..16]);
        sqlx::query(&format!("CREATE DATABASE {own}")).execute(&shared).await.unwrap();
        let url = std::env::var("TEST_DATABASE_URL").unwrap();
        let options = crate::db_pool::with_limit(url.parse::<sqlx::postgres::PgConnectOptions>().unwrap().database(&own));
        let pool = crate::db_pool::options().max_connections(1).connect_with(options).await.unwrap();
        let limit = || async { sqlx::query_scalar::<_, String>("SELECT setting FROM pg_settings WHERE name = 'statement_timeout'").fetch_one(&pool).await.unwrap() };
        let usual = crate::db_pool::LONGEST_STATEMENT.as_millis().to_string();
        assert_eq!(limit().await, usual);
        let long = format!("SELECT pg_sleep({});", crate::db_pool::LONGEST_STATEMENT.as_secs_f64() + 0.5);
        let list = [("0001-long", long.as_str()), ("0002-table", "CREATE TABLE done (n int);")];
        let (first, second) = tokio::join!(locked(&pool, &list, false), async {
            let options = crate::db_pool::with_limit(url.parse::<sqlx::postgres::PgConnectOptions>().unwrap().database(&own));
            let other = crate::db_pool::options().max_connections(1).connect_with(options).await.unwrap();
            let applied = locked(&other, &list, false).await;
            other.close().await;
            applied
        });
        let mut applied = first.unwrap();
        applied.extend(second.unwrap());
        assert_eq!(applied, ["0001-long", "0002-table"], "one runner applies them, the other waits its turn");
        assert_eq!(limit().await, usual, "the limit is back");
        let failed = locked(&pool, &[("0003-bad", "SELECT 1 / 0;")], false).await.unwrap_err().to_string();
        assert!(failed.contains("0003-bad"), "{failed}");
        assert_eq!(limit().await, usual, "also after one that failed");
        pool.close().await;
        sqlx::query(&format!("DROP DATABASE {own} WITH (FORCE)")).execute(&shared).await.unwrap();
    }

    #[test]
    fn only_additive_pending_migrations_are_applied_by_a_slot() {
        assert_eq!(refused(&[]), None);
        assert_eq!(refused(&[("0005-a", "CREATE TABLE a (id bigint);"), ("0006-b", "ALTER TABLE a ADD COLUMN n int DEFAULT 0;\nUPDATE a SET n = 1;")]), None);
        assert_eq!(refused(&[("0005-a", "CREATE TABLE a (id bigint);"), ("0006-b", "ALTER TABLE a DROP COLUMN n;")]).as_deref(), Some("0006-b is not additive (alter table a drop column), nothing applied"));
        let category = MIGRATIONS.iter().find(|(n, _)| *n == "0004-board-category").unwrap();
        assert_eq!(refused(&[*category]).as_deref(), Some("0004-board-category is not additive (alter table public.boards add constraint), nothing applied"));
        let file_position = MIGRATIONS.iter().find(|(n, _)| *n == "0005-board-file-position").unwrap();
        assert_eq!(refused(&[*file_position]), None);
        let last_used = MIGRATIONS.iter().find(|(n, _)| *n == "0006-about-file-last-used").unwrap();
        assert_eq!(refused(&[*last_used]), None);
        let asks = MIGRATIONS.iter().find(|(n, _)| *n == "0007-ask-and-voice-indexes").unwrap();
        assert_eq!(refused(&[*asks]), None);
        let ten_pictures = MIGRATIONS.iter().find(|(n, _)| *n == "0008-board-file-after-ten-pictures").unwrap();
        assert_eq!(refused(&[*ten_pictures]).as_deref(), Some("0008-board-file-after-ten-pictures is not additive (set local lock_timeout), nothing applied"));
        let channels = MIGRATIONS.iter().find(|(n, _)| *n == "0009-notifications-channel-index").unwrap();
        assert_eq!(refused(&[*channels]), None);
        let stamps = MIGRATIONS.iter().find(|(n, _)| *n == "0010-about-draft-stamp").unwrap();
        assert_eq!(refused(&[*stamps]), None);
        let ask_posts = MIGRATIONS.iter().find(|(n, _)| *n == "0011-ask-posts").unwrap();
        assert_eq!(refused(&[*ask_posts]), None);
        let deleted = MIGRATIONS.iter().find(|(n, _)| *n == "0016-deleted-channels").unwrap();
        assert_eq!(refused(&[*deleted]), None);
        let hidden = MIGRATIONS.iter().find(|(n, _)| *n == "0017-hidden-channels").unwrap();
        assert_eq!(refused(&[*hidden]), None);
        let profile_rev = MIGRATIONS.iter().find(|(n, _)| *n == "0021-profile-rev").unwrap();
        assert_eq!(refused(&[*profile_rev]), None);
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
