use std::path::PathBuf;
use std::sync::Arc;
use std::time::SystemTime;

use axum::extract::{Query, State};
use axum::http::{HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Json;
use chrono::Utc;
use serde::Deserialize;
use serde_json::{json, Value};
use tokio::io::{AsyncReadExt, AsyncSeekExt, AsyncWriteExt};
use tokio::sync::Mutex;
use uuid::Uuid;

use crate::auth::client_ip;
use crate::{private, signed_in, App, Refusal};

pub(crate) const SHOWN: usize = 20;
pub(crate) const PAGE: usize = 50;
const MAX_ACTOR_CHARS: usize = 64;
pub(crate) const OUTCOME: &str = "boards.done";

#[derive(Clone)]
pub(crate) struct Audit {
    path: PathBuf,
    lock: Arc<Mutex<()>>,
    parsed: Arc<std::sync::Mutex<Option<Parsed>>>,
}

type Lines = Arc<Vec<(u64, Value)>>;

struct Parsed {
    len: u64,
    modified: SystemTime,
    lines: Lines,
}

fn unreadable() -> Refusal {
    Refusal(StatusCode::SERVICE_UNAVAILABLE, "audit log unreadable", "retry")
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum Kind {
    Cap,
    Login,
    Accounts,
    Other,
    Changes,
}

pub(crate) fn kind_of(action: &str) -> Kind {
    match action {
        "groups_cap.set" | "groups_cap.refused" => Kind::Cap,
        "login" | "login.failed" | "logout" | "github.login" | "github.signin" | "github.denied" => Kind::Login,
        a if a.starts_with("account.") || a.starts_with("admin.") => Kind::Accounts,
        _ => Kind::Other,
    }
}

fn matches(want: Kind, got: Kind) -> bool {
    match want {
        Kind::Changes => got != Kind::Login,
        k => got == k,
    }
}

pub(crate) fn line(actor: &str, headers: &HeaderMap, action: &str) -> Value {
    json!({ "at": Utc::now().to_rfc3339(), "actor": actor, "ip": client_ip(headers), "action": action })
}

fn with_outcomes(lines: Vec<(u64, Value)>) -> Vec<(u64, Value)> {
    let outcome = |v: &Value| v.get("action").and_then(Value::as_str) == Some(OUTCOME);
    let statuses: std::collections::HashMap<String, Value> = lines
        .iter()
        .filter(|(_, v)| outcome(v))
        .filter_map(|(_, v)| Some((v.get("ref")?.as_str()?.to_owned(), v.get("status").cloned().unwrap_or(Value::Null))))
        .collect();
    lines
        .into_iter()
        .filter(|(_, v)| !outcome(v))
        .map(|(n, mut v)| {
            if let Some(status) = v.get("ref").and_then(Value::as_str).and_then(|r| statuses.get(r)) {
                v["failed"] = json!(!status.as_u64().is_some_and(|s| (200..300).contains(&s)));
                v["status"] = status.clone();
            }
            (n, v)
        })
        .collect()
}

async fn ends_mid_line(f: &mut tokio::fs::File) -> std::io::Result<bool> {
    if f.metadata().await?.len() == 0 {
        return Ok(false);
    }
    f.seek(std::io::SeekFrom::End(-1)).await?;
    Ok(f.read_u8().await? != b'\n')
}

#[derive(Default)]
pub(crate) struct Filter {
    pub(crate) before: Option<u64>,
    pub(crate) actor: Option<String>,
    pub(crate) kind: Option<Kind>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct SignIn {
    pub(crate) at: String,
    pub(crate) login: Option<String>,
}

pub(crate) struct Found {
    pub(crate) rows: Vec<Value>,
    pub(crate) more: bool,
    pub(crate) actors: Vec<String>,
}

impl Audit {
    pub(crate) fn new(path: PathBuf) -> Self {
        Audit { path, lock: Arc::new(Mutex::new(())), parsed: Arc::new(std::sync::Mutex::new(None)) }
    }

    pub(crate) async fn write(&self, line: &Value) -> std::io::Result<()> {
        let _held = self.lock.lock().await;
        let mut f = tokio::fs::OpenOptions::new().create(true).read(true).append(true).open(&self.path).await?;
        let gap = if ends_mid_line(&mut f).await? { "\n" } else { "" };
        f.write_all(format!("{gap}{line}\n").as_bytes()).await?;
        f.sync_data().await?;
        log::info!("audit: {line}");
        Ok(())
    }

    pub(crate) async fn try_write(&self, line: &Value) {
        if let Err(e) = self.write(line).await {
            log::error!("audit: could not write {line}: {e}");
        }
    }

    fn cached(&self, len: u64, modified: SystemTime) -> Option<Lines> {
        let parsed = self.parsed.lock().unwrap_or_else(|p| p.into_inner());
        parsed.as_ref().filter(|p| p.len == len && p.modified == modified).map(|p| p.lines.clone())
    }

    fn keep(&self, parsed: Option<Parsed>) {
        *self.parsed.lock().unwrap_or_else(|p| p.into_inner()) = parsed;
    }

    async fn numbered(&self) -> Result<Lines, Refusal> {
        let failed = |e: std::io::Error| {
            log::error!("audit: read {}: {e}", self.path.display());
            unreadable()
        };
        let meta = match tokio::fs::metadata(&self.path).await {
            Ok(m) => m,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                self.keep(None);
                return Ok(Arc::new(Vec::new()));
            }
            Err(e) => return Err(failed(e)),
        };
        let modified = meta.modified().ok();
        if let Some(lines) = modified.and_then(|m| self.cached(meta.len(), m)) {
            return Ok(lines);
        }
        let text = match tokio::fs::read(&self.path).await {
            Ok(raw) => String::from_utf8_lossy(&raw).into_owned(),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                self.keep(None);
                return Ok(Arc::new(Vec::new()));
            }
            Err(e) => return Err(failed(e)),
        };
        let lines: Lines = Arc::new(with_outcomes(
            text.lines()
                .enumerate()
                .filter_map(|(i, l)| serde_json::from_str::<Value>(l).ok().filter(Value::is_object).map(|v| (i as u64 + 1, v)))
                .collect(),
        ));
        self.keep(modified.map(|modified| Parsed { len: meta.len(), modified, lines: lines.clone() }));
        Ok(lines)
    }

    pub(crate) async fn github_signins(&self) -> Result<std::collections::HashMap<u64, SignIn>, Refusal> {
        let mut last = std::collections::HashMap::new();
        for (_, v) in self.numbered().await?.iter() {
            if v.get("action").and_then(Value::as_str) != Some("github.signin") {
                continue;
            }
            let (Some(id), Some(at)) = (v.get("github_id").and_then(Value::as_u64), v.get("at").and_then(Value::as_str)) else { continue };
            let login = v.get("github").and_then(Value::as_str).filter(|l| !l.is_empty()).map(str::to_owned);
            last.insert(id, SignIn { at: at.to_owned(), login });
        }
        Ok(last)
    }

    pub(crate) async fn for_target(&self, id: Uuid) -> Result<Vec<Value>, Refusal> {
        let id = id.to_string();
        Ok(self
            .numbered()
            .await?
            .iter()
            .rev()
            .map(|(_, v)| v)
            .filter(|v| v.get("target_id").and_then(Value::as_str) == Some(id.as_str()))
            .take(SHOWN)
            .cloned()
            .collect())
    }

    pub(crate) async fn find(&self, f: &Filter) -> Result<Found, Refusal> {
        let all = self.numbered().await?;
        let mut actors: Vec<String> = all.iter().filter_map(|(_, v)| v.get("actor").and_then(Value::as_str)).filter(|a| !a.is_empty()).map(str::to_owned).collect();
        actors.sort();
        actors.dedup();
        let mut hits = all
            .iter()
            .rev()
            .filter(|(n, _)| f.before.is_none_or(|b| *n < b))
            .filter(|(_, v)| f.actor.as_deref().is_none_or(|a| v.get("actor").and_then(Value::as_str) == Some(a)))
            .filter(|(_, v)| f.kind.is_none_or(|k| matches(k, kind_of(v.get("action").and_then(Value::as_str).unwrap_or("")))))
            .map(|(n, v)| {
                let mut v = v.clone();
                v["id"] = json!(n);
                v
            });
        let rows: Vec<Value> = hits.by_ref().take(PAGE).collect();
        let more = hits.next().is_some();
        Ok(Found { rows, more, actors })
    }
}

#[derive(Deserialize)]
pub(crate) struct ListQuery {
    before: Option<u64>,
    actor: Option<String>,
    kind: Option<Kind>,
}

pub(crate) fn filter_from(q: ListQuery) -> Result<Filter, Refusal> {
    let actor = q.actor.map(|a| a.trim().to_owned()).filter(|a| !a.is_empty());
    if actor.as_ref().is_some_and(|a| a.chars().count() > MAX_ACTOR_CHARS || a.chars().any(char::is_control)) {
        return Err(Refusal(StatusCode::BAD_REQUEST, "not an admin name", "actor"));
    }
    Ok(Filter { before: q.before, actor, kind: q.kind })
}

pub(crate) async fn list(State(app): State<App>, headers: HeaderMap, Query(q): Query<ListQuery>) -> Result<Response, Refusal> {
    signed_in(&app, &headers).await?;
    let f = filter_from(q)?;
    let found = app.audit.find(&f).await?;
    Ok(private(Json(json!({ "rows": found.rows, "more": found.more, "actors": found.actors })).into_response()))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn dir() -> PathBuf {
        let dir = std::env::temp_dir().join(format!("admin-audit-{}", Uuid::from_u128(rand::random())));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn target(id: Uuid, group: &str) -> String {
        json!({ "at": "2026-12-07T00:00:00Z", "actor": "test", "ip": "10.0.0.1", "action": "group.add", "target_id": id, "target_name": "bob", "group": group, "role": "member" }).to_string()
    }

    #[tokio::test]
    async fn past_lines_read_back_newest_first_for_one_target() {
        let dir = dir();
        let audit = Audit::new(dir.join("actions.jsonl"));
        let bob = Uuid::from_u128(rand::random());
        let amy = Uuid::from_u128(rand::random());
        assert!(audit.for_target(bob).await.unwrap().is_empty());
        let text = [target(bob, "one"), target(amy, "two"), "not json".into(), target(bob, "three")].join("\n");
        std::fs::write(dir.join("actions.jsonl"), format!("{text}\n")).unwrap();
        let got = audit.for_target(bob).await.unwrap();
        let groups: Vec<_> = got.iter().map(|v| v["group"].as_str().unwrap().to_string()).collect();
        assert_eq!(groups, ["three", "one"]);
        assert_eq!(got[0]["actor"], "test");
        audit.write(&json!({ "action": "groups_cap.set", "target_id": bob, "from": null, "to": 5 })).await.unwrap();
        let got = audit.for_target(bob).await.unwrap();
        assert_eq!(got.len(), 3);
        assert_eq!(got[0]["action"], "groups_cap.set");
        assert_eq!(got[0]["to"], 5);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[tokio::test]
    async fn the_log_pages_newest_first_and_filters_by_admin_and_kind() {
        let dir = dir();
        let audit = Audit::new(dir.join("actions.jsonl"));
        let empty = audit.find(&Filter::default()).await.unwrap();
        assert!(empty.rows.is_empty() && !empty.more && empty.actors.is_empty());
        for i in 0..(PAGE + 5) {
            let (actor, action) = if i % 3 == 0 { ("amy", "login") } else { ("test", "groups_cap.set") };
            audit.write(&json!({ "actor": actor, "action": action, "to": i })).await.unwrap();
        }
        audit.write(&json!({ "actor": "", "action": "login.failed" })).await.unwrap();
        let first = audit.find(&Filter::default()).await.unwrap();
        assert_eq!(first.rows.len(), PAGE);
        assert!(first.more);
        assert_eq!(first.actors, ["amy", "test"]);
        assert_eq!(first.rows[0]["action"], "login.failed");
        assert_eq!(first.rows[1]["to"], PAGE + 4);
        let last = first.rows.last().unwrap()["id"].as_u64().unwrap();
        let rest = audit.find(&Filter { before: Some(last), ..Filter::default() }).await.unwrap();
        assert_eq!(rest.rows.len(), 6);
        assert!(!rest.more);
        assert_eq!(rest.rows.last().unwrap()["id"], 1);
        let amy = audit.find(&Filter { actor: Some("amy".into()), ..Filter::default() }).await.unwrap();
        assert!(amy.rows.iter().all(|v| v["actor"] == "amy" && v["action"] == "login"));
        assert_eq!(amy.rows.len(), (PAGE + 5).div_ceil(3));
        let logins = audit.find(&Filter { kind: Some(Kind::Login), ..Filter::default() }).await.unwrap();
        assert_eq!(logins.rows.len(), amy.rows.len() + 1);
        let changes = audit.find(&Filter { kind: Some(Kind::Changes), ..Filter::default() }).await.unwrap();
        assert!(changes.rows.iter().all(|v| v["action"] == "groups_cap.set"));
        assert_eq!(changes.rows.len(), PAGE.min(PAGE + 5 - amy.rows.len()));
        let caps = audit.find(&Filter { actor: Some("test".into()), kind: Some(Kind::Cap), ..Filter::default() }).await.unwrap();
        assert!(caps.rows.iter().all(|v| v["action"] == "groups_cap.set"));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[tokio::test]
    async fn an_unchanged_log_is_parsed_once_and_a_changed_one_again() {
        let dir = dir();
        let audit = Audit::new(dir.join("actions.jsonl"));
        audit.write(&json!({ "actor": "amy", "action": "login" })).await.unwrap();
        let first = audit.numbered().await.unwrap();
        let again = audit.clone().numbered().await.unwrap();
        assert!(Arc::ptr_eq(&first, &again));
        assert_eq!(first.len(), 1);
        audit.write(&json!({ "actor": "bob", "action": "logout" })).await.unwrap();
        let grown = audit.numbered().await.unwrap();
        assert!(!Arc::ptr_eq(&first, &grown));
        assert_eq!(grown.len(), 2);
        assert_eq!(audit.find(&Filter::default()).await.unwrap().actors, ["amy", "bob"]);
        let line = format!("{}\n", json!({ "actor": "cat", "action": "login" }));
        std::fs::write(dir.join("actions.jsonl"), &line).unwrap();
        let replaced = audit.numbered().await.unwrap();
        assert_eq!(replaced.len(), 1);
        assert_eq!(replaced[0].1["actor"], "cat");
        std::fs::remove_file(dir.join("actions.jsonl")).unwrap();
        assert!(audit.numbered().await.unwrap().is_empty());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[tokio::test]
    async fn an_unreadable_log_is_an_error_not_an_empty_list() {
        let dir = dir();
        let audit = Audit::new(dir.clone());
        let err = audit.find(&Filter::default()).await.err().unwrap();
        assert_eq!(err.0, StatusCode::SERVICE_UNAVAILABLE);
        assert_eq!(err.1, "audit log unreadable");
        assert!(audit.for_target(Uuid::nil()).await.is_err());
        assert!(audit.github_signins().await.is_err());
        let missing = Audit::new(dir.join("none.jsonl"));
        assert!(missing.find(&Filter::default()).await.unwrap().rows.is_empty());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[tokio::test]
    async fn a_line_cut_off_halfway_costs_only_itself() {
        let dir = dir();
        let path = dir.join("actions.jsonl");
        let audit = Audit::new(path.clone());
        audit.write(&json!({ "actor": "amy", "action": "login" })).await.unwrap();
        let mut cut = std::fs::read(&path).unwrap();
        cut.extend_from_slice(&"{\"actor\":\"amy\",\"body\":\"caf\u{e9}".as_bytes()[..27]);
        assert!(std::str::from_utf8(&cut).is_err());
        std::fs::write(&path, &cut).unwrap();
        assert_eq!(audit.find(&Filter::default()).await.unwrap().rows.len(), 1);
        audit.write(&json!({ "actor": "bob", "action": "logout" })).await.unwrap();
        audit.write(&json!({ "actor": "cat", "action": "login" })).await.unwrap();
        let rows = audit.find(&Filter::default()).await.unwrap().rows;
        assert_eq!(rows.iter().map(|v| v["actor"].as_str().unwrap()).collect::<Vec<_>>(), ["cat", "bob", "amy"]);
        assert_eq!(std::fs::read(&path).unwrap().iter().filter(|b| **b == b'\n').count(), 4);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[tokio::test]
    async fn board_outcomes_mark_their_attempt_and_old_lines_read_as_before() {
        let dir = dir();
        let audit = Audit::new(dir.join("actions.jsonl"));
        let old = json!({ "at": "2026-12-01T00:00:00Z", "actor": "amy", "ip": "10.0.0.1", "action": "boards.post", "path": "boards", "body": { "slug": "old" } });
        let refused = Uuid::from_u128(rand::random());
        let done = Uuid::from_u128(rand::random());
        let silent = Uuid::from_u128(rand::random());
        let pending = Uuid::from_u128(rand::random());
        let attempt = |r: Uuid, path: &str| json!({ "actor": "amy", "action": "boards.post", "path": path, "ref": r });
        let outcome = |r: Uuid, status: Option<u16>| json!({ "actor": "amy", "action": OUTCOME, "ref": r, "status": status });
        for v in [
            old.clone(),
            attempt(refused, "boards"),
            attempt(done, "board-bans"),
            attempt(silent, "news"),
            outcome(done, Some(201)),
            outcome(refused, Some(409)),
            outcome(silent, None),
            attempt(pending, "boards/tech/archive"),
        ] {
            audit.write(&v).await.unwrap();
        }
        let rows = audit.find(&Filter::default()).await.unwrap().rows;
        assert_eq!(rows.len(), 5);
        assert!(rows.iter().all(|v| v["action"] != OUTCOME));
        let by = |path: &str| rows.iter().find(|v| v["path"] == path).unwrap().clone();
        assert_eq!((by("boards")["failed"].clone(), by("boards")["status"].clone()), (json!(true), json!(409)));
        assert_eq!((by("board-bans")["failed"].clone(), by("board-bans")["status"].clone()), (json!(false), json!(201)));
        assert_eq!((by("news")["failed"].clone(), by("news")["status"].clone()), (json!(true), Value::Null));
        assert!(by("boards/tech/archive").get("failed").is_none());
        let first = rows.last().unwrap();
        assert_eq!(first["id"], 1);
        assert!(first.get("failed").is_none() && first.get("status").is_none());
        let mut back = first.clone();
        back.as_object_mut().unwrap().remove("id");
        assert_eq!(back, old);
        let newest = &rows[0];
        assert_eq!((newest["id"].as_u64(), newest["path"].as_str()), (Some(8), Some("boards/tech/archive")));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn kinds_group_actions() {
        assert_eq!(kind_of("groups_cap.set"), Kind::Cap);
        assert_eq!(kind_of("groups_cap.refused"), Kind::Cap);
        assert_eq!(kind_of("login"), Kind::Login);
        assert_eq!(kind_of("login.failed"), Kind::Login);
        assert_eq!(kind_of("logout"), Kind::Login);
        assert_eq!(kind_of("group.add"), Kind::Other);
        for a in [
            "admin.created",
            "admin.password_reset",
            "admin.revoked",
            "admin.refused",
            "account.created",
            "account.levels_set",
            "account.password_reset",
            "account.password_changed",
            "account.removed",
            "account.refused",
        ] {
            assert_eq!(kind_of(a), Kind::Accounts, "{a}");
        }
        assert_eq!(serde_json::from_value::<Kind>(json!("accounts")).unwrap(), Kind::Accounts);
        assert!(serde_json::from_value::<Kind>(json!("admins")).is_err());
    }

    #[test]
    fn admin_names_in_the_filter_are_checked() {
        let q = |a: &str| ListQuery { before: None, actor: Some(a.into()), kind: None };
        assert_eq!(filter_from(q("  ")).unwrap().actor, None);
        assert_eq!(filter_from(q(" test ")).unwrap().actor.as_deref(), Some("test"));
        assert!(filter_from(q("a\nb")).is_err());
        assert!(filter_from(q(&"a".repeat(65))).is_err());
    }
}
