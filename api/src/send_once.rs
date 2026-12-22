use std::convert::Infallible;
use std::future::Future;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use axum::http::{HeaderMap, StatusCode};
use redis::AsyncCommands;
use serde_json::Value;
use uuid::Uuid;

use crate::timings::Redis;
use crate::ApiError;

pub(crate) const BUSY: &str = "busy";
pub(crate) const BUSY_SECS: u64 = 60;
const KEPT_SECS: u64 = 24 * 60 * 60;
const WAIT: Duration = Duration::from_secs(10);
const POLL: Duration = Duration::from_millis(100);
const MAX_KEY_CHARS: usize = 80;
const BAD_KEY: &str = "bad idempotency key";
const LET_GO: &str = "if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end return 0";

#[derive(Debug, PartialEq, Eq)]
pub(crate) enum Broke {
    Busy,
    Crashed,
}

impl From<Broke> for ApiError {
    fn from(broke: Broke) -> Self {
        match broke {
            Broke::Busy => ApiError::new(StatusCode::TOO_MANY_REQUESTS, "slow down").retry_after(1),
            Broke::Crashed => ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, "database error"),
        }
    }
}

pub(crate) fn clean(raw: Option<&str>) -> Result<Option<&str>, &'static str> {
    match raw.map(str::trim).filter(|raw| !raw.is_empty()) {
        None => Ok(None),
        Some(raw) if raw.len() <= MAX_KEY_CHARS && raw.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-') => Ok(Some(raw)),
        Some(_) => Err(BAD_KEY),
    }
}

pub(crate) fn header(headers: &HeaderMap) -> Result<Option<String>, ApiError> {
    let raw = headers.get("idempotency-key").and_then(|v| v.to_str().ok());
    let key = clean(raw).map_err(|why| ApiError::new(StatusCode::BAD_REQUEST, why).code("bad_idempotency_key"))?;
    Ok(key.map(str::to_owned))
}

pub(crate) fn key_of(sender: Option<Uuid>, kind: &str, key: Option<&str>) -> Option<String> {
    sender.zip(key).map(|(sender, key)| format!("sent:{sender}:{kind}:{key}"))
}

#[derive(Clone, Default)]
pub(crate) struct Saved {
    at: Option<(Redis, String)>,
    made: Arc<Mutex<Option<String>>>,
}

impl Saved {
    pub(crate) async fn keep(&self, made: &Value) {
        let Some((redis, key)) = &self.at else { return };
        let made = made.to_string();
        *self.made.lock().unwrap_or_else(|e| e.into_inner()) = Some(made.clone());
        store(redis, key, &made).await;
    }

    fn made(&self) -> Option<String> {
        self.made.lock().unwrap_or_else(|e| e.into_inner()).clone()
    }
}

pub(crate) async fn once<T, E, F, G, W, H>(redis: &Redis, key: Option<String>, find: F, write: W) -> Result<T, E>
where
    T: Send + 'static,
    E: From<Broke> + Send + 'static,
    F: Fn(Value) -> G + Send + Sync + 'static,
    G: Future<Output = Result<Option<T>, E>> + Send,
    W: FnOnce(Saved) -> H,
    H: Future<Output = Result<T, E>> + Send + 'static,
{
    once_in(BUSY_SECS, redis, key, find, write).await
}

pub(crate) async fn once_in<T, E, F, G, W, H>(busy_secs: u64, redis: &Redis, key: Option<String>, find: F, write: W) -> Result<T, E>
where
    T: Send + 'static,
    E: From<Broke> + Send + 'static,
    F: Fn(Value) -> G + Send + Sync + 'static,
    G: Future<Output = Result<Option<T>, E>> + Send,
    W: FnOnce(Saved) -> H,
    H: Future<Output = Result<T, E>> + Send + 'static,
{
    let Some(key) = key else { return write(Saved::default()).await };
    let redis = redis.clone();
    let saved = Saved { at: Some((redis.clone(), key.clone())), made: Arc::default() };
    let write = write(saved.clone());
    let run = tokio::spawn(async move {
        while let Some(held) = claim(&redis, &key, busy_secs).await? {
            if let Some(found) = find(serde_json::from_str(&held).unwrap_or_default()).await? {
                return Ok(found);
            }
            let_go(&redis, &key, &held).await;
        }
        let done = tokio::select! {
            done = tokio::spawn(write) => done.unwrap_or_else(|e| Err(crashed(e).into())),
            never = renew(&redis, &key, busy_secs) => match never {},
        };
        settle(&redis, &key, saved.made()).await;
        done
    });
    run.await.unwrap_or_else(|e| Err(crashed(e).into()))
}

fn crashed(e: tokio::task::JoinError) -> Broke {
    log::error!("send: {e}");
    Broke::Crashed
}

async fn claim(redis: &Redis, key: &str, busy_secs: u64) -> Result<Option<String>, Broke> {
    let mut r = redis.clone();
    let until = Instant::now() + WAIT;
    loop {
        let claimed: Result<Option<String>, _> = redis::cmd("SET").arg(key).arg(BUSY).arg("NX").arg("EX").arg(busy_secs).query_async(&mut r).await;
        match claimed {
            Ok(None) => {}
            Ok(Some(_)) => return Ok(None),
            Err(e) => {
                log::warn!("send key not claimed: {e}");
                return Ok(None);
            }
        }
        let held: Option<String> = r.get(key).await.unwrap_or(None);
        if let Some(held) = held.filter(|held| held != BUSY) {
            return Ok(Some(held));
        }
        if Instant::now() >= until {
            return Err(Broke::Busy);
        }
        tokio::time::sleep(POLL).await;
    }
}

async fn renew(redis: &Redis, key: &str, busy_secs: u64) -> Infallible {
    let mut r = redis.clone();
    loop {
        tokio::time::sleep(Duration::from_secs(busy_secs) / 3).await;
        let renewed: Result<(), _> = redis::cmd("EXPIRE").arg(key).arg(busy_secs).arg("GT").query_async(&mut r).await;
        if let Err(e) = renewed {
            log::warn!("send key not renewed: {e}");
        }
    }
}

async fn let_go(redis: &Redis, key: &str, held: &str) {
    let gone: Result<i64, _> = redis::cmd("EVAL").arg(LET_GO).arg(1).arg(key).arg(held).query_async(&mut redis.clone()).await;
    if let Err(e) = gone {
        log::warn!("send key not let go: {e}");
    }
}

async fn settle(redis: &Redis, key: &str, made: Option<String>) {
    match made {
        Some(made) => {
            let held: Result<Option<String>, _> = redis.clone().get(key).await;
            if !matches!(held, Ok(Some(held)) if held == made) {
                store(redis, key, &made).await;
            }
        }
        None => let_go(redis, key, BUSY).await,
    }
}

async fn store(redis: &Redis, key: &str, made: &str) {
    let kept: Result<(), _> = redis.clone().set_ex(key, made, KEPT_SECS).await;
    if let Err(e) = kept {
        log::warn!("send key not kept: {e}");
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::sync::atomic::{AtomicUsize, Ordering};

    async fn redis() -> Redis {
        crate::connect_redis(&std::env::var("REDIS_URL").unwrap_or_else(|_| "redis://127.0.0.1:6379/15".into())).await
    }

    fn fresh() -> Option<String> {
        key_of(Some(Uuid::from_u128(rand::random())), "test", Some("k"))
    }

    async fn find(made: Value) -> Result<Option<Value>, ApiError> {
        Ok(Some(made).filter(|made| made != "gone"))
    }

    #[test]
    fn a_key_is_short_and_plain_or_refused() {
        assert_eq!(clean(None), Ok(None));
        assert_eq!(clean(Some("  ")), Ok(None));
        assert_eq!(clean(Some(" a-1 ")), Ok(Some("a-1")));
        for bad in ["a b", "a:b", "é", &"a".repeat(81)] {
            assert_eq!(clean(Some(bad)), Err(BAD_KEY), "{bad}");
        }
        let (ann, bob) = (Some(Uuid::from_u128(1)), Some(Uuid::from_u128(2)));
        assert_ne!(key_of(ann, "dm", Some("k")), key_of(bob, "dm", Some("k")));
        assert_ne!(key_of(ann, "dm", Some("k")), key_of(ann, "chat", Some("k")));
        assert_eq!((key_of(None, "dm", Some("k")), key_of(ann, "dm", None)), (None, None), "nobody signed in, or an old page");
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore]
    async fn send_once_a_claim_lasts_as_long_as_its_write() {
        let (redis, key, writes) = (redis().await, fresh(), Arc::new(AtomicUsize::new(0)));
        let send = || {
            let writes = writes.clone();
            once_in(1, &redis, key.clone(), find, move |saved| async move {
                let n = writes.fetch_add(1, Ordering::SeqCst);
                tokio::time::sleep(Duration::from_millis(2500)).await;
                saved.keep(&json!(n)).await;
                Ok::<_, ApiError>(json!(n))
            })
        };
        let later = async {
            tokio::time::sleep(Duration::from_millis(1800)).await;
            send().await
        };
        let (first, second) = tokio::join!(send(), later);
        assert_eq!((first.ok(), second.ok()), (Some(json!(0)), Some(json!(0))));
        assert_eq!(writes.load(Ordering::SeqCst), 1);
    }

    #[tokio::test]
    #[ignore]
    async fn send_once_an_error_after_the_save_keeps_the_key_and_one_before_frees_it() {
        let redis = redis().await;
        for (kept, writes_wanted) in [(true, 1), (false, 2)] {
            for panics in [false, true] {
                let (key, writes) = (fresh(), Arc::new(AtomicUsize::new(0)));
                let send = || {
                    let writes = writes.clone();
                    once(&redis, key.clone(), find, move |saved| async move {
                        let n = writes.fetch_add(1, Ordering::SeqCst);
                        if kept {
                            saved.keep(&json!("line")).await;
                        }
                        assert!(!panics || n > 0, "the write broke");
                        if n == 0 {
                            return Err(ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, "database error"));
                        }
                        Ok(json!("line"))
                    })
                };
                assert_eq!(send().await.err().map(|e| e.status()), Some(StatusCode::INTERNAL_SERVER_ERROR));
                assert_eq!(send().await.ok(), Some(json!("line")));
                assert_eq!(writes.load(Ordering::SeqCst), writes_wanted, "saved first: {kept}, panics: {panics}");
            }
        }
    }

    #[tokio::test]
    #[ignore]
    async fn send_once_a_sender_who_hangs_up_still_leaves_the_answer() {
        let (redis, key) = (redis().await, fresh());
        let send = |text: &'static str| {
            once(&redis, key.clone(), find, move |saved| async move {
                tokio::time::sleep(Duration::from_millis(300)).await;
                saved.keep(&json!(text)).await;
                Ok::<_, ApiError>(json!(text))
            })
        };
        assert!(tokio::time::timeout(Duration::from_millis(50), send("first")).await.is_err());
        assert_eq!(send("second").await.ok(), Some(json!("first")));
    }

    #[tokio::test]
    #[ignore]
    async fn send_once_a_busy_key_says_slow_down_and_a_gone_line_is_written_again() {
        let redis = redis().await;
        let write = |saved: Saved| async move {
            saved.keep(&json!("new")).await;
            Ok::<_, ApiError>(json!("new"))
        };
        for (held, wanted) in [(BUSY, Err(StatusCode::TOO_MANY_REQUESTS)), ("\"gone\"", Ok(json!("new"))), ("\"line\"", Ok(json!("line")))] {
            let key = fresh();
            let () = redis.clone().set_ex(key.as_ref().unwrap(), held, 20).await.unwrap();
            assert_eq!(once(&redis, key, find, write).await.map_err(|e| e.status()), wanted, "{held}");
        }
        assert_eq!(once(&redis, None, find, write).await.ok(), Some(json!("new")), "no key just writes");
    }
}
