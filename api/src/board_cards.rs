use std::collections::HashMap;
use std::sync::OnceLock;
use std::time::Duration;

use redis::AsyncCommands;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::PgPool;
use tokio::time::{timeout_at, Instant};
use url::Url;
use uuid::Uuid;

use crate::media::{self, Kind};
use crate::moderate::{self, UploadKind};
use crate::og::{self, Poster};
use crate::timings::Redis;
use crate::unfurl::{self, Embed, EmbedImage, Shrunk};
use crate::{chat_images, post_links, ratelimit, s3, ssrf, ApiError, AppState};

pub(crate) const QUEUE: &str = "unfurl:post-jobs";
pub(crate) const AT_ONCE: usize = 2;
const QUEUE_KEEP: i64 = 300;
const QUEUE_TTL_SECS: i64 = 3600;
const TRIED_SECS: i64 = 24 * 3600;
const ASKED_SECS: i64 = 300;
const LOST_AT_MOST: i64 = 3;
const READ_WITHIN: Duration = Duration::from_secs(25);
const AGAIN_SECS: i64 = 60;
const WINDOW_SECS: i64 = 60;
const PER_POSTER: i64 = 20;
const ALL_BOARDS: i64 = 60;
const OLD_PER_READ: usize = 3;
const OLD_LOOKED_AT: i64 = 500;
const READ_AGAIN_SECS: i64 = 10;
const SWEEP_BATCH: i64 = 500;

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub(crate) struct Job {
    post: i64,
    at: i64,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub(crate) enum Part {
    Card,
    Still,
}

impl Part {
    pub(crate) fn name(self) -> &'static str {
        match self {
            Part::Card => "card",
            Part::Still => "still",
        }
    }
}

#[derive(Debug, PartialEq)]
enum Tried {
    Kept,
    NoCard,
    Later,
}

struct Waiting {
    id: Uuid,
    public_id: i64,
    board: String,
    thread: String,
}

struct Picture {
    id: Uuid,
    sha: String,
    shrunk: Shrunk,
    checked: moderate::Passed,
}

fn site() -> Option<&'static str> {
    static SITE: OnceLock<Option<String>> = OnceLock::new();
    SITE.get_or_init(|| Url::parse(crate::profile::public_url()?).ok()?.host_str().map(str::to_owned)).as_deref()
}

fn wanted(text: &str) -> Vec<(Part, Url)> {
    if !unfurl::enabled() {
        return Vec::new();
    }
    let links = post_links::of(text, site());
    let card = post_links::card_link(&links).map(|url| (Part::Card, url));
    let still = links.iter().find(|url| og::poster(url).is_some()).map(|url| (Part::Still, url));
    [card, still].into_iter().flatten().filter_map(|(part, url)| Some((part, ssrf::check_url(url.as_str()).ok()?))).collect()
}

fn missing(text: &str, have: &[String]) -> Vec<(Part, Url)> {
    wanted(text).into_iter().filter(|(part, _)| !have.iter().any(|had| had == part.name())).collect()
}

fn tried_key(post: i64) -> String {
    format!("unfurl:post:{post}")
}

fn asked_key(post: i64) -> String {
    format!("unfurl:post-asked:{post}")
}

async fn over(s: &AppState, key: &str, most: i64) -> bool {
    match ratelimit::hit(&s.redis, key, WINDOW_SECS).await {
        Ok((n, _)) => n > most,
        Err(e) => {
            log::warn!("board cards: rate: {e}");
            true
        }
    }
}

async fn queue(r: &mut Redis, post: i64) -> redis::RedisResult<bool> {
    let waiting: i64 = r.llen(QUEUE).await?;
    if waiting >= QUEUE_KEEP {
        return Ok(false);
    }
    let first: Option<String> = redis::cmd("SET").arg(tried_key(post)).arg(1).arg("NX").arg("EX").arg(ASKED_SECS).query_async(r).await?;
    if first.is_none() {
        return Ok(false);
    }
    let (asked,): (i64,) = redis::pipe().incr(asked_key(post), 1).expire(asked_key(post), TRIED_SECS).ignore().query_async(r).await?;
    if asked > LOST_AT_MOST {
        r.expire::<_, ()>(tried_key(post), TRIED_SECS).await?;
    }
    let raw = json!(Job { post, at: unfurl::now_ms() }).to_string();
    redis::pipe().lpush(QUEUE, raw).ignore().expire(QUEUE, QUEUE_TTL_SECS).ignore().query_async::<()>(r).await?;
    Ok(true)
}

pub(crate) async fn of_a_new_post(s: &AppState, post: i64, text: &str, ip: &str) {
    if wanted(text).is_empty() || over(s, &format!("rl:unfurl:board:ip:{}", ratelimit::counted_as(ip)), PER_POSTER).await {
        return;
    }
    if let Err(e) = queue(&mut s.redis.clone(), post).await {
        log::warn!("board cards: queue: {e}");
    }
}

pub(crate) async fn of_a_read_thread(s: &AppState, thread: Uuid) {
    if let Err(e) = look_back(s, thread).await {
        log::warn!("board cards: older posts: {}", e.message());
    }
}

async fn look_back(s: &AppState, thread: Uuid) -> Result<usize, ApiError> {
    if !unfurl::enabled() {
        return Ok(0);
    }
    let mut r = s.redis.clone();
    let first: Option<String> = redis::cmd("SET").arg(format!("unfurl:thread:{thread}")).arg(1).arg("NX").arg("EX").arg(READ_AGAIN_SECS).query_async(&mut r).await?;
    if first.is_none() {
        return Ok(0);
    }
    let rows: Vec<(i64, String, Vec<String>)> = sqlx::query_as(
        "SELECT p.public_id, p.body, ARRAY(SELECT c.part FROM board_post_cards c WHERE c.post_id = p.id) FROM board_posts p
         WHERE p.thread_id = $1 AND p.body ~* '(https?://|www\\.)'
         ORDER BY p.public_id DESC LIMIT $2",
    )
    .bind(thread)
    .bind(OLD_LOOKED_AT)
    .fetch_all(&s.db)
    .await?;
    let posts: Vec<i64> = rows.into_iter().rev().filter(|(_, body, have)| !missing(body, have).is_empty()).map(|(id, ..)| id).collect();
    if posts.is_empty() {
        return Ok(0);
    }
    let tried: Vec<Option<String>> = redis::cmd("MGET").arg(posts.iter().map(|id| tried_key(*id)).collect::<Vec<_>>()).query_async(&mut r).await?;
    let mut asked = 0;
    for (post, _) in posts.into_iter().zip(tried).filter(|(_, tried)| tried.is_none()).take(OLD_PER_READ) {
        asked += usize::from(queue(&mut r, post).await?);
    }
    Ok(asked)
}

pub(crate) async fn run(s: &AppState, job: Job) {
    run_within(s, job, READ_WITHIN).await;
}

async fn run_within(s: &AppState, job: Job, reading: Duration) {
    if unfurl::now_ms() - job.at >= ASKED_SECS * 1000 {
        return;
    }
    let tried = if unfurl::fresh(job.at) { make(s, job.post, reading).await } else { Ok(Tried::Later) };
    let mut r = s.redis.clone();
    let marked: redis::RedisResult<()> = match tried {
        Ok(Tried::Kept | Tried::NoCard) => redis::cmd("SET").arg(tried_key(job.post)).arg(1).arg("EX").arg(TRIED_SECS).query_async(&mut r).await,
        Ok(Tried::Later) => redis::pipe().expire(tried_key(job.post), AGAIN_SECS).ignore().del(asked_key(job.post)).ignore().query_async(&mut r).await,
        Err(e) => return log::warn!("board cards: post {}: {}", job.post, e.message()),
    };
    if let Err(e) = marked {
        log::warn!("board cards: post {}: mark: {e}", job.post);
    }
}

async fn make(s: &AppState, public_id: i64, reading: Duration) -> Result<Tried, ApiError> {
    let row: Option<(Uuid, String, Vec<u8>, String, String, Vec<String>)> = sqlx::query_as(
        "SELECT p.id, p.body, p.poster_hash, b.slug, t.slug, ARRAY(SELECT c.part FROM board_post_cards c WHERE c.post_id = p.id)
         FROM board_posts p JOIN board_threads t ON t.id = p.thread_id JOIN boards b ON b.id = t.board_id
         WHERE p.public_id = $1",
    )
    .bind(public_id)
    .fetch_optional(&s.db)
    .await?;
    let Some((id, body, poster, board, thread, have)) = row else { return Ok(Tried::NoCard) };
    let post = Waiting { id, public_id, board, thread };
    let mut tried = Tried::NoCard;
    let until = Instant::now() + reading;
    for (part, url) in missing(&body, &have) {
        if over(s, &format!("rl:unfurl:board:who:{}", crate::boards::hex_of(&poster)), PER_POSTER).await || over(s, "rl:unfurl:boards", ALL_BOARDS).await {
            return Ok(Tried::Later);
        }
        let read = async {
            match part {
                Part::Card => card_of(s, &url).await,
                Part::Still => still_of(s, &url).await,
            }
        };
        let Ok(read) = timeout_at(until, read).await else {
            log::info!("board cards: post {public_id}: reading the {} took too long", part.name());
            return Ok(tried);
        };
        if let Some((card, picture)) = read {
            if keep(s, &post, part, card, picture).await? == Tried::Kept {
                tried = Tried::Kept;
            }
        }
    }
    Ok(tried)
}

async fn card_of(s: &AppState, url: &Url) -> Option<(Embed, Option<Picture>)> {
    let page = unfurl::page_counted(s, url).await?;
    if page.title.is_none() && page.description.is_none() {
        return None;
    }
    let picture = match &page.image {
        Some(raw) => picture_of(s, raw).await,
        None => None,
    };
    if page.title.is_none() && picture.is_none() {
        return None;
    }
    Some((Embed { url: url.to_string(), site: page.site, title: page.title, description: page.description, image: None, color: page.color }, picture))
}

async fn still_of(s: &AppState, url: &Url) -> Option<(Embed, Option<Picture>)> {
    let raw = match og::poster(url)? {
        Poster::Picture(raw) => raw,
        Poster::Page => unfurl::page_counted(s, url).await?.image?,
    };
    let picture = picture_of(s, &raw).await?;
    Some((Embed { url: url.to_string(), site: None, title: None, description: None, image: None, color: None }, Some(picture)))
}

async fn picture_of(s: &AppState, raw: &str) -> Option<Picture> {
    let shrunk = unfurl::fetch_shrunk(raw).await.ok()??;
    checked(s, shrunk).await
}

async fn checked(s: &AppState, shrunk: Shrunk) -> Option<Picture> {
    let sha = media::sha256_hex(&shrunk.bytes);
    if moderate::known_bad(&s.db, &sha).await.unwrap_or(true) {
        return None;
    }
    let up = moderate::Upload { kind: UploadKind::BoardCard, who: None, ip: None, mime: shrunk.mime, key: None, sha: Some(&sha) };
    let checked = moderate::check(s, up, &shrunk.bytes).await.ok()?;
    if checked.nsfw || checked.graphic || (moderate::enabled() && !checked.checked) {
        return None;
    }
    Some(Picture { id: crate::boards::fresh_id(), sha, shrunk, checked })
}

async fn keep(s: &AppState, post: &Waiting, part: Part, mut card: Embed, picture: Option<Picture>) -> Result<Tried, ApiError> {
    let picture = match picture {
        Some(p) => {
            let stored = s3::put(&s.s3, &chat_images::key_of(p.id, p.shrunk.mime), &p.shrunk.bytes, p.shrunk.mime).await;
            stored.inspect_err(|e| log::warn!("board cards: picture not stored: {e}")).is_ok().then_some(p)
        }
        None => None,
    };
    let kept = write(s, post, part, &card, picture.as_ref()).await;
    if !matches!(kept, Ok(true)) {
        if let Some(p) = &picture {
            let _ = chat_images::delete_stored(&s.s3, p.id, p.shrunk.mime).await;
        }
        return kept.map(|_| Tried::NoCard);
    }
    if let Some(p) = &picture {
        moderate::set_key(&s.db, p.checked.row, &chat_images::key_of(p.id, p.shrunk.mime)).await;
        card.image = Some(EmbedImage { id: p.id.to_string(), width: p.shrunk.width, height: p.shrunk.height });
    }
    tell(s, &post.board, &post.thread, post.public_id, part, Some(&card)).await;
    Ok(Tried::Kept)
}

async fn write(s: &AppState, post: &Waiting, part: Part, card: &Embed, picture: Option<&Picture>) -> Result<bool, ApiError> {
    let mut tx = s.db.begin().await?;
    let there: Option<i32> = sqlx::query_scalar("SELECT 1 FROM board_posts WHERE id = $1 FOR KEY SHARE").bind(post.id).fetch_optional(&mut *tx).await?;
    if there.is_none() {
        return Ok(false);
    }
    if let Some(p) = picture {
        sqlx::query(
            "INSERT INTO chat_images (id, mime, sha256, nsfw, graphic, moderated, width, height, intended_kind, posted_kind, posted_channel, posted_at, bytes)
             VALUES ($1, $2, $3, false, false, $4, $5, $6, 'board', 'public', $7, now(), $8)",
        )
        .bind(p.id)
        .bind(p.shrunk.mime)
        .bind(&p.sha)
        .bind(p.checked.checked)
        .bind(p.shrunk.width as i32)
        .bind(p.shrunk.height as i32)
        .bind(&post.board)
        .bind(chat_images::weight_of(p.shrunk.bytes.len()))
        .execute(&mut *tx)
        .await?;
    }
    let added = sqlx::query("INSERT INTO board_post_cards (post_id, part, card, image_id) VALUES ($1, $2, $3, $4) ON CONFLICT (post_id, part) DO NOTHING")
        .bind(post.id)
        .bind(part.name())
        .bind(json!(card))
        .bind(picture.map(|p| p.id))
        .execute(&mut *tx)
        .await?
        .rows_affected();
    if added == 0 {
        return Ok(false);
    }
    tx.commit().await?;
    Ok(true)
}

async fn tell(s: &AppState, board: &str, thread: &str, post: i64, part: Part, card: Option<&Embed>) {
    crate::boards::publish(s, "board_post_card", board, thread, json!({ "board": board, "slug": thread, "postId": post, "part": part.name(), "card": card })).await;
}

type CardRow = (Uuid, String, Value, Option<Uuid>, Option<i32>, Option<i32>);

pub(crate) async fn on_posts(db: &PgPool, posts: &[Uuid]) -> HashMap<Uuid, Vec<(String, Embed)>> {
    let rows: Result<Vec<CardRow>, sqlx::Error> = sqlx::query_as(
        "SELECT c.post_id, c.part, c.card, i.id, i.width, i.height FROM board_post_cards c
         LEFT JOIN chat_images i ON i.id = c.image_id AND i.posted_at IS NOT NULL AND NOT EXISTS (SELECT 1 FROM media_removed r WHERE r.id = i.id)
         WHERE c.post_id = ANY($1) AND NOT c.hidden AND c.card IS NOT NULL",
    )
    .bind(posts)
    .fetch_all(db)
    .await;
    let rows = rows.unwrap_or_else(|e| {
        log::warn!("board cards: not read: {e}");
        Vec::new()
    });
    let mut cards: HashMap<Uuid, Vec<(String, Embed)>> = HashMap::new();
    for (post, part, card, id, width, height) in rows {
        let Ok(mut card) = serde_json::from_value::<Embed>(card) else { continue };
        card.image = id.zip(width.and_then(|w| u32::try_from(w).ok())).zip(height.and_then(|h| u32::try_from(h).ok())).map(|((id, width), height)| EmbedImage { id: id.to_string(), width, height });
        cards.entry(post).or_default().push((part, card));
    }
    cards
}

pub(crate) type Shown = (Uuid, String);

pub(crate) async fn take_off(tx: &mut sqlx::PgConnection, posts: &[Uuid], only: Option<Part>) -> Result<Vec<Shown>, sqlx::Error> {
    let ids: Vec<Option<Uuid>> = sqlx::query_scalar("DELETE FROM board_post_cards WHERE post_id = ANY($1) AND ($2::text IS NULL OR part = $2) RETURNING image_id").bind(posts).bind(only.map(Part::name)).fetch_all(&mut *tx).await?;
    let ids: Vec<Uuid> = ids.into_iter().flatten().collect();
    if ids.is_empty() {
        return Ok(Vec::new());
    }
    let pictures: Vec<Shown> = sqlx::query_as("DELETE FROM chat_images WHERE id = ANY($1) RETURNING id, mime").bind(&ids).fetch_all(&mut *tx).await?;
    for (id, _) in &pictures {
        media::remember_removed(&mut *tx, Kind::Image, *id, None).await?;
    }
    Ok(pictures)
}

pub(crate) async fn forget(s: &AppState, pictures: &[Shown]) {
    for (id, mime) in pictures {
        if let Err(e) = chat_images::delete_stored(&s.s3, *id, mime).await {
            log::warn!("board cards: picture {id} not deleted: {e}");
        }
        media::purge(Kind::Image, *id);
    }
}

pub(crate) async fn hide(s: &AppState, (board, slug, thread): (&str, &str, Uuid), public_id: i64) -> Result<bool, ApiError> {
    let mut tx = s.db.begin().await?;
    let post: Option<Uuid> = sqlx::query_scalar("SELECT id FROM board_posts WHERE thread_id = $1 AND public_id = $2 FOR UPDATE").bind(thread).bind(public_id).fetch_optional(&mut *tx).await?;
    let Some(post) = post else { return Ok(false) };
    let pictures = take_off(&mut tx, &[post], Some(Part::Card)).await?;
    sqlx::query("INSERT INTO board_post_cards (post_id, part, hidden) VALUES ($1, $2, true)").bind(post).bind(Part::Card.name()).execute(&mut *tx).await?;
    tx.commit().await?;
    forget(s, &pictures).await;
    tell(s, board, slug, public_id, Part::Card, None).await;
    Ok(true)
}

pub(crate) async fn sweep(s: &AppState) {
    match sweep_once(s).await {
        Ok(0) => {}
        Ok(n) => log::info!("board cards: {n} cards of deleted posts taken off"),
        Err(e) => log::warn!("board cards: sweep: {}", e.message()),
    }
}

async fn sweep_once(s: &AppState) -> Result<usize, ApiError> {
    let mut tx = s.db.begin().await?;
    let left: Vec<Uuid> = sqlx::query_scalar("SELECT DISTINCT c.post_id FROM board_post_cards c WHERE NOT EXISTS (SELECT 1 FROM board_posts p WHERE p.id = c.post_id) LIMIT $1")
        .bind(SWEEP_BATCH)
        .fetch_all(&mut *tx)
        .await?;
    if left.is_empty() {
        return Ok(0);
    }
    let pictures = take_off(&mut tx, &left, None).await?;
    tx.commit().await?;
    forget(s, &pictures).await;
    Ok(left.len())
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    pub(crate) async fn try_now(s: &AppState, post: i64) {
        run(s, Job { post, at: unfurl::now_ms() }).await;
    }

    pub(crate) async fn try_queued(s: &AppState, post: i64, secs_ago: i64, reading: Duration) {
        run_within(s, Job { post, at: unfurl::now_ms() - secs_ago * 1000 }, reading).await;
    }

    pub(crate) async fn queued(s: &AppState, post: i64) -> Vec<String> {
        let mut r = s.redis.clone();
        let all: Vec<String> = r.lrange(QUEUE, 0, -1).await.unwrap();
        let own: Vec<String> = all.into_iter().filter(|raw| serde_json::from_str::<Job>(raw).unwrap().post == post).collect();
        for raw in &own {
            let _: i64 = r.lrem(QUEUE, 0, raw).await.unwrap();
        }
        own
    }

    pub(crate) async fn tried_for(s: &AppState, post: i64) -> i64 {
        s.redis.clone().ttl(tried_key(post)).await.unwrap()
    }

    pub(crate) async fn minutes_pass(s: &AppState, post: i64, minutes: i64) {
        let _: bool = s.redis.clone().expire(tried_key(post), tried_for(s, post).await - minutes * 60).await.unwrap();
    }

    pub(crate) async fn read_again(s: &AppState, thread: Uuid) -> usize {
        let _: i64 = s.redis.clone().del(format!("unfurl:thread:{thread}")).await.unwrap();
        look_back(s, thread).await.unwrap()
    }

    pub(crate) async fn read_at_once(s: &AppState, thread: Uuid) -> usize {
        look_back(s, thread).await.unwrap()
    }

    pub(crate) fn drawn(seed: u8) -> Shrunk {
        let picture = image::DynamicImage::ImageRgb8(image::RgbImage::from_fn(60, 40, |x, y| image::Rgb([x as u8 ^ seed, y as u8, rand::random()])));
        let mut png = std::io::Cursor::new(Vec::new());
        picture.write_to(&mut png, image::ImageFormat::Png).unwrap();
        unfurl::shrink(png.get_ref()).unwrap()
    }

    pub(crate) async fn put_card(s: &AppState, public_id: i64, part: Part, picture: Option<Shrunk>) -> (bool, Option<Uuid>) {
        let (id, board, thread): (Uuid, String, String) =
            sqlx::query_as("SELECT p.id, b.slug, t.slug FROM board_posts p JOIN board_threads t ON t.id = p.thread_id JOIN boards b ON b.id = t.board_id WHERE p.public_id = $1").bind(public_id).fetch_one(&s.db).await.unwrap();
        put_card_on(s, Waiting { id, public_id, board, thread }, part, picture).await
    }

    pub(crate) async fn put_card_late(s: &AppState, board: &str, picture: Option<Shrunk>) -> (bool, Option<Uuid>) {
        put_card_on(s, Waiting { id: Uuid::from_u128(rand::random()), public_id: i64::MAX, board: board.into(), thread: "gone".into() }, Part::Card, picture).await
    }

    async fn put_card_on(s: &AppState, post: Waiting, part: Part, picture: Option<Shrunk>) -> (bool, Option<Uuid>) {
        let picture = match picture {
            Some(shrunk) => checked(s, shrunk).await,
            None => None,
        };
        let id = picture.as_ref().map(|p| p.id);
        let card = match part {
            Part::Card => Embed { url: "https://example.com/story".into(), site: Some("example".into()), title: Some("a story".into()), description: None, image: None, color: None },
            Part::Still => Embed { url: "https://youtu.be/jNQXAC9IVRw".into(), site: None, title: None, description: None, image: None, color: None },
        };
        (keep(s, &post, part, card, picture).await.unwrap() == Tried::Kept, id)
    }

    pub(crate) async fn sweep_now(s: &AppState) {
        sweep_once(s).await.unwrap();
    }

    #[test]
    fn a_job_names_the_post_and_nobody() {
        assert_eq!(serde_json::to_string(&Job { post: 7, at: 5 }).unwrap(), r#"{"post":7,"at":5}"#);
    }

    #[test]
    fn inside_addresses_are_never_wanted() {
        for text in [
            "http://127.0.0.1/", "http://169.254.169.254/latest/meta-data/", "http://localhost/admin", "http://db.internal/", "http://10.0.0.5/", "http://[::1]/", "[words](http://192.168.1.1/)", "https://example.com:8080/", "http://2130706433/",
        ] {
            assert_eq!(wanted(text), Vec::new(), "{text}");
        }
    }

    #[test]
    fn a_post_wants_one_card_and_one_still() {
        let of = |text: &str| wanted(text).into_iter().map(|(part, url)| format!("{} {url}", part.name())).collect::<Vec<_>>();
        assert_eq!(of("see https://example.com/a#b and https://example.com/c"), ["card https://example.com/a"]);
        assert_eq!(of("https://youtu.be/jNQXAC9IVRw https://vimeo.com/76979871"), ["still https://youtu.be/jNQXAC9IVRw"]);
        assert_eq!(of("https://youtu.be/jNQXAC9IVRw https://example.com/a"), ["card https://example.com/a", "still https://youtu.be/jNQXAC9IVRw"]);
        assert_eq!(of("https://example.com/a.mp4"), Vec::<String>::new());
        assert_eq!(missing("https://youtu.be/jNQXAC9IVRw https://example.com/a", &["card".into()]).len(), 1);
    }

    #[tokio::test]
    #[ignore]
    async fn a_flagged_or_unchecked_picture_is_left_out() {
        if std::env::var_os("OUTSIDE_FRESH_PROCESS").is_none() {
            let name = "board_cards::tests::a_flagged_or_unchecked_picture_is_left_out";
            let run = std::process::Command::new(std::env::current_exe().unwrap())
                .args(["--exact", name, "--ignored", "--nocapture"])
                .envs([("OUTSIDE_FRESH_PROCESS", "1"), ("MODERATION_ENABLED", "true"), ("OPENAI_API_KEY", "private-key")])
                .output()
                .unwrap();
            let said = format!("{}{}", String::from_utf8_lossy(&run.stdout), String::from_utf8_lossy(&run.stderr));
            assert!(run.status.success() && said.contains("1 passed"), "{said}");
            return;
        }
        let s = crate::test_state(crate::auth::tests::test_db().await, crate::shield::Config::default()).await;
        let rows = async || sqlx::query_scalar::<_, i64>("SELECT count(*) FROM uploads WHERE kind = 'board_card' AND (uploader_id IS NOT NULL OR uploader_ip IS NOT NULL OR uploader_name IS NOT NULL)").fetch_one(&s.db).await.unwrap();
        for (what, kept) in [("sexual", false), ("violence/graphic", false), ("down", false), ("clean", true)] {
            moderate::tests::pretend(what).await;
            assert_eq!(checked(&s, drawn(1)).await.is_some(), kept, "{what}");
        }
        for _ in 0..45 {
            assert!(checked(&s, drawn(2)).await.is_some(), "many cards do not use up the picture checks of anonymous posters");
        }
        assert_eq!(rows().await, 0, "a checked card picture names nobody");
    }
}
