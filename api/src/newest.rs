use std::collections::{BTreeMap, HashMap};
use std::future::Future;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde::Serialize;
use sqlx::PgPool;
use tokio::time::Instant;

const GAP: Duration = Duration::from_millis(250);
const KEEP: usize = 256;

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum Newest {
    Post(i64),
    Boards(BTreeMap<String, i64>),
}

struct Read {
    started: Instant,
    found: Option<Newest>,
}

type Slot = Arc<tokio::sync::Mutex<Option<Read>>>;

#[derive(Clone, Default)]
pub(crate) struct Reads(Arc<Mutex<HashMap<String, Slot>>>);

impl Reads {
    pub(crate) async fn newest(&self, db: &PgPool, board: &str) -> Option<Newest> {
        self.shared(board, || look(db, board)).await
    }

    fn slot(&self, board: &str) -> Slot {
        let mut slots = crate::socket::locked(&self.0);
        if slots.len() >= KEEP {
            slots.retain(|_, slot| Arc::strong_count(slot) > 1);
        }
        slots.entry(board.to_owned()).or_default().clone()
    }

    async fn shared<F, Fut>(&self, board: &str, look: F) -> Option<Newest>
    where
        F: FnOnce() -> Fut,
        Fut: Future<Output = Option<Newest>>,
    {
        let asked = Instant::now();
        let slot = self.slot(board);
        let mut last = slot.lock().await;
        if let Some(read) = last.as_ref() {
            if read.started >= asked {
                return read.found.clone();
            }
            tokio::time::sleep_until(read.started + GAP).await;
        }
        let started = Instant::now();
        let found = look().await;
        *last = Some(Read { started, found: found.clone() });
        found
    }
}

async fn look(db: &PgPool, board: &str) -> Option<Newest> {
    let found = match board.split_once(':') {
        Some((board, thread)) => thread_newest(db, board, thread).await.map(|post| post.map(Newest::Post)),
        None => boards_newest(db).await.map(|boards| Some(Newest::Boards(boards))),
    };
    found.unwrap_or_else(|e| {
        log::warn!("rt: cannot read the newest post of {board}: {e}");
        None
    })
}

async fn thread_newest(db: &PgPool, board: &str, thread: &str) -> Result<Option<i64>, sqlx::Error> {
    sqlx::query_scalar(
        "SELECT p.public_id FROM board_posts p
         WHERE p.thread_id = (SELECT t.id FROM board_threads t JOIN boards b ON b.id = t.board_id WHERE b.slug = $1 AND t.slug = $2)
         ORDER BY p.public_id DESC LIMIT 1",
    )
    .bind(board)
    .bind(thread)
    .fetch_optional(db)
    .await
}

async fn boards_newest(db: &PgPool) -> Result<BTreeMap<String, i64>, sqlx::Error> {
    let rows: Vec<(String, i64)> = sqlx::query_as(
        "SELECT b.slug, COALESCE(max(n.public_id), 0) FROM boards b
         LEFT JOIN board_threads t ON t.board_id = b.id AND t.archived_at IS NULL
         LEFT JOIN LATERAL (SELECT p.public_id FROM board_posts p WHERE p.thread_id = t.id ORDER BY p.public_id DESC LIMIT 1) n ON true
         WHERE b.archived_at IS NULL
         GROUP BY b.slug",
    )
    .fetch_all(db)
    .await?;
    Ok(rows.into_iter().collect())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicI64, Ordering};

    #[tokio::test(start_paused = true)]
    async fn a_crowd_shares_reads_and_nobody_gets_one_from_before_they_asked() {
        let reads = Reads::default();
        let looked = Arc::new(AtomicI64::new(0));
        let posted = Arc::new(AtomicI64::new(0));
        let began = Instant::now();
        let mut crowd = Vec::new();
        for i in 0..1000i64 {
            let (reads, looked, posted) = (reads.clone(), looked.clone(), posted.clone());
            crowd.push(tokio::spawn(async move {
                tokio::time::sleep(Duration::from_millis(i as u64)).await;
                posted.store(i, Ordering::SeqCst);
                let found = reads
                    .shared("b:t", || async {
                        looked.fetch_add(1, Ordering::SeqCst);
                        let newest = posted.load(Ordering::SeqCst);
                        tokio::time::sleep(Duration::from_millis(5)).await;
                        Some(Newest::Post(newest))
                    })
                    .await;
                let Some(Newest::Post(newest)) = found else { panic!("no answer") };
                assert!(newest >= i, "asked at {i}, told {newest}");
            }));
        }
        for one in crowd {
            one.await.unwrap();
        }
        assert!(looked.load(Ordering::SeqCst) <= 6, "{} reads for a thousand visitors in a second", looked.load(Ordering::SeqCst));
        assert!(began.elapsed() < Duration::from_millis(1400));
    }

    #[tokio::test(start_paused = true)]
    async fn a_visitor_alone_does_not_wait_and_old_slots_go() {
        let reads = Reads::default();
        let began = Instant::now();
        assert_eq!(reads.shared("b:t", || async { Some(Newest::Post(4)) }).await, Some(Newest::Post(4)));
        assert_eq!(began.elapsed(), Duration::ZERO);
        for i in 0..KEEP * 3 {
            reads.shared(&format!("b:t{i}"), || async { None }).await;
        }
        assert!(reads.0.lock().unwrap().len() <= KEEP);
    }

    #[tokio::test]
    #[ignore]
    async fn the_newest_post_is_the_newest_one_left_in_an_open_thread() {
        let db = crate::auth::tests::test_db().await;
        let slug = format!("newest{}", std::process::id());
        let board: uuid::Uuid = sqlx::query_scalar("INSERT INTO boards (slug, name, hue, slot_cap, bump_limit, post_max, position) VALUES ($1, $1, 1, 10, 10, 100, 91) RETURNING id").bind(&slug).fetch_one(&db).await.unwrap();
        let listed = |all: Option<Newest>| match all {
            Some(Newest::Boards(all)) => all.get(&slug).copied(),
            _ => None,
        };
        assert_eq!(listed(look(&db, "feed").await), Some(0));
        let image: uuid::Uuid = sqlx::query_scalar("INSERT INTO chat_images (id, mime) VALUES (gen_random_uuid(), 'image/webp') RETURNING id").fetch_one(&db).await.unwrap();
        let tid: uuid::Uuid = sqlx::query_scalar("INSERT INTO board_threads (board_id, slug, subject, poster_hash, bump_limit, auto_archive) VALUES ($1, 't', 't', '\\x01', 10, true) RETURNING id").bind(board).fetch_one(&db).await.unwrap();
        sqlx::query("INSERT INTO board_anons (thread_id, poster_hash, anon) VALUES ($1, '\\x01', 'a1')").bind(tid).execute(&db).await.unwrap();
        let mut posts: Vec<i64> = Vec::new();
        for op in [true, false, false] {
            posts.push(
                sqlx::query_scalar("INSERT INTO board_posts (thread_id, poster_hash, anon, is_op, body, image_id) VALUES ($1, '\\x01', 'a1', $2, 'x', $3) RETURNING public_id")
                    .bind(tid)
                    .bind(op)
                    .bind(op.then_some(image))
                    .fetch_one(&db)
                    .await
                    .unwrap(),
            );
        }
        let topic = format!("{slug}:t");
        assert_eq!(look(&db, &topic).await, Some(Newest::Post(posts[2])));
        assert_eq!(listed(look(&db, "feed").await), Some(posts[2]));
        sqlx::query("DELETE FROM board_posts WHERE public_id = $1").bind(posts[2]).execute(&db).await.unwrap();
        assert_eq!(look(&db, &topic).await, Some(Newest::Post(posts[1])));
        assert_eq!(listed(look(&db, "feed").await), Some(posts[1]));
        sqlx::query("UPDATE board_threads SET archived_at = now(), archive_reason = 'cap' WHERE id = $1").bind(tid).execute(&db).await.unwrap();
        assert_eq!(look(&db, &topic).await, Some(Newest::Post(posts[1])));
        assert_eq!(listed(look(&db, "feed").await), Some(0));
        assert_eq!(look(&db, &format!("{slug}:gone")).await, None);
        sqlx::query("DELETE FROM board_posts WHERE thread_id = $1").bind(tid).execute(&db).await.unwrap();
        sqlx::query("DELETE FROM board_anons WHERE thread_id = $1").bind(tid).execute(&db).await.unwrap();
        sqlx::query("DELETE FROM board_threads WHERE id = $1").bind(tid).execute(&db).await.unwrap();
        sqlx::query("DELETE FROM boards WHERE id = $1").bind(board).execute(&db).await.unwrap();
        sqlx::query("DELETE FROM chat_images WHERE id = $1").bind(image).execute(&db).await.unwrap();
    }
}
