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
use crate::{webp, App};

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
    if clean::is_cut(&body, mime) {
        return Err(ApiError::Bad("not an image"));
    }
    let turn = if mime == "image/png" { webp::turn().await } else { None };
    let (body, mime, ext) = off_the_workers(move || {
        let body = clean::clean(&body, mime);
        match turn.and_then(|turn| webp::smaller(&body, turn)) {
            Some(webp) => (webp, "image/webp", "webp"),
            None => (body, mime, ext),
        }
    })
    .await?;
    let mut raw = [0u8; 16];
    rand::thread_rng().fill_bytes(&mut raw);
    let name = hex(&raw);
    let key = format!("{name}.{ext}");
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

    async fn uploaded(body: Vec<u8>) -> (String, String, Vec<u8>) {
        type Kept = std::sync::Arc<std::sync::Mutex<Vec<(String, String, Vec<u8>)>>>;
        let kept = Kept::default();
        let keep = kept.clone();
        let storage = axum::Router::new().fallback(move |uri: axum::http::Uri, headers: HeaderMap, body: axum::body::Bytes| async move {
            let mime = headers[header::CONTENT_TYPE].to_str().unwrap().to_owned();
            keep.lock().unwrap().push((uri.path().to_owned(), mime, body.to_vec()));
        });
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let mut app = crate::test_app();
        app.s3 = Store::for_test(&format!("http://{}", listener.local_addr().unwrap()));
        tokio::spawn(async move { axum::serve(listener, storage.layer(DefaultBodyLimit::disable())).await.unwrap() });
        let mut headers = HeaderMap::new();
        headers.insert("x-blog-admin-token", app.admin_token.parse().unwrap());
        let Json(said) = upload(State(app), headers, body.into()).await.ok().unwrap();
        let (path, mime, bytes) = kept.lock().unwrap().pop().unwrap();
        let url = said["url"].as_str().unwrap().to_owned();
        assert_eq!(path.rsplit('/').next(), url.rsplit('/').next());
        assert_eq!(guess_mime(&url), mime);
        (url, mime, bytes)
    }

    #[tokio::test]
    async fn a_png_is_kept_as_a_smaller_webp_with_the_same_pixels() {
        let png = crate::webp::tests::screen(1280, 800);
        let (url, mime, kept) = uploaded(png.clone()).await;
        assert!(kept.len() < png.len(), "sent {} bytes and kept {}", png.len(), kept.len());
        assert_eq!(mime, "image/webp");
        assert!(url.starts_with("/media/") && url.ends_with(".webp"), "{url}");
        let (width, height, rgba) = crate::webp::tests::pixels(&kept);
        assert_eq!((width, height), (1280, 800));
        let mut sent = vec![0; 1280 * 800 * 3];
        png::Decoder::new(std::io::Cursor::new(png)).read_info().unwrap().next_frame(&mut sent).unwrap();
        assert!(rgba.chunks(4).zip(sent.chunks(3)).all(|(kept, sent)| kept[..3] == *sent && kept[3] == 255));
    }

    #[tokio::test]
    async fn a_webp_carries_only_the_picture_and_its_profile() {
        let (png, icc) = crate::webp::tests::noted_with_profile();
        assert!(crate::clean::tests::noted(&png));
        let (_, mime, kept) = uploaded(png).await;
        assert_eq!(mime, "image/webp");
        assert!(!crate::clean::tests::noted(&kept));
        let mut parts = Vec::new();
        let mut at = 12;
        while at < kept.len() {
            let len = u32::from_le_bytes(kept[at + 4..at + 8].try_into().unwrap()) as usize;
            parts.push((&kept[at..at + 4], &kept[at + 8..at + 8 + len]));
            at += 8 + len + len % 2;
        }
        assert_eq!(parts.iter().map(|(kind, _)| *kind).collect::<Vec<_>>(), [b"VP8X", b"ICCP", b"VP8L"]);
        assert_eq!(parts[0].1[0], 0x20);
        assert_eq!(parts[1].1, icc);
        assert_eq!(crate::clean::clean(&kept, "image/webp"), kept);
    }

    #[tokio::test]
    async fn everything_else_keeps_its_type_and_address() {
        for sample in crate::clean::tests::samples() {
            let (url, mime, kept) = uploaded(sample.sent).await;
            assert_eq!(mime, sample.mime, "{}", sample.name);
            assert!(kept == sample.kept, "{}", sample.name);
            assert_eq!(url.rsplit('.').next(), mime.rsplit('/').next().map(|kind| if kind == "jpeg" { "jpg" } else { kind }));
        }
    }

    #[tokio::test]
    async fn an_animation_cut_short_is_refused_and_never_stored() {
        let (store, held) = spawn_storage().await;
        let url = spawn_upload_server_with(store).await;
        let send = |body: Vec<u8>| reqwest::Client::new().post(&url).header("x-blog-admin-token", "secret").body(body).send();
        for (mime, whole) in crate::clean::tests::moving() {
            assert_eq!(send(whole.clone()).await.unwrap().status(), reqwest::StatusCode::OK, "{mime}");
            assert!(held.lock().unwrap().pop().is_some());
            for len in [whole.len() * 6 / 10, whole.len() - if mime == "image/webp" { 3 } else { 14 }] {
                let res = send(whole[..len].to_vec()).await.unwrap();
                assert_eq!(res.status(), reqwest::StatusCode::BAD_REQUEST, "{mime} cut to {len} of {}", whole.len());
                assert!(res.text().await.unwrap().contains("not an image"));
                assert!(held.lock().unwrap().is_empty(), "{mime} cut to {len} was stored");
            }
        }
    }
}
