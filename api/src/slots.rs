use std::borrow::Cow;
use std::collections::BTreeMap;
use std::sync::OnceLock;

use serde::{Deserialize, Serialize};

pub(crate) const SLOTS: [&str; 4] = ["main", "alpha", "beta", "charlie"];
pub(crate) const PREVIEW: [&str; 3] = ["alpha", "beta", "charlie"];
const MIN_TOKEN: usize = 16;
static PREFIX: OnceLock<String> = OnceLock::new();

pub(crate) const SERVICES: &[(&str, bool, bool)] = &[
    ("frontend", false, true),
    ("api", false, true),
    ("chat", false, true),
    ("events", false, true),
    ("cache", false, true),
    ("fleet", false, true),
    ("agent", false, true),
    ("voice", false, false),
    ("admin-web", true, false),
    ("admin-api", true, false),
    ("blog", true, false),
    ("stats", true, false),
];

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Who<'a> {
    Owner(&'a str),
    Token,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Ask<'a> {
    Slot { slot: &'a str, version: &'a str },
    Main { version: &'a str, services: &'a [String] },
    Promote { version: &'a str, voice: bool },
    Flags { changes: &'a [(&'a str, bool, bool)] },
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Deny {
    Auth,
    Slot,
    Version,
    Service,
    Flag,
    Promote,
    Empty,
}

impl Deny {
    pub(crate) fn status(self) -> axum::http::StatusCode {
        match self {
            Deny::Auth => axum::http::StatusCode::UNAUTHORIZED,
            Deny::Flag | Deny::Promote => axum::http::StatusCode::FORBIDDEN,
            _ => axum::http::StatusCode::BAD_REQUEST,
        }
    }

    pub(crate) fn message(self) -> &'static str {
        match self {
            Deny::Auth => "sign in first",
            Deny::Slot => "bad slot",
            Deny::Version => "bad version",
            Deny::Service => "bad service",
            Deny::Flag => "that service is locked",
            Deny::Promote => "promote is the owner's",
            Deny::Empty => "pick a service",
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Plan {
    pub(crate) op: &'static str,
    pub(crate) slot: String,
    pub(crate) version: String,
    pub(crate) services: Vec<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub(crate) struct Flag {
    pub(crate) ai: bool,
    pub(crate) promote: bool,
}

pub(crate) fn defaults() -> BTreeMap<String, Flag> {
    SERVICES.iter().map(|(name, ai, promote)| ((*name).to_owned(), Flag { ai: *ai, promote: *promote })).collect()
}

pub(crate) fn merge_flags(saved: &BTreeMap<String, Flag>) -> BTreeMap<String, Flag> {
    let mut out = defaults();
    for (name, flag) in saved {
        if out.contains_key(name) {
            out.insert(name.clone(), flag.clone());
        }
    }
    out
}

pub(crate) fn known_service(name: &str) -> bool {
    SERVICES.iter().any(|(n, _, _)| *n == name)
}

pub(crate) const VERSION_FLOOR: u64 = 806;
pub(crate) const NOT_RELEASED: &str = "not a released version";

pub(crate) fn above_floor(v: &str) -> bool {
    version_ok(v) && v.strip_prefix('v').and_then(|d| d.parse::<u64>().ok()).is_some_and(|n| n >= VERSION_FLOOR)
}

pub(crate) fn version_ok(v: &str) -> bool {
    let b = v.as_bytes();
    if b.len() < 2 || b.len() > 40 || !b.iter().all(|c| c.is_ascii_alphanumeric()) {
        return false;
    }
    if b[0] == b'v' {
        return b.len() <= 8 && b[1..].iter().all(|c| c.is_ascii_digit()) && (b.len() == 2 || b[1] != b'0');
    }
    (7..=40).contains(&b.len()) && b.iter().all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase())
}

pub(crate) fn slot_host(slot: &str) -> Option<&'static str> {
    match slot {
        "main" => Some("nodentity.xyz"),
        "alpha" => Some("alpha.nodentity.xyz"),
        "beta" => Some("beta.nodentity.xyz"),
        "charlie" => Some("charlie.nodentity.xyz"),
        _ => None,
    }
}

pub(crate) fn host_slot(host: &str) -> Option<&'static str> {
    let host = host.split(':').next().unwrap_or(host).trim().trim_end_matches('.');
    SLOTS.iter().copied().find(|slot| slot_host(slot) == Some(host) && *slot != "main")
}

pub(crate) fn slot_return(next: &str) -> bool {
    PREVIEW.iter().any(|slot| next == format!("/api/github/slot-start?slot={slot}"))
}

pub(crate) fn redis_db(slot: &str) -> u8 {
    match slot {
        "alpha" => 1,
        "beta" => 2,
        "charlie" => 3,
        _ => 0,
    }
}

pub(crate) fn redis_prefix_for(slot: &str) -> String {
    match slot {
        "alpha" | "beta" | "charlie" => format!("slot:{slot}:"),
        _ => String::new(),
    }
}

pub(crate) fn prefix_ok(p: &str) -> bool {
    let b = p.as_bytes();
    (1..=32).contains(&b.len())
        && b.ends_with(b":")
        && b.iter().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || *c == b':' || *c == b'_' || *c == b'-')
        && !p.contains("..")
}

pub(crate) fn install_prefix(raw: &str) -> Result<(), &'static str> {
    let p = raw.trim();
    if !prefix_ok(p) {
        return Err("bad redis prefix");
    }
    match PREFIX.set(p.to_owned()) {
        Ok(()) => Ok(()),
        Err(_) => {
            if PREFIX.get().map(String::as_str) == Some(p) {
                Ok(())
            } else {
                Err("redis prefix already set")
            }
        }
    }
}

pub(crate) fn prefix() -> &'static str {
    match PREFIX.get() {
        Some(p) => p.as_str(),
        None => "",
    }
}

pub(crate) fn is_preview() -> bool {
    !prefix().is_empty()
}

pub(crate) fn key(k: &str) -> Cow<'_, str> {
    let p = prefix();
    if p.is_empty() || k.starts_with(p) {
        Cow::Borrowed(k)
    } else {
        Cow::Owned(format!("{p}{k}"))
    }
}

pub(crate) const LIVE_DATABASE: &str = "nodentity";

pub(crate) fn database_name(url: &str) -> Option<String> {
    let u = url::Url::parse(url).ok()?;
    let name = u.path().strip_prefix('/')?;
    if name.is_empty() || name.contains('/') {
        return None;
    }
    Some(name.to_owned())
}

pub(crate) fn slot_env(slot: &str, prefix_raw: &str, migrate: &str, database_url: &str) -> Result<(), &'static str> {
    if !PREVIEW.contains(&slot) {
        return Err("bad slot");
    }
    let p = prefix_raw.trim();
    if !prefix_ok(p) {
        return Err("bad redis prefix");
    }
    if p != redis_prefix_for(slot) {
        return Err("prefix does not match the slot");
    }
    match migrate.trim() {
        "" | "0" => {}
        "1" => return Err("slots share the live database and never migrate"),
        _ => return Err("bad migrate flag"),
    }
    if database_name(database_url).as_deref() != Some(LIVE_DATABASE) {
        return Err("a slot must use the live database");
    }
    Ok(())
}

pub(crate) fn prepare_slot(slot: &str, prefix_raw: &str, migrate: &str, database_url: &str) -> Result<(), &'static str> {
    slot_env(slot, prefix_raw, migrate, database_url)?;
    install_prefix(prefix_raw.trim())
}

pub(crate) fn tokens_match(presented: &str, expected: &str) -> bool {
    if expected.len() < MIN_TOKEN {
        return false;
    }
    let a = presented.as_bytes();
    let b = expected.as_bytes();
    let mut diff = a.len() ^ b.len();
    let n = a.len().max(b.len());
    for i in 0..n {
        let x = a.get(i).copied().unwrap_or(0);
        let y = b.get(i).copied().unwrap_or(0);
        diff |= (x ^ y) as usize;
    }
    diff == 0
}

pub(crate) fn decide(who: Option<Who<'_>>, ask: Ask<'_>, flags: &BTreeMap<String, Flag>) -> Result<Plan, Deny> {
    let Some(who) = who else { return Err(Deny::Auth) };
    match ask {
        Ask::Slot { slot, version } => {
            if !PREVIEW.contains(&slot) {
                return Err(Deny::Slot);
            }
            if !version_ok(version) {
                return Err(Deny::Version);
            }
            Ok(Plan { op: "slot", slot: slot.to_owned(), version: version.to_owned(), services: vec!["frontend".into(), "backend".into()] })
        }
        Ask::Main { version, services } => {
            let Who::Token = who else { return Err(Deny::Promote) };
            if !version_ok(version) {
                return Err(Deny::Version);
            }
            if services.is_empty() {
                return Err(Deny::Empty);
            }
            let mut out = Vec::with_capacity(services.len());
            for name in services {
                if !known_service(name) || out.iter().any(|s| s == name) {
                    return Err(Deny::Service);
                }
                let flag = flags.get(name).cloned().unwrap_or(Flag { ai: false, promote: false });
                if !flag.ai {
                    return Err(Deny::Flag);
                }
                out.push(name.clone());
            }
            Ok(Plan { op: "main", slot: "main".into(), version: version.to_owned(), services: out })
        }
        Ask::Promote { version, voice } => {
            let Who::Owner(_) = who else { return Err(Deny::Promote) };
            if !version_ok(version) {
                return Err(Deny::Version);
            }
            let mut services = Vec::new();
            for (name, _, _) in SERVICES {
                if *name == "voice" {
                    continue;
                }
                if flags.get(*name).is_some_and(|f| f.promote) {
                    services.push((*name).to_owned());
                }
            }
            if voice {
                services.push("voice".into());
            }
            if services.is_empty() {
                return Err(Deny::Empty);
            }
            Ok(Plan { op: "promote", slot: "main".into(), version: version.to_owned(), services })
        }
        Ask::Flags { changes } => {
            let Who::Owner(_) = who else { return Err(Deny::Promote) };
            if changes.is_empty() {
                return Err(Deny::Empty);
            }
            let mut services = Vec::new();
            for (name, _, _) in changes {
                if !known_service(name) || services.iter().any(|s| s == name) {
                    return Err(Deny::Service);
                }
                services.push((*name).to_owned());
            }
            Ok(Plan { op: "flags", slot: "main".into(), version: String::new(), services })
        }
    }
}

pub(crate) fn validate_exec(plan: &Plan) -> bool {
    matches!(plan.op, "slot" | "main" | "promote")
        && (plan.op == "slot" && PREVIEW.contains(&plan.slot.as_str()) || plan.op != "slot" && plan.slot == "main")
        && version_ok(&plan.version)
        && !plan.services.is_empty()
        && plan.services.iter().all(|s| s == "frontend" || s == "backend" || known_service(s))
        && plan.services.iter().all(|s| s.bytes().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-'))
}

pub(crate) fn slot_cookie(token: Option<&str>) -> String {
    match token {
        Some(t) => format!("__Host-slot={t}; Path=/; Max-Age=28800; HttpOnly; Secure; SameSite=Strict"),
        None => "__Host-slot=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Strict".into(),
    }
}

pub(crate) fn cookie_is_host_only(c: &str) -> bool {
    let lower = c.to_ascii_lowercase();
    !lower.contains("domain=") && lower.contains("httponly") && lower.contains("secure") && lower.contains("path=/") && !lower.contains("path=/ ")
}

pub(crate) fn allowlist(raw: &str) -> Vec<u64> {
    raw.split(',').map(str::trim).filter(|s| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit())).filter_map(|s| s.parse().ok()).filter(|n| *n != 0).collect()
}

pub(crate) fn handoff_key(code: &str) -> String {
    use sha2::{Digest, Sha256};
    format!("slotgate:code:{:x}", Sha256::digest(code.as_bytes()))
}

pub(crate) fn session_key(token: &str) -> String {
    use sha2::{Digest, Sha256};
    format!("slotgate:sess:{:x}", Sha256::digest(token.as_bytes()))
}

fn prefix_bytes(arg: &mut Vec<u8>, prefix: &[u8]) {
    if arg.is_empty() || arg.starts_with(prefix) {
        return;
    }
    let mut next = prefix.to_vec();
    next.append(arg);
    *arg = next;
}

fn rewrite_args(name: &str, rest: &mut [Vec<u8>], prefix: &[u8]) {
    if rest.is_empty() || prefix.is_empty() {
        return;
    }
    match name {
        "PING" | "AUTH" | "SELECT" | "INFO" | "DBSIZE" | "FLUSHDB" | "FLUSHALL" | "MULTI" | "EXEC" | "DISCARD" | "UNWATCH" | "ECHO" | "TIME" | "ROLE" | "HELLO" | "QUIT" | "COMMAND" | "CONFIG" | "SCRIPT" | "ACL" | "MEMORY" | "CLIENT" | "RESET" => {}
        "DEL" | "UNLINK" | "EXISTS" | "MGET" | "TOUCH" | "WATCH" => {
            for arg in rest.iter_mut() {
                prefix_bytes(arg, prefix);
            }
        }
        "MSET" | "MSETNX" => {
            for arg in rest.iter_mut().step_by(2) {
                prefix_bytes(arg, prefix);
            }
        }
        "BLPOP" | "BRPOP" | "BZPOPMIN" | "BZPOPMAX" => {
            let n = rest.len().saturating_sub(1);
            for arg in rest.iter_mut().take(n) {
                prefix_bytes(arg, prefix);
            }
        }
        "RENAME" | "RENAMENX" | "SMOVE" | "RPOPLPUSH" | "BRPOPLPUSH" | "LMOVE" | "BLMOVE" | "COPY" => {
            for arg in rest.iter_mut().take(2) {
                prefix_bytes(arg, prefix);
            }
        }
        "EVAL" | "EVALSHA" | "EVAL_RO" | "EVALSHA_RO" => {
            let n = rest.get(1).and_then(|b| std::str::from_utf8(b).ok()).and_then(|s| s.parse::<usize>().ok()).unwrap_or(0);
            for arg in rest.iter_mut().skip(2).take(n) {
                prefix_bytes(arg, prefix);
            }
        }
        "XREAD" | "XREADGROUP" => {
            if let Some(at) = rest.iter().position(|a| a.as_slice() == b"STREAMS" || a.as_slice() == b"streams") {
                for arg in rest.iter_mut().skip(at + 1).step_by(2) {
                    prefix_bytes(arg, prefix);
                }
            }
        }
        "XINFO" => {
            for arg in rest.iter_mut().skip(1).take(1) {
                prefix_bytes(arg, prefix);
            }
        }
        "KEYS" => prefix_bytes(&mut rest[0], prefix),
        _ => prefix_bytes(&mut rest[0], prefix),
    }
}

pub(crate) fn prefixed(cmd: &redis::Cmd) -> Option<redis::Cmd> {
    let prefix = prefix();
    if prefix.is_empty() {
        return None;
    }
    rewrite_cmd(cmd, prefix.as_bytes())
}

fn rewrite_cmd(cmd: &redis::Cmd, prefix: &[u8]) -> Option<redis::Cmd> {
    let mut args: Vec<Vec<u8>> = Vec::new();
    for arg in cmd.args_iter() {
        match arg {
            redis::Arg::Simple(b) => args.push(b.to_vec()),
            redis::Arg::Cursor => return None,
            _ => return None,
        }
    }
    let name = args.first().map(|b| String::from_utf8_lossy(b).to_ascii_uppercase()).unwrap_or_default();
    if name.is_empty() {
        return None;
    }
    let (head, rest) = args.split_first_mut()?;
    rewrite_args(&name, rest, prefix);
    let mut out = redis::cmd(std::str::from_utf8(head).ok()?);
    for arg in rest {
        out.arg(arg.as_slice());
    }
    Some(out)
}

pub(crate) fn prefixed_pipe(pipe: &redis::Pipeline) -> Option<redis::Pipeline> {
    let prefix = prefix();
    if prefix.is_empty() {
        return None;
    }
    let mut out = redis::pipe();
    if pipe.is_transaction() {
        out.atomic();
    }
    let mut any = false;
    for cmd in pipe.cmd_iter() {
        any = true;
        match rewrite_cmd(cmd, prefix.as_bytes()) {
            Some(c) => {
                out.add_command(c);
            }
            None => return None,
        }
    }
    any.then_some(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn flags() -> BTreeMap<String, Flag> {
        defaults()
    }

    #[test]
    fn versions_are_a_release_or_a_commit_and_nothing_a_shell_could_run() {
        assert!(version_ok("v1"));
        assert!(version_ok("v12"));
        assert!(version_ok("v560"));
        assert!(version_ok("aa18f3d"));
        assert!(version_ok("0123456789abcdef"));
        assert!(!version_ok(""));
        assert!(!version_ok("v"));
        assert!(!version_ok("v01"));
        assert!(!version_ok("latest"));
        assert!(!version_ok("v12;rm"));
        assert!(!version_ok("v12 && true"));
        assert!(!version_ok("../v12"));
        assert!(!version_ok("v12\n"));
        assert!(!version_ok("$(id)"));
        assert!(!version_ok(&"a".repeat(41)));
        assert!(!version_ok("abc"));
        assert!(!version_ok("ABCDEFG"));
    }

    #[test]
    fn slots_and_returns_are_a_closed_list() {
        assert_eq!(slot_host("alpha"), Some("alpha.nodentity.xyz"));
        assert_eq!(host_slot("alpha.nodentity.xyz"), Some("alpha"));
        assert_eq!(host_slot("alpha.nodentity.xyz:443"), Some("alpha"));
        assert_eq!(host_slot("nodentity.xyz"), None);
        assert_eq!(host_slot("evil.nodentity.xyz"), None);
        assert_eq!(host_slot("alpha.nodentity.xyz.evil.com"), None);
        assert!(slot_return("/api/github/slot-start?slot=beta"));
        assert!(!slot_return("/api/github/slot-start?slot=main"));
        assert!(!slot_return("https://evil.example/api/github/slot-start?slot=beta"));
        assert!(!slot_return("/api/github/slot-start?slot=beta&next=https://evil.example"));
    }

    #[test]
    fn a_token_can_deploy_a_preview_and_an_unlocked_main_service_only() {
        let f = flags();
        let plan = decide(Some(Who::Token), Ask::Slot { slot: "beta", version: "v12" }, &f).unwrap();
        assert_eq!(plan.op, "slot");
        assert!(validate_exec(&plan));
        assert!(decide(Some(Who::Token), Ask::Slot { slot: "main", version: "v12" }, &f).is_err());
        assert!(decide(Some(Who::Token), Ask::Slot { slot: "beta", version: "v12;touch /tmp/x" }, &f).is_err());
        assert!(decide(None, Ask::Slot { slot: "beta", version: "v12" }, &f).is_err());
        let stats_only = vec!["stats".to_owned()];
        let stats = decide(Some(Who::Token), Ask::Main { version: "v4", services: &stats_only }, &f).unwrap();
        assert_eq!(stats.services, vec!["stats".to_owned()]);
        let api_only = vec!["api".to_owned()];
        let voice_only = vec!["voice".to_owned()];
        let front_only = vec!["frontend".to_owned()];
        let nope = vec!["nope".to_owned()];
        let twice = vec!["stats".to_owned(), "stats".to_owned()];
        assert_eq!(decide(Some(Who::Token), Ask::Main { version: "v4", services: &api_only }, &f), Err(Deny::Flag));
        assert_eq!(decide(Some(Who::Token), Ask::Main { version: "v4", services: &voice_only }, &f), Err(Deny::Flag));
        assert_eq!(decide(Some(Who::Token), Ask::Main { version: "v4", services: &front_only }, &f), Err(Deny::Flag));
        assert_eq!(decide(Some(Who::Token), Ask::Main { version: "v4", services: &nope }, &f), Err(Deny::Service));
        assert_eq!(decide(Some(Who::Token), Ask::Main { version: "v4", services: &twice }, &f), Err(Deny::Service));
        assert_eq!(decide(Some(Who::Owner("gh:billy")), Ask::Main { version: "v4", services: &stats_only }, &f), Err(Deny::Promote));
    }

    #[test]
    fn promote_is_the_owner_and_voice_stays_out_unless_ticked() {
        let f = flags();
        assert_eq!(decide(Some(Who::Token), Ask::Promote { version: "v9", voice: true }, &f), Err(Deny::Promote));
        assert_eq!(decide(None, Ask::Promote { version: "v9", voice: false }, &f), Err(Deny::Auth));
        let plan = decide(Some(Who::Owner("gh:billy")), Ask::Promote { version: "v9", voice: false }, &f).unwrap();
        assert!(plan.services.contains(&"frontend".into()));
        assert!(plan.services.contains(&"api".into()));
        assert!(plan.services.contains(&"cache".into()));
        assert!(plan.services.contains(&"fleet".into()));
        assert!(!plan.services.iter().any(|s| s == "voice" || s == "stats" || s == "blog" || s == "admin-web"));
        assert!(validate_exec(&plan));
        let ticked = decide(Some(Who::Owner("gh:billy")), Ask::Promote { version: "v9", voice: true }, &f).unwrap();
        assert!(ticked.services.contains(&"voice".into()));
        assert!(validate_exec(&ticked));
        let mut on = f.clone();
        on.get_mut("voice").unwrap().promote = true;
        let still = decide(Some(Who::Owner("gh:billy")), Ask::Promote { version: "v9", voice: false }, &on).unwrap();
        assert!(!still.services.iter().any(|s| s == "voice"));
        on.get_mut("api").unwrap().promote = false;
        let without = decide(Some(Who::Owner("gh:billy")), Ask::Promote { version: "aa18f3d", voice: false }, &on).unwrap();
        assert!(!without.services.iter().any(|s| s == "api"));
    }

    #[test]
    fn only_the_owner_changes_flags_and_only_known_services() {
        let f = flags();
        assert_eq!(decide(Some(Who::Token), Ask::Flags { changes: &[("api", true, true)] }, &f), Err(Deny::Promote));
        assert!(decide(Some(Who::Owner("gh:billy")), Ask::Flags { changes: &[("voice", false, true)] }, &f).is_ok());
        assert_eq!(decide(Some(Who::Owner("gh:billy")), Ask::Flags { changes: &[("shell", true, true)] }, &f), Err(Deny::Service));
        assert_eq!(decide(Some(Who::Owner("gh:billy")), Ask::Flags { changes: &[] }, &f), Err(Deny::Empty));
    }

    #[test]
    fn a_plan_with_a_metacharacter_cannot_be_executed() {
        let mut plan = Plan { op: "slot", slot: "beta".into(), version: "v12".into(), services: vec!["frontend".into(), "backend".into()] };
        assert!(validate_exec(&plan));
        plan.version = "v12;rm -rf /".into();
        assert!(!validate_exec(&plan));
        plan.version = "v12".into();
        plan.slot = "beta;".into();
        assert!(!validate_exec(&plan));
        plan.slot = "beta".into();
        plan.services = vec!["api;id".into()];
        assert!(!validate_exec(&plan));
        plan.op = "promote";
        plan.services = vec!["frontend".into()];
        assert!(!validate_exec(&plan));
    }

    #[test]
    fn tokens_compare_without_a_short_match_and_short_secrets_never_match() {
        assert!(tokens_match("0123456789abcdef", "0123456789abcdef"));
        assert!(!tokens_match("0123456789abcdef", "0123456789abcdee"));
        assert!(!tokens_match("0123456789abcdef", "0123456789abcde"));
        assert!(!tokens_match("0123456789abcdef", "short"));
        assert!(!tokens_match("", ""));
        assert!(!tokens_match("0123456789abcdef", ""));
    }

    #[test]
    fn the_slot_cookie_is_host_only_and_so_is_the_main_login_cookie() {
        let c = slot_cookie(Some("ab"));
        assert!(c.starts_with("__Host-slot=ab;"));
        assert!(cookie_is_host_only(&c));
        assert!(!c.to_ascii_lowercase().contains("domain="));
        assert!(cookie_is_host_only(&slot_cookie(None)));
        let login = crate::auth::set_cookie(&"ab".repeat(32));
        assert!(cookie_is_host_only(&login));
        assert!(!cookie_is_host_only("login=ab; Domain=.nodentity.xyz; Path=/; HttpOnly; Secure"));
    }

    #[test]
    fn allowlist_keeps_numeric_ids_only() {
        assert_eq!(allowlist(" 19499098, no, 0, +5, 0x10, 7 "), vec![19499098, 7]);
        assert!(allowlist("").is_empty());
        assert!(allowlist("billy").is_empty());
    }

    fn args_of(cmd: &redis::Cmd) -> Vec<Vec<u8>> {
        cmd.args_iter().filter_map(|a| match a { redis::Arg::Simple(b) => Some(b.to_vec()), _ => None }).collect()
    }

    #[test]
    fn redis_keys_gain_the_slot_prefix_once() {
        let p = b"slot:beta:";
        let mut get = redis::cmd("GET");
        get.arg("chat:a");
        assert_eq!(args_of(&super::rewrite_cmd(&get, p).unwrap())[1], b"slot:beta:chat:a".to_vec());
        let mut eval = redis::cmd("EVAL");
        eval.arg("return 1").arg(1).arg("lock:1").arg("tok");
        let ev = args_of(&super::rewrite_cmd(&eval, p).unwrap());
        assert_eq!(ev[3], b"slot:beta:lock:1".to_vec());
        assert_eq!(ev[4], b"tok".to_vec());

        let mut xinfo = redis::cmd("XINFO");
        xinfo.arg("STREAM").arg("chat:gaming/general");
        assert_eq!(args_of(&super::rewrite_cmd(&xinfo, p).unwrap())[1..], [b"STREAM".to_vec(), b"slot:beta:chat:gaming/general".to_vec()]);

        let mut xadd = redis::cmd("XADD");
        xadd.arg("events").arg("*").arg("k").arg("v");
        assert_eq!(args_of(&super::rewrite_cmd(&xadd, p).unwrap())[1], b"slot:beta:events".to_vec());
        let mut xread = redis::cmd("XREAD");
        xread.arg("COUNT").arg(10).arg("STREAMS").arg("events").arg("0-0");
        let xr = args_of(&super::rewrite_cmd(&xread, p).unwrap());
        assert_eq!(xr[4], b"slot:beta:events".to_vec());
        assert_eq!(xr[5], b"0-0".to_vec());
        let ping = redis::cmd("PING");
        assert_eq!(args_of(&super::rewrite_cmd(&ping, p).unwrap()), vec![b"PING".to_vec()]);
        let mut already = redis::cmd("GET");
        already.arg("slot:beta:chat:a");
        assert_eq!(args_of(&super::rewrite_cmd(&already, p).unwrap())[1], b"slot:beta:chat:a".to_vec());
        let mut del = redis::cmd("DEL");
        del.arg("a").arg("b");
        let d = args_of(&super::rewrite_cmd(&del, p).unwrap());
        assert_eq!(d[1], b"slot:beta:a".to_vec());
        assert_eq!(d[2], b"slot:beta:b".to_vec());
        assert!(prefix().is_empty());
    }

    #[test]
    fn every_slot_uses_the_live_database_and_never_migrates() {
        let live = "postgres://nodentity:pw@database:5432/nodentity";
        for slot in PREVIEW {
            let p = redis_prefix_for(slot);
            assert_eq!(slot_env(slot, &p, "0", live), Ok(()));
            assert_eq!(slot_env(slot, &p, "", live), Ok(()));
            assert_eq!(slot_env(slot, &p, "1", live), Err("slots share the live database and never migrate"));
            for other in [
                "postgres://nodentity:pw@database:5432/nodentity_beta",
                "postgres://nodentity:pw@database:5432/nodentity_alpha?sslmode=disable",
                "postgres://nodentity:pw@database:5432/",
                "postgres://nodentity:pw@database:5432",
                "postgres://nodentity:pw@database:5432/debug",
                "not a url",
            ] {
                assert_eq!(slot_env(slot, &p, "0", other), Err("a slot must use the live database"), "{slot} {other}");
            }
        }
        assert_eq!(slot_env("alpha", "slot:alpha:", "0", "postgres://nodentity:pw@database:5432/nodentity?sslmode=disable"), Ok(()));
        assert_eq!(slot_env("charlie", "slot:alpha:", "0", live), Err("prefix does not match the slot"));
        assert_eq!(slot_env("main", "slot:main:", "0", live), Err("bad slot"));
        assert!(!prefix_ok(""));
        assert!(!prefix_ok("slot:alpha"));
        assert!(!prefix_ok("../"));
        assert!(prefix_ok("slot:charlie:"));
        assert_eq!(redis_db("alpha"), 1);
        assert_eq!(redis_db("beta"), 2);
        assert_eq!(redis_db("charlie"), 3);
        assert_eq!(redis_db("main"), 0);
    }

    #[test]
    fn saved_flags_cannot_invent_a_service() {
        let mut saved = BTreeMap::new();
        saved.insert("api".into(), Flag { ai: true, promote: false });
        saved.insert("not-a-service".into(), Flag { ai: true, promote: true });
        let merged = merge_flags(&saved);
        assert!(merged["api"].ai && !merged["api"].promote);
        assert!(!merged.contains_key("not-a-service"));
        assert!(!merged["voice"].ai && !merged["voice"].promote);
        assert!(merged["blog"].ai && !merged["blog"].promote);
    }
}
