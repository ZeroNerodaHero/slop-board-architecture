use std::collections::HashMap;
use std::net::IpAddr;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use axum::extract::{Path, Query, Request, State};
use axum::http::{HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Json;
use reqwest::Method;
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};

use crate::github_gate::{Editor, GitHubGate};
use crate::monitor_gate::{client_ip, refuse, token, Gate, Level, Relayed, SIGN_IN_FIRST, TOO_MANY, UNREACHABLE};

pub(crate) const NEEDS_ACCOUNT: &str = "needs a stats account";
pub(crate) const VIEW_ONLY: &str = "view only";
pub(crate) const NO_IP: &str = "no ip seen";
pub(crate) const TICKET_PREFIX: &str = "stats-gh.";
pub(crate) const TICKET_TTL: Duration = Duration::from_secs(30);
const MAX_TICKETS: usize = 1000;
const MAX_BODY: usize = 4096;
const MAX_FIELD: usize = 256;

#[derive(Default)]
pub(crate) struct Tickets(Mutex<HashMap<[u8; 32], Bound>>);

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Bound {
    pub(crate) id: u64,
    pub(crate) login: String,
    pub(crate) call: String,
    until: Instant,
}

pub(crate) fn call_of(method: &str, path: &str, body: &[u8]) -> String {
    format!("{method} {path} {:x}", Sha256::digest(body))
}

impl Tickets {
    pub(crate) fn mint(&self, id: u64, login: &str, call: String, now: Instant) -> Option<String> {
        let ticket = crate::github_gate::random_hex();
        let mut t = self.0.lock().unwrap_or_else(|e| e.into_inner());
        t.retain(|_, b| b.until > now);
        if t.len() >= MAX_TICKETS {
            return None;
        }
        t.insert(Sha256::digest(ticket.as_bytes()).into(), Bound { id, login: login.to_owned(), call, until: now + TICKET_TTL });
        Some(ticket)
    }

    pub(crate) fn redeem(&self, ticket: &str, now: Instant) -> Option<Bound> {
        let key: [u8; 32] = Sha256::digest(ticket.as_bytes()).into();
        self.0.lock().unwrap_or_else(|e| e.into_inner()).remove(&key).filter(|b| b.until > now)
    }
}

pub(crate) struct Moderation {
    pub(crate) gate: Arc<Gate>,
    pub(crate) github: Arc<GitHubGate>,
    pub(crate) tickets: Arc<Tickets>,
}

fn answered(write: bool, who: &str, path: &str, code: StatusCode, v: Value) -> Response {
    if write && code.is_success() {
        log::info!("{who} changed mod{path} from stats");
    }
    (code, Json(v)).into_response()
}

async fn pass(m: &Moderation, headers: &HeaderMap, ip: &str, method: Method, path: &str, query: &[(&str, String)], body: Option<Value>) -> Response {
    let now = Instant::now();
    let write = method == Method::POST;
    let account = m.gate.account(headers, now);
    let by_account = account.as_ref().is_some_and(|(_, _, level)| !write || *level == Level::Edit);
    if let (false, Ok(Editor::GitHub { id, login, .. })) = (by_account, m.github.check(headers, now)) {
        let Some(accounts) = m.gate.accounts() else { return refuse(StatusCode::SERVICE_UNAVAILABLE, UNREACHABLE) };
        let who = format!("gh:{login}");
        let to = format!("/api/shared/mod{path}");
        let Ok(sent) = body.as_ref().map(serde_json::to_vec).transpose() else { return refuse(StatusCode::BAD_REQUEST, "want json") };
        let call = call_of(method.as_str(), &to, sent.as_deref().unwrap_or_default());
        let Some(ticket) = m.tickets.mint(id, &login, call, now) else { return refuse(StatusCode::TOO_MANY_REQUESTS, TOO_MANY) };
        let ticket = format!("{TICKET_PREFIX}{ticket}");
        return match accounts.relay(method, &to, &ticket, query, body, ip).await {
            Relayed::Answer(StatusCode::UNAUTHORIZED, _) => {
                log::warn!("{who}: admin refused the stats github ticket for mod{path}");
                refuse(StatusCode::SERVICE_UNAVAILABLE, UNREACHABLE)
            }
            Relayed::Answer(code, v) => answered(write, &who, path, code, v),
            Relayed::Down => refuse(StatusCode::SERVICE_UNAVAILABLE, UNREACHABLE),
        };
    }
    let Some((admin, username, level)) = account else {
        return refuse(StatusCode::FORBIDDEN, NEEDS_ACCOUNT);
    };
    if write && level != Level::Edit {
        return refuse(StatusCode::FORBIDDEN, VIEW_ONLY);
    }
    let Some(accounts) = m.gate.accounts() else { return refuse(StatusCode::SERVICE_UNAVAILABLE, UNREACHABLE) };
    match accounts.relay(method, &format!("/api/shared/mod{path}"), &admin, query, body, ip).await {
        Relayed::Answer(StatusCode::UNAUTHORIZED, _) => {
            if let Some(mine) = token(headers) {
                m.gate.close(&mine);
            }
            log::info!("{username}: admin no longer holds this stats session");
            refuse(StatusCode::UNAUTHORIZED, SIGN_IN_FIRST)
        }
        Relayed::Answer(code, v) => answered(write, &username, path, code, v),
        Relayed::Down => refuse(StatusCode::SERVICE_UNAVAILABLE, UNREACHABLE),
    }
}

fn kept(q: &HashMap<String, String>, keys: &[&'static str]) -> Vec<(&'static str, String)> {
    keys.iter().filter_map(|k| q.get(*k).map(|v| (*k, v.chars().take(MAX_FIELD).collect()))).collect()
}

async fn form(req: Request) -> Result<Map<String, Value>, Response> {
    let Ok(raw) = axum::body::to_bytes(req.into_body(), MAX_BODY).await else {
        return Err(refuse(StatusCode::PAYLOAD_TOO_LARGE, "too big"));
    };
    if raw.iter().all(u8::is_ascii_whitespace) {
        return Ok(Map::new());
    }
    match serde_json::from_slice::<Value>(&raw) {
        Ok(Value::Object(m)) => Ok(m),
        _ => Err(refuse(StatusCode::BAD_REQUEST, "want json")),
    }
}

pub(crate) fn picked(m: &Map<String, Value>, keys: &[&str]) -> Value {
    let mut out = Map::new();
    for k in keys {
        if let Some(v) = m.get(*k).and_then(Value::as_str) {
            out.insert((*k).to_owned(), json!(v.chars().take(MAX_FIELD).collect::<String>()));
        }
    }
    Value::Object(out)
}

pub(crate) fn seen_ip(ip: &str) -> Option<String> {
    ip.parse::<IpAddr>().ok().map(|a| a.to_string())
}

pub(crate) async fn summary(State(m): State<Arc<Moderation>>, req: Request) -> Response {
    let ip = client_ip(&req);
    pass(&m, req.headers(), &ip, Method::GET, "/summary", &[], None).await
}

pub(crate) async fn allow_list(State(m): State<Arc<Moderation>>, req: Request) -> Response {
    let ip = client_ip(&req);
    pass(&m, req.headers(), &ip, Method::GET, "/allow", &[], None).await
}

pub(crate) async fn allow_add(State(m): State<Arc<Moderation>>, req: Request) -> Response {
    let ip = client_ip(&req);
    let headers = req.headers().clone();
    let fields = match form(req).await {
        Ok(m) => m,
        Err(res) => return res,
    };
    pass(&m, &headers, &ip, Method::POST, "/allow", &[], Some(picked(&fields, &["entry", "cidr", "user", "note"]))).await
}

pub(crate) async fn allow_me(State(m): State<Arc<Moderation>>, req: Request) -> Response {
    let ip = client_ip(&req);
    let headers = req.headers().clone();
    let fields = match form(req).await {
        Ok(m) => m,
        Err(res) => return res,
    };
    let Some(mine) = seen_ip(&ip) else { return refuse(StatusCode::BAD_REQUEST, NO_IP) };
    let mut body = picked(&fields, &["note"]);
    body["cidr"] = json!(mine);
    pass(&m, &headers, &ip, Method::POST, "/allow", &[], Some(body)).await
}

pub(crate) async fn allow_remove(State(m): State<Arc<Moderation>>, Path(id): Path<i64>, req: Request) -> Response {
    let ip = client_ip(&req);
    pass(&m, req.headers(), &ip, Method::POST, &format!("/allow/{id}/remove"), &[], None).await
}

pub(crate) async fn ip_bans(State(m): State<Arc<Moderation>>, Query(q): Query<HashMap<String, String>>, req: Request) -> Response {
    let ip = client_ip(&req);
    pass(&m, req.headers(), &ip, Method::GET, "/ip-bans", &kept(&q, &["q"]), None).await
}

pub(crate) async fn ip_ban_lift(State(m): State<Arc<Moderation>>, Path(id): Path<i64>, req: Request) -> Response {
    let ip = client_ip(&req);
    pass(&m, req.headers(), &ip, Method::POST, &format!("/ip-bans/{id}/lift"), &[], None).await
}

pub(crate) async fn blocks(State(m): State<Arc<Moderation>>, Query(q): Query<HashMap<String, String>>, req: Request) -> Response {
    let ip = client_ip(&req);
    pass(&m, req.headers(), &ip, Method::GET, "/blocks", &kept(&q, &["kind", "since"]), None).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_known_fields_go_on_to_admin() {
        let m = json!({ "entry": "203.0.113.7", "note": "office", "added_by": "me", "user": 5, "cidr": "x".repeat(400) });
        let got = picked(m.as_object().unwrap(), &["entry", "cidr", "user", "note"]);
        assert_eq!(got["entry"], "203.0.113.7");
        assert_eq!(got["note"], "office");
        assert!(got.get("added_by").is_none(), "admin names the writer, not the page");
        assert!(got.get("user").is_none(), "only strings");
        assert_eq!(got["cidr"].as_str().unwrap().len(), MAX_FIELD);
        let q: HashMap<String, String> = [("q".to_owned(), "pl".to_owned()), ("limit".to_owned(), "9999".to_owned())].into();
        assert_eq!(kept(&q, &["q"]), [("q", "pl".to_owned())]);
    }

    #[test]
    fn allow_my_ip_needs_a_real_address() {
        assert_eq!(seen_ip("203.0.113.7").as_deref(), Some("203.0.113.7"));
        assert_eq!(seen_ip("2001:db8::1").as_deref(), Some("2001:db8::1"));
        assert_eq!(seen_ip("?"), None);
        assert_eq!(seen_ip("203.0.113.7:443"), None);
        for w in [NEEDS_ACCOUNT, VIEW_ONLY, NO_IP] {
            assert_eq!(w, w.to_lowercase());
            assert!(w.split_whitespace().count() <= 8, "{w}");
        }
    }
}
