use std::net::SocketAddr;
use std::path::Path;
use std::time::Duration;

use axum::extract::{ConnectInfo, Request};
use axum::http::{header, HeaderMap, HeaderValue, Method, StatusCode};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde_json::{json, Value};

pub(crate) const COOKIE: &str = "stats_session";
pub(crate) const FILE: &str = "stats-sessions.json";
pub(crate) const CROSS_SITE: &str = "refused: not from the stats page";
pub(crate) const ASK_TIMEOUT: Duration = Duration::from_secs(5);
pub(crate) const DEFAULT_ACCOUNTS_URL: &str = "http://10.66.7.2:4600";
pub(crate) const UNREACHABLE: &str = "accounts are unreachable, try again";
pub(crate) const TOO_MANY: &str = "too many tries, wait a bit";

pub(crate) struct Accounts {
    base: String,
    http: reqwest::Client,
}

fn said(v: &Value, key: &str) -> String {
    v.get(key).and_then(Value::as_str).map(|s| s.chars().filter(|c| !c.is_control()).take(80).collect()).unwrap_or_default()
}

impl Accounts {
    pub(crate) fn new(base: &str) -> Accounts {
        let http = reqwest::Client::builder().timeout(ASK_TIMEOUT).redirect(reqwest::redirect::Policy::none()).build().expect("an http client");
        Accounts { base: base.trim_end_matches('/').to_owned(), http }
    }

    pub(crate) fn base(&self) -> &str {
        &self.base
    }
}

#[derive(Debug)]
pub(crate) enum Relayed {
    Answer(StatusCode, Value),
    Down,
}

impl Accounts {
    pub(crate) async fn relay(&self, method: reqwest::Method, path: &str, token: &str, query: &[(&str, String)], body: Option<Value>, ip: &str) -> Relayed {
        let mut req = self.http.request(method, format!("{}{path}", self.base)).bearer_auth(token).header("x-forwarded-for", ip);
        if !query.is_empty() {
            req = req.query(query);
        }
        if let Some(body) = body {
            req = req.json(&body);
        }
        let res = match req.send().await {
            Ok(res) => res,
            Err(e) => {
                log::warn!("accounts at {}: {e}", self.base);
                return Relayed::Down;
            }
        };
        let status = res.status().as_u16();
        let body: Value = res.json().await.unwrap_or(Value::Null);
        match status {
            200..=299 => Relayed::Answer(StatusCode::from_u16(status).unwrap_or(StatusCode::OK), body),
            400 | 401 | 403 | 404 | 409 | 429 => Relayed::Answer(StatusCode::from_u16(status).unwrap_or(StatusCode::BAD_REQUEST), json!({ "error": said(&body, "error") })),
            _ => {
                log::warn!("accounts at {} answered {status} for {path}", self.base);
                Relayed::Down
            }
        }
    }
}

pub(crate) fn accounts_url(raw: Option<String>) -> Option<String> {
    match raw.map(|v| v.trim().to_owned()).filter(|v| !v.is_empty()) {
        None => Some(DEFAULT_ACCOUNTS_URL.to_owned()),
        Some(v) if v.eq_ignore_ascii_case("off") || v.eq_ignore_ascii_case("none") => None,
        Some(v) => Some(v),
    }
}

pub(crate) struct Gate {
    accounts: Option<Accounts>,
}

impl Gate {
    pub(crate) fn new() -> Gate {
        Gate { accounts: None }
    }

    pub(crate) fn with_accounts(mut self, base: Option<&str>) -> Gate {
        self.accounts = base.map(Accounts::new);
        self
    }

    pub(crate) fn from_env() -> Gate {
        Gate::new().with_accounts(accounts_url(std::env::var("ADMIN_ACCOUNTS_URL").ok()).as_deref())
    }

    pub(crate) fn accounts(&self) -> Option<&Accounts> {
        self.accounts.as_ref()
    }
}

pub(crate) fn drop_password_sessions(dir: &Path) {
    let path = dir.join(FILE);
    match std::fs::remove_file(&path) {
        Ok(()) => log::info!("password sign-in is gone: dropped every session in {}", path.display()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
        Err(e) => log::error!("could not remove {}: {e}", path.display()),
    }
}

pub(crate) fn cookie(value: &str, max_age: u64) -> HeaderValue {
    HeaderValue::from_str(&format!("{COOKIE}={value}; Path=/; Max-Age={max_age}; HttpOnly; Secure; SameSite=Lax")).expect("a cookie header")
}

fn loopback(host: &str) -> bool {
    let name = match host.strip_prefix('[') {
        Some(rest) => rest.split(']').next().unwrap_or(""),
        None => host.rsplit_once(':').map_or(host, |(h, _)| h),
    };
    matches!(name, "localhost" | "127.0.0.1" | "::1")
}

pub(crate) fn same_site_origin(origin: &str, host: &str) -> bool {
    let Some((scheme, authority)) = origin.split_once("://") else { return false };
    if host.is_empty() || !authority.eq_ignore_ascii_case(host) {
        return false;
    }
    scheme == "https" || (scheme == "http" && loopback(host))
}

pub(crate) fn cross_site(method: &Method, headers: &HeaderMap, authority: Option<&str>) -> bool {
    if matches!(*method, Method::GET | Method::HEAD | Method::OPTIONS) {
        return false;
    }
    let cookies = headers.get_all(header::COOKIE).iter().any(|v| !v.is_empty());
    if !cookies && headers.contains_key(header::AUTHORIZATION) {
        return false;
    }
    let text = |name| headers.get(name).map(|v| v.to_str().unwrap_or("?"));
    if text("sec-fetch-site").is_some_and(|site| site != "same-origin") {
        return true;
    }
    match text(header::ORIGIN.as_str()) {
        None => false,
        Some(origin) => !same_site_origin(origin, text(header::HOST.as_str()).or(authority).unwrap_or("")),
    }
}

pub(crate) async fn same_origin(req: Request, next: Next) -> Response {
    if cross_site(req.method(), req.headers(), req.uri().authority().map(|a| a.as_str())) {
        log::warn!("stats refused a cross-site {} {} from {}", req.method(), req.uri().path(), client_ip(&req));
        return refuse(StatusCode::FORBIDDEN, CROSS_SITE);
    }
    next.run(req).await
}

pub(crate) fn refuse(code: StatusCode, why: &str) -> Response {
    (code, Json(json!({ "error": why }))).into_response()
}

pub(crate) fn client_ip(req: &Request) -> String {
    crate::ratelimit::forwarded_ip(req.headers())
        .or_else(|| req.extensions().get::<ConnectInfo<SocketAddr>>().map(|c| c.0.ip().to_string()))
        .unwrap_or_else(|| "?".into())
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use axum::routing::post;
    use axum::Router;
    use std::collections::HashMap;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::{Arc, Mutex};

    #[test]
    fn the_old_cookie_is_cleared_lax() {
        assert_eq!(cookie("", 0).to_str().unwrap(), "stats_session=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax");
    }

    #[test]
    fn every_password_session_left_on_disk_is_dropped() {
        let dir = crate::stats_sessions::scratch();
        std::fs::write(dir.join(FILE), br#"{"v":1,"sessions":{"00":{"kind":"env","proof":"x","until":9999999999,"renewed":1}}}"#).unwrap();
        drop_password_sessions(&dir);
        assert!(!dir.join(FILE).exists());
        drop_password_sessions(&dir);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn shared_accounts_default_to_admin_over_the_tunnel_and_can_be_turned_off() {
        assert_eq!(accounts_url(None).as_deref(), Some(DEFAULT_ACCOUNTS_URL));
        assert_eq!(accounts_url(Some("  ".into())).as_deref(), Some(DEFAULT_ACCOUNTS_URL), "empty in compose means the default");
        assert_eq!(accounts_url(Some("off".into())), None);
        assert_eq!(accounts_url(Some(" NONE ".into())), None);
        assert_eq!(accounts_url(Some("http://127.0.0.1:9".into())).as_deref(), Some("http://127.0.0.1:9"));
        assert_eq!(Accounts::new("http://127.0.0.1:9/").base(), "http://127.0.0.1:9");
        for w in [UNREACHABLE, CROSS_SITE, TOO_MANY] {
            assert_eq!(w, w.to_lowercase());
            assert!(w.split_whitespace().count() <= 8, "{w}");
        }
    }

    fn with(pairs: &[(&'static str, &'static str)]) -> HeaderMap {
        let mut h = HeaderMap::new();
        for (k, v) in pairs {
            h.append(*k, HeaderValue::from_static(v));
        }
        h
    }

    #[test]
    fn only_the_stats_page_itself_may_change_things() {
        let cookie = ("cookie", "stats_session=abc");
        let host = ("host", "stats.nodentity.xyz");
        assert!(!cross_site(&Method::POST, &with(&[cookie, host, ("origin", "https://stats.nodentity.xyz"), ("sec-fetch-site", "same-origin")]), None));
        assert!(!cross_site(&Method::POST, &with(&[cookie, host]), None), "no browser, no ambient cookie to ride");
        for bad in [
            vec![cookie, host, ("origin", "https://evil.example")],
            vec![cookie, host, ("origin", "https://beta.nodentity.xyz")],
            vec![cookie, host, ("origin", "http://stats.nodentity.xyz")],
            vec![cookie, host, ("origin", "null")],
            vec![cookie, host, ("sec-fetch-site", "same-site")],
            vec![cookie, host, ("sec-fetch-site", "cross-site")],
            vec![cookie, host, ("origin", "https://stats.nodentity.xyz"), ("sec-fetch-site", "cross-site")],
            vec![cookie, host, ("origin", "https://stats.nodentity.xyz.evil.example")],
            vec![cookie, ("origin", "https://stats.nodentity.xyz")],
            vec![host, ("origin", "https://evil.example")],
            vec![cookie, host, ("authorization", "Bearer x"), ("origin", "https://evil.example")],
        ] {
            assert!(cross_site(&Method::POST, &with(&bad), None), "{bad:?}");
        }
        assert!(!cross_site(&Method::POST, &with(&[cookie, ("origin", "https://stats.nodentity.xyz")]), Some("stats.nodentity.xyz")), "http/2 has no host header");
        assert!(!cross_site(&Method::GET, &with(&[cookie, host, ("origin", "https://evil.example")]), None));
        assert!(!cross_site(&Method::POST, &with(&[("authorization", "Bearer x"), ("origin", "https://evil.example"), ("sec-fetch-site", "cross-site")]), None), "the deploy token is not a session");
        assert!(!cross_site(&Method::POST, &with(&[("cookie", "stats_session=abc"), ("host", "127.0.0.1:3002"), ("origin", "http://127.0.0.1:3002")]), None));
        assert!(cross_site(&Method::POST, &with(&[("cookie", "stats_session=abc"), ("host", "10.0.0.5:3002"), ("origin", "http://10.0.0.5:3002")]), None), "plain http only on loopback");
        assert!(cross_site(&Method::DELETE, &with(&[cookie, host, ("origin", "https://evil.example")]), None));
    }


    #[derive(Clone, Default)]
    pub(crate) struct Admin {
        pub(crate) users: Arc<Mutex<HashMap<String, (String, &'static str)>>>,
        pub(crate) tokens: Arc<Mutex<HashMap<String, String>>>,
        pub(crate) asks: Arc<AtomicUsize>,
        pub(crate) forwarded: Arc<Mutex<Vec<String>>>,
        pub(crate) answer: Arc<Mutex<Option<u16>>>,
        pub(crate) logouts: Arc<AtomicUsize>,
        pub(crate) mods: Arc<Mutex<Vec<Value>>>,
        pub(crate) stats: Arc<Mutex<Option<(String, String)>>>,
        pub(crate) github_ids: Arc<Mutex<Vec<u64>>>,
    }

    impl Admin {
        pub(crate) fn with(users: &[(&str, &str, &'static str)]) -> Admin {
            let a = Admin::default();
            a.users.lock().unwrap().extend(users.iter().map(|(u, p, l)| (u.to_string(), (p.to_string(), *l))));
            a
        }

        fn forced(&self) -> Option<Response> {
            self.asks.fetch_add(1, Ordering::SeqCst);
            self.answer.lock().unwrap().map(|code| (StatusCode::from_u16(code).unwrap(), Json(json!({ "error": "forced", "need": "x" }))).into_response())
        }

        fn holder(&self, token: &str) -> Option<(String, &'static str)> {
            let name = self.tokens.lock().unwrap().get(token).cloned()?;
            let level = self.users.lock().unwrap().get(&name)?.1;
            (level != "none").then_some((name, level))
        }

        async fn by_ticket(&self, ticket: &str, call: &str) -> Result<(String, &'static str), StatusCode> {
            let Some((url, token)) = self.stats.lock().unwrap().clone() else { return Err(StatusCode::UNAUTHORIZED) };
            let res = reqwest::Client::new().post(format!("{url}/github-ticket")).bearer_auth(token).json(&json!({ "ticket": ticket })).send().await.map_err(|_| StatusCode::BAD_GATEWAY)?;
            if !res.status().is_success() {
                return Err(StatusCode::UNAUTHORIZED);
            }
            let v: Value = res.json().await.map_err(|_| StatusCode::BAD_GATEWAY)?;
            if v["call"] != call {
                return Err(StatusCode::UNAUTHORIZED);
            }
            let id = v["id"].as_u64().ok_or(StatusCode::BAD_GATEWAY)?;
            if !self.github_ids.lock().unwrap().contains(&id) {
                return Err(StatusCode::FORBIDDEN);
            }
            Ok((format!("gh:{}", v["login"].as_str().unwrap_or("")), "edit"))
        }

        fn mint(&self, name: &str) -> String {
            let t = crate::github_gate::random_hex();
            self.tokens.lock().unwrap().insert(t.clone(), name.to_owned());
            t
        }
    }

    pub(crate) async fn mock_admin(admin: Admin) -> String {
        let (a, b, c, d, e) = (admin.clone(), admin.clone(), admin.clone(), admin.clone(), admin.clone());
        let app = Router::new()
            .route(
                "/api/shared/login",
                post(move |headers: HeaderMap, Json(v): Json<Value>| {
                    let a = a.clone();
                    async move {
                        if let Some(r) = a.forced() {
                            return r;
                        }
                        a.forwarded.lock().unwrap().push(headers.get("x-forwarded-for").and_then(|v| v.to_str().ok()).unwrap_or("").to_owned());
                        let (u, p) = (v["username"].as_str().unwrap_or(""), v["password"].as_str().unwrap_or(""));
                        let found = a.users.lock().unwrap().get(u).cloned();
                        match found {
                            Some((pw, level)) if pw == p && level != "none" => Json(json!({ "token": a.mint(u), "username": u, "level": level })).into_response(),
                            Some((pw, _)) if pw == p => (StatusCode::FORBIDDEN, Json(json!({ "error": "no access to this site", "need": "login" }))).into_response(),
                            _ => (StatusCode::UNAUTHORIZED, Json(json!({ "error": "wrong username or password", "need": "login" }))).into_response(),
                        }
                    }
                }),
            )
            .route(
                "/api/shared/session",
                post(move |Json(v): Json<Value>| {
                    let b = b.clone();
                    async move {
                        if let Some(r) = b.forced() {
                            return r;
                        }
                        match b.holder(v["token"].as_str().unwrap_or("")) {
                            Some((name, level)) => Json(json!({ "username": name, "level": level })).into_response(),
                            None => (StatusCode::UNAUTHORIZED, Json(json!({ "error": "signed out", "need": "login" }))).into_response(),
                        }
                    }
                }),
            )
            .route(
                "/api/shared/password",
                post(move |Json(v): Json<Value>| {
                    let c = c.clone();
                    async move {
                        if let Some(r) = c.forced() {
                            return r;
                        }
                        let Some((name, _)) = c.holder(v["token"].as_str().unwrap_or("")) else {
                            return (StatusCode::UNAUTHORIZED, Json(json!({ "error": "signed out", "need": "login" }))).into_response();
                        };
                        let right = c.users.lock().unwrap().get(&name).map(|u| u.0.clone()) == v["old"].as_str().map(str::to_owned);
                        if !right {
                            return (StatusCode::UNAUTHORIZED, Json(json!({ "error": "wrong password", "need": "old" }))).into_response();
                        }
                        if v["new"] != v["confirm"] {
                            return (StatusCode::BAD_REQUEST, Json(json!({ "error": "new passwords don't match", "need": "confirm" }))).into_response();
                        }
                        c.users.lock().unwrap().get_mut(&name).unwrap().0 = v["new"].as_str().unwrap().to_owned();
                        c.tokens.lock().unwrap().retain(|_, n| *n != name);
                        Json(json!({ "token": c.mint(&name), "username": name, "level": "view" })).into_response()
                    }
                }),
            )
            .route(
                "/api/shared/logout",
                post(move |Json(v): Json<Value>| {
                    let d = d.clone();
                    async move {
                        d.logouts.fetch_add(1, Ordering::SeqCst);
                        d.tokens.lock().unwrap().remove(v["token"].as_str().unwrap_or(""));
                        StatusCode::NO_CONTENT
                    }
                }),
            )
            .route(
                "/api/shared/mod/{*rest}",
                axum::routing::any(move |method: axum::http::Method, axum::extract::Path(rest): axum::extract::Path<String>, axum::extract::RawQuery(query): axum::extract::RawQuery, headers: HeaderMap, body: axum::body::Bytes| {
                    let e = e.clone();
                    async move {
                        if let Some(r) = e.forced() {
                            return r;
                        }
                        let bearer = headers.get(header::AUTHORIZATION).and_then(|v| v.to_str().ok()).and_then(|v| v.strip_prefix("Bearer ")).unwrap_or("");
                        let held = match bearer.strip_prefix(crate::monitor_mod::TICKET_PREFIX) {
                            Some(ticket) => e.by_ticket(ticket, &crate::monitor_mod::call_of(method.as_str(), &format!("/api/shared/mod/{rest}"), &body)).await,
                            None => e.holder(bearer).ok_or(StatusCode::UNAUTHORIZED),
                        };
                        let (name, level) = match held {
                            Ok(h) => h,
                            Err(code) => return (code, Json(json!({ "error": if code == StatusCode::FORBIDDEN { "no access to this site" } else { "signed out" }, "need": "login" }))).into_response(),
                        };
                        let body: Value = serde_json::from_slice(&body).unwrap_or(Value::Null);
                        let ip = headers.get("x-forwarded-for").and_then(|v| v.to_str().ok()).unwrap_or("").to_owned();
                        e.mods.lock().unwrap().push(json!({ "method": method.as_str(), "path": rest, "query": query, "body": body, "by": name, "ip": ip }));
                        if method == axum::http::Method::POST && level != "edit" {
                            return (StatusCode::FORBIDDEN, Json(json!({ "error": "view only", "need": "edit" }))).into_response();
                        }
                        match (method.as_str(), rest.as_str()) {
                            ("GET", "summary") => Json(json!({ "allow": 1, "ip_bans": 2, "blocks": [], "level": level, "username": name })).into_response(),
                            ("POST", "allow") if body["entry"] == "taken" => (StatusCode::CONFLICT, Json(json!({ "error": "already allowed", "need": "entry", "secret": "x" }))).into_response(),
                            ("POST", "allow") => (StatusCode::CREATED, Json(json!({ "id": 9, "cidr": body["cidr"], "added_by": name }))).into_response(),
                            ("POST", p) if p.ends_with("/lift") && p.starts_with("ip-bans/404") => (StatusCode::NOT_FOUND, Json(json!({ "error": "not found", "need": "id" }))).into_response(),
                            ("POST", _) => Json(json!({ "ok": true })).into_response(),
                            _ => Json(json!({ "rows": [], "query": query })).into_response(),
                        }
                    }
                }),
            );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        format!("http://{addr}")
    }
}
