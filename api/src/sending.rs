use std::io;
use std::pin::Pin;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::task::{Context, Poll, Waker};
use std::time::Duration;

use axum::body::{Bytes, HttpBody};
use http_body::{Frame, SizeHint};
use reqwest::{Body, RequestBuilder, Response};
use tokio::sync::{oneshot, watch};

const PIECE: usize = 64 * 1024;
const ON_THE_WAY: usize = 4 * PIECE;
const LAST: usize = 4 * 1024;
const LONGER: Duration = Duration::from_secs(5);

struct Whole {
    file: Bytes,
    _here: watch::Sender<()>,
}

struct Left {
    file: Bytes,
    on_the_way: usize,
    ended: bool,
    next: Option<Waker>,
}

struct Line(Mutex<Left>);

struct Piece {
    bytes: Bytes,
    line: Arc<Line>,
}

struct Pieces(Arc<Line>);

pub(crate) struct Sending {
    line: Arc<Line>,
    stop: Option<oneshot::Sender<()>>,
    gone: watch::Receiver<()>,
}

impl AsRef<[u8]> for Whole {
    fn as_ref(&self) -> &[u8] {
        &self.file
    }
}

impl AsRef<[u8]> for Piece {
    fn as_ref(&self) -> &[u8] {
        &self.bytes
    }
}

impl Drop for Piece {
    fn drop(&mut self) {
        let mut left = self.line.left();
        left.on_the_way -= self.bytes.len();
        let next = left.next.take();
        drop(left);
        if let Some(next) = next {
            next.wake();
        }
    }
}

impl Line {
    fn left(&self) -> MutexGuard<'_, Left> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn end(&self) {
        let mut left = self.left();
        left.ended = true;
        let (file, next) = (std::mem::take(&mut left.file), left.next.take());
        drop(left);
        drop(file);
        if let Some(next) = next {
            next.wake();
        }
    }
}

impl HttpBody for Pieces {
    type Data = Bytes;
    type Error = io::Error;

    fn poll_frame(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Option<io::Result<Frame<Bytes>>>> {
        let mut left = self.0.left();
        if left.ended {
            return Poll::Ready(Some(Err(io::Error::other("the upload has ended"))));
        }
        if left.file.is_empty() {
            return Poll::Ready(None);
        }
        let last = left.file.len() <= LAST;
        if left.on_the_way >= if last { 1 } else { ON_THE_WAY } {
            left.next = Some(cx.waker().clone());
            return Poll::Pending;
        }
        if last {
            let bytes = Bytes::copy_from_slice(&std::mem::take(&mut left.file));
            return Poll::Ready(Some(Ok(Frame::data(bytes))));
        }
        let len = PIECE.min(left.file.len() - LAST);
        let bytes = left.file.split_to(len);
        left.on_the_way += len;
        Poll::Ready(Some(Ok(Frame::data(Bytes::from_owner(Piece { bytes, line: Arc::clone(&self.0) })))))
    }

    fn is_end_stream(&self) -> bool {
        let left = self.0.left();
        left.file.is_empty() && !left.ended
    }

    fn size_hint(&self) -> SizeHint {
        SizeHint::with_exact(self.0.left().file.len() as u64)
    }
}

impl Sending {
    pub(crate) async fn ask(file: &Bytes, req: RequestBuilder, within: Duration) -> (Sending, Option<reqwest::Result<Response>>) {
        let (here, gone) = watch::channel(());
        let (stop, stopped) = oneshot::channel();
        let file = Bytes::from_owner(Whole { file: file.clone(), _here: here });
        let line = Arc::new(Line(Mutex::new(Left { file, on_the_way: 0, ended: false, next: None })));
        let req = req.timeout(within + LONGER).body(Body::wrap(Pieces(Arc::clone(&line))));
        let mut last = gone.clone();
        let sending = Sending { line, stop: Some(stop), gone };
        let asked = tokio::spawn(async move {
            let ended = async {
                let _ = stopped.await;
                let _ = last.changed().await;
            };
            tokio::select! {
                biased;
                res = req.send() => Some(res),
                () = ended => None,
            }
        });
        let res = tokio::time::timeout(within, asked).await;
        (sending, res.ok().and_then(Result::ok).flatten())
    }

    fn stop(&mut self) {
        self.line.end();
        drop(self.stop.take());
    }

    pub(crate) async fn end(mut self) {
        self.stop();
        let _ = tokio::time::timeout(LONGER, self.gone.changed()).await;
    }
}

impl Drop for Sending {
    fn drop(&mut self) {
        self.stop();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::SocketAddr;

    use axum::extract::{ConnectInfo, Request};
    use axum::Router;
    use futures_util::task::noop_waker_ref;

    fn pieces(file: &Bytes) -> Pieces {
        Pieces(Arc::new(Line(Mutex::new(Left { file: file.clone(), on_the_way: 0, ended: false, next: None }))))
    }

    fn next(pieces: &mut Pieces) -> Poll<Option<io::Result<Bytes>>> {
        let polled = Pin::new(pieces).poll_frame(&mut Context::from_waker(noop_waker_ref()));
        polled.map_ok(|frame| frame.into_data().unwrap())
    }

    #[test]
    fn a_few_pieces_are_on_their_way_and_they_are_the_file_itself() {
        let file = Bytes::from((0..PIECE * 6).map(|n| n as u8).collect::<Vec<_>>());
        let mut sent = pieces(&file);
        let mut on_the_way = Vec::new();
        while let Poll::Ready(Some(Ok(piece))) = next(&mut sent) {
            assert!(file.as_ptr_range().contains(&piece.as_ptr()), "not a copy");
            on_the_way.push(piece);
        }
        assert_eq!(on_the_way.concat(), file[..ON_THE_WAY]);
        assert_eq!(sent.size_hint().exact(), Some((file.len() - ON_THE_WAY) as u64));
        drop(on_the_way.remove(0));
        assert!(matches!(next(&mut sent), Poll::Ready(Some(Ok(piece))) if piece == file[ON_THE_WAY..][..PIECE]));
    }

    #[test]
    fn the_last_piece_waits_for_the_others_and_keeps_nothing_of_the_file() {
        let file = Bytes::from(vec![7; PIECE]);
        let mut sent = pieces(&file);
        let Poll::Ready(Some(Ok(first))) = next(&mut sent) else { panic!("no first piece") };
        assert_eq!(first.len(), PIECE - LAST);
        assert!(next(&mut sent).is_pending() && !sent.is_end_stream());
        drop(first);
        let Poll::Ready(Some(Ok(last))) = next(&mut sent) else { panic!("no last piece") };
        assert_eq!(last.len(), LAST);
        assert!(sent.is_end_stream() && file.is_unique());
    }

    #[test]
    fn nothing_more_is_sent_once_it_has_ended() {
        let file = Bytes::from(vec![7; PIECE * 9]);
        let mut sent = pieces(&file);
        assert!(matches!(next(&mut sent), Poll::Ready(Some(Ok(_)))));
        sent.0.end();
        assert!(file.is_unique() && !sent.is_end_stream());
        assert!(matches!(next(&mut sent), Poll::Ready(Some(Err(_)))));
    }

    #[tokio::test]
    async fn storage_hears_the_same_request_as_before_on_the_same_connection() {
        let callers = Arc::new(Mutex::new(std::collections::BTreeSet::new()));
        let (tell, mut heard) = tokio::sync::mpsc::unbounded_channel();
        let seen = Arc::clone(&callers);
        let app = Router::new().fallback(move |ConnectInfo(from): ConnectInfo<SocketAddr>, req: Request| {
            let (seen, tell) = (Arc::clone(&seen), tell.clone());
            async move {
                seen.lock().unwrap().insert(from);
                let (parts, body) = req.into_parts();
                let body = axum::body::to_bytes(body, usize::MAX).await.unwrap();
                tell.send((parts.method, parts.uri, parts.version, parts.headers, body)).unwrap();
                "stored"
            }
        });
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}/a", listener.local_addr().unwrap());
        tokio::spawn(async move { axum::serve(listener, app.into_make_service_with_connect_info::<SocketAddr>()).await.unwrap() });
        let http = reqwest::Client::builder().no_proxy().build().unwrap();
        for len in [0, 1, LAST, LAST + 1, PIECE, PIECE + LAST, PIECE + LAST + 1, ON_THE_WAY + LAST, 11 * 1024 * 1024 + 3] {
            let file = Bytes::from((0..len).map(|n| (n / 7) as u8).collect::<Vec<_>>());
            let req = || http.put(&url).header("content-type", "video/mp4");
            assert_eq!(req().body(file.clone()).send().await.unwrap().text().await.unwrap(), "stored");
            let before = heard.recv().await.unwrap();
            let (sending, res) = Sending::ask(&file, req(), Duration::from_secs(10)).await;
            assert_eq!(res.unwrap().unwrap().text().await.unwrap(), "stored");
            sending.end().await;
            let now = heard.recv().await.unwrap();
            assert!(now == before && now.4 == file, "{len} bytes: {:?} {:?}", before.3, now.3);
            assert!(file.is_empty() || file.is_unique());
        }
        assert_eq!(callers.lock().unwrap().len(), 1);
    }
}
