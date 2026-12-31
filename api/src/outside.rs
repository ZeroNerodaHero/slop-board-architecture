use std::future::Future;
use std::sync::Mutex;
use std::time::Duration;

use chrono::{DateTime, Utc};
use rand::Rng;
use serde::{Deserialize, Serialize};
use tokio::time::Instant;

use crate::monitor_checks::{OUTSIDE_FAILED, OUTSIDE_FRESH};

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
    fn add(&mut self, works: bool, at: DateTime<Utc>) {
        self.working = Some(works);
        if works {
            self.failed_in_a_row = 0;
        } else {
            self.failed_in_a_row = self.failed_in_a_row.saturating_add(1);
            self.last_failed_at = Some(at);
        }
    }
}

#[derive(Default)]
struct Kept {
    count: Count,
    visitor_at: Option<Instant>,
    visitors: Count,
    own_failed_at: Option<DateTime<Utc>>,
    own_ends_visitors: bool,
}

#[derive(Default)]
pub(crate) struct Check(Mutex<Kept>);

impl Check {
    fn kept(&self) -> std::sync::MutexGuard<'_, Kept> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub(crate) fn heard(&self, works: Option<bool>) {
        let Some(works) = works else { return };
        let (mut kept, now) = (self.kept(), clock());
        kept.visitor_at = Some(Instant::now());
        kept.visitors.add(works, now);
        kept.count.add(works, now);
        if works {
            kept.count.last_failed_at = kept.visitors.last_failed_at.max(kept.own_failed_at);
        }
    }

    fn heard_own(&self, works: Option<bool>, asked: Instant) {
        let Some(works) = works else { return };
        let (mut kept, now) = (self.kept(), clock());
        if kept.visitor_at.is_some_and(|at| at >= asked) {
            return;
        }
        if !works {
            kept.own_failed_at = Some(now);
        }
        if works && kept.own_ends_visitors {
            kept.visitors.add(true, now);
        }
        let visitors = kept.visitors.clone();
        if works && visitors.failed_in_a_row > 0 {
            kept.count = visitors;
            return;
        }
        kept.count.add(works, now);
        let own_failed = kept.count.failed_in_a_row.saturating_sub(visitors.failed_in_a_row);
        let old = visitors.failed_in_a_row > 0 && visitors.last_failed_at.is_some_and(|at| now - at >= OUTSIDE_FRESH);
        if old && own_failed < OUTSIDE_FAILED {
            kept.count.last_failed_at = visitors.last_failed_at;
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
        let human = Check(Mutex::new(Kept { own_ends_visitors: true, ..Kept::default() }));
        Checks { since: clock(), picture: Check::default(), human }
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

    fn down(picture: bool) -> &'static str {
        if picture { "prod picture check DOWN: picture uploads fail" } else { "prod human check DOWN: log in and sign up fail" }
    }

    fn check(checks: &Checks, picture: bool) -> &Check {
        if picture { &checks.picture } else { &checks.human }
    }

    impl Site {
        async fn asking(picture: bool, ask: impl Fn(usize) -> bool + Clone + Send + Sync + 'static) -> Site {
            let mut site = Site::new(|_| true).await;
            for (i, (checks, task)) in site.copies.iter_mut().enumerate() {
                let (own, ask) = (checks.clone(), ask.clone());
                task.abort();
                *task = tokio::spawn(async move {
                    let asked = || async { Some(ask(i)) };
                    let fine = || async { Some(true) };
                    if picture { ask_ourselves(&own, asked, fine).await } else { ask_ourselves(&own, fine, asked).await }
                });
            }
            site.minutes(60).await;
            site
        }

        async fn minutes(&mut self, minutes: usize) {
            for _ in 0..minutes * 4 {
                self.round().await;
            }
        }

        fn refuse(&self, copy: usize, picture: bool) {
            check(&self.copies[copy].0, picture).heard(Some(false));
        }

        fn working(&self, picture: bool) -> Vec<Option<bool>> {
            self.copies.iter().map(|(checks, _)| check(checks, picture).read().working).collect()
        }
    }

    async fn an_outage_that_refused(copies: [usize; 3], picture: bool) -> Site {
        use std::sync::atomic::{AtomicBool, Ordering::SeqCst};
        let away = std::sync::Arc::new(AtomicBool::new(false));
        let service = away.clone();
        let mut site = Site::asking(picture, move |_| !service.load(SeqCst)).await;
        assert!(site.said.is_empty(), "{:?}", site.said);
        away.store(true, SeqCst);
        site.minutes(5).await;
        for copy in copies {
            site.refuse(copy, picture);
            site.minutes(1).await;
        }
        site.minutes(22).await;
        assert_eq!(site.said, [down(picture)], "refused on {copies:?}");
        away.store(false, SeqCst);
        site.minutes(12 * 60).await;
        site
    }

    fn told_once_and_ended_once(site: &Site, picture: bool) {
        assert_eq!(site.said.len(), 2, "{:?}", site.said);
        assert!(site.said[1].contains(" check UP after "), "{:?}", site.said);
        assert_eq!(site.working(picture), [Some(true); 3]);
    }

    #[tokio::test(start_paused = true)]
    async fn an_outage_of_the_human_check_that_refused_visitors_on_one_copy_ends_with_nobody_there() {
        told_once_and_ended_once(&an_outage_that_refused([0, 0, 0], false).await, false);
    }

    #[tokio::test(start_paused = true)]
    async fn an_outage_of_the_human_check_that_refused_visitors_on_every_copy_ends_with_nobody_there() {
        told_once_and_ended_once(&an_outage_that_refused([0, 1, 2], false).await, false);
    }

    #[tokio::test(start_paused = true)]
    async fn an_outage_of_the_picture_check_that_refused_visitors_ends_when_a_picture_gets_through() {
        for copies in [[0, 0, 0], [0, 1, 2]] {
            let mut site = an_outage_that_refused(copies, true).await;
            assert_eq!(site.said, [down(true)], "a word that passes says nothing about pictures, refused on {copies:?}");
            assert!(copies.iter().all(|copy| site.working(true)[*copy] == Some(false)));
            (0..3).for_each(|copy| site.copies[copy].0.picture.heard(Some(true)));
            site.minutes(5).await;
            told_once_and_ended_once(&site, true);
        }
    }

    async fn two_refusals_and_then_slow_own_answers(minutes: usize, slow: &[usize], picture: bool) -> Vec<String> {
        use std::sync::atomic::{AtomicUsize, Ordering::SeqCst};
        let next = std::sync::Arc::new(AtomicUsize::new(usize::MAX));
        let late = next.clone();
        let mut site = Site::asking(picture, move |copy| late.compare_exchange(copy, usize::MAX, SeqCst, SeqCst).is_err()).await;
        site.refuse(0, picture);
        site.refuse(0, picture);
        site.minutes(minutes).await;
        assert!(site.said.is_empty(), "{:?}", site.said);
        for copy in slow {
            next.store(*copy, SeqCst);
            site.minutes(20).await;
            assert_eq!(next.load(SeqCst), usize::MAX, "copy {copy} had its slow answer");
        }
        site.minutes(60).await;
        site.said
    }

    #[tokio::test(start_paused = true)]
    async fn a_slow_own_answer_of_the_human_check_makes_no_alert_of_old_refusals() {
        for minutes in [61, 5 * 60] {
            assert!(two_refusals_and_then_slow_own_answers(minutes, &[0], false).await.is_empty(), "{minutes} minutes");
        }
    }

    #[tokio::test(start_paused = true)]
    async fn a_slow_own_answer_of_the_picture_check_makes_no_alert_of_old_refusals() {
        for minutes in [61, 5 * 60] {
            for slow in [&[0][..], &[0, 1, 0, 2, 0, 0]] {
                assert!(two_refusals_and_then_slow_own_answers(minutes, slow, true).await.is_empty(), "{minutes} minutes, slow on {slow:?}");
            }
        }
    }

    #[tokio::test(start_paused = true)]
    async fn fresh_refusals_and_an_own_failure_add_up_to_an_alert() {
        for picture in [true, false] {
            assert_eq!(two_refusals_and_then_slow_own_answers(1, &[0], picture).await[0], down(picture));
        }
    }

    #[tokio::test(start_paused = true)]
    async fn a_row_with_old_refusals_keeps_their_time_until_the_own_failures_alone_are_an_alert() {
        let checks = Checks::default();
        let own = |works| checks.picture.ask_if_quiet(async move { Some(works) });
        let told = || checks.told().picture;
        checks.picture.heard(Some(false));
        checks.picture.heard(Some(false));
        let refused = told();
        tokio::time::sleep(59 * MINUTE).await;
        own(false).await;
        assert_eq!((says(told()), told().last_failed_at), ((Some(false), 3), Some(clock())), "the refusals are still fresh");
        own(true).await;
        assert_eq!(told(), refused);
        tokio::time::sleep(MINUTE).await;
        for (failed, at) in [(3, refused.last_failed_at), (4, refused.last_failed_at), (5, Some(clock())), (6, Some(clock()))] {
            own(false).await;
            assert_eq!((says(told()), told().last_failed_at), ((Some(false), failed), at), "the refusals are an hour old");
        }
        let latest = told().last_failed_at;
        own(true).await;
        assert_eq!(told(), refused);
        own(false).await;
        checks.picture.heard(Some(true));
        assert_eq!(told(), Count { working: Some(true), failed_in_a_row: 0, last_failed_at: latest }, "over, and it last failed when the api itself did");
        tokio::time::sleep(120 * MINUTE).await;
        own(false).await;
        assert_eq!((says(told()), told().last_failed_at), ((Some(false), 1), Some(clock())), "refusals that are over hold nothing back");
    }

    #[tokio::test(start_paused = true)]
    async fn a_picture_fault_stays_one_alert_through_slow_own_answers_and_releases_of_other_copies() {
        use std::sync::atomic::{AtomicBool, Ordering::SeqCst};
        let slow: std::sync::Arc<[AtomicBool; 3]> = Default::default();
        let next = slow.clone();
        let mut site = Site::asking(true, move |copy| !next[copy].swap(false, SeqCst)).await;
        for _ in 0..3 {
            site.refuse(0, true);
        }
        site.minutes(90).await;
        for _ in 0..12 {
            slow[0].store(true, SeqCst);
            slow[1].store(true, SeqCst);
            site.minutes(25).await;
        }
        for _ in 0..12 {
            slow[0].store(true, SeqCst);
            while slow[0].load(SeqCst) {
                site.round().await;
            }
            site.replace(2, true);
            site.minutes(25).await;
        }
        assert_eq!(site.said, [down(true)]);
    }

    #[tokio::test(start_paused = true)]
    async fn a_new_outage_is_told_with_nobody_there_although_every_copy_holds_old_refusals() {
        use std::sync::atomic::{AtomicBool, Ordering::SeqCst};
        for picture in [true, false] {
            let away = std::sync::Arc::new(AtomicBool::new(false));
            let service = away.clone();
            let mut site = Site::asking(picture, move |_| !service.load(SeqCst)).await;
            for copy in 0..3 {
                site.refuse(copy, picture);
                site.minutes(61).await;
            }
            assert!(site.said.is_empty(), "{:?}", site.said);
            away.store(true, SeqCst);
            site.minutes(35).await;
            assert_eq!(site.said, [down(picture)]);
            site.minutes(300).await;
            assert_eq!(site.said, [down(picture)]);
        }
    }

    #[tokio::test(start_paused = true)]
    async fn pictures_that_fail_are_one_alert_when_an_own_answer_is_slow_now_and_then() {
        use std::sync::atomic::{AtomicUsize, Ordering::SeqCst};
        for minutes in [15, 50, 67] {
            let asks = std::sync::Arc::new(AtomicUsize::new(0));
            let mut site = Site::asking(true, move |_| asks.fetch_add(1, SeqCst) % 19 != 18).await;
            (0..3).for_each(|copy| site.refuse(copy, true));
            for i in 0..24 * 60 / minutes {
                site.refuse(i % 3, true);
                site.minutes(minutes).await;
            }
            assert_eq!(site.said, [down(true)], "an upload every {minutes} minutes");
        }
    }
}
