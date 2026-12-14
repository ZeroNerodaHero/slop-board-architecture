use axum::http::StatusCode;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::ApiError;

pub(crate) const PAGE_DEFAULT: i64 = 30;
pub(crate) const PAGE_MAX: i64 = 100;

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
pub(crate) struct Cursor {
    pub(crate) t: i64,
    pub(crate) k: String,
}

impl Cursor {
    pub(crate) fn of(at: DateTime<Utc>, k: impl Into<String>) -> Cursor {
        Cursor { t: at.timestamp_micros(), k: k.into() }
    }

    pub(crate) fn encode(&self) -> String {
        URL_SAFE_NO_PAD.encode(json!({ "t": self.t, "k": self.k }).to_string())
    }

    pub(crate) fn decode(raw: &str) -> Result<Cursor, ApiError> {
        let bad = || ApiError::new(StatusCode::BAD_REQUEST, "bad cursor");
        let bytes = URL_SAFE_NO_PAD.decode(raw.trim_end_matches('=')).map_err(|_| bad())?;
        serde_json::from_slice(&bytes).map_err(|_| bad())
    }

    pub(crate) fn at(&self) -> Result<DateTime<Utc>, ApiError> {
        DateTime::from_timestamp_micros(self.t).ok_or_else(|| ApiError::new(StatusCode::BAD_REQUEST, "bad cursor"))
    }

    pub(crate) fn user(&self) -> Result<uuid::Uuid, ApiError> {
        uuid::Uuid::parse_str(&self.k).map_err(|_| ApiError::new(StatusCode::BAD_REQUEST, "bad cursor"))
    }
}

#[derive(Deserialize, Default)]
pub(crate) struct ListQuery {
    pub(crate) q: Option<String>,
    pub(crate) cursor: Option<String>,
    pub(crate) limit: Option<i64>,
}

#[derive(Debug)]
pub(crate) struct Page {
    pub(crate) q: Option<String>,
    pub(crate) after: Option<Cursor>,
    pub(crate) limit: i64,
}

pub(crate) fn page(query: &ListQuery) -> Result<Page, ApiError> {
    let q = query.q.as_deref().map(str::trim).filter(|w| !w.is_empty()).map(str::to_lowercase);
    if let Some(q) = &q {
        if q.chars().count() > crate::history::SEARCH_CHARS {
            return Err(ApiError::new(StatusCode::BAD_REQUEST, format!("search: {} characters at most", crate::history::SEARCH_CHARS)));
        }
        if q.chars().any(char::is_control) {
            return Err(ApiError::new(StatusCode::BAD_REQUEST, "bad search"));
        }
    }
    let after = query.cursor.as_deref().filter(|c| !c.is_empty()).map(Cursor::decode).transpose()?;
    Ok(Page { q, after, limit: query.limit.unwrap_or(PAGE_DEFAULT).clamp(1, PAGE_MAX) })
}

pub(crate) fn like(words: &str) -> String {
    let mut out = String::from("%");
    for c in words.chars() {
        if matches!(c, '%' | '_' | '\\') {
            out.push('\\');
        }
        out.push(c);
    }
    out.push('%');
    out
}

pub(crate) fn cut<T>(rows: &mut Vec<T>, limit: i64, key: impl Fn(&T) -> Cursor) -> Option<String> {
    if rows.len() as i64 <= limit {
        return None;
    }
    rows.truncate(limit as usize);
    rows.last().map(|r| key(r).encode())
}

pub(crate) fn reply(items: Vec<Value>, next: Option<String>, total: i64) -> Value {
    json!({ "items": items, "next_cursor": next, "total": total })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_cursor_round_trips() {
        let c = Cursor { t: 1_765_584_000_123_456, k: "copium".into() };
        let text = c.encode();
        assert!(text.chars().all(|ch| ch.is_ascii_alphanumeric() || ch == '-' || ch == '_'), "{text}");
        assert_eq!(Cursor::decode(&text).unwrap(), c);
        let raw = String::from_utf8(URL_SAFE_NO_PAD.decode(&text).unwrap()).unwrap();
        let back: Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(back, json!({ "t": 1_765_584_000_123_456_i64, "k": "copium" }));
        assert_eq!(c.at().unwrap().timestamp_micros(), c.t);
    }

    #[test]
    fn a_bad_cursor_is_a_400() {
        for raw in ["nope!", "e30", "eyJ0IjoxfQ", "bm90IGpzb24"] {
            assert_eq!(Cursor::decode(raw).unwrap_err().status(), StatusCode::BAD_REQUEST, "{raw}");
        }
        assert!(Cursor { t: 1, k: "not a uuid".into() }.user().is_err());
        let id = uuid::Uuid::from_u128(0x1234_5678_9abc_def0_1234_5678_9abc_def0);
        assert_eq!(Cursor { t: 1, k: id.to_string() }.user().unwrap(), id);
    }

    #[test]
    fn the_page_holds_its_limits() {
        let p = page(&ListQuery::default()).unwrap();
        assert_eq!((p.limit, p.q, p.after), (PAGE_DEFAULT, None, None));
        assert_eq!(page(&ListQuery { limit: Some(0), ..Default::default() }).unwrap().limit, 1);
        assert_eq!(page(&ListQuery { limit: Some(1000), ..Default::default() }).unwrap().limit, PAGE_MAX);
        assert_eq!(page(&ListQuery { q: Some("  Mo ".into()), ..Default::default() }).unwrap().q.as_deref(), Some("mo"));
        assert_eq!(page(&ListQuery { q: Some("   ".into()), ..Default::default() }).unwrap().q, None);
        assert!(page(&ListQuery { cursor: Some("nope!".into()), ..Default::default() }).is_err());
    }

    #[test]
    fn a_search_escapes_like() {
        assert_eq!(like("a%b_c\\d"), "%a\\%b\\_c\\\\d%");
        assert_eq!(like("mo"), "%mo%");
    }

    #[test]
    fn cut_keeps_the_page_and_names_the_next() {
        let mut rows = vec![3, 2, 1];
        let next = cut(&mut rows, 2, |r| Cursor { t: *r, k: r.to_string() });
        assert_eq!(rows, vec![3, 2]);
        assert_eq!(Cursor::decode(&next.unwrap()).unwrap(), Cursor { t: 2, k: "2".into() });
        let mut short = vec![1];
        assert!(cut(&mut short, 2, |r| Cursor { t: *r, k: r.to_string() }).is_none());
    }
}
