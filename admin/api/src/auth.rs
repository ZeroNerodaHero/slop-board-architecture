use std::collections::HashMap;
use std::net::{IpAddr, Ipv6Addr};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Duration;

use axum::http::{header, HeaderMap, StatusCode};
use rand::rngs::OsRng;
use rand::RngCore;
use sha2::{Digest, Sha256};
use tokio::sync::{watch, OwnedSemaphorePermit, Semaphore};
use uuid::Uuid;

use crate::accounts::Level;
use crate::{App, Refusal};

pub(crate) const SESSION_SECS: u64 = 12 * 3600;
const COOKIE: &str = "admin_session";
const FAIL_WINDOW_SECS: u64 = 600;
const MAX_FAILS: i64 = 10;

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Admin {
    pub(crate) name: String,
    pub(crate) id: Option<Uuid>,
    pub(crate) level: Level,
}

impl Admin {
    pub(crate) fn edits(&self) -> bool {
        self.id.is_some() && self.level == Level::Edit
    }
}

const ACCOUNT_MARK: &str = "acct:";

pub(crate) fn account_mark(id: Uuid, generation: i32) -> String {
    format!("{ACCOUNT_MARK}{id}:{generation}")
}

pub(crate) fn account_of(mark: &str) -> Option<(Uuid, i32)> {
    let (id, generation) = mark.strip_prefix(ACCOUNT_MARK)?.split_once(':')?;
    Some((Uuid::parse_str(id).ok()?, generation.parse().ok()?))
}

#[derive(Clone)]
pub(crate) struct Login {
    pub(crate) user: String,
    pub(crate) password: String,
}

impl Login {
    pub(crate) fn from_vars(user: Option<String>, password: Option<String>) -> Login {
        let keep = |v: Option<String>| v.filter(|v| !v.trim().is_empty()).unwrap_or_default();
        Login { user: keep(user), password: keep(password) }
    }

    pub(crate) fn from_env() -> Login {
        Login::from_vars(std::env::var("ADMIN_LOGIN_USER").ok(), std::env::var("ADMIN_LOGIN_PASSWORD").ok())
    }

    pub(crate) fn is_set(&self) -> bool {
        !self.user.is_empty() && !self.password.is_empty()
    }

    pub(crate) fn matches(&self, user: &str, password: &str) -> bool {
        let user_ok = same(&Sha256::digest(self.user.as_bytes()), &Sha256::digest(user.as_bytes()));
        let password_ok = same(&Sha256::digest(self.password.as_bytes()), &Sha256::digest(password.as_bytes()));
        self.is_set() & user_ok & password_ok
    }

    fn mark(&self) -> String {
        hash(&format!("admin-login:{}:{}", self.user, self.password))
    }
}

pub(crate) fn cookie(token: Option<&str>) -> String {
    match token {
        Some(t) => format!("{COOKIE}={t}; Path=/; Max-Age={SESSION_SECS}; HttpOnly; Secure; SameSite=Strict"),
        None => format!("{COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Strict"),
    }
}

pub(crate) fn is_token(t: &str) -> bool {
    t.len() == 64 && t.bytes().all(|b| b.is_ascii_hexdigit())
}

pub(crate) fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

pub(crate) fn hash(t: &str) -> String {
    hex(&Sha256::digest(t.as_bytes()))
}

pub(crate) fn new_token() -> String {
    let mut bytes = [0u8; 32];
    OsRng.fill_bytes(&mut bytes);
    hex(&bytes)
}

pub(crate) fn same(a: &[u8], b: &[u8]) -> bool {
    a.len() == b.len() && a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

fn session_token(headers: &HeaderMap) -> Option<String> {
    let prefix = format!("{COOKIE}=");
    headers
        .get_all(header::COOKIE)
        .iter()
        .filter_map(|v| v.to_str().ok())
        .flat_map(|line| line.split(';'))
        .filter_map(|kv| kv.trim().strip_prefix(prefix.as_str()))
        .find(|t| is_token(t))
        .map(str::to_owned)
}

pub(crate) fn session_hash(headers: &HeaderMap) -> Option<String> {
    session_token(headers).map(|t| hash(&t))
}

fn session_key(token: &str) -> String {
    format!("adminsite:session:{}", hash(token))
}

pub(crate) async fn signed_in_as(app: &App, headers: &HeaderMap) -> Result<Option<Admin>, Refusal> {
    let Some(token) = session_token(headers) else { return Ok(None) };
    let Some(mark) = app.kv.get(&session_key(&token)).await? else { return Ok(None) };
    if let Some((id, generation)) = account_of(&mark) {
        let live = crate::accounts::live(&app.accounts, id, generation).await?;
        return Ok(live.filter(|l| l.admin != Level::None).map(|l| Admin { name: l.name, id: Some(id), level: l.admin }));
    }
    if app.login.is_set() && same(mark.as_bytes(), app.login.mark().as_bytes()) {
        return Ok(Some(Admin { name: app.login.user.clone(), id: None, level: Level::View }));
    }
    Ok(None)
}

async fn open_with(app: &App, mark: &str) -> Result<String, redis::RedisError> {
    let token = new_token();
    app.kv.put(&session_key(&token), mark, SESSION_SECS).await?;
    Ok(token)
}

pub(crate) fn shared_key(token: &str) -> String {
    format!("adminsite:shared:{}", hash(token))
}

#[cfg(test)]
pub(crate) async fn open_shared(app: &App, id: Uuid, generation: i32) -> Result<String, redis::RedisError> {
    let token = new_token();
    app.kv.put(&shared_key(&token), &account_mark(id, generation), 7 * 24 * 3600).await?;
    Ok(token)
}

pub(crate) async fn shared_mark(app: &App, token: &str) -> Result<Option<(Uuid, i32)>, redis::RedisError> {
    if !is_token(token) {
        return Ok(None);
    }
    Ok(app.kv.get(&shared_key(token)).await?.as_deref().and_then(account_of))
}

pub(crate) async fn close_shared(app: &App, token: &str) -> Result<(), redis::RedisError> {
    if !is_token(token) {
        return Ok(());
    }
    app.kv.del(&shared_key(token)).await
}

pub(crate) async fn open_session(app: &App) -> Result<String, redis::RedisError> {
    open_with(app, &app.login.mark()).await
}

pub(crate) async fn open_account_session(app: &App, id: Uuid, generation: i32) -> Result<String, redis::RedisError> {
    open_with(app, &account_mark(id, generation)).await
}

pub(crate) async fn close_session(app: &App, headers: &HeaderMap) -> Result<(), redis::RedisError> {
    if let Some(t) = session_token(headers) {
        app.kv.del(&session_key(&t)).await?;
    }
    Ok(())
}

pub(crate) fn client_ip(headers: &HeaderMap) -> String {
    headers
        .get("x-forwarded-for")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.split(',').next())
        .map(|v| v.trim().to_owned())
        .filter(|v| !v.is_empty() && v.len() <= 64)
        .unwrap_or_else(|| "unknown".to_owned())
}

pub(crate) fn counted_as(ip: &str) -> String {
    match ip.trim().parse() {
        Ok(IpAddr::V4(v4)) => v4.to_string(),
        Ok(IpAddr::V6(v6)) => match v6.to_ipv4_mapped() {
            Some(v4) => v4.to_string(),
            None => format!("{}/64", Ipv6Addr::from(u128::from(v6) & (u128::MAX << 64))),
        },
        Err(_) => ip.to_owned(),
    }
}

pub(crate) fn counted_ip(headers: &HeaderMap) -> String {
    counted_as(&client_ip(headers))
}

fn fails_key(headers: &HeaderMap) -> String {
    format!("adminsite:fails:{}", counted_ip(headers))
}

pub(crate) fn name_fails_key(name: &str) -> String {
    format!("adminsite:fails:u:{}", hash(&name.trim().to_lowercase()))
}

pub(crate) const TURN_WAIT: Duration = Duration::from_secs(5);

#[derive(Default)]
struct Line {
    next: tokio::sync::Mutex<()>,
    trying: watch::Sender<i64>,
}

type Lines = HashMap<String, (usize, Arc<Line>)>;

#[derive(Clone)]
pub(crate) struct Tries {
    wait: Duration,
    lines: Arc<Mutex<Lines>>,
    checking: Arc<Semaphore>,
}

impl Tries {
    pub(crate) fn new(wait: Duration) -> Tries {
        Tries { wait, lines: Arc::default(), checking: Arc::new(Semaphore::new(1)) }
    }

    fn lines(&self) -> MutexGuard<'_, Lines> {
        self.lines.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn join(&self, key: String) -> Place {
        let line = {
            let mut lines = self.lines();
            let (here, line) = lines.entry(key.clone()).or_default();
            *here += 1;
            line.clone()
        };
        Place { tries: self.clone(), key, line, trying: false }
    }

    #[cfg(test)]
    pub(crate) fn is_empty(&self) -> bool {
        self.lines().is_empty()
    }
}

struct Place {
    tries: Tries,
    key: String,
    line: Arc<Line>,
    trying: bool,
}

impl Place {
    fn start(&mut self) {
        self.trying = true;
        self.line.trying.send_modify(|n| *n += 1);
    }
}

impl Drop for Place {
    fn drop(&mut self) {
        if self.trying {
            self.line.trying.send_modify(|n| *n -= 1);
        }
        let mut lines = self.tries.lines();
        if let Some((here, _)) = lines.get_mut(&self.key) {
            *here -= 1;
            if *here == 0 {
                lines.remove(&self.key);
            }
        }
    }
}

pub(crate) struct Turn([Place; 2]);

impl Turn {
    pub(crate) async fn check(&self) -> Result<OwnedSemaphorePermit, Refusal> {
        let tries = &self.0[0].tries;
        match tokio::time::timeout(tries.wait, tries.checking.clone().acquire_owned()).await {
            Ok(Ok(permit)) => Ok(permit),
            _ => Err(busy()),
        }
    }
}

pub(crate) fn busy() -> Refusal {
    Refusal(StatusCode::SERVICE_UNAVAILABLE, "database is busy", "retry")
}

pub(crate) async fn turn(app: &App, headers: &HeaderMap, name: &str) -> Result<Turn, Refusal> {
    let mut places = [fails_key(headers), name_fails_key(name)].map(|key| app.tries.join(key));
    tokio::time::timeout(app.tries.wait, let_in(app, &mut places)).await.unwrap_or_else(|_| Err(busy()))?;
    Ok(Turn(places))
}

async fn let_in(app: &App, places: &mut [Place; 2]) -> Result<(), Refusal> {
    let lines = places.each_ref().map(|p| p.line.clone());
    let _next = (lines[0].next.lock().await, lines[1].next.lock().await);
    let [mut by_ip, mut by_name] = lines.each_ref().map(|l| l.trying.subscribe());
    loop {
        let trying = [*by_ip.borrow_and_update(), *by_name.borrow_and_update()];
        let mut room = true;
        for (place, trying) in places.iter().zip(trying) {
            let fails = app.kv.get(&place.key).await?.and_then(|v| v.parse::<i64>().ok()).unwrap_or(0);
            if fails >= MAX_FAILS {
                return Err(Refusal(StatusCode::TOO_MANY_REQUESTS, "too many tries, wait a bit", "login"));
            }
            room &= fails + trying < MAX_FAILS;
        }
        if room {
            places.iter_mut().for_each(Place::start);
            return Ok(());
        }
        tokio::select! {
            _ = by_ip.changed() => {}
            _ = by_name.changed() => {}
        }
    }
}

pub(crate) async fn count_fail(app: &App, headers: &HeaderMap, name: &str) -> Result<(), redis::RedisError> {
    for key in [fails_key(headers), name_fails_key(name)] {
        app.kv.bump(&key, FAIL_WINDOW_SECS).await?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::http::HeaderValue;

    fn login(user: &str, password: &str) -> Login {
        Login { user: user.into(), password: password.into() }
    }

    #[test]
    fn both_fields_must_match_exactly() {
        let l = login("pl-user-x1", "pl-pass-x1");
        assert!(l.matches("pl-user-x1", "pl-pass-x1"));
        assert!(!l.matches("pl-user-x1", "PL-pass-x1"));
        assert!(!l.matches("PL-user-x1", "pl-pass-x1"));
        assert!(!l.matches("pl-user-x1 ", "pl-pass-x1"));
        assert!(!l.matches("", ""));
    }

    #[test]
    fn an_unset_login_lets_no_one_in() {
        assert!(!login("", "").matches("", ""));
        assert!(!login("pl-user-x1", "").matches("pl-user-x1", ""));
        assert!(!login("", "pl-pass-x1").matches("", "pl-pass-x1"));
    }

    #[test]
    fn the_login_from_unset_or_empty_vars_is_closed() {
        for (user, password) in [(None, None), (Some("pl-user-x1".to_owned()), None), (None, Some("pl-pass-x1".to_owned())), (Some(String::new()), Some(String::new())), (Some("  ".to_owned()), Some("pl-pass-x1".to_owned()))] {
            let l = Login::from_vars(user.clone(), password.clone());
            assert!(!l.is_set(), "{user:?} {password:?}");
            assert!(!l.matches(user.as_deref().unwrap_or(""), password.as_deref().unwrap_or("")));
            assert!(!l.matches("", ""));
        }
        let l = Login::from_vars(Some("pl-user-x1".into()), Some("pl-pass-x1".into()));
        assert!(l.is_set() && l.matches("pl-user-x1", "pl-pass-x1"));
    }

    #[test]
    fn the_cookie_is_http_only_secure_strict_and_expires() {
        let c = cookie(Some("ab"));
        assert!(c.starts_with("admin_session=ab;") && c.contains("HttpOnly") && c.contains("Secure") && c.contains("SameSite=Strict") && c.contains(&format!("Max-Age={SESSION_SECS}")));
        assert!(cookie(None).contains("Max-Age=0"));
    }

    #[test]
    fn only_a_well_formed_cookie_is_read() {
        let good = "a".repeat(64);
        let mut h = HeaderMap::new();
        h.insert(header::COOKIE, HeaderValue::from_str(&format!("login=x; admin_session={good}")).unwrap());
        assert_eq!(session_token(&h), Some(good));
        h.insert(header::COOKIE, HeaderValue::from_static("admin_session=short"));
        assert_eq!(session_token(&h), None);
    }

    #[test]
    fn an_account_session_carries_its_id_and_generation() {
        let id = Uuid::from_u128(42);
        let mark = account_mark(id, -7);
        assert_eq!(account_of(&mark), Some((id, -7)));
        assert_eq!(account_of(&login("pl-user-x1", "pl-pass-x1").mark()), None);
        assert_eq!(account_of("acct:nope:1"), None);
        assert_eq!(account_of(&format!("acct:{id}")), None);
        assert_eq!(account_of(&format!("acct:{id}:x")), None);
    }

    #[test]
    fn admin_counts_one_ipv6_home_as_one_address() {
        assert_eq!(counted_as("2001:db8:1:2::1"), "2001:db8:1:2::/64");
        assert_eq!(counted_as("2001:DB8:1:2:ffff:1:2:3"), counted_as("2001:db8:1:2::1"));
        assert_ne!(counted_as("2001:db8:1:3::1"), counted_as("2001:db8:1:2::1"));
        assert_eq!(counted_as("203.0.113.9"), "203.0.113.9");
        assert_eq!(counted_as("::ffff:203.0.113.9"), "203.0.113.9");
        assert_eq!(counted_as("unknown"), "unknown");
    }

    #[test]
    fn fails_count_per_name_whatever_the_case() {
        assert_eq!(name_fails_key("Billy "), name_fails_key("billy"));
        assert_ne!(name_fails_key("billy"), name_fails_key("amy"));
        assert!(!name_fails_key("billy").contains("billy"));
    }

    #[test]
    fn new_credentials_close_old_sessions() {
        assert_ne!(login("pl-user-x1", "pl-pass-x1").mark(), login("pl-user-x1", "pl-pass-x2").mark());
        assert_ne!(login("pl-user-x1", "pl-pass-x1").mark(), login("pl-user-x2", "pl-pass-x1").mark());
    }
}
