use std::time::Duration;

use axum::extract::rejection::QueryRejection;
use axum::extract::{Query, State};
use axum::http::{HeaderMap, StatusCode};
use axum::response::Response;
use axum::routing::get;
use axum::Router;
use chrono::{DateTime, Utc};
use serde::Deserialize;
use serde_json::{json, Value};
use sqlx::{Executor, PgConnection, PgPool, Postgres};
use tokio::time::Instant;
use uuid::Uuid;

use crate::auth::{counted_ip, Me};
use crate::boards::{decode_archive, encode_pair, private_json};
use crate::db_pool::Cut;
use crate::follows::{clean_query, search_rows, SEARCH_PER_MINUTE, SEARCH_WINDOW_SECS};
use crate::{ApiError, AppState};

const EACH: i64 = 5;
const EACH_THREADS: i64 = 20;
const LETTERS_FROM: usize = 2;
const LETTERS_MOST: usize = 64;
const WORDS_MOST: usize = 6;
const WORD_ANYWHERE_FROM: usize = 3;
const LONGEST: Duration = Duration::from_millis(1500);
const LINE_LEAD: usize = 24;
const LINE_MOST: usize = 200;
const WORD_START: &str = r#"(^|[] \t\r\n.,;:!?"'()/#*_<>[{}|~`@&+=-])"#;
const GROUP_NAMED: &str = "(g.name || ' ' || COALESCE(g.slug, '') || ' ' || COALESCE(g.title, '') || ' #' || COALESCE(lpad(g.tag::text, 4, '0'), ''))";
const GROUP_WORDS: &str = "(g.name || ' ' || COALESCE(g.slug, '') || ' ' || COALESCE(g.title, '') || ' #' || COALESCE(lpad(g.tag::text, 4, '0'), '') || ' ' || g.badge || ' ' || g.about)";

#[derive(Debug, PartialEq)]
struct Word {
    text: String,
    op: &'static str,
    pattern: String,
}

#[derive(Debug, PartialEq)]
struct Asked {
    starts: String,
    words: Vec<Word>,
}

fn escaped(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for c in text.chars() {
        if matches!(c, '%' | '_' | '\\') {
            out.push('\\');
        }
        out.push(c);
    }
    out
}

fn starts_only(text: &str) -> bool {
    text.len() < WORD_ANYWHERE_FROM && text.chars().all(|c| c.is_ascii_alphanumeric())
}

fn word(text: &str) -> Word {
    let (op, pattern) = if starts_only(text) { ("~*", format!("{WORD_START}{text}")) } else { ("ILIKE", format!("%{}%", escaped(text))) };
    Word { text: text.to_owned(), op, pattern }
}

fn asked(raw: &str) -> Option<Asked> {
    let kept: String = raw.chars().map(|c| if c.is_control() { ' ' } else { c }).skip_while(|c| c.is_whitespace()).take(LETTERS_MOST).collect();
    let mut words: Vec<Word> = Vec::new();
    for text in kept.split_whitespace() {
        if words.len() < WORDS_MOST && !words.iter().any(|w| w.text == text) {
            words.push(word(text));
        }
    }
    if !words.iter().any(|w| w.text.chars().count() >= LETTERS_FROM) {
        return None;
    }
    let phrase = kept.split_whitespace().collect::<Vec<_>>().join(" ");
    Some(Asked { starts: format!("{}%", escaped(&phrase)), words })
}

impl Asked {
    fn held_in(&self, column: &str, first: usize) -> String {
        let each: Vec<String> = self.words.iter().enumerate().map(|(i, w)| format!("{column} {} ${}", w.op, first + i)).collect();
        format!("({})", each.join(" AND "))
    }

    fn line(&self, body: &str) -> String {
        let flat: Vec<char> = body.split_whitespace().collect::<Vec<_>>().join(" ").chars().collect();
        let low: Vec<char> = flat.iter().map(|c| c.to_lowercase().next().unwrap_or(*c)).collect();
        let at = self.words.iter().filter_map(|w| found_at(&low, w)).min().unwrap_or(0);
        let mut from = at.saturating_sub(LINE_LEAD);
        if from > 0 {
            from = (from..at).find(|i| flat[*i] == ' ').map_or(from, |i| i + 1);
        }
        let to = flat.len().min(from + LINE_MOST);
        let mut out: String = if from > 0 { "\u{2026}".into() } else { String::new() };
        out.extend(&flat[from..to]);
        if to < flat.len() {
            out.push('\u{2026}');
        }
        out
    }
}

fn found_at(low: &[char], word: &Word) -> Option<usize> {
    let want: Vec<char> = word.text.chars().map(|c| c.to_lowercase().next().unwrap_or(c)).collect();
    let whole = starts_only(&word.text);
    low.windows(want.len()).enumerate().find(|(i, part)| *part == want && (!whole || *i == 0 || !low[i - 1].is_alphanumeric())).map(|(i, _)| i)
}

macro_rules! ask {
    ($row:ty, $sql:expr, $asked:expr, $limit:expr) => {{
        let mut query = sqlx::query_as::<Postgres, $row>($sql).persistent(false).bind(&$asked.starts).bind($limit);
        for word in &$asked.words {
            query = query.bind(&word.pattern);
        }
        query
    }};
}

fn page<T>(mut rows: Vec<T>, most: i64, show: impl Fn(T) -> Value) -> Value {
    let more = rows.len() as i64 > most;
    rows.truncate(most as usize);
    json!({ "items": rows.into_iter().map(show).collect::<Vec<_>>(), "more": more })
}

fn counted(mut found: Value, total: Option<i64>) -> Value {
    if let Some(total) = total.filter(|_| found["more"] == json!(true)) {
        found["total"] = json!(total);
    }
    found
}

type BoardHit = (String, String, i16);

async fn boards(tx: &mut PgConnection, asked: &Asked) -> Result<Value, sqlx::Error> {
    let path = "('/' || b.slug || '/')";
    let sql = format!(
        "SELECT b.slug, b.name, b.hue FROM boards b
         WHERE b.archived_at IS NULL AND ({} OR {})
         ORDER BY (b.slug ILIKE $1 OR {path} ILIKE $1 OR b.name ILIKE $1) DESC, b.position, b.slug
         LIMIT $2",
        asked.held_in(path, 3),
        asked.held_in("b.name", 3)
    );
    let rows = ask!(BoardHit, &sql, asked, EACH + 1).fetch_all(tx).await?;
    Ok(page(rows, EACH, |(slug, title, hue)| json!({ "slug": slug, "title": title, "hue": hue })))
}

#[derive(sqlx::FromRow)]
pub(crate) struct Place {
    board: String,
    hue: i16,
    slug: String,
    subject: String,
    archived: bool,
    excerpt: Option<String>,
    no: Option<i64>,
    text: Option<String>,
    thumb_image_id: Option<Uuid>,
    lead_video: bool,
    thumb_removed: bool,
    thumb_cover: Option<String>,
    reply_count: i32,
    image_count: i32,
    last_post_at: Option<DateTime<Utc>>,
}

impl Place {
    pub(crate) fn path(&self) -> String {
        format!("{}/{}", self.board, self.slug)
    }

    pub(crate) fn shown(&self) -> Value {
        let shown = json!({
            "board": self.board, "hue": self.hue, "slug": self.slug, "subject": self.subject, "archived": self.archived,
            "excerpt": self.excerpt, "no": self.no, "text": self.text,
            "thumb": self.thumb_image_id.map(|id| format!("/api/chat-images/{id}")), "video": self.lead_video,
            "replies": self.reply_count, "images": self.image_count, "lastPostAt": self.last_post_at.map(|at| at.timestamp_millis()),
        });
        crate::boards::with_thumb(shown, self.thumb_removed, self.thumb_cover.as_deref())
    }
}

pub(crate) const PLACE_COLS: &str = concat!(
    "b.slug AS board, b.hue, t.slug, t.subject, t.archived_at IS NOT NULL AS archived, CASE WHEN t.archived_at IS NULL THEN t.op_excerpt END AS excerpt,
    op.public_id AS no, left(op.body, 300) AS text, t.thumb_image_id,
    EXISTS (SELECT 1 FROM board_post_files f WHERE f.post_id = op.id AND f.kind = 'video' AND (t.thumb_image_id IS NULL OR f.poster = t.thumb_image_id)) AS lead_video,
    EXISTS (SELECT 1 FROM media_removed r WHERE r.id = t.thumb_image_id) AS thumb_removed,
    (SELECT ",
    crate::board_nsfw::cover_sql!("still", "b.nsfw"),
    " FROM chat_images still WHERE still.id = t.thumb_image_id) AS thumb_cover, t.reply_count, t.image_count,
    (SELECT p.created_at FROM board_posts p WHERE p.thread_id = t.id ORDER BY p.public_id DESC LIMIT 1) AS last_post_at",
);

#[derive(sqlx::FromRow)]
struct ThreadHit {
    #[sqlx(flatten)]
    place: Place,
    at: DateTime<Utc>,
    body: String,
}

impl ThreadHit {
    fn shown(&self, asked: &Asked, titled: bool) -> Value {
        let mut shown = self.place.shown();
        shown["at"] = json!(self.at.timestamp_millis());
        shown["line"] = json!((!titled).then(|| asked.line(&self.body)));
        shown
    }
}

async fn threads(tx: &mut PgConnection, asked: &Asked) -> Result<Value, sqlx::Error> {
    let titled = asked.held_in("t.subject", 3);
    let sql = format!(
        "SELECT {PLACE_COLS}, t.created_at AS at, op.body
         FROM board_threads t JOIN boards b ON b.id = t.board_id JOIN board_posts op ON op.thread_id = t.id AND op.is_op
         WHERE b.archived_at IS NULL AND {titled}
         ORDER BY (t.subject ILIKE $1) DESC, t.created_at DESC, t.id DESC
         LIMIT $2"
    );
    let mut rows: Vec<(ThreadHit, bool)> = ask!(ThreadHit, &sql, asked, EACH_THREADS + 1).fetch_all(&mut *tx).await?.into_iter().map(|row| (row, true)).collect();
    let left = EACH_THREADS + 1 - rows.len() as i64;
    if left > 0 {
        let sql = format!(
            "SELECT {PLACE_COLS}, t.created_at AS at, op.body
             FROM board_posts op JOIN board_threads t ON t.id = op.thread_id JOIN boards b ON b.id = t.board_id
             WHERE op.is_op AND b.archived_at IS NULL AND {} AND NOT {titled} AND $1::text IS NOT NULL
             ORDER BY op.public_id DESC
             LIMIT $2",
            asked.held_in("op.body", 3)
        );
        rows.extend(ask!(ThreadHit, &sql, asked, left).fetch_all(tx).await?.into_iter().map(|row| (row, false)));
    }
    Ok(page(rows, EACH_THREADS, |(row, titled)| row.shown(asked, titled)))
}

#[derive(sqlx::FromRow)]
struct OnBoardHit {
    #[sqlx(flatten)]
    thread: ThreadHit,
    id: Uuid,
    titled: bool,
    archived_at: Option<DateTime<Utc>>,
}

type ArchivePlace = (DateTime<Utc>, Uuid);

#[derive(Clone, Copy)]
enum Start {
    Op(i64),
    Archive(Option<ArchivePlace>),
    ArchivedOp(i64),
}

async fn open_board(tx: &mut PgConnection, slug: &str, me: Option<Uuid>) -> Result<Option<Uuid>, sqlx::Error> {
    sqlx::query_scalar(
        "SELECT b.id FROM boards b
         WHERE b.slug = $1 AND b.archived_at IS NULL AND NOT EXISTS (SELECT 1 FROM board_filter_boards f WHERE f.user_id = $2 AND f.board_id = b.id)",
    )
    .bind(crate::askable(slug))
    .bind(me)
    .fetch_optional(tx)
    .await
}

async fn archive_place(tx: &mut PgConnection, board: Uuid, no: i64) -> Result<Option<ArchivePlace>, sqlx::Error> {
    sqlx::query_as("SELECT t.archived_at, t.id FROM board_posts p JOIN board_threads t ON t.id = p.thread_id WHERE p.public_id = $1 AND p.is_op AND t.board_id = $2 AND t.archived_at IS NOT NULL")
        .bind(no)
        .bind(board)
        .fetch_optional(tx)
        .await
}

fn on_board_sql(asked: &Asked, archived: bool) -> String {
    let (board, from, from_id) = (asked.words.len() + 3, asked.words.len() + 4, asked.words.len() + 5);
    let titled = asked.held_in("t.subject", 3);
    let (only, order) = if archived {
        (format!("t.archived_at IS NOT NULL AND (${from}::timestamptz IS NULL OR (t.archived_at, t.id) < (${from}, ${from_id}::uuid))"), "t.archived_at DESC, t.id DESC")
    } else {
        (format!("op.public_id < ${from}"), "op.public_id DESC")
    };
    let newest = |held: &str| {
        format!(
            "(SELECT op.public_id FROM board_threads t JOIN board_posts op ON op.thread_id = t.id AND op.is_op
              WHERE t.board_id = ${board} AND {only} AND {held}
              ORDER BY {order} LIMIT $2)"
        )
    };
    format!(
        "SELECT {PLACE_COLS}, t.created_at AS at, op.body, t.id, {titled} AS titled, t.archived_at
         FROM ({} UNION {}) hit JOIN board_posts op ON op.public_id = hit.public_id JOIN board_threads t ON t.id = op.thread_id JOIN boards b ON b.id = t.board_id
         WHERE $1::text IS NOT NULL
         ORDER BY {order}
         LIMIT $2",
        newest(&titled),
        newest(&asked.held_in("op.body", 3))
    )
}

async fn on_board(tx: &mut PgConnection, asked: &Asked, board: Uuid, from: Start) -> Result<Value, sqlx::Error> {
    let from = match from {
        Start::ArchivedOp(no) => match archive_place(tx, board, no).await? {
            Some(place) => Start::Archive(Some(place)),
            None => return Ok(json!({ "items": [], "more": false })),
        },
        from => from,
    };
    let sql = on_board_sql(asked, !matches!(from, Start::Op(_)));
    let query = ask!(OnBoardHit, &sql, asked, EACH_THREADS + 1).bind(board);
    let query = match from {
        Start::Op(no) | Start::ArchivedOp(no) => query.bind(no),
        Start::Archive(place) => query.bind(place.map(|p| p.0)).bind(place.map(|p| p.1)),
    };
    let rows = query.fetch_all(tx).await?;
    let last = rows.get(EACH_THREADS as usize - 1).filter(|_| rows.len() as i64 > EACH_THREADS && matches!(from, Start::Archive(_)));
    let next = last.and_then(|row| row.archived_at.map(|at| encode_pair(at, row.id)));
    let mut found = page(rows, EACH_THREADS, |row| {
        let mut shown = row.thread.shown(asked, row.titled);
        shown["archivedAt"] = json!(row.archived_at.map(|at| at.timestamp_millis()));
        shown
    });
    if let Some(next) = next {
        found["next"] = json!(next);
    }
    Ok(found)
}

#[derive(sqlx::FromRow)]
struct GroupHit {
    name: String,
    slug: String,
    title: Option<String>,
    tag: Option<i32>,
    color: String,
    icon: Option<i64>,
    about: String,
    mine: bool,
    members: i64,
    total: i64,
}

async fn groups(tx: &mut PgConnection, asked: &Asked, me: Option<Uuid>) -> Result<Value, sqlx::Error> {
    let viewer = asked.words.len() + 3;
    let mine = format!("EXISTS (SELECT 1 FROM memberships m WHERE m.group_name = g.name AND m.user_id = ${viewer})");
    let sql = format!(
        "SELECT g.name, COALESCE(g.slug, g.name) AS slug, g.title, g.tag, g.color, (EXTRACT(EPOCH FROM g.icon_at))::bigint AS icon, g.about, {mine} AS mine,
                (SELECT count(*) FROM memberships m WHERE m.group_name = g.name) AS members, count(*) OVER () AS total
         FROM groups g
         WHERE {} AND ((g.public AND NOT g.adult_content) OR {mine})
         ORDER BY (COALESCE(g.title, g.name) ILIKE $1) DESC, {} DESC, g.created_at DESC, g.name
         LIMIT $2",
        asked.held_in(GROUP_WORDS, 3),
        asked.held_in(GROUP_NAMED, 3)
    );
    let rows = ask!(GroupHit, &sql, asked, EACH + 1).bind(me).fetch_all(tx).await?;
    let total = rows.first().map(|row| row.total);
    let found = page(rows, EACH, |row| {
        json!({
            "name": row.name, "slug": row.slug, "title": row.title, "tag": row.tag, "color": row.color, "icon": row.icon, "mine": row.mine,
            "members": row.members, "line": asked.line(&row.about),
        })
    });
    Ok(counted(found, total))
}

async fn people(tx: &mut PgConnection, raw: &str, me: Option<Uuid>) -> Result<Value, sqlx::Error> {
    let q = clean_query(raw);
    let rows = if q.len() < LETTERS_FROM { Vec::new() } else { search_rows(tx, &q, me, EACH + 1).await? };
    let total = rows.first().map(|row| row.total);
    let found = page(rows, EACH, |row| {
        json!({ "name": row.name, "verified": row.verified, "oauth_verified": row.oauth_verified, "avatar": row.avatar, "following": row.following, "added_you": row.added_you })
    });
    Ok(counted(found, total))
}

async fn within(tx: &mut PgConnection, until: Instant) -> Result<(), sqlx::Error> {
    let left = until.saturating_duration_since(Instant::now()).as_millis().max(1);
    tx.execute(format!("SET LOCAL statement_timeout = {left}").as_str()).await.map(|_| ())
}

fn nothing() -> Value {
    let none = json!({ "items": [], "more": false });
    json!({ "boards": none, "threads": none, "replies": none, "groups": none, "people": none })
}

async fn find(db: &PgPool, raw: &str, me: Option<Uuid>) -> Result<Value, sqlx::Error> {
    let Some(asked) = asked(raw) else { return Ok(nothing()) };
    let until = Instant::now() + LONGEST;
    let left = LONGEST.as_millis();
    let mut tx = db.begin_with(format!("BEGIN; SET LOCAL statement_timeout = {left}")).await?;
    let boards = boards(&mut tx, &asked).await?;
    let people = people(&mut tx, raw, me).await?;
    let groups = groups(&mut tx, &asked, me).await?;
    within(&mut tx, until).await?;
    let threads = threads(&mut tx, &asked).await?;
    tx.commit().await?;
    let mut found = nothing();
    for (kind, items) in [("boards", boards), ("threads", threads), ("groups", groups), ("people", people)] {
        found[kind] = items;
    }
    Ok(found)
}

async fn find_on(db: &PgPool, raw: &str, me: Option<Uuid>, board: &str, from: Start) -> Result<Value, sqlx::Error> {
    let mut found = nothing();
    let Some(asked) = asked(raw) else { return Ok(found) };
    let left = LONGEST.as_millis();
    let mut tx = db.begin_with(format!("BEGIN; SET LOCAL statement_timeout = {left}")).await?;
    if let Some(board) = open_board(&mut tx, board, me).await? {
        found["threads"] = on_board(&mut tx, &asked, board, from).await?;
    }
    tx.commit().await?;
    Ok(found)
}

#[derive(Deserialize)]
struct SearchQuery {
    #[serde(default)]
    q: String,
    board: Option<String>,
    before: Option<i64>,
    cursor: Option<String>,
    #[serde(default)]
    archived: bool,
}

impl SearchQuery {
    fn from(&self) -> Result<Start, ApiError> {
        Ok(match (self.archived, &self.cursor, self.before) {
            (false, _, before) => Start::Op(before.unwrap_or(i64::MAX)),
            (true, Some(cursor), _) => Start::Archive(Some(decode_archive(cursor)?)),
            (true, None, Some(no)) => Start::ArchivedOp(no),
            (true, None, None) => Start::Archive(None),
        })
    }
}

async fn search(State(s): State<AppState>, Me(me): Me, headers: HeaderMap, q: Result<Query<SearchQuery>, QueryRejection>) -> Result<Response, ApiError> {
    let Query(q) = q?;
    if asked(&q.q).is_none() {
        return Ok(private_json(StatusCode::OK, nothing(), None));
    }
    let from = q.from()?;
    crate::auth::limit(&s, &format!("rl:search-all:ip:{}", counted_ip(&headers)), SEARCH_WINDOW_SECS, SEARCH_PER_MINUTE, "too many searches. wait a minute").await?;
    let me = me.map(|a| a.id);
    let found = match &q.board {
        Some(board) => find_on(&s.db, &q.q, me, board, from).await,
        None => find(&s.db, &q.q, me).await,
    };
    let found = found.map_err(|e| {
        if e.cut() {
            ApiError::new(StatusCode::SERVICE_UNAVAILABLE, "search took too long")
        } else {
            e.into()
        }
    })?;
    Ok(private_json(StatusCode::OK, found, None))
}

pub(crate) fn routes() -> Router<AppState> {
    Router::new().route("/api/search/all", get(search))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::auth::tests::{row, test_db};

    fn words(raw: &str) -> Vec<String> {
        asked(raw).map(|a| a.words.into_iter().map(|w| w.pattern).collect()).unwrap_or_default()
    }

    #[test]
    fn wildcards_are_letters() {
        assert_eq!(words("50%_\\"), ["%50\\%\\_\\\\%"]);
        assert_eq!(asked("50% off").unwrap().starts, "50\\% off%");
    }

    #[test]
    fn a_search_needs_two_letters_together() {
        for raw in ["", " ", "a", "a b", "\0", " \n x "] {
            assert_eq!(asked(raw), None, "{raw:?}");
        }
        assert!(asked("ab").is_some());
        assert!(asked("\u{65e5}\u{672c}").is_some());
    }

    #[test]
    fn long_searches_are_cut() {
        assert_eq!(asked(&"x".repeat(500)).unwrap().words[0].text.len(), LETTERS_MOST);
        assert_eq!(words("aaa bbb ccc ddd eee fff ggg hhh").len(), WORDS_MOST);
        assert_eq!(words("aaa aaa aaa").len(), 1);
        assert_eq!(asked("  aaa \0 \n bbb ").unwrap().starts, "aaa bbb%");
    }

    #[test]
    fn two_letters_start_a_word_and_three_are_anywhere() {
        let ab = asked("ab").unwrap();
        assert_eq!((ab.words[0].op, ab.words[0].pattern.ends_with(")ab")), ("~*", true));
        let abc = asked("abc").unwrap();
        assert_eq!((abc.words[0].op, abc.words[0].pattern.as_str()), ("ILIKE", "%abc%"));
        assert_eq!(asked("c#").unwrap().words[0].op, "ILIKE");
    }

    #[test]
    fn the_line_starts_near_the_found_word() {
        let find = asked("needle").unwrap();
        assert_eq!(find.line("a needle\n\nhere"), "a needle here");
        let long = format!("{} Needle {}", "some words ".repeat(40), "more ".repeat(100));
        let line = find.line(&long);
        assert!(line.starts_with('\u{2026}') && line.ends_with('\u{2026}'), "{line}");
        assert!(line.find("Needle").unwrap() < 40, "{line}");
        assert!(line.chars().count() <= LINE_MOST + 2, "{line}");
        assert_eq!(asked("he").unwrap().line("the cheese he ate"), "the cheese he ate");
        assert_eq!(find.line(""), "");
        assert_eq!(find.line(&"\u{130}".repeat(300)).chars().count(), LINE_MOST + 1);
    }

    struct Shelf {
        db: PgPool,
        mark: String,
        shelf: Uuid,
        gone: Uuid,
    }

    impl Shelf {
        async fn new() -> Shelf {
            let db = test_db().await;
            let mark = format!("q{}", &crate::boards::fresh_id().simple().to_string()[..10]);
            let shelf = board(&db, &format!("{mark}on"), false).await;
            let gone = board(&db, &format!("{mark}off"), true).await;
            Shelf { db, mark, shelf, gone }
        }

        async fn thread(&self, board: Uuid, subject: &str, body: &str, archived: bool) -> (Uuid, String) {
            let slug = crate::boards::fresh_id().simple().to_string();
            let id: Uuid = sqlx::query_scalar(
                "INSERT INTO board_threads (board_id, slug, subject, poster_hash, bump_limit, auto_archive, archived_at, archive_reason, op_excerpt)
                 VALUES ($1, $2, $3, '\\x01', 300, true, CASE WHEN $4 THEN now() END, CASE WHEN $4 THEN 'end' END, $5) RETURNING id",
            )
            .bind(board)
            .bind(&slug)
            .bind(subject)
            .bind(archived)
            .bind(body.chars().take(140).collect::<String>())
            .fetch_one(&self.db)
            .await
            .unwrap();
            let picture = crate::boards::fresh_id();
            sqlx::query("INSERT INTO chat_images (id, mime) VALUES ($1, 'image/webp')").bind(picture).execute(&self.db).await.unwrap();
            sqlx::query("INSERT INTO board_anons (thread_id, poster_hash, anon) VALUES ($1, '\\x01', 'secretanon')").bind(id).execute(&self.db).await.unwrap();
            self.post(id, body, Some(picture)).await;
            (id, slug)
        }

        async fn post(&self, thread: Uuid, body: &str, first: Option<Uuid>) -> i64 {
            sqlx::query_scalar("INSERT INTO board_posts (thread_id, poster_hash, anon, is_op, body, image_id) VALUES ($1, '\\x01', 'secretanon', $2, $3, $4) RETURNING public_id")
                .bind(thread)
                .bind(first.is_some())
                .bind(body)
                .bind(first)
                .fetch_one(&self.db)
                .await
                .unwrap()
        }

        async fn group(&self, end: &str, public: bool, adult: bool) -> String {
            let name = format!("{}{end}", self.mark);
            sqlx::query("INSERT INTO groups (name, badge, color, about, public, adult_content) VALUES ($1, 'QQ', '#5865f2', 'about words', $2, $3)")
                .bind(&name)
                .bind(public)
                .bind(adult)
                .execute(&self.db)
                .await
                .unwrap();
            name
        }

        async fn join(&self, group: &str, who: Uuid, name: &str) {
            sqlx::query("INSERT INTO memberships (name, group_name, user_id) VALUES ($1, $2, $3)").bind(name).bind(group).bind(who).execute(&self.db).await.unwrap();
        }

        async fn find(&self, raw: &str, me: Option<Uuid>) -> Value {
            find(&self.db, raw, me).await.unwrap()
        }

        async fn find_on(&self, raw: &str, me: Option<Uuid>, end: &str, before: Option<i64>) -> Value {
            find_on(&self.db, raw, me, &format!("{}{end}", self.mark), Start::Op(before.unwrap_or(i64::MAX))).await.unwrap()
        }

        async fn find_archived(&self, raw: &str, from: Start) -> Value {
            find_on(&self.db, raw, None, &format!("{}on", self.mark), from).await.unwrap()
        }

        async fn clear(&self) {
            let boards = vec![self.shelf, self.gone];
            let pictures: Vec<Uuid> = sqlx::query_scalar("SELECT p.image_id FROM board_posts p JOIN board_threads t ON t.id = p.thread_id WHERE t.board_id = ANY($1) AND p.image_id IS NOT NULL").bind(&boards).fetch_all(&self.db).await.unwrap();
            for sql in [
                "DELETE FROM board_posts WHERE thread_id IN (SELECT id FROM board_threads WHERE board_id = ANY($1))",
                "DELETE FROM board_anons WHERE thread_id IN (SELECT id FROM board_threads WHERE board_id = ANY($1))",
                "DELETE FROM board_threads WHERE board_id = ANY($1)",
                "DELETE FROM boards WHERE id = ANY($1)",
            ] {
                sqlx::query(sql).bind(&boards).execute(&self.db).await.unwrap();
            }
            sqlx::query("DELETE FROM chat_images WHERE id = ANY($1)").bind(pictures).execute(&self.db).await.unwrap();
            for sql in ["DELETE FROM chat_lines WHERE channel LIKE $1", "DELETE FROM memberships WHERE group_name LIKE $1", "DELETE FROM groups WHERE name LIKE $1", "DELETE FROM users WHERE name LIKE $1"] {
                sqlx::query(sql).bind(format!("{}%", self.mark)).execute(&self.db).await.unwrap();
            }
        }
    }

    async fn board(db: &PgPool, slug: &str, archived: bool) -> Uuid {
        sqlx::query_scalar("INSERT INTO boards (slug, name, hue, slot_cap, bump_limit, post_max, archived_at) VALUES ($1, $1, 200, 100, 300, 2000, CASE WHEN $2 THEN now() END) RETURNING id")
            .bind(slug)
            .bind(archived)
            .fetch_one(db)
            .await
            .unwrap()
    }

    fn all(found: &Value, kind: &str, key: &str) -> Vec<String> {
        found[kind]["items"].as_array().unwrap().iter().map(|item| item[key].as_str().map_or_else(|| item[key].to_string(), str::to_owned)).collect()
    }

    #[tokio::test]
    #[ignore]
    async fn only_listed_things_are_found() {
        let at = Shelf::new().await;
        let mark = at.mark.clone();
        let (open, slug) = at.thread(at.shelf, &format!("{mark} open"), "first words", false).await;
        let (_, old) = at.thread(at.shelf, "plain title", &format!("text with {mark} in it"), true).await;
        at.post(open, &format!("a reply with {mark} and {mark}reply"), None).await;
        let (hidden, _) = at.thread(at.gone, &format!("{mark} on a removed board"), &mark, false).await;
        at.post(hidden, &format!("{mark} reply on a removed board"), None).await;

        let public = at.group("open", true, false).await;
        let private = at.group("private", false, false).await;
        let adult = at.group("adult", true, true).await;
        let member = row(&at.db, &format!("{mark}ann"), Some("h")).await;
        let stranger = row(&at.db, &format!("{mark}ben"), Some("h")).await;
        at.join(&private, member, &format!("{mark}ann")).await;
        at.join(&adult, member, &format!("{mark}ann")).await;
        crate::history::store(&at.db, &format!("{public}/general"), "1-0", (&format!("{mark}ann"), Some(member)), &format!("chat line {mark}line"), None, (None, None), true, &[], None, &[]).await.unwrap();
        sqlx::query("INSERT INTO dms (from_id, to_id, text) VALUES ($1, $2, $3)").bind(member).bind(stranger).bind(format!("private {mark}line")).execute(&at.db).await.unwrap();

        let signed_out = at.find(&mark, None).await;
        let as_stranger = at.find(&mark, Some(stranger)).await;
        let as_member = at.find(&mark, Some(member)).await;
        let lines = at.find(&format!("{mark}line"), Some(member)).await;
        let reply = at.find(&format!("{mark}reply"), Some(member)).await;
        sqlx::query("DELETE FROM dms WHERE from_id = $1").bind(member).execute(&at.db).await.unwrap();
        at.clear().await;

        for found in [&signed_out, &as_stranger] {
            assert_eq!(all(found, "groups", "name"), [public.clone()], "no private and no adult group");
        }
        let mut own = all(&as_member, "groups", "name");
        own.sort();
        assert_eq!(own, [adult, public, private], "your own groups show for you");
        assert_eq!(all(&signed_out, "boards", "slug"), [format!("{mark}on")], "no removed board");
        assert_eq!(all(&signed_out, "threads", "slug"), [slug, old], "a title before a text, no thread of a removed board");
        assert_eq!(all(&signed_out, "threads", "archived"), ["false", "true"]);
        assert_eq!(all(&signed_out, "threads", "line"), ["null".to_owned(), format!("text with {mark} in it")]);
        assert_eq!(reply, nothing(), "no reply");
        assert_eq!(all(&signed_out, "people", "name"), [format!("{mark}ann"), format!("{mark}ben")]);
        assert!(!signed_out.to_string().contains("secretanon"));
        assert_eq!(lines, nothing(), "no chat line and no private message");
    }

    #[tokio::test]
    #[ignore]
    async fn a_person_comes_with_both_halves_of_a_friendship() {
        let at = Shelf::new().await;
        let mark = at.mark.clone();
        let me = row(&at.db, &format!("{mark}me"), Some("h")).await;
        for (end, added, added_you) in [("a", true, true), ("b", true, false), ("c", false, true), ("d", false, false)] {
            let them = row(&at.db, &format!("{mark}{end}"), Some("h")).await;
            for (from, to) in [added.then_some((me, them)), added_you.then_some((them, me))].into_iter().flatten() {
                sqlx::query("INSERT INTO follows (follower_id, followed_id) VALUES ($1, $2)").bind(from).bind(to).execute(&at.db).await.unwrap();
            }
        }
        let signed_in = at.find(&mark, Some(me)).await;
        let signed_out = at.find(&mark, None).await;
        at.clear().await;
        assert_eq!(all(&signed_in, "people", "name"), ["a", "b", "c", "d", "me"].map(|end| format!("{mark}{end}")));
        assert_eq!(all(&signed_in, "people", "following"), ["true", "true", "false", "false", "false"]);
        assert_eq!(all(&signed_in, "people", "added_you"), ["true", "false", "true", "false", "false"]);
        for half in ["following", "added_you"] {
            assert_eq!(all(&signed_out, "people", half), ["false"; 5], "nobody signed in has no friends");
        }
    }

    #[tokio::test]
    #[ignore]
    async fn people_and_groups_say_how_many_there_are_only_when_some_are_left_out() {
        let at = Shelf::new().await;
        let mark = at.mark.clone();
        let mut people = Vec::new();
        for n in 0..5 {
            people.push(row(&at.db, &format!("{mark}p{n}"), Some("h")).await);
            at.group(&format!("g{n}"), true, false).await;
        }
        for (n, who) in people.iter().take(3).enumerate() {
            at.join(&format!("{mark}g0"), *who, &format!("{mark}p{n}")).await;
        }
        let five = at.find(&mark, None).await;
        for n in 5..8 {
            row(&at.db, &format!("{mark}p{n}"), Some("h")).await;
        }
        at.group("g5", true, false).await;
        at.group("hidden", false, false).await;
        let many = at.find(&mark, None).await;
        at.clear().await;
        for kind in ["people", "groups"] {
            assert_eq!((&five[kind]["more"], &five[kind]["total"]), (&json!(false), &Value::Null), "{kind}");
        }
        assert_eq!((&many["people"]["more"], &many["people"]["total"]), (&json!(true), &json!(8)));
        assert_eq!((&many["groups"]["more"], &many["groups"]["total"]), (&json!(true), &json!(6)), "a private group is not counted");
        let first = five["groups"]["items"].as_array().unwrap().iter().find(|g| g["name"] == json!(format!("{mark}g0"))).unwrap();
        assert_eq!(first["members"], json!(3));
        let mut members = all(&five, "groups", "members");
        members.sort();
        assert_eq!(members, ["0", "0", "0", "0", "3"]);
    }

    #[tokio::test]
    #[ignore]
    async fn a_thread_comes_with_the_words_its_board_checks() {
        let at = Shelf::new().await;
        let mark = at.mark.clone();
        let far = format!("rotten {}{mark}", "some words ".repeat(40));
        at.thread(at.shelf, "found by its text", &far, false).await;
        at.thread(at.shelf, &format!("{mark} in the archive"), "rotten too", true).await;
        at.thread(at.shelf, &format!("{mark} in the title"), "a rotten text", false).await;
        let found = [at.find(&mark, None).await, at.find_on(&mark, None, "on", None).await];
        at.clear().await;
        for found in found {
            assert_eq!(all(&found, "threads", "excerpt"), ["a rotten text".to_owned(), "null".to_owned(), far.chars().take(140).collect()], "the board list checks the first words, the archive only the title");
            assert!(!all(&found, "threads", "line")[2].contains("rotten"), "the line alone does not tell");
        }
    }

    #[tokio::test]
    #[ignore]
    async fn a_thread_comes_with_the_picture_and_the_start_of_its_first_post() {
        let at = Shelf::new().await;
        let mark = at.mark.clone();
        let (still, _) = at.thread(at.shelf, &format!("{mark} picture"), &"long ".repeat(100), true).await;
        let (film, _) = at.thread(at.shelf, &format!("{mark} video"), "a clip", false).await;
        let (_, _) = at.thread(at.shelf, "plain words", &format!("only {mark} words"), false).await;
        for thread in [still, film] {
            sqlx::query("UPDATE board_threads SET thumb_image_id = (SELECT image_id FROM board_posts WHERE thread_id = $1 AND is_op) WHERE id = $1").bind(thread).execute(&at.db).await.unwrap();
        }
        let video: Uuid = sqlx::query_scalar("INSERT INTO chat_videos (id, mime, bytes, duration_ms, intended_kind) VALUES (gen_random_uuid(), 'video/mp4', 10, 1000, 'board') RETURNING id").fetch_one(&at.db).await.unwrap();
        sqlx::query(
            "INSERT INTO board_post_files (kind, mime, name, bytes, video_id, poster, post_id, posted_at)
             SELECT 'video', 'video/mp4', 'clip.mp4', 10, $2, image_id, id, now() FROM board_posts WHERE thread_id = $1 AND is_op",
        )
        .bind(film)
        .bind(video)
        .execute(&at.db)
        .await
        .unwrap();
        let picture = |thread: Uuid| sqlx::query_scalar::<_, String>("SELECT '/api/chat-images/' || image_id FROM board_posts WHERE thread_id = $1 AND is_op").bind(thread).fetch_one(&at.db);
        let (still, film) = (picture(still).await.unwrap(), picture(film).await.unwrap());
        let found = [at.find(&mark, None).await, at.find_on(&mark, None, "on", None).await];
        sqlx::query("DELETE FROM board_post_files WHERE post_id IN (SELECT p.id FROM board_posts p JOIN board_threads t ON t.id = p.thread_id WHERE t.board_id = $1)").bind(at.shelf).execute(&at.db).await.unwrap();
        sqlx::query("DELETE FROM chat_videos WHERE id = $1").bind(video).execute(&at.db).await.unwrap();
        at.clear().await;
        for found in found {
            let of = |subject: &str| found["threads"]["items"].as_array().unwrap().iter().find(|t| t["subject"].as_str().unwrap().ends_with(subject)).unwrap().clone();
            let (a, b, c) = (of(" picture"), of(" video"), of("plain words"));
            assert_eq!((&a["thumb"], &a["video"], a["text"].as_str().unwrap().len()), (&json!(still), &json!(false), 300));
            assert_eq!((&b["thumb"], &b["video"], &b["text"]), (&json!(film), &json!(true), &json!("a clip")));
            assert_eq!((&c["thumb"], &c["video"], &c["text"]), (&Value::Null, &json!(false), &json!(format!("only {mark} words"))));
            assert!([a, b, c].iter().all(|t| t["no"].is_i64()));
        }
    }

    #[tokio::test]
    #[ignore]
    async fn a_thread_comes_with_the_counts_of_its_board_card() {
        let at = Shelf::new().await;
        let mark = at.mark.clone();
        let (thread, _) = at.thread(at.shelf, &format!("{mark} counted"), "words", false).await;
        at.post(thread, "the last reply", None).await;
        sqlx::query("UPDATE board_threads SET reply_count = 7, image_count = 3 WHERE id = $1").bind(thread).execute(&at.db).await.unwrap();
        let last: DateTime<Utc> = sqlx::query_scalar("UPDATE board_posts SET created_at = created_at + interval '1 hour' WHERE thread_id = $1 AND NOT is_op RETURNING created_at").bind(thread).fetch_one(&at.db).await.unwrap();
        let found = [at.find(&mark, None).await, at.find_on(&mark, None, "on", None).await];
        at.clear().await;
        for found in found {
            let one = &found["threads"]["items"][0];
            assert_eq!((&one["replies"], &one["images"], &one["lastPostAt"]), (&json!(7), &json!(3), &json!(last.timestamp_millis())));
        }
    }

    #[tokio::test]
    #[ignore]
    async fn the_best_and_newest_come_first_and_each_kind_says_if_there_is_more() {
        let at = Shelf::new().await;
        let mark = at.mark.clone();
        let mut slugs = Vec::new();
        for (subject, body) in [("nothing", format!("old {mark}")), ("nothing", format!("new {mark}"))] {
            slugs.insert(0, at.thread(at.shelf, subject, &body, false).await.1);
        }
        slugs.insert(0, at.thread(at.shelf, &format!("has {mark}"), "", false).await.1);
        slugs.insert(0, at.thread(at.shelf, &format!("{mark} starts, old"), "", false).await.1);
        slugs.insert(0, at.thread(at.shelf, &format!("{mark} starts, new"), "", false).await.1);
        let five = at.find(&mark, None).await;
        at.thread(at.shelf, "nothing", &format!("newest 100%_{mark} number 3"), false).await;
        for _ in 0..15 {
            at.thread(at.shelf, "nothing", &format!("one of many {mark}"), false).await;
        }
        let many = at.find(&mark, None).await;
        let exact = at.find(&format!("100%_{mark}"), None).await;
        let wild = at.find(&format!("1%{mark}"), None).await;
        let both = at.find(&format!("number {mark} 3"), None).await;
        let short = at.find(&mark[..2], None).await;
        at.clear().await;
        assert_eq!(all(&five, "threads", "slug"), slugs);
        assert_eq!((&five["threads"]["more"], &many["threads"]["more"]), (&json!(false), &json!(true)));
        assert_eq!(many["threads"]["items"].as_array().unwrap().len(), 20);
        assert_eq!(exact["threads"]["items"].as_array().unwrap().len(), 1);
        assert_eq!(wild, nothing(), "a percent sign is a letter");
        assert_eq!(all(&both, "threads", "line"), [format!("newest 100%_{mark} number 3")], "every word has to be there");
        assert!(short["threads"]["items"].as_array().unwrap().iter().all(|t| t["subject"].is_string()));
    }

    #[tokio::test]
    #[ignore]
    async fn a_board_search_finds_only_the_threads_of_that_board() {
        let at = Shelf::new().await;
        let mark = at.mark.clone();
        let next = board(&at.db, &format!("{mark}next"), false).await;
        let (open, titled) = at.thread(at.shelf, &format!("a title with {mark}"), &format!("and a text with {mark}"), false).await;
        let (_, old) = at.thread(at.shelf, "plain title", &format!("text with {mark} in it"), true).await;
        at.post(open, &format!("{mark}reply"), None).await;
        at.thread(next, &format!("{mark} next door"), "words", false).await;
        at.thread(at.gone, &format!("{mark} on a removed board"), "words", false).await;
        at.group("group", true, false).await;
        let member = row(&at.db, &format!("{mark}ann"), Some("h")).await;
        let other = row(&at.db, &format!("{mark}ben"), Some("h")).await;
        let found = at.find_on(&mark, Some(member), "on", None).await;
        let reply = at.find_on(&format!("{mark}reply"), None, "on", None).await;
        let removed = at.find_on(&mark, None, "off", None).await;
        let unknown = at.find_on(&mark, None, "nowhere", None).await;
        let broken = at.find_on(&mark, None, "on\0", None).await;
        let short = at.find_on("a", None, "on", None).await;
        sqlx::query("INSERT INTO board_filter_boards (user_id, board_id) VALUES ($1, $2)").bind(member).bind(at.shelf).execute(&at.db).await.unwrap();
        let hidden = at.find_on(&mark, Some(member), "on", None).await;
        let shown = [at.find_on(&mark, Some(other), "on", None).await, at.find_on(&mark, None, "on", None).await];
        sqlx::query("DELETE FROM board_filter_boards WHERE user_id = $1").bind(member).execute(&at.db).await.unwrap();
        sqlx::query("DELETE FROM board_posts WHERE thread_id IN (SELECT id FROM board_threads WHERE board_id = $1)").bind(next).execute(&at.db).await.unwrap();
        sqlx::query("DELETE FROM board_anons WHERE thread_id IN (SELECT id FROM board_threads WHERE board_id = $1)").bind(next).execute(&at.db).await.unwrap();
        sqlx::query("DELETE FROM board_threads WHERE board_id = $1").bind(next).execute(&at.db).await.unwrap();
        sqlx::query("DELETE FROM boards WHERE id = $1").bind(next).execute(&at.db).await.unwrap();
        at.clear().await;
        assert_eq!(all(&found, "threads", "slug"), [old, titled], "newest first, each once, nothing of another board");
        assert_eq!(all(&found, "threads", "archived"), ["true", "false"]);
        assert_eq!(all(&found, "threads", "line"), [format!("text with {mark} in it"), "null".to_owned()]);
        for kind in ["boards", "replies", "groups", "people"] {
            assert_eq!(found[kind], nothing()[kind], "{kind}");
        }
        assert!(!found.to_string().contains("secretanon"));
        assert_eq!(shown, [found.clone(), found]);
        for (what, answer) in [("a reply", reply), ("a removed board", removed), ("an unknown board", unknown), ("a broken name", broken), ("one letter", short), ("a hidden board", hidden)] {
            assert_eq!(answer, nothing(), "{what}");
        }
    }

    #[tokio::test]
    #[ignore]
    async fn an_archive_search_finds_only_archived_threads_and_says_when() {
        let at = Shelf::new().await;
        let mark = at.mark.clone();
        let mut old = Vec::new();
        for n in 0..45_i64 {
            let (subject, body) = if n % 2 == 0 { (format!("{mark} title"), "words".to_owned()) } else { ("nothing".to_owned(), format!("text {mark}")) };
            let (id, slug) = at.thread(at.shelf, &subject, &body, true).await;
            let when: DateTime<Utc> = sqlx::query_scalar("UPDATE board_threads SET archived_at = date_trunc('day', now()) - $2 * interval '1 microsecond' WHERE id = $1 RETURNING archived_at")
                .bind(id)
                .bind((n * 7 % 45) / 10)
                .fetch_one(&at.db)
                .await
                .unwrap();
            old.push((when, id, slug));
        }
        for n in 0..25 {
            at.thread(at.shelf, &format!("{mark} open {n}"), &mark, false).await;
        }
        old.sort_by(|a, b| (b.0, b.1).cmp(&(a.0, a.1)));
        let mut pages = Vec::new();
        let mut from = Start::Archive(None);
        loop {
            let page = at.find_archived(&mark, from).await;
            let next = page["threads"]["next"].as_str().map(|next| decode_archive(next).unwrap());
            assert_eq!(page["threads"]["more"], json!(next.is_some()));
            pages.push(page);
            assert!(pages.len() <= 3, "the pages go on");
            let Some(next) = next else { break };
            from = Start::Archive(Some(next));
        }
        let no = pages[0]["threads"]["items"][19]["no"].as_i64().unwrap();
        let by_number = at.find_archived(&mark, Start::ArchivedOp(no)).await;
        let gone = at.find_archived(&mark, Start::ArchivedOp(0)).await;
        let nowhere = at.find_archived("zzqqxxnowhere", Start::Archive(None)).await;
        let taken_down = find_on(&at.db, &mark, None, &format!("{mark}off"), Start::Archive(None)).await.unwrap();
        let mixed = at.find_on(&mark, None, "on", None).await;
        at.clear().await;
        let slugs: Vec<String> = old.iter().map(|(_, _, slug)| slug.clone()).collect();
        assert_eq!(pages.iter().map(|page| all(page, "threads", "slug").len()).collect::<Vec<_>>(), [20, 20, 5]);
        assert_eq!(pages.iter().flat_map(|page| all(page, "threads", "slug")).collect::<Vec<_>>(), slugs);
        assert_eq!(pages[0]["threads"]["items"][0]["archivedAt"], json!(old[0].0.timestamp_millis()));
        assert_eq!(by_number, pages[1], "a page from before the cursor sends the number");
        assert_eq!((gone, nowhere, taken_down), (nothing(), nothing(), nothing()));
        assert_eq!(mixed["threads"]["items"][0]["archivedAt"], Value::Null, "an open thread");
        assert_eq!(mixed["threads"]["next"], Value::Null, "the open search goes by number");
    }

    #[tokio::test]
    #[ignore]
    async fn a_board_search_goes_on_where_it_stopped() {
        let at = Shelf::new().await;
        let mark = at.mark.clone();
        let mut slugs = Vec::new();
        for n in 0..45 {
            let (subject, body) = if n % 3 == 0 { (format!("{mark} title"), "words".to_owned()) } else { ("nothing".to_owned(), format!("text {mark}")) };
            slugs.insert(0, at.thread(at.shelf, &subject, &body, n % 2 == 0).await.1);
        }
        let mut pages = Vec::new();
        let mut before = None;
        loop {
            let page = at.find_on(&mark, None, "on", before).await;
            before = page["threads"]["items"].as_array().unwrap().last().unwrap()["no"].as_i64();
            let more = page["threads"]["more"] == json!(true);
            pages.push(all(&page, "threads", "slug"));
            if !more {
                break;
            }
        }
        let after = at.find_on(&mark, None, "on", before).await;
        at.clear().await;
        assert_eq!(pages.iter().map(Vec::len).collect::<Vec<_>>(), [20, 20, 5]);
        assert_eq!(pages.concat(), slugs);
        assert_eq!(after, nothing());
    }

    #[tokio::test]
    #[ignore]
    async fn the_search_reads_its_indexes() {
        let db = test_db().await;
        let mut tx = db.begin().await.unwrap();
        tx.execute("DROP INDEX board_posts_one_op; SET LOCAL enable_seqscan = off; SET LOCAL enable_indexscan = off").await.unwrap();
        for raw in ["abc", "ab"] {
            let asked = asked(raw).unwrap();
            for (column, from, index) in [
                ("t.subject", "board_threads t WHERE", "board_threads_subject_trgm_idx"),
                ("p.body", "board_posts p WHERE p.is_op AND", "board_posts_first_trgm_idx"),
                (GROUP_WORDS, "groups g WHERE", "groups_words_trgm_idx"),
            ] {
                let sql = format!("EXPLAIN SELECT 1 FROM {from} {} AND $1::text IS NOT NULL LIMIT $2", asked.held_in(column, 3));
                let mut query = sqlx::query_scalar::<_, String>(&sql).persistent(false).bind(&asked.starts).bind(EACH);
                for word in &asked.words {
                    query = query.bind(&word.pattern);
                }
                let plan = query.fetch_all(&mut *tx).await.unwrap().join("\n");
                assert!(plan.contains(index), "{raw}: {plan}");
            }
        }
        tx.rollback().await.unwrap();
    }
}
