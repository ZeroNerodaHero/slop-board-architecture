use std::time::Duration;

use axum::body::Bytes;
use axum::http::StatusCode;
use tokio::sync::{Semaphore, SemaphorePermit};

use crate::ApiError;

const AT_ONCE: usize = 2;
const WAITING_KB: usize = 128 * 1024;
const LONGEST_WAIT: Duration = Duration::from_secs(60);
const BUSY: &str = "too many pictures right now, try again";
const LOST: &str = "could not read the picture";

static UPLOADS: Line = Line::new(AT_ONCE, WAITING_KB, LONGEST_WAIT);

struct Line {
    running: Semaphore,
    waiting_kb: Semaphore,
    longest: Duration,
}

impl Line {
    const fn new(at_once: usize, waiting_kb: usize, longest: Duration) -> Line {
        Line { running: Semaphore::const_new(at_once), waiting_kb: Semaphore::const_new(waiting_kb), longest }
    }

    async fn turn(&self, len: usize) -> Result<SemaphorePermit<'_>, ApiError> {
        if let Ok(turn) = self.running.try_acquire() {
            return Ok(turn);
        }
        let busy = || ApiError::new(StatusCode::SERVICE_UNAVAILABLE, BUSY);
        let kb = u32::try_from(len.div_ceil(1024)).map_err(|_| busy())?;
        let Ok(_held) = self.waiting_kb.try_acquire_many(kb) else {
            log::warn!("picture upload refused: {WAITING_KB} kb of pictures are waiting already");
            return Err(busy());
        };
        match tokio::time::timeout(self.longest, self.running.acquire()).await {
            Ok(Ok(turn)) => Ok(turn),
            _ => {
                log::warn!("picture upload refused: waited {} s for its turn", self.longest.as_secs());
                Err(busy())
            }
        }
    }

    async fn run<T: Send + 'static>(&'static self, body: Bytes, make: impl FnOnce(&[u8]) -> T + Send + 'static) -> Result<T, ApiError> {
        let turn = self.turn(body.len()).await?;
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
        let turn = line.turn(KB).await.unwrap();
        let from = tokio::time::Instant::now();
        assert_eq!(line.turn(KB).await.unwrap_err().status(), StatusCode::SERVICE_UNAVAILABLE);
        assert_eq!(from.elapsed().as_secs(), LONGEST_WAIT.as_secs());
        assert_eq!(line.waiting_kb.available_permits(), 10);
        drop(turn);
        assert!(line.turn(KB).await.is_ok());
    }

    #[test]
    fn ten_of_the_biggest_pictures_fit_in_the_line() {
        const { assert!(10 * crate::chat_images::MAX_SOURCE_BYTES <= WAITING_KB * KB) };
    }
}
