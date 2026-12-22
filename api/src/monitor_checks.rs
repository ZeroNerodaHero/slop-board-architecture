use std::collections::BTreeMap;

use chrono::{DateTime, TimeDelta, Utc};
use serde::{Deserialize, Serialize};

use crate::agent::{role_of, Container, Sample};
use crate::monitor::human;

const WATCHED: [&str; 3] = ["chat", "events", "voice"];
const START_GRACE: TimeDelta = TimeDelta::seconds(90);
const CLOCK_MOVED_BACK: TimeDelta = TimeDelta::hours(2);
const STORAGE_WHY: &str = "pictures and uploads fail";

#[derive(Clone, Debug, PartialEq)]
pub(crate) enum Seen {
    Failed(String),
    Stopped(String),
    Unknown,
    Ok,
}

impl Seen {
    fn rank(&self) -> u8 {
        match self {
            Seen::Failed(_) | Seen::Stopped(_) => 0,
            Seen::Unknown => 1,
            Seen::Ok => 2,
        }
    }
}

pub(crate) struct Look {
    at: DateTime<Utc>,
    services: BTreeMap<String, Seen>,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(default)]
pub(crate) struct Watch {
    at: Option<DateTime<Utc>>,
    since: Option<DateTime<Utc>>,
    failures: u32,
    down: bool,
    why: String,
}

impl Watch {
    fn see(&mut self, at: DateTime<Utc>, seen: &Seen) {
        if self.at.is_some_and(|last| last >= at && last - at < CLOCK_MOVED_BACK) {
            return;
        }
        self.at = Some(at);
        match seen {
            Seen::Ok => self.failures = 0,
            Seen::Unknown if self.down => {}
            Seen::Unknown => self.failures = 0,
            Seen::Failed(why) | Seen::Stopped(why) => {
                if self.failures == 0 && !self.down {
                    self.since = Some(at);
                }
                self.failures = self.failures.saturating_add(1);
                self.why = why.clone();
            }
        }
    }

    fn settle(&mut self, who: &str, down_after: u32) -> Option<String> {
        if !self.down && self.failures >= down_after {
            self.down = true;
            return Some(format!("{who} DOWN: {}", self.why));
        }
        if self.down && self.failures == 0 {
            self.down = false;
            let secs = self.at.zip(self.since).map(|(at, since)| (at - since).num_seconds().max(0) as u64).unwrap_or(0);
            return Some(format!("{who} UP after {}", human(secs)));
        }
        None
    }
}

fn look_at(c: &Container, at: DateTime<Utc>) -> Seen {
    if c.state != "running" {
        return Seen::Stopped(format!("its container is {}", c.state));
    }
    let Some(run) = c.api.as_ref().and_then(|a| a.runs.first()) else { return Seen::Unknown };
    if run.ok {
        return Seen::Ok;
    }
    let starting = c.restarts.unwrap_or(0) == 0 && c.up_since.is_some_and(|up| at - up < START_GRACE);
    if starting {
        return Seen::Unknown;
    }
    Seen::Failed(run.error.clone().unwrap_or_else(|| "no answer".into()))
}

pub(crate) fn looks(samples: &[Sample]) -> Vec<Look> {
    let mut out: Vec<Look> = samples
        .iter()
        .map(|s| {
            let mut services: BTreeMap<String, Seen> = BTreeMap::new();
            for c in &s.containers {
                let name = c.service.as_deref().unwrap_or(&c.name);
                if !WATCHED.contains(&role_of(name)) {
                    continue;
                }
                let seen = look_at(c, s.at);
                match services.get(name) {
                    Some(best) if best.rank() >= seen.rank() => {}
                    _ => {
                        services.insert(name.to_owned(), seen);
                    }
                }
            }
            Look { at: s.at, services }
        })
        .collect();
    out.sort_by_key(|l| l.at);
    out
}

pub(crate) fn services(watches: &mut BTreeMap<String, Watch>, name: &str, looks: &[Look], down_after: u32) -> Vec<String> {
    for look in looks {
        for (service, seen) in &look.services {
            if matches!(seen, Seen::Ok | Seen::Failed(_)) && !watches.contains_key(service) {
                watches.insert(service.clone(), Watch::default());
            }
        }
        for (service, watch) in watches.iter_mut() {
            watch.see(look.at, look.services.get(service).unwrap_or(&Seen::Unknown));
        }
    }
    watches.iter_mut().filter_map(|(service, watch)| watch.settle(&format!("{name} {service}"), down_after)).collect()
}

pub(crate) fn storage(watch: &mut Watch, name: &str, answer: Option<bool>, now: DateTime<Utc>, down_after: u32) -> Option<String> {
    let seen = match answer {
        Some(true) => Seen::Ok,
        Some(false) => Seen::Failed(STORAGE_WHY.into()),
        None => Seen::Unknown,
    };
    watch.see(now, &seen);
    watch.settle(&format!("{name} storage"), down_after)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::agent::{ApiHealth, ApiRun};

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
        samples.iter().flat_map(|s| services(watches, "pc1", &looks(std::slice::from_ref(s)), 3)).collect()
    }

    #[test]
    fn each_service_alerts_once_on_the_third_failure_and_once_when_it_is_back() {
        for service in ["chat", "chat-2", "events", "voice"] {
            let mut w = BTreeMap::new();
            assert!(feed(&mut w, &[sample(0, vec![container(service, true, 0)]), sample(15, vec![container(service, false, 15)]), sample(30, vec![container(service, false, 30)])]).is_empty());
            assert_eq!(feed(&mut w, &[sample(45, vec![container(service, false, 45)])]), vec![format!("pc1 {service} DOWN: no answer in 3s")]);
            assert!(feed(&mut w, &[sample(60, vec![container(service, false, 60)]), sample(75, vec![container(service, false, 75)])]).is_empty());
            assert_eq!(feed(&mut w, &[sample(90, vec![container(service, true, 90)])]), vec![format!("pc1 {service} UP after 1m 15s")]);
            assert!(feed(&mut w, &[sample(105, vec![container(service, true, 105)])]).is_empty());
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
    }

    #[test]
    fn a_stopped_container_counts_only_when_it_used_to_answer() {
        let mut w = BTreeMap::new();
        assert!(feed(&mut w, &(0..6).map(|i| sample(i * 15, vec![stopped("chat")])).collect::<Vec<_>>()).is_empty(), "left over from before a move");
        assert!(w.is_empty());
        let said = feed(&mut w, &[sample(100, vec![container("chat", true, 100)]), sample(115, vec![stopped("chat")]), sample(130, vec![stopped("chat")]), sample(145, vec![stopped("chat")])]);
        assert_eq!(said, vec!["pc1 chat DOWN: its container is exited"]);
        let both = feed(&mut w, &[sample(160, vec![stopped("chat"), container("chat", true, 160)])]);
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

    #[test]
    fn storage_needs_three_answers_in_a_row_and_a_missing_answer_is_not_one() {
        let mut w = Watch::default();
        let mut t = 0;
        let mut say = |w: &mut Watch, a: Option<bool>| {
            t += 15;
            storage(w, "prod", a, at(t), 3)
        };
        for a in [Some(true), Some(false), Some(false), Some(true), Some(false), Some(false), None, Some(false), Some(false)] {
            assert_eq!(say(&mut w, a), None);
        }
        assert_eq!(say(&mut w, Some(false)).as_deref(), Some("prod storage DOWN: pictures and uploads fail"));
        let mut back: Watch = serde_json::from_slice(&serde_json::to_vec(&w).unwrap()).unwrap();
        assert_eq!(back, w, "a restarted monitor remembers it already said so");
        assert_eq!(say(&mut back, Some(false)), None);
        assert_eq!(say(&mut back, None), None);
        assert_eq!(say(&mut back, Some(true)).as_deref(), Some("prod storage UP after 1m 15s"));
        assert_eq!(say(&mut back, Some(true)), None);
    }
}
