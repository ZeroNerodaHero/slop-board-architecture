mod md;
mod media;
mod posts;
mod rss;
mod sanitize;
mod schema;
mod s3;

use std::env;
use std::net::SocketAddr;

use axum::routing::{get, post, put};
use axum::Router;
use sqlx::postgres::PgPoolOptions;

#[derive(Clone)]
pub struct App {
    pub db: sqlx::PgPool,
    pub s3: s3::Store,
    pub admin_token: String,
    pub public_url: String,
}

async fn health() -> &'static str {
    "ok"
}

#[cfg(test)]
pub fn test_app() -> App {
    App {
        db: PgPoolOptions::new().connect_lazy("postgres://localhost/blog").unwrap(),
        s3: s3::test_store(),
        admin_token: "key".into(),
        public_url: "https://blog.test".into(),
    }
}

#[tokio::main]
async fn main() {
    env_logger::Builder::from_env(env_logger::Env::default().default_filter_or("info")).init();
    let db_url = env::var("DATABASE_URL").expect("DATABASE_URL");
    let port: u16 = env::var("PORT").ok().and_then(|p| p.parse().ok()).unwrap_or(4800);
    let admin_token = env::var("BLOG_ADMIN_TOKEN").expect("BLOG_ADMIN_TOKEN");
    let public_url = env::var("BLOG_PUBLIC_URL").unwrap_or_else(|_| "https://blog.nodentity.xyz".into());
    let db = PgPoolOptions::new().max_connections(8).connect(&db_url).await.expect("postgres");
    schema::ensure(&db).await.expect("migrations");
    let s3 = s3::from_env().expect("s3 env");
    s3::ensure(&s3).await;
    let app = App {
        db,
        s3,
        admin_token,
        public_url: public_url.trim_end_matches('/').to_owned(),
    };
    let router = Router::new()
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
        .with_state(app);
    let addr = SocketAddr::from(([0, 0, 0, 0], port));
    let listener = tokio::net::TcpListener::bind(addr).await.expect("bind");
    log::info!("blog api on {addr}");
    axum::serve(listener, router)
        .with_graceful_shutdown(async {
            let _ = tokio::signal::ctrl_c().await;
        })
        .await
        .expect("serve");
}