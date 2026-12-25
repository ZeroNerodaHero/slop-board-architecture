use std::cmp::Reverse;
use std::time::Instant;

use chrono::{DateTime, TimeDelta, Utc};
use serde::{Deserialize, Serialize};

const ROUNDING: TimeDelta = TimeDelta::seconds(1);
const SPARE: TimeDelta = TimeDelta::seconds(2);
const QUIET_ANSWERS: u32 = 40;
const MOST_UP: u64 = 100 * 365 * 86400;

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(default)]
struct Process {
    from: DateTime<Utc>,
    to: DateTime<Utc>,
    up_secs: u64,
    build: Option<String>,
    quiet: u32,
}

impl Process {
    fn heard(&self) -> DateTime<Utc> {
        self.from.checked_add_signed(TimeDelta::seconds(self.up_secs.min(MOST_UP) as i64)).unwrap_or(self.from)
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(default)]
pub(crate) struct Starts {
    since: Option<DateTime<Utc>>,
    seen: Vec<Process>,
}

#[derive(Debug, Default, PartialEq)]
pub(crate) struct News {
    pub(crate) restarted_after: Option<u64>,
    pub(crate) began: Option<(DateTime<Utc>, DateTime<Utc>)>,
    pub(crate) build: Option<(String, String)>,
}

impl Starts {
    pub(crate) fn hear(&mut self, up_secs: u64, build: Option<&str>, asked: DateTime<Utc>, lag: TimeDelta) -> News {
        let Some(up) = Some(up_secs).filter(|s| *s < MOST_UP).map(|s| TimeDelta::seconds(s as i64)) else { return News::default() };
        let answered = asked + lag;
        let (from, to) = (asked - up - ROUNDING, answered - up);
        if let Some(back) = self.seen.iter().map(|p| p.heard() - answered).max().filter(|back| *back > TimeDelta::zero()) {
            self.clock_moved(-back);
        }
        let since = self.since.map_or(asked, |s| s.min(asked));
        self.since = Some(since);
        for p in &mut self.seen {
            p.quiet = p.quiet.saturating_add(1);
        }
        let mut news = News::default();
        let heard = Process { from, to, up_secs, build: build.map(str::to_owned), quiet: 0 };
        let same = self.seen.iter_mut().filter(|p| from <= p.to + SPARE && to + SPARE >= p.from).min_by_key(|p| (p.to - to).abs());
        if let Some(p) = same {
            let known = (p.from, p.to);
            *p = heard;
            if to - from > known.1 - known.0 + ROUNDING {
                (p.from, p.to) = known;
            }
        } else {
            if let Some(newest) = self.seen.iter().max_by_key(|p| p.to).filter(|p| from > p.to + SPARE) {
                news.build = newest.build.clone().zip(heard.build.clone()).filter(|(a, b)| a != b);
                if from > since && !self.paused(&heard) {
                    news.restarted_after = self.retire(&heard.build);
                    news.began = Some((from, to));
                }
            }
            self.seen.push(heard);
        }
        let newest = self.seen.iter().map(|p| p.to).max();
        self.seen.retain(|p| p.quiet < QUIET_ANSWERS || Some(p.to) == newest);
        news
    }

    fn paused(&self, heard: &Process) -> bool {
        let gone = self.seen.iter().any(|p| p.heard() <= heard.to);
        !gone && self.seen.iter().any(|p| p.build == heard.build && p.up_secs <= heard.up_secs)
    }

    fn retire(&mut self, now_runs: &Option<String>) -> Option<u64> {
        let gone = (0..self.seen.len()).max_by_key(|i| {
            let p = &self.seen[*i];
            (p.build != *now_runs, p.quiet, Reverse(p.to))
        })?;
        Some(self.seen.remove(gone).up_secs)
    }

    pub(crate) fn clock_moved(&mut self, by: TimeDelta) {
        let moved = |t: DateTime<Utc>| t.checked_add_signed(by).unwrap_or(t);
        self.since = self.since.map(moved);
        for p in &mut self.seen {
            (p.from, p.to) = (moved(p.from), moved(p.to));
        }
    }
}

pub(crate) fn clock_step(last: (Instant, DateTime<Utc>), now: (Instant, DateTime<Utc>)) -> TimeDelta {
    let went = now.1 - last.1;
    TimeDelta::from_std(now.0.saturating_duration_since(last.0)).map_or(TimeDelta::zero(), |passed| went - passed)
}

#[cfg(test)]
mod tests {
    use std::time::Duration;

    use super::*;

    fn at(ms: i64) -> DateTime<Utc> {
        DateTime::from_timestamp_millis(1_800_000_000_000 + ms).unwrap()
    }

    fn hear(s: &mut Starts, started: i64, asked: i64, lag: i64, answered_after: i64) -> Option<u64> {
        let up = (asked + answered_after - started) / 1000;
        s.hear(up as u64, None, at(asked), TimeDelta::milliseconds(lag)).restarted_after
    }

    #[test]
    fn rounding_and_slow_answers_are_not_restarts() {
        for lag in [0i64, 40, 999, 5_000, 15_000] {
            for part in [0i64, 1, 500, 999] {
                for (first, second) in [(0, lag), (lag, 0)] {
                    let mut s = Starts::default();
                    for i in 0..60 {
                        let after = if i % 2 == 0 { first } else { second };
                        assert_eq!(hear(&mut s, -500_000 - part, i * 15_000, lag.max(after), after), None, "lag {lag}, part {part}, round {i}");
                    }
                    assert_eq!(s.seen.len(), 1);
                }
            }
        }
    }

    #[test]
    fn a_single_instance_logs_every_restart_a_poll_can_tell_apart() {
        let mut s = Starts::default();
        assert_eq!(hear(&mut s, -900_000, 0, 20, 10), None);
        assert_eq!(hear(&mut s, 5_000, 15_000, 20, 10), Some(900));
        assert_eq!(hear(&mut s, 5_000, 30_000, 20, 10), None);
        assert_eq!(hear(&mut s, 36_000, 45_000, 4_000, 3_900), Some(25));
        assert_eq!(hear(&mut s, 36_000, 60_000, 20, 10), None);
        assert_eq!(hear(&mut s, 50_000_000, 90_000_000, 20, 10), Some(24), "back after a day away, and up longer than before");
        assert_eq!(s.seen.len(), 1);
    }

    #[test]
    fn an_instance_not_heard_for_a_long_time_comes_back_without_an_event() {
        for (quiet, other) in [(-500_000, -200_000), (-200_000, -500_000)] {
            let mut s = Starts::default();
            hear(&mut s, quiet, 0, 20, 10);
            for i in 1..200 {
                assert_eq!(hear(&mut s, other, i * 15_000, 20, 10), None);
            }
            assert_eq!(hear(&mut s, quiet, 3_000_000, 20, 10), None);
            assert!(s.seen.len() <= 2);
        }
    }

    #[test]
    fn a_clock_set_back_while_stats_was_off_does_not_hide_the_next_restart() {
        let mut s = Starts::default();
        hear(&mut s, -500_000, 0, 20, 10);
        hear(&mut s, -400_000, 15_000, 20, 10);
        let day = 86_400_000;
        assert_eq!(hear(&mut s, -500_000 - day, 30_000 - day, 20, 10), None);
        assert_eq!(hear(&mut s, -400_000 - day, 45_000 - day, 20, 10), None);
        assert!(hear(&mut s, 52_000 - day, 60_000 - day, 20, 10).is_some());
    }

    #[test]
    fn a_restart_while_stats_was_off_counts_also_when_the_clock_was_set_back() {
        for back in [0i64, 60_000, 600_000, 86_400_000] {
            let mut s = Starts::default();
            s.hear(60, Some("aaa"), at(-60_000), TimeDelta::milliseconds(20));
            s.hear(120, Some("aaa"), at(0), TimeDelta::milliseconds(20));
            let news = s.hear(5, Some("bbb"), at(60_000 - back), TimeDelta::milliseconds(20));
            assert_eq!((news.restarted_after, news.build), (Some(120), Some(("aaa".into(), "bbb".into()))), "set back {back}");
            assert_eq!(s.hear(20, Some("bbb"), at(75_000 - back), TimeDelta::milliseconds(20)), News::default());
        }
    }

    #[test]
    fn slow_answers_from_close_starts_are_not_restarts() {
        for gap in [3_200i64, 5_000, 6_000, 8_500, 12_000, 15_000] {
            for seed in 1..60u64 {
                let mut x = seed;
                let mut roll = |n: u64| {
                    x = x.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
                    ((x >> 33) % n) as i64
                };
                let mut s = Starts::default();
                hear(&mut s, -900_000, -20_000, 20, 10);
                let mut lines = 0;
                for i in 0..2_000 {
                    let started = 1_000 + gap * roll(3) + 1;
                    let (lag, after) = if roll(2) == 0 { (5_000, roll(5_000)) } else { (20, 10) };
                    lines += hear(&mut s, started, 60_000 + i * 15_000, lag, after).is_some() as i64;
                }
                assert!((1..=3).contains(&lines), "gap {gap}, seed {seed}: {lines} lines");
            }
        }
    }

    #[test]
    fn a_machine_that_was_paused_is_not_a_restart() {
        for pause in [4_000i64, 10_000, 3_600_000] {
            let mut s = Starts::default();
            hear(&mut s, -500_000, 0, 20, 10);
            hear(&mut s, 5_000, 15_000, 20, 10);
            let mut before = 15_000;
            for i in 2..300 {
                before = i * 15_000;
                assert_eq!(hear(&mut s, 5_000, before, 20, 10), None);
            }
            for i in 1..50 {
                assert_eq!(hear(&mut s, 5_000 + pause, before + pause + i * 15_000, 20, 10), None, "paused {pause}, answer {i}");
            }
            assert!(hear(&mut s, before + pause + 760_000, before + pause + 765_000, 20, 10).is_some());
        }
    }

    #[test]
    fn the_step_is_what_the_clock_moved_beyond_the_time_that_passed() {
        let (t, a) = (Instant::now(), at(0));
        let later = t + Duration::from_secs(15);
        assert_eq!(clock_step((t, a), (later, at(15_000))), TimeDelta::zero());
        assert_eq!(clock_step((t, a), (later, at(75_000))), TimeDelta::seconds(60));
        assert_eq!(clock_step((t, a), (later, at(-45_000))), TimeDelta::seconds(-60));
    }

    #[test]
    fn nonsense_uptimes_change_nothing() {
        let mut s = Starts::default();
        hear(&mut s, -500_000, 0, 20, 10);
        let was = s.clone();
        for up in [u64::MAX, i64::MAX as u64, MOST_UP] {
            assert_eq!(s.hear(up, Some("x"), at(15_000), TimeDelta::zero()), News::default());
        }
        assert_eq!(s, was);
        s.hear(MOST_UP - 1, None, at(15_000), TimeDelta::zero());
        assert_eq!(serde_json::from_str::<Starts>(&serde_json::to_string(&s).unwrap()).unwrap(), s);
        s.clock_moved(TimeDelta::MAX);
    }
}
