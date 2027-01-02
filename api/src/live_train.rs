use chrono::{DateTime, DurationRound, SecondsFormat, TimeDelta, Timelike, Utc};
use chrono_tz::America::Chicago;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::live_follow::newer;
use crate::monitor_git::Merge;

pub(crate) const TRAIN: &str = "train";
pub(crate) const HOTFIX: &str = "hotfix";
pub(crate) const ROLLBACK: &str = "rollback";
pub(crate) const HAND: &str = "hand";
pub(crate) const LABEL: &str = "hotfix";
const EVERY_HOURS: u32 = 2;
const MIN_BETA_MINUTES: u32 = 20;
const SOON: TimeDelta = TimeDelta::minutes(10);
const UNSEEN: TimeDelta = TimeDelta::minutes(5);
const LABELS_FRESH: TimeDelta = TimeDelta::minutes(5);
const LABELS_AGAIN: TimeDelta = TimeDelta::minutes(1);

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct Cfg {
    pub(crate) every_hours: u32,
    pub(crate) min_beta_minutes: u32,
}

impl Default for Cfg {
    fn default() -> Cfg {
        Cfg { every_hours: EVERY_HOURS, min_beta_minutes: MIN_BETA_MINUTES }
    }
}

impl Cfg {
    pub(crate) fn min_beta_secs(&self) -> i64 {
        i64::from(self.min_beta_minutes) * 60
    }
}

fn number(key: &str, set: Option<&str>, default: u32, most: u32) -> u32 {
    let Some(v) = set.map(str::trim).filter(|v| !v.is_empty()) else { return default };
    v.parse().ok().filter(|n| (1..=most).contains(n)).unwrap_or_else(|| {
        log::warn!("{key}={v} is not a number from 1 to {most}; using {default}");
        default
    })
}

pub(crate) fn cfg(on: Option<&str>, every: Option<&str>, min_beta: Option<&str>) -> Option<Cfg> {
    match on.map(|v| v.trim().to_ascii_lowercase()).as_deref() {
        None | Some("") | Some("on") | Some("true") | Some("1") | Some("yes") => {}
        Some("off") | Some("false") | Some("0") | Some("no") => return None,
        Some(v) => log::warn!("STATS_LIVE_TRAINS={v} is not on or off; live moves on trains"),
    }
    Some(Cfg {
        every_hours: number("STATS_TRAIN_EVERY_HOURS", every, EVERY_HOURS, 24),
        min_beta_minutes: number("STATS_TRAIN_MIN_BETA_MINUTES", min_beta, MIN_BETA_MINUTES, 1440),
    })
}

pub(crate) fn slot_after(now: DateTime<Utc>, every_hours: u32) -> DateTime<Utc> {
    let hour = now.duration_trunc(TimeDelta::hours(1)).unwrap_or(now);
    (1..=48).map(|h| hour + TimeDelta::hours(h)).find(|t| t.with_timezone(&Chicago).hour() % every_hours.max(1) == 0).unwrap_or(hour + TimeDelta::hours(1))
}

pub(crate) fn clock(at: DateTime<Utc>) -> String {
    at.with_timezone(&Chicago).format("%-I:%M %P").to_string()
}

fn stamp(at: DateTime<Utc>) -> String {
    at.to_rfc3339_opts(SecondsFormat::Secs, true)
}

fn time(at: &str) -> Option<DateTime<Utc>> {
    DateTime::parse_from_rfc3339(at).ok().map(|t| t.with_timezone(&Utc))
}

#[derive(Clone, Default, Serialize, Deserialize, PartialEq, Eq, Debug)]
#[serde(default)]
pub(crate) struct Last {
    pub(crate) at: String,
    pub(crate) version: String,
    pub(crate) kind: String,
    pub(crate) from: String,
    pub(crate) reason: String,
}

#[derive(Clone, Default, Serialize, Deserialize, PartialEq, Eq, Debug)]
#[serde(default)]
pub(crate) struct Waits {
    pub(crate) pr: u32,
    pub(crate) version: String,
    pub(crate) waits: bool,
    pub(crate) hotfix: bool,
}

#[derive(Clone, Default, Serialize, Deserialize, PartialEq, Eq, Debug)]
#[serde(default)]
pub(crate) struct Board {
    pub(crate) next_version: String,
    pub(crate) changes: usize,
    pub(crate) waiting: String,
    pub(crate) leaves: String,
    pub(crate) prs: Vec<Waits>,
}

#[derive(Clone, Default, Serialize, Deserialize, PartialEq, Eq, Debug)]
#[serde(default)]
pub(crate) struct State {
    pub(crate) next: String,
    pub(crate) due: String,
    pub(crate) last: Last,
    pub(crate) board: Board,
}

impl State {
    pub(crate) fn tick(&mut self, now: DateTime<Utc>, every_hours: u32) {
        if time(&self.next).is_some_and(|t| t <= now) {
            let missed = std::mem::take(&mut self.next);
            if self.due.is_empty() {
                self.due = missed;
            }
        }
        self.next = stamp(slot_after(now, every_hours));
    }

    pub(crate) fn moved(&mut self, kind: &str, version: &str, from: &str, reason: &str, now: DateTime<Utc>) {
        self.last = Last { at: stamp(now), version: version.into(), kind: kind.into(), from: from.into(), reason: reason.into() };
        self.board.prs.retain(|p| p.version.is_empty() || newer(&p.version, version));
        self.board = Board { waiting: format!("live moved to {version}"), prs: std::mem::take(&mut self.board.prs), ..Board::default() };
    }

    pub(crate) fn soon(&self, now: DateTime<Utc>) -> bool {
        time(&self.board.leaves).is_some_and(|t| (t - now).abs() <= SOON)
    }

    fn late_since(&self, now: DateTime<Utc>) -> &str {
        let unseen = time(&self.next).is_some_and(|t| now - t >= UNSEEN);
        if self.due.is_empty() && unseen { &self.next } else { &self.due }
    }

    pub(crate) fn view(&self, cfg: Option<Cfg>, now: DateTime<Utc>, full: bool) -> Value {
        let set = cfg.unwrap_or_default();
        let board = if cfg.is_some() { self.board.clone() } else { Board { waiting: "trains are off".into(), ..Board::default() } };
        let mut v = json!({
            "on": cfg.is_some(),
            "every_hours": set.every_hours,
            "min_beta_minutes": set.min_beta_minutes,
            "next_at": if cfg.is_some() { stamp(slot_after(now, set.every_hours)) } else { String::new() },
            "next_version": board.next_version,
            "changes": board.changes,
            "waiting": board.waiting,
            "late_since": if cfg.is_some() { self.late_since(now) } else { "" },
            "last": { "at": self.last.at, "version": self.last.version, "kind": self.last.kind, "from": self.last.from },
        });
        if full {
            v["last"]["reason"] = json!(self.last.reason);
            v["prs"] = json!(board.prs);
        }
        v
    }
}

pub(crate) fn after_live(merged: &[Merge], live: &str) -> Vec<(u32, String)> {
    let mut within = String::new();
    let mut out = vec![];
    for m in merged {
        if let Some(v) = &m.version {
            within.clone_from(v);
        }
        if !within.is_empty() && !newer(&within, live) {
            break;
        }
        if let Some(pr) = m.pr {
            out.push((pr, within.clone()));
        }
    }
    out
}

pub(crate) fn changes(prs: &[Waits], next_version: &str) -> usize {
    prs.iter().filter(|p| !p.version.is_empty() && !next_version.is_empty() && !newer(&p.version, next_version)).count()
}

#[derive(Default, Debug)]
pub(crate) struct Labels {
    asked: Option<DateTime<Utc>>,
    failed: bool,
    newest: u32,
    pub(crate) prs: Vec<u32>,
}

impl Labels {
    pub(crate) fn ask(&self, after: &[(u32, String)], now: DateTime<Utc>) -> bool {
        let Some((newest, _)) = after.first() else { return false };
        let wait = if self.failed || *newest != self.newest { LABELS_AGAIN } else { LABELS_FRESH };
        self.asked.is_none_or(|t| (now - t).abs() >= wait)
    }

    pub(crate) fn answered(&mut self, after: &[(u32, String)], got: Option<&Value>, now: DateTime<Utc>) {
        self.asked = Some(now);
        self.newest = after.first().map_or(0, |(pr, _)| *pr);
        let rows = got.and_then(Value::as_array);
        self.failed = rows.is_none();
        if let Some(rows) = rows {
            self.prs = rows.iter().filter(|r| r["pull_request"].is_object()).filter_map(|r| r["number"].as_u64()).filter_map(|n| u32::try_from(n).ok()).collect();
        }
    }
}

pub(crate) struct Look<'a> {
    pub(crate) now: DateTime<Utc>,
    pub(crate) next: DateTime<Utc>,
    pub(crate) due: bool,
    pub(crate) healthy: bool,
    pub(crate) floor: &'a str,
    pub(crate) long: Option<String>,
    pub(crate) short: Option<String>,
    pub(crate) trial: Option<(String, i64)>,
    pub(crate) released: Option<String>,
    pub(crate) hotfix: Option<String>,
    pub(crate) on_beta: Option<String>,
    pub(crate) held: Option<(String, String)>,
}

#[derive(Debug, PartialEq, Eq)]
pub(crate) enum Next {
    Leave { version: String, kind: &'static str },
    Wait { version: String, waiting: String, leaves: String },
    Nothing,
}

impl Look<'_> {
    pub(crate) fn decide(&self) -> Next {
        let past = |v: &Option<String>| v.clone().filter(|v| newer(v, self.floor));
        let (long, short, hotfix) = (past(&self.long), past(&self.short), past(&self.hotfix));
        let carries = |v: &Option<String>| v.as_deref().is_some_and(|v| hotfix.as_deref().is_some_and(|h| !newer(h, v)));
        if self.healthy {
            match (&long, &short) {
                (Some(v), _) if self.due && (carries(&long) || !carries(&short)) => return Next::Leave { version: v.clone(), kind: TRAIN },
                (_, Some(v)) if carries(&short) => return Next::Leave { version: v.clone(), kind: HOTFIX },
                _ => {}
            }
        }
        let trial = self.trial.clone().filter(|(v, _)| newer(v, self.floor));
        let held = self.held.as_ref().map(|(v, why)| format!("held {v}, {why}"));
        let wait = |version: &str, waiting: String, leaves: Option<DateTime<Utc>>| Next::Wait { version: version.into(), waiting, leaves: leaves.map(stamp).unwrap_or_default() };
        if long.is_none() && trial.is_none() && past(&self.released).is_none() {
            return Next::Nothing;
        }
        if !self.healthy {
            return wait("", "waits for a healthy beta".into(), None);
        }
        let ready = long.filter(|v| self.held.as_ref().is_none_or(|(h, _)| h != v));
        if let Some(h) = &hotfix {
            let there = carries(&past(&self.on_beta));
            let (waiting, leaves) = if there { (format!("hotfix {h} leaves after 1m on beta"), Some(self.now + TimeDelta::minutes(1))) } else { (format!("hotfix {h} waits for beta"), None) };
            return wait(ready.as_deref().unwrap_or(""), waiting, leaves);
        }
        let at = clock(self.next);
        match (ready, trial, held) {
            (Some(v), _, held) => wait(&v, held.map_or_else(|| format!("leaves at {at} with {v}"), |h| format!("leaves at {at} with {v}, {h}")), Some(self.next)),
            (None, _, Some(held)) => wait("", held, None),
            (None, Some((_, 0)), None) => wait("", "waits for beta's container list".into(), Some(if self.due { self.now } else { self.next })),
            (None, Some((v, left)), None) => {
                let mins = left.div_euclid(60) + 1;
                let passes = self.now + TimeDelta::seconds(left);
                if self.due { wait("", format!("late, {v} needs {mins}m more on beta"), Some(passes)) } else { wait("", format!("leaves at {at}, {v} needs {mins}m more on beta"), Some(passes.max(self.next))) }
            }
            (None, None, None) => {
                let v = past(&self.released).unwrap_or_default();
                wait("", if self.due { format!("late, {v} is not on beta yet") } else { format!("leaves at {at}, {v} is not on beta yet") }, None)
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn at(s: &str) -> DateTime<Utc> {
        time(s).unwrap()
    }

    fn slots_from(start: &str, count: usize, every: u32) -> Vec<String> {
        let mut t = at(start);
        (0..count)
            .map(|_| {
                t = slot_after(t, every);
                stamp(t)
            })
            .collect()
    }

    #[test]
    fn trains_leave_on_the_even_hours_in_chicago_and_follow_the_clock_change() {
        assert_eq!(slots_from("2027-01-01T05:59:59Z", 3, 2), ["2027-01-01T06:00:00Z", "2027-01-01T08:00:00Z", "2027-01-01T10:00:00Z"]);
        assert_eq!(slots_from("2027-03-14T05:30:00Z", 4, 2), ["2027-03-14T06:00:00Z", "2027-03-14T09:00:00Z", "2027-03-14T11:00:00Z", "2027-03-14T13:00:00Z"], "2:00 does not exist that night, 4:00 is an hour earlier in utc");
        assert_eq!(slots_from("2027-11-07T04:30:00Z", 4, 2), ["2027-11-07T05:00:00Z", "2027-11-07T08:00:00Z", "2027-11-07T10:00:00Z", "2027-11-07T12:00:00Z"], "one train at 2:00, an hour later in utc");
        assert_eq!(slots_from("2027-07-01T04:00:00Z", 12, 2).iter().map(|t| clock(at(t))).collect::<Vec<_>>(), ["12:00 am", "2:00 am", "4:00 am", "6:00 am", "8:00 am", "10:00 am", "12:00 pm", "2:00 pm", "4:00 pm", "6:00 pm", "8:00 pm", "10:00 pm"]);
        assert_eq!(slot_after(at("2027-01-01T06:00:00Z"), 2), at("2027-01-01T08:00:00Z"), "the slot itself is not the next one");
        assert_eq!(clock(slot_after(at("2027-07-01T14:10:00Z"), 24)), "12:00 am");
    }

    #[test]
    fn a_slot_is_due_once_and_a_restart_neither_repeats_nor_skips_it() {
        let mut s = State::default();
        s.tick(at("2027-01-01T06:30:00Z"), 2);
        assert_eq!((s.next.as_str(), s.due.as_str()), ("2027-01-01T08:00:00Z", ""), "the first start waits for the next hour");
        s.tick(at("2027-01-01T07:59:59Z"), 2);
        assert_eq!(s.due, "");
        let kept = serde_json::to_string(&s).unwrap();
        let mut s: State = serde_json::from_str(&kept).unwrap();
        s.tick(at("2027-01-01T08:03:00Z"), 2);
        assert_eq!((s.next.as_str(), s.due.as_str()), ("2027-01-01T10:00:00Z", "2027-01-01T08:00:00Z"), "down at the hour, still due after");
        s.due.clear();
        let mut s: State = serde_json::from_str(&serde_json::to_string(&s).unwrap()).unwrap();
        s.tick(at("2027-01-01T08:04:00Z"), 2);
        assert_eq!(s.due, "", "a train that left is not due again");
        s.tick(at("2027-01-01T15:00:00Z"), 2);
        assert_eq!((s.next.as_str(), s.due.as_str()), ("2027-01-01T16:00:00Z", "2027-01-01T10:00:00Z"), "hours of downtime are one train");
        s.tick(at("2027-01-01T16:00:05Z"), 2);
        assert_eq!((s.next.as_str(), s.due.as_str()), ("2027-01-01T18:00:00Z", "2027-01-01T10:00:00Z"), "late since the first hour it missed");
        let cfg = Some(Cfg::default());
        assert_eq!((s.view(cfg, at("2027-01-01T16:00:05Z"), false)["late_since"].as_str(), s.view(None, at("2027-01-01T16:00:05Z"), false)["late_since"].as_str()), (Some("2027-01-01T10:00:00Z"), Some("")));
    }

    #[test]
    fn an_hour_nobody_looked_at_is_late_after_five_minutes() {
        let mut s = State::default();
        let since = |s: &State, now: &str| s.view(Some(Cfg::default()), at(now), false)["late_since"].as_str().unwrap().to_owned();
        assert_eq!(since(&s, "2027-01-01T20:30:00Z"), "", "no hour was noted yet");
        s.tick(at("2027-01-01T19:59:50Z"), 2);
        assert_eq!(since(&s, "2027-01-01T20:04:59Z"), "");
        for now in ["2027-01-01T20:05:00Z", "2027-01-01T22:10:00Z", "2027-01-02T03:00:00Z"] {
            assert_eq!(since(&s, now), "2027-01-01T20:00:00Z", "{now}");
        }
        assert_eq!(s.view(None, at("2027-01-01T22:10:00Z"), false)["late_since"], "", "trains are off");
        s.due = "2027-01-01T18:00:00Z".into();
        assert_eq!(since(&s, "2027-01-01T22:10:00Z"), "2027-01-01T18:00:00Z", "the first hour that was missed");
    }

    fn look(floor: &str) -> Look<'_> {
        let now = at("2027-01-01T19:00:00Z");
        Look { now, next: slot_after(now, 2), due: false, healthy: true, floor, long: None, short: None, trial: None, released: None, hotfix: None, on_beta: None, held: None }
    }

    fn wait(version: &str, waiting: &str, leaves: &str) -> Next {
        Next::Wait { version: version.into(), waiting: waiting.into(), leaves: leaves.into() }
    }

    fn v(n: &str) -> Option<String> {
        Some(n.to_owned())
    }

    #[test]
    fn what_a_train_does() {
        assert_eq!(look("v901").decide(), Next::Nothing);
        assert_eq!(Look { due: true, long: v("v901"), short: v("v901"), released: v("v901"), ..look("v901") }.decide(), Next::Nothing);
        assert_eq!(Look { long: v("v902"), ..look("v901") }.decide(), wait("v902", "leaves at 2:00 pm with v902", "2027-01-01T20:00:00Z"));
        assert_eq!(Look { due: true, long: v("v902"), short: v("v903"), ..look("v901") }.decide(), Next::Leave { version: "v902".into(), kind: TRAIN });
        assert_eq!(Look { trial: Some(("v902".into(), 700)), ..look("v901") }.decide(), wait("", "leaves at 2:00 pm, v902 needs 12m more on beta", "2027-01-01T20:00:00Z"));
        assert_eq!(Look { due: true, trial: Some(("v902".into(), 700)), ..look("v901") }.decide(), wait("", "late, v902 needs 12m more on beta", "2027-01-01T19:11:40Z"));
        assert_eq!(Look { trial: Some(("v902".into(), 0)), ..look("v901") }.decide(), wait("", "waits for beta's container list", "2027-01-01T20:00:00Z"));
        assert_eq!(Look { due: true, trial: Some(("v902".into(), 0)), ..look("v901") }.decide(), wait("", "waits for beta's container list", "2027-01-01T19:00:00Z"));
        assert_eq!(Look { due: true, released: v("v902"), ..look("v901") }.decide(), wait("", "late, v902 is not on beta yet", ""));
        assert_eq!(Look { due: true, healthy: false, long: v("v902"), ..look("v901") }.decide(), wait("", "waits for a healthy beta", ""));
    }

    #[test]
    fn a_hotfix_leaves_after_the_short_window_and_never_goes_out_twice() {
        let hot = |floor| Look { hotfix: v("v903"), long: v("v902"), ..look(floor) };
        assert_eq!(Look { short: v("v904"), on_beta: v("v904"), ..hot("v901") }.decide(), Next::Leave { version: "v904".into(), kind: HOTFIX });
        assert_eq!(Look { due: true, short: v("v904"), ..hot("v901") }.decide(), Next::Leave { version: "v904".into(), kind: HOTFIX }, "the due train would leave it behind");
        assert_eq!(Look { due: true, long: v("v903"), short: v("v904"), ..hot("v901") }.decide(), Next::Leave { version: "v903".into(), kind: TRAIN });
        assert_eq!(Look { short: v("v902"), on_beta: v("v903"), ..hot("v901") }.decide(), wait("v902", "hotfix v903 leaves after 1m on beta", "2027-01-01T19:01:00Z"));
        assert_eq!(Look { short: v("v902"), on_beta: v("v902"), ..hot("v901") }.decide(), wait("v902", "hotfix v903 waits for beta", ""));
        assert_eq!(Look { healthy: false, short: v("v904"), ..hot("v901") }.decide(), wait("", "waits for a healthy beta", ""));
        assert_eq!(Look { short: v("v903"), ..hot("v903") }.decide(), Next::Nothing, "one that was rolled back is spent");
    }

    #[test]
    fn a_held_version_shows_at_once() {
        let held = || Some(("v903".to_owned(), "0004-x.sql not additive".to_owned()));
        assert_eq!(Look { trial: Some(("v903".into(), 1200)), on_beta: v("v903"), held: held(), ..look("v901") }.decide(), wait("", "held v903, 0004-x.sql not additive", ""));
        assert_eq!(Look { long: v("v902"), trial: Some(("v903".into(), 1200)), held: held(), ..look("v901") }.decide(), wait("v902", "leaves at 2:00 pm with v902, held v903, 0004-x.sql not additive", "2027-01-01T20:00:00Z"));
        assert_eq!(Look { long: v("v903"), held: held(), ..look("v901") }.decide(), wait("", "held v903, 0004-x.sql not additive", ""));
    }

    #[test]
    fn merges_after_live_are_counted_up_to_the_next_version() {
        let m = |pr, version: Option<&str>| Merge { sha: String::new(), pr, title: String::new(), at: 0, version: version.map(str::to_owned) };
        let merged = [m(Some(15), None), m(Some(14), Some("v904")), m(Some(13), None), m(None, None), m(Some(12), Some("v903")), m(Some(11), Some("v902")), m(Some(10), None)];
        let after = after_live(&merged, "v902");
        assert_eq!(after, [(15, String::new()), (14, "v904".to_owned()), (13, "v904".to_owned()), (12, "v903".to_owned())]);
        let prs: Vec<Waits> = after.into_iter().map(|(pr, version)| Waits { pr, version, ..Waits::default() }).collect();
        assert_eq!((changes(&prs, "v903"), changes(&prs, "v904"), changes(&prs, "")), (1, 3, 0));
    }

    #[test]
    fn labels_are_asked_for_rarely() {
        let now = at("2027-01-01T19:00:00Z");
        let after = |pr| vec![(pr, "v902".to_owned())];
        let later = |s| now + TimeDelta::seconds(s);
        let mut l = Labels::default();
        assert!(!l.ask(&[], now), "nothing after live, nothing to ask");
        assert!(l.ask(&after(12), now));
        l.answered(&after(12), Some(&json!([{ "number": 12, "pull_request": {} }, { "number": 9 }])), now);
        assert_eq!(l.prs, [12], "an issue is no merge");
        assert!(!l.ask(&after(12), later(299)) && l.ask(&after(12), later(300)));
        assert!(!l.ask(&after(13), later(59)) && l.ask(&after(13), later(60)), "a new merge is asked about sooner");
        l.answered(&after(13), None, later(60));
        assert_eq!(l.prs, [12], "a failed answer keeps what was known");
        assert!(!l.ask(&after(13), later(119)) && l.ask(&after(13), later(120)));
    }

    #[test]
    fn the_settings() {
        assert_eq!(cfg(None, None, None), Some(Cfg { every_hours: 2, min_beta_minutes: 20 }));
        assert_eq!(cfg(Some(""), Some(" "), Some("")), Some(Cfg::default()));
        assert_eq!(cfg(Some("On"), Some("4"), Some("5")), Some(Cfg { every_hours: 4, min_beta_minutes: 5 }));
        assert_eq!(cfg(Some("maybe"), Some("0"), Some("x")), Some(Cfg::default()));
        assert_eq!(cfg(Some(" OFF "), Some("4"), None), None);
    }

    #[test]
    fn stats_waits_only_when_a_train_is_close() {
        let now = at("2027-01-01T19:00:00Z");
        let leaves = |t: &str| State { board: Board { leaves: t.into(), ..Board::default() }, ..State::default() }.soon(now);
        assert!(leaves("2027-01-01T19:10:00Z") && leaves("2027-01-01T18:59:00Z"));
        assert!(!leaves("2027-01-01T19:10:01Z") && !leaves("") && !leaves("2027-01-01T18:00:00Z"));
    }
}
