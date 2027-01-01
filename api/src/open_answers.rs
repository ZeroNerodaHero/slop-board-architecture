use std::collections::HashMap;
use std::os::fd::{AsRawFd, RawFd};
use std::pin::Pin;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::task::{Context, Poll};
use std::time::Instant;

use axum::body::{Body, Bytes, HttpBody};
use axum::extract::connect_info::{ConnectInfo, Connected};
use axum::extract::Request;
use axum::middleware::Next;
use axum::response::Response;
use axum::serve::{IncomingStream, Listener};
use http_body::{Frame, SizeHint};

use crate::ratelimit::{counted_as, forwarded_ip};
use crate::still::Moving;

#[derive(Clone, Copy)]
pub(crate) struct Most {
    pub(crate) one_address: u64,
    pub(crate) all: u64,
}

const MB: u64 = 1024 * 1024;
const LIGHTEST: u64 = MB / 16;
const HEAVIEST: u64 = 2 * MB;
pub(crate) const MOST: Most = Most { one_address: 256 * MB, all: 768 * MB };

pub(crate) struct Lines {
    most: Most,
    used: Mutex<HashMap<RawFd, Arc<Spot>>>,
}

pub(crate) struct Spot {
    lines: Arc<Lines>,
    fd: RawFd,
    answer: Mutex<Answer>,
}

struct Answer {
    address: Option<String>,
    weight: u64,
    body: bool,
    waiting: bool,
    moved: Instant,
    ended: bool,
}

fn held<T>(lock: &Mutex<T>) -> MutexGuard<'_, T> {
    lock.lock().unwrap_or_else(PoisonError::into_inner)
}

impl Lines {
    pub(crate) fn new(most: Most) -> Arc<Lines> {
        Arc::new(Lines { most, used: Mutex::default() })
    }

    fn make_room(&self, used: &HashMap<RawFd, Arc<Spot>>, address: &str) {
        for (most, of) in [(self.most.one_address, Some(address)), (self.most.all, None)] {
            let of_these = || used.values().filter(|spot| spot.is_for(of));
            if of_these().map(|spot| spot.weight()).sum::<u64>() <= most {
                continue;
            }
            let mut open: Vec<(Instant, u64, &Arc<Spot>)> = of_these().filter_map(|spot| Some((spot.open_since_move()?, spot.weight(), spot))).collect();
            let mut over = open.iter().map(|(_, weight, _)| weight).sum::<u64>().saturating_sub(most);
            open.sort_unstable_by_key(|(moved, ..)| *moved);
            for (moved, weight, spot) in &open {
                if over == 0 {
                    break;
                }
                log::info!("{} answers open, one that stood for {}s makes room", open.len(), moved.elapsed().as_secs());
                spot.end();
                over = over.saturating_sub(*weight);
            }
        }
    }

    #[cfg(test)]
    pub(crate) fn open(&self, address: Option<&str>) -> usize {
        held(&self.used).values().filter(|spot| spot.is_for(address) && spot.open_since_move().is_some()).count()
    }
}

impl Spot {
    pub(crate) fn new(lines: Arc<Lines>, fd: RawFd) -> Arc<Spot> {
        let answer = Mutex::new(Answer { address: None, weight: 0, body: false, waiting: false, moved: Instant::now(), ended: false });
        Arc::new(Spot { lines, fd, answer })
    }

    pub(crate) fn wrote(&self, moved: bool) {
        let mut answer = held(&self.answer);
        answer.waiting = !moved;
        if moved {
            answer.moved = Instant::now();
        }
    }

    pub(crate) fn closed(&self) {
        held(&self.lines.used).remove(&self.fd);
    }

    fn begin(self: &Arc<Self>, address: String, size: Option<u64>) {
        let mut used = held(&self.lines.used);
        used.insert(self.fd, self.clone());
        {
            let mut answer = held(&self.answer);
            answer.address = Some(address.clone());
            answer.weight = size.unwrap_or(HEAVIEST).clamp(LIGHTEST, HEAVIEST);
            answer.body = true;
            answer.moved = Instant::now();
        }
        self.lines.make_room(&used, &address);
    }

    fn is_for(&self, address: Option<&str>) -> bool {
        held(&self.answer).address.as_deref().is_some_and(|of| address.is_none_or(|one| one == of))
    }

    fn weight(&self) -> u64 {
        held(&self.answer).weight
    }

    fn open_since_move(&self) -> Option<Instant> {
        let answer = held(&self.answer);
        (!answer.ended && (answer.body || answer.waiting || unsent(self.fd) > 0)).then_some(answer.moved)
    }

    fn end(&self) {
        held(&self.answer).ended = true;
        let at_once = libc::linger { l_onoff: 1, l_linger: 0 };
        unsafe {
            libc::setsockopt(self.fd, libc::SOL_SOCKET, libc::SO_LINGER, (&raw const at_once).cast(), size_of::<libc::linger>() as libc::socklen_t);
            libc::shutdown(self.fd, libc::SHUT_RDWR);
        }
    }
}

#[cfg(target_os = "linux")]
fn unsent(fd: RawFd) -> libc::c_int {
    let mut bytes = 0;
    unsafe { libc::ioctl(fd, libc::TIOCOUTQ, &raw mut bytes) };
    bytes
}

#[cfg(target_vendor = "apple")]
fn unsent(fd: RawFd) -> libc::c_int {
    let mut bytes: libc::c_int = 0;
    let mut size = size_of::<libc::c_int>() as libc::socklen_t;
    unsafe { libc::getsockopt(fd, libc::SOL_SOCKET, libc::SO_NWRITE, (&raw mut bytes).cast(), &raw mut size) };
    bytes
}

#[derive(Clone)]
pub(crate) struct OnLine(Arc<Spot>);

impl<L: Listener> Connected<IncomingStream<'_, Moving<L>>> for OnLine
where
    L::Io: AsRawFd,
{
    fn connect_info(from: IncomingStream<'_, Moving<L>>) -> Self {
        OnLine(from.io().spot.clone())
    }
}

struct Counted {
    body: Body,
    spot: Arc<Spot>,
}

impl HttpBody for Counted {
    type Data = Bytes;
    type Error = axum::Error;

    fn poll_frame(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Option<Result<Frame<Bytes>, axum::Error>>> {
        Pin::new(&mut self.body).poll_frame(cx)
    }

    fn is_end_stream(&self) -> bool {
        self.body.is_end_stream()
    }

    fn size_hint(&self) -> SizeHint {
        self.body.size_hint()
    }
}

impl Drop for Counted {
    fn drop(&mut self) {
        held(&self.spot.answer).body = false;
    }
}

pub(crate) async fn count(req: Request, next: Next) -> Response {
    let Some(ConnectInfo(OnLine(spot))) = req.extensions().get::<ConnectInfo<OnLine>>().cloned() else { return next.run(req).await };
    held(&spot.answer).address = None;
    let address = forwarded_ip(req.headers()).filter(|_| !crate::replica::is_write(req.method()));
    let res = next.run(req).await;
    let Some(address) = address.filter(|_| !res.body().is_end_stream()) else { return res };
    spot.begin(counted_as(&address), res.body().size_hint().exact());
    res.map(|body| Body::new(Counted { body, spot }))
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use std::net::SocketAddr;
    use std::time::Duration;

    use axum::routing::get;
    use axum::Router;
    use futures_util::stream;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::{TcpListener, TcpStream};
    use tokio::sync::oneshot;
    use tokio::task::JoinHandle;
    use tokio::time::{sleep, timeout};

    const LEN: usize = 2 * 1024 * 1024;
    const ONE: &str = "203.0.113.9";
    const TWO: &str = "198.51.100.7";

    pub(crate) struct Served {
        pub(crate) at: SocketAddr,
        pub(crate) lines: Arc<Lines>,
        stop: oneshot::Sender<()>,
        ended: JoinHandle<()>,
    }

    pub(crate) async fn serve(app: Router, one_address: u64, all: u64) -> Served {
        let listener = Moving::new(TcpListener::bind("127.0.0.1:0").await.unwrap(), Most { one_address: one_address * LEN as u64, all: all * LEN as u64 });
        let (at, lines) = (listener.local_addr().unwrap(), listener.lines.clone());
        let (stop, stopped) = oneshot::channel();
        let ended = tokio::spawn(async move {
            let app = app.into_make_service_with_connect_info::<OnLine>();
            axum::serve(listener, app).with_graceful_shutdown(async { drop(stopped.await) }).await.unwrap();
        });
        Served { at, lines, stop, ended }
    }

    fn files() -> Router {
        let piece = || Ok::<_, String>(Bytes::from(vec![7; LEN / 4]));
        Router::new()
            .route("/whole", get(|| async { vec![7; LEN] }))
            .route("/small", get(|| async { vec![7; 450 * 1024] }))
            .route("/none", get(|| async {}))
            .route("/pieces", get(move || async move { Body::from_stream(stream::iter((0..8).map(move |_| piece()))) }))
            .route("/broken", get(move || async move { Body::from_stream(stream::iter([piece(), Err("storage stopped".to_owned())])) }))
            .layer(axum::middleware::from_fn(count))
    }

    pub(crate) async fn ask(at: SocketAddr, from: &str, line: &str) -> (TcpStream, String) {
        let mut reader = TcpStream::connect(at).await.unwrap();
        let address = if from.is_empty() { String::new() } else { format!("x-forwarded-for: {from}\r\n") };
        reader.write_all(format!("{line} HTTP/1.1\r\nhost: here\r\n{address}\r\n").as_bytes()).await.unwrap();
        let mut head = Vec::new();
        while !head.ends_with(b"\r\n\r\n") {
            head.push(reader.read_u8().await.unwrap());
        }
        (reader, String::from_utf8(head).unwrap())
    }

    async fn stopped(served: &Served, from: &str, path: &str) -> TcpStream {
        let (reader, head) = ask(served.at, from, &format!("GET {path}")).await;
        assert!(head.starts_with("HTTP/1.1 200"), "{head}");
        sleep(Duration::from_millis(20)).await;
        reader
    }

    async fn is_whole(mut reader: TcpStream, len: usize) -> bool {
        timeout(Duration::from_secs(10), reader.read_exact(&mut vec![0; len])).await.expect("bytes or an end").is_ok()
    }

    async fn settles(lines: &Lines, address: Option<&str>, want: usize) -> bool {
        for _ in 0..200 {
            if lines.open(address) == want {
                return true;
            }
            sleep(Duration::from_millis(20)).await;
        }
        false
    }

    #[tokio::test]
    async fn answers_on_their_way_to_one_address() {
        use crate::heap::counted::in_use;
        if std::env::var_os("HEAP_FRESH_PROCESS").is_none() {
            let name = "open_answers::tests::answers_on_their_way_to_one_address";
            let run = std::process::Command::new(std::env::current_exe().unwrap()).args(["--exact", name, "--nocapture"]).env("HEAP_FRESH_PROCESS", "1").output().unwrap();
            let said = format!("{}{}", String::from_utf8_lossy(&run.stdout), String::from_utf8_lossy(&run.stderr));
            assert!(run.status.success() && said.contains("1 passed"), "{said}");
            return;
        }
        let served = serve(files(), 4, 100).await;
        let before = in_use();
        let mut readers = Vec::new();
        for _ in 0..20 {
            readers.push(stopped(&served, ONE, "/whole").await);
        }
        sleep(Duration::from_millis(300)).await;
        let took = in_use().saturating_sub(before) >> 10;
        println!("KB for twenty at once: {took}");
        assert!(took < (5 * LEN) >> 10, "KB for twenty at once: {took}");
        assert_eq!(served.lines.open(Some(ONE)), 4);
        assert!(is_whole(stopped(&served, TWO, "/whole").await, LEN).await, "another address is served");
        for (n, reader) in readers.into_iter().enumerate() {
            assert_eq!(is_whole(reader, LEN).await, n >= 16, "the longest still one goes first: {n}");
        }
        assert!(settles(&served.lines, None, 0).await);
    }

    #[tokio::test]
    async fn answers_the_kernel_holds_are_counted_too() {
        let served = serve(files(), 1, 100).await;
        let mut readers = Vec::new();
        for _ in 0..8 {
            let reader = tokio::net::TcpSocket::new_v4().unwrap();
            reader.set_recv_buffer_size(4096).unwrap();
            let mut reader = reader.connect(served.at).await.unwrap();
            reader.write_all(format!("GET /small HTTP/1.1\r\nhost: here\r\nx-forwarded-for: {ONE}\r\n\r\n").as_bytes()).await.unwrap();
            sleep(Duration::from_millis(50)).await;
            readers.push(reader);
        }
        assert_eq!(served.lines.open(Some(ONE)), 4);
        drop(readers);
        assert!(settles(&served.lines, None, 0).await);
    }

    #[tokio::test]
    async fn all_addresses_together_have_a_count_as_well() {
        let served = serve(files(), 4, 6).await;
        let mut readers = Vec::new();
        for n in 0..9 {
            readers.push(stopped(&served, &format!("198.51.100.{n}"), "/whole").await);
        }
        assert_eq!(served.lines.open(None), 6);
        for (n, reader) in readers.into_iter().enumerate() {
            assert_eq!(is_whole(reader, LEN).await, n >= 3, "{n}");
        }
    }

    #[tokio::test]
    async fn a_reader_that_still_takes_bytes_is_kept() {
        let served = serve(files(), 2, 100).await;
        let mut slow = stopped(&served, ONE, "/pieces").await;
        let still = stopped(&served, ONE, "/whole").await;
        slow.read_exact(&mut vec![0; LEN]).await.unwrap();
        sleep(Duration::from_millis(50)).await;
        let newest = stopped(&served, ONE, "/whole").await;
        assert!(!is_whole(still, LEN).await);
        assert!(is_whole(slow, LEN).await && is_whole(newest, LEN).await);
    }

    #[tokio::test]
    async fn one_home_on_ipv6_is_one_address_and_our_own_calls_are_none() {
        let served = serve(files(), 2, 100).await;
        let mut readers = Vec::new();
        for n in 1..=4 {
            readers.push(stopped(&served, &format!("2001:db8:1:2::{n}"), "/whole").await);
            readers.push(stopped(&served, "", "/whole").await);
        }
        assert_eq!((served.lines.open(Some("2001:db8:1:2::/64")), served.lines.open(None)), (2, 2));
        for (n, reader) in readers.into_iter().enumerate() {
            assert_eq!(is_whole(reader, LEN).await, n % 2 == 1 || n >= 4, "{n}");
        }
    }

    #[tokio::test]
    async fn the_count_is_back_at_nothing_after_every_ending() {
        let served = serve(files(), 50, 50).await;
        let open = || served.lines.open(None);

        let (mut kept, _) = ask(served.at, ONE, "GET /whole").await;
        assert_eq!(open(), 1, "open");
        kept.read_exact(&mut vec![0; LEN]).await.unwrap();
        assert!(settles(&served.lines, None, 0).await, "read to the end, the line stays");
        kept.write_all(format!("GET /none HTTP/1.1\r\nhost: here\r\nx-forwarded-for: {ONE}\r\n\r\n").as_bytes()).await.unwrap();
        assert_eq!(open(), 0, "an answer without a body");

        let (head, said) = ask(served.at, ONE, "HEAD /whole").await;
        assert!(said.contains(&format!("content-length: {LEN}\r\n")), "{said}");
        assert!(settles(&served.lines, None, 0).await, "only the head");
        drop(head);

        for path in ["/whole", "/pieces", "/small"] {
            let gone = stopped(&served, ONE, path).await;
            drop(gone);
            assert!(settles(&served.lines, None, 0).await, "a reader that vanished: {path}");
        }

        let (mut broken, _) = ask(served.at, ONE, "GET /broken").await;
        let mut got = Vec::new();
        let _ = broken.read_to_end(&mut got).await;
        assert!(got.len() < LEN && settles(&served.lines, None, 0).await, "an answer that fails halfway");

        let last = stopped(&served, ONE, "/pieces").await;
        assert_eq!(open(), 1);
        served.stop.send(()).unwrap();
        sleep(Duration::from_millis(100)).await;
        assert!(!served.ended.is_finished(), "a stop waits for it");
        let mut all = Vec::new();
        let mut last = last;
        timeout(Duration::from_secs(10), last.read_to_end(&mut all)).await.unwrap().unwrap();
        assert!(all.len() > 2 * LEN && all.ends_with(b"0\r\n\r\n"), "and lets it finish");
        timeout(Duration::from_secs(10), served.ended).await.unwrap().unwrap();
        assert_eq!(served.lines.open(None), 0, "a stop");
    }

    #[tokio::test]
    #[ignore]
    async fn files_of_every_kind_on_their_way_to_one_address() {
        use crate::heap::counted::in_use;
        if std::env::var_os("HEAP_FRESH_PROCESS").is_none() {
            let name = "open_answers::tests::files_of_every_kind_on_their_way_to_one_address";
            let run = std::process::Command::new(std::env::current_exe().unwrap()).args(["--exact", name, "--ignored", "--nocapture"]).env("HEAP_FRESH_PROCESS", "1").output().unwrap();
            let said = format!("{}{}", String::from_utf8_lossy(&run.stdout), String::from_utf8_lossy(&run.stderr));
            assert!(run.status.success() && said.contains("1 passed"), "{said}");
            return;
        }
        let mut s = crate::test_state(crate::auth::tests::test_db().await, crate::shield::Config::from_vars(|_| None)).await;
        let (store, _serving) = crate::s3::tests::holds(Bytes::from(vec![7; LEN]), true).await;
        s.s3 = store;
        let image: uuid::Uuid = sqlx::query_scalar("INSERT INTO chat_images (id, mime, posted_kind, posted_at) VALUES (gen_random_uuid(), 'image/webp', 'public', now()) RETURNING id").fetch_one(&s.db).await.unwrap();
        let video: uuid::Uuid = sqlx::query_scalar("INSERT INTO chat_videos (id, mime, bytes, duration_ms, poster, posted_kind, posted_at) VALUES (gen_random_uuid(), 'video/mp4', $1, 1000, $2, 'public', now()) RETURNING id")
            .bind(LEN as i32)
            .bind(image)
            .fetch_one(&s.db)
            .await
            .unwrap();
        let group = format!("oa{}", &image.simple().to_string()[..12]);
        sqlx::query("INSERT INTO groups (name, badge, color, icon_at, banner_at) VALUES ($1, 'OA', '#5865f2', now(), now())").bind(&group).execute(&s.db).await.unwrap();

        let served = serve(crate::router(s.clone()), 4, 100).await;
        let mut took = Vec::new();
        for path in [format!("/api/chat-images/{image}"), format!("/api/chat-videos/{video}"), format!("/api/groups/{group}/banner"), format!("/api/groups/{group}/icon")] {
            drop(stopped(&served, TWO, &path).await);
            assert!(settles(&served.lines, None, 0).await, "{path}");
            let before = in_use();
            let mut readers = Vec::new();
            for _ in 0..20 {
                readers.push(stopped(&served, ONE, &path).await);
            }
            sleep(Duration::from_millis(300)).await;
            took.push((in_use().saturating_sub(before) >> 10, served.lines.open(Some(ONE)), path.clone()));
            assert!(is_whole(stopped(&served, TWO, &path).await, LEN).await, "another address is served: {path}");
            drop(readers);
            assert!(settles(&served.lines, None, 0).await, "{path}");
        }
        println!("KB for twenty at once: {took:?}");
        sqlx::query("DELETE FROM groups WHERE name = $1").bind(&group).execute(&s.db).await.unwrap();
        sqlx::query("DELETE FROM chat_videos WHERE id = $1").bind(video).execute(&s.db).await.unwrap();
        sqlx::query("DELETE FROM chat_images WHERE id = $1").bind(image).execute(&s.db).await.unwrap();
        assert!(took.iter().all(|(kb, open, _)| *kb < (5 * LEN) >> 10 && *open == 4), "KB for twenty at once: {took:?}");
    }
}
