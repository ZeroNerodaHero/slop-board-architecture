use std::collections::VecDeque;
use std::pin::Pin;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::task::{ready, Context, Poll};
use std::time::{Duration, Instant};

use axum::body::{Body, Bytes, HttpBody};
use axum::response::{IntoResponse, Response};
use chrono::Utc;
use futures_util::stream::{self, BoxStream, FuturesUnordered, StreamExt};
use hmac::{Hmac, Mac};
use http_body::{Frame, SizeHint};
use sha2::{Digest, Sha256};
use tokio::sync::oneshot;

use crate::sending::Sending;
use crate::OPTIONAL_PROBE;

const LOCAL_ENDPOINT: &str = "http://s3:8333";
const LOCAL_ACCESS_KEY: &str = "nodentity";
const LOCAL_SECRET_KEY: &str = "nodentity-s3";
const EMPTY_SHA256: &str = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";
const CONNECT_WITHIN: Duration = Duration::from_secs(3);
const START_WITHIN: Duration = Duration::from_secs(5);
const TRY_EVERY: Duration = Duration::from_secs(2);
const HEALTH_PROBE: Duration = Duration::from_millis(1250);
const ANSWER_WITHIN: Duration = Duration::from_secs(10);
const READ_COUNTS_FOR: Duration = Duration::from_secs(5);
const FILES_KEPT: usize = 4;
const KNOWN_WITHIN: Duration = Duration::from_millis(500);
const NEXT_FILES_AFTER: Duration = Duration::from_millis(300);
const SMALL_FILE: usize = 1024 * 1024;
const PIECE: u64 = 512 * 1024;
const ASK_AGAIN_AFTER: Duration = Duration::from_millis(if cfg!(test) { 20 } else { 500 });
const ASK_AGAIN_FOR: Duration = Duration::from_secs(if cfg!(test) { 1 } else { 15 });
const NO_FILE: &str = "health-reads-no-file";

type HmacSha256 = Hmac<Sha256>;

#[derive(Clone)]
pub(crate) struct Store {
    http: reqwest::Client,
    pub(crate) endpoint: String,
    pub(crate) bucket: String,
    region: String,
    access_key: String,
    secret_key: String,
    path_style: bool,
    local: bool,
    found: Arc<AtomicBool>,
    reads: Arc<Mutex<Reads>>,
}

#[derive(Default)]
struct Reads {
    good: VecDeque<String>,
    bad: VecDeque<String>,
    last_fine: Option<Instant>,
}

#[derive(Clone, Copy, PartialEq)]
enum Look {
    Read,
    Gone,
    Failed,
}

enum Miss {
    NoAnswer(String),
    NotYet(String),
}

struct Target {
    url: String,
    host: String,
    canonical_uri: String,
}

pub(crate) fn from_env() -> Result<Store, String> {
    let endpoint = std::env::var("S3_ENDPOINT").unwrap_or_default();
    let bucket = std::env::var("S3_BUCKET").unwrap_or_else(|_| "nodentity".into());
    let region = std::env::var("S3_REGION").unwrap_or_else(|_| "us-east-1".into());
    let access = std::env::var("S3_ACCESS_KEY").unwrap_or_default();
    let secret = std::env::var("S3_SECRET_KEY").unwrap_or_default();
    let path_style = std::env::var("S3_PATH_STYLE").unwrap_or_default();
    let config = resolve(&endpoint, &bucket, &region, &access, &secret, &path_style)?;
    if config.ignored_keys {
        log::warn!("S3_ENDPOINT is off, so S3_ACCESS_KEY and S3_SECRET_KEY are ignored. set S3_ENDPOINT to a url to use them");
    }
    let http = reqwest::Client::builder()
        .timeout(ANSWER_WITHIN)
        .connect_timeout(CONNECT_WITHIN)
        .build()
        .expect("http client");
    Ok(Store {
        http,
        endpoint: config.endpoint,
        bucket: config.bucket,
        region: config.region,
        access_key: config.access_key,
        secret_key: config.secret_key,
        path_style: config.path_style,
        local: config.local,
        found: Arc::new(AtomicBool::new(!config.local)),
        reads: Arc::default(),
    })
}

struct Resolved {
    endpoint: String,
    bucket: String,
    region: String,
    access_key: String,
    secret_key: String,
    path_style: bool,
    local: bool,
    ignored_keys: bool,
}

fn resolve(
    endpoint: &str,
    bucket: &str,
    region: &str,
    access: &str,
    secret: &str,
    path_style: &str,
) -> Result<Resolved, String> {
    let endpoint = endpoint.trim();
    let local = matches!(
        endpoint.to_ascii_lowercase().as_str(),
        "" | "off" | "0" | "false" | "no"
    );
    let bucket = bucket.trim();
    if bucket.is_empty() {
        return Err("S3_BUCKET is empty".into());
    }
    if !valid_bucket(bucket) {
        return Err(format!(
            "S3_BUCKET is {bucket:?}. use 3 to 63 of a-z 0-9 . -"
        ));
    }
    let region = {
        let r = region.trim();
        if r.is_empty() {
            "us-east-1"
        } else {
            r
        }
    };
    if local {
        return Ok(Resolved {
            endpoint: LOCAL_ENDPOINT.into(),
            bucket: bucket.to_owned(),
            region: region.to_owned(),
            access_key: LOCAL_ACCESS_KEY.into(),
            secret_key: LOCAL_SECRET_KEY.into(),
            path_style: true,
            local: true,
            ignored_keys: !access.trim().is_empty() || !secret.trim().is_empty(),
        });
    }
    let endpoint = normalize_endpoint(endpoint)?;
    let access = access.trim();
    let secret = secret.trim();
    if access.is_empty() || secret.is_empty() {
        return Err("S3_ENDPOINT is a url, so S3_ACCESS_KEY and S3_SECRET_KEY are required".into());
    }
    let path_style = match path_style.trim().to_ascii_lowercase().as_str() {
        "" => !amazon_host(&host_of(&endpoint)),
        "1" | "true" | "on" | "yes" => true,
        "0" | "false" | "off" | "no" => false,
        other => return Err(format!("S3_PATH_STYLE is {other:?}. use 1 or 0")),
    };
    Ok(Resolved {
        endpoint,
        bucket: bucket.to_owned(),
        region: region.to_owned(),
        access_key: access.to_owned(),
        secret_key: secret.to_owned(),
        path_style,
        local: false,
        ignored_keys: false,
    })
}

pub(crate) async fn start(store: &Store, db: &sqlx::PgPool) {
    let knowing = tokio::spawn(know_files(store.clone(), db.clone()));
    ensure(store).await;
    if tokio::time::timeout(KNOWN_WITHIN, knowing).await.is_err() {
        log::warn!("s3: starting before the database named a stored file");
    }
}

async fn know_files(store: Store, db: sqlx::PgPool) {
    match crate::ask_postgres(db, |conn| Box::pin(crate::chat_images::some_stored(conn, FILES_KEPT))).await {
        Ok(keys) => store.reads().told(&keys),
        Err(e) => log::warn!("s3: the database named no stored file: {e}"),
    }
}

async fn ensure(store: &Store) {
    if store.local {
        log::info!(
            "s3: the container at {}, bucket {}",
            store.endpoint,
            store.bucket
        );
        let (tell, told) = oneshot::channel();
        tokio::spawn(set_up(store.clone(), tell));
        if !matches!(tokio::time::timeout(START_WITHIN, told).await, Ok(Ok(true))) {
            log::warn!("s3: starting without it. pictures and uploads fail until it answers");
        }
        return;
    }
    log::info!("s3: {}, bucket {}", store.endpoint, store.bucket);
    match tokio::time::timeout(OPTIONAL_PROBE, head_bucket(store)).await {
        Ok(Ok(status)) if (200..300).contains(&status) => {
            log::info!("s3: bucket {} answers", store.bucket)
        }
        Ok(Ok(404)) => log::warn!(
            "s3: bucket {} is not there. create it on that account; this box will not",
            store.bucket
        ),
        Ok(Ok(status)) => log::warn!("s3: bucket {} answered {status}", store.bucket),
        Ok(Err(e)) => log::warn!("s3: {e}"),
        Err(_) => log::warn!("s3: no answer in {}ms", OPTIONAL_PROBE.as_millis()),
    }
}

async fn set_up(store: Store, tell: oneshot::Sender<bool>) {
    let mut tell = Some(tell);
    let mut said = String::new();
    loop {
        let (answered, why) = match find_bucket(&store).await {
            Ok(how) => {
                log::info!("s3: {how} {}", store.bucket);
                if let Some(tell) = tell.take() {
                    let _ = tell.send(true);
                }
                return;
            }
            Err(Miss::NotYet(why)) => (true, why),
            Err(Miss::NoAnswer(why)) => (false, why),
        };
        if why != said {
            log::warn!("{why}");
            said = why;
        }
        if let Some(tell) = tell.take_if(|_| !answered) {
            let _ = tell.send(false);
        }
        tokio::time::sleep(TRY_EVERY).await;
    }
}

async fn find_bucket(store: &Store) -> Result<&'static str, Miss> {
    let how = match head_bucket(store).await {
        Ok(status) if (200..300).contains(&status) => "found bucket",
        Ok(404) => match create_bucket(store).await {
            Ok(()) => "created bucket",
            Err(e) => return Err(Miss::NotYet(format!("s3: could not create bucket {}: {e}", store.bucket))),
        },
        Ok(status) => return Err(Miss::NotYet(format!("s3: bucket {} answered {status}", store.bucket))),
        Err(e) => return Err(Miss::NoAnswer(format!("s3 not ready: {e}"))),
    };
    store.found.store(true, Ordering::Relaxed);
    Ok(how)
}

pub(crate) async fn ready(store: &Store) -> bool {
    let bucket = async { tokio::time::timeout(HEALTH_PROBE, bucket_answers(store)).await.unwrap_or(false) };
    let (bucket, files) = tokio::join!(bucket, files_answer(store));
    bucket && files
}

async fn bucket_answers(store: &Store) -> bool {
    let there = matches!(head_bucket(store).await, Ok(status) if (200..300).contains(&status));
    if there {
        store.found.store(true, Ordering::Relaxed);
    }
    there
}

async fn files_answer(store: &Store) -> bool {
    let Some(files) = store.reads().to_ask() else { return true };
    let until = tokio::time::Instant::now() + HEALTH_PROBE;
    let mut rest = files.iter().map(String::as_str).chain([NO_FILE]);
    let mut looks: FuturesUnordered<_> = rest.next().into_iter().map(|key| look(store, key)).collect();
    let (mut broken, mut answers, mut all_asked) = (files.len(), false, false);
    while !answers || broken >= FILES_KEPT {
        let wait = if all_asked { until } else { until.min(tokio::time::Instant::now() + NEXT_FILES_AFTER) };
        match tokio::time::timeout_at(wait, looks.next()).await {
            Ok(Some((_, Look::Read))) => return true,
            Ok(Some((NO_FILE, seen))) => answers = seen == Look::Gone,
            Ok(Some((_, Look::Gone))) => broken -= 1,
            Ok(Some((_, Look::Failed))) => {}
            Ok(None) | Err(_) if all_asked => return false,
            Ok(None) | Err(_) => {}
        }
        if !all_asked {
            looks.extend(rest.by_ref().map(|key| look(store, key)));
            all_asked = true;
        }
    }
    store.reads().last_fine = Some(Instant::now());
    true
}

async fn look<'a>(store: &Store, key: &'a str) -> (&'a str, Look) {
    let seen = match signed(store, "GET", Some(key), EMPTY_SHA256, None) {
        Ok(ask) => match ask.header("range", "bytes=0-0").send().await {
            Ok(res) if matches!(res.status().as_u16(), 404 | 416) => Look::Gone,
            Ok(mut res) if res.status().is_success() => res.chunk().await.map_or(Look::Failed, |_| Look::Read),
            _ => Look::Failed,
        },
        Err(_) => Look::Failed,
    };
    store.reads().looked(key, seen);
    (key, seen)
}

pub(crate) async fn wait(store: &Store, most: Duration) {
    let until = tokio::time::Instant::now() + most;
    while !store.found.load(Ordering::Relaxed) && tokio::time::Instant::now() < until {
        tokio::time::sleep(Duration::from_millis(500)).await;
    }
}

fn no_key(store: &Store, found: bool, status: u16) -> Result<bool, String> {
    if status != 404 || found {
        return Ok(status == 404);
    }
    Err(format!("s3: bucket {} is not there yet", store.bucket))
}

pub(crate) async fn put(
    store: &Store,
    key: &str,
    body: &[u8],
    content_type: &str,
) -> Result<(), String> {
    put_file(store, key, &Bytes::copy_from_slice(body), content_type).await
}

pub(crate) async fn put_file(store: &Store, key: &str, body: &Bytes, content_type: &str) -> Result<(), String> {
    check_key(key)?;
    let req = signed(store, "PUT", Some(key), &sha256_hex(body), Some(content_type))?;
    let started = std::time::Instant::now();
    let (sending, res) = Sending::ask(body, req, ANSWER_WITHIN).await;
    if let Some(res) = &res {
        note("PUT", "object", started, res);
    } else {
        let why = || ("timeout".to_owned(), "operation timed out".to_owned());
        crate::timings::record_noted("s3", "PUT", "object", crate::timings::Dir::Inter, started.elapsed(), crate::timings::Outcome::Failed, why);
    }
    let put = match res {
        None => Err(format!("s3 put {key}: no answer in {} s", ANSWER_WITHIN.as_secs())),
        Some(Err(e)) => Err(e.to_string()),
        Some(Ok(res)) if res.status().is_success() => Ok(()),
        Some(Ok(res)) => Err(format!("s3 put {key}: {} {}", res.status().as_u16(), clip(&res.text().await.unwrap_or_default()))),
    };
    sending.end().await;
    put
}

pub(crate) async fn get(store: &Store, key: &str) -> Result<Option<Vec<u8>>, String> {
    check_key(key)?;
    let got = fetch(store, key).await;
    store.reads().got(key, got.as_ref().map(|file| file.as_ref().map(Vec::len)).map_err(|_| ()));
    got
}

async fn fetch(store: &Store, key: &str) -> Result<Option<Vec<u8>>, String> {
    let found = store.found.load(Ordering::Relaxed);
    let res = send(store, "GET", Some(key)).await?;
    let status = res.status().as_u16();
    if no_key(store, found, status)? {
        return Ok(None);
    }
    if (200..300).contains(&status) {
        return res
            .bytes()
            .await
            .map(|b| Some(b.into()))
            .map_err(|e| e.to_string());
    }
    Err(format!(
        "s3 get {key}: {status} {}",
        clip(&res.text().await.unwrap_or_default())
    ))
}

pub(crate) async fn length(store: &Store, key: &str) -> Result<Option<u64>, String> {
    match part(store, key, 0, 0).await? {
        Some((_, Some(len))) => Ok(Some(len)),
        Some(_) => Err(format!("s3 get {key}: no length")),
        None => Ok(None),
    }
}

pub(crate) async fn get_range(store: &Store, key: &str, start: u64, end: u64) -> Result<Option<Vec<u8>>, String> {
    Ok(part(store, key, start, end).await?.map(|(bytes, _)| bytes))
}

async fn part(store: &Store, key: &str, start: u64, end: u64) -> Result<Option<(Vec<u8>, Option<u64>)>, String> {
    check_key(key)?;
    let found = store.found.load(Ordering::Relaxed);
    let res = send_with(store, "GET", Some(key), Some(format!("bytes={start}-{end}"))).await?;
    let status = res.status().as_u16();
    if no_key(store, found, status)? {
        return Ok(None);
    }
    if status == 206 || status == 200 {
        let mut len = res.headers().get("content-range").and_then(|range| range.to_str().ok()?.rsplit_once('/')?.1.parse().ok());
        let mut bytes: Vec<u8> = res.bytes().await.map_err(|e| e.to_string())?.into();
        if status == 200 {
            len = Some(bytes.len() as u64);
            bytes.truncate((end as usize).saturating_add(1));
            bytes.drain(..(start as usize).min(bytes.len()));
        }
        return Ok(Some((bytes, len)));
    }
    Err(format!(
        "s3 get {key} {start}-{end}: {status} {}",
        clip(&res.text().await.unwrap_or_default())
    ))
}

pub(crate) struct Pieces {
    pieces: BoxStream<'static, Result<Bytes, String>>,
    left: u64,
}

pub(crate) async fn open(store: &Store, key: &str, range: Option<(u64, u64)>, len: u64) -> Result<Option<Pieces>, String> {
    let (start, end) = range.unwrap_or((0, len.saturating_sub(1)));
    if end - start < PIECE {
        let file = match range {
            Some(_) => get_range(store, key, start, end).await?,
            None => get(store, key).await?,
        };
        return Ok(file.map(|file| Pieces { left: file.len() as u64, pieces: stream::iter([Ok(file.into())]).boxed() }));
    }
    let count = move |store: &Store, key: &str, got: Result<Option<usize>, ()>| {
        if range.is_none() {
            store.reads().got(key, got);
        }
    };
    let got = part(store, key, start, start + PIECE - 1).await.and_then(|got| match got {
        Some((first, Some(stored))) => Ok(Some((first, stored))),
        Some(_) => Err(format!("s3 get {key}: no length")),
        None => Ok(None),
    });
    if got.is_err() {
        count(store, key, Err(()));
    }
    let Some((first, stored)) = got? else { return Ok(None) };
    let until = if range.is_some() { stored.min(end + 1) } else { stored };
    let from = start + first.len() as u64;
    if from >= until {
        count(store, key, Ok(Some(first.len())));
    }
    let rest = stream::try_unfold((store.clone(), key.to_owned(), from), move |(store, key, from)| async move {
        if from >= until {
            return Ok(None);
        }
        let next = until.min(from + PIECE);
        let asked = Instant::now();
        let got = loop {
            match part(&store, &key, from, next - 1).await {
                Err(_) if asked.elapsed() + ASK_AGAIN_AFTER < ASK_AGAIN_FOR => tokio::time::sleep(ASK_AGAIN_AFTER).await,
                got => break got,
            }
        };
        let why = match got {
            Ok(Some((piece, _))) if piece.len() as u64 == next - from => {
                if next == until {
                    count(&store, &key, Ok(Some(until as usize)));
                }
                return Ok(Some((piece.into(), (store, key, next))));
            }
            Ok(Some((piece, _))) => format!("{} bytes", piece.len()),
            Ok(None) => "gone".to_owned(),
            Err(e) => e,
        };
        count(&store, &key, Err(()));
        log::warn!("s3 get {key} {from}-{}, in the middle of the file: {why}", next - 1);
        Err(why)
    });
    Ok(Some(Pieces { left: until.saturating_sub(start), pieces: stream::iter([Ok(first.into())]).chain(rest).boxed() }))
}

impl Pieces {
    pub(crate) fn len(&self) -> u64 {
        self.left
    }
}

impl HttpBody for Pieces {
    type Data = Bytes;
    type Error = String;

    fn poll_frame(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Option<Result<Frame<Bytes>, String>>> {
        let piece = ready!(self.pieces.poll_next_unpin(cx));
        if let Some(Ok(bytes)) = &piece {
            self.left = self.left.saturating_sub(bytes.len() as u64);
        }
        Poll::Ready(piece.map(|piece| piece.map(Frame::data)))
    }

    fn is_end_stream(&self) -> bool {
        self.left == 0
    }

    fn size_hint(&self) -> SizeHint {
        SizeHint::with_exact(self.left)
    }
}

impl IntoResponse for Pieces {
    fn into_response(self) -> Response {
        Body::new(self).into_response()
    }
}

pub(crate) async fn delete(store: &Store, key: &str) -> Result<(), String> {
    check_key(key)?;
    let found = store.found.load(Ordering::Relaxed);
    let res = send(store, "DELETE", Some(key)).await?;
    let status = res.status().as_u16();
    if (200..300).contains(&status) || no_key(store, found, status)? {
        return Ok(());
    }
    Err(format!(
        "s3 delete {key}: {status} {}",
        clip(&res.text().await.unwrap_or_default())
    ))
}

async fn head_bucket(store: &Store) -> Result<u16, String> {
    let res = send(store, "HEAD", None).await?;
    Ok(res.status().as_u16())
}

async fn create_bucket(store: &Store) -> Result<(), String> {
    let res = send(store, "PUT", None).await?;
    let status = res.status().as_u16();
    if (200..300).contains(&status) || status == 409 {
        return Ok(());
    }
    Err(format!(
        "{status} {}",
        clip(&res.text().await.unwrap_or_default())
    ))
}

async fn send(store: &Store, method: &str, key: Option<&str>) -> Result<reqwest::Response, String> {
    send_with(store, method, key, None).await
}

async fn send_with(store: &Store, method: &str, key: Option<&str>, range: Option<String>) -> Result<reqwest::Response, String> {
    let op = match (key, range.is_some()) {
        (None, _) => "bucket",
        (Some(_), true) => "object range",
        (Some(_), false) => "object",
    };
    let mut req = signed(store, method, key, EMPTY_SHA256, None)?;
    if let Some(range) = range {
        req = req.header("range", range);
    }
    if method == "PUT" {
        req = req.body(Bytes::new());
    }
    let started = std::time::Instant::now();
    let res = req.send().await;
    note(method, op, started, &res);
    res.map_err(|e| e.to_string())
}

fn note(method: &str, op: &str, started: std::time::Instant, res: &reqwest::Result<reqwest::Response>) {
    let outcome = match res {
        Ok(r) => crate::timings::outcome(r.status().as_u16()),
        Err(_) => crate::timings::Outcome::Failed,
    };
    crate::timings::record_noted("s3", method, op, crate::timings::Dir::Inter, started.elapsed(), outcome, || crate::timings::reqwest_why(res));
}

fn signed(store: &Store, method: &str, key: Option<&str>, payload_hash: &str, content_type: Option<&str>) -> Result<reqwest::RequestBuilder, String> {
    let target = store.target(key)?;
    let amz_date = Utc::now().format("%Y%m%dT%H%M%SZ").to_string();
    let mut headers = vec![
        ("host".to_owned(), target.host.clone()),
        ("x-amz-content-sha256".to_owned(), payload_hash.to_owned()),
        ("x-amz-date".to_owned(), amz_date.clone()),
    ];
    if let Some(ct) = content_type {
        headers.push(("content-type".to_owned(), ct.to_owned()));
    }
    let authorization = authorization(
        method,
        &target.canonical_uri,
        "",
        &headers,
        payload_hash,
        &store.access_key,
        &store.secret_key,
        &store.region,
        &amz_date,
    );
    let http_method = reqwest::Method::from_bytes(method.as_bytes()).map_err(|e| e.to_string())?;
    let mut req = store
        .http
        .request(http_method, &target.url)
        .header("x-amz-content-sha256", payload_hash)
        .header("x-amz-date", &amz_date)
        .header("authorization", authorization);
    if let Some(ct) = content_type {
        req = req.header("content-type", ct);
    }
    Ok(req)
}

fn keep(files: &mut VecDeque<String>, key: &str) {
    if files.iter().any(|k| k == key) {
        return;
    }
    if files.len() == FILES_KEPT {
        files.pop_front();
    }
    files.push_back(key.to_owned());
}

impl Reads {
    fn to_ask(&mut self) -> Option<Vec<String>> {
        if self.last_fine.is_some_and(|at| at.elapsed() < READ_COUNTS_FOR) {
            return None;
        }
        self.good.rotate_left(usize::from(!self.good.is_empty()));
        Some(self.good.iter().chain(&self.bad).take(FILES_KEPT).cloned().collect())
    }

    fn looked(&mut self, key: &str, seen: Look) {
        match seen {
            Look::Read => self.read(key, 1),
            Look::Gone => {
                self.good.retain(|k| k != key);
                self.bad.retain(|k| k != key);
            }
            Look::Failed => {}
        }
    }

    fn got(&mut self, key: &str, got: Result<Option<usize>, ()>) {
        match got {
            Ok(Some(size)) => self.read(key, size),
            Ok(None) => {}
            Err(_) if self.good.iter().any(|k| k == key) => {}
            Err(_) => keep(&mut self.bad, key),
        }
    }

    fn told(&mut self, keys: &[String]) {
        for key in keys {
            if self.good.len() < FILES_KEPT && !self.good.contains(key) {
                self.bad.retain(|k| k != key);
                self.good.push_front(key.clone());
            }
        }
    }

    fn read(&mut self, key: &str, size: usize) {
        self.last_fine = Some(Instant::now());
        self.bad.clear();
        if (1..=SMALL_FILE).contains(&size) && key != NO_FILE {
            keep(&mut self.good, key);
        }
    }
}

impl Store {
    fn reads(&self) -> MutexGuard<'_, Reads> {
        self.reads.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn target(&self, key: Option<&str>) -> Result<Target, String> {
        let (scheme, host) = split_endpoint(&self.endpoint)?;
        let key_path = match key {
            None => String::new(),
            Some(k) => format!("/{}", encode_key(k)),
        };
        let (host, canonical_uri) = if self.path_style {
            (
                host.to_owned(),
                format!("/{}{key_path}", uri_encode(&self.bucket)),
            )
        } else if key_path.is_empty() {
            (format!("{}.{host}", self.bucket), "/".to_owned())
        } else {
            (format!("{}.{host}", self.bucket), key_path)
        };
        Ok(Target {
            url: format!("{scheme}://{host}{canonical_uri}"),
            host,
            canonical_uri,
        })
    }
}

fn normalize_endpoint(endpoint: &str) -> Result<String, String> {
    let endpoint = endpoint.trim().trim_end_matches('/');
    let host = endpoint
        .strip_prefix("https://")
        .or_else(|| endpoint.strip_prefix("http://"))
        .ok_or_else(|| format!("S3_ENDPOINT is {endpoint:?}. it is off, or an http(s) url"))?;
    if host.is_empty() || host.contains('/') {
        return Err(format!("S3_ENDPOINT is {endpoint:?}. a host, not a path"));
    }
    Ok(endpoint.to_owned())
}

fn split_endpoint(endpoint: &str) -> Result<(&str, &str), String> {
    if let Some(host) = endpoint.strip_prefix("https://") {
        Ok(("https", host))
    } else if let Some(host) = endpoint.strip_prefix("http://") {
        Ok(("http", host))
    } else {
        Err(format!("S3_ENDPOINT is {endpoint:?}"))
    }
}

fn host_of(endpoint: &str) -> String {
    split_endpoint(endpoint)
        .map(|(_, host)| host.split('/').next().unwrap_or(host).to_owned())
        .unwrap_or_default()
}

fn amazon_host(host: &str) -> bool {
    let host = host.split(':').next().unwrap_or(host);
    host.ends_with(".amazonaws.com") || host.ends_with(".amazonaws.com.cn")
}

fn valid_bucket(name: &str) -> bool {
    let b = name.as_bytes();
    (3..=63).contains(&b.len())
        && !name.starts_with('-')
        && !name.ends_with('-')
        && !name.starts_with('.')
        && !name.ends_with('.')
        && !name.contains("..")
        && b.iter()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || *c == b'-' || *c == b'.')
}

fn check_key(key: &str) -> Result<(), String> {
    if key.is_empty()
        || key.starts_with('/')
        || key.ends_with('/')
        || key
            .split('/')
            .any(|part| part.is_empty() || part == "." || part == "..")
    {
        return Err(format!("bad s3 key {key:?}"));
    }
    Ok(())
}

fn clip(s: &str) -> String {
    let s = s.trim();
    s.chars().take(200).collect()
}

fn authorization(
    method: &str,
    canonical_uri: &str,
    canonical_query: &str,
    headers: &[(String, String)],
    payload_hash: &str,
    access_key: &str,
    secret_key: &str,
    region: &str,
    amz_date: &str,
) -> String {
    let mut headers = headers.to_vec();
    headers.sort_by(|a, b| a.0.cmp(&b.0));
    let canonical_headers: String = headers
        .iter()
        .map(|(k, v)| format!("{k}:{}\n", v.trim()))
        .collect();
    let signed: String = headers
        .iter()
        .map(|(k, _)| k.as_str())
        .collect::<Vec<_>>()
        .join(";");
    let canonical = format!("{method}\n{canonical_uri}\n{canonical_query}\n{canonical_headers}\n{signed}\n{payload_hash}");
    let date = &amz_date[..8];
    let scope = format!("{date}/{region}/s3/aws4_request");
    let string_to_sign = format!(
        "AWS4-HMAC-SHA256\n{amz_date}\n{scope}\n{}",
        sha256_hex(canonical.as_bytes())
    );
    let key = signing_key(secret_key, date, region);
    let signature = hex_encode(&hmac_sha256(&key, string_to_sign.as_bytes()));
    format!("AWS4-HMAC-SHA256 Credential={access_key}/{scope},SignedHeaders={signed},Signature={signature}")
}

fn signing_key(secret: &str, date: &str, region: &str) -> Vec<u8> {
    let k_date = hmac_sha256(format!("AWS4{secret}").as_bytes(), date.as_bytes());
    let k_region = hmac_sha256(&k_date, region.as_bytes());
    let k_service = hmac_sha256(&k_region, b"s3");
    hmac_sha256(&k_service, b"aws4_request")
}

fn hmac_sha256(key: &[u8], data: &[u8]) -> Vec<u8> {
    let mut mac = HmacSha256::new_from_slice(key).expect("hmac key");
    mac.update(data);
    mac.finalize().into_bytes().to_vec()
}

fn sha256_hex(data: &[u8]) -> String {
    hex_encode(&Sha256::digest(data))
}

fn hex_encode(bytes: &[u8]) -> String {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut out = String::with_capacity(bytes.len() * 2);
    for b in bytes {
        out.push(HEX[(b >> 4) as usize] as char);
        out.push(HEX[(b & 0xf) as usize] as char);
    }
    out
}

fn uri_encode(s: &str) -> String {
    let mut out = String::new();
    for b in s.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'.' | b'_' | b'~' => {
                out.push(b as char)
            }
            _ => out.push_str(&format!("%{b:02X}")),
        }
    }
    out
}

fn encode_key(key: &str) -> String {
    key.split('/').map(uri_encode).collect::<Vec<_>>().join("/")
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    #[test]
    fn empty_body_hashes_to_the_well_known_value() {
        assert_eq!(sha256_hex(b""), EMPTY_SHA256);
    }

    #[test]
    fn signs_the_aws_get_object_example() {
        let headers = vec![
            ("host".into(), "examplebucket.s3.amazonaws.com".into()),
            ("range".into(), "bytes=0-9".into()),
            ("x-amz-content-sha256".into(), EMPTY_SHA256.into()),
            ("x-amz-date".into(), "20130524T000000Z".into()),
        ];
        let got = authorization(
            "GET",
            "/test.txt",
            "",
            &headers,
            EMPTY_SHA256,
            "AKIAIOSFODNN7EXAMPLE",
            "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
            "us-east-1",
            "20130524T000000Z",
        );
        assert_eq!(
            got,
            "AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request,SignedHeaders=host;range;x-amz-content-sha256;x-amz-date,Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41"
        );
    }

    #[test]
    fn off_is_the_container_and_ignores_a_real_key() {
        let c = resolve("off", "nodentity", "us-east-1", "AKIA", "secret", "0").unwrap();
        assert!(c.local);
        assert!(c.path_style);
        assert_eq!(c.endpoint, LOCAL_ENDPOINT);
        assert_eq!(c.access_key, LOCAL_ACCESS_KEY);
        assert_eq!(c.secret_key, LOCAL_SECRET_KEY);
        assert!(c.ignored_keys);
        let bare = resolve("  ", "nodentity", "", "", "", "").unwrap();
        assert!(bare.local);
        assert_eq!(bare.region, "us-east-1");
        assert!(!bare.ignored_keys);
    }

    #[test]
    fn a_url_uses_that_bucket() {
        let aws = resolve(
            "https://s3.us-east-1.amazonaws.com/",
            "my-bucket",
            "us-east-1",
            "AKIA",
            "secret",
            "",
        )
        .unwrap();
        assert!(!aws.local);
        assert!(!aws.path_style);
        assert_eq!(aws.endpoint, "https://s3.us-east-1.amazonaws.com");
        let r2 = resolve(
            "https://abc.r2.cloudflarestorage.com",
            "my-bucket",
            "auto",
            "key",
            "secret",
            "",
        )
        .unwrap();
        assert!(r2.path_style);
        let forced = resolve(
            "https://s3.us-east-1.amazonaws.com",
            "my-bucket",
            "us-east-1",
            "key",
            "secret",
            "1",
        )
        .unwrap();
        assert!(forced.path_style);
        assert!(resolve(
            "https://s3.us-east-1.amazonaws.com",
            "my-bucket",
            "us-east-1",
            "",
            "secret",
            ""
        )
        .is_err());
        assert!(resolve("ftp://x", "my-bucket", "us-east-1", "k", "s", "").is_err());
        assert!(resolve("off", "NO", "us-east-1", "", "", "").is_err());
    }

    #[test]
    fn path_style_url_keeps_the_port_in_the_host() {
        let c = resolve("off", "nodentity", "us-east-1", "", "", "").unwrap();
        let store = Store {
            http: reqwest::Client::new(),
            endpoint: c.endpoint,
            bucket: c.bucket,
            region: c.region,
            access_key: c.access_key,
            secret_key: c.secret_key,
            path_style: c.path_style,
            local: c.local,
            found: Arc::default(),
            reads: Arc::default(),
        };
        let t = store.target(Some("a b/c")).unwrap();
        assert_eq!(t.url, "http://s3:8333/nodentity/a%20b/c");
        assert_eq!(t.host, "s3:8333");
        assert_eq!(t.canonical_uri, "/nodentity/a%20b/c");
        let root = store.target(None).unwrap();
        assert_eq!(root.url, "http://s3:8333/nodentity");
        assert_eq!(root.canonical_uri, "/nodentity");
    }

    #[test]
    fn virtual_host_puts_the_bucket_in_the_host() {
        let c = resolve(
            "https://s3.us-east-1.amazonaws.com",
            "my-bucket",
            "us-east-1",
            "k",
            "s",
            "0",
        )
        .unwrap();
        let store = Store {
            http: reqwest::Client::new(),
            endpoint: c.endpoint,
            bucket: c.bucket,
            region: c.region,
            access_key: c.access_key,
            secret_key: c.secret_key,
            path_style: c.path_style,
            local: c.local,
            found: Arc::default(),
            reads: Arc::default(),
        };
        let t = store.target(Some("dir/file.txt")).unwrap();
        assert_eq!(
            t.url,
            "https://my-bucket.s3.us-east-1.amazonaws.com/dir/file.txt"
        );
        assert_eq!(t.host, "my-bucket.s3.us-east-1.amazonaws.com");
        assert_eq!(t.canonical_uri, "/dir/file.txt");
    }

    #[test]
    fn local_login_matches_the_compose_file() {
        let compose = include_str!("../../docker-compose.yml");
        assert!(
            compose.contains("AWS_ACCESS_KEY_ID: nodentity"),
            "s3.rs signs as nodentity"
        );
        assert!(
            compose.contains("AWS_SECRET_ACCESS_KEY: nodentity-s3"),
            "s3.rs signs with nodentity-s3"
        );
    }

    #[test]
    fn keys_reject_a_walk_up() {
        assert!(check_key("a/b").is_ok());
        assert!(check_key("../x").is_err());
        assert!(check_key("/a").is_err());
        assert!(check_key("a/").is_err());
        assert!(check_key("").is_err());
    }

    #[tokio::test]
    #[ignore]
    async fn roundtrip_against_a_bucket() {
        let store = Store {
            http: reqwest::Client::new(),
            endpoint: "http://127.0.0.1:8333".into(),
            bucket: "nodentity".into(),
            region: "us-east-1".into(),
            access_key: LOCAL_ACCESS_KEY.into(),
            secret_key: LOCAL_SECRET_KEY.into(),
            path_style: true,
            local: true,
            found: Arc::default(),
            reads: Arc::default(),
        };
        assert!(find_bucket(&store).await.is_ok());
        let key = format!("roundtrip-{}", std::process::id());
        put(&store, &key, b"hello", "text/plain").await.unwrap();
        assert_eq!(
            get(&store, &key).await.unwrap().as_deref(),
            Some(&b"hello"[..])
        );
        delete(&store, &key).await.unwrap();
        assert!(get(&store, &key).await.unwrap().is_none());
    }

    type Buckets = Arc<std::sync::Mutex<Vec<String>>>;

    pub(crate) fn local_store(port: u16) -> Store {
        let http = reqwest::Client::builder().no_proxy().timeout(Duration::from_secs(10)).build().unwrap();
        Store {
            http,
            endpoint: format!("http://127.0.0.1:{port}"),
            bucket: "nodentity".into(),
            region: "us-east-1".into(),
            access_key: LOCAL_ACCESS_KEY.into(),
            secret_key: LOCAL_SECRET_KEY.into(),
            path_style: true,
            local: true,
            found: Arc::default(),
            reads: Arc::default(),
        }
    }

    #[derive(Clone, Default)]
    pub(crate) struct Bucket {
        held: Arc<std::sync::Mutex<std::collections::BTreeSet<String>>>,
        down: Arc<std::sync::atomic::AtomicBool>,
    }

    impl Bucket {
        pub(crate) async fn open() -> (Bucket, Store) {
            let bucket = Bucket::default();
            let (listener, seen) = (tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap(), bucket.clone());
            let store = local_store(listener.local_addr().unwrap().port());
            let app = axum::Router::new().fallback(move |method: axum::http::Method, uri: axum::http::Uri| std::future::ready(seen.answer(&method, uri.path())));
            tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
            (bucket, store)
        }

        fn answer(&self, method: &axum::http::Method, path: &str) -> axum::http::StatusCode {
            use axum::http::StatusCode;
            let key = path.trim_start_matches("/nodentity").trim_matches('/').to_owned();
            let mut held = self.held.lock().unwrap();
            if self.down.load(Ordering::SeqCst) {
                return StatusCode::INTERNAL_SERVER_ERROR;
            }
            match method.as_str() {
                "PUT" => {
                    held.insert(key);
                    StatusCode::OK
                }
                "DELETE" => {
                    held.remove(&key);
                    StatusCode::NO_CONTENT
                }
                _ if key.is_empty() || held.contains(&key) => StatusCode::OK,
                _ => StatusCode::NOT_FOUND,
            }
        }

        pub(crate) fn put(&self, key: String) {
            self.held.lock().unwrap().insert(key);
        }

        pub(crate) fn holds(&self, id: uuid::Uuid) -> bool {
            self.held.lock().unwrap().iter().any(|key| key.contains(&id.to_string()))
        }

        pub(crate) fn set_down(&self, down: bool) {
            self.down.store(down, Ordering::SeqCst);
        }
    }

    fn a_port() -> (std::net::TcpListener, Store) {
        let socket = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        socket.set_nonblocking(true).unwrap();
        let store = local_store(socket.local_addr().unwrap().port());
        (socket, store)
    }

    fn hangs_up(socket: &std::net::TcpListener) -> tokio::task::JoinHandle<()> {
        let listener = tokio::net::TcpListener::from_std(socket.try_clone().unwrap()).unwrap();
        tokio::spawn(async move { while listener.accept().await.is_ok() {} })
    }

    fn empty_storage(socket: std::net::TcpListener, slow: Duration) -> (Buckets, tokio::task::JoinHandle<()>) {
        let made = Buckets::default();
        let held = made.clone();
        let answer = move |method: axum::http::Method, uri: axum::http::Uri| {
            let held = held.clone();
            async move {
                tokio::time::sleep(slow).await;
                let path = uri.path().trim_matches('/').to_owned();
                let mut held = held.lock().unwrap();
                let bucket = held.iter().any(|b| b == "nodentity");
                if method == axum::http::Method::PUT && (bucket || path == "nodentity") {
                    held.push(path);
                    return axum::http::StatusCode::OK;
                }
                if bucket && held.contains(&path) { axum::http::StatusCode::OK } else { axum::http::StatusCode::NOT_FOUND }
            }
        };
        let listener = tokio::net::TcpListener::from_std(socket).unwrap();
        let serving = tokio::spawn(async move { axum::serve(listener, axum::Router::new().fallback(answer)).await.unwrap() });
        (made, serving)
    }

    #[tokio::test]
    async fn a_start_without_storage_goes_on_and_picks_it_up_when_it_comes() {
        let (socket, store) = a_port();
        let down = hangs_up(&socket);
        tokio::time::timeout(Duration::from_secs(4), ensure(&store)).await.expect("the start waits for storage, so the api opens no port");
        assert!(!ready(&store).await, "health says storage is there while it is not");
        assert!(get(&store, "avatars/a.jpg").await.is_err());
        down.abort();
        let _ = down.await;
        let (made, serving) = empty_storage(socket, Duration::ZERO);
        for _ in 0..80 {
            if ready(&store).await {
                break;
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
        assert!(ready(&store).await, "storage is back and nothing picked it up");
        assert_eq!(*made.lock().unwrap(), ["nodentity"], "the bucket is made once");
        put(&store, "avatars/a.jpg", b"x", "image/jpeg").await.unwrap();
        assert!(get(&store, "avatars/a.jpg").await.unwrap().is_some());
        assert_eq!(get(&store, "avatars/b.jpg").await, Ok(None));
        serving.abort();
        let _ = serving.await;
    }

    #[tokio::test]
    async fn a_start_with_slow_storage_waits_for_its_bucket() {
        let (socket, store) = a_port();
        let (_, serving) = empty_storage(socket, Duration::from_millis(900));
        ensure(&store).await;
        put(&store, "avatars/a.jpg", b"x", "image/jpeg").await.expect("the first picture after a start");
        serving.abort();
    }

    #[tokio::test]
    async fn storage_that_never_answers_holds_neither_the_start_nor_health() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let store = local_store(listener.local_addr().unwrap().port());
        let started = std::time::Instant::now();
        ensure(&store).await;
        assert!(started.elapsed() < START_WITHIN + Duration::from_secs(1), "{:?}", started.elapsed());
        let asked = std::time::Instant::now();
        assert!(!ready(&store).await);
        assert!(asked.elapsed() < Duration::from_millis(1400), "fleet gives a health answer 1.5 s: {:?}", asked.elapsed());
    }

    #[tokio::test]
    async fn a_file_waiting_to_be_stored_is_in_memory_once() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let store = local_store(listener.local_addr().unwrap().port());
        let (tell, mut asked) = tokio::sync::mpsc::unbounded_channel();
        let app = axum::Router::new().fallback(move |sent: Bytes| {
            let tell = tell.clone();
            async move {
                let (stored, wait) = oneshot::channel::<()>();
                tell.send((sent.len(), stored)).unwrap();
                wait.await.unwrap();
            }
        });
        let serving = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        let file = Bytes::from(vec![7; 300_000]);
        let waits = async {
            let (len, stored) = asked.recv().await.unwrap();
            assert_eq!((len, file.is_unique()), (300_000, true), "storage has all of it, so nothing is left of it here");
            stored.send(()).unwrap();
        };
        let (saved, ()) = tokio::join!(put_file(&store, "a", &file, "text/plain"), waits);
        saved.unwrap();
        serving.abort();
    }

    #[tokio::test]
    async fn a_file_is_gone_when_its_turn_ends() {
        use tokio::io::AsyncReadExt;
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let store = local_store(listener.local_addr().unwrap().port());
        let file = Bytes::from(vec![7; 24 * 1024 * 1024]);
        let begun = async {
            let (mut quiet, _) = listener.accept().await.unwrap();
            quiet.read_exact(&mut [0; 9]).await.unwrap();
            tokio::time::sleep(Duration::from_millis(200)).await;
            assert!(!file.is_unique(), "storage is still being sent the file");
            tokio::time::pause();
            quiet
        };
        let (saved, _quiet) = tokio::join!(put_file(&store, "a", &file, "text/plain"), begun);
        assert!(saved.is_err());
        for _ in 0..100 {
            tokio::task::yield_now().await;
        }
        assert!(file.is_unique(), "the upload has its answer and the file is still kept");
    }

    pub(crate) async fn holds(file: Bytes, ranges: bool) -> (Store, tokio::task::JoinHandle<()>) {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let store = local_store(listener.local_addr().unwrap().port());
        let app = axum::Router::new().fallback(move |headers: axum::http::HeaderMap| {
            let asked = headers.get("range").and_then(|r| r.to_str().ok()?.strip_prefix("bytes=")?.split_once('-').map(|(a, b)| (a.parse::<usize>().unwrap(), b.parse::<usize>().unwrap())));
            let (len, file) = (file.len(), file.clone());
            std::future::ready(match asked.map(|(from, to)| (from, to.min(len - 1))) {
                Some((from, to)) if ranges => (axum::http::StatusCode::PARTIAL_CONTENT, [("content-range", format!("bytes {from}-{to}/{len}"))], file.slice(from..=to)).into_response(),
                _ => file.into_response(),
            })
        });
        (store, tokio::spawn(async move { axum::serve(listener, app).await.unwrap() }))
    }

    const FILE: &[u8] = b"0123456789";

    #[tokio::test]
    async fn a_part_of_a_file_is_the_same_when_storage_sends_all_of_it() {
        for ranges in [true, false] {
            let (store, serving) = holds(Bytes::from_static(FILE), ranges).await;
            assert_eq!(get(&store, "a.mp4").await.unwrap().as_deref(), Some(FILE));
            for (from, to, want) in [(0, 9, FILE), (0, 0, b"0"), (3, 5, b"345"), (8, 40, b"89")] {
                assert_eq!(get_range(&store, "a.mp4", from, to).await.unwrap().as_deref(), Some(want), "{from}-{to}, ranges {ranges}");
            }
            if !ranges {
                assert_eq!(get_range(&store, "a.mp4", 20, 30).await.unwrap().as_deref(), Some(&b""[..]));
            }
            serving.abort();
        }
    }

    async fn read(store: &Store, range: Option<(u64, u64)>, len: usize) -> (u64, Vec<u8>, bool) {
        let pieces = open(store, "a.mp4", range, len as u64).await.unwrap().unwrap();
        let (told, mut sent) = (pieces.len(), Body::new(pieces).into_data_stream());
        let mut got = Vec::new();
        while let Some(piece) = sent.next().await {
            let Ok(piece) = piece else { return (told, got, false) };
            assert!(!piece.is_empty(), "every piece has something in it");
            got.extend_from_slice(&piece);
        }
        (told, got, true)
    }

    #[tokio::test]
    async fn a_file_in_pieces_is_the_same_file() {
        const P: usize = PIECE as usize;
        for ranges in [true, false] {
            for size in [1, P - 1, P, P + 1, 3 * P, 3 * P + 5] {
                let file = Bytes::from((0..size).map(|n| (n * 31 + n / 251) as u8).collect::<Vec<_>>());
                let (store, serving) = holds(file.clone(), ranges).await;
                for said in [size, size - 1, size + 2 * P] {
                    assert!(read(&store, None, said).await == (size as u64, file.to_vec(), true), "all of {size}, {said} in the table, ranges {ranges}");
                }
                for from in [0, 1, P - 1, P, 2 * P + 7, size - 1] {
                    for to in [from, from + P - 1, from + P, from + 2 * P, size - 1, size + 2 * P] {
                        if from < size && from <= to {
                            let part = &file[from..=to.min(size - 1)];
                            assert!(read(&store, Some((from as u64, to as u64)), size).await == (part.len() as u64, part.to_vec(), true), "{from}-{to} of {size}, ranges {ranges}");
                        }
                    }
                }
                serving.abort();
            }
        }
    }

    #[tokio::test]
    async fn a_file_that_stops_in_the_middle_is_never_whole() {
        use axum::http::{HeaderMap, StatusCode};
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        const LEN: usize = 5 * PIECE as usize;
        for (what, status, len) in [("fails", 500, 0), ("is gone", 404, 0), ("is short", 206, 10), ("is empty", 206, 0)] {
            let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
            let store = local_store(listener.local_addr().unwrap().port());
            store.found.store(true, Ordering::Relaxed);
            let app = axum::Router::new().fallback(move |headers: HeaderMap| {
                let begun = headers["range"].to_str().unwrap().starts_with(&format!("bytes={}-", 2 * PIECE));
                let (status, len) = if begun { (status, len) } else { (206, PIECE as usize) };
                std::future::ready((StatusCode::from_u16(status).unwrap(), [("content-range", format!("bytes 0-1/{LEN}"))], vec![7; len]))
            });
            tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
            let (told, got, whole) = read(&store, None, LEN).await;
            assert_eq!((told, got.len(), whole), (LEN as u64, 2 * PIECE as usize, false), "{what}");
            assert!(store.reads().last_fine.is_none() && store.reads().bad.contains(&"a.mp4".to_owned()), "health takes a file that {what} for a good one");
            let app = axum::Router::new().fallback(move || {
                let store = store.clone();
                async move { open(&store, "a.mp4", None, LEN as u64).await.unwrap().unwrap() }
            });
            let mut reader = tokio::net::TcpStream::connect(crate::finish::tests::served(app).await).await.unwrap();
            reader.write_all(b"GET / HTTP/1.1\r\nhost: here\r\n\r\n").await.unwrap();
            let mut said = Vec::new();
            let _ = tokio::time::timeout(Duration::from_secs(10), reader.read_to_end(&mut said)).await.expect("the line is closed");
            let head = said.windows(4).position(|at| at == b"\r\n\r\n").unwrap() + 4;
            assert!(String::from_utf8_lossy(&said[..head]).contains(&format!("content-length: {LEN}\r\n")), "{what}");
            assert_eq!(said.len() - head, 2 * PIECE as usize, "{what}");
        }
    }

    type Asks = Arc<Mutex<Vec<u64>>>;

    async fn misses(file: Bytes, piece: u64, times: usize) -> (Store, Asks) {
        use axum::http::{HeaderMap, StatusCode};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let store = local_store(listener.local_addr().unwrap().port());
        let asks = Asks::default();
        let seen = asks.clone();
        let app = axum::Router::new().fallback(move |headers: HeaderMap| {
            let (from, to) = headers["range"].to_str().unwrap().strip_prefix("bytes=").unwrap().split_once('-').unwrap();
            let (from, to) = (from.parse::<usize>().unwrap(), to.parse::<usize>().unwrap().min(file.len() - 1));
            let mut seen = seen.lock().unwrap();
            seen.push(from as u64 / PIECE);
            let missed = from as u64 / PIECE == piece && seen.iter().filter(|asked| **asked == piece).count() <= times;
            std::future::ready(if missed {
                StatusCode::INTERNAL_SERVER_ERROR.into_response()
            } else {
                (StatusCode::PARTIAL_CONTENT, [("content-range", format!("bytes {from}-{to}/{}", file.len()))], file.slice(from..=to)).into_response()
            })
        });
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        (store, asks)
    }

    #[tokio::test]
    async fn a_piece_storage_missed_is_asked_for_again() {
        const LEN: usize = 5 * PIECE as usize + 5;
        let file = Bytes::from((0..LEN).map(|n| (n * 31 + n / 251) as u8).collect::<Vec<_>>());
        for range in [None, Some((0, LEN as u64 - 1))] {
            let (store, asks) = misses(file.clone(), 2, 2).await;
            let (told, got, whole) = read(&store, range, LEN).await;
            assert_eq!((told, got.len(), whole), (LEN as u64, LEN, true));
            assert!(got == file, "each piece is there once and in its place");
            assert_eq!(*asks.lock().unwrap(), [0, 1, 2, 2, 2, 3, 4, 5]);
            assert!(store.reads().bad.is_empty(), "health counts a piece that came after all");
            assert_eq!(store.reads().last_fine.is_some(), range.is_none());
        }
    }

    #[tokio::test]
    async fn a_piece_storage_never_has_is_given_up_in_time() {
        const LEN: usize = 5 * PIECE as usize;
        let (store, asks) = misses(Bytes::from(vec![7; LEN]), 2, usize::MAX).await;
        let begun = Instant::now();
        let (told, got, whole) = read(&store, None, LEN).await;
        assert!(begun.elapsed() < ASK_AGAIN_FOR + ANSWER_WITHIN);
        assert_eq!((told, got.len(), whole), (LEN as u64, 2 * PIECE as usize, false));
        let reads = store.reads();
        assert!(reads.last_fine.is_none() && reads.bad.iter().eq(["a.mp4"]));
        let asks = asks.lock().unwrap();
        assert!(asks.len() > 3 && asks[2..].iter().all(|piece| *piece == 2), "only the missed piece is asked for again");
    }

    #[tokio::test]
    async fn a_first_piece_storage_missed_is_an_error_at_once() {
        const LEN: usize = 5 * PIECE as usize;
        let (store, asks) = misses(Bytes::from(vec![7; LEN]), 0, 1).await;
        assert!(open(&store, "a.mp4", None, LEN as u64).await.is_err());
        assert_eq!(asks.lock().unwrap().len(), 1);
    }

    #[tokio::test]
    async fn one_line_carries_a_head_and_two_whole_files() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        const LEN: usize = 3 * PIECE as usize + 5;
        let (store, _serving) = holds(Bytes::from(vec![7; LEN]), true).await;
        let seen = store.clone();
        let app = axum::Router::new().route("/", axum::routing::get(move || async move { open(&store, "a.mp4", None, LEN as u64).await.unwrap().unwrap() }));
        let mut reader = tokio::net::TcpStream::connect(crate::finish::tests::served(app).await).await.unwrap();
        for (ask, body) in [("HEAD", 0), ("GET", LEN), ("GET", LEN)] {
            reader.write_all(format!("{ask} / HTTP/1.1\r\nhost: here\r\n\r\n").as_bytes()).await.unwrap();
            let mut head = Vec::new();
            while !head.ends_with(b"\r\n\r\n") {
                head.push(reader.read_u8().await.unwrap());
            }
            assert!(String::from_utf8(head).unwrap().contains(&format!("content-length: {LEN}\r\n")), "{ask}");
            let mut got = vec![0; body];
            reader.read_exact(&mut got).await.unwrap();
            assert!(got.iter().all(|byte| *byte == 7));
            assert_eq!(seen.reads().last_fine.take().is_some(), ask == "GET", "health counts a file that was read to its end");
        }
    }

    #[tokio::test]
    async fn a_missing_bucket_is_not_a_missing_picture() {
        let (socket, store) = a_port();
        let (made, serving) = empty_storage(socket, Duration::ZERO);
        assert!(get(&store, "avatars/a.jpg").await.is_err());
        assert!(get_range(&store, "avatars/a.jpg", 0, 1).await.is_err());
        assert!(delete(&store, "avatars/a.jpg").await.is_err(), "a sweep would forget a picture it never deleted");
        made.lock().unwrap().push("nodentity".into());
        assert!(get(&store, "avatars/a.jpg").await.is_err(), "storage is still waking up");
        assert!(ready(&store).await);
        assert_eq!(get(&store, "avatars/a.jpg").await, Ok(None));
        assert_eq!(delete(&store, "avatars/a.jpg").await, Ok(()));
        serving.abort();
    }

    #[derive(Clone, Default)]
    struct Shelf {
        files: Arc<Mutex<std::collections::BTreeSet<String>>>,
        broken: Arc<Mutex<std::collections::BTreeSet<String>>>,
        hanging: Arc<Mutex<std::collections::BTreeSet<String>>>,
        all_fail: Arc<AtomicBool>,
        file_ms: Arc<std::sync::atomic::AtomicU64>,
        asked: Arc<std::sync::atomic::AtomicUsize>,
    }

    impl Shelf {
        async fn open() -> (Shelf, Store) {
            let shelf = Shelf::default();
            let (listener, seen) = (tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap(), shelf.clone());
            let store = local_store(listener.local_addr().unwrap().port());
            let app = axum::Router::new().fallback(move |method: axum::http::Method, uri: axum::http::Uri| {
                let seen = seen.clone();
                async move { seen.answer(&method, uri.path()).await }
            });
            tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
            (shelf, store)
        }

        async fn answer(&self, method: &axum::http::Method, path: &str) -> (axum::http::StatusCode, &'static str) {
            use axum::http::StatusCode;
            let key = path.trim_start_matches("/nodentity").trim_matches('/').to_owned();
            if key.is_empty() {
                return (StatusCode::OK, "");
            }
            assert_eq!(method, "GET", "health only reads");
            self.asked.fetch_add(1, Ordering::SeqCst);
            tokio::time::sleep(Duration::from_millis(self.file_ms.load(Ordering::SeqCst))).await;
            if self.hanging.lock().unwrap().contains(&key) {
                tokio::time::sleep(Duration::from_secs(60)).await;
            }
            if self.all_fail.load(Ordering::SeqCst) || self.broken.lock().unwrap().contains(&key) {
                return (StatusCode::INTERNAL_SERVER_ERROR, "");
            }
            if self.files.lock().unwrap().contains(&key) { (StatusCode::OK, "x") } else { (StatusCode::NOT_FOUND, "") }
        }

        fn holds(&self, keys: &[&str]) {
            self.files.lock().unwrap().extend(keys.iter().map(|k| k.to_string()));
        }

        fn breaks(&self, keys: &[&str]) {
            *self.broken.lock().unwrap() = keys.iter().map(|k| k.to_string()).collect();
        }
    }

    async fn ready_later(store: &Store) -> bool {
        store.reads().last_fine = None;
        ready(store).await
    }

    #[tokio::test]
    async fn health_says_no_while_the_bucket_answers_and_every_file_fails() {
        let (shelf, store) = Shelf::open().await;
        shelf.all_fail.store(true, Ordering::SeqCst);
        assert!(get(&store, "avatars/a.webp").await.is_err());
        assert!(!ready(&store).await, "no picture loads and health says storage is fine");
        shelf.all_fail.store(false, Ordering::SeqCst);
        assert!(ready(&store).await, "storage is back");
    }

    #[tokio::test]
    async fn an_empty_store_and_a_missing_file_are_fine() {
        let (shelf, store) = Shelf::open().await;
        assert!(ready(&store).await, "nothing is stored yet");
        assert_eq!(get(&store, "avatars/none.webp").await, Ok(None));
        assert!(ready(&store).await);
        shelf.holds(&["avatars/a.webp"]);
        assert!(get(&store, "avatars/a.webp").await.unwrap().is_some());
        shelf.files.lock().unwrap().clear();
        assert!(ready_later(&store).await, "the file was deleted");
        assert!(store.reads().good.is_empty(), "a deleted file is not asked for again");
        assert!(ready_later(&store).await);
    }

    #[tokio::test]
    async fn stored_files_that_fail_count_when_a_missing_one_still_says_so() {
        const FILES: [&str; 4] = ["a", "b", "c", "d"];
        let (shelf, store) = Shelf::open().await;
        shelf.holds(&FILES);
        assert!(ready(&store).await);
        for key in FILES {
            assert!(get(&store, key).await.unwrap().is_some());
        }
        shelf.breaks(&FILES);
        assert_eq!(get(&store, "none").await, Ok(None));
        assert!(!ready_later(&store).await);
        for broken in [&FILES[..3], &FILES[1..]] {
            shelf.breaks(broken);
            for _ in 0..8 {
                assert!(ready_later(&store).await, "one good file is enough, {broken:?} fail");
            }
        }
    }

    #[tokio::test]
    async fn an_api_that_never_read_a_file_needs_four_that_fail() {
        const FILES: [&str; 5] = ["a", "b", "c", "d", "e"];
        let (shelf, store) = Shelf::open().await;
        shelf.holds(&FILES);
        shelf.breaks(&FILES[..4]);
        for key in ["a", "a", "a", "a", "b", "c"] {
            assert!(get(&store, key).await.is_err());
            assert!(ready_later(&store).await, "a few damaged files are not the whole storage");
        }
        assert!(get(&store, "d").await.is_err());
        assert!(!ready_later(&store).await);
        assert!(get(&store, "e").await.unwrap().is_some());
        assert!(ready(&store).await);
        assert!(ready_later(&store).await);
        assert!(store.reads().bad.is_empty());
    }

    #[tokio::test]
    async fn slow_files_count_until_the_limit_and_hanging_ones_do_not() {
        let (shelf, store) = Shelf::open().await;
        shelf.holds(&["a"]);
        assert!(get(&store, "a").await.unwrap().is_some());
        shelf.file_ms.store(900, Ordering::SeqCst);
        assert!(ready_later(&store).await, "slow, and inside the limit");
        shelf.file_ms.store(60_000, Ordering::SeqCst);
        let asked = Instant::now();
        assert!(!ready_later(&store).await);
        assert!(asked.elapsed() < Duration::from_millis(1400), "fleet gives a health answer 1.5 s: {:?}", asked.elapsed());
        shelf.file_ms.store(0, Ordering::SeqCst);
        assert!(ready_later(&store).await, "storage is back");
    }

    #[tokio::test]
    async fn health_asked_often_reads_one_file_every_few_seconds() {
        let (shelf, store) = Shelf::open().await;
        shelf.holds(&["a"]);
        assert!(get(&store, "a").await.unwrap().is_some());
        shelf.asked.store(0, Ordering::SeqCst);
        for _ in 0..20 {
            assert!(ready(&store).await);
        }
        assert_eq!(shelf.asked.load(Ordering::SeqCst), 0, "a picture was read just now");
        store.reads().last_fine = None;
        for _ in 0..20 {
            assert!(ready(&store).await);
        }
        assert_eq!(shelf.asked.load(Ordering::SeqCst), 1);
        let (shelf, store) = Shelf::open().await;
        for _ in 0..20 {
            assert!(ready(&store).await);
        }
        assert_eq!(shelf.asked.load(Ordering::SeqCst), 1, "also when nothing was read yet");
    }

    #[tokio::test]
    async fn one_file_that_fails_or_hangs_is_not_the_storage() {
        for hangs in [false, true] {
            let (shelf, store) = Shelf::open().await;
            shelf.holds(&["a", "b", "c", "d"]);
            assert!(ready(&store).await);
            let stop = |keys: &[&str]| {
                let list = if hangs { &shelf.hanging } else { &shelf.broken };
                *list.lock().unwrap() = keys.iter().map(|k| k.to_string()).collect();
            };
            assert!(get(&store, "a").await.unwrap().is_some());
            stop(&["a"]);
            for _ in 0..3 {
                assert!(ready_later(&store).await, "the only file this api knows, hangs: {hangs}");
            }
            for key in ["b", "c", "d"] {
                assert!(get(&store, key).await.unwrap().is_some());
            }
            stop(&["a", "b", "c"]);
            for _ in 0..5 {
                assert!(ready_later(&store).await, "one of four can be read, hangs: {hangs}");
            }
            stop(&["a", "b", "c", "d"]);
            assert!(!ready_later(&store).await, "hangs: {hangs}");
            shelf.files.lock().unwrap().retain(|k| k == "a");
            stop(&["a"]);
            assert!(ready_later(&store).await, "three were deleted and one is damaged, hangs: {hangs}");
        }
    }

    #[tokio::test]
    async fn deleted_files_on_a_slow_storage_are_fine_at_the_first_look() {
        const FILES: [&str; 4] = ["a", "b", "c", "d"];
        let (shelf, store) = Shelf::open().await;
        shelf.holds(&FILES);
        for key in FILES {
            assert!(get(&store, key).await.unwrap().is_some());
        }
        shelf.files.lock().unwrap().clear();
        shelf.file_ms.store(700, Ordering::SeqCst);
        assert!(ready_later(&store).await);
    }

    #[tokio::test]
    async fn files_named_by_the_database_never_push_out_what_was_read() {
        let (shelf, store) = Shelf::open().await;
        let named = |keys: &[&str]| keys.iter().map(|k| k.to_string()).collect::<Vec<_>>();
        shelf.holds(&["mine"]);
        shelf.breaks(&["b"]);
        assert!(get(&store, "mine").await.unwrap().is_some());
        assert!(get(&store, "b").await.is_err());
        store.reads().told(&named(&["a", "b", "mine", "c", "d"]));
        let known = |store: &Store| {
            let mut all: Vec<String> = store.reads().good.iter().cloned().collect();
            all.sort();
            all
        };
        assert_eq!(known(&store), ["a", "b", "c", "mine"]);
        assert!(store.reads().bad.is_empty(), "a file counts once");
        store.reads().told(&named(&["e", "f"]));
        assert_eq!(known(&store), ["a", "b", "c", "mine"]);
    }

    async fn pictures_db() -> sqlx::PgPool {
        let shared = crate::auth::tests::test_db().await;
        let own = crate::db_pool::options().max_connections(1).connect_with(shared.connect_options().as_ref().clone()).await.unwrap();
        for table in ["chat_images", "media_removed"] {
            sqlx::query(&format!("CREATE TEMP TABLE {table} (LIKE public.{table} INCLUDING ALL)")).execute(&own).await.unwrap();
        }
        own
    }

    async fn posted(db: &sqlx::PgPool, shelf: &Shelf, many: usize) -> Vec<String> {
        let mut keys = Vec::new();
        for _ in 0..many {
            let id: uuid::Uuid = sqlx::query_scalar("INSERT INTO chat_images (id, mime, posted_kind, posted_at) VALUES (gen_random_uuid(), 'image/webp', 'public', now()) RETURNING id").fetch_one(db).await.unwrap();
            keys.push(format!("chat/{id}.webp"));
        }
        shelf.files.lock().unwrap().extend(keys.iter().cloned());
        keys
    }

    fn known(store: &Store) -> usize {
        store.reads().good.len()
    }

    #[tokio::test]
    #[ignore]
    async fn a_fresh_api_says_no_at_once_while_the_bucket_answers_and_every_stored_file_fails() {
        let db = pictures_db().await;
        for many in [4, 12] {
            let (shelf, store) = Shelf::open().await;
            sqlx::query("DELETE FROM chat_images").execute(&db).await.unwrap();
            let keys = posted(&db, &shelf, many).await;
            *shelf.broken.lock().unwrap() = keys.iter().cloned().collect();
            start(&store, &db).await;
            assert_eq!(get(&store, "none").await, Ok(None), "a missing file is still a 404");
            assert!(!ready(&store).await, "{many} pictures are posted, none can be read, and health says storage is fine");
            shelf.breaks(&[]);
            assert!(ready(&store).await, "storage is back");
        }
    }

    #[tokio::test]
    #[ignore]
    async fn a_fresh_api_says_yes_when_the_files_of_the_database_are_gone_few_or_mislabelled() {
        let db = pictures_db().await;
        let (shelf, store) = Shelf::open().await;
        start(&store, &db).await;
        assert!(ready(&store).await && known(&store) == 0, "an empty site");

        let three = posted(&db, &shelf, 3).await;
        *shelf.broken.lock().unwrap() = three.iter().cloned().collect();
        let fresh = Store { reads: Arc::default(), ..store.clone() };
        start(&fresh, &db).await;
        assert!(ready(&fresh).await && known(&fresh) == 3, "three damaged files are not the whole storage");

        let fourth = posted(&db, &shelf, 1).await;
        shelf.broken.lock().unwrap().extend(fourth);
        sqlx::query("INSERT INTO media_removed (id, kind) SELECT id, 'image' FROM chat_images LIMIT 1").execute(&db).await.unwrap();
        let fresh = Store { reads: Arc::default(), ..store.clone() };
        start(&fresh, &db).await;
        assert!(ready(&fresh).await && known(&fresh) == 3, "a removed picture is not asked for");

        sqlx::query("DELETE FROM media_removed").execute(&db).await.unwrap();
        sqlx::query("UPDATE chat_images SET posted_at = NULL WHERE id = (SELECT id FROM chat_images LIMIT 1)").execute(&db).await.unwrap();
        let fresh = Store { reads: Arc::default(), ..store.clone() };
        start(&fresh, &db).await;
        assert!(ready(&fresh).await && known(&fresh) == 3, "an upload nobody posted is not asked for");

        sqlx::query("UPDATE chat_images SET posted_at = now(), mime = 'image/jpeg'").execute(&db).await.unwrap();
        let fresh = Store { reads: Arc::default(), ..store.clone() };
        start(&fresh, &db).await;
        assert_eq!(known(&fresh), 4);
        assert!(ready(&fresh).await && known(&fresh) == 0, "the wrong name is a missing file, not a broken one");

        sqlx::query("UPDATE chat_images SET mime = 'image/webp'").execute(&db).await.unwrap();
        let fresh = Store { reads: Arc::default(), ..store.clone() };
        start(&fresh, &db).await;
        shelf.breaks(&[]);
        shelf.files.lock().unwrap().clear();
        assert!(ready(&fresh).await && known(&fresh) == 0, "all four were deleted after the database named them");
        assert!(ready_later(&fresh).await);
    }

    #[tokio::test]
    #[ignore]
    async fn a_busy_database_does_not_hold_the_start_and_names_the_files_later() {
        let db = pictures_db().await;
        let (shelf, store) = Shelf::open().await;
        let keys = posted(&db, &shelf, 4).await;
        *shelf.broken.lock().unwrap() = keys.iter().cloned().collect();
        let held = db.acquire().await.unwrap();
        let asked = Instant::now();
        start(&store, &db).await;
        assert!(asked.elapsed() < KNOWN_WITHIN + Duration::from_millis(400), "{:?}", asked.elapsed());
        assert!(ready(&store).await, "nothing is known yet");
        drop(held);
        for _ in 0..40 {
            if known(&store) == 4 {
                break;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        assert!(!ready_later(&store).await, "the answer came late and counts");
    }

    #[tokio::test]
    #[ignore]
    async fn a_database_that_fails_leaves_health_as_it_was() {
        let db = pictures_db().await;
        sqlx::query("ALTER TABLE pg_temp.chat_images RENAME COLUMN mime TO other").execute(&db).await.unwrap();
        let (_, store) = Shelf::open().await;
        start(&store, &db).await;
        assert!(ready(&store).await && known(&store) == 0);
    }
}
