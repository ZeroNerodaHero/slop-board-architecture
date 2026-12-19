use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde::Deserialize;

use crate::cache::Ttl;

pub(crate) const DEFAULT_URL: &str = "http://10.66.7.1:3003/github-ids";
const ASK_TIMEOUT: Duration = Duration::from_secs(3);
const KEEP_FOR: Duration = Duration::from_secs(60);
const MISS_FOR: Duration = Duration::from_secs(15);

#[derive(Deserialize)]
struct Answer {
    ids: Vec<u64>,
}

#[derive(Deserialize)]
struct Holder {
    id: u64,
    login: String,
    call: String,
}

#[derive(Debug, PartialEq, Eq)]
pub(crate) enum Ticket {
    Held { id: u64, login: String, call: String },
    Refused,
    Down,
}

pub(crate) fn github_login(raw: &str) -> bool {
    (1..=39).contains(&raw.len()) && raw.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
}

#[derive(Clone)]
pub(crate) struct Client {
    url: Option<String>,
    token: String,
    http: reqwest::Client,
    seen: Arc<Mutex<Ttl<(), Vec<u64>>>>,
    missed: Arc<Mutex<Ttl<(), ()>>>,
}

pub(crate) fn url_from(raw: Option<&str>) -> Option<String> {
    match raw.map(str::trim).unwrap_or("") {
        "" => Some(DEFAULT_URL.to_owned()),
        "off" | "none" => None,
        u => Some(u.to_owned()),
    }
}

impl Client {
    pub(crate) fn new(url: Option<String>, token: &str) -> Self {
        Client {
            url,
            token: token.trim().to_owned(),
            http: reqwest::Client::builder().timeout(ASK_TIMEOUT).redirect(reqwest::redirect::Policy::none()).build().expect("http client"),
            seen: Arc::new(Mutex::new(Ttl::new(KEEP_FOR, 1))),
            missed: Arc::new(Mutex::new(Ttl::new(MISS_FOR, 1))),
        }
    }

    pub(crate) fn from_env() -> Self {
        Client::new(url_from(std::env::var("STATS_GITHUB_IDS_URL").ok().as_deref()), &std::env::var("OPS_TOKEN").unwrap_or_default())
    }

    pub(crate) async fn allowed(&self) -> Option<Vec<u64>> {
        let now = Instant::now();
        if let Some(hit) = self.seen.lock().ok().and_then(|c| c.get(&(), now)) {
            return Some(hit);
        }
        if self.missed.lock().ok().and_then(|c| c.get(&(), now)).is_some() {
            return None;
        }
        let got = self.ask().await;
        match &got {
            Some(ids) => {
                if let Ok(mut c) = self.seen.lock() {
                    c.put((), ids.clone(), Instant::now());
                }
            }
            None => {
                if let Ok(mut c) = self.missed.lock() {
                    c.put((), (), Instant::now());
                }
            }
        }
        got
    }

    pub(crate) async fn redeem(&self, ticket: &str) -> Ticket {
        let Some(url) = self.url.as_deref().and_then(|u| u.strip_suffix("/github-ids")).map(|b| format!("{b}/github-ticket")) else { return Ticket::Down };
        if self.token.is_empty() {
            log::warn!("stats github ticket: OPS_TOKEN is empty, so stats github sign-ins can't use mod");
            return Ticket::Down;
        }
        let res = match self.http.post(&url).bearer_auth(&self.token).json(&serde_json::json!({ "ticket": ticket })).send().await {
            Ok(r) => r,
            Err(e) => {
                log::warn!("stats github ticket: {url} did not answer ({e})");
                return Ticket::Down;
            }
        };
        match res.status().as_u16() {
            200 => match res.json::<Holder>().await {
                Ok(h) if github_login(&h.login) => Ticket::Held { id: h.id, login: h.login, call: h.call },
                _ => Ticket::Down,
            },
            401 if res.json::<serde_json::Value>().await.ok().and_then(|v| v.get("error")?.as_str().map(str::to_owned)).as_deref() == Some("signed out") => Ticket::Refused,
            code => {
                log::warn!("stats github ticket: {url} answered {code}. a 401 means OPS_TOKEN is not the node's, a 404 a monitor older than this route");
                Ticket::Down
            }
        }
    }

    async fn ask(&self) -> Option<Vec<u64>> {
        let url = self.url.as_deref()?;
        if self.token.is_empty() {
            log::warn!("stats github ids: OPS_TOKEN is empty, so the stats column says unknown");
            return None;
        }
        let res = match self.http.get(url).bearer_auth(&self.token).send().await {
            Ok(r) => r,
            Err(e) => {
                log::warn!("stats github ids: {url} did not answer ({e})");
                return None;
            }
        };
        if !res.status().is_success() {
            log::warn!("stats github ids: {url} answered {}. a 401 means OPS_TOKEN is not the node's, a 404 a monitor older than this route", res.status());
            return None;
        }
        Some(res.json::<Answer>().await.inspect_err(|e| log::warn!("stats github ids: {e}")).ok()?.ids)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_url_defaults_to_the_edge_and_can_be_turned_off() {
        assert_eq!(url_from(None).as_deref(), Some(DEFAULT_URL));
        assert_eq!(url_from(Some("  ")).as_deref(), Some(DEFAULT_URL));
        assert_eq!(url_from(Some("off")), None);
        assert_eq!(url_from(Some("none")), None);
        assert_eq!(url_from(Some("http://monitor:3003/github-ids")).as_deref(), Some("http://monitor:3003/github-ids"));
    }
}
