use std::collections::HashMap;
use std::net::IpAddr;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use axum::extract::{MatchedPath, Request, State};
use axum::http::{header, HeaderValue, StatusCode};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use axum::Json;

const WINDOW: Duration = Duration::from_secs(60);

fn bucket(path: &str) -> (&'static str, u32) {
    match path {
        "/ws" => ("/ws", 60),
        _ => ("other", 600),
    }
}

type Counts = HashMap<(IpAddr, &'static str), (Instant, u32)>;

#[derive(Clone, Default)]
pub(crate) struct Limits(Arc<Mutex<Counts>>);

impl Limits {
    fn hit(&self, ip: IpAddr, route: &'static str, max: u32, now: Instant) -> Result<(), u64> {
        let mut m = self.0.lock().unwrap_or_else(|e| e.into_inner());
        if m.len() > 10_000 {
            m.retain(|_, (start, _)| now.duration_since(*start) < WINDOW);
        }
        let e = m.entry((ip, route)).or_insert((now, 0));
        if now.duration_since(e.0) >= WINDOW {
            *e = (now, 0);
        }
        e.1 += 1;
        if e.1 > max {
            return Err(WINDOW.saturating_sub(now.duration_since(e.0)).as_secs().max(1));
        }
        Ok(())
    }
}

fn enabled() -> bool {
    static ON: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
    *ON.get_or_init(|| !std::env::var("RATE_LIMITS").is_ok_and(|v| v.trim().eq_ignore_ascii_case("off")))
}

pub(crate) async fn layer(State(l): State<Limits>, req: Request, next: Next) -> Response {
    if !enabled() {
        return next.run(req).await;
    }
    let Some(ip) = crate::forwarded_ip(req.headers()) else { return next.run(req).await };
    let (route, max) = bucket(req.extensions().get::<MatchedPath>().map(|p| p.as_str()).unwrap_or(""));
    if let Err(left) = l.hit(ip, route, max, Instant::now()) {
        let mut res = (StatusCode::TOO_MANY_REQUESTS, Json(serde_json::json!({ "error": format!("too many requests. try again in {left}s") }))).into_response();
        res.headers_mut().insert(header::RETRY_AFTER, HeaderValue::from(left));
        return res;
    }
    next.run(req).await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ip(last: u8) -> IpAddr {
        IpAddr::from([1, 2, 3, last])
    }

    #[test]
    fn past_the_count_waits_out_the_minute() {
        let l = Limits::default();
        let now = Instant::now();
        for _ in 0..60 {
            assert!(l.hit(ip(4), "/ws", 60, now).is_ok());
        }
        assert_eq!(l.hit(ip(4), "/ws", 60, now + Duration::from_secs(15)), Err(45));
        assert!(l.hit(ip(4), "other", 600, now).is_ok());
        assert!(l.hit(ip(8), "/ws", 60, now).is_ok());
        assert!(l.hit(ip(4), "/ws", 60, now + WINDOW).is_ok());
    }

    #[test]
    fn the_counts() {
        assert_eq!(bucket("/ws"), ("/ws", 60));
        assert_eq!(bucket("/health"), ("other", 600));
    }
}
