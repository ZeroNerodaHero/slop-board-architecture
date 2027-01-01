use std::future::Future;
use std::time::Duration;

use sqlx::{PgPool, Postgres, Transaction};
use uuid::Uuid;

use crate::media::Kind;
use crate::{chat_audio, chat_images, chat_videos, s3, AppState};

pub(crate) const UNPOSTED_SECS: i64 = 24 * 3600;
const SWEEP_FIRST: Duration = Duration::from_secs(60);
const SWEEP_EVERY: Duration = Duration::from_secs(600);
const SWEEP_BATCH: i64 = 200;
const SWEEP_ROUNDS: usize = 25;
const SWEEP_LEASE: &str = "chat-media:sweep";
const SWEEP_LEASE_SECS: u64 = 540;
const S3_AT_ONCE: usize = 8;

#[derive(Debug, Default, PartialEq, Eq)]
pub(crate) struct Claimed {
    pub(crate) images: Vec<(Uuid, String)>,
    pub(crate) videos: Vec<(Uuid, String)>,
    pub(crate) audio: Vec<(Uuid, String)>,
    pub(crate) files: Vec<(Uuid, Option<String>)>,
}

impl Claimed {
    fn objects(&self) -> Vec<(Kind, Uuid, String)> {
        let images = self.images.iter().map(|(id, mime)| (Kind::Image, *id, chat_images::key_of(*id, mime)));
        let videos = self.videos.iter().map(|(id, mime)| (Kind::Video, *id, chat_videos::key_of(*id, mime)));
        let audio = self.audio.iter().map(|(id, mime)| (Kind::Audio, *id, chat_audio::key_of(*id, mime)));
        let files = self.files.iter().filter_map(|(id, key)| Some((Kind::File, *id, key.clone()?)));
        videos.chain(images).chain(audio).chain(files).collect()
    }

    fn keyless(&self) -> Vec<(Kind, Uuid)> {
        self.files.iter().filter(|(_, key)| key.is_none()).map(|(id, _)| (Kind::File, *id)).collect()
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(crate) struct Swept {
    pub(crate) pictures: u64,
    pub(crate) videos: u64,
    pub(crate) voice: u64,
    pub(crate) files: u64,
}

impl Swept {
    fn total(self) -> u64 {
        self.pictures + self.videos + self.voice + self.files
    }

    fn add(&mut self, more: Swept) {
        self.pictures += more.pictures;
        self.videos += more.videos;
        self.voice += more.voice;
        self.files += more.files;
    }
}

fn line(swept: Swept) -> String {
    format!("chat media sweep: {} pictures, {} videos, {} voice notes, {} files deleted", swept.pictures, swept.videos, swept.voice, swept.files)
}

fn full(claimed: &Claimed, posters: usize, batch: i64) -> bool {
    claimed.videos.len() as i64 >= batch || claimed.audio.len() as i64 >= batch || claimed.files.len() as i64 >= batch || claimed.images.len() as i64 >= batch + posters as i64
}

fn ticks() -> tokio::time::Interval {
    let start = tokio::time::Instant::now() + SWEEP_FIRST;
    let mut tick = tokio::time::interval_at(start, SWEEP_EVERY);
    tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
    tick
}

pub(crate) async fn sweep(s: AppState) {
    let mut tick = ticks();
    loop {
        tick.tick().await;
        crate::board_cards::sweep(&s).await;
        if !lease(&s).await {
            continue;
        }
        crate::news_pictures::sweep(&s).await;
        let store = &s.s3;
        match sweep_once(&s.db, UNPOSTED_SECS, |key: String| async move { s3::delete(store, &key).await }).await {
            Ok(swept) if swept.total() == 0 => {}
            Ok(swept) => log::info!("{}", line(swept)),
            Err(e) => log::warn!("chat media sweep: {e}"),
        }
        crate::let_go::sweep(&s).await;
    }
}

async fn lease(s: &AppState) -> bool {
    let got: Result<Option<String>, _> = redis::cmd("SET")
        .arg(SWEEP_LEASE)
        .arg(Uuid::from_u128(rand::random()).simple().to_string())
        .arg("NX")
        .arg("EX")
        .arg(SWEEP_LEASE_SECS)
        .query_async(&mut s.redis.clone())
        .await;
    match got {
        Ok(got) => got.is_some(),
        Err(e) => {
            log::warn!("chat media sweep: {e}");
            false
        }
    }
}

pub(crate) async fn sweep_once<D, F>(db: &PgPool, older_than_secs: i64, delete: D) -> Result<Swept, sqlx::Error>
where
    D: Fn(String) -> F,
    F: Future<Output = Result<(), String>>,
{
    let mut swept = Swept::default();
    for _ in 0..SWEEP_ROUNDS {
        let (more, done) = round(db, older_than_secs, SWEEP_BATCH, &delete).await?;
        swept.add(done);
        if !more || done.total() == 0 {
            break;
        }
    }
    Ok(swept)
}

async fn round<D, F>(db: &PgPool, older_than_secs: i64, batch: i64, delete: &D) -> Result<(bool, Swept), sqlx::Error>
where
    D: Fn(String) -> F,
    F: Future<Output = Result<(), String>>,
{
    let mut tx = db.begin().await?;
    let (claimed, more) = claim(&mut tx, older_than_secs, batch).await?;
    let mut done = delete_objects(claimed.objects(), delete).await;
    done.extend(claimed.keyless());
    let swept = drop_rows(&mut tx, &done).await?;
    tx.commit().await?;
    Ok((more, swept))
}

pub(crate) async fn claim(tx: &mut Transaction<'_, Postgres>, older_than_secs: i64, batch: i64) -> Result<(Claimed, bool), sqlx::Error> {
    let files: Vec<(Uuid, Option<String>, Option<Uuid>)> = sqlx::query_as(
        "SELECT id, s3_key, video_id FROM board_post_files
         WHERE posted_at IS NULL AND post_id IS NULL AND created_at < now() - interval '30 minutes'
           AND NOT EXISTS (SELECT 1 FROM media_removed r WHERE r.id = board_post_files.id)
         ORDER BY created_at LIMIT $1 FOR UPDATE SKIP LOCKED",
    )
    .bind(batch)
    .fetch_all(&mut **tx)
    .await?;
    let file_videos: Vec<Uuid> = files.iter().filter_map(|(_, _, video)| *video).collect();
    let videos: Vec<(Uuid, String, Option<Uuid>)> = sqlx::query_as(
        "SELECT id, mime, poster FROM chat_videos
         WHERE posted_at IS NULL
           AND (id = ANY($3)
             OR (((intended_kind = 'board' AND created_at < now() - interval '30 minutes')
                  OR (intended_kind IS DISTINCT FROM 'board' AND created_at < now() - make_interval(secs => $1)))
                 AND NOT EXISTS (SELECT 1 FROM board_post_files f WHERE f.video_id = chat_videos.id)))
           AND NOT EXISTS (SELECT 1 FROM media_removed r WHERE r.id = chat_videos.id AND chat_videos.intended_kind = 'board')
         ORDER BY id = ANY($3) DESC, created_at LIMIT $2 FOR UPDATE SKIP LOCKED",
    )
    .bind(older_than_secs as f64)
    .bind(batch + file_videos.len() as i64)
    .bind(&file_videos)
    .fetch_all(&mut **tx)
    .await?;
    let ids: Vec<Uuid> = videos.iter().map(|(id, _, _)| *id).collect();
    let posters: Vec<Uuid> = videos.iter().filter_map(|(_, _, poster)| *poster).collect();
    let images: Vec<(Uuid, String)> = sqlx::query_as(
        "SELECT i.id, i.mime FROM chat_images i
         WHERE i.posted_at IS NULL
           AND (i.id = ANY($1) OR (i.intended_kind = 'board' AND i.created_at < now() - interval '30 minutes') OR (i.intended_kind IS DISTINCT FROM 'board' AND i.created_at < now() - make_interval(secs => $3)))
           AND NOT EXISTS (SELECT 1 FROM chat_videos v WHERE v.poster = i.id AND v.id <> ALL($2))
           AND NOT EXISTS (SELECT 1 FROM media_removed r WHERE r.id = i.id AND i.intended_kind = 'board')
         ORDER BY i.id = ANY($1) DESC, i.created_at LIMIT $4 FOR UPDATE OF i SKIP LOCKED",
    )
    .bind(&posters)
    .bind(&ids)
    .bind(older_than_secs as f64)
    .bind(batch + posters.len() as i64)
    .fetch_all(&mut **tx)
    .await?;
    let audio: Vec<(Uuid, String)> = sqlx::query_as(
        "SELECT id, mime FROM chat_audio
         WHERE posted_at IS NULL
           AND ((intended_kind = 'board' AND created_at < now() - interval '30 minutes')
             OR (intended_kind IS DISTINCT FROM 'board' AND created_at < now() - make_interval(secs => $1)))
           AND NOT EXISTS (SELECT 1 FROM media_removed r WHERE r.id = chat_audio.id AND chat_audio.intended_kind = 'board')
         ORDER BY created_at LIMIT $2 FOR UPDATE SKIP LOCKED",
    )
    .bind(older_than_secs as f64)
    .bind(batch)
    .fetch_all(&mut **tx)
    .await?;
    let files = files.into_iter().filter(|(_, _, video)| video.is_none_or(|v| ids.contains(&v))).map(|(id, key, _)| (id, key)).collect();
    let claimed = Claimed { images, videos: videos.into_iter().map(|(id, mime, _)| (id, mime)).collect(), audio, files };
    let more = full(&claimed, posters.len(), batch);
    Ok((claimed, more))
}

async fn delete_object<D, F>(kind: Kind, id: Uuid, key: String, delete: &D) -> Result<(), String>
where
    D: Fn(String) -> F,
    F: Future<Output = Result<(), String>>,
{
    if kind == Kind::Image {
        for side in chat_images::THUMB_SIDES {
            delete(chat_images::thumb_key(id, side)).await?;
        }
    }
    delete(key).await
}

async fn delete_objects<D, F>(objects: Vec<(Kind, Uuid, String)>, delete: &D) -> Vec<(Kind, Uuid)>
where
    D: Fn(String) -> F,
    F: Future<Output = Result<(), String>>,
{
    use futures_util::StreamExt;
    futures_util::stream::iter(objects)
        .map(|(kind, id, key)| async move {
            match delete_object(kind, id, key, delete).await {
                Ok(()) => Some((kind, id)),
                Err(e) => {
                    log::warn!("chat media sweep {id}: {e}");
                    None
                }
            }
        })
        .buffer_unordered(S3_AT_ONCE)
        .filter_map(|done| async move { done })
        .collect()
        .await
}

pub(crate) async fn finish<D, F>(db: &PgPool, claimed: &Claimed, delete: &D) -> Result<Swept, sqlx::Error>
where
    D: Fn(String) -> F,
    F: Future<Output = Result<(), String>>,
{
    let done = delete_objects(claimed.objects(), delete).await;
    if done.is_empty() {
        return Ok(Swept::default());
    }
    let mut tx = db.begin().await?;
    let swept = drop_rows(&mut tx, &done).await?;
    tx.commit().await?;
    Ok(swept)
}

async fn drop_rows(tx: &mut Transaction<'_, Postgres>, done: &[(Kind, Uuid)]) -> Result<Swept, sqlx::Error> {
    let of = |want: Kind| -> Vec<Uuid> { done.iter().filter(|(kind, _)| *kind == want).map(|(_, id)| *id).collect() };
    let files = sqlx::query("DELETE FROM board_post_files WHERE id = ANY($1) AND posted_at IS NULL AND post_id IS NULL").bind(of(Kind::File)).execute(&mut **tx).await?.rows_affected();
    let videos = sqlx::query("DELETE FROM chat_videos WHERE id = ANY($1) AND posted_at IS NULL").bind(of(Kind::Video)).execute(&mut **tx).await?.rows_affected();
    let pictures = sqlx::query("DELETE FROM chat_images WHERE id = ANY($1) AND posted_at IS NULL").bind(of(Kind::Image)).execute(&mut **tx).await?.rows_affected();
    let voice = sqlx::query("DELETE FROM chat_audio WHERE id = ANY($1) AND posted_at IS NULL").bind(of(Kind::Audio)).execute(&mut **tx).await?.rows_affected();
    Ok(Swept { pictures, videos, voice, files })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Mutex;

    const OLD: i64 = 2 * 24 * 3600;
    const FRESH: i64 = 3600;
    const JUST_NOW: i64 = 60;
    const BIG: i64 = 100_000;

    static ONE_AT_A_TIME: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

    fn id(n: u128) -> Uuid {
        Uuid::from_u128(n)
    }

    #[tokio::test(start_paused = true)]
    async fn the_first_sweep_comes_within_two_minutes_of_a_start_but_not_at_once_and_the_next_ten_minutes_later() {
        let started = tokio::time::Instant::now();
        let mut tick = ticks();
        tick.tick().await;
        assert!((30..=120).contains(&started.elapsed().as_secs()), "the first came after {:?}", started.elapsed());
        for _ in 0..2 {
            let last = tokio::time::Instant::now();
            tick.tick().await;
            assert_eq!(last.elapsed(), Duration::from_secs(600));
        }
    }

    #[test]
    fn each_claimed_row_names_its_own_object() {
        let claimed = Claimed {
            images: vec![(id(1), "image/webp".into()), (id(2), "image/jpeg".into())],
            videos: vec![(id(3), "video/mp4".into())],
            audio: vec![(id(4), "audio/ogg".into())],
            files: vec![(id(5), Some(format!("board-files/{}.pdf", id(5)))), (id(6), None), (id(7), Some(format!("board-files/{}.txt", id(7))))],
        };
        let keys: Vec<(Kind, Uuid, String)> = claimed.objects();
        assert_eq!(
            keys,
            vec![
                (Kind::Video, id(3), format!("chat-videos/{}.mp4", id(3))),
                (Kind::Image, id(1), format!("chat/{}.webp", id(1))),
                (Kind::Image, id(2), format!("chat/{}.jpg", id(2))),
                (Kind::Audio, id(4), format!("chat-audio/{}.ogg", id(4))),
                (Kind::File, id(5), format!("board-files/{}.pdf", id(5))),
                (Kind::File, id(7), format!("board-files/{}.txt", id(7))),
            ]
        );
        assert_eq!(claimed.keyless(), vec![(Kind::File, id(6))]);
    }

    #[tokio::test]
    async fn a_picture_goes_with_every_small_copy() {
        let gone = Mutex::new(Vec::new());
        delete_object(Kind::Image, id(1), "chat/original".into(), &|key: String| {
            gone.lock().unwrap().push(key);
            async { Ok(()) }
        })
        .await
        .unwrap();
        let mut keys: Vec<String> = [160, 320, 816].map(|side| chat_images::thumb_key(id(1), side)).into();
        keys.push("chat/original".into());
        assert_eq!(gone.into_inner().unwrap(), keys);
    }

    #[test]
    fn the_log_line_counts_each_kind() {
        let mut swept = Swept::default();
        swept.add(Swept { pictures: 2, videos: 1, voice: 0, files: 1 });
        swept.add(Swept { pictures: 1, videos: 0, voice: 4, files: 2 });
        assert_eq!(swept.total(), 11);
        assert_eq!(line(swept), "chat media sweep: 3 pictures, 1 videos, 4 voice notes, 3 files deleted");
    }

    #[test]
    fn a_round_is_full_when_any_kind_hit_its_batch() {
        let rows = |n: u128| -> Vec<(Uuid, String)> { (0..n).map(|i| (id(i), String::new())).collect() };
        let files = |n: u128| -> Vec<(Uuid, Option<String>)> { (0..n).map(|i| (id(i), None)).collect() };
        assert!(!full(&Claimed { images: rows(2), videos: rows(1), audio: rows(1), files: files(1) }, 1, 2));
        assert!(full(&Claimed { images: rows(0), videos: rows(2), audio: rows(0), files: files(0) }, 2, 2));
        assert!(full(&Claimed { images: rows(0), videos: rows(0), audio: rows(2), files: files(0) }, 0, 2));
        assert!(full(&Claimed { images: rows(3), videos: rows(1), audio: rows(0), files: files(0) }, 1, 2));
        assert!(full(&Claimed { images: rows(0), videos: rows(0), audio: rows(0), files: files(2) }, 0, 2));
        assert!(!full(&Claimed { images: rows(2), videos: rows(1), audio: rows(0), files: files(1) }, 1, 2));
    }

    async fn image(pool: &PgPool, age: i64, posted: bool) -> Uuid {
        sqlx::query_scalar(
            "INSERT INTO chat_images (id, mime, created_at, posted_kind, posted_at)
             VALUES (gen_random_uuid(), 'image/webp', now() - make_interval(secs => $1), CASE WHEN $2 THEN 'public' END, CASE WHEN $2 THEN now() END)
             RETURNING id",
        )
        .bind(age as f64)
        .bind(posted)
        .fetch_one(pool)
        .await
        .expect("an image")
    }

    async fn video(pool: &PgPool, poster: Option<Uuid>, age: i64, posted: bool) -> Uuid {
        sqlx::query_scalar(
            "INSERT INTO chat_videos (id, mime, bytes, duration_ms, poster, created_at, posted_kind, posted_at)
             VALUES (gen_random_uuid(), 'video/mp4', 1, 1000, $1, now() - make_interval(secs => $2), CASE WHEN $3 THEN 'public' END, CASE WHEN $3 THEN now() END)
             RETURNING id",
        )
        .bind(poster)
        .bind(age as f64)
        .bind(posted)
        .fetch_one(pool)
        .await
        .expect("a video")
    }

    async fn audio(pool: &PgPool, age: i64, posted: bool) -> Uuid {
        sqlx::query_scalar(
            "INSERT INTO chat_audio (id, mime, bytes, duration_ms, created_at, posted_kind, posted_at)
             VALUES (gen_random_uuid(), 'audio/webm', 1, 1000, now() - make_interval(secs => $1), CASE WHEN $2 THEN 'public' END, CASE WHEN $2 THEN now() END)
             RETURNING id",
        )
        .bind(age as f64)
        .bind(posted)
        .fetch_one(pool)
        .await
        .expect("a voice note")
    }

    async fn there(pool: &PgPool, table: &str, id: Uuid) -> bool {
        sqlx::query_scalar(&format!("SELECT EXISTS (SELECT 1 FROM {table} WHERE id = $1)")).bind(id).fetch_one(pool).await.expect("exists")
    }

    async fn board_file(pool: &PgPool, kind: &str, video: Option<Uuid>, poster: Option<Uuid>, age: i64, posted: bool) -> Uuid {
        let id = Uuid::from_u128(rand::random());
        let key = video.is_none().then(|| crate::board_files::key_of(id, kind));
        sqlx::query(
            "INSERT INTO board_post_files (id, kind, mime, name, bytes, s3_key, video_id, poster, created_at, posted_at)
             VALUES ($1, $2, CASE $2 WHEN 'pdf' THEN 'application/pdf' WHEN 'text' THEN 'text/plain' ELSE 'video/mp4' END, 'f', 1, $3, $4, $5,
                     now() - make_interval(secs => $6), CASE WHEN $7 THEN now() END)",
        )
        .bind(id)
        .bind(kind)
        .bind(key)
        .bind(video)
        .bind(poster)
        .bind(age as f64)
        .bind(posted)
        .execute(pool)
        .await
        .expect("a board file");
        id
    }

    async fn clean(pool: &PgPool, files: &[Uuid], videos: &[Uuid], images: &[Uuid], voice: &[Uuid]) {
        sqlx::query("DELETE FROM board_post_files WHERE id = ANY($1)").bind(files).execute(pool).await.expect("clean files");
        sqlx::query("DELETE FROM chat_videos WHERE id = ANY($1)").bind(videos).execute(pool).await.expect("clean videos");
        sqlx::query("DELETE FROM chat_images WHERE id = ANY($1)").bind(images).execute(pool).await.expect("clean images");
        sqlx::query("DELETE FROM chat_audio WHERE id = ANY($1)").bind(voice).execute(pool).await.expect("clean audio");
    }

    struct FakeS3 {
        mine: Vec<Uuid>,
        failing: Mutex<Vec<Uuid>>,
        deleted: Mutex<Vec<String>>,
    }

    impl FakeS3 {
        fn new(mine: &[Uuid]) -> FakeS3 {
            FakeS3 { mine: mine.to_vec(), failing: Mutex::new(Vec::new()), deleted: Mutex::new(Vec::new()) }
        }

        fn delete(&self, key: String) -> std::future::Ready<Result<(), String>> {
            let named = |id: &Uuid| key.contains(&id.to_string());
            let out = if !self.mine.iter().any(named) {
                Err(format!("{key}: not this test's"))
            } else if self.failing.lock().unwrap().iter().any(named) {
                Err(format!("{key}: s3 down"))
            } else {
                self.deleted.lock().unwrap().push(key);
                Ok(())
            };
            std::future::ready(out)
        }

        fn deleted(&self, id: Uuid) -> bool {
            self.deleted.lock().unwrap().iter().any(|k| k.contains(&id.to_string()))
        }
    }

    #[tokio::test]
    #[ignore]
    async fn an_old_unposted_upload_is_swept_and_fresh_or_posted_ones_are_kept() {
        let _one = ONE_AT_A_TIME.lock().await;
        let pool = crate::auth::tests::test_db().await;
        let old_image = image(&pool, OLD, false).await;
        let fresh_image = image(&pool, FRESH, false).await;
        let posted_image = image(&pool, OLD, true).await;
        let old_voice = audio(&pool, OLD, false).await;
        let fresh_voice = audio(&pool, FRESH, false).await;
        let posted_voice = audio(&pool, OLD, true).await;
        let posted_poster = image(&pool, OLD, true).await;
        let posted_video = video(&pool, Some(posted_poster), OLD, true).await;
        let fresh_poster = image(&pool, FRESH, false).await;
        let fresh_video = video(&pool, Some(fresh_poster), FRESH, false).await;
        let images = [old_image, fresh_image, posted_image, posted_poster, fresh_poster];
        let voice = [old_voice, fresh_voice, posted_voice];
        let videos = [posted_video, fresh_video];
        let all: Vec<Uuid> = images.iter().chain(&voice).chain(&videos).copied().collect();
        let s3 = FakeS3::new(&all);
        let swept = sweep_once(&pool, UNPOSTED_SECS, |key| s3.delete(key)).await.expect("a sweep");
        assert!(swept.pictures >= 1 && swept.voice >= 1);
        assert!(!there(&pool, "chat_images", old_image).await);
        assert!(!there(&pool, "chat_audio", old_voice).await);
        assert!(s3.deleted(old_image) && s3.deleted(old_voice));
        for kept in [fresh_image, posted_image, posted_poster, fresh_poster] {
            assert!(there(&pool, "chat_images", kept).await, "{kept}");
            assert!(!s3.deleted(kept), "{kept}");
        }
        for kept in [fresh_voice, posted_voice] {
            assert!(there(&pool, "chat_audio", kept).await, "{kept}");
            assert!(!s3.deleted(kept), "{kept}");
        }
        for kept in videos {
            assert!(there(&pool, "chat_videos", kept).await, "{kept}");
            assert!(!s3.deleted(kept), "{kept}");
        }
        clean(&pool, &[], &videos, &images, &voice).await;
    }

    #[tokio::test]
    #[ignore]
    async fn a_board_upload_taken_down_is_never_swept() {
        let _one = ONE_AT_A_TIME.lock().await;
        let pool = crate::auth::tests::test_db().await;
        let removed_image = image(&pool, OLD, false).await;
        let removed_voice = audio(&pool, OLD, false).await;
        for (table, id, kind) in [("chat_images", removed_image, "image"), ("chat_audio", removed_voice, "audio")] {
            sqlx::query(&format!("UPDATE {table} SET intended_kind = 'board' WHERE id = $1")).bind(id).execute(&pool).await.unwrap();
            sqlx::query("INSERT INTO media_removed (id, kind) VALUES ($1, $2)").bind(id).bind(kind).execute(&pool).await.unwrap();
        }
        let s3 = FakeS3::new(&[removed_image, removed_voice]);
        sweep_once(&pool, UNPOSTED_SECS, |key| s3.delete(key)).await.expect("a sweep");
        assert!(there(&pool, "chat_images", removed_image).await && there(&pool, "chat_audio", removed_voice).await);
        assert!(!s3.deleted(removed_image) && !s3.deleted(removed_voice));
        sqlx::query("DELETE FROM media_removed WHERE id = ANY($1)").bind(vec![removed_image, removed_voice]).execute(&pool).await.unwrap();
        clean(&pool, &[], &[], &[removed_image], &[removed_voice]).await;
    }

    #[tokio::test]
    #[ignore]
    async fn two_claimers_never_claim_the_same_row() {
        let _one = ONE_AT_A_TIME.lock().await;
        let pool = crate::auth::tests::test_db().await;
        let mut images = Vec::new();
        for _ in 0..4 {
            images.push(image(&pool, OLD, false).await);
        }
        let poster = image(&pool, OLD, false).await;
        let clip = video(&pool, Some(poster), OLD, false).await;
        let voice = audio(&pool, OLD, false).await;
        images.push(poster);
        let mut first = pool.begin().await.expect("first");
        let (a, _) = claim(&mut first, UNPOSTED_SECS, BIG).await.expect("first claim");
        let mut second = pool.begin().await.expect("second");
        let (b, _) = claim(&mut second, UNPOSTED_SECS, BIG).await.expect("second claim");
        let ids = |c: &Claimed| -> Vec<Uuid> { c.images.iter().chain(&c.videos).chain(&c.audio).map(|(id, _)| *id).collect() };
        let (a, b) = (ids(&a), ids(&b));
        for mine in images.iter().chain([&clip, &voice]) {
            assert!(a.contains(mine), "{mine} claimed by the first");
            assert!(!b.contains(mine), "{mine} claimed twice");
        }
        assert!(a.iter().all(|id| !b.contains(id)));
        second.rollback().await.expect("rollback");
        first.rollback().await.expect("rollback");
        clean(&pool, &[], &[clip], &images, &[voice]).await;
    }

    #[tokio::test]
    #[ignore]
    async fn an_s3_failure_keeps_the_row_and_a_later_sweep_deletes_it() {
        let _one = ONE_AT_A_TIME.lock().await;
        let pool = crate::auth::tests::test_db().await;
        let stuck = image(&pool, OLD, false).await;
        let voice = audio(&pool, OLD, false).await;
        let s3 = FakeS3::new(&[stuck, voice]);
        s3.failing.lock().unwrap().extend([stuck, voice]);
        sweep_once(&pool, UNPOSTED_SECS, |key| s3.delete(key)).await.expect("a sweep");
        assert!(there(&pool, "chat_images", stuck).await);
        assert!(there(&pool, "chat_audio", voice).await);
        s3.failing.lock().unwrap().retain(|id| *id != stuck);
        sweep_once(&pool, UNPOSTED_SECS, |key| s3.delete(key)).await.expect("a second sweep");
        assert!(!there(&pool, "chat_images", stuck).await);
        assert!(there(&pool, "chat_audio", voice).await);
        s3.failing.lock().unwrap().clear();
        let swept = sweep_once(&pool, UNPOSTED_SECS, |key| s3.delete(key)).await.expect("a third sweep");
        assert!(swept.voice >= 1);
        assert!(!there(&pool, "chat_audio", voice).await);
        clean(&pool, &[], &[], &[stuck], &[voice]).await;
    }

    #[tokio::test]
    #[ignore]
    async fn a_poster_a_posted_or_fresh_video_uses_is_kept() {
        let _one = ONE_AT_A_TIME.lock().await;
        let pool = crate::auth::tests::test_db().await;
        let unmarked = image(&pool, OLD, false).await;
        let posted_video = video(&pool, Some(unmarked), OLD, true).await;
        let shared = image(&pool, OLD, false).await;
        let stale_video = video(&pool, Some(shared), OLD, false).await;
        let fresh_video = video(&pool, Some(shared), FRESH, false).await;
        let posted_poster = image(&pool, OLD, true).await;
        let leaves = video(&pool, Some(posted_poster), OLD, false).await;
        let images = [unmarked, shared, posted_poster];
        let videos = [posted_video, stale_video, fresh_video, leaves];
        let all: Vec<Uuid> = images.iter().chain(&videos).copied().collect();
        let s3 = FakeS3::new(&all);
        sweep_once(&pool, UNPOSTED_SECS, |key| s3.delete(key)).await.expect("a sweep");
        for kept in images {
            assert!(there(&pool, "chat_images", kept).await, "{kept}");
            assert!(!s3.deleted(kept), "{kept}");
        }
        assert!(there(&pool, "chat_videos", posted_video).await);
        assert!(there(&pool, "chat_videos", fresh_video).await);
        assert!(!there(&pool, "chat_videos", stale_video).await);
        assert!(!there(&pool, "chat_videos", leaves).await);
        assert!(s3.deleted(stale_video) && s3.deleted(leaves));
        clean(&pool, &[], &videos, &images, &[]).await;
    }

    #[tokio::test]
    #[ignore]
    async fn an_unposted_video_takes_its_poster() {
        let _one = ONE_AT_A_TIME.lock().await;
        let pool = crate::auth::tests::test_db().await;
        let poster = image(&pool, OLD, false).await;
        let clip = video(&pool, Some(poster), OLD, false).await;
        let young_poster = image(&pool, FRESH, false).await;
        let old_clip = video(&pool, Some(young_poster), OLD, false).await;
        let s3 = FakeS3::new(&[poster, clip, young_poster, old_clip]);
        let swept = sweep_once(&pool, UNPOSTED_SECS, |key| s3.delete(key)).await.expect("a sweep");
        assert!(swept.videos >= 2 && swept.pictures >= 2);
        for gone in [poster, young_poster] {
            assert!(!there(&pool, "chat_images", gone).await, "{gone}");
            assert!(s3.deleted(gone), "{gone}");
        }
        for gone in [clip, old_clip] {
            assert!(!there(&pool, "chat_videos", gone).await, "{gone}");
            assert!(s3.deleted(gone), "{gone}");
        }
    }

    #[tokio::test]
    #[ignore]
    async fn an_old_unposted_board_file_is_swept_with_its_video_and_poster() {
        let _one = ONE_AT_A_TIME.lock().await;
        let pool = crate::auth::tests::test_db().await;
        let old_poster = image(&pool, OLD, false).await;
        let old_video = video(&pool, Some(old_poster), OLD, false).await;
        let fresh_poster = image(&pool, JUST_NOW, false).await;
        let fresh_video = video(&pool, Some(fresh_poster), JUST_NOW, false).await;
        let posted_poster = image(&pool, OLD, true).await;
        let posted_video = video(&pool, Some(posted_poster), OLD, true).await;
        let old_pdf = board_file(&pool, "pdf", None, None, OLD, false).await;
        let old_text = board_file(&pool, "text", None, None, OLD, false).await;
        let old_clip = board_file(&pool, "video", Some(old_video), Some(old_poster), OLD, false).await;
        let fresh_pdf = board_file(&pool, "pdf", None, None, JUST_NOW, false).await;
        let fresh_clip = board_file(&pool, "video", Some(fresh_video), Some(fresh_poster), JUST_NOW, false).await;
        let posted_text = board_file(&pool, "text", None, None, OLD, true).await;
        let posted_clip = board_file(&pool, "video", Some(posted_video), Some(posted_poster), OLD, true).await;
        let files = [old_pdf, old_text, old_clip, fresh_pdf, fresh_clip, posted_text, posted_clip];
        let videos = [old_video, fresh_video, posted_video];
        let images = [old_poster, fresh_poster, posted_poster];
        let all: Vec<Uuid> = files.iter().chain(&videos).chain(&images).copied().collect();
        let s3 = FakeS3::new(&all);
        let swept = sweep_once(&pool, UNPOSTED_SECS, |key| s3.delete(key)).await.expect("a sweep");
        assert!(swept.files >= 3 && swept.videos >= 1 && swept.pictures >= 1);
        for gone in [old_pdf, old_text, old_clip] {
            assert!(!there(&pool, "board_post_files", gone).await, "{gone}");
        }
        assert!(s3.deleted(old_pdf) && s3.deleted(old_text));
        assert!(!there(&pool, "chat_videos", old_video).await && s3.deleted(old_video));
        assert!(!there(&pool, "chat_images", old_poster).await && s3.deleted(old_poster));
        for kept in [fresh_pdf, fresh_clip, posted_text, posted_clip] {
            assert!(there(&pool, "board_post_files", kept).await, "{kept}");
            assert!(!s3.deleted(kept), "{kept}");
        }
        for kept in [fresh_video, posted_video] {
            assert!(there(&pool, "chat_videos", kept).await, "{kept}");
            assert!(!s3.deleted(kept), "{kept}");
        }
        for kept in [fresh_poster, posted_poster] {
            assert!(there(&pool, "chat_images", kept).await, "{kept}");
            assert!(!s3.deleted(kept), "{kept}");
        }
        clean(&pool, &files, &videos, &images, &[]).await;
    }
}
