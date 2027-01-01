use std::collections::HashSet;
use std::future::Future;

use chrono::{DateTime, Utc};
use redis::streams::StreamRangeReply;
use redis::AsyncCommands;
use sqlx::{PgConnection, PgPool};
use uuid::Uuid;

use crate::chat::{lines_from, media_on, room_key, Audio, Video, ROOM_TTL_SECS};
use crate::chat_media_sweep::{finish, Claimed, UNPOSTED_SECS};
use crate::media::{self, Kind};
use crate::saved_lines::Fail;
use crate::timings::Redis;
use crate::{s3, slots, AppState};

const AT_ONCE: usize = 50;
const ASKED_AGAIN_AFTER_SECS: f64 = 60.0;
const DELETES_A_SWEEP: usize = 25;
const LIMITS: &str = "SELECT set_config('lock_timeout', '2s', true), set_config('statement_timeout', '5s', true)";
const LOCK_ORDER: [Kind; 3] = [Kind::Audio, Kind::Image, Kind::Video];

const NAMED: &str = "WITH asked AS (SELECT id, id::text AS dashed, replace(id::text, '-', '') AS plain FROM unnest($1::uuid[]) AS id),
     words AS MATERIALIZED (
        SELECT concat_ws(' ', image, video, audio, text, reply::text) AS w FROM chat_lines
         WHERE concat_ws(' ', image, video, audio, reply::text) ~* $2 OR (octet_length(text) >= 32 AND text ~* $2)
        UNION ALL SELECT concat_ws(' ', image, video, audio, text, embed::text, call::text) FROM dms
         WHERE concat_ws(' ', image, video, audio, embed::text, call::text) ~* $2 OR (octet_length(text) >= 32 AND text ~* $2)
        UNION ALL SELECT embed::text FROM chat_embeds WHERE embed::text ~* $2
        UNION ALL SELECT line::text FROM channel_pins WHERE line::text ~* $2
        UNION ALL SELECT body FROM board_posts WHERE octet_length(body) >= 32 AND body ~* $2
        UNION ALL SELECT op_excerpt FROM board_threads WHERE concat_ws(' ', subject, op_excerpt) ~* $2
        UNION ALL SELECT body FROM board_anon_messages WHERE body ~* $2
        UNION ALL SELECT concat_ws(' ', description, belong, dont, note) FROM boards WHERE concat_ws(' ', description, belong, dont, note) ~* $2
        UNION ALL SELECT concat_ws(' ', bio, about_draft::text, about_published::text, about_presets::text, socials::text) FROM users
         WHERE concat_ws(' ', bio, about_draft::text, about_published::text, about_presets::text, socials::text) ~* $2
        UNION ALL SELECT about FROM groups WHERE about ~* $2
        UNION ALL SELECT about FROM channels WHERE about ~* $2
        UNION ALL SELECT concat_ws(' ', body, href) FROM site_news WHERE concat_ws(' ', body, href) ~* $2
        UNION ALL SELECT body FROM diary_entries WHERE body ~* $2
        UNION ALL SELECT note FROM group_join_requests WHERE note ~* $2
     )
     SELECT a.id FROM asked a WHERE EXISTS (SELECT 1 FROM words WHERE strpos(lower(w), a.dashed) > 0 OR strpos(lower(w), a.plain) > 0)
     UNION SELECT image_id FROM board_posts WHERE image_id = ANY($1)
     UNION SELECT audio_id FROM board_posts WHERE audio_id = ANY($1)
     UNION SELECT image_id FROM board_post_images WHERE image_id = ANY($1)
     UNION SELECT image_id FROM board_post_cards WHERE image_id = ANY($1)
     UNION SELECT image_id FROM site_news_images WHERE image_id = ANY($1)
     UNION SELECT poster FROM board_post_files WHERE poster = ANY($1)
     UNION SELECT video_id FROM board_post_files WHERE video_id = ANY($1)
     UNION SELECT thumb_image_id FROM board_threads WHERE thumb_image_id = ANY($1)";

pub(crate) fn files_of(images: &[String], video: Option<&Video>, audio: Option<&Audio>) -> Vec<(Kind, Uuid)> {
    let pictures = images.iter().map(String::as_str).chain(video.map(|v| v.poster.as_str())).map(|id| (Kind::Image, id));
    let rest = video.map(|v| (Kind::Video, v.id.as_str())).into_iter().chain(audio.map(|a| (Kind::Audio, a.id.as_str())));
    parsed(pictures.chain(rest))
}

pub(crate) fn parsed<'a>(files: impl Iterator<Item = (Kind, &'a str)>) -> Vec<(Kind, Uuid)> {
    files.filter_map(|(kind, id)| Some((kind, Uuid::parse_str(id.trim()).ok()?))).collect()
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct Noted {
    row: i64,
    file: (Kind, Uuid),
}

type NotedRow = (i64, String, Uuid);

fn noted((row, kind, id): NotedRow) -> Option<Noted> {
    Some(Noted { row, file: (Kind::of_word(&kind)?, id) })
}

async fn note(tx: &mut PgConnection, files: &[(Kind, Uuid)], recorded_by: Option<Uuid>) -> Result<Vec<Noted>, sqlx::Error> {
    if files.is_empty() {
        return Ok(Vec::new());
    }
    let (kinds, ids): (Vec<&str>, Vec<Uuid>) = files.iter().map(|(kind, id)| (kind.word(), *id)).unzip();
    let rows: Vec<NotedRow> = sqlx::query_as("INSERT INTO files_to_let_go (kind, file, removed_by) SELECT DISTINCT kind, file, $3::uuid FROM unnest($1::text[], $2::uuid[]) AS f (kind, file) RETURNING id, kind, file")
        .bind(kinds)
        .bind(ids)
        .bind(recorded_by)
        .fetch_all(tx)
        .await?;
    Ok(rows.into_iter().filter_map(noted).collect())
}

pub(crate) async fn note_a_group_lines(tx: &mut PgConnection, files: &[(Kind, Uuid)]) -> Result<Vec<Noted>, sqlx::Error> {
    if slots::is_preview() {
        return Ok(Vec::new());
    }
    note(tx, files, None).await
}

pub(crate) async fn note_a_dms(tx: &mut PgConnection, files: &[(Kind, Uuid)], by: Uuid) -> Result<Vec<Noted>, sqlx::Error> {
    note(tx, files, Some(by)).await
}

async fn forget(tx: &mut PgConnection, rows: &[i64]) -> Result<(), sqlx::Error> {
    sqlx::query("DELETE FROM files_to_let_go WHERE id = ANY($1)").bind(rows).execute(tx).await.map(|_| ())
}

fn of(files: &[(Kind, Uuid)], want: Kind) -> Vec<Uuid> {
    let mut ids: Vec<Uuid> = files.iter().filter(|(kind, _)| *kind == want).map(|(_, id)| *id).collect();
    ids.sort_unstable();
    ids.dedup();
    ids
}

pub(crate) async fn hold_for_a_post(tx: &mut PgConnection, files: &[(Kind, Uuid)]) -> Result<Option<Kind>, sqlx::Error> {
    for kind in LOCK_ORDER {
        let ids = of(files, kind);
        if ids.is_empty() {
            continue;
        }
        let there: Vec<Uuid> = sqlx::query_scalar(&format!("SELECT id FROM {} WHERE id = ANY($1) AND posted_at IS NOT NULL ORDER BY id FOR KEY SHARE", kind.table())).bind(&ids).fetch_all(&mut *tx).await?;
        if there.len() != ids.len() {
            return Ok(Some(kind));
        }
    }
    Ok(None)
}

pub(crate) async fn card_picture_gone(tx: &mut PgConnection, picture: Option<Uuid>) -> Result<bool, sqlx::Error> {
    let Some(id) = picture else { return Ok(false) };
    if hold_for_a_post(tx, &[(Kind::Image, id)]).await?.is_none() {
        return Ok(false);
    }
    sqlx::query_scalar("SELECT NOT EXISTS (SELECT 1 FROM media_removed WHERE id = $1)").bind(id).fetch_one(tx).await
}

fn rooms_key(file: Uuid) -> String {
    format!("media:rooms:{file}")
}

pub(crate) fn note_room(pipe: &mut redis::Pipeline, files: &[(Kind, Uuid)], channel: Uuid) {
    for (_, id) in files {
        pipe.sadd(rooms_key(*id), channel.to_string()).ignore().expire(rooms_key(*id), ROOM_TTL_SECS).ignore();
    }
}

async fn in_rooms(tx: &mut PgConnection, redis: &Redis, ids: &[Uuid]) -> Result<HashSet<Uuid>, Fail> {
    let mut r = redis.clone();
    let mut used = in_previews(&mut r, ids).await?;
    let mut pipe = redis::pipe();
    for id in ids {
        pipe.smembers(rooms_key(*id));
    }
    let said: Vec<Vec<String>> = pipe.query_async(&mut r).await?;
    let rooms: Vec<Uuid> = said.iter().flatten().filter_map(|uid| Uuid::parse_str(uid).ok()).collect();
    if rooms.is_empty() {
        return Ok(used);
    }
    let names: Vec<String> = sqlx::query_scalar("SELECT server || '/' || name FROM channels WHERE uid = ANY($1) ORDER BY uid FOR KEY SHARE").bind(&rooms).fetch_all(tx).await?;
    for room in names {
        let kept: StreamRangeReply = r.xrange_all(room_key(&room)).await?;
        for line in lines_from(&mut r, &room, kept.ids).await? {
            used.extend(parsed(media_on(&line).into_iter()).into_iter().map(|(_, id)| id).filter(|id| ids.contains(id)));
        }
    }
    Ok(used)
}

async fn in_previews(r: &mut Redis, ids: &[Uuid]) -> Result<HashSet<Uuid>, Fail> {
    if slots::is_preview() {
        return Ok(HashSet::new());
    }
    let asked: Vec<(Uuid, String)> = ids.iter().flat_map(|id| slots::PREVIEW.map(|slot| (*id, format!("{}{}", slots::redis_prefix_for(slot), rooms_key(*id))))).collect();
    let mut pipe = redis::pipe();
    for (_, key) in &asked {
        pipe.exists(key);
    }
    let there: Vec<bool> = pipe.query_async(r).await?;
    Ok(asked.into_iter().zip(there).filter(|(_, there)| *there).map(|((id, _), _)| id).collect())
}

async fn named(tx: &mut PgConnection, ids: &[Uuid]) -> Result<Vec<Uuid>, sqlx::Error> {
    let words: Vec<String> = ids.iter().flat_map(|id| [id.hyphenated().to_string(), id.simple().to_string()]).collect();
    sqlx::query_scalar(NAMED).bind(ids).bind(words.join("|")).fetch_all(tx).await
}

#[derive(Default)]
struct Taken {
    files: Claimed,
    public: Vec<(Kind, Uuid)>,
}

type FileRow = (Uuid, String, bool);

async fn lock(tx: &mut PgConnection, kind: Kind, ids: &[Uuid]) -> Result<Vec<FileRow>, sqlx::Error> {
    if ids.is_empty() {
        return Ok(Vec::new());
    }
    let sql = format!(
        "SELECT x.id, x.mime, x.posted_kind = 'public' FROM {} x
         WHERE x.id = ANY($1) AND x.posted_at IS NOT NULL AND x.posted_kind IS NOT NULL AND NOT EXISTS (SELECT 1 FROM media_removed r WHERE r.id = x.id)
         ORDER BY x.id FOR UPDATE OF x",
        kind.table()
    );
    sqlx::query_as(&sql).bind(ids).fetch_all(tx).await
}

async fn take(db: &PgPool, redis: &Redis, files: &[(Kind, Uuid)], rows_noted: &[i64], recorded_by: Option<Uuid>) -> Result<Taken, Fail> {
    let mut tx = db.begin().await?;
    sqlx::query(LIMITS).execute(&mut *tx).await?;
    let mut rows: Vec<(Kind, FileRow)> = Vec::new();
    for kind in LOCK_ORDER {
        rows.extend(lock(&mut tx, kind, &of(files, kind)).await?.into_iter().map(|row| (kind, row)));
    }
    let ids: Vec<Uuid> = rows.iter().map(|(_, row)| row.0).collect();
    if ids.is_empty() {
        forget(&mut tx, rows_noted).await?;
        tx.commit().await?;
        return Ok(Taken::default());
    }
    let mut used = in_rooms(&mut tx, redis, &ids).await?;
    used.extend(named(&mut tx, &ids).await?);
    let videos: Vec<Uuid> = rows.iter().filter(|(kind, row)| *kind == Kind::Video && !used.contains(&row.0)).map(|(_, row)| row.0).collect();
    let posters: Vec<Uuid> = sqlx::query_scalar("SELECT poster FROM chat_videos WHERE poster = ANY($1) AND id <> ALL($2) AND (posted_at IS NOT NULL OR posted_kind IS NULL)").bind(&ids).bind(&videos).fetch_all(&mut *tx).await?;
    used.extend(posters);
    rows.retain(|(_, row)| !used.contains(&row.0));
    let mut taken = Taken::default();
    for (kind, (id, mime, public)) in rows {
        if public {
            taken.public.push((kind, id));
        }
        match kind {
            Kind::Image => taken.files.images.push((id, mime)),
            Kind::Video => taken.files.videos.push((id, mime)),
            Kind::Audio => taken.files.audio.push((id, mime)),
            Kind::File => continue,
        }
        sqlx::query(&format!(
            "UPDATE {} SET posted_at = NULL, intended_kind = NULLIF(intended_kind, 'board'), created_at = LEAST(created_at, now() - make_interval(secs => $2)) WHERE id = $1",
            kind.table()
        ))
        .bind(id)
        .bind(UNPOSTED_SECS as f64)
        .execute(&mut *tx)
        .await?;
        if let Some(by) = recorded_by {
            media::remember_removed(&mut *tx, kind, id, Some(by)).await?;
        }
    }
    forget(&mut tx, rows_noted).await?;
    tx.commit().await?;
    Ok(taken)
}

async fn with_posters(db: &PgPool, mut files: Vec<(Kind, Uuid)>) -> Result<Vec<(Kind, Uuid)>, sqlx::Error> {
    let videos = of(&files, Kind::Video);
    if !videos.is_empty() {
        let posters: Vec<Uuid> = sqlx::query_scalar("SELECT poster FROM chat_videos WHERE id = ANY($1) AND poster IS NOT NULL").bind(&videos).fetch_all(db).await?;
        files.extend(posters.into_iter().map(|id| (Kind::Image, id)));
    }
    Ok([Kind::Video, Kind::Audio, Kind::Image].into_iter().flat_map(|kind| of(&files, kind).into_iter().map(move |id| (kind, id))).collect())
}

async fn settle<D, F>(db: &PgPool, redis: &Redis, noted: &[Noted], recorded_by: Option<Uuid>, delete: &D) -> Result<(), Fail>
where
    D: Fn(String) -> F,
    F: Future<Output = Result<(), String>>,
{
    let files = with_posters(db, noted.iter().map(|n| n.file).collect()).await?;
    let rows: Vec<i64> = noted.iter().map(|n| n.row).collect();
    let taken = take(db, redis, &files, &rows, recorded_by).await?;
    if let Err(e) = finish(db, &taken.files, delete).await {
        log::warn!("files of a deleted line wait for the sweep: {e}");
    }
    for (kind, id) in taken.public {
        media::purge(kind, id);
    }
    Ok(())
}

async fn let_go<D, F>(db: &PgPool, redis: &Redis, noted: Vec<Noted>, recorded_by: Option<Uuid>, delete: D)
where
    D: Fn(String) -> F,
    F: Future<Output = Result<(), String>>,
{
    for some in noted.chunks(AT_ONCE) {
        if let Err(e) = settle(db, redis, some, recorded_by, &delete).await {
            log::warn!("{} files of a deleted line are kept until the sweep asks again: {}", some.len(), e.why());
        }
    }
}

pub(crate) async fn of_a_group_line(s: &AppState, noted: Vec<Noted>) {
    let store = &s.s3;
    let_go(&s.db, &s.redis, noted, None, |key: String| async move { s3::delete(store, &key).await }).await;
}

pub(crate) async fn of_a_dm(s: &AppState, by: Uuid, noted: Vec<Noted>) {
    let store = &s.s3;
    let_go(&s.db, &s.redis, noted, Some(by), |key: String| async move { s3::delete(store, &key).await }).await;
}

const LONGEST_WAITING: &str = "WITH first AS (SELECT noted_at, removed_by FROM files_to_let_go WHERE asked_at < $1 ORDER BY asked_at, id LIMIT 1)
     SELECT f.id, f.kind, f.file, u.id FROM files_to_let_go f
       JOIN first ON f.noted_at = first.noted_at AND f.removed_by IS NOT DISTINCT FROM first.removed_by
       LEFT JOIN users u ON u.id = f.removed_by
      WHERE f.asked_at < $1 ORDER BY f.id LIMIT $2";

pub(crate) async fn ask_again<D, F>(db: &PgPool, redis: &Redis, delete: D) -> Result<(), Fail>
where
    D: Fn(String) -> F,
    F: Future<Output = Result<(), String>>,
{
    let before: DateTime<Utc> = sqlx::query_scalar("SELECT now() - make_interval(secs => $1)").bind(ASKED_AGAIN_AFTER_SECS).fetch_one(db).await?;
    for _ in 0..DELETES_A_SWEEP {
        let waiting: Vec<(i64, String, Uuid, Option<Uuid>)> = sqlx::query_as(LONGEST_WAITING).bind(before).bind(AT_ONCE as i64).fetch_all(db).await?;
        let Some(recorded_by) = waiting.first().map(|(_, _, _, by)| *by) else { break };
        let some: Vec<Noted> = waiting.into_iter().filter_map(|(row, kind, id, _)| noted((row, kind, id))).collect();
        if let Err(e) = settle(db, redis, &some, recorded_by, &delete).await {
            let rows: Vec<i64> = some.iter().map(|n| n.row).collect();
            sqlx::query("UPDATE files_to_let_go SET asked_at = now() WHERE id = ANY($1)").bind(rows).execute(db).await?;
            return Err(e);
        }
    }
    Ok(())
}

pub(crate) async fn sweep(s: &AppState) {
    if slots::is_preview() {
        return;
    }
    let store = &s.s3;
    if let Err(e) = ask_again(&s.db, &s.redis, |key: String| async move { s3::delete(store, &key).await }).await {
        log::warn!("files of a deleted line are kept until the next sweep: {}", e.why());
    }
}

#[cfg(test)]
pub(crate) async fn files_now(s: &AppState, files: &[(Kind, Uuid)]) {
    let noted = note_a_group_lines(&mut s.db.acquire().await.unwrap(), files).await.unwrap();
    of_a_group_line(s, noted).await;
}
