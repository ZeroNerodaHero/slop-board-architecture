use std::time::Duration;

use axum::extract::State;
use axum::http::{header, StatusCode};
use axum::routing::get;
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::{json, Value};

use crate::outside::Check;
use crate::{ApiError, AppState};

const SITEVERIFY_URL: &str = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const MAX_TOKEN_CHARS: usize = 2048;
const SITEVERIFY_TIMEOUT: Duration = Duration::from_secs(10);
const MISSING: &str = "human check missing. try again";
const FAILED: &str = "human check failed. try again";
const OUR_FAULTS: [&str; 3] = ["missing-input-secret", "invalid-input-secret", "internal-error"];
const TOKEN_FAULTS: [&str; 3] = ["missing-input-response", "invalid-input-response", "timeout-or-duplicate"];
const BAD_REQUEST: &str = "bad-request";
const MADE_UP_TOKEN: &str = "made-up-token-of-the-api-itself";
const UNREACHABLE: &str = "human check unavailable. try again soon";

#[derive(Clone, Default)]
pub(crate) struct Config {
    keys: Option<Keys>,
}

#[derive(Clone)]
struct Keys {
    site_key: String,
    secret: String,
    address: String,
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
            (Some(site_key), Some(secret)) => Config { keys: Some(Keys { site_key, secret, address: SITEVERIFY_URL.to_owned() }) },
            _ => {
                log::error!("turnstile: TURNSTILE_ENABLED is on but TURNSTILE_SITE_KEY or TURNSTILE_SECRET is not set, so it is off");
                Config::default()
            }
        }
    }

    #[cfg(test)]
    pub(crate) fn asking(address: &str, secret: &str) -> Self {
        Config { keys: Some(Keys { site_key: "public-key".into(), secret: secret.into(), address: address.to_owned() }) }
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

impl Answer {
    fn read(body: &str) -> Result<Answer, String> {
        serde_json::from_str(body).map_err(|e| e.to_string())
    }

    fn passed(self) -> bool {
        if !self.success {
            log::info!("turnstile: refused {:?}", self.error_codes);
        }
        self.success
    }

    fn says(&self, code: &str) -> bool {
        self.error_codes.iter().any(|c| c == code)
    }

    fn works(&self) -> Option<bool> {
        let says = |code: &str| self.says(code);
        if self.success {
            return Some(true);
        }
        if OUR_FAULTS.into_iter().any(says) {
            return Some(false);
        }
        (!says(BAD_REQUEST)).then_some(true)
    }

    fn works_outside_2xx(&self) -> Option<bool> {
        self.works().map(|works| works && TOKEN_FAULTS.into_iter().any(|code| self.says(code)))
    }
}

fn unreachable() -> ApiError {
    ApiError::new(StatusCode::SERVICE_UNAVAILABLE, UNREACHABLE)
}

fn outcome(answer: Result<bool, String>) -> Result<(), ApiError> {
    match answer {
        Ok(true) => Ok(()),
        Ok(false) => Err(ApiError::new(StatusCode::FORBIDDEN, FAILED)),
        Err(e) => {
            log::warn!("turnstile: siteverify: {e}");
            Err(unreachable())
        }
    }
}

pub(crate) async fn verify(s: &AppState, token: Option<&str>, ip: &str) -> Result<(), ApiError> {
    let Some(keys) = &s.turnstile.keys else { return Ok(()) };
    let Some(token) = usable_token(token) else {
        return Err(ApiError::new(StatusCode::FORBIDDEN, MISSING));
    };
    siteverify(&s.outside.human, request(&s.http, keys, token, ip)).await
}

pub(crate) async fn own_ask(http: &reqwest::Client, config: &Config) -> Option<bool> {
    let keys = config.keys.as_ref()?;
    let (works, answer) = ask(request(http, keys, MADE_UP_TOKEN, "?")).await;
    if works != Some(true) {
        log::warn!("turnstile: the api's own ask: {:?}", answer.map(|a| a.error_codes));
    }
    works
}

fn request(http: &reqwest::Client, keys: &Keys, token: &str, ip: &str) -> reqwest::RequestBuilder {
    let mut form = url::form_urlencoded::Serializer::new(String::new());
    form.append_pair("secret", &keys.secret).append_pair("response", token);
    if ip != "?" {
        form.append_pair("remoteip", ip);
    }
    http.post(&keys.address).timeout(SITEVERIFY_TIMEOUT).header(header::CONTENT_TYPE, "application/x-www-form-urlencoded").body(form.finish())
}

async fn ask(req: reqwest::RequestBuilder) -> (Option<bool>, Result<Answer, String>) {
    let (status, body) = match crate::timings::call_text("check", "POST", "human check", req).await {
        Ok(got) => got,
        Err(e) => return (Some(false), Err(e.to_string())),
    };
    let answer = Answer::read(&body);
    if !(200..300).contains(&status) {
        let said = answer.ok().filter(|_| (400..500).contains(&status));
        return (said.map_or(Some(false), |answer| answer.works_outside_2xx()), Err(format!("http {status}")));
    }
    (answer.as_ref().map_or(Some(false), Answer::works), answer.map_err(|e| format!("body: {e}")))
}

async fn siteverify(check: &Check, req: reqwest::RequestBuilder) -> Result<(), ApiError> {
    let (works, answer) = ask(req).await;
    check.heard(works);
    outcome(answer.map(Answer::passed))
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

    fn passed(body: &str) -> Result<bool, String> {
        Answer::read(body).map(Answer::passed)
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
        let check = Check::default();
        let ask = |url: String| siteverify(&check, http.post(url).timeout(Duration::from_millis(400)).body("secret=private-secret&response=private-token&remoteip=198.51.100.7"));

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

        its_own_ask_tells_a_working_check_from_a_wrong_secret_and_a_dead_line().await;
        let row = line("check", name);
        assert_eq!((row.n, row.err), (8, 4), "own asks are in the table too");
    }

    async fn its_own_ask_tells_a_working_check_from_a_wrong_secret_and_a_dead_line() {
        let asked = std::sync::Arc::new(std::sync::Mutex::new(vec![]));
        let heard = asked.clone();
        let cloudflare = Router::new().fallback(move |form: String| {
            heard.lock().unwrap().push(form.clone());
            async move {
                let code = if !form.contains("secret=right-secret") {
                    "invalid-input-secret"
                } else if form.contains(MADE_UP_TOKEN) {
                    "invalid-input-response"
                } else {
                    "bad-request"
                };
                Json(json!({ "success": false, "error-codes": [code] }))
            }
        });
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let up = format!("http://{}/", listener.local_addr().unwrap());
        tokio::spawn(async move { axum::serve(listener, cloudflare).await.unwrap() });
        let http = reqwest::Client::new();
        assert_eq!(own_ask(&http, &Config::default()).await, None, "off, or no secret");
        assert_eq!(own_ask(&http, &Config::asking("http://127.0.0.1:1/", "right-secret")).await, Some(false), "nothing answers");
        assert!(asked.lock().unwrap().is_empty());
        assert_eq!(own_ask(&http, &Config::asking(&up, "right-secret")).await, Some(true), "it read the made-up token");
        assert_eq!(own_ask(&http, &Config::asking(&up, "old-secret")).await, Some(false));
        assert_eq!(*asked.lock().unwrap(), [format!("secret=right-secret&response={MADE_UP_TOKEN}"), format!("secret=old-secret&response={MADE_UP_TOKEN}")]);
    }

    #[tokio::test]
    #[ignore]
    async fn health_names_a_human_check_that_fails_and_stays_ok() {
        async fn serve(app: Router) -> String {
            let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
            let at = listener.local_addr().unwrap();
            tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
            format!("http://{at}")
        }
        let says = std::sync::Arc::new(std::sync::Mutex::new((200, "")));
        let said = says.clone();
        let cloudflare = serve(Router::new().fallback(move || {
            let (status, body) = *said.lock().unwrap();
            async move { (StatusCode::from_u16(status).unwrap(), body) }
        }))
        .await;
        let closed = {
            let gone = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
            format!("http://{}/", gone.local_addr().unwrap())
        };
        let mut s = crate::test_state(crate::auth::tests::test_db().await, crate::shield::Config::from_vars(|_| None)).await;
        let http = reqwest::Client::builder().timeout(Duration::from_secs(20)).build().unwrap();
        let ip = format!("2001:db8:{:x}:{:x}::1", rand::random::<u16>(), rand::random::<u16>());
        let mut sites = vec![];
        for address in [closed, cloudflare] {
            s.turnstile = std::sync::Arc::new(Config { keys: Some(Keys { site_key: "public-key".into(), secret: "private-secret".into(), address }) });
            sites.push(serve(crate::router(s.clone())).await);
        }
        let login = |site: String| {
            let ask = http.post(format!("{site}/api/login")).header("x-forwarded-for", &ip).json(&json!({ "name": "nobody-here", "password": "wrong horse 1!", "turnstile_token": "private-token" }));
            async move { ask.send().await.unwrap().status().as_u16() }
        };
        let health = |site: String| {
            let (ask, ip) = (http.get(format!("{site}/api/health")), ip.clone());
            async move {
                let res = ask.send().await.unwrap();
                assert_eq!(res.status(), 200);
                let body = res.text().await.unwrap();
                assert!(!body.contains("private-") && !body.contains(&ip) && !body.contains("nobody-here"), "{body}");
                let v: Value = serde_json::from_str(&body).unwrap();
                assert_eq!(v["ok"], json!(true), "{v}");
                v["outside_checks"]["human"].clone()
            }
        };
        let (down, up) = (sites[0].clone(), sites[1].clone());

        assert_eq!(health(down.clone()).await["working"], Value::Null, "nobody asked yet");
        assert_eq!(login(down.clone()).await, 503);
        let one = health(down.clone()).await;
        assert_eq!((&one["working"], &one["failed_in_a_row"]), (&json!(false), &json!(1)), "{one}");
        assert!(one["last_failed_at"].is_string(), "{one}");

        for (i, answer) in [(502, ""), (200, "<html>"), (200, r#"{"success":false,"error-codes":["invalid-input-secret"]}"#), (200, r#"{"success":false,"error-codes":["internal-error"]}"#)].into_iter().enumerate() {
            *says.lock().unwrap() = answer;
            assert_eq!(login(up.clone()).await, if i < 2 { 503 } else { 403 }, "the visitor hears what they heard before: {answer:?}");
            let now = health(up.clone()).await;
            assert_eq!(now["failed_in_a_row"], json!(i + 2), "{answer:?}: {now}");
        }
        for (i, answer) in [
            (403, r#"{"success":false,"errors":[{"code":10000}]}"#),
            (429, r#"{"success":false,"errors":[{"code":10000}]}"#),
            (400, r#"{"success":true}"#),
        ]
        .into_iter()
        .enumerate()
        {
            *says.lock().unwrap() = answer;
            assert_eq!(login(up.clone()).await, 503, "{answer:?}");
            let now = health(up.clone()).await;
            assert_eq!((&now["working"], &now["failed_in_a_row"]), (&json!(false), &json!(i + 6)), "every visitor is turned away: {answer:?}: {now}");
        }
        let failing = health(up.clone()).await;
        *says.lock().unwrap() = (400, r#"{"success":false,"error-codes":["bad-request"]}"#);
        assert_eq!(login(up.clone()).await, 503);
        assert_eq!(health(up.clone()).await, failing, "whatever status it says that with");
        *says.lock().unwrap() = (200, r#"{"success":false,"error-codes":["bad-request"]}"#);
        assert_eq!(login(up.clone()).await, 403);
        assert_eq!(health(up.clone()).await, failing, "an ask it could not read says nothing about the check");

        *says.lock().unwrap() = (200, r#"{"success":false,"error-codes":["invalid-input-response"]}"#);
        assert_eq!(login(up.clone()).await, 403);
        let clear = health(up.clone()).await;
        assert_eq!((&clear["working"], &clear["failed_in_a_row"]), (&json!(true), &json!(0)), "a visitor who fails the check is an answer: {clear}");
        *says.lock().unwrap() = (502, "");
        assert_eq!(login(up.clone()).await, 503);
        assert_eq!(health(up.clone()).await["working"], json!(false));
        *says.lock().unwrap() = (400, r#"{"success":false,"error-codes":["invalid-input-response"]}"#);
        assert_eq!(login(up.clone()).await, 503);
        let clear = health(up.clone()).await;
        assert_eq!((&clear["working"], &clear["failed_in_a_row"]), (&json!(true), &json!(0)), "it read the visitor's token: {clear}");
        *says.lock().unwrap() = (200, r#"{"success":true}"#);
        assert_eq!(login(up.clone()).await, 401, "the check passed, the password did not");
        assert_eq!(health(up).await, clear);
    }
}
