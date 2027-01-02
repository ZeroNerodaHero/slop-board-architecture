use axum::http::{header, HeaderMap, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use image::imageops::FilterType;
use image::DynamicImage;
use serde_json::{json, Value};
use sqlx::PgPool;
use uuid::Uuid;

use crate::pictures::{self, Format};
use crate::{media, moderate, ApiError};

macro_rules! plain_cover {
    () => {
        "data:image/gif;base64,R0lGODlhAQABAPAAAH9/fwAAACH5BAAAAAAALAAAAAABAAEAAAICRAEAOw=="
    };
}

macro_rules! held_cover {
    ($image:literal) => {
        concat!("CASE WHEN ", $image, ".nsfw OR ", $image, ".graphic THEN COALESCE(", $image, ".cover, '", crate::board_nsfw::plain_cover!(), "') END")
    };
}

macro_rules! cover_sql {
    ($image:literal, $board_on:literal) => {
        concat!("CASE WHEN ", $image, ".nsfw OR ", $image, ".graphic THEN CASE WHEN ", $board_on, " THEN COALESCE(", $image, ".cover, '", crate::board_nsfw::plain_cover!(), "') ELSE '' END END")
    };
}

pub(crate) use {cover_sql, held_cover, plain_cover};

const DOTS: u32 = 8;
const DRAWN: u32 = 32;
const COVER_QUALITY: f32 = 60.0;
const BACK: u32 = 0x80;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Veil<'a> {
    Bare,
    Covered(&'a str),
    Withheld,
}

pub(crate) fn veil(cover: Option<&str>) -> Veil<'_> {
    match cover {
        None => Veil::Bare,
        Some("") => Veil::Withheld,
        Some(cover) => Veil::Covered(cover),
    }
}

pub(crate) fn with_cover(mut drawn: Value, name: &str, cover: Option<&str>) -> Value {
    if let Veil::Covered(cover) = veil(cover) {
        drawn[name] = json!(cover);
    }
    drawn
}

fn long_side(w: u32, h: u32, side: u32) -> (u32, u32) {
    let most = w.max(h).max(1);
    let of = |n: u32| ((u64::from(n) * u64::from(side) + u64::from(most) / 2) / u64::from(most)).max(1) as u32;
    (of(w), of(h))
}

fn opaque(img: &DynamicImage) -> DynamicImage {
    let mut out = img.to_rgba8();
    for p in out.pixels_mut() {
        let seen = u32::from(p.0[3]);
        for c in &mut p.0[..3] {
            *c = ((u32::from(*c) * seen + BACK * (255 - seen) + 127) / 255) as u8;
        }
        p.0[3] = 255;
    }
    DynamicImage::ImageRgb8(DynamicImage::ImageRgba8(out).into_rgb8())
}

fn drawn_cover(stored: &[u8]) -> Result<String, &'static str> {
    let first = if moderate::is_animated(stored) { pictures::first_frame(stored)? } else { pictures::decode_still(stored, pictures::format_of(stored).unwrap_or(Format::WebP))? };
    let (w, h) = long_side(first.width(), first.height(), DOTS);
    let dots = opaque(&opaque(&first).resize_exact(w, h, FilterType::Triangle));
    let (w, h) = long_side(first.width(), first.height(), DRAWN);
    let cover = pictures::encode_still_at(&dots.resize_exact(w, h, FilterType::CatmullRom), COVER_QUALITY)?;
    Ok(format!("data:{};base64,{}", pictures::WEBP, moderate::base64(&cover)))
}

pub(crate) async fn cover_of(passed: moderate::Passed, stored: &[u8]) -> Option<String> {
    if !passed.nsfw && !passed.graphic {
        return None;
    }
    let stored = stored.to_vec();
    let drawn = match tokio::task::spawn_blocking(move || drawn_cover(&stored)).await {
        Ok(Ok(cover)) => cover,
        Ok(Err(why)) => {
            log::warn!("cover of a flagged picture: {why}");
            plain_cover!().to_owned()
        }
        Err(e) => {
            log::warn!("cover of a flagged picture: {e}");
            plain_cover!().to_owned()
        }
    };
    Some(drawn)
}

pub(crate) async fn named_board_takes(db: &PgPool, query: Option<&str>) -> Result<bool, ApiError> {
    let Some(board) = url::form_urlencoded::parse(query.unwrap_or_default().as_bytes()).find(|(name, _)| name == "board").map(|(_, board)| board.into_owned()) else {
        return Ok(false);
    };
    let on: Option<bool> = sqlx::query_scalar("SELECT nsfw FROM boards WHERE slug = $1 AND archived_at IS NULL").bind(crate::askable(&board)).fetch_optional(db).await?;
    Ok(on.unwrap_or(false))
}

pub(crate) struct OnBoard {
    pub(crate) open: bool,
    w: Option<i32>,
    h: Option<i32>,
    played: bool,
}

pub(crate) async fn of_picture(db: &PgPool, picture: Uuid) -> Result<OnBoard, sqlx::Error> {
    let row: Option<(Option<bool>, Option<i32>, Option<i32>, bool)> = sqlx::query_as(
        "SELECT (SELECT bool_and(b.nsfw)
                 FROM (SELECT i.post_id FROM board_post_images i WHERE i.image_id = c.id
                       UNION ALL
                       SELECT f.post_id FROM board_post_files f WHERE f.poster = c.id) held
                 JOIN board_posts p ON p.id = held.post_id JOIN board_threads t ON t.id = p.thread_id JOIN boards b ON b.id = t.board_id),
                c.width, c.height, EXISTS (SELECT 1 FROM board_post_files f WHERE f.poster = c.id)
         FROM chat_images c WHERE c.id = $1",
    )
    .bind(picture)
    .fetch_optional(db)
    .await?;
    let (open, w, h, played) = row.unwrap_or_default();
    Ok(OnBoard { open: open.unwrap_or(false), w, h, played })
}

impl OnBoard {
    pub(crate) fn placeholder(&self) -> Response {
        let side = |n: Option<i32>, other: i32| n.filter(|n| *n > 0).unwrap_or(other);
        let (w, h) = (side(self.w, 320), side(self.h, 240));
        let size = f64::from(w.min(h)) * 0.14;
        let drawn = format!(
            "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"{w}\" height=\"{h}\" viewBox=\"0 0 {w} {h}\">\
             <rect width=\"{w}\" height=\"{h}\" fill=\"#3f3f46\"/>\
             <text x=\"{}\" y=\"{}\" dy=\"0.35em\" text-anchor=\"middle\" font-family=\"system-ui, -apple-system, sans-serif\" font-weight=\"600\" font-size=\"{size}\" fill=\"#fff\">{OOPS}</text>\
             </svg>",
            f64::from(w) / 2.0,
            f64::from(h) * if self.played { 0.22 } else { 0.5 },
        );
        let mut out = HeaderMap::new();
        out.insert(header::CONTENT_TYPE, HeaderValue::from_static("image/svg+xml"));
        out.insert(header::X_CONTENT_TYPE_OPTIONS, HeaderValue::from_static("nosniff"));
        out.insert(header::CONTENT_SECURITY_POLICY, HeaderValue::from_static("default-src 'none'; sandbox"));
        out.insert(header::CACHE_CONTROL, HeaderValue::from_static(media::PRIVATE_CACHE));
        (StatusCode::OK, out, drawn).into_response()
    }
}

pub(crate) const OOPS: &str = "oops nsfw";

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    fn landscape(w: u32, h: u32) -> DynamicImage {
        DynamicImage::ImageRgb8(image::RgbImage::from_fn(w, h, |x, y| if y > h / 2 { image::Rgb([40, 140, 60]) } else { image::Rgb([90, 160, (x * 255 / w) as u8]) }))
    }

    fn opened(cover: &str) -> DynamicImage {
        use base64::Engine;
        let bytes = base64::engine::general_purpose::STANDARD.decode(cover.strip_prefix("data:image/webp;base64,").unwrap()).unwrap();
        image::load_from_memory(&bytes).unwrap()
    }

    #[test]
    fn a_cover_is_a_few_dots_of_the_picture_and_keeps_its_shape() {
        for (w, h, want) in [(640, 360, (32, 18)), (300, 600, (16, 32)), (4000, 20, (32, 1)), (50, 50, (32, 32))] {
            let cover = drawn_cover(&pictures::encode_still(&landscape(w, h)).unwrap()).unwrap();
            assert!(cover.len() < 700, "{} letters for {w}x{h}", cover.len());
            let drawn = opened(&cover);
            assert_eq!((drawn.width(), drawn.height()), want);
        }
    }

    #[test]
    fn nothing_fine_survives_in_a_cover() {
        let lines = DynamicImage::ImageRgb8(image::RgbImage::from_fn(640, 480, |x, _| if x / 8 % 2 == 0 { image::Rgb([0, 0, 0]) } else { image::Rgb([255, 255, 255]) }));
        let drawn = opened(&drawn_cover(&pictures::encode_still(&lines).unwrap()).unwrap()).to_luma8();
        let (low, high) = drawn.pixels().fold((255, 0), |(low, high), p| (p.0[0].min(low), p.0[0].max(high)));
        assert!(high - low < 24, "stripes of 8 pixels are one grey, {low} to {high}");
    }

    #[test]
    fn a_see_through_picture_and_an_animation_get_a_full_cover() {
        let clear = DynamicImage::ImageRgba8(image::RgbaImage::from_pixel(64, 64, image::Rgba([255, 0, 0, 0])));
        let drawn = opened(&drawn_cover(&pictures::encode_still(&clear).unwrap()).unwrap());
        assert!(!drawn.color().has_alpha());
        assert!(drawn.to_rgb8().get_pixel(5, 5).0.iter().all(|c| c.abs_diff(0x80) < 8));
        let moving = pictures::to_webp(&pictures::tests::gif(&[[250, 10, 10], [10, 10, 250]], 40, 20), pictures::Fit::Within(640, 240)).unwrap();
        assert!(moving.animated);
        let first = opened(&drawn_cover(&moving.bytes).unwrap()).to_rgb8();
        assert_eq!(first.dimensions(), (32, 16));
        assert!(first.get_pixel(8, 8).0[0] > 180, "its first frame");
    }

    #[test]
    fn three_states_of_a_held_cover() {
        assert_eq!(veil(None), Veil::Bare);
        assert_eq!(veil(Some("")), Veil::Withheld);
        assert_eq!(veil(Some("data:x")), Veil::Covered("data:x"));
        assert_eq!(with_cover(json!({}), "cover", Some("")), json!({}));
        assert_eq!(with_cover(json!({}), "cover", Some("data:x")), json!({ "cover": "data:x" }));
        assert!(image::load_from_memory(&{
            use base64::Engine;
            base64::engine::general_purpose::STANDARD.decode(plain_cover!().strip_prefix("data:image/gif;base64,").unwrap()).unwrap()
        })
        .is_ok());
    }

    #[tokio::test]
    async fn the_placeholder_says_so_in_the_pictures_own_size_and_nobody_keeps_it() {
        let res = OnBoard { open: false, w: Some(900), h: Some(300), played: false }.placeholder();
        assert_eq!(res.status(), 200);
        assert_eq!(res.headers()[header::CACHE_CONTROL], "private, no-store");
        assert!(res.headers().get(header::ETAG).is_none());
        let body = String::from_utf8(axum::body::to_bytes(res.into_body(), 4096).await.unwrap().to_vec()).unwrap();
        assert!(body.contains("width=\"900\" height=\"300\"") && body.contains(">oops nsfw</text>"), "{body}");
        let unknown = OnBoard { open: false, w: None, h: Some(0), played: false }.placeholder();
        let body = String::from_utf8(axum::body::to_bytes(unknown.into_body(), 4096).await.unwrap().to_vec()).unwrap();
        assert!(body.contains("width=\"320\" height=\"240\""), "{body}");
    }

    type Files = std::sync::Arc<std::sync::Mutex<std::collections::HashMap<String, Vec<u8>>>>;

    async fn files() -> (Files, crate::s3::Store) {
        let held = Files::default();
        let (listener, seen) = (tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap(), held.clone());
        let store = crate::s3::tests::local_store(listener.local_addr().unwrap().port());
        let app = axum::Router::new().fallback(move |req: axum::extract::Request| {
            let seen = seen.clone();
            async move {
                let (head, body) = req.into_parts();
                let key = head.uri.path().to_owned();
                match head.method.as_str() {
                    "PUT" => {
                        let body = axum::body::to_bytes(body, 64 << 20).await.unwrap().to_vec();
                        seen.lock().unwrap().insert(key, body);
                        (StatusCode::OK, Vec::new())
                    }
                    "DELETE" => {
                        seen.lock().unwrap().remove(&key);
                        (StatusCode::NO_CONTENT, Vec::new())
                    }
                    _ => match seen.lock().unwrap().get(&key) {
                        Some(body) => (StatusCode::OK, body.clone()),
                        None => (StatusCode::NOT_FOUND, Vec::new()),
                    },
                }
            }
        });
        tokio::spawn(async move { axum::serve(listener, app.layer(axum::extract::DefaultBodyLimit::disable())).await.unwrap() });
        (held, store)
    }

    struct Site {
        base: String,
        http: reqwest::Client,
        db: PgPool,
        files: Files,
    }

    struct Visitor {
        ip: String,
        cookie: Option<String>,
    }

    struct Said {
        status: u16,
        kind: String,
        cache: String,
        body: Vec<u8>,
    }

    impl Said {
        fn json(&self) -> Value {
            serde_json::from_slice(&self.body).unwrap_or_else(|_| json!(String::from_utf8_lossy(&self.body)))
        }

        fn refusal(&self) -> (u16, String) {
            (self.status, self.json()["code"].as_str().or(self.json()["error"].as_str()).unwrap_or_default().to_owned())
        }

        fn id(&self) -> Uuid {
            assert_eq!(self.status, 201, "{}", self.json());
            self.json()["id"].as_str().unwrap().parse().unwrap()
        }

        fn is_placeholder(&self) -> bool {
            self.status == 200 && self.kind == "image/svg+xml" && self.cache == media::PRIVATE_CACHE && String::from_utf8_lossy(&self.body).contains(OOPS)
        }
    }

    fn visitor() -> Visitor {
        Visitor { ip: format!("2001:db8:{:x}:{:x}::1", rand::random::<u16>(), rand::random::<u16>()), cookie: None }
    }

    impl Site {
        async fn ask(&self, who: &mut Visitor, req: reqwest::RequestBuilder) -> Said {
            let mut req = req.header("x-forwarded-for", &who.ip);
            if let Some(cookie) = &who.cookie {
                req = req.header(header::COOKIE, cookie);
            }
            let res = req.send().await.unwrap();
            if let Some(cookie) = res.headers().get(header::SET_COOKIE) {
                who.cookie = Some(cookie.to_str().unwrap().split(';').next().unwrap().to_owned());
            }
            let text = |name| res.headers().get(name).map(|v: &HeaderValue| v.to_str().unwrap().to_owned()).unwrap_or_default();
            Said { status: res.status().as_u16(), kind: text(header::CONTENT_TYPE), cache: text(header::CACHE_CONTROL), body: res.bytes().await.unwrap().to_vec() }
        }

        async fn picture(&self, who: &mut Visitor, board: Option<&str>, bytes: Vec<u8>) -> Said {
            let named = board.map(|b| format!("?board={b}")).unwrap_or_default();
            self.ask(who, self.http.post(format!("{}/api/board-images{named}", self.base)).body(bytes)).await
        }

        async fn file(&self, who: &mut Visitor, board: Option<&str>, name: &str, bytes: Vec<u8>) -> Said {
            let named = board.map(|b| format!("&board={b}")).unwrap_or_default();
            self.ask(who, self.http.post(format!("{}/api/board-files?name={name}{named}", self.base)).body(bytes)).await
        }

        async fn open(&self, who: &mut Visitor, board: &str, body: Value) -> Said {
            self.ask(who, self.http.post(format!("{}/api/boards/{board}/threads", self.base)).json(&body)).await
        }

        async fn get(&self, path: &str) -> Said {
            self.ask(&mut visitor(), self.http.get(format!("{}{path}", self.base))).await
        }

        async fn switch(&self, board: &str, on: bool) {
            sqlx::query("UPDATE boards SET nsfw = $2 WHERE slug = $1").bind(board).bind(on).execute(&self.db).await.unwrap();
        }

        async fn stored(&self) -> (i64, usize) {
            (sqlx::query_scalar("SELECT count(*) FROM chat_images").fetch_one(&self.db).await.unwrap(), self.files.lock().unwrap().len())
        }
    }

    fn png() -> Vec<u8> {
        let mut out = Vec::new();
        let back: [u8; 3] = rand::random();
        image::DynamicImage::ImageRgb8(image::RgbImage::from_fn(400, 300, |x, y| image::Rgb([back[0], back[1] ^ (x / 8) as u8, back[2] ^ (y / 8) as u8])))
            .write_to(&mut std::io::Cursor::new(&mut out), image::ImageFormat::Png)
            .unwrap();
        out
    }

    async fn site() -> (Site, PgPool, String) {
        crate::boards::tests::board_keys();
        let shared = crate::auth::tests::test_db().await;
        let own = format!("board_nsfw_{}", &crate::github_gate::random_hex()[..16]);
        sqlx::query(&format!("CREATE DATABASE {own}")).execute(&shared).await.unwrap();
        let mut s = crate::test_state(shared.clone(), crate::shield::Config::from_vars(|_| None)).await;
        s.db = sqlx::postgres::PgPoolOptions::new().max_connections(5).connect_with(shared.connect_options().as_ref().clone().database(&own)).await.unwrap();
        crate::schema::ensure(&s.db).await.unwrap();
        let (files, store) = files().await;
        s.s3 = store;
        for (board, on) in [("openboard", true), ("calmboard", false)] {
            sqlx::query("INSERT INTO boards (slug, name, hue, slot_cap, bump_limit, post_max, position) VALUES ($1, $1, 1, 50, 50, 500, 1)").bind(board).execute(&s.db).await.unwrap();
            let off: bool = sqlx::query_scalar("SELECT NOT nsfw FROM boards WHERE slug = $1").bind(board).fetch_one(&s.db).await.unwrap();
            assert!(off, "a new board is off");
            sqlx::query("UPDATE boards SET nsfw = $2 WHERE slug = $1").bind(board).bind(on).execute(&s.db).await.unwrap();
        }
        let db = s.db.clone();
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        tokio::spawn(async move { axum::serve(listener, crate::router(s)).await.unwrap() });
        let http = reqwest::Client::builder().redirect(reqwest::redirect::Policy::none()).timeout(std::time::Duration::from_secs(60)).build().unwrap();
        (Site { base, http, db, files }, shared, own)
    }

    fn in_a_fresh_process(name: &str) -> bool {
        if std::env::var_os("NSFW_FRESH_PROCESS").is_some() {
            return true;
        }
        let run = std::process::Command::new(std::env::current_exe().unwrap())
            .args(["--exact", &format!("board_nsfw::tests::{name}"), "--ignored", "--nocapture"])
            .envs([("NSFW_FRESH_PROCESS", "1"), ("MODERATION_ENABLED", "true"), ("OPENAI_API_KEY", "private-key")])
            .output()
            .unwrap();
        let said = format!("{}{}", String::from_utf8_lossy(&run.stdout), String::from_utf8_lossy(&run.stderr));
        assert!(run.status.success() && said.contains("1 passed"), "{said}");
        false
    }

    async fn gone((site, shared, own): (Site, PgPool, String)) {
        site.db.close().await;
        sqlx::query(&format!("DROP DATABASE {own} WITH (FORCE)")).execute(&shared).await.unwrap();
    }

    const PLACES: [Option<&str>; 4] = [None, Some("nosuchboard"), Some("calmboard"), Some("openboard")];
    const MINORS: &str = "sexual/minors";

    #[tokio::test(flavor = "multi_thread")]
    #[ignore]
    async fn db_what_each_board_takes_at_the_upload() {
        if !in_a_fresh_process("db_what_each_board_takes_at_the_upload") {
            return;
        }
        let all = site().await;
        let site = &all.0;
        let still: fn() -> Vec<u8> = png;
        let moving: fn() -> Vec<u8> = || pictures::tests::gif(&[rand::random(), rand::random(), rand::random()], 60, 40);
        for what in ["clean", "sexual", "violence/graphic", MINORS, "down"] {
            moderate::tests::pretend(what).await;
            for board in PLACES {
                for bytes in [still(), moving()] {
                    let animated = moderate::is_animated(&bytes);
                    let case = format!("{what}, {board:?}, animated {animated}");
                    let before = site.stored().await;
                    let said = site.picture(&mut visitor(), board, bytes).await;
                    let flagged = matches!(what, "sexual" | "violence/graphic");
                    match what {
                        "clean" => assert!(said.status == 201 && said.json().get("cover").is_none(), "{case}"),
                        "down" => assert_eq!(said.status, 503, "{case}"),
                        MINORS => assert!(said.status == 422 && said.json().to_string().contains(moderate::REJECTED), "{case}: {}", said.json()),
                        _ if board == Some("openboard") => assert!(said.json()["cover"].as_str().is_some_and(|c| c.starts_with("data:image/webp;base64,")), "{case}: {}", said.json()),
                        _ => {
                            assert_eq!(said.refusal(), (422, moderate::NO_NSFW_CODE.into()), "{case}");
                            assert!(said.json().to_string().contains("no nsfw on this board"));
                        }
                    }
                    if said.status != 201 {
                        assert_eq!(site.stored().await, before, "nothing of it is stored: {case}");
                        continue;
                    }
                    let kept: (bool, bool, bool, bool) = sqlx::query_as("SELECT nsfw, graphic, moderated, cover IS NOT NULL FROM chat_images WHERE id = $1").bind(said.id()).fetch_one(&site.db).await.unwrap();
                    assert_eq!(kept, (what == "sexual", what == "violence/graphic", true, flagged), "{case}");
                }
            }
        }
        let bad: i64 = sqlx::query_scalar("SELECT count(*) FROM uploads WHERE status = 'rejected' AND kind = 'board_image' AND (categories->>'sexual/minors')::boolean").fetch_one(&site.db).await.unwrap();
        assert_eq!(bad, 2 * PLACES.len() as i64, "each one leaves its record");

        let known = png();
        moderate::tests::pretend(MINORS).await;
        assert_eq!(site.picture(&mut visitor(), Some("openboard"), known.clone()).await.status, 422);
        moderate::tests::pretend("clean").await;
        for board in PLACES {
            assert_eq!(site.picture(&mut visitor(), board, known.clone()).await.refusal(), (422, "image_refused".into()), "known as bad, {board:?}");
        }

        for what in ["sexual", MINORS] {
            moderate::tests::pretend(what).await;
            for board in PLACES {
                assert_eq!(site.file(&mut visitor(), board, "a.txt", b"some words".to_vec()).await.status, 422, "text stays strict, {what}, {board:?}");
            }
        }
        gone(all).await;
    }

    #[tokio::test(flavor = "multi_thread")]
    #[ignore]
    async fn db_a_video_follows_the_switch_like_a_picture() {
        if !crate::chat_videos::tests::have_ffmpeg() || !in_a_fresh_process("db_a_video_follows_the_switch_like_a_picture") {
            return;
        }
        let all = site().await;
        let site = &all.0;
        let clip = |seconds| crate::chat_videos::tests::clip(&crate::chat_videos::Scratch::new().unwrap(), seconds, false);
        for (seconds, what, board, want) in [
            (1, "sexual", "calmboard", (422, "no_nsfw")),
            (1, "violence/graphic", "calmboard", (422, "no_nsfw")),
            (1, "down", "openboard", (503, moderate::IMAGE_CHECKS_DOWN)),
            (1, MINORS, "calmboard", (422, moderate::REJECTED)),
            (3, MINORS, "openboard", (422, moderate::REJECTED)),
            (3, "sexual", "openboard", (422, "file_refused")),
            (3, "clean", "openboard", (422, "file_refused")),
        ] {
            moderate::tests::pretend(what).await;
            let before = site.stored().await;
            let said = site.file(&mut visitor(), Some(board), "a.mp4", clip(seconds)).await;
            assert_eq!(said.status, want.0, "{what} {board}: {}", said.json());
            assert!(said.json().to_string().contains(want.1), "{what} {board}: {}", said.json());
            assert_eq!(site.stored().await, before, "{what} {board}");
        }
        moderate::tests::pretend("sexual").await;
        let mut ann = visitor();
        let sent = site.file(&mut ann, Some("openboard"), "a.mp4", clip(2)).await;
        let (file, cover) = (sent.id(), sent.json()["cover"].clone());
        assert!(cover.as_str().is_some_and(|c| c.starts_with("data:image/webp;base64,")), "{}", sent.json());
        assert_eq!(site.open(&mut ann, "calmboard", json!({ "subject": "moved", "fileId": file })).await.refusal(), (422, "no_nsfw".into()));
        let made = site.open(&mut ann, "openboard", json!({ "subject": "clip", "fileId": file })).await;
        assert_eq!(made.status, 201, "{}", made.json());
        let post = made.json()["post"].clone();
        assert_eq!(post["file"]["cover"], cover);
        let (video, still) = (post["file"]["videoId"].as_str().unwrap().to_owned(), post["file"]["posterId"].as_str().unwrap().to_owned());
        let slug = made.json()["thread"]["slug"].as_str().unwrap().to_owned();
        let (video, still, by_file) = (format!("/api/chat-videos/{video}"), format!("/api/chat-images/{still}"), format!("/api/board-files/{file}"));

        for path in [&video, &still, &format!("{by_file}?poster=1")] {
            let said = site.get(path).await;
            assert!(said.status == 409 && said.json().to_string().contains("sensitive"), "{path} {}", said.status);
        }
        for path in [format!("{video}?show=1"), format!("{still}?show=1"), format!("{by_file}?poster=1&show=1")] {
            let said = site.get(&path).await;
            assert_eq!((said.status, said.cache.as_str()), (200, media::PRIVATE_CACHE), "{path}");
        }
        for (asked, goes) in [(by_file.clone(), video.clone()), (format!("{by_file}?show=1"), format!("{video}?show=1"))] {
            let res = site.http.get(format!("{}{asked}", site.base)).send().await.unwrap();
            assert_eq!((res.status().as_u16(), res.headers()[header::LOCATION].to_str().unwrap()), (307, goes.as_str()));
        }
        let card = |v: Value| v["threads"].as_array().unwrap().iter().find(|t| t["slug"] == json!(slug)).unwrap().clone();
        let listed = card(site.get("/api/boards/openboard/threads").await.json());
        assert_eq!((listed["thumbCover"].clone(), listed["video"].clone()), (cover.clone(), json!(true)));

        site.switch("openboard", false).await;
        for path in [still.clone(), format!("{still}?show=1"), format!("{still}?thumb=320"), format!("{by_file}?poster=1"), format!("{by_file}?poster=1&show=1")] {
            assert!(site.get(&path).await.is_placeholder(), "{path}");
        }
        for path in [video.clone(), format!("{video}?show=1")] {
            assert_eq!(site.get(&path).await.status, 403, "{path}");
        }
        let listed = card(site.get("/api/boards/openboard/threads").await.json());
        assert_eq!((listed.get("thumbCover"), listed["video"].clone()), (None, json!(false)));
        let op = site.get(&format!("/api/boards/openboard/threads/{slug}")).await.json()["thread"]["op"].clone();
        assert!(op["file"].get("cover").is_none() && op["file"].get("videoId").is_none(), "{}", op["file"]);

        site.switch("openboard", true).await;
        assert_eq!(site.get(&format!("{video}?show=1")).await.status, 200);
        let op = site.get(&format!("/api/boards/openboard/threads/{slug}")).await.json()["thread"]["op"].clone();
        assert!(op["file"]["cover"] == cover && op["file"].get("videoId").is_some(), "{}", op["file"]);
        gone(all).await;
    }

    #[tokio::test(flavor = "multi_thread")]
    #[ignore]
    async fn db_a_flagged_picture_follows_the_switch_of_its_board() {
        if !in_a_fresh_process("db_a_flagged_picture_follows_the_switch_of_its_board") {
            return;
        }
        let all = site().await;
        let site = &all.0;
        for what in ["sexual", "violence/graphic"] {
            moderate::tests::pretend(what).await;
            let mut ann = visitor();
            let sent = site.picture(&mut ann, Some("openboard"), png()).await;
            let (flagged, cover) = (sent.id(), sent.json()["cover"].clone());
            moderate::tests::pretend("clean").await;
            let clean = site.picture(&mut ann, Some("openboard"), png()).await.id();

            let calm = site.open(&mut ann, "calmboard", json!({ "subject": "moved", "imageIds": [flagged] })).await;
            assert_eq!(calm.refusal(), (422, "no_nsfw".into()), "another board");
            assert!(calm.json().to_string().contains(moderate::NO_NSFW));
            let made = site.open(&mut ann, "openboard", json!({ "subject": "here", "imageIds": [flagged, clean] })).await;
            assert_eq!(made.status, 201, "the same picture is still hers to post: {}", made.json());
            assert_eq!(made.json()["post"]["images"][0]["cover"], cover);
            assert!(made.json()["post"]["images"][1].get("cover").is_none());
            let slug = made.json()["thread"]["slug"].as_str().unwrap().to_owned();

            let calm = site.open(&mut visitor(), "calmboard", json!({ "subject": "x", "imageIds": [flagged] })).await;
            assert_eq!(calm.status, 403, "somebody else's");

            let (real, page) = (format!("/api/chat-images/{flagged}"), format!("/api/boards/openboard/threads/{slug}"));
            let listed = || async { site.get("/api/boards/openboard/threads").await.json()["threads"].as_array().unwrap().iter().find(|t| t["slug"] == json!(slug)).unwrap().clone() };
            for path in [real.clone(), format!("{real}?thumb=160"), format!("{real}?thumb=320"), format!("{real}?thumb=816")] {
                let said = site.get(&path).await;
                assert!(said.status == 409 && said.cache != media::CHAT_MEDIA_CACHE && said.json().to_string().contains("sensitive"), "{path}");
            }
            let shown = site.get(&format!("{real}?show=1")).await;
            assert_eq!((shown.status, shown.kind.as_str(), shown.cache.as_str()), (200, "image/webp", media::PRIVATE_CACHE));
            assert_eq!(listed().await["thumbCover"], cover);
            let feed = site.get("/api/feed").await.json();
            assert_eq!(feed["posts"][0]["images"][0]["cover"], cover);
            let gallery = site.get("/api/feed?with=pictures").await.json();
            let ids: Vec<Value> = gallery["posts"][0]["images"].as_array().unwrap().iter().map(|i| i["id"].clone()).collect();
            assert_eq!(ids, [json!(clean)], "the gallery leaves it out");

            site.switch("openboard", false).await;
            for path in [real.clone(), format!("{real}?show=1"), format!("{real}?thumb=160"), format!("{real}?thumb=320"), format!("{real}?thumb=816")] {
                let said = site.get(&path).await;
                assert!(said.is_placeholder(), "{path}: {} {}", said.status, said.kind);
                assert!(String::from_utf8_lossy(&said.body).contains("width=\"400\" height=\"300\""));
            }
            let op = site.get(&page).await.json()["thread"]["op"].clone();
            assert!(op["images"][0].get("cover").is_none() && op["images"][0]["aspect"] == json!(1.333), "{op}");
            assert!(listed().await.get("thumbCover").is_none());
            let plain = site.get(&format!("/api/chat-images/{clean}")).await;
            assert_eq!((plain.status, plain.cache.as_str()), (200, media::CHAT_MEDIA_CACHE), "a clean one is served as ever");

            site.switch("openboard", true).await;
            assert_eq!(site.get(&format!("{real}?show=1")).await.body, shown.body, "nothing was deleted");
            assert_eq!(site.get(&real).await.status, 409);
            assert_eq!(site.get(&page).await.json()["thread"]["op"]["images"][0]["cover"], cover);

            sqlx::query("UPDATE chat_images SET cover = NULL WHERE id = $1").bind(flagged).execute(&site.db).await.unwrap();
            assert_eq!(site.get(&page).await.json()["thread"]["op"]["images"][0]["cover"], json!(plain_cover!()), "flagged without a cover of its own");
            sqlx::query("UPDATE board_threads SET board_id = (SELECT id FROM boards WHERE slug = 'calmboard') WHERE slug = $1").bind(&slug).execute(&site.db).await.unwrap();
            assert!(site.get(&format!("{real}?show=1")).await.is_placeholder(), "its thread went to another board");
        }
        gone(all).await;
    }
}
