use std::collections::{HashMap, HashSet};

use axum::extract::{DefaultBodyLimit, Path, Request, State};
use axum::http::{header, HeaderMap, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::Router;
use serde_json::{json, Value};
use sqlx::PgConnection;
use uuid::Uuid;

use crate::arriving::Arriving;
use crate::boards::{self, coded};
use crate::chat::MAX_IMAGES;
use crate::chat_images::{self, MAX_SOURCE_BYTES};
use crate::chat_media_sweep::{finish, Claimed, UNPOSTED_SECS};
use crate::media::{self, Kind};
use crate::moderate::{self, UploadKind};
use crate::{auth, pictures, s3, ApiError, AppState};

const ADDED_PER_WINDOW: i64 = 60;
const READ_PER_WINDOW: i64 = 1200;
const WINDOW_SECS: i64 = 600;
const KEPT_BY_THE_BROWSER: &str = "private, max-age=600";
const OLD_ENOUGH: &str = "LEAST(created_at, now() - make_interval(secs => $1))";

type File = (Uuid, String);

pub(crate) fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/admin/news-images", post(upload))
        .route("/api/admin/news-images/{id}", get(show))
        .layer(DefaultBodyLimit::max(MAX_SOURCE_BYTES))
}

async fn upload(State(s): State<AppState>, headers: HeaderMap, req: Request) -> Result<Response, ApiError> {
    let mut file = Arriving(req);
    let actor = file.once(allowed(&s, &headers, "add", ADDED_PER_WINDOW)).await?;
    let (file, _place) = file.counted(&actor).await?;
    let body = boards::picture_sent("/api/admin/news-images", file).await?;
    let picture = boards::checked_picture(&s, UploadKind::NewsImage, None, None, body).await?;
    let Some((w, h)) = pictures::dimensions(&picture.bytes).and_then(chat_images::stored_size) else {
        return Err(coded(StatusCode::BAD_REQUEST, pictures::NOT_A_PICTURE, "not_a_picture"));
    };
    let id = boards::fresh_id();
    let key = chat_images::key_of(id, pictures::WEBP);
    s3::put(&s.s3, &key, &picture.bytes, pictures::WEBP).await.map_err(|_| ApiError::new(StatusCode::BAD_GATEWAY, "could not save the picture"))?;
    let saved = sqlx::query(
        "WITH made AS (
             INSERT INTO chat_images (id, mime, sha256, moderated, width, height, bytes) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id
         ) INSERT INTO site_news_images (image_id) SELECT id FROM made",
    )
    .bind(id)
    .bind(pictures::WEBP)
    .bind(&picture.sha)
    .bind(picture.passed.checked)
    .bind(w)
    .bind(h)
    .bind(chat_images::weight_of(picture.bytes.len()))
    .execute(&s.db)
    .await;
    if let Err(e) = saved {
        let _ = s3::delete(&s.s3, &key).await;
        return Err(e.into());
    }
    moderate::set_key(&s.db, picture.passed.row, &key).await;
    boards::audit("news.image", &actor, &format!("id={id} bytes={}", picture.bytes.len()));
    Ok(boards::private_json(StatusCode::CREATED, json!({ "id": id, "width": w, "height": h }), None))
}

async fn show(State(s): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>) -> Result<Response, ApiError> {
    allowed(&s, &headers, "read", READ_PER_WINDOW).await?;
    let mime: Option<String> = sqlx::query_scalar("SELECT i.mime FROM site_news_images p JOIN chat_images i ON i.id = p.image_id WHERE p.image_id = $1").bind(id).fetch_optional(&s.db).await?;
    let gone = || coded(StatusCode::NOT_FOUND, "no such picture", "not_found");
    let mime = mime.ok_or_else(gone)?;
    let bytes = s3::get(&s.s3, &chat_images::key_of(id, &mime)).await.map_err(|e| {
        log::warn!("news picture {id}: {e}");
        ApiError::new(StatusCode::BAD_GATEWAY, "could not load the picture")
    })?;
    let bytes = bytes.ok_or_else(gone)?;
    let mut out = HeaderMap::new();
    out.insert(header::CONTENT_TYPE, HeaderValue::from_str(&mime).unwrap_or(HeaderValue::from_static("application/octet-stream")));
    out.insert(header::X_CONTENT_TYPE_OPTIONS, HeaderValue::from_static("nosniff"));
    out.insert(header::CACHE_CONTROL, HeaderValue::from_static(KEPT_BY_THE_BROWSER));
    Ok((out, bytes).into_response())
}

async fn allowed(s: &AppState, headers: &HeaderMap, what: &str, most: i64) -> Result<String, ApiError> {
    let name = boards::admin_name(s, headers).await?;
    auth::limit(s, &format!("rl:news-images:{what}:{name}"), WINDOW_SECS, most, "slow down").await?;
    Ok(name)
}

pub(crate) async fn of_news(db: &sqlx::PgPool, news: &[Uuid]) -> Result<HashMap<Uuid, Vec<Value>>, sqlx::Error> {
    let rows: Vec<(Uuid, Uuid, i32, i32)> = sqlx::query_as(
        "SELECT p.news_id, i.id, i.width, i.height FROM site_news_images p JOIN chat_images i ON i.id = p.image_id
         WHERE p.news_id = ANY($1) AND i.width IS NOT NULL AND i.height IS NOT NULL AND NOT EXISTS (SELECT 1 FROM media_removed r WHERE r.id = i.id)
         ORDER BY p.news_id, p.position, p.image_id",
    )
    .bind(news)
    .fetch_all(db)
    .await?;
    let mut out: HashMap<Uuid, Vec<Value>> = HashMap::new();
    for (news, id, width, height) in rows {
        out.entry(news).or_default().push(json!({ "id": id, "src": format!("/api/chat-images/{id}"), "width": width, "height": height }));
    }
    Ok(out)
}

pub(crate) fn chosen(ids: &[Uuid]) -> Result<(), ApiError> {
    if ids.len() > MAX_IMAGES {
        return Err(coded(StatusCode::BAD_REQUEST, "10 pictures at most", "too_many_images"));
    }
    if ids.iter().collect::<HashSet<_>>().len() != ids.len() {
        return Err(coded(StatusCode::BAD_REQUEST, "one picture is there twice", "bad_images"));
    }
    Ok(())
}

pub(crate) async fn keep(tx: &mut PgConnection, news: Uuid, ids: &[Uuid]) -> Result<Vec<File>, ApiError> {
    let found: Vec<(Uuid, Option<Uuid>, bool)> = sqlx::query_as(
        "SELECT i.id, p.news_id, i.posted_at IS NOT NULL FROM chat_images i JOIN site_news_images p ON p.image_id = i.id
         WHERE i.id = ANY($1) AND NOT EXISTS (SELECT 1 FROM media_removed r WHERE r.id = i.id) ORDER BY i.id FOR UPDATE OF i",
    )
    .bind(ids)
    .fetch_all(&mut *tx)
    .await?;
    if found.len() != ids.len() || found.iter().any(|(_, on, kept)| on.is_none() && *kept) {
        return Err(coded(StatusCode::CONFLICT, "a picture is gone, add it again", "image_missing"));
    }
    if found.iter().any(|(_, on, _)| on.is_some_and(|on| on != news)) {
        return Err(coded(StatusCode::CONFLICT, "a picture is on another news", "image_used"));
    }
    let left_out: Vec<Uuid> = sqlx::query_scalar("SELECT image_id FROM site_news_images WHERE news_id = $1 AND image_id <> ALL($2)").bind(news).bind(ids).fetch_all(&mut *tx).await?;
    let gone = take_off(&mut *tx, &left_out).await?;
    sqlx::query("UPDATE site_news_images p SET news_id = $1, position = (o.n - 1)::smallint FROM unnest($2::uuid[]) WITH ORDINALITY AS o (id, n) WHERE p.image_id = o.id")
        .bind(news)
        .bind(ids)
        .execute(&mut *tx)
        .await?;
    sqlx::query("UPDATE chat_images SET posted_at = now() WHERE id = ANY($1) AND posted_at IS NULL").bind(ids).execute(&mut *tx).await?;
    Ok(gone)
}

pub(crate) async fn take_off_all(tx: &mut PgConnection, news: Uuid) -> Result<Vec<File>, sqlx::Error> {
    let ids = ids_of(&mut *tx, news).await?;
    take_off(tx, &ids).await
}

pub(crate) async fn ids_of(db: impl sqlx::PgExecutor<'_>, news: Uuid) -> Result<Vec<Uuid>, sqlx::Error> {
    sqlx::query_scalar("SELECT image_id FROM site_news_images WHERE news_id = $1").bind(news).fetch_all(db).await
}

async fn take_off(tx: &mut PgConnection, ids: &[Uuid]) -> Result<Vec<File>, sqlx::Error> {
    if ids.is_empty() {
        return Ok(Vec::new());
    }
    sqlx::query("UPDATE site_news_images SET news_id = NULL WHERE image_id = ANY($1)").bind(ids).execute(&mut *tx).await?;
    sqlx::query_as(&format!("UPDATE chat_images SET posted_at = NULL, created_at = {OLD_ENOUGH} WHERE id = ANY($2) RETURNING id, mime")).bind(UNPOSTED_SECS as f64).bind(ids).fetch_all(tx).await
}

pub(crate) async fn clean_up(s: &AppState, gone: Vec<File>) {
    if gone.is_empty() {
        return;
    }
    close(gone.iter().map(|(id, _)| *id));
    let store = &s.s3;
    let claimed = Claimed { images: gone, ..Claimed::default() };
    if let Err(e) = finish(&s.db, &claimed, &|key: String| async move { s3::delete(store, &key).await }).await {
        log::warn!("pictures of a news wait for the sweep: {e}");
    }
}

pub(crate) fn close(ids: impl IntoIterator<Item = Uuid>) {
    for id in ids {
        media::purge(Kind::Image, id);
    }
}

pub(crate) async fn let_go_of_deleted_news(db: &sqlx::PgPool) -> Result<Vec<Uuid>, sqlx::Error> {
    sqlx::query_scalar(&format!(
        "UPDATE chat_images SET posted_at = NULL, created_at = {OLD_ENOUGH} WHERE id IN (SELECT image_id FROM site_news_images WHERE news_id IS NULL) AND posted_at IS NOT NULL RETURNING id"
    ))
    .bind(UNPOSTED_SECS as f64)
    .fetch_all(db)
    .await
}

pub(crate) async fn sweep(s: &AppState) {
    match let_go_of_deleted_news(&s.db).await {
        Ok(ids) => close(ids),
        Err(e) => log::warn!("pictures of a deleted news wait for the next sweep: {e}"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::s3::tests::Bucket;
    use reqwest::Method;

    struct Desk {
        s: AppState,
        bucket: Bucket,
        base: String,
        http: reqwest::Client,
    }

    fn png(w: u32, h: u32) -> Vec<u8> {
        let shade = rand::random::<[u8; 3]>();
        let mut out = Vec::new();
        image::DynamicImage::ImageRgb8(image::RgbImage::from_pixel(w, h, image::Rgb(shade))).write_to(&mut std::io::Cursor::new(&mut out), image::ImageFormat::Png).unwrap();
        out
    }

    impl Desk {
        async fn open() -> Desk {
            let mut s = crate::test_state(crate::auth::tests::test_db().await, crate::shield::Config::from_vars(|_| None)).await;
            s.ops_token = Some("admin-test-token".into());
            let (bucket, store) = Bucket::open().await;
            s.s3 = store;
            let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
            let base = format!("http://{}", listener.local_addr().unwrap());
            let app = boards::routes().merge(chat_images::routes()).with_state(s.clone());
            tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
            Desk { s, bucket, base, http: reqwest::Client::builder().no_proxy().build().unwrap() }
        }

        fn asks(&self, method: Method, path: &str) -> reqwest::RequestBuilder {
            self.http.request(method, format!("{}{path}", self.base)).bearer_auth("admin-test-token").header("x-admin-actor", format!("pl-{}", rand::random::<u32>()))
        }

        async fn said(ask: reqwest::RequestBuilder) -> (u16, Value) {
            let res = ask.send().await.unwrap();
            (res.status().as_u16(), res.json().await.unwrap_or(Value::Null))
        }

        async fn sends(&self, bytes: Vec<u8>) -> (u16, Value) {
            Desk::said(self.asks(Method::POST, "/api/admin/news-images").body(bytes)).await
        }

        async fn adds(&self, w: u32, h: u32) -> Uuid {
            let (status, made) = self.sends(png(w, h)).await;
            assert_eq!((status, made["width"].as_u64(), made["height"].as_u64()), (201, Some(w.into()), Some(h.into())), "{made}");
            serde_json::from_value(made["id"].clone()).unwrap()
        }

        async fn writes(&self, publish: bool, images: &[Uuid]) -> Uuid {
            let (status, made) = Desk::said(self.asks(Method::POST, "/api/admin/news").json(&json!({ "slug": format!("pictures-{}", rand::random::<u32>()), "title": "pictures", "publish": publish, "images": images }))).await;
            assert_eq!(status, 201, "{made}");
            serde_json::from_value(made["id"].clone()).unwrap()
        }

        async fn edits(&self, news: Uuid, what: Value) -> (u16, Value) {
            Desk::said(self.asks(Method::PATCH, &format!("/api/admin/news/{news}")).json(&what)).await
        }

        async fn deletes(&self, news: Uuid) {
            assert_eq!(Desk::said(self.asks(Method::DELETE, &format!("/api/admin/news/{news}"))).await.0, 204);
        }

        async fn on(&self, news: Uuid) -> Vec<Uuid> {
            of_news(&self.s.db, &[news]).await.unwrap().remove(&news).unwrap_or_default().iter().map(|p| serde_json::from_value(p["id"].clone()).unwrap()).collect()
        }

        async fn public(&self, id: Uuid) -> u16 {
            self.http.get(format!("{}/api/chat-images/{id}", self.base)).send().await.unwrap().status().as_u16()
        }

        async fn old_version(&self, sql: &str, id: Uuid) {
            sqlx::query(sql).bind(id).execute(&self.s.db).await.unwrap();
        }

        async fn row(&self, id: Uuid) -> bool {
            sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM chat_images WHERE id = $1)").bind(id).fetch_one(&self.s.db).await.unwrap()
        }

        async fn swept(&self) -> HashSet<Uuid> {
            let mut tx = self.s.db.begin().await.unwrap();
            let (claimed, _) = crate::chat_media_sweep::claim(&mut tx, UNPOSTED_SECS, 100_000).await.unwrap();
            tx.rollback().await.unwrap();
            claimed.images.into_iter().map(|(id, _)| id).collect()
        }
    }

    #[test]
    fn ten_different_pictures_at_most() {
        let ids: Vec<Uuid> = (0..11).map(Uuid::from_u128).collect();
        assert!(chosen(&[]).is_ok());
        assert!(chosen(&ids[..10]).is_ok());
        assert_eq!(chosen(&ids).unwrap_err().status(), StatusCode::BAD_REQUEST);
        assert_eq!(chosen(&[ids[1], ids[2], ids[1]]).unwrap_err().status(), StatusCode::BAD_REQUEST);
    }

    #[tokio::test]
    #[ignore]
    async fn the_news_come_in_pages_and_the_old_answer_stays() {
        let d = Desk::open().await;
        let mine: Vec<Uuid> = {
            let mut made = Vec::new();
            for _ in 0..12 {
                made.insert(0, d.writes(true, &[]).await);
            }
            made
        };
        let read = async |query: &str| -> Value { d.http.get(format!("{}/api/news{query}", d.base)).send().await.unwrap().json().await.unwrap() };
        let ids = |answer: &Value| -> Vec<Uuid> { answer["posts"].as_array().unwrap().iter().map(|p| serde_json::from_value(p["id"].clone()).unwrap()).collect() };
        let of_mine = |all: Vec<Uuid>| -> Vec<Uuid> { all.into_iter().filter(|id| mine.contains(id)).collect() };

        let old = read("").await;
        assert_eq!(old.as_object().unwrap().keys().collect::<Vec<_>>(), ["posts"]);
        assert_eq!(of_mine(ids(&old)), mine);

        let mut seen = Vec::new();
        let mut query = "?limit=5".to_owned();
        loop {
            let page = read(&query).await;
            assert!(ids(&page).len() <= 5);
            seen.extend(ids(&page));
            if mine.iter().all(|id| seen.contains(id)) {
                break;
            }
            query = format!("?limit=5&before={}", page["next"].as_str().unwrap());
        }
        assert_eq!(of_mine(seen), mine, "each once, newest first");

        let far = mine[10];
        let slug = old["posts"].as_array().unwrap().iter().find(|p| p["id"] == json!(far)).unwrap()["slug"].as_str().unwrap().to_owned();
        for name in [far.to_string(), slug.clone()] {
            let page = read(&format!("?limit=2&at={name}")).await;
            assert_eq!((&page["at"], ids(&page).contains(&far), ids(&page).len() > 10), (&json!(far), true, true));
        }
        let gone = read("?limit=2&at=nobody-wrote-this").await;
        assert_eq!((&gone["at"], ids(&gone).len()), (&Value::Null, 2));

        let titles = read("?titles=true").await["titles"].as_array().unwrap().clone();
        let row = titles.iter().find(|t| t["id"] == json!(far)).unwrap();
        assert_eq!((&row["slug"], &row["title"], row["publishedAt"].is_i64(), row.get("body")), (&json!(slug), &json!("pictures"), true, None));
        assert_eq!(d.http.get(format!("{}/api/news?before=nonsense", d.base)).send().await.unwrap().status(), 400);
        for id in mine {
            d.deletes(id).await;
        }
    }

    #[tokio::test]
    #[ignore]
    async fn pictures_keep_their_order_and_an_edit_without_them_leaves_them() {
        let d = Desk::open().await;
        let (a, b, c) = (d.adds(40, 30).await, d.adds(30, 40).await, d.adds(90, 10).await);
        let weight: Option<i32> = sqlx::query_scalar("SELECT bytes FROM chat_images WHERE id = $1").bind(a).fetch_one(&d.s.db).await.unwrap();
        assert!(weight.is_some_and(|bytes| bytes > 0), "{weight:?}");
        let news = d.writes(true, &[a, b]).await;
        assert_eq!(d.on(news).await, [a, b]);
        assert_eq!(d.edits(news, json!({ "title": "other words" })).await.0, 204);
        assert_eq!(d.on(news).await, [a, b], "an edit without the field leaves them");
        assert_eq!(d.edits(news, json!({ "images": [c, b, a] })).await.0, 204);
        assert_eq!(d.on(news).await, [c, b, a]);
        let list: Value = d.http.get(format!("{}/api/news", d.base)).send().await.unwrap().json().await.unwrap();
        let post = list["posts"].as_array().unwrap().iter().find(|p| p["id"] == json!(news)).unwrap().clone();
        assert_eq!(post["images"][0], json!({ "id": c, "src": format!("/api/chat-images/{c}"), "width": 90, "height": 10 }));
        let one: Value = d.http.get(format!("{}/api/news/{news}", d.base)).send().await.unwrap().json().await.unwrap();
        assert_eq!(one["post"]["images"], post["images"]);
        let (_, all) = Desk::said(d.asks(Method::GET, "/api/admin/news")).await;
        assert_eq!(all["rows"].as_array().unwrap().iter().find(|p| p["id"] == json!(news)).unwrap()["images"], post["images"]);

        assert_eq!(d.edits(news, json!({ "images": [c, a] })).await.0, 204);
        assert_eq!(d.on(news).await, [c, a]);
        assert_eq!((d.public(b).await, d.row(b).await, d.bucket.holds(b)), (404, false, false), "a removed picture is gone with its file");
        assert_eq!(d.edits(news, json!({ "images": [] })).await.0, 204);
        assert!(d.on(news).await.is_empty());
        d.deletes(news).await;
        let plain = d.writes(false, &[]).await;
        assert!(d.on(plain).await.is_empty());
        d.deletes(plain).await;
    }

    #[tokio::test]
    #[ignore]
    async fn a_picture_is_public_only_while_a_published_news_has_it() {
        let d = Desk::open().await;
        let (a, b) = (d.adds(40, 30).await, d.adds(30, 40).await);
        let staff = |id: Uuid| d.asks(Method::GET, &format!("/api/admin/news-images/{id}")).send();
        assert_eq!(d.public(a).await, 401, "never saved");
        assert_eq!(staff(a).await.unwrap().status(), 200);
        assert_eq!(d.http.get(format!("{}/api/admin/news-images/{a}", d.base)).send().await.unwrap().status(), 403);
        let news = d.writes(false, &[a, b]).await;
        assert_eq!((d.public(a).await, d.public(b).await), (401, 401), "a draft");
        assert_eq!(staff(a).await.unwrap().headers()[header::CACHE_CONTROL.as_str()], KEPT_BY_THE_BROWSER);
        assert_eq!(d.edits(news, json!({ "publish": true })).await.0, 204);
        assert_eq!((d.public(a).await, d.public(b).await), (200, 200), "published");
        assert_eq!(d.edits(news, json!({ "publish": false })).await.0, 204);
        assert_eq!((d.public(a).await, d.public(b).await), (401, 401), "taken back");
        assert_eq!(d.on(news).await, [a, b]);
        assert_eq!(d.edits(news, json!({ "publish": true })).await.0, 204);
        d.deletes(news).await;
        for id in [a, b] {
            assert_eq!((d.public(id).await, d.row(id).await, d.bucket.holds(id)), (404, false, false), "deleted with its news");
            assert_eq!(staff(id).await.unwrap().status(), 404);
        }
    }

    #[tokio::test]
    #[ignore]
    async fn only_an_admin_adds_a_real_picture_of_a_fair_size() {
        let d = Desk::open().await;
        assert_eq!(d.http.post(format!("{}/api/admin/news-images", d.base)).body(png(4, 4)).send().await.unwrap().status(), 403);
        assert_eq!(d.http.post(format!("{}/api/admin/news-images", d.base)).bearer_auth("nope").body(png(4, 4)).send().await.unwrap().status(), 403);
        for (sent, status) in [(b"just words".to_vec(), 400), (Vec::new(), 400), (vec![0; MAX_SOURCE_BYTES + 1], 413)] {
            let (got, why) = d.sends(sent).await;
            assert_eq!(got, status);
            assert!(why["error"].as_str().is_some_and(|e| !e.is_empty()), "{why}");
        }
        let bad = png(33, 44);
        let stored = boards::checked_picture(&d.s, UploadKind::NewsImage, None, None, bad.clone().into()).await.unwrap();
        sqlx::query("INSERT INTO uploads (kind, sha256, bytes, mime, categories, status) VALUES ('shield_image', $1, 1, 'image/webp', '{}', 'rejected')").bind(&stored.sha).execute(&d.s.db).await.unwrap();
        assert_eq!(d.sends(bad).await, (422, json!({ "code": "image_refused", "error": "image was refused" })));
        sqlx::query("DELETE FROM uploads WHERE sha256 = $1").bind(&stored.sha).execute(&d.s.db).await.unwrap();
    }

    #[tokio::test]
    #[ignore]
    async fn a_news_takes_only_pictures_that_are_free() {
        let d = Desk::open().await;
        let (mine, other) = (d.adds(8, 8).await, d.adds(8, 8).await);
        let news = d.writes(true, &[mine]).await;
        let second = d.writes(true, &[other]).await;
        for (images, code) in [(json!([mine, other]), "image_used"), (json!([mine, Uuid::from_u128(rand::random())]), "image_missing"), (json!([mine, mine]), "bad_images")] {
            assert_eq!(d.edits(news, json!({ "title": "never kept", "images": images })).await.1["code"], code);
        }
        let chat: Uuid = sqlx::query_scalar("INSERT INTO chat_images (id, mime, width, height) VALUES (gen_random_uuid(), 'image/webp', 9, 9) RETURNING id").fetch_one(&d.s.db).await.unwrap();
        assert_eq!(d.edits(news, json!({ "images": [chat] })).await.1["code"], "image_missing", "a picture of a chat is not a picture of a news");
        let title: String = sqlx::query_scalar("SELECT title FROM site_news WHERE id = $1").bind(news).fetch_one(&d.s.db).await.unwrap();
        assert_eq!((title.as_str(), d.on(news).await), ("pictures", vec![mine]));
        sqlx::query("DELETE FROM chat_images WHERE id = $1").bind(chat).execute(&d.s.db).await.unwrap();
        d.deletes(news).await;
        d.deletes(second).await;
    }

    #[tokio::test]
    #[ignore]
    async fn news_pictures_are_not_listed_as_uploads_to_boards() {
        let d = Desk::open().await;
        let kept = d.adds(8, 8).await;
        let news = d.writes(true, &[kept]).await;
        let (_, uploads) = Desk::said(d.asks(Method::GET, "/api/admin/board-uploads")).await;
        assert!(uploads["rows"].as_array().unwrap().iter().all(|u| u["id"] != json!(kept)));
        d.deletes(news).await;
    }

    #[tokio::test]
    #[ignore]
    async fn the_sweep_takes_only_pictures_no_news_keeps() {
        let d = Desk::open().await;
        let (saved, draft, unsaved, lost) = (d.adds(8, 8).await, d.adds(8, 8).await, d.adds(8, 8).await, d.adds(8, 8).await);
        let news = d.writes(true, &[saved]).await;
        let hidden = d.writes(false, &[draft]).await;
        let gone = d.writes(true, &[lost]).await;
        assert!(d.swept().await.is_disjoint(&HashSet::from([saved, draft, unsaved, lost])), "a fresh one waits for its news");
        for id in [saved, draft, unsaved, lost] {
            d.old_version("UPDATE chat_images SET created_at = now() - interval '9 days' WHERE id = $1", id).await;
        }
        let swept = d.swept().await;
        assert_eq!([saved, draft, unsaved, lost].map(|id| swept.contains(&id)), [false, false, true, false]);

        d.old_version("UPDATE site_news SET title = 'edited by the version before' WHERE id = $1", news).await;
        assert_eq!(d.on(news).await, [saved]);
        d.old_version("UPDATE site_news SET published_at = NULL WHERE id = $1", news).await;
        assert_eq!(d.public(saved).await, 401, "taken back by the version before");
        d.old_version("DELETE FROM site_news WHERE id = $1", gone).await;
        assert_eq!(d.public(lost).await, 401, "its news was deleted by the version before");
        assert!(let_go_of_deleted_news(&d.s.db).await.unwrap().contains(&lost));
        let swept = d.swept().await;
        assert_eq!([saved, draft, unsaved, lost].map(|id| swept.contains(&id)), [false, false, true, true]);
        d.deletes(news).await;
        d.deletes(hidden).await;
        sqlx::query("DELETE FROM chat_images WHERE id = ANY($1)").bind(vec![unsaved, lost]).execute(&d.s.db).await.unwrap();
    }
}
