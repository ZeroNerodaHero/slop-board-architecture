use std::collections::HashMap;
use std::net::IpAddr;
use std::sync::Arc;
use std::time::Instant;

use axum::extract::{Path, Query, Request, State};
use axum::http::{HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Json;
use reqwest::Method;
use serde_json::{json, Map, Value};

use crate::monitor_gate::{client_ip, refuse, token, Gate, Level, Relayed, SIGN_IN_FIRST, UNREACHABLE};

pub(crate) const NEEDS_ACCOUNT: &str = "needs a stats account";
pub(crate) const VIEW_ONLY: &str = "view only";
pub(crate) const NO_IP: &str = "no ip seen";
const MAX_BODY: usize = 4096;
const MAX_FIELD: usize = 256;

async fn pass(gate: &Gate, headers: &HeaderMap, ip: &str, method: Method, path: &str, query: &[(&str, String)], body: Option<Value>) -> Response {
    let now = Instant::now();
    let write = method == Method::POST;
    let Some((admin, username, level)) = gate.account(headers, now) else {
        return refuse(StatusCode::FORBIDDEN, NEEDS_ACCOUNT);
    };
    if write && level != Level::Edit {
        return refuse(StatusCode::FORBIDDEN, VIEW_ONLY);
    }
    let Some(accounts) = gate.accounts() else { return refuse(StatusCode::SERVICE_UNAVAILABLE, UNREACHABLE) };
    match accounts.relay(method, &format!("/api/shared/mod{path}"), &admin, query, body, ip).await {
        Relayed::Answer(StatusCode::UNAUTHORIZED, _) => {
            if let Some(mine) = token(headers) {
                gate.close(&mine);
            }
            log::info!("{username}: admin no longer holds this stats session");
            refuse(StatusCode::UNAUTHORIZED, SIGN_IN_FIRST)
        }
        Relayed::Answer(code, v) => {
            if write && code.is_success() {
                log::info!("{username} changed mod{path} from stats");
            }
            (code, Json(v)).into_response()
        }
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

pub(crate) async fn summary(State(gate): State<Arc<Gate>>, req: Request) -> Response {
    let ip = client_ip(&req);
    pass(&gate, req.headers(), &ip, Method::GET, "/summary", &[], None).await
}

pub(crate) async fn allow_list(State(gate): State<Arc<Gate>>, req: Request) -> Response {
    let ip = client_ip(&req);
    pass(&gate, req.headers(), &ip, Method::GET, "/allow", &[], None).await
}

pub(crate) async fn allow_add(State(gate): State<Arc<Gate>>, req: Request) -> Response {
    let ip = client_ip(&req);
    let headers = req.headers().clone();
    let m = match form(req).await {
        Ok(m) => m,
        Err(res) => return res,
    };
    pass(&gate, &headers, &ip, Method::POST, "/allow", &[], Some(picked(&m, &["entry", "cidr", "user", "note"]))).await
}

pub(crate) async fn allow_me(State(gate): State<Arc<Gate>>, req: Request) -> Response {
    let ip = client_ip(&req);
    let headers = req.headers().clone();
    let m = match form(req).await {
        Ok(m) => m,
        Err(res) => return res,
    };
    let Some(mine) = seen_ip(&ip) else { return refuse(StatusCode::BAD_REQUEST, NO_IP) };
    let mut body = picked(&m, &["note"]);
    body["cidr"] = json!(mine);
    pass(&gate, &headers, &ip, Method::POST, "/allow", &[], Some(body)).await
}

pub(crate) async fn allow_remove(State(gate): State<Arc<Gate>>, Path(id): Path<i64>, req: Request) -> Response {
    let ip = client_ip(&req);
    pass(&gate, req.headers(), &ip, Method::POST, &format!("/allow/{id}/remove"), &[], None).await
}

pub(crate) async fn ip_bans(State(gate): State<Arc<Gate>>, Query(q): Query<HashMap<String, String>>, req: Request) -> Response {
    let ip = client_ip(&req);
    pass(&gate, req.headers(), &ip, Method::GET, "/ip-bans", &kept(&q, &["q"]), None).await
}

pub(crate) async fn ip_ban_lift(State(gate): State<Arc<Gate>>, Path(id): Path<i64>, req: Request) -> Response {
    let ip = client_ip(&req);
    pass(&gate, req.headers(), &ip, Method::POST, &format!("/ip-bans/{id}/lift"), &[], None).await
}

pub(crate) async fn blocks(State(gate): State<Arc<Gate>>, Query(q): Query<HashMap<String, String>>, req: Request) -> Response {
    let ip = client_ip(&req);
    pass(&gate, req.headers(), &ip, Method::GET, "/blocks", &kept(&q, &["kind", "since"]), None).await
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
