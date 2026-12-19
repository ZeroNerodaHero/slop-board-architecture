use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde::Deserialize;

use crate::cache::Ttl;

pub(crate) const DEFAULT_URL: &str = "http://10.66.7.1:3003/github-ids";
const ASK_TIMEOUT: Duration = Duration::from_secs(3);
const KEEP_FOR: Duration = Duration::from_secs(60);

#[derive(Deserialize)]
struct Answer {
    ids: Vec<u64>,
}

#[derive(Clone)]
pub(crate) struct Client {
    url: Option<String>,
    token: String,
    http: reqwest::Client,
    seen: Arc<Mutex<Ttl<(), Vec<u64>>>>,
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
            http: reqwest::Client::builder().timeout(ASK_TIMEOUT).build().expect("http client"),
            seen: Arc::new(Mutex::new(Ttl::new(KEEP_FOR, 1))),
        }
    }

    pub(crate) fn from_env() -> Self {
        Client::new(url_from(std::env::var("STATS_GITHUB_IDS_URL").ok().as_deref()), &std::env::var("OPS_TOKEN").unwrap_or_default())
    }

    pub(crate) async fn allowed(&self) -> Option<Vec<u64>> {
        if let Some(hit) = self.seen.lock().ok().and_then(|c| c.get(&(), Instant::now())) {
            return Some(hit);
        }
        let url = self.url.as_deref()?;
        if self.token.is_empty() {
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
            log::warn!("stats github ids: {url} answered {}. it takes the node's OPS_TOKEN", res.status());
            return None;
        }
        let ids = res.json::<Answer>().await.inspect_err(|e| log::warn!("stats github ids: {e}")).ok()?.ids;
        if let Ok(mut c) = self.seen.lock() {
            c.put((), ids.clone(), Instant::now());
        }
        Some(ids)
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
