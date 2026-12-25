use std::collections::BTreeMap;
use std::future::Future;
use std::sync::{Arc, Mutex, PoisonError, Weak};
use std::time::Duration;

use axum::body::Bytes;
use axum::http::StatusCode;
use futures_util::future::{BoxFuture, FutureExt, Shared, WeakShared};
use tokio::sync::{AcquireError, OwnedSemaphorePermit, Semaphore, SemaphorePermit};
use tokio::task::JoinError;
use uuid::Uuid;

use crate::finish::while_here;
use crate::ApiError;

pub(crate) const AT_ONCE: usize = 2;
pub(crate) const WAITING_KB: usize = 128 * 1024;
const SMALL_ONLY_KB: usize = 8 * 1024;
const OWN_KB: usize = WAITING_KB / 2;
pub(crate) const SMALL_BYTES: usize = 1024 * 1024;
const LONGEST_WAIT: Duration = Duration::from_secs(60);
const ASIDE_WAIT: Duration = Duration::from_secs(10);
const BUSY: &str = "too many pictures right now, try again";
pub(crate) const TRY_AGAIN: &str = "try again";
const LOST: &str = "could not read the picture";

static UPLOADS: Line = Line::new(AT_ONCE, WAITING_KB, LONGEST_WAIT);

pub(crate) struct Line {
    what: &'static str,
    busy: &'static str,
    at_once: usize,
    running: Semaphore,
    big: Semaphore,
    aside: Semaphore,
    waiting_kb: Semaphore,
    waiting_big_kb: Semaphore,
    longest: Duration,
    senders: Mutex<BTreeMap<String, Weak<Sender>>>,
}

struct Sender {
    small: Arc<Semaphore>,
    big: Arc<Semaphore>,
    waiting_kb: Semaphore,
}

struct Own {
    _place: OwnedSemaphorePermit,
    _sender: Arc<Sender>,
}

pub(crate) struct Turn<'a> {
    _running: SemaphorePermit<'a>,
    _big: Option<SemaphorePermit<'a>>,
    _own: Option<Own>,
}

pub(crate) fn sender(account: Option<Uuid>, ip: &str) -> String {
    account.map_or_else(|| crate::ratelimit::counted_as(ip), |id| id.to_string())
}

pub(crate) async fn holding<T: Send + 'static>(place: impl Send + 'static, make: impl FnOnce() -> T + Send + 'static) -> Result<T, JoinError> {
    tokio::task::spawn_blocking(move || {
        let made = make();
        drop(place);
        made
    })
    .await
}

async fn encode<T: Send + 'static>(places: impl Send + 'static, body: Bytes, make: impl FnOnce(&[u8]) -> T + Send + 'static) -> Result<T, ApiError> {
    holding(places, move || {
        let made = make(&body);
        drop(body);
        made
    })
    .await
    .map_err(|_| ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, LOST))
}

fn is_big(body: &[u8]) -> bool {
    body.len() > SMALL_BYTES || crate::moderate::is_animated(body)
}

impl Sender {
    fn places(&self, big: bool) -> Arc<Semaphore> {
        Arc::clone(if big { &self.big } else { &self.small })
    }
}

impl Line {
    const fn new(at_once: usize, waiting_kb: usize, longest: Duration) -> Line {
        Line::with("picture", BUSY, at_once, (waiting_kb, waiting_kb), longest)
    }

    pub(crate) const fn of(what: &'static str) -> Line {
        Line::with(what, TRY_AGAIN, AT_ONCE, (WAITING_KB, WAITING_KB - SMALL_ONLY_KB), LONGEST_WAIT)
    }

    pub(crate) const fn patient(what: &'static str, longest: Duration) -> Line {
        Line::with(what, TRY_AGAIN, AT_ONCE, (WAITING_KB, WAITING_KB - SMALL_ONLY_KB), longest)
    }

    const fn with(what: &'static str, busy: &'static str, at_once: usize, (waiting_kb, waiting_big_kb): (usize, usize), longest: Duration) -> Line {
        Line {
            what,
            busy,
            at_once,
            running: Semaphore::const_new(at_once),
            big: Semaphore::const_new(at_once),
            aside: Semaphore::const_new(at_once),
            waiting_kb: Semaphore::const_new(waiting_kb),
            waiting_big_kb: Semaphore::const_new(waiting_big_kb),
            longest,
            senders: Mutex::new(BTreeMap::new()),
        }
    }

    fn busy(&self) -> ApiError {
        ApiError::new(StatusCode::SERVICE_UNAVAILABLE, self.busy)
    }

    fn sender(&self, who: &str) -> Arc<Sender> {
        let mut senders = self.senders.lock().unwrap_or_else(PoisonError::into_inner);
        if let Some(sender) = senders.get(who).and_then(Weak::upgrade) {
            return sender;
        }
        senders.retain(|_, sender| sender.strong_count() > 0);
        let places = || Arc::new(Semaphore::new(self.at_once));
        let sender = Arc::new(Sender { small: places(), big: places(), waiting_kb: Semaphore::new(OWN_KB) });
        senders.insert(who.to_owned(), Arc::downgrade(&sender));
        sender
    }

    fn free_now(&self, sender: Option<&Arc<Sender>>, big: bool) -> Option<Turn<'_>> {
        let own = match sender {
            Some(sender) => Some(Own { _place: sender.places(big).try_acquire_owned().ok()?, _sender: Arc::clone(sender) }),
            None => None,
        };
        let big = if big { Some(self.big.try_acquire().ok()?) } else { None };
        Some(Turn { _running: self.running.try_acquire().ok()?, _big: big, _own: own })
    }

    async fn next(&self, sender: Option<&Arc<Sender>>, big: bool) -> Result<Turn<'_>, AcquireError> {
        let own = match sender {
            Some(sender) => Some(Own { _place: sender.places(big).acquire_owned().await?, _sender: Arc::clone(sender) }),
            None => None,
        };
        let big = if big { Some(self.big.acquire().await?) } else { None };
        Ok(Turn { _running: self.running.acquire().await?, _big: big, _own: own })
    }

    async fn turn(&self, len: usize, big: bool) -> Result<Turn<'_>, ApiError> {
        self.turn_of(None, len, big).await
    }

    async fn turn_of(&self, sender: Option<Arc<Sender>>, len: usize, big: bool) -> Result<Turn<'_>, ApiError> {
        if let Some(turn) = self.free_now(sender.as_ref(), big) {
            return Ok(turn);
        }
        let what = self.what;
        let kb = u32::try_from(len.div_ceil(1024)).map_err(|_| self.busy())?;
        let _own = match sender.as_ref().map(|sender| sender.waiting_kb.try_acquire_many(kb)).transpose() {
            Ok(own) => own,
            Err(_) => {
                log::warn!("{what} upload refused: one sender has {OWN_KB} kb waiting at most");
                return Err(self.busy());
            }
        };
        let big_kb = if big { kb } else { 0 };
        let (Ok(_held_big), Ok(_held)) = (self.waiting_big_kb.try_acquire_many(big_kb), self.waiting_kb.try_acquire_many(kb)) else {
            log::warn!("{what} upload refused: {WAITING_KB} kb of {what}s are waiting already");
            return Err(self.busy());
        };
        match tokio::time::timeout(self.longest, self.next(sender.as_ref(), big)).await {
            Ok(Ok(turn)) => Ok(turn),
            _ => {
                log::warn!("{what} upload refused: waited {} s for its turn", self.longest.as_secs());
                Err(self.busy())
            }
        }
    }

    pub(crate) async fn place(&self, who: &str, len: usize) -> Result<Turn<'_>, ApiError> {
        while_here(self.turn_of(Some(self.sender(who)), len, len > SMALL_BYTES)).await.unwrap_or_else(|| Err(self.busy()))
    }

    async fn run<T: Send + 'static>(&'static self, body: Bytes, make: impl FnOnce(&[u8]) -> T + Send + 'static) -> Result<T, ApiError> {
        let turn = while_here(self.turn(body.len(), is_big(&body))).await.unwrap_or_else(|| Err(self.busy()))?;
        encode(turn, body, make).await
    }

    async fn run_aside<T: Send + 'static>(&'static self, body: Bytes, make: impl FnOnce(&[u8]) -> T + Send + 'static) -> Result<T, ApiError> {
        let places = async {
            let aside = self.aside.acquire().await.map_err(|_| self.busy())?;
            Ok((self.turn(body.len(), is_big(&body)).await?, aside))
        };
        let places = while_here(tokio::time::timeout(ASIDE_WAIT, places)).await.and_then(Result::ok).unwrap_or_else(|| Err(self.busy()))?;
        encode(places, body, make).await
    }
}

pub(crate) async fn run<T: Send + 'static>(body: Bytes, make: impl FnOnce(&[u8]) -> T + Send + 'static) -> Result<T, ApiError> {
    UPLOADS.run(body, make).await
}

pub(crate) async fn run_aside<T: Send + 'static>(body: Bytes, make: impl FnOnce(&[u8]) -> T + Send + 'static) -> Result<T, ApiError> {
    UPLOADS.run_aside(body, make).await
}

pub(crate) struct Together<T: Clone>(Mutex<BTreeMap<String, WeakShared<BoxFuture<'static, T>>>>);

impl<T: Clone> Together<T> {
    pub(crate) const fn new() -> Together<T> {
        Together(Mutex::new(BTreeMap::new()))
    }

    pub(crate) fn join<F: Future<Output = T> + Send + 'static>(&self, key: &str, make: impl FnOnce() -> F) -> Shared<BoxFuture<'static, T>> {
        let mut going = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        if let Some(job) = going.get(key).and_then(WeakShared::upgrade) {
            return job;
        }
        going.retain(|_, job| job.upgrade().is_some());
        let job = make().boxed().shared();
        if let Some(weak) = job.downgrade() {
            going.insert(key.to_owned(), weak);
        }
        job
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use std::sync::mpsc;

    use tokio::task::{yield_now, JoinHandle};

    const KB: usize = 1024;
    const BIG: usize = 2 * 1024 * KB;
    const SOON: Duration = Duration::from_secs(20);

    impl Line {
        pub(crate) async fn all_places(&self) -> SemaphorePermit<'_> {
            self.running.acquire_many(self.at_once as u32).await.unwrap()
        }
    }

    fn line(at_once: usize, waiting_kb: usize) -> &'static Line {
        Box::leak(Box::new(Line::new(at_once, waiting_kb, LONGEST_WAIT)))
    }

    fn sent(line: &'static Line, len: usize) -> (mpsc::Sender<()>, JoinHandle<Result<usize, StatusCode>>) {
        let (go, held) = mpsc::channel::<()>();
        let job = tokio::spawn(async move {
            line.run(Bytes::from(vec![7; len]), move |body| {
                let _ = held.recv();
                body.len()
            })
            .await
            .map_err(|e| e.status())
        });
        (go, job)
    }

    async fn all_places() -> SemaphorePermit<'static> {
        UPLOADS.all_places().await
    }

    pub(crate) async fn after_its_turn<T: Send + 'static>(job: impl Future<Output = T> + Send + 'static) -> T {
        let places = all_places().await;
        let mut job = tokio::spawn(job);
        let early = tokio::time::timeout(Duration::from_millis(700), &mut job).await;
        assert!(early.is_err(), "the picture was made without waiting for its turn");
        drop(places);
        job.await.unwrap()
    }

    async fn settle() {
        for _ in 0..20 {
            yield_now().await;
        }
    }

    #[tokio::test]
    async fn a_job_whose_caller_left_keeps_its_place_until_it_is_done() {
        let places: &'static Semaphore = Box::leak(Box::new(Semaphore::new(1)));
        let (go, held) = mpsc::channel::<()>();
        let (begun, started) = tokio::sync::oneshot::channel();
        let place = places.acquire().await.unwrap();
        let caller = tokio::spawn(holding(place, move || {
            let _ = begun.send(());
            held.recv().is_ok()
        }));
        started.await.unwrap();
        caller.abort();
        assert!(caller.await.unwrap_err().is_cancelled());
        assert_eq!(places.available_permits(), 0, "the job still runs");
        go.send(()).unwrap();
        let _next = tokio::time::timeout(SOON, places.acquire()).await.expect("the place comes back").unwrap();
    }

    #[tokio::test]
    async fn an_upload_whose_caller_left_gives_its_waiting_place_back() {
        use crate::finish::tests::{asked, served};
        let line = line(1, 10);
        let (go, first) = sent(line, KB);
        let upload = move |body: Bytes| async move { line.run(body, |body| body.len().to_string()).await };
        let app = axum::Router::new().route("/up", axum::routing::post(upload)).layer(axum::middleware::from_fn(crate::finish::writes));
        let addr = served(app).await;
        let until = |kb: usize| async move {
            while line.waiting_kb.available_permits() != kb || line.running.available_permits() != 0 {
                tokio::time::sleep(Duration::from_millis(5)).await;
            }
        };
        tokio::time::timeout(SOON, until(10)).await.expect("the first one runs");
        let caller = asked(addr, "POST /up", 4 * KB, &[7; 4 * KB]).await;
        tokio::time::timeout(SOON, until(6)).await.expect("the second one waits");
        drop(caller);
        tokio::time::timeout(SOON, until(10)).await.expect("its place comes back while the first one still runs");
        go.send(()).unwrap();
        assert_eq!(first.await.unwrap(), Ok(KB));
    }

    #[tokio::test]
    async fn a_waiting_upload_runs_when_a_place_frees_up() {
        let line = line(1, 10);
        let (first_go, first) = sent(line, KB);
        settle().await;
        let (second_go, second) = sent(line, 3 * KB);
        settle().await;
        assert_eq!(line.waiting_kb.available_permits(), 7);
        first_go.send(()).unwrap();
        second_go.send(()).unwrap();
        assert_eq!(first.await.unwrap(), Ok(KB));
        assert_eq!(second.await.unwrap(), Ok(3 * KB));
        assert_eq!((line.running.available_permits(), line.waiting_kb.available_permits()), (1, 10));
    }

    #[tokio::test]
    async fn a_visitor_who_leaves_the_line_frees_their_place() {
        let line = line(1, 10);
        let (first_go, first) = sent(line, KB);
        settle().await;
        let (_gone_go, gone) = sent(line, 9 * KB);
        settle().await;
        assert_eq!(line.waiting_kb.available_permits(), 1);
        gone.abort();
        assert!(gone.await.unwrap_err().is_cancelled());
        assert_eq!(line.waiting_kb.available_permits(), 10);
        let (last_go, last) = sent(line, 9 * KB);
        first_go.send(()).unwrap();
        last_go.send(()).unwrap();
        assert_eq!(first.await.unwrap(), Ok(KB));
        assert_eq!(last.await.unwrap(), Ok(9 * KB));
    }

    #[tokio::test]
    async fn a_picture_still_being_encoded_keeps_its_place_after_its_visitor_leaves() {
        let line = line(1, 10);
        let (go, job) = sent(line, KB);
        settle().await;
        job.abort();
        let _ = job.await;
        assert_eq!(line.running.available_permits(), 0);
        go.send(()).unwrap();
        let _freed = line.running.acquire().await.unwrap();
    }

    #[tokio::test]
    async fn an_upload_past_what_may_wait_in_memory_is_refused_at_once() {
        let line = line(1, 10);
        let (go, first) = sent(line, KB);
        settle().await;
        let (waiting_go, waiting) = sent(line, 8 * KB);
        settle().await;
        let (_, refused) = sent(line, 3 * KB);
        assert_eq!(refused.await.unwrap(), Err(StatusCode::SERVICE_UNAVAILABLE));
        go.send(()).unwrap();
        waiting_go.send(()).unwrap();
        assert_eq!(first.await.unwrap(), Ok(KB));
        assert_eq!(waiting.await.unwrap(), Ok(8 * KB));
    }

    #[tokio::test(start_paused = true)]
    async fn an_upload_waits_a_minute_at_most() {
        let line = line(1, 10);
        let turn = line.turn(KB, false).await.unwrap();
        let from = tokio::time::Instant::now();
        assert_eq!(line.turn(KB, false).await.err().unwrap().status(), StatusCode::SERVICE_UNAVAILABLE);
        assert_eq!(from.elapsed().as_secs(), LONGEST_WAIT.as_secs());
        assert_eq!(line.waiting_kb.available_permits(), 10);
        drop(turn);
        assert!(line.turn(KB, false).await.is_ok());
    }

    fn free(line: &Line) -> (usize, usize, usize) {
        (line.running.available_permits(), line.big.available_permits(), line.waiting_kb.available_permits())
    }

    #[tokio::test]
    async fn a_small_picture_sent_last_runs_before_the_big_ones_waiting() {
        let line = line(2, WAITING_KB);
        let mut big = Vec::new();
        for _ in 0..5 {
            big.push(sent(line, BIG));
            settle().await;
        }
        assert_eq!(line.running.available_permits(), 0);
        assert_eq!(line.waiting_kb.available_permits(), WAITING_KB - 3 * BIG / KB);
        let (small_go, small) = sent(line, KB);
        settle().await;
        assert_eq!(line.waiting_kb.available_permits(), WAITING_KB - 3 * BIG / KB - 1);
        small_go.send(()).unwrap();
        big[0].0.send(()).unwrap();
        let ran = tokio::time::timeout(SOON, small).await.expect("the small one waits behind the big ones");
        assert_eq!(ran.unwrap(), Ok(KB));
        for (go, job) in big {
            let _ = go.send(());
            assert_eq!(job.await.unwrap(), Ok(BIG));
        }
        assert_eq!(free(line), (2, 2, WAITING_KB));
    }

    #[tokio::test]
    async fn a_steady_run_of_small_ones_does_not_hold_back_a_big_one() {
        let line = line(1, WAITING_KB);
        let (first_go, first) = sent(line, BIG);
        settle().await;
        let (big_go, big) = sent(line, BIG);
        settle().await;
        let (small_go, small) = sent(line, KB);
        settle().await;
        first_go.send(()).unwrap();
        assert_eq!(first.await.unwrap(), Ok(BIG));
        settle().await;
        let mut later = Vec::new();
        for _ in 0..10 {
            later.push(sent(line, KB));
            settle().await;
        }
        small_go.send(()).unwrap();
        assert_eq!(small.await.unwrap(), Ok(KB));
        big_go.send(()).unwrap();
        let ran = tokio::time::timeout(SOON, big).await.expect("the big one waits behind small ones sent after it");
        assert_eq!(ran.unwrap(), Ok(BIG));
        for (go, job) in later {
            go.send(()).unwrap();
            assert_eq!(job.await.unwrap(), Ok(KB));
        }
        assert_eq!(free(line), (1, 1, WAITING_KB));
    }

    #[tokio::test]
    async fn a_visitor_who_leaves_at_either_step_frees_everything() {
        let line = line(1, WAITING_KB);
        for first_len in [BIG, KB] {
            let (first_go, first) = sent(line, first_len);
            settle().await;
            let (_gone_go, gone) = sent(line, BIG);
            settle().await;
            assert_eq!(free(line), (0, 0, WAITING_KB - BIG / KB));
            gone.abort();
            assert!(gone.await.unwrap_err().is_cancelled());
            assert_eq!(free(line), (0, usize::from(first_len == KB), WAITING_KB));
            first_go.send(()).unwrap();
            assert_eq!(first.await.unwrap(), Ok(first_len));
            assert_eq!(free(line), (1, 1, WAITING_KB));
        }
    }

    #[tokio::test(start_paused = true)]
    async fn a_big_upload_waits_a_minute_at_most_over_both_steps() {
        let line = line(1, WAITING_KB);
        let first = line.turn(BIG, true).await.unwrap();
        let from = tokio::time::Instant::now();
        assert_eq!(line.turn(BIG, true).await.err().unwrap().status(), StatusCode::SERVICE_UNAVAILABLE);
        assert_eq!(from.elapsed(), LONGEST_WAIT);
        assert_eq!(free(line), (0, 0, WAITING_KB));

        let from = tokio::time::Instant::now();
        let small = tokio::spawn(line.turn(KB, false));
        settle().await;
        let big = tokio::spawn(line.turn(BIG, true));
        tokio::time::sleep(LONGEST_WAIT * 2 / 3).await;
        drop(first);
        let small = small.await.unwrap().ok().unwrap();
        settle().await;
        assert_eq!(free(line), (0, 0, WAITING_KB - BIG / KB));
        assert_eq!(big.await.unwrap().err().unwrap().status(), StatusCode::SERVICE_UNAVAILABLE);
        assert_eq!(from.elapsed(), LONGEST_WAIT);
        assert_eq!(free(line), (0, 1, WAITING_KB));
        drop(small);
        assert_eq!(free(line), (1, 1, WAITING_KB));
    }

    #[tokio::test]
    async fn an_encoder_that_panics_frees_everything() {
        let line = line(1, WAITING_KB);
        let (go, first) = sent(line, BIG);
        settle().await;
        let broken = tokio::spawn(line.run(Bytes::from(vec![7; BIG]), |_| panic!("a broken encoder")));
        settle().await;
        assert_eq!(free(line), (0, 0, WAITING_KB - BIG / KB));
        go.send(()).unwrap();
        assert_eq!(first.await.unwrap(), Ok(BIG));
        let lost: Result<(), ApiError> = broken.await.unwrap();
        assert_eq!(lost.unwrap_err().status(), StatusCode::INTERNAL_SERVER_ERROR);
        assert_eq!(free(line), (1, 1, WAITING_KB));
    }

    async fn in_time<T>(job: JoinHandle<T>, late: &str) -> T {
        let from = std::time::Instant::now();
        while !job.is_finished() {
            assert!(from.elapsed() < Duration::from_secs(120), "{late}");
            std::thread::sleep(Duration::from_millis(1));
            yield_now().await;
        }
        job.await.unwrap()
    }

    #[tokio::test(start_paused = true)]
    async fn pictures_from_aside_never_take_more_than_two_places() {
        let line = line(2, WAITING_KB);
        let mut aside = Vec::new();
        for _ in 0..10 {
            let (go, held) = mpsc::channel::<()>();
            let job = tokio::spawn(line.run_aside(Bytes::from(vec![7; KB]), move |_| held.recv().is_ok()));
            aside.push((go, job));
            settle().await;
        }
        assert_eq!((line.aside.available_permits(), free(line)), (0, (0, 2, WAITING_KB)));
        let (small_go, small) = sent(line, KB);
        settle().await;
        assert_eq!(line.waiting_kb.available_permits(), WAITING_KB - 1);
        small_go.send(()).unwrap();
        aside[0].0.send(()).unwrap();
        assert_eq!(in_time(small, "an upload waits behind all the pictures from aside").await, Ok(KB));
        for (_, job) in aside.split_off(5) {
            job.abort();
            assert!(job.await.unwrap_err().is_cancelled());
        }
        for (go, job) in aside {
            let _ = go.send(());
            assert!(in_time(job, "a picture from aside never gets its place").await.unwrap());
        }
        assert_eq!((line.aside.available_permits(), free(line)), (2, (2, 2, WAITING_KB)));
    }

    #[tokio::test(start_paused = true)]
    async fn a_picture_from_aside_gives_up_after_ten_seconds() {
        let line = line(1, WAITING_KB);
        let turn = line.turn(KB, false).await.unwrap();
        let from = tokio::time::Instant::now();
        let (next, after) = tokio::join!(line.run_aside(Bytes::from_static(b"a"), |_| ()), line.run_aside(Bytes::from_static(b"b"), |_| ()));
        for refused in [next, after] {
            assert_eq!(refused.unwrap_err().status(), StatusCode::SERVICE_UNAVAILABLE);
        }
        assert_eq!(from.elapsed(), ASIDE_WAIT);
        drop(turn);
        assert_eq!((line.aside.available_permits(), free(line)), (1, (1, 1, WAITING_KB)));
    }

    #[tokio::test]
    async fn those_who_ask_for_one_thing_together_share_the_work() {
        static GOING: Together<usize> = Together::new();
        static MADE: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
        let go = std::sync::Arc::new(tokio::sync::Notify::new());
        let ask = |key: &'static str| {
            let go = go.clone();
            tokio::spawn(GOING.join(key, || async move {
                go.notified().await;
                MADE.fetch_add(1, std::sync::atomic::Ordering::SeqCst) + 1
            }))
        };
        let mut asks: Vec<_> = (0..20).map(|_| ask("one")).collect();
        settle().await;
        let first = asks.remove(0);
        first.abort();
        assert!(first.await.unwrap_err().is_cancelled());
        go.notify_one();
        for job in asks {
            assert_eq!(tokio::time::timeout(SOON, job).await.expect("the first one left and the rest still wait").unwrap(), 1);
        }
        let again = ask("one");
        settle().await;
        go.notify_one();
        assert_eq!(again.await.unwrap(), 2);
    }

    #[tokio::test]
    async fn work_nobody_waits_for_anymore_is_dropped() {
        static GOING: Together<()> = Together::new();
        let line = line(1, WAITING_KB);
        let turn = line.turn(KB, false).await.unwrap();
        let asks: Vec<_> = (0..3)
            .map(|_| {
                tokio::spawn(GOING.join("gone", || async move {
                    let _ = line.run_aside(Bytes::from(vec![7; KB]), |_| ()).await;
                }))
            })
            .collect();
        settle().await;
        assert_eq!((line.aside.available_permits(), line.waiting_kb.available_permits()), (0, WAITING_KB - 1));
        for job in asks {
            job.abort();
            let _ = job.await;
        }
        assert_eq!((line.aside.available_permits(), line.waiting_kb.available_permits()), (1, WAITING_KB));
        drop(turn);
    }

    #[test]
    fn a_still_of_a_megabyte_is_small_and_any_animation_is_big() {
        assert!(!is_big(&vec![7; SMALL_BYTES]));
        assert!(is_big(&vec![7; SMALL_BYTES + 1]));
        assert!(is_big(b"RIFF\0\0\0\0WEBPVP8X\x0A\0\0\0\x02\0\0\0\0\0\0\0\0\0"));
    }

    const MB: usize = 1024 * KB;
    const FILE: usize = 24 * MB;

    fn files() -> &'static Line {
        Box::leak(Box::new(Line::of("file")))
    }

    fn asks(line: &'static Line, who: &str, len: usize) -> JoinHandle<Result<Turn<'static>, StatusCode>> {
        let who = who.to_owned();
        tokio::spawn(async move { line.place(&who, len).await.map_err(|e| e.status()) })
    }

    async fn had<T>(job: JoinHandle<Result<T, StatusCode>>) -> Result<T, StatusCode> {
        tokio::time::timeout(SOON, job).await.expect("an answer in time").unwrap()
    }

    async fn all_run(jobs: impl Iterator<Item = JoinHandle<Result<Turn<'static>, StatusCode>>>) {
        futures_util::future::join_all(jobs.map(|job| async { drop(had(job).await.unwrap()) })).await;
    }

    #[tokio::test]
    async fn each_sender_has_a_share_of_the_line() {
        let line = files();
        let running = [had(asks(line, "one", FILE)).await.unwrap(), had(asks(line, "one", FILE)).await.unwrap()];
        let waiting = [asks(line, "one", FILE), asks(line, "one", FILE)];
        settle().await;
        assert_eq!(had(asks(line, "one", FILE)).await.err(), Some(StatusCode::SERVICE_UNAVAILABLE), "a fifth big file of one sender");
        let other = asks(line, "other", FILE);
        settle().await;
        assert!(!other.is_finished(), "somebody else still gets in line");
        drop(running);
        all_run(waiting.into_iter().chain([other])).await;
        assert_eq!(free(line), (2, 2, WAITING_KB));
    }

    #[tokio::test]
    async fn somebody_else_goes_before_a_senders_next_file() {
        let line: &'static Line = Box::leak(Box::new(Line::with("file", TRY_AGAIN, 1, (WAITING_KB, WAITING_KB), LONGEST_WAIT)));
        for len in [FILE, KB] {
            let first = had(asks(line, "one", len)).await.unwrap();
            let next = asks(line, "one", len);
            settle().await;
            let other = asks(line, "other", len);
            settle().await;
            drop(first);
            let other = had(other).await.unwrap();
            settle().await;
            assert!(!next.is_finished(), "the next one waits behind somebody else");
            drop(other);
            drop(had(next).await.unwrap());
        }
    }

    #[tokio::test]
    async fn big_files_leave_room_for_small_ones() {
        let line = files();
        let held = line.all_places().await;
        let big: Vec<_> = (0..5).map(|n| asks(line, &format!("big{n}"), FILE)).collect();
        settle().await;
        assert!(big.iter().all(|job| !job.is_finished()), "five big files wait");
        assert_eq!(had(asks(line, "late", FILE)).await.err(), Some(StatusCode::SERVICE_UNAVAILABLE));
        let small: Vec<_> = (0..8).map(|n| asks(line, &format!("small{n}"), MB)).collect();
        settle().await;
        assert!(small.iter().all(|job| !job.is_finished()), "small ones still get in line");
        drop(held);
        all_run(small.into_iter().chain(big)).await;
        assert_eq!((free(line), line.waiting_big_kb.available_permits()), ((2, 2, WAITING_KB), WAITING_KB - SMALL_ONLY_KB));
    }

    #[tokio::test]
    async fn a_sender_who_leaves_frees_what_waits_and_not_what_runs() {
        let line = files();
        let running = [had(asks(line, "one", FILE)).await.unwrap(), had(asks(line, "one", FILE)).await.unwrap()];
        let gone = [asks(line, "one", FILE), asks(line, "one", FILE)];
        settle().await;
        assert_eq!(free(line), (0, 0, WAITING_KB - 2 * FILE / KB));
        for job in gone {
            job.abort();
            assert!(job.await.is_err_and(|e| e.is_cancelled()));
        }
        assert_eq!((free(line), line.waiting_big_kb.available_permits()), ((0, 0, WAITING_KB), WAITING_KB - SMALL_ONLY_KB));
        let sender = line.sender("one");
        assert_eq!((sender.big.available_permits(), sender.waiting_kb.available_permits()), (0, OWN_KB), "its jobs still run");
        drop((sender, running));
        assert_eq!(line.sender("one").big.available_permits(), 2);
        let _other = line.sender("other");
        assert_eq!(line.senders.lock().unwrap().len(), 1, "a sender with nothing in line is forgotten");
    }

    #[tokio::test(start_paused = true)]
    async fn a_file_waits_a_minute_at_most() {
        let line = files();
        let held = line.all_places().await;
        let from = tokio::time::Instant::now();
        let late = line.place("one", FILE).await.err().unwrap();
        assert_eq!((late.status(), from.elapsed()), (StatusCode::SERVICE_UNAVAILABLE, LONGEST_WAIT));
        drop(held);
        assert!(line.place("one", FILE).await.is_ok());
    }

    #[test]
    fn a_sender_is_an_account_or_a_home_address() {
        let id = Uuid::from_u128(7);
        assert_eq!(sender(Some(id), "203.0.113.9"), id.to_string());
        assert_eq!(sender(None, "203.0.113.9"), "203.0.113.9");
        assert_eq!(sender(None, "2001:db8:1:2::3"), sender(None, "2001:db8:1:2:9::4"));
    }

    #[test]
    fn two_of_the_biggest_files_of_one_sender_fit_in_the_line() {
        const { assert!(2 * crate::board_files::MAX_BYTES <= OWN_KB * KB) };
    }

    #[test]
    fn ten_of_the_biggest_pictures_fit_in_the_line() {
        const { assert!(10 * crate::chat_images::MAX_SOURCE_BYTES <= WAITING_KB * KB) };
    }
}
