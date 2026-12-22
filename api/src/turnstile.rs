use std::time::Duration;

use axum::extract::State;
use axum::http::{header, StatusCode};
use axum::routing::get;
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::{json, Value};

use crate::{ApiError, AppState};

const SITEVERIFY_URL: &str = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const MAX_TOKEN_CHARS: usize = 2048;
const SITEVERIFY_TIMEOUT: Duration = Duration::from_secs(10);
const MISSING: &str = "human check missing. try again";
const FAILED: &str = "human check failed. try again";
const UNREACHABLE: &str = "human check unavailable. try again soon";

#[derive(Clone, Default)]
pub(crate) struct Config {
    keys: Option<Keys>,
}

#[derive(Clone)]
struct Keys {
    site_key: String,
    secret: String,
}

impl Config {
    pub(crate) fn from_env() -> Self {
        let config = Self::from_vars(|k| std::env::var(k).ok());
        if config.enabled() {
            log::info!("turnstile: on for signup and login");
        } else {
            log::info!("turnstile: off");
        }
        config
    }

    fn from_vars(get: impl Fn(&str) -> Option<String>) -> Self {
        let val = |k: &str| get(k).map(|v| v.trim().to_owned()).filter(|v| !v.is_empty());
        let flag = val("TURNSTILE_ENABLED").is_some_and(|v| v.eq_ignore_ascii_case("true") || v == "1");
        if !flag {
            return Config::default();
        }
        match (val("TURNSTILE_SITE_KEY"), val("TURNSTILE_SECRET")) {
            (Some(site_key), Some(secret)) => Config { keys: Some(Keys { site_key, secret }) },
            _ => {
                log::error!("turnstile: TURNSTILE_ENABLED is on but TURNSTILE_SITE_KEY or TURNSTILE_SECRET is not set, so it is off");
                Config::default()
            }
        }
    }

    pub(crate) fn enabled(&self) -> bool {
        self.keys.is_some()
    }

    fn public(&self) -> Value {
        json!({ "enabled": self.enabled(), "siteKey": self.keys.as_ref().map(|k| k.site_key.as_str()) })
    }
}

fn usable_token(token: Option<&str>) -> Option<&str> {
    token.map(str::trim).filter(|t| !t.is_empty() && t.len() <= MAX_TOKEN_CHARS)
}

#[derive(Deserialize)]
struct Answer {
    success: bool,
    #[serde(default, rename = "error-codes")]
    error_codes: Vec<String>,
}

fn passed(body: &str) -> Result<bool, String> {
    let answer: Answer = serde_json::from_str(body).map_err(|e| e.to_string())?;
    if !answer.success {
        log::info!("turnstile: refused {:?}", answer.error_codes);
    }
    Ok(answer.success)
}

fn unreachable() -> ApiError {
    ApiError::new(StatusCode::SERVICE_UNAVAILABLE, UNREACHABLE)
}

fn outcome(answer: Result<bool, String>) -> Result<(), ApiError> {
    match answer {
        Ok(true) => Ok(()),
        Ok(false) => Err(ApiError::new(StatusCode::FORBIDDEN, FAILED)),
        Err(e) => {
            log::warn!("turnstile: siteverify body: {e}");
            Err(unreachable())
        }
    }
}

pub(crate) async fn verify(s: &AppState, token: Option<&str>, ip: &str) -> Result<(), ApiError> {
    let Some(keys) = &s.turnstile.keys else { return Ok(()) };
    let Some(token) = usable_token(token) else {
        return Err(ApiError::new(StatusCode::FORBIDDEN, MISSING));
    };
    let form = {
        let mut form = url::form_urlencoded::Serializer::new(String::new());
        form.append_pair("secret", &keys.secret).append_pair("response", token);
        if ip != "?" {
            form.append_pair("remoteip", ip);
        }
        form.finish()
    };
    siteverify(s.http.post(SITEVERIFY_URL).timeout(SITEVERIFY_TIMEOUT).header(header::CONTENT_TYPE, "application/x-www-form-urlencoded").body(form)).await
}

async fn siteverify(req: reqwest::RequestBuilder) -> Result<(), ApiError> {
    let (status, body) = crate::timings::call_text("check", "POST", "human check", req).await.map_err(|e| {
        log::warn!("turnstile: siteverify: {e}");
        unreachable()
    })?;
    if !(200..300).contains(&status) {
        log::warn!("turnstile: siteverify: http {status}");
        return Err(unreachable());
    }
    outcome(passed(&body))
}

async fn public_config(State(s): State<AppState>) -> Json<Value> {
    Json(s.turnstile.public())
}

pub(crate) fn routes() -> Router<AppState> {
    Router::new().route("/api/config/turnstile", get(public_config).layer(axum::middleware::map_response(crate::media::public_cache(crate::media::TURNSTILE_CONFIG_CACHE))))
}

#[cfg(test)]
mod tests {
    use std::collections::HashMap;

    use super::*;

    fn vars(pairs: &[(&str, &str)]) -> Config {
        let map: HashMap<String, String> = pairs.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect();
        Config::from_vars(|k| map.get(k).cloned())
    }

    const KEYS: [(&str, &str); 2] = [("TURNSTILE_SITE_KEY", "1x00000000000000000000AA"), ("TURNSTILE_SECRET", "1x0000000000000000000000000000000AA")];

    #[test]
    fn on_only_with_the_flag_and_both_keys() {
        assert!(!vars(&[]).enabled(), "nothing set");
        assert!(!vars(&KEYS).enabled(), "keys without the flag");
        for on in ["true", "1", "TRUE", " true "] {
            assert!(vars(&[("TURNSTILE_ENABLED", on), KEYS[0], KEYS[1]]).enabled(), "{on:?}");
        }
        for off in ["false", "0", "yes", ""] {
            assert!(!vars(&[("TURNSTILE_ENABLED", off), KEYS[0], KEYS[1]]).enabled(), "{off:?}");
        }
        assert!(!vars(&[("TURNSTILE_ENABLED", "true"), KEYS[0]]).enabled(), "no secret");
        assert!(!vars(&[("TURNSTILE_ENABLED", "true"), KEYS[1]]).enabled(), "no site key");
        assert!(!vars(&[("TURNSTILE_ENABLED", "1"), ("TURNSTILE_SITE_KEY", " "), KEYS[1]]).enabled(), "a blank key is no key");
    }

    #[test]
    fn the_public_config_never_carries_the_secret() {
        let on = vars(&[("TURNSTILE_ENABLED", "true"), KEYS[0], KEYS[1]]).public();
        assert_eq!(on, json!({ "enabled": true, "siteKey": "1x00000000000000000000AA" }));
        assert!(!on.to_string().contains(KEYS[1].1));
        assert_eq!(vars(&[]).public(), json!({ "enabled": false, "siteKey": null }));
    }

    #[test]
    fn siteverify_passes_only_on_success_true() {
        assert_eq!(passed(r#"{"success":true,"challenge_ts":"2026-01-01T00:00:00Z","hostname":"nodentity.xyz","error-codes":[]}"#), Ok(true));
        assert_eq!(passed(r#"{"success":false,"error-codes":["invalid-input-response"]}"#), Ok(false));
        assert_eq!(passed(r#"{"success":false}"#), Ok(false));
        assert!(passed(r#"{"success":"true"}"#).is_err(), "a string is not true");
        assert!(passed(r#"{"error-codes":[]}"#).is_err(), "no success at all");
        assert!(passed("<html>bad gateway</html>").is_err());
        assert!(passed("").is_err());
    }

    #[test]
    fn a_refusal_is_forbidden_but_an_unreachable_cloudflare_says_retry() {
        assert!(outcome(Ok(true)).is_ok());
        let refused = outcome(Ok(false)).unwrap_err();
        assert_eq!((refused.0, refused.1.as_str()), (StatusCode::FORBIDDEN, FAILED));
        for body in ["<html>bad gateway</html>", "", r#"{"error-codes":[]}"#] {
            let down = outcome(passed(body)).unwrap_err();
            assert_eq!((down.0, down.1.as_str()), (StatusCode::SERVICE_UNAVAILABLE, UNREACHABLE), "{body:?}");
        }
        assert_eq!(unreachable().0, StatusCode::SERVICE_UNAVAILABLE);
        assert!(UNREACHABLE.split_whitespace().count() <= 8);
    }

    #[tokio::test]
    #[ignore]
    async fn the_public_config_is_cached_and_never_waits_on_the_database() {
        let dead = sqlx::postgres::PgPoolOptions::new()
            .acquire_timeout(Duration::from_secs(5))
            .connect_lazy("postgres://nobody@127.0.0.1:1/none")
            .unwrap();
        let s = crate::test_state(dead, crate::shield::Config::from_vars(|_| None)).await;
        let redis = s.redis.clone();
        let ip = format!("198.51.100.{}", std::process::id() % 250);
        let key = format!("rl:route:config:ip:{ip}");
        let _: () = redis::cmd("DEL").arg(&key).query_async(&mut redis.clone()).await.unwrap();
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move { axum::serve(listener, crate::router(s)).await.unwrap() });
        let http = reqwest::Client::new();
        let started = std::time::Instant::now();
        let res = http
            .get(format!("http://{addr}/api/config/turnstile"))
            .header("x-forwarded-for", &ip)
            .header(header::COOKIE, format!("login={}", "a".repeat(64)))
            .send()
            .await
            .unwrap();
        assert!(started.elapsed() < Duration::from_secs(2), "{:?}", started.elapsed());
        assert_eq!(res.status(), 200);
        assert_eq!(res.headers()[header::CACHE_CONTROL], crate::media::TURNSTILE_CONFIG_CACHE);
        assert_eq!(res.json::<Value>().await.unwrap(), json!({ "enabled": false, "siteKey": null }));
        let counted: i64 = redis::cmd("GET").arg(&key).query_async(&mut redis.clone()).await.unwrap();
        assert_eq!(counted, 1);
        let anon = http.get(format!("http://{addr}/api/config/turnstile")).header("x-forwarded-for", &ip).send().await.unwrap();
        assert_eq!(anon.headers()[header::CACHE_CONTROL], crate::media::TURNSTILE_CONFIG_CACHE);
    }

    #[test]
    fn a_token_is_there_and_at_most_2048_characters() {
        assert_eq!(usable_token(None), None);
        assert_eq!(usable_token(Some("")), None);
        assert_eq!(usable_token(Some("   ")), None);
        let longest = "a".repeat(MAX_TOKEN_CHARS);
        assert_eq!(usable_token(Some(&longest)), Some(longest.as_str()));
        assert_eq!(usable_token(Some(&"a".repeat(MAX_TOKEN_CHARS + 1))), None);
        assert_eq!(usable_token(Some(" tok ")), Some("tok"));
    }

    #[tokio::test]
    async fn every_human_check_reaches_the_calls_table_failures_and_timeouts_too() {
        use crate::timings::testing::{faults, line, stand_in};
        let name = "human check";
        let quick = Duration::ZERO;
        let http = reqwest::Client::new();
        let ask = |url: String| siteverify(http.post(url).timeout(Duration::from_millis(400)).body("secret=private-secret&response=private-token&remoteip=198.51.100.7"));

        assert!(ask(stand_in(Duration::from_millis(100), "HTTP/1.1 200 OK\r\ncontent-length: 16\r\n\r\n{\"success\":true}").await).await.is_ok());
        let row = line("check", name);
        assert_eq!((row.method.as_str(), row.n, row.err), ("POST", 1, 0));
        assert!(row.sum_us >= 90_000, "{}us", row.sum_us);

        let refused = ask(stand_in(quick, "HTTP/1.1 200 OK\r\ncontent-length: 17\r\n\r\n{\"success\":false}").await).await.unwrap_err();
        assert_eq!(refused.0, StatusCode::FORBIDDEN);
        for (wait, reply) in [
            (quick, "HTTP/1.1 502 Bad Gateway\r\ncontent-length: 0\r\n\r\n"),
            (Duration::from_secs(5), ""),
            (quick, "HTTP/1.1 200 OK\r\ncontent-length: 50\r\n\r\n{"),
        ] {
            let down = ask(stand_in(wait, reply).await).await.unwrap_err();
            assert_eq!((down.0, down.1.as_str()), (StatusCode::SERVICE_UNAVAILABLE, UNREACHABLE));
        }
        let row = line("check", name);
        assert_eq!((row.n, row.e4, row.e5, row.err), (5, 0, 1, 3), "a refusal is an answer, not an error");
        let faults = faults("check", name);
        let mut codes: Vec<&str> = faults.iter().map(|f| f.code.as_str()).collect();
        codes.sort_unstable();
        assert_eq!(codes, ["502", "timeout", "timeout"]);
        let kept = format!("{faults:?}");
        assert!(!kept.contains("private") && !kept.contains("198.51.100.7"), "{kept}");
    }
}
