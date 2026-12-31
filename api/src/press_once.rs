use axum::body::{to_bytes, Body};
use axum::extract::{FromRequestParts, MatchedPath, Request, State};
use axum::http::header::CONTENT_TYPE;
use axum::http::{HeaderMap, Method, StatusCode, Uri};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

use crate::auth::Me;
use crate::send_once::{self, Broke, Saved};
use crate::{ApiError, AppState};

pub(crate) const HEADER: &str = "x-press";
const GROUP: &str = "/api/groups/{group}/";
const MOST_KEPT: usize = 64 * 1024;
const LONGEST_WHAT: usize = 160;

struct Stopped(Response);

impl From<Broke> for Stopped {
    fn from(broke: Broke) -> Self {
        Stopped(match broke {
            Broke::Busy => ApiError::new(StatusCode::SERVICE_UNAVAILABLE, "no answer").into_response(),
            Broke::Crashed => ApiError::from(broke).into_response(),
        })
    }
}

fn is_press(method: &Method, path: &str) -> bool {
    matches!(*method, Method::POST | Method::PUT | Method::PATCH | Method::DELETE) && (path.starts_with(GROUP) || GROUP.strip_suffix('/') == Some(path))
}

fn pressed(headers: &HeaderMap) -> Option<String> {
    let raw = headers.get(HEADER).and_then(|raw| raw.to_str().ok());
    send_once::clean(raw).ok().flatten().map(str::to_owned)
}

fn what_of(method: &Method, uri: &Uri) -> String {
    let what = format!("press {method} {uri}");
    if what.len() <= LONGEST_WHAT {
        return what;
    }
    format!("press {:x}", Sha256::digest(what.as_bytes()))
}

async fn keep(saved: Saved, res: Response) -> Response {
    let (parts, body) = res.into_parts();
    let small = axum::body::HttpBody::size_hint(&body).upper().is_some_and(|size| size <= MOST_KEPT as u64);
    let ended = parts.status.is_success() || parts.status.is_server_error();
    if !ended || !small {
        return Response::from_parts(parts, body);
    }
    let Ok(bytes) = to_bytes(body, MOST_KEPT).await else { return StatusCode::INTERNAL_SERVER_ERROR.into_response() };
    if let Ok(said) = std::str::from_utf8(&bytes) {
        let kind = parts.headers.get(CONTENT_TYPE).and_then(|kind| kind.to_str().ok());
        saved.keep(&json!({ "status": parts.status.as_u16(), "type": kind, "body": said })).await;
    }
    Response::from_parts(parts, Body::from(bytes))
}

fn again(made: &Value) -> Option<Response> {
    let status = StatusCode::from_u16(u16::try_from(made["status"].as_u64()?).ok()?).ok()?;
    let mut res = Response::new(Body::from(made["body"].as_str()?.to_owned()));
    *res.status_mut() = status;
    if let Some(kind) = made["type"].as_str().and_then(|kind| kind.parse().ok()) {
        res.headers_mut().insert(CONTENT_TYPE, kind);
    }
    Some(res)
}

pub(crate) async fn check(State(s): State<AppState>, req: Request, next: Next) -> Response {
    let path = req.extensions().get::<MatchedPath>().map_or("", MatchedPath::as_str);
    let Some(id) = pressed(req.headers()).filter(|_| is_press(req.method(), path)) else { return next.run(req).await };
    let what = what_of(req.method(), req.uri());
    let (mut parts, body) = req.into_parts();
    let who = match Me::from_request_parts(&mut parts, &s).await {
        Ok(Me(me)) => me.map(|me| me.id),
        Err(e) => return e.into_response(),
    };
    let req = Request::from_parts(parts, body);
    let key = send_once::key_of(who, &what, Some(&id));
    let find = |made: Value| async move { Ok(again(&made)) };
    let write = |saved: Saved| async move { Ok(keep(saved, next.run(req).await).await) };
    send_once::once(&s.redis, key, find, write).await.unwrap_or_else(|Stopped(res)| res)
}

#[cfg(test)]
mod tests {
    use reqwest::Method as Verb;
    use uuid::Uuid;

    use super::*;
    use crate::page_account::tests::{group_of, Site};

    type Said = (u16, Value);

    async fn press(site: &Site, cookie: &str, id: Option<&str>, verb: Verb, path: &str, body: Value) -> Said {
        let mut ask = reqwest::Client::new()
            .request(verb, format!("{}{path}", site.base))
            .header("cookie", cookie)
            .header("x-forwarded-for", format!("test-{}", Uuid::from_u128(rand::random())))
            .json(&body);
        if let Some(id) = id {
            ask = ask.header(HEADER, id);
        }
        let res = ask.send().await.unwrap();
        (res.status().as_u16(), serde_json::from_str(&res.text().await.unwrap()).unwrap_or(Value::Null))
    }

    async fn joins(site: &Site, group: &str, who: Uuid) {
        sqlx::query("INSERT INTO memberships (user_id, name, group_name) SELECT id, name, $2 FROM users WHERE id = $1 ON CONFLICT DO NOTHING").bind(who).bind(group).execute(&site.s.db).await.unwrap();
    }

    #[test]
    fn only_a_write_to_a_group_is_a_press() {
        for (method, path, wanted) in [
            (Method::POST, "/api/groups/{group}/kick", true),
            (Method::DELETE, "/api/groups/{group}/channels/{channel}", true),
            (Method::DELETE, "/api/groups/{group}", true),
            (Method::PUT, "/api/groups/{group}/order", true),
            (Method::PATCH, "/api/groups/{group}/emotes/{id}", true),
            (Method::GET, "/api/groups/{group}/members/{name}", false),
            (Method::POST, "/api/groups", false),
            (Method::POST, "/api/login", false),
            (Method::POST, "", false),
        ] {
            assert_eq!(is_press(&method, path), wanted, "{method} {path}");
        }
    }

    #[test]
    fn a_press_is_remembered_under_a_short_name_of_its_own() {
        let me = Some(Uuid::from_u128(1));
        let name = |who: Option<Uuid>, method: Method, path: &str, id: &str| send_once::key_of(who, &what_of(&method, &path.parse().unwrap()), Some(id)).unwrap();
        let plain = "/api/groups/garden/channels/music";
        let long = format!("{plain}?x={}", "a".repeat(1_000));
        let names = [
            name(me, Method::PUT, plain, "k"),
            name(me, Method::PUT, &long, "k"),
            name(me, Method::PUT, &format!("{long}b"), "k"),
            name(me, Method::DELETE, &long, "k"),
            name(me, Method::PUT, &long, "l"),
            name(Some(Uuid::from_u128(2)), Method::PUT, &long, "k"),
        ];
        assert_eq!(names.iter().collect::<std::collections::HashSet<_>>().len(), names.len());
        assert_eq!(names[1], name(me, Method::PUT, &long, "k"));
        assert_eq!(names[0], format!("sent:{}:press PUT {plain}:k", Uuid::from_u128(1)), "the api before this one finds it too");
        let most = "a".repeat(80);
        for letters in 0..300 {
            let held = name(me, Method::DELETE, &format!("{plain}?x={}", "a".repeat(letters)), &most);
            assert!(held.len() < 300, "{letters}: {}", held.len());
        }
        assert!(names.iter().all(|name| name.len() < 200));
        let (group, uid) = ("g".repeat(32), Uuid::from_u128(1));
        assert!(what_of(&Method::DELETE, &format!("/api/groups/{group}/channels/{group}?uid={uid}").parse().unwrap()).contains(&group));
    }

    #[test]
    fn a_kept_answer_is_given_as_it_was() {
        let res = again(&json!({ "status": 201, "type": "application/json", "body": "{}" })).unwrap();
        assert_eq!((res.status(), res.headers()[CONTENT_TYPE].to_str().unwrap()), (StatusCode::CREATED, "application/json"));
        assert!(again(&json!({ "status": 204, "type": null, "body": "" })).unwrap().headers().is_empty());
        assert!(again(&Value::Null).is_none());
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore]
    async fn a_press_that_was_done_is_answered_the_same_when_it_comes_twice() {
        let site = Site::open().await;
        let (ann, cookie) = site.person("onann").await;
        let (ben, bens) = site.person("onben").await;
        let group = group_of(&site, &ann).await;
        joins(&site, &group, ann.id).await;
        sqlx::query("UPDATE memberships SET owner = true WHERE group_name = $1 AND user_id = $2").bind(&group).bind(ann.id).execute(&site.s.db).await.unwrap();
        let at = |rest: &str| format!("/api/groups/{group}/{rest}");
        let channel = json!({ "name": "music", "kind": "text", "about": "" });
        let kick = json!({ "name": ben.name });

        joins(&site, &group, ben.id).await;
        let mut wrong = Vec::new();
        for (what, verb, path, body, refused) in [
            ("add a channel", Verb::POST, at("channels"), channel.clone(), 409),
            ("delete a channel", Verb::DELETE, at("channels/music"), Value::Null, 404),
            ("kick", Verb::POST, at("kick"), kick.clone(), 404),
        ] {
            let id = Uuid::from_u128(rand::random()).to_string();
            let first = press(&site, &cookie, Some(&id), verb.clone(), &path, body.clone()).await;
            let second = press(&site, &cookie, Some(&id), verb.clone(), &path, body.clone()).await;
            if !(200..300).contains(&first.0) || first != second {
                wrong.push(format!("{what} sent twice: {first:?}, then {second:?}"));
            }
            for (how, id) in [("another press", Some(Uuid::from_u128(rand::random()).to_string())), ("an older page", None)] {
                let other = press(&site, &cookie, id.as_deref(), verb.clone(), &path, body.clone()).await;
                if other.0 != refused {
                    wrong.push(format!("{what}, {how}: {other:?}, not {refused}"));
                }
            }
            let theirs = press(&site, &bens, Some(&id), verb.clone(), &path, body.clone()).await;
            let nobody = press(&site, "", Some(&id), verb, &path, body).await;
            if (200..300).contains(&theirs.0) || nobody.0 != 401 {
                wrong.push(format!("{what}, another account: {theirs:?}, nobody: {nobody:?}"));
            }
        }

        let id = Uuid::from_u128(rand::random()).to_string();
        let gone = press(&site, &cookie, Some(&id), Verb::POST, &at("kick"), kick.clone()).await;
        joins(&site, &group, ben.id).await;
        let there = press(&site, &cookie, Some(&id), Verb::POST, &at("kick"), kick.clone()).await;
        joins(&site, &group, ben.id).await;
        let both = Uuid::from_u128(rand::random()).to_string();
        let path = at("kick");
        let (one, two) = tokio::join!(
            press(&site, &cookie, Some(&both), Verb::POST, &path, kick.clone()),
            press(&site, &cookie, Some(&both), Verb::POST, &path, kick.clone())
        );
        site.close(&[ann.id, ben.id]).await;
        assert!(wrong.is_empty(), "{}", wrong.join("\n"));
        assert_eq!((gone.0, there.0), (404, 204), "a refusal is not kept");
        assert_eq!((one.0, two.0), (204, 204), "both at once");
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore]
    async fn a_press_to_a_long_address_is_remembered_under_a_short_name() {
        let site = Site::open().await;
        let (ann, cookie) = site.person("olann").await;
        let group = group_of(&site, &ann).await;
        joins(&site, &group, ann.id).await;
        sqlx::query("UPDATE memberships SET owner = true WHERE group_name = $1 AND user_id = $2").bind(&group).bind(ann.id).execute(&site.s.db).await.unwrap();
        let path = format!("/api/groups/{group}/channels?x={}", "a".repeat(1_000));
        let channel = json!({ "name": "music", "kind": "text", "about": "" });
        let id = Uuid::from_u128(rand::random()).to_string();
        let first = press(&site, &cookie, Some(&id), Verb::POST, &path, channel.clone()).await;
        let mut held = Vec::new();
        let mut at = 0u64;
        loop {
            let (next, names): (u64, Vec<String>) = redis::cmd("SCAN").arg(at).arg("MATCH").arg(format!("sent:{}:*", ann.id)).arg("COUNT").arg(1000).query_async(&mut site.s.redis.clone()).await.unwrap();
            held.extend(names);
            at = next;
            if at == 0 {
                break;
            }
        }
        let second = press(&site, &cookie, Some(&id), Verb::POST, &path, channel.clone()).await;
        let other = press(&site, &cookie, Some(&id), Verb::POST, &format!("{path}b"), channel).await;
        let made: i64 = sqlx::query_scalar("SELECT count(*) FROM channels WHERE server = $1 AND name = 'music'").bind(&group).fetch_one(&site.s.db).await.unwrap();
        site.close(&[ann.id]).await;
        assert!((200..300).contains(&first.0), "{first:?}");
        assert_eq!(second, first);
        assert_eq!((other.0, made), (409, 1));
        let sizes: Vec<usize> = held.iter().map(String::len).collect();
        assert!(sizes.len() == 1 && sizes[0] < 200, "{sizes:?}");
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore]
    async fn a_press_that_broke_after_its_work_is_not_refused_when_it_comes_twice() {
        use std::sync::atomic::{AtomicUsize, Ordering};
        use std::sync::Arc;
        let mut site = Site::open().await;
        let (ann, cookie) = site.person("obann").await;
        let runs = Arc::new(AtomicUsize::new(0));
        let ran = runs.clone();
        let breaks = move || {
            let first = ran.fetch_add(1, Ordering::SeqCst) == 0;
            async move { ApiError::new(if first { StatusCode::INTERNAL_SERVER_ERROR } else { StatusCode::NOT_FOUND }, "they are not in the group") }
        };
        let app = axum::Router::new()
            .route("/api/groups/{group}/kick", axum::routing::post(breaks))
            .route_layer(axum::middleware::from_fn_with_state(site.s.clone(), check))
            .with_state(site.s.clone());
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        site.base = format!("http://{}", listener.local_addr().unwrap());
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        let id = Uuid::from_u128(rand::random()).to_string();
        let mut said = Vec::new();
        for id in [Some(id.as_str()), Some(id.as_str()), None] {
            said.push(press(&site, &cookie, id, Verb::POST, "/api/groups/garden/kick", Value::Null).await.0);
        }
        site.close(&[ann.id]).await;
        assert_eq!((said, runs.load(Ordering::SeqCst)), (vec![500, 500, 404], 2));
    }
}
