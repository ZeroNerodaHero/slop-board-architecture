use std::collections::HashSet;
use std::io::Read;
use std::os::unix::process::CommandExt;
use std::process::{Command, ExitStatus, Stdio};
use std::sync::{Arc, Mutex};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

pub(crate) const LIMIT: Duration = Duration::from_secs(20 * 60);
pub(crate) const BUILD_LIMIT: Duration = Duration::from_secs(40 * 60);
pub(crate) const ANSWER_WAIT: Duration = Duration::from_secs(45 * 60);
pub(crate) const GRACE: Duration = Duration::from_secs(10);
pub(crate) const GONE_WITHIN: Duration = Duration::from_secs(5);
const POLL: Duration = Duration::from_millis(50);
const BUILT_ON_THE_NODE: [&str; 3] = ["admin-web", "admin-api", "blog"];

pub(crate) struct Ran {
    pub(crate) status: Option<ExitStatus>,
    pub(crate) stdout: Vec<u8>,
    pub(crate) stderr: Vec<u8>,
    pub(crate) stopped: bool,
}

pub(crate) fn limit_for(services: &[String]) -> Duration {
    if services.iter().any(|s| BUILT_ON_THE_NODE.contains(&s.as_str())) {
        BUILD_LIMIT
    } else {
        LIMIT
    }
}

pub(crate) fn stopped_after(limit: Duration) -> String {
    let secs = limit.as_secs();
    if secs >= 60 {
        format!("stopped after {} minutes without finishing", secs / 60)
    } else {
        format!("stopped after {secs} seconds without finishing")
    }
}

fn drain(mut from: impl Read + Send + 'static) -> (JoinHandle<()>, Arc<Mutex<Vec<u8>>>) {
    let kept = Arc::new(Mutex::new(Vec::new()));
    let into = kept.clone();
    let reader = std::thread::spawn(move || {
        let mut chunk = [0u8; 8192];
        loop {
            match from.read(&mut chunk) {
                Ok(0) => break,
                Ok(n) => into.lock().unwrap_or_else(|e| e.into_inner()).extend_from_slice(&chunk[..n]),
                Err(e) if e.kind() == std::io::ErrorKind::Interrupted => {}
                Err(_) => break,
            }
        }
    });
    (reader, kept)
}

fn exited(pid: i32) -> bool {
    let mut info: libc::siginfo_t = unsafe { std::mem::zeroed() };
    let asked = unsafe { libc::waitid(libc::P_PID, pid as libc::id_t, &mut info, libc::WEXITED | libc::WNOHANG | libc::WNOWAIT) };
    asked == 0 && info.si_signo == libc::SIGCHLD
}

#[cfg(target_os = "linux")]
fn running() -> Vec<i32> {
    let dead = |pid: i32| {
        let stat = std::fs::read_to_string(format!("/proc/{pid}/stat")).unwrap_or_default();
        stat.rsplit_once(')').is_none_or(|(_, rest)| rest.trim_start().starts_with(['Z', 'X']))
    };
    let Ok(entries) = std::fs::read_dir("/proc") else { return Vec::new() };
    entries.flatten().filter_map(|e| e.file_name().to_str()?.parse().ok()).filter(|pid| !dead(*pid)).collect()
}

#[cfg(not(target_os = "linux"))]
fn running() -> Vec<i32> {
    let out = Command::new("ps").args(["-axo", "pid=,stat="]).output().map(|o| o.stdout).unwrap_or_default();
    let text = String::from_utf8_lossy(&out).into_owned();
    text.lines()
        .filter_map(|l| {
            let (pid, stat) = l.trim().split_once(' ')?;
            (!stat.trim().starts_with('Z')).then(|| pid.parse().ok()).flatten()
        })
        .collect()
}

fn session(leader: i32) -> Vec<i32> {
    let mut left: Vec<i32> = running().into_iter().filter(|pid| *pid != leader && unsafe { libc::getsid(*pid) } == leader).collect();
    if !exited(leader) {
        left.insert(0, leader);
    }
    left
}

fn reap(pids: &HashSet<i32>, leader: i32) {
    for pid in pids.iter().filter(|p| **p != leader) {
        unsafe { libc::waitpid(*pid, std::ptr::null_mut(), libc::WNOHANG) };
    }
}

fn stop(leader: i32, grace: Duration) -> bool {
    let force_at = Instant::now() + grace;
    let give_up_at = force_at + GONE_WITHIN;
    let mut told = HashSet::new();
    loop {
        let left = session(leader);
        reap(&told, leader);
        let now = Instant::now();
        if left.is_empty() || now >= give_up_at {
            return left.is_empty();
        }
        for pid in left {
            if now >= force_at {
                told.insert(pid);
                unsafe { libc::kill(pid, libc::SIGKILL) };
            } else if told.insert(pid) {
                unsafe { libc::kill(pid, libc::SIGTERM) };
            }
        }
        std::thread::sleep(POLL);
    }
}

pub(crate) fn run(cmd: &mut Command, limit: Duration, grace: Duration) -> std::io::Result<Ran> {
    cmd.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    unsafe {
        cmd.pre_exec(|| if libc::setsid() == -1 { Err(std::io::Error::last_os_error()) } else { Ok(()) });
    }
    let mut child = cmd.spawn()?;
    let leader = child.id() as i32;
    let (said, stdout) = drain(child.stdout.take().ok_or(std::io::ErrorKind::BrokenPipe)?);
    let (warned, stderr) = drain(child.stderr.take().ok_or(std::io::ErrorKind::BrokenPipe)?);
    let deadline = Instant::now() + limit;
    let mut stopped = false;
    while !(exited(leader) && said.is_finished() && warned.is_finished()) {
        if Instant::now() >= deadline {
            stopped = !exited(leader);
            if !stop(leader, grace) {
                log::error!("a script past its limit left a process that does not stop");
            }
            let read_until = Instant::now() + Duration::from_secs(1);
            while !(said.is_finished() && warned.is_finished()) && Instant::now() < read_until {
                std::thread::sleep(POLL);
            }
            break;
        }
        std::thread::sleep(POLL);
    }
    let status = if exited(leader) { Some(child.wait()?) } else { None };
    let kept = |of: &Mutex<Vec<u8>>| of.lock().unwrap_or_else(|e| e.into_inner()).clone();
    Ok(Ran { status, stdout: kept(&stdout), stderr: kept(&stderr), stopped })
}

#[cfg(test)]
pub(crate) fn write_script(path: &std::path::Path, body: &str) {
    let wrote = Command::new("sh").args(["-c", "printf %s \"$2\" > \"$1\" && chmod 755 \"$1\"", "sh"]).arg(path).arg(body).status().unwrap();
    assert!(wrote.success(), "{} was not written", path.display());
}

#[cfg(test)]
mod tests {
    use super::*;

    fn bash(script: &str) -> Command {
        let mut cmd = Command::new("bash");
        cmd.args(["-c", script]);
        cmd
    }

    fn text(ran: &Ran) -> String {
        String::from_utf8_lossy(&ran.stderr).trim().to_owned()
    }

    fn alive(pid: &str) -> bool {
        running().contains(&pid.trim().parse().unwrap())
    }

    #[test]
    fn a_script_that_ends_keeps_its_status_and_all_its_output() {
        let ran = run(&mut bash("head -c 300000 /dev/zero; head -c 300000 /dev/zero | tr '\\0' x >&2; exit 75"), Duration::from_secs(60), GRACE).unwrap();
        assert_eq!((ran.status.and_then(|s| s.code()), ran.stopped, ran.stdout.len(), ran.stderr.len()), (Some(75), false, 300_000, 300_000));
        let ran = run(&mut bash("(sleep 1; echo late >&2) & exit 0"), Duration::from_secs(60), GRACE).unwrap();
        assert_eq!((ran.status.map(|s| s.success()), text(&ran).as_str()), (Some(true), "late"), "it waits for a child that still writes, as before");
        assert!(run(&mut Command::new("/nowhere/slot-apply.sh"), Duration::from_secs(60), GRACE).is_err());
    }

    #[test]
    fn a_child_that_ignores_term_is_killed() {
        let started = Instant::now();
        let ran = run(&mut bash("bash -c 'trap \"\" TERM; echo $$ >&2; while :; do sleep 1; done'; echo went on >&2"), Duration::from_secs(3), Duration::from_secs(1)).unwrap();
        assert!(ran.stopped && started.elapsed() < Duration::from_secs(30));
        assert!(!alive(&text(&ran)), "one line, the pid, and it is gone: {}", text(&ran));
    }

    #[test]
    fn term_comes_first_so_a_child_can_clean_up() {
        let ran = run(&mut bash("trap 'echo cleaned >&2; exit 1' TERM; sleep 60 & wait"), Duration::from_secs(2), GRACE).unwrap();
        assert_eq!((ran.stopped, text(&ran).as_str()), (true, "cleaned"));
    }

    #[test]
    fn a_child_left_behind_by_a_finished_script_does_not_fail_it_or_hold_the_runner() {
        let ran = run(&mut bash("sleep 60 & echo $! >&2; exit 0"), Duration::from_secs(3), GRACE).unwrap();
        assert_eq!((ran.stopped, ran.status.map(|s| s.success())), (false, Some(true)));
        assert!(!alive(&text(&ran)));
    }

    #[test]
    fn a_build_gets_longer_and_stats_waits_for_every_answer() {
        let s = |names: &[&str]| names.iter().map(|n| n.to_string()).collect::<Vec<_>>();
        assert_eq!(limit_for(&s(&["frontend", "api", "chat", "events", "voice"])), LIMIT);
        for name in BUILT_ON_THE_NODE {
            assert_eq!(limit_for(&s(&["frontend", name])), BUILD_LIMIT);
        }
        assert!(ANSWER_WAIT > BUILD_LIMIT + GRACE + GONE_WITHIN + Duration::from_secs(180), "the checkout before the script and giving .git back count too");
        assert_eq!(stopped_after(LIMIT), "stopped after 20 minutes without finishing");
    }
}
