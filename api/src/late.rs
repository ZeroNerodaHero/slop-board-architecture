use std::convert::Infallible;
use std::future::Future;
use std::time::Duration;

use axum::body::{to_bytes, Body, Bytes};
use axum::http::{header, HeaderMap, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use futures_util::stream;
use serde_json::json;
use tokio::task::JoinError;

use crate::finish::{apart, while_here};
use crate::ApiError;

const ASKED: &str = "x-late-ok";
const LATE: &str = "x-late";
const SOON: Duration = Duration::from_secs(5);
const BEAT: Duration = Duration::from_secs(10);
const BIGGEST: usize = 32 * 1024 * 1024;
const STILL_HERE: Bytes = Bytes::from_static(b" ");

fn done(job: Result<Response, JoinError>) -> Response {
    job.unwrap_or_else(|e| {
        log::warn!("late answer: {e}");
        ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, "something broke, try again").into_response()
    })
}

async fn written(res: Response) -> Bytes {
    let (head, body) = res.into_parts();
    let (status, body) = match to_bytes(body, BIGGEST).await {
        Ok(body) => (head.status, body),
        Err(e) => {
            log::warn!("late answer: {e}");
            (StatusCode::INTERNAL_SERVER_ERROR, Bytes::new())
        }
    };
    let kind = head.headers.get(header::CONTENT_TYPE).and_then(|v| v.to_str().ok()).unwrap_or_default();
    let mut out = json!({ "status": status.as_u16(), "type": kind }).to_string().into_bytes();
    out.push(b'\n');
    out.extend_from_slice(&body);
    Bytes::from(out)
}

pub(crate) async fn answer(asked: &HeaderMap, head: HeaderMap, work: impl Future<Output = Response> + Send + 'static) -> Response {
    if !asked.contains_key(ASKED) {
        return work.await;
    }
    let (here, mut job) = apart(work);
    match while_here(tokio::time::timeout(SOON, &mut job)).await {
        Some(Ok(answered)) => return done(answered),
        None => {
            drop(here);
            return done(job.await);
        }
        Some(Err(_)) => {}
    }
    let beats = stream::once(async { Ok::<_, Infallible>(STILL_HERE) });
    let rest = stream::unfold(Some((here, job)), |waiting| async move {
        let (here, mut job) = waiting?;
        tokio::select! {
            biased;
            answered = &mut job => Some((Ok(written(done(answered)).await), None)),
            () = tokio::time::sleep(BEAT) => Some((Ok(STILL_HERE), Some((here, job)))),
        }
    });
    let mut res = Response::new(Body::from_stream(futures_util::StreamExt::chain(beats, rest)));
    *res.headers_mut() = head;
    let set = [
        (header::CONTENT_TYPE.as_str(), "application/octet-stream"),
        (header::X_CONTENT_TYPE_OPTIONS.as_str(), "nosniff"),
        (header::CACHE_CONTROL.as_str(), "private, no-store, no-transform"),
        (LATE, "1"),
    ];
    for (name, value) in set {
        res.headers_mut().insert(name, HeaderValue::from_static(value));
    }
    res
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::Json;
    use futures_util::StreamExt;

    fn asks() -> HeaderMap {
        HeaderMap::from_iter([(header::HeaderName::from_static(ASKED), HeaderValue::from_static("1"))])
    }

    async fn slow(secs: u64) -> Response {
        tokio::time::sleep(Duration::from_secs(secs)).await;
        (StatusCode::BAD_REQUEST, Json(json!({ "error": "video too long" }))).into_response()
    }

    #[tokio::test(start_paused = true)]
    async fn a_quick_answer_or_an_old_page_gets_the_plain_one() {
        let quick = answer(&asks(), HeaderMap::new(), slow(1)).await;
        assert_eq!((quick.status(), quick.headers().contains_key(LATE)), (StatusCode::BAD_REQUEST, false));
        let old = answer(&HeaderMap::new(), HeaderMap::new(), slow(200)).await;
        assert_eq!((old.status(), old.headers().contains_key(LATE)), (StatusCode::BAD_REQUEST, false));
    }

    #[tokio::test(start_paused = true)]
    async fn a_slow_answer_keeps_talking_and_ends_with_its_status() {
        let from = tokio::time::Instant::now();
        let cookie = HeaderMap::from_iter([(header::SET_COOKIE, HeaderValue::from_static("poster=1"))]);
        let late = answer(&asks(), cookie, slow(200)).await;
        assert_eq!((late.status(), from.elapsed()), (StatusCode::OK, SOON));
        assert_eq!((late.headers()[LATE].as_bytes(), late.headers()[header::SET_COOKIE].as_bytes()), (b"1".as_slice(), b"poster=1".as_slice()));
        assert_eq!(late.headers()[header::X_CONTENT_TYPE_OPTIONS], "nosniff", "chrome shows a page nothing of an answer whose kind it still guesses");
        let mut said = Vec::new();
        let mut heard = tokio::time::Instant::now();
        let mut parts = late.into_body().into_data_stream();
        while let Some(part) = parts.next().await {
            assert!(heard.elapsed() <= BEAT);
            heard = tokio::time::Instant::now();
            said.extend_from_slice(&part.unwrap());
        }
        assert_eq!(from.elapsed().as_secs(), 200);
        let said = String::from_utf8(said).unwrap();
        assert!(said.starts_with("  "), "{said}");
        assert_eq!(said.trim_start(), "{\"status\":400,\"type\":\"application/json\"}\n{\"error\":\"video too long\"}");
    }

    #[tokio::test(start_paused = true)]
    async fn a_visitor_who_leaves_a_slow_answer_is_noticed() {
        let (told, left) = tokio::sync::oneshot::channel();
        let late = answer(&asks(), HeaderMap::new(), async move {
            let caller = crate::finish::Caller::now();
            while !caller.left() {
                tokio::time::sleep(Duration::from_secs(1)).await;
            }
            let _ = told.send(());
            StatusCode::OK.into_response()
        })
        .await;
        drop(late);
        tokio::time::timeout(Duration::from_secs(5), left).await.expect("the work hears it").unwrap();
    }
}
