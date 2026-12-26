use axum::extract::rejection::QueryRejection;
use axum::extract::{Query, State};
use axum::http::{HeaderMap, StatusCode};
use axum::response::Response;
use axum::routing::get;
use axum::Router;
use chrono::{DateTime, Utc};
use serde::Deserialize;
use serde_json::{json, Value};
use sqlx::PgPool;
use uuid::Uuid;

use crate::auth::{counted_ip, Me};
use crate::boards::{poster_from, private_json};
use crate::follows::{SEARCH_PER_MINUTE, SEARCH_WINDOW_SECS};
use crate::site_search::{Place, PLACE_COLS};
use crate::{ApiError, AppState};

const THREADS: i64 = 20;
const POSTS_READ: i64 = 1000;
const UNREAD_COUNTED: i64 = 100;
const STILL_LISTED: &str = "b.archived_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM board_filter_boards f WHERE f.user_id = $1 AND f.board_id = b.id)
    AND NOT EXISTS (SELECT 1 FROM board_filter_hides h WHERE h.user_id = $1 AND h.thread_id = t.id)";

#[derive(sqlx::FromRow)]
struct Listed {
    #[sqlx(flatten)]
    place: Place,
    at: Option<DateTime<Utc>>,
}

fn shown(rows: Vec<Listed>) -> Vec<Value> {
    rows.into_iter()
        .map(|row| {
            let mut shown = row.place.shown();
            shown["at"] = json!(row.at.map(|at| at.timestamp_millis()));
            shown
        })
        .collect()
}

fn posted_sql() -> String {
    format!(
        "SELECT {PLACE_COLS}, own.at
         FROM (
           SELECT thread_id, max(public_id) AS newest, max(created_at) AS at
           FROM (SELECT thread_id, public_id, created_at FROM board_posts WHERE poster_hash = $2 ORDER BY public_id DESC LIMIT $3) mine
           GROUP BY thread_id
         ) own JOIN board_threads t ON t.id = own.thread_id JOIN boards b ON b.id = t.board_id
         LEFT JOIN board_posts op ON op.thread_id = t.id AND op.is_op
         WHERE {STILL_LISTED}
         ORDER BY own.newest DESC
         LIMIT $4"
    )
}

async fn posted(db: &PgPool, me: Uuid, poster: &[u8]) -> Result<Vec<Value>, sqlx::Error> {
    sqlx::query_as(&posted_sql()).bind(me).bind(poster).bind(POSTS_READ).bind(THREADS).fetch_all(db).await.map(shown)
}

fn asked(raw: &str) -> (Vec<String>, Vec<String>) {
    raw.split(',').filter_map(|place| crate::askable(place).split_once('/')).take(THREADS as usize).map(|(board, slug)| (board.to_owned(), slug.to_owned())).unzip()
}

async fn opened(db: &PgPool, me: Option<Uuid>, raw: &str) -> Result<Vec<Value>, sqlx::Error> {
    let (boards, slugs) = asked(raw);
    if boards.is_empty() {
        return Ok(Vec::new());
    }
    let sql = format!(
        "SELECT {PLACE_COLS}, NULL::timestamptz AS at
         FROM unnest($2::text[], $3::text[]) AS r(board, slug) JOIN boards b ON b.slug = r.board JOIN board_threads t ON t.board_id = b.id AND t.slug = r.slug
         LEFT JOIN board_posts op ON op.thread_id = t.id AND op.is_op
         WHERE {STILL_LISTED}"
    );
    sqlx::query_as(&sql).bind(me).bind(boards).bind(slugs).fetch_all(db).await.map(shown)
}

#[derive(sqlx::FromRow)]
struct Watched {
    #[sqlx(flatten)]
    place: Place,
    at: DateTime<Utc>,
    unread: i64,
    listed: bool,
}

pub(crate) async fn watched(db: &PgPool, me: Uuid) -> Result<Value, sqlx::Error> {
    let sql = format!(
        "SELECT {PLACE_COLS}, w.created_at AS at, ({STILL_LISTED}) AS listed,
                (SELECT count(*) FROM (
                   SELECT 1 FROM board_posts p WHERE p.thread_id = t.id AND p.public_id > w.seen_public_id AND p.author_id IS DISTINCT FROM $1 LIMIT $2
                 ) fresh) AS unread
         FROM board_watches w JOIN board_threads t ON t.id = w.thread_id JOIN boards b ON b.id = t.board_id
         LEFT JOIN board_posts op ON op.thread_id = t.id AND op.is_op
         WHERE w.user_id = $1
         ORDER BY w.created_at DESC, w.thread_id"
    );
    let rows: Vec<Watched> = sqlx::query_as(&sql).bind(me).bind(UNREAD_COUNTED).fetch_all(db).await?;
    let (listed, away): (Vec<Watched>, Vec<Watched>) = rows.into_iter().partition(|row| row.listed);
    let watches: Vec<Value> = listed
        .into_iter()
        .map(|row| {
            let mut shown = row.place.shown();
            shown["at"] = json!(row.at.timestamp_millis());
            shown["unread"] = json!(row.unread);
            shown
        })
        .collect();
    Ok(json!({ "watches": watches, "away": away.iter().map(|row| row.place.path()).collect::<Vec<_>>() }))
}

#[derive(Deserialize)]
struct Asked {
    #[serde(default)]
    opened: String,
}

async fn my_threads(State(s): State<AppState>, Me(me): Me, headers: HeaderMap, q: Result<Query<Asked>, QueryRejection>) -> Result<Response, ApiError> {
    let Query(q) = q?;
    crate::auth::limit(&s, &format!("rl:my-threads:ip:{}", counted_ip(&headers)), SEARCH_WINDOW_SECS, SEARCH_PER_MINUTE, "too many tries. wait a minute").await?;
    let posted = match &me {
        Some(account) => match poster_from(&headers, Some(account), false)? {
            Some(poster) => posted(&s.db, account.id, &poster.hash).await?,
            None => Vec::new(),
        },
        None => Vec::new(),
    };
    let opened = opened(&s.db, me.map(|a| a.id), &q.opened).await?;
    Ok(private_json(StatusCode::OK, json!({ "posted": posted, "opened": opened }), None))
}

pub(crate) fn routes() -> Router<AppState> {
    Router::new().route("/api/me/threads", get(my_threads))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::auth::tests::{row, test_db};
    use crate::auth::Account;

    #[test]
    fn opened_threads_are_read_as_board_and_slug_and_cut() {
        let split = |raw: &str| asked(raw).0.into_iter().zip(asked(raw).1).collect::<Vec<_>>();
        assert_eq!(split("tech/one,random/two"), [("tech".to_owned(), "one".to_owned()), ("random".to_owned(), "two".to_owned())]);
        assert_eq!(split(""), []);
        assert_eq!(split("tech,,a\0/b"), []);
        assert_eq!(asked(&"a/b,".repeat(500)).0.len(), THREADS as usize);
    }

    struct Shelf {
        s: AppState,
        run: String,
        boards: Vec<Uuid>,
        ann: Account,
        ben: Account,
    }

    fn hash(who: &Account) -> Vec<u8> {
        poster_from(&HeaderMap::new(), Some(who), false).unwrap().unwrap().hash
    }

    impl Shelf {
        async fn new() -> Shelf {
            if std::env::var("BOARD_POSTER_KEY").is_err() {
                std::env::set_var("BOARD_POSTER_KEY", "board-test-key-0123456789");
            }
            let s = crate::test_state(test_db().await, crate::shield::Config::from_vars(|_| None)).await;
            let run = format!("mt{}", &crate::boards::fresh_id().simple().to_string()[..10]);
            let mut boards = Vec::new();
            for end in ["on", "off", "hid"] {
                let id: Uuid = sqlx::query_scalar("INSERT INTO boards (slug, name, hue, slot_cap, bump_limit, post_max, archived_at) VALUES ($1, $1, 200, 100, 300, 2000, CASE WHEN $2 THEN now() END) RETURNING id")
                    .bind(format!("{run}{end}"))
                    .bind(end == "off")
                    .fetch_one(&s.db)
                    .await
                    .unwrap();
                boards.push(id);
            }
            let (one, two) = (format!("{run}ann"), format!("{run}ben"));
            let ann = Account { id: row(&s.db, &one, Some("h")).await, name: one };
            let ben = Account { id: row(&s.db, &two, Some("h")).await, name: two };
            Shelf { s, run, boards, ann, ben }
        }

        async fn thread(&self, board: usize, slug: &str, archived: bool) -> Uuid {
            sqlx::query_scalar(
                "INSERT INTO board_threads (board_id, slug, subject, poster_hash, bump_limit, auto_archive, archived_at, archive_reason, op_excerpt)
                 VALUES ($1, $2, 'about ' || $2, '\\x01', 300, true, CASE WHEN $3 THEN now() END, CASE WHEN $3 THEN 'end' END, 'first words') RETURNING id",
            )
            .bind(self.boards[board])
            .bind(slug)
            .bind(archived)
            .fetch_one(&self.s.db)
            .await
            .unwrap()
        }

        async fn post(&self, thread: Uuid, who: &Account) -> i64 {
            let hash = hash(who);
            sqlx::query("INSERT INTO board_anons (thread_id, poster_hash, anon) VALUES ($1, $2, left(encode($2, 'hex'), 16)) ON CONFLICT DO NOTHING").bind(thread).bind(&hash).execute(&self.s.db).await.unwrap();
            sqlx::query_scalar("INSERT INTO board_posts (thread_id, author_id, poster_hash, anon, body) VALUES ($1, $2, $3, left(encode($3, 'hex'), 16), 'a reply') RETURNING public_id")
                .bind(thread)
                .bind(who.id)
                .bind(&hash)
                .fetch_one(&self.s.db)
                .await
                .unwrap()
        }

        async fn ask(&self, who: Option<&Account>, opened: &str) -> (Option<String>, Value) {
            let me = Me(who.map(|a| Account { id: a.id, name: a.name.clone() }));
            let res = my_threads(State(self.s.clone()), me, HeaderMap::new(), Ok(Query(Asked { opened: opened.to_owned() }))).await.unwrap();
            let kept = res.headers().get("cache-control").map(|v| v.to_str().unwrap().to_owned());
            (kept, serde_json::from_slice(&axum::body::to_bytes(res.into_body(), usize::MAX).await.unwrap()).unwrap())
        }

        async fn star(&self, who: &Account, thread: Uuid, minutes_ago: i32) {
            sqlx::query("INSERT INTO board_watches (user_id, thread_id, created_at) VALUES ($1, $2, now() - make_interval(mins => $3))").bind(who.id).bind(thread).bind(minutes_ago).execute(&self.s.db).await.unwrap();
        }

        async fn clear(self) {
            for sql in [
                "DELETE FROM board_watches WHERE thread_id IN (SELECT id FROM board_threads WHERE board_id = ANY($1))",
                "DELETE FROM board_filter_hides WHERE thread_id IN (SELECT id FROM board_threads WHERE board_id = ANY($1))",
                "DELETE FROM board_filter_boards WHERE board_id = ANY($1)",
                "DELETE FROM board_posts WHERE thread_id IN (SELECT id FROM board_threads WHERE board_id = ANY($1))",
                "DELETE FROM board_anons WHERE thread_id IN (SELECT id FROM board_threads WHERE board_id = ANY($1))",
                "DELETE FROM board_threads WHERE board_id = ANY($1)",
                "DELETE FROM boards WHERE id = ANY($1)",
            ] {
                sqlx::query(sql).bind(&self.boards).execute(&self.s.db).await.unwrap();
            }
            sqlx::query("DELETE FROM users WHERE id = ANY($1)").bind(vec![self.ann.id, self.ben.id]).execute(&self.s.db).await.unwrap();
        }
    }

    fn slugs(list: &Value) -> Vec<&str> {
        list.as_array().unwrap().iter().map(|t| t["slug"].as_str().unwrap()).collect()
    }

    #[tokio::test]
    #[ignore]
    async fn an_account_reads_only_its_own_threads_newest_post_first() {
        let at = Shelf::new().await;
        let (one, two, old) = (at.thread(0, "one", false).await, at.thread(0, "two", false).await, at.thread(0, "old", true).await);
        for (thread, who) in [(old, &at.ann), (one, &at.ann), (two, &at.ann), (two, &at.ben), (one, &at.ann)] {
            at.post(thread, who).await;
        }
        let gone = at.thread(1, "gone", false).await;
        at.post(gone, &at.ann).await;
        let removed = at.thread(0, "removed", false).await;
        let post = at.post(removed, &at.ann).await;
        sqlx::query("DELETE FROM board_posts WHERE public_id = $1").bind(post).execute(&at.s.db).await.unwrap();
        let (kept, ann) = at.ask(Some(&at.ann), "").await;
        let (_, ben) = at.ask(Some(&at.ben), "").await;
        let (_, nobody) = at.ask(None, "").await;
        let hash = hash(&at.ann).iter().map(|b| format!("{b:02x}")).collect::<String>();
        let id = at.ann.id.to_string();
        at.clear().await;
        assert_eq!(kept.as_deref(), Some("private, no-store"));
        assert_eq!(slugs(&ann["posted"]), ["one", "two", "old"], "once each, by the newest own post, no removed board and no removed post");
        assert_eq!(ann["posted"][2]["archived"], json!(true));
        assert_eq!((&ann["posted"][0]["excerpt"], &ann["posted"][2]["excerpt"]), (&json!("first words"), &Value::Null));
        assert_eq!((&ann["posted"][0]["thumb"], &ann["posted"][0]["video"]), (&Value::Null, &json!(false)));
        assert!([&ann["posted"][0]["replies"], &ann["posted"][0]["images"], &ann["posted"][0]["lastPostAt"]].iter().all(|n| n.is_i64()));
        assert!(ann["posted"][0]["at"].as_i64().unwrap() >= ann["posted"][1]["at"].as_i64().unwrap());
        assert_eq!(slugs(&ben["posted"]), ["two"]);
        assert_eq!(nobody, json!({ "posted": [], "opened": [] }));
        let text = ann.to_string();
        assert!(!text.contains(&hash[..16]) && !text.contains(&id), "{text}");
    }

    #[tokio::test]
    #[ignore]
    async fn opened_threads_come_back_only_while_they_are_there_and_not_hidden() {
        let at = Shelf::new().await;
        let one = at.thread(0, "one", false).await;
        at.thread(0, "two", false).await;
        at.thread(1, "gone", false).await;
        let on_hidden = at.thread(2, "away", false).await;
        at.post(one, &at.ann).await;
        at.post(on_hidden, &at.ann).await;
        let run = &at.run;
        let opened = format!("{run}on/one,{run}on/two,{run}on/never,{run}off/gone,{run}hid/away");
        let sorted = |list: &Value| {
            let mut all = slugs(list).into_iter().map(str::to_owned).collect::<Vec<_>>();
            all.sort();
            all
        };
        let before = at.ask(Some(&at.ann), &opened).await.1;
        sqlx::query("INSERT INTO board_filter_boards (user_id, board_id) VALUES ($1, $2)").bind(at.ann.id).bind(at.boards[2]).execute(&at.s.db).await.unwrap();
        sqlx::query("INSERT INTO board_filter_hides (user_id, thread_id) VALUES ($1, $2)").bind(at.ann.id).bind(one).execute(&at.s.db).await.unwrap();
        let after = at.ask(Some(&at.ann), &opened).await.1;
        let ben = at.ask(Some(&at.ben), &opened).await.1;
        let nobody = at.ask(None, &opened).await.1;
        at.clear().await;
        assert_eq!((sorted(&before["opened"]), sorted(&before["posted"])), (vec!["away".into(), "one".into(), "two".into()], vec!["away".into(), "one".into()]));
        assert_eq!((sorted(&after["opened"]), sorted(&after["posted"])), (vec!["two".to_owned()], vec![]));
        assert_eq!(sorted(&ben["opened"]), ["away", "one", "two"], "what ann hides is only hidden for ann");
        assert_eq!((sorted(&nobody["opened"]), &nobody["posted"]), (vec!["away".into(), "one".into(), "two".into()], &json!([])));
    }

    #[tokio::test]
    #[ignore]
    async fn favorites_are_private_and_the_last_starred_comes_first() {
        let at = Shelf::new().await;
        let (one, two, old) = (at.thread(0, "one", false).await, at.thread(0, "two", false).await, at.thread(0, "old", true).await);
        for (thread, minutes) in [(one, 1), (two, 9), (old, 5)] {
            at.star(&at.ann, thread, minutes).await;
        }
        sqlx::query("UPDATE board_threads SET bumped_at = now() + interval '1 hour' WHERE id = $1").bind(two).execute(&at.s.db).await.unwrap();
        let ann = watched(&at.s.db, at.ann.id).await.unwrap();
        let ben = watched(&at.s.db, at.ben.id).await.unwrap();
        let opened = at.ask(Some(&at.ben), &format!("{0}on/one", at.run)).await.1;
        let run = at.run.clone();
        at.clear().await;
        assert_eq!(slugs(&ann["watches"]), ["one", "old", "two"], "by the star, not by the last reply");
        assert_eq!(ann["away"], json!([]));
        let (first, archived) = (&ann["watches"][0], &ann["watches"][1]);
        assert_eq!((&first["board"], &first["hue"], &first["subject"], &first["excerpt"]), (&json!(format!("{run}on")), &json!(200), &json!("about one"), &json!("first words")));
        assert_eq!((&first["thumb"], &first["video"], &first["unread"], &first["archived"]), (&Value::Null, &json!(false), &json!(0), &json!(false)));
        assert_eq!((&archived["archived"], &archived["excerpt"]), (&json!(true), &Value::Null));
        assert!(first["at"].as_i64().unwrap() > archived["at"].as_i64().unwrap());
        for part in opened["opened"][0].as_object().unwrap().keys() {
            assert!(first.get(part).is_some(), "a favorite has {part} as any thread of mine");
        }
        assert_eq!(ben, json!({ "watches": [], "away": [] }));
    }

    #[tokio::test]
    #[ignore]
    async fn favorites_on_a_hidden_or_removed_board_are_only_named() {
        let at = Shelf::new().await;
        let (one, off) = (at.thread(0, "one", false).await, at.thread(1, "gone", false).await);
        let (hidden, on_hidden) = (at.thread(0, "hidden", false).await, at.thread(2, "away", false).await);
        for (thread, minutes) in [(one, 1), (off, 2), (hidden, 3), (on_hidden, 4)] {
            at.star(&at.ann, thread, minutes).await;
            at.star(&at.ben, thread, minutes).await;
        }
        sqlx::query("INSERT INTO board_filter_boards (user_id, board_id) VALUES ($1, $2)").bind(at.ann.id).bind(at.boards[2]).execute(&at.s.db).await.unwrap();
        sqlx::query("INSERT INTO board_filter_hides (user_id, thread_id) VALUES ($1, $2)").bind(at.ann.id).bind(hidden).execute(&at.s.db).await.unwrap();
        let ann = watched(&at.s.db, at.ann.id).await.unwrap();
        let ben = watched(&at.s.db, at.ben.id).await.unwrap();
        let run = at.run.clone();
        at.clear().await;
        assert_eq!(slugs(&ann["watches"]), ["one"]);
        assert_eq!(ann["away"], json!([format!("{run}off/gone"), format!("{run}on/hidden"), format!("{run}hid/away")]));
        assert_eq!((slugs(&ben["watches"]), &ben["away"]), (vec!["one", "hidden", "away"], &json!([format!("{run}off/gone")])));
    }

    #[tokio::test]
    #[ignore]
    async fn a_favorite_counts_the_new_posts_of_others() {
        let at = Shelf::new().await;
        let one = at.thread(0, "one", false).await;
        let first = at.post(one, &at.ben).await;
        at.star(&at.ann, one, 1).await;
        let unread = async || watched(&at.s.db, at.ann.id).await.unwrap()["watches"][0]["unread"].clone();
        let mut counts = vec![unread().await];
        sqlx::query("UPDATE board_watches SET seen_public_id = $2 WHERE thread_id = $1").bind(one).bind(first).execute(&at.s.db).await.unwrap();
        counts.push(unread().await);
        at.post(one, &at.ann).await;
        counts.push(unread().await);
        at.post(one, &at.ben).await;
        counts.push(unread().await);
        for _ in 0..UNREAD_COUNTED {
            at.post(one, &at.ben).await;
        }
        counts.push(unread().await);
        at.clear().await;
        assert_eq!(counts, [json!(1), json!(0), json!(0), json!(1), json!(UNREAD_COUNTED)], "own posts are not new, and the count stops");
    }

    #[tokio::test]
    #[ignore]
    async fn own_posts_are_read_from_their_index() {
        let db = test_db().await;
        let mut tx = db.begin().await.unwrap();
        let slug = crate::boards::fresh_id().simple().to_string();
        let board: Uuid = sqlx::query_scalar("INSERT INTO boards (slug, name, hue, slot_cap, bump_limit, post_max) VALUES ($1, $1, 200, 100, 300, 2000) RETURNING id").bind(&slug).fetch_one(&mut *tx).await.unwrap();
        let thread: Uuid = sqlx::query_scalar("INSERT INTO board_threads (board_id, slug, subject, poster_hash, bump_limit, auto_archive) VALUES ($1, 'plan', 'plan', '\\x02', 300, true) RETURNING id").bind(board).fetch_one(&mut *tx).await.unwrap();
        sqlx::query("INSERT INTO board_posts (thread_id, poster_hash, anon, body) SELECT $1, decode(md5(n::text), 'hex'), n::text, 'of someone else' FROM generate_series(1, 300) n").bind(thread).execute(&mut *tx).await.unwrap();
        sqlx::query("ANALYZE board_posts").execute(&mut *tx).await.unwrap();
        sqlx::query("SET LOCAL enable_seqscan = off").execute(&mut *tx).await.unwrap();
        let plan: Vec<String> = sqlx::query_scalar(&format!("EXPLAIN {}", posted_sql())).persistent(false).bind(Uuid::nil()).bind(vec![1_u8]).bind(POSTS_READ).bind(THREADS).fetch_all(&mut *tx).await.unwrap();
        tx.rollback().await.unwrap();
        assert!(plan.join("\n").contains("board_posts_poster_idx"), "{}", plan.join("\n"));
    }
}
