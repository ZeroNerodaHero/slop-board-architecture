use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use axum::extract::State;
use axum::http::{HeaderMap, StatusCode};
use axum::Json;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::live_follow::vnum;
use crate::script_run;
use crate::slot_ctl::{deploy_lock, pull_due, pull_now, Runner, BUSY};

pub(crate) const HEALTH_URL: &str = "http://127.0.0.1:3002/health";
pub(crate) const SWAP_WAIT: Duration = Duration::from_secs(60);
pub(crate) const HEALTH_EVERY: Duration = Duration::from_secs(2);
pub(crate) const SIGN_INS: [&str; 1] = ["github"];
const GITHUB_FILES_CAP: usize = 300;
const NOTHING_CHANGED: i32 = 3;
const DEPLOY_LOCKED: i32 = 75;
const ROLLBACK_LIMIT: Duration = Duration::from_secs(5 * 60);
const ROLLBACK_TRIES: usize = 2;
const SWITCHING: &str = "switching monitor to ";
const BAD_SETTINGS: [(i32, &str); 3] = [
    (4, "STATS_GITHUB_CLIENT_ID is empty"),
    (5, "STATS_GITHUB_CLIENT_SECRET is empty"),
    (6, "STATS_GITHUB_ALLOWED_IDS is not a comma list of numbers"),
];
const AGENT_FILE: &str = "api/src/agent.rs";
const COMPOSE_FILES: [&str; 2] = ["monitor/docker-compose.yml", "monitor/beside-app.yml"];
const MONITOR_FILES: [&str; 29] = [
    "api/src/live_follow.rs",
    "api/src/live_train.rs",
    "api/src/runner_follow.rs",
    "api/src/slot_ctl.rs",
    "api/src/slots.rs",
    "api/src/script_run.rs",
    "api/src/stats_follow.rs",
    "api/src/github_gate.rs",
    "api/src/stats_sessions.rs",
    "api/src/agent.rs",
    "api/src/architecture.rs",
    "api/src/architecture.json",
    "api/src/fault_log.rs",
    "api/src/fleet.rs",
    "api/src/machine.rs",
    "api/src/net_hash.rs",
    "api/src/outside.rs",
    "api/src/ratelimit.rs",
    "api/src/release.rs",
    "api/src/sensors.rs",
    "api/src/timings.rs",
    "api/src/auth.rs",
    "api/src/main.rs",
    "api/src/stats-icon-32.png",
    "api/src/stats-icon-180.png",
    "api/Cargo.toml",
    "api/Dockerfile",
    "Cargo.toml",
    "Cargo.lock",
];

pub(crate) fn touches_monitor(path: &str) -> bool {
    path.starts_with("api/src/monitor") || MONITOR_FILES.contains(&path)
}

#[derive(Clone, Default, Debug, PartialEq, Eq)]
pub(crate) struct Change {
    pub(crate) monitor: bool,
    pub(crate) compose: bool,
    pub(crate) agents: bool,
    pub(crate) unchecked: Option<String>,
}

pub(crate) fn change_of(compare: &Value) -> Change {
    let mut c = Change::default();
    match compare["status"].as_str() {
        Some("ahead") => {}
        Some(s) => c.unchecked = Some(format!("the new tag is {s} of the running one")),
        None => c.unchecked = Some("no compare status".into()),
    }
    let files = compare["files"].as_array().cloned().unwrap_or_default();
    if files.len() >= GITHUB_FILES_CAP {
        c.unchecked = Some(format!("{} files changed, too many to check", files.len()));
    }
    for f in &files {
        for name in [f["filename"].as_str(), f["previous_filename"].as_str()].into_iter().flatten() {
            c.monitor |= touches_monitor(name);
            c.compose |= COMPOSE_FILES.contains(&name);
            c.agents |= name == AGENT_FILE;
        }
    }
    c
}

#[derive(Clone, Default, Serialize, Deserialize, PartialEq, Eq, Debug)]
pub(crate) struct Run {
    #[serde(default)]
    pub(crate) version: String,
    #[serde(default)]
    pub(crate) from: String,
    #[serde(default)]
    pub(crate) at: String,
    #[serde(default)]
    pub(crate) status: String,
    #[serde(default)]
    pub(crate) error: String,
    #[serde(default)]
    pub(crate) not_pulled: bool,
    #[serde(default)]
    pub(crate) pulls: u32,
    #[serde(default)]
    pub(crate) since: String,
}

impl Run {
    pub(crate) fn new(version: &str, from: &str, status: &str, error: &str) -> Run {
        Run { version: version.into(), from: from.into(), at: chrono::Utc::now().to_rfc3339(), status: status.into(), error: error.into(), ..Run::default() }
    }

    pub(crate) fn again(&self) -> Option<chrono::DateTime<chrono::Utc>> {
        pull_due(&self.at, self.pulls).filter(|_| self.refused())
    }

    pub(crate) fn due(&self, build: &str, latest: &str) -> bool {
        self.from == build && self.version == latest && pull_now(self.again())
    }

    pub(crate) fn closed(self) -> Run {
        Run { not_pulled: false, pulls: 0, since: String::new(), ..self }
    }

    pub(crate) fn start(&self, version: &str, build: &str) -> Run {
        let open = self.refused() && self.from == build;
        Run {
            pulls: if open && self.version == version { self.pulls } else { 0 },
            since: if open { self.since.clone() } else { String::new() },
            ..Run::new(version, build, "started", "")
        }
    }

    pub(crate) fn is_of(&self, runner: &Run) -> bool {
        runner.version.is_empty() || (runner.refused() && self.same(runner))
    }

    pub(crate) fn same(&self, runner: &Run) -> bool {
        runner.version == self.version && runner.from == self.from
    }

    fn refused(&self) -> bool {
        self.status == "failed" && self.not_pulled
    }

    fn ended(&self, runner: &Run) -> Run {
        if !runner.refused() {
            return runner.clone().closed();
        }
        let since = if self.since.is_empty() { &runner.at } else { &self.since };
        Run { pulls: self.pulls + 1, since: since.clone(), ..runner.clone() }
    }

    fn is_older(&self, than: &Run) -> bool {
        let time = |at: &str| chrono::DateTime::parse_from_rfc3339(at).ok();
        time(&self.at) < time(&than.at)
    }
}

pub(crate) fn pick(build: &str, latest: &str, last: &Run) -> Result<String, String> {
    let Some(on) = vnum(build) else { return Err(format!("running {build}, not a v tag")) };
    let Some(n) = vnum(latest) else { return Err(format!("not a v tag {latest}")) };
    if on >= n {
        return Err(format!("current {build}"));
    }
    match vnum(&last.version) {
        Some(tried) if tried > n => Err(format!("already tried {}", last.version)),
        Some(tried) if tried == n => Err(match last.status.as_str() {
            "started" => format!("swapping to {latest} from {}", last.from),
            "ok" => format!("held at {build} by hand"),
            s => format!("{latest} {s}, waits for a newer tag"),
        }),
        _ => Ok(latest.to_owned()),
    }
}

pub(crate) fn settle(last: &Run, build: &str, runner: Option<&Run>) -> Option<Run> {
    if last.status != "started" {
        return None;
    }
    match runner {
        Some(r) if r.version == last.version && r.from == last.from && r.status != "started" && !(last.pulls > 0 && r.not_pulled && r.is_older(last)) => Some(last.ended(r)),
        Some(r) if r.version == last.version && r.from == last.from && r.status != "started" => Some(Run { status: "cut off".into(), error: "the runner has no record of it".into(), ..last.clone() }),
        Some(r) if r.version == last.version && r.from == last.from => None,
        _ if build == last.version => Some(Run { status: "ok".into(), ..last.clone() }),
        Some(_) => Some(Run { status: "cut off".into(), error: "the runner has no record of it".into(), ..last.clone() }),
        None => None,
    }
}

pub(crate) fn health_ok(h: &Value, build: &str, kept: &[String]) -> Result<(), String> {
    if h["ok"].as_bool() != Some(true) {
        return Err("health is not ok".into());
    }
    let shown = [h["version"].as_str(), h["build"].as_str()];
    if !shown.contains(&Some(build)) {
        return Err(format!("health says build {}", shown.into_iter().flatten().next().unwrap_or("unknown")));
    }
    for name in SIGN_INS {
        let read = h["sign_ins"][name].as_str().unwrap_or("not shown");
        if kept.iter().any(|k| k == name) && read != "loaded" {
            return Err(format!("{name} sign-ins {read}"));
        }
        if matches!(read, "damaged" | "unreadable" | "old" | "too big") {
            return Err(format!("{name} sign-ins {read}"));
        }
    }
    Ok(())
}

#[derive(Deserialize)]
pub(crate) struct Ask {
    version: String,
    from: String,
    #[serde(default)]
    sign_ins: Vec<String>,
}


fn refuse(code: StatusCode, error: &str) -> (StatusCode, Json<Value>) {
    (code, Json(json!({ "error": error })))
}

pub(crate) async fn ask(State(runner): State<Arc<Runner>>, headers: HeaderMap, Json(ask): Json<Ask>) -> Result<(StatusCode, Json<Value>), (StatusCode, Json<Value>)> {
    runner.signed_in(&headers)?;
    if vnum(&ask.version).is_none() || !crate::slots::version_ok(&ask.from) || ask.from == ask.version {
        return Err(refuse(StatusCode::BAD_REQUEST, "bad version"));
    }
    if ask.sign_ins.iter().any(|s| !SIGN_INS.contains(&s.as_str())) {
        return Err(refuse(StatusCode::BAD_REQUEST, "bad sign-in file"));
    }
    let Ok(held) = runner.busy.clone().try_lock_owned() else {
        return Err(refuse(StatusCode::LOCKED, BUSY));
    };
    let lock = match deploy_lock(&runner.root) {
        Ok(Some(lock)) => lock,
        Ok(None) => {
            log::warn!("stats {} waits: another deploy holds .deploy.lock", ask.version);
            return Err(refuse(StatusCode::LOCKED, BUSY));
        }
        Err(e) => {
            log::warn!("stats {}: could not open .deploy.lock: {e}", ask.version);
            return Err(refuse(StatusCode::SERVICE_UNAVAILABLE, "runner refused"));
        }
    };
    *runner.stats.lock().unwrap_or_else(|e| e.into_inner()) = Run::new(&ask.version, &ask.from, "started", "");
    log::info!("stats {} from {}: started", ask.version, ask.from);
    let runner = runner.clone();
    tokio::spawn(async move {
        let done = swap(&runner, &ask).await;
        let root = runner.root.clone();
        let _ = tokio::task::spawn_blocking(move || crate::slot_ctl::give_back(&root)).await;
        drop(lock);
        drop(held);
        if done.status == "ok" {
            log::info!("stats {} from {}: ok", done.version, done.from);
        } else {
            log::error!("stats {} from {}: {} ({})", done.version, done.from, done.status, done.error);
        }
        *runner.stats.lock().unwrap_or_else(|e| e.into_inner()) = done;
    });
    Ok((StatusCode::ACCEPTED, Json(json!({ "ok": true, "status": "started" }))))
}

pub(crate) async fn last(State(runner): State<Arc<Runner>>, headers: HeaderMap) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    runner.signed_in(&headers)?;
    let run = runner.stats.lock().unwrap_or_else(|e| e.into_inner()).clone();
    Ok(Json(serde_json::to_value(run).unwrap_or(Value::Null)))
}

async fn checkout(root: &Path, version: &str) -> Result<(), String> {
    let root = root.to_owned();
    let version = version.to_owned();
    tokio::task::spawn_blocking(move || crate::slot_ctl::checkout_release(&root, &version)).await.map_err(|_| "the edge checkout did not move, nothing ran".to_owned())?
}

struct Ended {
    code: i32,
    stopped: Option<String>,
    switching: bool,
    not_pulled: bool,
}

fn not_pulled(said: &str, version: &str) -> bool {
    let image = format!("nodentity-api:{version}");
    said.lines().map(str::trim_end).rfind(|line| !line.is_empty()).and_then(|line| line.strip_prefix("could not pull ")).is_some_and(|name| name.rsplit('/').next() == Some(image.as_str()))
}

async fn script(root: &Path, op: &str, version: &str, from: &str, limit: Duration) -> Result<Ended, String> {
    let script = root.join("scripts").join("stats-follow.sh");
    let root: PathBuf = root.to_owned();
    let label = format!("stats-follow {op} {version} {from}");
    let args = [op.to_owned(), version.to_owned(), from.to_owned()];
    let ran = tokio::task::spawn_blocking(move || {
        let safe = std::fs::canonicalize(&root).unwrap_or_else(|_| root.clone());
        let stop_at = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default() + limit;
        let mut cmd = std::process::Command::new(&script);
        cmd.args(&args)
            .env("DEPLOY_LOCK_HELD", "1")
            .env("SLOT_STOP_AT", stop_at.as_secs().to_string())
            .env_remove("SLOTS_RUNNER_TOKEN")
            .env_remove("SLOTS_DEPLOY_TOKEN")
            .env("GIT_CONFIG_COUNT", "1")
            .env("GIT_CONFIG_KEY_0", "safe.directory")
            .env("GIT_CONFIG_VALUE_0", &safe)
            .current_dir(&root);
        script_run::run(&mut cmd, limit, script_run::GRACE)
    })
    .await
    .map_err(|_| "the script did not run".to_owned())?
    .map_err(|_| "the script did not run".to_owned())?;
    let code = ran.status.and_then(|s| s.code()).unwrap_or(-1);
    let stopped = ran.stopped.then(|| script_run::stopped_after(limit));
    if let Some(why) = &stopped {
        log::error!("{label} {why}: {}", crate::slot_ctl::tail(&ran.stderr));
    } else if code != 0 {
        log::warn!("{label} failed ({code}): {}", crate::slot_ctl::tail(&ran.stderr));
    }
    let switching = String::from_utf8_lossy(&ran.stdout).lines().any(|l| l.starts_with(SWITCHING));
    let not_pulled = code == NOTHING_CHANGED && stopped.is_none() && !switching && not_pulled(&String::from_utf8_lossy(&ran.stderr), version);
    Ok(Ended { code, stopped, switching, not_pulled })
}

async fn healthy(runner: &Runner, build: &str, kept: &[String]) -> Result<(), String> {
    let deadline = Instant::now() + runner.wait;
    loop {
        let why = match runner.http.get(&runner.health_url).timeout(Duration::from_secs(5)).send().await {
            Ok(res) if res.status().is_success() => match res.json::<Value>().await {
                Ok(h) => match health_ok(&h, build, kept) {
                    Ok(()) => return Ok(()),
                    Err(why) => why,
                },
                Err(_) => "health is not json".to_owned(),
            },
            Ok(res) => format!("health answered {}", res.status().as_u16()),
            Err(_) => "health did not answer".to_owned(),
        };
        if Instant::now() >= deadline {
            return Err(format!("{why} after {}s", runner.wait.as_secs()));
        }
        tokio::time::sleep(runner.every).await;
    }
}

fn bad_setting(code: i32) -> Option<&'static str> {
    BAD_SETTINGS.iter().find(|(c, _)| *c == code).map(|(_, why)| *why)
}

async fn swap(runner: &Runner, ask: &Ask) -> Run {
    let done = |status: &str, error: &str| Run::new(&ask.version, &ask.from, status, error);
    if let Err(e) = checkout(&runner.root, &ask.version).await {
        return done("failed", &e);
    }
    let ended = match script(&runner.root, "swap", &ask.version, &ask.from, runner.limit.unwrap_or(script_run::LIMIT)).await {
        Err(e) => return done("failed", &e),
        Ok(ended) => ended,
    };
    if let Some(why) = &ended.stopped {
        if ended.code == NOTHING_CHANGED || (!ended.switching && healthy(runner, &ask.from, &ask.sign_ins).await.is_ok()) {
            return done("failed", &format!("{why}, nothing changed"));
        }
    }
    let why = match ended.code {
        NOTHING_CHANGED => return Run { not_pulled: ended.not_pulled, ..done("failed", "stopped before the switch, nothing changed") },
        DEPLOY_LOCKED => return done("failed", "another deploy is running"),
        code if bad_setting(code).is_some() => return done("held", bad_setting(code).unwrap_or_default()),
        0 => match healthy(runner, &ask.version, &ask.sign_ins).await {
            Ok(()) => return done("ok", ""),
            Err(why) => why,
        },
        code => ended.stopped.map(|why| format!("the switch {why}")).unwrap_or_else(|| format!("the switch failed ({code})")),
    };
    if let Err(e) = checkout(&runner.root, &ask.from).await {
        log::warn!("stats rollback to {} runs the {} scripts: {e}", ask.from, ask.version);
    }
    let mut back = Err("it did not run".to_owned());
    for _ in 0..ROLLBACK_TRIES {
        back = match script(&runner.root, "rollback", &ask.from, &ask.version, runner.limit.unwrap_or(ROLLBACK_LIMIT)).await {
            Ok(ended) if ended.code == 0 => healthy(runner, &ask.from, &ask.sign_ins).await,
            Ok(ended) => Err(ended.stopped.unwrap_or_else(|| format!("exit {}", ended.code))),
            Err(e) => Err(e),
        };
        if back.is_ok() {
            break;
        }
    }
    match back {
        Ok(()) => done("rolled back", &why),
        Err(e) => done("rollback failed", &format!("{why}; rollback to {} failed: {e}", ask.from)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::routing::get;
    use axum::Router;
    use std::sync::Mutex;

    const TOKEN: &str = "runner-token-0123456789abcdef0123";

    fn file(name: &str) -> Value {
        json!({ "filename": name, "status": "modified" })
    }

    #[test]
    fn a_monitor_file_counts_and_a_site_file_does_not() {
        for path in ["api/src/monitor.rs", "api/src/monitor.html", "api/src/monitor_gate.rs", "api/src/live_follow.rs", "api/src/slot_ctl.rs", "api/src/agent.rs", "Cargo.lock", "api/Dockerfile"] {
            assert!(change_of(&json!({ "status": "ahead", "files": [file(path)] })).monitor, "{path}");
        }
        for path in ["frontend/src/main.tsx", "api/src/chat.rs", "api/migrations/0009-x.sql", "admin/web/src/app.tsx", "docs/slots.md", "monitor/Caddyfile"] {
            let c = change_of(&json!({ "status": "ahead", "files": [file(path)] }));
            assert_eq!(c, Change::default(), "{path}");
        }
        let moved = change_of(&json!({ "status": "ahead", "files": [{ "filename": "api/src/old.rs", "previous_filename": "api/src/monitor_mod.rs", "status": "renamed" }] }));
        assert!(moved.monitor);
        let c = change_of(&json!({ "status": "ahead", "files": [file("api/src/agent.rs"), file("monitor/docker-compose.yml")] }));
        assert!(c.monitor && c.agents && c.compose && c.unchecked.is_none());
        assert!(change_of(&json!({ "status": "diverged", "files": [] })).unchecked.is_some());
        let many: Vec<Value> = (0..300).map(|i| file(&format!("f{i}"))).collect();
        assert!(change_of(&json!({ "status": "ahead", "files": many })).unchecked.is_some());
    }

    #[test]
    fn every_module_the_monitor_names_is_a_monitor_file() {
        for src in [include_str!("monitor.rs"), include_str!("monitor_gate.rs"), include_str!("monitor_mod.rs"), include_str!("slot_ctl.rs"), include_str!("live_follow.rs"), include_str!("ratelimit.rs")] {
            for (i, _) in src.match_indices("crate::") {
                let name: String = src[i + 7..].chars().take_while(|c| c.is_ascii_lowercase() || *c == '_').collect();
                if name.is_empty() || ["wait_for_signal", "listen_on", "connect_redis"].contains(&name.as_str()) {
                    continue;
                }
                assert!(touches_monitor(&format!("api/src/{name}.rs")), "api/src/{name}.rs");
            }
        }
    }

    #[test]
    fn the_script_pulls_before_it_changes_anything_and_says_so_last() {
        let text = include_str!("../../scripts/stats-follow.sh");
        let pull = text.find("docker pull -q \"$repo:$version\" >/dev/null || { echo \"could not pull $repo:$version\" >&2; exit 3; }").expect("the line the runner reads");
        for later in ["docker run --rm -v", "docker tag ", "up --dry-run", "up -d --no-deps --no-build monitor\n"] {
            assert!(text.rfind(later).unwrap() > pull, "{later}");
        }
        assert!(text.contains("repo=\"${images}nodentity-api\""));
        assert!(not_pulled("toomanyrequests\ncould not pull ghcr.io/o/nodentity-api:v901\n", "v901"));
        for said in ["", "could not pull ghcr.io/o/nodentity-api:v901", "could not pull ghcr.io/o/nodentity-api:v90\nbackup failed", "x could not pull ghcr.io/o/nodentity-api:v90", "could not pull ghcr.io/o/other-nodentity-api:v90"] {
            assert!(!not_pulled(said, "v90"), "{said}");
        }
    }

    #[test]
    fn an_old_answer_of_the_runner_is_not_the_end_of_a_later_try() {
        let at = |secs: i64| (chrono::Utc::now() - chrono::TimeDelta::seconds(secs)).to_rfc3339();
        let refused = |secs| Run { not_pulled: true, at: at(secs), ..run("v901", "failed") };
        let first = settle(&Run { at: at(100), ..run("v901", "started") }, "v900", Some(&refused(90))).unwrap();
        assert_eq!((first.pulls, first.since == first.at, first.again().is_some()), (1, true, true));
        let second = Run { at: at(20), ..first.start("v901", "v900") };
        assert_eq!((second.pulls, second.since == first.since), (1, true));
        assert_eq!(settle(&second, "v900", Some(&refused(90))).map(|r| r.status), Some("cut off".into()));
        assert_eq!(settle(&second, "v900", Some(&refused(10))).map(|r| (r.pulls, r.since)), Some((2, first.since.clone())));
        let ended = settle(&second, "v900", Some(&Run { at: at(10), ..run("v901", "rolled back") })).unwrap();
        assert_eq!((ended.pulls, ended.since.as_str(), ended.again()), (0, "", None));
        let newer = first.start("v902", "v900");
        assert_eq!((newer.pulls, newer.since == first.since), (0, true), "a newer tag has its own tries, the alert waits no longer");
        assert_eq!(first.start("v902", "v901").since, "");
    }

    fn run(version: &str, status: &str) -> Run {
        Run { version: version.into(), from: "v900".into(), status: status.into(), ..Run::default() }
    }

    #[test]
    fn a_newer_tag_goes_once_and_a_failed_one_waits_for_a_newer_tag() {
        let none = Run::default();
        assert_eq!(pick("v900", "v901", &none).as_deref(), Ok("v901"));
        assert_eq!(pick("v901", "v901", &none), Err("current v901".into()));
        assert_eq!(pick("dev", "v901", &none), Err("running dev, not a v tag".into()));
        assert_eq!(pick("v900", "abc1234", &none), Err("not a v tag abc1234".into()));
        assert_eq!(pick("v900", "v901", &run("v901", "rolled back")), Err("v901 rolled back, waits for a newer tag".into()));
        assert_eq!(pick("v900", "v901", &run("v901", "started")), Err("swapping to v901 from v900".into()));
        assert_eq!(pick("v900", "v901", &run("v901", "ok")), Err("held at v900 by hand".into()));
        assert_eq!(pick("v900", "v902", &run("v901", "rolled back")).as_deref(), Ok("v902"));
    }

    #[test]
    fn the_new_monitor_reads_how_its_swap_ended() {
        let started = run("v901", "started");
        assert_eq!(settle(&run("v901", "ok"), "v901", None), None);
        assert_eq!(settle(&started, "v900", Some(&run("v901", "rolled back"))).map(|r| r.status), Some("rolled back".into()));
        assert_eq!(settle(&started, "v900", Some(&started)), None, "still running");
        assert_eq!(settle(&started, "v901", None).map(|r| r.status), Some("ok".into()));
        assert_eq!(settle(&started, "v900", None), None, "no runner answer, ask again");
        assert_eq!(settle(&started, "v900", Some(&Run::default())).map(|r| r.status), Some("cut off".into()));
    }

    #[test]
    fn health_must_be_the_new_build_with_its_sign_ins_loaded() {
        let kept = vec!["github".to_owned()];
        let good = json!({ "ok": true, "build": "v901", "sign_ins": { "github": "loaded" } });
        assert_eq!(health_ok(&good, "v901", &kept), Ok(()));
        assert!(health_ok(&good, "v900", &kept).is_err(), "the old build still answering is not the new one");
        assert!(health_ok(&json!({ "ok": true, "build": "v901", "sign_ins": { "github": "none" } }), "v901", &kept).is_err());
        assert_eq!(health_ok(&json!({ "ok": true, "build": "v901", "sign_ins": { "github": "none" } }), "v901", &[]), Ok(()), "no file before, none after is fine");
        assert!(health_ok(&json!({ "ok": true, "build": "v901", "sign_ins": { "github": "damaged" } }), "v901", &[]).is_err());
        assert!(health_ok(&json!({ "ok": false, "build": "v901" }), "v901", &[]).is_err());
        assert_eq!(health_ok(&json!({ "ok": true, "build": "3a5b3db", "version": "v901" }), "v901", &[]), Ok(()), "the v tag counts when build is the commit");
        assert!(health_ok(&json!({ "ok": true, "build": "3a5b3db", "version": "v900" }), "v901", &[]).is_err());
    }

    fn fake_root(name: &str, swap_exit: i32) -> PathBuf {
        let root = std::env::temp_dir().join(format!("stats-follow-{name}-{}", crate::github_gate::random_hex()));
        std::fs::create_dir_all(root.join("scripts")).unwrap();
        let script = root.join("scripts").join("stats-follow.sh");
        script_run::write_script(&script, &format!("#!/bin/sh\necho \"$1 $2 $3 $DEPLOY_LOCK_HELD\" >> \"$(dirname \"$0\")/../ran\"\n[ \"$1\" = swap ] && exit {swap_exit}\nexit 0\n"));
        root
    }

    async fn listen(app: Router) -> String {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        format!("http://{addr}")
    }

    async fn monitor_health(build: Arc<Mutex<&'static str>>) -> String {
        listen(Router::new().route("/health", get(move || {
            let build = *build.lock().unwrap();
            async move { Json(json!({ "ok": true, "build": build, "sign_ins": { "github": "loaded" } })) }
        })))
        .await
    }

    async fn runner_at(root: &Path, health: &str) -> String {
        listen(crate::slot_ctl::runner_router_with(TOKEN.into(), root.to_owned(), format!("{health}/health"), Duration::from_millis(600), Duration::from_millis(50))).await
    }

    fn hung_root(name: &str, script: &str) -> PathBuf {
        let root = fake_root(name, 0);
        script_run::write_script(&root.join("scripts").join("stats-follow.sh"), &format!("#!/bin/bash\necho \"$1 $2 $3\" >> ran\n{script}\n"));
        root
    }

    async fn runner_within(root: &Path, health: &str, secs: u64) -> String {
        listen(crate::slot_ctl::stats_router_within(TOKEN.into(), root.to_owned(), format!("{health}/health"), Duration::from_millis(600), Duration::from_secs(secs))).await
    }

    #[tokio::test]
    async fn a_hung_swap_is_stopped_and_the_runner_takes_the_next_one() {
        let root = hung_root("hung", "[ \"$2\" = v901 ] || exit 0\necho $$ >> pids\nsleep 25 & echo $! >> pids; wait");
        let base = runner_within(&root, &monitor_health(Arc::new(Mutex::new("v900"))).await, 2).await;
        assert_eq!(ask_runner(&base).await.0, 202);
        let done = settled(&base).await;
        assert_eq!((done["status"].as_str(), done["error"].as_str()), (Some("failed"), Some("stopped after 2 seconds without finishing, nothing changed")), "{done}");
        assert_eq!(std::fs::read_to_string(root.join("ran")).unwrap(), "swap v901 v900\n", "the old monitor still answers, so it is left alone");
        for pid in std::fs::read_to_string(root.join("pids")).unwrap().lines() {
            let out = std::process::Command::new("ps").args(["-o", "stat=", "-p", pid]).output().unwrap();
            let stat = String::from_utf8_lossy(&out.stdout).trim().to_owned();
            assert!(stat.is_empty() || stat.starts_with('Z'), "{pid} is still there: {stat}");
        }
        assert!(deploy_lock(&root).unwrap().is_some(), ".deploy.lock is free again");
        assert_eq!(ask_runner(&base).await.0, 202, "the runner is free again");
        let _ = std::fs::remove_dir_all(&root);
    }

    #[tokio::test]
    async fn a_swap_stopped_in_the_middle_of_the_switch_brings_the_old_monitor_back() {
        let root = hung_root("midway", "if [ $1 = rollback ]; then [ -e tried ] && exit 0; touch tried; exit 1; fi\necho \"switching monitor to $2\"\nsleep 25");
        let base = runner_within(&root, &monitor_health(Arc::new(Mutex::new("v900"))).await, 2).await;
        assert_eq!(ask_runner(&base).await.0, 202);
        let done = settled(&base).await;
        assert_eq!((done["status"].as_str(), done["error"].as_str()), (Some("rolled back"), Some("the switch stopped after 2 seconds without finishing")), "{done}");
        assert_eq!(std::fs::read_to_string(root.join("ran")).unwrap(), "swap v901 v900\nrollback v900 v901\nrollback v900 v901\n", "a rollback that fails is tried once more");
        let _ = std::fs::remove_dir_all(&root);
    }

    #[tokio::test]
    async fn a_rollback_that_leaves_no_healthy_monitor_is_tried_once_more() {
        let root = fake_root("unhealthy", 1);
        let base = runner_at(&root, &monitor_health(Arc::new(Mutex::new("v901"))).await).await;
        assert_eq!(ask_runner(&base).await.0, 202);
        assert_eq!(settled(&base).await["status"].as_str(), Some("rollback failed"));
        assert_eq!(std::fs::read_to_string(root.join("ran")).unwrap(), "swap v901 v900 1\nrollback v900 v901 1\nrollback v900 v901 1\n");
        let _ = std::fs::remove_dir_all(&root);
    }

    #[tokio::test]
    async fn a_hung_rollback_ends_too() {
        let root = hung_root("both", "echo \"switching monitor to $2\"\nsleep 25");
        let base = runner_within(&root, &monitor_health(Arc::new(Mutex::new("v900"))).await, 1).await;
        assert_eq!(ask_runner(&base).await.0, 202);
        let done = settled(&base).await;
        assert_eq!(done["status"].as_str(), Some("rollback failed"), "{done}");
        assert!(deploy_lock(&root).unwrap().is_some(), ".deploy.lock is free again");
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn the_script_says_when_it_starts_to_switch() {
        let text = include_str!("../../scripts/stats-follow.sh");
        let said = text.find("echo \"switching $container to $version\"\ncompose \"$version\" \"$version\" up -d").expect("the line comes right before the switch");
        assert!(text[..said].contains("container=monitor\n") && text[..said].contains("SLOT_STOP_AT"));
        assert_eq!(SWITCHING, "switching monitor to ");
    }

    async fn ask_runner(base: &str) -> (u16, Value) {
        let res = reqwest::Client::new().post(format!("{base}/stats")).bearer_auth(TOKEN).json(&json!({ "version": "v901", "from": "v900", "sign_ins": ["github"] })).send().await.unwrap();
        (res.status().as_u16(), res.json().await.unwrap_or(json!({})))
    }

    async fn settled(base: &str) -> Value {
        for _ in 0..240 {
            let v: Value = reqwest::Client::new().get(format!("{base}/stats")).bearer_auth(TOKEN).send().await.unwrap().json().await.unwrap();
            if v["status"] != "started" {
                return v;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        panic!("the swap never ended");
    }

    #[tokio::test]
    async fn a_healthy_new_monitor_is_kept() {
        let root = fake_root("ok", 0);
        let build = Arc::new(Mutex::new("v901"));
        let base = runner_at(&root, &monitor_health(build).await).await;
        assert_eq!(ask_runner(&base).await.0, 202);
        let done = settled(&base).await;
        assert_eq!((done["status"].as_str(), done["version"].as_str(), done["from"].as_str()), (Some("ok"), Some("v901"), Some("v900")));
        assert_eq!(std::fs::read_to_string(root.join("ran")).unwrap(), "swap v901 v900 1\n", "no rollback");
        let _ = std::fs::remove_dir_all(&root);
    }

    #[tokio::test]
    async fn a_bad_health_rolls_back_to_the_old_tag() {
        let root = fake_root("bad", 0);
        let build = Arc::new(Mutex::new("v900"));
        let base = runner_at(&root, &monitor_health(build).await).await;
        assert_eq!(ask_runner(&base).await.0, 202);
        let done = settled(&base).await;
        assert_eq!(done["status"].as_str(), Some("rolled back"), "{done}");
        assert!(done["error"].as_str().unwrap().contains("health says build v900"), "{done}");
        assert_eq!(std::fs::read_to_string(root.join("ran")).unwrap(), "swap v901 v900 1\nrollback v900 v901 1\n");
        let _ = std::fs::remove_dir_all(&root);
    }

    #[tokio::test]
    async fn a_failed_switch_rolls_back_and_a_stop_before_it_does_not() {
        let root = fake_root("switch", 1);
        let base = runner_at(&root, &monitor_health(Arc::new(Mutex::new("v900"))).await).await;
        assert_eq!(ask_runner(&base).await.0, 202);
        assert_eq!(settled(&base).await["status"].as_str(), Some("rolled back"));
        assert_eq!(std::fs::read_to_string(root.join("ran")).unwrap().lines().count(), 2);
        let _ = std::fs::remove_dir_all(&root);
        let root = fake_root("before", 3);
        let base = runner_at(&root, &monitor_health(Arc::new(Mutex::new("v900"))).await).await;
        assert_eq!(ask_runner(&base).await.0, 202);
        assert_eq!(settled(&base).await["status"].as_str(), Some("failed"));
        assert_eq!(std::fs::read_to_string(root.join("ran")).unwrap(), "swap v901 v900 1\n", "nothing changed, nothing to roll back");
        let _ = std::fs::remove_dir_all(&root);
    }

    #[tokio::test]
    async fn a_bad_github_setting_holds_the_swap_naming_the_key_with_no_rollback() {
        for (code, key) in [(4, "STATS_GITHUB_CLIENT_ID"), (5, "STATS_GITHUB_CLIENT_SECRET"), (6, "STATS_GITHUB_ALLOWED_IDS")] {
            let root = fake_root("settings", code);
            let base = runner_at(&root, &monitor_health(Arc::new(Mutex::new("v900"))).await).await;
            assert_eq!(ask_runner(&base).await.0, 202);
            let done = settled(&base).await;
            assert_eq!(done["status"].as_str(), Some("held"), "{done}");
            assert!(done["error"].as_str().unwrap().starts_with(key), "{done}");
            assert_eq!(std::fs::read_to_string(root.join("ran")).unwrap(), "swap v901 v900 1\n");
            let _ = std::fs::remove_dir_all(&root);
        }
    }

    #[tokio::test]
    async fn a_held_deploy_lock_or_a_run_in_flight_answers_423_and_runs_nothing() {
        let root = fake_root("locked", 0);
        let base = runner_at(&root, &monitor_health(Arc::new(Mutex::new("v901"))).await).await;
        let held = deploy_lock(&root).unwrap().expect("the test takes the lock");
        let (code, body) = ask_runner(&base).await;
        assert_eq!((code, body["error"].as_str()), (423, Some(BUSY)));
        assert!(!root.join("ran").exists(), "nothing ran while the lock was held");
        drop(held);
        let slow = fake_root("slow", 0);
        script_run::write_script(&slow.join("scripts").join("stats-follow.sh"), "#!/bin/sh\necho \"$1\" >> \"$(dirname \"$0\")/../ran\"\nsleep 1\n");
        let base = runner_at(&slow, &monitor_health(Arc::new(Mutex::new("v901"))).await).await;
        assert_eq!(ask_runner(&base).await.0, 202);
        tokio::time::sleep(Duration::from_millis(200)).await;
        assert!(deploy_lock(&slow).unwrap().is_none(), "the swap holds the shared deploy lock");
        assert_eq!(ask_runner(&base).await.0, 423, "one swap at a time");
        assert_eq!(settled(&base).await["status"].as_str(), Some("ok"));
        assert!(deploy_lock(&slow).unwrap().is_some(), "the lock is let go after");
        let _ = std::fs::remove_dir_all(&root);
        let _ = std::fs::remove_dir_all(&slow);
    }

    #[tokio::test]
    async fn the_runner_wants_its_token_and_a_v_tag() {
        let root = fake_root("auth", 0);
        let base = runner_at(&root, "http://127.0.0.1:9").await;
        let c = reqwest::Client::new();
        assert_eq!(c.post(format!("{base}/stats")).json(&json!({ "version": "v901", "from": "v900" })).send().await.unwrap().status(), 401);
        assert_eq!(c.get(format!("{base}/stats")).send().await.unwrap().status(), 401);
        for bad in [json!({ "version": "abc1234", "from": "v900" }), json!({ "version": "v901", "from": "v9;id" }), json!({ "version": "v901", "from": "v901" }), json!({ "version": "v901", "from": "v900", "sign_ins": ["../x"] })] {
            assert_eq!(c.post(format!("{base}/stats")).bearer_auth(TOKEN).json(&bad).send().await.unwrap().status(), 400, "{bad}");
        }
        assert!(!root.join("ran").exists());
        let _ = std::fs::remove_dir_all(&root);
    }
}
