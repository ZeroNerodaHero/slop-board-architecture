use std::time::Duration;

use axum::body::Body;
use axum::extract::{Path, Request, State};
use axum::http::{header, HeaderMap, Method, StatusCode};
use axum::response::Response;
use serde_json::{json, Value};
use uuid::Uuid;

use crate::audit::{line, OUTCOME};
use crate::cap::unlogged;
use crate::{private, App, Refusal};

const ROOTS: &[&str] = &["boards", "board-bans", "board-order", "board-uploads", "news"];

#[derive(Clone)]
pub(crate) struct Client {
    base: String,
    token: String,
    http: reqwest::Client,
}

impl Client {
    pub(crate) fn from_env() -> Self {
        Client {
            base: std::env::var("API_URL").unwrap_or_default().trim_end_matches('/').to_owned(),
            token: std::env::var("OPS_TOKEN").unwrap_or_default().trim().to_owned(),
            http: reqwest::Client::builder().timeout(Duration::from_secs(15)).build().expect("http client"),
        }
    }

    pub(crate) fn missing(&self) -> Option<&'static str> {
        if self.base.is_empty() {
            Some("API_URL is empty")
        } else if self.token.is_empty() {
            Some("OPS_TOKEN is empty")
        } else if self.token.len() < 16 {
            Some("OPS_TOKEN is shorter than 16 characters")
        } else {
            None
        }
    }

    pub(crate) async fn probe(&self) -> String {
        if let Some(why) = self.missing() {
            let fix = if why.starts_with("API_URL") { "set API_URL in .env to the main api" } else { "set OPS_TOKEN in .env to the api's OPS_TOKEN" };
            return format!("boards: off, {why}. {fix} and recreate admin-api (docs/admin.md)");
        }
        let res = self.http.get(format!("{}/api/admin/boards", self.base)).bearer_auth(&self.token).header("x-admin-actor", "startup-check").send().await;
        verdict(&self.base, res.map(|r| r.status()).map_err(|e| e.to_string()))
    }

    pub(crate) async fn probe_until_answered(&self, tries: u32, gap: Duration) -> String {
        let mut said = self.probe().await;
        for _ in 1..tries {
            if !said.contains("did not answer") {
                break;
            }
            tokio::time::sleep(gap).await;
            said = self.probe().await;
        }
        said
    }
}

fn verdict(base: &str, answer: Result<StatusCode, String>) -> String {
    match answer {
        Ok(s) if s.is_success() => format!("boards: wired to {base}"),
        Ok(s) if s == StatusCode::UNAUTHORIZED || s == StatusCode::FORBIDDEN => {
            format!("boards: {base} refused OPS_TOKEN ({s}). it must equal OPS_TOKEN on that api, 16+ characters, and the api must be recreated after a change")
        }
        Ok(s) => format!("boards: {base} answered {s} on /api/admin/boards. an api older than the board routes, or API_URL points at the wrong service"),
        Err(e) => format!("boards: {base} did not answer ({e}). API_URL must reach the main api from admin-api's networks"),
    }
}

pub(crate) fn path_ok(tail: &str) -> bool {
    tail.split('/').next().is_some_and(|root| ROOTS.contains(&root)) && tail.split('/').all(|p| !p.is_empty() && p.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-'))
}

fn query_ok(query: &str) -> bool {
    query.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'=' || b == b'&')
}

fn passed(status: StatusCode) -> Result<StatusCode, Refusal> {
    if status == StatusCode::UNAUTHORIZED || status == StatusCode::FORBIDDEN {
        return Err(Refusal(StatusCode::BAD_GATEWAY, "the site api refused this", "retry"));
    }
    Ok(status)
}

pub(crate) fn outcome(actor: &str, headers: &HeaderMap, attempt: Uuid, status: Option<StatusCode>) -> Value {
    let mut done = line(actor, headers, OUTCOME);
    done["ref"] = json!(attempt);
    done["status"] = json!(status.map(|s| s.as_u16()));
    done
}

pub(crate) async fn proxy(State(app): State<App>, headers: HeaderMap, Path(tail): Path<String>, req: Request) -> Result<Response, Refusal> {
    let editor = crate::github::editor(&app, &headers).await?;
    if app.boards.missing().is_some() {
        return Err(Refusal(StatusCode::SERVICE_UNAVAILABLE, "boards are not wired", "retry"));
    }
    let (parts, body) = req.into_parts();
    let query = parts.uri.query().unwrap_or("");
    if !path_ok(&tail) || !query_ok(query) {
        return Err(Refusal(StatusCode::NOT_FOUND, "no such route", "route"));
    }
    let bytes = axum::body::to_bytes(body, 64 * 1024).await.map_err(|_| Refusal(StatusCode::BAD_REQUEST, "body too big", "smaller"))?;
    let mut forward = app.boards.http.request(parts.method.clone(), format!("{}/api/admin/{tail}{}{query}", app.boards.base, if query.is_empty() { "" } else { "?" })).bearer_auth(&app.boards.token).header("x-admin-actor", editor.actor());
    if !bytes.is_empty() {
        forward = forward.header(header::CONTENT_TYPE, "application/json").body(bytes.clone());
    }
    let attempt = Uuid::from_u128(rand::random());
    if parts.method != Method::GET {
        let mut entry = line(&editor.actor(), &headers, &format!("boards.{}", parts.method.as_str().to_ascii_lowercase()));
        editor.stamp(&mut entry);
        entry["path"] = json!(tail);
        entry["body"] = serde_json::from_slice::<Value>(&bytes).unwrap_or(Value::Null);
        entry["ref"] = json!(attempt);
        if let Err(e) = app.audit.write(&entry).await {
            log::error!("audit: could not write {entry}, so the board change stays undone: {e}");
            return Err(unlogged());
        }
    }
    let answer = forward.send().await;
    if parts.method != Method::GET {
        let status = answer.as_ref().ok().map(|res| res.status());
        app.audit.try_write(&outcome(&editor.actor(), &headers, attempt, status)).await;
    }
    let res = answer.map_err(|e| {
        log::warn!("boards proxy: {e}");
        Refusal(StatusCode::BAD_GATEWAY, "api did not answer", "retry")
    })?;
    let status = passed(res.status())?;
    let content_type = res.headers().get(header::CONTENT_TYPE).cloned();
    let bytes = res.bytes().await.map_err(|e| {
        log::warn!("boards proxy: {e}");
        Refusal(StatusCode::BAD_GATEWAY, "api did not answer", "retry")
    })?;
    let mut out = Response::new(Body::from(bytes));
    *out.status_mut() = status;
    if let Some(ct) = content_type {
        out.headers_mut().insert(header::CONTENT_TYPE, ct);
    }
    Ok(private(out))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::accounts::tests::{account_session, add, owner};
    use crate::accounts::Level;

    fn call(method: &str, tail: &str) -> Request {
        Request::builder().method(method).uri(format!("/api/boards-admin/{tail}")).body(Body::from(r#"{"on":true}"#)).unwrap()
    }

    #[tokio::test]
    async fn the_proxy_needs_an_editor_and_audits_before_it_forwards() {
        let (mut app, dir) = crate::test_app();
        app.boards = Client { base: "http://127.0.0.1:1".into(), token: "t".repeat(16), http: reqwest::Client::new() };
        let send = |h: HeaderMap, method: &str, tail: &str| proxy(State(app.clone()), h, Path(tail.to_string()), call(method, tail));
        assert_eq!(send(HeaderMap::new(), "POST", "boards/tech/threads/x/sticky").await.unwrap_err().0, StatusCode::FORBIDDEN);
        let billy = owner(&app).await;
        add(&app, &billy, "pl-viewer", Some("pl-viewer-password-1"), Level::View, Level::View).await.unwrap();
        add(&app, &billy, "pl-editor", Some("pl-editor-password-1"), Level::Edit, Level::View).await.unwrap();
        let viewer = account_session(&app, "pl-viewer", "pl-viewer-password-1").await.unwrap();
        let editor = account_session(&app, "pl-editor", "pl-editor-password-1").await.unwrap();
        assert_eq!(send(viewer, "GET", "boards").await.unwrap_err().0, StatusCode::FORBIDDEN);
        assert_eq!(send(editor.clone(), "GET", "boards/../debug").await.unwrap_err().0, StatusCode::NOT_FOUND);
        assert_eq!(send(editor.clone(), "GET", "boards").await.unwrap_err().0, StatusCode::BAD_GATEWAY);
        let audit = || std::fs::read_to_string(dir.join("actions.jsonl")).unwrap_or_default();
        assert!(!audit().contains("boards."), "reads are not audited");
        assert_eq!(send(editor, "POST", "boards/tech/threads/x/sticky").await.unwrap_err().0, StatusCode::BAD_GATEWAY);
        let entry: Value = serde_json::from_str(audit().lines().rfind(|l| l.contains("boards.post")).expect("audited")).unwrap();
        assert_eq!((entry["actor"].as_str(), entry["path"].as_str(), entry["body"]["on"].as_bool()), (Some("pl-editor"), Some("boards/tech/threads/x/sticky"), Some(true)));
        let done: Value = serde_json::from_str(audit().lines().last().unwrap()).unwrap();
        assert_eq!((done["action"].as_str(), done["actor"].as_str(), &done["ref"], &done["status"]), (Some(OUTCOME), Some("pl-editor"), &entry["ref"], &Value::Null));
        let shown = app.audit.find(&crate::audit::Filter::default()).await.unwrap().rows;
        assert_eq!(shown.len(), audit().lines().count() - 1);
        let row = shown.iter().find(|v| v["action"] == "boards.post").unwrap();
        assert_eq!(row["failed"], true);
    }

    #[test]
    fn an_outcome_names_its_attempt_and_the_api_answer() {
        let attempt = Uuid::from_u128(rand::random());
        let refused = outcome("amy", &HeaderMap::new(), attempt, Some(StatusCode::CONFLICT));
        assert_eq!((refused["action"].as_str(), refused["actor"].as_str(), refused["ref"].as_str(), refused["status"].as_u64()), (Some(OUTCOME), Some("amy"), Some(attempt.to_string().as_str()), Some(409)));
        assert!(outcome("amy", &HeaderMap::new(), attempt, None)["status"].is_null());
    }

    #[test]
    fn only_board_admin_paths_pass() {
        for ok in ["boards", "boards/tech/threads", "boards/tech/threads/linux-fan-k3x9q2/posts", "board-bans/5f0c-11", "board-order", "board-uploads", "news/0b9e"] {
            assert!(path_ok(ok), "{ok}");
        }
        for bad in ["", "debug", "boards/../debug", "boards/./x", "boards//x", "boards/", "news/a.b", "boardsx", "users/1", "boards/%2e%2e"] {
            assert!(!path_ok(bad), "{bad}");
        }
        assert!(query_ok("page=2"));
        assert!(query_ok(""));
        assert!(!query_ok("page=2#x"));
        assert!(!query_ok("a=%2F"));
    }

    #[test]
    fn missing_wiring_names_the_key() {
        let client = |base: &str, token: &str| Client { base: base.into(), token: token.into(), http: reqwest::Client::new() };
        assert_eq!(client("", &"t".repeat(32)).missing(), Some("API_URL is empty"));
        assert_eq!(client("http://api:4000", "").missing(), Some("OPS_TOKEN is empty"));
        assert_eq!(client("http://api:4000", "short").missing(), Some("OPS_TOKEN is shorter than 16 characters"));
        assert_eq!(client("http://api:4000", &"t".repeat(16)).missing(), None);
    }

    #[tokio::test]
    async fn the_startup_probe_says_which_link_is_broken() {
        let off = Client { base: "http://api:4000".into(), token: String::new(), http: reqwest::Client::new() }.probe().await;
        assert!(off.starts_with("boards: off, OPS_TOKEN is empty"), "{off}");
        let base = "http://api:4000";
        assert_eq!(verdict(base, Ok(StatusCode::OK)), "boards: wired to http://api:4000");
        for refused in [StatusCode::UNAUTHORIZED, StatusCode::FORBIDDEN] {
            assert!(verdict(base, Ok(refused)).contains("refused OPS_TOKEN"));
        }
        assert!(verdict(base, Ok(StatusCode::NOT_FOUND)).contains("answered 404"));
        assert!(verdict(base, Err("connection refused".into())).contains("did not answer (connection refused)"));
        let down = Client { base: "http://127.0.0.1:1".into(), token: "t".repeat(16), http: reqwest::Client::new() }.probe_until_answered(2, Duration::from_millis(10)).await;
        assert!(down.contains("did not answer"), "{down}");
        let no_url = Client { base: String::new(), token: "t".repeat(16), http: reqwest::Client::new() }.probe().await;
        assert!(no_url.contains("set API_URL"), "{no_url}");
    }

    #[tokio::test]
    async fn the_probe_sends_the_token_to_the_admin_boards_route() {
        use axum::routing::get;
        let api = axum::Router::new().route(
            "/api/admin/boards",
            get(|h: HeaderMap| async move {
                let right = h.get(header::AUTHORIZATION).and_then(|v| v.to_str().ok()) == Some("Bearer right-token-0123456789");
                if right { StatusCode::OK } else { StatusCode::UNAUTHORIZED }
            }),
        );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        tokio::spawn(async move { axum::serve(listener, api).await.unwrap() });
        let client = |token: &str| Client { base: base.clone(), token: token.into(), http: reqwest::Client::new() };
        assert_eq!(client("right-token-0123456789").probe_until_answered(3, Duration::from_millis(10)).await, format!("boards: wired to {base}"));
        assert!(client("wrong-token-0123456789").probe().await.contains("refused OPS_TOKEN (401"));
    }

    #[test]
    fn an_api_refusal_is_not_a_lost_session() {
        for refused in [StatusCode::UNAUTHORIZED, StatusCode::FORBIDDEN] {
            let err = passed(refused).unwrap_err();
            assert_eq!((err.0, err.1), (StatusCode::BAD_GATEWAY, "the site api refused this"));
        }
        for kept in [StatusCode::OK, StatusCode::NO_CONTENT, StatusCode::NOT_FOUND, StatusCode::CONFLICT] {
            assert_eq!(passed(kept).unwrap(), kept);
        }
    }
}
