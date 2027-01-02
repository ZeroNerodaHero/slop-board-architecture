use chrono::{DateTime, TimeDelta, Utc};
use serde::{Deserialize, Serialize};
use serde_json::Value;

pub(crate) const WINDOW_SECS: i64 = 60;
pub(crate) const REPLACE_GRACE_SECS: i64 = 120;
const GAP_SECS: i64 = 180;
const TROUBLE_SECS: i64 = 60;
const SETTLE_SECS: i64 = 40;
pub(crate) const GITHUB_FILES_CAP: usize = 300;

#[derive(Default, Clone, Debug, Serialize, Deserialize)]
#[serde(default)]
pub(crate) struct Watch {
    arrivals: Vec<(String, DateTime<Utc>)>,
    kept: Vec<(String, DateTime<Utc>)>,
    trouble: Vec<(DateTime<Utc>, DateTime<Utc>)>,
    bad_since: Option<DateTime<Utc>>,
    unlisted: bool,
    last: Option<DateTime<Utc>>,
    started: Option<DateTime<Utc>>,
    pub(crate) restarts: u64,
    #[serde(skip)]
    pub(crate) compared: Option<(String, String, Diff)>,
    #[serde(skip)]
    pub(crate) keep_secs: i64,
}

#[derive(Default, Clone, Debug)]
pub(crate) struct Beta {
    pub(crate) version: Option<String>,
    pub(crate) trouble: Option<String>,
    pub(crate) restarts: u64,
    pub(crate) started: Option<DateTime<Utc>>,
    pub(crate) listed: Option<DateTime<Utc>>,
    pub(crate) replacing: bool,
}

#[derive(Debug, PartialEq, Eq)]
pub(crate) enum Step {
    Unhealthy(String),
    Healthy { on: String, ready: Option<String>, pending: Vec<(String, i64)> },
    Replacing { why: String, ready: Option<String>, pending: Vec<(String, i64)> },
}

impl Watch {
    #[cfg(test)]
    pub(crate) fn healthy_since(version: &str, since: DateTime<Utc>) -> Watch {
        Watch { arrivals: vec![(version.to_owned(), since)], last: Some(Utc::now()), ..Watch::default() }
    }

    pub(crate) fn step(&mut self, beta: &Beta, now: DateTime<Utc>) -> Step {
        let gap = self.last.is_some_and(|t| (now - t).num_seconds() > GAP_SECS);
        let back = self.last.is_some_and(|t| now < t);
        self.last = Some(now);
        let trouble = match (&beta.version, &beta.trouble) {
            (_, Some(why)) => Some(why.clone()),
            (None, None) => Some("no version".into()),
            (Some(_), None) => None,
        };
        if gap {
            self.arrivals.clear();
        }
        if gap || back {
            self.kept.clear();
            self.trouble.clear();
            self.bad_since = None;
        } else if self.kept.is_empty() {
            self.kept.clone_from(&self.arrivals);
        }
        let more = beta.restarts > self.restarts;
        let restarted = more || if beta.replacing { self.unsettled(now) > 0 || self.waits_for_list(now) } else { beta.started > self.started };
        if self.trouble.last().is_some_and(|(_, end)| beta.listed >= Some(*end)) {
            self.unlisted = false;
        }
        if let Some(why) = trouble {
            let replacing = beta.replacing && !gap;
            if !replacing {
                self.arrivals.clear();
                self.bad_since.get_or_insert(now);
            }
            self.weigh(restarted, now);
            if !replacing {
                return Step::Unhealthy(why);
            }
            self.saw(beta);
            let (ready, pending) = self.clock(now);
            return Step::Replacing { why, ready, pending };
        }
        if let Some(since) = self.bad_since.take() {
            self.unlisted = beta.listed.is_some() || self.waits_for_list(now);
            self.trouble.push((since, now));
        }
        self.weigh(restarted, now);
        self.saw(beta);
        let version = beta.version.clone().unwrap_or_default();
        if more && !beta.replacing && self.newest().as_deref() == Some(version.as_str()) {
            self.arrivals.clear();
            self.kept.clear();
            return Step::Unhealthy("a beta container restarted".into());
        }
        land(&mut self.arrivals, &version, now);
        land(&mut self.kept, &version, now);
        let (ready, pending) = self.clock(now);
        Step::Healthy { on: version, ready, pending }
    }

    fn saw(&mut self, beta: &Beta) {
        self.restarts = beta.restarts;
        self.started = beta.started.or(self.started);
    }

    fn weigh(&mut self, restarted: bool, now: DateTime<Utc>) {
        let from = now - TimeDelta::seconds(self.keep());
        self.trouble.retain(|(_, end)| *end > from);
        let open = self.bad_since.map(|since| (since, now));
        if restarted && (open.is_some() || !self.trouble.is_empty()) {
            self.kept.clone_from(&self.arrivals);
            return;
        }
        let trouble = &self.trouble;
        self.kept.retain(|(_, landed)| {
            let from = from.max(*landed);
            let bad: TimeDelta = trouble.iter().chain(&open).map(|(start, end)| (*end - from.max(*start)).max(TimeDelta::zero())).sum();
            bad < TimeDelta::seconds(TROUBLE_SECS)
        });
    }

    fn keep(&self) -> i64 {
        self.keep_secs.max(WINDOW_SECS)
    }

    fn clock(&mut self, now: DateTime<Utc>) -> (Option<String>, Vec<(String, i64)>) {
        let ready = self.passed(now, WINDOW_SECS);
        let pending = self.arrivals.iter().filter(|(_, t)| (now - *t).num_seconds() < WINDOW_SECS).map(|(v, t)| (v.clone(), (now - *t).num_seconds())).collect();
        let keep = self.keep();
        for list in [&mut self.arrivals, &mut self.kept] {
            if let Some(i) = list.iter().rposition(|(_, t)| (now - *t).num_seconds() >= keep) {
                list.drain(..i);
            }
        }
        (ready, pending)
    }

    fn builds(&self, secs: i64) -> &[(String, DateTime<Utc>)] {
        if secs > WINDOW_SECS {
            &self.kept
        } else {
            &self.arrivals
        }
    }

    fn unsettled(&self, now: DateTime<Utc>) -> i64 {
        if self.bad_since.is_some() {
            return SETTLE_SECS;
        }
        self.trouble.last().map_or(0, |(_, end)| SETTLE_SECS - (now - *end).num_seconds())
    }

    fn waits_for_list(&self, now: DateTime<Utc>) -> bool {
        self.unlisted && self.trouble.last().is_some_and(|(_, end)| (now - *end).num_seconds() < self.keep())
    }

    fn ready(&self, landed: DateTime<Utc>, now: DateTime<Utc>, secs: i64) -> bool {
        self.left(landed, now, secs) <= 0 && (secs <= WINDOW_SECS || !self.waits_for_list(now))
    }

    fn left(&self, landed: DateTime<Utc>, now: DateTime<Utc>, secs: i64) -> i64 {
        let left = secs - (now - landed).num_seconds();
        if secs > WINDOW_SECS {
            left.max(self.unsettled(now))
        } else {
            left
        }
    }

    pub(crate) fn passed(&self, now: DateTime<Utc>, secs: i64) -> Option<String> {
        self.builds(secs).iter().rfind(|(_, t)| self.ready(*t, now, secs)).map(|(v, _)| v.clone())
    }

    pub(crate) fn on_trial(&self, now: DateTime<Utc>, secs: i64, floor: &str) -> Option<(String, i64)> {
        self.builds(secs).iter().find(|(v, t)| newer(v, floor) && !self.ready(*t, now, secs)).map(|(v, t)| (v.clone(), self.left(*t, now, secs).max(0)))
    }

    pub(crate) fn newest(&self) -> Option<String> {
        self.arrivals.last().map(|(v, _)| v.clone())
    }
}

fn land(builds: &mut Vec<(String, DateTime<Utc>)>, version: &str, now: DateTime<Utc>) {
    match builds.last() {
        Some((on, _)) if on == version => {}
        Some((on, _)) if newer(version, on) => builds.push((version.to_owned(), now)),
        _ => *builds = vec![(version.to_owned(), now)],
    }
}

pub(crate) fn vnum(v: &str) -> Option<u64> {
    if !crate::slots::version_ok(v) {
        return None;
    }
    v.strip_prefix('v')?.parse().ok()
}

pub(crate) fn newer(beta: &str, live: &str) -> bool {
    match (vnum(beta), vnum(live)) {
        (Some(b), Some(l)) => b > l,
        _ => false,
    }
}

#[derive(Clone, Default, Debug, PartialEq, Eq)]
pub(crate) struct Diff {
    pub(crate) admin: bool,
    pub(crate) blog: bool,
    pub(crate) migrations: Vec<(String, String)>,
    pub(crate) unchecked: Option<String>,
}

fn is_migration(path: &str) -> bool {
    path.contains("migrations/") && path.ends_with(".sql")
}

pub(crate) fn diff_of(compare: &Value) -> Diff {
    let mut d = Diff::default();
    match compare["status"].as_str() {
        Some("ahead") => {}
        Some(s) => d.unchecked = Some(format!("beta is {s} of live")),
        None => d.unchecked = Some("no compare status".into()),
    }
    let files = compare["files"].as_array().cloned().unwrap_or_default();
    if files.len() >= GITHUB_FILES_CAP && compare["complete"] != true {
        d.unchecked = Some(format!("{} files changed, too many to check", files.len()));
    }
    for f in &files {
        let names = [f["filename"].as_str(), f["previous_filename"].as_str()];
        for name in names.into_iter().flatten() {
            d.admin |= name.starts_with("admin/");
            d.blog |= name.starts_with("blog/");
        }
        let Some(name) = f["filename"].as_str() else { continue };
        if names.into_iter().flatten().any(is_migration) {
            d.migrations.push((name.to_owned(), f["status"].as_str().unwrap_or("").to_owned()));
        }
    }
    d
}

pub(crate) fn path_ok(path: &str) -> bool {
    !path.is_empty() && !path.contains("..") && path.bytes().all(|c| c.is_ascii_alphanumeric() || b"._/-".contains(&c))
}

fn strip_comments(sql: &str) -> String {
    sql.lines().map(|l| l.split("--").next().unwrap_or("")).collect::<Vec<_>>().join("\n")
}

fn top_level_commas(s: &str) -> Vec<String> {
    let mut out = vec![];
    let mut depth = 0i32;
    let mut cur = String::new();
    let mut quoted = false;
    for c in s.chars() {
        match c {
            '\'' => quoted = !quoted,
            '(' if !quoted => depth += 1,
            ')' if !quoted => depth -= 1,
            ',' if !quoted && depth == 0 => {
                out.push(std::mem::take(&mut cur));
                continue;
            }
            _ => {}
        }
        cur.push(c);
    }
    out.push(cur);
    out.into_iter().map(|c| c.trim().to_owned()).collect()
}

fn words(s: &str, n: usize) -> String {
    s.split_whitespace().take(n).collect::<Vec<_>>().join(" ").to_ascii_lowercase()
}

fn table_key(name: &str) -> String {
    let name = name.replace('"', "");
    name.strip_prefix("PUBLIC.").map(str::to_owned).unwrap_or(name)
}

fn additive_column(clause: &str) -> Option<String> {
    let rest = clause.strip_prefix("ADD COLUMN ").or_else(|| clause.strip_prefix("ADD ")).map(str::trim_start)?;
    let rest = rest.strip_prefix("IF NOT EXISTS ").unwrap_or(rest);
    let first = rest.split_whitespace().next().unwrap_or("");
    if first.is_empty() || ["CONSTRAINT", "PRIMARY", "UNIQUE", "FOREIGN", "CHECK", "EXCLUDE"].contains(&first) {
        return None;
    }
    let padded = format!(" {rest} ");
    if padded.contains(" PRIMARY KEY ") || padded.contains(" GENERATED ") {
        return None;
    }
    (padded.contains(" DEFAULT ") || !padded.contains(" NOT NULL ")).then(|| first.replace('"', ""))
}

fn additive_alter(stmt: &str, added: &mut Vec<(String, String)>) -> bool {
    let Some(mut rest) = stmt.strip_prefix("ALTER TABLE ") else { return false };
    for skip in ["IF EXISTS ", "ONLY "] {
        if let Some(r) = rest.strip_prefix(skip) {
            rest = r;
        }
    }
    let Some((table, clauses)) = rest.split_once(' ') else { return false };
    let mut columns = vec![];
    for clause in top_level_commas(clauses) {
        match additive_column(&clause) {
            Some(c) => columns.push((table_key(table), c)),
            None => return false,
        }
    }
    added.extend(columns);
    true
}

fn fills_new_column(stmt: &str, added: &[(String, String)]) -> bool {
    let Some(rest) = stmt.strip_prefix("UPDATE ") else { return false };
    let rest = rest.strip_prefix("ONLY ").unwrap_or(rest);
    let Some((table, set)) = rest.split_once(" SET ") else { return false };
    let table = table_key(table.trim());
    if table.contains(' ') {
        return false;
    }
    let mut cut = set.len();
    for end in [" WHERE ", " FROM ", " RETURNING "] {
        if let Some(i) = set.find(end) {
            cut = cut.min(i);
        }
    }
    top_level_commas(&set[..cut]).iter().all(|pair| {
        let column = pair.split('=').next().unwrap_or("").trim().replace('"', "");
        added.iter().any(|(t, c)| *t == table && *c == column)
    })
}

pub(crate) fn not_additive(sql: &str) -> Option<String> {
    let mut added = vec![];
    for raw in strip_comments(sql).split(';') {
        let stmt = raw.split_whitespace().collect::<Vec<_>>().join(" ").to_ascii_uppercase();
        if stmt.is_empty() {
            continue;
        }
        let ok = stmt.starts_with("CREATE TABLE ")
            || stmt.starts_with("CREATE INDEX ")
            || stmt.starts_with("CREATE UNIQUE INDEX ")
            || additive_alter(&stmt, &mut added)
            || fills_new_column(&stmt, &added);
        if !ok {
            return Some(if stmt.starts_with("ALTER TABLE ") { words(&stmt, 5) } else { words(&stmt, 3) });
        }
    }
    None
}

pub(crate) fn short_name(path: &str) -> &str {
    path.rsplit('/').next().unwrap_or(path)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn at(secs: i64) -> DateTime<Utc> {
        DateTime::from_timestamp(1_800_000_000 + secs, 0).unwrap()
    }

    fn healthy(v: &str) -> Beta {
        Beta { version: Some(v.into()), trouble: None, restarts: 0, started: None, listed: None, replacing: false }
    }

    fn waiting(on: &str, pending: &[(&str, i64)]) -> Step {
        Step::Healthy { on: on.into(), ready: None, pending: pending.iter().map(|(v, s)| ((*v).to_owned(), *s)).collect() }
    }

    fn ready_of(step: &Step) -> Option<String> {
        match step {
            Step::Healthy { ready, .. } | Step::Replacing { ready, .. } => ready.clone(),
            Step::Unhealthy(_) => None,
        }
    }

    const W: i64 = WINDOW_SECS;

    #[test]
    fn the_window_is_one_minute() {
        assert_eq!((WINDOW_SECS, REPLACE_GRACE_SECS, GAP_SECS), (60, 120, 180));
    }

    #[test]
    fn beta_must_stay_healthy_for_the_whole_window() {
        let mut w = Watch::default();
        assert_eq!(w.step(&healthy("v902"), at(0)), waiting("v902", &[("v902", 0)]));
        for t in (30..W).step_by(30) {
            assert_eq!(w.step(&healthy("v902"), at(t)), waiting("v902", &[("v902", t)]), "at {t}s");
        }
        assert_eq!(w.step(&healthy("v902"), at(W)), Step::Healthy { on: "v902".into(), ready: Some("v902".into()), pending: vec![] });
        let mut w = Watch::default();
        w.step(&healthy("v902"), at(0));
        w.step(&healthy("v902"), at(60));
        let sick = Beta { version: None, trouble: Some("beta health 503".into()), ..Beta::default() };
        assert_eq!(w.step(&sick, at(90)), Step::Unhealthy("beta health 503".into()));
        assert_eq!(w.step(&healthy("v902"), at(120)), waiting("v902", &[("v902", 0)]), "one bad check starts the window again");
        for t in (150..120 + W).step_by(30) {
            assert_eq!(ready_of(&w.step(&healthy("v902"), at(t))), None, "at {t}s");
        }
        assert_eq!(ready_of(&w.step(&healthy("v902"), at(120 + W))).as_deref(), Some("v902"));
    }

    #[test]
    fn a_newer_beta_keeps_the_clock_of_the_build_before_it() {
        let h = W / 2;
        let mut w = Watch::default();
        for t in (0..h).step_by(15) {
            w.step(&healthy("v902"), at(t));
        }
        assert_eq!(w.step(&healthy("v903"), at(h)), waiting("v903", &[("v902", h), ("v903", 0)]));
        assert_eq!(w.step(&healthy("v903"), at(W)), Step::Healthy { on: "v903".into(), ready: Some("v902".into()), pending: vec![("v903".into(), W - h)] });
        for t in (W + 15..h + W).step_by(15) {
            w.step(&healthy("v903"), at(t));
        }
        assert_eq!(ready_of(&w.step(&healthy("v903"), at(h + W))).as_deref(), Some("v903"));
        let mut w = Watch::default();
        w.step(&healthy("v903"), at(0));
        assert_eq!(w.step(&healthy("v902"), at(h)), waiting("v902", &[("v902", 0)]), "an older beta starts again");
    }

    fn promoted_over(builds_every: i64, down_for: i64, hour: i64) -> (Vec<String>, Watch) {
        let mut w = Watch::default();
        let mut promoted: Vec<String> = vec![];
        for t in (0..hour).step_by(30) {
            let v = format!("v{}", 870 + t / builds_every);
            let landed = t % builds_every;
            let beta = if landed < down_for { Beta { trouble: Some("beta health connection refused".into()), replacing: true, ..Beta::default() } } else { Beta { replacing: landed < down_for + REPLACE_GRACE_SECS, ..healthy(&v) } };
            if let Some(r) = ready_of(&w.step(&beta, at(t))) {
                if promoted.last() != Some(&r) {
                    promoted.push(r);
                }
            }
        }
        (promoted, w)
    }

    #[test]
    fn beta_replaced_every_four_minutes_for_an_hour_still_promotes() {
        let (promoted, w) = promoted_over(240, 0, 3600);
        assert_eq!(promoted.first().map(String::as_str), Some("v870"));
        assert_eq!(promoted.len(), 15, "{promoted:?}");
        assert_eq!(promoted.last().map(String::as_str), Some("v884"));
        assert!(w.arrivals.len() <= 2, "{:?}", w.arrivals);
    }

    #[test]
    fn a_build_every_ninety_seconds_still_promotes_the_newest_that_passed() {
        let (promoted, w) = promoted_over(90, 0, 3600);
        assert_eq!(promoted.first().map(String::as_str), Some("v870"));
        assert!(promoted.len() >= 30, "{promoted:?}");
        assert_eq!(promoted.last().map(String::as_str), Some("v909"));
        assert!(w.arrivals.len() <= 3, "{:?}", w.arrivals);
        let (promoted, _) = promoted_over(90, 30, 3600);
        assert!(promoted.len() >= 30, "beta down 30s per deploy: {promoted:?}");
        assert_eq!(promoted.last().map(String::as_str), Some("v908"));
    }

    #[test]
    fn the_longer_window_keeps_its_own_clock_through_a_restart_of_stats() {
        let mut w = Watch { keep_secs: 1200, ..Watch::default() };
        for t in (0..1200).step_by(60) {
            w.step(&healthy(&format!("v{}", 902 + t / 240)), at(t));
        }
        assert_eq!((w.passed(at(1199), 1200), w.on_trial(at(1190), 1200, "v901")), (None, Some(("v902".to_owned(), 10))));
        let kept = serde_json::to_string(&w).unwrap();
        let mut w = Watch { keep_secs: 1200, ..serde_json::from_str(&kept).unwrap() };
        assert_eq!(ready_of(&w.step(&healthy("v906"), at(1300))).as_deref(), Some("v906"));
        assert_eq!((w.passed(at(1300), 1200).as_deref(), w.on_trial(at(1300), 1200, "v902")), (Some("v902"), Some(("v903".to_owned(), 140))));
        w.step(&healthy("v906"), at(1441));
        assert_eq!(w.passed(at(1441), 1200).as_deref(), Some("v903"));
        assert_eq!(w.arrivals.len(), 4, "older ones are dropped");
        let mut w = Watch { keep_secs: 1200, ..serde_json::from_str(&kept).unwrap() };
        w.step(&healthy("v906"), at(1140 + GAP_SECS + 1));
        assert_eq!(w.arrivals.len(), 1, "three minutes without a check start it again");
    }

    #[test]
    fn an_unhealthy_beta_still_starts_the_clock_again_across_builds() {
        let h = W / 2;
        let mut w = Watch::default();
        for t in (0..h).step_by(15) {
            w.step(&healthy("v870"), at(t));
        }
        let sick = Beta { trouble: Some("slot-beta-backend is unhealthy".into()), ..healthy("v870") };
        assert!(matches!(w.step(&sick, at(h)), Step::Unhealthy(_)));
        let back = h + 15;
        assert_eq!(w.step(&healthy("v870"), at(back)), waiting("v870", &[("v870", 0)]));
        assert_eq!(w.step(&healthy("v871"), at(back + h)), waiting("v871", &[("v870", h), ("v871", 0)]));
        for t in (back + h + 15..back + W).step_by(15) {
            assert_eq!(ready_of(&w.step(&healthy("v871"), at(t))), None, "at {t}s");
        }
        assert_eq!(ready_of(&w.step(&healthy("v871"), at(back + W))).as_deref(), Some("v870"));
    }

    #[test]
    fn a_build_replaced_by_beta_follows_main_keeps_its_clock_through_the_deploy() {
        let mut w = Watch::default();
        for t in (0..W - 30).step_by(30) {
            w.step(&healthy("v883"), at(t));
        }
        let refused = Beta { trouble: Some("beta health connection refused".into()), replacing: true, ..Beta::default() };
        assert_eq!(w.step(&refused, at(W - 30)), Step::Replacing { why: "beta health connection refused".into(), ready: None, pending: vec![("v883".into(), W - 30)] });
        assert_eq!(ready_of(&w.step(&refused, at(W))).as_deref(), Some("v883"));
        assert_eq!(ready_of(&w.step(&refused, at(W + 30))).as_deref(), Some("v883"));
        let created = Beta { version: Some("v884".into()), trouble: Some("slot-beta-frontend is created".into()), replacing: true, ..Beta::default() };
        assert_eq!(ready_of(&w.step(&created, at(W + 60))).as_deref(), Some("v883"));
        let up = Beta { replacing: true, ..healthy("v884") };
        assert_eq!(w.step(&up, at(W + 90)), Step::Healthy { on: "v884".into(), ready: Some("v883".into()), pending: vec![("v884".into(), 0)] });
        assert_eq!(ready_of(&w.step(&healthy("v884"), at(W + 120))).as_deref(), Some("v883"));
    }

    #[test]
    fn an_unhealthy_check_outside_a_deploy_still_starts_the_clock_again() {
        let mut w = Watch::default();
        for t in (0..W - 30).step_by(30) {
            w.step(&healthy("v883"), at(t));
        }
        let refused = Beta { trouble: Some("beta health connection refused".into()), ..Beta::default() };
        assert_eq!(w.step(&refused, at(W - 30)), Step::Unhealthy("beta health connection refused".into()));
        assert_eq!(w.step(&healthy("v883"), at(W)), waiting("v883", &[("v883", 0)]));
        let replacing = Beta { replacing: true, ..refused };
        w.step(&healthy("v883"), at(W + 30));
        assert_eq!(w.step(&replacing, at(W + 400)), Step::Unhealthy("beta health connection refused".into()), "a gap in checks is not covered by a deploy");
    }

    #[test]
    fn a_restart_or_a_gap_in_checks_starts_the_window_again() {
        let mut w = Watch::default();
        w.step(&healthy("v903"), at(0));
        assert_eq!(w.step(&Beta { restarts: 1, ..healthy("v903") }, at(30)), Step::Unhealthy("a beta container restarted".into()));
        assert_eq!(w.step(&Beta { restarts: 1, ..healthy("v903") }, at(60)), waiting("v903", &[("v903", 0)]));
        assert_eq!(w.step(&Beta { restarts: 1, ..healthy("v904") }, at(90)), waiting("v904", &[("v903", 30), ("v904", 0)]));
        assert_eq!(w.step(&Beta { restarts: 1, ..healthy("v904") }, at(1000)), waiting("v904", &[("v904", 0)]), "no check for over 3 minutes is not a healthy window");
        let unhealthy = Beta { trouble: Some("slot-beta-backend is unhealthy".into()), ..healthy("v904") };
        assert!(matches!(w.step(&unhealthy, at(1030)), Step::Unhealthy(_)));
    }

    fn long_clock(minutes: i64) -> Watch {
        let mut w = Watch { keep_secs: 1200, ..Watch::default() };
        for t in (0..minutes * 60).step_by(10) {
            w.step(&healthy("v902"), at(t));
        }
        w
    }

    fn down() -> Beta {
        Beta { trouble: Some("beta health 503".into()), ..Beta::default() }
    }

    fn train(w: &Watch, t: i64) -> Option<String> {
        w.passed(at(t), 1200)
    }

    #[test]
    fn short_trouble_keeps_the_long_clock_and_starts_the_short_one_again() {
        let mut w = long_clock(30);
        assert_eq!(w.step(&down(), at(1800)), Step::Unhealthy("beta health 503".into()));
        assert_eq!((train(&w, 1800), w.on_trial(at(1800), 1200, "v901")), (None, Some(("v902".to_owned(), 40))), "nothing leaves on a bad look");
        assert_eq!(w.step(&healthy("v902"), at(1810)), waiting("v902", &[("v902", 0)]));
        w.step(&healthy("v902"), at(1840));
        assert_eq!((train(&w, 1840), w.on_trial(at(1840), 1200, "v901")), (None, Some(("v902".to_owned(), 10))));
        assert_eq!(ready_of(&w.step(&healthy("v902"), at(1850))), None);
        assert_eq!(train(&w, 1850).as_deref(), Some("v902"), "40 healthy seconds show that no container restarted");
        assert_eq!(ready_of(&w.step(&healthy("v902"), at(1870))).as_deref(), Some("v902"), "the hotfix minute is counted from the good look");
    }

    #[test]
    fn a_minute_of_trouble_within_twenty_minutes_starts_the_long_clock_again() {
        for (bad, kept) in [(50, true), (60, false)] {
            let mut w = long_clock(30);
            for t in (0..bad).step_by(10) {
                w.step(&down(), at(1800 + t));
            }
            w.step(&healthy("v902"), at(1800 + bad));
            assert_eq!(train(&w, 1840 + bad).is_some(), kept, "{bad}s at once");
        }
        for (every, kept) in [(240, true), (200, false)] {
            let mut w = long_clock(30);
            for t in (1800..4200).step_by(10) {
                w.step(&if t % every == 0 { down() } else { healthy("v902") }, at(t));
            }
            assert_eq!(w.kept[0].1 == at(0), kept, "10s every {every}s: {:?}", w.kept);
        }
    }

    #[test]
    fn a_build_answers_only_for_the_trouble_since_it_landed() {
        let mut w = long_clock(30);
        for t in (1800..1850).step_by(10) {
            w.step(&down(), at(t));
        }
        w.step(&healthy("v903"), at(1850));
        w.step(&down(), at(2000));
        w.step(&healthy("v903"), at(2010));
        assert_eq!(w.kept, vec![("v903".to_owned(), at(1850))]);
        w.step(&healthy("v902"), at(2020));
        assert_eq!(w.kept, vec![("v902".to_owned(), at(2020))], "an older beta starts again");
    }

    #[test]
    fn a_container_restart_or_a_gap_starts_the_long_clock_again() {
        let since = |w: &Watch| w.kept.first().map(|(_, t)| *t);
        let boot = |t: i64| Beta { started: Some(at(t)), ..healthy("v902") };
        let known = || {
            let mut w = long_clock(30);
            w.step(&boot(0), at(1800));
            w
        };
        let mut w = known();
        w.step(&down(), at(1810));
        w.step(&Beta { restarts: 1, ..boot(1805) }, at(1820));
        assert_eq!(since(&w), Some(at(1820)), "counted by docker");
        let mut w = known();
        w.step(&down(), at(1810));
        w.step(&boot(0), at(1820));
        w.step(&boot(1805), at(1840));
        assert_eq!(since(&w), Some(at(1820)), "restarted by hand and told late");
        let mut w = known();
        w.step(&down(), at(1810));
        w.step(&Beta { restarts: 1, replacing: true, ..down() }, at(1820));
        assert_eq!(since(&w), None, "a deploy does not hide a crash before it");
        let mut w = known();
        w.step(&down(), at(1810));
        w.step(&boot(0), at(1820));
        w.step(&Beta { replacing: true, started: Some(at(1900)), ..healthy("v903") }, at(1910));
        assert_eq!(w.kept, vec![("v902".to_owned(), at(0)), ("v903".to_owned(), at(1910))], "containers made by a deploy are no crash");
        for deploy in [1820, 1840] {
            let mut w = known();
            w.step(&down(), at(1810));
            w.step(&boot(0), at(1820));
            w.step(&Beta { replacing: true, started: Some(at(deploy)), ..healthy("v903") }, at(deploy + 10));
            assert_eq!(w.kept[0], ("v902".to_owned(), at(1820)), "a deploy that starts right after trouble may hide a restart");
        }
        let mut w = known();
        w.step(&down(), at(1800 + GAP_SECS + 1));
        assert_eq!((since(&w), w.trouble.len()), (None, 0));
    }

    #[test]
    fn a_clock_set_back_neither_stops_the_trains_nor_changes_the_hotfix_minute() {
        let mut w = long_clock(30);
        for t in (1800..1870).step_by(10) {
            w.step(&down(), at(t));
        }
        w.step(&healthy("v902"), at(1870));
        let day = 86_400;
        for t in (1880..=3080).step_by(10) {
            w.step(&healthy("v902"), at(t - day));
        }
        assert_eq!(train(&w, 3080 - day).as_deref(), Some("v902"), "twenty minutes after the clock changed");
        let mut w = long_clock(30);
        w.step(&healthy("v902"), at(1800 + day));
        w.step(&healthy("v902"), at(1810));
        for t in (1900..=1960).step_by(10) {
            w.step(&healthy("v903"), at(t));
        }
        assert_eq!(w.passed(at(1960), WINDOW_SECS).as_deref(), Some("v903"));
    }

    #[test]
    fn no_train_leaves_while_a_deploy_covers_a_beta_that_was_down_before_it() {
        let mut w = long_clock(30);
        let deploying = Beta { replacing: true, ..down() };
        w.step(&deploying, at(1800));
        assert_eq!(train(&w, 1800).as_deref(), Some("v902"), "as before");
        w.step(&down(), at(1810));
        w.step(&deploying, at(1820));
        assert_eq!(train(&w, 1820), None);
        for t in (1830..1880).step_by(10) {
            w.step(&deploying, at(t));
        }
        assert!(w.kept.is_empty(), "trouble lasts until beta is seen healthy");
    }

    #[test]
    fn the_long_clock_survives_a_swap_of_stats_in_both_directions() {
        let mut w = long_clock(30);
        w.step(&down(), at(1800));
        w.step(&healthy("v902"), at(1810));
        let mut w = Watch { keep_secs: 1200, ..serde_json::from_str(&serde_json::to_string(&w).unwrap()).unwrap() };
        w.step(&healthy("v902"), at(1850));
        assert_eq!(train(&w, 1850).as_deref(), Some("v902"));
        let old = json!({ "arrivals": [["v902", at(0)]], "last": at(1800), "restarts": 0 });
        let mut w = Watch { keep_secs: 1200, ..serde_json::from_value(old).unwrap() };
        w.step(&healthy("v903"), at(1810));
        assert_eq!(w.kept, vec![("v902".to_owned(), at(0)), ("v903".to_owned(), at(1810))]);
    }

    #[test]
    fn after_trouble_the_long_clock_waits_for_a_list_from_after_it() {
        let listed = |t: i64| Beta { listed: Some(at(t)), ..healthy("v902") };
        let blip = || {
            let mut w = long_clock(30);
            w.step(&down(), at(1800));
            w.step(&listed(1795), at(1810));
            w
        };
        let until = |w: &mut Watch, from: i64, to: i64, beta: &Beta| (from..=to).step_by(10).for_each(|t| drop(w.step(beta, at(t))));
        let mut w = blip();
        until(&mut w, 1820, 2000, &listed(1809));
        assert_eq!((train(&w, 2000), w.on_trial(at(2000), 1200, "v901")), (None, Some(("v902".to_owned(), 0))));
        assert_eq!(w.passed(at(2000), WINDOW_SECS).as_deref(), Some("v902"), "the hotfix minute waits for no list");
        w.step(&listed(1810), at(2010));
        assert_eq!(train(&w, 2010).as_deref(), Some("v902"));
        w.step(&listed(0), at(2020));
        assert_eq!(train(&w, 2020).as_deref(), Some("v902"), "a list heard once is enough");
        let mut w = blip();
        until(&mut w, 1820, 3000, &healthy("v902"));
        assert_eq!(train(&w, 3000), None, "the containers left the lists");
        w.step(&healthy("v902"), at(3010));
        assert_eq!(train(&w, 3010).as_deref(), Some("v902"), "twenty minutes at most");
    }

    #[test]
    fn a_second_trouble_with_no_list_known_keeps_the_wait_of_the_first() {
        for (again, waits) in [(1900, true), (3100, false)] {
            let mut w = long_clock(30);
            w.step(&down(), at(1800));
            w.step(&Beta { listed: Some(at(1795)), ..healthy("v902") }, at(1810));
            for t in (1820..again).step_by(10) {
                w.step(&healthy("v902"), at(t));
            }
            w.step(&down(), at(again));
            for t in (again + 10..=again + 60).step_by(10) {
                w.step(&healthy("v902"), at(t));
            }
            assert_eq!(train(&w, again + 60).is_none(), waits, "again at {again}s");
        }
    }

    #[test]
    fn a_swap_of_stats_keeps_the_wait_for_a_list_and_an_older_stats_does_not_know_it() {
        let listed = |t: i64| Beta { listed: Some(at(t)), ..healthy("v902") };
        let mut w = long_clock(30);
        w.step(&down(), at(1800));
        w.step(&listed(1795), at(1810));
        let mut kept = serde_json::to_value(&w).unwrap();
        let mut same = Watch { keep_secs: 1200, ..serde_json::from_value(kept.clone()).unwrap() };
        same.step(&listed(1795), at(1860));
        assert_eq!(train(&same, 1860), None);
        kept.as_object_mut().unwrap().remove("unlisted");
        let mut old = Watch { keep_secs: 1200, ..serde_json::from_value(kept).unwrap() };
        old.step(&Beta { replacing: true, ..listed(0) }, at(1860));
        old.step(&Beta { replacing: true, ..listed(0) }, at(1870));
        assert_eq!(train(&old, 1870).as_deref(), Some("v902"), "a state from before the rule costs no train");
    }

    #[test]
    fn only_tables_indexes_new_columns_and_their_fills_are_additive() {
        for ok in [
            "CREATE TABLE a (id bigint PRIMARY KEY, n text NOT NULL);",
            "create index a_n_idx on public.a using btree (n);\n\ncreate unique index b on a (n);",
            "-- note: DROP TABLE x\nALTER TABLE ONLY public.a ADD COLUMN b text;",
            "ALTER TABLE a ADD COLUMN c integer NOT NULL DEFAULT 0, ADD COLUMN d numeric(10,2);",
            "ALTER TABLE IF EXISTS a ADD e timestamptz DEFAULT now();",
            "ALTER TABLE public.boards ADD COLUMN category text DEFAULT ''::text NOT NULL;\nUPDATE public.boards SET category = 'misc' WHERE slug IN ('meta', 'random') AND category = '';",
            "ALTER TABLE a ADD COLUMN IF NOT EXISTS n int, ADD COLUMN m text;\nUPDATE ONLY a SET n = 1, \"m\" = 'x' FROM b WHERE b.id = a.id;",
            "",
        ] {
            assert_eq!(not_additive(ok), None, "{ok}");
        }
        for (bad, why) in [
            ("ALTER TABLE a DROP COLUMN b;", "alter table a drop column"),
            ("ALTER TABLE a ADD COLUMN b text NOT NULL;", "alter table a add column"),
            ("ALTER TABLE a ADD COLUMN b text, DROP COLUMN c;", "alter table a add column"),
            ("ALTER TABLE a ADD CONSTRAINT x UNIQUE (b);", "alter table a add constraint"),
            ("ALTER TABLE a RENAME COLUMN b TO c;", "alter table a rename column"),
            ("CREATE INDEX x ON a (b);\nUPDATE a SET b = 1;", "update a set"),
            ("ALTER TABLE a ADD COLUMN n int;\nUPDATE a SET n = 1, b = 2;", "update a set"),
            ("ALTER TABLE a ADD COLUMN n int;\nUPDATE c SET n = 1;", "update c set"),
            ("UPDATE a SET n = 1;\nALTER TABLE a ADD COLUMN n int;", "update a set"),
            ("ALTER TABLE a ALTER COLUMN b TYPE bigint;", "alter table a alter column"),
            ("ALTER TABLE a RENAME TO b;", "alter table a rename to"),
            ("DROP TABLE a;", "drop table a"),
            ("DELETE FROM a;", "delete from a"),
            ("DO $$ BEGIN END $$;", "do $$ begin"),
            ("TRUNCATE a;", "truncate a"),
        ] {
            assert_eq!(not_additive(bad).as_deref(), Some(why), "{bad}");
        }
    }

    #[test]
    fn the_compare_says_what_changed() {
        let c = json!({ "status": "ahead", "files": [
            { "filename": "api/src/main.rs", "status": "modified" },
            { "filename": "admin/web/src/app.tsx", "status": "modified" },
            { "filename": "api/migrations/0004-x.sql", "status": "added" },
            { "filename": "blog/api/migrations/0003-y.sql", "status": "renamed", "previous_filename": "blog/api/migrations/0003-z.sql" },
        ] });
        let d = diff_of(&c);
        assert!(d.admin && d.blog && d.unchecked.is_none());
        assert_eq!(d.migrations, vec![("api/migrations/0004-x.sql".to_owned(), "added".to_owned()), ("blog/api/migrations/0003-y.sql".to_owned(), "renamed".to_owned())]);
        let plain = diff_of(&json!({ "status": "ahead", "files": [{ "filename": "frontend/src/main.tsx", "status": "modified" }] }));
        assert_eq!(plain, Diff::default());
        assert!(diff_of(&json!({ "status": "behind", "files": [] })).unchecked.is_some());
        let many: Vec<Value> = (0..300).map(|i| json!({ "filename": format!("f{i}"), "status": "added" })).collect();
        assert!(diff_of(&json!({ "status": "ahead", "files": many })).unchecked.is_some());
        let many: Vec<Value> = (0..300).map(|i| json!({ "filename": format!("f{i}"), "status": "added" })).collect();
        assert_eq!(diff_of(&json!({ "status": "ahead", "files": many, "complete": true })), Diff::default(), "a whole list is checked whatever its size");
        assert!(newer("v903", "v902") && !newer("v902", "v902") && !newer("abcdef1", "v1"));
        assert!(path_ok("api/migrations/0004-x.sql") && !path_ok("../x") && !path_ok("a b"));
    }
}
