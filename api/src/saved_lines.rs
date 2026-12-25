use std::collections::{HashMap, HashSet};
use std::time::{Duration, Instant};

use redis::streams::StreamRangeReply;
use redis::AsyncCommands;
use sqlx::PgPool;
use tokio::sync::watch;
use uuid::Uuid;

use crate::chat::{lines_from, room_key, Line};
use crate::set_aside::{begin_in, key_sql, Begun};
use crate::timings::{Dir, Outcome, Redis};

const COPY_EVERY: Duration = Duration::from_secs(60);
const COPY_LINES: usize = 100;
const ROOMS_AT_ONCE: usize = 200;
const COPY_LIMIT: Duration = Duration::from_secs(10);
const TRY_LIMIT: Duration = Duration::from_secs(2);
#[cfg(not(test))]
const PAUSES: [Duration; 3] = [Duration::from_secs(1), Duration::from_secs(5), Duration::from_secs(15)];
#[cfg(test)]
const PAUSES: [Duration; 3] = [Duration::from_millis(100), Duration::from_millis(200), Duration::from_millis(400)];

pub(crate) enum Fail {
    Db(sqlx::Error),
    Redis(redis::RedisError),
    Slow,
}

impl From<sqlx::Error> for Fail {
    fn from(e: sqlx::Error) -> Self {
        Fail::Db(e)
    }
}

impl From<redis::RedisError> for Fail {
    fn from(e: redis::RedisError) -> Self {
        Fail::Redis(e)
    }
}

impl Fail {
    pub(crate) fn why(&self) -> String {
        match self {
            Fail::Db(sqlx::Error::Database(e)) => format!("postgres {}", e.code().unwrap_or_default()),
            Fail::Db(sqlx::Error::PoolTimedOut) => "no database connection was free".into(),
            Fail::Db(sqlx::Error::Io(e)) => format!("postgres {:?}", e.kind()),
            Fail::Db(_) => "postgres".into(),
            Fail::Redis(e) => format!("redis {:?}", e.kind()),
            Fail::Slow => "timed out".into(),
        }
    }

    fn is_the_lines(&self) -> bool {
        matches!(self, Fail::Db(sqlx::Error::Database(e)) if e.code().is_some_and(|code| code.starts_with("22") || code.starts_with("23")))
    }
}

async fn within<T>(limit: Duration, work: impl std::future::Future<Output = Result<T, Fail>>) -> Result<T, Fail> {
    tokio::time::timeout(limit, work).await.unwrap_or(Err(Fail::Slow))
}

fn count(took: Duration, fail: Option<&Fail>) {
    let outcome = if fail.is_some() { Outcome::Failed } else { Outcome::Ok };
    crate::timings::record_noted("save", "INSERT", "a group chat line", Dir::Inter, took, outcome, || ("not saved".into(), fail.map(Fail::why).unwrap_or_default()));
}

pub(crate) async fn save_with_tries<F, Fut>(room: &str, id: &str, save: F) -> bool
where
    F: Fn() -> Fut,
    Fut: std::future::Future<Output = Result<(), Fail>>,
{
    let mut pauses = PAUSES.iter();
    let mut tries = 0;
    loop {
        tries += 1;
        let pause = pauses.next();
        let started = Instant::now();
        let saved = within(TRY_LIMIT, save()).await;
        count(started.elapsed(), saved.as_ref().err());
        let Err(e) = saved else { return true };
        let Some(pause) = pause else {
            log::error!("{room}: line {id} not saved after {tries} tries: {}. the next copy from redis takes it", e.why());
            return false;
        };
        log::warn!("{room}: line {id} not saved, try {tries}: {}", e.why());
        tokio::time::sleep(*pause).await;
    }
}

pub(crate) type Copied = HashMap<Uuid, String>;

pub(crate) async fn keep_copying(db: PgPool, redis: Redis, mut shutdown: watch::Receiver<bool>) {
    let mut copied = Copied::new();
    loop {
        match copy_all(&db, &redis, &mut copied).await {
            Ok(0) => {}
            Ok(lines) => log::info!("chat: {lines} lines only redis had are saved now"),
            Err(e) => log::warn!("chat: lines only redis has are not all saved: {}. again in {}s", e.why(), COPY_EVERY.as_secs()),
        }
        tokio::select! {
            _ = tokio::time::sleep(COPY_EVERY) => {}
            _ = shutdown.changed() => return,
        }
    }
}

#[derive(sqlx::FromRow)]
pub(crate) struct Room {
    pub(crate) uid: Uuid,
    pub(crate) name: String,
    pub(crate) key: String,
}

pub(crate) async fn text_rooms(db: &PgPool) -> Result<Vec<Room>, sqlx::Error> {
    sqlx::query_as(concat!("SELECT c.uid, c.server || '/' || c.name AS name, ", key_sql!("c"), " AS key FROM channels c WHERE c.kind = 'text' ORDER BY c.uid")).fetch_all(db).await
}

async fn copy_all(db: &PgPool, redis: &Redis, copied: &mut Copied) -> Result<usize, Fail> {
    let rooms = text_rooms(db).await?;
    let there: HashSet<Uuid> = rooms.iter().map(|room| room.uid).collect();
    copied.retain(|uid, _| there.contains(uid));
    copy_rooms(db, redis, &rooms, copied).await
}

pub(crate) async fn copy_rooms(db: &PgPool, redis: &Redis, rooms: &[Room], copied: &mut Copied) -> Result<usize, Fail> {
    if crate::slots::is_preview() {
        return Ok(0);
    }
    let mut saved = 0;
    for some in rooms.chunks(ROOMS_AT_ONCE) {
        let mut pipe = redis::pipe();
        for room in some {
            pipe.cmd("XREVRANGE").arg(room_key(&room.name)).arg("+").arg("-").arg("COUNT").arg(1);
        }
        let newest: Vec<StreamRangeReply> = pipe.query_async(&mut redis.clone()).await?;
        for (room, newest) in some.iter().zip(newest) {
            let Some(newest) = newest.ids.into_iter().next() else { continue };
            if copied.get(&room.uid) == Some(&newest.id) {
                continue;
            }
            let (lines, last) = copy_room(db, redis, room, copied.get(&room.uid).map(String::as_str)).await?;
            saved += lines;
            if let Some(last) = last {
                copied.insert(room.uid, last);
            }
        }
    }
    Ok(saved)
}

async fn copy_room(db: &PgPool, redis: &Redis, room: &Room, after: Option<&str>) -> Result<(usize, Option<String>), Fail> {
    let mut last = after.map(str::to_owned);
    let mut saved = 0;
    loop {
        let from = last.as_ref().map_or_else(|| "-".to_owned(), |id| format!("({id}"));
        let page: StreamRangeReply = redis.clone().xrange_count(room_key(&room.name), from, "+", COPY_LINES).await?;
        let ids: Vec<String> = page.ids.into_iter().map(|line| line.id).collect();
        let Some(newest) = ids.last() else { return Ok((saved, last)) };
        last = Some(newest.clone());
        let missing: Vec<String> = sqlx::query_scalar(
            "SELECT id FROM unnest($2::text[]) WITH ORDINALITY AS asked(id, n)
              WHERE NOT EXISTS (SELECT 1 FROM chat_lines l WHERE l.channel = $1 AND l.id = asked.id) ORDER BY n",
        )
        .bind(&room.key)
        .bind(&ids)
        .fetch_all(db)
        .await?;
        saved += copy_lines(db, redis, room, &missing).await?;
    }
}

async fn copy_lines(db: &PgPool, redis: &Redis, room: &Room, ids: &[String]) -> Result<usize, Fail> {
    match within(COPY_LIMIT, copy_together(db, redis, room, ids)).await {
        Err(e) if e.is_the_lines() => {}
        done => return done,
    }
    let mut saved = 0;
    for id in ids {
        let started = Instant::now();
        match within(COPY_LIMIT, copy_together(db, redis, room, std::slice::from_ref(id))).await {
            Ok(lines) => saved += lines,
            Err(e) if e.is_the_lines() => {
                count(started.elapsed(), Some(&e));
                log::error!("{}: line {id} cannot be saved: {}", room.name, e.why());
            }
            Err(e) => return Err(e),
        }
    }
    Ok(saved)
}

async fn copy_together(db: &PgPool, redis: &Redis, room: &Room, ids: &[String]) -> Result<usize, Fail> {
    let (Some(first), Some(last)) = (ids.first(), ids.last()) else { return Ok(0) };
    let Begun { mut tx, room: Some(now), key } = begin_in(db, &room.name, room.uid).await? else { return Ok(0) };
    let wanted: HashSet<&str> = ids.iter().map(String::as_str).collect();
    let mut r = redis.clone();
    let mut read = async || {
        let still: StreamRangeReply = r.xrange(room_key(&now), first, last).await?;
        lines_from(&mut r, &now, still.ids.into_iter().filter(|entry| wanted.contains(entry.id.as_str())).collect()).await
    };
    let mut held = ids.to_vec();
    held.extend(read().await?.iter().filter_map(|line| line.reply.as_ref()).map(|reply| reply.id().to_owned()));
    held.sort_by_key(|id| crate::socket::id_parts(id));
    crate::reactions::lock_lines(&mut tx, &key, &held).await?;
    let lines = read().await?;
    for line in &lines {
        store_line(&mut tx, &key, line).await?;
    }
    tx.commit().await?;
    Ok(lines.len())
}

async fn store_line(tx: &mut sqlx::PgConnection, key: &str, line: &Line) -> Result<(), sqlx::Error> {
    let image = (!line.images.is_empty()).then(|| line.images.join(","));
    let video = line.video.as_ref().map(crate::chat::Video::stored);
    let audio = line.audio.as_ref().map(crate::chat::Audio::stored);
    let media = (video.as_deref(), audio.as_deref());
    crate::history::store(tx, key, &line.id, (&line.from, line.user_id), &line.text, image.as_deref(), media, line.verified, &line.groups, line.reply.as_ref(), &line.mentions).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};

    #[tokio::test]
    async fn a_line_that_will_not_save_is_tried_four_times_and_counted() {
        let tries = AtomicUsize::new(0);
        let saved = save_with_tries("cats/general", "1-0", || {
            tries.fetch_add(1, Ordering::Relaxed);
            async { Err(Fail::Db(sqlx::Error::PoolTimedOut)) }
        })
        .await;
        assert!(!saved);
        assert_eq!(tries.load(Ordering::Relaxed), 4);
        let shown = crate::timings::snapshot().to_string();
        assert!(shown.contains("a group chat line"), "the failures are counted: {shown}");
    }

    #[tokio::test]
    async fn a_line_that_saves_at_last_is_not_tried_again() {
        let tries = AtomicUsize::new(0);
        let saved = save_with_tries("cats/general", "2-0", || {
            let n = tries.fetch_add(1, Ordering::Relaxed);
            async move {
                if n < 2 {
                    Err(Fail::Slow)
                } else {
                    Ok(())
                }
            }
        })
        .await;
        assert!(saved);
        assert_eq!(tries.load(Ordering::Relaxed), 3);
    }
}
