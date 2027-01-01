mod about_blocks;
mod about_files;
mod admin_site;
mod about_md;
mod agent;
mod architecture;
mod arriving;
mod auth;
mod automod;
mod board_cards;
mod board_files;
mod boards;
mod cf_purge;
mod channel_count;
mod csp_report;
mod chat;
mod chat_access;
mod chat_audio;
mod chat_images;
mod chat_media_sweep;
mod chat_videos;
mod db_pool;
mod debug;
mod deploy_log;
mod dm_calls;
mod dms;
mod emotes;
mod encoding;
mod events;
mod fault_log;
mod finish;
mod fleet;
mod fleet_gate;
mod fleet_sign;
mod fleet_ui;
mod follows;
mod group_automod;
mod group_mod;
mod groups;
mod heap;
mod history;
mod late;
mod let_go;
mod live_follow;
mod live_train;
mod ip_bans;
mod machine;
mod machine_turn;
mod media;
mod mentions;
mod mod_pages;
mod my_threads;
mod net_hash;
mod newest;
mod news_pictures;
mod node_ctl;
mod schema;
mod moderate;
mod github_gate;
mod monitor;
mod monitor_backup;
mod monitor_built;
mod monitor_checks;
mod monitor_events;
mod monitor_follow_alerts;
mod monitor_gate;
mod monitor_git;
mod monitor_mod;
mod monitor_starts;
mod notify;
mod pages_scan;
mod save_turns;
mod send_once;
mod sensors;
mod set_aside;
mod site_search;
mod oembed;
mod og;
mod open_answers;
mod open_logins;
mod outside;
mod share;
mod shield;
mod shield_media;
mod shield_passkeys;
mod shield_link;
mod shield_groups;
mod shield_optin;
mod oauth;
mod page_account;
mod pictures;
mod pins;
mod post_links;
mod post_text;
mod presence;
mod press_once;
mod profile;
mod ratelimit;
mod reactions;
mod replica;
mod release;
mod rt;
mod runner_follow;
mod s3;
mod saved_lines;
mod script_run;
mod sending;
mod slot_ctl;
mod slots;
mod socket;
mod ssrf;
mod still;
mod stats_follow;
mod stats_sessions;
mod timings;
mod trending;
mod turnstile;
mod visit_mark;
mod unfurl;
mod unix_http;
mod video_convert;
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
use futures_util::future::BoxFuture;
use redis::aio::{ConnectionManager, ConnectionManagerConfig};
use serde::Deserialize;
use serde_json::{json, Value};
use sqlx::postgres::{PgConnectOptions, PgConnection, PgPool};
use sqlx::ConnectOptions;
use tokio::time::sleep;

#[derive(Clone)]
pub(crate) struct AppState {
    pub(crate) db: PgPool,
    health_db: PgPool,
    release: release::Latest,
    pub(crate) debug: Option<PgPool>,
    pub(crate) redis: timings::Redis,
    pub(crate) http: reqwest::Client,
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
    media_totals: Arc<boards::TotalsCache>,
    pub(crate) outside: Arc<outside::Checks>,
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
pub(crate) struct ApiError(StatusCode, String, Option<i64>, Option<&'static str>, Option<String>);

impl ApiError {
    pub(crate) fn new(status: StatusCode, message: impl Into<String>) -> Self {
        Self(status, message.into(), None, None, None)
    }
    pub(crate) fn retry_after(mut self, secs: i64) -> Self {
        self.2 = Some(secs.max(1));
        self
    }
    pub(crate) fn code(mut self, code: &'static str) -> Self {
        self.3 = Some(code);
        self
    }
    pub(crate) fn block(mut self, id: &str) -> Self {
        self.4 = Some(id.to_owned());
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
    pub(crate) fn kept_name() -> Self {
        Self::new(StatusCode::BAD_REQUEST, "that name is kept for anonymous posts")
    }
    pub(crate) fn no_such_user() -> Self {
        Self::new(StatusCode::NOT_FOUND, "no such user")
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        let mut res = match self.2 {
            Some(secs) => ratelimit::too_many(secs, &self.1),
            None => {
                let mut body = json!({ "error": self.1 });
                if let Some(code) = self.3 {
                    body["code"] = json!(code);
                }
                if let Some(block) = self.4 {
                    body["block"] = json!(block);
                }
                (self.0, Json(body)).into_response()
            }
        };
        res.extensions_mut().insert(timings::Note(self.1));
        res
    }
}

impl From<sqlx::Error> for ApiError {
    fn from(e: sqlx::Error) -> Self {
        if unstorable_value(&e) {
            log::info!("postgres refused a value: {e}");
            return Self::new(StatusCode::BAD_REQUEST, "database error");
        }
        if let Some(words) = refused_by(&e).and_then(gone) {
            log::info!("{words} anymore: {e}");
            return Self::new(StatusCode::NOT_FOUND, words);
        }
        log::error!("postgres: {e}");
        Self::new(StatusCode::INTERNAL_SERVER_ERROR, "database error")
    }
}

fn unstorable_value(err: &sqlx::Error) -> bool {
    err.as_database_error().and_then(|e| e.code()).is_some_and(|code| matches!(&*code, "22021" | "22008"))
}

pub(crate) fn refused_by(err: &sqlx::Error) -> Option<&str> {
    err.as_database_error().filter(|e| e.is_foreign_key_violation()).and_then(|e| e.constraint())
}

fn gone(foreign_key: &str) -> Option<&'static str> {
    match foreign_key {
        "bans_group_name_fkey"
        | "channels_server_fkey"
        | "group_automod_group_name_fkey"
        | "group_banned_words_group_name_fkey"
        | "group_emotes_group_name_fkey"
        | "group_invites_group_name_fkey"
        | "roles_group_name_fkey"
        | "shield_blobs_place_group_fkey"
        | "timeouts_group_name_fkey" => Some(rt::NO_SUCH_GROUP),
        "channel_mutes_server_channel_fkey" | "sealed_lines_server_channel_fkey" => Some(rt::NO_SUCH_CHANNEL),
        "dm_reactions_dm_id_fkey" | "sealed_line_reactions_line_id_fkey" => Some(chat::NO_SUCH_LINE),
        _ => None,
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

pub(crate) fn askable(name: &str) -> &str {
    if name.contains('\0') {
        ""
    } else {
        name
    }
}

const KEPT_NAMES: [&str; 2] = ["anon", "anonymous"];

pub(crate) fn new_name_ok(name: &str) -> Result<(), ApiError> {
    if !valid_name(name) {
        return Err(ApiError::bad_name());
    }
    if KEPT_NAMES.contains(&name) {
        return Err(ApiError::kept_name());
    }
    Ok(())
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

pub(crate) const OPTIONAL_PROBE: Duration = Duration::from_millis(1500);
pub(crate) const HEALTH_PART: Duration = Duration::from_millis(1000);
const RELEASE_PART: Duration = Duration::from_millis(500);

async fn ask_postgres<T>(db: PgPool, ask: for<'a> fn(&'a mut PgConnection) -> BoxFuture<'a, Result<T, sqlx::Error>>) -> Result<T, sqlx::Error> {
    let until = tokio::time::Instant::now() + db_pool::LONGEST_STATEMENT;
    let mut conn = tokio::time::timeout_at(until, db.acquire()).await.map_err(|_| sqlx::Error::PoolTimedOut)??;
    match tokio::time::timeout_at(until, ask(&mut conn)).await {
        Ok(read) => read,
        Err(_) => {
            drop(conn.detach());
            Err(sqlx::Error::PoolTimedOut)
        }
    }
}

async fn answers(db: PgPool) -> bool {
    ask_postgres(db, |conn| Box::pin(sqlx::query("SELECT 1").execute(conn))).await.is_ok()
}

async fn health(State(s): State<AppState>) -> Response {
    let (answers, deploy, redis, debug_db, errors_dropped, s3_ok, emotes, pages) = tokio::join!(
        async { tokio::spawn(answers(s.health_db.clone())).await.unwrap_or(false) },
        s.release.within(RELEASE_PART, ask_postgres(s.health_db.clone(), |conn| Box::pin(release::current(conn)))),
        async { redis::cmd("PING").query_async::<String>(&mut s.redis.clone()).await.is_ok() },
        async {
            match &s.debug {
                Some(db) => tokio::time::timeout(HEALTH_PART, sqlx::query("SELECT 1").execute(db)).await.is_ok_and(|r| r.is_ok()),
                None => false,
            }
        },
        async { tokio::time::timeout(HEALTH_PART, debug::dropped(&s)).await.unwrap_or(0) },
        s3::ready(&s.s3),
        async { tokio::time::timeout(HEALTH_PART, emotes::total(&s.db)).await.ok().flatten() },
        release::pages_published(),
    );
    let postgres = answers && db_pool::moves(&s.db, Instant::now());
    let deploy = deploy.filter(|_| answers);
    let draining = socket::draining();
    let ok = postgres && redis && !draining;
    let mut body = json!({
        "ok": ok,
        "env": s.env_name,
        "version": deploy.as_ref().map(|d| d.0.as_str()),
        "deployed_at": deploy.as_ref().map(|d| d.1),
        "build": s.build,
        "build_version": Some(release::image_version()).filter(|v| !v.is_empty()),
        "pages_version": Some(release::pages_version(&release::pages_dir())).filter(|v| !v.is_empty()),
        "up_secs": s.started.elapsed().as_secs(),
        "postgres": postgres,
        "redis": redis,
        "debug_db": debug_db,
        "s3": s3_ok,
        "s3_bucket": s.s3.bucket,
        "s3_endpoint": s.s3.endpoint,
        "errors_dropped": errors_dropped,
        "emotes": emotes,
        "pages": pages,
        "outside_checks": s.outside.told(),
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

async fn put_user(
    State(s): State<AppState>,
    Name(name): Name,
    me: Me,
    body: Result<Json<BioBody>, JsonRejection>,
) -> ApiResult {
    let me = auth::may_act_as(&name, &me)?;
    let Json(body) = body?;
    let bio = clean_bio(&body.bio)?;
    let (bio, rev): (String, i64) = sqlx::query_as("UPDATE users SET bio = $2, profile_rev = profile_rev + 1, updated_at = now() WHERE id = $1 RETURNING bio, profile_rev")
    .bind(me.id)
    .bind(&bio)
    .fetch_one(&s.db)
    .await?;
    Ok(Json(json!({ "name": name, "bio": bio, "rev": rev })))
}

type UserReads = (profile::Profile, follows::Stats, Option<groups::Badge>);

async fn user_reads(db: &PgPool, name: &str, viewer: Option<uuid::Uuid>) -> Result<Option<UserReads>, ApiError> {
    let Some(p) = profile::load_profile(db, name).await? else {
        return Ok(None);
    };
    let follows = follows::stats(db, name, viewer).await?;
    let badge = groups::badge_of(db, name).await?;
    Ok(Some((p, follows, badge)))
}

async fn get_user(State(s): State<AppState>, Name(name): Name, me: Me, headers: axum::http::HeaderMap) -> ApiResult {
    let viewer = me.0.as_ref().map(|a| a.id);
    let found = match replica::reads(&s, &headers).await {
        Some(r) => match user_reads(&r.pool, &name, viewer).await {
            Ok(v) => v,
            Err(_) => {
                replica::failed(&r);
                user_reads(&s.db, &name, viewer).await?
            }
        },
        None => user_reads(&s.db, &name, viewer).await?,
    };
    let Some((p, follows, badge)) = found else {
        return Err(ApiError::no_such_user());
    };
    let presence = presence::presence(&s, &name).await?;
    Ok(Json(json!({
        "name": p.name, "bio": p.bio, "avatar": p.avatar, "verified": p.verified, "oauth_verified": p.oauth_verified, "presence": presence,
        "socials": p.socials, "rev": p.rev,
        "followers": follows.followers, "following": follows.following, "follows_you": follows.follows_you,
        "joined_at": p.joined, "badge": badge, "has_page": p.has_page,
    })))
}

fn router(state: AppState) -> Router {
    let routes = routes(state.clone());
    Router::new()
        .fallback_service(routes)
        .layer(axum::middleware::from_fn_with_state(state, groups::alias_paths))
        .layer(axum::middleware::from_fn(finish::writes))
        .layer(axum::middleware::from_fn(open_answers::count))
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
        .merge(about_files::routes())
        .merge(about_blocks::routes())
        .merge(trending::routes())
        .merge(groups::routes())
        .merge(group_mod::routes())
        .merge(group_automod::routes())
        .merge(pins::routes())
        .merge(follows::routes())
        .merge(site_search::routes())
        .merge(my_threads::routes())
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
        .route("/api/users/{name}", get(get_user).layer(axum::middleware::from_fn(crate::media::anon_public)).put(put_user))
        .route_layer(axum::middleware::from_fn_with_state(state.clone(), press_once::check))
        .route_layer(axum::middleware::from_fn_with_state(state.clone(), page_account::check))
        .route_layer(axum::middleware::from_fn_with_state(state.clone(), ratelimit::api))
        .route_layer(axum::middleware::from_fn_with_state(state.clone(), replica::remember_writes))
        .fallback(|| async { ApiError::new(StatusCode::NOT_FOUND, "no such route") })
        .layer(axum::middleware::map_response(media::no_store_by_default))
        .layer(axum::middleware::map_response(machine::served_by))
        .layer(axum::middleware::from_fn(timings::http))
        .with_state(state)
}

fn shared_connections(role: Option<&str>) -> u32 {
    match role {
        Some("chat") => 5,
        Some("slot") => 4,
        Some("events") => 2,
        _ => 8,
    }
}

async fn connect_postgres(url: &str, limited: bool) -> PgPool {
    let options = db_pool::watched()
        .max_connections(shared_connections(env::args().nth(1).as_deref()))
        .acquire_timeout(Duration::from_secs(5));
    let connect: PgConnectOptions = url.parse().expect("bad DATABASE_URL");
    let connect = if limited { db_pool::with_limit(connect) } else { connect };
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
    let (status, mut body) = socket::readiness(redis_ok, socket::draining(), &build_name());
    if !release::image_version().is_empty() {
        body["build_version"] = json!(release::image_version());
    }
    (status, Json(body)).into_response()
}

fn main() {
    heap::return_big_buffers();
    tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()
        .expect("Failed building the Runtime")
        .block_on(run_role())
}

async fn run_role() {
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

    if env::args().nth(1).as_deref() == Some("runner-follow") {
        runner_follow::helper().await.expect("runner-follow");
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
    let port = env::var("PORT")
        .ok()
        .and_then(|p| p.parse::<u16>().ok())
        .unwrap_or(4000);

    let one_command = matches!(env::args().nth(1).as_deref(), Some("migrate-additive" | "passwd" | "release"));
    let db = connect_postgres(&database_url, !one_command).await;

    if env::args().nth(1).as_deref() == Some("migrate-additive") {
        match schema::ensure_additive(&db).await {
            Ok(applied) if applied.is_empty() => log::info!("live has every migration this build knows"),
            Ok(applied) => log::info!("applied {} to live", applied.join(", ")),
            Err(e) => {
                log::error!("{e}");
                std::process::exit(3);
            }
        }
        return;
    }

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
    if let Some(name) = slot.as_deref() {
        if let Err(e) = slots::prepare_slot(name, &env::var("SLOT_REDIS_PREFIX").unwrap_or_default(), &env::var("SLOT_MIGRATE").unwrap_or_default(), &database_url) {
            log::error!("slot: {e}");
            std::process::exit(1);
        }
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
        if let Err(e) = auth::passwd(&db, &redis_url, &name).await {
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
    let admins = debug::admins_with_accounts(&db, admin_names).await.expect("read users");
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
    s3::start(&s3, &db).await;

    let state = AppState {
        health_db: db_pool::apart(&db),
        release: release::Latest::default(),
        db,
        debug,
        redis,
        http,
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
        media_totals: Arc::default(),
        outside: Arc::default(),
    };

    let addr = listen_on(port);
    let listener = tokio::net::TcpListener::bind(addr)
        .await
        .expect("bind");
    log::info!("api on {addr}");
    timings::serve();
    tokio::task::spawn_blocking(chat_videos::clear_left);
    tokio::spawn(voice::sweep(state.clone()));
    tokio::spawn(voice::hear_drops(state.clone(), redis_url.clone()));
    tokio::spawn(shield_media::sweep(state.clone()));
    tokio::spawn(ip_bans::sweep(state.clone()));
    tokio::spawn(boards::sweep_asks(state.clone()));
    vpn::start(state.db.clone(), &redis_url);
    tokio::spawn(chat_media_sweep::sweep(state.clone()));
    tokio::spawn(trending::refresh_loop(state.clone()));
    if outside::asks_itself(env::args().nth(1).as_deref(), release::image_version()) {
        let own = state.clone();
        tokio::spawn(async move { outside::ask_ourselves(&own.outside, moderate::own_ask, || turnstile::own_ask(&own.http, &own.turnstile)).await });
    }
    let links = state.clone();
    tokio::spawn(async move {
        s3::wait(&links.s3, Duration::from_secs(30)).await;
        unfurl::spawn_worker(links, redis_url);
    });
    axum::serve(still::Moving::new(listener, open_answers::MOST), router(state).into_make_service_with_connect_info::<open_answers::OnLine>())
        .with_graceful_shutdown(drain_on_signal())
        .await
        .expect("server");
    finish::all(finish::FINISH_LIMIT).await;
}

#[cfg(test)]
pub(crate) async fn test_state(db: PgPool, shield: shield::Config) -> AppState {
    let url = env::var("REDIS_URL").unwrap_or_else(|_| "redis://127.0.0.1:6379/15".into());
    AppState {
        health_db: db_pool::apart(&db),
        release: release::Latest::default(),
        db,
        debug: None,
        redis: connect_redis(&url).await,
        http: reqwest::Client::new(),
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
        media_totals: Arc::default(),
        outside: Arc::default(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_new_name_cannot_be_anon_or_anonymous() {
        for kept in ["anon", "anonymous"] {
            let err = new_name_ok(kept).expect_err(kept);
            assert_eq!(err.0, StatusCode::BAD_REQUEST, "{kept}");
            assert_eq!(err.1, "that name is kept for anonymous posts", "{kept}");
            assert!(valid_name(kept), "{kept} still names an existing account");
        }
        for fine in ["anon_", "an0n", "anonymous1", "beta-user"] {
            assert!(new_name_ok(fine).is_ok(), "{fine}");
        }
        let bad = new_name_ok("Bad Name").expect_err("not a name");
        assert_eq!(bad.1, ApiError::bad_name().1);
    }

    #[tokio::test]
    async fn every_pool_full_still_leaves_postgres_room() {
        let read = |path: &str| std::fs::read_to_string(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("..").join(path)).unwrap();
        let written = |path: &str, before: &str| -> u32 {
            let text = read(path);
            let (_, after) = text.split_once(before).unwrap_or_else(|| panic!("{path} has no {before}"));
            after.chars().take_while(char::is_ascii_digit).collect::<String>().parse().unwrap()
        };
        let (each_live, previews) = (3, slots::PREVIEW.len() as u32);
        let (promote, backup, spare) = (2, 1, 5);
        let shared = PgPool::connect_lazy("postgres://nobody@127.0.0.1:1/none").unwrap();
        let health = db_pool::apart(&shared).options().get_max_connections();
        let reports = written("api/src/debug.rs", ".max_connections(");
        let one_api = shared_connections(None) + health + reports;
        let one_preview = shared_connections(Some("slot")) + health;
        let fleet = written("api/src/fleet.rs", "db_pool::options().max_connections(");
        let admin = written("admin/api/src/main.rs", "serving_pool(url, ") + written("admin/api/src/main.rs", "serving_pool(&rw_url, ");
        let blog = written("blog/api/src/main.rs", "fn serving_pool(url: &str) -> sqlx::PgPool {\n    db_pool::options().max_connections(");
        let (one_chat, one_events) = (shared_connections(Some("chat")), shared_connections(Some("events")));
        let all = each_live * (one_api + one_chat + one_events) + previews * one_preview + fleet + admin + blog;
        let most = 97 - promote - backup - spare;
        assert!(all <= most, "{all} connections, {most} at most: {each_live} each of api {one_api}, chat {one_chat}, events {one_events}, {previews} previews of {one_preview}, fleet {fleet}, admin {admin}, blog {blog}");
        assert!(read("scripts/slot-up.sh").contains("|DEBUG_DATABASE_URL|"), "a preview has no error reports pool");
    }

    #[test]
    fn an_api_keeps_the_big_pool() {
        for live in [None, Some("migrate-additive"), Some("release"), Some("passwd"), Some("slots-runner")] {
            assert_eq!(shared_connections(live), 8, "{live:?}");
        }
        let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("..");
        let starts_a_preview = |path: &str| std::fs::read_to_string(root.join(path)).unwrap().contains(r#"command: ["slot"]"#);
        assert!(starts_a_preview("fleet/slots.yml"));
        for live in ["docker-compose.yml", "fleet/node.yml", "fleet/node-core.yml", "fleet/hub.yml", "fleet/edge.yml"] {
            assert!(!starts_a_preview(live), "{live}");
        }
    }

    #[tokio::test]
    #[ignore]
    async fn every_statement_ends_within_its_limit() {
        let url = env::var("TEST_DATABASE_URL").unwrap();
        let pool = connect_postgres(&url, true).await;
        let held = connect_postgres(&url, false).await;
        let table = format!("limit_{}", std::process::id());
        sqlx::query(&format!("CREATE TABLE {table} (n int)")).execute(&held).await.unwrap();
        let mut holder = held.begin().await.unwrap();
        sqlx::query(&format!("LOCK TABLE {table} IN ACCESS EXCLUSIVE MODE")).execute(&mut *holder).await.unwrap();
        let reads: Vec<_> = (1..pool.options().get_max_connections())
            .map(|_| {
                let (pool, sql) = (pool.clone(), format!("SELECT count(*) FROM {table}"));
                tokio::spawn(async move { sqlx::query_scalar::<_, i64>(&sql).fetch_one(&pool).await })
            })
            .collect();
        let (after_save, sql) = (pool.clone(), format!("SELECT count(*) FROM {table}"));
        let follow_up = tokio::spawn(async move { db_pool::follow_up(|| sqlx::query_scalar::<_, i64>(&sql).fetch_one(&after_save)).await });
        let waiting = "SELECT count(*) FROM pg_locks WHERE relation = $1::regclass AND NOT granted";
        let soon = Instant::now() + Duration::from_secs(2);
        while sqlx::query_scalar::<_, i64>(waiting).bind(&table).fetch_one(&held).await.unwrap() <= reads.len() as i64 && Instant::now() < soon {
            sleep(Duration::from_millis(10)).await;
        }
        let asked = Instant::now();
        let other: Result<i32, sqlx::Error> = sqlx::query_scalar("SELECT 1").fetch_one(&pool).await;
        let took = asked.elapsed();
        assert!(other.is_ok() && took < db_pool::LONGEST_STATEMENT + Duration::from_secs(1), "{other:?} after {took:?}");
        for read in reads {
            let ended = read.await.unwrap().unwrap_err();
            assert_eq!(ended.as_database_error().and_then(|e| e.code()).as_deref(), Some("57014"), "{ended}");
            let told = ApiError::from(ended);
            assert_eq!((told.status(), told.message()), (StatusCode::INTERNAL_SERVER_ERROR, "database error"));
        }
        assert!(!follow_up.is_finished());
        holder.rollback().await.unwrap();
        assert_eq!(follow_up.await.unwrap().unwrap(), 0, "what follows a save waits its turn");

        let mut half = pool.begin().await.unwrap();
        sqlx::query(&format!("INSERT INTO {table} VALUES (1)")).execute(&mut *half).await.unwrap();
        sqlx::query("SELECT pg_sleep($1)").bind(db_pool::LONGEST_STATEMENT.as_secs_f64() + 5.0).execute(&mut *half).await.unwrap_err();
        drop(half);
        let kept: i64 = sqlx::query_scalar(&format!("SELECT count(*) FROM {table}")).fetch_one(&pool).await.unwrap();
        sqlx::query(&format!("DROP TABLE {table}")).execute(&held).await.unwrap();
        assert_eq!(kept, 0);
    }

    #[tokio::test]
    #[ignore]
    async fn health_has_a_connection_of_its_own() {
        let pool = connect_postgres(&env::var("TEST_DATABASE_URL").unwrap(), true).await;
        let s = crate::test_state(pool.clone(), crate::shield::Config::from_vars(|_| None)).await;
        let mut busy = Vec::new();
        for _ in 0..pool.options().get_max_connections() {
            busy.push(pool.acquire().await.unwrap());
        }
        let answer = tokio::time::timeout(Duration::from_secs(3), health(State(s.clone()))).await.expect("health answers");
        let body: Value = serde_json::from_slice(&axum::body::to_bytes(answer.into_body(), usize::MAX).await.unwrap()).unwrap();
        assert_eq!(body["postgres"], json!(true));
        let later = Instant::now() + Duration::from_secs(60);
        assert!(!db_pool::moves(&pool, later), "none was taken for a minute");
        busy.pop();
        sleep(Duration::from_millis(500)).await;
        assert!(db_pool::moves(&pool, later), "one is free");
    }

    #[tokio::test]
    #[ignore]
    async fn the_emote_count_in_health_ends_within_its_own_limit() {
        let shared = crate::auth::tests::test_db().await;
        let own = format!("health_{}", &crate::github_gate::random_hex()[..16]);
        sqlx::query(&format!("CREATE DATABASE {own}")).execute(&shared).await.unwrap();
        let at = env::var("TEST_DATABASE_URL").unwrap().parse::<PgConnectOptions>().unwrap().database(&own);
        let pool = db_pool::options().max_connections(2).connect_with(at.clone()).await.unwrap();
        schema::ensure(&pool).await.unwrap();
        let s = crate::test_state(pool.clone(), crate::shield::Config::from_vars(|_| None)).await;
        let other = db_pool::options().max_connections(1).connect_with(at).await.unwrap();
        let mut held = other.begin().await.unwrap();
        sqlx::query("LOCK TABLE group_emotes").execute(&mut *held).await.unwrap();
        let mut seen = Vec::new();
        for _ in 0..4 {
            let asked = Instant::now();
            let answer = health(State(s.clone())).await;
            let took = asked.elapsed();
            let body: Value = serde_json::from_slice(&axum::body::to_bytes(answer.into_body(), usize::MAX).await.unwrap()).unwrap();
            seen.push((body["postgres"].clone(), body["emotes"].clone(), took < Duration::from_millis(1300), took));
        }
        let running: i64 = sqlx::query_scalar("SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() AND state = 'active' AND query LIKE '%FROM group_emotes'").fetch_one(&mut *held).await.unwrap();
        held.rollback().await.unwrap();
        let after = emotes::total(&pool).await;
        pool.close().await;
        other.close().await;
        sqlx::query(&format!("DROP DATABASE {own} WITH (FORCE)")).execute(&shared).await.unwrap();
        assert!(seen.iter().all(|(postgres, emotes, soon, _)| *postgres == json!(true) && emotes.is_null() && *soon), "{seen:?}");
        assert_eq!((running, after), (0, Some(0)));
    }

    async fn asked_health(s: &AppState) -> (StatusCode, Value, Duration) {
        let asked = Instant::now();
        let answer = health(State(s.clone())).await;
        let (status, took) = (answer.status(), asked.elapsed());
        (status, serde_json::from_slice(&axum::body::to_bytes(answer.into_body(), usize::MAX).await.unwrap()).unwrap(), took)
    }

    #[tokio::test]
    #[ignore]
    async fn health_reads_the_version_apart_from_the_database_check() {
        let shared = crate::auth::tests::test_db().await;
        let own = format!("health_{}", &crate::github_gate::random_hex()[..16]);
        sqlx::query(&format!("CREATE DATABASE {own}")).execute(&shared).await.unwrap();
        let at = env::var("TEST_DATABASE_URL").unwrap().parse::<PgConnectOptions>().unwrap().database(&own);
        let other = db_pool::options().max_connections(2).connect_with(at.clone()).await.unwrap();
        schema::ensure(&other).await.unwrap();
        let pool = db_pool::options().max_connections(2).connect_with(db_pool::with_limit(at)).await.unwrap();
        let no_shield = || crate::shield::Config::from_vars(|_| None);
        let (s, fresh) = (crate::test_state(pool.clone(), no_shield()).await, crate::test_state(pool.clone(), no_shield()).await);
        assert_eq!(asked_health(&s).await.1["version"], Value::Null);
        release::insert(&other, "v901", "abc1234", "s", "b", "x").await.unwrap();
        assert_eq!(asked_health(&s).await.1["version"], json!("v901"));
        let mut held = other.begin().await.unwrap();
        sqlx::query("LOCK TABLE deploys IN ACCESS EXCLUSIVE MODE").execute(&mut *held).await.unwrap();
        let mut seen = Vec::new();
        for s in [&s, &s, &s, &s, &s, &fresh] {
            let (status, body, took) = asked_health(s).await;
            seen.push((status.as_u16(), body["postgres"].clone(), body["version"].clone(), took < Duration::from_millis(1300), took));
        }
        futures_util::future::join_all((0..20).map(|_| asked_health(&s))).await;
        let waiting: i64 = sqlx::query_scalar("SELECT count(*) FROM pg_locks WHERE relation = 'deploys'::regclass AND NOT granted").fetch_one(&other).await.unwrap();
        held.rollback().await.unwrap();
        release::insert(&other, "v902", "abc1235", "s", "b", "x").await.unwrap();
        sleep(Duration::from_millis(300)).await;
        let after = asked_health(&s).await.1["version"].clone();
        pool.close().await;
        other.close().await;
        sqlx::query(&format!("DROP DATABASE {own} WITH (FORCE)")).execute(&shared).await.unwrap();
        let (gone, body, took) = asked_health(&s).await;
        let fine = |version: Value| move |(status, postgres, said, soon, _): &(u16, Value, Value, bool, Duration)| *status == 200 && *postgres == json!(true) && *said == version && *soon;
        assert!(seen[..5].iter().all(fine(json!("v901"))) && seen[5..].iter().all(fine(Value::Null)), "{seen:?}");
        assert!(waiting <= 2, "{waiting} reads wait, one for each api at most");
        assert_eq!(after, json!("v902"));
        assert_eq!((gone, &body["postgres"], &body["version"]), (StatusCode::SERVICE_UNAVAILABLE, &json!(false), &Value::Null));
        assert!(took < db_pool::LONGEST_STATEMENT + Duration::from_millis(500), "{took:?}");
    }

    async fn broken<T: serde::de::DeserializeOwned>() -> JsonRejection {
        use axum::extract::FromRequest;
        let req = axum::http::Request::builder().header("content-type", "application/json").body(axum::body::Body::from("{")).unwrap();
        Json::<T>::from_request(req, &()).await.err().expect("a broken body is refused")
    }

    #[tokio::test]
    #[ignore]
    async fn a_bio_edit_asks_who_you_are_before_reading_the_body() {
        let s = crate::test_state(crate::auth::tests::test_db().await, crate::shield::Config::from_vars(|_| None)).await;
        let someone = crate::auth::Account { id: uuid::Uuid::nil(), name: "someone".into() };
        let out = put_user(State(s.clone()), Name("billy".into()), Me(None), Err(broken::<BioBody>().await)).await.err().expect("refused");
        assert_eq!(out.status(), StatusCode::UNAUTHORIZED);
        let wrong = put_user(State(s.clone()), Name("billy".into()), Me(Some(someone)), Err(broken::<BioBody>().await)).await.err().expect("refused");
        assert_eq!(wrong.status(), StatusCode::FORBIDDEN);
        let long = put_user(State(s), Name("billy".into()), Me(None), Ok(Json(BioBody { bio: "x".repeat(MAX_BIO_CHARS + 1) }))).await.err().expect("refused");
        assert_eq!(long.status(), StatusCode::UNAUTHORIZED);
    }

    #[tokio::test]
    #[ignore]
    async fn text_or_a_time_postgres_cannot_hold_is_a_bad_request() {
        use base64::Engine;
        for key in ["BOARD_ANON_KEY", "BOARD_POSTER_KEY"] {
            if env::var(key).is_err() {
                env::set_var(key, "board-test-key-0123456789");
            }
        }
        let mut s = crate::test_state(crate::auth::tests::test_db().await, crate::shield::Config::from_vars(|_| None)).await;
        s.ops_token = Some("admin-test-token".into());
        let db = s.db.clone();
        let run = std::process::id();
        let (name, other) = (format!("nul-me-{run}"), format!("nul-other-{run}"));
        let me = crate::auth::tests::row(&db, &name, Some("h")).await;
        let peer = crate::auth::tests::row(&db, &other, Some("h")).await;
        let token = format!("{:064x}", rand::random::<u128>());
        sqlx::query("INSERT INTO logins (token_hash, user_id, name, expires_at) VALUES (sha256(convert_to($1, 'UTF8')), $2, $3, now() + interval '1 day')").bind(&token).bind(me).bind(&name).execute(&db).await.unwrap();

        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let server = tokio::spawn(async move { axum::serve(listener, router(s)).await.unwrap() });

        let far = -1_000_000_000_000_000_000_i64;
        let id = uuid::Uuid::nil();
        let b64 = |text: String| base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(text);
        let (pair, card) = (b64(format!("{far}:{id}")), b64(format!("0:0:{far}:{id}")));
        let nul = "a\0b";
        let asks = [
            ("GET", format!("/api/boards/random/threads?cursor={card}"), Value::Null),
            ("GET", format!("/api/boards/random/archive?cursor={pair}"), Value::Null),
            ("PUT", "/api/me/board-filters".to_owned(), json!({ "hiddenBoards": [nul], "words": [], "hiddenThreads": [] })),
            ("GET", format!("/api/profile/{name}/diary?cursor={pair}"), Value::Null),
            ("GET", format!("/api/dm/{other}/search?q=a%00b"), Value::Null),
            ("POST", "/api/admin/boards".to_owned(), json!({ "slug": format!("nul{run}"), "title": nul })),
            ("PATCH", "/api/admin/boards/random".to_owned(), json!({ "note": nul })),
            ("POST", "/api/admin/news".to_owned(), json!({ "title": nul })),
            ("POST", "/api/admin/board-bans".to_owned(), json!({ "user": other, "reason": nul })),
        ];
        let http = reqwest::Client::new();
        let mut wrong = Vec::new();
        for (method, path, body) in asks {
            let mut ask = http.request(method.parse().unwrap(), format!("{base}{path}")).header("cookie", format!("login={token}")).bearer_auth("admin-test-token");
            if !body.is_null() {
                ask = ask.json(&body);
            }
            let res = ask.send().await.unwrap();
            if res.status() != StatusCode::BAD_REQUEST {
                wrong.push(format!("{method} {path}: {} {}", res.status(), res.text().await.unwrap()));
            }
        }
        server.abort();
        let broke = ApiError::from(sqlx::query("SELECT 1 / 0").execute(&db).await.unwrap_err());
        sqlx::query("DELETE FROM users WHERE id = ANY($1)").bind(vec![me, peer]).execute(&db).await.unwrap();
        assert_eq!(broke.status(), StatusCode::INTERNAL_SERVER_ERROR);
        assert!(wrong.is_empty(), "not a 400:\n{}", wrong.join("\n"));
    }

    #[tokio::test]
    #[ignore]
    async fn a_name_with_a_zero_byte_answers_like_a_name_nobody_has() {
        for key in ["BOARD_ANON_KEY", "BOARD_POSTER_KEY"] {
            if env::var(key).is_err() {
                env::set_var(key, "board-test-key-0123456789");
            }
        }
        let shield = crate::shield::Config::from_vars(|key| (key == "SHIELD_GROUPS").then(|| "on".to_owned()));
        let mut s = crate::test_state(crate::auth::tests::test_db().await, shield).await;
        s.ops_token = Some("admin-test-token".into());
        let db = s.db.clone();
        let run = std::process::id();
        let name = format!("zero-me-{run}");
        let me = crate::auth::tests::row(&db, &name, Some("h")).await;
        let token = format!("{:064x}", rand::random::<u128>());
        sqlx::query("INSERT INTO logins (token_hash, user_id, name, expires_at) VALUES (sha256(convert_to($1, 'UTF8')), $2, $3, now() + interval '1 day')").bind(&token).bind(me).bind(&name).execute(&db).await.unwrap();
        let (open, sealed) = (format!("zero-open-{run}"), format!("zero-sealed-{run}"));
        for (group, shield_id) in [(&open, None), (&sealed, Some(uuid::Uuid::from_u128(rand::random())))] {
            sqlx::query("INSERT INTO groups (name, badge, color, created_by_id, public, shield_id, shield_epoch) VALUES ($1, 'ZER', '#5865f2', $2, $3::uuid IS NULL, $3, CASE WHEN $3::uuid IS NULL THEN NULL ELSE 1 END)").bind(group).bind(me).bind(shield_id).execute(&db).await.unwrap();
            sqlx::query("INSERT INTO memberships (name, group_name, user_id, owner) VALUES ($1, $2, $3, true)").bind(&name).bind(group).bind(me).execute(&db).await.unwrap();
        }
        let role: uuid::Uuid = sqlx::query_scalar("INSERT INTO roles (group_name, name, color) VALUES ($1, 'crew', '#5865f2') RETURNING id").bind(&open).fetch_one(&db).await.unwrap();

        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let server = tokio::spawn(async move { axum::serve(listener, router(s)).await.unwrap() });

        let none = uuid::Uuid::nil();
        let (words, on) = (json!({ "text": "hi" }), json!({ "on": true }));
        let mut asks: Vec<(&str, String, Value, u16)> = Vec::new();
        for place in ["@/threads/x", "random/threads/@"] {
            asks.extend([
                ("GET", format!("/api/boards/{place}"), Value::Null, 404),
                ("GET", format!("/api/boards/{place}/mine"), Value::Null, 404),
                ("POST", format!("/api/boards/{place}/views"), Value::Null, 404),
                ("POST", format!("/api/boards/{place}/posts"), words.clone(), 404),
                ("POST", format!("/api/boards/{place}/posts/1/ask"), Value::Null, 404),
                ("GET", format!("/api/boards/{place}/posts/1"), Value::Null, 404),
                ("DELETE", format!("/api/boards/{place}/posts/1"), Value::Null, 404),
                ("DELETE", format!("/api/boards/{place}/continuations/{none}"), Value::Null, 404),
                ("DELETE", format!("/api/admin/boards/{place}"), Value::Null, 404),
                ("GET", format!("/api/admin/boards/{place}/posts"), Value::Null, 404),
                ("POST", format!("/api/admin/boards/{place}/restore"), Value::Null, 404),
                ("POST", format!("/api/admin/boards/{place}/sticky"), on.clone(), 404),
                ("POST", format!("/api/admin/boards/{place}/lock"), on.clone(), 404),
                ("POST", format!("/api/admin/boards/{place}/sink"), on.clone(), 404),
            ]);
        }
        for place in ["@/x", "random/@"] {
            asks.extend([
                ("PUT", format!("/api/me/watches/{place}"), json!({}), 404),
                ("DELETE", format!("/api/me/watches/{place}"), Value::Null, 404),
                ("POST", format!("/api/me/watches/{place}/seen"), json!({}), 404),
                ("PUT", format!("/api/me/board-filters/threads/{place}"), Value::Null, 404),
                ("DELETE", format!("/api/me/board-filters/threads/{place}"), Value::Null, 404),
            ]);
        }
        asks.extend([
            ("GET", "/api/boards/@/threads".to_owned(), Value::Null, 404),
            ("POST", "/api/boards/@/threads".to_owned(), json!({ "subject": "hi", "text": "hi", "imageIds": [none] }), 404),
            ("GET", "/api/boards/@/archive".to_owned(), Value::Null, 404),
            ("GET", "/api/feed?board=@".to_owned(), Value::Null, 200),
            ("PUT", "/api/me/board-filters/boards/@".to_owned(), Value::Null, 404),
            ("DELETE", "/api/me/board-filters/boards/@".to_owned(), Value::Null, 204),
            ("DELETE", "/api/me/board-filters/words/@".to_owned(), Value::Null, 204),
            ("PATCH", "/api/admin/boards/@".to_owned(), json!({}), 404),
            ("GET", "/api/admin/boards/@/threads".to_owned(), Value::Null, 404),
            ("POST", "/api/admin/boards/@/archive".to_owned(), Value::Null, 404),
            ("POST", "/api/admin/boards/@/restore".to_owned(), Value::Null, 404),
            ("GET", "/api/profile/@".to_owned(), Value::Null, 404),
            ("GET", "/api/profile/@/diary".to_owned(), Value::Null, 404),
            ("DELETE", format!("/api/groups/{open}/automod/words/@"), Value::Null, 204),
            ("DELETE", format!("/api/groups/{open}/roles/{role}/members/@"), Value::Null, 404),
            ("DELETE", format!("/api/groups/{open}/owners/@"), Value::Null, 404),
            ("DELETE", format!("/api/groups/{open}/timeout/@"), Value::Null, 404),
            ("DELETE", format!("/api/groups/{open}/bans/@"), Value::Null, 404),
            ("DELETE", format!("/api/groups/{sealed}/invites/@"), Value::Null, 404),
        ]);
        for group in [&open, &sealed] {
            asks.push(("POST", format!("/api/groups/{group}/join-requests/@/approve"), json!({ "wraps": [] }), 404));
            asks.push(("POST", format!("/api/groups/{group}/join-requests/@/deny"), Value::Null, 404));
        }
        let http = reqwest::Client::new();
        let ask = async |method: &str, path: String, body: &Value| {
            let mut ask = http.request(method.parse().unwrap(), format!("{base}{path}")).header("cookie", format!("login={token}")).bearer_auth("admin-test-token");
            if !body.is_null() {
                ask = ask.json(body);
            }
            let res = ask.send().await.unwrap();
            (res.status().as_u16(), res.text().await.unwrap())
        };
        let connections = async || {
            let (mut a, mut b) = tokio::try_join!(db.acquire(), db.acquire()).unwrap();
            let mut pids: Vec<i32> = Vec::new();
            for conn in [&mut a, &mut b] {
                pids.push(sqlx::query_scalar("SELECT pg_backend_pid()").fetch_one(&mut **conn).await.unwrap());
            }
            pids.sort_unstable();
            pids
        };
        let mut wrong = Vec::new();
        let mut nobody = Vec::new();
        for (method, path, body, want) in &asks {
            let said = ask(method, path.replace('@', "nobodyhasthis"), body).await;
            if said.0 != *want {
                wrong.push(format!("{method} {path} with a name nobody has: {said:?}, not {want}"));
            }
            nobody.push(said);
        }
        let before = connections().await;
        for ((method, path, body, _), nobody) in asks.iter().zip(&nobody) {
            for zero in ["%00", "a%00b", "random%00"] {
                let got = ask(method, path.replace('@', zero), body).await;
                if got != *nobody {
                    wrong.push(format!("{method} {}: {got:?}, not {nobody:?}", path.replace('@', zero)));
                }
            }
        }
        let after = connections().await;
        server.abort();
        sqlx::query("DELETE FROM groups WHERE name = ANY($1)").bind(vec![open, sealed]).execute(&db).await.unwrap();
        sqlx::query("DELETE FROM users WHERE id = $1").bind(me).execute(&db).await.unwrap();
        assert!(wrong.is_empty(), "{} wrong answers:\n{}", wrong.len(), wrong.join("\n"));
        assert_eq!(before, after, "a database connection was lost");
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore]
    async fn a_write_to_something_deleted_in_the_same_moment_says_it_is_gone() {
        crate::auth::tests::test_db().await;
        let wide = sqlx::postgres::PgPoolOptions::new().max_connections(8).connect(&env::var("TEST_DATABASE_URL").unwrap()).await.unwrap();
        let s = crate::test_state(wide, crate::shield::Config::from_vars(|_| None)).await;
        let db = s.db.clone();
        let run = std::process::id();
        let (name, other) = (format!("gone-me-{run}"), format!("gone-other-{run}"));
        let me = crate::auth::tests::row(&db, &name, Some("h")).await;
        let peer = crate::auth::tests::row(&db, &other, Some("h")).await;
        let token = format!("a{run:063x}");
        sqlx::query("INSERT INTO logins (token_hash, user_id, name, expires_at) VALUES (sha256(convert_to($1, 'UTF8')), $2, $3, now() + interval '1 day')").bind(&token).bind(me).bind(&name).execute(&db).await.unwrap();
        sqlx::query("INSERT INTO follows (follower_id, followed_id) VALUES ($1, $2), ($2, $1)").bind(me).bind(peer).execute(&db).await.unwrap();

        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let server = tokio::spawn(async move { axum::serve(listener, router(s)).await.unwrap() });
        let http = reqwest::Client::new();

        let (group_goes, channel_goes, i_leave) =
            ("DELETE FROM groups WHERE name = $1", "DELETE FROM channels WHERE server = $1 AND name = 'memes'", "DELETE FROM memberships WHERE group_name = $1 AND NOT owner");
        let line_goes = "DELETE FROM dms WHERE text = $1";
        let settings = json!({ "enabled": true, "mode": "censor", "warns_before_timeout": 3, "window_minutes": 60, "timeout_seconds": 600, "warns_before_ban": 0 });
        let asks = [
            ("PUT", "/channels/memes/mute", Value::Null, channel_goes, (404, "no such channel")),
            ("PUT", "/channels/memes/mute", Value::Null, group_goes, (404, "no such channel")),
            ("POST", "/channels", json!({ "name": "fresh" }), group_goes, (404, "no such group")),
            ("POST", "/roles", json!({ "name": "crew", "color": "#5865f2" }), group_goes, (404, "no such group")),
            ("POST", "/favorite", Value::Null, group_goes, (404, "no such group")),
            ("POST", "/favorite", Value::Null, i_leave, (403, "join it first")),
            ("PUT", "/automod", settings, group_goes, (404, "no such group")),
            ("POST", "/automod/words", json!({ "word": "badword" }), group_goes, (404, "no such group")),
            ("POST", "/timeout", json!({ "name": other, "seconds": 60 }), group_goes, (404, "no such group")),
            ("POST", "/ban", json!({ "name": other }), group_goes, (404, "no such group")),
            ("PUT", "react", Value::Null, line_goes, (404, "no such line")),
        ];
        let mut wrong = Vec::new();
        for (i, (method, path, mut body, goes, want)) in asks.into_iter().enumerate() {
            let group = format!("gone{i}x{run}");
            sqlx::query("INSERT INTO groups (name, badge, color, created_by_id) VALUES ($1, 'GON', '#5865f2', $2)").bind(&group).bind(me).execute(&db).await.unwrap();
            sqlx::query("INSERT INTO memberships (name, group_name, user_id, owner) VALUES ($1, $5, $2, $6), ($3, $5, $4, false)")
                .bind(&name)
                .bind(me)
                .bind(&other)
                .bind(peer)
                .bind(&group)
                .bind(goes != i_leave)
                .execute(&db)
                .await
                .unwrap();
            sqlx::query("INSERT INTO channels (server, name, home) VALUES ($1, 'general', true), ($1, 'memes', false)").bind(&group).execute(&db).await.unwrap();
            let line: i64 = sqlx::query_scalar("INSERT INTO dms (from_id, to_id, text) VALUES ($1, $2, $3) RETURNING id").bind(peer).bind(me).bind(&group).fetch_one(&db).await.unwrap();
            let mut url = format!("{base}/api/groups/{group}{path}");
            if path == "react" {
                url = format!("{base}/api/dm/{other}/react");
                body = json!({ "id": line, "emoji": "👍", "on": true });
            }
            let mut ask = http.request(method.parse().unwrap(), url).header("cookie", format!("login={token}"));
            if !body.is_null() {
                ask = ask.json(&body);
            }
            let mut going = db.begin().await.unwrap();
            let pid: i32 = sqlx::query_scalar("SELECT pg_backend_pid()").fetch_one(&mut *going).await.unwrap();
            sqlx::query(goes).bind(&group).execute(&mut *going).await.unwrap();
            let asked = tokio::spawn(ask.send());
            let _ = tokio::time::timeout(Duration::from_secs(10), crate::auth::tests::until_waiting_on(&db, pid)).await;
            let waited = !asked.is_finished();
            going.commit().await.unwrap();
            let res = asked.await.unwrap().unwrap();
            let status = res.status().as_u16();
            let said: Value = res.json().await.unwrap_or_default();
            if !waited || (status, said["error"].as_str()) != (want.0, Some(want.1)) {
                wrong.push(format!("{method} {path} against {goes}: waited {waited}, {status} {said}"));
            }
            sqlx::query("DELETE FROM groups WHERE name = $1").bind(&group).execute(&db).await.unwrap();
        }
        server.abort();
        sqlx::query("DELETE FROM users WHERE id = ANY($1)").bind(vec![me, peer]).execute(&db).await.unwrap();
        assert!(wrong.is_empty(), "not said to be gone:\n{}", wrong.join("\n"));
    }

    #[tokio::test]
    #[ignore]
    async fn only_a_row_someone_may_delete_answers_gone_and_the_rest_stays_a_fault() {
        let db = crate::auth::tests::test_db().await;
        let user = crate::auth::tests::row(&db, &format!("gone-raw-{}", std::process::id()), Some("h")).await;
        let (gone, fault) = (StatusCode::NOT_FOUND, StatusCode::INTERNAL_SERVER_ERROR);
        let asks = [
            ("INSERT INTO group_emotes (group_name, name, key, created_by) VALUES ('no-group', 'a', '', $1)", gone, "no such group"),
            ("INSERT INTO group_invites (code, group_name, created_by) VALUES ('AAAAAAAAAAAAAAAAAAAAAA', 'no-group', $1)", gone, "no such group"),
            ("INSERT INTO shield_blobs (id, kind, bytes, created_by, token_id, place_kind, place_group) VALUES (gen_random_uuid(), 'image', 17, $1, 't', 'group', 'no-group')", gone, "no such group"),
            ("INSERT INTO sealed_lines (server, channel, from_id, epoch, v, env, mid) VALUES ('no-group', 'no', $1, 1, 1, '{}', decode(repeat('00', 16), 'hex'))", gone, "no such channel"),
            ("INSERT INTO sealed_line_reactions (line_id, emoji, user_id) VALUES (-1, 'a', $1)", gone, "no such line"),
            ("INSERT INTO voice_sessions (server, channel, user_id) VALUES ('no-group', 'no', $1)", fault, "database error"),
            ("INSERT INTO role_members (role_id, user_id) VALUES (gen_random_uuid(), $1)", fault, "database error"),
            ("INSERT INTO follows (follower_id, followed_id) VALUES ($1, gen_random_uuid())", fault, "database error"),
        ];
        let mut wrong = Vec::new();
        for (sql, status, words) in asks {
            let refused = sqlx::query(sql).bind(user).execute(&db).await.unwrap_err();
            let foreign = refused.as_database_error().is_some_and(|e| e.is_foreign_key_violation());
            let said = ApiError::from(refused);
            if !foreign || (said.status(), said.message()) != (status, words) {
                wrong.push(format!("{sql}: foreign key {foreign}, {} {}", said.status(), said.message()));
            }
        }
        sqlx::query("DELETE FROM users WHERE id = $1").bind(user).execute(&db).await.unwrap();
        assert!(wrong.is_empty(), "{}", wrong.join("\n"));
    }

    #[tokio::test]
    #[ignore]
    async fn only_a_name_with_an_account_has_a_profile() {
        let s = crate::test_state(crate::auth::tests::test_db().await, crate::shield::Config::from_vars(|_| None)).await;
        let run = std::process::id();
        let real = format!("nsu-real-{run}");
        let bare = format!("nsu-bare-{run}");
        let id = crate::auth::tests::row(&s.db, &real, Some("h")).await;
        let bare_id = crate::auth::tests::row(&s.db, &bare, None).await;
        let ask = |name: &str| get_user(State(s.clone()), Name(name.to_owned()), Me(None), axum::http::HeaderMap::new());
        for name in [format!("nsu-nobody-{run}"), bare.clone(), "online".to_owned()] {
            let err = ask(&name).await.err().expect("no account");
            assert_eq!((err.status(), err.1.as_str()), (StatusCode::NOT_FOUND, "no such user"), "{name}");
        }
        let Json(card) = ask(&real).await.expect("an account");
        let mut keys: Vec<&str> = card.as_object().unwrap().keys().map(String::as_str).collect();
        keys.sort_unstable();
        assert_eq!(keys, ["avatar", "badge", "bio", "followers", "following", "follows_you", "has_page", "joined_at", "name", "oauth_verified", "presence", "rev", "socials", "verified"]);
        assert_eq!(card["name"], real.as_str());
        assert_eq!(card["verified"], true);
        assert!(card["joined_at"].is_string());
        sqlx::query("DELETE FROM users WHERE id = ANY($1)").bind(vec![id, bare_id]).execute(&s.db).await.unwrap();
    }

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
