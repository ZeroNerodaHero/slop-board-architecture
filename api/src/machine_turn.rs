use std::time::Duration;

use tokio::runtime::Handle;
use tokio::task::AbortHandle;
use tokio::time::{sleep, Instant};
use uuid::Uuid;

use crate::finish::Caller;
use crate::timings::Redis;

const HELD_MS: u64 = 30_000;
const SAY_AGAIN: Duration = Duration::from_secs(10);
const LOOK_AGAIN: Duration = Duration::from_millis(500);
const KEEP: &str = "if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('PEXPIRE', KEYS[1], ARGV[2]) end return 0";
const LEAVE: &str = "if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end return 0";

pub(crate) struct Turn {
    _held: Option<Held>,
}

struct Held {
    redis: Redis,
    key: String,
    token: String,
    keeping: AbortHandle,
}

impl Drop for Held {
    fn drop(&mut self) {
        self.keeping.abort();
        let Ok(runtime) = Handle::try_current() else { return };
        let (mut redis, key, token) = (self.redis.clone(), std::mem::take(&mut self.key), std::mem::take(&mut self.token));
        runtime.spawn(async move {
            let _: Result<i64, _> = redis::cmd("EVAL").arg(LEAVE).arg(1).arg(&key).arg(&token).query_async(&mut redis).await;
        });
    }
}

fn key_of(what: &str, place: usize) -> String {
    format!("turn:{}:{what}:{place}", crate::machine::name())
}

fn held(redis: Redis, key: String, token: String) -> Held {
    let (mut keeps, of, by) = (redis.clone(), key.clone(), token.clone());
    let keeping = tokio::spawn(async move {
        loop {
            sleep(SAY_AGAIN).await;
            let _: Result<i64, _> = redis::cmd("EVAL").arg(KEEP).arg(1).arg(&of).arg(&by).arg(HELD_MS).query_async(&mut keeps).await;
        }
    })
    .abort_handle();
    Held { redis, key, token, keeping }
}

pub(crate) async fn of(redis: &Redis, what: &'static str, at_once: usize, longest: Duration) -> Option<Turn> {
    let (mut asks, caller, since) = (redis.clone(), Caller::now(), Instant::now());
    loop {
        for place in 0..at_once {
            let (key, token) = (key_of(what, place), Uuid::from_u128(rand::random()).to_string());
            let got: Result<Option<String>, _> = redis::cmd("SET").arg(&key).arg(&token).arg("NX").arg("PX").arg(HELD_MS).query_async(&mut asks).await;
            match got {
                Ok(Some(_)) => return Some(Turn { _held: Some(held(redis.clone(), key, token)) }),
                Ok(None) => {}
                Err(e) => {
                    log::warn!("{what} turn: {e}");
                    return Some(Turn { _held: None });
                }
            }
        }
        if since.elapsed() >= longest || caller.left() {
            return None;
        }
        sleep(LOOK_AGAIN).await;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test(flavor = "multi_thread")]
    #[ignore]
    async fn db_only_two_hold_a_turn_and_the_next_gets_the_one_let_go() {
        let redis = crate::connect_redis(&std::env::var("REDIS_URL").unwrap_or_else(|_| "redis://127.0.0.1:6379/15".into())).await;
        let what: &'static str = Uuid::from_u128(rand::random()).to_string().leak();
        let short = Duration::from_millis(700);
        let first = of(&redis, what, 2, short).await.expect("a free place");
        let second = of(&redis, what, 2, short).await.expect("the other place");
        assert!(first._held.is_some() && second._held.is_some());
        assert!(of(&redis, what, 2, short).await.is_none(), "a third one waits");
        drop(first);
        let third = of(&redis, what, 2, Duration::from_secs(5)).await.expect("the place let go");
        assert!(third._held.is_some());
        drop((second, third));
    }
}
