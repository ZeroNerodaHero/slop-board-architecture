use std::collections::hash_map::DefaultHasher;
use std::hash::{Hash, Hasher};
use std::net::SocketAddr;
use std::sync::{mpsc, Mutex, OnceLock};
use std::time::Duration;

use axum::http::{header, StatusCode, Uri};
use axum::response::{Html, IntoResponse, Response};
use serde_json::json;
use url::Url;

const TUBE: &str = "www.youtube.com";
const STILLS: &str = "i.ytimg.com";
const PICTURES: &str = "pictures.stand-in.example";
const OURS: &str = ".stand-in.example";
const TOO_LONG: Duration = Duration::from_secs(8);

static ASKED: Mutex<Vec<String>> = Mutex::new(Vec::new());

pub(crate) fn asked(words: &str) -> usize {
    ASKED.lock().unwrap().iter().filter(|url| url.contains(words)).count()
}

pub(crate) fn near(url: &Url) -> Option<Url> {
    let host = url.host_str()?;
    if ![TUBE, STILLS].contains(&host) && !host.ends_with(OURS) {
        return None;
    }
    ASKED.lock().unwrap().push(url.to_string());
    let mut near = Url::parse(&format!("http://{}/{host}{}", server(), url.path())).ok()?;
    near.set_query(url.query());
    Some(near)
}

fn server() -> SocketAddr {
    static AT: OnceLock<SocketAddr> = OnceLock::new();
    *AT.get_or_init(|| {
        let (told, at) = mpsc::channel();
        std::thread::spawn(move || {
            tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap().block_on(async move {
                let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
                told.send(listener.local_addr().unwrap()).unwrap();
                axum::serve(listener, axum::Router::new().fallback(answer)).await.unwrap();
            });
        });
        at.recv().unwrap()
    })
}

async fn answer(uri: Uri) -> Response {
    let (host, path) = uri.path()[1..].split_once('/').unwrap();
    let words = format!("{path}?{}", uri.query().unwrap_or(""));
    if host != TUBE && words.contains("slow") {
        tokio::time::sleep(TOO_LONG).await;
    }
    if words.contains("down") {
        return StatusCode::INTERNAL_SERVER_ERROR.into_response();
    }
    match host {
        STILLS => picture(path.split('/').nth(1).unwrap()),
        PICTURES => picture(path),
        TUBE => {
            let video = url::form_urlencoded::parse(uri.query().unwrap_or("").as_bytes()).find(|(key, _)| key == "url").unwrap().1;
            axum::Json(json!({ "title": format!("film {}", &video[video.len() - 11..]), "author_name": "somebody", "provider_name": "YouTube" })).into_response()
        }
        _ if words.contains("plain") => Html("<p>nothing to tell").into_response(),
        _ => Html(format!("<title>page {path}</title><meta property=og:image content=\"https://{PICTURES}/{path}\">")).into_response(),
    }
}

fn picture(name: &str) -> Response {
    ([(header::CONTENT_TYPE, "image/png")], drawn(name)).into_response()
}

pub(crate) fn drawn(name: &str) -> Vec<u8> {
    let mut hasher = DefaultHasher::new();
    name.hash(&mut hasher);
    let seed = hasher.finish().to_le_bytes();
    let picture = image::DynamicImage::ImageRgb8(image::RgbImage::from_fn(64, 48, |x, y| {
        let cell = ((x / 16 + y / 16 * 4) % 8) as usize;
        image::Rgb([seed[cell], seed[(cell + 3) % 8], seed[(cell + 5) % 8]])
    }));
    let mut png = std::io::Cursor::new(Vec::new());
    picture.write_to(&mut png, image::ImageFormat::Png).unwrap();
    png.into_inner()
}
