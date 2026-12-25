mod clean;
mod db_pool;
mod md;
mod media;
mod posts;
mod rss;
mod sanitize;
mod schema;
mod s3;
mod webp;

use std::env;
use std::net::SocketAddr;
use std::time::Duration;

use axum::extract::State;
use axum::http::StatusCode;
use axum::routing::{get, post, put};
use axum::Router;

#[derive(Clone)]
pub struct App {
    pub db: sqlx::PgPool,
    pub s3: s3::Store,
    pub admin_token: String,
    pub public_url: String,
}

const HEALTH_LIMIT: Duration = Duration::from_millis(1500);
const DB_WAIT: Duration = Duration::from_secs(3);

async fn health(State(app): State<App>) -> (StatusCode, &'static str) {
    let (database, storage) = tokio::join!(
        tokio::time::timeout(HEALTH_LIMIT, sqlx::query("SELECT 1").execute(&app.db)),
        tokio::time::timeout(HEALTH_LIMIT, s3::ready(&app.s3)),
    );
    match database {
        Ok(Ok(_)) if matches!(storage, Ok(true)) => return (StatusCode::OK, "ok"),
        Ok(Ok(_)) => {
            log::warn!("health: storage does not answer or has no bucket");
            return (StatusCode::SERVICE_UNAVAILABLE, "storage not answering");
        }
        Ok(Err(e)) => log::warn!("health: {e}"),
        Err(_) => log::warn!("health: no answer from postgres in {HEALTH_LIMIT:?}"),
    }
    (StatusCode::SERVICE_UNAVAILABLE, "database not answering")
}

fn serving_pool(url: &str) -> sqlx::PgPool {
    db_pool::options().max_connections(8).acquire_timeout(DB_WAIT).connect_lazy(url).expect("DATABASE_URL")
}

async fn open_db(url: &str) -> sqlx::PgPool {
    let starting = db_pool::options().max_connections(1).connect(url).await.expect("postgres");
    schema::ensure(&starting).await.expect("migrations");
    starting.close().await;
    serving_pool(url)
}

#[cfg(test)]
pub fn test_app() -> App {
    App {
        db: db_pool::options().connect_lazy("postgres://localhost/blog").unwrap(),
        s3: s3::test_store(),
        admin_token: "key".into(),
        public_url: "https://blog.test".into(),
    }
}

fn router(app: App) -> Router {
    Router::new()
        .route("/api/health", get(health))
        .route("/api/posts", get(posts::public_list))
        .route("/api/posts/{slug}", get(posts::public_one))
        .route("/feed.xml", get(rss::feed))
        .route("/media/{*key}", get(media::serve))
        .route("/api/admin/posts", get(posts::admin_list).post(posts::admin_create))
        .route(
            "/api/admin/posts/{id}",
            get(posts::admin_one)
                .put(posts::admin_save)
                .delete(posts::admin_delete),
        )
        .route("/api/admin/posts/{id}/publish", post(posts::admin_publish))
        .route("/api/admin/posts/{id}/unpublish", post(posts::admin_unpublish))
        .route("/api/admin/posts/{id}/autosave", put(posts::admin_save))
        .route("/api/admin/preview", post(posts::admin_preview))
        .route("/api/admin/media", media::upload_route())
        .route("/api/admin/media/{*key}", get(media::serve_admin))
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
    let db_url = env::var("DATABASE_URL").expect("DATABASE_URL");
    let port: u16 = env::var("PORT").ok().and_then(|p| p.parse().ok()).unwrap_or(4800);
    let admin_token = env::var("BLOG_ADMIN_TOKEN").expect("BLOG_ADMIN_TOKEN");
    let public_url = env::var("BLOG_PUBLIC_URL").unwrap_or_else(|_| "https://blog.nodentity.xyz".into());
    let db = open_db(&db_url).await;
    let s3 = s3::from_env().expect("s3 env");
    s3::ensure(&s3).await;
    let app = App {
        db,
        s3,
        admin_token,
        public_url: public_url.trim_end_matches('/').to_owned(),
    };
    let addr = SocketAddr::from(([0, 0, 0, 0], port));
    let listener = tokio::net::TcpListener::bind(addr).await.expect("bind");
    log::info!("blog api on {addr}");
    axum::serve(listener, router(app))
        .with_graceful_shutdown(asked_to_stop())
        .await
        .expect("serve");
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Instant;

    const CLOSED: &str = "postgres://pl-nobody@127.0.0.1:1/pl-none";

    async fn silent_database() -> (tokio::net::TcpListener, String) {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("postgres://pl-nobody@{}/pl-none", listener.local_addr().unwrap());
        (listener, url)
    }

    async fn ask(url: &str, path: &str) -> (u16, String, Duration) {
        ask_with(url, s3::test_store(), path).await
    }

    async fn storage(answer: StatusCode) -> s3::Store {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let store = s3::Store::for_test(&format!("http://{}", listener.local_addr().unwrap()));
        tokio::spawn(async move { axum::serve(listener, Router::new().fallback(move || async move { answer })).await.unwrap() });
        store
    }

    async fn ask_with(url: &str, store: s3::Store, path: &str) -> (u16, String, Duration) {
        let mut app = test_app();
        app.db = serving_pool(url);
        app.s3 = store;
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let server = tokio::spawn(async move { axum::serve(listener, router(app)).await.unwrap() });
        let started = Instant::now();
        let res = reqwest::get(format!("http://{addr}{path}")).await.unwrap();
        let status = res.status().as_u16();
        let body = res.text().await.unwrap();
        server.abort();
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
        let (status, body, took) = ask(CLOSED, "/api/health").await;
        assert_eq!(status, 503, "{body}");
        assert!(took < Duration::from_millis(2500), "{took:?}");
    }

    #[tokio::test]
    async fn health_is_503_when_the_database_accepts_but_never_answers() {
        let (_held, url) = silent_database().await;
        let (status, body, took) = ask(&url, "/api/health").await;
        assert_eq!(status, 503, "{body}");
        assert!(took < Duration::from_millis(2500), "{took:?}");
    }

    #[tokio::test]
    async fn reads_give_up_on_a_gone_database_in_seconds() {
        let (_held, silent) = silent_database().await;
        let (closed_posts, silent_posts, feed) = tokio::join!(ask(CLOSED, "/api/posts"), ask(&silent, "/api/posts"), ask(CLOSED, "/feed.xml"));
        for (status, body, took) in [closed_posts, silent_posts, feed] {
            assert_eq!(status, 503, "{body}");
            assert!(took < Duration::from_secs(5), "{took:?}");
        }
    }

    #[tokio::test]
    async fn startup_still_waits_for_a_database_that_comes_late() {
        let waited = tokio::time::timeout(Duration::from_secs(6), open_db(CLOSED)).await;
        assert!(waited.is_err(), "gave up on the database");
    }

    #[tokio::test]
    #[ignore]
    async fn health_is_ok_with_a_database_and_storage() {
        let url = env::var("TEST_DATABASE_URL").unwrap();
        let (status, body, _) = ask_with(&url, storage(StatusCode::OK).await, "/api/health").await;
        assert_eq!((status, body.as_str()), (200, "ok"));
    }

    #[tokio::test]
    #[ignore]
    async fn health_is_503_when_storage_is_gone() {
        let url = env::var("TEST_DATABASE_URL").unwrap();
        let silent = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let hangs = s3::Store::for_test(&format!("http://{}", silent.local_addr().unwrap()));
        for store in [s3::Store::for_test("http://127.0.0.1:1"), storage(StatusCode::NOT_FOUND).await, hangs] {
            let (status, body, took) = ask_with(&url, store, "/api/health").await;
            assert_eq!((status, body.as_str()), (503, "storage not answering"));
            assert!(took < Duration::from_millis(2500), "{took:?}");
        }
    }
}
