use std::future::Future;
use std::io::{self, IoSlice};
use std::os::fd::AsRawFd;
use std::pin::Pin;
use std::sync::Arc;
use std::task::{ready, Context, Poll};
use std::time::Duration;

use axum::serve::Listener;
use tokio::io::{AsyncRead, AsyncWrite, ReadBuf};
use tokio::time::{sleep, Sleep};

use crate::open_answers::{Lines, Most, Spot};

pub(crate) const STILL_FOR: Duration = Duration::from_secs(300);

pub(crate) struct Moving<L> {
    listener: L,
    pub(crate) lines: Arc<Lines>,
}

impl<L> Moving<L> {
    pub(crate) fn new(listener: L, most: Most) -> Self {
        Moving { listener, lines: Lines::new(most) }
    }
}

pub(crate) struct Line<S> {
    socket: S,
    still: Option<Pin<Box<Sleep>>>,
    pub(crate) spot: Arc<Spot>,
}

impl<S> Drop for Line<S> {
    fn drop(&mut self) {
        self.spot.closed();
    }
}

impl<L: Listener> Listener for Moving<L>
where
    L::Io: AsRawFd,
{
    type Io = Line<L::Io>;
    type Addr = L::Addr;

    async fn accept(&mut self) -> (Self::Io, Self::Addr) {
        let (socket, from) = self.listener.accept().await;
        let spot = Spot::new(self.lines.clone(), socket.as_raw_fd());
        (Line { socket, still: None, spot }, from)
    }

    fn local_addr(&self) -> io::Result<Self::Addr> {
        self.listener.local_addr()
    }
}

impl<S> Line<S> {
    fn moved(&mut self, cx: &mut Context<'_>, sent: Poll<io::Result<usize>>) -> Poll<io::Result<usize>> {
        self.spot.wrote(sent.is_ready());
        if sent.is_ready() {
            self.still = None;
            return sent;
        }
        ready!(self.still.get_or_insert_with(|| Box::pin(sleep(STILL_FOR))).as_mut().poll(cx));
        Poll::Ready(Err(io::ErrorKind::TimedOut.into()))
    }
}

impl<S: AsyncRead + Unpin> AsyncRead for Line<S> {
    fn poll_read(mut self: Pin<&mut Self>, cx: &mut Context<'_>, buf: &mut ReadBuf<'_>) -> Poll<io::Result<()>> {
        Pin::new(&mut self.socket).poll_read(cx, buf)
    }
}

impl<S: AsyncWrite + Unpin> AsyncWrite for Line<S> {
    fn poll_write(mut self: Pin<&mut Self>, cx: &mut Context<'_>, buf: &[u8]) -> Poll<io::Result<usize>> {
        let sent = Pin::new(&mut self.socket).poll_write(cx, buf);
        self.moved(cx, sent)
    }

    fn poll_write_vectored(mut self: Pin<&mut Self>, cx: &mut Context<'_>, bufs: &[IoSlice<'_>]) -> Poll<io::Result<usize>> {
        let sent = Pin::new(&mut self.socket).poll_write_vectored(cx, bufs);
        self.moved(cx, sent)
    }

    fn is_write_vectored(&self) -> bool {
        self.socket.is_write_vectored()
    }

    fn poll_flush(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<io::Result<()>> {
        Pin::new(&mut self.socket).poll_flush(cx)
    }

    fn poll_shutdown(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<io::Result<()>> {
        Pin::new(&mut self.socket).poll_shutdown(cx)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{duplex, AsyncReadExt, AsyncWriteExt};
    use tokio::time::Instant;

    use crate::open_answers::MOST;

    fn line<S>(socket: S) -> Line<S> {
        Line { socket, still: None, spot: Spot::new(Lines::new(MOST), -1) }
    }

    #[tokio::test(start_paused = true)]
    async fn a_line_ends_only_when_nothing_moves_for_the_whole_time() {
        let (socket, mut reader) = duplex(1000);
        let mut line = line(socket);
        let from = Instant::now();
        let taking = tokio::spawn(async move {
            for _ in 0..50 {
                sleep(STILL_FOR - Duration::from_secs(1)).await;
                reader.read_exact(&mut [0; 100]).await.unwrap();
            }
            reader
        });
        line.write_all(&[7; 6000]).await.expect("all of it arrives");
        assert!(from.elapsed() > 40 * STILL_FOR);
        let _reader = taking.await.unwrap();
        sleep(10 * STILL_FOR).await;
        let from = Instant::now();
        assert_eq!(line.write_all(&[7; 6000]).await.unwrap_err().kind(), io::ErrorKind::TimedOut);
        assert_eq!(from.elapsed().as_secs(), STILL_FOR.as_secs());
    }

    #[tokio::test(start_paused = true)]
    async fn many_parts_in_one_write_end_the_same_way() {
        let (socket, _reader) = duplex(1000);
        let mut line = line(socket);
        let from = Instant::now();
        let parts = [IoSlice::new(&[7; 600]), IoSlice::new(&[7; 600])];
        while line.write_vectored(&parts).await.map_err(|e| assert_eq!(e.kind(), io::ErrorKind::TimedOut)).is_ok() {}
        assert_eq!(from.elapsed().as_secs(), STILL_FOR.as_secs());
    }

    #[test]
    fn the_api_listens_this_way() {
        assert!(include_str!("main.rs").contains("axum::serve(still::Moving::new(listener, open_answers::MOST), router(state).into_make_service_with_connect_info::<open_answers::OnLine>())"));
    }
}
