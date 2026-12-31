use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use axum::extract::State;
use axum::http::{HeaderMap, StatusCode};
use axum::Json;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::live_follow::vnum;
use crate::script_run;
use crate::slot_ctl::{deploy_lock, pull_due, pull_now, DeployLock, Runner, BUSY, FOLLOWER};

pub(crate) const NAME: &str = "slots-runner";
pub(crate) const NEXT: &str = "slots-runner-next";
pub(crate) const HELPER: &str = "slots-runner-follow";
pub(crate) const RECORD: &str = ".runner-follow.json";
pub(crate) const SSH_DIR: &str = "/etc/slots-runner/ssh";
pub(crate) const SOCKET: &str = "/var/run/docker.sock";
pub(crate) const WAIT: Duration = Duration::from_secs(60);
pub(crate) const EVERY: Duration = Duration::from_secs(2);
const LOCK_WAIT: Duration = Duration::from_secs(15);
const STEP: Duration = Duration::from_secs(60);
const PULL: Duration = Duration::from_secs(120);
const STOPPING: Duration = Duration::from_secs(15);
const STEPS_BEFORE_THE_OLD_ONE_IS_GONE: u32 = 4;
pub(crate) const CUT_OFF_AFTER: chrono::TimeDelta = chrono::TimeDelta::minutes(10);
const RUNNER_FILES: [&str; 19] = [
    "api/src/main.rs",
    "api/src/slot_ctl.rs",
    "api/src/slots.rs",
    "api/src/script_run.rs",
    "api/src/stats_follow.rs",
    "api/src/runner_follow.rs",
    "api/src/checkout-release.sh",
    "api/src/live_follow.rs",
    "api/src/live_train.rs",
    "api/src/github_gate.rs",
    "api/src/auth.rs",
    "api/src/release.rs",
    "api/src/ratelimit.rs",
    "api/src/stats_sessions.rs",
    "api/src/unix_http.rs",
    "api/Cargo.toml",
    "api/Dockerfile",
    "Cargo.toml",
    "Cargo.lock",
];

pub(crate) fn touches_runner(path: &str) -> bool {
    RUNNER_FILES.contains(&path)
}

pub(crate) fn switch(set: Option<&str>) -> bool {
    match set.map(|v| v.trim().to_ascii_lowercase()).as_deref() {
        None | Some("") | Some("on") | Some("true") | Some("1") | Some("yes") => true,
        Some("off") | Some("false") | Some("0") | Some("no") => false,
        Some(v) => {
            log::warn!("SLOTS_RUNNER_FOLLOWS_MAIN={v} is not on or off; the runner does not follow main");
            false
        }
    }
}

pub(crate) fn own_version(build_version: Option<&str>, build: Option<&str>) -> String {
    [build_version, build].into_iter().flatten().map(str::trim).find(|v| vnum(v).is_some()).or(build.map(str::trim).filter(|b| !b.is_empty())).unwrap_or("dev").to_owned()
}

#[derive(Clone, Default, Serialize, Deserialize, PartialEq, Eq, Debug)]
pub(crate) struct Last {
    #[serde(default)]
    pub(crate) action: String,
    #[serde(default)]
    pub(crate) version: String,
    #[serde(default)]
    pub(crate) from: String,
    #[serde(default)]
    pub(crate) at: String,
    #[serde(default)]
    pub(crate) error: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub(crate) bad: String,
    #[serde(default, skip_serializing_if = "none")]
    pub(crate) pulls: u32,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub(crate) since: String,
}

fn none(count: &u32) -> bool {
    *count == 0
}

impl Last {
    pub(crate) fn new(action: &str, version: &str, from: &str, error: &str) -> Last {
        Last { action: action.into(), version: version.into(), from: from.into(), at: chrono::Utc::now().to_rfc3339(), error: error.into(), ..Last::default() }
    }

    fn again(&self) -> Option<chrono::DateTime<chrono::Utc>> {
        pull_due(&self.at, self.pulls).filter(|_| self.action == "failed")
    }

    fn start(&self, version: &str, own: &str) -> Last {
        let open = self.action == "failed" && self.pulls > 0 && self.from == own;
        Last {
            pulls: if open && self.version == version { self.pulls } else { 0 },
            since: if open { self.since.clone() } else { String::new() },
            ..Last::new("started", version, own, "")
        }
    }

    fn settled(&self) -> Last {
        Last { pulls: 0, since: String::new(), ..self.clone() }
    }

    fn not_pulled(&self, why: &str) -> Last {
        let failed = Last::new("failed", &self.version, &self.from, why);
        let since = if self.since.is_empty() { failed.at.clone() } else { self.since.clone() };
        Last { pulls: self.pulls + 1, since, ..failed }
    }

    fn undone(&self) -> Option<(&str, &str)> {
        match self.action.as_str() {
            "rolled back" | "rollback failed" => Some((&self.version, &self.action)),
            _ => Some((self.bad.as_str(), "rolled back")).filter(|(bad, _)| !bad.is_empty()),
        }
    }
}

pub(crate) fn read_last(root: &Path) -> Last {
    std::fs::read(root.join(RECORD)).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
}

pub(crate) fn write_last(root: &Path, last: &Last) {
    let tmp = root.join(format!("{RECORD}.tmp"));
    let mut last = last.clone();
    if last.action != "ok" {
        last.bad = read_last(root).undone().map(|(bad, _)| bad.to_owned()).unwrap_or_default();
    }
    let body = serde_json::to_vec(&last).unwrap_or_default();
    if let Err(e) = std::fs::write(&tmp, body).and_then(|_| std::fs::rename(&tmp, root.join(RECORD))) {
        log::warn!("could not write {RECORD}: {e}");
    }
}

pub(crate) struct Follow {
    pub(crate) on: bool,
    pub(crate) own: String,
    pub(crate) env_file: String,
    pub(crate) bind: String,
    pub(crate) docker: PathBuf,
    pub(crate) wait: Duration,
    pub(crate) step: Duration,
    pub(crate) pull: Duration,
    pub(crate) status: Mutex<String>,
}

impl Follow {
    pub(crate) fn from_env(bind: &str) -> Follow {
        let own = own_version(std::env::var("BUILD_VERSION").ok().as_deref(), std::env::var("BUILD").ok().as_deref());
        Follow {
            on: switch(std::env::var("SLOTS_RUNNER_FOLLOWS_MAIN").ok().as_deref()),
            own,
            env_file: std::env::var("SLOTS_RUNNER_ENV_FILE").unwrap_or_default().trim().to_owned(),
            bind: bind.to_owned(),
            docker: PathBuf::from("docker"),
            wait: WAIT,
            step: STEP,
            pull: PULL,
            status: Mutex::new(String::new()),
        }
    }

    #[cfg(test)]
    pub(crate) fn off() -> Follow {
        Follow { on: false, own: "dev".into(), env_file: String::new(), bind: String::new(), docker: PathBuf::from("docker"), wait: WAIT, step: STEP, pull: PULL, status: Mutex::new(String::new()) }
    }

    fn set_status(&self, status: String) {
        log::info!("runner follows main: {status}");
        *self.status.lock().unwrap_or_else(|e| e.into_inner()) = status;
    }

    pub(crate) fn view(&self, root: &Path, with_error: bool) -> Value {
        let mut last = read_last(root);
        if last.action == "failed" && last.version == self.own {
            last = Last { action: "ok".into(), error: String::new(), ..last.settled() };
        }
        let mut status = self.status.lock().unwrap_or_else(|e| e.into_inner()).clone();
        if status.is_empty() {
            status = if self.on { format!("running {}", self.own) } else { "off".into() };
        }
        let mut out = json!({
            "on": self.on,
            "status": status,
            "version": self.own,
            "last": { "action": last.action, "version": last.version, "from": last.from, "at": last.at },
        });
        if with_error {
            out["last"]["error"] = json!(last.error);
            if let Some(due) = last.again().filter(|_| last.from == self.own) {
                out["last"]["again"] = json!(due.to_rfc3339());
            }
            if !last.since.is_empty() {
                out["last"]["since"] = json!(last.since);
            }
        }
        out
    }

    pub(crate) fn consider(&self, root: &Path, op: &str, slot: &str, version: &str, rollback: bool) -> Option<String> {
        if rollback || !(op == "promote" || (op == "slot" && slot == FOLLOWER)) {
            return None;
        }
        let last = read_last(root);
        match self.wanted(root, version, &last) {
            Ok(()) => {
                self.set_status(format!("replacing {} with {version}", self.own));
                write_last(root, &last.start(version, &self.own));
                Some(version.to_owned())
            }
            Err(why) => {
                self.set_status(why);
                if last.pulls > 0 && vnum(version) > vnum(&last.version) {
                    write_last(root, &last.settled());
                }
                None
            }
        }
    }

    fn wanted(&self, root: &Path, version: &str, last: &Last) -> Result<(), String> {
        let differs = |from: &str, now: String| match changed(root, from, version) {
            Ok(true) => Ok(()),
            Ok(false) => Err(format!("{now}, {version} has no runner change")),
            Err(e) => Err(format!("could not compare {from} to {version} ({e}), waits for a newer tag")),
        };
        pick(self.on, &self.env_file, root, &self.own, version, last)
            .and_then(|()| differs(&self.own, format!("current {}", self.own)))
            .and_then(|()| last.undone().map_or(Ok(()), |(bad, how)| differs(bad, format!("{bad} {how}"))))
    }

    pub(crate) fn close_tries(&self, root: &Path) {
        let last = read_last(root);
        if last.again().is_some() && last.from != self.own {
            write_last(root, &last.settled());
        }
    }

    fn try_again(&self, root: &Path, version: &str) -> bool {
        let last = read_last(root);
        if !pull_now(last.again()) || last.version != version || last.from != self.own {
            return false;
        }
        let as_new = Last { version: String::new(), ..last.clone() };
        if let Err(why) = self.wanted(root, version, &as_new) {
            self.set_status(why);
            write_last(root, &last.settled());
            return false;
        }
        let started = last.start(version, &self.own);
        write_last(root, &started);
        let kept = read_last(root);
        if kept.action != "started" || kept.at != started.at {
            return false;
        }
        self.set_status(format!("replacing {} with {version}", self.own));
        true
    }
}

pub(crate) fn pick(on: bool, env_file: &str, root: &Path, own: &str, version: &str, last: &Last) -> Result<(), String> {
    if !on {
        return Err("off".into());
    }
    if !path_ok(env_file) {
        return Err("SLOTS_RUNNER_ENV_FILE is not an absolute path, needs a hand recreate".into());
    }
    if !root.to_str().is_some_and(path_ok) {
        return Err("SLOTS_ROOT is not an absolute path, needs a hand recreate".into());
    }
    let Some(on) = vnum(own) else { return Err(format!("running {own}, not a v tag")) };
    let Some(n) = vnum(version) else { return Err(format!("not a v tag {version}")) };
    if on >= n {
        return Err(format!("current {own}"));
    }
    if let Some((bad, how)) = last.undone().filter(|(bad, _)| vnum(bad).is_some_and(|b| n <= b)) {
        return Err(format!("{bad} {how}, waits for a newer tag"));
    }
    if last.version == version && !matches!(last.action.as_str(), "ok" | "started") {
        return Err(format!("{version} {}, waits for a newer tag", last.action));
    }
    Ok(())
}

fn path_ok(p: &str) -> bool {
    p.starts_with('/') && !p.contains(['\n', ',', ':', '=']) && !p.split('/').any(|part| part == "..")
}

fn image_ok(image: &str) -> bool {
    !image.is_empty() && image.len() <= 300 && image.chars().all(|c| c.is_ascii_alphanumeric() || "./:_@-".contains(c))
}

fn git_safe(cmd: &mut Command, root: &Path) {
    let safe = std::fs::canonicalize(root).unwrap_or_else(|_| root.to_owned());
    cmd.env_remove("SLOTS_RUNNER_TOKEN").env_remove("SLOTS_DEPLOY_TOKEN").env("GIT_CONFIG_COUNT", "1").env("GIT_CONFIG_KEY_0", "safe.directory").env("GIT_CONFIG_VALUE_0", &safe);
}

pub(crate) fn changed(root: &Path, from: &str, to: &str) -> Result<bool, String> {
    let mut cmd = Command::new("git");
    cmd.args(["diff", "--name-only", "--no-renames", &format!("refs/tags/{from}"), &format!("refs/tags/{to}"), "--"]);
    git_safe(&mut cmd, root);
    let out = cmd.current_dir(root).stdin(Stdio::null()).output().map_err(|_| "git did not run".to_owned())?;
    if !out.status.success() {
        return Err("git diff failed".into());
    }
    Ok(String::from_utf8_lossy(&out.stdout).lines().any(|l| touches_runner(l.trim())))
}

pub(crate) fn run_args(name: &str, image: &str, root: &str, env_file: &str) -> Vec<String> {
    let mut args: Vec<String> = ["run", "-d", "--name", name, "--restart", "unless-stopped", "--network", "host", "--log-opt", "max-size=10m", "--log-opt", "max-file=3"].map(String::from).to_vec();
    args.extend(["-v".into(), format!("{SOCKET}:{SOCKET}")]);
    args.extend(["-v".into(), format!("{SSH_DIR}:/root/.ssh:ro")]);
    args.extend(["-v".into(), format!("{root}:{root}"), "-w".into(), root.into()]);
    args.extend(["--env-file".into(), env_file.into(), "-e".into(), format!("SLOTS_RUNNER_ENV_FILE={env_file}")]);
    args.push(image.into());
    args
}

fn want_binds(root: &str) -> Vec<String> {
    let mut b = vec![format!("{SOCKET}:{SOCKET}"), format!("{SSH_DIR}:/root/.ssh:ro"), format!("{root}:{root}")];
    b.sort();
    b
}

#[derive(Debug, PartialEq, Eq)]
pub(crate) struct Seen {
    pub(crate) image: String,
    pub(crate) id: String,
}

pub(crate) fn shape(line: &str, root: &str) -> Result<Seen, String> {
    let mut parts = line.trim().splitn(5, '|');
    let (image, id, network, restart, binds) = (parts.next().unwrap_or(""), parts.next().unwrap_or(""), parts.next().unwrap_or(""), parts.next().unwrap_or(""), parts.next().unwrap_or("null"));
    if network != "host" {
        return Err(format!("{NAME} runs on network {network}, not host"));
    }
    if restart != "unless-stopped" {
        return Err(format!("{NAME} restarts {restart}, not unless-stopped"));
    }
    let mut got: Vec<String> = serde_json::from_str::<Option<Vec<String>>>(binds).ok().flatten().unwrap_or_default();
    got.sort();
    if got != want_binds(root) {
        return Err(format!("{NAME} has other binds than docs/slots.md"));
    }
    if !image_ok(image) || !image_ok(id) {
        return Err(format!("{NAME} has an image name the runner does not take"));
    }
    Ok(Seen { image: image.into(), id: id.into() })
}

pub(crate) fn image_at(image: &str, version: &str) -> String {
    let bare = image.split('@').next().unwrap_or(image);
    let repo = match (bare.rfind(':'), bare.rfind('/')) {
        (Some(c), Some(s)) if c > s => &bare[..c],
        (Some(c), None) => &bare[..c],
        _ => bare,
    };
    format!("{repo}:{version}")
}

#[derive(Debug, PartialEq, Eq)]
struct NotLaunched {
    why: String,
    refused: bool,
}

impl From<String> for NotLaunched {
    fn from(why: String) -> NotLaunched {
        NotLaunched { why, refused: false }
    }
}

fn docker(bin: &Path, args: &[String], limit: Duration) -> Result<String, String> {
    docker_ends(bin, args, limit).map_err(|e| e.why)
}

fn docker_ends(bin: &Path, args: &[String], limit: Duration) -> Result<String, NotLaunched> {
    let what = args.first().map(String::as_str).unwrap_or("");
    let mut cmd = Command::new(bin);
    cmd.args(args).env_remove("SLOTS_RUNNER_TOKEN").env_remove("SLOTS_DEPLOY_TOKEN");
    let ran = script_run::run(&mut cmd, limit, script_run::GRACE).map_err(|_| format!("docker {what} did not run"))?;
    if ran.status.is_some_and(|s| s.success()) {
        return Ok(String::from_utf8_lossy(&ran.stdout).trim().to_owned());
    }
    let why = if ran.stopped { script_run::stopped_after(limit) } else { "failed".to_owned() };
    log::warn!("docker {what} {why} ({}): {}", ran.status.map(|s| s.to_string()).unwrap_or_else(|| "still there".into()), crate::slot_ctl::tail(&ran.stderr));
    Err(NotLaunched { why: format!("docker {what} {why}"), refused: ran.stopped || ran.status.and_then(|s| s.code()) == Some(1) })
}

fn take_name(bin: &Path, limit: Duration) -> Result<(), String> {
    docker(bin, &["rename".into(), NEXT.into(), NAME.into()], limit).map(|_| ())
}

fn remove(bin: &Path, name: &str, limit: Duration) -> Result<(), String> {
    docker(bin, &["rm".into(), "-f".into(), name.into()], limit).map(|_| ())
}

fn runs_version(bin: &Path, name: &str, version: &str, limit: Duration) -> bool {
    let asks = format!("{{{{range .Config.Env}}}}{{{{if eq . \"BUILD_VERSION={version}\" \"BUILD={version}\"}}}}yes{{{{end}}}}{{{{end}}}}");
    docker(bin, &["inspect".into(), "-f".into(), asks, name.into()], limit).is_ok_and(|said| said.contains("yes"))
}

fn still_asked(root: &Path, version: &str, from: &str) -> bool {
    let last = read_last(root);
    last.action == "started" && last.version == version && last.from == from
}

fn is_bare_id(image: &str) -> bool {
    let hex = image.strip_prefix("sha256:").unwrap_or(image);
    !hex.is_empty() && hex.chars().all(|c| c.is_ascii_hexdigit())
}

fn next_image(bin: &Path, seen: &Seen, version: &str, limit: Duration) -> Result<String, String> {
    if !is_bare_id(&seen.image) {
        return Ok(image_at(&seen.image, version));
    }
    let asks = "{{range .RepoTags}}{{println .}}{{end}}{{range .RepoDigests}}{{println .}}{{end}}";
    let names = docker(bin, &["image".into(), "inspect".into(), "-f".into(), asks.into(), seen.id.clone()], limit).map_err(|e| format!("could not read the image of {NAME}, {e}, nothing changed"))?;
    let ours = format!("nodentity-slots-runner:{version}");
    let mut found: Vec<String> = names.lines().map(|name| image_at(name.trim(), version)).filter(|image| image.rsplit('/').next() == Some(ours.as_str())).collect();
    found.sort();
    found.dedup();
    match found.as_slice() {
        [image] => Ok(image.clone()),
        _ => Err(format!("the image of {NAME} has no single nodentity-slots-runner repository, needs a hand recreate, nothing changed")),
    }
}

fn launch(f: &Follow, root: &Path, version: &str) -> Result<(), NotLaunched> {
    let root_s = root.to_str().unwrap_or_default();
    let mut untouched = true;
    if !runs_version(&f.docker, NAME, &f.own, f.step) && runs_version(&f.docker, NEXT, &f.own, f.step) {
        log::warn!("runner follows main: {} runs as {NEXT}, it takes the name {NAME} first", f.own);
        untouched = false;
        let _ = remove(&f.docker, NAME, f.step);
        take_name(&f.docker, f.step)?;
    }
    let inspect = docker(&f.docker, &["inspect".into(), "-f".into(), "{{.Config.Image}}|{{.Image}}|{{.HostConfig.NetworkMode}}|{{.HostConfig.RestartPolicy.Name}}|{{json .HostConfig.Binds}}".into(), NAME.into()], f.step)?;
    let seen = shape(&inspect, root_s)?;
    let new_image = next_image(&f.docker, &seen, version, f.step)?;
    docker_ends(&f.docker, &["pull".into(), "-q".into(), new_image.clone()], f.pull).map_err(|e| NotLaunched { why: format!("could not pull {new_image}, {}", e.why), refused: untouched && e.refused })?;
    let mut args: Vec<String> = ["run", "-d", "--rm", "--name", HELPER, "--network", "host", "--log-opt", "max-size=10m", "--log-opt", "max-file=3"].map(String::from).to_vec();
    args.extend(["-v".into(), format!("{SOCKET}:{SOCKET}")]);
    args.extend(["-v".into(), format!("{root_s}:{root_s}")]);
    args.extend(["-v".into(), format!("{}:{}:ro", f.env_file, f.env_file)]);
    args.extend(["--entrypoint".into(), "/usr/local/bin/api".into(), new_image.clone(), "runner-follow".into()]);
    args.extend([new_image, seen.id, version.into(), f.own.clone(), root_s.into(), f.env_file.clone(), f.bind.clone()]);
    docker(&f.docker, &args, f.step).map(|_| ()).map_err(NotLaunched::from)
}

fn failed(f: &Follow, root: &Path, version: &str, e: &NotLaunched) {
    let started = read_last(root);
    let last = if e.refused && started.action == "started" && started.version == version && started.from == f.own { started.not_pulled(&e.why) } else { Last::new("failed", version, &f.own, &e.why) };
    let then = last.again().map_or_else(|| "waits for a newer tag".to_owned(), |due| format!("tries again at {}", due.format("%H:%MZ")));
    f.set_status(format!("failed {version} ({}), {then}", e.why));
    write_last(root, &last);
}

pub(crate) async fn replace(runner: Arc<Runner>, version: String, held: tokio::sync::OwnedMutexGuard<()>, lock: DeployLock) {
    let f = runner.follow.clone();
    let root = runner.root.clone();
    let launched = {
        let (f, root, version) = (f.clone(), root.clone(), version.clone());
        tokio::task::spawn_blocking(move || launch(&f, &root, &version)).await.unwrap_or_else(|_| Err("the helper did not start".to_owned().into()))
    };
    match launched {
        Err(e) => failed(&f, &root, &version, &e),
        Ok(()) => {
            log::info!("runner follows main: {HELPER} replaces {NAME} with {version}");
            let deadline = Instant::now() + f.wait + (f.step + STOPPING) * STEPS_BEFORE_THE_OLD_ONE_IS_GONE;
            loop {
                tokio::time::sleep(Duration::from_millis(500)).await;
                let last = read_last(&root);
                if last.version != version || last.action != "started" {
                    f.set_status(format!("{} {version}: {}", last.action, last.error));
                    break;
                }
                if Instant::now() >= deadline {
                    let e = "the helper did not replace the runner";
                    f.set_status(format!("failed {version} ({e}), waits for a newer tag"));
                    write_last(&root, &Last::new("failed", &version, &f.own, e));
                    break;
                }
            }
        }
    }
    drop(lock);
    drop(held);
}

fn cut_off(runner: &Runner) -> bool {
    let last = read_last(&runner.root);
    let old = chrono::DateTime::parse_from_rfc3339(&last.at).is_ok_and(|at| chrono::Utc::now() - at.to_utc() > CUT_OFF_AFTER);
    let left = last.action == "started" && !last.since.is_empty() && last.from == runner.follow.own && old;
    left && runner.busy.try_lock().is_ok() && matches!(deploy_lock(&runner.root), Ok(Some(_)))
}

pub(crate) async fn last(State(runner): State<Arc<Runner>>, headers: HeaderMap) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    runner.signed_in(&headers)?;
    let mut seen = runner.follow.view(&runner.root, true);
    if cut_off(&runner) {
        seen["last"]["action"] = json!("failed");
        seen["last"]["error"] = json!("the runner stopped in the middle of the pull");
    }
    Ok(Json(seen))
}

#[derive(Deserialize)]
pub(crate) struct Again {
    version: String,
}

pub(crate) async fn again(State(runner): State<Arc<Runner>>, headers: HeaderMap, Json(ask): Json<Again>) -> Result<(StatusCode, Json<Value>), (StatusCode, Json<Value>)> {
    runner.signed_in(&headers)?;
    let refuse = |code: StatusCode, error: &str| (code, Json(json!({ "error": error })));
    let Ok(held) = runner.busy.clone().try_lock_owned() else {
        return Err(refuse(StatusCode::LOCKED, BUSY));
    };
    let lock = match deploy_lock(&runner.root) {
        Ok(Some(lock)) => lock,
        Ok(None) => return Err(refuse(StatusCode::LOCKED, BUSY)),
        Err(e) => {
            log::warn!("runner follows main: could not open .deploy.lock: {e}");
            return Err(refuse(StatusCode::SERVICE_UNAVAILABLE, "runner refused"));
        }
    };
    let next = json!({ "ok": true, "runner_follows": ask.version });
    let (says, said) = tokio::sync::oneshot::channel();
    tokio::spawn(async move {
        let (follow, root, version) = (runner.follow.clone(), runner.root.clone(), ask.version.clone());
        let goes = tokio::task::spawn_blocking(move || follow.try_again(&root, &version)).await.unwrap_or(false);
        if goes {
            let _ = says.send(true);
            replace(runner, ask.version, held, lock).await;
        } else {
            drop(lock);
            drop(held);
            let _ = says.send(false);
        }
    });
    if !said.await.unwrap_or(false) {
        return Err(refuse(StatusCode::CONFLICT, "nothing to try again"));
    }
    Ok((StatusCode::ACCEPTED, Json(next)))
}

pub(crate) struct Swap {
    pub(crate) docker: PathBuf,
    pub(crate) new_image: String,
    pub(crate) old_image: String,
    pub(crate) version: String,
    pub(crate) from: String,
    pub(crate) root: PathBuf,
    pub(crate) env_file: String,
    pub(crate) url: String,
    pub(crate) wait: Duration,
    pub(crate) every: Duration,
    pub(crate) step: Duration,
}

fn env_file_ready(path: &str) -> Result<(), String> {
    let text = std::fs::read_to_string(path).map_err(|_| format!("{path} cannot be read"))?;
    let has = |key: &str| text.lines().any(|l| l.trim_start().strip_prefix(key).is_some_and(|rest| rest.starts_with('=')));
    for key in ["SLOTS_RUNNER_TOKEN", "SLOTS_RUNNER_BIND", "SLOTS_ROOT"] {
        if !has(key) {
            return Err(format!("{path} has no {key}"));
        }
    }
    Ok(())
}

fn take_lock_soon(root: &Path) -> std::sync::mpsc::Receiver<DeployLock> {
    let (tx, rx) = std::sync::mpsc::channel();
    let path = root.join(".deploy.lock");
    std::thread::spawn(move || {
        let Ok(file) = std::fs::OpenOptions::new().create(true).write(true).truncate(false).open(&path) else { return };
        if file.lock().is_ok() {
            let _ = tx.send(DeployLock(file));
        }
    });
    rx
}

fn stand_by(s: &Swap, image: &str) -> Result<(), String> {
    let _ = remove(&s.docker, NEXT, s.step);
    docker(&s.docker, &run_args(NEXT, image, s.root.to_str().unwrap_or_default(), &s.env_file), s.step).map(|_| ())
}

async fn take_over(s: &Swap, build: &str) -> (Result<(), String>, bool) {
    let _ = remove(&s.docker, NAME, s.step);
    let named = take_name(&s.docker, s.step).is_ok();
    let up = answers(s, build).await;
    (up, named || take_name(&s.docker, s.step).is_ok())
}

async fn says(s: &Swap, http: &reqwest::Client, build: &str) -> Result<(), String> {
    match http.get(&s.url).timeout(Duration::from_secs(5)).send().await {
        Ok(res) if res.status().is_success() => match res.json::<Value>().await {
            Ok(h) => crate::stats_follow::health_ok(&h, build, &[]),
            Err(_) => Err("GET / is not json".to_owned()),
        },
        Ok(res) => Err(format!("GET / answered {}", res.status().as_u16())),
        Err(_) => Err("GET / did not answer".to_owned()),
    }
}

fn client() -> reqwest::Client {
    reqwest::Client::builder().redirect(reqwest::redirect::Policy::none()).build().unwrap_or_default()
}

async fn answers(s: &Swap, build: &str) -> Result<(), String> {
    let http = client();
    let deadline = Instant::now() + s.wait;
    loop {
        let Err(why) = says(s, &http, build).await else { return Ok(()) };
        if Instant::now() >= deadline {
            return Err(format!("{why} after {}s", s.wait.as_secs()));
        }
        tokio::time::sleep(s.every).await;
    }
}

pub(crate) async fn swap(s: &Swap) -> Option<Last> {
    let done = |action: &str, error: &str| Some(Last::new(action, &s.version, &s.from, error));
    if !still_asked(&s.root, &s.version, &s.from) {
        return None;
    }
    if let Err(e) = env_file_ready(&s.env_file) {
        return done("failed", &format!("{e}, nothing changed"));
    }
    if let Err(e) = stand_by(s, &s.new_image) {
        let _ = remove(&s.docker, NEXT, s.step);
        return done("failed", &format!("{e}, the old runner goes on"));
    }
    if !still_asked(&s.root, &s.version, &s.from) {
        let _ = remove(&s.docker, NEXT, s.step);
        return None;
    }
    let lock = take_lock_soon(&s.root);
    let (first, named) = take_over(s, &s.version).await;
    let held = tokio::task::spawn_blocking(move || lock.recv_timeout(LOCK_WAIT).ok()).await.ok().flatten();
    if held.is_none() {
        log::warn!("runner follows main: .deploy.lock was not free within {}s, went on without it", LOCK_WAIT.as_secs());
    }
    let why = match first {
        Ok(()) => return done("ok", ""),
        Err(why) => why,
    };
    if !named {
        return match says(s, &client(), &s.from).await {
            Ok(()) => done("failed", &format!("{NAME} was not removed, it goes on and {NEXT} takes over when it ends")),
            Err(_) => done("rollback failed", &format!("{why}; {NAME} was not removed, {NEXT} stays to take over")),
        };
    }
    let back = match stand_by(s, &s.old_image) {
        Ok(()) => take_over(s, &s.from).await.0,
        Err(e) => answers(s, &s.from).await.map_err(|_| e),
    };
    match back {
        Ok(()) => done("rolled back", &why),
        Err(e) => done("rollback failed", &format!("{why}; back to {} failed: {e}", s.from)),
    }
}

pub(crate) async fn helper() -> anyhow::Result<()> {
    let args: Vec<String> = std::env::args().skip(2).collect();
    let [new_image, old_image, version, from, root, env_file, bind] = args.as_slice() else {
        anyhow::bail!("runner-follow wants: new image, old image, version, from, root, env file, bind");
    };
    if !image_ok(new_image) || !image_ok(old_image) || vnum(version).is_none() || vnum(from).is_none() || !path_ok(root) || !path_ok(env_file) || bind.parse::<std::net::SocketAddr>().is_err() {
        anyhow::bail!("runner-follow: bad arguments");
    }
    let s = Swap {
        docker: PathBuf::from("docker"),
        new_image: new_image.clone(),
        old_image: old_image.clone(),
        version: version.clone(),
        from: from.clone(),
        root: PathBuf::from(root),
        env_file: env_file.clone(),
        url: format!("http://{bind}/"),
        wait: WAIT,
        every: EVERY,
        step: STEP,
    };
    log::info!("runner follows main: replacing {NAME} {from} with {version}");
    let Some(done) = swap(&s).await else {
        log::warn!("runner follows main: {NAME} no longer asks for {version}, nothing changed");
        return Ok(());
    };
    if done.action == "ok" {
        log::info!("runner follows main: {NAME} is on {version}");
    } else {
        log::error!("runner follows main: {} {version} ({})", done.action, done.error);
    }
    write_last(&s.root, &done);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::routing::get;
    use axum::Router;

    fn dir(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("runner-follow-{name}-{}", crate::github_gate::random_hex()));
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn every_module_the_runner_names_is_a_runner_file() {
        for src in [include_str!("slot_ctl.rs"), include_str!("stats_follow.rs"), include_str!("runner_follow.rs"), include_str!("slots.rs"), include_str!("live_follow.rs")] {
            for (i, _) in src.match_indices("crate::") {
                let name: String = src[i + 7..].chars().take_while(|c| c.is_ascii_lowercase() || *c == '_').collect();
                if name.is_empty() || name == "wait_for_signal" || name == "listen_on" {
                    continue;
                }
                assert!(touches_runner(&format!("api/src/{name}.rs")), "api/src/{name}.rs");
            }
        }
        for path in ["api/src/checkout-release.sh", "api/src/slot_ctl.rs", "Cargo.lock", "api/Dockerfile"] {
            assert!(touches_runner(path), "{path}");
        }
        for path in ["api/src/chat.rs", "frontend/src/main.tsx", "scripts/slot-apply.sh", "docs/slots.md"] {
            assert!(!touches_runner(path), "{path}");
        }
    }

    #[test]
    fn a_newer_tag_goes_once_and_a_failed_one_waits_for_a_newer_tag() {
        let root = Path::new("/srv/slop");
        let env = "/etc/slots-runner/env";
        let none = Last::default();
        assert_eq!(pick(true, env, root, "v903", "v906", &none), Ok(()));
        assert_eq!(pick(false, env, root, "v903", "v906", &none), Err("off".into()));
        assert!(pick(true, "", root, "v903", "v906", &none).unwrap_err().starts_with("SLOTS_RUNNER_ENV_FILE"));
        assert!(pick(true, env, Path::new("."), "v903", "v906", &none).unwrap_err().starts_with("SLOTS_ROOT"));
        assert_eq!(pick(true, env, root, "v906", "v906", &none), Err("current v906".into()));
        assert_eq!(pick(true, env, root, "v907", "v906", &none), Err("current v907".into()));
        assert_eq!(pick(true, env, root, "dev", "v906", &none), Err("running dev, not a v tag".into()));
        let rolled = Last::new("rolled back", "v906", "v903", "x");
        assert_eq!(pick(true, env, root, "v903", "v906", &rolled), Err("v906 rolled back, waits for a newer tag".into()));
        assert_eq!(pick(true, env, root, "v903", "v907", &rolled), Ok(()));
    }

    #[test]
    fn the_switch_is_on_unless_set_off() {
        assert!(switch(None) && switch(Some("")) && switch(Some("on")));
        assert!(!switch(Some("off")) && !switch(Some("0")) && !switch(Some("maybe")));
        assert_eq!(own_version(Some("v903"), Some("3a5b3db")), "v903");
        assert_eq!(own_version(None, Some("v903")), "v903");
        assert_eq!(own_version(Some(""), None), "dev");
    }

    #[test]
    fn the_runner_comes_back_the_docs_way() {
        let args = run_args(NAME, "ghcr.io/o/nodentity-slots-runner:v906", "/srv/slop", "/etc/slots-runner/env").join(" ");
        assert_eq!(
            args,
            "run -d --name slots-runner --restart unless-stopped --network host --log-opt max-size=10m --log-opt max-file=3 -v /var/run/docker.sock:/var/run/docker.sock -v /etc/slots-runner/ssh:/root/.ssh:ro -v /srv/slop:/srv/slop -w /srv/slop --env-file /etc/slots-runner/env -e SLOTS_RUNNER_ENV_FILE=/etc/slots-runner/env ghcr.io/o/nodentity-slots-runner:v906"
        );
        let docs = include_str!("../../docs/slots.md");
        for part in ["--name slots-runner", "--restart unless-stopped", "--network host", "--log-opt max-size=10m --log-opt max-file=3", "-v /var/run/docker.sock:/var/run/docker.sock", "-v /etc/slots-runner/ssh:/root/.ssh:ro", "--env-file /etc/slots-runner/env", "-e SLOTS_RUNNER_ENV_FILE=/etc/slots-runner/env"] {
            assert!(docs.contains(part), "docs/slots.md lacks {part}");
        }
        assert_eq!(image_at("ghcr.io/o/nodentity-slots-runner:v903", "v906"), "ghcr.io/o/nodentity-slots-runner:v906");
        assert_eq!(image_at("localhost:5000/nodentity-slots-runner", "v906"), "localhost:5000/nodentity-slots-runner:v906");
        assert_eq!(image_at("ghcr.io/o/nodentity-slots-runner:v903@sha256:ab", "v906"), "ghcr.io/o/nodentity-slots-runner:v906");
    }

    #[test]
    fn the_runner_and_its_helper_run_as_root_so_they_can_read_the_env_file() {
        let dockerfile = include_str!("../Dockerfile");
        let start = dockerfile.find("AS runner").unwrap();
        let stage = &dockerfile[start..];
        let stage = &stage[..stage.find("\nFROM ").unwrap_or(stage.len())];
        assert!(!stage.lines().any(|l| l.trim_start().starts_with("USER")), "the runner stage must stay root");
        let docs = include_str!("../../docs/slots.md");
        assert!(docs.contains("sudo docker run -d --name slots-runner"));
        assert!(!docs.contains("\ndocker run -d --name slots-runner"));
        assert!(!docs.contains("\ndocker rm -f slots-runner"));
    }

    #[test]
    fn a_runner_started_another_way_is_left_alone() {
        let binds = r#"["/var/run/docker.sock:/var/run/docker.sock","/srv/slop:/srv/slop","/etc/slots-runner/ssh:/root/.ssh:ro"]"#;
        let good = format!("ghcr.io/o/nodentity-slots-runner:v903|sha256:abc|host|unless-stopped|{binds}");
        assert_eq!(shape(&good, "/srv/slop"), Ok(Seen { image: "ghcr.io/o/nodentity-slots-runner:v903".into(), id: "sha256:abc".into() }));
        assert!(shape(&good, "/srv/other").is_err());
        assert!(shape(&good.replace("|host|", "|bridge|"), "/srv/slop").is_err());
        assert!(shape(&good.replace("unless-stopped", "always"), "/srv/slop").is_err());
        assert!(shape(&good.replace(",\"/srv/slop:/srv/slop\"", ""), "/srv/slop").is_err());
    }

    fn fake_docker(dir: &Path, inspect: &str) -> PathBuf {
        let script = dir.join("docker");
        script_run::write_script(&script, &format!("#!/bin/sh\necho \"$*\" >> \"{}\"\n[ \"$1\" = inspect ] && echo '{inspect}'\n[ -n \"$FAIL_PULL\" ] && [ \"$1\" = pull ] && exit 1\nexit 0\n", dir.join("calls").display()));
        script
    }

    fn git(dir: &Path, args: &[&str]) {
        let out = Command::new("git").args(args).current_dir(dir).env("GIT_AUTHOR_NAME", "t").env("GIT_AUTHOR_EMAIL", "t@example.invalid").env("GIT_COMMITTER_NAME", "t").env("GIT_COMMITTER_EMAIL", "t@example.invalid").output().unwrap();
        assert!(out.status.success(), "git {args:?}: {}", String::from_utf8_lossy(&out.stderr));
    }

    fn tagged(root: &Path) {
        git(root, &["init", "-q"]);
        std::fs::create_dir_all(root.join("api/src")).unwrap();
        std::fs::write(root.join("api/src/chat.rs"), "a").unwrap();
        git(root, &["add", "-A"]);
        git(root, &["commit", "-qm", "a"]);
        git(root, &["tag", "v903"]);
        std::fs::write(root.join("api/src/chat.rs"), "b").unwrap();
        git(root, &["commit", "-qam", "b"]);
        git(root, &["tag", "v904"]);
        std::fs::write(root.join("api/src/checkout-release.sh"), "c").unwrap();
        git(root, &["add", "-A"]);
        git(root, &["commit", "-qm", "c"]);
        git(root, &["tag", "v906"]);
    }

    fn follow(docker: PathBuf) -> Follow {
        Follow { on: true, own: "v903".into(), env_file: "/etc/slots-runner/env".into(), bind: "10.66.7.1:3099".into(), docker, wait: Duration::from_millis(300), step: Duration::from_secs(20), pull: Duration::from_secs(20), status: Mutex::new(String::new()) }
    }

    #[test]
    fn only_a_beta_deploy_or_promote_with_a_runner_change_replaces_the_runner() {
        let root = dir("consider");
        tagged(&root);
        let f = follow(PathBuf::from("docker"));
        assert_eq!(f.consider(&root, "slot", "alpha", "v906", false), None);
        assert_eq!(f.consider(&root, "main", "main", "v906", false), None);
        assert_eq!(f.consider(&root, "promote", "main", "v906", true), None, "a rollback never moves the runner");
        assert_eq!(f.consider(&root, "slot", "beta", "v904", false), None);
        assert_eq!(f.view(&root, false)["status"], "current v903, v904 has no runner change");
        assert_eq!(f.consider(&root, "promote", "main", "v906", false).as_deref(), Some("v906"));
        let last = read_last(&root);
        assert_eq!((last.action.as_str(), last.version.as_str(), last.from.as_str()), ("started", "v906", "v903"));
        assert_eq!(f.view(&root, false)["last"]["action"], "started");
        assert!(f.view(&root, false)["last"].get("error").is_none());
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn after_a_rollback_only_a_newer_tag_with_another_runner_is_tried() {
        let root = dir("bad-tag");
        tagged(&root);
        for (path, tag) in [("chat.rs", "v907"), ("checkout-release.sh", "v908"), ("chat.rs", "v909")] {
            std::fs::write(root.join("api/src").join(path), tag).unwrap();
            git(&root, &["commit", "-qam", tag]);
            git(&root, &["tag", tag]);
        }
        let f = follow(PathBuf::from("docker"));
        let goes = |version: &str| f.consider(&root, "slot", "beta", version, false).is_some();
        let status = || f.view(&root, false)["status"].as_str().unwrap().to_owned();
        for undone in ["rolled back", "rollback failed"] {
            write_last(&root, &Last::new(undone, "v906", "v903", "x"));
            assert!(!goes("v906"));
            assert_eq!(status(), format!("v906 {undone}, waits for a newer tag"));
            assert!(!goes("v907"), "v907 has the runner of v906");
            assert_eq!(status(), format!("v906 {undone}, v907 has no runner change"));
            assert_eq!(read_last(&root).version, "v906");
            assert!(!goes("v910"), "no such tag");
            assert_eq!(status(), "could not compare v903 to v910 (git diff failed), waits for a newer tag");
            assert!(goes("v908"));
            write_last(&root, &Last::new("failed", "v908", "v903", "could not pull"));
            assert!(!goes("v906") && !goes("v907"), "a failed pull of v908 does not clear v906");
            assert!(goes("v909"), "a failed pull says nothing about the runner");
        }
        write_last(&root, &Last::new("rolled back", "v907", "v903", "x"));
        assert!(!goes("v906"), "a later promote of an older tag");
        assert_eq!(status(), "v907 rolled back, waits for a newer tag");
        write_last(&root, &Last::new("ok", "v908", "v903", ""));
        write_last(&root, &Last::new("failed", "v906", "v903", "could not pull"));
        assert!(!goes("v906"));
        assert!(goes("v907"));
        let _ = std::fs::remove_dir_all(&root);
    }

    #[tokio::test]
    async fn the_runner_pulls_the_new_image_and_starts_the_helper_with_the_docs_shape() {
        let root = dir("launch");
        let r = root.to_str().unwrap().to_owned();
        let inspect = format!("ghcr.io/o/nodentity-slots-runner:v903|sha256:abc|host|unless-stopped|[\"/var/run/docker.sock:/var/run/docker.sock\",\"{r}:{r}\",\"/etc/slots-runner/ssh:/root/.ssh:ro\"]");
        let f = follow(fake_docker(&root, &inspect));
        launch(&f, &root, "v906").unwrap();
        let calls = std::fs::read_to_string(root.join("calls")).unwrap();
        let lines: Vec<&str> = calls.lines().collect();
        assert!(lines[..3].iter().all(|l| l.starts_with("inspect ")), "{calls}");
        assert_eq!(lines[3], "pull -q ghcr.io/o/nodentity-slots-runner:v906");
        assert_eq!(lines[4], format!("run -d --rm --name slots-runner-follow --network host --log-opt max-size=10m --log-opt max-file=3 -v /var/run/docker.sock:/var/run/docker.sock -v {r}:{r} -v /etc/slots-runner/env:/etc/slots-runner/env:ro --entrypoint /usr/local/bin/api ghcr.io/o/nodentity-slots-runner:v906 runner-follow ghcr.io/o/nodentity-slots-runner:v906 sha256:abc v906 v903 {r} /etc/slots-runner/env 10.66.7.1:3099"));
        let _ = std::fs::remove_dir_all(&root);
        let other = dir("launch-other");
        let f = follow(fake_docker(&other, "img:v903|sha256:abc|bridge|unless-stopped|[]"));
        assert!(launch(&f, &other, "v906").unwrap_err().why.contains("network bridge"));
        assert_eq!(std::fs::read_to_string(other.join("calls")).unwrap().lines().filter(|l| !l.starts_with("inspect ")).count(), 0, "nothing pulled or started");
        let _ = std::fs::remove_dir_all(&other);
    }

    const TOKEN: &str = "runner-token-0123456789abcdef0123";

    async fn serving(root: &Path) -> (Arc<Runner>, String) {
        serving_with(root, follow(root.join("docker"))).await
    }

    async fn serving_with(root: &Path, f: Follow) -> (Arc<Runner>, String) {
        let (runner, app) = crate::slot_ctl::runner_that_follows(TOKEN.into(), root.to_owned(), f);
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        (runner, format!("http://{addr}"))
    }

    fn docker_whose_pull(root: &Path, pull: &str) {
        let r = root.to_str().unwrap();
        let seen = format!("ghcr.io/o/nodentity-slots-runner:v903|sha256:abc|host|unless-stopped|[\"/var/run/docker.sock:/var/run/docker.sock\",\"{r}:{r}\",\"/etc/slots-runner/ssh:/root/.ssh:ro\"]");
        docker_that(root, &format!("[[ \"$*\" = *Binds* ]] && echo '{seen}'\n[ $1 = pull ] && {{ echo 'Error response from daemon: toomanyrequests' >&2; {pull}; }}\nexit 0"));
    }

    async fn deployed(runner: &Arc<Runner>, version: &str) {
        let held = runner.busy.clone().try_lock_owned().unwrap();
        let lock = deploy_lock(&runner.root).unwrap().unwrap();
        if let Some(next) = runner.follow.consider(&runner.root, "slot", "beta", version, false) {
            replace(runner.clone(), next, held, lock).await;
        }
    }

    fn pulls(root: &Path) -> usize {
        std::fs::read_to_string(root.join("calls")).unwrap_or_default().lines().filter(|l| l.starts_with("pull ")).count()
    }

    fn older(root: &Path, secs: i64) {
        let mut last: Value = serde_json::from_slice(&std::fs::read(root.join(RECORD)).unwrap()).unwrap();
        for key in ["at", "since"] {
            if let Some(at) = last[key].as_str().and_then(|at| chrono::DateTime::parse_from_rfc3339(at).ok()) {
                last[key] = json!((at - chrono::TimeDelta::seconds(secs)).to_rfc3339());
            }
        }
        std::fs::write(root.join(RECORD), last.to_string()).unwrap();
    }

    fn stats(root: &Path, base: &str) -> Arc<crate::slot_ctl::Ctl> {
        crate::slot_ctl::ctl(root.join("stats"), String::new(), base.into(), TOKEN.into(), None, reqwest::Client::new())
    }

    async fn stats_looks(root: &Path, runner: &Arc<Runner>, base: &str) -> Value {
        let c = stats(root, base);
        crate::slot_ctl::runner_again(&c, &c.runner_follow_status().await).await;
        for _ in 0..400 {
            if runner.busy.try_lock().is_ok() {
                return stats(root, base).runner_follow_status().await;
            }
            tokio::time::sleep(Duration::from_millis(25)).await;
        }
        panic!("the runner never ended");
    }

    #[tokio::test]
    async fn a_refused_pull_of_the_runner_is_tried_again_soon_and_then_waits_for_a_newer_tag() {
        let root = dir("again");
        tagged(&root);
        docker_whose_pull(&root, "exit 1");
        let (runner, base) = serving(&root).await;
        deployed(&runner, "v906").await;
        assert_eq!(pulls(&root), 1);
        for (n, secs) in [60, 120, 300, 600].into_iter().enumerate() {
            older(&root, secs - 20);
            let seen = stats_looks(&root, &runner, &base).await;
            assert_eq!(pulls(&root), n + 1, "try {} waits {secs} seconds", n + 2);
            assert!(seen["last"]["retry_at"].is_string(), "no alert while a near try is to come: {seen}");
            older(&root, 20);
            let seen = stats_looks(&root, &runner, &base).await;
            assert_eq!(pulls(&root), n + 2, "try {} comes after {secs} seconds: {seen}", n + 2);
            assert_eq!(seen["last"]["error"], "could not pull ghcr.io/o/nodentity-slots-runner:v906, docker pull failed");
            assert_eq!(seen["last"]["retry_at"].is_string(), n < 3, "only the last near try makes the alert");
        }
        assert!(runner.follow.view(&root, false)["status"].as_str().unwrap().ends_with(", waits for a newer tag"));
        older(&root, 7 * 3600);
        stats_looks(&root, &runner, &base).await;
        deployed(&runner, "v906").await;
        assert_eq!(pulls(&root), 5, "then only a newer tag goes");
        assert!(deploy_lock(&root).unwrap().is_some(), "the lock is free again");
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn the_pull_ends_before_stats_stops_waiting_for_the_runner() {
        for f in [Follow::from_env("127.0.0.1:0"), Follow::off()] {
            assert!(f.pull + script_run::GRACE + script_run::GONE_WITHIN < crate::slot_ctl::RUNNER_SWAP_WAIT, "a rollback waits for a pull of {:?}", f.pull);
        }
    }

    #[tokio::test]
    async fn a_pull_past_its_limit_is_stopped_with_its_children_and_tried_again_like_a_refused_one() {
        let root = dir("again-slow");
        tagged(&root);
        docker_whose_pull(&root, "sleep 60 & echo $! > child; wait");
        let mut f = follow(root.join("docker"));
        f.pull = Duration::from_secs(1);
        let (runner, base) = serving_with(&root, f).await;
        let started = Instant::now();
        deployed(&runner, "v906").await;
        assert!(started.elapsed() < Duration::from_secs(30));
        let last = read_last(&root);
        assert_eq!((last.action.as_str(), last.pulls, last.error.as_str()), ("failed", 1, "could not pull ghcr.io/o/nodentity-slots-runner:v906, docker pull stopped after 1 seconds without finishing"));
        for (n, secs) in [60, 120, 300, 600].into_iter().enumerate() {
            let child: i32 = std::fs::read_to_string(root.join("child")).unwrap().trim().parse().unwrap();
            assert_eq!(unsafe { libc::kill(child, 0) }, -1, "the pull left {child} behind");
            assert!(deploy_lock(&root).unwrap().is_some() && runner.busy.try_lock().is_ok(), "a rollback can go");
            older(&root, secs - 20);
            let seen = stats_looks(&root, &runner, &base).await;
            assert_eq!(pulls(&root), n + 1, "try {} waits {secs} seconds", n + 2);
            assert!(!tells(&seen), "no alert while a near try is to come: {seen}");
            older(&root, 20);
            let seen = stats_looks(&root, &runner, &base).await;
            assert_eq!(pulls(&root), n + 2, "try {} comes after {secs} seconds: {seen}", n + 2);
            assert_eq!(tells(&seen), n == 3, "only the last near try makes the alert: {seen}");
        }
        let since = (chrono::Utc::now() - chrono::TimeDelta::minutes(26)).to_rfc3339();
        write_last(&root, &Last { pulls: 4, since, ..read_last(&root) });
        assert!(tells(&stats(&root, &base).runner_follow_status().await), "25 minutes after the first one the alert comes, also with a try to come");
        let _ = std::fs::remove_dir_all(&root);
    }

    #[tokio::test]
    async fn a_pull_that_works_again_replaces_the_runner_and_stats_waits_for_it() {
        let root = dir("again-ok");
        tagged(&root);
        docker_whose_pull(&root, "exit 1");
        let (runner, base) = serving(&root).await;
        deployed(&runner, "v906").await;
        older(&root, 60);
        docker_whose_pull(&root, "exit 0");
        let c = stats(&root, &base);
        let seen = c.runner_follow_status().await;
        let turn = c.hold_runs_for_test().await;
        crate::slot_ctl::runner_again(&c, &seen).await;
        assert_eq!((pulls(&root), c.runner_swapping()), (1, false), "a deploy in flight goes first");
        drop(turn);
        let checking = c.checking_live();
        crate::slot_ctl::runner_again(&c, &seen).await;
        assert_eq!(pulls(&root), 1, "the check of a promote and its rollback keep their runner");
        drop(checking);
        crate::slot_ctl::runner_again(&c, &seen).await;
        assert!(c.runner_swapping() && !c.deploys_idle(), "the next run waits until the runner says how it ended");
        for _ in 0..400 {
            if std::fs::read_to_string(root.join("calls")).unwrap().lines().any(|l| l.starts_with("run ")) {
                break;
            }
            tokio::time::sleep(Duration::from_millis(25)).await;
        }
        assert!(runs(&root).last().unwrap().starts_with("run "), "{:?}", runs(&root));
        assert_eq!(read_last(&root).action, "started");
        let _ = std::fs::remove_dir_all(&root);
    }

    #[tokio::test]
    async fn any_other_end_of_a_runner_swap_still_waits_for_a_newer_tag() {
        for (name, pull) in [("killed", "kill -9 $$"), ("other-code", "exit 125"), ("helper", "exit 0; }; [ $1 = run ] && { exit 1"), ("renamed", "exit 1; }; [[ \"$*\" = *BUILD_VERSION=v903*slots-runner-next ]] && { echo yes")] {
            let root = dir(name);
            tagged(&root);
            docker_whose_pull(&root, pull);
            let mut f = follow(root.join("docker"));
            f.pull = Duration::from_secs(1);
            let (runner, base) = serving_with(&root, f).await;
            deployed(&runner, "v906").await;
            let last = read_last(&root);
            assert_eq!((last.action.as_str(), last.pulls), ("failed", 0), "{name}: {last:?}");
            let before = pulls(&root);
            assert_eq!(before, 1, "{name}");
            for secs in [60, 3600] {
                older(&root, secs);
                let seen = stats_looks(&root, &runner, &base).await;
                assert!(!seen["last"]["retry_at"].is_string(), "{name}: {seen}");
            }
            assert_eq!(pulls(&root), before, "{name}");
            let _ = std::fs::remove_dir_all(&root);
        }
    }

    #[tokio::test]
    async fn the_runner_itself_refuses_a_try_that_is_not_due_or_not_its_own() {
        let root = dir("again-no");
        tagged(&root);
        docker_whose_pull(&root, "exit 1");
        let (runner, base) = serving(&root).await;
        let post = |token: &'static str, version: &'static str| {
            let url = format!("{base}/follow");
            async move { reqwest::Client::new().post(url).bearer_auth(token).json(&json!({ "version": version })).send().await.unwrap().status().as_u16() }
        };
        assert_eq!(post(TOKEN, "v906").await, 409, "nothing failed");
        deployed(&runner, "v906").await;
        assert_eq!(post("nope", "v906").await, 401);
        assert_eq!(post(TOKEN, "v906").await, 409, "too early");
        older(&root, 60);
        assert_eq!(post(TOKEN, "v904").await, 409, "another version");
        let lock = deploy_lock(&root).unwrap().unwrap();
        assert_eq!(post(TOKEN, "v906").await, 423);
        drop(lock);
        let kept = read_last(&root);
        for other in [Last { from: "v902".into(), ..kept.clone() }, Last { action: "rolled back".into(), ..kept.clone() }, Last { action: "started".into(), ..kept.clone() }, Last { at: (chrono::Utc::now() + chrono::TimeDelta::hours(3)).to_rfc3339(), ..kept.clone() }] {
            std::fs::write(root.join(RECORD), serde_json::to_vec(&other).unwrap()).unwrap();
            assert_eq!(post(TOKEN, "v906").await, 409, "{other:?}");
        }
        std::fs::write(root.join(RECORD), serde_json::to_vec(&Last { bad: "v906".into(), ..kept.clone() }).unwrap()).unwrap();
        assert_eq!(post(TOKEN, "v906").await, 409, "that runner was rolled back before");
        assert_eq!(read_last(&root).pulls, 0, "and it is not asked for again");
        assert_eq!(pulls(&root), 1);
        let _ = std::fs::remove_dir_all(&root);
    }

    fn tells(seen: &Value) -> bool {
        seen["on"] == true && seen["last"]["action"] == "failed" && !seen["last"]["retry_at"].is_string()
    }

    #[tokio::test]
    async fn a_try_that_was_cut_off_makes_the_alert_and_is_not_made_again() {
        let root = dir("again-cut");
        tagged(&root);
        docker_whose_pull(&root, "exit 1");
        let (runner, base) = serving(&root).await;
        deployed(&runner, "v906").await;
        older(&root, 60);
        assert!(runner.follow.try_again(&root, "v906"), "the runner stops right after this");
        let seen = stats_looks(&root, &runner, &base).await;
        assert_eq!(seen["last"]["action"], "started");
        older(&root, 601);
        let held = runner.busy.clone().try_lock_owned().unwrap();
        assert_eq!(stats(&root, &base).runner_follow_status().await["last"]["action"], "started", "a long pull is not cut off");
        drop(held);
        let (after, base) = serving(&root).await;
        after.follow.close_tries(&root);
        let seen = stats_looks(&root, &after, &base).await;
        assert!(tells(&seen), "{seen}");
        older(&root, 3600);
        assert!(tells(&stats_looks(&root, &after, &base).await));
        assert_eq!(pulls(&root), 1);
        let first = Last { action: "failed".into(), version: "v905".into(), pulls: 1, ..read_last(&root) };
        for (before, alert) in [(first, true), (Last::default(), false)] {
            write_last(&root, &before.start("v906", "v903"));
            older(&root, 601);
            let seen = stats_looks(&root, &after, &base).await;
            assert_eq!(tells(&seen), alert, "a newer tag cut off tells what was held back, a first one is as before: {seen}");
        }
        let _ = std::fs::remove_dir_all(&root);
    }

    #[tokio::test]
    async fn a_runner_put_on_and_taken_off_by_hand_is_not_put_back() {
        let root = dir("again-hand");
        tagged(&root);
        docker_whose_pull(&root, "exit 1");
        let (runner, base) = serving(&root).await;
        deployed(&runner, "v906").await;
        let kept = read_last(&root);
        runner.follow.close_tries(&root);
        assert_eq!(read_last(&root).pulls, 1, "a restart of the same runner keeps the count");
        Follow { own: "v906".into(), ..follow(root.join("docker")) }.close_tries(&root);
        older(&root, 60);
        assert!(tells(&stats_looks(&root, &runner, &base).await));
        write_last(&root, &kept);
        older(&root, 3700);
        assert!(tells(&stats_looks(&root, &runner, &base).await));
        assert_eq!(pulls(&root), 1, "nor an hour late");
        let _ = std::fs::remove_dir_all(&root);
    }

    #[tokio::test]
    async fn a_runner_that_is_gone_after_a_refused_pull_still_makes_the_alert() {
        let root = dir("again-gone");
        let up = Arc::new(std::sync::atomic::AtomicBool::new(true));
        let at = |secs: i64| (chrono::Utc::now() - chrono::TimeDelta::seconds(secs)).to_rfc3339();
        let action = Arc::new(Mutex::new("failed"));
        let (u, a, due, since) = (up.clone(), action.clone(), at(60), at(120));
        let app = Router::new().route("/follow", get(move || {
            let last = json!({ "action": *a.lock().unwrap(), "version": "v906", "from": "v903", "at": due, "error": "x", "again": due, "since": since });
            let code = if u.load(std::sync::atomic::Ordering::SeqCst) { StatusCode::OK } else { StatusCode::BAD_GATEWAY };
            async move { (code, Json(json!({ "on": true, "status": "x", "version": "v903", "last": last }))) }
        }));
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        let c = stats(&root, &base);
        let seen = c.runner_follow_status().await;
        assert!(seen["last"]["retry_at"].is_string() && !tells(&seen), "{seen}");
        up.store(false, std::sync::atomic::Ordering::SeqCst);
        crate::slot_ctl::runner_again(&c, &seen).await;
        assert!(!c.runner_swapping(), "a refused ask holds nothing");
        c.forget_when_for_test(26 * 60);
        let seen = c.runner_follow_status().await;
        assert!(tells(&seen), "{seen}");
        up.store(true, std::sync::atomic::Ordering::SeqCst);
        *action.lock().unwrap() = "started";
        let c = stats(&root, &base);
        assert_eq!(c.runner_follow_status().await["last"]["action"], "started");
        up.store(false, std::sync::atomic::Ordering::SeqCst);
        c.forget_when_for_test(0);
        assert_eq!(c.runner_follow_status().await["last"]["action"], "started", "it may just be replacing itself");
        c.forget_when_for_test(26 * 60);
        let seen = c.runner_follow_status().await;
        assert!(tells(&seen), "gone in the middle of a new try: {seen}");
        let _ = std::fs::remove_dir_all(&root);
    }

    #[tokio::test]
    async fn a_swap_to_a_newer_tag_long_after_a_refused_pull_makes_no_alert_while_it_goes_on() {
        let root = dir("again-swap");
        let up = Arc::new(std::sync::atomic::AtomicBool::new(true));
        let (u, r) = (up.clone(), root.clone());
        let app = Router::new().route("/follow", get(move || {
            let code = if u.load(std::sync::atomic::Ordering::SeqCst) { StatusCode::OK } else { StatusCode::BAD_GATEWAY };
            let seen = follow(PathBuf::from("docker")).view(&r, true);
            async move { (code, Json(seen)) }
        }));
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        let hours_ago = (chrono::Utc::now() - chrono::TimeDelta::hours(3)).to_rfc3339();
        let refused = Last { pulls: 5, since: hours_ago.clone(), ..Last::new("failed", "v906", "v903", "x") };
        write_last(&root, &refused.start("v907", "v903"));
        assert_eq!(read_last(&root).since, hours_ago);
        let c = stats(&root, &base);
        assert!(!tells(&c.runner_follow_status().await));
        up.store(false, std::sync::atomic::Ordering::SeqCst);
        for secs in [0, 300, 290] {
            c.forget_when_for_test(secs);
            let seen = c.runner_follow_status().await;
            assert_eq!((seen["status"].as_str(), seen["last"]["action"].as_str()), (Some("the runner did not answer"), Some("started")), "{seen}");
            assert!(!tells(&seen), "the swap still goes on: {seen}");
        }
        c.forget_when_for_test(11);
        let seen = c.runner_follow_status().await;
        assert!(tells(&seen), "gone for 10 minutes: {seen}");
        write_last(&root, &Last::new("ok", "v907", "v903", ""));
        up.store(true, std::sync::atomic::Ordering::SeqCst);
        c.forget_when_for_test(0);
        let seen = c.runner_follow_status().await;
        assert_eq!(seen["last"]["action"], "ok");
        assert!(!tells(&seen), "{seen}");
        let _ = std::fs::remove_dir_all(&root);
    }

    #[tokio::test]
    async fn a_failed_version_that_a_person_put_on_does_not_say_failed_while_it_runs() {
        let root = dir("again-runs");
        tagged(&root);
        docker_whose_pull(&root, "exit 1");
        let (runner, _) = serving(&root).await;
        deployed(&runner, "v906").await;
        let (by_hand, base) = serving_with(&root, Follow { own: "v906".into(), ..follow(root.join("docker")) }).await;
        by_hand.follow.close_tries(&root);
        let seen = stats(&root, &base).runner_follow_status().await;
        assert_eq!((seen["last"]["action"].as_str(), seen["last"]["error"].as_str()), (Some("ok"), Some("")), "{seen}");
        assert!(!tells(&seen), "{seen}");
        let open: Value = reqwest::get(&base).await.unwrap().json().await.unwrap();
        assert_eq!(open["follows_main"]["last"]["action"], "ok", "{open}");
        assert_eq!(read_last(&root).action, "failed", "the record keeps it");
        let (back, base) = serving(&root).await;
        assert_eq!(stats(&root, &base).runner_follow_status().await["last"]["action"], "failed");
        deployed(&back, "v906").await;
        older(&root, 60);
        stats_looks(&root, &back, &base).await;
        assert_eq!(pulls(&root), 1, "taken off by hand, it is not put back");
        let _ = std::fs::remove_dir_all(&root);
    }

    #[tokio::test]
    async fn a_stats_swap_that_is_not_read_yet_goes_before_a_new_try_of_the_runner() {
        let root = dir("again-stats");
        tagged(&root);
        docker_whose_pull(&root, "exit 1");
        let (runner, base) = serving(&root).await;
        deployed(&runner, "v906").await;
        older(&root, 60);
        std::fs::create_dir_all(root.join("stats")).unwrap();
        let c = stats(&root, &base);
        c.set_stats_on(true);
        c.write_stats_run(crate::stats_follow::Run::new("v906", "v903", "started", ""));
        let seen = c.runner_follow_status().await;
        crate::slot_ctl::runner_again(&c, &seen).await;
        assert!(!c.runner_swapping());
        assert_eq!(pulls(&root), 1);
        c.write_stats_run(crate::stats_follow::Run::new("v906", "v903", "failed", "x"));
        crate::slot_ctl::runner_again(&c, &seen).await;
        assert!(c.runner_swapping());
        let _ = std::fs::remove_dir_all(&root);
    }

    #[tokio::test]
    async fn a_newer_tag_ends_the_tries_of_the_one_before() {
        let root = dir("again-newer");
        tagged(&root);
        git(&root, &["rm", "-q", "api/src/checkout-release.sh"]);
        git(&root, &["commit", "-qm", "back"]);
        git(&root, &["tag", "v907"]);
        std::fs::write(root.join("api/src/slots.rs"), "d").unwrap();
        git(&root, &["add", "api"]);
        git(&root, &["commit", "-qm", "d"]);
        git(&root, &["tag", "v908"]);
        docker_whose_pull(&root, "exit 1");
        let (runner, base) = serving(&root).await;
        deployed(&runner, "v906").await;
        let first = read_last(&root);
        deployed(&runner, "v908").await;
        let last = read_last(&root);
        assert_eq!((last.version.as_str(), last.pulls), ("v908", 1), "a newer tag has its own tries");
        assert_eq!(last.since, first.since, "the alert waits no longer for it");
        write_last(&root, &first);
        deployed(&runner, "v907").await;
        assert_eq!((read_last(&root).version.as_str(), read_last(&root).pulls), ("v906", 0));
        older(&root, 60);
        let seen = stats_looks(&root, &runner, &base).await;
        assert_eq!(pulls(&root), 2, "v907 took that change back, so v906 is not put on: {seen}");
        assert_eq!(seen["last"]["retry_at"], Value::Null);
        let _ = std::fs::remove_dir_all(&root);
    }

    async fn runner_answers(build: Arc<Mutex<&'static str>>) -> String {
        let app = Router::new().route("/", get(move || {
            let build = *build.lock().unwrap();
            async move { Json(json!({ "ok": true, "build": "3a5b3db", "version": build })) }
        }));
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        format!("http://{addr}/")
    }

    fn swap_for(root: &Path, url: String) -> Swap {
        let env_file = root.join("env");
        std::fs::write(&env_file, "SLOTS_RUNNER_TOKEN=x\nSLOTS_RUNNER_BIND=10.66.7.1:3099\nSLOTS_ROOT=/srv/slop\n").unwrap();
        write_last(root, &Last::new("started", "v906", "v903", ""));
        Swap {
            docker: fake_docker(root, ""),
            new_image: "img:v906".into(),
            old_image: "sha256:abc".into(),
            version: "v906".into(),
            from: "v903".into(),
            root: root.to_owned(),
            env_file: env_file.to_str().unwrap().to_owned(),
            url,
            wait: Duration::from_millis(400),
            every: Duration::from_millis(50),
            step: Duration::from_secs(20),
        }
    }

    fn runs(root: &Path) -> Vec<String> {
        let short = |l: &str| {
            let words: Vec<&str> = l.split(' ').collect();
            match words[0] {
                "run" => format!("run {} {}", words[3], words[words.len() - 1]),
                _ => l.to_owned(),
            }
        };
        std::fs::read_to_string(root.join("calls")).unwrap_or_default().lines().map(short).collect()
    }

    const TAKES_OVER: [&str; 4] = ["rm -f slots-runner-next", "run slots-runner-next img:v906", "rm -f slots-runner", "rename slots-runner-next slots-runner"];

    fn docker_that(root: &Path, body: &str) -> PathBuf {
        let script = root.join("docker");
        script_run::write_script(&script, &format!("#!/bin/bash\ncd \"{}\"\necho \"$*\" >> calls\n{body}\n", root.display()));
        script
    }

    #[tokio::test]
    async fn a_hung_docker_command_is_stopped_and_the_runner_is_free_again() {
        let root = dir("hung");
        let mut f = follow(fake_docker(&root, ""));
        f.step = Duration::from_secs(1);
        docker_that(&root, "sleep 25");
        let started = Instant::now();
        assert_eq!(launch(&f, &root, "v906"), Err("docker inspect stopped after 1 seconds without finishing".to_owned().into()));
        assert!(started.elapsed() < Duration::from_secs(20));
        let _ = std::fs::remove_dir_all(&root);
    }

    #[tokio::test]
    async fn a_new_runner_that_cannot_start_leaves_the_old_one_running() {
        for (name, body, why) in [("start-hangs", "[ $1 = run ] && sleep 25; exit 0", "docker run stopped after 2 seconds without finishing"), ("start-fails", "[ $1 = run ] && exit 1; exit 0", "docker run failed")] {
            let root = dir(name);
            let mut s = swap_for(&root, "http://127.0.0.1:9/".into());
            s.step = Duration::from_secs(2);
            docker_that(&root, body);
            let done = swap(&s).await.unwrap();
            assert_eq!((done.action.as_str(), done.error.as_str()), ("failed", format!("{why}, the old runner goes on").as_str()));
            assert_eq!(runs(&root), vec![TAKES_OVER[0], TAKES_OVER[1], TAKES_OVER[0]], "the old runner is never touched");
            let _ = std::fs::remove_dir_all(&root);
        }
    }

    #[tokio::test]
    async fn a_removal_that_hangs_does_not_hold_the_new_runner_back() {
        let root = dir("rm-hangs");
        let mut s = swap_for(&root, runner_answers(Arc::new(Mutex::new("v906"))).await);
        s.step = Duration::from_secs(2);
        docker_that(&root, "[ \"$*\" = 'rm -f slots-runner' ] && sleep 25; exit 0");
        let done = swap(&s).await.unwrap();
        assert_eq!(done.action, "ok", "{done:?}");
        assert_eq!(runs(&root), TAKES_OVER);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[tokio::test]
    async fn an_old_runner_that_cannot_be_removed_keeps_its_stand_in() {
        let root = dir("not-removed");
        let mut s = swap_for(&root, runner_answers(Arc::new(Mutex::new("v903"))).await);
        s.step = Duration::from_secs(1);
        docker_that(&root, "[ \"$*\" = 'rm -f slots-runner' ] && sleep 25; [ $1 = rename ] && exit 1; exit 0");
        let done = swap(&s).await.unwrap();
        assert_eq!((done.action.as_str(), done.error.as_str()), ("failed", "slots-runner was not removed, it goes on and slots-runner-next takes over when it ends"));
        let ran = runs(&root);
        assert_eq!(ran[..4], TAKES_OVER);
        assert!(ran[4..].iter().all(|l| l.starts_with("rename ")), "nothing is removed while a removal may still land: {ran:?}");
        s.url = "http://127.0.0.1:9/".into();
        std::fs::remove_file(root.join("calls")).unwrap();
        assert_eq!(swap(&s).await.unwrap().action, "rollback failed");
        assert!(runs(&root)[4..].iter().all(|l| l.starts_with("rename ")), "nor when the old one is dead");
        let _ = std::fs::remove_dir_all(&root);
    }

    #[tokio::test]
    async fn a_helper_that_comes_late_does_not_remove_a_runner_that_went_on() {
        let root = dir("late");
        let s = swap_for(&root, "http://127.0.0.1:9/".into());
        write_last(&root, &Last::new("failed", "v906", "v903", "x"));
        assert_eq!(swap(&s).await, None);
        assert!(!root.join("calls").exists(), "docker never ran");
        write_last(&root, &Last::new("started", "v906", "v903", ""));
        docker_that(&root, &format!("[ $1 = run ] && rm -f {RECORD}; exit 0"));
        assert_eq!(swap(&s).await, None);
        assert_eq!(runs(&root), vec![TAKES_OVER[0], TAKES_OVER[1], TAKES_OVER[0]]);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[tokio::test]
    async fn a_runner_that_serves_under_the_other_name_takes_its_name_first() {
        for (name, rename, want) in [("renamed", "exit 0", Ok(())), ("rename-fails", "exit 1", Err("docker rename failed".to_owned()))] {
            let root = dir(name);
            let r = root.to_str().unwrap().to_owned();
            let f = follow(fake_docker(&root, ""));
            let seen = format!("img:v903|sha256:abc|host|unless-stopped|[\"/var/run/docker.sock:/var/run/docker.sock\",\"{r}:{r}\",\"/etc/slots-runner/ssh:/root/.ssh:ro\"]");
            docker_that(&root, &format!("[ $1 = rename ] && {rename}\n[[ \"$*\" = *BUILD_VERSION=v903*slots-runner-next ]] && echo yes\n[[ \"$*\" = *Binds* ]] && echo '{seen}'\nexit 0"));
            assert_eq!(launch(&f, &root, "v906").map_err(|e| e.why), want);
            let ran = runs(&root);
            assert_eq!(ran[2..4], TAKES_OVER[2..4], "{ran:?}");
            assert_eq!(ran.iter().any(|l| l.starts_with("run ")), want.is_ok(), "no helper while the serving runner has the other name");
            let _ = std::fs::remove_dir_all(&root);
        }
    }

    #[tokio::test]
    async fn a_new_runner_that_answers_with_its_build_is_kept() {
        let root = dir("swap-ok");
        let s = swap_for(&root, runner_answers(Arc::new(Mutex::new("v906"))).await);
        let done = swap(&s).await.unwrap();
        assert_eq!((done.action.as_str(), done.version.as_str(), done.from.as_str()), ("ok", "v906", "v903"), "{done:?}");
        assert_eq!(runs(&root), TAKES_OVER, "the new one stands by before the old one goes");
        assert!(crate::slot_ctl::deploy_lock(&root).unwrap().is_some(), "the lock is let go after");
        let _ = std::fs::remove_dir_all(&root);
    }

    #[tokio::test]
    async fn a_new_runner_that_never_answers_with_its_build_is_rolled_back() {
        let root = dir("swap-bad");
        let s = swap_for(&root, runner_answers(Arc::new(Mutex::new("v903"))).await);
        let done = swap(&s).await.unwrap();
        assert_eq!(done.action, "rolled back", "{done:?}");
        assert!(done.error.contains("health says build"), "{done:?}");
        assert_eq!(runs(&root)[..4], TAKES_OVER);
        assert_eq!(runs(&root)[4..], [TAKES_OVER[0], "run slots-runner-next sha256:abc", TAKES_OVER[2], TAKES_OVER[3]]);
        let _ = std::fs::remove_dir_all(&root);
        let root = dir("swap-dead");
        let s = swap_for(&root, "http://127.0.0.1:9/".into());
        let done = swap(&s).await.unwrap();
        assert_eq!(done.action, "rollback failed", "{done:?}");
        let _ = std::fs::remove_dir_all(&root);
    }

    fn docker_with_images(root: &Path, config_image: &str, images: &str) -> PathBuf {
        let r = root.to_str().unwrap();
        let seen = format!("{config_image}|sha256:abc|host|unless-stopped|[\"/var/run/docker.sock:/var/run/docker.sock\",\"{r}:{r}\",\"/etc/slots-runner/ssh:/root/.ssh:ro\"]");
        fake_docker(root, "");
        docker_that(root, &format!("[[ \"$*\" = *Binds* ]] && echo '{seen}'\n[[ \"$*\" = 'image inspect '*' sha256:abc' ]] && {{ {images}; }}\n[[ \"$*\" = 'pull -q sha256:'* ]] && exit 1\nexit 0"))
    }

    #[tokio::test]
    async fn a_runner_that_was_rolled_back_still_goes_to_the_next_version() {
        let root = dir("after-rollback");
        let s = swap_for(&root, runner_answers(Arc::new(Mutex::new("v903"))).await);
        assert_eq!(swap(&s).await.unwrap().action, "rolled back");
        let old = runs(&root)[5].rsplit(' ').next().unwrap().to_owned();
        assert_eq!(old, "sha256:abc");
        for config_image in [old.as_str(), "abc"] {
            for images in ["echo ghcr.io/o/other:v1; echo ghcr.io/o/nodentity-slots-runner:v903; echo ghcr.io/o/nodentity-slots-runner@sha256:ab", "echo ghcr.io/o/nodentity-slots-runner@sha256:ab"] {
                std::fs::remove_file(root.join("calls")).unwrap();
                let f = follow(docker_with_images(&root, config_image, images));
                assert_eq!(launch(&f, &root, "v907"), Ok(()));
                let ran = runs(&root);
                assert_eq!(ran[ran.len() - 2], "pull -q ghcr.io/o/nodentity-slots-runner:v907");
                let calls = std::fs::read_to_string(root.join("calls")).unwrap();
                assert!(calls.lines().last().unwrap().contains(" runner-follow ghcr.io/o/nodentity-slots-runner:v907 sha256:abc v907 v903 "), "{calls}");
            }
        }
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn a_runner_whose_repository_is_not_known_is_left_as_it_is() {
        for (images, why) in [
            ("true", "no single nodentity-slots-runner repository"),
            ("echo ghcr.io/o/other:v903; echo ghcr.io/o/not-nodentity-slots-runner:v903", "no single nodentity-slots-runner repository"),
            ("echo ghcr.io/o/nodentity-slots-runner:v903; echo ghcr.io/p/nodentity-slots-runner:v903", "no single nodentity-slots-runner repository"),
            ("exit 1", "docker image failed"),
        ] {
            let root = dir("no-repository");
            let f = follow(docker_with_images(&root, "sha256:abc", images));
            let e = launch(&f, &root, "v907").unwrap_err().why;
            assert!(e.contains(why) && e.ends_with("nothing changed"), "{e}");
            assert!(runs(&root).iter().all(|l| l.starts_with("inspect ") || l.starts_with("image inspect ")), "nothing pulled, started or removed");
            let _ = std::fs::remove_dir_all(&root);
        }
    }

    #[tokio::test]
    async fn an_env_file_without_the_runner_keys_changes_nothing() {
        let root = dir("swap-env");
        let mut s = swap_for(&root, "http://127.0.0.1:9/".into());
        std::fs::write(&s.env_file, "OTHER=1\n").unwrap();
        let done = swap(&s).await.unwrap();
        assert_eq!(done.action, "failed");
        assert!(done.error.contains("SLOTS_RUNNER_TOKEN") && done.error.ends_with("nothing changed"), "{done:?}");
        assert!(!root.join("calls").exists(), "docker never ran");
        s.env_file = root.join("missing").to_str().unwrap().to_owned();
        assert!(swap(&s).await.unwrap().error.contains("cannot be read"));
        let _ = std::fs::remove_dir_all(&root);
    }
}
