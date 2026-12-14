use axum::body::Body;
use axum::extract::{Request, State};
use axum::http::{header, HeaderMap, Method, StatusCode};
use axum::response::Response;

use crate::auth;
use crate::github;
use crate::{private, App, Refusal};

pub(crate) fn ready(app: &App) -> bool {
    !app.blog.base.is_empty() && !app.blog.token.is_empty()
}

#[derive(Clone)]
pub(crate) struct Client {
    pub base: String,
    pub token: String,
    http: reqwest::Client,
}

impl Client {
    pub fn from_env() -> Self {
        let base = std::env::var("BLOG_API_URL").unwrap_or_default();
        let token = std::env::var("BLOG_ADMIN_TOKEN").unwrap_or_default();
        Client {
            base: base.trim_end_matches('/').to_owned(),
            token,
            http: reqwest::Client::new(),
        }
    }
}

pub(crate) async fn proxy(State(app): State<App>, headers: HeaderMap, req: Request) -> Result<Response, Refusal> {
    if !ready(&app) {
        return Err(Refusal(StatusCode::SERVICE_UNAVAILABLE, "blog is not wired", "retry"));
    }
    let viewer = auth::signed_in_as(&app, &headers).await?;
    let grant = github::counted(&app, &headers, viewer.is_some()).await?;
    let can = viewer.as_ref().is_some_and(|a| a.edits()) || grant.is_some();
    if !can {
        return Err(Refusal(StatusCode::FORBIDDEN, "editing needed", "login"));
    }
    let author = match viewer.as_ref() {
        Some(a) => a.name.clone(),
        None => grant.as_ref().map(|g| g.actor()).unwrap_or_default(),
    };
    let (parts, body) = req.into_parts();
    let path = parts.uri.path();
    let tail = path.strip_prefix("/api/blog").unwrap_or("").trim_start_matches('/');
    let url = if tail.is_empty() {
        format!("{}/api/admin/posts", app.blog.base)
    } else {
        format!("{}/api/admin/{tail}", app.blog.base)
    };
    let query = parts.uri.query().map(|q| format!("?{q}")).unwrap_or_default();
    let url = format!("{url}{query}");
    let mut forward = app.blog.http.request(parts.method.clone(), &url);
    forward = forward.header("x-blog-admin-token", &app.blog.token);
    if !author.is_empty() {
        forward = forward.header("x-blog-author", &author);
    }
    if let Some(ct) = parts.headers.get(header::CONTENT_TYPE) {
        forward = forward.header(header::CONTENT_TYPE, ct);
    }
    let bytes = axum::body::to_bytes(body, 12 * 1024 * 1024).await.map_err(|_| Refusal(StatusCode::BAD_REQUEST, "body too big", "smaller"))?;
    if !bytes.is_empty() || parts.method == Method::PUT || parts.method == Method::POST {
        forward = forward.body(bytes);
    }
    let res = forward.send().await.map_err(|e| {
        log::warn!("blog proxy: {e}");
        Refusal(StatusCode::BAD_GATEWAY, "blog did not answer", "retry")
    })?;
    let status = res.status();
    let content_type = res.headers().get(header::CONTENT_TYPE).cloned();
    let mut out = Response::new(Body::from(res.bytes().await.unwrap_or_default()));
    *out.status_mut() = status;
    if let Some(ct) = content_type {
        out.headers_mut().insert(header::CONTENT_TYPE, ct);
    }
    Ok(private(out))
}