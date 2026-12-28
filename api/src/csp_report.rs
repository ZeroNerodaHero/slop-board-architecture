use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use axum::extract::DefaultBodyLimit;
use axum::http::{header, HeaderMap, StatusCode};
use axum::routing::post;
use axum::Router;
use serde_json::Value;

use crate::AppState;

const MAX_BODY_BYTES: usize = 8 * 1024;
const DEDUPE: Duration = Duration::from_secs(60);
const MAX_SEEN: usize = 4096;
const MAX_REPORTS: usize = 16;

#[derive(Debug, PartialEq, Eq)]
struct Violation {
    directive: String,
    blocked: String,
    path: String,
    disposition: String,
}

fn seen() -> &'static Mutex<HashMap<String, Instant>> {
    static SEEN: OnceLock<Mutex<HashMap<String, Instant>>> = OnceLock::new();
    SEEN.get_or_init(|| Mutex::new(HashMap::new()))
}

fn first_time(key: &str, now: Instant) -> bool {
    let Ok(mut map) = seen().lock() else {
        return false;
    };
    if map.len() >= MAX_SEEN {
        map.retain(|_, at| now.duration_since(*at) < DEDUPE);
        if map.len() >= MAX_SEEN {
            return false;
        }
    }
    match map.get(key) {
        Some(at) if now.duration_since(*at) < DEDUPE => false,
        _ => {
            map.insert(key.to_string(), now);
            true
        }
    }
}

fn safe(s: &str, max: usize) -> String {
    let kept: String = s
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.' | ':' | '/' | '@' | '%' | '+' | '~' | '[' | ']'))
        .take(max)
        .collect();
    if kept.is_empty() { "-".into() } else { kept }
}

fn origin_of(blocked: &str) -> String {
    let blocked = blocked.trim();
    match url::Url::parse(blocked) {
        Ok(u) if u.host_str().is_some() => {
            let port = u.port().map(|p| format!(":{p}")).unwrap_or_default();
            safe(&format!("{}://{}{port}", u.scheme(), u.host_str().unwrap_or_default()), 128)
        }
        Ok(u) => safe(u.scheme(), 32),
        Err(_) => safe(blocked.split(|c: char| c == ' ' || c == '?' || c == '#').next().unwrap_or(""), 32),
    }
}

fn path_of(document: &str) -> String {
    match url::Url::parse(document.trim()) {
        Ok(u) => safe(u.path(), 128),
        Err(_) => "-".into(),
    }
}

fn text<'a>(v: &'a Value, keys: &[&str]) -> &'a str {
    keys.iter().find_map(|k| v.get(*k).and_then(Value::as_str).filter(|s| !s.is_empty())).unwrap_or("")
}

fn violation(body: &Value) -> Option<Violation> {
    let directive = text(body, &["effective-directive", "effectiveDirective", "violated-directive", "violatedDirective"]);
    let directive = directive.split_whitespace().next()?;
    Some(Violation {
        directive: safe(directive, 48),
        blocked: origin_of(text(body, &["blocked-uri", "blockedURL", "blockedURI"])),
        path: path_of(text(body, &["document-uri", "documentURL", "documentURI"])),
        disposition: safe(text(body, &["disposition"]), 16),
    })
}

fn violations(content_type: &str, raw: &str) -> Option<Vec<Violation>> {
    let v: Value = serde_json::from_str(raw).ok()?;
    let single = v.get("csp-report").is_none() && v.get("body").is_some_and(Value::is_object);
    let reports = if single {
        std::slice::from_ref(&v)
    } else if content_type.starts_with("application/reports+json") {
        v.as_array()?.as_slice()
    } else {
        return Some(vec![violation(v.get("csp-report")?)?]);
    };
    let found = reports
        .iter()
        .filter(|r| text(r, &["type"]) == "csp-violation")
        .take(MAX_REPORTS)
        .filter_map(|r| r.get("body").and_then(violation))
        .collect();
    Some(found)
}

async fn post_report(headers: HeaderMap, body: String) -> StatusCode {
    let content_type = headers
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_ascii_lowercase();
    if !content_type.starts_with("application/csp-report")
        && !content_type.starts_with("application/reports+json")
        && !content_type.starts_with("application/json")
    {
        return StatusCode::UNSUPPORTED_MEDIA_TYPE;
    }
    let Some(found) = violations(&content_type, &body) else {
        return StatusCode::BAD_REQUEST;
    };
    let now = Instant::now();
    for v in found {
        let key = format!("{} {} {}", v.directive, v.blocked, v.path);
        if first_time(&key, now) {
            log::warn!("csp report {} {} blocked {} on {}", v.disposition, v.directive, v.blocked, v.path);
        }
    }
    StatusCode::NO_CONTENT
}

pub(crate) fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/csp-report", post(post_report))
        .layer(DefaultBodyLimit::max(MAX_BODY_BYTES))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_legacy_report_keeps_the_directive_the_blocked_origin_and_the_path_only() {
        let raw = r#"{"csp-report":{"document-uri":"https://nodentity.xyz/profile/abc?token=secret","violated-directive":"script-src-elem","effective-directive":"script-src-elem","blocked-uri":"https://evil.example:8443/x.js?q=1","script-sample":"alert(document.cookie)","disposition":"report"}}"#;
        let found = violations("application/csp-report", raw).unwrap();
        assert_eq!(
            found,
            vec![Violation {
                directive: "script-src-elem".into(),
                blocked: "https://evil.example:8443".into(),
                path: "/profile/abc".into(),
                disposition: "report".into(),
            }]
        );
    }

    #[test]
    fn a_reporting_api_batch_reads_only_csp_violations() {
        let raw = r#"[{"type":"csp-violation","body":{"documentURL":"https://nodentity.xyz/","effectiveDirective":"script-src-elem","blockedURL":"inline","sample":"var x","disposition":"enforce"}},{"type":"deprecation","body":{}}]"#;
        let found = violations("application/reports+json", raw).unwrap();
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].blocked, "inline");
        assert_eq!(found[0].path, "/");
        assert_eq!(found[0].disposition, "enforce");
    }

    #[test]
    fn nothing_from_the_report_can_break_the_log_line() {
        let raw = r#"{"csp-report":{"document-uri":"https://nodentity.xyz/a\nb","effective-directive":"img-src\nFAKE","blocked-uri":"data\n: x"}}"#;
        let v = &violations("application/csp-report", raw).unwrap()[0];
        assert!(!format!("{v:?}").contains('\n'));
        assert_eq!(v.directive, "img-src");
    }

    #[test]
    fn a_repeat_inside_a_minute_is_logged_once() {
        let now = Instant::now();
        assert!(first_time("dedupe-test a b", now));
        assert!(!first_time("dedupe-test a b", now + Duration::from_secs(30)));
        assert!(first_time("dedupe-test a b", now + Duration::from_secs(61)));
    }

    #[test]
    fn junk_is_refused() {
        assert!(violations("application/csp-report", "nope").is_none());
        assert!(violations("application/csp-report", "{}").is_none());
    }

    const TYPES: [&str; 3] = ["application/csp-report", "application/reports+json", "application/json"];

    const FROM_SAFARI: [(&str, &str, &str); 4] = [
        (
            r#"{"type":"csp-violation","url":"http://localhost:54592/a","body":{"documentURL":"http://localhost:54592/a","disposition":"enforce","referrer":"","effectiveDirective":"script-src-elem","blockedURL":"inline","originalPolicy":"default-src 'self'; script-src 'self'; img-src 'self'; report-uri /api/csp-report; report-to csp","statusCode":200,"sample":""}}"#,
            "script-src-elem",
            "inline",
        ),
        (
            r#"{"type":"csp-violation","url":"http://localhost:54592/a","body":{"documentURL":"http://localhost:54592/a","disposition":"enforce","referrer":"","effectiveDirective":"img-src","blockedURL":"https://evil.example:443/x.png","originalPolicy":"default-src 'self'; script-src 'self'; img-src 'self'; report-uri /api/csp-report; report-to csp","statusCode":200,"sample":""}}"#,
            "img-src",
            "https://evil.example",
        ),
        (
            r#"{"type":"csp-violation","url":"http://localhost:62977/a","body":{"documentURL":"http://localhost:62977/a","disposition":"enforce","referrer":"","effectiveDirective":"img-src","blockedURL":"https://evil.example:443/x.png","originalPolicy":"default-src 'self'; script-src 'self'; img-src 'self'; report-uri /api/csp-report; report-to csp","statusCode":200,"sample":""}}"#,
            "img-src",
            "https://evil.example",
        ),
        (
            r#"{"type":"csp-violation","url":"http://localhost:62977/a","body":{"documentURL":"http://localhost:62977/a","disposition":"enforce","referrer":"","effectiveDirective":"script-src-elem","blockedURL":"inline","originalPolicy":"default-src 'self'; script-src 'self'; img-src 'self'; report-uri /api/csp-report; report-to csp","statusCode":200,"sample":""}}"#,
            "script-src-elem",
            "inline",
        ),
    ];

    #[test]
    fn a_report_from_safari_is_read_whatever_its_content_type() {
        for (raw, directive, blocked) in FROM_SAFARI {
            for content_type in TYPES {
                let expected = Violation {
                    directive: directive.into(),
                    blocked: blocked.into(),
                    path: "/a".into(),
                    disposition: "enforce".into(),
                };
                assert_eq!(violations(content_type, raw), Some(vec![expected]), "{content_type} {raw}");
            }
        }
    }

    #[tokio::test]
    async fn a_report_from_safari_is_answered_like_any_other() {
        for (raw, _, _) in FROM_SAFARI {
            let mut headers = HeaderMap::new();
            headers.insert(header::CONTENT_TYPE, "application/csp-report".parse().unwrap());
            assert_eq!(post_report(headers, raw.into()).await, StatusCode::NO_CONTENT);
        }
    }

    #[test]
    fn a_single_report_cannot_break_or_fill_the_log_line() {
        let long = "a".repeat(2000);
        let raw = serde_json::json!({
            "type": "csp-violation",
            "body": {
                "documentURL": format!("https://nodentity.xyz/a\nb/{long}"),
                "effectiveDirective": format!("img-src{long}\r\ncsp report enforce FAKE"),
                "blockedURL": format!("data{long}\n\u{1b}[31m\u{2028} blocked FAKE"),
                "disposition": format!("enforce\ncsp report{long}"),
            }
        })
        .to_string();
        for content_type in TYPES {
            let found = violations(content_type, &raw).unwrap();
            assert_eq!(found.len(), 1);
            let v = &found[0];
            for (field, max) in [(&v.directive, 48), (&v.blocked, 128), (&v.path, 128), (&v.disposition, 16)] {
                assert!(field.len() <= max, "{field}");
                assert!(!field.contains(|c: char| c.is_whitespace() || c.is_control() || !c.is_ascii()), "{field:?}");
            }
        }
    }

    #[test]
    fn a_single_report_of_another_kind_leaves_no_line() {
        let raw = r#"{"type":"deprecation","body":{"effectiveDirective":"img-src","blockedURL":"inline"}}"#;
        for content_type in TYPES {
            assert_eq!(violations(content_type, raw), Some(vec![]));
        }
    }

    #[test]
    fn what_was_refused_before_single_reports_were_read_stays_refused() {
        let nested = format!(r#"{{"type":"csp-violation","body":{}1{}}}"#, r#"{"a":"#.repeat(500), "}".repeat(500));
        for content_type in TYPES {
            for raw in [
                "",
                "nope",
                "null",
                "7",
                "{}",
                r#"{"type":"csp-violation"}"#,
                r#"{"type":"csp-violation","body":null}"#,
                r#"{"type":"csp-violation","body":"img-src"}"#,
                r#"{"type":"csp-violation","body":[]}"#,
                r#"{"type":"csp-violation","body":{"effectiveDirective":"img-src""#,
                nested.as_str(),
            ] {
                assert_eq!(violations(content_type, raw), None, "{content_type} {raw}");
            }
        }
        let list = format!("[{}]", FROM_SAFARI[0].0);
        assert_eq!(violations("application/csp-report", &list), None);
        assert_eq!(violations("application/json", &list), None);
        let older = r#"{"csp-report":{"effective-directive":"img-src","blocked-uri":"inline"}}"#;
        assert_eq!(violations("application/reports+json", older), None);
    }

    #[test]
    fn a_list_of_thousands_is_cut() {
        let list = format!("[{}]", vec![FROM_SAFARI[0].0; 3000].join(","));
        assert_eq!(violations("application/reports+json", &list).unwrap().len(), MAX_REPORTS);
    }

    #[test]
    fn the_older_form_wins_when_a_report_carries_both() {
        let raw = r#"{"type":"csp-violation","body":{"effectiveDirective":"img-src"},"csp-report":{"effective-directive":"font-src"}}"#;
        assert_eq!(violations("application/csp-report", raw).unwrap()[0].directive, "font-src");
        assert_eq!(violations("application/reports+json", raw), None);
    }
}
