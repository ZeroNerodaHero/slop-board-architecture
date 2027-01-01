mod accounts;
mod audit;
mod auth;
mod blog;
mod boards;
mod cache;
mod cap;
mod db_pool;
mod github;
mod group;
mod ipmod;
mod overview;
mod search;
mod shared;
mod site;
mod stats_github;
mod user;

use std::env;
use std::net::SocketAddr;
use std::path::PathBuf;
use std::time::Duration;

use axum::extract::State;
use axum::http::{header, HeaderMap, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{any, get, post, put};
use axum::{Json, Router};
use redis::aio::ConnectionManager;
use serde::Deserialize;
use serde_json::json;
use sqlx::PgPool;

use crate::accounts::{Level, Site, NO_ACCESS};
use crate::audit::Audit;
use crate::auth::{cookie, Admin, Login};

#[derive(Clone)]
pub(crate) struct App {
    pub(crate) db: PgPool,
    pub(crate) rw: PgPool,
    pub(crate) groups_per_owner: i64,
    pub(crate) audit: Audit,
    pub(crate) redis: ConnectionManager,
    pub(crate) kv: github::Kv,
    pub(crate) accounts: accounts::Store,
    pub(crate) login: Login,
    pub(crate) tries: auth::Tries,
    pub(crate) voice_addr: String,
    pub(crate) github: github::GitHub,
    pub(crate) blog: blog::Client,
    pub(crate) boards: boards::Client,
    pub(crate) stats_github: stats_github::Client,
}

#[derive(Debug)]
pub(crate) struct Refusal(StatusCode, &'static str, &'static str);

impl IntoResponse for Refusal {
    fn into_response(self) -> Response {
        let mut res = (self.0, Json(json!({ "error": self.1, "need": self.2 }))).into_response();
        res.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static("private, no-store"));
        res
    }
}

impl From<sqlx::Error> for Refusal {
    fn from(e: sqlx::Error) -> Self {
        log::error!("database: {e}");
        Refusal(StatusCode::SERVICE_UNAVAILABLE, "database is busy", "retry")
    }
}

impl From<redis::RedisError> for Refusal {
    fn from(e: redis::RedisError) -> Self {
        log::error!("redis: {e}");
        Refusal(StatusCode::SERVICE_UNAVAILABLE, "sessions are busy", "retry")
    }
}

#[cfg(test)]
pub(crate) async fn signed_in_admin(app: &App, headers: &HeaderMap) -> Result<Admin, Refusal> {
    match auth::signed_in_as(app, headers).await? {
        Some(admin) => Ok(admin),
        None => Err(Refusal(StatusCode::FORBIDDEN, "log in needed", "login")),
    }
}

pub(crate) enum Viewer {
    Admin(Admin),
    GitHub(github::Grant),
}

impl Viewer {
    pub(crate) fn name(&self) -> String {
        match self {
            Viewer::Admin(a) => a.name.clone(),
            Viewer::GitHub(g) => g.actor(),
        }
    }
}

pub(crate) async fn reader(app: &App, headers: &HeaderMap) -> Result<Viewer, Refusal> {
    if let Some(admin) = auth::signed_in_as(app, headers).await? {
        return Ok(Viewer::Admin(admin));
    }
    match app.github.standalone(headers).await? {
        Some(grant) => Ok(Viewer::GitHub(grant)),
        None => Err(github::login_needed()),
    }
}

pub(crate) async fn signed_in(app: &App, headers: &HeaderMap) -> Result<String, Refusal> {
    reader(app, headers).await.map(|v| v.name())
}

pub(crate) fn private(mut res: Response) -> Response {
    res.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static("private, no-store"));
    res
}

pub(crate) fn with_cookie(mut res: Response, c: &str) -> Response {
    if let Ok(v) = HeaderValue::from_str(c) {
        res.headers_mut().append(header::SET_COOKIE, v);
    }
    private(res)
}

const HEALTH_LIMIT: Duration = Duration::from_millis(1500);
const DB_WAIT: Duration = Duration::from_secs(5);

fn serving_pool(url: &str, connections: u32) -> PgPool {
    db_pool::options().max_connections(connections).acquire_timeout(DB_WAIT).connect_lazy(url).expect("postgres url")
}

async fn open_db(url: &str) -> PgPool {
    let starting = db_pool::options().max_connections(1).connect(url).await.expect("connect to postgres");
    starting.close().await;
    serving_pool(url, 4)
}

async fn health(State(app): State<App>) -> (StatusCode, &'static str) {
    match tokio::time::timeout(HEALTH_LIMIT, sqlx::query("SELECT 1").execute(&app.db)).await {
        Ok(Ok(_)) => return (StatusCode::OK, "ok"),
        Ok(Err(e)) => log::warn!("health: {e}"),
        Err(_) => log::warn!("health: no answer from postgres in {HEALTH_LIMIT:?}"),
    }
    (StatusCode::SERVICE_UNAVAILABLE, "database not answering")
}

pub(crate) fn editing(ready: bool, counted: bool, account_edits: bool) -> &'static str {
    match (ready, counted, account_edits) {
        (_, _, true) | (true, true, _) => "on",
        (false, _, _) => "unconfigured",
        (true, false, false) => "off",
    }
}

pub(crate) fn effective(counted: bool, admin: Option<&Admin>) -> Level {
    match admin {
        _ if counted => Level::Edit,
        Some(a) if a.edits() => Level::Edit,
        Some(_) => Level::View,
        None => Level::None,
    }
}

async fn me(State(app): State<App>, headers: HeaderMap) -> Result<Response, Refusal> {
    let admin = auth::signed_in_as(&app, &headers).await?;
    let grant = github::counted(&app, &headers, admin.is_some()).await?;
    let account = match admin.as_ref().and_then(|a| a.id) {
        Some(id) => app.accounts.by_id(id).await?.map(|r| json!({ "username": r.username, "admin": r.admin, "stats": r.stats })),
        None => None,
    };
    let account_edits = admin.as_ref().is_some_and(Admin::edits);
    let body = json!({
        "user": admin.as_ref().map(|a| a.name.clone()),
        "github": grant.as_ref().map(|g| json!({ "login": g.login, "avatar_url": g.avatar_url, "id": g.id })),
        "editing": editing(app.github.cfg.ready(), grant.is_some(), account_edits),
        "standalone": grant.as_ref().is_some_and(github::Grant::standalone),
        "account": account,
        "level": effective(grant.is_some(), admin.as_ref()),
        "manager": grant.is_some(),
    });
    Ok(private(Json(body).into_response()))
}

#[derive(Deserialize)]
struct LoginBody {
    username: String,
    password: String,
}

async fn account_login(app: App, headers: HeaderMap, body: LoginBody, turn: auth::Turn) -> Result<accounts::Row, Refusal> {
    let found = match turn.check().await {
        Ok(_checking) => accounts::check(&app.accounts, &body.username, &body.password).await,
        Err(e) => Err(e),
    };
    let unanswered = match found {
        Ok(Some(row)) => return Ok(row),
        Ok(None) => None,
        Err(e) if body.username == app.login.user => Some(e),
        Err(e) => return Err(e),
    };
    auth::count_fail(&app, &headers, &body.username).await?;
    drop(turn);
    shared::failed_login(&app, &headers, &body.username, Site::Admin, None).await;
    log::warn!("a failed admin login from {}", auth::client_ip(&headers));
    Err(unanswered.unwrap_or(Refusal(StatusCode::UNAUTHORIZED, shared::WRONG, "login")))
}

async fn log_in(State(app): State<App>, headers: HeaderMap, body: Option<Json<LoginBody>>) -> Result<Response, Refusal> {
    let Some(Json(body)) = body else {
        return Err(Refusal(StatusCode::BAD_REQUEST, "username and password needed", "login"));
    };
    let turn = auth::turn(&app, &headers, &body.username).await?;
    let (admin, generation) = if app.login.matches(&body.username, &body.password) {
        drop(turn);
        (Admin { name: app.login.user.clone(), id: None, level: Level::View }, None)
    } else {
        let row = tokio::spawn(account_login(app.clone(), headers.clone(), body, turn)).await.map_err(|_| auth::busy())??;
        (Admin { name: row.username, id: Some(row.id), level: row.admin }, Some(row.generation))
    };
    if admin.level == Level::None {
        shared::failed_login(&app, &headers, &admin.name, Site::Admin, Some(NO_ACCESS)).await;
        return Err(shared::no_access());
    }
    let token = match (admin.id, generation) {
        (Some(id), Some(generation)) => {
            app.accounts.touch(id).await;
            auth::open_account_session(&app, id, generation).await?
        }
        _ => auth::open_session(&app).await?,
    };
    shared::logged_in(&app, &headers, &admin.name, Site::Admin).await;
    log::info!("{} logged in from {}", admin.name, auth::client_ip(&headers));
    Ok(with_cookie(Json(json!({ "user": admin.name })).into_response(), &cookie(Some(&token))))
}

async fn log_out(State(app): State<App>, headers: HeaderMap) -> Result<Response, Refusal> {
    let user = auth::signed_in_as(&app, &headers).await?;
    let grant = app.github.grant(None, &headers).await?;
    app.github.close(&headers).await?;
    auth::close_session(&app, &headers).await?;
    if let Some(user) = user {
        let mut entry = audit::line(&user.name, &headers, "logout");
        entry["username"] = json!(user.name);
        entry["site"] = json!(Site::Admin.as_str());
        app.audit.try_write(&entry).await;
    } else if let Some(g) = grant {
        let mut entry = audit::line(&g.actor(), &headers, "logout");
        entry["github"] = json!(g.login);
        entry["github_id"] = json!(g.id);
        entry["site"] = json!(Site::Admin.as_str());
        app.audit.try_write(&entry).await;
    }
    Ok(with_cookie(with_cookie(StatusCode::NO_CONTENT.into_response(), &cookie(None)), &github::cookie(None)))
}

pub(crate) fn router(app: App) -> Router {
    Router::new()
        .route("/api/health", get(health))
        .route("/api/me", get(me))
        .route("/api/login", post(log_in))
        .route("/api/logout", post(log_out))
        .route("/api/account/password", post(accounts::own_password))
        .route("/api/github/start", get(github::start))
        .route("/api/github/slot-start", get(github::slot_start))
        .route("/api/github/callback", get(github::callback))
        .route("/api/github/finish", get(github::finish))
        .route("/api/github/logout", post(github::logout))
        .route("/api/users", get(search::users))
        .route("/api/groups", get(search::groups))
        .route("/api/users/{id}", get(user::detail))
        .route("/api/users/{id}/groups-cap", put(cap::set))
        .route("/api/groups/{name}", get(group::detail))
        .route("/api/audit", get(audit::list))
        .route("/api/overview", get(overview::overview))
        .route("/api/site", get(site::stats))
        .route("/api/accounts", get(accounts::list).post(accounts::create))
        .route("/api/accounts/{id}/levels", put(accounts::set_levels))
        .route("/api/accounts/{id}/password", post(accounts::reset))
        .route("/api/accounts/{id}/remove", post(accounts::remove))
        .route("/api/shared/session", post(shared::session))
        .route("/api/shared/logout", post(shared::logout))
        .merge(
            Router::new()
                .route("/api/shared/mod/summary", get(ipmod::summary))
                .route("/api/shared/mod/allow", get(ipmod::allow_list).post(ipmod::allow_add))
                .route("/api/shared/mod/allow/{id}/remove", post(ipmod::allow_remove))
                .route("/api/shared/mod/ip-bans", get(ipmod::ip_bans))
                .route("/api/shared/mod/ip-bans/{id}/lift", post(ipmod::ip_ban_lift))
                .route("/api/shared/mod/blocks", get(ipmod::blocks))
                .route_layer(axum::middleware::from_fn(ipmod::bind_call)),
        )
        .route("/api/blog/{*rest}", any(blog::proxy))
        .route("/api/boards-admin/news-images", post(boards::add_picture))
        .route("/api/boards-admin/{*rest}", any(boards::proxy))
        .with_state(app)
}

async fn asked_to_stop() {
    use tokio::signal::unix::{signal, SignalKind};
    let mut term = signal(SignalKind::terminate()).expect("sigterm handler");
    let mut int = signal(SignalKind::interrupt()).expect("sigint handler");
    tokio::select! {
        _ = term.recv() => {}
        _ = int.recv() => {}
    }
    log::info!("shutting down");
}

#[tokio::main]
async fn main() {
    env_logger::Builder::from_env(env_logger::Env::default().default_filter_or("info")).init();
    let args: Vec<String> = env::args().skip(1).collect();
    if !args.is_empty() {
        std::process::exit(cli(&args).await);
    }
    let db_url = env::var("DATABASE_URL").expect("DATABASE_URL");
    let redis_url = env::var("REDIS_URL").expect("REDIS_URL");
    let port: u16 = env::var("PORT").ok().and_then(|p| p.parse().ok()).unwrap_or(4700);
    let login = Login::from_env();
    if !login.is_set() {
        log::warn!("the shared password login is closed until ADMIN_LOGIN_USER and ADMIN_LOGIN_PASSWORD are set");
    }
    let audit_path = PathBuf::from(env::var("ADMIN_AUDIT_FILE").unwrap_or_else(|_| "/var/lib/admin-audit/actions.jsonl".into()));
    let rw_url = env::var("ADMIN_RW_DATABASE_URL").expect("ADMIN_RW_DATABASE_URL");
    let groups_per_owner = cap::default_from(env::var("GROUPS_PER_OWNER").ok().as_deref());
    let db = open_db(&db_url).await;
    let rw = serving_pool(&rw_url, 1);
    let client = redis::Client::open(redis_url).expect("redis url");
    let redis = ConnectionManager::new(client).await.expect("connect to redis");
    accounts::warm();
    let gh = github::Config::from_env();
    if !gh.ready() {
        log::warn!("github sign-in is off until ADMIN_GITHUB_CLIENT_ID, ADMIN_GITHUB_CLIENT_SECRET and ADMIN_GITHUB_ALLOWED_IDS are set: only accounts with edit can change things, and nobody can manage users");
    }
    let kv = github::Kv::Redis(redis.clone());
    let github = github::GitHub::new(gh, kv.clone());
    let accounts = accounts::Store::Pg { ro: db.clone(), rw: rw.clone() };
    let app = App {
        db,
        rw,
        groups_per_owner,
        audit: Audit::new(audit_path),
        redis,
        kv,
        accounts,
        login,
        tries: auth::Tries::new(auth::TURN_WAIT),
        voice_addr: site::voice_addr(),
        github,
        blog: blog::Client::from_env(),
        boards: boards::Client::from_env(),
        stats_github: stats_github::Client::from_env(),
    };
    let probe = app.boards.clone();
    tokio::spawn(async move {
        let said = probe.probe_until_answered(12, std::time::Duration::from_secs(5)).await;
        if said.starts_with("boards: wired") {
            log::info!("{said}");
        } else {
            log::warn!("{said}");
        }
    });
    let addr = SocketAddr::from(([0, 0, 0, 0], port));
    let listener = tokio::net::TcpListener::bind(addr).await.expect("bind");
    log::info!("admin api on {addr}");
    axum::serve(listener, router(app))
        .with_graceful_shutdown(asked_to_stop())
        .await
        .expect("serve");
}

const USAGE: &str = "usage: admin-api add <name> [<admin level> <stats level>], levels none, view or edit";

pub(crate) fn cli_levels(rest: &[String]) -> Option<(Level, Level)> {
    match rest {
        [] => Some((Level::View, Level::View)),
        [admin, stats] => Some((Level::parse(admin)?, Level::parse(stats)?)),
        _ => None,
    }
}

async fn cli(args: &[String]) -> i32 {
    let [cmd, name, rest @ ..] = args else {
        eprintln!("{USAGE}");
        return 2;
    };
    let (true, Some((admin, stats))) = (cmd == "add", cli_levels(rest)) else {
        eprintln!("{USAGE}");
        return 2;
    };
    let Ok(rw_url) = env::var("ADMIN_RW_DATABASE_URL") else {
        eprintln!("no ADMIN_RW_DATABASE_URL");
        return 2;
    };
    let Ok(ro_url) = env::var("DATABASE_URL") else {
        eprintln!("no DATABASE_URL");
        return 2;
    };
    let (rw, ro) = match (db_pool::options().max_connections(1).connect(&rw_url).await, db_pool::options().max_connections(1).connect(&ro_url).await) {
        (Ok(rw), Ok(ro)) => (rw, ro),
        (Err(e), _) | (_, Err(e)) => {
            eprintln!("could not reach the database: {e}");
            return 1;
        }
    };
    let audit = Audit::new(PathBuf::from(env::var("ADMIN_AUDIT_FILE").unwrap_or_else(|_| "/var/lib/admin-audit/actions.jsonl".into())));
    let store = accounts::Store::Pg { ro, rw };
    match accounts::cli_add(name, admin, stats, &store, &audit, &env::var("ADMIN_LOGIN_USER").unwrap_or_default()).await {
        Ok(password) => {
            eprintln!("user {} made, admin {}, stats {}. its password, shown this once:", name.trim().to_lowercase(), admin.as_str(), stats.as_str());
            println!("{password}");
            0
        }
        Err(why) => {
            eprintln!("{why}");
            1
        }
    }
}

#[cfg(test)]
pub(crate) const BILLY: u64 = 19499098;

#[cfg(test)]
pub(crate) fn test_app() -> (App, PathBuf) {
    let dir = env::temp_dir().join(format!("admin-test-{}", github::random_hex()));
    std::fs::create_dir_all(&dir).unwrap();
    let nowhere = "postgres://pl-nobody@127.0.0.1:1/pl-none";
    let db = serving_pool(nowhere, 1);
    let redis = ConnectionManager::new_lazy_with_config(redis::Client::open("redis://127.0.0.1:1").unwrap(), redis::aio::ConnectionManagerConfig::new()).unwrap();
    let kv = github::Kv::memory();
    let login = Login::from_vars(Some(format!("pl-user-{}", &github::random_hex()[..8])), Some(github::random_hex()));
    let mut cfg = github::Config::from_vars(Some("Iv-fake-client".into()), Some(github::random_hex()), Some(BILLY.to_string()), None);
    cfg.api_url = "http://127.0.0.1:1".into();
    let github = github::GitHub::new(cfg, kv.clone());
    let app = App {
        db: db.clone(),
        rw: db,
        groups_per_owner: 2,
        audit: Audit::new(dir.join("actions.jsonl")),
        redis,
        kv,
        accounts: accounts::Store::memory(),
        login,
        tries: auth::Tries::new(Duration::from_secs(60)),
        voice_addr: site::voice_addr(),
        github,
        blog: blog::Client::from_env(),
        boards: boards::Client::from_env(),
        stats_github: stats_github::Client::new(None, ""),
    };
    (app, dir)
}

#[cfg(test)]
pub(crate) async fn log_in_for_test(app: &App, ip: &str, username: &str, password: &str) -> Result<Response, Refusal> {
    let mut h = HeaderMap::new();
    h.insert("x-forwarded-for", ip.parse().unwrap());
    log_in(State(app.clone()), h, Some(Json(LoginBody { username: username.into(), password: password.into() }))).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::accounts::tests::{add, body, cookie_headers, fresh_cookie, owner};
    use std::time::Instant;

    async fn ask_health(db: PgPool) -> (u16, String, Duration) {
        let (mut app, dir) = test_app();
        app.db = db;
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let server = tokio::spawn(async move { axum::serve(listener, router(app)).await.unwrap() });
        let started = Instant::now();
        let res = reqwest::get(format!("http://{addr}/api/health")).await.unwrap();
        let status = res.status().as_u16();
        let body = res.text().await.unwrap();
        server.abort();
        std::fs::remove_dir_all(dir).unwrap();
        (status, body, started.elapsed())
    }

    #[tokio::test]
    async fn docker_stop_lets_the_open_request_finish() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let slow = Router::new().route("/", get(|| async {
            tokio::time::sleep(Duration::from_millis(600)).await;
            "done"
        }));
        let server = tokio::spawn(async move { axum::serve(listener, slow).with_graceful_shutdown(asked_to_stop()).await.unwrap() });
        let open = tokio::spawn(async move { reqwest::get(format!("http://{addr}/")).await.unwrap().text().await.unwrap() });
        tokio::time::sleep(Duration::from_millis(200)).await;
        let sent = std::process::Command::new("kill").args(["-TERM", &std::process::id().to_string()]).status().unwrap();
        assert!(sent.success());
        assert_eq!(open.await.unwrap(), "done");
        tokio::time::timeout(Duration::from_secs(3), server).await.expect("still running after the stop").unwrap();
    }

    #[tokio::test]
    async fn health_is_503_when_the_database_is_gone() {
        let db = db_pool::options().max_connections(4).connect_lazy("postgres://pl-nobody@127.0.0.1:1/pl-none").unwrap();
        let (status, body, took) = ask_health(db).await;
        assert_eq!(status, 503, "{body}");
        assert!(took < Duration::from_millis(2500), "{took:?}");
    }

    #[tokio::test]
    async fn health_is_503_when_the_database_accepts_but_never_answers() {
        let held = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("postgres://pl-nobody@{}/pl-none", held.local_addr().unwrap());
        let (status, body, took) = ask_health(db_pool::options().max_connections(4).connect_lazy(&url).unwrap()).await;
        assert_eq!(status, 503, "{body}");
        assert!(took < Duration::from_millis(2500), "{took:?}");
    }

    #[tokio::test]
    #[ignore]
    async fn health_is_ok_with_a_database() {
        let url = env::var("TEST_DATABASE_URL").unwrap();
        let (status, body, _) = ask_health(db_pool::options().max_connections(4).connect_lazy(&url).unwrap()).await;
        assert_eq!((status, body.as_str()), (200, "ok"));
    }

    #[tokio::test]
    async fn a_page_gives_up_on_a_gone_database_in_seconds() {
        let (app, dir) = test_app();
        let billy = owner(&app).await;
        let started = Instant::now();
        let err = user::detail(State(app), billy, axum::extract::Path(uuid::Uuid::nil().to_string())).await.unwrap_err();
        assert_eq!(err.0, StatusCode::SERVICE_UNAVAILABLE);
        assert!(started.elapsed() < Duration::from_secs(8), "{:?}", started.elapsed());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn editing_is_on_for_counted_github_or_an_edit_account() {
        assert_eq!(editing(true, true, false), "on");
        assert_eq!(editing(true, false, true), "on");
        assert_eq!(editing(false, false, true), "on", "an edit account edits with github not set up");
        assert_eq!(editing(true, false, false), "off");
        assert_eq!(editing(false, false, false), "unconfigured");
    }

    #[test]
    fn the_cli_takes_two_levels_or_none() {
        let s = |v: &[&str]| v.iter().map(|x| x.to_string()).collect::<Vec<_>>();
        assert_eq!(cli_levels(&s(&[])), Some((Level::View, Level::View)));
        assert_eq!(cli_levels(&s(&["edit", "none"])), Some((Level::Edit, Level::None)));
        assert_eq!(cli_levels(&s(&["edit"])), None);
        assert_eq!(cli_levels(&s(&["owner", "view"])), None);
    }

    async fn me_of(app: &App, h: &HeaderMap) -> serde_json::Value {
        body(me(State(app.clone()), h.clone()).await.unwrap()).await.1
    }

    #[tokio::test]
    async fn me_says_the_account_its_level_and_whether_this_is_the_owner() {
        let (app, dir) = test_app();
        let billy = owner(&app).await;
        let m = me_of(&app, &billy).await;
        assert_eq!((m["user"].clone(), m["account"].clone(), m["level"].clone(), m["manager"].clone(), m["editing"].clone(), m["standalone"].clone()), (json!(null), json!(null), json!("edit"), json!(true), json!("on"), json!(true)));
        let m = me_of(&app, &HeaderMap::new()).await;
        assert_eq!((m["user"].clone(), m["level"].clone(), m["manager"].clone(), m["editing"].clone()), (json!(null), json!("none"), json!(false), json!("off")));

        add(&app, &billy, "pl-jo", Some("pl-jo-password-1"), Level::Edit, Level::View).await.unwrap();
        let res = log_in_for_test(&app, "10.7.0.1", "pl-jo", "pl-jo-password-1").await.unwrap();
        let jo = cookie_headers(&format!("admin_session={}", fresh_cookie(&res).unwrap()), "10.7.0.1");
        let m = me_of(&app, &jo).await;
        assert_eq!(m["user"], "pl-jo");
        assert_eq!(m["account"], json!({ "username": "pl-jo", "admin": "edit", "stats": "view" }));
        assert_eq!((m["level"].clone(), m["manager"].clone(), m["editing"].clone(), m["github"].clone()), (json!("edit"), json!(false), json!("on"), json!(null)));

        let res = log_in_for_test(&app, "10.7.0.2", &app.login.user, &app.login.password).await.unwrap();
        let env = cookie_headers(&format!("admin_session={}", fresh_cookie(&res).unwrap()), "10.7.0.2");
        let m = me_of(&app, &env).await;
        assert_eq!((m["user"].clone(), m["account"].clone(), m["level"].clone(), m["manager"].clone(), m["editing"].clone()), (json!(app.login.user), json!(null), json!("view"), json!(false), json!("off")));

        let lines = app.audit.find(&crate::audit::Filter::default()).await.unwrap().rows;
        assert!(lines.iter().filter(|l| l["action"] == "login").all(|l| l["site"] == "admin"));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[tokio::test]
    async fn guesses_sent_at_once_count_like_guesses_sent_in_turn() {
        let (app, dir) = test_app();
        let mut guesses = tokio::task::JoinSet::new();
        for i in 0..40 {
            let app = app.clone();
            guesses.spawn(async move { log_in_for_test(&app, "10.7.0.9", "pl-nobody", &format!("pl-guess-{i}")).await.unwrap_err().0 });
        }
        let answers = guesses.join_all().await;
        assert_eq!(answers.iter().filter(|s| **s == StatusCode::UNAUTHORIZED).count(), 10);
        assert_eq!(answers.iter().filter(|s| **s == StatusCode::TOO_MANY_REQUESTS).count(), 30);
        std::fs::remove_dir_all(dir).unwrap();
    }

    async fn silent_database() -> (tokio::net::TcpListener, PgPool) {
        let held = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let pool = serving_pool(&format!("postgres://pl-nobody@{}/pl-none", held.local_addr().unwrap()), 1);
        (held, pool)
    }

    #[tokio::test]
    async fn a_slow_database_no_longer_holds_up_the_admin_login() {
        let (mut app, dir) = test_app();
        let (held, pool) = silent_database().await;
        app.accounts = accounts::Store::Pg { ro: pool.clone(), rw: pool };
        let mut others = tokio::task::JoinSet::new();
        for i in 0..4 {
            let app = app.clone();
            others.spawn(async move { log_in_for_test(&app, "10.7.1.1", &format!("pl-nobody-{i}"), "pl-wrong-password").await.unwrap_err().0 });
        }
        let _asked = held.accept().await.unwrap();
        for ip in ["10.7.1.1", "10.7.1.2"] {
            let started = Instant::now();
            let answer = log_in_for_test(&app, ip, &app.login.user, &app.login.password).await;
            assert!(answer.is_ok(), "{ip}: {answer:?}");
            assert!(started.elapsed() < Duration::from_secs(1), "{ip}: {:?}", started.elapsed());
        }
        others.abort_all();
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[tokio::test]
    async fn guesses_sent_while_the_database_is_slow_count_too() {
        let (mut app, dir) = test_app();
        let (held, _) = silent_database().await;
        let pool = db_pool::options().max_connections(1).acquire_timeout(Duration::from_millis(100)).connect_lazy(&format!("postgres://pl-nobody@{}/pl-none", held.local_addr().unwrap())).unwrap();
        app.accounts = accounts::Store::Pg { ro: pool.clone(), rw: pool };
        let mut guesses = tokio::task::JoinSet::new();
        for i in 0..40 {
            let app = app.clone();
            guesses.spawn(async move { log_in_for_test(&app, &format!("10.7.2.{i}"), &app.login.user, &format!("pl-guess-{i}")).await.unwrap_err().0 });
        }
        let _asked = held.accept().await.unwrap();
        let right = log_in_for_test(&app, "10.7.2.99", &app.login.user, &app.login.password).await.unwrap_err();
        assert_eq!(right.0, StatusCode::TOO_MANY_REQUESTS);
        let answers = guesses.join_all().await;
        assert_eq!(answers.iter().filter(|s| **s == StatusCode::SERVICE_UNAVAILABLE).count(), 10);
        assert_eq!(answers.iter().filter(|s| **s == StatusCode::TOO_MANY_REQUESTS).count(), 30);
        assert_eq!(app.kv.get(&auth::name_fails_key(&app.login.user)).await.unwrap().as_deref(), Some("10"));
        assert!(app.tries.is_empty());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[tokio::test]
    async fn a_guess_counts_when_its_sender_hangs_up() {
        let (mut app, dir) = test_app();
        let (held, pool) = silent_database().await;
        app.accounts = accounts::Store::Pg { ro: pool.clone(), rw: pool };
        let sender = tokio::spawn({
            let app = app.clone();
            async move { log_in_for_test(&app, "10.7.3.1", &app.login.user, "pl-wrong-password").await.is_ok() }
        });
        let (asked, _) = held.accept().await.unwrap();
        sender.abort();
        assert!(sender.await.unwrap_err().is_cancelled());
        assert!(!app.tries.is_empty());
        drop((asked, held));
        let counted = async {
            while !app.tries.is_empty() {
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
        };
        tokio::time::timeout(Duration::from_secs(30), counted).await.unwrap();
        assert_eq!(app.kv.get(&auth::name_fails_key(&app.login.user)).await.unwrap().as_deref(), Some("1"));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[tokio::test]
    async fn a_wait_for_a_turn_has_a_limit() {
        let (mut app, dir) = test_app();
        app.tries = auth::Tries::new(Duration::from_millis(200));
        let (held, pool) = silent_database().await;
        app.accounts = accounts::Store::Pg { ro: pool.clone(), rw: pool };
        let first = tokio::spawn({
            let app = app.clone();
            async move { log_in_for_test(&app, "10.7.4.1", "pl-first", "pl-wrong-password").await.is_ok() }
        });
        let _asked = held.accept().await.unwrap();
        let started = Instant::now();
        let second = log_in_for_test(&app, "10.7.4.2", "pl-second", "pl-wrong-password").await.unwrap_err();
        assert_eq!((second.0, second.1), (StatusCode::SERVICE_UNAVAILABLE, "database is busy"));
        assert!(started.elapsed() < Duration::from_secs(3), "{:?}", started.elapsed());
        assert_eq!(app.kv.get(&auth::name_fails_key("pl-second")).await.unwrap(), None);
        assert!(!first.is_finished());
        first.abort();
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[tokio::test]
    async fn right_logins_sent_at_once_are_all_let_in() {
        let (app, dir) = test_app();
        let billy = owner(&app).await;
        add(&app, &billy, "pl-ann", Some("pl-ann-password-1"), Level::View, Level::View).await.unwrap();
        for _ in 0..9 {
            auth::count_fail(&app, &cookie_headers("", "10.7.5.1"), "pl-ann").await.unwrap();
        }
        let mut logins = tokio::task::JoinSet::new();
        for _ in 0..15 {
            let app = app.clone();
            logins.spawn(async move { log_in_for_test(&app, "10.7.5.1", "pl-ann", "pl-ann-password-1").await.is_ok() });
        }
        assert_eq!(logins.join_all().await, vec![true; 15]);
        assert!(app.tries.is_empty());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[tokio::test]
    async fn admin_counts_one_ipv6_home_as_one_address() {
        let (app, dir) = test_app();
        let (user, password) = (app.login.user.clone(), app.login.password.clone());
        let wrong = async |ip: &str| log_in_for_test(&app, ip, &format!("pl-{}", github::random_hex()), "pl-wrong-password").await.unwrap_err().0;
        for host in 1..=12 {
            assert!(log_in_for_test(&app, &format!("2001:db8:1:2::{host:x}"), &user, &password).await.is_ok(), "{host}");
        }
        for host in 1..=9 {
            assert_eq!(wrong(&format!("2001:db8:1:2:{host:x}::1")).await, StatusCode::UNAUTHORIZED, "{host}");
        }
        assert!(log_in_for_test(&app, "2001:db8:1:2::1", &user, &password).await.is_ok());
        assert_eq!(wrong("2001:db8:1:2:a::1").await, StatusCode::UNAUTHORIZED);
        assert_eq!(wrong("2001:db8:1:2:b::1").await, StatusCode::TOO_MANY_REQUESTS);
        assert_eq!(wrong("2001:db8:1:3::1").await, StatusCode::UNAUTHORIZED);
        assert!(log_in_for_test(&app, "2001:db8:1:3::1", &user, &password).await.is_ok());

        for _ in 0..5 {
            assert_eq!(wrong("203.0.113.9").await, StatusCode::UNAUTHORIZED);
            assert_eq!(wrong("::ffff:203.0.113.9").await, StatusCode::UNAUTHORIZED);
        }
        assert_eq!(wrong("203.0.113.9").await, StatusCode::TOO_MANY_REQUESTS);
        assert_eq!(wrong("::ffff:203.0.113.9").await, StatusCode::TOO_MANY_REQUESTS);
        assert_eq!(wrong("203.0.113.8").await, StatusCode::UNAUTHORIZED);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[tokio::test]
    async fn admin_none_refuses_the_login_only_after_the_password_checks_out() {
        let (app, _dir) = test_app();
        let billy = owner(&app).await;
        add(&app, &billy, "pl-kim", Some("pl-kim-password-1"), Level::None, Level::Edit).await.unwrap();
        let err = log_in_for_test(&app, "10.7.0.3", "pl-kim", "pl-wrong-password").await.unwrap_err();
        assert_eq!((err.0, err.1), (StatusCode::UNAUTHORIZED, shared::WRONG));
        let err = log_in_for_test(&app, "10.7.0.3", "pl-kim", "pl-kim-password-1").await.unwrap_err();
        assert_eq!((err.0, err.1), (StatusCode::FORBIDDEN, NO_ACCESS));
        let fails = app.kv.get(&auth::name_fails_key("pl-kim")).await.unwrap();
        assert_eq!(fails.as_deref(), Some("1"), "the right password with no access is not a fail");
    }

    #[tokio::test]
    async fn an_edit_account_passes_the_cap_gate_without_github_and_a_view_account_does_not() {
        let (app, _dir) = test_app();
        let billy = owner(&app).await;
        add(&app, &billy, "pl-lee", Some("pl-lee-password-1"), Level::Edit, Level::View).await.unwrap();
        add(&app, &billy, "pl-max", Some("pl-max-password-1"), Level::View, Level::Edit).await.unwrap();
        let lee = crate::accounts::tests::account_session(&app, "pl-lee", "pl-lee-password-1").await.unwrap();
        let max = crate::accounts::tests::account_session(&app, "pl-max", "pl-max-password-1").await.unwrap();
        let put = |h: HeaderMap| cap::set(State(app.clone()), h, axum::extract::Path(uuid::Uuid::from_u128(5).to_string()), Some(Json(cap::body(Some(3)))));
        let err = put(lee.clone()).await.unwrap_err();
        assert_eq!(err.0, StatusCode::SERVICE_UNAVAILABLE, "past the gate, it reached the (absent) database");
        let err = put(max).await.unwrap_err();
        assert_eq!((err.0, err.1), (StatusCode::FORBIDDEN, github::NEEDED), "view reads only");
        let res = log_in_for_test(&app, "10.7.0.4", &app.login.user, &app.login.password).await.unwrap();
        let env = cookie_headers(&format!("admin_session={}", fresh_cookie(&res).unwrap()), "10.7.0.4");
        assert_eq!(put(env).await.unwrap_err().1, github::NEEDED, "the env login is view only");
        crate::accounts::set_levels(State(app.clone()), billy, axum::extract::Path(app.accounts.by_name("pl-lee").await.unwrap().unwrap().id.to_string()), Some(Json(crate::accounts::tests::levels(Level::View, Level::View)))).await.unwrap();
        assert_eq!(put(lee).await.unwrap_err().1, github::NEEDED, "a level drop applies on the next call");
    }
}
