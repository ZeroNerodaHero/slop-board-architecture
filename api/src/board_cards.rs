use std::collections::{HashMap, HashSet};
use std::sync::OnceLock;
use std::time::Duration;

use futures_util::future::join_all;
use redis::AsyncCommands;
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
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
const LINKS: usize = 16;
const A_TURN: usize = 4;
const AGAIN_SECS: i64 = 60;
const WINDOW_SECS: i64 = 60;
const PER_POSTER: i64 = 20;
const ALL_BOARDS: i64 = 60;
const MORE_PER_POSTER: i64 = 20;
const MORE_ALL_BOARDS: i64 = 60;
const OLD_PER_READ: usize = 3;
const OLD_LOOKED_AT: i64 = 500;
const READ_AGAIN_SECS: i64 = 10;
const SWEEP_BATCH: i64 = 500;

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub(crate) struct Job {
    post: i64,
    at: i64,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    lost: Vec<String>,
}

#[derive(Debug, Clone, PartialEq)]
pub(crate) enum Part {
    Card,
    Still,
    Link(String),
}

impl Part {
    fn of_link(url: &Url) -> Part {
        Part::Link(format!("link:{}", &media::sha256_hex(url.as_str().as_bytes())[..32]))
    }

    pub(crate) fn name(&self) -> &str {
        match self {
            Part::Card => "card",
            Part::Still => "still",
            Part::Link(name) => name,
        }
    }

    fn told(&self) -> &'static str {
        match self {
            Part::Card => "card",
            Part::Still => "still",
            Part::Link(_) => "link",
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
struct Place {
    at: Option<usize>,
    part: Part,
    url: Url,
}

#[derive(Debug, PartialEq)]
enum Tried {
    Done,
    More(Vec<String>),
    Lost,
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

fn places(text: &str) -> Vec<Place> {
    let mut seen = HashSet::new();
    let mut links = post_links::of(text, site());
    links.iter_mut().for_each(|url| url.set_fragment(None));
    links.retain(|url| seen.insert(url.to_string()));
    let card = post_links::card_link(&links).cloned();
    let still = links.iter().find(|url| og::poster(url).is_some()).cloned();
    let place = |(at, url): (usize, Url)| {
        let part = if Some(&url) == card.as_ref() {
            Part::Card
        } else if Some(&url) == still.as_ref() {
            Part::Still
        } else if at < LINKS && (og::poster(&url).is_some() || !og::is_video_file(&url)) {
            Part::of_link(&url)
        } else {
            return None;
        };
        Some(Place { at: (at < LINKS).then_some(at), part, url: ssrf::check_url(url.as_str()).ok()? })
    };
    links.into_iter().enumerate().filter_map(place).collect()
}

fn missing(text: &str, have: &[String]) -> Vec<Place> {
    if !unfurl::enabled() {
        return Vec::new();
    }
    let mut left: Vec<Place> = places(text).into_iter().filter(|place| !have.iter().any(|had| had == place.part.name())).collect();
    left.sort_by_key(|place| matches!(place.part, Part::Link(_)));
    left
}

fn tried_key(post: i64) -> String {
    format!("unfurl:post-links:{post}")
}

fn gave_none_key(post: i64) -> String {
    format!("unfurl:post-links-none:{post}")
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

async fn over_its_limits(s: &AppState, poster: &str, part: &Part) -> bool {
    let (own, of_own, all, of_all) = match part {
        Part::Card | Part::Still => (format!("rl:unfurl:board:who:{poster}"), PER_POSTER, "rl:unfurl:boards", ALL_BOARDS),
        Part::Link(_) => (format!("rl:unfurl:board:more:{poster}"), MORE_PER_POSTER, "rl:unfurl:boards:more", MORE_ALL_BOARDS),
    };
    over(s, &own, of_own).await || over(s, all, of_all).await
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
    push(r, &Job { post, at: unfurl::now_ms(), lost: Vec::new() }).await?;
    Ok(true)
}

async fn push(r: &mut Redis, job: &Job) -> redis::RedisResult<()> {
    redis::pipe().lpush(QUEUE, json!(job).to_string()).ignore().expire(QUEUE, QUEUE_TTL_SECS).ignore().query_async(r).await
}

async fn go_on(r: &mut Redis, post: i64, lost: Vec<String>) -> redis::RedisResult<()> {
    let waiting: i64 = r.llen(QUEUE).await?;
    if waiting >= QUEUE_KEEP {
        return try_later(r, post).await;
    }
    let key = tried_key(post);
    redis::pipe()
        .cmd("SET").arg(&key).arg(1).arg("NX").arg("EX").arg(ASKED_SECS).ignore()
        .cmd("EXPIRE").arg(&key).arg(ASKED_SECS).arg("GT").ignore()
        .query_async::<()>(r)
        .await?;
    push(r, &Job { post, at: unfurl::now_ms(), lost }).await
}

async fn try_later(r: &mut Redis, post: i64) -> redis::RedisResult<()> {
    redis::pipe().expire(tried_key(post), AGAIN_SECS).ignore().del(asked_key(post)).ignore().query_async(r).await
}

pub(crate) async fn of_a_new_post(s: &AppState, post: i64, text: &str, ip: &str) {
    if missing(text, &[]).is_empty() || over(s, &format!("rl:unfurl:board:ip:{}", ratelimit::counted_as(ip)), PER_POSTER).await {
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
    let tried = if unfurl::fresh(job.at) { make(s, &job, reading).await } else { Ok(Tried::Later) };
    let mut r = s.redis.clone();
    let marked: redis::RedisResult<()> = match tried {
        Ok(Tried::Done) => redis::cmd("SET").arg(tried_key(job.post)).arg(1).arg("EX").arg(TRIED_SECS).query_async(&mut r).await,
        Ok(Tried::More(lost)) => go_on(&mut r, job.post, lost).await,
        Ok(Tried::Later) => try_later(&mut r, job.post).await,
        Ok(Tried::Lost) => return,
        Err(e) => return log::warn!("board cards: post {}: {}", job.post, e.message()),
    };
    if let Err(e) = marked {
        log::warn!("board cards: post {}: mark: {e}", job.post);
    }
}

async fn make(s: &AppState, job: &Job, reading: Duration) -> Result<Tried, ApiError> {
    let public_id = job.post;
    let row: Option<(Uuid, String, Vec<u8>, String, String, Vec<String>)> = sqlx::query_as(
        "SELECT p.id, p.body, p.poster_hash, b.slug, t.slug, ARRAY(SELECT c.part FROM board_post_cards c WHERE c.post_id = p.id)
         FROM board_posts p JOIN board_threads t ON t.id = p.thread_id JOIN boards b ON b.id = t.board_id
         WHERE p.public_id = $1",
    )
    .bind(public_id)
    .fetch_optional(&s.db)
    .await?;
    let Some((id, body, poster, board, thread, have)) = row else { return Ok(Tried::Done) };
    let gave_none: HashSet<String> = s.redis.clone().smembers(gave_none_key(public_id)).await?;
    let (post, poster) = (Waiting { id, public_id, board, thread }, crate::boards::hex_of(&poster));
    let mut turn = missing(&body, &have);
    turn.retain(|place| !gave_none.contains(place.part.name()) && !job.lost.iter().any(|lost| lost == place.part.name()));
    let more = turn.len() > A_TURN;
    turn.truncate(A_TURN);
    let asked = turn.len();
    let mut let_in = Vec::with_capacity(asked);
    for place in turn {
        if over_its_limits(s, &poster, &place.part).await {
            break;
        }
        let_in.push(place);
    }
    let until = Instant::now() + reading;
    let done = join_all(let_in.iter().map(|place| make_one(s, &post, place, until))).await;
    let mut lost = job.lost.clone();
    for (place, made) in let_in.iter().zip(done) {
        if let Err(e) = made {
            log::warn!("board cards: post {public_id}: {}: {}", place.part.name(), e.message());
            lost.push(place.part.name().to_owned());
        }
    }
    Ok(match (let_in.len() < asked, more, lost.is_empty()) {
        (true, _, true) => Tried::Later,
        (false, true, _) => Tried::More(lost),
        (false, false, true) => Tried::Done,
        (_, _, false) => Tried::Lost,
    })
}

async fn make_one(s: &AppState, post: &Waiting, place: &Place, until: Instant) -> Result<(), ApiError> {
    let read = async {
        if og::poster(&place.url).is_some() {
            still_of(s, &place.url).await
        } else {
            card_of(s, &place.url).await
        }
    };
    let read = timeout_at(until, read).await.unwrap_or_else(|_| {
        log::info!("board cards: post {}: reading the {} took too long", post.public_id, place.part.name());
        None
    });
    let kept = match read {
        Some((card, picture)) => keep(s, post, place, card, picture).await?,
        None => false,
    };
    if !kept {
        let key = gave_none_key(post.public_id);
        redis::pipe().sadd(&key, place.part.name()).ignore().expire(&key, TRIED_SECS).ignore().query_async::<()>(&mut s.redis.clone()).await?;
    }
    Ok(())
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
    let (picture, title) = match og::poster(url)? {
        Poster::Picture(raw) => tokio::join!(picture_of(s, &raw), unfurl::video_title(s, url)),
        Poster::Page => {
            let page = unfurl::page_counted(s, url).await?;
            (picture_of(s, &page.image?).await, page.title)
        }
    };
    Some((Embed { url: url.to_string(), site: None, title, description: None, image: None, color: None }, Some(picture?)))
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

async fn keep(s: &AppState, post: &Waiting, place: &Place, mut card: Embed, picture: Option<Picture>) -> Result<bool, ApiError> {
    let picture = match picture {
        Some(p) => {
            let stored = s3::put(&s.s3, &chat_images::key_of(p.id, p.shrunk.mime), &p.shrunk.bytes, p.shrunk.mime).await;
            stored.inspect_err(|e| log::warn!("board cards: picture not stored: {e}")).is_ok().then_some(p)
        }
        None => None,
    };
    let kept = write(s, post, &place.part, &card, picture.as_ref()).await;
    if !matches!(kept, Ok(true)) {
        if let Some(p) = &picture {
            let _ = chat_images::delete_stored(&s.s3, p.id, p.shrunk.mime).await;
        }
        return kept;
    }
    if let Some(p) = &picture {
        moderate::set_key(&s.db, p.checked.row, &chat_images::key_of(p.id, p.shrunk.mime)).await;
        card.image = Some(EmbedImage { id: p.id.to_string(), width: p.shrunk.width, height: p.shrunk.height });
    }
    tell(s, (&post.board, &post.thread, post.public_id), &place.part, Some(place), Some(&card)).await;
    Ok(true)
}

async fn write(s: &AppState, post: &Waiting, part: &Part, card: &Embed, picture: Option<&Picture>) -> Result<bool, ApiError> {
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

async fn tell(s: &AppState, (board, thread, post): (&str, &str, i64), part: &Part, place: Option<&Place>, card: Option<&Embed>) {
    let (at, url) = (place.and_then(|p| p.at), place.map(|p| p.url.as_str()));
    crate::boards::publish(s, "board_post_card", board, thread, json!({ "board": board, "slug": thread, "postId": post, "part": part.told(), "at": at, "url": url, "card": card })).await;
}

type CardRow = (Uuid, String, Option<Value>, bool, Option<Uuid>, Option<i32>, Option<i32>);

pub(crate) async fn on_posts(db: &PgPool, posts: &[(Uuid, &str)]) -> HashMap<Uuid, Map<String, Value>> {
    let ids: Vec<Uuid> = posts.iter().map(|(id, _)| *id).collect();
    let rows: Result<Vec<CardRow>, sqlx::Error> = sqlx::query_as(
        "SELECT c.post_id, c.part, c.card, c.hidden, i.id, i.width, i.height FROM board_post_cards c
         LEFT JOIN chat_images i ON i.id = c.image_id AND i.posted_at IS NOT NULL AND NOT EXISTS (SELECT 1 FROM media_removed r WHERE r.id = i.id)
         WHERE c.post_id = ANY($1) AND (c.hidden OR c.card IS NOT NULL)",
    )
    .bind(&ids)
    .fetch_all(db)
    .await;
    let rows = rows.unwrap_or_else(|e| {
        log::warn!("board cards: not read: {e}");
        Vec::new()
    });
    let mut cards: HashMap<Uuid, Vec<(String, Option<Embed>)>> = HashMap::new();
    for (post, part, card, hidden, id, width, height) in rows {
        let card = if hidden { None } else { card.and_then(|card| serde_json::from_value::<Embed>(card).ok()) };
        if card.is_none() && !hidden {
            continue;
        }
        let image = id.zip(width.and_then(|w| u32::try_from(w).ok())).zip(height.and_then(|h| u32::try_from(h).ok())).map(|((id, width), height)| EmbedImage { id: id.to_string(), width, height });
        cards.entry(post).or_default().push((part, card.map(|card| Embed { image, ..card })));
    }
    posts.iter().filter_map(|(id, text)| Some((*id, on_post(text, cards.remove(id)?)))).collect()
}

fn on_post(text: &str, cards: Vec<(String, Option<Embed>)>) -> Map<String, Value> {
    let places = places(text);
    let mut out = Map::new();
    let mut links: Vec<(usize, Value)> = Vec::new();
    for (part, card) in cards {
        let place = places.iter().find(|place| match &card {
            Some(card) => place.url.as_str() == card.url,
            None => place.part.name() == part,
        });
        if let Some((at, url)) = place.and_then(|place| Some((place.at?, &place.url))) {
            let mut link = card.as_ref().map_or_else(|| json!({ "url": url.as_str(), "hidden": true }), |card| json!(card));
            link["at"] = json!(at);
            links.push((at, link));
        }
        if let Some(card) = card.filter(|_| part == Part::Card.name() || part == Part::Still.name()) {
            out.insert(part, json!(card));
        }
    }
    links.sort_by_key(|(at, _)| *at);
    links.dedup_by_key(|(at, _)| *at);
    if !links.is_empty() {
        out.insert("links".into(), links.into_iter().map(|(_, link)| link).collect());
    }
    out
}

pub(crate) type Shown = (Uuid, String);

pub(crate) async fn take_off(tx: &mut sqlx::PgConnection, posts: &[Uuid], only: Option<&Part>) -> Result<Vec<Shown>, sqlx::Error> {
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

pub(crate) enum Hide<'a> {
    Card,
    Link(&'a str),
}

pub(crate) async fn hide(s: &AppState, (board, slug, thread): (&str, &str, Uuid), public_id: i64, which: Hide<'_>) -> Result<bool, ApiError> {
    let mut tx = s.db.begin().await?;
    let post: Option<(Uuid, String)> = sqlx::query_as("SELECT id, body FROM board_posts WHERE thread_id = $1 AND public_id = $2 FOR UPDATE").bind(thread).bind(public_id).fetch_optional(&mut *tx).await?;
    let Some((post, body)) = post else { return Ok(false) };
    let mut places = places(&body).into_iter();
    let (part, place) = match which {
        Hide::Card => (Part::Card, places.find(|place| place.part == Part::Card)),
        Hide::Link(raw) => {
            let url = ssrf::check_url(raw).ok();
            let Some(place) = places.find(|place| Some(&place.url) == url.as_ref()) else { return Ok(false) };
            (place.part.clone(), Some(place))
        }
    };
    let pictures = take_off(&mut tx, &[post], Some(&part)).await?;
    sqlx::query("INSERT INTO board_post_cards (post_id, part, hidden) VALUES ($1, $2, true)").bind(post).bind(part.name()).execute(&mut *tx).await?;
    tx.commit().await?;
    forget(s, &pictures).await;
    tell(s, (board, slug, public_id), &part, place.as_ref(), None).await;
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
        run(s, Job { post, at: unfurl::now_ms(), lost: Vec::new() }).await;
    }

    pub(crate) async fn work_off(s: &AppState, post: i64) -> usize {
        try_now(s, post).await;
        let mut turns = 1;
        loop {
            let jobs = queued(s, post).await;
            if jobs.is_empty() {
                return turns;
            }
            for job in jobs {
                run(s, serde_json::from_str(&job).unwrap()).await;
                turns += 1;
            }
        }
    }

    pub(crate) async fn try_queued(s: &AppState, post: i64, secs_ago: i64, reading: Duration) {
        run_within(s, Job { post, at: unfurl::now_ms() - secs_ago * 1000, lost: Vec::new() }, reading).await;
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
        let url = if part == Part::Still { "https://youtu.be/jNQXAC9IVRw" } else { "https://example.com/story" };
        put_card_on(s, Waiting { id, public_id, board, thread }, Place { at: None, part, url: Url::parse(url).unwrap() }, picture).await
    }

    pub(crate) async fn put_link_late(s: &AppState, public_id: i64, url: &str) -> bool {
        let (id, board, thread, body): (Uuid, String, String, String) =
            sqlx::query_as("SELECT p.id, b.slug, t.slug, p.body FROM board_posts p JOIN board_threads t ON t.id = p.thread_id JOIN boards b ON b.id = t.board_id WHERE p.public_id = $1").bind(public_id).fetch_one(&s.db).await.unwrap();
        let place = places(&body).into_iter().find(|place| place.url.as_str() == url).unwrap();
        put_card_on(s, Waiting { id, public_id, board, thread }, place, Some(drawn(4))).await.0
    }

    pub(crate) async fn put_card_late(s: &AppState, board: &str, picture: Option<Shrunk>) -> (bool, Option<Uuid>) {
        put_card_on(s, Waiting { id: Uuid::from_u128(rand::random()), public_id: i64::MAX, board: board.into(), thread: "gone".into() }, Place { at: None, part: Part::Card, url: Url::parse("https://example.com/story").unwrap() }, picture).await
    }

    async fn put_card_on(s: &AppState, post: Waiting, place: Place, picture: Option<Shrunk>) -> (bool, Option<Uuid>) {
        let picture = match picture {
            Some(shrunk) => checked(s, shrunk).await,
            None => None,
        };
        let id = picture.as_ref().map(|p| p.id);
        let (site, title) = if place.part == Part::Still { (None, None) } else { (Some("example".into()), Some("a story".into())) };
        let card = Embed { url: place.url.to_string(), site, title, description: None, image: None, color: None };
        (keep(s, &post, &place, card, picture).await.unwrap(), id)
    }

    pub(crate) async fn sweep_now(s: &AppState) {
        sweep_once(s).await.unwrap();
    }

    #[test]
    fn a_job_names_the_post_and_nobody() {
        assert_eq!(serde_json::to_string(&Job { post: 7, at: 5, lost: Vec::new() }).unwrap(), r#"{"post":7,"at":5}"#);
    }

    #[test]
    fn inside_addresses_are_never_wanted() {
        for text in [
            "http://127.0.0.1/", "http://169.254.169.254/latest/meta-data/", "http://localhost/admin", "http://db.internal/", "http://10.0.0.5/", "http://[::1]/", "[words](http://192.168.1.1/)", "https://example.com:8080/", "http://2130706433/",
        ] {
            assert_eq!(missing(text, &[]), Vec::new(), "{text}");
        }
    }

    #[test]
    fn a_post_wants_its_first_card_and_still_before_the_other_links() {
        let of = |text: &str| missing(text, &[]).into_iter().map(|place| format!("{} {} {}", place.part.told(), place.at.map_or("-".into(), |at| at.to_string()), place.url)).collect::<Vec<_>>();
        assert_eq!(of("see https://example.com/a#b and https://example.com/c"), ["card 0 https://example.com/a", "link 1 https://example.com/c"]);
        assert_eq!(of("https://youtu.be/jNQXAC9IVRw https://vimeo.com/76979871"), ["still 0 https://youtu.be/jNQXAC9IVRw", "link 1 https://vimeo.com/76979871"]);
        assert_eq!(of("https://youtu.be/jNQXAC9IVRw https://vimeo.com/76979871 https://example.com/a"), ["still 0 https://youtu.be/jNQXAC9IVRw", "card 2 https://example.com/a", "link 1 https://vimeo.com/76979871"]);
        assert_eq!(of("https://example.com/a https://example.com/b https://example.com/a#c https://example.com/b"), ["card 0 https://example.com/a", "link 1 https://example.com/b"]);
        assert_eq!(of("https://example.com/a.mp4 https://example.com/b"), ["card 1 https://example.com/b"]);
        assert_eq!(of("https://example.com/a.mp4"), Vec::<String>::new());
        let videos = (0..20).map(|n| format!("https://youtu.be/abcdefghi{n:02}")).collect::<Vec<_>>().join(" ");
        let all = of(&format!("{videos} https://example.com/a https://example.com/b"));
        assert_eq!((all.len(), all[0].as_str(), all[1].as_str(), all[16].as_str()), (17, "still 0 https://youtu.be/abcdefghi00", "card - https://example.com/a", "link 15 https://youtu.be/abcdefghi15"));
        assert_eq!(missing("https://youtu.be/jNQXAC9IVRw https://example.com/a", &["card".into()]).len(), 1);
    }

    #[test]
    fn a_post_answers_its_links_in_their_order() {
        let embed = |url: &str| Embed { url: url.into(), site: None, title: Some(url.into()), description: None, image: None, color: None };
        let [a, b, c, d] = ["a", "b", "c", "d"].map(|name| format!("https://example.com/{name}"));
        let text = format!("{a} {b} {c} {d}");
        let part = |url: &str| Part::of_link(&Url::parse(url).unwrap()).name().to_owned();
        let on = on_post(&text, vec![(part(&d), Some(embed(&d))), (part(&b), None), ("card".into(), Some(embed(&a)))]);
        assert_eq!(json!(on), json!({ "card": { "url": a, "title": a }, "links": [{ "at": 0, "url": a, "title": a }, { "at": 1, "url": b, "hidden": true }, { "at": 3, "url": d, "title": d }] }));
        let hidden = on_post(&text, vec![("card".into(), None)]);
        assert_eq!(json!(hidden), json!({ "links": [{ "at": 0, "url": a, "hidden": true }] }));
        assert_eq!(json!(on_post("no link any more", vec![("card".into(), Some(embed(&a)))])), json!({ "card": { "url": a, "title": a } }));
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
