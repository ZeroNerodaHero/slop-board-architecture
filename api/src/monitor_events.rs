use std::collections::VecDeque;

use chrono::{DateTime, TimeDelta, Utc};
use serde::{Deserialize, Serialize};

pub(crate) const KEEP: usize = 200;
pub(crate) const SHOW: usize = 30;
const TEXT_CHARS: usize = 300;
const DEPLOY_TAKES: TimeDelta = TimeDelta::minutes(5);
const TOLD_WITHIN: TimeDelta = TimeDelta::seconds(60);
const RESTARTS_A_BUILD: usize = 3;
const SHARES: [Share; 6] = [
    Share { keep: 50, show: 0 },
    Share { keep: 15, show: 1 },
    Share { keep: 25, show: 3 },
    Share { keep: 20, show: 3 },
    Share { keep: 30, show: 4 },
    Share { keep: 60, show: 10 },
];
const ROUTINE: usize = 0;
const HEAT: usize = 1;
const RESTART: usize = 2;
const PART: usize = 3;
const TROUBLE: usize = 4;
const OUTAGE: usize = 5;

struct Share {
    keep: usize,
    show: usize,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub(crate) struct Event {
    pub(crate) at: DateTime<Utc>,
    pub(crate) kind: String,
    pub(crate) text: String,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    unplanned: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    began: Option<Span>,
}

pub(crate) type Span = (DateTime<Utc>, DateTime<Utc>);

pub(crate) struct Restart {
    pub(crate) service: &'static str,
    pub(crate) began: Span,
    pub(crate) text: String,
}

#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Step {
    pub(crate) span: Span,
    pub(crate) first_instance: bool,
}

impl Event {
    fn share(&self) -> usize {
        match self.kind.as_str() {
            "down" | "up" | "off" | "on" => OUTAGE,
            "service-down" | "service-up" => PART,
            "cpu-hot" | "cpu-cool" => HEAT,
            "restart" if self.unplanned => RESTART,
            "restart" | "build" => ROUTINE,
            "roll" if ["restarting", "removing", "done"].iter().any(|p| self.text.contains(&format!(" {p} (instance "))) => ROUTINE,
            _ => TROUBLE,
        }
    }
}

pub(crate) fn push(list: &mut VecDeque<Event>, at: DateTime<Utc>, kind: &str, text: String) {
    add(list, at, kind, text, None);
    trim(list);
}

pub(crate) fn polled(list: &mut VecDeque<Event>, at: DateTime<Utc>, restarts: Vec<Restart>, builds: Vec<String>, api_steps: &[Step]) {
    let services: Vec<&str> = restarts.iter().map(|r| r.service).collect();
    for r in restarts {
        add(list, at, "restart", r.text, Some(r.began));
    }
    for text in builds {
        add(list, at, "build", text, None);
    }
    for service in services {
        judge(list, service, if service == "api" { api_steps } else { &[] }, |e| e.at == at);
    }
    trim(list);
}

pub(crate) fn rolled(list: &mut VecDeque<Event>, since: DateTime<Utc>, api_steps: &[Step]) {
    judge(list, "api", api_steps, |e| span(e).1 >= since);
}

pub(crate) fn steps(list: &VecDeque<Event>, service: &str) -> Vec<Step> {
    let of = format!("roll {service} ");
    let mut out: Vec<Step> = vec![];
    for e in list.iter().filter(|e| e.kind == "roll" && e.text.starts_with(&of)) {
        if let Some(last) = out.last_mut() {
            last.span.1 = last.span.1.min(e.at);
        }
        if e.text.contains(" rolled-back (instance ") {
            out.extend(out.last().map(|last| Step { span: (last.span.0, e.at), ..*last }));
        }
        if e.text.contains(" restarting (instance ") {
            out.push(Step { span: (e.at, e.at + DEPLOY_TAKES), first_instance: e.text.contains(" (instance 1)") });
        }
    }
    out
}

fn add(list: &mut VecDeque<Event>, at: DateTime<Utc>, kind: &str, text: String, began: Option<Span>) {
    list.push_back(Event { at, kind: kind.into(), text, unplanned: kind == "restart", began });
    for e in list.iter_mut() {
        cut(&mut e.text);
    }
}

fn trim(list: &mut VecDeque<Event>) {
    while list.len() > KEEP {
        let mut held = [0; SHARES.len()];
        for e in list.iter() {
            held[e.share()] += 1;
        }
        let over = (0..SHARES.len()).find(|s| held[*s] > SHARES[*s].keep).unwrap_or(ROUTINE);
        let oldest = list.iter().position(|e| e.share() == over).unwrap_or(0);
        list.remove(oldest);
    }
}

fn cut(text: &mut String) {
    if let Some((end, _)) = text.char_indices().nth(TEXT_CHARS) {
        text.truncate(end);
    }
}

fn span(e: &Event) -> Span {
    e.began.unwrap_or((e.at - TOLD_WITHIN, e.at))
}

fn judge(list: &mut VecDeque<Event>, service: &str, steps: &[Step], which: impl Fn(&Event) -> bool) {
    let restarted = format!("{service} restarted");
    let mut free: Vec<Span> = steps.iter().map(|s| s.span).collect();
    for i in 0..list.len() {
        if list[i].kind != "restart" || !list[i].text.starts_with(&restarted) {
            continue;
        }
        let (from, to) = span(&list[i]);
        let step = free.iter().position(|s| from <= s.1 && to >= s.0).map(|k| free.remove(k));
        if which(&list[i]) || (step.is_some() && list[i].began.is_some()) {
            list[i].unplanned = step.is_none() && !by_build(list, i, service, steps);
        }
    }
}

fn by_build(list: &VecDeque<Event>, i: usize, service: &str, steps: &[Step]) -> bool {
    let at = list[i].at;
    let near = |e: &Event| (at - e.at).abs() <= DEPLOY_TAKES;
    let restarted = format!("{service} restarted");
    let excused = list.iter().enumerate().filter(|(k, e)| *k != i && e.kind == "restart" && !e.unplanned && near(e) && e.text.starts_with(&restarted)).count();
    let stepped = |e: &Event| steps.iter().any(|s| (e.at - s.span.0).abs() <= DEPLOY_TAKES);
    let mut known: Vec<&str> = vec![];
    let mut builds = 0;
    for e in list.iter().filter(|e| e.kind == "build") {
        let Some((from, to)) = e.text.strip_prefix(service).and_then(|t| t.strip_prefix(" build ")).and_then(|t| t.split_once(" → ")) else { continue };
        builds += (near(e) && e.at <= at && !known.contains(&to) && !stepped(e)) as usize;
        known.extend([from, to]);
    }
    excused < builds * RESTARTS_A_BUILD
}

pub(crate) fn shown(list: &VecDeque<Event>) -> Vec<&Event> {
    let mut left = SHARES.map(|s| s.show);
    let mut picked: Vec<bool> = list
        .iter()
        .rev()
        .map(|e| {
            let left = &mut left[e.share()];
            let has = *left > 0;
            *left -= has as usize;
            has
        })
        .collect();
    let mut free = SHOW.saturating_sub(picked.iter().filter(|p| **p).count());
    for p in picked.iter_mut().filter(|p| !**p) {
        if free == 0 {
            break;
        }
        *p = true;
        free -= 1;
    }
    list.iter().rev().zip(picked).filter(|(_, p)| *p).map(|(e, _)| e).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn at(secs: i64) -> DateTime<Utc> {
        DateTime::from_timestamp(1_800_000_000 + secs, 0).unwrap()
    }

    fn push(list: &mut VecDeque<Event>, at: DateTime<Utc>, kind: &str, text: String) {
        let service = text.split(' ').nth((kind == "roll") as usize).unwrap_or_default().to_owned();
        add(list, at, kind, text, None);
        let steps = steps(list, &service);
        match kind {
            "restart" | "build" => judge(list, &service, &steps, |e| e.at == at),
            "roll" => judge(list, &service, &steps, |e| span(e).1 >= at),
            _ => {}
        }
        trim(list);
    }

    fn promote(list: &mut VecDeque<Event>, t: i64, version: i64) {
        for (k, (service, i, n)) in [("api", 1, 3), ("api", 2, 3), ("api", 3, 3), ("chat", 1, 1), ("events", 1, 1)].into_iter().enumerate() {
            let t = t + k as i64 * 30;
            push(list, at(t), "roll", format!("roll {service} {i}/{n} restarting (instance {i}) aaa{version}"));
            push(list, at(t + 15), "roll", format!("roll {service} {i}/{n} done (instance {i}) aaa{}", version + 1));
            if k == 0 {
                push(list, at(t + 20), "restart", "api restarted (had been up 8m 00s)".into());
                push(list, at(t + 20), "build", format!("api build aaa{version} → aaa{}", version + 1));
            }
        }
        push(list, at(t + 160), "build", format!("release v{version} → v{}", version + 1));
    }

    fn promote_at(list: &mut VecDeque<Event>, t: i64, version: i64) {
        for i in 1..=3 {
            push(list, at(t), "roll", format!("roll api {i}/3 restarting (instance {i}) aaa{version}"));
            push(list, at(t), "roll", format!("roll api {i}/3 done (instance {i}) aaa{}", version + 1));
        }
        push(list, at(t), "restart", "api restarted (had been up 8m 00s)".into());
        push(list, at(t), "build", format!("api build aaa{version} → aaa{}", version + 1));
        push(list, at(t), "build", format!("release v{version} → v{}", version + 1));
    }

    fn count(list: &[&Event], kind: &str) -> usize {
        list.iter().filter(|e| e.kind == kind).count()
    }

    #[test]
    fn an_outage_outlives_a_week_of_promotes_and_stays_on_the_page() {
        let mut list = VecDeque::new();
        promote(&mut list, 0, 0);
        push(&mut list, at(300), "down", "pc1 DOWN: no answer in 5s".into());
        push(&mut list, at(600), "up", "pc1 UP after 5m 00s".into());
        push(&mut list, at(700), "agent-down", "pc1 agent DOWN: 502".into());
        push(&mut list, at(760), "agent-up", "pc1 agent UP".into());
        push(&mut list, at(800), "roll", "roll api 2/3 rolled-back (instance 2) aaa1".into());
        push(&mut list, at(860), "roll", "roll api 2/3 lease-expired (instance 2)".into());
        push(&mut list, at(1500), "restart", "api restarted (had been up 9m 00s)".into());
        for v in 1..=1260 {
            promote(&mut list, 1500 + v * 480, v);
        }
        let page = shown(&list);
        assert!(list.len() <= KEEP && page.len() == SHOW);
        for text in ["pc1 DOWN: no answer in 5s", "pc1 UP after 5m 00s", "pc1 agent DOWN: 502", "pc1 agent UP", "roll api 2/3 rolled-back (instance 2) aaa1", "roll api 2/3 lease-expired (instance 2)", "api restarted (had been up 9m 00s)"] {
            assert_eq!((list.iter().filter(|e| e.text == text).count(), page.iter().filter(|e| e.text == text).count()), (1, 1), "{text}");
        }
        assert!(list.iter().zip(list.iter().skip(1)).all(|(a, b)| a.at <= b.at) && page.windows(2).all(|w| w[0].at >= w[1].at), "both keep the order by time");
        assert_eq!(page[0], list.back().unwrap(), "the newest line is still on top");
    }

    #[test]
    fn a_flood_of_one_kind_leaves_the_others_their_share() {
        for (flood, share) in [("down", 60), ("service-down", 20), ("agent-down", 30), ("restart", 25), ("cpu-hot", 15), ("build", 50), ("from-a-newer-stats", 30)] {
            let mut list = VecDeque::new();
            for i in 0..100 {
                for kind in ["down", "service-down", "agent-down", "restart", "cpu-hot", "build"] {
                    push(&mut list, at(i * 3600 + if kind == "build" { 1800 } else { 0 }), kind, format!("{kind} {i}"));
                }
            }
            for i in 0..5_000 {
                push(&mut list, at(400_000 + i * 700), flood, format!("flood {i}"));
                assert!(list.len() <= KEEP);
            }
            let held = |kind: &str| list.iter().filter(|e| e.kind == kind && !e.text.starts_with("flood")).count();
            assert_eq!(list.iter().filter(|e| e.text.starts_with("flood")).count(), share, "{flood}");
            for (kind, least) in [("down", 40), ("service-down", 15), ("agent-down", 25), ("restart", 20), ("cpu-hot", 15), ("build", 40)] {
                assert!(kind == flood || held(kind) >= least || (flood == "from-a-newer-stats" && kind == "agent-down"), "{flood} left {} {kind}", held(kind));
            }
            assert_eq!(list.back().unwrap().text, "flood 4999");
        }
    }

    fn unplanned(list: &VecDeque<Event>) -> Vec<bool> {
        list.iter().filter(|e| e.kind == "restart").map(|e| e.unplanned).collect()
    }

    const RESTARTED: &str = "api restarted (had been up 9m 00s)";

    #[test]
    fn a_restart_during_a_deploy_is_routine_and_one_by_itself_is_not() {
        let mut list = VecDeque::new();
        push(&mut list, at(0), "restart", RESTARTED.into());
        for (t, build) in [(1000, "a → b"), (1240, "b → c"), (1480, "c → d")] {
            push(&mut list, at(t), "restart", RESTARTED.into());
            push(&mut list, at(t), "build", format!("api build {build}"));
            push(&mut list, at(t + 30), "restart", RESTARTED.into());
            push(&mut list, at(t + 60), "restart", RESTARTED.into());
        }
        push(&mut list, at(1560), "restart", "agent restarted (had been up 2h 00m)".into());
        push(&mut list, at(1900), "restart", RESTARTED.into());
        assert_eq!(unplanned(&list), [vec![true], vec![false; 9], vec![true, true]].concat());
        let mut list = VecDeque::new();
        push(&mut list, at(0), "roll", "roll chat 1/1 restarting (instance 1) a".into());
        push(&mut list, at(20), "restart", RESTARTED.into());
        push(&mut list, at(100), "roll", "roll api 1/3 restarting (instance 1) a".into());
        push(&mut list, at(120), "restart", RESTARTED.into());
        push(&mut list, at(140), "restart", RESTARTED.into());
        assert_eq!(unplanned(&list), vec![true, false, true], "a step excuses one restart of its own service");
    }

    #[test]
    fn two_promotes_close_together_are_routine_and_a_crash_near_them_is_not() {
        for apart in [110i64, 200, 290] {
            for crash in [None, Some(75), Some(apart + 75), Some(apart + 200)] {
                let mut lines = vec![];
                for (start, build) in [(0, Some("api build a → b")), (apart, None)] {
                    for i in 1..=3i64 {
                        let t = start + i * 20;
                        lines.push((t, "roll", format!("roll api {i}/3 restarting (instance {i}) a")));
                        lines.push((t + 10, "restart", RESTARTED.into()));
                        lines.extend(build.filter(|_| i == 1).map(|b| (t + 10, "build", b.into())));
                        lines.push((t + 14, "roll", format!("roll api {i}/3 done (instance {i}) b")));
                    }
                }
                lines.extend(crash.map(|t| (t + 10, "restart", "api restarted (had been up 5s)".into())));
                lines.sort_by_key(|(t, ..)| *t);
                let mut list = VecDeque::new();
                for (t, kind, text) in lines {
                    push(&mut list, at(t), kind, text);
                }
                let told: Vec<&str> = list.iter().filter(|e| e.unplanned).map(|e| e.text.as_str()).collect();
                assert_eq!(told, crash.map(|_| "api restarted (had been up 5s)").into_iter().collect::<Vec<_>>(), "{apart} s apart, crash {crash:?}");
            }
        }
    }

    #[test]
    fn an_instance_that_goes_back_to_its_old_image_is_routine_and_a_crash_after_it_is_not() {
        for ready_first in [false, true] {
            let mut list = VecDeque::new();
            let heard = |list: &mut VecDeque<Event>, began: i64, t: i64| {
                let steps = steps(list, "api");
                polled(list, at(t), vec![Restart { service: "api", began: (at(began), at(began)), text: RESTARTED.into() }], vec![], &steps);
            };
            let told = |list: &mut VecDeque<Event>, t: i64, phase: &str| {
                super::push(list, at(t), "roll", format!("roll api 1/3 {phase} (instance 1) a"));
                let steps = steps(list, "api");
                rolled(list, at(t), &steps);
            };
            told(&mut list, 100, "restarting");
            heard(&mut list, 107, 110);
            if ready_first {
                told(&mut list, 114, "done");
            }
            heard(&mut list, 120, 125);
            assert_eq!(unplanned(&list), vec![false, true]);
            told(&mut list, 128, "rolled-back");
            heard(&mut list, 135, 140);
            assert_eq!(unplanned(&list), vec![false, false, true], "ready first: {ready_first}");
        }
    }

    #[test]
    fn an_api_and_an_agent_replaced_together_are_both_routine() {
        let mut list = VecDeque::new();
        for (kind, text) in [("restart", RESTARTED), ("restart", "agent restarted (had been up 2h 00m)"), ("build", "api build a → b"), ("build", "agent build a → b")] {
            push(&mut list, at(0), kind, text.into());
        }
        assert_eq!(unplanned(&list), vec![false, false]);
    }

    #[test]
    fn a_step_that_failed_excuses_no_crash() {
        for phase in ["rolled-back", "lease-expired"] {
            let mut list = VecDeque::new();
            push(&mut list, at(0), "restart", RESTARTED.into());
            push(&mut list, at(40), "roll", format!("roll api 2/3 {phase} (instance 2) a"));
            push(&mut list, at(200), "restart", RESTARTED.into());
            assert_eq!(unplanned(&list), vec![true, true], "{phase}");
        }
    }

    #[test]
    fn a_crash_loop_stays_through_busy_deploying() {
        for every in [240i64, 480, 600, 720, 900, 1200, 3600] {
            for apart in [30i64, 60] {
                let mut list = VecDeque::new();
                let (mut next, mut version) = (0, 0);
                for t in (0..86_400i64).step_by(10) {
                    if t == next {
                        promote_at(&mut list, t, version);
                        (next, version) = (next + every, version + 1);
                    }
                    if (7200..14_400).contains(&t) && t % apart == 0 {
                        push(&mut list, at(t), "restart", "api restarted (had been up 40s)".into());
                    }
                }
                let kept = list.iter().filter(|e| e.unplanned).count();
                let page = shown(&list).iter().filter(|e| e.text.ends_with("up 40s)")).count();
                assert!(kept >= 20 && page >= 2, "deploy every {every} s, crash every {apart} s: {kept} kept, {page} on the page");
            }
        }
    }

    #[test]
    fn builds_that_go_back_and_forth_excuse_nothing_after_the_first() {
        let mut list = VecDeque::new();
        for i in 0..20 {
            push(&mut list, at(i * 100), "restart", RESTARTED.into());
            push(&mut list, at(i * 100), "build", format!("api build {}", if i % 2 == 0 { "a → b" } else { "b → a" }));
        }
        assert_eq!(unplanned(&list).iter().filter(|u| !**u).count(), 3);
    }

    #[test]
    fn a_long_text_from_an_old_file_is_cut_with_the_next_line() {
        let long = Event { at: at(0), kind: "down".into(), text: "→".repeat(100_000), unplanned: false, began: None };
        let mut list = VecDeque::from([long]);
        push(&mut list, at(1), "up", "pc1 UP".into());
        assert_eq!((list[0].text.chars().count(), list[1].text.as_str()), (TEXT_CHARS, "pc1 UP"));
    }

    #[test]
    fn a_short_list_shows_as_before() {
        let mut list = VecDeque::new();
        for i in 0..SHOW as i64 {
            push(&mut list, at(i), ["down", "up", "roll", "build", "cpu-hot"][i as usize % 5], format!("{i}"));
            assert_eq!(shown(&list), list.iter().rev().collect::<Vec<_>>());
        }
        for v in 0..20 {
            promote(&mut list, 1000 + v * 480, v);
        }
        let mut only_routine = VecDeque::new();
        for v in 0..20 {
            promote(&mut only_routine, v * 480, v);
        }
        assert_eq!(shown(&only_routine), only_routine.iter().rev().take(SHOW).collect::<Vec<_>>());
        assert_eq!((count(&shown(&list), "down") + count(&shown(&list), "up"), shown(&list).len()), (10, SHOW));
    }

    #[test]
    fn an_older_stats_reads_the_list_and_its_list_reads_back() {
        #[derive(Serialize, Deserialize)]
        struct Old {
            at: DateTime<Utc>,
            kind: String,
            text: String,
        }
        let mut list = VecDeque::new();
        push(&mut list, at(0), "restart", "api restarted (had been up 9m 00s)".into());
        push(&mut list, at(5000), "down", "pc1 DOWN: 502".into());
        let old: Vec<Old> = serde_json::from_value(serde_json::to_value(&list).unwrap()).unwrap();
        assert_eq!(old.len(), 2);
        let mut back: VecDeque<Event> = serde_json::from_value(serde_json::to_value(&old).unwrap()).unwrap();
        assert!(!back[0].unplanned && back[1] == list[1]);
        for i in 0..122 {
            back.push_back(Event { at: at(6000 + i), kind: "restart".into(), text: "one the old stats made up".into(), unplanned: false, began: None });
        }
        for v in 0..30 {
            promote(&mut back, 9000 + v * 480, v);
        }
        assert!(back.iter().all(|e| !e.text.starts_with("one the old")) && back.iter().any(|e| e.kind == "down"));
    }

    #[test]
    fn a_part_that_flaps_for_days_pushes_out_no_other_trouble() {
        let mut list = VecDeque::new();
        push(&mut list, at(0), "down", "pc1 DOWN: no answer in 5s".into());
        push(&mut list, at(300), "up", "pc1 UP after 5m 00s".into());
        push(&mut list, at(400), "agent-down", "pc1 agent DOWN: 502".into());
        push(&mut list, at(500), "roll", "roll api 2/3 rolled-back (instance 2) aaa1".into());
        for i in 0..2_000 {
            push(&mut list, at(600 + i * 90), ["service-down", "service-up"][i as usize % 2], "pc1 api-2".into());
            if i % 5 == 0 {
                promote(&mut list, 600 + i * 90, i);
            }
        }
        let page = shown(&list);
        assert_eq!((count(&page, "down"), count(&page, "up"), count(&page, "agent-down")), (1, 1, 1));
        assert!(page.iter().any(|e| e.text.contains(" rolled-back ")));
        assert!(count(&page, "service-down") >= 2);
    }

    #[test]
    fn a_long_text_is_cut_so_the_list_stays_small() {
        let mut list = VecDeque::new();
        for i in 0..KEEP as i64 * 2 {
            push(&mut list, at(i * 1000), ["down", "roll", "restart", "x"][i as usize % 4], "é→".repeat(100_000));
        }
        assert!(list.iter().all(|e| e.text.chars().count() == TEXT_CHARS));
        assert!(serde_json::to_vec(&list).unwrap().len() < 200_000);
    }
}
