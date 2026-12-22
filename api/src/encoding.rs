use std::time::Duration;

use axum::body::Bytes;
use axum::http::StatusCode;
use tokio::sync::{AcquireError, Semaphore, SemaphorePermit};

use crate::ApiError;

const AT_ONCE: usize = 2;
const WAITING_KB: usize = 128 * 1024;
const SMALL_BYTES: usize = 1024 * 1024;
const LONGEST_WAIT: Duration = Duration::from_secs(60);
const BUSY: &str = "too many pictures right now, try again";
const LOST: &str = "could not read the picture";

static UPLOADS: Line = Line::new(AT_ONCE, WAITING_KB, LONGEST_WAIT);

struct Line {
    running: Semaphore,
    big: Semaphore,
    waiting_kb: Semaphore,
    longest: Duration,
}

struct Turn<'a> {
    _running: SemaphorePermit<'a>,
    _big: Option<SemaphorePermit<'a>>,
}

fn is_big(body: &[u8]) -> bool {
    body.len() > SMALL_BYTES || crate::moderate::is_animated(body)
}

impl Line {
    const fn new(at_once: usize, waiting_kb: usize, longest: Duration) -> Line {
        Line { running: Semaphore::const_new(at_once), big: Semaphore::const_new(at_once), waiting_kb: Semaphore::const_new(waiting_kb), longest }
    }

    fn free_now(&self, big: bool) -> Option<Turn<'_>> {
        let big = if big { Some(self.big.try_acquire().ok()?) } else { None };
        Some(Turn { _running: self.running.try_acquire().ok()?, _big: big })
    }

    async fn next(&self, big: bool) -> Result<Turn<'_>, AcquireError> {
        let big = if big { Some(self.big.acquire().await?) } else { None };
        Ok(Turn { _running: self.running.acquire().await?, _big: big })
    }

    async fn turn(&self, len: usize, big: bool) -> Result<Turn<'_>, ApiError> {
        if let Some(turn) = self.free_now(big) {
            return Ok(turn);
        }
        let busy = || ApiError::new(StatusCode::SERVICE_UNAVAILABLE, BUSY);
        let kb = u32::try_from(len.div_ceil(1024)).map_err(|_| busy())?;
        let Ok(_held) = self.waiting_kb.try_acquire_many(kb) else {
            log::warn!("picture upload refused: {WAITING_KB} kb of pictures are waiting already");
            return Err(busy());
        };
        match tokio::time::timeout(self.longest, self.next(big)).await {
            Ok(Ok(turn)) => Ok(turn),
            _ => {
                log::warn!("picture upload refused: waited {} s for its turn", self.longest.as_secs());
                Err(busy())
            }
        }
    }

    async fn run<T: Send + 'static>(&'static self, body: Bytes, make: impl FnOnce(&[u8]) -> T + Send + 'static) -> Result<T, ApiError> {
        let turn = self.turn(body.len(), is_big(&body)).await?;
        tokio::task::spawn_blocking(move || {
            let made = make(&body);
            drop(body);
            drop(turn);
            made
        })
        .await
        .map_err(|_| ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, LOST))
    }
}

pub(crate) async fn run<T: Send + 'static>(body: Bytes, make: impl FnOnce(&[u8]) -> T + Send + 'static) -> Result<T, ApiError> {
    UPLOADS.run(body, make).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc;

    use tokio::task::{yield_now, JoinHandle};

    const KB: usize = 1024;
    const BIG: usize = 2 * 1024 * KB;
    const SOON: Duration = Duration::from_secs(20);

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

    async fn settle() {
        for _ in 0..20 {
            yield_now().await;
        }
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

    #[test]
    fn a_still_of_a_megabyte_is_small_and_any_animation_is_big() {
        assert!(!is_big(&vec![7; SMALL_BYTES]));
        assert!(is_big(&vec![7; SMALL_BYTES + 1]));
        assert!(is_big(b"RIFF\0\0\0\0WEBPVP8X\x0A\0\0\0\x02\0\0\0\0\0\0\0\0\0"));
    }

    #[test]
    fn ten_of_the_biggest_pictures_fit_in_the_line() {
        const { assert!(10 * crate::chat_images::MAX_SOURCE_BYTES <= WAITING_KB * KB) };
    }
}
