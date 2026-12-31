use axum::body::Body;
use axum::extract::{FromRequestParts, MatchedPath, Request, State};
use axum::http::{HeaderMap, Method};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use futures_util::StreamExt;
use percent_encoding::percent_decode;

use crate::auth::{same_writer, writer_changed, Account, Me, Seen};
use crate::{ApiError, AppState};

pub(crate) const HEADER: &str = "x-page-account";
const MOST_DROPPED: usize = 32 * 1024 * 1024;

fn shown(headers: &HeaderMap) -> Option<String> {
    headers.get(HEADER).map(|raw| percent_decode(raw.as_bytes()).decode_utf8_lossy().into_owned())
}

#[derive(Debug, PartialEq)]
enum Rule {
    Free,
    Poster,
    Account,
}

fn rule(method: &Method, path: &str) -> Rule {
    if matches!(*method, Method::GET | Method::HEAD | Method::OPTIONS) {
        return Rule::Free;
    }
    match path {
        "/api/login" | "/api/signup" | "/api/logout" | "/api/logout-all" | "/api/oauth/signup" | "/api/oauth/handoff" | "/api/boards/{slug}/threads/{thread}/views" => Rule::Free,
        "/api/boards/{slug}/threads" | "/api/boards/{slug}/threads/{thread}/posts" | "/api/board-images" | "/api/board-audio" | "/api/board-files" => Rule::Poster,
        _ => Rule::Account,
    }
}

async fn allowed(s: &AppState, rule: Rule, me: Option<&Account>, shown: &str) -> Result<(), ApiError> {
    match (rule, me) {
        (Rule::Free, _) | (Rule::Account, None) => Ok(()),
        (Rule::Poster, _) if shown.trim().is_empty() => Ok(()),
        (Rule::Poster, None) => Err(writer_changed()),
        (Rule::Poster | Rule::Account, Some(me)) => same_writer(&s.db, me, Some(shown)).await,
    }
}

pub(crate) async fn drop_body(body: Body) {
    let mut chunks = body.into_data_stream();
    let mut dropped = 0;
    while let Some(Ok(chunk)) = chunks.next().await {
        dropped += chunk.len();
        if dropped > MOST_DROPPED {
            return;
        }
    }
}

pub(crate) async fn check(State(s): State<AppState>, req: Request, next: Next) -> Response {
    let Some(shown) = shown(req.headers()) else { return next.run(req).await };
    let rule = req.extensions().get::<MatchedPath>().map_or(Rule::Free, |path| rule(req.method(), path.as_str()));
    if rule == Rule::Free {
        return next.run(req).await;
    }
    let (mut parts, body) = req.into_parts();
    let me = match Me::from_request_parts(&mut parts, &s).await {
        Ok(Me(me)) => me,
        Err(e) => return e.into_response(),
    };
    if let Err(e) = allowed(&s, rule, me.as_ref(), &shown).await {
        drop_body(body).await;
        return e.into_response();
    }
    parts.extensions.insert(Seen(me));
    next.run(Request::from_parts(parts, body)).await
}

#[cfg(test)]
pub(crate) mod tests {
    use reqwest::Method as Verb;
    use serde_json::{json, Value};
    use uuid::Uuid;

    use super::*;
    use crate::auth::tests::{row, test_db};
    use crate::auth::open_login;

    fn header(value: &str) -> HeaderMap {
        HeaderMap::from_iter([(axum::http::HeaderName::from_static(HEADER), value.parse().unwrap())])
    }

    #[test]
    fn a_name_with_any_character_survives_the_header() {
        assert_eq!(shown(&HeaderMap::new()), None);
        for (sent, name) in [("", ""), ("ann_b-2", "ann_b-2"), ("%C5%BC%C3%B3%C5%82w%20%F0%9F%94%A5", "żółw 🔥"), ("a%25b%2Cc%3F%0D%0A%2B", "a%b,c?\r\n+"), ("%E6%9D%8E", "李")] {
            assert_eq!(shown(&header(sent)).as_deref(), Some(name));
        }
    }

    #[test]
    fn every_write_is_checked_but_signing_in_or_out_and_a_board_checks_only_a_named_account() {
        for path in ["/api/users/{name}/follow", "/api/groups/{group}/join", "/api/password", "/api/name", "/api/oauth/{provider}/unlink", "/api/boards/{slug}/threads/{thread}/posts/{post_id}/ask", "/api/shield/blobs"] {
            assert_eq!(rule(&Method::POST, path), Rule::Account, "{path}");
            assert_eq!(rule(&Method::GET, path), Rule::Free, "{path}");
        }
        for path in ["/api/login", "/api/signup", "/api/logout", "/api/logout-all", "/api/oauth/signup", "/api/oauth/handoff", "/api/boards/{slug}/threads/{thread}/views"] {
            assert_eq!(rule(&Method::POST, path), Rule::Free, "{path}");
        }
        for path in POSTING {
            assert_eq!(rule(&Method::POST, path), Rule::Poster, "{path}");
            assert_eq!(rule(&Method::GET, path), Rule::Free, "{path}");
        }
        assert_eq!(rule(&Method::DELETE, "/api/boards/{slug}/threads/{thread}/posts/{post_id}"), Rule::Account);
    }

    const POSTING: [&str; 5] = ["/api/boards/{slug}/threads", "/api/boards/{slug}/threads/{thread}/posts", "/api/board-images", "/api/board-audio", "/api/board-files"];

    pub(crate) struct Site {
        pub(crate) s: AppState,
        pub(crate) base: String,
    }

    struct Answer {
        status: u16,
        body: Value,
    }

    impl Answer {
        fn refused(&self) -> bool {
            self.status == 409 && self.body == json!({ "error": "who you post as changed", "code": "post_as_changed" })
        }
    }

    impl Site {
        pub(crate) async fn open() -> Site {
            let s = crate::test_state(test_db().await, crate::shield::Config::from_vars(|_| None)).await;
            let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
            let base = format!("http://{}", listener.local_addr().unwrap());
            let app = crate::router(s.clone());
            tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
            Site { s, base }
        }

        pub(crate) async fn person(&self, tag: &str) -> (Account, String) {
            let name = format!("{tag}{}{}", std::process::id(), rand::random::<u16>());
            let account = Account { id: row(&self.s.db, &name, Some("h")).await, name };
            let cookie = format!("login={}", open_login(&self.s.db, &account).await.unwrap());
            (account, cookie)
        }

        async fn send(&self, cookie: &str, shown: Option<&str>, verb: Verb, path: &str, body: Vec<u8>) -> Answer {
            let mut ask = reqwest::Client::new()
                .request(verb, format!("{}{path}", self.base))
                .header("cookie", cookie)
                .header("x-forwarded-for", format!("test-{}", Uuid::from_u128(rand::random())))
                .header("content-type", "application/json")
                .body(body);
            if let Some(shown) = shown {
                ask = ask.header(HEADER, shown);
            }
            let res = ask.send().await.unwrap();
            Answer { status: res.status().as_u16(), body: serde_json::from_str(&res.text().await.unwrap()).unwrap_or(Value::Null) }
        }

        async fn count(&self, sql: &str, who: Uuid) -> i64 {
            sqlx::query_scalar(sql).bind(who).fetch_one(&self.s.db).await.unwrap()
        }

        pub(crate) async fn close(self, people: &[Uuid]) {
            tokio::time::sleep(std::time::Duration::from_millis(200)).await;
            for sql in [
                "DELETE FROM groups WHERE created_by_id = ANY($1)",
                "DELETE FROM follows WHERE follower_id = ANY($1) OR followed_id = ANY($1)",
                "DELETE FROM notifications WHERE user_id = ANY($1)",
                "DELETE FROM logins WHERE user_id = ANY($1)",
                "DELETE FROM held_names WHERE user_id = ANY($1)",
                "DELETE FROM users WHERE id = ANY($1)",
            ] {
                sqlx::query(sql).bind(people).execute(&self.s.db).await.unwrap();
            }
        }
    }

    pub(crate) async fn group_of(site: &Site, owner: &Account) -> String {
        let server = format!("pa{}{}", std::process::id(), rand::random::<u16>());
        sqlx::query("INSERT INTO groups (name, badge, color, created_by_id) VALUES ($1, 'P', '#ffffff', $2)").bind(&server).bind(owner.id).execute(&site.s.db).await.unwrap();
        for (at, (channel, kind)) in [("general", "text"), ("lounge", "voice")].into_iter().enumerate() {
            sqlx::query("INSERT INTO channels (server, name, created_by_id, position, kind, home) VALUES ($1, $2, $3, $4, $5, $6)")
                .bind(&server)
                .bind(channel)
                .bind(owner.id)
                .bind(at as i32)
                .bind(kind)
                .bind(at == 0)
                .execute(&site.s.db)
                .await
                .unwrap();
        }
        server
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore]
    async fn each_write_carries_the_account_the_page_shows() {
        let site = Site::open().await;
        let (ann, _) = site.person("paann").await;
        let (ben, cookie) = site.person("paben").await;
        let (cat, _) = site.person("pacat").await;
        let server = group_of(&site, &cat).await;
        let settings = json!({ "message": false });
        let writes = [
            ("follow", Verb::POST, format!("/api/users/{}/follow", cat.name), Value::Null),
            ("join", Verb::POST, format!("/api/groups/{server}/join"), Value::Null),
            ("favorite", Verb::POST, format!("/api/groups/{server}/favorite"), Value::Null),
            ("mute", Verb::PUT, format!("/api/groups/{server}/channels/general/mute"), Value::Null),
            ("primary group", Verb::PUT, format!("/api/groups/{server}/primary"), Value::Null),
            ("join voice", Verb::POST, format!("/api/groups/{server}/voice/lounge/join"), json!({ "tab": "t" })),
            ("call", Verb::POST, format!("/api/dm/{}/call", cat.name), json!({ "tab": "t" })),
            ("notification settings", Verb::PUT, "/api/notifications/settings".into(), settings),
            ("read notifications", Verb::PUT, "/api/notifications/read".into(), json!({ "id": 1 })),
            ("picture", Verb::POST, "/api/chat-images".into(), json!("not a picture")),
            ("delete a message", Verb::POST, format!("/api/dm/{}/delete", cat.name), json!({ "id": 1 })),
            ("password", Verb::POST, "/api/password".into(), json!({ "old": "x", "new": "x" })),
            ("rename", Verb::POST, "/api/name".into(), json!({ "name": "x", "password": "x" })),
            ("unlink", Verb::POST, "/api/oauth/google/unlink".into(), Value::Null),
            ("leave", Verb::POST, format!("/api/groups/{server}/leave"), Value::Null),
            ("unfollow", Verb::POST, format!("/api/users/{}/unfollow", cat.name), Value::Null),
        ];
        let rows = |who: Uuid| {
            let site = &site;
            async move {
                [
                    site.count("SELECT count(*) FROM follows WHERE follower_id = $1", who).await,
                    site.count("SELECT count(*) FROM memberships WHERE user_id = $1", who).await,
                    site.count("SELECT count(*) FROM user_group_favorites WHERE user_id = $1", who).await,
                ]
            }
        };

        let mut wrong = Vec::new();
        for (what, verb, path, body) in &writes {
            let raw = || if body.is_null() { Vec::new() } else { body.to_string().into_bytes() };
            let before = rows(ben.id).await;
            for shown in [ann.name.as_str(), ""] {
                let answer = site.send(&cookie, Some(shown), verb.clone(), path, raw()).await;
                if !answer.refused() || rows(ben.id).await != before {
                    wrong.push(format!("{what} shown as {shown:?}: {} {}", answer.status, answer.body));
                }
            }
            for shown in [None, Some(ben.name.to_uppercase())] {
                let answer = site.send(&cookie, shown.as_deref(), verb.clone(), path, raw()).await;
                if answer.refused() || answer.status >= 500 && *what != "call" && *what != "join voice" {
                    wrong.push(format!("{what} shown as {shown:?}: {} {}", answer.status, answer.body));
                }
            }
            if *what == "favorite" && rows(ben.id).await != [1, 1, 1] {
                wrong.push(format!("the follow, the join and the favorite are kept: {:?}", rows(ben.id).await));
            }
        }
        let after = (rows(ann.id).await, rows(ben.id).await);
        let signed_out = site.send("", Some(&ann.name), Verb::POST, &writes[0].2, Vec::new()).await;
        site.close(&[ann.id, ben.id, cat.id]).await;
        assert!(wrong.is_empty(), "{}", wrong.join("\n"));
        assert_eq!(after, ([0; 3], [0; 3]));
        assert_eq!(signed_out.status, 401);
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore]
    async fn signing_in_or_out_and_views_need_no_page_account() {
        let site = Site::open().await;
        let (ann, _) = site.person("poann").await;
        let (ben, cookie) = site.person("poben").await;
        let mut wrong = Vec::new();
        for path in ["/api/boards/none/threads/none/views", "/api/login", "/api/signup", "/api/oauth/signup", "/api/oauth/handoff", "/api/logout-all", "/api/logout"] {
            for shown in ["", ann.name.as_str()] {
                let answer = site.send(&cookie, Some(shown), Verb::POST, path, b"{}".to_vec()).await;
                if answer.refused() {
                    wrong.push(format!("{path} shown as {shown:?}"));
                }
            }
        }
        site.close(&[ann.id, ben.id]).await;
        assert!(wrong.is_empty(), "{}", wrong.join("\n"));
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore]
    async fn a_board_refuses_a_post_only_when_the_page_names_another_account() {
        let site = Site::open().await;
        let (ann, _) = site.person("bdann").await;
        let (ben, cookie) = site.person("bdben").await;
        let old = format!("{}-old", ben.name);
        sqlx::query("INSERT INTO held_names (name, user_id, until) VALUES ($1, $2, now() + interval '30 days')").bind(&old).bind(ben.id).execute(&site.s.db).await.unwrap();
        let mut wrong = Vec::new();
        for path in ["/api/boards/none/threads", "/api/boards/none/threads/none/posts", "/api/board-images", "/api/board-audio", "/api/board-files?name=a.txt"] {
            for (who, cookie, shown, refused) in [
                ("another account", cookie.as_str(), Some(ann.name.as_str()), true),
                ("nobody, the page an account", "", Some(ann.name.as_str()), true),
                ("a login that ended", "login=gone", Some(ann.name.as_str()), true),
                ("the same account", cookie.as_str(), Some(ben.name.as_str()), false),
                ("the same account, its old name", cookie.as_str(), Some(old.as_str()), false),
                ("an account, the page nobody", cookie.as_str(), Some(""), false),
                ("nobody", "", Some(""), false),
                ("an account, an older page", cookie.as_str(), None, false),
                ("nobody, an older page", "", None, false),
            ] {
                let answer = site.send(cookie, shown, Verb::POST, path, b"{}".to_vec()).await;
                if answer.refused() != refused {
                    wrong.push(format!("{path} by {who}: {} {}", answer.status, answer.body));
                }
            }
        }
        site.close(&[ann.id, ben.id]).await;
        assert!(wrong.is_empty(), "{}", wrong.join("\n"));
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore]
    async fn a_renamed_account_and_a_name_with_any_character_keep_writing() {
        let site = Site::open().await;
        let (ann, cookie) = site.person("prann").await;
        let (cat, other) = site.person("prcat").await;
        let path = format!("/api/users/{}/follow", cat.name);
        let odd = format!("żółw 🔥 a%b,{}", ann.name);
        sqlx::query("UPDATE users SET name = $2, renamed_at = now() WHERE id = $1").bind(ann.id).bind(&odd).execute(&site.s.db).await.unwrap();
        sqlx::query("INSERT INTO held_names (name, user_id, until) VALUES ($1, $2, now() + interval '30 days')").bind(&ann.name).bind(ann.id).execute(&site.s.db).await.unwrap();
        let encoded = percent_encoding::utf8_percent_encode(&odd, percent_encoding::NON_ALPHANUMERIC).to_string();
        let old_name = site.send(&cookie, Some(&ann.name), Verb::POST, &path, Vec::new()).await;
        let new_name = site.send(&cookie, Some(&encoded), Verb::POST, &path, Vec::new()).await;
        let not_theirs = site.send(&other, Some(&ann.name), Verb::POST, &format!("/api/users/{}/unfollow", cat.name), Vec::new()).await;
        site.close(&[ann.id, cat.id]).await;
        assert_eq!((old_name.status, new_name.status), (204, 204), "{} {}", old_name.body, new_name.body);
        assert!(not_theirs.refused(), "{} {}", not_theirs.status, not_theirs.body);
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore]
    async fn a_refused_upload_is_answered_after_its_last_byte() {
        let site = Site::open().await;
        let (ann, _) = site.person("puann").await;
        let (ben, cookie) = site.person("puben").await;
        let mut answers = Vec::new();
        for path in ["/api/chat-images", "/api/chat-videos", "/api/chat-audio", "/api/board-images", "/api/board-audio", "/api/board-files?name=a.txt"] {
            answers.push((path, site.send(&cookie, Some(&ann.name), Verb::POST, path, vec![7; 10 * 1024 * 1024]).await));
        }
        site.close(&[ann.id, ben.id]).await;
        for (path, answer) in answers {
            assert!(answer.refused(), "{path}: {} {}", answer.status, answer.body);
        }
    }
}
