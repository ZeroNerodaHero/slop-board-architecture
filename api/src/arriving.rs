use std::collections::BTreeMap;
use std::convert::Infallible;
use std::future::Future;
use std::sync::{Arc, Mutex, PoisonError, Weak};

use axum::body::Bytes;
use axum::extract::rejection::BytesRejection;
use axum::extract::{FromRequest, Request};
use axum::http::{header, HeaderMap, StatusCode};
use tokio::sync::{OwnedSemaphorePermit, Semaphore, SemaphorePermit};

use crate::encoding::{SMALL_BYTES, TRY_AGAIN};
use crate::page_account::drop_body;
use crate::ApiError;

const ALL_KB: usize = 512 * 1024;
const SMALL_ONLY_KB: usize = 32 * 1024;
const OWN_KB: usize = 128 * 1024;
const BIGGEST: usize = 26 * 1024 * 1024;

static ROOM: Room = Room::new(ALL_KB, SMALL_ONLY_KB, OWN_KB);

struct Room {
    all_kb: Semaphore,
    big_kb: Semaphore,
    own_kb: usize,
    senders: Mutex<BTreeMap<String, Weak<Semaphore>>>,
}

struct Place<'a> {
    _own: OwnedSemaphorePermit,
    _big: SemaphorePermit<'a>,
    _all: SemaphorePermit<'a>,
}

impl Room {
    const fn new(all_kb: usize, small_only_kb: usize, own_kb: usize) -> Room {
        Room { all_kb: Semaphore::const_new(all_kb), big_kb: Semaphore::const_new(all_kb - small_only_kb), own_kb, senders: Mutex::new(BTreeMap::new()) }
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

    fn place(&self, who: &str, len: usize) -> Option<Place<'_>> {
        let kb = u32::try_from(len.div_ceil(1024)).ok()?;
        let Ok(own) = self.sender(who).try_acquire_many_owned(kb) else {
            log::warn!("file refused: one sender has {} kb arriving at most", self.own_kb);
            return None;
        };
        let big = self.big_kb.try_acquire_many(if len > SMALL_BYTES { kb } else { 0 });
        let (Ok(big), Ok(all)) = (big, self.all_kb.try_acquire_many(kb)) else {
            log::warn!("file refused: too many are arriving already");
            return None;
        };
        Some(Place { _own: own, _big: big, _all: all })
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
    _place: Place<'static>,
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

    pub(crate) async fn counted(self, who: &str) -> Result<Counted, ApiError> {
        self.counted_in(&ROOM, who).await
    }

    async fn counted_in(mut self, room: &'static Room, who: &str) -> Result<Counted, ApiError> {
        let len = announced(self.0.headers());
        let place = self.once(async { room.place(who, len).ok_or_else(|| ApiError::new(StatusCode::SERVICE_UNAVAILABLE, TRY_AGAIN)) }).await?;
        Ok(Counted { file: self.0, _place: place })
    }
}

impl Counted {
    pub(crate) async fn all(self) -> Result<Bytes, BytesRejection> {
        Bytes::from_request(self.file, &()).await
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};

    use axum::body::Body;
    use axum::extract::DefaultBodyLimit;
    use axum::http::HeaderValue;
    use axum::middleware::map_request;
    use axum::routing::post;
    use axum::Router;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpStream;
    use uuid::Uuid;
    use futures_util::{stream, StreamExt};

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
        Box::leak(Box::new(Room::new(100, 20, 60)))
    }

    #[test]
    fn ten_of_the_biggest_pictures_and_a_file_from_one_visitor_arrive_together() {
        let room = Room::new(ALL_KB, SMALL_ONLY_KB, OWN_KB);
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
        let room = Room::new(ALL_KB, SMALL_ONLY_KB, OWN_KB);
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
            let body = file.counted_in(room, &who).await?.all().await;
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
                Ok::<_, ApiError>(format!("{who} {}", file.counted_in(room(), who).await?.all().await.map_err(|_| ApiError::new(StatusCode::PAYLOAD_TOO_LARGE, "too big"))?.len()))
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
}
