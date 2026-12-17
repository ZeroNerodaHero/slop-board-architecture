mod about_blocks;
mod admin_site;
mod about_md;
mod about_page;
mod agent;
mod architecture;
mod auth;
mod automod;
mod boards;
mod cf_purge;
mod csp_report;
mod chat;
mod chat_audio;
mod chat_images;
mod chat_media_sweep;
mod chat_videos;
mod debug;
mod deploy_log;
mod dm_calls;
mod dms;
mod emotes;
mod events;
mod fault_log;
mod fleet;
mod fleet_gate;
mod fleet_sign;
mod fleet_ui;
mod follows;
mod group_automod;
mod group_mod;
mod groups;
mod guests;
mod history;
mod ip_bans;
mod machine;
mod media;
mod mentions;
mod mod_pages;
mod node_ctl;
mod schema;
mod moderate;
mod github_gate;
mod monitor;
mod monitor_gate;
mod monitor_mod;
mod notify;
mod pages_scan;
mod sensors;
mod og;
mod share;
mod shield;
mod shield_media;
mod shield_passkeys;
mod shield_link;
mod shield_groups;
mod shield_optin;
mod oauth;
mod pictures;
mod pins;
mod presence;
mod profile;
mod ratelimit;
mod reactions;
mod replica;
mod release;
mod room_count;
mod rt;
mod s3;
mod slot_ctl;
mod slots;
mod socket;
mod ssrf;
mod timings;
mod trending;
mod turnstile;
mod unfurl;
mod unix_http;
mod voice;
mod vpn;
mod webp;
mod wiki;

use std::env;
use std::sync::Arc;
use std::time::{Duration, Instant};

use auth::Me;
use axum::extract::rejection::{JsonRejection, QueryRejection};
use axum::extract::{FromRef, FromRequestParts, Path, State};
use axum::http::request::Parts;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use axum::{Json, Router};
use redis::aio::{ConnectionManager, ConnectionManagerConfig};
use serde::Deserialize;
use serde_json::{json, Value};
use sqlx::postgres::{PgConnectOptions, PgPool, PgPoolOptions};
use sqlx::ConnectOptions;
use tokio::time::sleep;

#[derive(Clone)]
pub(crate) struct AppState {
    pub(crate) db: PgPool,
    pub(crate) debug: Option<PgPool>,
    pub(crate) redis: timings::Redis,
    pub(crate) http: reqwest::Client,
    video_url: String,
    pub(crate) env_name: String,
    build: String,
    started: Instant,
    pub(crate) admins: Vec<auth::Account>,
    pub(crate) ops_token: Option<String>,
    s3: s3::Store,
    pub(crate) groups_per_owner: i64,
    pub(crate) oauth: Arc<oauth::Config>,
    pub(crate) turnstile: Arc<turnstile::Config>,
    pub(crate) shield: Arc<shield::Config>,
    pub(crate) replica: Option<Arc<replica::Replica>>,
    pub(crate) trending: trending::Cache,
}

impl FromRef<AppState> for PgPool {
    fn from_ref(s: &AppState) -> PgPool {
        s.db.clone()
    }
}

impl FromRef<AppState> for s3::Store {
    fn from_ref(s: &AppState) -> s3::Store {
        s.s3.clone()
    }
}

#[derive(Debug)]
pub(crate) struct ApiError(StatusCode, String, Option<i64>, Option<&'static str>);

impl ApiError {
    pub(crate) fn new(status: StatusCode, message: impl Into<String>) -> Self {
        Self(status, message.into(), None, None)
    }
    pub(crate) fn retry_after(mut self, secs: i64) -> Self {
        self.2 = Some(secs.max(1));
        self
    }
    pub(crate) fn code(mut self, code: &'static str) -> Self {
        self.3 = Some(code);
        self
    }
    pub(crate) fn message(&self) -> &str {
        &self.1
    }
    pub(crate) fn status(&self) -> StatusCode {
        self.0
    }
    pub(crate) fn bad_name() -> Self {
        Self::new(StatusCode::BAD_REQUEST, "bad name. use a-z 0-9 _ - (1 to 32)")
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        let mut res = match self.2 {
            Some(secs) => ratelimit::too_many(secs, &self.1),
            None => match self.3 {
                Some(code) => (self.0, Json(json!({ "error": self.1, "code": code }))).into_response(),
                None => (self.0, Json(json!({ "error": self.1 }))).into_response(),
            },
        };
        res.extensions_mut().insert(timings::Note(self.1));
        res
    }
}

impl From<sqlx::Error> for ApiError {
    fn from(e: sqlx::Error) -> Self {
        log::error!("postgres: {e}");
        Self::new(StatusCode::INTERNAL_SERVER_ERROR, "database error")
    }
}

pub(crate) fn unique_violation(err: &sqlx::Error) -> bool {
    err.as_database_error().and_then(|e| e.code()).is_some_and(|code| code == "23505")
}

impl From<redis::RedisError> for ApiError {
    fn from(e: redis::RedisError) -> Self {
        log::error!("redis: {e}");
        Self::new(StatusCode::INTERNAL_SERVER_ERROR, "redis error")
    }
}

impl From<JsonRejection> for ApiError {
    fn from(_: JsonRejection) -> Self {
        Self::new(StatusCode::BAD_REQUEST, "bad json body")
    }
}

impl From<QueryRejection> for ApiError {
    fn from(_: QueryRejection) -> Self {
        Self::new(StatusCode::BAD_REQUEST, "bad query string")
    }
}

pub(crate) type ApiResult<T = Value> = Result<Json<T>, ApiError>;

pub(crate) fn valid_name(name: &str) -> bool {
    (1..=32).contains(&name.len())
        && name
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_' || b == b'-')
}

pub(crate) struct Name(pub(crate) String);

impl<S: Send + Sync> FromRequestParts<S> for Name {
    type Rejection = ApiError;

    async fn from_request_parts(parts: &mut Parts, state: &S) -> Result<Self, ApiError> {
        let Path(raw) = Path::<String>::from_request_parts(parts, state)
            .await
            .map_err(|_| ApiError::new(StatusCode::BAD_REQUEST, "bad name"))?;
        let name = raw.trim().to_lowercase();
        if !valid_name(&name) {
            return Err(ApiError::bad_name());
        }
        Ok(Name(name))
    }
}

#[derive(Deserialize)]
struct BioBody {
    bio: String,
}

pub(crate) async fn may_write(s: &AppState, name: &str, me: Option<&str>) -> Result<(), ApiError> {
    auth::may_act_as(&s.db, name, me).await
}

#[derive(Deserialize, Default)]
struct VideoHealth {
    up_secs: Option<u64>,
    live: Option<usize>,
    build: Option<String>,
}

async fn video_health(s: &AppState) -> Option<VideoHealth> {
    let res = timings::call("video", "GET", "/health", s.http.get(format!("{}/health", s.video_url))).await.ok()?.error_for_status().ok()?;
    Some(res.json().await.unwrap_or_default())
}

pub(crate) const OPTIONAL_PROBE: Duration = Duration::from_millis(1500);

async fn health(State(s): State<AppState>) -> Response {
    let (deploy, redis, debug_db, video, errors_dropped, s3_ok, emotes, pages) = tokio::join!(
        release::current(&s.db),
        async { redis::cmd("PING").query_async::<String>(&mut s.redis.clone()).await.is_ok() },
        async {
            match &s.debug {
                Some(db) => tokio::time::timeout(OPTIONAL_PROBE, sqlx::query("SELECT 1").execute(db)).await.is_ok_and(|r| r.is_ok()),
                None => false,
            }
        },
        async { tokio::time::timeout(OPTIONAL_PROBE, video_health(&s)).await.ok().flatten() },
        debug::dropped(&s),
        async { tokio::time::timeout(OPTIONAL_PROBE, s3::ready(&s.s3)).await.unwrap_or(false) },
        async { tokio::time::timeout(OPTIONAL_PROBE, emotes::total(&s.db)).await.ok().flatten() },
        profile::pages_published(),
    );
    let postgres = deploy.is_ok();
    let deploy = deploy.ok().flatten();
    let draining = socket::draining();
    let ok = postgres && redis && !draining;
    let mut body = json!({
        "ok": ok,
        "env": s.env_name,
        "version": deploy.as_ref().map(|d| d.0.as_str()),
        "deployed_at": deploy.as_ref().map(|d| d.1),
        "build": s.build,
        "up_secs": s.started.elapsed().as_secs(),
        "postgres": postgres,
        "redis": redis,
        "debug_db": debug_db,
        "video": video.is_some(),
        "video_up_secs": video.as_ref().and_then(|v| v.up_secs),
        "video_build": video.as_ref().and_then(|v| v.build.clone()),
        "live": video.as_ref().and_then(|v| v.live),
        "s3": s3_ok,
        "s3_bucket": s.s3.bucket,
        "s3_endpoint": s.s3.endpoint,
        "errors_dropped": errors_dropped,
        "emotes": emotes,
        "pages": pages,
    });
    if draining {
        body["draining"] = json!(true);
    }
    if ok {
        socket::ready_once();
    }
    let status = if ok { StatusCode::OK } else { StatusCode::SERVICE_UNAVAILABLE };
    (status, Json(body)).into_response()
}


const MAX_BIO_CHARS: usize = 200;

fn clean_bio(raw: &str) -> Result<String, ApiError> {
    let bio = chat::clean_text(raw).split_whitespace().collect::<Vec<_>>().join(" ");
    if bio.chars().count() > MAX_BIO_CHARS {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, format!("status: {MAX_BIO_CHARS} characters at most")));
    }
    Ok(bio)
}

async fn put_streamer(
    State(s): State<AppState>,
    Name(name): Name,
    me: Me,
    body: Result<Json<BioBody>, JsonRejection>,
) -> ApiResult {
    let Json(body) = body?;
    may_write(&s, &name, me.name()).await?;
    let bio = clean_bio(&body.bio)?;
    let bio: String = sqlx::query_scalar(
        "INSERT INTO streamers (name, bio) VALUES ($1, $2)
         ON CONFLICT (name) DO UPDATE SET bio = EXCLUDED.bio, updated_at = now()
         RETURNING bio",
    )
    .bind(&name)
    .bind(&bio)
    .fetch_one(&s.db)
    .await?;
    Ok(Json(json!({ "name": name, "bio": bio })))
}

type StreamerReads = (profile::Profile, Vec<i64>, follows::Stats, Option<groups::Badge>);

async fn streamer_reads(db: &PgPool, name: &str, viewer: Option<uuid::Uuid>) -> Result<StreamerReads, ApiError> {
    let p = profile::load_profile(db, name).await?;
    let thumbs = profile::thumb_ids(db, &[name.to_owned()]).await?.remove(name).unwrap_or_default();
    let follows = follows::stats(db, name, viewer).await?;
    let badge = if p.verified { groups::badge_of(db, name).await? } else { None };
    Ok((p, thumbs, follows, badge))
}

async fn get_streamer(State(s): State<AppState>, Name(name): Name, me: Me, headers: axum::http::HeaderMap) -> ApiResult {
    let viewer = me.0.as_ref().map(|a| a.id);
    let (p, thumbs, follows, badge) = match replica::reads(&s, &headers).await {
        Some(r) => match streamer_reads(&r.pool, &name, viewer).await {
            Ok(v) => v,
            Err(_) => {
                replica::failed(&r);
                streamer_reads(&s.db, &name, viewer).await?
            }
        },
        None => streamer_reads(&s.db, &name, viewer).await?,
    };
    let presence = presence::presence(&s, &name).await?;
    Ok(Json(json!({
        "name": p.name, "bio": p.bio, "avatar": p.avatar, "verified": p.verified, "oauth_verified": p.oauth_verified, "presence": presence, "thumbs": thumbs,
        "offline": p.offline, "offline_note": p.offline_note, "socials": p.socials, "about": p.about,
        "welcome_on": p.welcome_on, "welcome": p.welcome,
        "followers": follows.followers, "following": follows.following, "follows_you": follows.follows_you,
        "joined_at": p.joined, "badge": badge,
    })))
}

fn router(state: AppState) -> Router {
    let routes = routes(state.clone());
    Router::new().fallback_service(routes).layer(axum::middleware::from_fn_with_state(state, groups::alias_paths))
}

fn routes(state: AppState) -> Router {
    Router::new()
        .merge(auth::routes())
        .merge(boards::routes())
        .merge(admin_site::routes())
        .merge(oauth::routes())
        .merge(turnstile::routes())
        .merge(profile::routes())
        .merge(share::routes())
        .merge(about_page::routes())
        .merge(about_blocks::routes())
        .merge(trending::routes())
        .merge(groups::routes())
        .merge(group_mod::routes())
        .merge(group_automod::routes())
        .merge(pins::routes())
        .merge(follows::routes())
        .merge(dms::routes())
        .merge(dm_calls::routes())
        .merge(mentions::routes())
        .merge(chat_images::routes())
        .merge(chat_videos::routes())
        .merge(chat_audio::routes())
        .merge(emotes::routes())
        .merge(notify::routes())
        .merge(presence::routes())
        .merge(debug::routes())
        .merge(deploy_log::routes())
        .merge(csp_report::routes())
        .merge(shield::routes())
        .merge(shield_passkeys::routes())
        .merge(shield_link::routes())
        .merge(shield_optin::routes())
        .merge(shield_media::routes())
        .merge(shield_groups::routes())
        .merge(ip_bans::routes())
        .merge(voice::routes())
        .route("/api/health", get(health))
        .route("/api/streamers/{name}", get(get_streamer).layer(axum::middleware::from_fn(crate::media::anon_public)).put(put_streamer))
        .route_layer(axum::middleware::from_fn_with_state(state.clone(), ratelimit::api))
        .route_layer(axum::middleware::from_fn_with_state(state.clone(), replica::remember_writes))
        .fallback(|| async { ApiError::new(StatusCode::NOT_FOUND, "no such route") })
        .layer(axum::middleware::map_response(media::no_store_by_default))
        .layer(axum::middleware::map_response(machine::served_by))
        .layer(axum::middleware::from_fn(timings::http))
        .with_state(state)
}

async fn connect_postgres(url: &str) -> PgPool {
    let options = PgPoolOptions::new()
        .max_connections(8)
        .acquire_timeout(Duration::from_secs(5));
    let connect: PgConnectOptions = url.parse().expect("bad DATABASE_URL");
    let connect = connect.log_statements(log::LevelFilter::Info);
    loop {
        match options.clone().connect_with(connect.clone()).await {
            Ok(pool) => return pool,
            Err(e) => log::warn!("postgres not ready: {e}"),
        }
        sleep(Duration::from_secs(2)).await;
    }
}

pub(crate) async fn connect_redis(url: &str) -> timings::Redis {
    let client = redis::Client::open(url).expect("bad REDIS_URL");
    let config = ConnectionManagerConfig::new()
        .set_connection_timeout(Some(Duration::from_secs(5)))
        .set_response_timeout(Some(Duration::from_secs(5)));
    loop {
        match ConnectionManager::new_with_config(client.clone(), config.clone()).await {
            Ok(con) => return timings::Redis::new(con),
            Err(e) => log::warn!("redis not ready: {e}"),
        }
        sleep(Duration::from_secs(2)).await;
    }
}

pub(crate) async fn wait_for_signal() {
    use tokio::signal::unix::{signal, SignalKind};
    let mut term = signal(SignalKind::terminate()).expect("sigterm handler");
    let mut int = signal(SignalKind::interrupt()).expect("sigint handler");
    tokio::select! {
        _ = term.recv() => {}
        _ = int.recv() => {}
    }
    log::info!("shutting down");
}

pub(crate) async fn drain_on_signal() {
    wait_for_signal().await;
    let grace = socket::drain_grace(env::var("DRAIN_GRACE").ok().as_deref());
    socket::start_drain();
    log::info!("draining: health answers 503, still serving for {}s", grace.as_secs_f64());
    sleep(grace).await;
    log::info!("drained: no new connections");
}

pub(crate) fn listen_addr(bind: Option<&str>, port: u16) -> std::net::SocketAddr {
    let ip = match bind.map(str::trim).filter(|b| !b.is_empty()) {
        None => std::net::IpAddr::from([0, 0, 0, 0]),
        Some(b) => b.parse().unwrap_or_else(|_| {
            log::warn!("BIND={b} isn't an address: listening on 0.0.0.0");
            std::net::IpAddr::from([0, 0, 0, 0])
        }),
    };
    std::net::SocketAddr::new(ip, port)
}

pub(crate) fn listen_on(port: u16) -> std::net::SocketAddr {
    listen_addr(env::var("BIND").ok().as_deref(), port)
}

pub(crate) fn build_name() -> String {
    env::var("BUILD").ok().filter(|b| !b.trim().is_empty()).unwrap_or_else(|| "dev".into())
}

pub(crate) async fn ready_health(mut redis: timings::Redis) -> Response {
    let redis_ok = tokio::time::timeout(OPTIONAL_PROBE, redis::cmd("PING").query_async::<String>(&mut redis)).await.is_ok_and(|r| r.is_ok());
    let (status, body) = socket::readiness(redis_ok, socket::draining(), &build_name());
    (status, Json(body)).into_response()
}

#[tokio::main]
async fn main() {
    timings::init_logging();

    if env::args().nth(1).as_deref() == Some("monitor") {
        monitor::run().await.expect("monitor");
        return;
    }

    if env::args().nth(1).as_deref() == Some("agent") {
        agent::run().await.expect("agent");
        return;
    }

    if env::args().nth(1).as_deref() == Some("fleet") {
        fleet::run().await.expect("fleet");
        return;
    }

    if env::args().nth(1).as_deref() == Some("fleet-totp") {
        let name = env::args().nth(2).unwrap_or_default();
        if let Err(e) = fleet::totp_setup(&name).await {
            eprintln!("{e}");
            std::process::exit(1);
        }
        return;
    }

    if env::args().nth(1).as_deref() == Some("node-ctl") {
        node_ctl::run().await.expect("node-ctl");
        return;
    }

    if env::args().nth(1).as_deref() == Some("slot-gate") {
        slot_ctl::serve_gate().await.expect("slot-gate");
        return;
    }

    if env::args().nth(1).as_deref() == Some("slots-runner") {
        slot_ctl::serve_runner().await.expect("slots-runner");
        return;
    }


    let Ok(database_url) = env::var("DATABASE_URL") else {
        log::error!("DATABASE_URL is not set");
        std::process::exit(1);
    };
    let redis_url = env::var("REDIS_URL").unwrap_or_else(|_| "redis://redis:6379/0".into());
    let video_url = env::var("VIDEO_URL").unwrap_or_else(|_| "http://video:7880".into());
    let port = env::var("PORT")
        .ok()
        .and_then(|p| p.parse::<u16>().ok())
        .unwrap_or(4000);

    let db = connect_postgres(&database_url).await;

    if matches!(env::args().nth(1).as_deref(), Some("chat" | "events")) {
        schema::wait_for_migrations(&db, schema::WAIT_FOR_MIGRATIONS).await;
    }

    if env::args().nth(1).as_deref() == Some("chat") {
        let port = env::var("PORT").ok().and_then(|p| p.parse::<u16>().ok()).unwrap_or(4100);
        chat::run(db, &redis_url, port).await.expect("chat");
        return;
    }

    if env::args().nth(1).as_deref() == Some("events") {
        let port = env::var("PORT").ok().and_then(|p| p.parse::<u16>().ok()).unwrap_or(4100);
        events::run(db, &redis_url, port).await.expect("events");
        return;
    }


    let slot = env::args().nth(1).as_deref().filter(|a| *a == "slot").map(|_| env::var("SLOT").unwrap_or_default());
    let slot_migrates = if let Some(name) = slot.as_deref() {
        match slots::prepare_slot(name, &env::var("SLOT_REDIS_PREFIX").unwrap_or_default(), &env::var("SLOT_MIGRATE").unwrap_or_default()) {
            Ok(on) => Some(on),
            Err(e) => {
                log::error!("slot: {e}");
                std::process::exit(1);
            }
        }
    } else {
        None
    };
    if slot_migrates == Some(false) {
        schema::wait_for_migrations(&db, schema::WAIT_FOR_MIGRATIONS).await;
    } else {
        schema::ensure(&db).await.expect("schema");
    }
    if slot.is_some() {
        let chat_db = db.clone();
        let events_db = db.clone();
        let chat_redis = redis_url.clone();
        let events_redis = redis_url.clone();
        tokio::spawn(async move {
            if let Err(e) = chat::run(chat_db, &chat_redis, 4101).await {
                log::error!("slot chat: {e}");
            }
        });
        tokio::spawn(async move {
            if let Err(e) = events::run(events_db, &events_redis, 4102).await {
                log::error!("slot events: {e}");
            }
        });
    }
    moderate::warn_if_keyless();
    cf_purge::warn_if_off();

    if env::args().nth(1).as_deref() == Some("passwd") {
        let name = env::args().nth(2).unwrap_or_default();
        if let Err(e) = auth::passwd(&db, &name).await {
            eprintln!("{e}");
            std::process::exit(1);
        }
        return;
    }

    if env::args().nth(1).as_deref() == Some("release") {
        let version = env::args().nth(2).unwrap_or_default();
        let commit = env::args().nth(3).unwrap_or_default();
        if let Err(e) = release::record(&db, &version, &commit).await {
            eprintln!("{e}");
            std::process::exit(1);
        }
        return;
    }

    let redis = connect_redis(&redis_url).await;
    let http = reqwest::Client::builder()
        .timeout(Duration::from_millis(1500))
        .build()
        .expect("http client");

    let debug_url = env::var("DEBUG_DATABASE_URL").ok();
    let debug = match &debug_url {
        Some(url) => debug::connect(&db, url).await,
        None => None,
    };
    if let (Some(pool), Some(url)) = (&debug, &debug_url) {
        debug::housekeeping(db.clone(), pool.clone(), url.clone());
    }
    let admin_names: Vec<String> = env::var("ADMIN_NAMES")
        .unwrap_or_default()
        .split(',')
        .map(|n| n.trim().to_lowercase())
        .filter(|n| valid_name(n))
        .collect();
    let admins = debug::admins_with_accounts(&db, admin_names).await.expect("read streamers");
    let admin_names: Vec<&str> = admins.iter().map(|a| a.name.as_str()).collect();
    let ops_token = env::var("OPS_TOKEN").ok().map(|t| t.trim().to_owned()).filter(|t| !t.is_empty());
    let ops_token = match ops_token {
        Some(t) if t.len() < 16 => {
            log::warn!("OPS_TOKEN is shorter than 16 characters, ignoring it. openssl rand -hex 32 makes a good one");
            None
        }
        other => other,
    };
    match (&admin_names[..], &ops_token) {
        ([], None) => log::info!("no ADMIN_NAMES and no OPS_TOKEN: GET /api/errors is off"),
        _ => log::info!("GET /api/errors: admins {admin_names:?}{}", if ops_token.is_some() { ", and OPS_TOKEN" } else { "" }),
    }
    let env_name = env::var("ENV_NAME").ok().map(|e| e.trim().to_owned()).filter(|e| !e.is_empty()).unwrap_or_else(|| "unnamed".into());
    if env_name == "unnamed" {
        log::warn!("no ENV_NAME: this box reports as \"unnamed\" in /api/health and every stored error. set ENV_NAME in .env");
    }
    let build = env::var("BUILD").ok().filter(|b| !b.trim().is_empty()).unwrap_or_else(|| "dev".into());
    log::info!("env {env_name}, build {build}");
    let groups_per_owner = groups::groups_per_owner_from_env();
    log::info!("a login may own {groups_per_owner} group(s) (GROUPS_PER_OWNER)");
    for key in ["BOARD_ANON_KEY", "BOARD_POSTER_KEY"] {
        let ok = env::var(key).ok().is_some_and(|v| v.trim().len() >= 16);
        if !ok {
            log::error!("{key} is missing");
            std::process::exit(1);
        }
    }

    let s3 = s3::from_env().unwrap_or_else(|e| {
        log::error!("{e}");
        std::process::exit(1);
    });
    s3::ensure(&s3).await;

    let state = AppState {
        db,
        debug,
        redis,
        http,
        video_url,
        env_name,
        build,
        started: Instant::now(),
        admins,
        ops_token,
        s3,
        groups_per_owner,
        oauth: Arc::new(oauth::Config::from_env()),
        turnstile: Arc::new(turnstile::Config::from_env()),
        shield: Arc::new(shield::Config::from_env()),
        replica: replica::Replica::from_env(),
        trending: Arc::default(),
    };

    let addr = listen_on(port);
    let listener = tokio::net::TcpListener::bind(addr)
        .await
        .expect("bind");
    log::info!("api on {addr}");
    timings::serve();
    tokio::spawn(voice::sweep(state.clone()));
    tokio::spawn(shield_media::sweep(state.clone()));
    tokio::spawn(ip_bans::sweep(state.clone()));
    vpn::start(state.db.clone(), &redis_url);
    tokio::spawn(chat_media_sweep::sweep(state.clone()));
    tokio::spawn(trending::refresh_loop(state.clone()));
    unfurl::spawn_worker(state.clone(), redis_url.clone());
    axum::serve(listener, router(state))
        .with_graceful_shutdown(drain_on_signal())
        .await
        .expect("server");
}

#[cfg(test)]
pub(crate) async fn test_state(db: PgPool, shield: shield::Config) -> AppState {
    let url = env::var("REDIS_URL").unwrap_or_else(|_| "redis://127.0.0.1:6379/15".into());
    AppState {
        db,
        debug: None,
        redis: connect_redis(&url).await,
        http: reqwest::Client::new(),
        video_url: String::new(),
        env_name: "test".into(),
        build: "test".into(),
        started: Instant::now(),
        admins: Vec::new(),
        ops_token: None,
        s3: s3::from_env().expect("s3 config"),
        groups_per_owner: 5,
        oauth: Arc::new(oauth::Config::from_env()),
        turnstile: Arc::new(turnstile::Config::from_env()),
        shield: Arc::new(shield),
        replica: None,
        trending: Arc::default(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_status_is_one_clean_line_and_refused_past_the_cap() {
        assert_eq!(clean_bio("  playing\n\n  chess\t now ").unwrap(), "playing chess now");
        assert_eq!(clean_bio("a\u{0}b\u{7}c\u{202E}d").unwrap(), "abcd");
        assert_eq!(clean_bio("").unwrap(), "");
        assert_eq!(clean_bio(&"é".repeat(MAX_BIO_CHARS)).unwrap().chars().count(), MAX_BIO_CHARS);
        let long = clean_bio(&"x".repeat(MAX_BIO_CHARS + 1)).unwrap_err();
        assert_eq!((long.0, long.1.as_str()), (StatusCode::BAD_REQUEST, "status: 200 characters at most"));
        assert!(clean_bio(&format!("{}{}", "x ".repeat(100).replace(' ', "   "), "\u{200B}".repeat(50))).is_ok());
    }

    #[test]
    fn bind_is_an_address_or_every_address() {
        assert_eq!(listen_addr(None, 4000).to_string(), "0.0.0.0:4000");
        assert_eq!(listen_addr(Some(""), 4000).to_string(), "0.0.0.0:4000");
        assert_eq!(listen_addr(Some(" 127.0.0.5 "), 4100).to_string(), "127.0.0.5:4100");
        assert_eq!(listen_addr(Some("::1"), 4012).to_string(), "[::1]:4012");
        assert_eq!(listen_addr(Some("api"), 4000).to_string(), "0.0.0.0:4000");
    }

    #[test]
    fn names() {
        assert!(valid_name("a"));
        assert!(valid_name("billy_01-x"));
        assert!(valid_name(&"a".repeat(32)));
        assert!(!valid_name(""));
        assert!(!valid_name(&"a".repeat(33)));
        assert!(!valid_name("Billy"));
        assert!(!valid_name("bil ly"));
        assert!(!valid_name("bïlly"));
        assert!(!valid_name("a.b"));
        assert!(!valid_name("../x"));
    }
}
