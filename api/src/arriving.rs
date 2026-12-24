use std::collections::BTreeMap;
use std::convert::Infallible;
use std::future::Future;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError, Weak};
use std::time::Duration;

use axum::body::{Body, Bytes};
use axum::extract::rejection::BytesRejection;
use axum::extract::{FromRequest, Request};
use axum::http::{header, HeaderMap, StatusCode};
use futures_util::{stream, StreamExt};
use tokio::sync::{oneshot, OwnedSemaphorePermit, Semaphore};
use tokio::time::Instant;

use crate::encoding::{AT_ONCE, SMALL_BYTES, TRY_AGAIN, WAITING_KB};
use crate::page_account::drop_body;
use crate::ApiError;

const ALL_KB: usize = 512 * 1024;
const SMALL_ONLY_KB: usize = 32 * 1024;
const OWN_KB: usize = 128 * 1024;
const BIGGEST: usize = 26 * 1024 * 1024;
const ARRIVED_KB: usize = WAITING_KB + AT_ONCE * BIGGEST / 1024;
const TIME_TO_GET_GOING: Duration = Duration::from_secs(60);
const HARDLY_MOVES: u64 = 4 * 1024;

static ROOM: Room = Room::new(ALL_KB, SMALL_ONLY_KB, OWN_KB, ARRIVED_KB);

struct Room {
    all_kb: Semaphore,
    big_kb: Semaphore,
    arrived_kb: Semaphore,
    own_kb: usize,
    senders: Mutex<BTreeMap<String, Weak<Semaphore>>>,
    files: Mutex<BTreeMap<u64, File>>,
    next: AtomicU64,
}

struct File {
    kb: usize,
    big_kb: usize,
    arrived_kb: usize,
    arrived: bool,
    since: Instant,
    heard: Arc<AtomicU64>,
    own: Option<OwnedSemaphorePermit>,
    _here: oneshot::Sender<()>,
}

pub(crate) struct Place<'a> {
    room: &'a Room,
    id: u64,
    heard: Arc<AtomicU64>,
}

type GivenUp = oneshot::Receiver<()>;

impl File {
    fn speed(&self) -> Option<u64> {
        if self.arrived {
            return None;
        }
        let taken = self.since.elapsed();
        let speed = self.heard.load(Ordering::Relaxed).saturating_mul(1000) / u64::try_from(taken.as_millis()).ok()?.max(1);
        (taken >= TIME_TO_GET_GOING && speed < HARDLY_MOVES).then_some(speed)
    }
}

impl Room {
    const fn new(all_kb: usize, small_only_kb: usize, own_kb: usize, arrived_kb: usize) -> Room {
        Room { all_kb: Semaphore::const_new(all_kb), big_kb: Semaphore::const_new(all_kb - small_only_kb), arrived_kb: Semaphore::const_new(arrived_kb), own_kb, senders: Mutex::new(BTreeMap::new()), files: Mutex::new(BTreeMap::new()), next: AtomicU64::new(0) }
    }

    fn sender(&self, who: &str) -> Arc<Semaphore> {
        let mut senders = self.senders.lock().unwrap_or_else(PoisonError::into_inner);
        if let Some(sender) = senders.get(who).and_then(Weak::upgrade) {
            return sender;
        }
        senders.retain(|_, sender| sender.strong_count() > 0);
        let sender = Arc::new(Semaphore::new(self.own_kb));
        senders.insert(who.to_owned(), Arc::downgrade(&sender));
        sender
    }

    fn place(&self, who: &str, len: usize) -> Option<(Place<'_>, GivenUp)> {
        let kb = len.div_ceil(1024);
        let Ok(own) = self.sender(who).try_acquire_many_owned(u32::try_from(kb).ok()?) else {
            log::warn!("file refused: one sender has {} kb arriving at most", self.own_kb);
            return None;
        };
        let big_kb = if len > SMALL_BYTES { kb } else { 0 };
        let mut files = self.files();
        if !self.make_room(&mut files, kb, big_kb) {
            log::warn!("file refused: too many are arriving already");
            return None;
        }
        self.all_kb.try_acquire_many(u32::try_from(kb).ok()?).ok()?.forget();
        self.big_kb.try_acquire_many(u32::try_from(big_kb).ok()?).ok()?.forget();
        let (id, heard, (here, given_up)) = (self.next.fetch_add(1, Ordering::Relaxed), Arc::default(), oneshot::channel());
        files.insert(id, File { kb, big_kb, arrived_kb: 0, arrived: false, since: Instant::now(), heard: Arc::clone(&heard), own: Some(own), _here: here });
        Some((Place { room: self, id, heard }, given_up))
    }

    fn files(&self) -> MutexGuard<'_, BTreeMap<u64, File>> {
        self.files.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn make_room(&self, files: &mut BTreeMap<u64, File>, kb: usize, big_kb: usize) -> bool {
        let mut short = kb.saturating_sub(self.all_kb.available_permits());
        let mut short_big = big_kb.saturating_sub(self.big_kb.available_permits());
        if short == 0 && short_big == 0 {
            return true;
        }
        let mut slow: Vec<_> = files.iter().filter_map(|(id, file)| Some((file.speed()?, *id, file.kb, file.big_kb))).collect();
        slow.sort_unstable();
        let mut ended = Vec::new();
        for big_ones in [true, false] {
            slow.retain(|&(_, id, kb, big_kb)| {
                let helps = if big_ones { short_big > 0 && big_kb > 0 } else { short > 0 && kb > 0 };
                if helps {
                    short = short.saturating_sub(kb);
                    short_big = short_big.saturating_sub(big_kb);
                    ended.push(id);
                }
                !helps
            });
        }
        if short > 0 || short_big > 0 {
            return false;
        }
        log::warn!("{} slow file(s) gave up their place", ended.len());
        for id in ended {
            self.leave(files, id);
        }
        true
    }

    fn leave(&self, files: &mut BTreeMap<u64, File>, id: u64) {
        let Some(file) = files.remove(&id) else { return };
        self.all_kb.add_permits(file.kb);
        self.big_kb.add_permits(file.big_kb);
        self.arrived_kb.add_permits(file.arrived_kb);
        self.move_arrived(files);
    }

    fn move_arrived(&self, files: &mut BTreeMap<u64, File>) {
        for file in files.values_mut().filter(|file| file.arrived && file.own.is_some()) {
            let kb = file.heard.load(Ordering::Relaxed).div_ceil(1024);
            let Some(moved) = u32::try_from(kb).ok().and_then(|kb| self.arrived_kb.try_acquire_many(kb).ok()) else { continue };
            file.arrived_kb = moved.num_permits();
            moved.forget();
            self.all_kb.add_permits(std::mem::take(&mut file.kb));
            self.big_kb.add_permits(std::mem::take(&mut file.big_kb));
            file.own = None;
        }
    }
}

impl Place<'_> {
    fn arrived(&self) -> bool {
        let mut files = self.room.files();
        let Some(file) = files.get_mut(&self.id) else { return false };
        file.arrived = true;
        let kb = usize::try_from(file.heard.load(Ordering::Relaxed)).map_or(file.kb, |heard| heard.div_ceil(1024).min(file.kb));
        let (less, less_big) = (file.kb - kb, file.big_kb.saturating_sub(kb));
        (file.kb, file.big_kb) = (kb, file.big_kb - less_big);
        self.room.all_kb.add_permits(less);
        self.room.big_kb.add_permits(less_big);
        drop(file.own.as_mut().and_then(|own| own.split(less)));
        self.room.move_arrived(&mut files);
        true
    }
}

impl Drop for Place<'_> {
    fn drop(&mut self) {
        self.room.leave(&mut self.room.files(), self.id);
    }
}

struct Stored {
    file: Bytes,
    _place: Arc<Place<'static>>,
}

impl AsRef<[u8]> for Stored {
    fn as_ref(&self) -> &[u8] {
        &self.file
    }
}

impl Place<'static> {
    pub(crate) fn keeps(self: &Arc<Self>, file: Bytes) -> Bytes {
        Bytes::from_owner(Stored { file, _place: Arc::clone(self) })
    }

    fn holds(self: Arc<Self>, given_up: GivenUp, body: Body) -> Body {
        let ended = || Some((Err(axum::Error::new("others needed the place")), None));
        Body::from_stream(stream::unfold(Some((self, given_up, body.into_data_stream())), move |arriving| async move {
            let (place, mut given_up, mut sent) = arriving?;
            tokio::select! {
                biased;
                _ = &mut given_up => ended(),
                next = sent.next() => match next {
                    Some(part) => {
                        place.heard.fetch_add(part.as_ref().map_or(0, |part| part.len() as u64), Ordering::Relaxed);
                        Some((part, Some((place, given_up, sent))))
                    }
                    None if place.arrived() => None,
                    None => ended(),
                },
            }
        }))
    }
}

fn announced(headers: &HeaderMap) -> usize {
    if headers.contains_key(header::TRANSFER_ENCODING) {
        return BIGGEST;
    }
    let len = headers.get(header::CONTENT_LENGTH).and_then(|len| len.to_str().ok()?.parse().ok());
    len.map_or(BIGGEST, |len: usize| len.min(BIGGEST))
}

pub(crate) struct Arriving(pub(crate) Request);

pub(crate) struct Counted {
    file: Request,
    place: Arc<Place<'static>>,
    given_up: GivenUp,
}

impl<S: Send + Sync> FromRequest<S> for Arriving {
    type Rejection = Infallible;

    async fn from_request(req: Request, _: &S) -> Result<Self, Infallible> {
        Ok(Arriving(req))
    }
}

impl Arriving {
    pub(crate) async fn once<T>(&mut self, allowed: impl Future<Output = Result<T, ApiError>>) -> Result<T, ApiError> {
        let allowed = allowed.await;
        if allowed.is_err() {
            drop_body(std::mem::take(self.0.body_mut())).await;
        }
        allowed
    }

    pub(crate) async fn counted(self, who: &str) -> Result<(Counted, Arc<Place<'static>>), ApiError> {
        self.counted_in(&ROOM, who).await
    }

    async fn counted_in(mut self, room: &'static Room, who: &str) -> Result<(Counted, Arc<Place<'static>>), ApiError> {
        let len = announced(self.0.headers());
        let (place, given_up) = self.once(async { room.place(who, len).ok_or_else(|| ApiError::new(StatusCode::SERVICE_UNAVAILABLE, TRY_AGAIN)) }).await?;
        let place = Arc::new(place);
        Ok((Counted { file: self.0, place: Arc::clone(&place), given_up }, place))
    }
}

impl Counted {
    pub(crate) async fn all(self) -> Result<Bytes, BytesRejection> {
        Bytes::from_request(self.file.map(|body| self.place.holds(self.given_up, body)), &()).await
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use std::sync::atomic::AtomicUsize;

    use crate::finish::tests::{answer, Uploads};
    use axum::extract::DefaultBodyLimit;
    use axum::http::HeaderValue;
    use axum::middleware::map_request;
    use axum::routing::post;
    use axum::Router;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpStream;
    use uuid::Uuid;

    const PARTS: usize = 40;
    const PART: usize = 1024;
    const MB: usize = 1024 * 1024;

    #[derive(Clone, Default)]
    pub(crate) struct Kept {
        now: Arc<AtomicUsize>,
        most: Arc<AtomicUsize>,
        sent: Arc<AtomicUsize>,
    }

    struct Part(Vec<u8>, Kept);

    impl AsRef<[u8]> for Part {
        fn as_ref(&self) -> &[u8] {
            &self.0
        }
    }

    impl Drop for Part {
        fn drop(&mut self) {
            self.1.now.fetch_sub(1, Ordering::SeqCst);
        }
    }

    impl Kept {
        fn part(&self) -> Bytes {
            self.sent.fetch_add(1, Ordering::SeqCst);
            self.most.fetch_max(self.now.fetch_add(1, Ordering::SeqCst) + 1, Ordering::SeqCst);
            Bytes::from_owner(Part(vec![7; PART], self.clone()))
        }

        fn file(&self) -> Body {
            let kept = self.clone();
            Body::from_stream(stream::iter(0..PARTS).map(move |_| Ok::<_, Infallible>(kept.part())))
        }

        fn sent_and_most(&self) -> (usize, usize) {
            (self.sent.load(Ordering::SeqCst), self.most.load(Ordering::SeqCst))
        }

        async fn served(&self, app: Router) -> String {
            let kept = self.clone();
            let app = Router::new().fallback_service(app).layer(map_request(move |req: Request| {
                let file = kept.file();
                async move { req.map(|_| file) }
            }));
            format!("http://{}", crate::finish::tests::served(app).await)
        }
    }

    fn room() -> &'static Room {
        Box::leak(Box::new(Room::new(100, 20, 60, 0)))
    }

    #[test]
    fn ten_of_the_biggest_pictures_and_a_file_from_one_visitor_arrive_together() {
        let room = Room::new(ALL_KB, SMALL_ONLY_KB, OWN_KB, ARRIVED_KB);
        let pictures: Vec<_> = (0..10).map(|_| room.place("amy", 10 * MB).expect("a picture")).collect();
        let file = room.place("amy", 25 * MB).expect("a file");
        assert!(room.place("amy", 10 * MB).is_none(), "one visitor has a share");
        assert!(room.place("bob", 25 * MB).is_some(), "and leaves room for the next");
        drop(pictures);
        assert!(room.place("amy", 100 * MB).is_some());
        drop(file);
        assert_eq!((room.all_kb.available_permits(), room.big_kb.available_permits()), (ALL_KB, ALL_KB - SMALL_ONLY_KB));
    }

    #[test]
    fn small_files_still_arrive_when_big_ones_fill_the_room() {
        let room = Room::new(ALL_KB, SMALL_ONLY_KB, OWN_KB, ARRIVED_KB);
        let big: Vec<_> = (0..).map_while(|n| room.place(&n.to_string(), 25 * MB)).collect();
        assert_eq!(big.len(), 19);
        assert!(room.place("amy", 25 * MB).is_none());
        let small: Vec<_> = (0..20).map(|n| room.place(&format!("small {n}"), MB)).collect();
        assert!(small.iter().all(Option::is_some));
    }

    #[test]
    fn a_size_that_is_missing_or_makes_no_sense_counts_as_the_biggest() {
        let sent = |name, value: &str| announced(&HeaderMap::from_iter([(name, HeaderValue::from_str(value).unwrap())]));
        assert_eq!(announced(&HeaderMap::new()), BIGGEST);
        for (value, counted) in [("0", 0), ("5000", 5000), ("99999999999", BIGGEST), ("99999999999999999999999", BIGGEST), ("-1", BIGGEST), ("abc", BIGGEST), ("", BIGGEST)] {
            assert_eq!(sent(header::CONTENT_LENGTH, value), counted, "{value}");
        }
        assert_eq!(sent(header::TRANSFER_ENCODING, "chunked"), BIGGEST);
        assert!(BIGGEST >= crate::board_files::MAX_BYTES);
    }

    #[tokio::test]
    async fn a_place_is_free_again_however_the_upload_ends() {
        let room = room();
        let up = move |file: Arriving| async move {
            let who = file.0.headers()["who"].to_str().unwrap().to_owned();
            let (file, _place) = file.counted_in(room, &who).await?;
            let body = file.all().await;
            body.map(|body| body.len().to_string()).map_err(|_| ApiError::new(StatusCode::BAD_REQUEST, "bad body"))
        };
        let app = Router::new().route("/up", post(up)).layer(DefaultBodyLimit::max(50 * 1024)).layer(axum::middleware::from_fn(crate::finish::writes));
        let addr = crate::finish::tests::served(app).await;
        let begin = |who: &'static str, size: &'static str, sent: usize| async move {
            let mut caller = TcpStream::connect(addr).await.unwrap();
            caller.write_all(format!("POST /up HTTP/1.1\r\nhost: here\r\nconnection: close\r\nwho: {who}\r\n{size}\r\n\r\n").as_bytes()).await.unwrap();
            caller.write_all(&vec![b'a'; sent]).await.unwrap();
            caller
        };
        let heard = |mut caller: TcpStream| async move {
            let mut got = String::new();
            caller.read_to_string(&mut got).await.unwrap();
            format!("{} {}", &got[9..12], got.split("\r\n\r\n").nth(1).unwrap())
        };
        let left = |kb: usize| async move {
            let until = async {
                while room.all_kb.available_permits() != kb {
                    tokio::time::sleep(std::time::Duration::from_millis(5)).await;
                }
            };
            tokio::time::timeout(std::time::Duration::from_secs(20), until).await.unwrap_or_else(|_| panic!("{} kb free, not {kb}", room.all_kb.available_permits()));
        };
        let busy = r#"503 {"error":"try again"}"#;

        let first = begin("amy", "content-length: 40960", 9).await;
        left(60).await;
        let mut second = begin("amy", "content-length: 40960", 9).await;
        let quiet = tokio::time::timeout(std::time::Duration::from_millis(200), second.read_u8()).await;
        assert!(quiet.is_err(), "the answer waits until the browser has sent everything");
        second.write_all(&[b'a'; 40960 - 9]).await.unwrap();
        assert_eq!(heard(second).await, busy);
        let other = begin("bob", "content-length: 40960", 9).await;
        left(20).await;
        assert_eq!(heard(begin("cat", "content-length: 40960", 40960).await).await, busy);
        assert_eq!(heard(begin("cat", "transfer-encoding: chunked", 0).await.also(b"3\r\nabc\r\n0\r\n\r\n").await).await, busy);
        drop(first);
        left(60).await;
        drop(other);
        left(100).await;

        assert_eq!(heard(begin("amy", "content-length: 40960", 40960).await).await, "200 40960");
        left(100).await;
        assert_eq!(heard(begin("amy", "content-length: 61440", 61440).await).await, r#"400 {"error":"bad body"}"#);
        left(100).await;
        assert_eq!(heard(begin("amy", "content-length: 5", 5).await).await, "200 5");
        left(100).await;
        assert!(room.senders.lock().unwrap().values().all(|sender| sender.strong_count() == 0));
    }

    #[tokio::test(start_paused = true)]
    async fn a_place_is_given_up_when_others_need_it_and_the_file_hardly_moves() {
        let (room, senders) = (room(), Arc::new(AtomicUsize::new(0)));
        let up = move |file: Arriving| {
            let who = senders.fetch_add(1, Ordering::SeqCst).to_string();
            async move {
                let (file, _place) = file.counted_in(room, &who).await?;
            let body = file.all().await;
                body.map(|body| body.len().to_string()).map_err(|_| ApiError::new(StatusCode::BAD_REQUEST, "bad body"))
            }
        };
        let uploads = Uploads::to(post(up));
        let mut slowest = uploads.begin(40960, b"a").await;
        let mut slow = uploads.begin(40960, b"abc").await;
        for _ in 0..10 {
            tokio::time::sleep(Duration::from_secs(29)).await;
            slowest.write_all(b"a").await.unwrap();
            slow.write_all(b"abc").await.unwrap();
        }
        assert_eq!(room.all_kb.available_permits(), 20, "with room for everybody a slow file goes on");
        let mut next = uploads.begin(40960, &[b'a'; 40960]).await;
        let mut got = [0; 12];
        next.read_exact(&mut got).await.unwrap();
        assert_eq!(&got, b"HTTP/1.1 200");
        let ended = answer(&mut slowest).await;
        assert!(ended.starts_with("HTTP/1.1 400 ") && ended.ends_with(r#"{"error":"bad body"}"#), "{ended}");
        assert_eq!(room.all_kb.available_permits(), 60);
        slow.write_all(&[b'a'; 40960 - 33]).await.unwrap();
        slow.read_exact(&mut got).await.unwrap();
        assert_eq!(&got, b"HTTP/1.1 200", "only as many as needed give up their place");
        assert_eq!(room.all_kb.available_permits(), 100);
    }

    fn sending<'a>(room: &'a Room, who: &str, len: usize, heard: u64) -> Place<'a> {
        let (place, _) = room.place(who, len).expect("a place");
        place.heard.store(heard, Ordering::Relaxed);
        place
    }

    fn stays(place: &Place) -> bool {
        place.room.files().contains_key(&place.id)
    }

    const KB: usize = 1024;

    #[tokio::test(start_paused = true)]
    async fn the_slowest_files_give_up_their_place_first_and_only_as_many_as_needed() {
        let room = Room::new(100, 20, 100, 0);
        let files = [30_000, 10_000, 20_000].map(|heard| sending(&room, "amy", 30 * KB, heard));
        tokio::time::advance(TIME_TO_GET_GOING).await;
        let next = room.place("bob", 50 * KB).expect("a place");
        assert_eq!(files.each_ref().map(stays), [true, false, false]);
        assert_eq!(room.all_kb.available_permits(), 20);
        drop(files);
        assert_eq!(room.all_kb.available_permits(), 50, "a place is given back once");
        drop(next);
        assert_eq!(room.all_kb.available_permits(), 100);
    }

    #[tokio::test(start_paused = true)]
    async fn nobody_is_ended_when_the_next_file_would_not_fit_anyway() {
        let room = Room::new(100, 20, 60, 0);
        let (slow, phone) = (sending(&room, "amy", 40 * KB, 9), sending(&room, "bob", 50 * KB, 6 * 1024 * 60));
        tokio::time::advance(TIME_TO_GET_GOING - Duration::from_secs(1)).await;
        assert!(room.place("cat", 40 * KB).is_none(), "a file has a while to get going");
        tokio::time::advance(Duration::from_secs(1)).await;
        assert!(room.place("cat", 55 * KB).is_none());
        assert!(room.place("amy", 30 * KB).is_none(), "past its own share");
        assert!(stays(&slow) && stays(&phone));
        assert!(room.place("cat", 40 * KB).is_some());
        assert!(!stays(&slow) && stays(&phone));
    }

    #[tokio::test(start_paused = true)]
    async fn a_file_at_a_phones_speed_is_never_ended() {
        let room = Room::new(100, 20, 100, 0);
        let phone = sending(&room, "amy", 100 * KB, 0);
        for _ in 0..60 {
            tokio::time::advance(TIME_TO_GET_GOING).await;
            phone.heard.fetch_add(6 * 1024 * 60, Ordering::Relaxed);
            assert!(room.place("bob", KB).is_none() && stays(&phone));
        }
    }

    #[tokio::test(start_paused = true)]
    async fn a_big_file_takes_the_place_of_big_ones_and_leaves_small_ones() {
        let room = Room::new(ALL_KB, SMALL_ONLY_KB, OWN_KB, ARRIVED_KB);
        let small = sending(&room, "small", MB, 0);
        let big: Vec<_> = (0..4).map(|n| sending(&room, &n.to_string(), 120 * MB, n + 1)).collect();
        assert!(room.place("next", 25 * MB).is_none());
        tokio::time::advance(TIME_TO_GET_GOING).await;
        let next = room.place("next", 25 * MB).expect("a place");
        assert_eq!(big.iter().map(stays).collect::<Vec<_>>(), [false, true, true, true]);
        assert!(stays(&small));
        drop((small, big, next));
        assert_eq!((room.all_kb.available_permits(), room.big_kb.available_permits()), (ALL_KB, ALL_KB - SMALL_ONLY_KB));
    }

    #[tokio::test]
    async fn nothing_is_kept_of_a_file_that_gave_up_its_place() {
        for (gives_up, kept) in [(false, true), (true, false)] {
            let room = room();
            let (place, given_up) = room.place("amy", 3).unwrap();
            let id = place.id;
            let sent = stream::iter([Ok::<_, axum::Error>("abc")]).chain(stream::poll_fn(move |_| {
                if gives_up {
                    room.leave(&mut room.files(), id);
                }
                std::task::Poll::Ready(None)
            }));
            assert_eq!(axum::body::to_bytes(Arc::new(place).holds(given_up, Body::from_stream(sent)), 9).await.is_ok(), kept);
            assert_eq!(room.all_kb.available_permits(), 100);
        }
    }

    #[tokio::test]
    async fn a_file_keeps_its_place_until_it_is_stored() {
        let room = room();
        let (tell, mut storing) = tokio::sync::mpsc::unbounded_channel::<oneshot::Sender<&str>>();
        let up = move |file: Arriving| {
            let tell = tell.clone();
            async move {
                let who = file.0.headers()["who"].to_str().unwrap().to_owned();
                let (file, _place) = file.counted_in(room, &who).await?;
                let body = file.all().await.map_err(|_| ApiError::new(StatusCode::BAD_REQUEST, "bad body"))?;
                let (stored, wait) = oneshot::channel();
                tell.send(stored).unwrap();
                match wait.await.expect("storage went away") {
                    "stored" => Ok(body.len().to_string()),
                    _ => Err(ApiError::new(StatusCode::BAD_GATEWAY, "could not save the file")),
                }
            }
        };
        let app = Router::new().route("/up", post(up)).layer(axum::middleware::from_fn(crate::finish::writes));
        let url = format!("http://{}/up", crate::finish::tests::served(app).await);
        let send = |who: &'static str| {
            let sent = reqwest::Client::new().post(&url).header("who", who).body(vec![7; 50 * KB]).send();
            tokio::spawn(async move {
                let res = sent.await.unwrap();
                (res.status().as_u16(), res.text().await.unwrap())
            })
        };
        let busy = (503, r#"{"error":"try again"}"#.to_owned());

        let (first, second) = (send("amy"), storing.recv().await.unwrap());
        assert_eq!(room.all_kb.available_permits(), 50, "all of it is here and it still counts");
        assert_eq!(send("amy").await.unwrap(), busy, "for its sender too");
        let (other, other_stored) = (send("bob"), storing.recv().await);
        assert_eq!(send("cat").await.unwrap(), busy);
        second.send("stored").unwrap();
        assert_eq!(first.await.unwrap(), (200, "51200".to_owned()));
        assert_eq!(room.all_kb.available_permits(), 50);

        other_stored.unwrap().send("failed").unwrap();
        assert_eq!(other.await.unwrap().0, 502);
        assert_eq!(room.all_kb.available_permits(), 100);

        let (gone, left_behind) = (send("amy"), storing.recv().await.unwrap());
        gone.abort();
        assert!(gone.await.unwrap_err().is_cancelled());
        assert_eq!(room.all_kb.available_permits(), 50, "its sender left, and it is still being stored");
        left_behind.send("stored").unwrap();
        while room.all_kb.available_permits() != 100 {
            tokio::time::sleep(Duration::from_millis(5)).await;
        }

        let (panics, breaks) = (send("amy"), storing.recv().await.unwrap());
        drop(breaks);
        assert!(panics.await.unwrap_err().is_panic());
        assert_eq!(room.all_kb.available_permits(), 100);
        assert!(room.files().is_empty());
        assert!(room.senders.lock().unwrap().values().all(|sender| sender.strong_count() == 0));
    }

    pub(crate) fn a_place() -> Arc<Place<'static>> {
        Arc::new(room().place("amy", KB).unwrap().0)
    }

    #[test]
    fn a_place_is_kept_while_any_of_the_file_is() {
        let room = room();
        let place = Arc::new(room.place("amy", 50 * KB).unwrap().0);
        let file = place.keeps(Bytes::from(vec![7; 50 * KB]));
        let part = file.slice(9..99);
        drop((place, file));
        assert_eq!(room.all_kb.available_permits(), 50);
        drop(part);
        assert_eq!(room.all_kb.available_permits(), 100);
    }

    #[derive(Clone, Copy, Debug, PartialEq)]
    enum Storage {
        Busy,
        Slow,
        Silent,
        AnswersEarly(u16),
        HangsUp,
        Away,
    }

    const STORED: usize = 8 * MB;

    async fn stores(how: Storage, listener: tokio::net::TcpListener, begun: oneshot::Sender<()>) {
        if how == Storage::Away {
            drop(listener);
            return begun.send(()).unwrap();
        }
        let (mut file, _) = listener.accept().await.unwrap();
        let mut part = vec![0; 64 * KB];
        file.read_exact(&mut part[..9]).await.unwrap();
        match how {
            Storage::Silent => {
                let mut heard = 9;
                while heard < STORED {
                    heard += file.read(&mut part).await.unwrap();
                }
            }
            Storage::AnswersEarly(status) => file.write_all(format!("HTTP/1.1 {status} Said\r\ncontent-length: 2\r\n\r\nok").as_bytes()).await.unwrap(),
            Storage::HangsUp => return begun.send(()).unwrap(),
            _ => {}
        }
        begun.send(()).unwrap();
        while how == Storage::Slow {
            tokio::time::sleep(Duration::from_secs(1)).await;
            if !matches!(file.read(&mut part).await, Ok(1..)) {
                break;
            }
        }
        std::future::pending::<()>().await;
    }

    #[tokio::test]
    async fn a_place_comes_back_with_the_answer_whatever_storage_does() {
        let stays = [Storage::Busy, Storage::Slow, Storage::Silent, Storage::AnswersEarly(200), Storage::AnswersEarly(503), Storage::HangsUp, Storage::Away].map(|how| (how, false));
        for (how, leaves) in stays.into_iter().chain([(Storage::Busy, true), (Storage::Silent, true)]) {
            let room: &'static Room = Box::leak(Box::new(Room::new(ALL_KB, SMALL_ONLY_KB, OWN_KB, 0)));
            let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
            let store = crate::s3::tests::local_store(listener.local_addr().unwrap().port());
            let (begun, begins) = oneshot::channel();
            let storage = tokio::spawn(stores(how, listener, begun));
            let up = move |file: Arriving| async move {
                let (file, place) = file.counted_in(room, "amy").await?;
                let body = place.keeps(file.all().await.map_err(|_| ApiError::new(StatusCode::BAD_REQUEST, "bad body"))?);
                crate::s3::put_file(&store, "a", &body, "video/mp4").await.map_err(|_| ApiError::new(StatusCode::BAD_GATEWAY, "could not save the file"))
            };
            let uploads = Uploads::to(post(up).layer(DefaultBodyLimit::disable()));
            let mut sender = uploads.begin(STORED, &vec![7; STORED]).await;
            begins.await.unwrap();
            tokio::time::pause();
            let asked = Instant::now();
            if leaves {
                drop(sender);
            } else {
                let mut said = [0; 12];
                tokio::time::timeout(Duration::from_secs(60), sender.read_exact(&mut said)).await.expect("an answer").unwrap();
                assert_eq!(&said, if how == Storage::AnswersEarly(200) { b"HTTP/1.1 200" } else { b"HTTP/1.1 502" }, "{how:?}");
            }
            while free(room) != [ALL_KB, ALL_KB - SMALL_ONLY_KB, 0] {
                assert!(asked.elapsed() < Duration::from_secs(12), "{how:?}, leaves {leaves}: {:?} free", free(room));
                tokio::time::sleep(Duration::from_millis(5)).await;
            }
            assert!(room.files().is_empty() && room.senders.lock().unwrap().values().all(|sender| sender.strong_count() == 0));
            tokio::time::resume();
            storage.abort();
        }
    }

    #[tokio::test]
    async fn a_place_comes_back_when_the_storing_is_cancelled() {
        for how in [Storage::Busy, Storage::Slow, Storage::Silent] {
            let room: &'static Room = Box::leak(Box::new(Room::new(ALL_KB, SMALL_ONLY_KB, OWN_KB, 0)));
            let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
            let store = crate::s3::tests::local_store(listener.local_addr().unwrap().port());
            let (begun, begins) = oneshot::channel();
            let storage = tokio::spawn(stores(how, listener, begun));
            let place = Arc::new(room.place("amy", STORED).unwrap().0);
            let storing = tokio::spawn(async move {
                let file = place.keeps(Bytes::from(vec![7; STORED]));
                crate::s3::put_file(&store, "a", &file, "video/mp4").await
            });
            begins.await.unwrap();
            assert_eq!(room.all_kb.available_permits(), ALL_KB - STORED / KB);
            storing.abort();
            assert!(storing.await.unwrap_err().is_cancelled());
            for _ in 0..100 {
                tokio::task::yield_now().await;
            }
            assert_eq!(room.all_kb.available_permits(), ALL_KB, "{how:?}");
            storage.abort();
        }
    }

    #[test]
    fn a_place_comes_back_when_the_api_stops() {
        let room: &'static Room = Box::leak(Box::new(Room::new(ALL_KB, SMALL_ONLY_KB, OWN_KB, 0)));
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let store = crate::s3::tests::local_store(listener.local_addr().unwrap().port());
        let api = tokio::runtime::Runtime::new().unwrap();
        let place = Arc::new(room.place("amy", STORED).unwrap().0);
        api.spawn(async move {
            let file = place.keeps(Bytes::from(vec![7; STORED]));
            crate::s3::put_file(&store, "a", &file, "video/mp4").await
        });
        let (mut storage, _) = listener.accept().unwrap();
        std::io::Read::read_exact(&mut storage, &mut [0; 9]).unwrap();
        assert_eq!(room.all_kb.available_permits(), ALL_KB - STORED / KB);
        drop(api);
        assert_eq!(room.all_kb.available_permits(), ALL_KB);
    }

    fn free(room: &Room) -> [usize; 3] {
        [&room.all_kb, &room.big_kb, &room.arrived_kb].map(Semaphore::available_permits)
    }

    #[test]
    fn a_file_that_has_arrived_makes_room_for_the_next_while_there_is_space_beside() {
        let room = Room::new(100, 20, 60, 50);
        let whole = |who, kb| {
            let place = sending(&room, who, kb * KB, (kb * KB) as u64);
            assert!(place.arrived());
            place
        };
        let first = whole("amy", 40);
        assert_eq!(free(&room), [100, 80, 10]);
        let second = whole("amy", 40);
        assert_eq!(free(&room), [60, 80, 10], "no space beside, so it keeps its place");
        let small = whole("bob", 10);
        assert_eq!(free(&room), [60, 80, 0]);
        assert!(room.place("amy", 30 * KB).is_none(), "its sender's share counts it too");
        drop(first);
        assert_eq!(free(&room), [100, 80, 0], "it moves over once there is space");
        assert!(room.place("amy", 60 * KB).is_some());
        drop((second, small));
        assert_eq!(free(&room), [100, 80, 50]);
    }

    #[tokio::test]
    async fn a_file_that_has_arrived_counts_as_big_as_it_is() {
        let room: &'static Room = Box::leak(Box::new(Room::new(ALL_KB, SMALL_ONLY_KB, OWN_KB, 0)));
        let mut kept = Vec::new();
        for _ in 0..20 {
            let req = Request::builder().header(header::TRANSFER_ENCODING, "chunked").body(Body::from("x")).unwrap();
            let Ok((file, place)) = Arriving(req).counted_in(room, "amy").await else { panic!("no place after {}", kept.len()) };
            assert_eq!(room.all_kb.available_permits(), ALL_KB - kept.len() - BIGGEST / 1024);
            assert_eq!(file.all().await.unwrap().len(), 1);
            kept.push(place);
        }
        assert_eq!(free(room), [ALL_KB - 20, ALL_KB - SMALL_ONLY_KB - 20, 0]);
        assert_eq!(room.sender("amy").available_permits(), OWN_KB - 20);
        drop(kept);
        assert_eq!(free(room), [ALL_KB, ALL_KB - SMALL_ONLY_KB, 0]);
        assert_eq!(room.sender("amy").available_permits(), OWN_KB);
    }

    #[test]
    fn what_one_line_of_encoding_holds_never_takes_room_from_files_still_arriving() {
        let room = Room::new(ALL_KB, SMALL_ONLY_KB, OWN_KB, ARRIVED_KB);
        let waiting = WAITING_KB / (25 * 1024) + AT_ONCE;
        let encoding: Vec<_> = (0..waiting).map(|n| sending(&room, &format!("encoding {n}"), 25 * MB, 25 * MB as u64)).collect();
        assert!(encoding.iter().all(Place::arrived));
        let arriving: Vec<_> = (0..).map_while(|n| room.place(&n.to_string(), 25 * MB)).collect();
        assert_eq!(arriving.len(), 19, "as many as with nothing to encode");
    }

    #[tokio::test(start_paused = true)]
    async fn a_file_that_has_arrived_is_never_ended_however_long_it_is_stored() {
        let room = Room::new(100, 20, 100, 0);
        let (stored, slow) = (sending(&room, "amy", 50 * KB, 50 * 1024), sending(&room, "bob", 50 * KB, 2));
        assert!(stored.arrived());
        tokio::time::advance(TIME_TO_GET_GOING * 100).await;
        assert!(room.place("cat", 60 * KB).is_none());
        assert!(stays(&stored) && stays(&slow));
        assert!(room.place("cat", 50 * KB).is_some());
        assert!(stays(&stored) && !stays(&slow));
        assert!(!slow.arrived(), "too late, its place is taken");
    }

    trait Also: Sized {
        async fn also(self, more: &[u8]) -> Self;
    }

    impl Also for TcpStream {
        async fn also(mut self, more: &[u8]) -> TcpStream {
            self.write_all(more).await.unwrap();
            self
        }
    }

    #[tokio::test]
    async fn a_file_that_is_refused_is_heard_to_its_end_and_never_kept() {
        let up = |refused: bool| {
            post(move |mut file: Arriving| async move {
                let who = file.once(async { if refused { Err(ApiError::new(StatusCode::UNAUTHORIZED, "not logged in")) } else { Ok("amy") } }).await?;
                let (file, _place) = file.counted_in(room(), who).await?;
                Ok::<_, ApiError>(format!("{who} {}", file.all().await.map_err(|_| ApiError::new(StatusCode::PAYLOAD_TOO_LARGE, "too big"))?.len()))
            })
        };
        let routes = || Router::new().route("/refused", up(true)).route("/taken", up(false)).route("/small", up(false).layer(DefaultBodyLimit::max(PART * 3)));
        for (path, status, said, most) in [("/refused", 401, r#"{"error":"not logged in"}"#, 1), ("/taken", 200, "amy 40960", PARTS), ("/small", 413, r#"{"error":"too big"}"#, 4)] {
            let kept = Kept::default();
            let base = kept.served(routes()).await;
            let res = reqwest::Client::new().post(format!("{base}{path}")).body(vec![7; PARTS * PART]).send().await.unwrap();
            assert_eq!((res.status().as_u16(), res.text().await.unwrap().as_str()), (status, said), "{path}");
            assert!(kept.sent_and_most().1 <= most, "{path}: {} parts kept", kept.sent_and_most().1);
            if path != "/small" {
                assert_eq!(kept.sent_and_most().0, PARTS, "{path}: every part is heard");
            }
        }
    }

    #[tokio::test]
    #[ignore]
    async fn who_sends_a_file_is_asked_before_any_of_it_is_kept() {
        let shield = crate::shield::Config::from_vars(|k| match k {
            "SHIELD_MEDIA" => Some("1".into()),
            "SHIELD_TOKEN_KEY" => Some("A".repeat(43)),
            _ => None,
        });
        assert!(shield.media);
        let s = crate::test_state(crate::auth::tests::test_db().await, shield).await;
        let mut kept_some = Vec::new();
        for (verb, path) in [
            ("PUT", "/api/users/nobody/avatar"),
            ("PUT", "/api/users/nobody/about-file?type=image"),
            ("PUT", "/api/groups/nowhere/icon"),
            ("PUT", "/api/groups/nowhere/banner"),
            ("POST", "/api/shield/media/check?kind=image&place=dm:nobody"),
            ("POST", "/api/shield/media/check/video?place=dm:nobody"),
            ("POST", "/api/shield/blobs?id=x&token=x"),
        ] {
            let kept = Kept::default();
            let base = kept.served(crate::router(s.clone())).await;
            let res = reqwest::Client::new().request(verb.parse().unwrap(), format!("{base}{path}")).send().await.unwrap();
            let (status, said) = (res.status().as_u16(), res.text().await.unwrap());
            assert!(status == 401 && said.starts_with(r#"{"error":""#), "{path}: {status} {said}");
            let (sent, most) = kept.sent_and_most();
            assert_eq!(sent, PARTS, "{path}: every part is heard, so the answer reaches the page");
            if most > 1 {
                kept_some.push(format!("{path}: {most} of {PARTS} parts"));
            }
        }
        assert!(kept_some.is_empty(), "kept before asking who sends it:\n{}", kept_some.join("\n"));
    }
    #[tokio::test]
    #[ignore]
    async fn every_route_that_takes_a_file_counts_it_before_any_of_it_is_kept() {
        let shield = crate::shield::Config::from_vars(|k| match k {
            "SHIELD_MEDIA" => Some("1".into()),
            "SHIELD_TOKEN_KEY" => Some("A".repeat(43)),
            _ => None,
        });
        for key in ["BOARD_ANON_KEY", "BOARD_POSTER_KEY"] {
            if std::env::var(key).is_err() {
                std::env::set_var(key, "board-test-key-0123456789");
            }
        }
        let s = crate::test_state(crate::auth::tests::test_db().await, shield).await;
        let name = format!("arr{}-{}", std::process::id(), rand::random::<u16>());
        let id = crate::auth::tests::row(&s.db, &name, Some("h")).await;
        let login = crate::auth::open_login(&s.db, &crate::auth::Account { id, name: name.clone() }).await.unwrap();
        sqlx::query("INSERT INTO groups (name, badge, color, created_by_id) VALUES ($1, 'ARR', '#5865f2', $2)").bind(&name).bind(id).execute(&s.db).await.unwrap();
        sqlx::query("INSERT INTO memberships (name, group_name, user_id, owner) VALUES ($1, $1, $2, true)").bind(&name).bind(id).execute(&s.db).await.unwrap();
        let full = ROOM.place(&id.to_string(), OWN_KB * 1024).expect("nothing else of this visitor is arriving");
        let blob = Uuid::from_u128(rand::random());
        let mut wrong = Vec::new();
        for (verb, path) in [
            ("PUT", format!("/api/users/{name}/avatar")),
            ("PUT", format!("/api/users/{name}/about-file?type=image")),
            ("PUT", format!("/api/groups/{name}/icon")),
            ("PUT", format!("/api/groups/{name}/banner")),
            ("POST", "/api/shield/media/check?kind=image&place=dm:nobody".into()),
            ("POST", "/api/shield/media/check/video?place=dm:nobody".into()),
            ("POST", format!("/api/shield/blobs?id={blob}&token={}", "A".repeat(22))),
            ("POST", "/api/chat-images".into()),
            ("POST", "/api/chat-videos".into()),
            ("POST", "/api/chat-audio".into()),
            ("POST", "/api/board-images".into()),
            ("POST", "/api/board-audio".into()),
            ("POST", "/api/board-files?name=a.txt".into()),
        ] {
            let kept = Kept::default();
            let base = kept.served(crate::router(s.clone())).await;
            let res = reqwest::Client::new().request(verb.parse().unwrap(), format!("{base}{path}")).header("cookie", format!("login={login}")).body(vec![7; PARTS * PART]).send().await.unwrap();
            let (status, said) = (res.status().as_u16(), res.text().await.unwrap());
            let (sent, most) = kept.sent_and_most();
            if (status, said.as_str(), sent, most) != (503, r#"{"error":"try again"}"#, PARTS, 1) {
                wrong.push(format!("{path}: {status} {said}, {sent} parts heard, {most} kept"));
            }
        }
        drop(full);
        sqlx::query("DELETE FROM groups WHERE name = $1").bind(&name).execute(&s.db).await.unwrap();
        sqlx::query("DELETE FROM users WHERE id = $1").bind(id).execute(&s.db).await.unwrap();
        assert!(wrong.is_empty(), "not counted:\n{}", wrong.join("\n"));
    }

    #[tokio::test]
    #[ignore]
    async fn every_route_that_stores_a_file_keeps_its_place_until_then() {
        type Put = oneshot::Sender<()>;
        let shield = crate::shield::Config::from_vars(|k| match k {
            "SHIELD_MEDIA" => Some("1".into()),
            "SHIELD_TOKEN_KEY" => Some("A".repeat(43)),
            _ => None,
        });
        for key in ["BOARD_ANON_KEY", "BOARD_POSTER_KEY"] {
            if std::env::var(key).is_err() {
                std::env::set_var(key, "board-test-key-0123456789");
            }
        }
        let (tell, mut puts) = tokio::sync::mpsc::unbounded_channel::<Put>();
        let storage = Router::new().fallback(move |req: Request| {
            let tell = tell.clone();
            async move {
                if req.method() == axum::http::Method::PUT {
                    let (stored, wait) = oneshot::channel();
                    tell.send(stored).unwrap();
                    wait.await.unwrap();
                }
            }
        });
        let mut s = crate::test_state(crate::auth::tests::test_db().await, shield).await;
        s.s3.endpoint = format!("http://{}", crate::finish::tests::served(storage).await);
        let name = format!("kept{}-{}", std::process::id(), rand::random::<u16>());
        let id = crate::auth::tests::row(&s.db, &name, Some("h")).await;
        let login = crate::auth::open_login(&s.db, &crate::auth::Account { id, name: name.clone() }).await.unwrap();
        let (blob, shield_id) = (Uuid::from_u128(rand::random()), Uuid::from_u128(rand::random()));
        sqlx::query("INSERT INTO groups (name, badge, color, created_by_id, public, shield_id, shield_epoch) VALUES ($1, 'KEP', '#5865f2', $2, false, $3, 1)").bind(&name).bind(id).bind(shield_id).execute(&s.db).await.unwrap();
        sqlx::query("INSERT INTO memberships (name, group_name, user_id, owner) VALUES ($1, $1, $2, true)").bind(&name).bind(id).execute(&s.db).await.unwrap();
        let mut jpeg = Vec::new();
        image::DynamicImage::new_rgb8(97, 53).write_to(&mut std::io::Cursor::new(&mut jpeg), image::ImageFormat::Jpeg).unwrap();
        let scratch = crate::chat_videos::Scratch::new().unwrap();
        let video = crate::chat_videos::tests::clip(&scratch, 2, false);
        let voice = crate::chat_audio::tests::clip(&scratch, 2, "ogg");
        let ticket = "A".repeat(22);
        let place = serde_json::json!({ "uploader": id, "kind": "image", "bytes": jpeg.len() - 16, "place": { "kind": "group", "name": name, "shield_id": shield_id } });
        let _: () = redis::cmd("SET").arg(format!("shield:tok:{ticket}")).arg(place.to_string()).arg("EX").arg(600).query_async(&mut s.redis.clone()).await.unwrap();
        let base = format!("http://{}", crate::finish::tests::served(crate::router(s.clone())).await);
        let mut wrong = Vec::new();
        for (verb, path, file) in [
            ("PUT", format!("/api/users/{name}/avatar"), &jpeg),
            ("PUT", format!("/api/users/{name}/about-file?type=image"), &jpeg),
            ("PUT", format!("/api/users/{name}/about-file?type=video"), &video),
            ("PUT", format!("/api/groups/{name}/icon"), &jpeg),
            ("PUT", format!("/api/groups/{name}/banner"), &jpeg),
            ("POST", format!("/api/shield/blobs?id={blob}&token={ticket}"), &jpeg),
            ("POST", "/api/chat-images".into(), &jpeg),
            ("POST", "/api/chat-videos".into(), &video),
            ("POST", "/api/chat-audio".into(), &voice),
            ("POST", "/api/board-images".into(), &jpeg),
            ("POST", "/api/board-audio".into(), &voice),
            ("POST", "/api/board-files?name=a.txt".into(), &b"a note that is stored as it is".to_vec()),
            ("POST", "/api/board-files?name=a.mp4".into(), &video),
        ] {
            let counted = || ROOM.files().values().any(|there| there.heard.load(Ordering::Relaxed) == file.len() as u64);
            let sent = reqwest::Client::new().request(verb.parse().unwrap(), format!("{base}{path}")).header("cookie", format!("login={login}")).body(file.clone()).send();
            tokio::pin!(sent);
            let mut stored = Vec::new();
            let status = loop {
                tokio::select! {
                    Some(put) = puts.recv() => {
                        stored.push(counted());
                        put.send(()).unwrap();
                    }
                    res = &mut sent => break res.unwrap().status(),
                }
            };
            if !status.is_success() || stored.is_empty() || stored.contains(&false) || counted() {
                wrong.push(format!("{path}: {status}, counted while stored {stored:?}, counted after {}", counted()));
            }
        }
        for (table, by) in [("shield_blobs", "created_by"), ("board_post_files", "created_by"), ("chat_videos", "created_by"), ("chat_audio", "created_by"), ("chat_images", "created_by"), ("groups", "created_by_id"), ("users", "id")] {
            sqlx::query(&format!("DELETE FROM {table} WHERE {by} = $1")).bind(id).execute(&s.db).await.unwrap();
        }
        assert!(wrong.is_empty(), "not counted until it is stored:\n{}", wrong.join("\n"));
    }
}
