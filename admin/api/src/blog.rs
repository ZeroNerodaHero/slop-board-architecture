use std::time::Duration;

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

const BLOG_LIMIT: Duration = Duration::from_secs(30);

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
            http: reqwest::Client::builder().timeout(BLOG_LIMIT).build().expect("http client"),
        }
    }
}

fn passed(status: StatusCode) -> Result<StatusCode, Refusal> {
    if status == StatusCode::UNAUTHORIZED || status == StatusCode::FORBIDDEN {
        log::warn!("blog proxy: the blog refused BLOG_ADMIN_TOKEN with {status}");
        return Err(Refusal(StatusCode::BAD_GATEWAY, "the blog refused the admin key", "retry"));
    }
    Ok(status)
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
    let silent = |e: reqwest::Error| {
        log::warn!("blog proxy: {e}");
        Refusal(StatusCode::BAD_GATEWAY, "blog did not answer", "retry")
    };
    let res = forward.send().await.map_err(silent)?;
    let status = passed(res.status())?;
    let content_type = res.headers().get(header::CONTENT_TYPE).cloned();
    let mut out = Response::new(Body::from(res.bytes().await.map_err(silent)?));
    *out.status_mut() = status;
    if let Some(ct) = content_type {
        out.headers_mut().insert(header::CONTENT_TYPE, ct);
    }
    Ok(private(out))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::accounts::tests::{account_session, add, owner};
    use crate::accounts::Level;
    use axum::routing::any;

    #[test]
    fn an_upstream_refusal_is_not_passed_on_as_a_session_end() {
        assert_eq!(passed(StatusCode::FORBIDDEN).unwrap_err().0, StatusCode::BAD_GATEWAY);
        assert_eq!(passed(StatusCode::UNAUTHORIZED).unwrap_err().0, StatusCode::BAD_GATEWAY);
        assert_eq!(passed(StatusCode::BAD_REQUEST).unwrap(), StatusCode::BAD_REQUEST);
        assert_eq!(passed(StatusCode::OK).unwrap(), StatusCode::OK);
    }

    #[tokio::test]
    async fn a_wrong_blog_token_answers_bad_gateway() {
        let upstream = axum::Router::new().route("/{*rest}", any(|| async { StatusCode::FORBIDDEN }));
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move { axum::serve(listener, upstream).await.unwrap() });
        let (mut app, _dir) = crate::test_app();
        app.blog = Client { base: format!("http://{addr}"), token: "wrong".into(), http: reqwest::Client::new() };
        let billy = owner(&app).await;
        add(&app, &billy, "pl-blogger", Some("pl-blogger-password-1"), Level::Edit, Level::View).await.unwrap();
        let editor = account_session(&app, "pl-blogger", "pl-blogger-password-1").await.unwrap();
        let req = Request::builder().method("GET").uri("/api/blog/posts").body(Body::empty()).unwrap();
        assert_eq!(proxy(State(app), editor, req).await.unwrap_err().0, StatusCode::BAD_GATEWAY);
    }
    #[tokio::test]
    async fn an_answer_cut_off_or_never_sent_is_bad_gateway_not_an_empty_success() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        for said in ["HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: 500\r\n\r\n[{", ""] {
            let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
            let addr = listener.local_addr().unwrap();
            let upstream = tokio::spawn(async move {
                let (mut socket, _) = listener.accept().await.unwrap();
                let _ = socket.read(&mut [0u8; 4096]).await;
                if said.is_empty() {
                    std::future::pending::<()>().await;
                }
                socket.write_all(said.as_bytes()).await.unwrap();
            });
            let (mut app, dir) = crate::test_app();
            let http = reqwest::Client::builder().timeout(Duration::from_millis(500)).build().unwrap();
            app.blog = Client { base: format!("http://{addr}"), token: "right".into(), http };
            let billy = owner(&app).await;
            let req = Request::builder().method("GET").uri("/api/blog/posts").body(Body::empty()).unwrap();
            assert_eq!(proxy(State(app), billy, req).await.unwrap_err().0, StatusCode::BAD_GATEWAY, "{said:?}");
            upstream.abort();
            std::fs::remove_dir_all(dir).unwrap();
        }
    }
}
