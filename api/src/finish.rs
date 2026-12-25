use std::future::Future;
use std::pin::Pin;
use std::task::{Context, Poll};
use std::time::Duration;

use axum::body::{Body, HttpBody};
use axum::extract::Request;
use axum::middleware::Next;
use axum::response::Response;
use futures_util::{stream, StreamExt};
use tokio::runtime::Handle;
use tokio::sync::{watch, Semaphore, SemaphorePermit};
use tokio::task::JoinHandle;
use tokio::time::{sleep_until, Instant};

use crate::socket::{self, Drain};

const MOST: u32 = 1 << 20;
const LONGEST_SILENCE: Duration = Duration::from_secs(30);
pub(crate) const LONGEST_SILENCE_AT_A_STOP: Duration = Duration::from_secs(10);
pub(crate) const FINISH_LIMIT: Duration = Duration::from_secs(10);

static UNFINISHED: Semaphore = Semaphore::const_new(MOST as usize);

tokio::task_local! {
    static CALLER: watch::Receiver<()>;
}

type Work = Pin<Box<dyn Future<Output = Response> + Send>>;

struct Write {
    here: Option<watch::Sender<()>>,
    work: Option<Work>,
    unfinished: Option<SemaphorePermit<'static>>,
}

impl Future for Write {
    type Output = Response;

    fn poll(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Response> {
        let Some(mut work) = self.work.take() else { return Poll::Pending };
        let polled = work.as_mut().poll(cx);
        if polled.is_pending() {
            self.work = Some(work);
        }
        polled
    }
}

impl Drop for Write {
    fn drop(&mut self) {
        drop(self.here.take());
        let (Some(work), Ok(runtime)) = (self.work.take(), Handle::try_current()) else { return };
        let unfinished = self.unfinished.take();
        runtime.spawn(async move {
            work.await;
            drop(unfinished);
        });
    }
}

async fn silence(stop: &Drain) {
    let since = Instant::now();
    tokio::select! {
        () = sleep_until(since + LONGEST_SILENCE) => {}
        () = async {
            stop.started().await;
            sleep_until(since + LONGEST_SILENCE_AT_A_STOP).await;
        } => {}
    }
}

fn whole(body: Body, caller: watch::Receiver<()>, stop: &'static Drain) -> Body {
    if body.is_end_stream() {
        return body;
    }
    let end = stream::poll_fn(move |_| Poll::Ready(caller.has_changed().is_err().then(|| Err(axum::Error::new("the caller left")))));
    let sent = body.into_data_stream().chain(end);
    Body::from_stream(stream::unfold(Some(sent), move |sent| async move {
        let mut sent = sent?;
        tokio::select! {
            biased;
            next = sent.next() => next.map(|part| (part, Some(sent))),
            () = silence(stop) => Some((Err(axum::Error::new("the caller went silent")), None)),
        }
    }))
}

pub(crate) async fn writes(req: Request, next: Next) -> Response {
    writes_until(socket::drain(), req, next).await
}

async fn writes_until(stop: &'static Drain, req: Request, next: Next) -> Response {
    if !crate::replica::is_write(req.method()) {
        return next.run(req).await;
    }
    let (here, caller) = watch::channel(());
    let req = req.map(|body| whole(body, caller.clone(), stop));
    let unfinished = UNFINISHED.try_acquire_many(1).ok();
    Write { here: Some(here), work: Some(Box::pin(CALLER.scope(caller, next.run(req)))), unfinished }.await
}

#[derive(Clone)]
pub(crate) struct Caller(Option<watch::Receiver<()>>);

impl Caller {
    pub(crate) fn now() -> Caller {
        Caller(CALLER.try_with(Clone::clone).ok())
    }

    pub(crate) fn left(&self) -> bool {
        self.0.as_ref().is_some_and(|caller| caller.has_changed().is_err())
    }
}

pub(crate) fn apart<T: Send + 'static>(work: impl Future<Output = T> + Send + 'static) -> (watch::Sender<()>, JoinHandle<T>) {
    let (here, caller) = watch::channel(());
    let unfinished = UNFINISHED.try_acquire_many(1).ok();
    let job = tokio::spawn(CALLER.scope(caller, async move {
        let made = work.await;
        drop(unfinished);
        made
    }));
    (here, job)
}

pub(crate) async fn while_here<T>(wait: impl Future<Output = T>) -> Option<T> {
    let Ok(mut caller) = CALLER.try_with(Clone::clone) else { return Some(wait.await) };
    tokio::select! {
        biased;
        _ = caller.changed() => None,
        done = wait => Some(done),
    }
}

pub(crate) async fn all(within: Duration) {
    if tokio::time::timeout(within, UNFINISHED.acquire_many(MOST)).await.is_err() {
        log::warn!("{} write(s) still running at exit", MOST as usize - UNFINISHED.available_permits());
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use std::net::SocketAddr;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::{Arc, Mutex};

    use axum::body::{to_bytes, Bytes};
    use axum::http::StatusCode;
    use axum::middleware::from_fn;
    use axum::routing::{delete, get, post, MethodRouter};
    use axum::Router;
    use serde_json::{json, Value};
    use tokio::io::{duplex, AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt, DuplexStream, ReadBuf};
    use tokio::net::{TcpListener, TcpStream};
    use tokio::sync::mpsc::{unbounded_channel, UnboundedReceiver, UnboundedSender};
    use uuid::Uuid;

    const SOON: Duration = Duration::from_secs(10);

    static WAITS_FOR_ALL: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

    pub(crate) async fn served(app: Router) -> SocketAddr {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        addr
    }

    pub(crate) async fn asked(addr: SocketAddr, line: &str, len: usize, body: &[u8]) -> TcpStream {
        let mut caller = TcpStream::connect(addr).await.unwrap();
        caller.write_all(format!("{line} HTTP/1.1\r\nhost: here\r\ncontent-type: application/json\r\ncontent-length: {len}\r\n\r\n").as_bytes()).await.unwrap();
        caller.write_all(body).await.unwrap();
        caller
    }

    async fn heard(from: &mut UnboundedReceiver<&'static str>) -> Option<&'static str> {
        tokio::time::timeout(SOON, from.recv()).await.expect("an answer in time")
    }

    async fn nothing_counts() -> bool {
        tokio::time::timeout(Duration::from_secs(60), UNFINISHED.acquire_many(MOST)).await.is_ok()
    }

    #[tokio::test]
    async fn an_action_that_was_saved_always_finishes_also_when_the_caller_hangs_up() {
        let _alone = WAITS_FOR_ALL.lock().await;
        let (say, mut said) = unbounded_channel();
        let act = move || {
            let say = say.clone();
            async move {
                say.send("saved").unwrap();
                assert!(while_here(std::future::pending::<()>()).await.is_none());
                say.send("alone").unwrap();
                tokio::time::sleep(Duration::from_millis(200)).await;
                say.send("finished").unwrap();
            }
        };
        let app = Router::new().route("/act", post(act.clone()).put(act.clone()).patch(act.clone())).route("/undo", delete(act)).layer(from_fn(writes));
        let addr = served(app).await;
        for line in ["POST /act", "PUT /act", "PATCH /act", "DELETE /undo"] {
            let caller = asked(addr, line, 0, b"").await;
            assert_eq!(heard(&mut said).await, Some("saved"), "{line}");
            drop(caller);
            assert_eq!(heard(&mut said).await, Some("alone"), "{line}");
            all(SOON).await;
            assert_eq!(said.try_recv().ok(), Some("finished"), "{line}: a stop waits for it");
        }
    }

    #[tokio::test]
    async fn an_action_that_only_reads_ends_when_the_caller_hangs_up() {
        let _alone = WAITS_FOR_ALL.lock().await;
        let (say, mut said) = unbounded_channel();
        let say = Mutex::new(Some(say));
        let read = move || {
            let say = say.lock().unwrap().take().unwrap();
            async move {
                say.send("begun").unwrap();
                while_here(std::future::pending::<()>()).await;
                say.send("finished").unwrap();
            }
        };
        let read = Arc::new(read);
        let addr = served(Router::new().route("/read", get(move || read())).layer(from_fn(writes))).await;
        let caller = asked(addr, "GET /read", 0, b"").await;
        assert_eq!(heard(&mut said).await, Some("begun"));
        assert!(nothing_counts().await, "a stop waits for a read");
        drop(caller);
        assert_eq!(heard(&mut said).await, None);
    }

    #[tokio::test]
    async fn an_action_whose_body_was_cut_short_is_refused() {
        let _alone = WAITS_FOR_ALL.lock().await;
        let (say, mut said) = unbounded_channel();
        let act = move |body: Result<Bytes, axum::extract::rejection::BytesRejection>| {
            let say = say.clone();
            async move { say.send(if body.is_ok() { "whole" } else { "cut" }).unwrap() }
        };
        let addr = served(Router::new().route("/act", post(act)).layer(from_fn(writes))).await;
        let _caller = asked(addr, "POST /act", 4, b"body").await;
        assert_eq!(heard(&mut said).await, Some("whole"));
        let caller = asked(addr, "POST /act", 9, b"body").await;
        tokio::time::sleep(Duration::from_millis(100)).await;
        drop(caller);
        assert_eq!(heard(&mut said).await, Some("cut"));
        assert!(nothing_counts().await, "a stop waits for an upload that was cut short");

        let sent = || Body::from_stream(stream::iter([Ok::<_, axum::Error>("body")]));
        let (here, caller) = watch::channel(());
        assert_eq!(to_bytes(whole(sent(), caller.clone(), socket::drain()), 9).await.unwrap(), "body");
        drop(here);
        assert!(to_bytes(whole(sent(), caller, socket::drain()), 9).await.is_err());
    }

    #[tokio::test]
    async fn an_action_that_panics_ends_there_and_holds_nothing() {
        let _alone = WAITS_FOR_ALL.lock().await;
        let (say, mut said) = unbounded_channel();
        let act = move || {
            let say = say.clone();
            async move {
                say.send("begun").unwrap();
                let here = while_here(std::future::pending::<()>()).await;
                say.send("alone").unwrap();
                here.expect("the action broke");
            }
        };
        let at_once = || async { std::hint::black_box(None::<&str>).expect("the action broke") };
        let app = Router::new().route("/act", post(act)).route("/broken", post(at_once)).route("/fine", post(|| async { "fine" })).layer(from_fn(writes));
        let addr = served(app).await;
        let caller = asked(addr, "POST /act", 0, b"").await;
        assert_eq!(heard(&mut said).await, Some("begun"));
        drop(caller);
        assert_eq!(heard(&mut said).await, Some("alone"));
        assert!(nothing_counts().await, "a stop waits for an action that broke alone");
        let mut answer = String::new();
        let _ = asked(addr, "POST /broken", 0, b"").await.read_to_string(&mut answer).await;
        assert_eq!(answer, "");
        assert!(nothing_counts().await, "a stop waits for an action that broke");
        let fine = reqwest::Client::new().post(format!("http://{addr}/fine")).send().await.unwrap();
        assert_eq!((fine.status(), fine.text().await.unwrap().as_str()), (StatusCode::OK, "fine"));
        assert!(nothing_counts().await, "a stop waits for an action that was answered");
    }

    struct Wires<W>(UnboundedReceiver<W>);

    impl<W: AsyncRead + AsyncWrite + Unpin + Send + 'static> axum::serve::Listener for Wires<W> {
        type Io = W;
        type Addr = ();

        async fn accept(&mut self) -> (W, ()) {
            match self.0.recv().await {
                Some(wire) => (wire, ()),
                None => std::future::pending().await,
            }
        }

        fn local_addr(&self) -> std::io::Result<()> {
            Ok(())
        }
    }

    struct SlowToGo {
        wire: DuplexStream,
        go: std::sync::mpsc::Receiver<()>,
    }

    impl Drop for SlowToGo {
        fn drop(&mut self) {
            let _ = tokio::task::block_in_place(|| self.go.recv());
        }
    }

    impl AsyncRead for SlowToGo {
        fn poll_read(mut self: Pin<&mut Self>, cx: &mut Context<'_>, into: &mut ReadBuf<'_>) -> Poll<std::io::Result<()>> {
            Pin::new(&mut self.wire).poll_read(cx, into)
        }
    }

    impl AsyncWrite for SlowToGo {
        fn poll_write(mut self: Pin<&mut Self>, cx: &mut Context<'_>, part: &[u8]) -> Poll<std::io::Result<usize>> {
            Pin::new(&mut self.wire).poll_write(cx, part)
        }

        fn poll_flush(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<std::io::Result<()>> {
            Pin::new(&mut self.wire).poll_flush(cx)
        }

        fn poll_shutdown(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<std::io::Result<()>> {
            Pin::new(&mut self.wire).poll_shutdown(cx)
        }
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn a_stop_waits_for_a_write_whose_caller_hangs_up_as_the_server_ends() {
        let _alone = WAITS_FOR_ALL.lock().await;
        let (say, mut said) = unbounded_channel();
        let act = move || {
            let say = say.clone();
            async move {
                say.send("saved").unwrap();
                while_here(std::future::pending::<()>()).await;
                say.send("finished").unwrap();
            }
        };
        let stop: &'static Drain = Box::leak(Box::new(Drain::new()));
        let app = Router::new().route("/act", post(act)).layer(from_fn(move |req, next| writes_until(stop, req, next)));
        let (wires, waiting) = unbounded_channel();
        let server = tokio::spawn(async move { axum::serve(Wires(waiting), app).with_graceful_shutdown(stop.started()).await.unwrap() });
        let (mut caller, wire) = duplex(1024);
        let (let_go, go) = std::sync::mpsc::channel();
        assert!(wires.send(SlowToGo { wire, go }).is_ok());
        caller.write_all(b"POST /act HTTP/1.1\r\nhost: here\r\ncontent-length: 0\r\n\r\n").await.unwrap();
        assert_eq!(heard(&mut said).await, Some("saved"));

        stop.start();
        drop(caller);
        tokio::time::timeout(SOON, server).await.expect("the server ends").unwrap();
        let mut end = std::pin::pin!(all(SOON));
        assert!(tokio::time::timeout(Duration::ZERO, &mut end).await.is_err(), "the stop ended before the write");
        assert!(said.try_recv().is_err());
        drop(let_go);
        end.await;
        assert_eq!(said.try_recv().ok(), Some("finished"));
    }

    #[tokio::test]
    async fn a_stop_ends_at_its_limit_while_a_write_still_runs() {
        let _alone = WAITS_FOR_ALL.lock().await;
        let (say, mut said) = unbounded_channel();
        let act = move || {
            let say = say.clone();
            async move {
                say.send("begun").unwrap();
                std::future::pending::<()>().await;
            }
        };
        let addr = served(Router::new().route("/act", post(act)).layer(from_fn(writes))).await;
        let caller = asked(addr, "POST /act", 0, b"").await;
        assert_eq!(heard(&mut said).await, Some("begun"));
        drop(caller);
        tokio::time::timeout(SOON, all(Duration::from_millis(50))).await.expect("a stop ends at its limit");
    }

    pub(crate) struct Uploads {
        wires: UnboundedSender<DuplexStream>,
        server: JoinHandle<()>,
        stop: &'static Drain,
    }

    impl Uploads {
        fn open() -> Uploads {
            let up = |body: Result<Bytes, axum::extract::rejection::BytesRejection>| async move {
                body.map(|body| body.len().to_string()).map_err(|_| (StatusCode::BAD_REQUEST, "cut short"))
            };
            Uploads::to(post(up))
        }

        pub(crate) fn to(up: MethodRouter) -> Uploads {
            let stop: &'static Drain = Box::leak(Box::new(Drain::new()));
            let app = Router::new().route("/up", up).layer(from_fn(move |req, next| writes_until(stop, req, next)));
            let (wires, waiting) = unbounded_channel();
            let server = tokio::spawn(async move { axum::serve(Wires(waiting), app).with_graceful_shutdown(stop.started()).await.unwrap() });
            Uploads { wires, server, stop }
        }

        pub(crate) async fn begin(&self, len: usize, body: &[u8]) -> DuplexStream {
            let (mut here, there) = duplex(64 * 1024);
            self.wires.send(there).unwrap();
            here.write_all(format!("POST /up HTTP/1.1\r\nhost: here\r\ncontent-length: {len}\r\n\r\n").as_bytes()).await.unwrap();
            here.write_all(body).await.unwrap();
            here
        }
    }

    pub(crate) async fn answer(wire: &mut DuplexStream) -> String {
        let mut got = String::new();
        tokio::time::timeout(Duration::from_secs(600), wire.read_to_string(&mut got)).await.expect("the upload is ended").unwrap();
        got
    }

    #[tokio::test(start_paused = true)]
    async fn an_upload_that_sends_nothing_for_a_while_is_ended() {
        let uploads = Uploads::open();
        for sent in [&b""[..], b"abc"] {
            let begun = Instant::now();
            let mut wire = uploads.begin(5000, sent).await;
            let got = answer(&mut wire).await;
            assert!(got.starts_with("HTTP/1.1 400 ") && got.ends_with("cut short"), "{got}");
            assert_eq!(begun.elapsed().as_secs(), LONGEST_SILENCE.as_secs());
        }
    }

    #[tokio::test(start_paused = true)]
    async fn a_slow_upload_that_keeps_sending_is_never_cut_off() {
        let uploads = Uploads::open();
        let begun = Instant::now();
        let mut wire = uploads.begin(200, b"").await;
        for _ in 0..200 {
            tokio::time::sleep(LONGEST_SILENCE - Duration::from_secs(1)).await;
            wire.write_all(b"x").await.unwrap();
        }
        let mut got = vec![0; 4096];
        let n = wire.read(&mut got).await.unwrap();
        let got = String::from_utf8_lossy(&got[..n]);
        assert!(got.starts_with("HTTP/1.1 200 ") && got.ends_with("200"), "{got}");
        assert!(begun.elapsed() > Duration::from_secs(90 * 60));
    }

    #[tokio::test(start_paused = true)]
    async fn a_stop_does_not_wait_for_a_silent_upload_but_does_for_a_slow_one() {
        for quiet_before in [1, 9, 25] {
            let uploads = Uploads::open();
            let mut silent = uploads.begin(5000, b"abc").await;
            tokio::time::sleep(Duration::from_secs(quiet_before)).await;
            let told = Instant::now();
            uploads.stop.start();
            tokio::time::timeout(Duration::from_secs(600), uploads.server).await.expect("the server stops").unwrap();
            assert_eq!(told.elapsed().as_secs(), LONGEST_SILENCE_AT_A_STOP.as_secs().saturating_sub(quiet_before));
            assert!(answer(&mut silent).await.starts_with("HTTP/1.1 400 "));
        }

        let uploads = Uploads::open();
        let mut slow = uploads.begin(10, b"").await;
        tokio::time::sleep(Duration::from_secs(1)).await;
        uploads.stop.start();
        for _ in 0..10 {
            tokio::time::sleep(Duration::from_secs(5)).await;
            assert!(!uploads.server.is_finished());
            slow.write_all(b"x").await.unwrap();
        }
        let got = answer(&mut slow).await;
        assert!(got.starts_with("HTTP/1.1 200 ") && got.ends_with("10"), "{got}");
        tokio::time::timeout(SOON, uploads.server).await.expect("the server stops").unwrap();
    }

    type Orders = Arc<Mutex<Vec<Value>>>;

    async fn room_server(refusals: usize) -> (SocketAddr, Orders) {
        let (orders, asks) = (Orders::default(), Arc::new(AtomicUsize::new(0)));
        let taken = orders.clone();
        let app = Router::new().fallback(move |body: Bytes| {
            let (taken, asks) = (taken.clone(), asks.clone());
            async move {
                if asks.fetch_add(1, Ordering::SeqCst) < refusals {
                    return (StatusCode::SERVICE_UNAVAILABLE, String::new());
                }
                taken.lock().unwrap().push(serde_json::from_slice(&body).unwrap());
                (StatusCode::OK, json!({ "seats": 1 }).to_string())
            }
        });
        (served(app).await, orders)
    }

    async fn state(room_server: SocketAddr) -> crate::AppState {
        if std::env::var("VOICE_SECRET").is_err() {
            std::env::set_var("VOICE_SECRET", "a-test-secret");
        }
        assert!(crate::voice::voice_ready().is_ok(), "VOICE_SECRET: set it when these run with the other tests");
        crate::auth::tests::test_db().await;
        let db = crate::db_pool::options().max_connections(8).connect(&std::env::var("TEST_DATABASE_URL").unwrap()).await.unwrap();
        let mut s = crate::test_state(db, crate::shield::Config::from_vars(|_| None)).await;
        s.http = reqwest::Client::builder().proxy(reqwest::Proxy::http(format!("http://{room_server}")).unwrap()).build().unwrap();
        s
    }

    async fn sit(s: &crate::AppState, group: &str, channel: &str, user: Uuid) {
        let seat = json!({ "name": "seated", "channel": channel, "seat": 0, "since": 0, "beat": chrono::Utc::now().timestamp_millis(), "session": 0 });
        let () = redis::pipe()
            .cmd("HSET").arg(format!("voice:{group}")).arg(user.to_string()).arg(seat.to_string()).ignore()
            .cmd("SET").arg(crate::voice::voiceof_key(user)).arg(format!("{group}/{channel}")).ignore()
            .query_async(&mut s.redis.clone())
            .await
            .unwrap();
    }

    async fn sits(s: &crate::AppState, group: &str, user: Uuid) -> bool {
        redis::cmd("HEXISTS").arg(format!("voice:{group}")).arg(user.to_string()).query_async(&mut s.redis.clone()).await.unwrap()
    }

    fn let_out(orders: &Orders, user: Uuid) -> usize {
        orders.lock().unwrap().iter().filter(|o| o["action"] == "disconnect" && o["user_id"] == json!(user)).count()
    }

    #[tokio::test]
    #[ignore]
    async fn an_action_that_was_saved_always_finishes_also_when_the_first_answer_fails() {
        let group = format!("fin{}", std::process::id());
        for refusals in [0, 1, 2] {
            let (addr, orders) = room_server(refusals).await;
            let s = state(addr).await;
            let (one, two) = (Uuid::from_u128(rand::random()), Uuid::from_u128(rand::random()));
            sit(&s, &group, "voice", one).await;
            crate::voice::drop_from_voice(&s, &group, one).await;
            assert_eq!((let_out(&orders, one), sits(&s, &group, one).await), (1, false), "{refusals} refused");

            let (addr, orders) = room_server(refusals).await;
            let s = state(addr).await;
            sit(&s, &group, "voice", two).await;
            crate::voice::drop_everywhere(&s, two).await;
            assert!(let_out(&orders, two) > 0 && !sits(&s, &group, two).await, "{refusals} refused");
        }
    }

    struct Act<'a> {
        line: String,
        body: Value,
        login: &'a str,
        room: Option<&'a str>,
        held: &'a str,
        news: (&'a str, &'a str),
        saved: &'a str,
    }

    #[tokio::test]
    #[ignore]
    async fn an_action_that_was_saved_always_finishes_on_every_route_also_when_the_caller_hangs_up() {
        use crate::auth::tests::row;
        let (addr, orders) = room_server(0).await;
        let s = state(addr).await;
        let db = s.db.clone();
        let run = format!("fin{}-{}", std::process::id(), rand::random::<u16>());
        let (group, own, name) = (run.clone(), format!("{run}-own"), format!("{run}-two"));
        let owner = row(&db, &own, Some(crate::auth::NO_PASSWORD)).await;
        let user = row(&db, &name, Some(crate::auth::NO_PASSWORD)).await;
        sqlx::query("INSERT INTO groups (name, badge, color, created_by_id) VALUES ($1, 'FIN', '#5865f2', $2)").bind(&group).bind(owner).execute(&db).await.unwrap();
        let join = |id: Uuid, name: String, owns: bool| sqlx::query("INSERT INTO memberships (name, group_name, user_id, owner) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING").bind(name).bind(group.clone()).bind(id).bind(owns).execute(&db);
        join(owner, own.clone(), true).await.unwrap();
        join(user, name.clone(), false).await.unwrap();
        sqlx::query("INSERT INTO channels (server, name, home, kind) VALUES ($1, 'voice', false, 'voice'), ($1, 'den', false, 'voice')").bind(&group).execute(&db).await.unwrap();
        let role: Uuid = sqlx::query_scalar("INSERT INTO roles (group_name, name, color) VALUES ($1, 'crew', '#ffffff') RETURNING id").bind(&group).fetch_one(&db).await.unwrap();
        sqlx::query("INSERT INTO channel_roles (server, channel, role_id) VALUES ($1, 'den', $2)").bind(&group).bind(role).execute(&db).await.unwrap();
        sqlx::query("INSERT INTO role_members (role_id, user_id) VALUES ($1, $2)").bind(role).bind(user).execute(&db).await.unwrap();
        let picture = Uuid::from_u128(rand::random());
        sqlx::query("INSERT INTO chat_images (id, mime, created_by, posted_kind, posted_dm_a, posted_dm_b, posted_at) VALUES ($1, 'image/webp', $2, 'dm', LEAST($2, $3), GREATEST($2, $3), now())").bind(picture).bind(owner).bind(user).execute(&db).await.unwrap();
        let line: i64 = sqlx::query_scalar("INSERT INTO dms (from_id, to_id, text, image) VALUES ($1, $2, '', $3) RETURNING id").bind(owner).bind(user).bind(picture.to_string()).fetch_one(&db).await.unwrap();
        let token = || format!("{:032x}", rand::random::<u128>()).repeat(2);
        let logins = [(owner, own.clone(), token()), (user, name.clone(), token())];
        let log_in = |(id, name, token): (Uuid, String, String)| sqlx::query("INSERT INTO logins (token_hash, user_id, name, expires_at) VALUES (sha256(convert_to($1, 'UTF8')), $2, $3, now() + interval '1 day') ON CONFLICT DO NOTHING").bind(token).bind(id).bind(name).execute(&db);
        let (lead, mine) = (logins[0].2.clone(), logins[1].2.clone());
        let ended = user.to_string();
        let acts = [
            Act { line: format!("POST /api/dm/{name}/delete"), body: json!({ "id": line }), login: &lead, room: None, held: "SELECT 1 FROM dms WHERE $1 IN (from_id, to_id) FOR UPDATE", news: (&name, "dm_delete"), saved: "SELECT EXISTS (SELECT 1 FROM media_removed r WHERE r.id = $2) AND $1 IS NOT NULL" },
            Act { line: format!("POST /api/groups/{group}/timeout"), body: json!({ "name": name, "seconds": 600 }), login: &lead, room: Some("voice"), held: "SELECT 1 FROM users WHERE id = $1 FOR UPDATE", news: (&group, "timeout"), saved: "SELECT EXISTS (SELECT 1 FROM timeouts WHERE user_id = $1) AND $2 IS NOT NULL" },
            Act { line: format!("DELETE /api/groups/{group}/roles/{role}/members/{name}"), body: Value::Null, login: &lead, room: Some("den"), held: "SELECT 1 FROM role_members WHERE user_id = $1 FOR UPDATE", news: (&group, "unheld"), saved: "SELECT NOT EXISTS (SELECT 1 FROM role_members WHERE user_id = $1) AND $2 IS NOT NULL" },
            Act { line: "POST /api/logout-all".into(), body: Value::Null, login: &mine, room: Some("voice"), held: "SELECT 1 FROM logins WHERE user_id = $1 FOR UPDATE", news: (&ended, "logins_ended"), saved: "SELECT NOT EXISTS (SELECT 1 FROM logins WHERE user_id = $1) AND $2 IS NOT NULL" },
            Act { line: "POST /api/password".into(), body: json!({ "old": "", "new": "a long enough phrase 9!" }), login: &mine, room: Some("voice"), held: "SELECT 1 FROM users WHERE id = $1 FOR UPDATE", news: (&ended, "logins_ended"), saved: "SELECT password_hash LIKE '$argon2%' AND $2 IS NOT NULL FROM users WHERE id = $1" },
            Act { line: format!("POST /api/groups/{group}/kick"), body: json!({ "name": name }), login: &lead, room: Some("voice"), held: "SELECT 1 FROM memberships WHERE user_id = $1 FOR UPDATE", news: (&group, "left"), saved: "SELECT NOT EXISTS (SELECT 1 FROM memberships WHERE user_id = $1) AND $2 IS NOT NULL" },
            Act { line: format!("POST /api/groups/{group}/ban"), body: json!({ "name": name }), login: &lead, room: Some("voice"), held: "SELECT 1 FROM memberships WHERE user_id = $1 FOR UPDATE", news: (&group, "banned"), saved: "SELECT EXISTS (SELECT 1 FROM bans WHERE user_id = $1) AND $2 IS NOT NULL" },
        ];

        let api = served(crate::router(s.clone())).await;
        let holder = crate::db_pool::options().max_connections(2).connect(&std::env::var("TEST_DATABASE_URL").unwrap()).await.unwrap();
        let mut unfinished = Vec::new();
        for act in acts {
            join(user, name.clone(), false).await.unwrap();
            for login in logins.clone() {
                log_in(login).await.unwrap();
            }
            if let Some(channel) = act.room {
                sit(&s, &group, channel, user).await;
            }
            let last: redis::streams::StreamRangeReply = redis::cmd("XREVRANGE").arg(crate::presence::EVENTS_KEY).arg("+").arg("-").arg("COUNT").arg(1).query_async(&mut s.redis.clone()).await.unwrap();
            let since = last.ids.first().map_or("0".into(), |e| e.id.clone());
            let orders_before = let_out(&orders, user);

            let mut held = holder.begin().await.unwrap();
            let pid: i32 = sqlx::query_scalar("SELECT pg_backend_pid()").fetch_one(&mut *held).await.unwrap();
            sqlx::query(act.held).bind(user).execute(&mut *held).await.unwrap();
            let body = if act.body.is_null() { String::new() } else { act.body.to_string() };
            let mut caller = TcpStream::connect(api).await.unwrap();
            let head = format!("{} HTTP/1.1\r\nhost: here\r\ncookie: login={}\r\ncontent-type: application/json\r\ncontent-length: {}\r\n\r\n{body}", act.line, act.login, body.len());
            caller.write_all(head.as_bytes()).await.unwrap();
            let saving = async {
                while !sqlx::query_scalar::<_, bool>("SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid)))").bind(pid).fetch_one(&holder).await.unwrap() {
                    tokio::time::sleep(Duration::from_millis(20)).await;
                }
            };
            if tokio::time::timeout(SOON, saving).await.is_err() {
                let mut got = [0; 600];
                let n = tokio::time::timeout(Duration::from_secs(1), caller.read(&mut got)).await.map_or(0, |n| n.unwrap_or(0));
                panic!("{} never came to its save: {}", act.line, String::from_utf8_lossy(&got[..n]));
            }
            drop(caller);
            tokio::time::sleep(Duration::from_millis(200)).await;
            held.commit().await.unwrap();

            let mut end = (false, false, false);
            for _ in 0..30 {
                let news: redis::streams::StreamRangeReply = redis::cmd("XRANGE").arg(crate::presence::EVENTS_KEY).arg(format!("({since}")).arg("+").query_async(&mut s.redis.clone()).await.unwrap();
                let told = news.ids.iter().any(|e| {
                    let is = |field: &str, word: &str| e.get::<String>(field).as_deref() == Some(word);
                    is("name", act.news.0) && (is("what", act.news.1) || is("type", act.news.1))
                });
                let saved = sqlx::query_scalar(act.saved).bind(user).bind(picture).fetch_one(&db).await.unwrap();
                let out = act.room.is_none() || (let_out(&orders, user) > orders_before && !sits(&s, &group, user).await);
                end = (saved, told, out);
                if end == (true, true, true) {
                    break;
                }
                tokio::time::sleep(Duration::from_millis(100)).await;
            }
            if end != (true, true, true) {
                unfinished.push(format!("{}: saved {}, told {}, out {}", act.line, end.0, end.1, end.2));
            }
        }
        let () = redis::cmd("DEL").arg(format!("voice:{group}")).arg(crate::voice::voiceof_key(user)).query_async(&mut s.redis.clone()).await.unwrap();
        sqlx::query("DELETE FROM groups WHERE name = $1").bind(&group).execute(&db).await.unwrap();
        sqlx::query("DELETE FROM users WHERE id = ANY($1)").bind(vec![owner, user]).execute(&db).await.unwrap();
        assert!(unfinished.is_empty(), "not finished:\n{}", unfinished.join("\n"));
    }
}
