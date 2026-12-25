use axum::extract::{Path, Query, State};
use axum::http::{header, HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Json;
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::json;
use sqlx::FromRow;
use sqlx::PgPool;
use uuid::Uuid;

use crate::md;
use crate::App;

#[derive(Clone, Serialize, FromRow)]
pub struct PostPublic {
    slug: String,
    title: String,
    description: String,
    body_html: String,
    #[serde(skip)]
    body_md: String,
    published_at: Option<DateTime<Utc>>,
    updated_at: DateTime<Utc>,
    author: String,
    tags: Vec<String>,
}

impl PostPublic {
    fn fresh(mut self) -> Self {
        self.body_html = md::render(&self.body_md);
        self
    }
}


#[derive(Clone, Serialize, FromRow)]
pub struct PostAdmin {
    id: Uuid,
    slug: String,
    title: String,
    description: String,
    body_md: String,
    published_at: Option<DateTime<Utc>>,
    updated_at: DateTime<Utc>,
    author: String,
    tags: Vec<String>,
}

#[derive(Deserialize)]
pub struct SaveBody {
    slug: Option<String>,
    title: String,
    description: Option<String>,
    body_md: Option<String>,
    tags: Option<Vec<String>>,
}

#[derive(Deserialize)]
pub struct PreviewBody {
    md: String,
}

#[derive(Deserialize)]
pub struct ListQuery {
    q: Option<String>,
}

pub async fn public_list(State(app): State<App>) -> Result<Response, ApiError> {
    let rows: Vec<PostPublic> = sqlx::query_as(
        "SELECT slug, title, description, body_html, body_md, published_at, updated_at, author, tags FROM blog_posts
         WHERE published_at IS NOT NULL AND published_at <= NOW()
         ORDER BY published_at DESC",
    )
    .fetch_all(&app.db)
    .await?;
    let rows: Vec<PostPublic> = rows.into_iter().map(PostPublic::fresh).collect();
    Ok(with_cache(Json(rows).into_response(), 60))
}

pub async fn public_one(State(app): State<App>, Path(slug): Path<String>) -> Result<Response, ApiError> {
    if slug.contains('\0') {
        return Err(ApiError::NotFound);
    }
    let row: Option<PostPublic> = sqlx::query_as(
        "SELECT slug, title, description, body_html, body_md, published_at, updated_at, author, tags FROM blog_posts
         WHERE slug = $1 AND published_at IS NOT NULL AND published_at <= NOW()",
    )
    .bind(slug.to_ascii_lowercase())
    .fetch_optional(&app.db)
    .await?;
    let Some(post) = row else {
        return Err(ApiError::NotFound);
    };
    Ok(with_cache(Json(post.fresh()).into_response(), 60))
}

pub async fn admin_list(State(app): State<App>, headers: HeaderMap, Query(q): Query<ListQuery>) -> Result<Json<Vec<PostAdmin>>, ApiError> {
    admin_auth(&app, &headers)?;
    let like = q.q.as_ref().map(|s| format!("%{}%", storable(s).trim().to_ascii_lowercase()));
    let rows: Vec<PostAdmin> = if let Some(like) = like.filter(|s| s.len() > 2) {
        sqlx::query_as(
            "SELECT id, slug, title, description, body_md, published_at, updated_at, author, tags FROM blog_posts
             WHERE lower(title) LIKE $1 OR lower(slug) LIKE $1 ORDER BY updated_at DESC",
        )
        .bind(like)
        .fetch_all(&app.db)
        .await?
    } else {
        sqlx::query_as(
            "SELECT id, slug, title, description, body_md, published_at, updated_at, author, tags FROM blog_posts
             ORDER BY updated_at DESC",
        )
        .fetch_all(&app.db)
        .await?
    };
    Ok(Json(rows))
}

pub async fn admin_one(State(app): State<App>, headers: HeaderMap, Path(id): Path<Uuid>) -> Result<Json<PostAdmin>, ApiError> {
    admin_auth(&app, &headers)?;
    load_admin(&app.db, id).await
}

pub async fn admin_create(State(app): State<App>, headers: HeaderMap, Json(body): Json<SaveBody>) -> Result<Json<PostAdmin>, ApiError> {
    let author = admin_auth(&app, &headers)?;
    let title = trim_field(&body.title, 200)?;
    let id = Uuid::new_v4();
    let slug = match body.slug.as_deref().filter(|s| !s.trim().is_empty()) {
        Some(typed) => typed_slug(typed)?,
        None => title_slug(&title, id),
    };
    let description = trim_opt(body.description.as_deref(), 500);
    let body_md = storable(&body.body_md.unwrap_or_default());
    let body_html = md::render(&body_md);
    let tags = clean_tags(body.tags.clone().unwrap_or_default());
    let made: PostAdmin = sqlx::query_as(
        "INSERT INTO blog_posts (id, slug, title, description, body_md, body_html, author, tags) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
         RETURNING id, slug, title, description, body_md, published_at, updated_at, author, tags",
    )
    .bind(id)
    .bind(&slug)
    .bind(&title)
    .bind(&description)
    .bind(&body_md)
    .bind(&body_html)
    .bind(&author)
    .bind(&tags)
    .fetch_one(&app.db)
    .await
    .map_err(|e| map_unique(e, slug))?;
    Ok(Json(made))
}

pub async fn admin_save(
    State(app): State<App>,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
    Json(body): Json<SaveBody>,
) -> Result<Json<PostAdmin>, ApiError> {
    admin_auth(&app, &headers)?;
    let row: PostAdmin = sqlx::query_as(
        "SELECT id, slug, title, description, body_md, published_at, updated_at, author, tags FROM blog_posts WHERE id=$1",
    )
    .bind(id)
    .fetch_optional(&app.db)
    .await?
    .ok_or(ApiError::NotFound)?;
    let title = if body.title.trim().is_empty() {
        row.title
    } else {
        trim_field(&body.title, 200)?
    };
    let slug = match body.slug.as_deref().filter(|s| !s.trim().is_empty()) {
        Some(typed) if typed != row.slug => typed_slug(typed)?,
        _ => row.slug,
    };
    let description = body.description.as_ref().map(|d| trim_opt(Some(d.as_str()), 500)).unwrap_or(row.description);
    let body_md = body.body_md.as_deref().map(storable).unwrap_or(row.body_md);
    let body_html = md::render(&body_md);
    let tags = body.tags.clone().map(clean_tags).unwrap_or(row.tags);
    let saved: Option<PostAdmin> = sqlx::query_as(
        "UPDATE blog_posts SET slug=$2, title=$3, description=$4, body_md=$5, body_html=$6, tags=$7, updated_at=NOW()
         WHERE id=$1
         RETURNING id, slug, title, description, body_md, published_at, updated_at, author, tags",
    )
    .bind(id)
    .bind(&slug)
    .bind(&title)
    .bind(&description)
    .bind(&body_md)
    .bind(&body_html)
    .bind(&tags)
    .fetch_optional(&app.db)
    .await
    .map_err(|e| map_unique(e, slug))?;
    saved.map(Json).ok_or(ApiError::NotFound)
}

pub async fn admin_publish(State(app): State<App>, headers: HeaderMap, Path(id): Path<Uuid>) -> Result<Json<PostAdmin>, ApiError> {
    admin_auth(&app, &headers)?;
    let row: Option<PostAdmin> = sqlx::query_as(
        "UPDATE blog_posts SET published_at=COALESCE(published_at, NOW()), updated_at=NOW() WHERE id=$1
         RETURNING id, slug, title, description, body_md, published_at, updated_at, author, tags",
    )
    .bind(id)
    .fetch_optional(&app.db)
    .await?;
    row.map(Json).ok_or(ApiError::NotFound)
}

pub async fn admin_unpublish(State(app): State<App>, headers: HeaderMap, Path(id): Path<Uuid>) -> Result<Json<PostAdmin>, ApiError> {
    admin_auth(&app, &headers)?;
    let row: Option<PostAdmin> = sqlx::query_as(
        "UPDATE blog_posts SET published_at=NULL, updated_at=NOW() WHERE id=$1
         RETURNING id, slug, title, description, body_md, published_at, updated_at, author, tags",
    )
    .bind(id)
    .fetch_optional(&app.db)
    .await?;
    row.map(Json).ok_or(ApiError::NotFound)
}

pub async fn admin_delete(State(app): State<App>, headers: HeaderMap, Path(id): Path<Uuid>) -> Result<StatusCode, ApiError> {
    admin_auth(&app, &headers)?;
    let n = sqlx::query("DELETE FROM blog_posts WHERE id=$1").bind(id).execute(&app.db).await?.rows_affected();
    if n == 0 {
        return Err(ApiError::NotFound);
    }
    Ok(StatusCode::NO_CONTENT)
}

pub async fn admin_preview(
    State(app): State<App>,
    headers: HeaderMap,
    Json(body): Json<PreviewBody>,
) -> Result<Json<serde_json::Value>, ApiError> {
    admin_auth(&app, &headers)?;
    Ok(Json(json!({ "html": md::render(&body.md) })))
}

async fn load_admin(db: &PgPool, id: Uuid) -> Result<Json<PostAdmin>, ApiError> {
    let row: Option<PostAdmin> = sqlx::query_as(
        "SELECT id, slug, title, description, body_md, published_at, updated_at, author, tags FROM blog_posts WHERE id=$1",
    )
    .bind(id)
    .fetch_optional(db)
    .await?;
    row.map(Json).ok_or(ApiError::NotFound)
}

fn admin_auth(app: &App, headers: &HeaderMap) -> Result<String, ApiError> {
    let token = headers
        .get("x-blog-admin-token")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("");
    if token.is_empty() || token != app.admin_token {
        return Err(ApiError::Forbidden);
    }
    Ok(headers
        .get("x-blog-author")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("admin")
        .to_owned())
}

fn clean_tags(raw: Vec<String>) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for tag in raw {
        let mut t = String::new();
        for ch in tag.trim().to_lowercase().chars() {
            if ch.is_ascii_alphanumeric() {
                t.push(ch);
            } else if (ch == '-' || ch == ' ' || ch == '_') && !t.ends_with('-') && !t.is_empty() {
                t.push('-');
            }
        }
        let t = t.trim_matches('-').chars().take(32).collect::<String>();
        let t = t.trim_matches('-').to_owned();
        if !t.is_empty() && !out.contains(&t) {
            out.push(t);
        }
        if out.len() >= 12 {
            break;
        }
    }
    out
}

fn slugify(raw: &str) -> String {
    let mut slug = String::new();
    let mut prev_hyphen = false;
    for ch in raw.trim().to_ascii_lowercase().chars() {
        if ch.is_ascii_alphanumeric() {
            slug.push(ch);
            prev_hyphen = false;
        } else if !prev_hyphen && !slug.is_empty() {
            slug.push('-');
            prev_hyphen = true;
        }
    }
    let cut: String = slug.chars().take(120).collect();
    cut.trim_matches('-').to_owned()
}

fn typed_slug(raw: &str) -> Result<String, ApiError> {
    let slug = slugify(raw);
    if slug.is_empty() {
        return Err(ApiError::Bad("slug needs letters or digits"));
    }
    Ok(slug)
}

fn title_slug(title: &str, id: Uuid) -> String {
    let slug = slugify(title);
    if slug.is_empty() {
        return format!("post-{}", &id.simple().to_string()[..8]);
    }
    slug
}

fn storable(s: &str) -> String {
    s.replace('\0', "")
}

fn trim_field(s: &str, max: usize) -> Result<String, ApiError> {
    let t = storable(s);
    let t = t.trim();
    if t.is_empty() {
        return Err(ApiError::Bad("title needed"));
    }
    Ok(t.chars().take(max).collect())
}

fn trim_opt(s: Option<&str>, max: usize) -> String {
    storable(s.unwrap_or("")).trim().chars().take(max).collect()
}

fn map_unique(e: sqlx::Error, slug: String) -> ApiError {
    if let sqlx::Error::Database(db) = &e {
        if db.code().as_deref() == Some("23505") {
            return ApiError::Bad("slug taken");
        }
    }
    log::error!("db: {e}");
    ApiError::Busy
}

fn with_cache(mut res: Response, secs: u64) -> Response {
    res.headers_mut().insert(
        header::CACHE_CONTROL,
        format!("public, max-age={secs}, s-maxage={secs}").parse().unwrap(),
    );
    res
}

#[derive(Debug)]
pub enum ApiError {
    NotFound,
    Forbidden,
    Bad(&'static str),
    Busy,
}

impl From<sqlx::Error> for ApiError {
    fn from(e: sqlx::Error) -> Self {
        log::error!("db: {e}");
        ApiError::Busy
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        match self {
            ApiError::NotFound => (StatusCode::NOT_FOUND, Json(json!({"error":"not found"}))).into_response(),
            ApiError::Forbidden => (StatusCode::FORBIDDEN, Json(json!({"error":"forbidden"}))).into_response(),
            ApiError::Bad(msg) => (StatusCode::BAD_REQUEST, Json(json!({"error": msg}))).into_response(),
            ApiError::Busy => (
                StatusCode::SERVICE_UNAVAILABLE,
                Json(json!({"error":"database busy"})),
            )
                .into_response(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn preview_renders_like_publishing_for_the_admin_only() {
        let md = "- one\n- two\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n> said\n\n<script>x</script>";
        let mut headers = HeaderMap::new();
        let refused = admin_preview(State(crate::test_app()), headers.clone(), Json(PreviewBody { md: md.into() })).await;
        assert!(matches!(refused, Err(ApiError::Forbidden)));
        headers.insert("x-blog-admin-token", "wrong".parse().unwrap());
        let refused = admin_preview(State(crate::test_app()), headers.clone(), Json(PreviewBody { md: md.into() })).await;
        assert!(matches!(refused, Err(ApiError::Forbidden)));
        headers.insert("x-blog-admin-token", "key".parse().unwrap());
        let Json(out) = admin_preview(State(crate::test_app()), headers, Json(PreviewBody { md: md.into() })).await.unwrap();
        let html = out["html"].as_str().unwrap();
        assert_eq!(html, md::render(md));
        assert!(html.contains("<ul>"));
        assert!(html.contains("<table>"));
        assert!(html.contains("<blockquote>"));
        assert!(!html.contains("<script"));
    }

    #[tokio::test]
    #[ignore]
    async fn a_write_never_needs_a_second_connection_to_answer() {
        use std::sync::atomic::{AtomicUsize, Ordering};
        use std::sync::Arc;
        let taken = Arc::new(AtomicUsize::new(0));
        let count = taken.clone();
        let mut app = crate::test_app();
        app.db = sqlx::postgres::PgPoolOptions::new()
            .max_connections(1)
            .before_acquire(move |_, _| {
                count.fetch_add(1, Ordering::SeqCst);
                Box::pin(async { Ok(true) })
            })
            .connect(&std::env::var("TEST_DATABASE_URL").unwrap())
            .await
            .unwrap();
        crate::schema::ensure(&app.db).await.unwrap();
        let mut headers = HeaderMap::new();
        headers.insert("x-blog-admin-token", "key".parse().unwrap());
        let words = |title: &str| Json(SaveBody { slug: None, title: title.into(), description: None, body_md: Some("# h\0i".into()), tags: Some(vec!["a".into()]) });
        let since = || taken.swap(0, Ordering::SeqCst);
        since();
        let title = format!("pl {}", Uuid::new_v4());
        let Json(made) = admin_create(State(app.clone()), headers.clone(), words(&title)).await.unwrap();
        assert_eq!((made.title.as_str(), made.body_md.as_str(), since()), (title.as_str(), "# hi", 1));
        let Json(live) = admin_publish(State(app.clone()), headers.clone(), Path(made.id)).await.unwrap();
        assert_eq!((live.published_at.is_some(), since()), (true, 1));
        let Json(saved) = admin_save(State(app.clone()), headers.clone(), Path(made.id), words("pl new")).await.unwrap();
        assert_eq!((saved.title.as_str(), saved.published_at, since()), ("pl new", live.published_at, 2));
        let Json(hidden) = admin_unpublish(State(app.clone()), headers.clone(), Path(made.id)).await.unwrap();
        assert_eq!((hidden.published_at, since()), (None, 1));
        let Json(read) = admin_one(State(app.clone()), headers.clone(), Path(made.id)).await.unwrap();
        assert_eq!(serde_json::to_value(&read).unwrap(), serde_json::to_value(&hidden).unwrap());
        assert_eq!(admin_delete(State(app.clone()), headers.clone(), Path(made.id)).await.unwrap(), StatusCode::NO_CONTENT);
        assert!(matches!(admin_publish(State(app.clone()), headers.clone(), Path(made.id)).await, Err(ApiError::NotFound)));
        assert!(matches!(admin_unpublish(State(app), headers, Path(made.id)).await, Err(ApiError::NotFound)));
    }

    #[test]
    fn readers_get_the_current_rendering_not_the_saved_one() {
        let body_md = "see [a & b](https://x.test/?a=1&b=2) and [top](#top)\n\n<kbd>k</kbd>";
        let stale = PostPublic {
            slug: "s".into(),
            title: "t".into(),
            description: String::new(),
            body_html: "<p>old broken output</p>".into(),
            body_md: body_md.into(),
            published_at: None,
            updated_at: Utc::now(),
            author: "a".into(),
            tags: vec![],
        };
        let post = stale.fresh();
        assert_eq!(post.body_html, md::render(body_md));
        assert!(!post.body_html.contains("old broken output"));
        let json = serde_json::to_value(&post).unwrap();
        assert_eq!(json["body_html"], md::render(body_md));
        assert!(json.get("body_md").is_none());
    }

    #[test]
    fn slugify_words() {
        assert_eq!(slugify("Hello World!"), "hello-world");
        assert_eq!(slugify("  "), "");
    }

    #[test]
    fn a_long_slug_stays_the_same_when_it_is_saved_again() {
        let long = format!("{} tail", "x".repeat(119));
        let slug = title_slug(&long, Uuid::nil());
        assert_eq!(slug, "x".repeat(119));
        assert_eq!(typed_slug(&slug).unwrap(), slug);
    }

    #[tokio::test]
    async fn an_address_no_post_can_have_is_not_found() {
        let got = public_one(State(crate::test_app()), Path("a\0b".into())).await;
        assert!(matches!(got, Err(ApiError::NotFound)));
    }

    #[test]
    fn text_the_database_refuses_is_cleaned() {
        assert_eq!(trim_field(" a\0b ", 200).unwrap(), "ab");
        assert!(matches!(trim_field("\0", 200), Err(ApiError::Bad("title needed"))));
        assert_eq!(trim_opt(Some("a\0b"), 500), "ab");
        assert_eq!(storable("one\0\ntwo"), "one\ntwo");
    }

    #[test]
    fn title_without_ascii_falls_back_to_id() {
        let id = Uuid::parse_str("0123abcd-4567-89ef-0123-456789abcdef").unwrap();
        assert_eq!(title_slug("🚀", id), "post-0123abcd");
        assert_eq!(title_slug("日本語", id), "post-0123abcd");
        assert_eq!(title_slug("Hello 世界", id), "hello");
    }

    #[test]
    fn typed_slug_without_letters_is_rejected() {
        assert!(matches!(typed_slug("!!!"), Err(ApiError::Bad("slug needs letters or digits"))));
        assert!(matches!(typed_slug("日本語"), Err(ApiError::Bad(_))));
        assert_eq!(typed_slug("My Post").unwrap(), "my-post");
    }
}