use std::collections::BTreeMap;

use chrono::{DateTime, TimeDelta, Utc};
use serde::{Deserialize, Serialize};

use crate::agent::{Container, Disk, Sample};
use crate::monitor::human;
use crate::outside::{Count, Told};

const API: &str = "api";
const WATCHED: [&str; 4] = [API, "chat", "events", "voice"];
const MOST_INSTANCES: u8 = 8;
const WHY_CHARS: usize = 160;
const START_GRACE: TimeDelta = TimeDelta::seconds(90);
const LOOP_AFTER: TimeDelta = TimeDelta::seconds(180);
const NEVER_STARTED_AFTER: TimeDelta = TimeDelta::minutes(10);
const CLOCK_MOVED_BACK: TimeDelta = TimeDelta::hours(2);
const DISK_FULL: f64 = 90.0;
const DISK_ROOM: f64 = 85.0;
const DISK_OLD_AFTER: TimeDelta = TimeDelta::minutes(5);
const STORAGE_WHY: &str = "pictures and uploads fail";
const OUTSIDE: [(&str, fn(&Told) -> &Count, &str); 2] = [("picture check", |t| &t.picture, "picture uploads fail"), ("human check", |t| &t.human, "log in and sign up fail")];
pub(crate) const OUTSIDE_FAILED: u32 = 3;
pub(crate) const OUTSIDE_FRESH: TimeDelta = TimeDelta::hours(1);
const OUTSIDE_GONE: TimeDelta = TimeDelta::minutes(15);
const LOOP_WHY: &str = "it keeps restarting";
const UNWELL_WHY: &str = "it runs but fails its health check";

pub(crate) type Said = (&'static str, String);

#[derive(Clone, Debug, PartialEq)]
pub(crate) enum Seen {
    Failed(String),
    Stopped(String),
    Unwell(Option<DateTime<Utc>>),
    Waiting(&'static str, TimeDelta),
    Unsettled,
    Unknown,
    Answers(DateTime<Utc>),
    Ok,
}

impl Seen {
    fn rank(&self) -> u8 {
        match self {
            Seen::Failed(_) | Seen::Stopped(_) => 0,
            Seen::Waiting(..) => 1,
            Seen::Unwell(_) => 2,
            Seen::Unsettled | Seen::Unknown => 3,
            Seen::Answers(_) | Seen::Ok => 4,
        }
    }
}

struct DiskUse {
    mount: String,
    percent: f64,
}

pub(crate) struct Look {
    at: DateTime<Utc>,
    disk: Option<DiskUse>,
    services: BTreeMap<String, Seen>,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(default)]
pub(crate) struct Watch {
    at: Option<DateTime<Utc>>,
    since: Option<DateTime<Utc>>,
    back: Option<DateTime<Utc>>,
    failures: u32,
    good: u32,
    waiting: Option<DateTime<Utc>>,
    down: bool,
    why: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    answered: Option<DateTime<Utc>>,
}

impl Watch {
    fn see(&mut self, at: DateTime<Utc>, seen: &Seen) {
        if self.at.is_some_and(|last| last >= at && last - at < CLOCK_MOVED_BACK) {
            return;
        }
        self.at = Some(at);
        if let Seen::Answers(started) = seen {
            self.answered = Some(*started);
        }
        match seen {
            Seen::Answers(_) | Seen::Ok => {
                if self.good == 0 {
                    self.back = Some(at);
                }
                self.good = self.good.saturating_add(1);
                self.failures = 0;
                self.waiting = None;
            }
            Seen::Unsettled | Seen::Unknown => self.start_over(),
            Seen::Unwell(Some(started)) if self.answered != Some(*started) && at - *started < NEVER_STARTED_AFTER => self.start_over(),
            Seen::Unwell(_) => self.fail(at, UNWELL_WHY),
            Seen::Waiting(why, most) => {
                self.good = 0;
                let first = *self.waiting.get_or_insert(at);
                if at - first >= *most {
                    self.fail(first, why);
                }
            }
            Seen::Failed(why) | Seen::Stopped(why) => self.fail(at, why),
        }
    }

    fn start_over(&mut self) {
        self.good = 0;
        self.failures = 0;
        self.waiting = None;
    }

    fn fail(&mut self, since: DateTime<Utc>, why: &str) {
        if self.failures == 0 && !self.down {
            self.since = Some(since);
        }
        self.good = 0;
        self.failures = self.failures.saturating_add(1);
        self.why = why.chars().take(WHY_CHARS).collect();
    }

    fn turned(&mut self, in_a_row: u32) -> Option<bool> {
        let turned = if self.down { self.good >= in_a_row } else { self.failures >= in_a_row };
        self.down ^= turned;
        turned.then_some(self.down)
    }

    fn settle(&mut self, who: &str, in_a_row: u32) -> Option<Said> {
        if self.turned(in_a_row)? {
            return Some(("service-down", format!("{who} DOWN: {}", self.why)));
        }
        let secs = self.back.zip(self.since).map(|(back, since)| (back - since).num_seconds().max(0) as u64).unwrap_or(0);
        Some(("service-up", format!("{who} UP after {}", human(secs))))
    }
}

fn instance_of(role: &str, name: &str) -> bool {
    name == role || (2..=MOST_INSTANCES).any(|i| name == format!("{role}-{i}"))
}

fn look_at(name: &str, c: &Container, at: DateTime<Utc>) -> Seen {
    let is_api = instance_of(API, name);
    if c.state == "created" && c.exit_code.unwrap_or(0) == 0 {
        return if is_api { Seen::Waiting("its container never started", NEVER_STARTED_AFTER) } else { Seen::Unknown };
    }
    if c.state != "running" {
        return Seen::Stopped(format!("its container is {}", c.state));
    }
    let young = c.up_since.is_some_and(|up| at - up < START_GRACE);
    let restarted = c.restarts.unwrap_or(0) > 0;
    let Some(run) = c.api.as_ref().and_then(|a| a.runs.first()) else {
        if !is_api {
            return Seen::Unknown;
        }
        let Some(started) = c.up_since else {
            return Seen::Unsettled;
        };
        if young && restarted && started <= at {
            return Seen::Waiting(LOOP_WHY, LOOP_AFTER);
        }
        return match c.health.as_deref() {
            Some("starting") => Seen::Unsettled,
            Some("unhealthy") => Seen::Unwell((!restarted).then_some(started)),
            Some(_) if c.check.as_ref().is_some_and(|check| check.failing_streak > 0) => Seen::Unsettled,
            _ => Seen::Answers(started),
        };
    };
    if run.ok {
        return Seen::Ok;
    }
    if young && !restarted {
        return Seen::Unknown;
    }
    Seen::Failed(run.error.clone().unwrap_or_else(|| "no answer".into()))
}

fn fullest(disks: &[Disk]) -> Option<DiskUse> {
    let used = |d: &Disk| {
        let usable = d.used as f64 + d.avail as f64;
        (usable > 0.0).then(|| DiskUse { mount: d.mount.chars().take(WHY_CHARS).collect(), percent: d.used as f64 * 100.0 / usable })
    };
    disks.iter().filter_map(used).max_by(|a, b| a.percent.total_cmp(&b.percent))
}

pub(crate) fn looks(samples: &[Sample]) -> Vec<Look> {
    let mut out: Vec<Look> = samples
        .iter()
        .map(|s| {
            let mut services: BTreeMap<String, Seen> = BTreeMap::new();
            for c in &s.containers {
                let name = c.service.as_deref().unwrap_or(&c.name);
                if !WATCHED.iter().any(|role| instance_of(role, name)) {
                    continue;
                }
                let seen = look_at(name, c, s.at);
                match services.get(name) {
                    Some(best) if best.rank() >= seen.rank() => {}
                    _ => {
                        services.insert(name.to_owned(), seen);
                    }
                }
            }
            Look { at: s.at, disk: fullest(&s.host.disk), services }
        })
        .collect();
    out.sort_by_key(|l| l.at);
    out
}

pub(crate) fn services(watches: &mut BTreeMap<String, Watch>, name: &str, looks: &[Look], in_a_row: u32) -> Vec<Said> {
    for look in looks {
        for (service, seen) in &look.services {
            if matches!(seen, Seen::Ok | Seen::Answers(_) | Seen::Failed(_) | Seen::Unwell(_) | Seen::Unsettled) && !watches.contains_key(service) {
                watches.insert(service.clone(), Watch::default());
            }
        }
        for (service, watch) in watches.iter_mut() {
            watch.see(look.at, look.services.get(service).unwrap_or(&Seen::Unknown));
        }
    }
    watches.iter_mut().filter_map(|(service, watch)| watch.settle(&format!("{name} {service}"), in_a_row)).collect()
}

pub(crate) fn without_apis(looks: &[Look]) -> Vec<Look> {
    let others = |l: &Look| l.services.iter().filter(|(name, _)| !instance_of(API, name)).map(|(name, seen)| (name.clone(), seen.clone())).collect();
    looks.iter().map(|l| Look { at: l.at, disk: None, services: others(l) }).collect()
}

pub(crate) fn without_unwell(looks: &[Look], until: DateTime<Utc>) -> Vec<Look> {
    let others = |l: &Look| l.services.iter().filter(|(_, seen)| l.at > until || !matches!(seen, Seen::Unwell(_))).map(|(name, seen)| (name.clone(), seen.clone())).collect();
    looks.iter().map(|l| Look { at: l.at, disk: None, services: others(l) }).collect()
}

pub(crate) fn box_away(watches: &mut BTreeMap<String, Watch>, looks: &[Look]) {
    for look in looks {
        for watch in watches.values_mut() {
            watch.see(look.at, &Seen::Unknown);
        }
    }
}

pub(crate) fn storage(watch: &mut Watch, name: &str, answer: Option<bool>, now: DateTime<Utc>, in_a_row: u32) -> Option<Said> {
    let seen = match answer {
        Some(true) => Seen::Ok,
        Some(false) => Seen::Failed(STORAGE_WHY.into()),
        None => Seen::Unknown,
    };
    watch.see(now, &seen);
    watch.settle(&format!("{name} storage"), in_a_row)
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
struct Failing {
    in_a_row: u32,
    failed_at: DateTime<Utc>,
    seen: DateTime<Utc>,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(default)]
pub(crate) struct OutsideWatch {
    watch: Watch,
    failing: BTreeMap<DateTime<Utc>, Failing>,
    failed_at: Option<DateTime<Utc>>,
    worked_since: bool,
}

fn failures<'a>(rows: impl Iterator<Item = &'a Failing>) -> u32 {
    rows.fold(0, |all, row| all.saturating_add(row.in_a_row))
}

impl OutsideWatch {
    fn see(&mut self, answers: &[(DateTime<Utc>, &Count)], now: DateTime<Utc>, why: &str) {
        for (api, count) in answers {
            if count.working != Some(false) {
                let recovered = self.failing.remove(api).is_some();
                let nothing_failed_later = self.failed_at.is_some_and(|failed| *api > failed || count.last_failed_at.is_some_and(|own| own >= failed));
                self.worked_since |= count.working == Some(true) && (recovered || nothing_failed_later);
                continue;
            }
            let failed_at = count.last_failed_at.map_or(now, |at| at.min(now));
            self.failing.insert(*api, Failing { in_a_row: count.failed_in_a_row, failed_at, seen: now });
            if self.failed_at.is_none_or(|last| failed_at > last) {
                self.failed_at = Some(failed_at);
                self.worked_since = false;
            }
        }
        let fresh = |row: &Failing| now - row.failed_at < OUTSIDE_FRESH;
        let worked = self.worked_since;
        self.failing.retain(|_, row| now - row.seen < OUTSIDE_GONE || (fresh(row) && !worked));
        if failures(self.failing.values().filter(|row| fresh(row))) >= OUTSIDE_FAILED {
            self.watch.see(now, &Seen::Failed(why.into()));
        } else if worked && failures(self.failing.values()) < OUTSIDE_FAILED {
            self.watch.see(now, &Seen::Ok);
        }
    }
}

pub(crate) fn outside(watches: &mut BTreeMap<String, OutsideWatch>, name: &str, answers: &[Told], now: DateTime<Utc>, in_a_row: u32) -> Vec<String> {
    let mut said = vec![];
    if answers.is_empty() {
        return said;
    }
    for (what, count, why) in OUTSIDE {
        let watch = watches.entry(what.to_owned()).or_default();
        let answers: Vec<(DateTime<Utc>, &Count)> = answers.iter().map(|told| (told.since, count(told))).collect();
        watch.see(&answers, now, why);
        said.extend(watch.watch.settle(&format!("{name} {what}"), in_a_row).map(|(_, text)| text));
    }
    said
}

pub(crate) fn disk(watch: &mut Watch, name: &str, looks: &[Look], now: DateTime<Utc>, in_a_row: u32) -> Option<Said> {
    for look in looks {
        let seen = match &look.disk {
            Some(d) if now - look.at > DISK_OLD_AFTER || (DISK_ROOM..DISK_FULL).contains(&d.percent) => Seen::Unsettled,
            Some(d) if d.percent >= DISK_FULL => Seen::Failed(String::new()),
            Some(_) => Seen::Ok,
            None => Seen::Unknown,
        };
        watch.see(look.at, &seen);
    }
    let DiskUse { mount, percent } = looks.iter().rev().find_map(|l| l.disk.as_ref())?;
    let used = format!("{}% of {mount} used", percent.floor());
    Some(if watch.turned(in_a_row)? { ("service-down", format!("{name} disk NEARLY FULL: {used}")) } else { ("service-up", format!("{name} disk has room again: {used}")) })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::agent::{ApiHealth, ApiRun, Host};

    fn at(secs: i64) -> DateTime<Utc> {
        DateTime::from_timestamp(1_800_000_000 + secs, 0).unwrap()
    }

    fn container(service: &str, ok: bool, secs: i64) -> Container {
        let run = ApiRun { at: Some(at(secs)), ok, status: ok.then_some(200), ms: 3, error: (!ok).then(|| "no answer in 3s".into()) };
        Container {
            name: format!("{service}-pc1"),
            service: Some(service.into()),
            state: "running".into(),
            up_since: Some(at(-3600)),
            restarts: Some(0),
            api: Some(ApiHealth { from: "agent".into(), path: "/health".into(), every_secs: 15, runs: vec![run] }),
            ..Default::default()
        }
    }

    fn sample(secs: i64, containers: Vec<Container>) -> Sample {
        Sample { at: at(secs), containers, ..Default::default() }
    }

    fn stopped(service: &str) -> Container {
        Container { name: format!("{service}-pc1"), service: Some(service.into()), state: "exited".into(), ..Default::default() }
    }

    fn feed(watches: &mut BTreeMap<String, Watch>, samples: &[Sample]) -> Vec<String> {
        samples.iter().flat_map(|s| services(watches, "pc1", &looks(std::slice::from_ref(s)), 3)).map(|(_, text)| text).collect()
    }

    #[test]
    fn each_service_alerts_once_on_the_third_failure_and_once_when_it_is_back() {
        for service in ["chat", "chat-2", "events", "voice"] {
            let mut w = BTreeMap::new();
            assert!(feed(&mut w, &[sample(0, vec![container(service, true, 0)]), sample(15, vec![container(service, false, 15)]), sample(30, vec![container(service, false, 30)])]).is_empty());
            assert_eq!(feed(&mut w, &[sample(45, vec![container(service, false, 45)])]), vec![format!("pc1 {service} DOWN: no answer in 3s")]);
            assert!(feed(&mut w, &[sample(60, vec![container(service, false, 60)]), sample(75, vec![container(service, false, 75)])]).is_empty());
            assert!(feed(&mut w, &[sample(90, vec![container(service, true, 90)]), sample(105, vec![container(service, true, 105)])]).is_empty());
            assert_eq!(feed(&mut w, &[sample(120, vec![container(service, true, 120)])]), vec![format!("pc1 {service} UP after 1m 15s")]);
            assert!(feed(&mut w, &[sample(135, vec![container(service, true, 135)])]).is_empty());
        }
    }

    #[test]
    fn a_deploy_that_takes_a_minute_to_start_is_quiet_and_one_that_never_starts_is_not() {
        let young = |secs: i64, ok: bool| Container { up_since: Some(at(25)), ..container("chat", ok, secs) };
        let mut w = BTreeMap::new();
        let roll = [
            sample(0, vec![container("chat", true, 0)]),
            sample(15, vec![container("chat", false, 15)]),
            sample(30, vec![young(30, false)]),
            sample(45, vec![young(45, false)]),
            sample(60, vec![young(60, false)]),
            sample(75, vec![young(75, false)]),
        ];
        assert!(feed(&mut w, &roll).is_empty());
        let mut good = w.clone();
        assert!(feed(&mut good, &[sample(90, vec![young(90, true)])]).is_empty());
        assert!(feed(&mut w, &[sample(105, vec![young(105, false)]), sample(120, vec![young(120, false)]), sample(135, vec![young(135, false)])]).is_empty());
        assert_eq!(feed(&mut w, &[sample(150, vec![young(150, false)])]), vec!["pc1 chat DOWN: no answer in 3s"]);
    }

    #[test]
    fn a_crash_loop_alerts_however_young_the_container_is() {
        let looping = |secs: i64| Container { up_since: Some(at(secs - 2)), restarts: Some(4), ..container("events", false, secs) };
        let mut w = BTreeMap::new();
        let said = feed(&mut w, &[sample(0, vec![container("events", true, 0)]), sample(15, vec![looping(15)]), sample(30, vec![Container { state: "restarting".into(), ..stopped("events") }]), sample(45, vec![looping(45)])]);
        assert_eq!(said, vec!["pc1 events DOWN: no answer in 3s"]);
        let hour: Vec<Sample> = (4..244).map(|i| sample(i * 15, vec![if i % 4 == 0 { Container { restarts: Some(9), ..container("events", true, i * 15) } } else { looping(i * 15) }])).collect();
        assert!(feed(&mut w, &hour).is_empty(), "an answer now and then is not back");
    }

    #[test]
    fn a_container_waiting_to_be_started_is_not_stopped() {
        let waiting = || Container { state: "created".into(), ..stopped("chat") };
        let mut w = BTreeMap::new();
        feed(&mut w, &[sample(0, vec![container("chat", true, 0)])]);
        assert!(feed(&mut w, &(1..9).map(|i| sample(i * 15, vec![waiting()])).collect::<Vec<_>>()).is_empty());
        let refused = || Container { exit_code: Some(128), ..waiting() };
        assert_eq!(feed(&mut w, &(9..12).map(|i| sample(i * 15, vec![refused()])).collect::<Vec<_>>()), vec!["pc1 chat DOWN: its container is created"], "docker could not start it");
    }

    #[test]
    fn failures_from_before_the_box_went_away_do_not_count_after() {
        let bad = |secs: i64| sample(secs, vec![container("chat", false, secs)]);
        let mut w = BTreeMap::new();
        feed(&mut w, &[sample(0, vec![container("chat", true, 0)]), bad(15), bad(30)]);
        box_away(&mut w, &looks(&[bad(45), bad(60)]));
        assert!(feed(&mut w, &[bad(75), bad(90)]).is_empty());
        assert_eq!(feed(&mut w, &[bad(105)]).len(), 1);
    }

    #[test]
    fn a_push_cannot_invent_services_or_send_a_long_reason() {
        let names = ["chat-02", "chat-1", "chat-9", "chat-x", "api-1", "api-9", "blog-api", "backend", "chat2", "voice-"];
        let mut w = BTreeMap::new();
        assert!(feed(&mut w, &(0..4).map(|i| sample(i * 15, names.iter().map(|n| container(n, false, i * 15)).collect())).collect::<Vec<_>>()).is_empty());
        assert!(w.is_empty());
        let long = |secs: i64| {
            let mut c = container("chat-8", false, secs);
            c.api.as_mut().unwrap().runs[0].error = Some("x".repeat(100_000));
            sample(secs, vec![c])
        };
        let said = feed(&mut w, &[long(100), long(115), long(130)]);
        assert_eq!(said[0].len(), "pc1 chat-8 DOWN: ".len() + WHY_CHARS);
    }

    #[test]
    fn a_stopped_container_counts_only_when_it_used_to_answer() {
        let mut w = BTreeMap::new();
        assert!(feed(&mut w, &(0..6).map(|i| sample(i * 15, vec![stopped("chat")])).collect::<Vec<_>>()).is_empty(), "left over from before a move");
        assert!(w.is_empty());
        let said = feed(&mut w, &[sample(100, vec![container("chat", true, 100)]), sample(115, vec![stopped("chat")]), sample(130, vec![stopped("chat")]), sample(145, vec![stopped("chat")])]);
        assert_eq!(said, vec!["pc1 chat DOWN: its container is exited"]);
        let both = feed(&mut w, &(0..3).map(|i| sample(160 + i * 15, vec![stopped("chat"), container("chat", true, 160 + i * 15)])).collect::<Vec<_>>());
        assert_eq!(both, vec!["pc1 chat UP after 45s"], "the running copy counts, not the one it replaced");
    }

    #[test]
    fn a_removed_container_or_an_unread_docker_is_not_a_failure() {
        let mut w = BTreeMap::new();
        feed(&mut w, &[sample(0, vec![container("chat-2", true, 0)]), sample(15, vec![container("chat-2", false, 15)]), sample(30, vec![container("chat-2", false, 30)])]);
        assert!(feed(&mut w, &(3..9).map(|i| sample(i * 15, vec![])).collect::<Vec<_>>()).is_empty());
        assert!(feed(&mut w, &[sample(200, vec![container("chat-2", false, 200)])]).is_empty(), "the count starts over");
    }

    #[test]
    fn samples_that_arrive_late_or_twice_say_only_how_it_ended() {
        let mut w = BTreeMap::new();
        feed(&mut w, &[sample(0, vec![container("chat", true, 0)])]);
        let missed: Vec<Sample> = (1..=6).map(|i| sample(i * 15, vec![container("chat", i > 4, i * 15)])).collect();
        assert!(services(&mut w, "pc1", &looks(&missed), 3).is_empty(), "down and back while the link was gone");
        let two = [sample(105, vec![container("chat", false, 105)]), sample(120, vec![container("chat", false, 120)])];
        for _ in 0..3 {
            assert!(services(&mut w, "pc1", &looks(&two), 3).is_empty(), "the same samples again are not new failures");
        }
        assert_eq!(services(&mut w, "pc1", &looks(&[sample(135, vec![container("chat", false, 135)])]), 3).len(), 1);
    }

    #[test]
    fn a_box_whose_clock_was_a_day_ahead_is_still_watched_once_it_is_right() {
        let mut w = BTreeMap::new();
        feed(&mut w, &[sample(86400, vec![container("chat", true, 86400)])]);
        let said = feed(&mut w, &(0..3).map(|i| sample(i * 15, vec![container("chat", false, i * 15)])).collect::<Vec<_>>());
        assert_eq!(said, vec!["pc1 chat DOWN: no answer in 3s"]);
    }

    struct Site {
        apis: Vec<Told>,
        starts: i64,
        now: i64,
        watches: BTreeMap<String, OutsideWatch>,
        said: Vec<String>,
        dice: u64,
    }

    impl Site {
        fn new() -> Site {
            let mut site = Site { apis: vec![], starts: 0, now: 0, watches: BTreeMap::new(), said: vec![], dice: 7 };
            (0..3).for_each(|i| site.start(i));
            site
        }

        fn start(&mut self, i: usize) {
            self.starts += 1;
            let since = at(self.now) + TimeDelta::milliseconds(self.starts);
            let fresh = Told { since, picture: Count::default(), human: Count::default() };
            if i < self.apis.len() {
                self.apis[i] = fresh;
            } else {
                self.apis.push(fresh);
            }
        }

        fn ask(&mut self, i: usize, works: bool) {
            let human = &mut self.apis[i].human;
            human.working = Some(works);
            human.failed_in_a_row = if works { 0 } else { human.failed_in_a_row + 1 };
            if !works {
                human.last_failed_at = Some(at(self.now) + TimeDelta::milliseconds(900));
            }
        }

        fn any(&mut self, rounds: usize) {
            for _ in 0..rounds {
                self.dice = self.dice.wrapping_mul(6_364_136_223_846_793_005).wrapping_add(1_442_695_040_888_963_407);
                self.poll(Some((self.dice >> 33) as usize % 3));
            }
        }

        fn poll(&mut self, api: Option<usize>) {
            self.now += 15;
            let told: Vec<Told> = api.map(|i| self.apis[i].clone()).into_iter().collect();
            self.watches = serde_json::from_str(&serde_json::to_string(&self.watches).unwrap()).unwrap();
            self.said.extend(outside(&mut self.watches, "prod", &told, at(self.now), 3));
        }

        fn polls(&mut self, rounds: usize) {
            for i in 0..rounds {
                self.poll(Some(i % 3));
            }
        }
    }

    const HUMAN_DOWN: &str = "prod human check DOWN: log in and sign up fail";

    #[test]
    fn three_apis_that_all_fail_are_one_alert_and_one_when_they_are_back() {
        let mut site = Site::new();
        (0..3).for_each(|i| site.ask(i, true));
        site.polls(9);
        for _ in 0..4 {
            (0..3).for_each(|i| site.ask(i, false));
            site.polls(9);
        }
        assert_eq!(site.said, [HUMAN_DOWN]);
        site.poll(None);
        (0..3).for_each(|i| site.ask(i, true));
        site.polls(40);
        assert_eq!(site.said.len(), 2, "{:?}", site.said);
        assert!(site.said[1].starts_with("prod human check UP after "), "{:?}", site.said);
    }

    #[test]
    fn one_slow_answer_on_an_api_is_no_alert_however_often_it_is_read() {
        let mut site = Site::new();
        site.ask(0, false);
        site.polls(60);
        site.ask(1, false);
        site.polls(300);
        site.ask(2, false);
        site.polls(300);
        assert!(site.said.is_empty(), "each stood alone for over an hour: {:?}", site.said);
        for _ in 0..20 {
            for i in 0..3 {
                site.ask(i, false);
                site.polls(3);
                site.ask(i, true);
                site.polls(3);
            }
        }
        assert!(site.said.is_empty(), "a good answer after each: {:?}", site.said);
    }

    #[test]
    fn one_api_that_cannot_reach_the_check_is_told_while_the_others_can() {
        let mut site = Site::new();
        for _ in 0..3 {
            site.ask(0, false);
            site.ask(1, true);
            site.ask(2, true);
            site.polls(6);
        }
        assert_eq!(site.said, [HUMAN_DOWN]);
        for _ in 0..40 {
            site.ask(0, false);
            site.ask(1, true);
            site.polls(30);
        }
        assert_eq!(site.said, [HUMAN_DOWN], "it goes on, so it is still one alert");
    }

    #[test]
    fn a_release_in_the_middle_neither_ends_an_outage_nor_tells_it_again() {
        let mut site = Site::new();
        (0..3).for_each(|i| site.ask(i, true));
        site.ask(0, false);
        site.ask(1, false);
        site.polls(6);
        for i in 0..3 {
            site.start(i);
            site.polls(4);
        }
        site.polls(40);
        site.ask(2, false);
        site.polls(9);
        assert_eq!(site.said, [HUMAN_DOWN], "the failures before the release still count");
        for _ in 0..12 {
            (0..3).for_each(|i| site.start(i));
            site.polls(60);
            site.ask(1, false);
            site.polls(9);
        }
        assert_eq!(site.said, [HUMAN_DOWN]);
        (0..3).for_each(|i| site.start(i));
        site.polls(1000);
        assert_eq!(site.said, [HUMAN_DOWN], "nobody asked, so nobody knows");
        site.ask(0, true);
        site.polls(9);
        assert_eq!(site.said.len(), 2, "{:?}", site.said);
    }

    #[test]
    fn an_answer_from_before_the_outage_does_not_end_it() {
        for restart in [true, false] {
            let mut site = Site::new();
            (0..3).for_each(|i| site.ask(i, true));
            site.any(40);
            (0..4).for_each(|_| site.ask(0, false));
            site.any(40);
            if restart {
                site.start(0);
            }
            site.any(500);
            assert_eq!(site.said, [HUMAN_DOWN], "restart {restart}, nobody tried again");
            for _ in 0..15 {
                site.ask(1, false);
                site.any(270);
            }
            assert_eq!(site.said, [HUMAN_DOWN], "restart {restart}, a try every 67 minutes");
            (0..3).for_each(|i| site.ask(i, true));
            site.any(100);
            assert_eq!(site.said.len(), 2, "restart {restart}: {:?}", site.said);
        }
    }

    #[test]
    fn failures_of_long_ago_are_not_new_after_a_gap_or_a_lost_file() {
        let mut site = Site::new();
        (0..3).for_each(|i| site.ask(i, true));
        (0..3).for_each(|_| site.ask(0, false));
        site.any(40);
        assert_eq!(site.said, [HUMAN_DOWN]);
        site.any(1000);
        (0..100).for_each(|_| site.poll(None));
        site.poll(Some(1));
        site.any(5000);
        assert_eq!(site.said, [HUMAN_DOWN]);
        site.watches.clear();
        site.any(5000);
        assert_eq!(site.said, [HUMAN_DOWN], "the file is new, the failures are old");
    }

    #[test]
    fn one_api_that_goes_on_failing_for_a_month_is_one_alert_in_any_order_of_answers() {
        for minutes in [10, 67] {
            let mut site = Site::new();
            for _ in 0..30 * 24 * 60 / minutes {
                site.ask(0, false);
                site.ask(1, true);
                site.ask(2, true);
                site.any(minutes * 4);
            }
            assert_eq!(site.said, [HUMAN_DOWN], "a try every {minutes} minutes");
            site.ask(0, true);
            site.any(100);
            assert_eq!(site.said.len(), 2, "{:?}", site.said);
        }
    }

    #[test]
    fn a_replaced_api_leaves_no_alert_behind_once_a_new_one_works() {
        let mut site = Site::new();
        (0..3).for_each(|i| site.ask(i, false));
        site.any(20);
        assert_eq!(site.said, [HUMAN_DOWN]);
        for i in 0..3 {
            site.start(i);
            site.any(4);
        }
        site.ask(2, true);
        site.any(100);
        assert_eq!(site.said.len(), 2, "{:?}", site.said);
        let kept = &site.watches["human check"];
        assert!(kept.failing.is_empty(), "{kept:?}");
    }

    #[test]
    fn an_api_that_worked_again_while_stats_heard_nothing_ends_the_outage() {
        let mut site = Site::new();
        (0..3).for_each(|i| site.ask(i, true));
        site.polls(9);
        (0..3).for_each(|_| site.ask(0, false));
        site.polls(9);
        assert_eq!(site.said, [HUMAN_DOWN]);
        site.polls(300);
        (0..30).for_each(|_| site.poll(None));
        site.ask(0, true);
        (0..40).for_each(|_| site.poll(None));
        (0..5).for_each(|_| site.poll(Some(1)));
        assert_eq!(site.said, [HUMAN_DOWN], "the other api last asked before the outage");
        (0..5).for_each(|_| site.poll(Some(0)));
        site.polls(300);
        assert_eq!(site.said.len(), 2, "{:?}", site.said);
        assert!(site.said[1].starts_with("prod human check UP after "), "{:?}", site.said);
        (0..3).for_each(|_| site.ask(0, false));
        site.polls(9);
        assert_eq!(site.said.len(), 3, "{:?}", site.said);
        assert_eq!(site.said[2], HUMAN_DOWN, "the next outage is told again");
    }

    #[test]
    fn an_api_that_restarts_all_day_in_an_outage_does_not_fill_the_file() {
        let mut site = Site::new();
        for _ in 0..3000 {
            site.start(0);
            site.ask(0, false);
            site.polls(3);
        }
        assert_eq!(site.said, [HUMAN_DOWN]);
        let rows = site.watches["human check"].failing.len();
        assert!(rows <= 240, "{rows}");
    }

    #[test]
    fn storage_needs_three_answers_in_a_row_and_a_missing_answer_is_not_one() {
        let mut w = Watch::default();
        let mut t = 0;
        let mut say = |w: &mut Watch, a: Option<bool>| {
            t += 15;
            storage(w, "prod", a, at(t), 3).map(|(_, text)| text)
        };
        for a in [Some(true), Some(false), Some(false), Some(true), Some(false), Some(false), None, Some(false), Some(false)] {
            assert_eq!(say(&mut w, a), None);
        }
        assert_eq!(say(&mut w, Some(false)).as_deref(), Some("prod storage DOWN: pictures and uploads fail"));
        let mut back: Watch = serde_json::from_slice(&serde_json::to_vec(&w).unwrap()).unwrap();
        assert_eq!(back, w, "a restarted monitor remembers it already said so");
        assert_eq!(say(&mut back, Some(false)), None);
        for a in [None, Some(true), Some(true), Some(false), Some(true), Some(true)] {
            assert_eq!(say(&mut back, a), None);
        }
        assert_eq!(say(&mut back, Some(true)).as_deref(), Some("prod storage UP after 2m 00s"));
        assert_eq!(say(&mut back, Some(true)), None);
    }

    fn api(service: &str, up_since: i64, restarts: u64) -> Container {
        Container { name: format!("{service}-pc1"), service: Some(service.into()), state: "running".into(), up_since: Some(at(up_since)), restarts: Some(restarts), ..Default::default() }
    }

    fn state(service: &str, state: &str) -> Container {
        Container { state: state.into(), ..stopped(service) }
    }

    fn three(second: Container) -> Vec<Container> {
        vec![api("api", -3600, 0), second, api("api-3", -3600, 0)]
    }

    #[test]
    fn a_dead_api_instance_is_told_once_and_once_more_when_it_is_back() {
        for gone in ["exited", "dead", "restarting"] {
            let mut w = BTreeMap::new();
            let hour: Vec<Sample> = (0..240).map(|i| sample(i * 15, three(if i < 4 { api("api-2", -3600, 0) } else { state("api-2", gone) }))).collect();
            assert_eq!(feed(&mut w, &hour), vec![format!("pc1 api-2 DOWN: its container is {gone}")]);
            let back: Vec<Sample> = (240..480).map(|i| sample(i * 15, three(api("api-2", 3590, 0)))).collect();
            assert_eq!(feed(&mut w, &back), vec!["pc1 api-2 UP after 59m 00s"]);
        }
    }

    fn feels(health: &str, c: Container) -> Container {
        Container { health: Some(health.into()), ..c }
    }

    #[test]
    fn an_api_that_runs_but_never_answers_is_told_once_and_once_more_when_it_is_back() {
        for service in ["api", "api-2", "api-8"] {
            let mut w = BTreeMap::new();
            let hour: Vec<Sample> = (0..240).map(|i| sample(i * 15, vec![feels(if i < 4 { "healthy" } else { "unhealthy" }, api(service, -3600, 0))])).collect();
            assert_eq!(feed(&mut w, &hour), vec![format!("pc1 {service} DOWN: it runs but fails its health check")]);
            let mut w: BTreeMap<String, Watch> = serde_json::from_slice(&serde_json::to_vec(&w).unwrap()).unwrap();
            let replaced: Vec<Sample> = (240..480).map(|i| sample(i * 15, vec![feels(if i < 244 { "starting" } else { "healthy" }, api(service, 3600, 0))])).collect();
            assert_eq!(feed(&mut w, &replaced), vec![format!("pc1 {service} UP after 1h 00m")]);
        }
    }

    #[test]
    fn a_hung_api_whose_replacement_hangs_too_is_one_outage() {
        let mut w = BTreeMap::new();
        let said = feed(&mut w, &(0..480).map(|i| {
            let up = i * 15 / 1800 * 1800;
            let health = if i < 4 { "healthy" } else if up > 0 && i * 15 - up < 60 { "starting" } else { "unhealthy" };
            sample(i * 15, three(feels(health, api("api-2", if up == 0 { -3600 } else { up }, 0))))
        }).collect::<Vec<_>>());
        assert_eq!(said, vec!["pc1 api-2 DOWN: it runs but fails its health check"]);
    }

    #[test]
    fn a_drain_a_slow_start_and_a_roll_that_goes_back_are_quiet() {
        let mut w = BTreeMap::new();
        let mut t = 0;
        let mut said = vec![];
        for _ in 0..50 {
            let mut step = |second: &dyn Fn(i64) -> Vec<Container>| {
                said.extend(feed(&mut w, &[sample(t, [vec![feels("healthy", api("api", -3600, 0))], second(t)].concat())]));
                t += 15;
                t
            };
            step(&|t| vec![feels("healthy", api("api-2", t - 600, 0))]);
            step(&|t| vec![feels("healthy", api("api-2", t - 600, 0))]);
            step(&|t| vec![feels("unhealthy", api("api-2", t - 600, 0))]);
            let up = step(&|t| vec![feels("unhealthy", api("api-2", t - 600, 0)), state("api-2", "created")]);
            for _ in 0..4 {
                step(&|_| vec![feels("starting", api("api-2", up, 0))]);
            }
            for _ in 4..10 {
                step(&|_| vec![feels("unhealthy", api("api-2", up, 0))]);
            }
            let up = step(&|_| vec![state("api-2", "created")]);
            for _ in 0..3 {
                step(&|_| vec![feels("starting", api("api-2", up, 0))]);
            }
        }
        assert_eq!(said, Vec::<String>::new());
    }

    #[test]
    fn a_new_api_is_told_after_ten_minutes_without_one_answer_and_at_once_when_it_did_answer() {
        let new = |i: i64, health: &str| sample(i * 15, three(feels(health, api("api-2", 0, 0))));
        let mut w = BTreeMap::new();
        assert!(feed(&mut w, &(0..42).map(|i| new(i, if i < 4 { "starting" } else { "unhealthy" })).collect::<Vec<_>>()).is_empty(), "a long migration");
        let mut slow = w.clone();
        assert!(feed(&mut slow, &(42..80).map(|i| new(i, "healthy")).collect::<Vec<_>>()).is_empty());
        assert_eq!(feed(&mut w, &(42..240).map(|i| new(i, "unhealthy")).collect::<Vec<_>>()), vec!["pc1 api-2 DOWN: it runs but fails its health check"]);
        let mut w = BTreeMap::new();
        assert_eq!(feed(&mut w, &(0..9).map(|i| new(i, if i < 6 { "healthy" } else { "unhealthy" })).collect::<Vec<_>>()).len(), 1);
    }

    #[test]
    fn an_api_that_answers_now_and_then_is_one_outage() {
        for every in 2..30 {
            let mut w = BTreeMap::new();
            let said = feed(&mut w, &(0..960).map(|i| {
                let streak = i as u64 % every;
                let health = if i > 3 && streak > 2 { "unhealthy" } else { "healthy" };
                let check = Some(crate::agent::Check { failing_streak: streak, ..Default::default() });
                sample(i * 15, three(Container { check, ..feels(health, api("api-2", -3600, 0)) }))
            }).collect::<Vec<_>>());
            assert_eq!(said.len(), (every > 5) as usize, "one answer in {every}: {said:?}");
        }
    }

    #[test]
    fn a_left_over_container_does_not_speak_for_the_running_one() {
        for left in ["exited", "created", "dead"] {
            for first in [true, false] {
                let both = |i: i64, health: &str, up: i64| {
                    let mut pair = vec![state("api-2", left), feels(health, api("api-2", up, 0))];
                    if !first {
                        pair.reverse();
                    }
                    sample(i * 15, pair)
                };
                let mut w = BTreeMap::new();
                assert!(feed(&mut w, &(0..80).map(|i| both(i, if i < 4 { "starting" } else if i < 30 { "unhealthy" } else { "healthy" }, 0)).collect::<Vec<_>>()).is_empty(), "a slow start beside one {left}");
                assert_eq!(feed(&mut w, &(80..160).map(|i| both(i, "unhealthy", 0)).collect::<Vec<_>>()), vec!["pc1 api-2 DOWN: it runs but fails its health check"], "beside one {left}");
            }
        }
    }

    #[test]
    fn an_api_docker_would_not_describe_is_neither_down_nor_back() {
        let mut w = BTreeMap::new();
        let bare = || Container { up_since: None, restarts: None, ..api("api-2", 0, 0) };
        assert!(feed(&mut w, &(0..20).map(|i| sample(i * 15, three(bare()))).collect::<Vec<_>>()).is_empty());
        let sick = |i: i64| sample(i * 15, three(feels("unhealthy", api("api-2", -3600, 0))));
        assert_eq!(feed(&mut w, &(20..30).map(sick).collect::<Vec<_>>()).len(), 1);
        assert!(feed(&mut w, &(30..40).map(|i| sample(i * 15, three(bare()))).chain((40..50).map(sick)).collect::<Vec<_>>()).is_empty());
    }

    #[test]
    fn an_api_that_hangs_and_crashes_in_turn_is_one_line() {
        for life in [40, 80, 100, 120, 200, 400] {
            let mut w = BTreeMap::new();
            feed(&mut w, &[sample(0, three(feels("healthy", api("api-2", -3600, 0))))]);
            let looping: Vec<Sample> = (1..480).map(|i| i * 15).map(|t| sample(t, three(feels(if t % life < 55 { "starting" } else { "unhealthy" }, api("api-2", t - t % life, (t / life) as u64 + 1))))).collect();
            assert_eq!(feed(&mut w, &looping).len(), 1, "it lives {life} s");
        }
    }

    #[test]
    fn a_health_check_that_fails_now_and_then_is_quiet() {
        let mut w = BTreeMap::new();
        assert!(feed(&mut w, &(0..240).map(|i| sample(i * 15, three(feels(if i % 4 < 2 { "unhealthy" } else { "healthy" }, api("api-2", -3600, 0))))).collect::<Vec<_>>()).is_empty());
    }

    #[test]
    fn rolls_scale_changes_and_replaced_containers_say_nothing() {
        let mut w = BTreeMap::new();
        let mut t = 0;
        let mut said = vec![];
        let mut step = |containers: Vec<Container>| {
            t += 15;
            said.extend(feed(&mut w, &[sample(t, containers)]));
            t
        };
        step(three(api("api-2", -3600, 0)));
        for _ in 0..50 {
            step(three(state("api-2", "exited")));
            step(three(state("api-2", "created")));
            step(vec![api("api", -3600, 0), stopped("api-2"), state("api-2", "created"), api("api-3", -3600, 0)]);
            step(vec![api("api", -3600, 0), api("api-3", -3600, 0)]);
            let now = step(three(state("api-2", "created")));
            step(three(api("api-2", now, 0)));
        }
        for _ in 0..240 {
            step(vec![api("api", -3600, 0)]);
        }
        let now = step(vec![api("api", -3600, 0)]);
        for _ in 0..20 {
            step(three(api("api-2", now, 0)));
        }
        assert_eq!(said, Vec::<String>::new());
    }

    #[test]
    fn one_crash_of_an_api_is_quiet_and_a_crash_loop_is_one_line() {
        let mut w = BTreeMap::new();
        assert!(feed(&mut w, &[sample(0, three(api("api-2", -3600, 0))), sample(15, three(state("api-2", "restarting")))]).is_empty());
        assert!(feed(&mut w, &(2..60).map(|i| sample(i * 15, three(api("api-2", 20, 1)))).collect::<Vec<_>>()).is_empty(), "docker brought it back");
        for life in [12, 20, 40, 80] {
            let mut w = BTreeMap::new();
            feed(&mut w, &[sample(0, three(api("api-2", -3600, 0)))]);
            let looping: Vec<Sample> = (1..240).map(|i| i * 15).map(|t| sample(t, three(api("api-2", t - t % life, (t / life) as u64 + 1)))).collect();
            assert_eq!(feed(&mut w, &looping), vec!["pc1 api-2 DOWN: it keeps restarting"], "it lives {life} s");
            let steady: Vec<Sample> = (240..300).map(|i| sample(i * 15, three(api("api-2", 3590, 400)))).collect();
            assert_eq!(feed(&mut w, &steady).len(), 1);
        }
    }

    #[test]
    fn two_crashes_of_an_api_close_together_are_quiet() {
        for apart in [15, 30, 60, 75, 85] {
            let mut w = BTreeMap::new();
            feed(&mut w, &[sample(0, three(api("api-2", -3600, 0)))]);
            let second = 10 + apart;
            let after: Vec<Sample> = (1..60).map(|i| i * 15).map(|t| sample(t, three(if t < second { api("api-2", 10, 1) } else { api("api-2", second, 2) }))).collect();
            assert!(feed(&mut w, &after).is_empty(), "{apart} s apart");
        }
    }

    #[test]
    fn a_clock_set_back_after_a_crash_is_not_an_outage() {
        let mut w = BTreeMap::new();
        let ahead: Vec<Sample> = (0..20).map(|i| sample(3600 + i * 15, three(api("api-2", 3500, 1)))).collect();
        assert!(feed(&mut w, &ahead).is_empty());
        for w in [&mut w, &mut BTreeMap::new()] {
            assert!(feed(w, &(20..600).map(|i| sample(i * 15, three(api("api-2", 3500, 1)))).collect::<Vec<_>>()).is_empty());
        }
    }

    #[test]
    fn an_api_that_a_cut_off_roll_never_started_is_told_once() {
        let mut w = BTreeMap::new();
        feed(&mut w, &[sample(0, three(api("api-2", -3600, 0)))]);
        assert!(feed(&mut w, &(1..=40).map(|i| sample(i * 15, three(state("api-2", "created")))).collect::<Vec<_>>()).is_empty(), "ten minutes to start");
        assert_eq!(feed(&mut w, &(41..400).map(|i| sample(i * 15, three(state("api-2", "created")))).collect::<Vec<_>>()), vec!["pc1 api-2 DOWN: its container never started"]);
        let mut fresh = BTreeMap::new();
        assert!(feed(&mut fresh, &(0..400).map(|i| sample(i * 15, vec![state("api-2", "created")])).collect::<Vec<_>>()).is_empty());
    }

    #[test]
    fn an_api_left_over_from_before_a_move_is_not_watched() {
        let mut w = BTreeMap::new();
        assert!(feed(&mut w, &(0..20).map(|i| sample(i * 15, vec![stopped("api-2")])).collect::<Vec<_>>()).is_empty());
        assert!(w.is_empty());
    }

    fn disk(secs: i64, full: u64) -> Sample {
        let (total, reserved) = (1_000_000_000_000, 50_000_000_000);
        let used = (total - reserved) / 1000 * full;
        let host = Host { disk: vec![Disk { mount: "/home/docker".into(), used, total, avail: total - reserved - used }], ..Default::default() };
        Sample { host, ..sample(secs, vec![]) }
    }

    fn feed_disk(w: &mut Watch, samples: &[Sample]) -> Vec<(i64, &'static str, String)> {
        samples.iter().filter_map(|s| super::disk(w, "pc1", &looks(std::slice::from_ref(s)), s.at, 3).map(|(kind, text)| ((s.at - at(0)).num_seconds(), kind, text))).collect()
    }

    #[test]
    fn a_disk_over_90_percent_is_told_once_and_once_when_it_is_under_85() {
        let mut w = Watch::default();
        let levels = [(0..4, 899), (4..6, 950), (6..7, 899), (7..12, 903), (12..20, 899), (20..30, 851), (30..32, 849), (32..33, 851), (33..40, 849), (40..60, 899)];
        let samples: Vec<Sample> = levels.into_iter().flat_map(|(ticks, full)| ticks.map(move |i| disk(i * 15, full))).collect();
        assert_eq!(
            feed_disk(&mut w, &samples),
            vec![(135, "service-down", "pc1 disk NEARLY FULL: 90% of /home/docker used".to_owned()), (525, "service-up", "pc1 disk has room again: 84% of /home/docker used".to_owned())]
        );
    }

    #[test]
    fn a_missing_or_old_disk_reading_is_neither_full_nor_fine() {
        let unread = |secs: i64| sample(secs, vec![]);
        let odd = |secs: i64| Sample { host: Host { disk: vec![Disk::default()], ..Default::default() }, ..sample(secs, vec![]) };
        let mut w = Watch::default();
        assert!(feed_disk(&mut w, &[disk(0, 950), disk(15, 950), unread(30), disk(45, 950), disk(60, 950), odd(75), disk(90, 950), disk(105, 950)]).is_empty(), "a gap starts the count over");
        let late: Vec<Look> = looks(&(8..60).map(|i| disk(i * 15, 950)).collect::<Vec<_>>());
        assert_eq!(super::disk(&mut w, "pc1", &late, at(3600), 3), None, "an hour old says nothing");
        assert_eq!(feed_disk(&mut w, &(240..260).map(|i| disk(i * 15, 950)).collect::<Vec<_>>()).len(), 1);
        assert!(feed_disk(&mut w, &(260..500).map(|i| if i % 2 == 0 { unread(i * 15) } else { odd(i * 15) }).collect::<Vec<_>>()).is_empty(), "no reading is not room again");
        let late: Vec<Look> = looks(&(500..510).map(|i| disk(i * 15, 100)).collect::<Vec<_>>());
        assert_eq!(super::disk(&mut w, "pc1", &late, at(9000), 3), None, "nor is an old one");
        assert_eq!(feed_disk(&mut w, &(600..610).map(|i| disk(i * 15, 100)).collect::<Vec<_>>()).len(), 1);
    }

    #[test]
    fn the_fullest_disk_counts_and_root_s_reserve_is_not_room() {
        let gb = |mount: &str, used: u64, total: u64, avail: u64| Disk { mount: mount.into(), used, total, avail };
        let use_of = |disks: &[Disk]| fullest(disks).map(|d| (d.mount, d.percent.floor() as u64));
        assert_eq!(use_of(&[]), None);
        assert_eq!(use_of(&[gb("/", 0, 0, 0)]), None);
        assert_eq!(use_of(&[gb("/", 40, 100, 60), gb("/home", 86, 100, 9)]), Some(("/home".into(), 90)));
        assert_eq!(use_of(&[gb("/", 100, 100, 0)]), Some(("/".into(), 100)));
        assert_eq!(use_of(&[gb("/", u64::MAX, u64::MAX, u64::MAX)]), Some(("/".into(), 50)));
    }
}
