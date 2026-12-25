use axum::extract::rejection::{JsonRejection, QueryRejection};
use axum::extract::{Query, State};
use axum::http::{HeaderMap, StatusCode};
use axum::routing::{get, post, put};
use axum::response::{IntoResponse, Response};
use axum::{Json, Router};
use base64::engine::general_purpose::URL_SAFE_NO_PAD as B64U;
use base64::Engine;
use serde::Deserialize;
use serde_json::{json, Value};
use sqlx::PgPool;
use uuid::Uuid;

use crate::auth::{self, Account, Me};
use crate::chat::{audio_id, audio_of, clean_lines, picture_ids, split_pictures, video_id, Audio, AudioRefusal, Video, MAX_TEXT_CHARS, NOT_YOUR_PICTURE, NOT_YOUR_VIDEO, NO_SUCH_LINE};
use crate::media::{self, Kind, Place, Refusal};
use crate::history::{self, Bind, Search};
use crate::presence::{self, Presence};
use crate::send_once::{self, Saved};
use crate::{chat_videos, emotes, follows, notify, reactions, shield, shield_optin};
use crate::{ApiError, ApiResult, AppState, Name};

const PAGE: i64 = 50;
const SEARCH_LIMIT: i64 = 50;
const THREADS: i64 = 100;
const RATE_PER_MINUTE: i64 = 60;
const RATE_WINDOW_SECS: i64 = 60;

pub(crate) const NOT_FRIENDS: &str = "not friends. a chat is with someone you follow who follows you back";
pub(crate) const MASCOT_KIND: &str = "mascot";
const NO_SUCH_KIND: &str = "no such kind of message";
const NO_SUCH_MASCOT: &str = "no such mascot";
const MASCOT_ALONE: &str = "a mascot goes alone, with no words or media";
const MASCOT_FIRST: &str = "a wave only starts a chat";

const MOOD_WINDOW_SECS: i64 = 2;
const MOODS_PER_WINDOW: i64 = 1;
const MOOD_LIMIT: &str = "one mood at a time";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Mascot {
    Wave,
    Heart,
    Angry,
    Cry,
    Laugh,
    Shock,
    Sleepy,
    Starry,
    Ok,
    Peace,
}

impl Mascot {
    const ALL: [Mascot; 10] = [Mascot::Wave, Mascot::Heart, Mascot::Angry, Mascot::Cry, Mascot::Laugh, Mascot::Shock, Mascot::Sleepy, Mascot::Starry, Mascot::Ok, Mascot::Peace];

    pub(crate) fn name(self) -> &'static str {
        match self {
            Mascot::Wave => "wave",
            Mascot::Heart => "heart",
            Mascot::Angry => "angry",
            Mascot::Cry => "cry",
            Mascot::Laugh => "laugh",
            Mascot::Shock => "shock",
            Mascot::Sleepy => "sleepy",
            Mascot::Starry => "starry",
            Mascot::Ok => "ok",
            Mascot::Peace => "peace",
        }
    }

    pub(crate) fn words(self) -> &'static str {
        match self {
            Mascot::Wave => "waved",
            _ => "sent a mood",
        }
    }

    pub(crate) fn first_only(self) -> bool {
        self == Mascot::Wave
    }

    pub(crate) fn parse(raw: &str) -> Option<Mascot> {
        Self::ALL.into_iter().find(|m| m.name() == raw)
    }
}

fn not_logged_in() -> ApiError {
    ApiError::new(StatusCode::UNAUTHORIZED, "not logged in")
}

pub(crate) async fn peer(db: &PgPool, me: &Account, name: String) -> Result<Account, ApiError> {
    let name = auth::renamed_to(db, &name).await?.unwrap_or(name);
    if name == me.name {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "that is you"));
    }
    let row: Option<(Uuid, String)> = sqlx::query_as("SELECT id, name FROM users WHERE name = $1 AND password_hash IS NOT NULL")
        .bind(&name)
        .fetch_optional(db)
        .await?;
    let (id, name) = row.ok_or_else(|| ApiError::new(StatusCode::FORBIDDEN, NOT_FRIENDS))?;
    Ok(Account { id, name })
}

struct LineRow {
    id: i64,
    from: String,
    text: String,
    at: i64,
    image: Option<String>,
    reply_to: Option<i64>,
    quote_from: Option<String>,
    quote_text: Option<String>,
    quote_avatar: Option<i64>,
    quote_image: Option<String>,
    reactions: Value,
    video: Option<String>,
    quote_video: Option<String>,
    mentions: Vec<String>,
    audio: Option<String>,
    quote_audio: Option<String>,
    call: Option<Value>,
    embed: Option<Value>,
    mascot: Option<String>,
    sealed: Option<Value>,
    notice: Option<String>,
    embed_hidden: bool,
}

impl<'r> sqlx::FromRow<'r, sqlx::postgres::PgRow> for LineRow {
    fn from_row(row: &'r sqlx::postgres::PgRow) -> Result<Self, sqlx::Error> {
        use sqlx::Row;
        Ok(LineRow {
            id: row.try_get(0)?,
            from: row.try_get(1)?,
            text: row.try_get(2)?,
            at: row.try_get(3)?,
            image: row.try_get(4)?,
            reply_to: row.try_get(5)?,
            quote_from: row.try_get(6)?,
            quote_text: row.try_get(7)?,
            quote_avatar: row.try_get(8)?,
            quote_image: row.try_get(9)?,
            reactions: row.try_get(10)?,
            video: row.try_get(11)?,
            quote_video: row.try_get(12)?,
            mentions: row.try_get(13)?,
            audio: row.try_get(14)?,
            quote_audio: row.try_get(15)?,
            call: row.try_get(16)?,
            embed: row.try_get(17)?,
            mascot: row.try_get(18)?,
            sealed: row.try_get(19)?,
            notice: row.try_get(20)?,
            embed_hidden: row.try_get(21)?,
        })
    }
}

const LINE_SELECT: &str = concat!(
    "SELECT d.id, f.name, d.text, (EXTRACT(EPOCH FROM d.sent_at) * 1000)::bigint, d.image,
                d.reply_to, qf.name, left(q.text, 120), (EXTRACT(EPOCH FROM qf.avatar_at))::bigint, q.image, ",
    reactions::dm_reactions_sql!(),
    ", d.video, q.video, d.mentions, d.audio, q.audio, d.call, CASE WHEN d.embed_hidden THEN NULL ELSE d.embed END, d.mascot, d.sealed, d.notice, d.embed_hidden
         FROM dms d JOIN users f ON f.id = d.from_id
         LEFT JOIN dms q ON q.id = d.reply_to
             AND LEAST(q.from_id, q.to_id) = LEAST(d.from_id, d.to_id) AND GREATEST(q.from_id, q.to_id) = GREATEST(d.from_id, d.to_id)
         LEFT JOIN users qf ON qf.id = q.from_id"
);

fn line_json(LineRow { id, from, text, at, image, reply_to, quote_from, quote_text, quote_avatar, quote_image, reactions, video, quote_video, mentions, audio, quote_audio, call, embed, mascot, sealed, notice, embed_hidden }: &LineRow) -> Value {
    let reply = reply_to.map(|reply_to| match quote_from {
        Some(quote_from) => quote_json(&(reply_to, quote_from.clone(), quote_text.clone().unwrap_or_default(), *quote_avatar, quote_image.clone(), quote_video.clone(), quote_audio.clone())),
        None => json!({ "id": reply_to, "gone": true }),
    });
    let mut line = json!({ "id": id, "from": from, "text": text, "at": at, "images": split_pictures(image.clone()), "reply": reply, "reactions": reactions });
    if let Some(video) = Video::parse(video.as_deref()) {
        line["video"] = json!(video);
    }
    if let Some(audio) = Audio::parse(audio.as_deref()) {
        line["audio"] = json!(audio);
    }
    if !mentions.is_empty() {
        line["mentions"] = json!(mentions);
    }
    if let Some(call) = call {
        line["call"] = call.clone();
    }
    if let Some(embed) = crate::unfurl::from_row(embed.clone(), false) {
        line["embed"] = json!(embed);
    }
    mascot_onto(&mut line, mascot.as_deref());
    if let Some(sealed) = sealed {
        line["sealed"] = sealed.clone();
        if *embed_hidden {
            line["embed_hidden"] = json!(true);
        }
    }
    if let Some(notice) = notice {
        line["notice"] = json!(notice);
    }
    line
}

fn pictures_in(line: &Value) -> Vec<&str> {
    line["images"].as_array().map(|all| all.iter().filter_map(Value::as_str).collect()).unwrap_or_default()
}

fn put_sizes(line: &mut Value, found: &crate::chat_images::Sizes) {
    let mine: crate::chat_images::Sizes = pictures_in(line).into_iter().filter_map(|id| found.get(id).map(|size| (id.to_owned(), *size))).collect();
    if !mine.is_empty() {
        line["sizes"] = json!(mine);
    }
}

async fn with_sizes(db: &PgPool, lines: &mut [Value]) {
    let ids: Vec<String> = lines.iter().flat_map(|line| pictures_in(line).into_iter().map(str::to_owned)).collect();
    if ids.is_empty() {
        return;
    }
    let found = crate::chat_images::sizes(db, &ids.iter().map(String::as_str).collect::<Vec<_>>()).await;
    for line in lines.iter_mut() {
        put_sizes(line, &found);
    }
}

fn mascot_onto(line: &mut Value, mascot: Option<&str>) {
    if let Some(mascot) = mascot {
        line["kind"] = json!(MASCOT_KIND);
        line["mascot"] = json!(mascot);
    }
}

type QuoteRow = (i64, String, String, Option<i64>, Option<String>, Option<String>, Option<String>);

fn quote_json((id, from, text, avatar, image, video, audio): &QuoteRow) -> Value {
    let mut quote = json!({ "id": id, "from": from, "text": text, "verified": true, "avatar": avatar, "images": split_pictures(image.clone()).len() });
    if video.is_some() {
        quote["video"] = json!(true);
    }
    if audio.is_some() {
        quote["audio"] = json!(true);
    }
    quote
}

async fn quote(db: &PgPool, a: Uuid, b: Uuid, id: i64) -> Result<Option<QuoteRow>, sqlx::Error> {
    sqlx::query_as(
        "SELECT q.id, f.name, left(q.text, 120), (EXTRACT(EPOCH FROM f.avatar_at))::bigint, q.image, q.video, q.audio
         FROM dms q JOIN users f ON f.id = q.from_id
         WHERE q.id = $3 AND LEAST(q.from_id, q.to_id) = LEAST($1, $2) AND GREATEST(q.from_id, q.to_id) = GREATEST($1, $2)",
    )
    .bind(a)
    .bind(b)
    .bind(id)
    .fetch_optional(db)
    .await
}

async fn pictures_exist(db: &PgPool, ids: &[String], who: Uuid) -> Result<(), ApiError> {
    for id in ids {
        match media::check(db, Kind::Image, id, Some(who)).await? {
            Ok(()) => {}
            Err(Refusal::Missing) => return Err(ApiError::new(StatusCode::BAD_REQUEST, "no such picture")),
            Err(Refusal::NotYours) => return Err(ApiError::new(StatusCode::BAD_REQUEST, NOT_YOUR_PICTURE)),
        }
    }
    Ok(())
}

#[derive(Deserialize, Default)]
pub(crate) struct BeforeQuery {
    before: Option<i64>,
}

pub(crate) async fn thread(State(s): State<AppState>, Name(name): Name, Me(me): Me, q: Result<Query<BeforeQuery>, QueryRejection>) -> ApiResult {
    let me = me.ok_or_else(not_logged_in)?;
    let Query(q) = q?;
    let other = peer(&s.db, &me, name).await?;
    let sql = format!(
        "{LINE_SELECT}
         WHERE LEAST(d.from_id, d.to_id) = LEAST($1, $2) AND GREATEST(d.from_id, d.to_id) = GREATEST($1, $2)
           AND ($3::bigint IS NULL OR d.id < $3)
         ORDER BY d.id DESC
         LIMIT $4"
    );
    let mut rows: Vec<LineRow> = sqlx::query_as(&sql).bind(me.id).bind(other.id).bind(q.before).bind(PAGE).fetch_all(&s.db).await?;
    rows.reverse();
    let friends = follows::friends(&s.db, me.id, other.id).await?;
    let mut lines: Vec<Value> = rows.iter().map(line_json).collect();
    with_sizes(&s.db, &mut lines).await;
    let mut out = json!({ "name": other.name, "friends": friends, "lines": lines });
    if shield::gate(&s, Some(me.clone()), s.shield.dms).is_ok() {
        let (on, by, at) = shield_of(&s.db, me.id, other.id).await?;
        let mine = shield::current_key(&s.db, me.id).await?.map(|(kid, _, _)| B64U.encode(kid));
        let theirs = if friends { shield::key_json(&s.db, other.id).await? } else { None };
        out["shield"] = json!({ "on": on, "by": by, "at": at });
        if shield_optin::on_for(&s, &me) {
            let pending = shield_optin::pending(&s.db, me.id, other.id).await?;
            out["shield"]["pending"] = shield_optin::pending_json(pending.as_ref());
            out["shield"]["optin"] = json!(true);
        }
        out["keys"] = json!({ "me": mine, "them": theirs });
    }
    Ok(Json(out))
}

pub(crate) async fn shield_of<'e, E: sqlx::PgExecutor<'e>>(db: E, a: Uuid, b: Uuid) -> Result<(bool, Option<String>, Option<i64>), sqlx::Error> {
    let row: Option<(bool, Option<String>, i64)> = sqlx::query_as(
        "SELECT d.enabled, u.name, (EXTRACT(EPOCH FROM d.changed_at) * 1000)::bigint
         FROM dm_shield d LEFT JOIN users u ON u.id = d.changed_by
         WHERE d.a = LEAST($1, $2) AND d.b = GREATEST($1, $2)",
    )
    .bind(a)
    .bind(b)
    .fetch_optional(db)
    .await?;
    Ok(match row {
        Some((on, by, at)) => (on, by, Some(at)),
        None => (false, None, None),
    })
}

async fn shield_on(s: &AppState, a: Uuid, b: Uuid) -> Result<bool, sqlx::Error> {
    if !s.shield.dms {
        return Ok(false);
    }
    Ok(shield_of(&s.db, a, b).await?.0)
}

const SHIELD_ON: &str = "the shield is on in this chat. turn it off to send unencrypted";
const PLAIN_KIND: &str = "plain";

#[derive(Deserialize)]
struct SearchQuery {
    q: String,
}

async fn search(State(s): State<AppState>, Name(name): Name, Me(me): Me, q: Result<Query<SearchQuery>, QueryRejection>) -> ApiResult {
    let me = me.ok_or_else(not_logged_in)?;
    let Query(q) = q?;
    let search = history::read_search(&q.q)?;
    if search.channel.is_some() {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "channel: is for a group's chat"));
    }
    let other = peer(&s.db, &me, name).await?;
    let from = match &search.from {
        Some(asked) => {
            let now = auth::renamed_to(&s.db, asked).await?.unwrap_or_else(|| asked.clone());
            match [&me, &other].into_iter().find(|a| a.name == now) {
                Some(who) => Some(who.id),
                None => return Ok(Json(json!({ "lines": [] }))),
            }
        }
        None => None,
    };
    let (sql, binds) = search_sql(&search, from);
    let mut query = sqlx::query_as::<_, LineRow>(&sql).bind(me.id).bind(other.id);
    for bind in binds {
        query = match bind {
            Bind::Text(text) => query.bind(text),
            Bind::Id(id) => query.bind(id),
            Bind::At(at) => query.bind(at),
        };
    }
    let rows: Vec<LineRow> = query.bind(SEARCH_LIMIT).fetch_all(&s.db).await?;
    let mut lines: Vec<Value> = rows.iter().map(line_json).collect();
    with_sizes(&s.db, &mut lines).await;
    Ok(Json(json!({ "lines": lines })))
}

fn search_sql(search: &Search, from: Option<Uuid>) -> (String, Vec<Bind>) {
    let mut binds: Vec<Bind> = Vec::new();
    let mut clauses: Vec<String> = vec!["d.sealed IS NULL".to_owned(), "d.notice IS NULL".to_owned()];
    let mut placeholder = |bind: Bind| {
        binds.push(bind);
        format!("${}", binds.len() + 2)
    };
    if !search.words.is_empty() {
        let words = placeholder(Bind::Text(search.words.clone()));
        clauses.push(format!("to_tsvector('simple', d.text) @@ websearch_to_tsquery('simple', {words})"));
    }
    if let Some(id) = from {
        let id = placeholder(Bind::Id(id));
        clauses.push(format!("d.from_id = {id}"));
    }
    if search.image {
        clauses.push("d.image IS NOT NULL".to_owned());
    }
    if search.link {
        let link = placeholder(Bind::Text(history::LINK.to_owned()));
        clauses.push(format!("d.text ~* {link}"));
    }
    if search.video {
        let link = placeholder(Bind::Text(history::LINK.to_owned()));
        let hosts = placeholder(Bind::Text(history::VIDEO_LINK.to_owned()));
        clauses.push(format!("(d.video IS NOT NULL OR (d.text ~* {link} AND d.text ~* {hosts}))"));
    }
    if let Some(at) = search.before {
        let at = placeholder(Bind::At(at));
        clauses.push(format!("d.sent_at < {at}"));
    }
    if let Some(at) = search.after {
        let at = placeholder(Bind::At(at));
        clauses.push(format!("d.sent_at >= {at}"));
    }
    let limit = binds.len() + 3;
    let mut sql = format!(
        "{LINE_SELECT}
         WHERE LEAST(d.from_id, d.to_id) = LEAST($1, $2) AND GREATEST(d.from_id, d.to_id) = GREATEST($1, $2)"
    );
    for clause in &clauses {
        sql.push_str(" AND ");
        sql.push_str(clause);
    }
    sql.push_str(&format!(" ORDER BY d.id DESC LIMIT ${limit}"));
    (sql, binds)
}

#[derive(Deserialize)]
struct TextBody {
    #[serde(default)]
    text: String,
    #[serde(default)]
    image: Option<String>,
    #[serde(default)]
    images: Vec<String>,
    #[serde(default)]
    video: Option<String>,
    #[serde(default)]
    audio: Option<String>,
    #[serde(default)]
    reply: Option<i64>,
    #[serde(default)]
    kind: Option<String>,
    #[serde(default)]
    mascot: Option<String>,
    #[serde(default)]
    sealed: Option<Value>,
    #[serde(default)]
    blobs: Option<Vec<String>>,
    #[serde(default, rename = "as")]
    wrote_as: Option<String>,
    #[serde(default)]
    viewing: Option<bool>,
    #[serde(default)]
    seen: Option<i64>,
}

fn asked_mascot(body: &TextBody) -> Result<Option<Mascot>, &'static str> {
    match body.kind.as_deref() {
        None | Some("text") | Some(PLAIN_KIND) if body.mascot.is_none() => Ok(None),
        None | Some("text") | Some(PLAIN_KIND) => Err(NO_SUCH_KIND),
        Some(MASCOT_KIND) => {
            let mascot = body.mascot.as_deref().and_then(Mascot::parse).ok_or(NO_SUCH_MASCOT)?;
            let alone = body.text.trim().is_empty() && body.image.is_none() && body.images.is_empty() && body.video.is_none() && body.audio.is_none() && body.reply.is_none();
            if alone {
                Ok(Some(mascot))
            } else {
                Err(MASCOT_ALONE)
            }
        }
        Some(_) => Err(NO_SUCH_KIND),
    }
}

fn sends_unsealed(kind: Option<&str>, media: bool) -> bool {
    kind == Some(PLAIN_KIND) && !media
}

pub(crate) async fn lock_pair(tx: &mut sqlx::Transaction<'_, sqlx::Postgres>, a: Uuid, b: Uuid) -> Result<(), sqlx::Error> {
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended(LEAST($1::text, $2::text) || GREATEST($1::text, $2::text), 0))")
        .bind(a)
        .bind(b)
        .execute(&mut **tx)
        .await?;
    Ok(())
}

async fn insert_mascot(db: &PgPool, from: Uuid, to: Uuid, mascot: Mascot) -> Result<Option<(i64, i64)>, sqlx::Error> {
    if !mascot.first_only() {
        let row: (i64, i64) = sqlx::query_as(
            "INSERT INTO dms (from_id, to_id, text, mascot) VALUES ($1, $2, $3, $4)
             RETURNING id, (EXTRACT(EPOCH FROM sent_at) * 1000)::bigint",
        )
        .bind(from)
        .bind(to)
        .bind(mascot.words())
        .bind(mascot.name())
        .fetch_one(db)
        .await?;
        return Ok(Some(row));
    }
    let mut tx = db.begin().await?;
    lock_pair(&mut tx, from, to).await?;
    let row: Option<(i64, i64)> = sqlx::query_as(
        "INSERT INTO dms (from_id, to_id, text, mascot)
         SELECT $1, $2, $3, $4
         WHERE NOT EXISTS (SELECT 1 FROM dms WHERE LEAST(from_id, to_id) = LEAST($1, $2) AND GREATEST(from_id, to_id) = GREATEST($1, $2))
         RETURNING id, (EXTRACT(EPOCH FROM sent_at) * 1000)::bigint",
    )
    .bind(from)
    .bind(to)
    .bind(mascot.words())
    .bind(mascot.name())
    .fetch_optional(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(row)
}

async fn mood_turn(redis: &crate::timings::Redis, name: &str) -> Result<(), ApiError> {
    let (n, ttl) = crate::ratelimit::hit(redis, &format!("rl:dmmood:name:{name}"), MOOD_WINDOW_SECS).await?;
    if n > MOODS_PER_WINDOW {
        return Err(ApiError::new(StatusCode::TOO_MANY_REQUESTS, MOOD_LIMIT).retry_after(if ttl > 0 { ttl } else { MOOD_WINDOW_SECS }));
    }
    Ok(())
}

async fn send_mascot(s: &AppState, me: &Account, name: String, mascot: Mascot, view: (Option<bool>, Option<i64>), saved: &Saved) -> Result<(StatusCode, Json<Value>), ApiError> {
    let other = peer(&s.db, me, name).await?;
    if !follows::friends(&s.db, me.id, other.id).await? {
        return Err(ApiError::new(StatusCode::FORBIDDEN, NOT_FRIENDS));
    }
    crate::auth::limit(s, &format!("rl:dm:name:{}", me.name), RATE_WINDOW_SECS, RATE_PER_MINUTE, "slow down").await?;
    if !mascot.first_only() {
        mood_turn(&s.redis, &me.name).await?;
    }
    let (id, at) = insert_mascot(&s.db, me.id, other.id, mascot).await?.ok_or_else(|| ApiError::new(StatusCode::CONFLICT, MASCOT_FIRST))?;
    saved.keep(&json!(id)).await;
    let text = mascot.words();
    let passed = read_viewed(&s.db, view, me.id, other.id, id).await;
    let early = notify::messaged_line(s, &other, me, id, text).await;
    let mut r = s.redis.clone();
    presence::publish_dm(&mut r, &me.name, &other.name, id, text, (&[], &Default::default()), (None, None), at, &me.id.to_string(), None, &[], None, Some(mascot.name())).await;
    tell_own_read(&mut r, me, &other, passed).await;
    tell_early_read(&s.db, &mut r, &other, me, early).await;
    log::info!("{}: dm to {} (a {} mascot)", me.name, other.name, mascot.name());
    let mut line = json!({ "id": id, "from": me.name, "to": other.name, "text": text, "at": at, "images": [], "reply": null });
    mascot_onto(&mut line, Some(mascot.name()));
    Ok((StatusCode::CREATED, Json(line)))
}

async fn send(State(s): State<AppState>, Name(name): Name, Me(me): Me, headers: HeaderMap, body: Result<Json<TextBody>, JsonRejection>) -> Result<(StatusCode, Json<Value>), ApiError> {
    let who = me.as_ref().map(|m| m.id);
    let key = send_once::key_of(who, "dm", send_once::header(&headers)?.as_deref());
    let (at, to) = (s.clone(), name.clone());
    let find = move |made| sent_dm(at.clone(), who, to.clone(), made);
    let sent = send_once::once(&s.redis, key, find, |saved| post_dm(s.clone(), name, me, body, saved)).await;
    if let (Ok(_), Some(id)) = (&sent, who) {
        crate::ip_bans::seen(&s.db, &s.redis, id, &crate::auth::client_ip(&headers));
    }
    sent
}

async fn sent_dm(s: AppState, me: Option<Uuid>, name: String, made: Value) -> Result<Option<(StatusCode, Json<Value>)>, ApiError> {
    let row: Option<LineRow> = sqlx::query_as(&format!("{LINE_SELECT} WHERE d.id = $1 AND d.from_id = $2")).bind(made.as_i64()).bind(me).fetch_optional(&s.db).await?;
    let Some(row) = row else { return Ok(None) };
    let mut line = [line_json(&row)];
    with_sizes(&s.db, &mut line).await;
    let [mut line] = line;
    line["to"] = json!(name);
    Ok(Some((StatusCode::CREATED, Json(line))))
}

async fn post_dm(s: AppState, name: String, me: Option<Account>, body: Result<Json<TextBody>, JsonRejection>, saved: Saved) -> Result<(StatusCode, Json<Value>), ApiError> {
    let me = me.ok_or_else(not_logged_in)?;
    let Json(body) = body?;
    auth::same_writer(&s.db, &me, body.wrote_as.as_deref()).await?;
    if body.kind.as_deref() == Some("sealed") {
        return send_sealed(&s, me, name, body, &saved).await;
    }
    if let Some(mascot) = asked_mascot(&body).map_err(|why| ApiError::new(StatusCode::BAD_REQUEST, why))? {
        return send_mascot(&s, &me, name, mascot, (body.viewing, body.seen), &saved).await;
    }
    let text = clean_lines(&body.text);
    let images = picture_ids(body.image, body.images).map_err(|why| ApiError::new(StatusCode::BAD_REQUEST, why))?;
    let video = video_id(body.video).map_err(|why| ApiError::new(StatusCode::BAD_REQUEST, why))?;
    let audio = audio_id(body.audio).map_err(|why| ApiError::new(StatusCode::BAD_REQUEST, why))?;
    if text.is_empty() && images.is_empty() && video.is_none() && audio.is_none() {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "nothing to say"));
    }
    if emotes::shown_chars(&text) > MAX_TEXT_CHARS || text.chars().count() > emotes::max_raw_chars(MAX_TEXT_CHARS) {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "too long"));
    }
    let other = peer(&s.db, &me, name).await?;
    if !follows::friends(&s.db, me.id, other.id).await? {
        return Err(ApiError::new(StatusCode::FORBIDDEN, NOT_FRIENDS));
    }
    let unsealed = sends_unsealed(body.kind.as_deref(), !images.is_empty() || video.is_some() || audio.is_some());
    if !unsealed && shield_on(&s, me.id, other.id).await? {
        return Err(ApiError::new(StatusCode::CONFLICT, SHIELD_ON));
    }
    crate::auth::limit(&s, &format!("rl:dm:name:{}", me.name), RATE_WINDOW_SECS, RATE_PER_MINUTE, "slow down").await?;
    let text = emotes::settle(&s.db, Some(me.id), &text, None).await;
    let mentions = crate::mentions::resolve(&s.db, &text).await;
    pictures_exist(&s.db, &images, me.id).await?;
    let video = match video {
        Some(id) => {
            match media::check(&s.db, Kind::Video, &id, Some(me.id)).await? {
                Ok(()) => {}
                Err(Refusal::Missing) => return Err(ApiError::new(StatusCode::BAD_REQUEST, "no such video")),
                Err(Refusal::NotYours) => return Err(ApiError::new(StatusCode::BAD_REQUEST, NOT_YOUR_VIDEO)),
            }
            match chat_videos::video_of(&s.db, &id).await? {
                Some(video) => Some(video),
                None => return Err(ApiError::new(StatusCode::BAD_REQUEST, "no such video")),
            }
        }
        None => None,
    };
    let audio = match audio_of(&s.db, audio.as_deref(), Some(me.id)).await {
        Ok(audio) => audio,
        Err(AudioRefusal::Words(words)) => return Err(ApiError::new(StatusCode::BAD_REQUEST, words)),
        Err(AudioRefusal::Db(e)) => return Err(e.into()),
    };
    {
        let mut all: Vec<&str> = images.iter().map(String::as_str).collect();
        if let Some(video) = &video {
            all.push(&video.poster);
        }
        if let Err(why) = crate::moderate::may_post(&s.db, &all, crate::moderate::PlaceKind::Dm).await? {
            return Err(ApiError::new(StatusCode::UNPROCESSABLE_ENTITY, why));
        }
    }
    let reply = match body.reply {
        Some(id) => Some(quote(&s.db, me.id, other.id, id).await?.ok_or_else(|| ApiError::new(StatusCode::BAD_REQUEST, NO_SUCH_LINE))?),
        None => None,
    };
    let reply = reply.as_ref().map(quote_json);
    crate::chat::mark_posted(&s.db, &Place::dm(me.id, other.id), &images, video.as_ref(), audio.as_ref()).await?;
    let image = if images.is_empty() { None } else { Some(images.join(",")) };
    let (id, at) = insert(&s.db, me.id, other.id, &text, image.as_deref(), body.reply, (video.as_ref(), audio.as_ref()), &mentions).await?;
    saved.keep(&json!(id)).await;
    let passed = read_viewed(&s.db, (body.viewing, body.seen), me.id, other.id, id).await;
    let early = notify::messaged_line(&s, &other, &me, id, &text).await;
    let sizes = if images.is_empty() { Default::default() } else { crate::chat_images::sizes(&s.db, &images.iter().map(String::as_str).collect::<Vec<_>>()).await };
    let mut r = s.redis.clone();
    presence::publish_dm(&mut r, &me.name, &other.name, id, &text, (&images, &sizes), (video.as_ref(), audio.as_ref()), at, &me.id.to_string(), reply.as_ref(), &mentions, None, None).await;
    tell_own_read(&mut r, &me, &other, passed).await;
    tell_early_read(&s.db, &mut r, &other, &me, early).await;
    if let Some(url) = crate::unfurl::wanted(&text) {
        crate::unfurl::enqueue(&mut r, &crate::unfurl::Job::Dm { id, from: me.id, to: other.id, url, at: crate::unfurl::now_ms() }).await;
    }
    log::info!(
        "{}: dm to {} ({} chars, {} pictures{}{})",
        me.name,
        other.name,
        text.chars().count(),
        images.len(),
        if video.is_some() { ", a video" } else { "" },
        if audio.is_some() { ", a voice message" } else { "" }
    );
    let mut line = json!({ "id": id, "from": me.name, "to": other.name, "text": text, "at": at, "images": images, "reply": reply });
    if let Some(video) = &video {
        line["video"] = json!(video);
    }
    if let Some(audio) = &audio {
        line["audio"] = json!(audio);
    }
    if !mentions.is_empty() {
        line["mentions"] = json!(mentions);
    }
    put_sizes(&mut line, &sizes);
    Ok((StatusCode::CREATED, Json(line)))
}

#[allow(clippy::too_many_arguments)]
async fn insert(db: &PgPool, from: Uuid, to: Uuid, text: &str, image: Option<&str>, reply: Option<i64>, (video, audio): (Option<&Video>, Option<&Audio>), mentions: &[String]) -> Result<(i64, i64), sqlx::Error> {
    sqlx::query_as(
        "INSERT INTO dms (from_id, to_id, text, image, reply_to, video, mentions, audio) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         RETURNING id, (EXTRACT(EPOCH FROM sent_at) * 1000)::bigint",
    )
    .bind(from)
    .bind(to)
    .bind(text)
    .bind(image)
    .bind(reply)
    .bind(video.map(Video::stored))
    .bind(mentions)
    .bind(audio.map(Audio::stored))
    .fetch_one(db)
    .await
}

pub(crate) async fn call_line(s: &AppState, caller: &Account, callee: &Account, text: &str, call: &Value) -> Result<(), ApiError> {
    let (id, at): (i64, i64) = sqlx::query_as(
        "INSERT INTO dms (from_id, to_id, text, call) VALUES ($1, $2, $3, $4)
         RETURNING id, (EXTRACT(EPOCH FROM sent_at) * 1000)::bigint",
    )
    .bind(caller.id)
    .bind(callee.id)
    .bind(text)
    .bind(call)
    .fetch_one(&s.db)
    .await?;
    let mut r = s.redis.clone();
    presence::publish_dm(&mut r, &caller.name, &callee.name, id, text, (&[], &Default::default()), (None, None), at, &caller.id.to_string(), None, &[], Some(call), None).await;
    Ok(())
}

#[derive(Deserialize)]
struct ReactBody {
    id: i64,
    emoji: String,
    on: bool,
    #[serde(default, rename = "as")]
    wrote_as: Option<String>,
}

const REACT_PER_MINUTE: i64 = 120;

async fn react(State(s): State<AppState>, Name(name): Name, Me(me): Me, body: Result<Json<ReactBody>, JsonRejection>) -> ApiResult {
    let me = me.ok_or_else(not_logged_in)?;
    let Json(body) = body?;
    auth::same_writer(&s.db, &me, body.wrote_as.as_deref()).await?;
    let Some(emoji) = reactions::shaped(&body.emoji) else {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, reactions::NOT_A_REACTION));
    };
    let other = peer(&s.db, &me, name).await?;
    if !follows::friends(&s.db, me.id, other.id).await? {
        return Err(ApiError::new(StatusCode::FORBIDDEN, NOT_FRIENDS));
    }
    crate::auth::limit(&s, &format!("rl:dmreact:name:{}", me.name), RATE_WINDOW_SECS, REACT_PER_MINUTE, "slow down").await?;
    if quote(&s.db, me.id, other.id, body.id).await?.is_none() {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, NO_SUCH_LINE));
    }
    if body.on && !reactions::may_put(&s.db, me.id, &emoji, None).await? {
        return Err(ApiError::new(StatusCode::FORBIDDEN, reactions::NOT_YOURS));
    }
    match reactions::set_dm(&s.db, body.id, me.id, &emoji, body.on).await? {
        reactions::Set::Changed => {
            let mut r = s.redis.clone();
            presence::publish_dm_react(&mut r, &me.name, &other.name, body.id, &emoji, body.on).await;
        }
        reactions::Set::Same => {}
        reactions::Set::TooMany => return Err(ApiError::new(StatusCode::BAD_REQUEST, reactions::TOO_MANY)),
    }
    let now: Value = crate::db_pool::follow_up(|| {
        sqlx::query_scalar(concat!("SELECT ", reactions::dm_reactions_sql!(), " FROM dms d WHERE d.id = $1"))
            .bind(body.id)
            .fetch_optional(&s.db)
    })
    .await?
    .ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, NO_SUCH_LINE))?;
    Ok(Json(json!({ "id": body.id, "reactions": now })))
}

async fn hide_embed(State(s): State<AppState>, Name(name): Name, Me(me): Me, body: Result<Json<IdBody>, JsonRejection>) -> Result<StatusCode, ApiError> {
    let me = me.ok_or_else(not_logged_in)?;
    let Json(body) = body?;
    let other = peer(&s.db, &me, name).await?;
    let hid = sqlx::query("UPDATE dms SET embed_hidden = true, embed = NULL WHERE id = $1 AND from_id = $2 AND to_id = $3")
        .bind(body.id)
        .bind(me.id)
        .bind(other.id)
        .execute(&s.db)
        .await?;
    if hid.rows_affected() == 0 {
        let theirs: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM dms WHERE id = $1 AND from_id = $2 AND to_id = $3)")
            .bind(body.id)
            .bind(other.id)
            .bind(me.id)
            .fetch_one(&s.db)
            .await?;
        return Err(if theirs { ApiError::new(StatusCode::FORBIDDEN, "only who sent it hides its embed") } else { ApiError::new(StatusCode::NOT_FOUND, NO_SUCH_LINE) });
    }
    crate::unfurl::publish_dm(&mut s.redis.clone(), &me.name, &other.name, body.id, None).await;
    Ok(StatusCode::NO_CONTENT)
}

pub(crate) const NOT_YOUR_LINE: &str = "only who sent it deletes it";

#[derive(Debug, Default, PartialEq)]
struct Unsaid {
    pictures: Vec<String>,
    audio: Vec<String>,
    blobs: Vec<Uuid>,
}

async fn unsay(db: &PgPool, r: &mut crate::timings::Redis, me: &Account, other: &Account, id: i64) -> Result<Unsaid, ApiError> {
    let mut tx = db.begin().await?;
    sqlx::query("SELECT 1 FROM dms WHERE id = $1 AND from_id = $2 AND to_id = $3 FOR UPDATE").bind(id).bind(me.id).bind(other.id).execute(&mut *tx).await?;
    let told = notify::drop_dms(&mut tx, other.id, me.id, &[id]).await?;
    let gone: Option<(Option<String>, Option<String>, Option<String>, Vec<Uuid>)> = sqlx::query_as(
        "WITH gone AS (DELETE FROM dms WHERE id = $1 AND from_id = $2 AND to_id = $3 RETURNING id, image, video, audio),
              blobs AS (DELETE FROM shield_blobs WHERE dm_id IN (SELECT id FROM gone) RETURNING id)
         SELECT image, video, audio, ARRAY(SELECT id FROM blobs) FROM gone",
    )
        .bind(id)
        .bind(me.id)
        .bind(other.id)
        .fetch_optional(&mut *tx)
        .await?;
    let Some((image, video, audio, blobs)) = gone else {
        tx.rollback().await?;
        let theirs: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM dms WHERE id = $1 AND from_id = $2 AND to_id = $3)")
            .bind(id)
            .bind(other.id)
            .bind(me.id)
            .fetch_one(db)
            .await?;
        return Err(if theirs { ApiError::new(StatusCode::FORBIDDEN, NOT_YOUR_LINE) } else { ApiError::new(StatusCode::NOT_FOUND, NO_SUCH_LINE) });
    };
    tx.commit().await?;
    if let Err(e) = notify::dm_unsaid(db, other.id, me.id).await {
        log::warn!("{}: clear the dm notice to {}: {e}", me.name, other.name);
    }
    notify::tell_gone(r, &told).await;
    presence::publish_dm_delete(r, &me.name, &other.name, id).await;
    let mut pictures = split_pictures(image);
    if let Some(video) = Video::parse(video.as_deref()) {
        pictures.push(video.poster);
    }
    Ok(Unsaid { pictures, audio: Audio::parse(audio.as_deref()).map(|a| a.id).into_iter().collect(), blobs })
}

const PICTURES_ONLY_HERE: &str = "WITH asked AS (SELECT unnest($1::uuid[]) AS id),
     words AS (SELECT array_agg(id::text) AS ids FROM asked),
     used AS MATERIALIZED (
        SELECT btrim(u) AS id FROM words, dms d CROSS JOIN LATERAL unnest(string_to_array(d.image, ',')) u
         WHERE d.image IS NOT NULL AND btrim(u) = ANY(words.ids)
        UNION SELECT btrim(split_part(d.video, ',', 2)) FROM words, dms d
         WHERE d.video IS NOT NULL AND btrim(split_part(d.video, ',', 2)) = ANY(words.ids)
        UNION SELECT btrim(u) FROM words, chat_lines l CROSS JOIN LATERAL unnest(string_to_array(l.image, ',')) u
         WHERE l.image IS NOT NULL AND btrim(u) = ANY(words.ids)
        UNION SELECT btrim(split_part(l.video, ',', 2)) FROM words, chat_lines l
         WHERE l.video IS NOT NULL AND btrim(split_part(l.video, ',', 2)) = ANY(words.ids)
        UNION SELECT image_id::text FROM board_posts WHERE image_id = ANY($1::uuid[])
        UNION SELECT image_id::text FROM board_post_images WHERE image_id = ANY($1::uuid[])
        UNION SELECT poster::text FROM board_post_files WHERE poster = ANY($1::uuid[])
        UNION SELECT thumb_image_id::text FROM board_threads WHERE thumb_image_id = ANY($1::uuid[])
        UNION SELECT v.poster::text FROM chat_videos v JOIN board_post_files f ON f.video_id = v.id WHERE v.poster = ANY($1::uuid[])
     )
     SELECT c.id, c.mime, c.posted_kind FROM chat_images c JOIN asked USING (id)
      WHERE c.posted_kind = 'dm'
        AND LEAST(c.posted_dm_a, c.posted_dm_b) = LEAST($2::uuid, $3::uuid) AND GREATEST(c.posted_dm_a, c.posted_dm_b) = GREATEST($2::uuid, $3::uuid)
        AND NOT EXISTS (SELECT 1 FROM used WHERE used.id = c.id::text)";

const AUDIO_ONLY_HERE: &str = "WITH asked AS (SELECT unnest($1::uuid[]) AS id),
     words AS (SELECT array_agg(id::text) AS ids FROM asked),
     used AS MATERIALIZED (
        SELECT btrim(split_part(d.audio, ',', 1)) AS id FROM words, dms d
         WHERE d.audio IS NOT NULL AND btrim(split_part(d.audio, ',', 1)) = ANY(words.ids)
        UNION SELECT btrim(split_part(l.audio, ',', 1)) FROM words, chat_lines l
         WHERE l.audio IS NOT NULL AND btrim(split_part(l.audio, ',', 1)) = ANY(words.ids)
        UNION SELECT audio_id::text FROM board_posts WHERE audio_id = ANY($1::uuid[])
     )
     SELECT c.id, c.mime, c.posted_kind FROM chat_audio c JOIN asked USING (id)
      WHERE c.posted_kind = 'dm'
        AND LEAST(c.posted_dm_a, c.posted_dm_b) = LEAST($2::uuid, $3::uuid) AND GREATEST(c.posted_dm_a, c.posted_dm_b) = GREATEST($2::uuid, $3::uuid)
        AND NOT EXISTS (SELECT 1 FROM used WHERE used.id = c.id::text)";

fn uuids_of(raw: &[String]) -> Vec<Uuid> {
    let mut ids: Vec<Uuid> = raw.iter().filter_map(|id| Uuid::parse_str(id.trim()).ok()).collect();
    ids.sort_unstable();
    ids.dedup();
    ids
}

async fn only_here(db: &PgPool, sql: &str, raw: &[String], pair: (Uuid, Uuid)) -> Result<Vec<(Uuid, String, Option<String>)>, sqlx::Error> {
    let ids = uuids_of(raw);
    if ids.is_empty() {
        return Ok(Vec::new());
    }
    sqlx::query_as(sql).bind(&ids).bind(pair.0).bind(pair.1).fetch_all(db).await
}

async fn let_go(s: &AppState, me: &Account, other: &Account, unsaid: Unsaid) {
    crate::shield_media::forget(s, &unsaid.blobs).await;
    match only_here(&s.db, PICTURES_ONLY_HERE, &unsaid.pictures, (me.id, other.id)).await {
        Ok(pictures) => {
            for (id, mime, _) in pictures {
                if let Err(e) = crate::chat_images::remove(s, me, id, &mime).await {
                    log::warn!("{}: let go of dm picture {id}: {}", me.name, e.message());
                }
            }
        }
        Err(e) => log::warn!("{}: let go of {} dm pictures: {e}", me.name, unsaid.pictures.len()),
    }
    match only_here(&s.db, AUDIO_ONLY_HERE, &unsaid.audio, (me.id, other.id)).await {
        Ok(audio) => {
            for (id, mime, posted) in audio {
                if let Err(e) = crate::chat_audio::remove(s, me, id, &mime, posted.as_deref()).await {
                    log::warn!("{}: let go of dm voice message {id}: {}", me.name, e.message());
                }
            }
        }
        Err(e) => log::warn!("{}: let go of {} dm voice messages: {e}", me.name, unsaid.audio.len()),
    }
}

async fn delete(State(s): State<AppState>, Name(name): Name, Me(me): Me, body: Result<Json<IdBody>, JsonRejection>) -> Result<StatusCode, ApiError> {
    let me = me.ok_or_else(not_logged_in)?;
    let Json(body) = body?;
    let other = peer(&s.db, &me, name).await?;
    crate::auth::limit(&s, &format!("rl:dmdelete:name:{}", me.name), RATE_WINDOW_SECS, RATE_PER_MINUTE, "slow down").await?;
    let mut r = s.redis.clone();
    let unsaid = unsay(&s.db, &mut r, &me, &other, body.id).await?;
    log::info!("{}: deleted dm {} to {}", me.name, body.id, other.name);
    let_go(&s, &me, &other, unsaid).await;
    Ok(StatusCode::NO_CONTENT)
}

const PURGE_BATCH: i64 = 500;
const DMPURGE_PER_HOUR: i64 = 5;

async fn unsay_plaintext(db: &PgPool, r: &mut crate::timings::Redis, me: &Account, other: &Account) -> Result<(Vec<i64>, Unsaid), ApiError> {
    let mut tx = db.begin().await?;
    let picked: Vec<i64> = sqlx::query_scalar(
        "SELECT id FROM dms WHERE from_id = $1 AND to_id = $2 AND sealed IS NULL AND notice IS NULL AND call IS NULL ORDER BY id LIMIT $3 FOR UPDATE",
    )
    .bind(me.id)
    .bind(other.id)
    .bind(PURGE_BATCH)
    .fetch_all(&mut *tx)
    .await?;
    if picked.is_empty() {
        tx.rollback().await?;
        return Ok((Vec::new(), Unsaid::default()));
    }
    let told = notify::drop_dms(&mut tx, other.id, me.id, &picked).await?;
    let gone: Vec<(i64, Option<String>, Option<String>, Option<String>)> =
        sqlx::query_as("DELETE FROM dms WHERE id = ANY($1) RETURNING id, image, video, audio").bind(&picked).fetch_all(&mut *tx).await?;
    tx.commit().await?;
    if let Err(e) = notify::dm_unsaid(db, other.id, me.id).await {
        log::warn!("{}: clear the dm notice to {}: {e}", me.name, other.name);
    }
    let mut ids = Vec::with_capacity(gone.len());
    let mut unsaid = Unsaid::default();
    for (id, image, video, audio) in gone {
        ids.push(id);
        unsaid.pictures.extend(split_pictures(image));
        if let Some(video) = Video::parse(video.as_deref()) {
            unsaid.pictures.push(video.poster);
        }
        if let Some(audio) = Audio::parse(audio.as_deref()) {
            unsaid.audio.push(audio.id);
        }
    }
    ids.sort_unstable();
    notify::tell_gone(r, &told).await;
    presence::publish_dm_delete_many(r, &me.name, &other.name, &ids).await;
    Ok((ids, unsaid))
}

async fn delete_plaintext(State(s): State<AppState>, Name(name): Name, Me(me): Me) -> ApiResult {
    let me = shield::gate(&s, me, s.shield.dms)?;
    let other = peer(&s.db, &me, name).await?;
    crate::auth::limit(&s, &format!("rl:dmpurge:{}", me.id), HOUR_SECS, DMPURGE_PER_HOUR, "slow down").await?;
    let mut r = s.redis.clone();
    let mut deleted = 0;
    loop {
        let (ids, unsaid) = unsay_plaintext(&s.db, &mut r, &me, &other).await?;
        deleted += ids.len();
        let last = (ids.len() as i64) < PURGE_BATCH;
        let_go(&s, &me, &other, unsaid).await;
        if last {
            break;
        }
    }
    log::info!("{}: deleted {deleted} plaintext dms to {}", me.name, other.name);
    Ok(Json(json!({ "deleted": deleted })))
}

async fn read_own(db: &PgPool, me: Uuid, peer: Uuid, id: i64) -> Option<i64> {
    match crate::db_pool::follow_up(|| mark_read(db, me, peer, id)).await {
        Ok(passed) => (passed == Some(true)).then_some(id),
        Err(e) => {
            log::warn!("dm {id}: the sender's read mark: {e}");
            None
        }
    }
}

async fn read_viewed(db: &PgPool, (viewing, seen): (Option<bool>, Option<i64>), me: Uuid, peer: Uuid, id: i64) -> Option<i64> {
    let upto = seen.unwrap_or(id).min(id);
    if viewing == Some(false) || upto <= 0 {
        return None;
    }
    read_own(db, me, peer, upto).await
}

async fn tell_own_read(r: &mut crate::timings::Redis, me: &Account, other: &Account, passed: Option<i64>) {
    if let Some(id) = passed {
        presence::publish_dm_read(r, &me.name, &other.name, &other.id.to_string(), id).await;
    }
}

async fn read_so_far(db: &PgPool, reader: Uuid, peer: Uuid) -> Result<Option<i64>, sqlx::Error> {
    sqlx::query_scalar(
        "SELECT LEAST(r.last_read_id, d.newest) FROM dm_reads r
         CROSS JOIN (SELECT max(id) AS newest FROM dms WHERE from_id = $2 AND to_id = $1) d
         WHERE r.reader_id = $1 AND r.peer_id = $2 AND d.newest IS NOT NULL",
    )
    .bind(reader)
    .bind(peer)
    .fetch_optional(db)
    .await
}

async fn tell_early_read(db: &PgPool, r: &mut crate::timings::Redis, reader: &Account, peer: &Account, early: bool) {
    if !early {
        return;
    }
    match crate::db_pool::follow_up(|| read_so_far(db, reader.id, peer.id)).await {
        Ok(upto) => tell_own_read(r, reader, peer, upto).await,
        Err(e) => log::warn!("dms: how far {} has read {}: {e}", reader.name, peer.name),
    }
}

async fn mark_read(db: &PgPool, reader: Uuid, peer: Uuid, id: i64) -> Result<Option<bool>, sqlx::Error> {
    let passed: Option<bool> = sqlx::query_scalar(
        "INSERT INTO dm_reads (reader_id, peer_id, last_read_id) VALUES ($1, $2, $3)
         ON CONFLICT (reader_id, peer_id) DO UPDATE SET last_read_id = EXCLUDED.last_read_id, read_at = now()
         WHERE dm_reads.last_read_id < EXCLUDED.last_read_id
         RETURNING EXISTS (
            SELECT 1 FROM dms un WHERE un.from_id = $2 AND un.to_id = $1 AND un.id <= $3
              AND un.id > COALESCE((SELECT r.last_read_id FROM dm_reads r WHERE r.reader_id = $1 AND r.peer_id = $2), 0)
         )",
    )
    .bind(reader)
    .bind(peer)
    .bind(id)
    .fetch_optional(db)
    .await?;
    let cleared = crate::db_pool::follow_up(|| notify::dm_seen(db, reader, peer)).await?;
    Ok(passed.or(cleared.then_some(false)))
}

async fn read_upto(db: &PgPool, reader: Uuid, peer: Uuid, id: i64) -> Result<Option<i64>, sqlx::Error> {
    let newest: Option<i64> = sqlx::query_scalar("SELECT max(id) FROM dms WHERE from_id = $1 AND to_id = $2").bind(peer).bind(reader).fetch_one(db).await?;
    let Some(upto) = newest.map(|n| n.min(id)) else {
        return Ok(None);
    };
    Ok(mark_read(db, reader, peer, upto).await?.map(|_| upto))
}

#[derive(Deserialize)]
struct IdBody {
    id: i64,
}

async fn read(State(s): State<AppState>, Name(name): Name, Me(me): Me, body: Result<Json<IdBody>, JsonRejection>) -> Result<StatusCode, ApiError> {
    let me = me.ok_or_else(not_logged_in)?;
    let Json(body) = body?;
    let other = peer(&s.db, &me, name).await?;
    if let Some(upto) = read_upto(&s.db, me.id, other.id, body.id).await? {
        let mut r = s.redis.clone();
        presence::publish_dm_read(&mut r, &me.name, &other.name, &other.id.to_string(), upto).await;
    }
    Ok(StatusCode::NO_CONTENT)
}

type ThreadRow = (Uuid, String, bool, Option<i64>, String, String, i64, String, String, i64, i64, Option<String>, Option<String>, Vec<String>, Option<String>, Option<String>);

struct PagedThread(ThreadRow, bool);

impl<'r> sqlx::FromRow<'r, sqlx::postgres::PgRow> for PagedThread {
    fn from_row(row: &'r sqlx::postgres::PgRow) -> Result<Self, sqlx::Error> {
        use sqlx::Row;
        Ok(PagedThread(ThreadRow::from_row(row)?, row.try_get(16)?))
    }
}

async fn list(State(s): State<AppState>, Me(me): Me) -> ApiResult {
    let me = me.ok_or_else(not_logged_in)?;
    let rows: Vec<PagedThread> = sqlx::query_as(concat!(
        "WITH mine AS (
            SELECT CASE WHEN from_id = $1 THEN to_id ELSE from_id END AS peer_id, max(id) AS last_id
            FROM dms WHERE from_id = $1 OR to_id = $1
            GROUP BY 1
         )
         SELECT u.id, u.name, u.password_hash IS NOT NULL, (EXTRACT(EPOCH FROM u.avatar_at))::bigint, u.bio, u.status,
                d.id, f.name, d.text, (EXTRACT(EPOCH FROM d.sent_at) * 1000)::bigint,
                (SELECT count(*) FROM dms un
                  WHERE un.from_id = m.peer_id AND un.to_id = $1
                    AND un.id > COALESCE((SELECT r.last_read_id FROM dm_reads r WHERE r.reader_id = $1 AND r.peer_id = m.peer_id), 0)),
                d.image, d.video, d.mentions, d.audio, d.mascot, ",
        crate::about_blocks::has_page_sql!("u"),
        " FROM mine m
         JOIN users u ON u.id = m.peer_id
         JOIN dms d ON d.id = m.last_id
         JOIN users f ON f.id = d.from_id
         ORDER BY d.id DESC
         LIMIT $2",
    ))
    .bind(me.id)
    .bind(THREADS)
    .fetch_all(&s.db)
    .await?;
    let people: Vec<_> = rows.iter().map(|r| follows::choice(&r.0 .1, &r.0 .5)).collect();
    let words = follows::words(&s, &people).await?;
    let gated = shield::gate(&s, Some(me.clone()), s.shield.dms).is_ok();
    let (shielded, marks) = if gated { thread_marks(&s.db, me.id, &rows.iter().map(|r| r.0 .6).collect::<Vec<_>>()).await? } else { Default::default() };
    let out = rows.iter().map(|PagedThread((peer, name, verified, avatar, bio, _, id, from, text, at, unread, image, video, mentions, audio, mascot), has_page)| {
        let word = words.get(name).copied().unwrap_or(Presence::Offline);
        let mut last = json!({ "id": id, "from": from, "text": text, "at": at, "images": split_pictures(image.clone()), "video": Video::parse(video.as_deref()), "audio": Audio::parse(audio.as_deref()) });
        if !mentions.is_empty() {
            last["mentions"] = json!(mentions);
        }
        mascot_onto(&mut last, mascot.as_deref());
        if let Some((sealed, notice)) = marks.get(id) {
            last["text"] = json!("");
            if *sealed {
                last["sealed"] = json!(true);
            }
            if let Some(notice) = notice {
                last["notice"] = json!(notice);
            }
        }
        let mut thread = json!({
            "id": peer.to_string(),
            "name": name, "verified": verified, "avatar": avatar, "bio": bio, "presence": word,
            "last": last, "unread": unread, "has_page": has_page,
        });
        if gated {
            thread["shield_on"] = json!(shielded.contains(peer));
        }
        thread
    });
    Ok(Json(Value::Array(out.collect())))
}

type Marks = (std::collections::HashSet<Uuid>, std::collections::HashMap<i64, (bool, Option<String>)>);

async fn thread_marks(db: &PgPool, me: Uuid, last_ids: &[i64]) -> Result<Marks, sqlx::Error> {
    let shielded: Vec<Uuid> = sqlx::query_scalar("SELECT CASE WHEN a = $1 THEN b ELSE a END FROM dm_shield WHERE (a = $1 OR b = $1) AND enabled")
        .bind(me)
        .fetch_all(db)
        .await?;
    let marks: Vec<(i64, bool, Option<String>)> = sqlx::query_as("SELECT id, sealed IS NOT NULL, notice FROM dms WHERE id = ANY($1) AND (sealed IS NOT NULL OR notice IS NOT NULL)")
        .bind(last_ids)
        .fetch_all(db)
        .await?;
    Ok((shielded.into_iter().collect(), marks.into_iter().map(|(id, sealed, notice)| (id, (sealed, notice))).collect()))
}

#[derive(Deserialize)]
pub(crate) struct ShieldBody {
    on: bool,
    sealed: Value,
    #[serde(default)]
    viewing: Option<bool>,
    #[serde(default)]
    seen: Option<i64>,
}

pub(crate) const DMSHIELD_PER_HOUR: i64 = 30;
pub(crate) const HOUR_SECS: i64 = 60 * 60;
const NUDGE_SECS: i64 = 24 * 60 * 60;
const SHIELD_FIRST: &str = "turn the shield on first";
const NUDGE_WORDS: &str = "wants to chat privately";

pub(crate) async fn friend_of(s: &AppState, me: &Account, name: String) -> Result<Account, ApiError> {
    let other = peer(&s.db, me, name).await?;
    if !follows::friends(&s.db, me.id, other.id).await? {
        return Err(ApiError::new(StatusCode::FORBIDDEN, NOT_FRIENDS));
    }
    Ok(other)
}

fn checked_env(raw: &Value, me: Uuid, other: Uuid, mine: &shield::CurrentKey, theirs: &shield::CurrentKey) -> Result<Option<[u8; 16]>, ApiError> {
    match shield::check_env(raw, me, other, &mine.0, &theirs.0, &mine.2) {
        Ok(mid) => Ok(Some(mid)),
        Err(shield::EnvRefusal::KeysChanged) => Ok(None),
        Err(why) => Err(why.into_error()),
    }
}

pub(crate) async fn insert_sealed<'e, E: sqlx::PgExecutor<'e>>(ex: E, from: Uuid, to: Uuid, env: &Value, mid: &[u8], notice: Option<&str>) -> Result<(i64, i64), ApiError> {
    let row: Result<(i64, i64), sqlx::Error> = sqlx::query_as(
        "INSERT INTO dms (from_id, to_id, text, sealed, sealed_v, sealed_mid, notice) VALUES ($1, $2, '', $3, 1, $4, $5)
         RETURNING id, (EXTRACT(EPOCH FROM sent_at) * 1000)::bigint",
    )
    .bind(from)
    .bind(to)
    .bind(env)
    .bind(mid)
    .bind(notice)
    .fetch_one(ex)
    .await;
    match row {
        Ok(row) => Ok(row),
        Err(e) if crate::unique_violation(&e) => Err(ApiError::new(StatusCode::CONFLICT, "already sent")),
        Err(e) => Err(e.into()),
    }
}

async fn send_sealed(s: &AppState, me: Account, name: String, body: TextBody, saved: &Saved) -> Result<(StatusCode, Json<Value>), ApiError> {
    let me = shield::gate(s, Some(me), s.shield.dms)?;
    let other = friend_of(s, &me, name).await?;
    crate::auth::limit(s, &format!("rl:dm:name:{}", me.name), RATE_WINDOW_SECS, RATE_PER_MINUTE, "slow down").await?;
    let blobs = crate::shield_media::blob_ids(body.blobs.as_deref().unwrap_or_default())?;
    let view = (body.viewing, body.seen);
    let env = body.sealed.ok_or_else(|| ApiError::new(StatusCode::BAD_REQUEST, "bad envelope"))?;
    let (Some(mine), Some(theirs)) = (shield::current_key(&s.db, me.id).await?, shield::current_key(&s.db, other.id).await?) else {
        return Err(ApiError::new(StatusCode::CONFLICT, SHIELD_FIRST));
    };
    if !shield_of(&s.db, me.id, other.id).await?.0 {
        return Err(ApiError::new(StatusCode::CONFLICT, SHIELD_FIRST));
    }
    let Some(mid) = checked_env(&env, me.id, other.id, &mine, &theirs)? else {
        return shield::keys_changed(&s.db, me.id, other.id).await;
    };
    let mut tx = s.db.begin().await?;
    let (id, at) = insert_sealed(&mut *tx, me.id, other.id, &env, &mid, None).await?;
    crate::shield_media::attach_dm(&mut tx, &blobs, me.id, other.id, id).await?;
    tx.commit().await?;
    saved.keep(&json!(id)).await;
    let passed = read_viewed(&s.db, view, me.id, other.id, id).await;
    let early = notify::messaged_sealed(s, &other, &me, id).await;
    let mut r = s.redis.clone();
    presence::publish_dm_sealed(&mut r, &me.name, &other.name, id, at, &me.id.to_string(), Some(&env), None).await;
    tell_own_read(&mut r, &me, &other, passed).await;
    tell_early_read(&s.db, &mut r, &other, &me, early).await;
    let bytes = serde_json::to_vec(&env).map(|b| b.len()).unwrap_or(0);
    log::info!("{}: sealed dm to {} ({} bytes, {} blobs)", me.name, other.name, bytes, blobs.len());
    Ok((StatusCode::CREATED, Json(json!({ "id": id, "from": me.name, "to": other.name, "text": "", "at": at, "images": [], "reply": null, "sealed": env }))))
}

async fn keys_to_turn(db: &PgPool, me: Uuid, other: Uuid) -> Result<Result<shield::PairKeys, (StatusCode, Json<Value>)>, ApiError> {
    let Some(mine) = shield::current_key(db, me).await? else {
        return Err(ApiError::new(StatusCode::CONFLICT, "set up private messaging first"));
    };
    let Some(theirs) = shield::current_key(db, other).await? else {
        return Ok(Err((StatusCode::CONFLICT, Json(json!({ "error": "they haven't set up private messaging", "nudge": true })))));
    };
    Ok(Ok(shield::PairKeys { mine, theirs }))
}

async fn keys_moved(db: &PgPool, me: Uuid, other: Uuid) -> Result<(StatusCode, Json<Value>), ApiError> {
    match keys_to_turn(db, me, other).await? {
        Ok(_) => shield::keys_changed(db, me, other).await,
        Err(missing) => Ok(missing),
    }
}

pub(crate) async fn set_shield(State(s): State<AppState>, Name(name): Name, Me(me): Me, body: Result<Json<ShieldBody>, JsonRejection>) -> Result<(StatusCode, Json<Value>), ApiError> {
    let me = shield::gate(&s, me, s.shield.dms)?;
    let Json(body) = body?;
    let other = friend_of(&s, &me, name).await?;
    crate::auth::limit(&s, &format!("rl:dmshield:{}", me.id), HOUR_SECS, DMSHIELD_PER_HOUR, "too many shield changes").await?;
    let keys = match keys_to_turn(&s.db, me.id, other.id).await? {
        Ok(keys) => keys,
        Err(missing) => return Ok(missing),
    };
    let optin = shield_optin::on_for(&s, &me);
    if optin && !body.on {
        return Ok((StatusCode::CONFLICT, Json(json!({ "error": shield_optin::STAYS_ON, "code": "stays_on" }))));
    }
    let now = shield_now(&s.db, me.id, other.id).await?;
    if now["on"] == body.on {
        return Ok((StatusCode::OK, Json(now)));
    }
    let Some(mid) = checked_env(&body.sealed, me.id, other.id, &keys.mine, &keys.theirs)? else {
        return shield::keys_changed(&s.db, me.id, other.id).await;
    };
    let notice = if body.on { "shield_on" } else { "shield_off" };
    let (id, at) = if optin {
        match shield_optin::accept(&s.db, me.id, other.id, &keys, &body.sealed, &mid).await? {
            shield_optin::Accepted::On { id, at } => (id, at),
            shield_optin::Accepted::Already { by, at, id } => return Ok((StatusCode::OK, Json(json!({ "on": true, "by": by, "at": at, "id": id })))),
            shield_optin::Accepted::AskFirst => return Ok((StatusCode::CONFLICT, Json(json!({ "error": shield_optin::ASK_FIRST, "code": "ask_first" })))),
            shield_optin::Accepted::Yours => return Ok((StatusCode::CONFLICT, Json(json!({ "error": shield_optin::WAITING, "code": "yours" })))),
            shield_optin::Accepted::KeysMoved => return keys_moved(&s.db, me.id, other.id).await,
        }
    } else {
        match flip(&s.db, me.id, other.id, body.on, &keys, &body.sealed, &mid).await? {
            Flipped::Done(id, at) => (id, at),
            Flipped::Already => return Ok((StatusCode::OK, Json(shield_now(&s.db, me.id, other.id).await?))),
            Flipped::KeysMoved => return keys_moved(&s.db, me.id, other.id).await,
        }
    };
    let passed = read_viewed(&s.db, (body.viewing, body.seen), me.id, other.id, id).await;
    let mut r = s.redis.clone();
    presence::publish_dm_sealed(&mut r, &me.name, &other.name, id, at, &me.id.to_string(), Some(&body.sealed), Some(notice)).await;
    tell_own_read(&mut r, &me, &other, passed).await;
    if optin {
        presence::publish_dm_shield_req(&mut r, &me.name, &other.name, None, None, "on").await;
        log::info!("{}: shield request from {} accepted", me.name, other.name);
    }
    log::info!("{}: shield {} with {}", me.name, if body.on { "on" } else { "off" }, other.name);
    Ok((StatusCode::OK, Json(json!({ "on": body.on, "by": me.name, "at": at, "id": id }))))
}

#[derive(Deserialize)]
pub(crate) struct ShieldOffBody {
    sealed: Value,
}

pub(crate) async fn shield_off(State(s): State<AppState>, Name(name): Name, Me(me): Me, body: Result<Json<ShieldOffBody>, JsonRejection>) -> Result<(StatusCode, Json<Value>), ApiError> {
    let me = shield::gate(&s, me, s.shield.dms)?;
    let Json(body) = body?;
    let other = friend_of(&s, &me, name).await?;
    crate::auth::limit(&s, &format!("rl:dmshield:{}", me.id), HOUR_SECS, DMSHIELD_PER_HOUR, "too many shield changes").await?;
    let already = |by: Option<String>, at: Option<i64>| Ok((StatusCode::OK, Json(json!({ "on": false, "by": by, "at": at, "id": null }))));
    let (on, by, at) = shield_of(&s.db, me.id, other.id).await?;
    if !on {
        return already(by, at);
    }
    let (Some(mine), Some(theirs)) = (shield::current_key(&s.db, me.id).await?, shield::current_key(&s.db, other.id).await?) else {
        return Err(ApiError::new(StatusCode::CONFLICT, "set up private messaging first"));
    };
    let Some(mid) = checked_env(&body.sealed, me.id, other.id, &mine, &theirs)? else {
        return shield::keys_changed(&s.db, me.id, other.id).await;
    };
    let keys = shield::PairKeys { mine, theirs };
    let (id, at) = match flip(&s.db, me.id, other.id, false, &keys, &body.sealed, &mid).await? {
        Flipped::Done(id, at) => (id, at),
        Flipped::Already => {
            let (_, by, at) = shield_of(&s.db, me.id, other.id).await?;
            return already(by, at);
        }
        Flipped::KeysMoved => return shield::keys_changed(&s.db, me.id, other.id).await,
    };
    let mut r = s.redis.clone();
    presence::publish_dm_sealed(&mut r, &me.name, &other.name, id, at, &me.id.to_string(), Some(&body.sealed), Some("shield_off")).await;
    log::info!("{}: shield off with {} from settings", me.name, other.name);
    Ok((StatusCode::OK, Json(json!({ "on": false, "by": me.name, "at": at, "id": id }))))
}

async fn shield_now(db: &PgPool, me: Uuid, other: Uuid) -> Result<Value, sqlx::Error> {
    let now: Option<(bool, Option<String>, i64, Option<i64>)> = sqlx::query_as(
        "SELECT d.enabled, u.name, (EXTRACT(EPOCH FROM d.changed_at) * 1000)::bigint, d.control_id
         FROM dm_shield d LEFT JOIN users u ON u.id = d.changed_by
         WHERE d.a = LEAST($1, $2) AND d.b = GREATEST($1, $2)",
    )
    .bind(me)
    .bind(other)
    .fetch_optional(db)
    .await?;
    Ok(match now {
        Some((on, by, at, id)) => json!({ "on": on, "by": by, "at": at, "id": id }),
        None => json!({ "on": false, "by": null, "at": null, "id": null }),
    })
}

enum Flipped {
    Done(i64, i64),
    Already,
    KeysMoved,
}

async fn flip(db: &PgPool, me: Uuid, other: Uuid, on: bool, keys: &shield::PairKeys, env: &Value, mid: &[u8]) -> Result<Flipped, ApiError> {
    let notice = if on { "shield_on" } else { "shield_off" };
    let mut tx = db.begin().await?;
    lock_pair(&mut tx, me, other).await?;
    shield::hold_pair_keys(&mut tx, me, other).await?;
    if shield_of(&mut *tx, me, other).await?.0 == on {
        tx.rollback().await?;
        return Ok(Flipped::Already);
    }
    if !shield::still_current(&mut tx, me, other, keys).await? {
        tx.rollback().await?;
        return Ok(Flipped::KeysMoved);
    }
    let (id, at) = insert_sealed(&mut *tx, me, other, env, mid, Some(notice)).await?;
    if !upsert_shield(&mut *tx, me, other, on, id).await? {
        tx.rollback().await?;
        return Ok(Flipped::Already);
    }
    tx.commit().await?;
    Ok(Flipped::Done(id, at))
}

pub(crate) async fn upsert_shield<'e, E: sqlx::PgExecutor<'e>>(ex: E, me: Uuid, other: Uuid, on: bool, control: i64) -> Result<bool, sqlx::Error> {
    let done = sqlx::query(
        "INSERT INTO dm_shield (a, b, enabled, changed_by, control_id, changed_at) VALUES (LEAST($1, $2), GREATEST($1, $2), $3, $1, $4, now())
         ON CONFLICT (a, b) DO UPDATE SET enabled = EXCLUDED.enabled, changed_by = EXCLUDED.changed_by, control_id = EXCLUDED.control_id, changed_at = now()
         WHERE dm_shield.enabled <> EXCLUDED.enabled",
    )
    .bind(me)
    .bind(other)
    .bind(on)
    .bind(control)
    .execute(ex)
    .await?;
    Ok(done.rows_affected() > 0)
}

#[derive(Deserialize)]
struct NudgeBody {
    #[serde(default, rename = "as")]
    wrote_as: Option<String>,
    #[serde(default)]
    viewing: Option<bool>,
    #[serde(default)]
    seen: Option<i64>,
}

async fn nudge(State(s): State<AppState>, Name(name): Name, Me(me): Me, body: Result<Option<Json<NudgeBody>>, JsonRejection>) -> Result<Response, ApiError> {
    let me = shield::gate(&s, me, s.shield.dms)?;
    let (wrote_as, viewed) = body?.map_or((None, (None, None)), |Json(body)| (body.wrote_as, (body.viewing, body.seen)));
    auth::same_writer(&s.db, &me, wrote_as.as_deref()).await?;
    let other = friend_of(&s, &me, name).await?;
    let (lo, hi) = if me.id < other.id { (me.id, other.id) } else { (other.id, me.id) };
    let fresh: Option<String> = redis::cmd("SET")
        .arg(format!("shield:nudge:{lo}:{hi}"))
        .arg(1)
        .arg("NX")
        .arg("EX")
        .arg(NUDGE_SECS)
        .query_async(&mut s.redis.clone())
        .await?;
    if fresh.is_none() {
        return Ok(StatusCode::NO_CONTENT.into_response());
    }
    let (id, at): (i64, i64) = sqlx::query_as(
        "INSERT INTO dms (from_id, to_id, text, notice) VALUES ($1, $2, '', 'shield_nudge')
         RETURNING id, (EXTRACT(EPOCH FROM sent_at) * 1000)::bigint",
    )
    .bind(me.id)
    .bind(other.id)
    .fetch_one(&s.db)
    .await?;
    let passed = read_viewed(&s.db, viewed, me.id, other.id, id).await;
    let mut r = s.redis.clone();
    presence::publish_dm_sealed(&mut r, &me.name, &other.name, id, at, &me.id.to_string(), None, Some("shield_nudge")).await;
    tell_own_read(&mut r, &me, &other, passed).await;
    let early = notify::messaged_line(&s, &other, &me, id, NUDGE_WORDS).await;
    tell_early_read(&s.db, &mut r, &other, &me, early).await;
    log::info!("{}: nudged {} to chat privately", me.name, other.name);
    Ok((StatusCode::CREATED, Json(json!({ "id": id, "from": me.name, "to": other.name, "text": "", "at": at, "images": [], "reply": null, "notice": "shield_nudge" }))).into_response())
}

pub(crate) fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/dms", get(list))
        .route("/api/dm/{name}", get(thread).post(send))
        .route("/api/dm/{name}/read", put(read))
        .route("/api/dm/{name}/react", put(react))
        .route("/api/dm/{name}/embed/hide", post(hide_embed))
        .route("/api/dm/{name}/delete", post(delete))
        .route("/api/dm/{name}/delete-plaintext", post(delete_plaintext))
        .route("/api/dm/{name}/search", get(search))
        .route("/api/dm/{name}/shield", put(set_shield))
        .route("/api/dm/{name}/shield/nudge", post(nudge))
        .route("/api/dm/{name}/shield/off", post(shield_off))
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::{DateTime, NaiveDate, NaiveTime, Utc};

    #[test]
    fn a_dm_line_gets_the_sizes_of_its_own_pictures_only() {
        let mut found = crate::chat_images::Sizes::new();
        found.insert("a".into(), [640, 240]);
        found.insert("z".into(), [1, 1]);
        let mut line = json!({ "id": 1, "images": ["a", "b"] });
        put_sizes(&mut line, &found);
        assert_eq!(line["sizes"], json!({ "a": [640, 240] }));
        let mut bare = json!({ "id": 2, "images": [] });
        put_sizes(&mut bare, &found);
        assert!(bare.get("sizes").is_none(), "left out when none");
        assert_eq!(pictures_in(&json!({ "images": ["a", 3, "c"] })), vec!["a", "c"]);
    }

    fn utc(day: &str) -> DateTime<Utc> {
        NaiveDate::parse_from_str(day, "%Y-%m-%d").unwrap().and_time(NaiveTime::MIN).and_utc()
    }

    #[test]
    fn the_query_binds_the_pair_then_each_thing_asked_and_the_limit_last() {
        let id = Uuid::nil();
        let s = history::parse_search("from:bob has:video hello before:2026-10-30").unwrap();
        let (sql, binds) = search_sql(&s, Some(id));
        assert!(sql.contains("LEAST(d.from_id, d.to_id) = LEAST($1, $2) AND GREATEST(d.from_id, d.to_id) = GREATEST($1, $2)"));
        assert!(sql.contains("to_tsvector('simple', d.text) @@ websearch_to_tsquery('simple', $3)"));
        assert!(sql.contains("d.from_id = $4"));
        assert!(sql.contains("(d.video IS NOT NULL OR (d.text ~* $5 AND d.text ~* $6))"), "an uploaded video, or a link first, then a video link: {sql}");
        assert!(sql.contains("d.sent_at < $7"));
        assert!(sql.ends_with("ORDER BY d.id DESC LIMIT $8"));
        assert_eq!(binds.len(), 5);
        assert!(matches!(&binds[0], Bind::Text(w) if w == "hello"));
        assert!(matches!(&binds[1], Bind::Id(i) if *i == id));
        assert!(matches!(&binds[2], Bind::Text(re) if re == history::LINK));
        assert!(matches!(&binds[3], Bind::Text(re) if re == history::VIDEO_LINK));
        assert!(matches!(&binds[4], Bind::At(at) if *at == utc("2026-10-30")));

        let s = history::parse_search("has:image").unwrap();
        let (sql, binds) = search_sql(&s, None);
        assert!(sql.contains("AND d.image IS NOT NULL ORDER BY d.id DESC LIMIT $3"));
        assert!(binds.is_empty());
        let s = history::parse_search("from:alice").unwrap();
        let (sql, _) = search_sql(&s, Some(id));
        assert!(sql.contains("AND d.sealed IS NULL AND d.notice IS NULL AND d.from_id = $3"), "a filters-only search never finds a sealed line or a notice: {sql}");
        let s = history::parse_search("hi there after:2026-10-01").unwrap();
        let (sql, binds) = search_sql(&s, None);
        assert!(sql.contains("d.sent_at >= $4") && sql.ends_with("LIMIT $5"));
        assert_eq!(binds.len(), 2);
    }

    #[test]
    fn a_plain_send_from_a_locked_device_is_text_only() {
        assert!(sends_unsealed(Some("plain"), false));
        assert!(!sends_unsealed(Some("plain"), true), "media never goes plain into a shielded chat");
        assert!(!sends_unsealed(None, false));
        assert!(!sends_unsealed(Some("text"), false));
        let plain: TextBody = serde_json::from_value(json!({ "kind": "plain", "text": "hi" })).unwrap();
        assert!(matches!(asked_mascot(&plain), Ok(None)));
        let odd: TextBody = serde_json::from_value(json!({ "kind": "plain", "mascot": "wave" })).unwrap();
        assert_eq!(asked_mascot(&odd).err(), Some(NO_SUCH_KIND));
    }

    #[test]
    fn deleting_old_plaintext_is_a_404_until_dms_are_on_and_the_name_is_allowed() {
        let me = Account { id: Uuid::nil(), name: "billy".into() };
        let off = shield::Config::from_vars(|_| None);
        assert_eq!(shield::gate_with(&off, Some(me.clone()), off.dms).unwrap_err().status(), StatusCode::NOT_FOUND);
        let others = shield::Config::from_vars(|k| match k {
            "SHIELD_DMS" => Some("1".to_string()),
            "SHIELD_ALLOW_NAMES" => Some("alice".to_string()),
            _ => None,
        });
        assert_eq!(shield::gate_with(&others, Some(me.clone()), others.dms).unwrap_err().status(), StatusCode::NOT_FOUND);
        let on = shield::Config::from_vars(|k| (k == "SHIELD_DMS").then(|| "1".to_string()));
        assert_eq!(shield::gate_with(&on, Some(me), on.dms).unwrap().name, "billy");
        assert_eq!(crate::ratelimit::api_rule(&axum::http::Method::POST, "/api/dm/{name}/delete-plaintext"), crate::ratelimit::WRITE);
    }

    #[tokio::test]
    #[ignore]
    async fn deleting_old_plaintext_takes_only_my_plaintext_lines_and_tells_both_sides() {
        use crate::auth::tests::{row, test_db};

        let pool = test_db().await;
        let url = std::env::var("REDIS_URL").unwrap_or_else(|_| "redis://127.0.0.1:6379/15".into());
        let mut r = crate::connect_redis(&url).await;
        let p = format!("dp{}-", std::process::id());
        let me = Account { id: row(&pool, &format!("{p}m"), Some("h")).await, name: format!("{p}m") };
        let friend = Account { id: row(&pool, &format!("{p}f"), Some("h")).await, name: format!("{p}f") };
        let third = Account { id: row(&pool, &format!("{p}t"), Some("h")).await, name: format!("{p}t") };
        let mut mine = Vec::new();
        for i in 0..(PURGE_BATCH + 3) {
            mine.push(insert(&pool, me.id, friend.id, &format!("old {i}"), None, None, (None, None), &[]).await.unwrap().0);
        }
        let (theirs, _) = insert(&pool, friend.id, me.id, "mine to keep", None, None, (None, None), &[]).await.unwrap();
        let (elsewhere, _) = insert(&pool, me.id, third.id, "another thread", None, None, (None, None), &[]).await.unwrap();
        let env = json!({ "v": 1 });
        let (sealed, _) = insert_sealed(&pool, me.id, friend.id, &env, &[1u8; 16], None).await.unwrap();
        let (notice, _) = insert_sealed(&pool, me.id, friend.id, &env, &[2u8; 16], Some("shield_on")).await.unwrap();
        let call: i64 = sqlx::query_scalar("INSERT INTO dms (from_id, to_id, text, call) VALUES ($1, $2, '', '{}'::jsonb) RETURNING id")
            .bind(me.id)
            .bind(friend.id)
            .fetch_one(&pool)
            .await
            .unwrap();

        let since: String = {
            let reply: redis::streams::StreamRangeReply = redis::AsyncCommands::xrevrange_count(&mut r, crate::presence::EVENTS_KEY, "+", "-", 1).await.unwrap();
            reply.ids.first().map(|e| e.id.clone()).unwrap_or_else(|| "0".into())
        };
        let (first, unsaid) = unsay_plaintext(&pool, &mut r, &me, &friend).await.unwrap();
        assert_eq!(first, mine[..PURGE_BATCH as usize].to_vec());
        assert_eq!(unsaid, Unsaid::default());
        let (second, _) = unsay_plaintext(&pool, &mut r, &me, &friend).await.unwrap();
        assert_eq!(second, mine[PURGE_BATCH as usize..].to_vec());
        let (none, _) = unsay_plaintext(&pool, &mut r, &me, &friend).await.unwrap();
        assert!(none.is_empty());

        let left: Vec<i64> = sqlx::query_scalar("SELECT id FROM dms WHERE (from_id = $1 OR to_id = $1) ORDER BY id").bind(me.id).fetch_all(&pool).await.unwrap();
        assert_eq!(left, vec![theirs, elsewhere, sealed, notice, call], "their lines, other threads, sealed lines, notices and calls stay");

        let after: redis::streams::StreamRangeReply = redis::AsyncCommands::xrange(&mut r, crate::presence::EVENTS_KEY, format!("({since}"), "+").await.unwrap();
        let told: Vec<&redis::streams::StreamId> = after.ids.iter().filter(|e| e.get::<String>("type").as_deref() == Some("dm_delete_many") && e.get::<String>("from").as_deref() == Some(me.name.as_str())).collect();
        assert_eq!(told.len(), 2, "one frame per batch");
        assert_eq!(told[0].get::<String>("name").as_deref(), Some(friend.name.as_str()));
        let ids: Vec<i64> = told.iter().flat_map(|e| e.get::<String>("ids").unwrap().split(',').map(|id| id.parse().unwrap()).collect::<Vec<i64>>()).collect();
        assert_eq!(ids, mine);

        sqlx::query("DELETE FROM users WHERE id = ANY($1)").bind(vec![me.id, friend.id, third.id]).execute(&pool).await.unwrap();
    }

    #[tokio::test]
    #[ignore]
    async fn reading_stops_at_the_last_line_they_sent_you() {
        use crate::auth::tests::{row, test_db};

        let pool = test_db().await;
        let p = format!("rd{}-", std::process::id());
        let me = row(&pool, &format!("{p}m"), Some("h")).await;
        let friend = row(&pool, &format!("{p}f"), Some("h")).await;
        let quiet = row(&pool, &format!("{p}q"), Some("h")).await;
        let (theirs, _) = insert(&pool, friend, me, "hi", None, None, (None, None), &[]).await.unwrap();
        let (mine, _) = insert(&pool, me, friend, "hey", None, None, (None, None), &[]).await.unwrap();
        assert_eq!(read_upto(&pool, me, friend, i64::MAX).await.unwrap(), Some(theirs), "a huge id stops at their last line");
        assert_eq!(read_upto(&pool, me, friend, mine).await.unwrap(), None, "my own line is not theirs to read");
        let (next, _) = insert(&pool, friend, me, "still there?", None, None, (None, None), &[]).await.unwrap();
        let kept: i64 = sqlx::query_scalar("SELECT last_read_id FROM dm_reads WHERE reader_id = $1 AND peer_id = $2").bind(me).bind(friend).fetch_one(&pool).await.unwrap();
        assert!(kept < next, "a new line from them is still unread");
        assert_eq!(read_upto(&pool, me, friend, next).await.unwrap(), Some(next));
        assert_eq!(read_upto(&pool, me, quiet, i64::MAX).await.unwrap(), None, "nothing to read from someone who never wrote");
        let none: i64 = sqlx::query_scalar("SELECT count(*) FROM dm_reads WHERE reader_id = $1 AND peer_id = $2").bind(me).bind(quiet).fetch_one(&pool).await.unwrap();
        assert_eq!(none, 0);
        sqlx::query("DELETE FROM users WHERE id = ANY($1)").bind(vec![me, friend, quiet]).execute(&pool).await.unwrap();
    }

    #[tokio::test]
    #[ignore]
    async fn answering_past_a_friends_line_tells_your_own_devices_alone() {
        use crate::auth::tests::{row, test_db};

        let s = crate::test_state(test_db().await, shield::Config::from_vars(|_| None)).await;
        let p = format!("ro{}-", std::process::id());
        let me = Account { id: row(&s.db, &format!("{p}m"), Some("h")).await, name: format!("{p}m") };
        let friend = Account { id: row(&s.db, &format!("{p}f"), Some("h")).await, name: format!("{p}f") };
        let third = Account { id: row(&s.db, &format!("{p}t"), Some("h")).await, name: format!("{p}t") };
        sqlx::query("INSERT INTO follows (follower_id, followed_id) VALUES ($1, $2), ($2, $1)").bind(me.id).bind(friend.id).execute(&s.db).await.unwrap();
        let say = async |from: &Account, to: &Account, body: Value| -> i64 {
            let body: TextBody = serde_json::from_value(body).unwrap();
            let (status, Json(line)) = post_dm(s.clone(), to.name.clone(), Some(from.clone()), Ok(Json(body)), Saved::default()).await.unwrap();
            assert_eq!(status, StatusCode::CREATED);
            line["id"].as_i64().unwrap()
        };
        let mut ears = crate::events::tests::Ears::of(&[&me.name, &me.name, &friend.name, &third.name]).await;
        let mut told = async || -> [Vec<i64>; 4] {
            let ids: Vec<Vec<i64>> = ears.heard("dm_read").await.iter().map(|frames| frames.iter().map(|f| f["id"].as_i64().unwrap()).collect()).collect();
            ids.try_into().unwrap()
        };
        let nobody: [Vec<i64>; 4] = Default::default();

        say(&me, &friend, json!({ "text": "start" })).await;
        assert_eq!(told().await, nobody, "nothing of theirs was unread");

        say(&friend, &me, json!({ "text": "theirs" })).await;
        told().await;
        let mine = say(&me, &friend, json!({ "text": "mine" })).await;
        assert_eq!(told().await, [vec![mine], vec![mine], vec![], vec![]], "both of my devices hear it, my friend and a stranger do not");
        say(&me, &friend, json!({ "text": "and more" })).await;
        assert_eq!(told().await, nobody, "nothing new was passed");

        say(&friend, &me, json!({ "text": "wave back" })).await;
        told().await;
        let wave = say(&me, &friend, json!({ "kind": "mascot", "mascot": "heart" })).await;
        assert_eq!(told().await, [vec![wave], vec![wave], vec![], vec![]], "a mascot is an answer too");

        let theirs = say(&friend, &me, json!({ "text": "seen first" })).await;
        told().await;
        read(State(s.clone()), Name(friend.name.clone()), Me(Some(me.clone())), Ok(Json(IdBody { id: theirs }))).await.unwrap();
        assert_eq!(told().await, [vec![theirs], vec![theirs], vec![], vec![]]);
        say(&me, &friend, json!({ "text": "answered after" })).await;
        assert_eq!(told().await, nobody, "a line already read is told once");

        say(&friend, &me, json!({ "text": "can't talk" })).await;
        told().await;
        call_line(&s, &me, &friend, "missed call", &json!({ "outcome": "missed", "secs": 0 })).await.unwrap();
        assert_eq!(told().await, nobody, "a call that ends is not an answer");

        sqlx::query("DELETE FROM users WHERE id = ANY($1)").bind(vec![me.id, friend.id, third.id]).execute(&s.db).await.unwrap();
    }

    async fn sealing(s: &AppState, a: &Account, b: &Account) -> impl Fn() -> Value {
        let mut keys = Vec::new();
        for who in [a, b] {
            let sk = ed25519_dalek::SigningKey::from_bytes(&rand::random());
            let kid: [u8; 16] = rand::random();
            sqlx::query("INSERT INTO shield_keys (user_id, kid, x25519, ed25519, binding_sig, created_ms) VALUES ($1, $2, $3, $4, $5, 1)")
                .bind(who.id)
                .bind(&kid[..])
                .bind(&rand::random::<[u8; 32]>()[..])
                .bind(&sk.verifying_key().to_bytes()[..])
                .bind(&[0u8; 64][..])
                .execute(&s.db)
                .await
                .unwrap();
            keys.push((sk, kid));
        }
        let (from, to) = (a.id, b.id);
        move || shield::test_env(&keys[0].0, from, to, &keys[0].1, &keys[1].1, rand::random())
    }

    async fn unseen(s: &AppState, me: &Account, friend: &Account) -> (i64, i64) {
        sqlx::query_as(
            "SELECT (SELECT count(*) FROM dms WHERE from_id = $2 AND to_id = $1 AND id > COALESCE((SELECT last_read_id FROM dm_reads WHERE reader_id = $1 AND peer_id = $2), 0)),
                    (SELECT count(*) FROM notifications WHERE user_id = $1 AND actor_id = $2 AND kind = 'dm' AND read_at IS NULL)",
        )
        .bind(me.id)
        .bind(friend.id)
        .fetch_one(&s.db)
        .await
        .unwrap()
    }

    #[tokio::test]
    #[ignore]
    async fn a_finished_call_and_private_messages_off_in_settings_read_nothing() {
        let (s, me, friend) = sending("cr").await;
        let envelope = sealing(&s, &me, &friend).await;
        let mut wrong = Vec::new();

        for (outcome, secs) in [("missed", 0), ("declined", 0), ("ended", 75)] {
            dm(&s, &friend, &me, None, json!({ "text": "theirs" })).await.unwrap();
            let before = unseen(&s, &me, &friend).await;
            call_line(&s, &me, &friend, outcome, &json!({ "outcome": outcome, "secs": secs })).await.unwrap();
            let after = unseen(&s, &me, &friend).await;
            if before.0 == 0 || after != before {
                wrong.push(format!("a call that {outcome}: {before:?}, then {after:?}"));
            }
        }

        let on = json!({ "on": true, "sealed": envelope() });
        let (status, _) = set_shield(State(s.clone()), Name(friend.name.clone()), Me(Some(me.clone())), Ok(Json(serde_json::from_value(on).unwrap()))).await.unwrap();
        assert_eq!((status, unseen(&s, &me, &friend).await), (StatusCode::OK, (0, 0)), "turned on in the chat, which reads it");
        dm(&s, &friend, &me, None, json!({ "kind": "plain", "text": "theirs" })).await.unwrap();
        let before = unseen(&s, &me, &friend).await;
        let off = json!({ "sealed": envelope() });
        let (status, Json(now)) = shield_off(State(s.clone()), Name(friend.name.clone()), Me(Some(me.clone())), Ok(Json(serde_json::from_value(off).unwrap()))).await.unwrap();
        assert_eq!((status, &now["on"]), (StatusCode::OK, &json!(false)));
        let after = unseen(&s, &me, &friend).await;
        if before != (1, 1) || after != before {
            wrong.push(format!("private messages off in settings: {before:?}, then {after:?}"));
        }

        let newest: i64 = sqlx::query_scalar("SELECT max(id) FROM dms WHERE from_id = $1").bind(friend.id).fetch_one(&s.db).await.unwrap();
        read(State(s.clone()), Name(friend.name.clone()), Me(Some(me.clone())), Ok(Json(IdBody { id: newest }))).await.unwrap();
        let seen = unseen(&s, &me, &friend).await;
        forget(&s, &[&me, &friend]).await;
        assert!(wrong.is_empty(), "{wrong:#?}");
        assert_eq!(seen, (0, 0), "looking at the chat reads them all");
    }

    #[tokio::test]
    #[ignore]
    async fn a_notice_saved_after_its_line_was_read_goes_with_the_next_read() {
        let (s, me, friend) = sending("nl").await;
        let mut ears = crate::events::tests::Ears::of(&[&me.name, &me.name, &friend.name]).await;
        let mut told = async || ears.heard("dm_read").await.iter().map(|frames| frames.iter().map(|f| f["id"].as_i64().unwrap()).collect()).collect::<Vec<Vec<i64>>>();
        let look = |id: i64| read(State(s.clone()), Name(friend.name.clone()), Me(Some(me.clone())), Ok(Json(IdBody { id })));
        let nobody: Vec<Vec<i64>> = vec![vec![]; 3];

        let (theirs, _) = insert(&s.db, friend.id, me.id, "theirs", None, None, (None, None), &[]).await.unwrap();
        let (mine, _) = insert(&s.db, me.id, friend.id, "mine", None, None, (None, None), &[]).await.unwrap();
        assert_eq!(read_own(&s.db, me.id, friend.id, mine).await, Some(mine));
        notify::messaged(&s, &me, &friend, "theirs").await;
        assert_eq!((unseen(&s, &me, &friend).await, told().await), ((0, 1), nobody.clone()), "the notice came after the mark");

        look(theirs).await.unwrap();
        let cleared = (unseen(&s, &me, &friend).await, told().await);
        look(theirs).await.unwrap();
        let again = told().await;

        insert(&s.db, friend.id, me.id, "next", None, None, (None, None), &[]).await.unwrap();
        notify::messaged(&s, &me, &friend, "next").await;
        look(theirs).await.unwrap();
        let next = (unseen(&s, &me, &friend).await, told().await);

        forget(&s, &[&me, &friend]).await;
        assert_eq!(cleared, ((0, 0), vec![vec![theirs], vec![theirs], vec![]]), "looking at the chat clears it on both of my devices");
        assert_eq!(again, nobody, "and says so once");
        assert_eq!(next, ((1, 1), nobody), "a line past the mark keeps its notice");
    }

    #[tokio::test]
    #[ignore]
    async fn a_line_read_while_it_is_being_sent_is_told_read_after_it_is_told() {
        let (s, me, friend) = sending("rs").await;
        let mut ears = crate::events::tests::Ears::of(&[&me.name, &friend.name]).await;
        let mut wrong = Vec::new();
        for (what, words) in [("text", json!({ "text": "theirs" })), ("mascot", json!({ "kind": "mascot", "mascot": "heart" }))] {
            for early in [true, false] {
                let () = redis::cmd("DEL").arg(format!("rl:dmmood:name:{}", friend.name)).query_async(&mut s.redis.clone()).await.unwrap();
                let upto: i64 = if early { i64::MAX } else { 0 };
                sqlx::query("INSERT INTO dm_reads (reader_id, peer_id, last_read_id) VALUES ($1, $2, $3) ON CONFLICT (reader_id, peer_id) DO UPDATE SET last_read_id = $3").bind(me.id).bind(friend.id).bind(upto).execute(&s.db).await.unwrap();
                let id = dm(&s, &friend, &me, None, words.clone()).await.unwrap()["id"].as_i64().unwrap();
                let heard: Vec<Vec<(String, i64)>> = ears.heard_all(&["dm", "dm_read", "notification"]).await;
                let mine: Vec<&str> = heard[0].iter().map(|(kind, _)| kind.as_str()).collect();
                let theirs: Vec<&str> = heard[1].iter().map(|(kind, _)| kind.as_str()).collect();
                let want = if early { vec!["dm", "dm_read"] } else { vec!["notification", "dm"] };
                if mine != want || theirs != ["dm"] || heard[0].iter().any(|(kind, of)| kind.starts_with("dm") && *of != id) {
                    wrong.push(format!("{what} early {early}: {heard:?}"));
                }
            }
        }
        forget(&s, &[&me, &friend]).await;
        assert!(wrong.is_empty(), "{wrong:#?}");
    }

    #[tokio::test]
    #[ignore]
    async fn a_line_read_before_its_notice_is_saved_leaves_no_notice() {
        let (s, me, friend) = sending("rn").await;
        let mut ears = crate::events::tests::Ears::of(&[&me.name]).await;
        let mut bells = async || ears.heard("notification").await[0].len();
        let line = async |text: &str| insert(&s.db, friend.id, me.id, text, None, None, (None, None), &[]).await.unwrap().0;

        let first = line("theirs").await;
        assert_eq!(read_upto(&s.db, me.id, friend.id, first).await.unwrap(), Some(first));
        assert!(notify::messaged_line(&s, &me, &friend, first, "theirs").await, "says that it was read already");
        let words = (unseen(&s, &me, &friend).await, bells().await);

        let second = line("").await;
        read_upto(&s.db, me.id, friend.id, second).await.unwrap();
        notify::messaged_sealed(&s, &me, &friend, second).await;
        let sealed = (unseen(&s, &me, &friend).await, bells().await);

        notify::messaged(&s, &me, &friend, "wants to").await;
        let asked = (unseen(&s, &me, &friend).await, bells().await);

        let third = line("next").await;
        assert!(!notify::messaged_line(&s, &me, &friend, third, "next").await);
        let next = (unseen(&s, &me, &friend).await, bells().await);

        forget(&s, &[&me, &friend]).await;
        assert_eq!((words, sealed), (((0, 0), 0), ((0, 0), 0)), "a line that was read already is no news");
        assert_eq!(asked, ((0, 1), 1), "a wish to chat privately has no line and is still told");
        assert_eq!(next, ((1, 1), 1), "a new line is told");
    }

    #[tokio::test]
    #[ignore]
    async fn a_late_notice_of_an_older_read_line_leaves_the_newer_line_alone() {
        let (s, me, friend) = sending("ol").await;
        let mut ears = crate::events::tests::Ears::of(&[&me.name]).await;
        let mut heard = async || ears.heard_all(&["dm_read", "notification"]).await.remove(0);
        let line = async |text: &str| insert(&s.db, friend.id, me.id, text, None, None, (None, None), &[]).await.unwrap().0;
        let unread = async || -> Vec<String> {
            sqlx::query_scalar("SELECT text FROM notifications WHERE user_id = $1 AND kind = 'dm' AND read_at IS NULL ORDER BY id").bind(me.id).fetch_all(&s.db).await.unwrap()
        };
        let mut r = s.redis.clone();

        let (older, newer) = (line("older").await, line("newer").await);
        read_upto(&s.db, me.id, friend.id, older).await.unwrap();
        let unsaved = (notify::messaged_line(&s, &me, &friend, older, "older").await, unread().await);
        assert!(!notify::messaged_line(&s, &me, &friend, newer, "newer").await);
        heard().await;
        let early = notify::messaged_line(&s, &me, &friend, older, "older").await;
        let kept = (early, unread().await);
        tell_early_read(&s.db, &mut r, &me, &friend, early).await;
        let partly = heard().await;

        read_upto(&s.db, me.id, friend.id, newer).await.unwrap();
        let early = notify::messaged_line(&s, &me, &friend, older, "older").await;
        let cleared = (early, unread().await);
        tell_early_read(&s.db, &mut r, &me, &friend, early).await;
        let whole = heard().await;

        sqlx::query("UPDATE dm_reads SET last_read_id = $3 WHERE reader_id = $1 AND peer_id = $2").bind(me.id).bind(friend.id).bind(i64::MAX).execute(&s.db).await.unwrap();
        tell_early_read(&s.db, &mut r, &me, &friend, true).await;
        let capped = heard().await;

        forget(&s, &[&me, &friend]).await;
        let read_to = |id: i64| vec![("dm_read".to_owned(), id)];
        assert_eq!(unsaved, (true, vec![]), "a read line is no news while the newer notice is on its way");
        assert_eq!(kept, (true, vec!["newer".to_owned()]), "the newer line keeps its notice");
        assert_eq!(partly, read_to(older), "the mark is still at the older line");
        assert_eq!(cleared, (true, vec![]));
        assert_eq!(whole, read_to(newer), "never below the stored mark");
        assert_eq!(capped, read_to(newer), "never past their newest line");
    }

    #[tokio::test]
    #[ignore]
    async fn a_send_reads_only_the_lines_its_page_has_drawn() {
        let (s, me, friend) = sending("sd").await;
        let envelope = sealing(&s, &me, &friend).await;
        let mut ears = crate::events::tests::Ears::of(&[&me.name, &friend.name]).await;
        let mut told = async || ears.heard("dm_read").await.iter().map(|frames| frames.iter().map(|f| f["id"].as_i64().unwrap()).collect()).collect::<Vec<Vec<i64>>>();
        let theirs = async || dm(&s, &friend, &me, None, json!({ "kind": "plain", "text": "theirs" })).await.unwrap()["id"].as_i64().unwrap();
        let nobody: Vec<Vec<i64>> = vec![vec![], vec![]];
        let mut wrong = Vec::new();

        for what in ["text", "mascot", "nudge", "sealed", "shield"] {
            for (case, news, drawn, on) in [("up to date", 1, 1, false), ("one of two", 2, 1, true), ("none of two", 2, 0, false)] {
                let mut ids = vec![0];
                for _ in 0..news {
                    ids.push(theirs().await);
                }
                told().await;
                let seen = ids[drawn];
                let () = redis::cmd("DEL").arg(format!("rl:dmmood:name:{}", me.name)).query_async(&mut s.redis.clone()).await.unwrap();
                let mine = if what == "shield" {
                    let body = json!({ "on": on, "sealed": envelope(), "viewing": true, "seen": seen });
                    let (_, Json(now)) = set_shield(State(s.clone()), Name(friend.name.clone()), Me(Some(me.clone())), Ok(Json(serde_json::from_value(body).unwrap()))).await.unwrap();
                    now["id"].as_i64().unwrap()
                } else if what == "nudge" {
                    nudged(&s, &me, &friend, json!({ "viewing": true, "seen": seen })).await
                } else {
                    let mut words = match what {
                        "text" => json!({ "text": "mine" }),
                        "mascot" => json!({ "kind": "mascot", "mascot": "heart" }),
                        _ => json!({ "kind": "sealed", "sealed": envelope() }),
                    };
                    words["viewing"] = json!(true);
                    words["seen"] = json!(seen);
                    dm(&s, &me, &friend, None, words).await.unwrap()["id"].as_i64().unwrap()
                };
                let (heard, now) = (told().await, unseen(&s, &me, &friend).await);
                let left = (news - drawn) as i64;
                let want = (if drawn == 0 { nobody.clone() } else { vec![vec![seen], vec![]] }, (left, left.min(1)));
                if (heard.clone(), now) != want {
                    wrong.push(format!("{what} {case}: told {heard:?}, left {now:?}, wanted {want:?}"));
                }
                read(State(s.clone()), Name(friend.name.clone()), Me(Some(me.clone())), Ok(Json(IdBody { id: mine }))).await.unwrap();
                told().await;
                assert_eq!(unseen(&s, &me, &friend).await, (0, 0), "{what} {case}: all read before the next");
            }
            if what == "mascot" {
                let body = json!({ "on": true, "sealed": envelope() });
                set_shield(State(s.clone()), Name(friend.name.clone()), Me(Some(me.clone())), Ok(Json(serde_json::from_value(body).unwrap()))).await.unwrap();
                told().await;
            }
        }

        forget(&s, &[&me, &friend]).await;
        assert!(wrong.is_empty(), "{wrong:#?}");
    }

    #[tokio::test]
    #[ignore]
    async fn a_send_from_a_chat_that_is_not_on_screen_reads_nothing() {
        let (s, me, friend) = sending("aw").await;
        let envelope = sealing(&s, &me, &friend).await;
        let mut ears = crate::events::tests::Ears::of(&[&me.name, &friend.name]).await;
        let mut told = async || ears.heard("dm_read").await.iter().map(|frames| frames.iter().map(|f| f["id"].as_i64().unwrap()).collect()).collect::<Vec<Vec<i64>>>();
        let left = async || unseen(&s, &me, &friend).await;
        let turn = async |on: bool, viewing: Option<bool>| {
            let mut body = json!({ "on": on, "sealed": envelope() });
            if let Some(viewing) = viewing {
                body["viewing"] = json!(viewing);
            }
            let (status, Json(now)) = set_shield(State(s.clone()), Name(friend.name.clone()), Me(Some(me.clone())), Ok(Json(serde_json::from_value(body).unwrap()))).await.unwrap();
            assert_eq!(status, StatusCode::OK);
            now["id"].as_i64().unwrap()
        };
        let nobody: Vec<Vec<i64>> = vec![vec![], vec![]];
        let mut wrong = Vec::new();

        for (what, words) in [("text", json!({ "text": "mine" })), ("mascot", json!({ "kind": "mascot", "mascot": "heart" })), ("sealed", json!({ "kind": "sealed" }))] {
            if what == "sealed" {
                turn(true, None).await;
            }
            for viewing in [Some(false), Some(true), None] {
                let mut words = words.clone();
                if what == "sealed" {
                    words["sealed"] = envelope();
                }
                if let Some(viewing) = viewing {
                    words["viewing"] = json!(viewing);
                }
                dm(&s, &friend, &me, None, if what == "sealed" { json!({ "kind": "plain", "text": "theirs" }) } else { json!({ "text": "theirs" }) }).await.unwrap();
                told().await;
                assert_eq!(left().await, (1, 1), "{what} {viewing:?}: their line is new");
                let () = redis::cmd("DEL").arg(format!("rl:dmmood:name:{}", me.name)).query_async(&mut s.redis.clone()).await.unwrap();
                let key = Uuid::from_u128(rand::random()).to_string();
                let mine = dm(&s, &me, &friend, Some(&key), words.clone()).await.unwrap()["id"].as_i64().unwrap();
                let (heard, now) = (told().await, left().await);
                let away = viewing == Some(false);
                if (heard.clone(), now) != if away { (nobody.clone(), (1, 1)) } else { (vec![vec![mine], vec![]], (0, 0)) } {
                    wrong.push(format!("{what} {viewing:?}: told {heard:?}, left {now:?}"));
                }
                if away {
                    words["viewing"] = json!(true);
                    let again = dm(&s, &me, &friend, Some(&key), words).await.unwrap()["id"].as_i64().unwrap();
                    let found = (again, told().await, left().await);
                    if found != (mine, nobody.clone(), now) {
                        wrong.push(format!("{what} found again: {found:?}"));
                    }
                    read(State(s.clone()), Name(friend.name.clone()), Me(Some(me.clone())), Ok(Json(IdBody { id: mine }))).await.unwrap();
                    told().await;
                }
                assert_eq!(left().await, (0, 0), "{what} {viewing:?}: all read before the next");
            }
        }

        for (on, viewing) in [(false, Some(false)), (true, Some(false)), (false, Some(true)), (true, None)] {
            dm(&s, &friend, &me, None, json!({ "kind": "plain", "text": "theirs" })).await.unwrap();
            told().await;
            let before = left().await;
            let id = turn(on, viewing).await;
            let (heard, now) = (told().await, left().await);
            if (heard.clone(), now) != if viewing == Some(false) { (nobody.clone(), before) } else { (vec![vec![id], vec![]], (0, 0)) } {
                wrong.push(format!("shield {on} {viewing:?}: told {heard:?}, left {now:?}"));
            }
        }

        for (what, body) in [("away", json!({ "viewing": false })), ("away with a line", json!({ "viewing": false, "seen": i64::MAX })), ("nothing drawn", json!({ "viewing": true, "seen": 0 })), ("past the end", json!({ "viewing": true, "seen": i64::MAX })), ("an older page", json!({ "as": me.name })), ("no body", Value::Null)] {
            dm(&s, &friend, &me, None, json!({ "kind": "plain", "text": "theirs" })).await.unwrap();
            told().await;
            let before = left().await;
            let id = nudged(&s, &me, &friend, body).await;
            let (heard, now) = (told().await, left().await);
            if (heard.clone(), now) != if what.starts_with("away") || what == "nothing drawn" { (nobody.clone(), before) } else { (vec![vec![id], vec![]], (0, 0)) } {
                wrong.push(format!("nudge {what}: told {heard:?}, left {now:?}"));
            }
        }

        forget(&s, &[&me, &friend]).await;
        assert!(wrong.is_empty(), "{wrong:#?}");
    }

    #[tokio::test]
    #[ignore]
    async fn a_dms_mentions_are_kept_and_read_back_in_the_thread() {
        use crate::auth::tests::{row, test_db};

        let pool = test_db().await;
        let p = format!("mq{}-", std::process::id());
        let me = row(&pool, &format!("{p}c"), Some("h")).await;
        let friend = row(&pool, &format!("{p}f"), Some("h")).await;
        let text = format!("look @{p}F and @{p}nobody");
        let mentions = crate::mentions::resolve(&pool, &text).await;
        assert_eq!(mentions, vec![format!("{p}f")]);
        let (named, _) = insert(&pool, me, friend, &text, None, None, (None, None), &mentions).await.unwrap();
        let (plain, _) = insert(&pool, me, friend, "no one", None, None, (None, None), &[]).await.unwrap();
        let kept: Vec<String> = sqlx::query_scalar("SELECT mentions FROM dms WHERE id = $1").bind(named).fetch_one(&pool).await.unwrap();
        assert_eq!(kept, mentions);
        let sql = format!("{LINE_SELECT} WHERE d.id = ANY($1) ORDER BY d.id");
        let rows: Vec<LineRow> = sqlx::query_as(&sql).bind(vec![named, plain]).fetch_all(&pool).await.unwrap();
        let lines: Vec<Value> = rows.iter().map(line_json).collect();
        assert_eq!(lines[0]["text"], text.as_str(), "the text is kept as said");
        assert_eq!(lines[0]["mentions"], json!([format!("{p}f")]));
        assert!(lines[1].get("mentions").is_none());
        sqlx::query("DELETE FROM users WHERE id = ANY($1)").bind(vec![me, friend]).execute(&pool).await.unwrap();
    }

    #[tokio::test]
    #[ignore]
    async fn only_the_author_deletes_a_dm_and_both_sides_are_told() {
        use crate::auth::tests::{row, test_db};
        use redis::AsyncCommands;

        let pool = test_db().await;
        let url = std::env::var("REDIS_URL").unwrap_or_else(|_| "redis://127.0.0.1:6379/15".into());
        let mut r = crate::connect_redis(&url).await;
        let p = format!("dd{}-", std::process::id());
        let author = Account { id: row(&pool, &format!("{p}a"), Some("h")).await, name: format!("{p}a") };
        let friend = Account { id: row(&pool, &format!("{p}f"), Some("h")).await, name: format!("{p}f") };
        let stranger = Account { id: row(&pool, &format!("{p}s"), Some("h")).await, name: format!("{p}s") };
        let (said, _) = insert(&pool, author.id, friend.id, "take this back", None, None, (None, None), &[]).await.unwrap();
        let (answer, _) = insert(&pool, friend.id, author.id, "ok", None, Some(said), (None, None), &[]).await.unwrap();
        sqlx::query("INSERT INTO dm_reactions (dm_id, emoji, user_id) VALUES ($1, 'fire', $2)").bind(said).bind(friend.id).execute(&pool).await.unwrap();

        let theirs = unsay(&pool, &mut r, &friend, &author, said).await.unwrap_err();
        assert_eq!(theirs.status(), StatusCode::FORBIDDEN, "the one it was sent to may not delete it");
        let outside = unsay(&pool, &mut r, &stranger, &author, said).await.unwrap_err();
        assert_eq!(outside.status(), StatusCode::NOT_FOUND, "nobody outside the pair learns it is there");
        let still: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM dms WHERE id = $1)").bind(said).fetch_one(&pool).await.unwrap();
        assert!(still);

        let before: Vec<redis::streams::StreamId> = {
            let reply: redis::streams::StreamRangeReply = r.xrevrange_count(crate::presence::EVENTS_KEY, "+", "-", 1).await.unwrap();
            reply.ids
        };
        let since = before.first().map(|e| e.id.clone()).unwrap_or_else(|| "0".into());
        assert_eq!(unsay(&pool, &mut r, &author, &friend, said).await.unwrap(), Unsaid::default());
        let gone: bool = sqlx::query_scalar("SELECT NOT EXISTS (SELECT 1 FROM dms WHERE id = $1)").bind(said).fetch_one(&pool).await.unwrap();
        assert!(gone);
        let reacts: i64 = sqlx::query_scalar("SELECT count(*) FROM dm_reactions WHERE dm_id = $1").bind(said).fetch_one(&pool).await.unwrap();
        assert_eq!(reacts, 0);

        let after: redis::streams::StreamRangeReply = r.xrange(crate::presence::EVENTS_KEY, format!("({since}"), "+").await.unwrap();
        let told = after.ids.iter().find(|e| e.get::<String>("type").as_deref() == Some("dm_delete") && e.get::<i64>("id") == Some(said)).expect("a dm_delete went out");
        assert_eq!(told.get::<String>("name").as_deref(), Some(friend.name.as_str()));
        assert_eq!(told.get::<String>("from").as_deref(), Some(author.name.as_str()));

        let sql = format!("{LINE_SELECT} WHERE d.id = $1");
        let row: LineRow = sqlx::query_as(&sql).bind(answer).fetch_one(&pool).await.unwrap();
        assert_eq!(line_json(&row)["reply"], json!({ "id": said, "gone": true }), "a reply to it says it is gone");
        let again = unsay(&pool, &mut r, &author, &friend, said).await.unwrap_err();
        assert_eq!(again.status(), StatusCode::NOT_FOUND);

        sqlx::query("DELETE FROM users WHERE id = ANY($1)").bind(vec![author.id, friend.id, stranger.id]).execute(&pool).await.unwrap();
    }

    async fn blob(pool: &PgPool, by: Uuid, lo: Uuid, hi: Uuid) -> Uuid {
        let id = Uuid::from_u128(rand::random());
        sqlx::query("INSERT INTO shield_blobs (id, kind, bytes, created_by, token_id, place_kind, place_dm_a, place_dm_b) VALUES ($1, 'image', 32, $2, 't', 'dm', $3, $4)")
            .bind(id)
            .bind(by)
            .bind(lo)
            .bind(hi)
            .execute(pool)
            .await
            .unwrap();
        id
    }

    #[tokio::test]
    #[ignore]
    async fn a_sealed_line_takes_its_blobs_once_and_they_go_with_it() {
        use crate::auth::tests::{row, test_db};

        let pool = test_db().await;
        let url = std::env::var("REDIS_URL").unwrap_or_else(|_| "redis://127.0.0.1:6379/15".into());
        let mut r = crate::connect_redis(&url).await;
        let p = format!("sb{}-", std::process::id());
        let author = Account { id: row(&pool, &format!("{p}a"), Some("h")).await, name: format!("{p}a") };
        let friend = Account { id: row(&pool, &format!("{p}f"), Some("h")).await, name: format!("{p}f") };
        let (lo, hi) = (author.id.min(friend.id), author.id.max(friend.id));
        let mine = blob(&pool, author.id, lo, hi).await;
        let theirs = blob(&pool, friend.id, lo, hi).await;
        let (said, _) = insert(&pool, author.id, friend.id, "", None, None, (None, None), &[]).await.unwrap();
        let mut tx = pool.begin().await.unwrap();
        assert!(crate::shield_media::attach_dm(&mut tx, &[mine, theirs], author.id, friend.id, said).await.is_err(), "only my own blobs");
        drop(tx);
        let mut tx = pool.begin().await.unwrap();
        crate::shield_media::attach_dm(&mut tx, &[mine], author.id, friend.id, said).await.unwrap();
        tx.commit().await.unwrap();
        let mut tx = pool.begin().await.unwrap();
        assert!(crate::shield_media::attach_dm(&mut tx, &[mine], author.id, friend.id, said).await.is_err(), "a posted blob is not posted again");
        drop(tx);

        let unsaid = unsay(&pool, &mut r, &author, &friend, said).await.unwrap();
        assert_eq!(unsaid.blobs, vec![mine]);
        let left: i64 = sqlx::query_scalar("SELECT count(*) FROM shield_blobs WHERE id = $1").bind(mine).fetch_one(&pool).await.unwrap();
        assert_eq!(left, 0);
        let queued: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM shield_blobs_gone WHERE id = $1)").bind(mine).fetch_one(&pool).await.unwrap();
        assert!(queued, "the object is queued for the sweeper");

        sqlx::query("UPDATE shield_blobs SET created_at = now() - interval '25 hours' WHERE id = $1").bind(theirs).execute(&pool).await.unwrap();
        assert!(crate::shield_media::drop_unposted(&pool, 24 * 3600).await.unwrap() >= 1);
        let left: i64 = sqlx::query_scalar("SELECT count(*) FROM shield_blobs WHERE id = $1").bind(theirs).fetch_one(&pool).await.unwrap();
        assert_eq!(left, 0, "an unposted blob older than a day is swept");

        let fresh = blob(&pool, author.id, lo, hi).await;
        sqlx::query("DELETE FROM users WHERE id = ANY($1)").bind(vec![author.id, friend.id]).execute(&pool).await.unwrap();
        let queued: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM shield_blobs_gone WHERE id = $1)").bind(fresh).fetch_one(&pool).await.unwrap();
        assert!(queued, "an account delete cascades and queues the object");
        sqlx::query("DELETE FROM shield_blobs_gone WHERE id = ANY($1)").bind(vec![mine, theirs, fresh]).execute(&pool).await.unwrap();
    }

    #[tokio::test]
    #[ignore]
    async fn the_sweeper_keeps_posted_blobs_and_two_instances_never_claim_the_same_object() {
        use crate::auth::tests::{row, test_db};

        let pool = test_db().await;
        let p = format!("sw{}-", std::process::id());
        let author = row(&pool, &format!("{p}a"), Some("h")).await;
        let friend = row(&pool, &format!("{p}f"), Some("h")).await;
        let (lo, hi) = (author.min(friend), author.max(friend));
        let posted = blob(&pool, author, lo, hi).await;
        let stale = blob(&pool, author, lo, hi).await;
        let (said, _) = insert(&pool, author, friend, "", None, None, (None, None), &[]).await.unwrap();
        let mut tx = pool.begin().await.unwrap();
        crate::shield_media::attach_dm(&mut tx, &[posted], author, friend, said).await.unwrap();
        tx.commit().await.unwrap();
        sqlx::query("UPDATE shield_blobs SET created_at = now() - interval '25 hours' WHERE id = ANY($1)").bind(vec![posted, stale]).execute(&pool).await.unwrap();
        crate::shield_media::drop_unposted(&pool, 24 * 3600).await.unwrap();
        let left: Vec<Uuid> = sqlx::query_scalar("SELECT id FROM shield_blobs WHERE id = ANY($1)").bind(vec![posted, stale]).fetch_all(&pool).await.unwrap();
        assert_eq!(left, vec![posted], "an old posted blob stays, an old unposted one goes");

        sqlx::query("INSERT INTO shield_blobs_gone (id) VALUES ($1) ON CONFLICT DO NOTHING").bind(posted).execute(&pool).await.unwrap();
        let mut one = pool.begin().await.unwrap();
        let mut two = pool.begin().await.unwrap();
        let first = crate::shield_media::claim_gone(&mut one, 10_000).await.unwrap();
        let second = crate::shield_media::claim_gone(&mut two, 10_000).await.unwrap();
        assert!(first.contains(&stale), "the swept blob's object is queued");
        assert!(!first.contains(&posted) && !second.contains(&posted), "a live blob's object is never claimed");
        assert!(first.iter().all(|id| !second.contains(id)), "a claimed object is skipped by the other instance");
        drop(two);
        drop(one);

        sqlx::query("DELETE FROM users WHERE id = ANY($1)").bind(vec![author, friend]).execute(&pool).await.unwrap();
        sqlx::query("DELETE FROM shield_blobs_gone WHERE id = ANY($1)").bind(vec![posted, stale]).execute(&pool).await.unwrap();
    }

    fn body(v: Value) -> TextBody {
        serde_json::from_value(v).unwrap()
    }

    #[test]
    fn only_a_known_mascot_sent_alone_is_a_mascot_line() {
        assert_eq!(asked_mascot(&body(json!({ "text": "hi" }))), Ok(None));
        assert_eq!(asked_mascot(&body(json!({ "kind": "text", "text": "hi" }))), Ok(None));
        assert_eq!(asked_mascot(&body(json!({ "kind": "mascot", "mascot": "wave" }))), Ok(Some(Mascot::Wave)));
        for mascot in ["bye", "hearts", "Wave", "wave ", "HEART", ""] {
            assert_eq!(asked_mascot(&body(json!({ "kind": "mascot", "mascot": mascot }))), Err(NO_SUCH_MASCOT), "{mascot:?} is not a mascot yet");
        }
        assert_eq!(asked_mascot(&body(json!({ "kind": "mascot" }))), Err(NO_SUCH_MASCOT));
        assert_eq!(asked_mascot(&body(json!({ "kind": "sticker", "mascot": "wave" }))), Err(NO_SUCH_KIND));
        assert_eq!(asked_mascot(&body(json!({ "text": "hi", "mascot": "wave" }))), Err(NO_SUCH_KIND));
        for extra in [json!({ "text": "hi" }), json!({ "images": ["x"] }), json!({ "image": "x" }), json!({ "video": "v" }), json!({ "audio": "a" }), json!({ "reply": 1 })] {
            let mut asked = json!({ "kind": "mascot", "mascot": "wave" });
            for (k, v) in extra.as_object().unwrap() {
                asked[k] = v.clone();
            }
            assert_eq!(asked_mascot(&body(asked)), Err(MASCOT_ALONE), "{extra}");
        }
        assert_eq!(Mascot::Wave.words(), "waved");
        for mood in ["heart", "angry", "cry", "laugh", "shock", "sleepy", "starry", "ok", "peace"] {
            let m = asked_mascot(&body(json!({ "kind": "mascot", "mascot": mood }))).unwrap().unwrap();
            assert_eq!(m.name(), mood);
            assert_eq!(m.words(), "sent a mood");
            assert!(!m.first_only(), "{mood} goes anytime");
        }
        assert!(Mascot::Wave.first_only());
    }

    #[tokio::test]
    #[ignore]
    async fn a_wave_only_starts_an_empty_chat() {
        use crate::auth::tests::{row, test_db};

        let pool = test_db().await;
        let p = format!("mw{}-", std::process::id());
        let a = row(&pool, &format!("{p}a"), Some("h")).await;
        let b = row(&pool, &format!("{p}b"), Some("h")).await;
        let c = row(&pool, &format!("{p}c"), Some("h")).await;
        let (waved, _) = insert_mascot(&pool, a, b, Mascot::Wave).await.unwrap().expect("a wave starts an empty chat");
        assert!(insert_mascot(&pool, b, a, Mascot::Wave).await.unwrap().is_none(), "no wave back once the chat has a line");
        assert!(insert_mascot(&pool, a, b, Mascot::Wave).await.unwrap().is_none(), "no second wave");
        insert(&pool, a, c, "hi", None, None, (None, None), &[]).await.unwrap();
        assert!(insert_mascot(&pool, c, a, Mascot::Wave).await.unwrap().is_none(), "no wave after words");
        let (hearted, _) = insert_mascot(&pool, c, a, Mascot::Heart).await.unwrap().expect("a mood goes after words");
        insert_mascot(&pool, b, a, Mascot::Peace).await.unwrap().expect("and after a wave");
        let said: LineRow = sqlx::query_as(&format!("{LINE_SELECT} WHERE d.id = $1")).bind(hearted).fetch_one(&pool).await.unwrap();
        let line = line_json(&said);
        assert_eq!((line["kind"].as_str(), line["mascot"].as_str(), line["text"].as_str()), (Some("mascot"), Some("heart"), Some("sent a mood")));
        let count: i64 = sqlx::query_scalar("SELECT count(*) FROM dms WHERE mascot IS NOT NULL AND (from_id = ANY($1) OR to_id = ANY($1))").bind(vec![a, b, c]).fetch_one(&pool).await.unwrap();
        assert_eq!(count, 3);
        let sql = format!("{LINE_SELECT} WHERE d.id = $1");
        let said: LineRow = sqlx::query_as(&sql).bind(waved).fetch_one(&pool).await.unwrap();
        let line = line_json(&said);
        assert_eq!(line["kind"], "mascot");
        assert_eq!(line["mascot"], "wave");
        assert_eq!(line["text"], "waved", "an older client shows the words");
        sqlx::query("DELETE FROM users WHERE id = ANY($1)").bind(vec![a, b, c]).execute(&pool).await.unwrap();
    }

    #[tokio::test]
    #[ignore]
    async fn one_mood_at_a_time_for_each_sender() {
        let url = std::env::var("REDIS_URL").unwrap_or_else(|_| "redis://127.0.0.1:6379/15".into());
        let r = crate::connect_redis(&url).await;
        let me = format!("mood{}-a", std::process::id());
        let you = format!("mood{}-b", std::process::id());
        mood_turn(&r, &me).await.expect("the first mood goes");
        let again = mood_turn(&r, &me).await.unwrap_err();
        assert_eq!(again.status(), StatusCode::TOO_MANY_REQUESTS, "a second mood inside the window waits");
        mood_turn(&r, &you).await.expect("another sender is not held up");
        tokio::time::sleep(std::time::Duration::from_millis(2100)).await;
        mood_turn(&r, &me).await.expect("a mood goes again after the window");
    }

    #[tokio::test]
    #[ignore]
    async fn a_deleted_dm_frees_only_media_said_nowhere_else() {
        use crate::auth::tests::{row, test_db};

        let pool = test_db().await;
        let p = format!("lg{}-", std::process::id());
        let me = row(&pool, &format!("{p}a"), Some("h")).await;
        let you = row(&pool, &format!("{p}b"), Some("h")).await;
        let third = row(&pool, &format!("{p}c"), Some("h")).await;
        let room = format!("{p}room");
        let picture = |posted: &'static str, a: Uuid, b: Uuid| {
            let pool = pool.clone();
            async move {
                sqlx::query_scalar::<_, Uuid>(
                    "INSERT INTO chat_images (id, mime, created_by, posted_kind, posted_dm_a, posted_dm_b, posted_group, posted_at)
                     VALUES (gen_random_uuid(), 'image/webp', $2, $1, CASE WHEN $1 = 'dm' THEN LEAST($2, $3) END, CASE WHEN $1 = 'dm' THEN GREATEST($2, $3) END, CASE WHEN $1 = 'group' THEN 'g' END, now()) RETURNING id",
                )
                .bind(posted)
                .bind(a)
                .bind(b)
                .fetch_one(&pool)
                .await
                .unwrap()
            }
        };
        let voice = |a: Uuid, b: Uuid| {
            let pool = pool.clone();
            async move {
                sqlx::query_scalar::<_, Uuid>(
                    "INSERT INTO chat_audio (id, mime, bytes, duration_ms, created_by, posted_kind, posted_dm_a, posted_dm_b, posted_at)
                     VALUES (gen_random_uuid(), 'audio/webm', 1, 1000, $1, 'dm', LEAST($1, $2), GREATEST($1, $2), now()) RETURNING id",
                )
                .bind(a)
                .bind(b)
                .fetch_one(&pool)
                .await
                .unwrap()
            }
        };

        let loose = picture("dm", me, you).await;
        let reversed = picture("dm", you, me).await;
        let in_group_line = picture("dm", me, you).await;
        let as_group_poster = picture("dm", me, you).await;
        let in_other_dm = picture("dm", me, you).await;
        let as_other_dm_poster = picture("dm", me, you).await;
        let first_in_group = picture("group", me, you).await;
        let other_pair = picture("dm", me, third).await;
        let pictures = [loose, reversed, in_group_line, as_group_poster, in_other_dm, as_other_dm_poster, first_in_group, other_pair];

        let voice_loose = voice(me, you).await;
        let voice_in_group = voice(me, you).await;
        let voice_in_other_dm = voice(me, you).await;
        let voices = [voice_loose, voice_in_group, voice_in_other_dm];

        let clip = Uuid::from_u128(rand::random());
        crate::history::store(&pool, &room, "1729000000000-0", (&format!("{p}a"), Some(me)), "hi", Some(&format!("{first_in_group},{in_group_line}")), (Some(&format!("{clip},{as_group_poster},1000")), Some(&format!("{voice_in_group},1000"))), true, &[], None, &[])
            .await
            .unwrap();
        let video = Video::parse(Some(&format!("{clip},{as_other_dm_poster},1000"))).unwrap();
        let audio = Audio::parse(Some(&format!("{voice_in_other_dm},1000"))).unwrap();
        insert(&pool, me, third, "again", Some(&format!("{other_pair}, {in_other_dm}")), None, (Some(&video), Some(&audio)), &[]).await.unwrap();

        let mut asked: Vec<String> = pictures.iter().map(Uuid::to_string).collect();
        asked.push("not a uuid".into());
        asked.push(loose.to_string().to_uppercase());
        let mut freed: Vec<Uuid> = only_here(&pool, PICTURES_ONLY_HERE, &asked, (me, you)).await.unwrap().into_iter().map(|(id, mime, _)| {
            assert_eq!(mime, "image/webp");
            id
        }).collect();
        freed.sort_unstable();
        let mut want = vec![loose, reversed];
        want.sort_unstable();
        assert_eq!(freed, want, "only pictures sent to this pair and said nowhere else");
        let back: Vec<Uuid> = only_here(&pool, PICTURES_ONLY_HERE, &asked, (you, me)).await.unwrap().into_iter().map(|(id, _, _)| id).collect();
        assert_eq!(back.len(), 2, "either side of the pair");

        let asked: Vec<String> = voices.iter().map(Uuid::to_string).collect();
        let freed: Vec<(Uuid, String, Option<String>)> = only_here(&pool, AUDIO_ONLY_HERE, &asked, (me, you)).await.unwrap();
        assert_eq!(freed, vec![(voice_loose, "audio/webm".to_string(), Some("dm".to_string()))]);
        assert!(only_here(&pool, AUDIO_ONLY_HERE, &[], (me, you)).await.unwrap().is_empty());

        sqlx::query("DELETE FROM chat_lines WHERE channel = $1").bind(&room).execute(&pool).await.unwrap();
        sqlx::query("DELETE FROM chat_images WHERE id = ANY($1)").bind(pictures.to_vec()).execute(&pool).await.unwrap();
        sqlx::query("DELETE FROM chat_audio WHERE id = ANY($1)").bind(voices.to_vec()).execute(&pool).await.unwrap();
        sqlx::query("DELETE FROM users WHERE id = ANY($1)").bind(vec![me, you, third]).execute(&pool).await.unwrap();
    }

    #[tokio::test]
    #[ignore]
    async fn a_board_post_keeps_a_picture_a_dm_let_go_of() {
        use crate::auth::tests::{row, test_db};

        let pool = test_db().await;
        let p = format!("lb{}-", std::process::id());
        let me = row(&pool, &format!("{p}a"), Some("h")).await;
        let you = row(&pool, &format!("{p}b"), Some("h")).await;
        let board: Uuid = sqlx::query_scalar("INSERT INTO boards (slug, name, hue, slot_cap, bump_limit, post_max, position) VALUES ($1, $1, 1, 10, 10, 100, 992) RETURNING id")
            .bind(format!("lb{}", std::process::id()))
            .fetch_one(&pool)
            .await
            .unwrap();
        let new_image = || {
            let pool = pool.clone();
            async move {
                sqlx::query_scalar::<_, Uuid>(
                    "INSERT INTO chat_images (id, mime, created_by, posted_kind, posted_dm_a, posted_dm_b, posted_at) VALUES (gen_random_uuid(), 'image/webp', $1, 'dm', LEAST($1, $2), GREATEST($1, $2), now()) RETURNING id",
                )
                .bind(me)
                .bind(you)
                .fetch_one(&pool)
                .await
                .unwrap()
            }
        };
        let thumb = new_image().await;
        let first = new_image().await;
        let more = new_image().await;
        let file_poster = new_image().await;
        let video_poster = new_image().await;
        let audio: Uuid = sqlx::query_scalar(
            "INSERT INTO chat_audio (id, mime, bytes, duration_ms, created_by, posted_kind, posted_dm_a, posted_dm_b, posted_at) VALUES (gen_random_uuid(), 'audio/webm', 1, 1000, $1, 'dm', LEAST($1, $2), GREATEST($1, $2), now()) RETURNING id",
        )
        .bind(me)
        .bind(you)
        .fetch_one(&pool)
        .await
        .unwrap();
        let video: Uuid = sqlx::query_scalar("INSERT INTO chat_videos (id, mime, bytes, duration_ms, poster, created_by) VALUES (gen_random_uuid(), 'video/mp4', 1, 1000, $1, $2) RETURNING id")
            .bind(video_poster)
            .bind(me)
            .fetch_one(&pool)
            .await
            .unwrap();
        let thread: Uuid = sqlx::query_scalar("INSERT INTO board_threads (board_id, slug, subject, poster_hash, bump_limit, auto_archive, thumb_image_id) VALUES ($1, 'kept', 'kept', '\x01', 10, true, $2) RETURNING id")
            .bind(board)
            .bind(thumb)
            .fetch_one(&pool)
            .await
            .unwrap();
        sqlx::query("INSERT INTO board_anons (thread_id, poster_hash, anon) VALUES ($1, '\x01', 'a1')").bind(thread).execute(&pool).await.unwrap();
        let post: Uuid = sqlx::query_scalar("INSERT INTO board_posts (thread_id, author_id, poster_hash, anon, body, image_id, audio_id) VALUES ($1, $2, '\x01', 'a1', 'kept', $3, $4) RETURNING id")
            .bind(thread)
            .bind(me)
            .bind(first)
            .bind(audio)
            .fetch_one(&pool)
            .await
            .unwrap();
        sqlx::query("INSERT INTO board_post_images (post_id, image_id, position) VALUES ($1, $2, 1)").bind(post).bind(more).execute(&pool).await.unwrap();
        sqlx::query("INSERT INTO board_post_files (kind, mime, name, bytes, s3_key, poster, post_id) VALUES ('pdf', 'application/pdf', 'a.pdf', 1, 'k', $1, $2)").bind(file_poster).bind(post).execute(&pool).await.unwrap();
        sqlx::query("INSERT INTO board_post_files (kind, mime, name, bytes, video_id) VALUES ('video', 'video/mp4', 'a.mp4', 1, $1)").bind(video).execute(&pool).await.unwrap();

        let all = [thumb, first, more, file_poster, video_poster];
        let asked: Vec<String> = all.iter().map(Uuid::to_string).collect();
        assert!(only_here(&pool, PICTURES_ONLY_HERE, &asked, (me, you)).await.unwrap().is_empty(), "a board holds every one");
        assert!(only_here(&pool, AUDIO_ONLY_HERE, &[audio.to_string()], (me, you)).await.unwrap().is_empty());

        sqlx::query("DELETE FROM board_post_files WHERE poster = $1 OR video_id = $2").bind(file_poster).bind(video).execute(&pool).await.unwrap();
        sqlx::query("DELETE FROM board_post_images WHERE post_id = $1").bind(post).execute(&pool).await.unwrap();
        sqlx::query("DELETE FROM board_posts WHERE id = $1").bind(post).execute(&pool).await.unwrap();
        sqlx::query("DELETE FROM board_anons WHERE thread_id = $1").bind(thread).execute(&pool).await.unwrap();
        sqlx::query("DELETE FROM board_threads WHERE id = $1").bind(thread).execute(&pool).await.unwrap();
        sqlx::query("DELETE FROM boards WHERE id = $1").bind(board).execute(&pool).await.unwrap();
        sqlx::query("DELETE FROM chat_videos WHERE id = $1").bind(video).execute(&pool).await.unwrap();
        sqlx::query("DELETE FROM chat_images WHERE id = ANY($1)").bind(all.to_vec()).execute(&pool).await.unwrap();
        sqlx::query("DELETE FROM chat_audio WHERE id = $1").bind(audio).execute(&pool).await.unwrap();
        sqlx::query("DELETE FROM users WHERE id = ANY($1)").bind(vec![me, you]).execute(&pool).await.unwrap();
    }

    async fn sending(tag: &str) -> (AppState, Account, Account) {
        use crate::auth::tests::row;

        let url = std::env::var("TEST_DATABASE_URL").unwrap();
        let mut s = crate::test_state(crate::auth::tests::test_db().await, shield::Config::from_vars(|k| (k == "SHIELD_DMS").then(|| "1".to_owned()))).await;
        s.db = sqlx::postgres::PgPoolOptions::new().max_connections(8).connect(&url).await.unwrap();
        let mut two = Vec::new();
        for side in ["a", "b"] {
            let name = format!("{tag}{side}{}{}", std::process::id(), rand::random::<u16>());
            two.push(Account { id: row(&s.db, &name, Some("h")).await, name });
        }
        let (b, a) = (two.pop().unwrap(), two.pop().unwrap());
        for (x, y) in [(a.id, b.id), (b.id, a.id)] {
            sqlx::query("INSERT INTO follows (follower_id, followed_id) VALUES ($1, $2)").bind(x).bind(y).execute(&s.db).await.unwrap();
        }
        (s, a, b)
    }

    async fn nudged(s: &AppState, from: &Account, to: &Account, body: Value) -> i64 {
        let (lo, hi) = (from.id.min(to.id), from.id.max(to.id));
        let () = redis::cmd("DEL").arg(format!("shield:nudge:{lo}:{hi}")).query_async(&mut s.redis.clone()).await.unwrap();
        let body = serde_json::from_value::<Option<NudgeBody>>(body).unwrap().map(Json);
        let answer = nudge(State(s.clone()), Name(to.name.clone()), Me(Some(from.clone())), Ok(body)).await.unwrap();
        assert_eq!(answer.status(), StatusCode::CREATED);
        let bytes = axum::body::to_bytes(answer.into_body(), 10_000).await.unwrap();
        serde_json::from_slice::<Value>(&bytes).unwrap()["id"].as_i64().unwrap()
    }

    async fn dm(s: &AppState, from: &Account, to: &Account, key: Option<&str>, body: Value) -> Result<Value, String> {
        let mut headers = HeaderMap::new();
        if let Some(key) = key {
            headers.insert("idempotency-key", key.parse().unwrap());
        }
        let sent = send(State(s.clone()), Name(to.name.clone()), Me(Some(from.clone())), headers, Ok(Json(serde_json::from_value(body).unwrap()))).await;
        sent.map(|(_, Json(line))| line).map_err(|e| e.message().to_owned())
    }

    async fn dms_from(s: &AppState, from: &Account) -> i64 {
        sqlx::query_scalar("SELECT count(*) FROM dms WHERE from_id = $1").bind(from.id).fetch_one(&s.db).await.unwrap()
    }

    async fn forget(s: &AppState, who: &[&Account]) {
        let ids: Vec<Uuid> = who.iter().map(|a| a.id).collect();
        sqlx::query("DELETE FROM users WHERE id = ANY($1)").bind(ids).execute(&s.db).await.unwrap();
    }

    async fn takes_back(s: &AppState, me: &Account, friend: &Account, id: i64) {
        delete(State(s.clone()), Name(friend.name.clone()), Me(Some(me.clone())), Ok(Json(IdBody { id }))).await.ok().unwrap();
    }

    async fn notes_of(s: &AppState, me: &Account) -> Vec<(i64, String)> {
        sqlx::query_as("SELECT id, text FROM notifications WHERE user_id = $1 AND kind = 'dm' ORDER BY id").bind(me.id).fetch_all(&s.db).await.unwrap()
    }

    fn words(rows: &[(i64, String)]) -> Vec<&str> {
        rows.iter().map(|(_, text)| text.as_str()).collect()
    }

    #[tokio::test]
    #[ignore]
    async fn a_notice_goes_with_the_line_it_is_about() {
        let (s, ann, bob) = sending("ng").await;
        let mut ears = crate::events::tests::Ears::of(&[&bob.name, &bob.name, &ann.name]).await;
        let mut told = async || ears.heard("notify_removed").await.iter().map(|frames| frames.iter().map(|f| f["id"].as_i64().unwrap()).collect()).collect::<Vec<Vec<i64>>>();
        let says = async |text: &str| dm(&s, &ann, &bob, None, json!({ "text": text })).await.unwrap()["id"].as_i64().unwrap();
        let mut wrong: Vec<String> = Vec::new();

        let first = says("first").await;
        let second = says("second").await;
        let row = notes_of(&s, &bob).await[0].0;
        takes_back(&s, &ann, &bob, second).await;
        let (left, heard) = (notes_of(&s, &bob).await, told().await);
        if !left.is_empty() || heard != vec![vec![row], vec![row], vec![]] {
            wrong.push(format!("the newest of two unread: {left:?}, told {heard:?}"));
        }

        let third = says("third").await;
        takes_back(&s, &ann, &bob, first).await;
        let (left, heard) = (notes_of(&s, &bob).await, told().await);
        if words(&left) != ["third"] || heard != vec![Vec::<i64>::new(); 3] {
            wrong.push(format!("an older one: {left:?}, told {heard:?}"));
        }

        read(State(s.clone()), Name(ann.name.clone()), Me(Some(bob.clone())), Ok(Json(IdBody { id: third }))).await.unwrap();
        let fourth = says("fourth").await;
        let kept = notes_of(&s, &bob).await;
        takes_back(&s, &ann, &bob, third).await;
        let (left, heard) = (notes_of(&s, &bob).await, told().await);
        if words(&kept) != ["third", "fourth"] || words(&left) != ["fourth"] || heard != vec![vec![kept[0].0], vec![kept[0].0], vec![]] {
            wrong.push(format!("one already read: {kept:?} then {left:?}, told {heard:?}"));
        }

        read(State(s.clone()), Name(ann.name.clone()), Me(Some(bob.clone())), Ok(Json(IdBody { id: fourth }))).await.unwrap();
        says("fifth").await;
        let kept: Vec<i64> = notes_of(&s, &bob).await.iter().map(|(id, _)| *id).collect();
        unsay_plaintext(&s.db, &mut s.redis.clone(), &ann, &bob).await.ok().unwrap();
        let (left, mut heard) = (notes_of(&s, &bob).await, told().await);
        heard.iter_mut().for_each(|ids| ids.sort_unstable());
        if kept.len() != 2 || !left.is_empty() || heard != vec![kept.clone(), kept.clone(), vec![]] {
            wrong.push(format!("all of them together: {kept:?} then {left:?}, told {heard:?}"));
        }

        forget(&s, &[&ann, &bob]).await;
        assert!(wrong.is_empty(), "{}", wrong.join("\n"));
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore]
    async fn a_line_taken_back_before_its_notice_is_saved_leaves_none() {
        let (s, ann, bob) = sending("nb").await;
        let mut held = s.db.begin().await.unwrap();
        sqlx::query("SELECT 1 FROM users WHERE id = $1 FOR NO KEY UPDATE").bind(bob.id).execute(&mut *held).await.unwrap();
        let sent = tokio::spawn({
            let (s, ann, bob) = (s.clone(), ann.clone(), bob.clone());
            async move { dm(&s, &ann, &bob, None, json!({ "text": "too soon" })).await }
        });
        let id = tokio::time::timeout(std::time::Duration::from_secs(30), async {
            loop {
                if let Some(id) = sqlx::query_scalar::<_, i64>("SELECT id FROM dms WHERE from_id = $1").bind(ann.id).fetch_optional(&s.db).await.unwrap() {
                    break id;
                }
                tokio::time::sleep(std::time::Duration::from_millis(20)).await;
            }
        })
        .await
        .unwrap();
        takes_back(&s, &ann, &bob, id).await;
        held.commit().await.unwrap();
        sent.await.unwrap().unwrap();
        let left = notes_of(&s, &bob).await;
        forget(&s, &[&ann, &bob]).await;
        assert!(left.is_empty(), "{left:?}");
    }

    #[tokio::test]
    #[ignore]
    async fn a_notice_from_before_lines_were_kept_with_it_goes_when_it_is_surely_that_line() {
        let (s, ann, bob) = sending("no").await;
        let long = "w".repeat(200);
        let mut left = Vec::new();
        for (texts, take) in [(["hello", "bye"], 1), (["same", "same"], 1), (["short", long.as_str()], 1), (["one", "two"], 0)] {
            let mut ids = Vec::new();
            for text in texts {
                ids.push(dm(&s, &ann, &bob, None, json!({ "text": text })).await.unwrap()["id"].as_i64().unwrap());
            }
            sqlx::query("UPDATE notifications SET line_id = NULL WHERE user_id = $1").bind(bob.id).execute(&s.db).await.unwrap();
            takes_back(&s, &ann, &bob, ids[take]).await;
            left.push(notes_of(&s, &bob).await.into_iter().map(|(_, text)| text).collect::<Vec<_>>());
            sqlx::query("DELETE FROM dms WHERE from_id = $1").bind(ann.id).execute(&s.db).await.unwrap();
            sqlx::query("DELETE FROM notifications WHERE user_id = $1").bind(bob.id).execute(&s.db).await.unwrap();
        }
        forget(&s, &[&ann, &bob]).await;
        assert_eq!(left, [vec![], vec!["same".to_owned()], vec![], vec!["two".to_owned()]]);
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore]
    async fn send_again_a_dm_with_its_key_is_one_message() {
        let (s, ann, bob) = sending("dk").await;
        let key = Uuid::from_u128(rand::random()).to_string();
        let words = json!({ "text": "hello" });
        let mut at_once = tokio::task::JoinSet::new();
        for _ in 0..5 {
            let (s, ann, bob, key, words) = (s.clone(), ann.clone(), bob.clone(), key.clone(), words.clone());
            at_once.spawn(async move { dm(&s, &ann, &bob, Some(&key), words).await.unwrap()["id"].clone() });
        }
        let ids = at_once.join_all().await;
        let once = dms_from(&s, &ann).await;
        let theirs = dm(&s, &bob, &ann, Some(&key), json!({ "text": "mine" })).await.unwrap();
        for _ in 0..2 {
            dm(&s, &bob, &ann, None, json!({ "text": "old page" })).await.unwrap();
        }
        let from_bob = dms_from(&s, &bob).await;
        let again = dm(&s, &ann, &bob, Some(&key), words.clone()).await.unwrap();
        sqlx::query("DELETE FROM dms WHERE from_id = $1").bind(ann.id).execute(&s.db).await.unwrap();
        let after_delete = dm(&s, &ann, &bob, Some(&key), words).await.unwrap();
        forget(&s, &[&ann, &bob]).await;

        assert_eq!(once, 1, "messages after five sends at once");
        assert!(ids.iter().all(|id| *id == ids[0]), "{ids:?}");
        assert_eq!((&theirs["text"], &theirs["from"]), (&json!("mine"), &json!(bob.name)), "one key is one person's");
        assert_eq!(from_bob, 3, "a page with no key sends each message");
        assert_eq!((&again["id"], &again["text"], &again["to"]), (&ids[0], &json!("hello"), &json!(bob.name)));
        assert_ne!(after_delete["id"], ids[0], "a deleted message can be sent again");
    }

    #[tokio::test]
    #[ignore]
    async fn send_again_a_refused_dm_goes_through_with_the_same_key() {
        let (s, ann, bob) = sending("dr").await;
        let key = Uuid::from_u128(rand::random()).to_string();
        sqlx::query("DELETE FROM follows WHERE follower_id = $1").bind(bob.id).execute(&s.db).await.unwrap();
        let refused = dm(&s, &ann, &bob, Some(&key), json!({ "text": "hello" })).await;
        sqlx::query("INSERT INTO follows (follower_id, followed_id) VALUES ($1, $2)").bind(bob.id).bind(ann.id).execute(&s.db).await.unwrap();
        let sent = dm(&s, &ann, &bob, Some(&key), json!({ "text": "hello" })).await;
        let rows = dms_from(&s, &ann).await;
        forget(&s, &[&ann, &bob]).await;
        assert_eq!(refused.unwrap_err(), NOT_FRIENDS);
        assert_eq!((sent.unwrap()["text"].clone(), rows), (json!("hello"), 1));
    }

    #[tokio::test]
    #[ignore]
    async fn send_again_a_sealed_dm_in_a_new_envelope_is_one_message() {
        let (s, ann, bob) = sending("ds").await;
        let sealed = sealing(&s, &ann, &bob).await;
        sqlx::query("INSERT INTO dm_shield (a, b, enabled, changed_by, changed_at) VALUES (LEAST($1, $2), GREATEST($1, $2), true, $1, now())").bind(ann.id).bind(bob.id).execute(&s.db).await.unwrap();
        let envelope = || json!({ "kind": "sealed", "sealed": sealed() });
        let key = Uuid::from_u128(rand::random()).to_string();
        let first = dm(&s, &ann, &bob, Some(&key), envelope()).await.unwrap();
        let again = dm(&s, &ann, &bob, Some(&key), envelope()).await.unwrap();
        let rows = dms_from(&s, &ann).await;
        sqlx::query("DELETE FROM shield_keys WHERE user_id = $1").bind(bob.id).execute(&s.db).await.unwrap();
        let no_key = dm(&s, &ann, &bob, Some(&Uuid::from_u128(rand::random()).to_string()), envelope()).await;
        forget(&s, &[&ann, &bob]).await;
        assert_eq!(rows, 1, "messages after sending again");
        assert_eq!((&again["id"], &again["sealed"], &again["text"]), (&first["id"], &first["sealed"], &json!("")), "the envelope that was kept comes back");
        assert!(no_key.is_err(), "a refusal is still a refusal");
    }

    #[tokio::test]
    #[ignore]
    async fn direct_messages_carry_the_account_they_were_written_as() {
        let (s, ann, bob) = sending("dw").await;
        let changed = "who you post as changed";
        let key = Uuid::from_u128(rand::random()).to_string();
        let mut refused = Vec::new();
        for mut words in [json!({ "text": "hello" }), json!({ "kind": "plain", "text": "hello" }), json!({ "kind": "mascot", "mascot": "heart" }), json!({ "kind": "sealed", "sealed": {} })] {
            words["as"] = json!(bob.name);
            refused.push(dm(&s, &ann, &bob, Some(&key), words).await);
        }
        let none = dms_from(&s, &ann).await;
        let sent = dm(&s, &ann, &bob, Some(&key), json!({ "text": "hello", "as": ann.name })).await;
        let old_page = dm(&s, &ann, &bob, None, json!({ "text": "old page" })).await;
        let id = sent.as_ref().map(|line| line["id"].clone()).unwrap_or_default();
        let react = |by: &Account, to: &Account, written: &str| {
            let body = serde_json::from_value(json!({ "id": id, "emoji": "🔥", "on": true, "as": written })).unwrap();
            react(State(s.clone()), Name(to.name.clone()), Me(Some(by.clone())), Ok(Json(body)))
        };
        let other_react = react(&bob, &ann, &ann.name).await.map(|_| ());
        let own_react = react(&bob, &ann, &bob.name).await.map(|_| ());

        let nudged = |body: Option<Value>| nudge(State(s.clone()), Name(bob.name.clone()), Me(Some(ann.clone())), Ok(body.map(|b| Json(serde_json::from_value(b).unwrap()))));
        let other_nudge = nudged(Some(json!({ "as": bob.name }))).await.map(|_| ());
        let own_nudge = nudged(Some(json!({ "as": ann.name }))).await.map(|r| r.status());
        let old_nudge = nudged(None).await.map(|r| r.status());

        let renamed = Account { id: ann.id, name: format!("{}2", ann.name) };
        sqlx::query("UPDATE users SET name = $2, renamed_at = now() WHERE id = $1").bind(ann.id).bind(&renamed.name).execute(&s.db).await.unwrap();
        sqlx::query("INSERT INTO held_names (name, user_id, until) VALUES ($1, $2, now() + interval '30 days')").bind(&ann.name).bind(ann.id).execute(&s.db).await.unwrap();
        let before_rename = dm(&s, &renamed, &bob, None, json!({ "text": "old name", "as": ann.name })).await;
        let not_theirs = dm(&s, &bob, &renamed, None, json!({ "text": "held name", "as": ann.name })).await;
        let sent_in_all = dms_from(&s, &ann).await;
        forget(&s, &[&ann, &bob]).await;

        for one in refused {
            assert_eq!(one.unwrap_err(), changed);
        }
        assert_eq!(none, 0, "a refused message is not kept");
        assert_eq!(sent.unwrap()["from"], json!(ann.name));
        assert!(old_page.is_ok() && own_react.is_ok());
        let other_react = other_react.unwrap_err();
        assert_eq!((other_react.status(), other_react.message()), (StatusCode::CONFLICT, changed));
        assert_eq!(before_rename.unwrap()["from"], json!(renamed.name));
        assert_eq!(not_theirs.unwrap_err(), changed);
        let other_nudge = other_nudge.unwrap_err();
        assert_eq!((other_nudge.status(), other_nudge.message()), (StatusCode::CONFLICT, changed));
        assert_eq!((own_nudge.unwrap(), old_nudge.unwrap()), (StatusCode::CREATED, StatusCode::NO_CONTENT));
        assert_eq!(sent_in_all, 4);
    }

    #[tokio::test]
    #[ignore]
    async fn a_nudge_whose_read_mark_is_cut_is_still_sent() {
        use crate::auth::tests::let_go_after_a_cut;
        let (mut s, me, other) = sending("ncut").await;
        let pool = s.db.clone();
        s.db = crate::connect_postgres(&std::env::var("TEST_DATABASE_URL").unwrap(), true).await;
        sqlx::query("INSERT INTO dm_reads (reader_id, peer_id, last_read_id) VALUES ($1, $2, 0)").bind(me.id).bind(other.id).execute(&pool).await.unwrap();
        let mut held = pool.begin().await.unwrap();
        sqlx::query("SELECT 1 FROM dm_reads WHERE reader_id = $1 FOR UPDATE").bind(me.id).execute(&mut *held).await.unwrap();
        let (sent, ()) = tokio::join!(nudge(State(s.clone()), Name(other.name.clone()), Me(Some(me.clone())), Ok(None)), let_go_after_a_cut(held));
        let events: redis::streams::StreamRangeReply = redis::AsyncCommands::xrevrange_count(&mut s.redis.clone(), presence::EVENTS_KEY, "+", "-", 1000).await.unwrap();
        let told = events.ids.iter().filter(|e| e.get::<String>("type").as_deref() == Some("dm") && e.get::<String>("from_id") == Some(me.id.to_string())).count();
        let (kept, read): (i64, bool) = sqlx::query_as("SELECT count(*), bool_and(r.last_read_id = d.id) FROM dms d JOIN dm_reads r ON r.reader_id = d.from_id WHERE d.from_id = $1").bind(me.id).fetch_one(&pool).await.unwrap();
        sqlx::query("DELETE FROM users WHERE id = ANY($1)").bind(vec![me.id, other.id]).execute(&pool).await.unwrap();
        assert_eq!(sent.map(|r| r.status()).map_err(|e| e.message().to_owned()), Ok(StatusCode::CREATED));
        assert_eq!((kept, read, told), (1, true, 1));
    }
}
