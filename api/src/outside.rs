use std::future::Future;
use std::sync::Mutex;
use std::time::Duration;

use chrono::{DateTime, Utc};
use rand::Rng;
use serde::{Deserialize, Serialize};
use tokio::time::Instant;

const OWN_ASK_EVERY: Duration = Duration::from_secs(600);
const FIRST_OWN_ASK_SECS: std::ops::Range<u64> = 15..60;
const SECOND_OWN_ASK_SECS: std::ops::Range<u64> = 120..180;
const LATER_OWN_ASKS_SECS: std::ops::Range<u64> = 300..600;

#[cfg(not(test))]
fn clock() -> DateTime<Utc> {
    Utc::now()
}

#[cfg(test)]
fn clock() -> DateTime<Utc> {
    thread_local!(static BEGAN: (DateTime<Utc>, Instant) = (Utc::now(), Instant::now()));
    BEGAN.with(|(at, began)| *at + began.elapsed())
}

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
            self.last_failed_at = Some(clock());
        }
    }
}

#[derive(Default)]
struct Kept {
    count: Count,
    visitor_at: Option<Instant>,
    visitors_failed: u32,
}

#[derive(Default)]
pub(crate) struct Check(Mutex<Kept>);

impl Check {
    fn kept(&self) -> std::sync::MutexGuard<'_, Kept> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub(crate) fn heard(&self, works: Option<bool>) {
        let Some(works) = works else { return };
        let mut kept = self.kept();
        kept.visitor_at = Some(Instant::now());
        kept.visitors_failed = if works { 0 } else { kept.visitors_failed.saturating_add(1) };
        kept.count.add(works);
    }

    fn heard_own(&self, works: Option<bool>, asked: Instant) {
        let Some(works) = works else { return };
        let mut kept = self.kept();
        if kept.visitor_at.is_some_and(|at| at >= asked) {
            return;
        }
        if works && kept.visitors_failed > 0 {
            kept.count.failed_in_a_row = kept.visitors_failed;
        } else {
            kept.count.add(works);
        }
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
        Checks { since: clock(), picture: Check::default(), human: Check::default() }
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
    for wait in [FIRST_OWN_ASK_SECS, SECOND_OWN_ASK_SECS] {
        tokio::time::sleep(secs(wait)).await;
        ask_both(checks, picture(), human()).await;
    }
    let mut rounds = tokio::time::interval_at(Instant::now() + secs(LATER_OWN_ASKS_SECS), OWN_ASK_EVERY);
    rounds.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    loop {
        rounds.tick().await;
        ask_both(checks, picture(), human()).await;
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
        assert!((144..=147).contains(&asks.len()), "{} asks in a day", asks.len());
        assert!((15..60).contains(&asks[0]) && (120..180).contains(&(asks[1] - asks[0])) && (300..600).contains(&(asks[2] - asks[1])), "{asks:?}");
        assert!(asks[2..].windows(2).all(|two| two[1] - two[0] == 600), "{asks:?}");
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
        assert!(asks[2..].iter().all(|at| (*at - asks[2]).as_secs() % 600 == 0), "{asks:?}");
    }

    #[tokio::test(start_paused = true)]
    async fn an_own_good_answer_ends_own_failures_and_leaves_the_visitors() {
        let checks = Checks::default();
        let own = |works| checks.picture.ask_if_quiet(async move { Some(works) });
        own(false).await;
        own(false).await;
        assert_eq!(says(checks.told().picture), (Some(false), 2));
        own(true).await;
        assert_eq!(says(checks.told().picture), (Some(true), 0), "the service is back");

        checks.picture.heard(Some(false));
        tokio::time::sleep(10 * MINUTE).await;
        own(false).await;
        assert_eq!(says(checks.told().picture), (Some(false), 2), "an own failure adds to the visitor's");
        for hours in 1..5 {
            tokio::time::sleep(60 * MINUTE).await;
            own(true).await;
            assert_eq!(says(checks.told().picture), (Some(false), 1), "{hours} hours after a visitor was refused");
        }
        checks.picture.heard(Some(true));
        assert_eq!(says(checks.told().picture), (Some(true), 0), "a visitor's good answer ends it");
    }

    struct Site {
        copies: Vec<(std::sync::Arc<Checks>, tokio::task::JoinHandle<()>)>,
        watches: std::collections::BTreeMap<String, crate::monitor_checks::OutsideWatch>,
        said: Vec<String>,
        rounds: usize,
    }

    impl Site {
        async fn new(works: fn(usize) -> bool) -> Site {
            let mut copies = vec![];
            for i in 0..3 {
                copies.push(Site::copy(works(i)));
                tokio::time::sleep(Duration::from_secs(25)).await;
            }
            Site { copies, watches: Default::default(), said: vec![], rounds: 0 }
        }

        fn copy(works: bool) -> (std::sync::Arc<Checks>, tokio::task::JoinHandle<()>) {
            let checks = std::sync::Arc::new(Checks::default());
            let own = checks.clone();
            let task = tokio::spawn(async move { ask_ourselves(&own, || async move { Some(works) }, || async move { Some(works) }).await });
            (checks, task)
        }

        fn replace(&mut self, i: usize, works: bool) {
            std::mem::replace(&mut self.copies[i], Site::copy(works)).1.abort();
        }

        async fn round(&mut self) {
            tokio::time::sleep(Duration::from_secs(15)).await;
            let told = self.copies[self.rounds % 3].0.told();
            self.rounds += 1;
            self.said.extend(crate::monitor_checks::outside(&mut self.watches, "prod", &[told], clock(), 3));
        }
    }

    #[tokio::test(start_paused = true)]
    async fn pictures_that_fail_while_words_pass_are_one_alert_however_rare_the_uploads() {
        for minutes in [15, 25, 30, 50, 67] {
            let mut site = Site::new(|_| true).await;
            for i in 0..24 * 60 * 4 {
                if i % (minutes * 4) == 0 {
                    site.copies[i / (minutes * 4) % 3].0.picture.heard(Some(false));
                }
                site.round().await;
            }
            assert_eq!(site.said, ["prod picture check DOWN: picture uploads fail"], "an upload every {minutes} minutes");
        }
    }

    #[tokio::test(start_paused = true)]
    async fn one_copy_that_is_cut_off_is_one_alert_through_any_row_of_releases() {
        for minutes in [4, 6, 7, 8, 9, 10, 11, 12, 14, 16, 20] {
            let mut site = Site::new(|i| i != 0).await;
            for i in 1..4 * 60 * 4 {
                for copy in 0..3 {
                    if i > minutes * 4 && i % (minutes * 4) == copy * 4 {
                        site.replace(copy, copy != 0);
                    }
                }
                site.round().await;
            }
            site.said.sort();
            assert_eq!(site.said, ["prod human check DOWN: log in and sign up fail", "prod picture check DOWN: picture uploads fail"], "a release every {minutes} minutes");
        }
    }

    #[tokio::test(start_paused = true)]
    async fn an_outage_with_nobody_there_is_told_once_and_ends_once() {
        static AWAY: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
        let ask = || async { Some(!AWAY.load(std::sync::atomic::Ordering::SeqCst)) };
        let mut site = Site::new(|_| true).await;
        for (checks, task) in &mut site.copies {
            let own = checks.clone();
            task.abort();
            *task = tokio::spawn(async move { ask_ourselves(&own, ask, || async { None }).await });
        }
        for (away, minutes, said) in [(false, 60, 0), (true, 12, 1), (true, 300, 1), (false, 12, 2), (false, 300, 2)] {
            AWAY.store(away, std::sync::atomic::Ordering::SeqCst);
            for _ in 0..minutes * 4 {
                site.round().await;
            }
            assert_eq!(site.said.len(), said, "{:?}", site.said);
        }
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
