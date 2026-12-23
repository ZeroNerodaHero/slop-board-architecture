use axum::body::Body;
use axum::extract::{DefaultBodyLimit, Path, State};
use axum::http::{header, HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{post, MethodRouter};
use axum::Json;
use rand::RngCore;
use serde_json::json;

use crate::clean;
use crate::posts::ApiError;
use crate::s3::{self, Store};
use crate::App;

const MAX_BYTES: usize = 5 * 1024 * 1024;
const BODY_LIMIT: usize = MAX_BYTES + 1024 * 1024;

pub fn upload_route() -> MethodRouter<App> {
    post(upload).layer(DefaultBodyLimit::max(BODY_LIMIT))
}

pub async fn serve(State(app): State<App>, Path(key): Path<String>) -> Result<Response, ApiError> {
    let key = key.trim_start_matches('/');
    if s3::check_key(key).is_err() || key.contains("..") || key.chars().any(char::is_control) {
        return Err(ApiError::NotFound);
    }
    let bytes = s3::get(&app.s3, key).await.map_err(|e| {
        log::warn!("s3 get {key}: {e}");
        ApiError::Busy
    })?;
    let Some(bytes) = bytes else {
        return Err(ApiError::NotFound);
    };
    let mime = guess_mime(key);
    let mut res = Response::new(Body::from(bytes));
    *res.status_mut() = StatusCode::OK;
    res.headers_mut().insert(header::CONTENT_TYPE, mime.parse().unwrap());
    res.headers_mut()
        .insert(header::CACHE_CONTROL, "public, max-age=31536000, immutable".parse().unwrap());
    Ok(res)
}

pub async fn serve_admin(
    State(app): State<App>,
    headers: HeaderMap,
    Path(key): Path<String>,
) -> Result<Response, ApiError> {
    posts_admin(&app, &headers)?;
    serve(State(app), Path(key)).await
}

pub async fn upload(State(app): State<App>, headers: HeaderMap, body: axum::body::Bytes) -> Result<Json<serde_json::Value>, ApiError> {
    let _author = posts_admin(&app, &headers)?;
    if body.len() > MAX_BYTES {
        return Err(ApiError::Bad("image too big"));
    }
    let (mime, ext) = sniff(&body)?;
    if body.len() < 12 {
        return Err(ApiError::Bad("not an image"));
    }
    let mut raw = [0u8; 16];
    rand::thread_rng().fill_bytes(&mut raw);
    let name = hex(&raw);
    let key = format!("{name}.{ext}");
    let body = off_the_workers(move || clean::clean(&body, mime)).await?;
    s3::put(&app.s3, &key, &body, mime).await.map_err(|e| {
        log::error!("s3 put: {e}");
        ApiError::Busy
    })?;
    let url = format!("/media/{key}");
    Ok(Json(json!({ "url": url, "key": key })))
}

async fn off_the_workers<T: Send + 'static>(work: impl FnOnce() -> T + Send + 'static) -> Result<T, ApiError> {
    tokio::task::spawn_blocking(work).await.map_err(|e| {
        log::error!("picture work: {e}");
        ApiError::Busy
    })
}

fn posts_admin(app: &App, headers: &HeaderMap) -> Result<(), ApiError> {
    let token = headers
        .get("x-blog-admin-token")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("");
    if token.is_empty() || token != app.admin_token {
        return Err(ApiError::Forbidden);
    }
    Ok(())
}

fn sniff(body: &[u8]) -> Result<(&'static str, &'static str), ApiError> {
    if body.starts_with(&[0xff, 0xd8, 0xff]) {
        return Ok(("image/jpeg", "jpg"));
    }
    if body.starts_with(&[0x89, b'P', b'N', b'G']) {
        return Ok(("image/png", "png"));
    }
    if body.len() >= 12 && &body[0..4] == b"RIFF" && &body[8..12] == b"WEBP" {
        return Ok(("image/webp", "webp"));
    }
    if body.starts_with(b"GIF87a") || body.starts_with(b"GIF89a") {
        return Ok(("image/gif", "gif"));
    }
    Err(ApiError::Bad("not an image"))
}

fn guess_mime(key: &str) -> &'static str {
    if key.ends_with(".png") {
        "image/png"
    } else if key.ends_with(".webp") {
        "image/webp"
    } else if key.ends_with(".gif") {
        "image/gif"
    } else {
        "image/jpeg"
    }
}

fn hex(raw: &[u8]) -> String {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut out = String::with_capacity(raw.len() * 2);
    for b in raw {
        out.push(HEX[(b >> 4) as usize] as char);
        out.push(HEX[(b & 0xf) as usize] as char);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sniff_png() {
        let png = [0x89, b'P', b'N', b'G', 0, 0, 0, 0];
        assert_eq!(sniff(&png).unwrap().0, "image/png");
    }

    #[tokio::test]
    async fn a_key_storage_can_not_hold_is_not_found() {
        for key in ["", "/", "a/", "a//b.png", "./a.png", "../a.png", "a\0.png"] {
            let got = serve(State(crate::test_app()), Path(key.into())).await;
            assert!(matches!(got, Err(ApiError::NotFound)), "{key:?}");
        }
    }

    #[tokio::test]
    async fn picture_work_leaves_the_workers_and_a_panic_is_busy() {
        let here = std::thread::current().id();
        let there = off_the_workers(|| std::thread::current().id()).await;
        assert!(there.is_ok_and(|there| there != here));
        assert!(matches!(off_the_workers(|| panic!("broken")).await, Err(ApiError::Busy)));
    }

    async fn spawn_upload_server() -> String {
        spawn_upload_server_with(s3::from_env().unwrap()).await
    }

    async fn spawn_upload_server_with(s3: Store) -> String {
        let app = App {
            db: sqlx::postgres::PgPoolOptions::new()
                .connect_lazy("postgres://blog@127.0.0.1:1/blog")
                .unwrap(),
            s3,
            admin_token: "secret".into(),
            public_url: "http://localhost".into(),
        };
        let router = axum::Router::new()
            .route("/api/admin/media", upload_route())
            .with_state(app);
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move {
            axum::serve(listener, router).await.unwrap();
        });
        format!("http://{addr}/api/admin/media")
    }

    #[tokio::test]
    async fn upload_accepts_bodies_over_axum_default() {
        let url = spawn_upload_server().await;
        let client = reqwest::Client::new();
        let res = client
            .post(&url)
            .body(vec![0xffu8; 3 * 1024 * 1024])
            .send()
            .await
            .unwrap();
        assert_eq!(res.status(), reqwest::StatusCode::FORBIDDEN);
        let res = client
            .post(&url)
            .header("x-blog-admin-token", "secret")
            .body(vec![0xffu8; MAX_BYTES + 1])
            .send()
            .await
            .unwrap();
        assert_eq!(res.status(), reqwest::StatusCode::BAD_REQUEST);
        let text = res.text().await.unwrap();
        assert!(text.contains("image too big"), "{text}");
    }

    async fn spawn_storage() -> (Store, std::sync::Arc<std::sync::Mutex<Vec<Vec<u8>>>>) {
        let held = std::sync::Arc::new(std::sync::Mutex::new(Vec::new()));
        let put = held.clone();
        let storage = axum::Router::new().fallback(move |body: axum::body::Bytes| async move { put.lock().unwrap().push(body.to_vec()) }).layer(DefaultBodyLimit::disable());
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let store = Store::for_test(&format!("http://{}", listener.local_addr().unwrap()));
        tokio::spawn(async move { axum::serve(listener, storage).await.unwrap() });
        (store, held)
    }

    #[tokio::test]
    async fn an_uploaded_picture_is_saved_clean() {
        let (store, held) = spawn_storage().await;
        let url = spawn_upload_server_with(store).await;
        for sample in crate::clean::tests::samples() {
            let res = reqwest::Client::new().post(&url).header("x-blog-admin-token", "secret").body(sample.sent).send().await.unwrap();
            assert_eq!(res.status(), reqwest::StatusCode::OK, "{}", sample.name);
            let saved = held.lock().unwrap().pop().unwrap();
            assert!(!crate::clean::tests::noted(&saved), "{}", sample.name);
            assert!(saved == sample.kept, "{}", sample.name);
        }
    }
}
