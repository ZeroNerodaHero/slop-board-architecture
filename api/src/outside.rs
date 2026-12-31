use std::future::Future;
use std::sync::Mutex;
use std::time::Duration;

use chrono::{DateTime, Utc};
use rand::Rng;
use serde::{Deserialize, Serialize};
use tokio::time::Instant;

const OWN_ASK_EVERY: Duration = Duration::from_secs(600);
const FIRST_OWN_ASK_SECS: std::ops::Range<u64> = 15..60;
const SECOND_OWN_ASK_SECS: std::ops::Range<u64> = 300..600;
const VISITOR_FAILURE_STANDS: Duration = Duration::from_secs(3600);

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(default)]
pub(crate) struct Count {
    pub(crate) working: Option<bool>,
    pub(crate) failed_in_a_row: u32,
    pub(crate) last_failed_at: Option<DateTime<Utc>>,
}

impl Count {
    fn add(&mut self, works: bool) {
        self.working = Some(works);
        if works {
            self.failed_in_a_row = 0;
        } else {
            self.failed_in_a_row = self.failed_in_a_row.saturating_add(1);
            self.last_failed_at = Some(Utc::now());
        }
    }
}

#[derive(Default)]
struct Kept {
    count: Count,
    visitor_at: Option<Instant>,
    visitor_failed_at: Option<Instant>,
}

#[derive(Default)]
pub(crate) struct Check(Mutex<Kept>);

impl Check {
    fn kept(&self) -> std::sync::MutexGuard<'_, Kept> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub(crate) fn heard(&self, works: Option<bool>) {
        let Some(works) = works else { return };
        let now = Instant::now();
        let mut kept = self.kept();
        kept.visitor_at = Some(now);
        kept.visitor_failed_at = (!works).then_some(now);
        kept.count.add(works);
    }

    fn heard_own(&self, works: Option<bool>, asked: Instant) {
        let Some(works) = works else { return };
        let mut kept = self.kept();
        let visitor_since = kept.visitor_at.is_some_and(|at| at >= asked);
        let visitor_failed = kept.visitor_failed_at.is_some_and(|at| at.elapsed() < VISITOR_FAILURE_STANDS);
        if visitor_since || (works && visitor_failed) {
            return;
        }
        kept.count.add(works);
    }

    fn quiet(&self) -> bool {
        self.kept().visitor_at.is_none_or(|at| at.elapsed() >= OWN_ASK_EVERY)
    }

    async fn ask_if_quiet(&self, ask: impl Future<Output = Option<bool>>) {
        if self.quiet() {
            let asked = Instant::now();
            self.heard_own(ask.await, asked);
        }
    }

    fn read(&self) -> Count {
        self.kept().count.clone()
    }
}

pub(crate) struct Checks {
    since: DateTime<Utc>,
    pub(crate) picture: Check,
    pub(crate) human: Check,
}

impl Default for Checks {
    fn default() -> Self {
        Checks { since: Utc::now(), picture: Check::default(), human: Check::default() }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub(crate) struct Told {
    pub(crate) since: DateTime<Utc>,
    pub(crate) picture: Count,
    pub(crate) human: Count,
}

impl Checks {
    pub(crate) fn told(&self) -> Told {
        Told { since: self.since, picture: self.picture.read(), human: self.human.read() }
    }
}

pub(crate) fn asks_itself(role: Option<&str>, release: &str) -> bool {
    role.is_none() && !release.is_empty()
}

pub(crate) async fn ask_both(checks: &Checks, picture: impl Future<Output = Option<bool>>, human: impl Future<Output = Option<bool>>) {
    tokio::join!(checks.picture.ask_if_quiet(picture), checks.human.ask_if_quiet(human));
}

pub(crate) async fn ask_ourselves<P, H>(checks: &Checks, picture: impl Fn() -> P, human: impl Fn() -> H)
where
    P: Future<Output = Option<bool>>,
    H: Future<Output = Option<bool>>,
{
    let secs = |range: std::ops::Range<u64>| Duration::from_secs(rand::thread_rng().gen_range(range));
    tokio::time::sleep(secs(FIRST_OWN_ASK_SECS)).await;
    let mut rounds = tokio::time::interval_at(Instant::now() + secs(SECOND_OWN_ASK_SECS), OWN_ASK_EVERY);
    rounds.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    loop {
        ask_both(checks, picture(), human()).await;
        rounds.tick().await;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_row_of_failures_grows_until_an_answer_and_an_unclear_one_changes_nothing() {
        let checks = Checks::default();
        assert_eq!(checks.told().picture, Count::default());
        checks.picture.heard(None);
        assert_eq!(checks.told().picture.working, None);
        checks.picture.heard(Some(false));
        checks.picture.heard(None);
        checks.picture.heard(Some(false));
        let down = checks.told();
        assert_eq!((down.picture.working, down.picture.failed_in_a_row), (Some(false), 2));
        assert_eq!(down.human, Count::default(), "each check has a count of its own");
        checks.picture.heard(Some(true));
        let up = checks.told();
        assert_eq!((up.picture.working, up.picture.failed_in_a_row, up.picture.last_failed_at), (Some(true), 0, down.picture.last_failed_at));
        assert_eq!(up.since, down.since);
    }

    #[test]
    fn the_answer_leaves_room_in_the_4096_bytes_a_node_reads_of_health() {
        let checks = Checks::default();
        checks.picture.kept().count.failed_in_a_row = u32::MAX - 1;
        checks.picture.heard(Some(false));
        checks.human.heard(Some(false));
        let told = serde_json::to_string(&checks.told()).unwrap();
        assert!(told.len() < 400, "{} bytes: {told}", told.len());
        assert_eq!(serde_json::from_str::<Told>(&told).unwrap(), checks.told());
    }

    const MINUTE: Duration = Duration::from_secs(60);

    fn says(count: Count) -> (Option<bool>, u32) {
        (count.working, count.failed_in_a_row)
    }

    #[test]
    fn only_the_live_api_role_of_a_release_asks_by_itself() {
        assert!(asks_itself(None, "v2262"));
        for role in ["slot", "chat", "events", "monitor", "agent"] {
            assert!(!asks_itself(Some(role), "v2262"), "{role}");
        }
        assert!(!asks_itself(None, ""), "a local build has no release");
    }

    #[tokio::test(start_paused = true)]
    async fn with_nobody_asking_it_asks_within_a_minute_and_then_every_ten() {
        let checks = Checks::default();
        let (began, asks) = (Instant::now(), Mutex::new(vec![]));
        let picture = || async {
            asks.lock().unwrap().push(began.elapsed().as_secs());
            Some(false)
        };
        let own = ask_ourselves(&checks, picture, || async { None });
        let looks = async {
            tokio::time::sleep(MINUTE).await;
            assert_eq!(says(checks.told().picture), (Some(false), 1), "the first own ask");
            assert_eq!(checks.told().human, Count::default(), "an unclear answer is none");
            tokio::time::sleep(24 * 60 * MINUTE).await;
        };
        tokio::select! { _ = own => unreachable!(), _ = looks => {} }
        let asks = asks.into_inner().unwrap();
        assert!((143..=146).contains(&asks.len()), "{} asks in a day", asks.len());
        assert!((15..60).contains(&asks[0]) && (300..600).contains(&(asks[1] - asks[0])), "{asks:?}");
        assert!(asks[1..].windows(2).all(|two| two[1] - two[0] == 600), "{asks:?}");
    }

    #[tokio::test(start_paused = true)]
    async fn visitors_spare_it_the_ask_and_never_move_the_times_it_asks_at() {
        let checks = Checks::default();
        let asks = Mutex::new(vec![]);
        let picture = || async {
            asks.lock().unwrap().push(Instant::now());
            Some(true)
        };
        let own = ask_ourselves(&checks, picture, || async { None });
        let visitors = async {
            tokio::time::sleep(20 * MINUTE).await;
            for i in 0..200 {
                checks.picture.heard(Some(true));
                let before = asks.lock().unwrap().len();
                tokio::time::sleep(9 * MINUTE).await;
                assert_eq!(asks.lock().unwrap().len(), before, "a visitor asked under ten minutes ago");
                tokio::time::sleep(Duration::from_secs(i * 7 % 1800)).await;
            }
        };
        tokio::select! { _ = own => unreachable!(), _ = visitors => {} }
        let asks = asks.into_inner().unwrap();
        assert!(asks.len() > 50, "{}", asks.len());
        assert!(asks[1..].iter().all(|at| (*at - asks[1]).as_secs() % 600 == 0), "{asks:?}");
    }

    #[tokio::test(start_paused = true)]
    async fn an_own_good_answer_ends_an_own_failure_at_once_and_a_visitor_s_after_an_hour() {
        let checks = Checks::default();
        let own = |works| checks.picture.ask_if_quiet(async move { Some(works) });
        own(false).await;
        own(false).await;
        assert_eq!(says(checks.told().picture), (Some(false), 2));
        own(true).await;
        assert_eq!(says(checks.told().picture), (Some(true), 0), "the service is back");

        checks.picture.heard(Some(false));
        for minutes in [10, 20, 30, 40, 50] {
            tokio::time::sleep(10 * MINUTE).await;
            own(true).await;
            assert_eq!(says(checks.told().picture), (Some(false), 1), "{minutes} minutes after a visitor was refused");
        }
        checks.picture.heard(Some(false));
        tokio::time::sleep(30 * MINUTE).await;
        own(false).await;
        assert_eq!(says(checks.told().picture), (Some(false), 3), "an own failure adds to the visitors'");
        tokio::time::sleep(30 * MINUTE).await;
        own(true).await;
        assert_eq!(says(checks.told().picture), (Some(true), 0));

        checks.picture.heard(Some(false));
        checks.picture.heard(Some(true));
        tokio::time::sleep(10 * MINUTE).await;
        own(false).await;
        own(true).await;
        assert_eq!(says(checks.told().picture), (Some(true), 0), "a visitor's good answer ends it at once");
    }

    #[tokio::test(start_paused = true)]
    async fn an_own_answer_that_comes_after_a_visitor_s_counts_for_nothing() {
        for works in [true, false] {
            let checks = Checks::default();
            let own = checks.human.ask_if_quiet(async {
                tokio::time::sleep(Duration::from_secs(5)).await;
                Some(!works)
            });
            let visitor = async {
                tokio::time::sleep(Duration::from_secs(2)).await;
                checks.human.heard(Some(works));
            };
            tokio::join!(own, visitor);
            assert_eq!(says(checks.told().human), (Some(works), u32::from(!works)));
        }
    }
}
